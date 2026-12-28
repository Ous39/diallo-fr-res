import { useActionAccess } from "@/lib/action-permissions";
import { RecordsPager } from "@/components/records-pager";
import { useResultsStart } from "@/hooks/use-results-start";
import { t } from "@/lib/language";
import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format } from "date-fns";
import { formatGMD } from "@/components/currency-display";
import {
  Receipt,
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Check,
  X,
  Calendar,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PageHeader } from "@/components/page-header";
import { BackDeskModuleTools } from "@/components/backdesk-module-tools";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth-context";
import type { Expense } from "@shared/schema";

const expenseCategories = [
  { value: "transport", label: t("Transport") },
  { value: "fuel", label: t("Fuel") },
  { value: "maintenance", label: t("Maintenance") },
  { value: "supplies", label: t("Supplies") },
  { value: "utilities", label: t("Utilities") },
  { value: "salary", label: t("Salary") },
  { value: "food", label: t("Food") },
  { value: "communication", label: t("Communication") },
  { value: "other", label: t("Autre") },
];

const expenseSchema = z.object({
  category: z.enum(["transport", "fuel", "maintenance", "supplies", "utilities", "salary", "food", "communication", "other"]),
  amount: z.string().min(1, t("Amount is required")),
  description: z.string().min(1, t("Description is required")),
  vendor: z.string().optional(),
  expenseDate: z.string().min(1, t("Date is required")),
  notes: z.string().optional(),
});

type ExpenseForm = z.infer<typeof expenseSchema>;

export default function ExpensesPage() {
  const { user, isAdmin } = useAuth();
  const canCreate = useActionAccess("expenses.create").canAccess;
  const canEdit = useActionAccess("expenses.edit").canAccess;
  const canDelete = useActionAccess("expenses.delete").canAccess;
  const canApprove = useActionAccess("expenses.approve").canAccess;
  const { toast } = useToast();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [search,setSearch] = useState("");
  const resultStart=useResultsStart(currentPage,itemsPerPage,JSON.stringify(search));

  const { data: expenses = [], isLoading } = useQuery<(Expense & { createdByName?: string })[]>({
    queryKey: ["/api/expenses"],
  });

  // Reset page when expenses data changes (e.g., after add/edit/delete)
  useEffect(() => {
    setCurrentPage(1);
  }, [expenses.length]);

  // Pagination logic
  const filteredExpenses = useMemo(() => {
    const term=search.trim().toLowerCase();
    return expenses.filter(e=>[e.description,e.vendor,e.createdByName,e.category,expenseCategories.find(c=>c.value===e.category)?.label]
      .some(value=>String(value??"").toLowerCase().includes(term)));
  },[expenses,search]);
  const totalItems=filteredExpenses.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedExpenses = filteredExpenses.slice(startIndex,endIndex);


  const form = useForm<ExpenseForm>({
    resolver: zodResolver(expenseSchema),
    defaultValues: {
      category: "other",
      amount: "",
      description: "",
      vendor: "",
      expenseDate: new Date().toISOString().split("T")[0],
      notes: "",
    },
  });

  const createMutation = useMutation({
    mutationFn: async (data: ExpenseForm) => {
      const res = await apiRequest("POST", "/api/expenses", {
        ...data,
        expenseDate: new Date(data.expenseDate).toISOString(),
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/expenses"] });
      setIsDialogOpen(false);
      form.reset();
      toast({ title: t("Expense recorded successfully") });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to create expense"),
        description: error.message,
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: ExpenseForm }) => {
      const res = await apiRequest("PATCH", `/api/expenses/${id}`, {
        ...data,
        expenseDate: new Date(data.expenseDate).toISOString(),
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/expenses"] });
      setIsDialogOpen(false);
      setEditingExpense(null);
      form.reset();
      toast({ title: t("Expense updated successfully") });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to update expense"),
        description: error.message,
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/expenses/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/expenses"] });
      setDeleteId(null);
      toast({ title: t("Expense deleted successfully") });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to delete expense"),
        description: error.message,
      });
    },
  });

  const approveMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("POST", `/api/expenses/${id}/approve`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/expenses"] });
      toast({ title: t("Expense approved") });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to approve expense"),
        description: error.message,
      });
    },
  });

  const handleOpenCreate = () => {
    setEditingExpense(null);
    form.reset({
      category: "other",
      amount: "",
      description: "",
      vendor: "",
      expenseDate: new Date().toISOString().split("T")[0],
      notes: "",
    });
    setIsDialogOpen(true);
  };

  const handleOpenEdit = (expense: Expense) => {
    setEditingExpense(expense);
    form.reset({
      category: expense.category as ExpenseForm["category"],
      amount: expense.amount,
      description: expense.description,
      vendor: expense.vendor || "",
      expenseDate: new Date(expense.expenseDate).toISOString().split("T")[0],
      notes: expense.notes || "",
    });
    setIsDialogOpen(true);
  };

  const onSubmit = (data: ExpenseForm) => {
    if (editingExpense) {
      updateMutation.mutate({ id: editingExpense.id, data });
    } else {
      createMutation.mutate(data);
    }
  };

  const totalExpenses = expenses.reduce((sum, e) => sum + parseFloat(e.amount), 0);
  const pendingExpenses = expenses.filter((e) => !e.isApproved);
  const approvedExpenses = expenses.filter((e) => e.isApproved);

  const getCategoryColor = (category: string) => {
    const colors: Record<string, string> = {
      transport: "bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-400",
      fuel: "bg-orange-100 dark:bg-orange-900/30 text-orange-800 dark:text-orange-400",
      maintenance: "bg-yellow-100 dark:bg-yellow-900/30 text-yellow-800 dark:text-yellow-400",
      supplies: "bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-400",
      utilities: "bg-purple-100 dark:bg-purple-900/30 text-purple-800 dark:text-purple-400",
      salary: "bg-indigo-100 dark:bg-indigo-900/30 text-indigo-800 dark:text-indigo-400",
      food: "bg-pink-100 dark:bg-pink-900/30 text-pink-800 dark:text-pink-400",
      communication: "bg-cyan-100 dark:bg-cyan-900/30 text-cyan-800 dark:text-cyan-400",
      other: "bg-gray-100 dark:bg-gray-900/30 text-gray-800 dark:text-gray-400",
    };
    return colors[category] || colors.other;
  };

  return (
    <div className="module-page module-expenses">
      <PageHeader
        title={t("Dépenses")}
        description={t("Enregistrez et suivez les dépenses du commerce.")}
        action={canCreate && {
          label: t("Ajouter une dépense"),
          onClick: handleOpenCreate,
          icon: Plus,
        }}
      />
      <BackDeskModuleTools moduleKey="expenses" moduleLabel={t("Expenses")} tables={['expenses']} />

      <div className="module-summary grid gap-4 grid-cols-2 lg:grid-cols-3">
        <Card>
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-lg bg-primary/10 flex-shrink-0">
                <Receipt className="h-5 w-5 sm:h-6 sm:w-6 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm text-muted-foreground truncate">{t("Total des dépenses")}</p>
                <p className="text-lg sm:text-2xl font-bold truncate" data-testid="text-total-expenses">
                  {formatGMD(totalExpenses)}
                </p>
                <p className="text-xs text-muted-foreground hidden sm:block">{expenses.length} {t("records")}</p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-lg bg-yellow-100 dark:bg-yellow-900/30 flex-shrink-0">
                <Calendar className="h-5 w-5 sm:h-6 sm:w-6 text-yellow-600 dark:text-yellow-400" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm text-muted-foreground truncate">{t("En attente")}</p>
                <p className="text-lg sm:text-2xl font-bold" data-testid="text-pending-expenses">
                  {pendingExpenses.length}
                </p>
                <p className="text-xs text-muted-foreground hidden sm:block truncate">
                  {formatGMD(pendingExpenses.reduce((sum, e) => sum + parseFloat(e.amount), 0))}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
        <Card className="col-span-2 lg:col-span-1">
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 sm:h-12 sm:w-12 items-center justify-center rounded-lg bg-green-100 dark:bg-green-900/30 flex-shrink-0">
                <Check className="h-5 w-5 sm:h-6 sm:w-6 text-green-600 dark:text-green-400" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm text-muted-foreground truncate">{t("Approuvé")}</p>
                <p className="text-lg sm:text-2xl font-bold" data-testid="text-approved-expenses">
                  {approvedExpenses.length}
                </p>
                <p className="text-xs text-muted-foreground hidden sm:block truncate">
                  {formatGMD(approvedExpenses.reduce((sum, e) => sum + parseFloat(e.amount), 0))}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <Input type="search" aria-label={t("Rechercher")} placeholder={t("Rechercher")} value={search} onChange={e=>{setSearch(e.target.value);setCurrentPage(1)}} />
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : expenses.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Receipt className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>{t("No expenses recorded yet")}</p>
              <p className="text-sm">{t("Ajoutez votre première dépense.")}</p>
            </div>
          ) : (
            <>
              {!totalItems && <p className="p-4 text-sm text-muted-foreground">{t("Aucun résultat")}</p>}
              <div ref={resultStart} className="module-records" tabIndex={0} role="region" aria-label={t("Dépenses")}>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{t("Date")}</TableHead>
                      <TableHead>{t("Catégorie")}</TableHead>
                      <TableHead>{t("Description")}</TableHead>
                      <TableHead>{t("Vendor")}</TableHead>
                      <TableHead className="text-right">{t("Montant")}</TableHead>
                      <TableHead>{t("Statut")}</TableHead>
                      {isAdmin && <TableHead>{t("Recorded By")}</TableHead>}
                      <TableHead className="text-right">{t("Actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paginatedExpenses.map((expense) => (
                      <TableRow key={expense.id} data-testid={`row-expense-${expense.id}`}>
                        <TableCell data-heading={t("Date")}>
                          {format(new Date(expense.expenseDate), "MMM d, yyyy")}
                        </TableCell>
                        <TableCell data-heading={t("Catégorie")}>
                          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${getCategoryColor(expense.category)}`}>
                            {expenseCategories.find((c) => c.value === expense.category)?.label || expense.category}
                          </span>
                        </TableCell>
                        <TableCell data-heading={t("Description")} className="max-w-[200px] truncate">
                          {expense.description}
                        </TableCell>
                        <TableCell data-heading={t("Vendor")}>{expense.vendor || "-"}</TableCell>
                        <TableCell data-heading={t("Montant")} className="text-right font-medium">
                          {formatGMD(expense.amount)}
                        </TableCell>
                        <TableCell data-heading={t("Statut")}>
                          {expense.isApproved ? (
                            <Badge variant="default" className="bg-green-600">{t("Approuvé")}</Badge>
                          ) : (
                            <Badge variant="secondary">{t("En attente")}</Badge>
                          )}
                        </TableCell>
                        {isAdmin && (
                          <TableCell data-heading={t("Recorded By")}>
                            {(expense as any).createdByName || t("Unknown")}
                          </TableCell>
                        )}
                        <TableCell data-heading="" className="text-right">
                          <div className="flex justify-end gap-2">
                            {canApprove && !expense.isApproved && (isAdmin || expense.createdBy !== user?.id) && (
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => approveMutation.mutate(expense.id)}
                                disabled={approveMutation.isPending}
                                title={t("Approve")}
                                data-testid={`button-approve-${expense.id}`}
                              >
                                <Check className="h-4 w-4 text-green-600" />
                              </Button>
                            )}
                            {(!expense.isApproved || isAdmin) && (
                              <>
                                {canEdit && <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => handleOpenEdit(expense)}
                                  title={t("Modifier")}
                                  data-testid={`button-edit-${expense.id}`}
                                >
                                  <Pencil className="h-4 w-4" />
                                </Button>}
                                {canDelete && <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => setDeleteId(expense.id)}
                                  title={t("Supprimer")}
                                  data-testid={`button-delete-${expense.id}`}
                                >
                                  <Trash2 className="h-4 w-4 text-destructive" />
                                </Button>}
                              </>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {expenses.length > 0 && (
                <RecordsPager total={totalItems} page={currentPage} size={itemsPerPage} onPage={setCurrentPage} onSize={setItemsPerPage} />
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingExpense ? t("Edit Expense") : t("Add New Expense")}
            </DialogTitle>
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="category"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Catégorie")}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger data-testid="select-category">
                          <SelectValue placeholder={t("Choisir une catégorie")} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {expenseCategories.map((cat) => (
                          <SelectItem key={cat.value} value={cat.value}>
                            {cat.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="amount"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Montant (FCFA)")}</FormLabel>
                    <FormControl>
                      <Input
                        type="number"
                        step="0.01"
                        placeholder="0.00"
                        data-testid="input-amount"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="description"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Description")}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t("What was this expense for?")}
                        data-testid="input-description"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="vendor"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Vendor (Optional)")}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t("Who did you pay?")}
                        data-testid="input-vendor"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="expenseDate"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Date")}</FormLabel>
                    <FormControl>
                      <Input
                        type="date"
                        data-testid="input-date"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Notes (facultatif)")}</FormLabel>
                    <FormControl>
                      <Textarea
                        placeholder={t("Any additional details...")}
                        data-testid="input-notes"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsDialogOpen(false)}
                >{t("Annuler")}</Button>
                <Button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  data-testid="button-save-expense"
                >
                  {(createMutation.isPending || updateMutation.isPending) && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  {editingExpense ? t("Update") : t("Save")}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteId !== null} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete Expense")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Are you sure you want to delete this expense? This action cannot be undone.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Annuler")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteId && deleteMutation.mutate(deleteId)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >{t("Supprimer")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
import { useActionAccess } from "@/lib/action-permissions";
import { RecordsPager } from "@/components/records-pager";
import { useResultsStart } from "@/hooks/use-results-start";
import { t } from "@/lib/language";
import React, { useMemo, useState, useEffect } from "react";
import { Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format } from "date-fns";
import {
  Plus,
  Search,
  Filter,
  HandCoins,
  Building2,
  Phone,
  Mail,
  Wallet,
  AlertCircle,
  CheckCircle2,
  ArrowRightLeft,
  History,
  Loader2,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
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
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { PageHeader } from "@/components/page-header";
import { BackDeskModuleTools } from "@/components/backdesk-module-tools";
import { formatGMD } from "@/components/currency-display";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { Supplier } from "@shared/schema";

interface CreditorInfo {
  id: number;
  name: string;
  contactPerson: string | null;
  email: string | null;
  phone: string | null;
  currentBalance: string;
}

interface SupplierPayment {
  id: number;
  supplierId: number;
  batchId: number | null;
  amount: string;
  paymentMethod: string | null;
  referenceNumber: string | null;
  notes: string | null;
  paidBy: number | null;
  createdAt: string | Date;
  supplierName?: string;
  paidByName?: string;
}

interface CreditorsResponse {
  creditors: CreditorInfo[];
  summary: {
    count: number;
    totalBalance: string;
  };
}

const paymentMethods = [
  { value: "cash", label: t("Espèces") },
  { value: "bank_transfer", label: t("Virement bancaire") },
  { value: "mobile_money", label: t("Mobile money") },
  { value: "cheque", label: t("Chèque") },
];

function formatPaymentDate(value: string | Date | null | undefined) {
  if (!value) return "No date";

  let date: Date;

  if (value instanceof Date) {
    date = value;
  } else {
    const normalized = String(value).replace(" ", "T");
    date = new Date(normalized);
  }

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return format(date, "MMM d, yyyy");
}

const paymentSchema = z.object({
  supplierId: z.string().min(1, t("Supplier is required")),
  amount: z.string().min(1, t("Amount is required")),
  paymentMethod: z.string().min(1, t("Payment method is required")),
  referenceNumber: z.string().optional(),
  notes: z.string().optional(),
});

type PaymentForm = z.infer<typeof paymentSchema>;

export default function CreditorsPage() {
  const canPay = useActionAccess("suppliers.manage").canAccess;
  const { toast } = useToast();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"highest" | "lowest" | "name">("highest");
  const [expandedCreditor, setExpandedCreditor] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const resultStart=useResultsStart(currentPage,itemsPerPage,JSON.stringify([searchTerm,statusFilter,sortBy]));

  const { data: creditorsData, isLoading } = useQuery<CreditorsResponse>({
    queryKey: ["/api/creditors"],
  });

  const { data: allPayments = [] } = useQuery<SupplierPayment[]>({
    queryKey: ["/api/supplier-payments"],
  });

  const { data: suppliers = [] } = useQuery<Supplier[]>({
    queryKey: ["/api/suppliers"],
  });

  const creditors = creditorsData?.creditors || [];
  const summary = creditorsData?.summary || { count: 0, totalBalance: "0" };

  const mergedCreditors = useMemo(() => {
    const creditorMap = new Map<number, CreditorInfo>();

    creditors.forEach((creditor) => {
      creditorMap.set(creditor.id, creditor);
    });

    suppliers
      .filter((supplier) => (parseFloat(supplier.currentBalance || "0") || 0) > 0)
      .forEach((supplier) => {
        if (!creditorMap.has(supplier.id)) {
          creditorMap.set(supplier.id, {
            id: supplier.id,
            name: supplier.name,
            contactPerson: supplier.contactPerson || null,
            email: supplier.email || null,
            phone: supplier.phone || null,
            currentBalance: supplier.currentBalance || "0",
          });
        }
      });

    return Array.from(creditorMap.values());
  }, [creditors, suppliers]);

  const selectableCreditors = mergedCreditors.filter(
    (creditor) => (parseFloat(creditor.currentBalance || "0") || 0) > 0
  );

  const form = useForm<PaymentForm>({
    resolver: zodResolver(paymentSchema),
    defaultValues: {
      supplierId: "",
      amount: "",
      paymentMethod: "",
      referenceNumber: "",
      notes: "",
    },
  });

  const watchedSupplierId = form.watch("supplierId");
  const watchedAmount = form.watch("amount");

  const selectedSupplierBalance = useMemo(() => {
    const supplier = selectableCreditors.find((c) => c.id.toString() === watchedSupplierId);
    return parseFloat(supplier?.currentBalance || "0") || 0;
  }, [selectableCreditors, watchedSupplierId]);

  const paymentPreviewAmount = parseFloat(watchedAmount || "0") || 0;
  const remainingAfterPayment = Math.max(0, selectedSupplierBalance - paymentPreviewAmount);

  const createMutation = useMutation({
    mutationFn: async (data: PaymentForm) => {
      const supplier = selectableCreditors.find((c) => c.id.toString() === data.supplierId);

      if (!supplier) {
        throw new Error(t("Selected supplier not found"));
      }

      const amount = parseFloat(data.amount || "0");
      const currentBalance = parseFloat(supplier.currentBalance || "0") || 0;

      if (!amount || amount <= 0) {
        throw new Error(t("Payment amount must be greater than 0"));
      }

      if (amount > currentBalance) {
        throw new Error(`Payment exceeds creditor balance of ${formatGMD(currentBalance)}`);
      }

      const res = await apiRequest("POST", "/api/supplier-payments", {
        ...data,
        supplierId: parseInt(data.supplierId),
        amount,
      });

      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/creditors"] });
      queryClient.invalidateQueries({ queryKey: ["/api/supplier-payments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/suppliers"] });
      setIsDialogOpen(false);
      form.reset({
        supplierId: "",
        amount: "",
        paymentMethod: "",
        referenceNumber: "",
        notes: "",
      });
      toast({ title: t("Payment recorded successfully") });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to record payment"),
        description: error.message,
      });
    },
  });

  const onSubmit = (data: PaymentForm) => {
    createMutation.mutate(data);
  };

  const openPaymentDialog = (creditor?: CreditorInfo, amount?: string) => {
    form.reset({
      supplierId: creditor ? creditor.id.toString() : "",
      amount: amount || "",
      paymentMethod: "",
      referenceNumber: "",
      notes: "",
    });

    setIsDialogOpen(true);
  };

  const getPaymentsForSupplier = (supplierId: number) => {
    return [...allPayments]
      .filter((p) => p.supplierId === supplierId)
      .sort(
        (a, b) =>
          new Date(String(b.createdAt).replace(" ", "T")).getTime() -
          new Date(String(a.createdAt).replace(" ", "T")).getTime()
      );
  };

  const filteredCreditors = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();

    let data = mergedCreditors.filter((c) => {
      const balance = parseFloat(c.currentBalance || "0") || 0;
      const status = balance >= 10000 ? "high" : balance > 0 ? "active" : "zero";

      if (statusFilter === "active" ? balance <= 0 : statusFilter !== "all" && status !== statusFilter) {
        return false;
      }

      if (!term) return true;

      return (
        c.name.toLowerCase().includes(term) ||
        (c.contactPerson && c.contactPerson.toLowerCase().includes(term)) ||
        (c.phone && c.phone.toLowerCase().includes(term)) ||
        (c.email && c.email.toLowerCase().includes(term))
      );
    });

    data = data.sort((a, b) => {
      const balanceA = parseFloat(a.currentBalance || "0") || 0;
      const balanceB = parseFloat(b.currentBalance || "0") || 0;

      if (sortBy === "highest") return balanceB - balanceA;
      if (sortBy === "lowest") return balanceA - balanceB;
      return a.name.localeCompare(b.name);
    });

    return data;
  }, [mergedCreditors, searchTerm, statusFilter, sortBy]);

  // Reset page when search/filter/sort changes
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter, sortBy]);

  // Pagination logic
  const totalItems = filteredCreditors.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedCreditors = filteredCreditors.slice(startIndex, endIndex);


  const summaryStats = useMemo(() => {
    const totalOwed = parseFloat(summary.totalBalance || "0") || 0;
    const activeCount = mergedCreditors.filter(
      (c) => (parseFloat(c.currentBalance || "0") || 0) > 0
    ).length;
    const highBalanceCount = mergedCreditors.filter(
      (c) => (parseFloat(c.currentBalance || "0") || 0) >= 10000
    ).length;
    const totalPayments = allPayments.reduce(
      (sum, payment) => sum + (parseFloat(payment.amount || "0") || 0),
      0
    );

    return {
      totalOwed,
      activeCount,
      highBalanceCount,
      totalPayments,
    };
  }, [mergedCreditors, summary, allPayments]);

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="module-page module-creditors">
      <PageHeader
        title={t("Dettes fournisseurs")}
        description={t("Consultez les dettes envers les fournisseurs et enregistrez les remboursements.")}
        action={canPay && {
          label: t("Enregistrer un paiement"),
          onClick: () => openPaymentDialog(),
          icon: Plus,
        }}
      />
      <BackDeskModuleTools moduleKey="creditors" moduleLabel={t("Creditors")} tables={['supplier_payments', 'suppliers', 'inventory_batches']} />

      <div className="module-summary grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardContent className="flex items-center justify-between py-5">
            <div>
              <p className="text-sm text-muted-foreground">{t("Total à payer")}</p>
              <p className="text-2xl font-semibold text-destructive">
                {formatGMD(summaryStats.totalOwed)}
              </p>
            </div>
            <Wallet className="h-8 w-8 text-muted-foreground/70" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between py-5">
            <div>
              <p className="text-sm text-muted-foreground">{t("Fournisseurs à payer")}</p>
              <p className="text-2xl font-semibold">{summaryStats.activeCount}</p>
            </div>
            <Building2 className="h-8 w-8 text-muted-foreground/70" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between py-5">
            <div>
              <p className="text-sm text-muted-foreground">{t("Paiements effectués")}</p>
              <p className="text-2xl font-semibold">{formatGMD(summaryStats.totalPayments)}</p>
            </div>
            <CheckCircle2 className="h-8 w-8 text-muted-foreground/70" />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between py-5">
            <div>
              <p className="text-sm text-muted-foreground">{t("Soldes élevés")}</p>
              <p className="text-2xl font-semibold text-destructive">
                {summaryStats.highBalanceCount}
              </p>
              <p className="text-xs text-muted-foreground">{formatGMD(10000)}+</p>
            </div>
            <AlertCircle className="h-8 w-8 text-muted-foreground/70" />
          </CardContent>
        </Card>
      </div>

      <div className="module-tools flex flex-col gap-4 sm:flex-row">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={t("Nom, téléphone ou e-mail")}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="pl-9"
            data-testid="input-search-creditors"
          />
        </div>

        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger aria-label={t("Statut")} className="w-full sm:w-[200px]" data-testid="select-status-filter">
            <Filter className="mr-2 h-4 w-4" />
            <SelectValue placeholder={t("Statut")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("Tous")}</SelectItem>
            <SelectItem value="active">{t("Avec solde")}</SelectItem>
            <SelectItem value="high">{t("Solde élevé")} (10k+)</SelectItem>
            <SelectItem value="zero">{t("Solde nul")}</SelectItem>
          </SelectContent>
        </Select>

        <Select
          value={sortBy}
          onValueChange={(value: "highest" | "lowest" | "name") => setSortBy(value)}
        >
          <SelectTrigger aria-label={t("Trier par")} className="w-full sm:w-[200px]" data-testid="select-sort-creditors">
            <ArrowRightLeft className="mr-2 h-4 w-4" />
            <SelectValue placeholder={t("Trier par")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="highest">{t("Solde décroissant")}</SelectItem>
            <SelectItem value="lowest">{t("Solde croissant")}</SelectItem>
            <SelectItem value="name">{t("Nom du fournisseur")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {filteredCreditors.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <HandCoins className="mb-4 h-16 w-16 text-muted-foreground/50" />
            <h3 className="mb-2 text-lg font-medium">{t("Aucune dette fournisseur")}</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              {t("You can add suppliers first, then record supplier credit and payments here.")}
            </p>
            <Button asChild variant="outline">
              <Link href="/suppliers">{t("Voir les fournisseurs")}</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div ref={resultStart} className="module-records" tabIndex={0} role="region" aria-label={t("Dettes fournisseurs")}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Fournisseur")}</TableHead>
                    <TableHead>{t("Contact")}</TableHead>
                    <TableHead>{t("Téléphone")}</TableHead>
                    <TableHead className="text-right">{t("Solde")}</TableHead>
                    <TableHead className="text-center">{t("Paiements")}</TableHead>
                    <TableHead className="text-center">{t("Actions")}</TableHead>
                    <TableHead className="text-center">{t("Historique")}</TableHead>
                  </TableRow>
                </TableHeader>

                <TableBody>
                  {paginatedCreditors.map((creditor) => {
                    const balance = parseFloat(creditor.currentBalance || "0") || 0;
                    const payments = getPaymentsForSupplier(creditor.id);
                    const isExpanded = expandedCreditor === creditor.id;

                    return (
                      <React.Fragment key={creditor.id}>
                        <TableRow>
                          <TableCell data-heading={t("Fournisseur")} className="min-w-[220px]">
                            <div className="flex flex-col gap-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium">{creditor.name}</span>
                                <Badge
                                  variant={balance >= 10000 ? "destructive" : "secondary"}
                                  className="capitalize"
                                >
                                  {balance >= 10000 ? t("Solde élevé") : t("Active")}
                                </Badge>
                              </div>
                              {creditor.email && (
                                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                                  <Mail className="h-3.5 w-3.5" />
                                  <span>{creditor.email}</span>
                                </div>
                              )}
                            </div>
                          </TableCell>

                          <TableCell data-heading={t("Contact")}>
                            {creditor.contactPerson ? (
                              <div className="flex items-center gap-2">
                                <Building2 className="h-4 w-4 text-muted-foreground" />
                                <span>{creditor.contactPerson}</span>
                              </div>
                            ) : (
                              <span className="text-muted-foreground">-</span>
                            )}
                          </TableCell>

                          <TableCell data-heading={t("Téléphone")}>
                            {creditor.phone ? (
                              <div className="flex items-center gap-2">
                                <Phone className="h-4 w-4 text-muted-foreground" />
                                <span>{creditor.phone}</span>
                              </div>
                            ) : (
                              <span className="text-muted-foreground">-</span>
                            )}
                          </TableCell>

                          <TableCell data-heading={t("Solde")} className="text-right">
                            <span
                              className={`font-semibold ${
                                balance >= 10000 ? "text-destructive" : "text-red-600"
                              }`}
                            >
                              {formatGMD(balance)}
                            </span>
                          </TableCell>

                          <TableCell data-heading={t("Paiements")} className="text-center">
                            <span className="font-medium">{payments.length}</span>
                          </TableCell>

                          <TableCell data-heading="">
                            <div className="flex flex-wrap items-center justify-center gap-2">
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={!canPay}
                                onClick={() => openPaymentDialog(creditor)}
                                data-testid={`button-pay-creditor-${creditor.id}`}
                              >
                                <HandCoins className="mr-1 h-4 w-4" />{t("Payer")}</Button>

                              {canPay && balance > 0 && (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => openPaymentDialog(creditor, balance.toFixed(2))}
                                  data-testid={`button-pay-full-creditor-${creditor.id}`}
                                >
                                  <CheckCircle2 className="mr-1 h-4 w-4" />{t("Payer intégralement")}</Button>
                              )}
                            </div>
                          </TableCell>

                          <TableCell data-heading="" className="text-center">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setExpandedCreditor(isExpanded ? null : creditor.id)
                              }
                            >
                              <History className="mr-1 h-4 w-4" />
                              {isExpanded ? t("Hide") : t("Show")}
                              {isExpanded ? (
                                <ChevronUp className="ml-1 h-4 w-4" />
                              ) : (
                                <ChevronDown className="ml-1 h-4 w-4" />
                              )}
                            </Button>
                          </TableCell>
                        </TableRow>

                        {isExpanded && (
                          <TableRow>
                            <TableCell colSpan={7} className="bg-muted/20">
                              <div className="py-2">
                                <h4 className="mb-3 text-sm font-medium">{t("Historique des paiements")}</h4>

                                {payments.length === 0 ? (
                                  <p className="text-sm text-muted-foreground">{t("Aucun paiement enregistré.")}</p>
                                ) : (
                                  <div className="overflow-x-auto rounded-md border bg-background">
                                    <Table>
                                      <TableHeader>
                                        <TableRow>
                                          <TableHead>{t("Date")}</TableHead>
                                          <TableHead>{t("Montant")}</TableHead>
                                          <TableHead>{t("Mode de paiement")}</TableHead>
                                          <TableHead>{t("Référence")}</TableHead>
                                          <TableHead>{t("Payé par")}</TableHead>
                                          <TableHead>{t("Notes")}</TableHead>
                                        </TableRow>
                                      </TableHeader>

                                      <TableBody>
                                        {payments.map((payment) => (
                                          <TableRow key={payment.id}>
                                            <TableCell>
                                              {formatPaymentDate(payment.createdAt)}
                                            </TableCell>
                                            <TableCell>
                                              {formatGMD(parseFloat(payment.amount || "0"))}
                                            </TableCell>
                                            <TableCell className="capitalize">
                                              {payment.paymentMethod
                                                ? payment.paymentMethod.replace(/_/g, " ")
                                                : "-"}
                                            </TableCell>
                                            <TableCell>{payment.referenceNumber || "-"}</TableCell>
                                            <TableCell>{payment.paidByName || "-"}</TableCell>
                                            <TableCell>{payment.notes || "-"}</TableCell>
                                          </TableRow>
                                        ))}
                                      </TableBody>
                                    </Table>
                                  </div>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        )}
                      </React.Fragment>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            {filteredCreditors.length > 0 && (
              <RecordsPager total={totalItems} page={currentPage} size={itemsPerPage} onPage={setCurrentPage} onSize={setItemsPerPage} />
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Payer un fournisseur")}</DialogTitle>
            <DialogDescription>
              {t("Record a payment made to a supplier and reduce the outstanding balance.")}
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <FormField
                control={form.control}
                name="supplierId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Fournisseur à payer")}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger data-testid="select-creditor-supplier">
                          <SelectValue placeholder={t("Choisir un fournisseur")} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {selectableCreditors.length === 0 ? (
                          <div className="px-3 py-2 text-sm text-muted-foreground">
                            {t("No suppliers with outstanding balances")}
                          </div>
                        ) : (
                          selectableCreditors.map((creditor) => (
                            <SelectItem key={creditor.id} value={creditor.id.toString()}>
                              {creditor.name} —{" "}
                              {formatGMD(parseFloat(creditor.currentBalance || "0"))}
                            </SelectItem>
                          ))
                        )}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {watchedSupplierId && (
                <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("Solde actuel")}</span>
                    <span className="font-medium text-destructive">
                      {formatGMD(selectedSupplierBalance)}
                    </span>
                  </div>
                  <div className="mt-2 flex justify-between">
                    <span className="text-muted-foreground">{t("Solde après paiement")}</span>
                    <span className="font-medium">{formatGMD(remainingAfterPayment)}</span>
                  </div>
                </div>
              )}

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
                        data-testid="input-creditor-payment-amount"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="paymentMethod"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Mode de paiement")}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger data-testid="select-creditor-payment-method">
                          <SelectValue placeholder={t("Choisir le mode")} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {paymentMethods.map((method) => (
                          <SelectItem key={method.value} value={method.value}>
                            {method.label}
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
                name="referenceNumber"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Référence (facultatif)")}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder={t("Transaction ID, cheque number, etc.")}
                        data-testid="input-creditor-reference"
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
                        placeholder={t("Add any notes about this payment...")}
                        className="resize-none"
                        data-testid="input-creditor-notes"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setIsDialogOpen(false)}>{t("Annuler")}</Button>
                <Button
                  type="submit"
                  disabled={createMutation.isPending || selectableCreditors.length === 0}
                >
                  {createMutation.isPending && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}{t("Enregistrer le paiement")}</Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
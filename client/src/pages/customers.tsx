import { RecordsPager } from "@/components/records-pager";
import { useResultsStart } from "@/hooks/use-results-start";
import { useAuth } from "@/lib/auth-context";
import { customerPhoneKey } from "@shared/customer-phone";
import { t, enumLabel } from "@/lib/language";
import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Plus, Search, Filter, Users, Phone, Mail, Edit, Trash2, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
import { formatGMD } from "@/components/currency-display";
import { Skeleton } from "@/components/ui/skeleton";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import type { Customer } from "@shared/schema";

export default function CustomersPage() {
  const [, setLocation] = useLocation();
  const {isAdmin}=useAuth();
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const resultStart=useResultsStart(currentPage,itemsPerPage,JSON.stringify([search,typeFilter]));
  const { toast } = useToast();

  const { data: customers = [], isLoading } = useQuery<Customer[]>({
    queryKey: ["/api/customers"],
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/customers/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/customers"] });
      toast({ title: t("Customer deleted successfully") });
      setDeleteId(null);
    },
    onError: () => {
      toast({ variant: "destructive", title: t("Failed to delete customer") });
    },
  });

  const filteredCustomers = useMemo(() => {
    const digits=customerPhoneKey(search);
    return customers.filter((customer) => {
      if(customer.isDefault||customer.isSystem)return false;
      const matchesSearch =
        customer.name.toLowerCase().includes(search.toLowerCase()) ||
        customer.phone.includes(search) ||
        (!!digits && customerPhoneKey(customer.phone).includes(digits)) ||
        (customer.email?.toLowerCase().includes(search.toLowerCase()) ?? false);
      const matchesType = typeFilter === "all" || customer.type === typeFilter;
      return matchesSearch && matchesType;
    });
  }, [customers, search, typeFilter]);

  // Reset page when search or filter changes
  useEffect(() => {
    setCurrentPage(1);
  }, [search, typeFilter]);

  // Pagination logic
  const totalItems = filteredCustomers.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedCustomers = filteredCustomers.slice(startIndex, endIndex);


  const customerTypeColors: Record<string, string> = {
    retail: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
    wholesale: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400",
    restaurant: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400",
    hotel: "bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-400",
    other: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400",
  };

  return (
    <div className="module-page module-customers">
      <PageHeader
        title={t("Clients")}
        description={t("Gérez les contacts, tarifs et crédits des clients.")}
        action={{
          label: t("Ajouter un client"),
          onClick: () => setLocation("/customers/new"),
          icon: Plus,
        }}
      />
      <BackDeskModuleTools moduleKey="customers" moduleLabel={t("Customers")} tables={['customers', 'customer_custom_field_values']} />

      <div className="module-tools flex flex-col sm:flex-row gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={t("Nom, téléphone ou e-mail")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
            data-testid="input-search-customers"
          />
        </div>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger aria-label={t("Type de client")} className="w-full sm:w-[180px]" data-testid="select-type-filter">
            <Filter className="h-4 w-4 mr-2" />
            <SelectValue placeholder={t("Type de client")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("Tous les types")}</SelectItem>
            <SelectItem value="retail">{t("Détail")}</SelectItem>
            <SelectItem value="wholesale">{t("Gros")}</SelectItem>
            <SelectItem value="restaurant">{t("Restaurant")}</SelectItem>
            <SelectItem value="hotel">{t("Hotel")}</SelectItem>
            <SelectItem value="other">{t("Autre")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-6">
                <Skeleton className="h-6 w-3/4 mb-2" />
                <Skeleton className="h-4 w-1/2 mb-4" />
                <Skeleton className="h-4 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filteredCustomers.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Users className="h-16 w-16 text-muted-foreground/50 mb-4" />
            <h3 className="text-lg font-medium mb-2">{t("Aucun client trouvé")}</h3>
            <p className="text-sm text-muted-foreground mb-4">
              {search || typeFilter !== "all"
                ? t("Try adjusting your search or filters")
                : t("Ajoutez votre premier client.")}
            </p>
            {!search && typeFilter === "all" && (
              <Button onClick={() => setLocation("/customers/new")}>
                <Plus className="h-4 w-4 mr-2" />{t("Ajouter un client")}</Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <div ref={resultStart} className="module-records module-cards" tabIndex={0} role="region" aria-label={t("Clients")}>
            {paginatedCustomers.map((customer) => (
              <Card
                key={customer.id}
                className="hover-elevate cursor-pointer" tabIndex={0} onKeyDown={e=>{if(e.target===e.currentTarget&&e.key==="Enter")setLocation(`/customers/${customer.id}`)}}
                onClick={() => setLocation(`/customers/${customer.id}`)}
                data-testid={`customer-card-${customer.id}`}
              >
                <CardContent className="customer-row p-6">
                  <div className="customer-name flex items-start justify-between mb-4">
                    <div>
                      <h3 className="font-semibold break-words">{customer.name}</h3>
                      {customer.contactPerson && (
                        <p className="text-sm text-muted-foreground">{customer.contactPerson}</p>
                      )}
                    </div>
                    <Badge
                      variant="outline"
                      className={`capitalize border-transparent ${customerTypeColors[customer.type]}`}
                    >
                      {enumLabel(customer.type)}
                    </Badge>
                  </div>

                  <div className="customer-contact space-y-2 text-sm">
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Phone className="h-4 w-4" />
                      {customer.phone}
                    </div>
                    {customer.email && (
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <Mail className="h-4 w-4" />
                        <span className="truncate">{customer.email}</span>
                      </div>
                    )}
                  </div>

                  <div className="customer-balance mt-4 pt-4 border-t flex items-center justify-between">
                    <div>
                      <p className="text-xs text-muted-foreground">{t("Solde")}</p>
                      <p className={`text-sm font-medium ${
                        parseFloat(customer.currentBalance) > 0 ? "text-destructive" : ""
                      }`}>
                        {formatGMD(customer.currentBalance)}
                      </p>
                    </div>
                    <div className="flex gap-1" onClick={(e) => e.stopPropagation()}>
                      <Button
                        variant="ghost"
                        size="icon"
                        onClick={() => setLocation(`/customers/${customer.id}/edit`)}
                        aria-label={t("Edit Customer")} data-testid={`button-edit-customer-${customer.id}`}
                      >
                        <Edit className="h-4 w-4" />
                      </Button>
                      {isAdmin && <Button
                        variant="ghost"
                        size="icon"
                        className="text-destructive hover:text-destructive"
                        onClick={() => setDeleteId(customer.id)}
                        aria-label={t("Delete Customer")} data-testid={`button-delete-customer-${customer.id}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          {filteredCustomers.length > 0 && (
            <RecordsPager total={totalItems} page={currentPage} size={itemsPerPage} onPage={setCurrentPage} onSize={setItemsPerPage} />
          )}
        </>
      )}

      <AlertDialog open={deleteId !== null} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Delete Customer")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Are you sure you want to delete this customer? This action cannot be undone.")}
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
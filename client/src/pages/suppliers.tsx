import { RecordsPager } from "@/components/records-pager";
import { useResultsStart } from "@/hooks/use-results-start";
import { t } from "@/lib/language";
import { useState, useEffect, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { Plus, Search, Building2, Phone, Mail, MapPin, Edit, Trash2, Package, X, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { ScrollArea } from "@/components/ui/scroll-area";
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { PageHeader } from "@/components/page-header";
import { BackDeskModuleTools } from "@/components/backdesk-module-tools";
import { Skeleton } from "@/components/ui/skeleton";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useActionAccess } from "@/lib/action-permissions";
import type { Supplier, Product, SupplierProduct } from "@shared/schema";

const supplierFormSchema = z.object({
  name: z.string().min(1, t("Supplier name is required")),
  contactPerson: z.string().optional(),
  email: z.string().email(t("Invalid email")).optional().or(z.literal("")),
  phone: z.string().optional(),
  address: z.string().optional(),
  country: z.string().optional(),
  notes: z.string().optional(),
});

type SupplierFormData = z.infer<typeof supplierFormSchema>;

type SupplierProductWithDetails = SupplierProduct & { productName: string; productSku: string };

export default function SuppliersPage() {
  const [search, setSearch] = useState("");
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [selectedProducts, setSelectedProducts] = useState<number[]>([]);
  const [productSearch, setProductSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const resultStart=useResultsStart(currentPage,itemsPerPage,JSON.stringify(search));
  const { toast } = useToast();
  const canManageSuppliers = useActionAccess("suppliers.manage").canAccess;

  const { data: suppliers = [], isLoading } = useQuery<Supplier[]>({
    queryKey: ["/api/suppliers"],
  });

  const { data: allProducts = [] } = useQuery<(Product & { currentStock: number })[]>({
    queryKey: ["/api/products"],
  });

  const { data: supplierProductsMap = {} } = useQuery<Record<number, SupplierProductWithDetails[]>>({
    queryKey: ["/api/suppliers/products-map"],
    queryFn: async () => {
      const map: Record<number, SupplierProductWithDetails[]> = {};
      await Promise.all(
        suppliers.map(async (supplier) => {
          try {
            const res = await fetch(`/api/suppliers/${supplier.id}/products`, { credentials: "include" });
            if (res.ok) {
              map[supplier.id] = await res.json();
            }
          } catch {
            map[supplier.id] = [];
          }
        })
      );
      return map;
    },
    enabled: suppliers.length > 0,
  });

  const form = useForm<SupplierFormData>({
    resolver: zodResolver(supplierFormSchema),
    defaultValues: {
      name: "",
      contactPerson: "",
      email: "",
      phone: "",
      address: "",
      country: "",
      notes: "",
    },
  });

  const openDialog = async (supplier?: Supplier) => {
    if (supplier) {
      setEditingSupplier(supplier);
      form.reset({
        name: supplier.name,
        contactPerson: supplier.contactPerson || "",
        email: supplier.email || "",
        phone: supplier.phone || "",
        address: supplier.address || "",
        country: supplier.country || "",
        notes: supplier.notes || "",
      });
      try {
        const res = await fetch(`/api/suppliers/${supplier.id}/products`, { credentials: "include" });
        if (res.ok) {
          const products: SupplierProductWithDetails[] = await res.json();
          setSelectedProducts(products.map(p => p.productId));
        }
      } catch {
        setSelectedProducts([]);
      }
    } else {
      setEditingSupplier(null);
      form.reset();
      setSelectedProducts([]);
    }
    setProductSearch("");
    setIsDialogOpen(true);
  };

  const createMutation = useMutation({
    mutationFn: async (data: SupplierFormData) => {
      if (!canManageSuppliers) throw new Error(t("You do not have permission to manage suppliers."));
      const res = await apiRequest("POST", "/api/suppliers", data);
      const supplier = await res.json();
      if (selectedProducts.length > 0) {
        await apiRequest("PUT", `/api/suppliers/${supplier.id}/products`, { productIds: selectedProducts });
      }
      return supplier;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/suppliers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/suppliers/products-map"] });
      toast({ title: t("Supplier created successfully") });
      setIsDialogOpen(false);
      form.reset();
      setSelectedProducts([]);
    },
    onError: (error: Error) => {
      toast({
        variant: "destructive",
        title: t("Failed to create supplier"),
        description: error.message || t("An error occurred"),
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (data: SupplierFormData) => {
      if (!canManageSuppliers) throw new Error(t("You do not have permission to manage suppliers."));
      const res = await apiRequest("PATCH", `/api/suppliers/${editingSupplier?.id}`, data);
      await apiRequest("PUT", `/api/suppliers/${editingSupplier?.id}/products`, { productIds: selectedProducts });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/suppliers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/suppliers/products-map"] });
      toast({ title: t("Supplier updated successfully") });
      setIsDialogOpen(false);
      setEditingSupplier(null);
      form.reset();
      setSelectedProducts([]);
    },
    onError: (error: Error) => {
      toast({
        variant: "destructive",
        title: t("Failed to update supplier"),
        description: error.message || t("An error occurred"),
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      if (!canManageSuppliers) throw new Error(t("You do not have permission to manage suppliers."));
      await apiRequest("DELETE", `/api/suppliers/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/suppliers"] });
      queryClient.invalidateQueries({ queryKey: ["/api/suppliers/products-map"] });
      toast({ title: t("Supplier deleted successfully") });
      setDeleteId(null);
    },
    onError: (error: Error) => {
      toast({ 
        variant: "destructive", 
        title: t("Failed to delete supplier"),
        description: error.message || t("An error occurred")
      });
    },
  });

  const onSubmit = (data: SupplierFormData) => {
    if (editingSupplier) {
      updateMutation.mutate(data);
    } else {
      createMutation.mutate(data);
    }
  };

  const toggleProduct = (productId: number) => {
    setSelectedProducts(prev => 
      prev.includes(productId) 
        ? prev.filter(id => id !== productId)
        : [...prev, productId]
    );
  };

  const filteredSuppliers = useMemo(() => {
    return suppliers.filter(
      (supplier) =>
        supplier.name.toLowerCase().includes(search.toLowerCase()) ||
        supplier.country?.toLowerCase().includes(search.toLowerCase()) ||
        supplier.contactPerson?.toLowerCase().includes(search.toLowerCase())
    );
  }, [suppliers, search]);

  // Reset page when search changes
  useEffect(() => {
    setCurrentPage(1);
  }, [search]);

  // Pagination logic
  const totalItems = filteredSuppliers.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedSuppliers = filteredSuppliers.slice(startIndex, endIndex);


  const filteredProducts = allProducts.filter(
    (product) =>
      product.name.toLowerCase().includes(productSearch.toLowerCase()) ||
      product.sku.toLowerCase().includes(productSearch.toLowerCase())
  );

  return (
    <div className="module-page module-suppliers">
      <PageHeader
        title={t("Fournisseurs")}
        description={t("Gérez les fournisseurs et leurs articles.")}
        action={canManageSuppliers ? {
          label: t("Ajouter un fournisseur"),
          onClick: () => openDialog(),
          icon: Plus,
        } : undefined}
      />
      <BackDeskModuleTools moduleKey="suppliers" moduleLabel={t("Suppliers")} tables={['suppliers', 'supplier_products', 'shipments']} />

      <div className="module-tools relative w-full max-w-md">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder={t("Rechercher un fournisseur…")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="pl-9"
          data-testid="input-search-suppliers"
        />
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
      ) : filteredSuppliers.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Building2 className="h-16 w-16 text-muted-foreground/50 mb-4" />
            <h3 className="text-lg font-medium mb-2">{t("Aucun fournisseur trouvé")}</h3>
            <p className="text-sm text-muted-foreground mb-4">
              {search ? t("Try a different search term") : t("Add your first supplier")}
            </p>
            {!search && canManageSuppliers && (
              <Button onClick={() => openDialog()} data-testid="button-add-first-supplier">
                <Plus className="h-4 w-4 mr-2" />{t("Ajouter un fournisseur")}</Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <div ref={resultStart} className="module-records module-cards" tabIndex={0} role="region" aria-label={t("Fournisseurs")}>
            {paginatedSuppliers.map((supplier) => {
              const supplierProds = supplierProductsMap[supplier.id] || [];
              return (
                <Card
                  key={supplier.id}
                  className="hover-elevate"
                  data-testid={`supplier-card-${supplier.id}`}
                >
                  <CardContent className="p-6">
                    <div className="flex items-start justify-between mb-4 gap-2">
                      <div className="min-w-0">
                        <h3 className="font-medium truncate">{supplier.name}</h3>
                        {supplier.contactPerson && (
                          <p className="text-sm text-muted-foreground truncate">
                            {supplier.contactPerson}
                          </p>
                        )}
                      </div>
                      {supplier.country && (
                        <Badge variant="outline" className="shrink-0">{supplier.country}</Badge>
                      )}
                    </div>

                    <div className="space-y-2 text-sm">
                      {supplier.phone && (
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <Phone className="h-4 w-4 shrink-0" />
                          <span className="truncate">{supplier.phone}</span>
                        </div>
                      )}
                      {supplier.email && (
                        <div className="flex items-center gap-2 text-muted-foreground">
                          <Mail className="h-4 w-4 shrink-0" />
                          <span className="truncate">{supplier.email}</span>
                        </div>
                      )}
                      {supplier.address && (
                        <div className="flex items-start gap-2 text-muted-foreground">
                          <MapPin className="h-4 w-4 shrink-0 mt-0.5" />
                          <span className="line-clamp-2">{supplier.address}</span>
                        </div>
                      )}
                    </div>

                    {supplierProds.length > 0 && (
                      <div className="mt-4 pt-3 border-t">
                        <div className="flex items-center gap-1 mb-2 text-sm font-medium">
                          <Package className="h-4 w-4" />
                          {t("Products Supplied (")}{supplierProds.length})
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {supplierProds.slice(0, 4).map((sp) => (
                            <Badge key={sp.productId} variant="secondary" className="text-xs">
                              {sp.productName}
                            </Badge>
                          ))}
                          {supplierProds.length > 4 && (
                            <Badge variant="outline" className="text-xs">
                              +{supplierProds.length - 4} {t("more")}
                            </Badge>
                          )}
                        </div>
                      </div>
                    )}

                    {canManageSuppliers && (
                      <div className="mt-4 pt-4 border-t flex justify-end gap-1">
                        <Button aria-label={t("Edit")}
                          variant="ghost"
                          size="icon"
                          onClick={() => openDialog(supplier)}
                          data-testid={`button-edit-supplier-${supplier.id}`}
                        >
                          <Edit className="h-4 w-4" />
                        </Button>
                        <Button aria-label={t("Delete")}
                          variant="ghost"
                          size="icon"
                          className="text-destructive hover:text-destructive"
                          onClick={() => setDeleteId(supplier.id)}
                          data-testid={`button-delete-supplier-${supplier.id}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
          {filteredSuppliers.length > 0 && (
            <RecordsPager total={totalItems} page={currentPage} size={itemsPerPage} onPage={setCurrentPage} onSize={setItemsPerPage} />
          )}
        </>
      )}

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="w-[min(96vw,860px)] overflow-y-auto p-0 sm:max-w-none">
          <DialogHeader className="border-b bg-muted/30 px-4 py-3 sm:px-5">
            <DialogTitle>
              {editingSupplier ? t("Edit Supplier") : t("Add Supplier")}
            </DialogTitle>
            <DialogDescription>
              {editingSupplier ? t("Update supplier information and products") : t("Add a new supplier to your network")}
            </DialogDescription>
          </DialogHeader>

          <div className="p-4 sm:p-5">
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-4 lg:grid-cols-[1fr_.95fr]">
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Raison sociale")}</FormLabel>
                      <FormControl>
                        <Input placeholder={t("Nom du fournisseur")} data-testid="input-supplier-name" {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="contactPerson"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Personne à contacter")}</FormLabel>
                        <FormControl>
                          <Input placeholder={t("Nom")} data-testid="input-contact" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="country"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Pays")}</FormLabel>
                        <FormControl>
                          <Input placeholder={t("Pays")} data-testid="input-country" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <FormField
                    control={form.control}
                    name="phone"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Téléphone")}</FormLabel>
                        <FormControl>
                          <Input placeholder={t("Numéro de téléphone")} data-testid="input-phone" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={form.control}
                    name="email"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("E-mail")}</FormLabel>
                        <FormControl>
                          <Input type="email" placeholder={t("E-mail")} data-testid="input-email" {...field} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>

                <FormField
                  control={form.control}
                  name="address"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Adresse")}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t("Adresse complète")}
                          className="resize-none"
                          data-testid="input-address"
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
                      <FormLabel>{t("Notes")}</FormLabel>
                      <FormControl>
                        <Textarea
                          placeholder={t("Notes complémentaires…")}
                          className="resize-none"
                          data-testid="input-notes"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="space-y-3">
                  <FormLabel>{t("Produits fournis")}</FormLabel>
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      placeholder={t("Rechercher des produits…")}
                      value={productSearch}
                      onChange={(e) => setProductSearch(e.target.value)}
                      className="pl-9"
                      data-testid="input-search-products"
                    />
                  </div>

                  {selectedProducts.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {selectedProducts.map((productId) => {
                        const product = allProducts.find(p => p.id === productId);
                        return product ? (
                          <Badge key={productId} variant="secondary" className="gap-1">
                            {product.name}
                            <button aria-label={t("Remove")}
                              type="button"
                              onClick={() => toggleProduct(productId)}
                              className="ml-1 hover:text-destructive"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        ) : null;
                      })}
                    </div>
                  )}

                  <div className="max-h-44 overflow-y-auto rounded-md border">
                    {filteredProducts.length === 0 ? (
                      <div className="p-4 text-center text-muted-foreground text-sm">{t("Aucun produit trouvé")}</div>
                    ) : (
                      <div className="divide-y">
                        {filteredProducts.map((product) => (
                          <label
                            key={product.id}
                            className="flex items-center gap-3 p-3 hover:bg-muted/50 cursor-pointer"
                          >
                            <Checkbox
                              aria-label={product.name}
                              checked={selectedProducts.includes(product.id)}
                              onCheckedChange={() => toggleProduct(product.id)}
                              data-testid={`checkbox-product-${product.id}`}
                            />
                            <div className="flex-1 min-w-0">
                              <div className="font-medium truncate">{product.name}</div>
                              <div className="text-xs text-muted-foreground">{product.sku}</div>
                            </div>
                            {selectedProducts.includes(product.id) && (
                              <Check className="h-4 w-4 text-primary shrink-0" />
                            )}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </form>
            </Form>
          </div>

          <div className="border-t bg-background px-4 py-3 sm:px-5">
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button type="button" variant="outline" onClick={() => setIsDialogOpen(false)} className="w-full sm:w-auto">{t("Annuler")}</Button>
              <Button
                type="submit"
                onClick={form.handleSubmit(onSubmit)}
                disabled={!canManageSuppliers || createMutation.isPending || updateMutation.isPending}
                data-testid="button-submit-supplier"
                className="w-full sm:w-auto"
              >
                {createMutation.isPending || updateMutation.isPending ? t("Saving...") : (editingSupplier ? t("Update") : t("Add"))}{t("Fournisseur")}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteId !== null} onOpenChange={() => setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Supprimer le fournisseur")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Are you sure you want to delete this supplier? This action cannot be undone.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Annuler")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteId && deleteMutation.mutate(deleteId)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              data-testid="button-confirm-delete"
            >{t("Supprimer")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
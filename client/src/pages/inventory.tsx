import { amount, quantity as amountOf, unitName } from "@/lib/units";
import { useActionAccess } from "@/lib/action-permissions";
import { RecordsPager } from "@/components/records-pager";
import { useResultsStart } from "@/hooks/use-results-start";
import { t } from "@/lib/language";
import { useState, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import {
  Plus,
  Search,
  Warehouse,
  Package,
  AlertTriangle,
  RefreshCw,
  Copy,
  Sparkles,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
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
  FormDescription,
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
import { DataTable } from "@/components/data-table";
import { formatGMD } from "@/components/currency-display";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { format, differenceInDays } from "date-fns";
import type { InventoryBatch, Product, Supplier } from "@shared/schema";
import { buildUnitSummary, formatStockWithConversions } from "@shared/unit-config";

interface BatchWithProduct extends InventoryBatch {
  productName: string;
  productSku: string;
  unit: string;
  subUnitName?: string | null;
  subUnitsPerUnit?: string | null;
  weightUnit?: string | null;
  weightPerUnit?: string | null;
}

interface ProductWithStock extends Product {
  currentStock: number;
}

const batchFormSchema = z.object({
  productId: z.string().min(1, t("Product is required")),
  supplierId: z.string().optional(),
  batchNumber: z.string().optional(),
  quantity: z.string().min(1, t("Quantity is required")),
  costPrice: z.string().min(1, t("Cost price is required")),
  totalCost: z.string().min(1, t("Total cost is required")),
  amountPaid: z.string().min(1, t("Amount paid is required")),
  expiryDate: z.string().optional(),
  notes: z.string().optional(),
});

type BatchFormData = z.infer<typeof batchFormSchema>;

function generateFrontendBatchPreview(
  productId: string,
  productSku?: string,
): string {
  const now = new Date();

  const pad = (n: number) => String(n).padStart(2, "0");

  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;

  const productRef = productSku
    ? productSku.replace(/[^A-Z0-9]/gi, "").toUpperCase().slice(0, 6)
    : `P${String(productId).padStart(4, "0")}`;

  // Preview only. Final unique sequence should come from backend.
  const sequence = "001";

  return `DF-${productRef}-${date}-${time}-...`;
}

const defaultFormValues: BatchFormData = {
  productId: "",
  supplierId: "",
  batchNumber: "",
  quantity: "",
  costPrice: "",
  totalCost: "",
  amountPaid: "0",
  expiryDate: "",
  notes: "",
};

export default function InventoryPage() {
  const canReceive = useActionAccess("stock.create_movement").canAccess;
  const [search, setSearch] = useState("");
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const resultStart=useResultsStart(currentPage,itemsPerPage,JSON.stringify(search));
  const { toast } = useToast();

  const { data: batches = [], isLoading } = useQuery<BatchWithProduct[]>({
    queryKey: ["/api/inventory/batches"],
  });

  const { data: products = [] } = useQuery<ProductWithStock[]>({
    queryKey: ["/api/products"],
  });

  const { data: suppliers = [] } = useQuery<Supplier[]>({
    queryKey: ["/api/suppliers"],
  });

  const form = useForm<BatchFormData>({
    resolver: zodResolver(batchFormSchema),
    defaultValues: defaultFormValues,
  });

  const selectedProductId = form.watch("productId");
  const selectedProduct = products.find(
    (p) => p.id.toString() === selectedProductId,
  );
  const selectedProductSummary = selectedProduct
    ? buildUnitSummary(selectedProduct)
    : [];

  const watchedQuantity = form.watch("quantity");
  const watchedCostPrice = form.watch("costPrice");
  const watchedTotalCost = form.watch("totalCost");
  const watchedAmountPaid = form.watch("amountPaid");

  useEffect(() => {
    if (!selectedProductId) {
      form.setValue("batchNumber", "");
      return;
    }

    const preview = generateFrontendBatchPreview(
      selectedProductId,
      selectedProduct?.sku,
    );

    form.setValue("batchNumber", preview);
  }, [selectedProductId, selectedProduct?.sku, form]);

  useEffect(() => {
    const qty = parseFloat(watchedQuantity || "0") || 0;
    const cost = parseFloat(watchedCostPrice || "0") || 0;
    const calculatedTotal = qty * cost;

    if (qty > 0 && cost >= 0) {
      form.setValue("totalCost", calculatedTotal.toFixed(2), {
        shouldValidate: true,
      });
    } else {
      form.setValue("totalCost", "", {
        shouldValidate: true,
      });
    }
  }, [watchedQuantity, watchedCostPrice, form]);

  const totalCostValue = parseFloat(watchedTotalCost || "0") || 0;
  const amountPaidValue = parseFloat(watchedAmountPaid || "0") || 0;
  const remainingBalance = Math.max(0, totalCostValue - amountPaidValue);

  const paymentStatus =
    remainingBalance <= 0
      ? "paid"
      : amountPaidValue > 0
        ? "partial"
        : "credit";

  const createMutation = useMutation({
    mutationFn: async (data: BatchFormData) => {
      const selectedProd = products.find(
        (p) => p.id.toString() === data.productId,
      );

      const previewBatchNumber =
        data.batchNumber ||
        generateFrontendBatchPreview(data.productId, selectedProd?.sku);

      const totalCost = parseFloat(data.totalCost || "0") || 0;
      const amountPaid = parseFloat(data.amountPaid || "0") || 0;
      const remainingBalance = Math.max(0, totalCost - amountPaid);

      const paymentStatus =
        remainingBalance <= 0
          ? "paid"
          : amountPaid > 0
            ? "partial"
            : "credit";

      const res = await apiRequest("POST", "/api/inventory/batches", {
        productId: parseInt(data.productId, 10),
        supplierId: data.supplierId ? parseInt(data.supplierId, 10) : null,
        batchNumber: previewBatchNumber,
        quantity: data.quantity,
        remainingQuantity: data.quantity,
        costPrice: data.costPrice,
        totalCost: data.totalCost,
        amountPaid: data.amountPaid,
        remainingBalance: remainingBalance.toFixed(2),
        paymentStatus,
        expiryDate: data.expiryDate || undefined,
        notes: data.notes || undefined,
      });

      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/inventory/batches"] });
      queryClient.invalidateQueries({ queryKey: ["/api/products"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/stats"] });

      toast({
        title: t("Inventory batch added successfully"),
        description: `Batch ${data.batchNumber} created and stock updated`,
      });

      setIsDialogOpen(false);
      form.reset(defaultFormValues);
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to add batch"),
        description: error?.message || t("Something went wrong"),
      });
    },
  });

  const handleRegenerateBatchNumber = () => {
    if (!selectedProductId) return;

    const preview = generateFrontendBatchPreview(
      selectedProductId,
      selectedProduct?.sku,
    );

    form.setValue("batchNumber", preview);

    toast({
      title: t("Batch preview refreshed"),
      description: t("Final batch number will be generated by the server"),
    });
  };

  const handleCopyBatchNumber = async () => {
    const batchNumber = form.getValues("batchNumber");

    if (!batchNumber) return;

    try {
      await navigator.clipboard.writeText(batchNumber);
      toast({
        title: t("Copied to clipboard"),
        description: t("Batch number copied"),
      });
    } catch {
      toast({
        variant: "destructive",
        title: t("Copy failed"),
        description: t("Unable to copy batch number"),
      });
    }
  };

  const filteredBatches = batches.filter((batch) => {
    const term = search.toLowerCase();
    return (
      batch.productName.toLowerCase().includes(term) ||
      batch.batchNumber.toLowerCase().includes(term) ||
      batch.productSku.toLowerCase().includes(term)
    );
  });

  // Pagination logic
  const totalItems = filteredBatches.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedBatches = filteredBatches.slice(startIndex, endIndex);

  // Reset page when search or itemsPerPage changes
  useEffect(() => {
    setCurrentPage(1);
  }, [search, itemsPerPage]);


  const getExpiryStatus = (expiryDate: Date | null) => {
    if (!expiryDate) return null;

    const days = differenceInDays(new Date(expiryDate), new Date());

    if (days < 0) return { status: "expired", label: t("Expired") };
    if (days <= 7) return { status: "critical", label: `${days}d left` };
    if (days <= 30) return { status: "warning", label: `${days}d left` };

    return null;
  };

  const columns = [
    {
      key: "product",
      header: t("Produit"),
      render: (batch: BatchWithProduct) => (
        <div>
          <p className="font-medium">{batch.productName}</p>
          <p className="text-xs text-muted-foreground">{batch.productSku}</p>
        </div>
      ),
    },
    {
      key: "batchNumber",
      header: t("N° de lot"),
      render: (batch: BatchWithProduct) => (
        <div className="flex flex-col">
          <Badge variant="outline" className="font-mono text-xs">
            {batch.batchNumber}
          </Badge>
        </div>
      ),
    },
    {
      key: "quantity",
      header: t("Restant"),
      render: (batch: BatchWithProduct) => (
        <div>
          <div>
            {amountOf(batch.remainingQuantity)} / {amount(batch.quantity, batch.unit)}
          </div>
          {(batch.subUnitName || batch.weightPerUnit) && <div className="text-xs text-muted-foreground">
            {formatStockWithConversions(parseFloat(batch.remainingQuantity || "0"), batch, unitName)}
          </div>}
        </div>
      ),
    },
    {
      key: "costPrice",
      header: t("Coût"),
      render: (batch: BatchWithProduct) => formatGMD(batch.costPrice),
    },
    {
      key: "expiryDate",
      header: t("Expiration"),
      render: (batch: BatchWithProduct) => {
        if (!batch.expiryDate) {
          return <span className="text-muted-foreground">-</span>;
        }

        const expiry = getExpiryStatus(batch.expiryDate);

        return (
          <div className="flex items-center gap-2">
            <span>{format(new Date(batch.expiryDate), "PP")}</span>
            {expiry && (
              <Badge
                variant="outline"
                className={
                  expiry.status === "expired"
                    ? "border-transparent bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
                    : expiry.status === "critical"
                      ? "border-transparent bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400"
                      : "border-transparent bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400"
                }
              >
                {expiry.label}
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      key: "receivedDate",
      header: t("Réception"),
      render: (batch: BatchWithProduct) =>
        format(new Date(batch.receivedDate), "PP"),
    },
  ];

  const totalValue = batches.reduce((sum, batch) => {
    return (
      sum + parseFloat(batch.remainingQuantity) * parseFloat(batch.costPrice)
    );
  }, 0);

  const lowStockCount = products.filter(
    (p) => (p.currentStock || 0) <= (p.lowStockThreshold || 0),
  ).length;

  const expiringCount = batches.filter((b) => {
    if (!b.expiryDate) return false;
    const days = differenceInDays(new Date(b.expiryDate), new Date());
    return days >= 0 && days <= 7;
  }).length;

  return (
    <div className="module-page module-inventory">
      <PageHeader
        title={t("Inventaire")}
        description={t("Consultez les quantités en stock et enregistrez les arrivages.")}
        action={canReceive && {
          label: t("Entrée de stock"),
          onClick: () => setIsDialogOpen(true),
          icon: Plus,
        }}
      />
      <BackDeskModuleTools moduleKey="stock_movements" moduleLabel={t("Stock Movements")} tables={['inventory_batches', 'stock_movements', 'reserved_inventory']} />

      <div className="module-summary grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Card>
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-primary/10 sm:h-12 sm:w-12">
                <Warehouse className="h-5 w-5 text-primary sm:h-6 sm:w-6" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs text-muted-foreground sm:text-sm">{t("Valeur totale")}</p>
                <p
                  className="truncate text-lg font-bold sm:text-2xl"
                  data-testid="text-total-value"
                >
                  {formatGMD(totalValue)}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-yellow-100 dark:bg-yellow-900/30 sm:h-12 sm:w-12">
                <Package className="h-5 w-5 text-yellow-600 dark:text-yellow-400 sm:h-6 sm:w-6" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs text-muted-foreground sm:text-sm">{t("Stock faible")}</p>
                <p
                  className="text-lg font-bold sm:text-2xl"
                  data-testid="text-low-stock"
                >
                  {lowStockCount}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="col-span-2 lg:col-span-1">
          <CardContent className="p-4 sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-orange-100 dark:bg-orange-900/30 sm:h-12 sm:w-12">
                <AlertTriangle className="h-5 w-5 text-orange-600 dark:text-orange-400 sm:h-6 sm:w-6" />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs text-muted-foreground sm:text-sm">{t("Expiration proche")}</p>
                <p
                  className="text-lg font-bold sm:text-2xl"
                  data-testid="text-expiring"
                >
                  {expiringCount}
                </p>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="module-tools relative">
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          placeholder={t("Rechercher un lot…")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="max-w-md pl-9"
          data-testid="input-search-inventory"
        />
      </div>

      {!isLoading && filteredBatches.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Warehouse className="mb-4 h-16 w-16 text-muted-foreground/50" />
            <h3 className="mb-2 text-lg font-medium">{t("Aucun stock enregistré")}</h3>
            <p className="mb-4 text-sm text-muted-foreground">
              {search
                ? t("Try a different search term")
                : t("Add your first inventory batch")}
            </p>

            {!search && (
              <Button disabled={!canReceive} onClick={() => setIsDialogOpen(true)}>
                <Plus className="mr-2 h-4 w-4" />{t("Entrée de stock")}</Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <>
          <div ref={resultStart} className="module-records" tabIndex={0} role="region" aria-label={t("Inventaire")}>
          <DataTable
            data={paginatedBatches}
            columns={columns}
            isLoading={isLoading}
            getRowId={(batch) => batch.id}
            emptyMessage="No inventory batches found"
          />
          </div>

          {!isLoading && filteredBatches.length > 0 && (
            <RecordsPager total={totalItems} page={currentPage} size={itemsPerPage} onPage={setCurrentPage} onSize={setItemsPerPage} />
          )}
        </>
      )}

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader className="border-b bg-background pb-4">
            <DialogTitle>{t("Enregistrer un arrivage")}</DialogTitle>
            <DialogDescription>{t("Enregistrez un arrivage. Le stock et son historique seront mis à jour automatiquement.")}</DialogDescription>
          </DialogHeader>

          <div className="min-w-0">
            <Form {...form}>
              <form
                onSubmit={form.handleSubmit((data) =>
                  createMutation.mutate(data),
                )}
                className="space-y-6 pr-1"
              >
                <div className="grid gap-6 lg:grid-cols-2">
                  <div className="space-y-6">
                    <Card>
                      <CardHeader>
                        <CardTitle className="flex items-center gap-2 text-lg">
                          {t("Product & Batch Details")}
                          <Badge
                            variant="outline"
                            className="flex items-center gap-1"
                          >
                            <Sparkles className="h-3 w-3" />{t("N° de lot automatique")}</Badge>
                        </CardTitle>
                      </CardHeader>

                      <CardContent className="space-y-4">
                        <FormField
                          control={form.control}
                          name="productId"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t("Produit *")}</FormLabel>
                              <Select
                                onValueChange={field.onChange}
                                value={field.value}
                              >
                                <FormControl>
                                  <SelectTrigger data-testid="select-product">
                                    <SelectValue placeholder={t("Choisir un produit")} />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  {products.map((product) => (
                                    <SelectItem
                                      key={product.id}
                                      value={product.id.toString()}
                                    >
                                      {product.name} ({product.sku}) -{" "}
                                      {amount(product.currentStock, product.unit)}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {selectedProduct && (
                                <div className="space-y-1 text-sm text-muted-foreground">
                                  <FormDescription>{t("Stock actuel :")}{selectedProduct.currentStock}{" "}
                                    {unitName(selectedProduct.unit)}
                                  </FormDescription>
                                  {selectedProductSummary.map((item) => (
                                    <div key={item}>{item}</div>
                                  ))}
                                </div>
                              )}
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="supplierId"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t("Fournisseur")}</FormLabel>
                              <Select
                                onValueChange={field.onChange}
                                value={field.value}
                              >
                                <FormControl>
                                  <SelectTrigger data-testid="select-supplier">
                                    <SelectValue placeholder={t("Choisir un fournisseur (facultatif)")} />
                                  </SelectTrigger>
                                </FormControl>
                                <SelectContent>
                                  {suppliers.map((supplier) => (
                                    <SelectItem
                                      key={supplier.id}
                                      value={supplier.id.toString()}
                                    >
                                      {supplier.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              <FormDescription>
                                {t("Choose the supplier if this stock was received from a supplier or on credit.")}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="batchNumber"
                          render={({ field }) => (
                            <FormItem>
                              <div className="flex items-center justify-between">
                                <FormLabel>{t("N° de lot *")}</FormLabel>
                                <span className="text-sm font-medium text-green-600">{t("Généré automatiquement")}</span>
                              </div>

                              <div className="flex gap-2">
                                <FormControl>
                                  <Input
                                    placeholder={t("Choisissez d'abord un produit")}
                                    data-testid="input-batch-number"
                                    {...field}
                                    readOnly
                                    className="cursor-not-allowed bg-muted/50 font-mono"
                                  />
                                </FormControl>

                                {selectedProductId && (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="outline"
                                    onClick={handleRegenerateBatchNumber}
                                    title={t("Régénérer le numéro de lot")}
                                  >
                                    <RefreshCw className="h-4 w-4" />
                                  </Button>
                                )}

                                {field.value && (
                                  <Button
                                    type="button"
                                    size="icon"
                                    variant="outline"
                                    onClick={handleCopyBatchNumber}
                                    title={t("Copier")}
                                  >
                                    <Copy className="h-4 w-4" />
                                  </Button>
                                )}
                              </div>

                              <FormDescription>
                                {t("Format: DF-[PRODUCT]-YYYYMMDD-HHMMSS-[SEQ]")}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <div className="grid grid-cols-2 gap-4">
                          <FormField
                            control={form.control}
                            name="quantity"
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>{t("Quantité *")}</FormLabel>
                                <FormControl>
                                  <div className="relative">
                                    <Input
                                      type="number"
                                      step="0.01"
                                      min="0.01"
                                      placeholder="0.00"
                                      data-testid="input-quantity"
                                      className="pr-16"
                                      {...field}
                                    />
                                    {selectedProduct && (
                                      <div className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                                        {unitName(selectedProduct.unit)}
                                      </div>
                                    )}
                                  </div>
                                </FormControl>
                                <FormMessage />
                              </FormItem>
                            )}
                          />

                          <FormField
                            control={form.control}
                            name="costPrice"
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>{t("Prix d'achat unitaire *")}</FormLabel>
                                <FormControl>
                                  <div className="relative">
                                    <Input
                                      type="number"
                                      step="0.01"
                                      min="0.01"
                                      placeholder="0.00"
                                      data-testid="input-cost"
                                      className="pr-12"
                                      {...field}
                                    />
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                                      XOF
                                    </div>
                                  </div>
                                </FormControl>
                                <FormMessage />
                              </FormItem>
                            )}
                          />

                          <FormField
                            control={form.control}
                            name="totalCost"
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>{t("Coût total *")}</FormLabel>
                                <FormControl>
                                  <div className="relative">
                                    <Input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      placeholder="0.00"
                                      data-testid="input-total-cost"
                                      className="pr-12"
                                      {...field}
                                    />
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                                      XOF
                                    </div>
                                  </div>
                                </FormControl>
                                <FormDescription>
                                  {t("Auto-calculated from quantity × cost price.")}
                                </FormDescription>
                                <FormMessage />
                              </FormItem>
                            )}
                          />

                          <FormField
                            control={form.control}
                            name="amountPaid"
                            render={({ field }) => (
                              <FormItem>
                                <FormLabel>{t("Montant versé *")}</FormLabel>
                                <FormControl>
                                  <div className="relative">
                                    <Input
                                      type="number"
                                      step="0.01"
                                      min="0"
                                      placeholder="0.00"
                                      data-testid="input-amount-paid"
                                      className="pr-12"
                                      {...field}
                                    />
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">
                                      XOF
                                    </div>
                                  </div>
                                </FormControl>
                                <FormDescription>
                                  {t("Enter 0 for full supplier credit, or part of the amount for partial payment.")}
                                </FormDescription>
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                        </div>
                      </CardContent>
                    </Card>
                  </div>

                  <div className="space-y-6">
                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">{t("Informations complémentaires")}</CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        <FormField
                          control={form.control}
                          name="expiryDate"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t("Date d'expiration")}</FormLabel>
                              <FormControl>
                                <Input
                                  type="date"
                                  data-testid="input-expiry"
                                  {...field}
                                  min={new Date().toISOString().split("T")[0]}
                                />
                              </FormControl>
                              <FormDescription>
                                {t("Optional - Products without expiry dates are considered non-perishable")}
                              </FormDescription>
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
                                  placeholder={t("Additional notes (supplier info, quality notes, storage instructions, etc.)")}
                                  className="min-h-[120px] resize-none"
                                  data-testid="input-notes"
                                  {...field}
                                />
                              </FormControl>
                              <FormDescription>
                                {t("Optional - For internal reference only")}
                              </FormDescription>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </CardContent>
                    </Card>

                    <Card>
                      <CardHeader>
                        <CardTitle className="text-lg">{t("Résumé de l'arrivage")}</CardTitle>
                      </CardHeader>
                      <CardContent>
                        <div className="space-y-2 text-sm">
                          {selectedProduct && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">{t("Produit :")}</span>
                              <span className="font-medium">
                                {selectedProduct.name}
                              </span>
                            </div>
                          )}

                          {form.watch("batchNumber") && (
                            <div className="flex justify-between gap-4">
                              <span className="text-muted-foreground">
                                {t("Batch #:")}
                              </span>
                              <span className="break-all text-right font-mono font-medium">
                                {form.watch("batchNumber")}
                              </span>
                            </div>
                          )}

                          {form.watch("quantity") && (
                            <>
                              <div className="flex justify-between">
                                <span className="text-muted-foreground">{t("Quantité :")}</span>
                                <span className="font-medium">
                                  {form.watch("quantity")} {selectedProduct?.unit}
                                </span>
                              </div>
                              {selectedProduct && (
                                <div className="flex justify-between gap-4">
                                  <span className="text-muted-foreground">{t("Équivalent")}</span>
                                  <span className="font-medium text-right">
                                    {formatStockWithConversions(parseFloat(form.watch("quantity") || "0"), selectedProduct, unitName)}
                                  </span>
                                </div>
                              )}
                            </>
                          )}

                          {form.watch("costPrice") && form.watch("quantity") && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">{t("Coût total :")}</span>
                              <span className="font-medium">
                                {formatGMD(
                                  (
                                    parseFloat(form.watch("totalCost") || "0") ||
                                    0
                                  ).toString(),
                                )}
                              </span>
                            </div>
                          )}

                          <div className="space-y-2 rounded-lg border bg-muted/30 p-3 text-sm">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">{t("État du paiement")}</span>
                              <span className="font-medium capitalize">
                                {paymentStatus}
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">{t("Solde restant")}</span>
                              <span className="font-medium text-red-600">
                                {formatGMD(remainingBalance.toString())}
                              </span>
                            </div>
                          </div>

                          {form.watch("expiryDate") && (
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">
                                {t("Expiry Date:")}
                              </span>
                              <span className="font-medium">
                                {new Date(
                                  form.watch("expiryDate")!,
                                ).toLocaleDateString()}
                              </span>
                            </div>
                          )}
                        </div>
                      </CardContent>
                    </Card>
                  </div>
                </div>

                <div className="sticky bottom-0 border-t bg-background pt-4">
                  <div className="flex items-center justify-between gap-4">
                    <div className="text-sm text-muted-foreground">
                      <div className="flex items-center gap-2">
                        <Sparkles className="h-4 w-4" />
                        {t("Batch number is auto-generated based on product and time")}
                      </div>
                    </div>

                    <div className="flex justify-end gap-3">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => {
                          setIsDialogOpen(false);
                          form.reset(defaultFormValues);
                        }}
                      >{t("Annuler")}</Button>

                      <Button
                        type="submit"
                        disabled={
                          createMutation.isPending || !form.watch("productId")
                        }
                        data-testid="button-submit-batch"
                      >
                        {createMutation.isPending ? t("Adding...") : t("Add Batch")}
                      </Button>
                    </div>
                  </div>
                </div>
              </form>
            </Form>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
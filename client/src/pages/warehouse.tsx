import { serverText } from "@/lib/server-text";
import { amount, quantity as amountOf, unitName } from "@/lib/units";
import { RecordsPager } from "@/components/records-pager";
import { useResultsStart } from "@/hooks/use-results-start";
import { t } from "@/lib/language";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format } from "date-fns";
import { formatGMD } from "@/components/currency-display";
import {
  ArrowLeftRight,
  Plus,
  Loader2,
  ArrowDownCircle,
  ArrowUpCircle,
  RefreshCw,
  RotateCcw,
  AlertTriangle,
  Package,
  Search,
  Download,
  X,
  Layers3,
  Boxes,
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
import { PageHeader } from "@/components/page-header";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useActionAccess } from "@/lib/action-permissions";
import type { Product } from "@shared/schema";

interface ProductWithStock extends Omit<Product, "costPrice"> {
  currentStock?: string | number;
  costPrice?: string | number;
}

interface InventoryBatchSummary {
  id: number;
  productId: number;
  batchNumber?: string | null;
  quantity?: string | number;
  remainingQuantity?: string | number;
  costPrice?: string | number;
  purchaseDate?: string | null;
  expiryDate?: string | null;
}

interface StockMovement {
  id: number;
  productId: number;
  batchId: number | null;
  movementType: string;
  quantity: string;
  unitCost: string;
  totalValue: string;
  referenceNumber: string | null;
  referenceType: string | null;
  reason: string | null;
  notes: string | null;
  createdBy: number | null;
  createdAt: string | Date;
  productName?: string;
  productUnit?: string;
  batchNumber?: string | null;
  createdByName?: string;
}

const movementTypes = [
  { value: "in", label: t("Entrée de stock"), icon: ArrowDownCircle, color: "text-green-600" },
  { value: "out", label: t("Sortie de stock"), icon: ArrowUpCircle, color: "text-red-600" },
  { value: "adjustment", label: t("Ajustement"), icon: RefreshCw, color: "text-blue-600" },
  { value: "transfer", label: t("Transfert"), icon: ArrowLeftRight, color: "text-purple-600" },
  { value: "return", label: t("Retour"), icon: RotateCcw, color: "text-orange-600" },
  { value: "damage", label: t("Produit endommagé"), icon: AlertTriangle, color: "text-yellow-600" },
] as const;

const quickReasons: Record<string, string[]> = {
  in: ["New stock received", "Supplier delivery", "Opening balance"],
  out: ["Warehouse issue", "Internal usage", "Manual stock release"],
  adjustment: ["Physical count correction", "System reconciliation", "Stock recount"],
  transfer: ["Store transfer", "Branch movement", "Warehouse relocation"],
  return: ["Customer return", "Supplier return received", "Returned good stock"],
  damage: ["Broken item", "Expired stock", "Spoilage/loss"],
};

const stockMovementSchema = z.object({
  productId: z.string().min(1, t("Product is required")),
  batchId: z.string().optional(),
  movementType: z.enum(["in", "out", "adjustment", "transfer", "return", "damage"]),
  quantity: z.string().min(1, t("Quantity is required")).refine((value) => parseNumber(value) > 0, t("Quantity must be greater than 0")),
  unitCost: z.string().min(1, t("Unit cost is required")).refine((value) => parseNumber(value) >= 0, t("Unit cost must be 0 or greater")),
  reason: z.string().optional(),
  notes: z.string().optional(),
  referenceNumber: z.string().optional(),
  referenceType: z.string().optional(),
});

type StockMovementForm = z.infer<typeof stockMovementSchema>;

const parseNumber = (value: string | number | null | undefined) => {
  const parsed = parseFloat(String(value ?? "0"));
  return Number.isFinite(parsed) ? parsed : 0;
};

const signedMovementTypes = {
  in: 1,
  return: 1,
  out: -1,
  transfer: -1,
  damage: -1,
  adjustment: 1,
} as const;

const AUTO_BATCH_VALUE = "__auto__";

export default function WarehousePage() {
  const { toast } = useToast();
  const stockMovementCreateAccess = useActionAccess("stock.create_movement");
  const stockAdjustAccess = useActionAccess("stock.adjust");
  const canCreateStockMovement = stockMovementCreateAccess.canAccess;
  const canAdjustStock = stockAdjustAccess.canAccess;
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [filtersOpen,setFiltersOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [filterType, setFilterType] = useState<string>("all");
  const [filterProductId, setFilterProductId] = useState<string>("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const resultStart=useResultsStart(currentPage,itemsPerPage,JSON.stringify([searchTerm,filterType,filterProductId,dateFrom,dateTo]));

  const { data: movements = [], isLoading } = useQuery<StockMovement[]>({
    queryKey: ["/api/stock-movements", dateFrom, dateTo, filterType, filterProductId],
    queryFn: async () => {
      const params = new URLSearchParams();

      if (dateFrom) params.set("from", dateFrom);
      if (dateTo) params.set("to", dateTo);
      if (filterType !== "all") params.set("movementType", filterType);
      if (filterProductId !== "all") params.set("productId", filterProductId);

      const url = `/api/stock-movements${params.toString() ? `?${params.toString()}` : ""}`;
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error(t("Failed to fetch stock movements"));
      return res.json();
    },
  });

  const { data: products = [] } = useQuery<ProductWithStock[]>({
    queryKey: ["/api/products"],
  });

  const { data: allBatches = [] } = useQuery<InventoryBatchSummary[]>({
    queryKey: ["/api/inventory/batches"],
  });

  const form = useForm<StockMovementForm>({
    resolver: zodResolver(stockMovementSchema),
    defaultValues: {
      productId: "",
      batchId: "",
      movementType: "in",
      quantity: "",
      unitCost: "0",
      reason: "",
      notes: "",
      referenceNumber: "",
      referenceType: "",
    },
  });

  const selectedProductId = form.watch("productId");
  const selectedBatchId = form.watch("batchId");
  const selectedMovementType = form.watch("movementType");
  const enteredQuantity = form.watch("quantity");
  const enteredUnitCost = form.watch("unitCost");

  const selectedProduct = useMemo(
    () => products.find((p) => p.id.toString() === selectedProductId),
    [products, selectedProductId]
  );

  const productBatches = useMemo(() => {
    if (!selectedProductId) return [];
    return allBatches
      .filter((batch) => batch.productId.toString() === selectedProductId)
      .sort((a, b) => {
        const aQty = parseNumber(a.remainingQuantity);
        const bQty = parseNumber(b.remainingQuantity);
        return bQty - aQty;
      });
  }, [allBatches, selectedProductId]);

  const availableBatches = useMemo(
    () => productBatches.filter((batch) => parseNumber(batch.remainingQuantity) > 0),
    [productBatches]
  );

  const batchRequiredForOutgoing = ["out", "transfer", "damage"].includes(selectedMovementType);

  // Additions and adjustments create a fresh batch. Only returns can reuse depleted stock.
  const createsBatch = selectedMovementType === "in" || selectedMovementType === "adjustment";
  const selectableBatches = batchRequiredForOutgoing ? availableBatches : productBatches;

  const selectedBatch = useMemo(
    () => productBatches.find((batch) => batch.id.toString() === selectedBatchId),
    [productBatches, selectedBatchId]
  );

  const totalAvailableInBatches = useMemo(
    () => availableBatches.reduce((sum, batch) => sum + parseNumber(batch.remainingQuantity), 0),
    [availableBatches]
  );

  const quantityValue = parseNumber(enteredQuantity);
  const unitCostValue = parseNumber(enteredUnitCost);
  const currentProductStock = parseNumber(selectedProduct?.currentStock);
  const productDefaultCost = parseNumber(selectedProduct?.costPrice);
  const batchRemaining = parseNumber(selectedBatch?.remainingQuantity);
  const adjustmentSign = signedMovementTypes[selectedMovementType as keyof typeof signedMovementTypes] ?? 1;
  const projectedStock = currentProductStock + quantityValue * adjustmentSign;
  const selectedMovementMeta =
    movementTypes.find((type) => type.value === selectedMovementType) ?? movementTypes[0];

  useEffect(() => {
    if (!selectedProductId) {
      form.setValue("batchId", "");
      return;
    }

    if (selectedBatchId && selectedBatchId !== AUTO_BATCH_VALUE) {
      const exists = !createsBatch && selectableBatches.some((batch) => batch.id.toString() === selectedBatchId);
      if (!exists) {
        form.setValue("batchId", "");
      }
    }
  }, [selectedProductId, selectedBatchId, createsBatch, selectableBatches, form]);

  useEffect(() => {
    if (selectedBatch) {
      form.setValue("unitCost", parseNumber(selectedBatch.costPrice).toString());
      return;
    }

    if (selectedProduct && productDefaultCost > 0 && (!enteredUnitCost || parseNumber(enteredUnitCost) === 0)) {
      form.setValue("unitCost", productDefaultCost.toString());
    }
  }, [selectedBatch, selectedProduct, productDefaultCost, enteredUnitCost, form]);

  useEffect(() => {
    if (batchRequiredForOutgoing && selectedBatchId === AUTO_BATCH_VALUE) {
      form.setValue("batchId", "");
    }
  }, [batchRequiredForOutgoing, selectedBatchId, form]);

  useEffect(() => {
    const defaultReferenceTypes: Record<string, string> = {
      in: "batch",
      out: "issue",
      adjustment: "adjustment",
      transfer: "transfer",
      return: "return",
      damage: "damage",
    };

    const currentReferenceType = form.getValues("referenceType");
    if (!currentReferenceType) {
      form.setValue("referenceType", defaultReferenceTypes[selectedMovementType] || "movement");
    }
  }, [selectedMovementType, form]);

  const createMutation = useMutation({
    mutationFn: async (data: StockMovementForm) => {
      if (!canCreateStockMovement) {
        throw new Error(t("You do not have permission to record stock movements."));
      }
      if (data.movementType === "adjustment" && !canAdjustStock) {
        throw new Error(t("You do not have permission to perform stock adjustments."));
      }
      const qty = parseNumber(data.quantity);
      const normalizedBatchId = createsBatch || data.batchId === AUTO_BATCH_VALUE ? "" : data.batchId;
      const batch = normalizedBatchId ? selectableBatches.find((b) => b.id === parseInt(normalizedBatchId, 10)) : null;

      if (!qty || qty <= 0) {
        throw new Error(t("Quantity must be greater than 0"));
      }

      if (batchRequiredForOutgoing && !normalizedBatchId) {
        throw new Error(t("Please select a batch for this stock movement"));
      }

      if (normalizedBatchId && !batch) {
        throw new Error(t("Selected batch was not found for this product"));
      }

      if (batchRequiredForOutgoing && batch && qty > parseNumber(batch.remainingQuantity)) {
        throw new Error(t("Selected batch does not have enough remaining quantity"));
      }

      const res = await apiRequest("POST", "/api/stock-movements", {
        ...data,
        productId: parseInt(data.productId, 10),
        batchId: normalizedBatchId ? parseInt(normalizedBatchId, 10) : null,
        quantity: qty,
        unitCost: parseNumber(data.unitCost),
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/stock-movements"] });
      queryClient.invalidateQueries({ queryKey: ["/api/products"] });
      queryClient.invalidateQueries({ queryKey: ["/api/inventory/batches"] });
      queryClient.invalidateQueries({ queryKey: ["/api/dashboard/stats"] });

      toast({
        title: t("Stock movement recorded successfully"),
        description: t("Warehouse movement saved and inventory updated"),
      });

      setIsDialogOpen(false);
      form.reset({
        productId: "",
        batchId: "",
        movementType: "in",
        quantity: "",
        unitCost: "0",
        reason: "",
        notes: "",
        referenceNumber: "",
        referenceType: "",
      });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to record stock movement"),
        description: error.message || t("An error occurred while saving the movement"),
      });
    },
  });

  const onSubmit = (data: StockMovementForm) => {
    if (!canCreateStockMovement) {
      toast({ variant: "destructive", title: t("Permission required"), description: t("You are not allowed to record stock movements.") });
      return;
    }
    if (data.movementType === "adjustment" && !canAdjustStock) {
      toast({ variant: "destructive", title: t("Permission required"), description: t("You are not allowed to perform stock adjustments.") });
      return;
    }
    createMutation.mutate(data);
  };

  const getMovementIcon = (type: string) => {
    const movement = movementTypes.find((m) => m.value === type);
    if (!movement) return <Package className="h-4 w-4" />;
    const Icon = movement.icon;
    return <Icon className={`h-4 w-4 ${movement.color}`} />;
  };

  const getMovementBadge = (type: string) => {
    const movement = movementTypes.find((m) => m.value === type);
    const variants: Record<string, "default" | "destructive" | "outline" | "secondary"> = {
      in: "default",
      out: "destructive",
      adjustment: "secondary",
      transfer: "outline",
      return: "outline",
      damage: "destructive",
    };

    return <Badge variant={variants[type] || "secondary"}>{movement?.label || type}</Badge>;
  };

  const filteredMovements = useMemo(() => {
    return movements.filter((m) => {
      const q = searchTerm.trim().toLowerCase();

      const matchesSearch =
        !q ||
        m.productName?.toLowerCase().includes(q) ||
        m.reason?.toLowerCase().includes(q) ||
        m.notes?.toLowerCase().includes(q) ||
        m.referenceNumber?.toLowerCase().includes(q) ||
        m.referenceType?.toLowerCase().includes(q) ||
        m.createdByName?.toLowerCase().includes(q);

      const matchesType = filterType === "all" || m.movementType === filterType;
      const matchesProduct = filterProductId === "all" || m.productId.toString() === filterProductId;

      return matchesSearch && matchesType && matchesProduct;
    });
  }, [movements, searchTerm, filterType, filterProductId]);

  // Reset page when filters or search change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterType, filterProductId, dateFrom, dateTo]);

  // Pagination logic
  const totalItems = filteredMovements.length;
  const totalPages = Math.ceil(totalItems / itemsPerPage);
  const startIndex = (currentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedMovements = filteredMovements.slice(startIndex, endIndex);


  const summaryStats = useMemo(() => {
    const totalIn = filteredMovements
      .filter((m) => ["in", "return", "adjustment"].includes(m.movementType))
      .reduce((sum, m) => sum + parseNumber(m.totalValue), 0);

    const totalOut = filteredMovements
      .filter((m) => ["out", "damage", "transfer"].includes(m.movementType))
      .reduce((sum, m) => sum + parseNumber(m.totalValue), 0);

    const adjustments = filteredMovements.filter((m) => m.movementType === "adjustment").length;
    const totalQtyIn = filteredMovements
      .filter((m) => ["in", "return", "adjustment"].includes(m.movementType))
      .reduce((sum, m) => sum + parseNumber(m.quantity), 0);

    return {
      totalIn,
      totalOut,
      movements: filteredMovements.length,
      adjustments,
      totalQtyIn,
    };
  }, [filteredMovements]);

  const exportMovements = () => {
    const rows = filteredMovements.map((movement) => ({
      date: format(new Date(movement.createdAt), "yyyy-MM-dd HH:mm"),
      type: movement.movementType,
      product: movement.productName || `Product #${movement.productId}`,
      quantity: parseNumber(movement.quantity).toFixed(2),
      unitCost: parseNumber(movement.unitCost).toFixed(2),
      totalValue: parseNumber(movement.totalValue).toFixed(2),
      reason: movement.reason || "",
      referenceNumber: movement.referenceNumber || "",
      referenceType: movement.referenceType || "",
      notes: movement.notes || "",
      createdBy: movement.createdByName || "",
    }));

    const headers = Object.keys(rows[0] || {
      date: "",
      type: "",
      product: "",
      quantity: "",
      unitCost: "",
      totalValue: "",
      reason: "",
      referenceNumber: "",
      referenceType: "",
      notes: "",
      createdBy: "",
    });

    const csv = [
      headers.join(","),
      ...rows.map((row) =>
        headers
          .map((header) => `"${String(row[header as keyof typeof row] ?? "").replace(/"/g, '""')}"`)
          .join(",")
      ),
    ].join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `stock-movements-${format(new Date(), "yyyy-MM-dd-HH-mm")}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };

  const clearFilters = () => {
    setSearchTerm("");
    setFilterType("all");
    setFilterProductId("all");
    setDateFrom("");
    setDateTo("");
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="module-page module-warehouse">
      <PageHeader
        title={t("Mouvements de stock")}
        description={t("Historique des entrées, sorties, transferts et corrections de stock.")}
        secondaryAction={<Button variant="outline" onClick={exportMovements} disabled={!filteredMovements.length}><Download className="h-4 w-4"/>{t("Exporter CSV")}</Button>}
        action={canCreateStockMovement ? {
          label: t("Nouveau mouvement"),
          onClick: () => setIsDialogOpen(true),
          icon: Plus,
        } : undefined}
      />

      <div className="module-stack">
        <div className="module-summary grid grid-cols-2 xl:grid-cols-5 gap-3 md:gap-4">
          <Card>
            <CardContent className="p-3 md:p-4">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 md:h-10 md:w-10 rounded-lg bg-green-100 dark:bg-green-900/20 flex items-center justify-center flex-shrink-0">
                  <ArrowDownCircle className="h-4 w-4 md:h-5 md:w-5 text-green-600" />
                </div>
                <div className="min-w-0"> 
                  <p className="text-xs text-muted-foreground">{t("Valeur des entrées")}</p>
                  <p className="font-semibold text-sm md:text-base truncate">{formatGMD(summaryStats.totalIn)}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3 md:p-4">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 md:h-10 md:w-10 rounded-lg bg-red-100 dark:bg-red-900/20 flex items-center justify-center flex-shrink-0">
                  <ArrowUpCircle className="h-4 w-4 md:h-5 md:w-5 text-red-600" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{t("Valeur des sorties")}</p>
                  <p className="font-semibold text-sm md:text-base truncate">{formatGMD(summaryStats.totalOut)}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3 md:p-4">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 md:h-10 md:w-10 rounded-lg bg-blue-100 dark:bg-blue-900/20 flex items-center justify-center flex-shrink-0">
                  <ArrowLeftRight className="h-4 w-4 md:h-5 md:w-5 text-blue-600" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{t("Mouvements affichés")}</p>
                  <p className="font-semibold text-sm md:text-base">{summaryStats.movements}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3 md:p-4">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 md:h-10 md:w-10 rounded-lg bg-yellow-100 dark:bg-yellow-900/20 flex items-center justify-center flex-shrink-0">
                  <RefreshCw className="h-4 w-4 md:h-5 md:w-5 text-yellow-600" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{t("Ajustements")}</p>
                  <p className="font-semibold text-sm md:text-base">{summaryStats.adjustments}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-3 md:p-4">
              <div className="flex items-center gap-2">
                <div className="h-8 w-8 md:h-10 md:w-10 rounded-lg bg-indigo-100 dark:bg-indigo-900/20 flex items-center justify-center flex-shrink-0">
                  <Boxes className="h-4 w-4 md:h-5 md:w-5 text-indigo-600" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">{t("Quantité reçue")}</p>
                  <p className="font-semibold text-sm md:text-base">{amountOf(summaryStats.totalQtyIn)}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>

          <CardContent>
            <div className="module-tools" data-open={filtersOpen}>
              <div className="relative lg:col-span-2">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder={t("Rechercher un produit, motif ou référence…")}
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-9"
                  data-testid="input-search-movements"
                />
              </div>

              <button type="button" className="more-filters" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(!filtersOpen)}>
                {t("Filtres")}{[filterProductId!=="all",filterType!=="all",dateFrom,dateTo].some(Boolean)?" •":""}
              </button>
              <Select value={filterProductId} onValueChange={setFilterProductId}>
                <SelectTrigger aria-label={t("Filtrer par produit")} className="w-full" data-testid="select-filter-product">
                  <SelectValue placeholder={t("Filtrer par produit")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("Tous les produits")}</SelectItem>
                  {products.map((product) => (
                    <SelectItem key={product.id} value={product.id.toString()}>
                      {product.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={filterType} onValueChange={setFilterType}>
                <SelectTrigger aria-label={t("Filtrer par type")} className="w-full" data-testid="select-filter-type">
                  <SelectValue placeholder={t("Filtrer par type")} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("Tous les types")}</SelectItem>
                  {movementTypes.filter((type) => canAdjustStock || type.value !== "adjustment").map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Input aria-label={t("Du")} type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} data-testid="input-date-from" />
              <div className="flex gap-2">
                <Input aria-label={t("Au")} type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} data-testid="input-date-to" />
                <Button aria-label={t("Réinitialiser")} type="button" variant="outline" onClick={clearFilters} className="shrink-0">
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div ref={resultStart} className="module-records" tabIndex={0} role="region" aria-label={t("Mouvements de stock")}>
            <div className="hidden md:block overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Date")}</TableHead>
                    <TableHead>{t("Type")}</TableHead>
                    <TableHead>{t("Produit")}</TableHead>
                    <TableHead>{t("Lot")}</TableHead>
                    <TableHead className="text-right">{t("Qté")}</TableHead>
                    <TableHead className="text-right">{t("Coût unitaire")}</TableHead>
                    <TableHead className="text-right">{t("Valeur totale")}</TableHead>
                    <TableHead>{t("Motif")}</TableHead>
                    <TableHead>{t("Référence")}</TableHead>
                    <TableHead>{t("Recorded By")}</TableHead>
                  </TableRow>
                </TableHeader>

                <TableBody>
                  {paginatedMovements.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center py-8 text-muted-foreground">{t("Aucun mouvement de stock")}</TableCell>
                    </TableRow>
                  ) : (
                    paginatedMovements.map((movement) => {
                      const qty = parseNumber(movement.quantity);
                      const isIncoming = signedMovementTypes[movement.movementType as keyof typeof signedMovementTypes] > 0;
                      return (
                        <TableRow key={movement.id} data-testid={`row-movement-${movement.id}`}>
                          <TableCell className="whitespace-nowrap">
                            {format(new Date(movement.createdAt), "PPp")}
                          </TableCell>

                          <TableCell>
                            <div className="flex items-center gap-2">
                              {getMovementIcon(movement.movementType)}
                              {getMovementBadge(movement.movementType)}
                            </div>
                          </TableCell>

                          <TableCell>
                            <div>
                              <p className="font-medium">{movement.productName || `Product #${movement.productId}`}</p>
                              {movement.productUnit && (
                                <p className="text-xs text-muted-foreground">{unitName(movement.productUnit)}</p>
                              )}
                            </div>
                          </TableCell>

                          <TableCell>{movement.batchId ? (movement.batchNumber || `#${movement.batchId}`) : t("Auto / FIFO")}</TableCell>

                          <TableCell className={`text-right font-mono ${isIncoming ? "text-green-600" : "text-red-600"}`}>
                            {isIncoming ? "+" : "-"}
                            {amountOf(qty)}
                          </TableCell>

                          <TableCell className="text-right">{formatGMD(parseNumber(movement.unitCost))}</TableCell>

                          <TableCell className="text-right font-semibold">{formatGMD(parseNumber(movement.totalValue))}</TableCell>

                          <TableCell className="max-w-[220px] truncate">{serverText(movement.reason || movement.notes || "-")}</TableCell>

                          <TableCell>
                            <div>
                              <p>{movement.referenceNumber || "-"}</p>
                              {movement.referenceType && (
                                <p className="text-xs text-muted-foreground capitalize">{serverText(movement.referenceType)}</p>
                              )}
                            </div>
                          </TableCell>

                          <TableCell>{movement.createdByName || "-"}</TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>

            <div className="md:hidden space-y-3">
              {paginatedMovements.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground">{t("Aucun mouvement de stock")}</div>
              ) : (
                paginatedMovements.map((movement) => {
                  const isIncoming = signedMovementTypes[movement.movementType as keyof typeof signedMovementTypes] > 0;
                  return (
                    <Card key={movement.id} data-testid={`card-movement-${movement.id}`}>
                      <CardContent className="p-4">
                        <div className="flex items-start justify-between mb-2 gap-3">
                          <div className="flex items-center gap-2">
                            {getMovementIcon(movement.movementType)}
                            {getMovementBadge(movement.movementType)}
                          </div>
                          <span className="text-xs text-muted-foreground whitespace-nowrap">
                            {format(new Date(movement.createdAt), "PP")}
                          </span>
                        </div>

                        <p className="font-medium">{movement.productName || `Product #${movement.productId}`}</p>
                        <p className="text-xs text-muted-foreground mt-1">
                          {t("Lot")} · {movement.batchId ? (movement.batchNumber || `#${movement.batchId}`) : t("Auto / FIFO")}
                        </p>

                        <div className="grid grid-cols-2 gap-2 mt-3 text-sm">
                          <div>
                            <span className="text-muted-foreground">{t("Qté")} </span>
                            <span className={`font-mono ${isIncoming ? "text-green-600" : "text-red-600"}`}>
                              {isIncoming ? "+" : "-"}
                              {amountOf(parseNumber(movement.quantity))}
                            </span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">{t("Coût unitaire")} </span>
                            <span>{formatGMD(parseNumber(movement.unitCost))}</span>
                          </div>
                        </div>

                        <div className="mt-2 pt-2 border-t flex justify-between items-center">
                          <span className="text-muted-foreground text-sm">{t("Valeur totale")}</span>
                          <span className="font-semibold">{formatGMD(parseNumber(movement.totalValue))}</span>
                        </div>

                        {(movement.reason || movement.notes) && (
                          <p className="text-sm text-muted-foreground mt-2">{serverText(movement.reason || movement.notes || "")}</p>
                        )}

                        <div className="mt-2 text-xs text-muted-foreground space-y-1">
                          <div>{movement.referenceNumber || "-"}{movement.referenceType ? ` • ${serverText(movement.referenceType)}` : ""}</div>
                          <div>{t("Recorded By")} · {movement.createdByName || "-"}</div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })
              )}
            </div>
            </div>
            {filteredMovements.length > 0 && (
              <RecordsPager total={totalItems} page={currentPage} size={itemsPerPage} onPage={setCurrentPage} onSize={setItemsPerPage} />
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <selectedMovementMeta.icon className={`h-5 w-5 ${selectedMovementMeta.color}`} />{t("Enregistrer un mouvement")}</DialogTitle>
            <DialogDescription>
              {t("Vérifiez la quantité et le stock prévu avant d’enregistrer.")}
            </DialogDescription>
          </DialogHeader>

          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="movementType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Type de mouvement")}</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-movement-type">
                            <SelectValue placeholder={t("Choisir le type")} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {movementTypes.filter((type) => canAdjustStock || type.value !== "adjustment").map((type) => (
                            <SelectItem key={type.value} value={type.value}>
                              <div className="flex items-center gap-2">
                                <type.icon className={`h-4 w-4 ${type.color}`} />
                                {type.label}
                              </div>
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
                  name="productId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Produit")}</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-product">
                            <SelectValue placeholder={t("Choisir un produit")} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {products.map((product) => (
                            <SelectItem key={product.id} value={product.id.toString()}>
                              {product.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {selectedProduct && (
                        <p className="text-xs text-muted-foreground">{t("Stock actuel :")} {amount(currentProductStock, selectedProduct.unit)} {t("• Active batches:")} {availableBatches.length} {t("• Total batches:")} {productBatches.length}
                        </p>
                      )}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              {selectedProduct && (
                <Card className="border-dashed">
                  <CardContent className="p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                    <div>
                      <p className="text-muted-foreground">{t("Stock actuel")}</p>
                      <p className="font-semibold">{amount(currentProductStock, selectedProduct.unit)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{t("Quantité disponible dans le lot")}</p>
                      <p className="font-semibold">{amount(totalAvailableInBatches, selectedProduct.unit)}</p>
                    </div>
                    <div>
                      <p className="text-muted-foreground">{t("Stock après mouvement")}</p>
                      <p className={`font-semibold ${projectedStock < 0 ? "text-red-600" : "text-foreground"}`}>
                        {amount(projectedStock, selectedProduct.unit)}
                      </p>
                    </div>
                  </CardContent>
                </Card>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="batchId"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Lot")}{batchRequiredForOutgoing ? <span className="text-red-500">*</span> : <span className="text-muted-foreground"> ({t("Facultatif")})</span>}
                      </FormLabel>
                      <Select onValueChange={field.onChange} disabled={createsBatch} value={createsBatch ? AUTO_BATCH_VALUE : field.value || ""}>
                        <FormControl>
                          <SelectTrigger data-testid="select-batch">
                            <SelectValue placeholder={selectedProduct ? t("Choisir un lot") : t("Select product first")} />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {!batchRequiredForOutgoing && <SelectItem value={AUTO_BATCH_VALUE}>{t("Nouveau lot")}</SelectItem>}
                          {selectableBatches.map((batch) => {
                            const remaining = parseNumber(batch.remainingQuantity);
                            return (
                              <SelectItem key={batch.id} value={batch.id.toString()}>
                                #{batch.id} {batch.batchNumber ? `• ${batch.batchNumber}` : ""} • {amountOf(remaining)} {t("left")}
                                {remaining <= 0 && !batchRequiredForOutgoing ? " • depleted" : ""}
                              </SelectItem>
                            );
                          })}
                        </SelectContent>
                      </Select>
                      {selectedBatch && (
                        <p className="text-xs text-muted-foreground">
                          {t("Batch remaining:")} {amount(batchRemaining, selectedProduct?.unit)} {t("• Cost:")} {formatGMD(parseNumber(selectedBatch.costPrice))}
                        </p>
                      )}
                      {!selectedBatch && batchRequiredForOutgoing && selectedProduct && (
                        <p className="text-xs text-amber-600 flex items-center gap-1">
                          <Layers3 className="h-3 w-3" />
                          {t("Choisissez le lot à débiter.")}
                        </p>
                      )}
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
                        <FormLabel>{t("Quantité")}</FormLabel>
                        <FormControl>
                          <Input type="number" step="0.01" min="0.01" {...field} data-testid="input-quantity" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                  <FormField
                    control={form.control}
                    name="unitCost"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Coût unitaire (FCFA)")}</FormLabel>
                        <FormControl>
                          <Input type="number" step="0.01" min="0" {...field} data-testid="input-unit-cost" />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
              </div>

              {quantityValue > 0 && (
                <div className="rounded-lg border p-3 text-sm bg-muted/30">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-muted-foreground">{t("Movement value preview")}</span>
                    <span className="font-semibold">{formatGMD(quantityValue * unitCostValue)}</span>
                  </div>
                  {selectedBatch && (
                    <div className="flex items-center justify-between gap-3 mt-2">
                      <span className="text-muted-foreground">{t("Batch balance after movement")}</span>
                      <span className={batchRequiredForOutgoing && batchRemaining - quantityValue < 0 ? "text-red-600 font-semibold" : "font-semibold"}>
                        {amount((batchRequiredForOutgoing ? batchRemaining - quantityValue : batchRemaining + quantityValue), selectedProduct?.unit)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              <FormField
                control={form.control}
                name="reason"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Motif")}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder={t("e.g., New shipment arrival")} data-testid="input-reason" />
                    </FormControl>
                    <div className="flex flex-wrap gap-2 pt-2">
                      {(quickReasons[selectedMovementType] || []).map((reason) => (
                        <Button
                          key={reason}
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => field.onChange(serverText(reason))}
                        >
                          {serverText(reason)}
                        </Button>
                      ))}
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="referenceNumber"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Numéro de référence")}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder="e.g., PO-12345" data-testid="input-reference" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <FormField
                  control={form.control}
                  name="referenceType"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Type de référence")}</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder={t("e.g., sale, batch, adjustment")} data-testid="input-reference-type" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Notes")}</FormLabel>
                    <FormControl>
                      <Textarea {...field} placeholder={t("Notes complémentaires…")} data-testid="input-notes" />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setIsDialogOpen(false)} data-testid="button-cancel">{t("Annuler")}</Button>
                <Button type="submit" disabled={!canCreateStockMovement || (selectedMovementType === "adjustment" && !canAdjustStock) || createMutation.isPending} data-testid="button-save">
                  {createMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("Enregistrer le mouvement")}</Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

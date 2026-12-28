import AccessDeniedPage from "./access-denied";
import { language, t, enumLabel } from "@/lib/language";
import { inPeriod } from "@shared/reporting";
import { useState, useCallback } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BarChart3,
  Download,
  FileText,
  TrendingUp,
  TrendingDown,
  Users,
  Package,
  ShoppingCart,
  Wallet,
  Calendar,
  ArrowUpRight,
  ArrowDownRight,
  Layers,
  CheckCircle,
  Clock,
  XCircle,
  Info,
  FileSpreadsheet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PageHeader } from "@/components/page-header";
import { BackDeskModuleTools } from "@/components/backdesk-module-tools";
import { formatGMD } from "@/components/currency-display";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { useActionAccess } from "@/lib/action-permissions";
import { format, startOfWeek, subMonths, startOfMonth, endOfMonth, parseISO } from "date-fns";
import { DateRangePicker } from "@/components/ui/date-range-picker";
import { DateRange } from "react-day-picker";
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as ReTooltip,
  Legend,
  ResponsiveContainer,
  Area,
  AreaChart,
} from "recharts";

// ========== TYPES ==========
interface ReportStats {
  salesSummary: {
    totalSales: number;
    totalRevenue: string;
    averageOrder: string;
    topProducts: Array<{ name: string; quantity: number; revenue: string }>;
  };
  customerStats: {
    totalCustomers: number;
    newCustomers: number;
    topCustomers: Array<{ name: string; totalSpent: string; orderCount: number }>;
  };
  inventoryStats: {
    totalProducts: number;
    lowStockCount: number;
    totalValue: string;
  };
  paymentStats: {
    totalCollected: string;
    pendingAmount: string;
    overdueAmount: string;
  };
}

interface OrdersReportStats {
  totalOrders: number;
  completedOrders: number;
  pendingOrders: number;
  cancelledOrders: number;
  averageOrderValue: string;
  orderTimeline: Array<{ status: string; count: number }>;
  topCustomersByOrders: Array<{ name: string; orderCount: number; totalValue: string }>;
}

interface OrderConversionStats {
  conversionRate: number;
  pendingToConfirmed: number;
  confirmedToProcessing: number;
  processingToDelivered: number;
  averageProcessingTime: number;
}

interface ProductPerformanceStats {
  id: number;
  name: string;
  sku: string;
  totalSold: number;
  totalRevenue: string;
  averagePrice: string;
  stockLevel: number;
  stockThreshold: number;
  performanceScore: number;
}

interface ChartData {
  salesTrend: Array<{ date: string; sales: number; revenue: number }>;
  paymentMethods: Array<{ name: string; value: number }>;
  customerTypes: Array<{ name: string; value: number }>;
  orderStatusTrend: Array<{ date: string; status: string; count: number }>;
  trends: {
    revenue: { value: number; change: number };
    salesCount: { value: number; change: number };
    collections: { value: number; change: number };
    orders: { value: number; change: number };
  };
}

// ========== HELPER FUNCTIONS ==========
const safeNumber = (value: any): number => {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
};

const asArray = <T = any,>(value: any): T[] => {
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.creditors)) return value.creditors;
  if (Array.isArray(value?.debtors)) return value.debtors;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.results)) return value.results;
  if (Array.isArray(value?.rows)) return value.rows;
  return [];
};

const CHART_COLORS = [
  "hsl(var(--chart-1))",
  "hsl(var(--chart-2))",
  "hsl(var(--chart-3))",
  "hsl(var(--chart-4))",
  "hsl(var(--chart-5))",
];

// ========== SUBCOMPONENTS ==========
const SimpleTable = ({ headers, rows }: { headers: string[]; rows: Array<Array<any>> }) => (
  <div className="record-table overflow-x-auto">
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b">
          {headers.map((h) => (
            <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">
              {t(h)}
            </th>
          ))}
         </tr>
      </thead>
      <tbody>
        {rows.length ? (
          rows.map((row, i) => (
            <tr key={i} className="border-b last:border-0">
              {row.map((cell, j) => (
                <td key={j} className="px-3 py-2 align-top">
                  {cell}
                </td>
              ))}
            </tr>
          ))
        ) : (
          <tr>
            <td className="px-3 py-6 text-center text-muted-foreground" colSpan={headers.length}>
              {t("No data available")}
            </td>
          </tr>
        )}
      </tbody>
    </table>
  </div>
);

const TrendIndicator = ({ value, label }: { value: number; label?: string }) => {
  const isPositive = value >= 0;
  const Icon = isPositive ? ArrowUpRight : ArrowDownRight;
  return (
    <div
      className={`flex items-center gap-1 text-sm ${
        isPositive ? "text-green-600 dark:text-green-400" : "text-red-600 dark:text-red-400"
      }`}
    >
      <Icon className="h-4 w-4" />
      <span>{Math.abs(value).toLocaleString(language === "fr" ? "fr-SN" : "en-GB", { maximumFractionDigits: 1 })} %</span>
      {label && <span className="text-muted-foreground ml-1">{label}</span>}
    </div>
  );
};

const OrderStatusBadge = ({ status }: { status: string }) => {
  const getStatusConfig = (status: string) => {
    switch (status.toLowerCase()) {
      case "completed":
      case "delivered":
        return { color: "bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300", icon: CheckCircle };
      case "pending":
      case "confirmed":
      case "processing":
        return { color: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-300", icon: Clock };
      case "cancelled":
        return { color: "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300", icon: XCircle };
      default:
        return { color: "bg-gray-100 text-gray-800 dark:bg-gray-900 dark:text-gray-300", icon: Clock };
    }
  };
  const { color, icon: Icon } = getStatusConfig(status);
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-xs font-medium ${color}`}>
      <Icon className="h-3 w-3" />
      {enumLabel(status)}
    </span>
  );
};

// ========== MAIN COMPONENT ==========
export default function ReportsPage() {
  const finance = useActionAccess("reports.finance");
  if (finance.isChecking) return <p role="status">{t("Checking permissions…")}</p>;
  if (!finance.canAccess) return <AccessDeniedPage description={t("Finance report access is required.")} />;
  return <ReportContent />;
}

function ReportContent() {
  const { toast } = useToast();
  const canExportReports = useActionAccess("reports.export").canAccess;
  // Date range state
  const [dateRange, setDateRange] = useState<DateRange | undefined>({
    from: startOfMonth(new Date()),
    to: new Date(),
  });
  const [periodPreset, setPeriodPreset] = useState<string>("this_month");
  const [activeTab, setActiveTab] = useState("overview");

  // Helper to build API query params
  const getDateParams = useCallback(() => {
    if (dateRange?.from) {
      return {
        startDate: format(dateRange.from, "yyyy-MM-dd"),
        endDate: dateRange.to ? format(dateRange.to, "yyyy-MM-dd") : format(dateRange.from, "yyyy-MM-dd"),
      };
    }
    return { period: periodPreset === "custom" ? "today" : periodPreset };
  }, [dateRange, periodPreset]);

  const dateParams = getDateParams();

  // Queries with staleTime to reduce refetching
  const {
    data: stats,
    isLoading: statsLoading,
    error: statsError,
  } = useQuery<ReportStats>({
    queryKey: ["/api/reports/stats", dateParams],
    queryFn: async () => {
      const searchParams = new URLSearchParams(dateParams as any).toString();
      const response = await fetch(`/api/reports/stats?${searchParams}`, { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch report stats"));
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const {
    data: chartData,
    isLoading: chartsLoading,
    error: chartsError,
  } = useQuery<ChartData>({
    queryKey: ["/api/reports/charts", dateParams],
    queryFn: async () => {
      const searchParams = new URLSearchParams(dateParams as any).toString();
      const response = await fetch(`/api/reports/charts?${searchParams}`, { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch chart data"));
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const {
    data: ordersStats,
    isLoading: ordersLoading,
    error: ordersError,
  } = useQuery<OrdersReportStats>({
    queryKey: ["/api/reports/orders", dateParams],
    queryFn: async () => {
      const searchParams = new URLSearchParams(dateParams as any).toString();
      const response = await fetch(`/api/reports/orders?${searchParams}`, { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch orders stats"));
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const {
    data: conversionStats,
    isLoading: conversionLoading,
    error: conversionError,
  } = useQuery<OrderConversionStats>({
    queryKey: ["/api/reports/conversion", dateParams],
    queryFn: async () => {
      const searchParams = new URLSearchParams(dateParams as any).toString();
      const response = await fetch(`/api/reports/conversion?${searchParams}`, { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch conversion stats"));
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const {
    data: productStats,
    isLoading: productsLoading,
    error: productsError,
  } = useQuery<ProductPerformanceStats[]>({
    queryKey: ["/api/reports/products", dateParams],
    queryFn: async () => {
      const searchParams = new URLSearchParams(dateParams as any).toString();
      const response = await fetch(`/api/reports/products?${searchParams}`, { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch product performance"));
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  // Static data queries (no date filters)
  const { data: creditorsData, error: creditorsError, isLoading: creditorsLoading } = useQuery<any[]>({
    queryKey: ["/api/creditors"],
    queryFn: async () => {
      const response = await fetch("/api/creditors", { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch creditors"));
      return response.json();
    },
  });
  const { data: debtorsData, error: debtorsError, isLoading: debtorsLoading } = useQuery<any[]>({
    queryKey: ["/api/debtors"],
    queryFn: async () => {
      const response = await fetch("/api/debtors", { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch debtors"));
      return response.json();
    },
  });
  const { data: suppliersData, error: suppliersError, isLoading: suppliersLoading } = useQuery<any[]>({
    queryKey: ["/api/suppliers"],
    queryFn: async () => {
      const response = await fetch("/api/suppliers", { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch suppliers"));
      return response.json();
    },
  });
  const { data: expensesData, error: expensesError, isLoading: expensesLoading } = useQuery<any[]>({
    queryKey: ["/api/expenses"],
    queryFn: async () => {
      const response = await fetch("/api/expenses", { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch expenses"));
      return response.json();
    },
  });
  const { data: stockMovementsData, error: stockMovementsError, isLoading: stockMovementsLoading } = useQuery<any[]>({
    queryKey: ["/api/stock-movements"],
    queryFn: async () => {
      const response = await fetch("/api/stock-movements", { credentials: "include" });
      if (!response.ok) throw new Error(t("Failed to fetch stock movements"));
      return response.json();
    },
  });

  const reportError = statsError || chartsError || ordersError || conversionError || productsError;

  const isLoading = statsLoading || chartsLoading || ordersLoading || conversionLoading || productsLoading;

  // Handlers
  const handlePeriodPresetChange = (value: string) => {
    setPeriodPreset(value);
    const today = new Date();
    if (value === "today") setDateRange({ from: today, to: today });
    else if (value === "this_week") setDateRange({ from: startOfWeek(today, {weekStartsOn: 1}), to: today });
    else if (value === "this_month") setDateRange({ from: startOfMonth(today), to: today });
    else if (value === "last_month") {
      const firstDayLastMonth = startOfMonth(subMonths(today, 1));
      setDateRange({ from: firstDayLastMonth, to: endOfMonth(firstDayLastMonth) });
    } else if (value === "this_year") setDateRange({ from: new Date(today.getFullYear(), 0, 1), to: today });
    else setDateRange({from: today, to: today});
  };

  const handleExport = async (
    type: "sales" | "customers" | "inventory" | "payments" | "orders" | "products",
    format: "csv" | "pdf" | "xlsx"
  ) => {
    try {
      const searchParams = new URLSearchParams(dateParams as any).toString();
      const response = await fetch(`/api/reports/export/${type}?format=${format}&lang=${language}&${searchParams}`, {
        credentials: "include",
      });
      if (!response.ok) throw new Error(t("Export failed"));
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const contentDisposition = response.headers.get("Content-Disposition") || "";
      const filenameMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
      const dateStr = new Date().toISOString().split("T")[0];
      link.download = filenameMatch?.[1] || `${type}_report_${dateStr}.${format === "xlsx" ? "xls" : format}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);
    } catch (error) {
      toast({ title: t("Export failed"), description: String(error), variant: "destructive" });
    }
  };

  const renderExportButton = (
    type: "sales" | "customers" | "inventory" | "payments" | "orders" | "products",
    format: "csv" | "pdf" | "xlsx",
    label: string,
  ) => {
    const Icon = format === "pdf" ? FileText : format === "xlsx" ? FileSpreadsheet : Download;

    return (
      <Button
        variant="outline"
        size="sm"
        onClick={() => handleExport(type, format)}
        disabled={!canExportReports}
        title={canExportReports ? `${t("Export")} · ${enumLabel(type)} · ${label}` : t("You do not have permission to export reports")}
      >
        <Icon className="h-4 w-4 mr-1" />
        {label}
      </Button>
    );
  };

  // Process static data
  const creditors = asArray<any>(creditorsData);
  const debtors = asArray<any>(debtorsData);
  const suppliers = asArray<any>(suppliersData);
  const expenses = asArray<any>(expensesData).filter(e => inPeriod(e.expenseDate || e.createdAt, dateParams.startDate, dateParams.endDate));
  const stockMovements = asArray<any>(stockMovementsData).filter(m => inPeriod(m.createdAt, dateParams.startDate, dateParams.endDate));
  const creditorsTotal = creditors.reduce((sum, item) => sum + safeNumber(item.currentBalance || item.remainingBalance), 0);
  const debtorsTotal = debtors.reduce((sum, item) => sum + safeNumber(item.currentBalance || item.balance), 0);
  const expensesTotal = expenses.reduce((sum, item) => sum + safeNumber(item.amount), 0);
  const supplierCount = suppliers.length;
  const stockMovementCount = stockMovements.length;

  const formatDateLabel = (dateStr: string) => {
    if (dateStr.length === 7) {
      const [year, month] = dateStr.split("-");
      return format(new Date(parseInt(year), parseInt(month) - 1), "MMM yyyy");
    }
    return format(parseISO(dateStr), language === "fr" ? "d MMM" : "MMM d");
  };

  const formatStatus = enumLabel;

  // Loading skeleton
  const renderSkeleton = () => (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <Card key={i}>
            <CardHeader className="pb-2">
              <Skeleton className="h-4 w-24" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-8 w-32 mb-2" />
              <Skeleton className="h-4 w-20" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-32" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-64" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <Skeleton className="h-6 w-32" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-64" />
          </CardContent>
        </Card>
      </div>
    </div>
  );

  return (
    <TooltipProvider>
      <div className="finance-page reports-page space-y-5">
        <PageHeader title={t("Rapports")} description={t("Consultez les ventes, stocks et finances du commerce.")}>
          <div className="flex flex-wrap items-center gap-2">
            <BackDeskModuleTools moduleKey="reports" moduleLabel={t("Reports")} tables={['sales', 'payments', 'expenses', 'orders', 'activity_logs']} />
            <Select value={periodPreset} onValueChange={handlePeriodPresetChange}>
              <SelectTrigger aria-label={t("Période")} className="w-full sm:w-[220px]">
                <Calendar className="h-4 w-4 mr-2" />
                <SelectValue placeholder={t("Période")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="today">{t("Aujourd'hui")}</SelectItem>
                <SelectItem value="this_week">{t("Cette semaine")}</SelectItem>
                <SelectItem value="this_month">{t("Ce mois")}</SelectItem>
                <SelectItem value="last_month">{t("Mois dernier")}</SelectItem>
                <SelectItem value="this_year">{t("Cette année")}</SelectItem>
                <SelectItem value="custom">{t("Période personnalisée")}</SelectItem>
              </SelectContent>
            </Select>
            {periodPreset === "custom" && (
              <DateRangePicker dateRange={dateRange} onDateRangeChange={setDateRange} />
            )}
          </div>
        </PageHeader>

        {reportError ? (
          <div role="alert" className="rounded-lg border p-4">{t("Unable to load reports")} <Button variant="outline" onClick={() => window.location.reload()}>{t("Retry")}</Button></div>
        ) : isLoading ? (
          renderSkeleton()
        ) : (
          <>
            <select aria-label={t("Rapports")} value={activeTab} onChange={e=>setActiveTab(e.target.value)}
              className="w-full sm:hidden border rounded-lg bg-card font-semibold h-12 px-3">
              <option value="overview">{t("Vue d'ensemble")}</option>
              <option value="sales">{t("Ventes")}</option>
              <option value="orders">{t("Commandes")}</option>
              <option value="products">{t("Produits")}</option>
              <option value="customers">{t("Clients")}</option>
              <option value="inventory">{t("Inventaire")}</option>
              <option value="payments">{t("Paiements")}</option>
              <option value="creditors">{t("Dettes fournisseurs")}</option>
              <option value="debtors">{t("Créances clients")}</option>
              <option value="suppliers">{t("Fournisseurs")}</option>
              <option value="expenses">{t("Dépenses")}</option>
              <option value="stock-movements">{t("Mouvements de stock")}</option>
            </select>
            <div className={`report-metrics gap-3 sm:grid grid-cols-2 xl:grid-cols-4 ${activeTab==="overview"?"grid":"hidden"}`}>
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{t("Chiffre d’affaires")}</CardTitle>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Wallet className="h-4 w-4 text-muted-foreground" />
                    </TooltipTrigger>
                    <TooltipContent>{t("Total revenue from sales")}</TooltipContent>
                  </Tooltip>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">
                    {formatGMD(safeNumber(chartData?.trends?.revenue?.value ?? stats?.salesSummary?.totalRevenue).toFixed(2))}
                  </div>
                  {chartData?.trends?.revenue?.change !== undefined && (
                    <TrendIndicator value={chartData.trends.revenue.change} />
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{t("Ventes")}</CardTitle>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <ShoppingCart className="h-4 w-4 text-muted-foreground" />
                    </TooltipTrigger>
                    <TooltipContent>{language==="fr"?"Nombre de ventes":"Number of sales"}</TooltipContent>
                  </Tooltip>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{chartData?.trends?.salesCount?.value ?? stats?.salesSummary?.totalSales ?? 0}</div>
                  {chartData?.trends?.salesCount?.change !== undefined && (
                    <TrendIndicator value={chartData.trends.salesCount.change} />
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{t("Commandes")}</CardTitle>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Package className="h-4 w-4 text-muted-foreground" />
                    </TooltipTrigger>
                    <TooltipContent>{t("Total customer orders")}</TooltipContent>
                  </Tooltip>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">{chartData?.trends?.orders?.value ?? ordersStats?.totalOrders ?? 0}</div>
                  {chartData?.trends?.orders?.change !== undefined && (
                    <TrendIndicator value={chartData.trends.orders.change} />
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">{t("Collections")}</CardTitle>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <TrendingUp className="h-4 w-4 text-muted-foreground" />
                    </TooltipTrigger>
                    <TooltipContent>{t("Total payments received")}</TooltipContent>
                  </Tooltip>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">
                    {formatGMD(safeNumber(chartData?.trends?.collections?.value ?? stats?.paymentStats?.totalCollected).toFixed(2))}
                  </div>
                  {chartData?.trends?.collections?.change !== undefined && (
                    <TrendIndicator value={chartData.trends.collections.change} />
                  )}
                </CardContent>
              </Card>
            </div>
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <div className="hidden sm:block overflow-x-auto pb-2">
                <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
                  <TabsTrigger value="overview">
                    <BarChart3 className="h-4 w-4 mr-2" />{t("Vue d'ensemble")}</TabsTrigger>
                  <TabsTrigger value="sales">
                    <ShoppingCart className="h-4 w-4 mr-2" />{t("Ventes")}</TabsTrigger>
                  <TabsTrigger value="orders">
                    <Package className="h-4 w-4 mr-2" />{t("Commandes")}</TabsTrigger>
                  <TabsTrigger value="products">
                    <Layers className="h-4 w-4 mr-2" />{t("Produits")}</TabsTrigger>
                  <TabsTrigger value="customers">
                    <Users className="h-4 w-4 mr-2" />{t("Clients")}</TabsTrigger>
                  <TabsTrigger value="inventory">
                    <Package className="h-4 w-4 mr-2" />{t("Inventaire")}</TabsTrigger>
                  <TabsTrigger value="payments">
                    <Wallet className="h-4 w-4 mr-2" />{t("Paiements")}</TabsTrigger>
                  <TabsTrigger value="creditors">{t("Dettes fournisseurs")}</TabsTrigger>
                  <TabsTrigger value="debtors">{t("Créances clients")}</TabsTrigger>
                  <TabsTrigger value="suppliers">{t("Fournisseurs")}</TabsTrigger>
                  <TabsTrigger value="expenses">{t("Dépenses")}</TabsTrigger>
                  <TabsTrigger value="stock-movements">{t("Mouvements de stock")}</TabsTrigger>
                </TabsList>
              </div>
              <TabsContent value="overview" className="space-y-6">
                <div className="grid gap-6 md:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">{t("Évolution du chiffre d'affaires")}</CardTitle>
                      <CardDescription>{t("Daily revenue over the selected period")}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {chartData?.salesTrend && chartData.salesTrend.length > 0 ? (
                        <ResponsiveContainer width="100%" height={300}>
                          <AreaChart data={chartData.salesTrend}>
                            <defs>
                              <linearGradient id="colorRevenue" x1="0" y1="0" x2="0" y2="1">
                                <stop offset="5%" stopColor={CHART_COLORS[0]} stopOpacity={0.3} />
                                <stop offset="95%" stopColor={CHART_COLORS[0]} stopOpacity={0} />
                              </linearGradient>
                            </defs>
                            <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                            <XAxis dataKey="date" tickFormatter={formatDateLabel} className="text-xs" />
                            <YAxis tickFormatter={(value) => new Intl.NumberFormat(language === "fr" ? "fr-SN" : "en-GB", {notation:"compact"}).format(value)} className="text-xs" />
                            <ReTooltip
                              formatter={(value: any) => [formatGMD(safeNumber(value).toFixed(2)), t("Chiffre d’affaires")]}
                              labelFormatter={formatDateLabel}
                            />
                            <Area
                              type="monotone"
                              dataKey="revenue"
                              stroke={CHART_COLORS[0]}
                              fillOpacity={1}
                              fill="url(#colorRevenue)"
                            />
                          </AreaChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="h-[300px] flex items-center justify-center text-muted-foreground">{t("Aucune vente sur cette période")}</div>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">{t("Ventes par type de client")}</CardTitle>
                      <CardDescription>{t("Revenue distribution by customer segment")}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {chartData?.customerTypes && chartData.customerTypes.length > 0 ? (
                        <ResponsiveContainer width="100%" height={300}>
                          <PieChart>
                            <Pie
                              data={chartData.customerTypes}
                              cx="50%"
                              cy="50%"
                              innerRadius={60}
                              outerRadius={100}
                              paddingAngle={2}
                              dataKey="value"
                              label={({ name, percent }) => `${enumLabel(name)} ${(percent * 100).toFixed(0)}%`}
                            >
                              {chartData.customerTypes.map((_, index) => (
                                <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                              ))}
                            </Pie>
                            <ReTooltip
                              formatter={(value: any) => [formatGMD(safeNumber(value).toFixed(2)), t("Chiffre d’affaires")]}
                            />
                          </PieChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="h-[300px] flex items-center justify-center text-muted-foreground">
                          {t("No customer data for this period")}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">{t("Volume des ventes")}</CardTitle>
                      <CardDescription>{language==="fr"?"Ventes par jour":"Sales per day"}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {chartData?.salesTrend && chartData.salesTrend.length > 0 ? (
                        <ResponsiveContainer width="100%" height={250}>
                          <BarChart data={chartData.salesTrend}>
                            <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                            <XAxis dataKey="date" tickFormatter={formatDateLabel} className="text-xs" />
                            <YAxis allowDecimals={false} className="text-xs" />
                            <ReTooltip
                              formatter={(value: number) => [value, t("Ventes")]}
                              labelFormatter={formatDateLabel}
                            />
                            <Bar dataKey="sales" fill={CHART_COLORS[1]} radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="h-[250px] flex items-center justify-center text-muted-foreground">{t("Aucune vente sur cette période")}</div>
                      )}
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader>
                      <CardTitle className="text-lg">{t("Modes de paiement")}</CardTitle>
                      <CardDescription>{t("Distribution of payment types")}</CardDescription>
                    </CardHeader>
                    <CardContent>
                      {chartData?.paymentMethods && chartData.paymentMethods.length > 0 ? (
                        <ResponsiveContainer width="100%" height={250}>
                          <BarChart data={chartData.paymentMethods} layout="vertical">
                            <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                            <XAxis type="number" allowDecimals={false} className="text-xs" />
                            <YAxis
                              type="category"
                              dataKey="name"
                              className="text-xs"
                              tickFormatter={formatStatus}
                              width={100}
                            />
                            <ReTooltip formatter={(value: number) => [value, t("Payments")]} />
                            <Bar dataKey="value" fill={CHART_COLORS[2]} radius={[0, 4, 4, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      ) : (
                        <div className="h-[250px] flex items-center justify-center text-muted-foreground">
                          {t("No payment data for this period")}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </div>
              </TabsContent>
              <TabsContent value="sales" className="space-y-6">
                <Card>
                  <CardHeader className="flex flex-col items-start justify-between gap-3 lg:flex-row">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <ShoppingCart className="h-5 w-5 text-blue-600" />{t("Rapport des ventes")}</CardTitle>
                      <CardDescription>{t("Revenue, orders, and top products")}</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {renderExportButton("sales", "csv", "CSV")}
                      {renderExportButton("sales", "xlsx", "Excel")}
                      {renderExportButton("sales", "pdf", "PDF")}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 lg:grid-cols-3">
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Total des ventes")}</p>
                        <p className="text-2xl font-bold">{stats?.salesSummary?.totalSales || 0}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Chiffre d'affaires total")}</p>
                        <p className="text-2xl font-bold">{formatGMD(stats?.salesSummary?.totalRevenue || "0")}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Average Order")}</p>
                        <p className="text-2xl font-bold">{formatGMD(stats?.salesSummary?.averageOrder || "0")}</p>
                      </div>
                    </div>

                    {chartData?.salesTrend && chartData.salesTrend.length > 0 && (
                      <ResponsiveContainer width="100%" height={300}>
                        <LineChart data={chartData.salesTrend}>
                          <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                          <XAxis dataKey="date" tickFormatter={formatDateLabel} className="text-xs" />
                          <YAxis yAxisId="left" className="text-xs" />
                          <YAxis yAxisId="right" orientation="right" allowDecimals={false} className="text-xs" />
                          <ReTooltip
                            formatter={(value: number, name: string) => [
                              name === t("Revenue") ? formatGMD(safeNumber(value).toFixed(2)) : safeNumber(value),
                              name === t("Revenue") ? t("Revenue") : t("Ventes"),
                            ]}
                            labelFormatter={formatDateLabel}
                          />
                          <Legend />
                          <Line
                            yAxisId="left"
                            type="monotone"
                            dataKey="revenue"
                            stroke={CHART_COLORS[0]}
                            name={t("Revenue")}
                          />
                          <Line
                            yAxisId="right"
                            type="monotone"
                            dataKey="sales"
                            stroke={CHART_COLORS[1]}
                            name={t("Ventes")}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="orders" className="space-y-6">
                <Card>
                  <CardHeader className="flex flex-col items-start justify-between gap-3 lg:flex-row">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Package className="h-5 w-5 text-purple-600" />{t("Rapport des commandes")}</CardTitle>
                      <CardDescription>{t("Order fulfillment and conversion metrics")}</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {renderExportButton("orders", "csv", "CSV")}
                      {renderExportButton("orders", "xlsx", "Excel")}
                      {renderExportButton("orders", "pdf", "PDF")}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Total des commandes")}</p>
                        <p className="text-2xl font-bold">{ordersStats?.totalOrders || 0}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-green-50 dark:bg-green-900/20">
                        <p className="text-sm text-muted-foreground">{t("Terminé")}</p>
                        <p className="text-2xl font-bold text-green-600">{ordersStats?.completedOrders || 0}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-yellow-50 dark:bg-yellow-900/20">
                        <p className="text-sm text-muted-foreground">{t("En attente")}</p>
                        <p className="text-2xl font-bold text-yellow-600">{ordersStats?.pendingOrders || 0}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Average Order Value")}</p>
                        <p className="text-2xl font-bold">{formatGMD(ordersStats?.averageOrderValue || "0")}</p>
                      </div>
                    </div>

                    {conversionStats && !Array.isArray(conversionStats) && (
                      <div className="grid gap-6 md:grid-cols-2">
                        <Card>
                          <CardHeader>
                            <CardTitle>{t("Order Conversion Funnel")}</CardTitle>
                          </CardHeader>
                          <CardContent>
                            <div className="space-y-4">
                              <div className="flex items-center justify-between">
                                <span className="text-sm">{t("Pending to Confirmed")}</span>
                                <span className="font-semibold">{safeNumber(conversionStats.pendingToConfirmed).toFixed(1)}%</span>
                              </div>
                              <div className="w-full bg-gray-200 rounded-full h-2">
                                <div
                                  className="bg-blue-500 h-2 rounded-full"
                                  style={{ width: `${Math.min(conversionStats.pendingToConfirmed, 100)}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-sm">{t("Confirmed to Processing")}</span>
                                <span className="font-semibold">{safeNumber(conversionStats.confirmedToProcessing).toFixed(1)}%</span>
                              </div>
                              <div className="w-full bg-gray-200 rounded-full h-2">
                                <div
                                  className="bg-green-500 h-2 rounded-full"
                                  style={{ width: `${Math.min(conversionStats.confirmedToProcessing, 100)}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-sm">{t("Processing to Delivered")}</span>
                                <span className="font-semibold">{safeNumber(conversionStats.processingToDelivered).toFixed(1)}%</span>
                              </div>
                              <div className="w-full bg-gray-200 rounded-full h-2">
                                <div
                                  className="bg-purple-500 h-2 rounded-full"
                                  style={{ width: `${Math.min(conversionStats.processingToDelivered, 100)}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between pt-4 border-t">
                                <span className="text-sm font-medium">{t("Overall Conversion Rate")}</span>
                                <span className="text-lg font-bold text-green-600">
                                  {safeNumber(conversionStats.conversionRate).toFixed(1)}%
                                </span>
                              </div>
                            </div>
                          </CardContent>
                        </Card>

                        <Card>
                          <CardHeader>
                            <CardTitle>{t("Processing Efficiency")}</CardTitle>
                          </CardHeader>
                          <CardContent>
                            <div className="space-y-4">
                              <div className="flex items-center justify-between">
                                <span className="text-sm">{t("Average Processing Time")}</span>
                                <span className="font-semibold">
                                  {safeNumber(conversionStats.averageProcessingTime).toFixed(1)} {t("hours")}
                                </span>
                              </div>
                              <div className="pt-4">
                                <div className="text-sm text-muted-foreground mb-2">{t("Order Status Distribution")}</div>
                                <div className="space-y-2">
                                  {ordersStats?.orderTimeline?.map((status) => (
                                    <div key={status.status} className="flex items-center justify-between">
                                      <div className="flex items-center gap-2">
                                        <OrderStatusBadge status={status.status} />
                                      </div>
                                      <span className="font-semibold">{status.count}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      </div>
                    )}

                    {chartData?.orderStatusTrend && chartData.orderStatusTrend.length > 0 && (
                      <Card>
                        <CardHeader>
                          <CardTitle>{t("Daily orders")}</CardTitle>
                        </CardHeader>
                        <CardContent>
                          <ResponsiveContainer width="100%" height={300}>
                            <LineChart data={Array.from(chartData.orderStatusTrend.reduce((byDay, row) =>
                              byDay.set(row.date, (byDay.get(row.date) ?? 0) + Number(row.count)), new Map<string,number>()),
                              ([date, count]) => ({date, count}))}>
                              <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                              <XAxis dataKey="date" tickFormatter={formatDateLabel} className="text-xs" />
                              <YAxis allowDecimals={false} className="text-xs" />
                              <ReTooltip labelFormatter={formatDateLabel} />
                              <Legend />
                              <Line type="monotone" dataKey="count" stroke={CHART_COLORS[0]} name={t("Orders")} />
                            </LineChart>
                          </ResponsiveContainer>
                        </CardContent>
                      </Card>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="products" className="space-y-6">
                <Card>
                  <CardHeader className="flex flex-col items-start justify-between gap-3 lg:flex-row">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Layers className="h-5 w-5 text-orange-600" />{t("Performance des produits")}</CardTitle>
                      <CardDescription>{t("Product sales, revenue, and stock analysis")}</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {renderExportButton("products", "csv", "CSV")}
                      {renderExportButton("products", "xlsx", "Excel")}
                      {renderExportButton("products", "pdf", "PDF")}
                    </div>
                  </CardHeader>
                  <CardContent>
                    <div className="record-table overflow-x-auto">
                      <table className="w-full">
                        <thead>
                          <tr className="border-b">
                            <th className="text-left py-3 px-4 font-semibold">{t("Produit")}</th>
                            <th className="text-left py-3 px-4 font-semibold">{t("SKU")}</th>
                            <th className="text-left py-3 px-4 font-semibold">{t("Sold")}</th>
                            <th className="text-left py-3 px-4 font-semibold">{t("Chiffre d’affaires")}</th>
                            <th className="text-left py-3 px-4 font-semibold">{t("Avg Price")}</th>
                            <th className="text-left py-3 px-4 font-semibold">{t("Stock")}</th>
                            <th className="text-left py-3 px-4 font-semibold">{t("Performance")}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {asArray(productStats).map((product) => (
                            <tr key={product.id} className="border-b hover:bg-muted/50 transition-colors">
                              <td className="py-3 px-4 font-medium">{product.name}</td>
                              <td className="py-3 px-4 text-muted-foreground">{product.sku}</td>
                              <td className="py-3 px-4">{product.totalSold}</td>
                              <td className="py-3 px-4">{formatGMD(product.totalRevenue)}</td>
                              <td className="py-3 px-4">{formatGMD(product.averagePrice)}</td>
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={
                                      product.stockLevel <= product.stockThreshold ? "text-destructive font-medium" : ""
                                    }
                                  >
                                    {product.stockLevel}
                                  </span>
                                  {product.stockLevel <= product.stockThreshold && (
                                    <span className="text-xs px-2 py-1 bg-destructive/10 text-destructive rounded-full">{t("Stock faible")}</span>
                                  )}
                                </div>
                              </td>
                              <td className="py-3 px-4">
                                <div className="flex items-center gap-3">
                                  <div className="w-32 bg-muted rounded-full h-2.5">
                                    <div
                                      className={`h-2.5 rounded-full ${
                                        product.performanceScore >= 80
                                          ? "bg-green-500"
                                          : product.performanceScore >= 60
                                          ? "bg-blue-500"
                                          : product.performanceScore >= 40
                                          ? "bg-yellow-500"
                                          : "bg-red-500"
                                      }`}
                                      style={{ width: `${product.performanceScore}%` }}
                                    />
                                  </div>
                                  <span
                                    className={`text-sm font-medium ${
                                      product.performanceScore >= 80
                                        ? "text-green-600"
                                        : product.performanceScore >= 60
                                        ? "text-blue-600"
                                        : product.performanceScore >= 40
                                        ? "text-yellow-600"
                                        : "text-red-600"
                                    }`}
                                  >
                                    {product.performanceScore}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="customers" className="space-y-6">
                <Card>
                  <CardHeader className="flex flex-col items-start justify-between gap-3 lg:flex-row">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Users className="h-5 w-5 text-green-600" />{t("Rapport clients")}</CardTitle>
                      <CardDescription>{t("Customer activity and segments")}</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {renderExportButton("customers", "csv", "CSV")}
                      {renderExportButton("customers", "xlsx", "Excel")}
                      {renderExportButton("customers", "pdf", "PDF")}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 md:grid-cols-2">
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Total des clients")}</p>
                        <p className="text-2xl font-bold">{stats?.customerStats?.totalCustomers || 0}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("New This Period")}</p>
                        <p className="text-2xl font-bold">{stats?.customerStats?.newCustomers || 0}</p>
                      </div>
                    </div>

                    {chartData?.customerTypes && chartData.customerTypes.length > 0 && (
                      <ResponsiveContainer width="100%" height={300}>
                        <PieChart>
                          <Pie
                            data={chartData.customerTypes}
                            cx="50%"
                            cy="50%"
                            outerRadius={100}
                            dataKey="value"
                            label={({ name, percent }) => `${enumLabel(name)} ${(percent * 100).toFixed(0)}%`}
                          >
                            {chartData.customerTypes.map((_, index) => (
                              <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                            ))}
                          </Pie>
                          <ReTooltip formatter={(value: any) => [formatGMD(safeNumber(value).toFixed(2)), t("Chiffre d’affaires")]} />
                          <Legend />
                        </PieChart>
                      </ResponsiveContainer>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="inventory" className="space-y-6">
                <Card>
                  <CardHeader className="flex flex-col items-start justify-between gap-3 lg:flex-row">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Package className="h-5 w-5 text-purple-600" />{t("Rapport de stock")}</CardTitle>
                      <CardDescription>{t("Stock levels and valuations")}</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {renderExportButton("inventory", "csv", "CSV")}
                      {renderExportButton("inventory", "xlsx", "Excel")}
                      {renderExportButton("inventory", "pdf", "PDF")}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 lg:grid-cols-3">
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Total des produits")}</p>
                        <p className="text-2xl font-bold">{stats?.inventoryStats?.totalProducts || 0}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Low Stock Items")}</p>
                        <p className="text-2xl font-bold text-destructive">{stats?.inventoryStats?.lowStockCount || 0}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Valeur totale du stock")}</p>
                        <p className="text-2xl font-bold">{formatGMD(stats?.inventoryStats?.totalValue || "0")}</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="payments" className="space-y-6">
                <Card>
                  <CardHeader className="flex flex-col items-start justify-between gap-3 lg:flex-row">
                    <div>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Wallet className="h-5 w-5 text-orange-600" />{t("Rapport des paiements")}</CardTitle>
                      <CardDescription>{t("Collections and outstanding balances")}</CardDescription>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {renderExportButton("payments", "csv", "CSV")}
                      {renderExportButton("payments", "xlsx", "Excel")}
                      {renderExportButton("payments", "pdf", "PDF")}
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 lg:grid-cols-3">
                      <div className="p-4 rounded-lg bg-green-50 dark:bg-green-900/20">
                        <p className="text-sm text-muted-foreground">{t("Total encaissé")}</p>
                        <p className="text-2xl font-bold text-green-600">
                          {formatGMD(stats?.paymentStats?.totalCollected || "0")}
                        </p>
                      </div>
                      <div className="p-4 rounded-lg bg-yellow-50 dark:bg-yellow-900/20">
                        <p className="text-sm text-muted-foreground">{t("En attente")}</p>
                        <p className="text-2xl font-bold text-yellow-600">
                          {formatGMD(stats?.paymentStats?.pendingAmount || "0")}
                        </p>
                      </div>
                      <div className="p-4 rounded-lg bg-red-50 dark:bg-red-900/20">
                        <p className="text-sm text-muted-foreground">{t("En retard")}</p>
                        <p className="text-2xl font-bold text-destructive">
                          {formatGMD(stats?.paymentStats?.overdueAmount || "0")}
                        </p>
                      </div>
                    </div>

                    {chartData?.paymentMethods && chartData.paymentMethods.length > 0 && (
                      <ResponsiveContainer width="100%" height={300}>
                        <PieChart>
                          <Pie
                            data={chartData.paymentMethods}
                            cx="50%"
                            cy="50%"
                            outerRadius={100}
                            dataKey="value"
                            label={({ name, value }) => `${formatStatus(name)} (${value})`}
                          >
                            {chartData.paymentMethods.map((_, index) => (
                              <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                            ))}
                          </Pie>
                          <ReTooltip />
                          <Legend formatter={formatStatus} />
                        </PieChart>
                      </ResponsiveContainer>
                    )}
                  </CardContent>
                </Card>
              </TabsContent>
              <TabsContent value="creditors" className="space-y-6">
                {creditorsError ? <p role="alert">{t("Data unavailable for this account. Check access or retry.")}</p>
                  : creditorsLoading ? <Skeleton className="h-36" /> : (
                <Card>
                  <CardHeader>
                    <CardTitle>{t("Dettes fournisseurs")}</CardTitle>
                    <CardDescription>{t("Supplier balances and unpaid stock liabilities")}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 lg:grid-cols-3">
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Total des dettes fournisseurs")}</p>
                        <p className="text-2xl font-bold">{creditors.length}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Solde impayé")}</p>
                        <p className="text-2xl font-bold">{formatGMD(creditorsTotal.toFixed(2))}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Avg Balance")}</p>
                        <p className="text-2xl font-bold">
                          {formatGMD((creditors.length ? creditorsTotal / creditors.length : 0).toFixed(2))}
                        </p>
                      </div>
                    </div>
                    <SimpleTable
                      headers={["Supplier", "Phone", "Balance", "Unpaid Batches"]}
                      rows={creditors.slice(0, 12).map((c) => [
                        c.name || "-",
                        c.phone || "-",
                        formatGMD(safeNumber(c.currentBalance || c.remainingBalance).toFixed(2)),
                        String(c.unpaidBatches ?? "-"),
                      ])}
                    />
                  </CardContent>
                </Card>
                )}
              </TabsContent>
              <TabsContent value="debtors" className="space-y-6">
                {debtorsError ? <p role="alert">{t("Data unavailable for this account. Check access or retry.")}</p>
                  : debtorsLoading ? <Skeleton className="h-36" /> : (
                <Card>
                  <CardHeader>
                    <CardTitle>{t("Créances clients")}</CardTitle>
                    <CardDescription>{t("Customer balances and outstanding invoices")}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 lg:grid-cols-3">
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Total des créances clients")}</p>
                        <p className="text-2xl font-bold">{debtors.length}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Solde impayé")}</p>
                        <p className="text-2xl font-bold">{formatGMD(debtorsTotal.toFixed(2))}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Factures impayées")}</p>
                        <p className="text-2xl font-bold">
                          {debtors.reduce((sum, d) => sum + safeNumber(d.outstandingInvoices), 0)}
                        </p>
                      </div>
                    </div>
                    <SimpleTable
                      headers={["Customer", "Type", "Balance", "Outstanding Invoices"]}
                      rows={debtors.slice(0, 12).map((d) => [
                        d.name || "-",
                        enumLabel(d.type),
                        formatGMD(safeNumber(d.currentBalance || d.balance).toFixed(2)),
                        String(d.outstandingInvoices ?? "-"),
                      ])}
                    />
                  </CardContent>
                </Card>
                )}
              </TabsContent>
              <TabsContent value="suppliers" className="space-y-6">
                {suppliersError ? <p role="alert">{t("Data unavailable for this account. Check access or retry.")}</p>
                  : suppliersLoading ? <Skeleton className="h-36" /> : (
                <Card>
                  <CardHeader>
                    <CardTitle>{t("Fournisseurs")}</CardTitle>
                    <CardDescription>{t("Supplier list and current balances")}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 lg:grid-cols-3">
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Fournisseurs")}</p>
                        <p className="text-2xl font-bold">{supplierCount}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Active Credit Balance")}</p>
                        <p className="text-2xl font-bold">
                          {formatGMD(suppliers.reduce((sum, s) => sum + safeNumber(s.currentBalance), 0).toFixed(2))}
                        </p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("With Phone")}</p>
                        <p className="text-2xl font-bold">{suppliers.filter((s) => s.phone).length}</p>
                      </div>
                    </div>
                    <SimpleTable
                      headers={["Name", "Contact", "Phone", "Balance"]}
                      rows={suppliers.slice(0, 12).map((s) => [
                        s.name || "-",
                        s.contactPerson || "-",
                        s.phone || "-",
                        formatGMD(safeNumber(s.currentBalance).toFixed(2)),
                      ])}
                    />
                  </CardContent>
                </Card>
                )}
              </TabsContent>
              <TabsContent value="expenses" className="space-y-6">
                {expensesError ? <p role="alert">{t("Data unavailable for this account. Check access or retry.")}</p>
                  : expensesLoading ? <Skeleton className="h-36" /> : (
                <Card>
                  <CardHeader>
                    <CardTitle>{t("Dépenses")}</CardTitle>
                    <CardDescription>{t("Expense totals and recent spending")}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 lg:grid-cols-3">
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Expense Records")}</p>
                        <p className="text-2xl font-bold">{expenses.length}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Total des dépenses")}</p>
                        <p className="text-2xl font-bold">{formatGMD(expensesTotal.toFixed(2))}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Approuvé")}</p>
                        <p className="text-2xl font-bold">{expenses.filter((e) => e.isApproved).length}</p>
                      </div>
                    </div>
                    <SimpleTable
                      headers={["Date", "Description", "Amount", "Status"]}
                      rows={expenses.slice(0, 12).map((e) => [
                        e.expenseDate ? format(new Date(e.expenseDate), "PP") : "-",
                        e.description || "-",
                        formatGMD(safeNumber(e.amount).toFixed(2)),
                        e.isApproved ? t("Approved") : t("Pending"),
                      ])}
                    />
                  </CardContent>
                </Card>
                )}
              </TabsContent>
              <TabsContent value="stock-movements" className="space-y-6">
                {stockMovementsError ? <p role="alert">{t("Data unavailable for this account. Check access or retry.")}</p>
                  : stockMovementsLoading ? <Skeleton className="h-36" /> : (
                <Card>
                  <CardHeader>
                    <CardTitle>{t("Mouvements de stock")}</CardTitle>
                    <CardDescription>{t("Warehouse activity and inventory adjustments")}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-6">
                    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Movements")}</p>
                        <p className="text-2xl font-bold">{stockMovementCount}</p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Entrée de stock")}</p>
                        <p className="text-2xl font-bold">
                          {stockMovements.filter((m) => ["in", "return", "adjustment"].includes(String(m.movementType))).length}
                        </p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Sortie de stock")}</p>
                        <p className="text-2xl font-bold">
                          {stockMovements.filter((m) => ["out", "damage", "transfer"].includes(String(m.movementType))).length}
                        </p>
                      </div>
                      <div className="p-4 rounded-lg bg-muted/50">
                        <p className="text-sm text-muted-foreground">{t("Valeur totale")}</p>
                        <p className="text-2xl font-bold">
                          {formatGMD(stockMovements.reduce((sum, m) => sum + safeNumber(m.totalValue), 0).toFixed(2))}
                        </p>
                      </div>
                    </div>
                    <SimpleTable
                      headers={["Date", "Product", "Type", "Qty", "Value"]}
                      rows={stockMovements.slice(0, 12).map((m) => [
                        m.createdAt ? format(new Date(m.createdAt), "PP") : "-",
                        m.productName || "-",
                        enumLabel(m.movementType),
                        String(m.quantity || "-"),
                        formatGMD(safeNumber(m.totalValue).toFixed(2)),
                      ])}
                    />
                  </CardContent>
                </Card>
                )}
              </TabsContent>
            </Tabs>
          </>
        )}
      </div>
    </TooltipProvider>
  );
}
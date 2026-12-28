import { quantity } from "@/lib/units";
import { useResultsStart } from "@/hooks/use-results-start";
import { preferences } from "@/lib/preferences";
import { requestText } from "@/lib/confirm-action";
import { language, t } from "@/lib/language";
import { consoleText } from "@/lib/console-text";
import { formatGMD } from "@/components/currency-display";
import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Database,
  Pencil,
  Plus,
  RefreshCcw,
  Search,
  ShieldCheck,
  Trash2,
  Wrench,
  Copy,
  Eye,
  ChevronLeft,
  ChevronRight,
  Loader2,
  CheckCircle2,
  XCircle,
  ChevronDown,
  ChevronUp,
  TableProperties,
  Download,
  Calendar,
  EyeOff,
  Save,
  Trash,
  Check,
  X,
  RotateCcw,
  Settings,
  Activity,
  ServerCog,
  Building2,
  Users,
  PackageSearch,
  WalletCards,
  ClipboardList,
  FileWarning,
} from "lucide-react";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Skeleton } from "@/components/ui/skeleton";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuCheckboxItem,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar as CalendarComponent } from "@/components/ui/calendar";
import { format } from "date-fns";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth-context";

// ========== TYPES ==========
type BackDeskModule = {
  key: string;
  label: string;
  description: string;
  actions: string[];
  tables: string[];
};

type TableConfig = {
  tableName: string;
  module: string;
  label: string;
  primaryKey: string;
  readOnly?: boolean;
};

type CapabilityResponse = {
  role: string;
  modules: BackDeskModule[];
  editableTables: TableConfig[];
  readOnlyTables: TableConfig[];
};

type DatabaseTable = {
  tableName: string;
  label: string;
  module: string | null;
  enabledForEditing: boolean;
  readOnly: boolean;
  columnCount: number;
  columns: { name: string; dataType: string; nullable: boolean }[];
};

type TableResponse = {
  tableName: string;
  module: string;
  label: string;
  readOnly: boolean;
  columns: { name: string; dataType: string; nullable: boolean }[];
  records: Record<string, unknown>[];
};

type DeleteInspection = {
  deletePlan?: { mode: string; message: string };
  dependencies?: { table: string; column: string; count: number; constraint: string }[];
};

type CorrectionLog = {
  id: number;
  module: string;
  table_name: string;
  record_id: number | null;
  action_type: string;
  complaint: string | null;
  created_at: string;
};

type ClientControls = {
  branchManagementEnabledForAdmin: boolean;
  branchesCreated: number;
  adminUserCreationLimit: number;
  adminCanCreateAdmins: boolean;
  adminAdminCreationLimit: number;
  devices: { all?: number; users?: Record<string, number> };
  admins: { id: number; name: string; email: string; createdUsers: number; createdAdmins: number }[];
};

type BackDeskOverview = {
  generatedAt: string;
  totals: {
    branches: number;
    activeBranches: number;
    users: number;
    activeUsers: number;
    products: number;
    activeProducts: number;
    customers: number;
    unpaidSales: number;
    pendingOrders: number;
    lowStockProducts: number;
    openSettlements: number;
    recentCorrections: number;
    todaySales: number;
    todayPayments: number;
    overdueFollowUps: number;
  };
  tableStats: { tableName: string; label: string; module: string; readOnly: boolean; rows: number }[];
  riskFlags: { key: string; label: string; count: number; severity: "warning" | "critical" }[];
};

type BackDeskDiagnostics = {
  generatedAt: string;
  environment: string;
  nodeVersion: string;
  uptimeSeconds: number;
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number; systemFreeMb: number };
  checks: { key: string; label: string; status: "healthy" | "warning" | "critical"; message: string }[];
};

type BackDeskAdvancedInsights = {
  generatedAt: string;
  healthScore: number;
  criticalCount: number;
  warningCount: number;
  inactiveUsers: number;
  issues: { key: string; area: string; label: string; count: number; severity: "healthy" | "warning" | "critical"; action: string }[];
  topCorrectionTables: { table_name: string; corrections: number }[];
  highValueUnpaidSales: { id: number; invoice_number: string; balance: string; created_at: string }[];
  stockWatchlist: { id: number; name: string; stock_quantity: string; low_stock_threshold: number }[];
};

// ========== HELPER FUNCTIONS ==========
function formatCellValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function isValidJSON(str: string): { valid: boolean; error?: string; line?: number; column?: number } {
  try {
    JSON.parse(str);
    return { valid: true };
  } catch (err: any) {
    const match = err.message.match(/position (\d+)/);
    if (match) {
      const pos = parseInt(match[1], 10);
      const lines = str.slice(0, pos).split("\n");
      const line = lines.length;
      const column = lines[lines.length - 1].length + 1;
      return { valid: false, error: err.message, line, column };
    }
    return { valid: false, error: err.message };
  }
}

function getRelativeTime(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins} minute${diffMins === 1 ? "" : "s"} ago`;
  if (diffHours < 24) return `${diffHours} hour${diffHours === 1 ? "" : "s"} ago`;
  if (diffDays < 7) return `${diffDays} day${diffDays === 1 ? "" : "s"} ago`;
  return date.toLocaleDateString(language === "fr" ? "fr-SN" : "en-GB");
}

function convertToCSV(data: Record<string, any>[], filename: string) {
  if (!data.length) return;
  const headers = Object.keys(data[0]);
  const csvRows = [
    headers.join(","),
    ...data.map(row => headers.map(header => JSON.stringify(row[header] ?? "")).join(","))
  ];
  const blob = new Blob([csvRows.join("\n")], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

// ========== SUBCOMPONENTS ==========
const StatsCard = ({ label, value, icon: Icon, loading }: any) => (
  <Card>
    <CardHeader className="pb-2">
      <CardDescription className="flex items-center gap-1">
        {Icon && <Icon className="h-3 w-3" />}
        {label}
      </CardDescription>
      {loading ? (
        <Skeleton className="h-8 w-16" />
      ) : (
        <CardTitle className="text-2xl">{value}</CardTitle>
      )}
    </CardHeader>
  </Card>
);

const DeleteConfirmDialog = ({ open, onOpenChange, inspection, onConfirm, isPending }: any) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-destructive">
          <AlertTriangle className="h-5 w-5" />
          {t("Confirm Deletion")}
        </DialogTitle>
        <DialogDescription>
          {t("This action will be logged with the Back Desk complaint system.")}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4">
        {inspection?.deletePlan && (
          <div className="rounded-lg border bg-muted/50 p-3 space-y-2">
            <div className="flex items-center gap-2 text-sm font-medium">
              {inspection.deletePlan.mode === "soft" ? (
                <CheckCircle2 className="h-4 w-4 text-green-600" />
              ) : (
                <XCircle className="h-4 w-4 text-destructive" />
              )}
              {t("Mode:")} {inspection.deletePlan.mode}
            </div>
            <p className="text-sm text-muted-foreground">{inspection.deletePlan.message}</p>
            {inspection.dependencies?.length ? (
              <div className="space-y-1 mt-2">
                <p className="text-xs font-medium">{t("Linked records that will be affected:")}</p>
                {inspection.dependencies.map((dep: { table: string; column: string; count: number }) => (
                  <div key={`${dep.table}-${dep.column}`} className="text-xs text-muted-foreground">
                    • {dep.table}.{dep.column} — {dep.count} {t("record(s)")}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}
        <div className="text-sm text-muted-foreground">
          {t("Are you sure you want to delete this record? This action cannot be undone.")}
        </div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={() => onOpenChange(false)}>{t("Annuler")}</Button>
        <Button variant="destructive" onClick={onConfirm} disabled={isPending}>
          {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          {t("Confirm Delete")}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
);

const BatchDeleteDialog = ({ open, onOpenChange, count, onConfirm, isPending }: any) => {
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <Trash2 className="h-5 w-5" />
            {t("Batch Delete")} {count} {t("Records")}
          </DialogTitle>
          <DialogDescription>
            {t("Provide a single complaint reason that will be applied to all deletions.")}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Input
            placeholder={t("Reason for batch deletion")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="text-sm text-muted-foreground">
            {t("This action will delete")} {count} {t("record(s) and cannot be undone.")}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>{t("Annuler")}</Button>
          <Button variant="destructive" onClick={() => onConfirm(reason)} disabled={isPending || !reason.trim()}>
            {isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("Delete All")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

// ========== MAIN COMPONENT ==========
export default function BackDeskConsolePage() {
  const { isBackDesk } = useAuth();
  const [location, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // UI State
  const [selectedTable, setSelectedTable] = useState<string>("");
  const [editorText, setEditorText] = useState<string>("{}");
  const [complaint, setComplaint] = useState<string>("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [deleteInspection, setDeleteInspection] = useState<DeleteInspection | null>(null);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<{ tableName: string; id: number; reason: string } | null>(null);
  const [tableSearch, setTableSearch] = useState("");
  const [adminUserLimitInput, setAdminUserLimitInput] = useState("5");
  const [adminAdminLimitInput, setAdminAdminLimitInput] = useState("0");
  const [recordSearch, setRecordSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const resultStart=useResultsStart(currentPage,pageSize);
  const [jsonError, setJsonError] = useState<{ message: string; line?: number; column?: number } | null>(null);
  const [viewingRecord, setViewingRecord] = useState<Record<string, unknown> | null>(null);

  // Column visibility
  const [visibleColumnsMap, setVisibleColumnsMap] = useState<Record<string, boolean>>({});

  // Batch delete
  const [selectedRecordIds, setSelectedRecordIds] = useState<Set<number>>(new Set());
  const [showBatchDeleteDialog, setShowBatchDeleteDialog] = useState(false);
  const [batchDeleteReason, setBatchDeleteReason] = useState("");

  // Corrections table state
  const [correctionSearch, setCorrectionSearch] = useState("");
  const [correctionSortBy, setCorrectionSortBy] = useState<"timestamp" | "table" | "action">("timestamp");
  const [correctionSortOrder, setCorrectionSortOrder] = useState<"asc" | "desc">("desc");
  const [correctionPage, setCorrectionPage] = useState(1);
  const [correctionPageSize, setCorrectionPageSize] = useState(20);
  const correctionStart=useResultsStart(correctionPage,correctionPageSize);
  const [expandedComplaintId, setExpandedComplaintId] = useState<number | null>(null);
  const [correctionDateFrom, setCorrectionDateFrom] = useState<Date | undefined>();
  const [correctionDateTo, setCorrectionDateTo] = useState<Date | undefined>();

  // Templates
  const [savedTemplates, setSavedTemplates] = useState<Record<string, Record<string, unknown>>>(() => {
    const stored = preferences.getItem("backdesk-templates");
    return stored ? JSON.parse(stored) : {};
  });

  // Modules section state
  const [expandedModule, setExpandedModule] = useState<string | null>(null);

  // Debounced search
  const debouncedRecordSearch = useDebounce(recordSearch, 300);

  // Last refresh time
  const [lastRefresh, setLastRefresh] = useState<Date>(new Date());

  // Queries
  const { data: capability } = useQuery<CapabilityResponse>({
    queryKey: ["/api/backdesk/capabilities"],
    enabled: isBackDesk,
  });

  const { data: databaseTables = [] } = useQuery<DatabaseTable[]>({
    queryKey: ["/api/backdesk/database-tables"],
    enabled: isBackDesk,
  });

  const { data: overview, refetch: refetchOverview } = useQuery<BackDeskOverview>({
    queryKey: ["/api/backdesk/overview"],
    enabled: isBackDesk,
  });

  const { data: diagnostics, refetch: refetchDiagnostics } = useQuery<BackDeskDiagnostics>({
    queryKey: ["/api/backdesk/diagnostics"],
    enabled: isBackDesk,
  });

  const { data: advancedInsights, refetch: refetchAdvancedInsights } = useQuery<BackDeskAdvancedInsights>({
    queryKey: ["/api/backdesk/advanced-insights"],
    enabled: isBackDesk,
  });

  const editableTables = capability?.editableTables ?? [];

  // Auto-select first table or from URL
  useEffect(() => {
    if (!selectedTable && editableTables.length > 0) {
      setSelectedTable(editableTables[0].tableName);
    }
  }, [editableTables, selectedTable]);

  useEffect(() => {
    const searchParams = new URLSearchParams(location.split("?")[1] || "");
    const table = searchParams.get("table");
    if (table && editableTables.some((entry) => entry.tableName === table)) {
      setSelectedTable(table);
    }
  }, [location, editableTables]);

  const { data: tableData, isLoading: isLoadingTable, refetch: refetchTable } = useQuery<TableResponse>({
    queryKey: ["/api/backdesk/table", selectedTable],
    queryFn: async () => {
      const res = await fetch(`/api/backdesk/table/${selectedTable}`, { credentials: "include" });
      if (!res.ok) throw new Error(t("Failed to load table data"));
      return res.json();
    },
    enabled: isBackDesk && !!selectedTable,
  });

  // Initialize column visibility when table data loads
  useEffect(() => {
    if (tableData?.columns) {
      const newMap: Record<string, boolean> = {};
      tableData.columns.forEach((col, idx) => {
        newMap[col.name] = idx < 6; // first 6 visible by default
      });
      setVisibleColumnsMap(newMap);
    }
  }, [tableData?.columns]);

  const templateQuery = useQuery<{ template: Record<string, unknown> }>({
    queryKey: ["/api/backdesk/table-template", selectedTable],
    queryFn: async () => {
      const res = await fetch(`/api/backdesk/table/${selectedTable}/template`, { credentials: "include" });
      if (!res.ok) throw new Error(t("Failed to load template"));
      return res.json();
    },
    enabled: isBackDesk && !!selectedTable,
  });

  const { data: corrections = [], refetch: refetchCorrections } = useQuery<CorrectionLog[]>({
    queryKey: ["/api/backdesk/corrections"],
    enabled: isBackDesk,
  });

  const { data: clientControls, refetch: refetchControls } = useQuery<ClientControls>({
    queryKey: ["/api/backdesk/client-controls"],
    enabled: isBackDesk,
  });

  // Sync client controls inputs
  useEffect(() => {
    if (clientControls?.adminUserCreationLimit !== undefined) {
      setAdminUserLimitInput(String(clientControls.adminUserCreationLimit));
    }
    if (clientControls?.adminAdminCreationLimit !== undefined) {
      setAdminAdminLimitInput(String(clientControls.adminAdminCreationLimit));
    }
  }, [clientControls]);

  // Filtered tables
  const filteredDatabaseTables = useMemo(() => {
    const term = tableSearch.trim().toLowerCase();
    if (!term) return databaseTables;
    return databaseTables.filter((table) =>
      [consoleText(table.label), table.label, table.tableName, table.module ?? ""].some((value) =>
        value.toLowerCase().includes(term)
      )
    );
  }, [databaseTables, tableSearch]);

  // Filtered records with pagination
  const filteredRecords = useMemo(() => {
    if (!tableData?.records) return [];
    const searchTerm = debouncedRecordSearch.trim().toLowerCase();
    if (!searchTerm) return tableData.records;
    return tableData.records.filter((record) =>
      Object.values(record).some((value) =>
        String(value).toLowerCase().includes(searchTerm)
      )
    );
  }, [tableData?.records, debouncedRecordSearch]);

  const paginatedRecords = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredRecords.slice(start, start + pageSize);
  }, [filteredRecords, currentPage, pageSize]);

  const totalPages = Math.ceil(filteredRecords.length / pageSize);

  // Reset page when search or table changes
  useEffect(() => {
    setCurrentPage(1);
    setSelectedRecordIds(new Set());
  }, [selectedTable, debouncedRecordSearch]);

  const correctionSummary = useMemo(() => {
    const now = Date.now();
    const last7Days = corrections.filter((entry) => now - new Date(entry.created_at).getTime() <= 7 * 24 * 60 * 60 * 1000);
    const actionCounts = corrections.reduce<Record<string, number>>((acc, entry) => {
      acc[entry.action_type] = (acc[entry.action_type] ?? 0) + 1;
      return acc;
    }, {});
    return {
      total: corrections.length,
      last7Days: last7Days.length,
      topAction: Object.entries(actionCounts).sort((a, b) => b[1] - a[1])[0]?.[0] ?? t("No actions yet"),
    };
  }, [corrections]);

  const selectedTableStats = useMemo(() => {
    if (!selectedTable) return null;
    return overview?.tableStats.find((table) => table.tableName === selectedTable) ?? null;
  }, [overview?.tableStats, selectedTable]);

  const diagnosticSummary = useMemo(() => {
    const checks = diagnostics?.checks ?? [];
    return {
      healthy: checks.filter((check) => check.status === "healthy").length,
      warnings: checks.filter((check) => check.status === "warning").length,
      critical: checks.filter((check) => check.status === "critical").length,
    };
  }, [diagnostics?.checks]);

  // Filter and sort corrections
  const filteredCorrections = useMemo(() => {
    let result = corrections;
    if (correctionSearch.trim()) {
      const searchLower = correctionSearch.toLowerCase();
      result = result.filter(
        (entry) =>
          entry.module.toLowerCase().includes(searchLower) ||
          entry.table_name.toLowerCase().includes(searchLower) ||
          entry.action_type.toLowerCase().includes(searchLower) ||
          (entry.complaint?.toLowerCase() || "").includes(searchLower)
      );
    }
    if (correctionDateFrom) {
      result = result.filter(entry => new Date(entry.created_at) >= correctionDateFrom!);
    }
    if (correctionDateTo) {
      const endOfDay = new Date(correctionDateTo);
      endOfDay.setHours(23, 59, 59, 999);
      result = result.filter(entry => new Date(entry.created_at) <= endOfDay);
    }
    result = [...result].sort((a, b) => {
      let aVal: any, bVal: any;
      if (correctionSortBy === "timestamp") {
        aVal = new Date(a.created_at).getTime();
        bVal = new Date(b.created_at).getTime();
      } else if (correctionSortBy === "table") {
        aVal = a.table_name;
        bVal = b.table_name;
      } else {
        aVal = a.action_type;
        bVal = b.action_type;
      }
      if (aVal < bVal) return correctionSortOrder === "asc" ? -1 : 1;
      if (aVal > bVal) return correctionSortOrder === "asc" ? 1 : -1;
      return 0;
    });
    return result;
  }, [corrections, correctionSearch, correctionSortBy, correctionSortOrder, correctionDateFrom, correctionDateTo]);

  const paginatedCorrections = useMemo(() => {
    const start = (correctionPage - 1) * correctionPageSize;
    return filteredCorrections.slice(start, start + correctionPageSize);
  }, [filteredCorrections, correctionPage, correctionPageSize]);

  const totalCorrectionPages = Math.ceil(filteredCorrections.length / correctionPageSize);

  useEffect(() => {
    setCorrectionPage(1);
  }, [correctionSearch, correctionSortBy, correctionSortOrder, correctionDateFrom, correctionDateTo]);

  const visibleColumns = useMemo(() => {
    return tableData?.columns.filter(col => visibleColumnsMap[col.name]) ?? [];
  }, [tableData?.columns, visibleColumnsMap]);

  // Mutations
  const updateClientControlsMutation = useMutation({
    mutationFn: async (payload: Partial<ClientControls>) => {
      const res = await apiRequest("POST", "/api/backdesk/client-controls", payload);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/backdesk/client-controls"] });
      queryClient.invalidateQueries({ queryKey: ["/api/shops/access-control"] });
      queryClient.invalidateQueries({ queryKey: ["/api/shops"] });
      toast({ title: t("Back Desk controls saved") });
    },
    onError: (error: Error) => {
      toast({ title: t("Failed to save Back Desk controls"), description: error.message, variant: "destructive" });
    },
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const validation = isValidJSON(editorText);
      if (!validation.valid) {
        throw new Error(`Invalid JSON: ${validation.error} at line ${validation.line}, column ${validation.column}`);
      }
      const parsed = JSON.parse(editorText);
      if (!selectedTable) throw new Error(t("Select a table first"));
      const url = editingId === null
        ? `/api/backdesk/table/${selectedTable}`
        : `/api/backdesk/table/${selectedTable}/${editingId}`;
      const method = editingId === null ? "POST" : "PATCH";
      const res = await apiRequest(method, url, { data: parsed, complaint });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/backdesk/table", selectedTable] });
      queryClient.invalidateQueries({ queryKey: ["/api/backdesk/corrections"] });
      setComplaint("");
      setJsonError(null);
      if (editingId === null) setEditorText("{}");
      toast({ title: editingId === null ? t("Record created") : t("Record updated") });
      setDeleteInspection(null);
    },
    onError: (error: any) => {
      toast({ variant: "destructive", title: editingId === null ? t("Create failed") : t("Update failed"), description: error.message });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async ({ tableName, id, reason }: { tableName: string; id: number; reason: string }) => {
      const inspectRes = await fetch(`/api/backdesk/table/${tableName}/${id}?mode=inspect`, { credentials: "include" });
      const inspection = await inspectRes.json();
      setDeleteInspection(inspection);
      const res = await apiRequest("DELETE", `/api/backdesk/table/${tableName}/${id}`, { complaint: reason });
      return res.json();
    },
    onSuccess: (result: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/backdesk/table", selectedTable] });
      queryClient.invalidateQueries({ queryKey: ["/api/backdesk/corrections"] });
      toast({ title: result?.softDeleted ? t("Safe correction applied") : t("Record deleted"), description: result?.message });
      setShowDeleteDialog(false);
      setPendingDelete(null);
    },
    onError: (error: any) => {
      toast({ variant: "destructive", title: t("Delete failed"), description: error.message });
      setShowDeleteDialog(false);
    },
  });

  const batchDeleteMutation = useMutation({
    mutationFn: async (reason: string) => {
      const ids = Array.from(selectedRecordIds);
      const results: unknown[] = [];
      for (const id of ids) {
        const res = await apiRequest("DELETE", `/api/backdesk/table/${selectedTable}/${id}`, {
          complaint: reason || t("Batch deletion"),
        });
        results.push(await res.json());
      }
      return results;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/backdesk/table", selectedTable] });
      queryClient.invalidateQueries({ queryKey: ["/api/backdesk/corrections"] });
      setSelectedRecordIds(new Set());
      setShowBatchDeleteDialog(false);
      setBatchDeleteReason("");
      toast({ title: `Deleted ${selectedRecordIds.size} records` });
    },
    onError: (error: Error) => {
      toast({ variant: "destructive", title: t("Batch delete failed"), description: error.message });
    },
  });

  const handleDeleteClick = async (tableName: string, id: number) => {
    const reason = await requestText("Motif de la suppression (obligatoire)", "Reason for deletion (required)");
    if (!reason) return;
    setPendingDelete({ tableName, id, reason });
    setShowDeleteDialog(true);
  };

  const confirmDelete = async () => {
    if (pendingDelete) {
      await deleteMutation.mutateAsync(pendingDelete);
    }
  };

  const handleBatchDelete = async (reason: string) => {
    await batchDeleteMutation.mutateAsync(reason);
  };

  const handleRefresh = () => {
    refetchTable();
    refetchCorrections();
    refetchControls();
    refetchOverview();
    refetchDiagnostics();
    refetchAdvancedInsights();
    setLastRefresh(new Date());
    toast({ title: t("Refreshed"), description: t("Latest data loaded") });
  };

  const formatJSON = () => {
    try {
      const parsed = JSON.parse(editorText);
      setEditorText(JSON.stringify(parsed, null, 2));
      setJsonError(null);
    } catch (err: any) {
      setJsonError({ message: err.message });
    }
  };

  const saveCurrentAsTemplate = async () => {
    const name = await requestText("Nom du modèle","Template name");
    if (!name) return;
    try {
      const parsed = JSON.parse(editorText);
      const newTemplates = { ...savedTemplates, [name]: parsed };
      setSavedTemplates(newTemplates);
      preferences.setItem("backdesk-templates", JSON.stringify(newTemplates));
      toast({ title: `Template "${name}" saved` });
    } catch (err: any) {
      toast({ variant: "destructive", title: t("Invalid JSON"), description: err.message });
    }
  };

  const loadTemplate = (name: string) => {
    const template = savedTemplates[name];
    if (template) {
      setEditorText(JSON.stringify(template, null, 2));
      setJsonError(null);
      toast({ title: `Template "${name}" loaded` });
    }
  };

  const deleteTemplate = (name: string) => {
    const newTemplates = { ...savedTemplates };
    delete newTemplates[name];
    setSavedTemplates(newTemplates);
    preferences.setItem("backdesk-templates", JSON.stringify(newTemplates));
    toast({ title: `Template "${name}" deleted` });
  };

  const handleExportCorrections = () => {
    convertToCSV(filteredCorrections, `backdesk-corrections-${new Date().toISOString()}`);
  };

  const handleExportRecords = () => {
    if (tableData?.records.length) {
      convertToCSV(tableData.records, `${selectedTable}-records-${new Date().toISOString()}`);
    } else {
      toast({ title: t("No records to export") });
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        if (!saveMutation.isPending && complaint.trim() && !jsonError && !tableData?.readOnly) {
          saveMutation.mutate();
        }
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key === 'F') {
        e.preventDefault();
        formatJSON();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
        e.preventDefault();
        document.querySelector<HTMLInputElement>('input[placeholder*="Search records"]')?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [saveMutation.isPending, complaint, jsonError, tableData?.readOnly]);

  if (!isBackDesk) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("Back Desk only")}</CardTitle>
          <CardDescription>{t("This console is only available to the Back Desk role.")}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <TooltipProvider>
      <div className="page-shell space-y-5 sm:space-y-6">
        <PageHeader
          title={t("Back Desk Console")}
          description={t("Complaint-based correction center for fixing records across the whole system.")}
          action={{
            label: t("Refresh All"),
            onClick: handleRefresh,
            icon: RefreshCcw
          }}
        />
        <div className="text-xs text-muted-foreground">
          {t("Last refresh:")} {lastRefresh.toLocaleTimeString(language === "fr" ? "fr-SN" : "en-GB")}
        </div>
        <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
          <Card className="overflow-hidden border-primary/20">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Activity className="h-5 w-5" /> {t("Live Business Control Center")}</CardTitle>
              <CardDescription>{t("High-level operational signals for Back Desk before making corrections.")}</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-4">
              <div className="rounded-lg border bg-background p-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground"><Building2 className="h-3.5 w-3.5" />{t("Branches")}</div>
                <div className="mt-1 text-2xl font-bold">{overview?.totals.activeBranches ?? "—"}</div>
                <p className="text-xs text-muted-foreground">{t("Active of")} {overview?.totals.branches ?? "—"}</p>
              </div>
              <div className="rounded-lg border bg-background p-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground"><Users className="h-3.5 w-3.5" /> {t("Staff users")}</div>
                <div className="mt-1 text-2xl font-bold">{overview?.totals.activeUsers ?? "—"}</div>
                <p className="text-xs text-muted-foreground">{t("Active of")} {overview?.totals.users ?? "—"}</p>
              </div>
              <div className="rounded-lg border bg-background p-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground"><PackageSearch className="h-3.5 w-3.5" />{t("Products")}</div>
                <div className="mt-1 text-2xl font-bold">{overview?.totals.activeProducts ?? "—"}</div>
                <p className="text-xs text-muted-foreground">{t("Low stock:")} {overview?.totals.lowStockProducts ?? "—"}</p>
              </div>
              <div className="rounded-lg border bg-background p-3">
                <div className="flex items-center gap-2 text-xs text-muted-foreground"><WalletCards className="h-3.5 w-3.5" /> {t("Today cash flow")}</div>
                <div className="mt-1 text-lg font-bold">{formatGMD(overview?.totals.todayPayments ?? 0)}</div>
                <p className="text-xs text-muted-foreground">{t("Sales")} {formatGMD(overview?.totals.todaySales ?? 0)}</p>
              </div>
              <div className="rounded-lg border bg-background p-3 sm:col-span-2 xl:col-span-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-medium"><FileWarning className="h-4 w-4" /> {t("Risk flags")}</div>
                  <Badge variant={overview?.riskFlags?.length ? "destructive" : "secondary"}>{overview?.riskFlags?.length ?? 0} {t("active")}</Badge>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(overview?.riskFlags ?? []).map((flag) => (
                    <Badge key={flag.key} variant={flag.severity === "critical" ? "destructive" : "outline"}>
                      {consoleText(flag.label)}: {flag.count}
                    </Badge>
                  ))}
                  {overview && overview.riskFlags.length === 0 && <span className="text-sm text-muted-foreground">{t("No major risk flags found.")}</span>}
                  {!overview && <Skeleton className="h-6 w-40" />}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><ServerCog className="h-5 w-5" /> {t("System Diagnostics")}</CardTitle>
              <CardDescription>{t("Production-readiness checks and runtime status.")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid grid-cols-1 gap-2 text-center sm:grid-cols-3">
                <div className="rounded-md border p-2"><div className="text-lg font-bold">{diagnosticSummary.healthy}</div><div className="text-xs text-muted-foreground">{t("Healthy")}</div></div>
                <div className="rounded-md border p-2"><div className="text-lg font-bold">{diagnosticSummary.warnings}</div><div className="text-xs text-muted-foreground">{t("Warnings")}</div></div>
                <div className="rounded-md border p-2"><div className="text-lg font-bold">{diagnosticSummary.critical}</div><div className="text-xs text-muted-foreground">{t("Critical")}</div></div>
              </div>
              <div className="rounded-md bg-muted/50 p-3 text-xs text-muted-foreground">
                <div>{t("Env:")} <span className="font-medium text-foreground">{diagnostics?.environment ?? "—"}</span></div>
                <div>{t("Node:")} <span className="font-medium text-foreground">{diagnostics?.nodeVersion ?? "—"}</span></div>
                <div>{t("Uptime:")} <span className="font-medium text-foreground">{diagnostics ? `${Math.floor(diagnostics.uptimeSeconds / 60)} min` : "—"}</span></div>
                <div>{t("Memory:")} <span className="font-medium text-foreground">{diagnostics ? `${diagnostics.memory.heapUsedMb}/${diagnostics.memory.heapTotalMb} MB heap` : "—"}</span></div>
              </div>
              <ScrollArea className="h-36 pr-3">
                <div className="space-y-2">
                  {(diagnostics?.checks ?? []).map((check) => (
                    <div key={check.key} className="rounded-md border p-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium">{consoleText(check.label)}</span>
                        <Badge variant={check.status === "critical" ? "destructive" : check.status === "warning" ? "outline" : "secondary"}>{consoleText(check.status)}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{consoleText(check.message)}</p>
                    </div>
                  ))}
                  {!diagnostics && <Skeleton className="h-20 w-full" />}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </div>
        <div className="grid gap-4 md:grid-cols-3 xl:grid-cols-6">
          <StatsCard label={t("Modules")} value={capability?.modules.length ?? 0} loading={!capability} />
          <StatsCard label={t("Editable tables")} value={editableTables.length} loading={!capability} />
          <StatsCard label={t("Database tables")} value={databaseTables.length} loading={databaseTables.length === 0} />
          <StatsCard label={t("Total corrections")} value={correctionSummary.total} loading={corrections.length === 0} />
          <StatsCard label={t("Last 7 days")} value={correctionSummary.last7Days} loading={corrections.length === 0} />
          <StatsCard label={t("Top action")} value={correctionSummary.topAction} loading={corrections.length === 0} />
        </div>
        <Card className="border-primary/20 bg-primary/5">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" /> {t("Advanced Back Desk Control")}</CardTitle>
            <CardDescription>
              {t("Back Desk can now inspect branch setup, products/pricing, notifications, sales, payments, expenses, orders, settlements, and safe correction logs from one place. User records are visible for auditing but should be managed from the Users page so passwords and roles stay safe.")}
            </CardDescription>
          </CardHeader>
        </Card>
        <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
          <Card className="border-blue-200/60 dark:border-blue-900/40">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><ServerCog className="h-5 w-5" /> {t("Advanced system intelligence")}</CardTitle>
              <CardDescription>{t("Automated checks for finance, inventory, access, settlements, expenses, and branding.")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-lg border bg-background p-3 text-center">
                  <div className="text-xs text-muted-foreground">{t("Health score")}</div>
                  <div className="mt-1 text-3xl font-bold">{advancedInsights?.healthScore ?? "—"}</div>
                  <div className="text-[11px] text-muted-foreground">/ 100</div>
                </div>
                <div className="rounded-lg border bg-background p-3 text-center">
                  <div className="text-xs text-muted-foreground">{t("Critical")}</div>
                  <div className="mt-1 text-3xl font-bold text-destructive">{advancedInsights?.criticalCount ?? "—"}</div>
                  <div className="text-[11px] text-muted-foreground">{t("needs action")}</div>
                </div>
                <div className="rounded-lg border bg-background p-3 text-center">
                  <div className="text-xs text-muted-foreground">{t("Warnings")}</div>
                  <div className="mt-1 text-3xl font-bold text-amber-600">{advancedInsights?.warningCount ?? "—"}</div>
                  <div className="text-[11px] text-muted-foreground">{t("review soon")}</div>
                </div>
              </div>

              <div className="rounded-lg border p-3">
                <div className="mb-2 flex items-center justify-between">
                  <div className="font-medium">{t("Top correction tables")}</div>
                  <Badge variant="outline">{t("30 days")}</Badge>
                </div>
                <div className="space-y-2">
                  {(advancedInsights?.topCorrectionTables ?? []).map((row) => (
                    <div key={row.table_name} className="flex items-center justify-between text-sm">
                      <span className="font-mono text-xs">{row.table_name}</span>
                      <Badge variant="secondary">{row.corrections}</Badge>
                    </div>
                  ))}
                  {!(advancedInsights?.topCorrectionTables ?? []).length && <p className="text-sm text-muted-foreground">{t("No recent correction activity.")}</p>}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><FileWarning className="h-5 w-5" /> {t("Action queue")}</CardTitle>
              <CardDescription>{t("Prioritized issues Back Desk should verify before approving reports or settlements.")}</CardDescription>
            </CardHeader>
            <CardContent>
              <ScrollArea className="h-[360px] pr-3">
                <div className="space-y-2">
                  {(advancedInsights?.issues ?? []).filter((issue) => issue.count > 0).map((issue) => (
                    <div key={issue.key} className="rounded-lg border p-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{consoleText(issue.label)}</span>
                            <Badge variant="outline">{consoleText(issue.area)}</Badge>
                            <Badge variant={issue.severity === "critical" ? "destructive" : "secondary"}>{consoleText(issue.severity)}</Badge>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">{consoleText(issue.action)}</p>
                        </div>
                        <div className="text-2xl font-bold">{issue.count}</div>
                      </div>
                    </div>
                  ))}
                  {!(advancedInsights?.issues ?? []).some((issue) => issue.count > 0) && (
                    <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800 dark:border-green-900 dark:bg-green-950/30 dark:text-green-300">
                      {t("No major Back Desk action items detected right now.")}
                    </div>
                  )}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><WalletCards className="h-5 w-5" /> {t("High-value unpaid sales")}</CardTitle>
              <CardDescription>{t("Largest outstanding invoices for quick debt/payment review.")}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {(advancedInsights?.highValueUnpaidSales ?? []).map((sale) => (
                  <div key={sale.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                    <div>
                      <div className="font-medium">{sale.invoice_number}</div>
                      <div className="text-xs text-muted-foreground">{t("Sale ID #")}{sale.id}</div>
                    </div>
                    <Badge variant="outline">{formatGMD(sale.balance || 0)}</Badge>
                  </div>
                ))}
                {!(advancedInsights?.highValueUnpaidSales ?? []).length && <p className="text-sm text-muted-foreground">{t("No unpaid sales found.")}</p>}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><PackageSearch className="h-5 w-5" /> {t("Stock watchlist")}</CardTitle>
              <CardDescription>{t("Low or empty products needing Back Desk/product-team attention.")}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {(advancedInsights?.stockWatchlist ?? []).map((product) => (
                  <div key={product.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-sm">
                    <div>
                      <div className="font-medium">{product.name}</div>
                      <div className="text-xs text-muted-foreground">{t("Threshold")} {product.low_stock_threshold}</div>
                    </div>
                    <Badge variant={Number(product.stock_quantity || 0) <= 0 ? "destructive" : "secondary"}>{quantity(product.stock_quantity)}</Badge>
                  </div>
                ))}
                {!(advancedInsights?.stockWatchlist ?? []).length && <p className="text-sm text-muted-foreground">{t("No low-stock products found.")}</p>}
              </div>
            </CardContent>
          </Card>
        </div>
        <Card className="border-amber-200 bg-amber-50/60 dark:bg-amber-950/20">
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" /> {t("Client ownership controls")}</CardTitle>
            <CardDescription>
              {t("Back Desk owns the SaaS/client setup. Admin will only see Shops / Branches and the top branch selector after Back Desk creates branches and enables branch mode for Admin.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-lg border bg-background p-4 space-y-3">
              <div className="font-medium">{t("Branch visibility for Admin")}</div>
              <p className="text-sm text-muted-foreground">{t("Branches created:")} {clientControls?.branchesCreated ?? 0}</p>
              <Button
                variant={clientControls?.branchManagementEnabledForAdmin ? "destructive" : "default"}
                onClick={() => updateClientControlsMutation.mutate({ branchManagementEnabledForAdmin: !clientControls?.branchManagementEnabledForAdmin })}
                disabled={updateClientControlsMutation.isPending}
              >
                {clientControls?.branchManagementEnabledForAdmin ? t("Hide Branches from Admin") : t("Enable Branches for Admin")}
              </Button>
            </div>

            <div className="rounded-lg border bg-background p-4 space-y-3">
              <div className="font-medium">{t("Admin user creation limit")}</div>
              <p className="text-sm text-muted-foreground">{t("Set how many total accounts each normal Admin can create.")}</p>
              <div className="flex flex-wrap gap-2">
                <Input type="number" min="0" value={adminUserLimitInput} onChange={(e) => setAdminUserLimitInput(e.target.value)} />
                <Button onClick={() => updateClientControlsMutation.mutate({ adminUserCreationLimit: Number(adminUserLimitInput) })} disabled={updateClientControlsMutation.isPending}>{t("Enregistrer")}</Button>
              </div>
            </div>

            <div className="rounded-lg border bg-background p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="font-medium">{t("Can Admin create Admin?")}</div>
                  <p className="text-sm text-muted-foreground">{t("Only for trusted clients.")}</p>
                </div>
                <Switch
                  aria-label={t("Can Admin create Admin?")}
                  checked={Boolean(clientControls?.adminCanCreateAdmins)}
                  onCheckedChange={(checked) => updateClientControlsMutation.mutate({ adminCanCreateAdmins: checked })}
                  disabled={updateClientControlsMutation.isPending}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <Input type="number" min="0" value={adminAdminLimitInput} onChange={(e) => setAdminAdminLimitInput(e.target.value)} placeholder={t("Admin limit")} />
                <Button onClick={() => updateClientControlsMutation.mutate({ adminAdminCreationLimit: Number(adminAdminLimitInput) })} disabled={updateClientControlsMutation.isPending}>{t("Enregistrer")}</Button>
              </div>
            </div>

            <div className="rounded-lg border bg-background p-4 space-y-3">
              <label className="font-medium" htmlFor="device-limit">{t("Devices per account")}</label>
              <p className="text-sm text-muted-foreground">{t("How many phones or computers can stay signed in with the same account. To set one account only, edit it in Users.")}</p>
              <select id="device-limit" className="h-11 w-full rounded-md border border-input bg-card px-3 text-sm" value={clientControls?.devices?.all ?? 1}
                disabled={updateClientControlsMutation.isPending} onChange={event => updateClientControlsMutation.mutate({ devices: { all: Number(event.target.value) } })}>
                {[1, 2, 3, 4, 5].map(count => <option key={count} value={count}>{count} {count === 1 ? t("device") : t("devices")}</option>)}
              </select>
            </div>

            <div className="rounded-lg border bg-background p-4 space-y-3 lg:col-span-3">
              <div className="font-medium">{t("Admin usage")}</div>
              <ScrollArea className="h-32 pr-2">
                <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                  {(clientControls?.admins ?? []).map((admin) => (
                    <div key={admin.id} className="rounded-md border px-3 py-2 text-sm">
                      <div className="truncate font-medium">{admin.name}</div>
                      <div className="truncate text-xs text-muted-foreground">{admin.email}</div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        <Badge variant="outline">{t("Users")} {admin.createdUsers}/{clientControls?.adminUserCreationLimit ?? 0}</Badge>
                        <Badge variant="secondary">{t("Admins")} {admin.createdAdmins}/{clientControls?.adminAdminCreationLimit ?? 0}</Badge>
                      </div>
                    </div>
                  ))}
                  {(clientControls?.admins ?? []).length === 0 && <p className="text-sm text-muted-foreground">{t("No Admin accounts found.")}</p>}
                </div>
              </ScrollArea>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-5 w-5" /> {t("Back Desk powers")}</CardTitle>
            <CardDescription>{t("Complaint-resolution areas where Back Desk can correct mistakes made by staff or admin.")}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 md:grid-cols-2">
              {capability?.modules.map((module) => {
                const isExpanded = expandedModule === module.key;
                const actionCount = module.actions.length;
                const tablesForModule = editableTables.filter(t => t.module === module.key).slice(0, 3);
                const totalTables = editableTables.filter(t => t.module === module.key).length;
                return (
                  <div
                    key={module.key}
                    className="rounded-lg border p-4 space-y-3 transition-all hover:shadow-md cursor-pointer"
                    onClick={() => setExpandedModule(isExpanded ? null : module.key)}
                  >
                    <div className="flex items-start justify-between">
                      <div className="flex-1">
                        <div className="font-medium text-lg">{consoleText(module.label)}</div>
                        <div className="text-sm text-muted-foreground mt-1">{consoleText(module.description)}</div>
                      </div>
                      <Badge variant="secondary" className="ml-2">
                        {actionCount} {t("action")}{actionCount !== 1 ? "s" : ""}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {module.actions.map((action) => (
                        <Badge key={action} variant="outline" className="bg-primary/5">
                          {consoleText(action)}
                        </Badge>
                      ))}
                    </div>

                    {totalTables > 0 && (
                      <div className="pt-2 border-t">
                        <div className="flex items-center gap-1 text-xs text-muted-foreground mb-2">
                          <TableProperties className="h-3 w-3" />
                          <span>{t("Editable tables:")} {totalTables}</span>
                          <Button aria-label={t("Details")}
                            variant="ghost"
                            size="sm"
                            className="h-5 w-5 p-0 ml-1"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedModule(isExpanded ? null : module.key);
                            }}
                          >
                            {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                          </Button>
                        </div>
                        {isExpanded ? (
                          <div className="space-y-1">
                            {editableTables.filter(t => t.module === module.key).map((t) => (
                              <div key={t.tableName} className="text-xs flex justify-between items-center">
                                <span className="font-mono">{consoleText(t.label)}</span>
                                <Badge variant="outline" className="text-[10px]">{t.tableName}</Badge>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {tablesForModule.map((t) => (
                              <Badge key={t.tableName} variant="secondary" className="text-[10px]">
                                {consoleText(t.label)}
                              </Badge>
                            ))}
                            {totalTables > 3 && (
                              <Badge variant="outline" className="text-[10px]">+{totalTables - 3} {t("more")}</Badge>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-auto p-0 text-xs"
                      onClick={(e) => {
                        e.stopPropagation();
                        const firstTable = editableTables.find(t => t.module === module.key)?.tableName;
                        if (firstTable) setSelectedTable(firstTable);
                      }}
                    >
                      {t("Jump to first table →")}
                    </Button>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
        <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
          <Card className="xl:col-span-2">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Database className="h-5 w-5" /> {t("Database visibility")}</CardTitle>
              <CardDescription>{t("All public tables. Editable ones are enabled below.")}</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="mb-3 relative">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={tableSearch}
                  onChange={(e) => setTableSearch(e.target.value)}
                  placeholder={t("Search tables or modules")}
                  className="pl-9"
                />
              </div>
              <ScrollArea className="h-[420px] pr-3">
                <div className="space-y-2">
                  {filteredDatabaseTables.map((table) => (
                    <div key={table.tableName} className="rounded-lg border p-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-medium">{consoleText(table.label)}</div>
                        <div className="text-xs text-muted-foreground">{table.tableName} · {table.columnCount} {t("columns")}</div>
                      </div>
                      <div className="flex flex-wrap gap-2 justify-end">
                        {table.module && <Badge variant="outline">{table.module}</Badge>}
                        <Badge variant={table.enabledForEditing && !table.readOnly ? "default" : "secondary"}>
                          {table.enabledForEditing ? (table.readOnly ? t("Read only") : t("Editable")) : t("Visible only")}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </CardContent>
          </Card>
        </div>
        <div className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <CardTitle className="flex items-center gap-2"><Wrench className="h-5 w-5" /> {t("Record correction workspace")}</CardTitle>
                  <CardDescription>{t("Select a table, search records, then edit or delete.")}</CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Select value={selectedTable} onValueChange={setSelectedTable}>
                    <SelectTrigger aria-label={t("Choose table")} className="w-full min-w-[12rem] sm:w-[240px]">
                      <SelectValue placeholder={t("Choose table")} />
                    </SelectTrigger>
                    <SelectContent>
                      {editableTables.map((table) => (
                        <SelectItem key={table.tableName} value={table.tableName}>
                          {consoleText(table.label)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button aria-label={t("Export")} variant="outline" size="sm" onClick={handleExportRecords} disabled={!tableData?.records.length}>
                    <Download className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex flex-col sm:flex-row gap-3 justify-between items-start sm:items-center">
                <div className="flex gap-2 flex-wrap">
                  <Button onClick={() => {
                    setEditingId(null);
                    setComplaint("");
                    setEditorText("{}");
                    setDeleteInspection(null);
                    setJsonError(null);
                  }}>
                    <Plus className="mr-2 h-4 w-4" /> {t("New record")}
                  </Button>
                  <Button variant="outline" onClick={() => {
                    if (templateQuery.data?.template) {
                      setEditorText(JSON.stringify(templateQuery.data.template, null, 2));
                      setJsonError(null);
                    }
                  }}>
                    {t("Load template")}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">
                        <Save className="mr-2 h-4 w-4" /> {t("Templates")}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-48">
                      <DropdownMenuItem onClick={saveCurrentAsTemplate}>
                        {t("Save current as template")}
                      </DropdownMenuItem>
                      {Object.keys(savedTemplates).length > 0 && (
                        <>
                          <div className="h-px bg-border my-1" />
                          {Object.keys(savedTemplates).map(name => (
                            <DropdownMenuItem key={name} className="flex justify-between">
                              <span onClick={() => loadTemplate(name)}>{name}</span>
                              <Button aria-label={t("Remove")}
                                variant="ghost"
                                size="sm"
                                className="h-5 w-5 p-0"
                                onClick={(e) => { e.stopPropagation(); deleteTemplate(name); }}
                              >
                                <X className="h-3 w-3" />
                              </Button>
                            </DropdownMenuItem>
                          ))}
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="outline">
                        <Eye className="mr-2 h-4 w-4" /> {t("Columns")}
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start" className="w-48">
                      {tableData?.columns.map(col => (
                        <DropdownMenuCheckboxItem
                          key={col.name}
                          checked={visibleColumnsMap[col.name]}
                          onCheckedChange={(checked) =>
                            setVisibleColumnsMap(prev => ({ ...prev, [col.name]: checked }))
                          }
                        >
                          {col.name}
                        </DropdownMenuCheckboxItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  {selectedRecordIds.size > 0 && (
                    <Button variant="destructive" size="sm" onClick={() => setShowBatchDeleteDialog(true)}>
                      <Trash2 className="mr-2 h-4 w-4" />{t("Delete")}{selectedRecordIds.size}
                    </Button>
                  )}
                </div>
                <div className="flex gap-2 w-full sm:w-auto">
                  <div className="relative flex-1 sm:w-64">
                    <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      placeholder={t("Search records... (Ctrl+K)")}
                      value={recordSearch}
                      onChange={(e) => setRecordSearch(e.target.value)}
                      className="pl-8"
                    />
                  </div>
                  <Select value={String(pageSize)} onValueChange={(v) => { setPageSize(Number(v)); setCurrentPage(1); }}>
                    <SelectTrigger aria-label={t("Rows per page")} className="w-[110px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="10">10 / page</SelectItem>
                      <SelectItem value="25">25 / page</SelectItem>
                      <SelectItem value="50">50 / page</SelectItem>
                      <SelectItem value="100">100 / page</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {tableData?.readOnly && <Badge variant="secondary">{t("This table is read only")}</Badge>}

              <div ref={resultStart} className="responsive-table rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
                        <Checkbox
                          aria-label={t("Select all")}
                          checked={selectedRecordIds.size === paginatedRecords.length && paginatedRecords.length > 0}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setSelectedRecordIds(new Set(paginatedRecords.map(r => Number(r.id))));
                            } else {
                              setSelectedRecordIds(new Set());
                            }
                          }}
                        />
                      </TableHead>
                      {visibleColumns.map((col) => (
                        <TableHead key={col.name} className="whitespace-nowrap">{col.name}</TableHead>
                      ))}
                      <TableHead className="w-[140px] whitespace-nowrap">{t("Actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {isLoadingTable ? (
                      Array.from({ length: 5 }).map((_, i) => (
                        <TableRow key={i}>
                          <TableCell><Skeleton className="h-4 w-4" /></TableCell>
                          {visibleColumns.map((_, j) => (
                            <TableCell key={j}><Skeleton className="h-6 w-full" /></TableCell>
                          ))}
                          <TableCell><Skeleton className="h-8 w-20" /></TableCell>
                        </TableRow>
                      ))
                    ) : paginatedRecords.length ? (
                      paginatedRecords.map((record, idx) => {
                        const recordId = Number(record.id);
                        return (
                          <TableRow key={recordId}>
                            <TableCell>
                              <Checkbox
                                aria-label={`${t("Select")} ${recordId}`}
                                checked={selectedRecordIds.has(recordId)}
                                onCheckedChange={(checked) => {
                                  const newSet = new Set(selectedRecordIds);
                                  if (checked) newSet.add(recordId);
                                  else newSet.delete(recordId);
                                  setSelectedRecordIds(newSet);
                                }}
                              />
                            </TableCell>
                            {visibleColumns.map((col) => (
                              <TableCell key={col.name} className="max-w-[220px] truncate">
                                {formatCellValue(record[col.name])}
                              </TableCell>
                            ))}
                            <TableCell>
                              <div className="flex flex-wrap gap-2">
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button aria-label={t("View")} size="sm" variant="outline" onClick={() => setViewingRecord(record)}>
                                      <Eye className="h-4 w-4" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>{t("View full record")}</TooltipContent>
                                </Tooltip>
                                <Button aria-label={t("Edit")} size="sm" variant="outline" onClick={() => {
                                  setEditingId(recordId);
                                  setComplaint("");
                                  setEditorText(JSON.stringify(record, null, 2));
                                  setJsonError(null);
                                }}>
                                  <Pencil className="h-4 w-4" />
                                </Button>
                                {!tableData?.readOnly && (
                                  <Button aria-label={t("Delete")} size="sm" variant="destructive" onClick={() => handleDeleteClick(selectedTable, recordId)}>
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                )}
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Button aria-label={t("Copy")} size="sm" variant="ghost" onClick={() => {
                                      setEditingId(null);
                                      setEditorText(JSON.stringify(record, null, 2));
                                      setComplaint("Copy for correction");
                                    }}>
                                      <Copy className="h-4 w-4" />
                                    </Button>
                                  </TooltipTrigger>
                                  <TooltipContent>{t("Copy as template")}</TooltipContent>
                                </Tooltip>
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    ) : (
                      <TableRow>
                        <TableCell colSpan={visibleColumns.length + 2} className="text-center py-8 text-muted-foreground">
                          {t("No records found.")} {recordSearch && "Try a different search."}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </div>

              {totalPages > 1 && (
                <div className="flex items-center justify-between gap-2">
                  <div className="text-sm text-muted-foreground">{t("Showing")}{((currentPage-1)*pageSize)+1} to {Math.min(currentPage*pageSize, filteredRecords.length)} of {filteredRecords.length}
                  </div>
                  <div className="flex gap-1">
                    <Button aria-label={t("Previous")} variant="outline" size="sm" onClick={() => setCurrentPage(p => Math.max(1, p-1))} disabled={currentPage === 1}>
                      <ChevronLeft className="h-4 w-4" />
                    </Button>
                    <span className="px-2 py-1 text-sm">{t("Page")} {currentPage} of {totalPages}</span>
                    <Button aria-label={t("Next")} variant="outline" size="sm" onClick={() => setCurrentPage(p => Math.min(totalPages, p+1))} disabled={currentPage === totalPages}>
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {selectedTableStats && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-base"><ClipboardList className="h-4 w-4" /> {t("Selected table intelligence")}</CardTitle>
                <CardDescription>{t("Fast context for the active correction table.")}</CardDescription>
              </CardHeader>
              <CardContent className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-md border p-3">
                  <div className="text-xs text-muted-foreground">{t("Table")}</div>
                  <div className="truncate font-medium">{consoleText(selectedTableStats.label)}</div>
                </div>
                <div className="rounded-md border p-3">
                  <div className="text-xs text-muted-foreground">{t("Rows")}</div>
                  <div className="font-medium">{selectedTableStats.rows}</div>
                </div>
                <div className="rounded-md border p-3">
                  <div className="text-xs text-muted-foreground">{t("Mode")}</div>
                  <div className="font-medium">{selectedTableStats.readOnly ? t("Read only") : t("Editable")}</div>
                </div>
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><AlertTriangle className="h-5 w-5" /> {t("Fix editor")}</CardTitle>
              <CardDescription>{t("Edit JSON for the record. Add a complaint reason. (Ctrl+S to save)")}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg bg-muted/50 p-3 text-sm">
                <div><span className="font-medium">{t("Mode:")}</span> {editingId === null ? t("Create new record") : `Update record #${editingId}`}</div>
                <div><span className="font-medium">{t("Table:")}</span> {selectedTable || t("No table selected")}</div>
              </div>

              <div className="space-y-2">
                <label className="text-sm font-medium">{t("Complaint / reason *")}</label>
                <Input
                  value={complaint}
                  onChange={(e) => setComplaint(e.target.value)}
                  placeholder={t("Example: Staff entered wrong amount and customer complained")}
                  required
                />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <label className="text-sm font-medium">{t("JSON data")}</label>
                  <Button variant="ghost" size="sm" onClick={formatJSON}>{t("Format JSON (Ctrl+Shift+F)")}</Button>
                </div>
                <Textarea
                  value={editorText}
                  onChange={(e) => {
                    setEditorText(e.target.value);
                    const validation = isValidJSON(e.target.value);
                    if (!validation.valid) {
                      setJsonError({ message: validation.error!, line: validation.line, column: validation.column });
                    } else {
                      setJsonError(null);
                    }
                  }}
                  className={`min-h-[360px] font-mono text-xs ${jsonError ? 'border-destructive' : ''}`}
                />
                {jsonError && (
                  <p className="text-xs text-destructive">
                    {t("JSON Error:")} {jsonError.message} {jsonError.line && `at line ${jsonError.line}, column ${jsonError.column}`}
                  </p>
                )}
                <div className="text-xs text-muted-foreground flex justify-between">
                  <span>{t("Lines:")} {editorText.split('\n').length}</span>
                  <span>{t("Chars:")} {editorText.length}</span>
                </div>
              </div>

              <Button
                className="w-full"
                disabled={saveMutation.isPending || Boolean(tableData?.readOnly) || !complaint.trim() || !!jsonError}
                onClick={() => saveMutation.mutate()}
              >
                {saveMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {editingId === null ? t("Create record") : t("Save correction")} {t("(Ctrl+S)")}
              </Button>
            </CardContent>
          </Card>
        </div>
        <Card>
          <CardHeader>
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>{t("Recent Back Desk corrections")}</CardTitle>
                <CardDescription>{t("Complaint-based actions from the Back Desk console.")}</CardDescription>
              </div>
              <div className="flex gap-2 items-center">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm">
                      <Calendar className="mr-2 h-4 w-4" />
                      {correctionDateFrom ? format(correctionDateFrom, "PP") : "From"} 
                      {correctionDateTo && ` – ${format(correctionDateTo, "PP")}`}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0">
                    <div className="p-3 space-y-3">
                      <div>
                        <label className="text-xs">{t("From")}</label>
                        <CalendarComponent
                          mode="single"
                          selected={correctionDateFrom}
                          onSelect={setCorrectionDateFrom}
                          initialFocus
                        />
                      </div>
                      <div>
                        <label className="text-xs">{t("To")}</label>
                        <CalendarComponent
                          mode="single"
                          selected={correctionDateTo}
                          onSelect={setCorrectionDateTo}
                        />
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => { setCorrectionDateFrom(undefined); setCorrectionDateTo(undefined); }}>{t("Clear")}</Button>
                    </div>
                  </PopoverContent>
                </Popover>
                <div className="relative w-64">
                  <Search className="absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    placeholder={t("Search...")}
                    value={correctionSearch}
                    onChange={(e) => setCorrectionSearch(e.target.value)}
                    className="pl-8"
                  />
                </div>
                <Button aria-label={t("Export")} variant="outline" size="sm" onClick={handleExportCorrections}>
                  <Download className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="mb-4 flex flex-wrap gap-2">
              <Badge
                variant={correctionSearch === "" && !correctionDateFrom && !correctionDateTo ? "default" : "outline"}
                className="cursor-pointer"
                onClick={() => {
                  setCorrectionSearch("");
                  setCorrectionDateFrom(undefined);
                  setCorrectionDateTo(undefined);
                }}
              >{t("All")}</Badge>
              {["INSERT", "UPDATE", "DELETE"].map((action) => (
                <Badge
                  key={action}
                  variant={correctionSearch === action ? "default" : "outline"}
                  className="cursor-pointer"
                  onClick={() => setCorrectionSearch(action)}
                >
                  {action}
                </Badge>
              ))}
            </div>

            <div ref={correctionStart} className="responsive-table rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Module")}</TableHead>
                    <TableHead
                      className="cursor-pointer select-none"
                      onClick={() => {
                        if (correctionSortBy === "table") {
                          setCorrectionSortOrder(correctionSortOrder === "asc" ? "desc" : "asc");
                        } else {
                          setCorrectionSortBy("table");
                          setCorrectionSortOrder("asc");
                        }
                      }}
                    >
                      {t("Table")} {correctionSortBy === "table" && (correctionSortOrder === "asc" ? "↑" : "↓")}
                    </TableHead>
                    <TableHead>{t("Record")}</TableHead>
                    <TableHead
                      className="cursor-pointer select-none"
                      onClick={() => {
                        if (correctionSortBy === "action") {
                          setCorrectionSortOrder(correctionSortOrder === "asc" ? "desc" : "asc");
                        } else {
                          setCorrectionSortBy("action");
                          setCorrectionSortOrder("asc");
                        }
                      }}
                    >{t("Action")}{correctionSortBy === "action" && (correctionSortOrder === "asc" ? "↑" : "↓")}
                    </TableHead>
                    <TableHead>{t("Complaint")}</TableHead>
                    <TableHead
                      className="cursor-pointer select-none w-[180px]"
                      onClick={() => {
                        if (correctionSortBy === "timestamp") {
                          setCorrectionSortOrder(correctionSortOrder === "asc" ? "desc" : "asc");
                        } else {
                          setCorrectionSortBy("timestamp");
                          setCorrectionSortOrder("desc");
                        }
                      }}
                    >
                      {t("Timestamp")} {correctionSortBy === "timestamp" && (correctionSortOrder === "asc" ? "↑" : "↓")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedCorrections.length ? (
                    paginatedCorrections.map((entry) => {
                      const isExpanded = expandedComplaintId === entry.id;
                      const complaintText = entry.complaint || "—";
                      const shouldTruncate = complaintText.length > 80 && !isExpanded;
                      return (
                        <TableRow key={entry.id}>
                          <TableCell className="whitespace-nowrap">{entry.module}</TableCell>
                          <TableCell className="whitespace-nowrap">{entry.table_name}</TableCell>
                          <TableCell>{entry.record_id ?? "—"}</TableCell>
                          <TableCell>
                            <Badge
                              variant="outline"
                              className={
                                entry.action_type === "INSERT"
                                  ? "bg-green-100 text-green-800 dark:bg-green-900/30"
                                  : entry.action_type === "UPDATE"
                                  ? "bg-blue-100 text-blue-800 dark:bg-blue-900/30"
                                  : "bg-red-100 text-red-800 dark:bg-red-900/30"
                              }
                            >
                              {entry.action_type}
                            </Badge>
                          </TableCell>
                          <TableCell className="max-w-md">
                            <div className="text-sm">
                              {shouldTruncate ? `${complaintText.slice(0, 80)}...` : complaintText}
                              {complaintText !== "—" && complaintText.length > 80 && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="h-auto p-0 ml-1 text-xs"
                                  onClick={() =>
                                    setExpandedComplaintId(isExpanded ? null : entry.id)
                                  }
                                >
                                  {isExpanded ? t("Show less") : t("Show more")}
                                </Button>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap text-xs">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="cursor-help">
                                  {getRelativeTime(new Date(entry.created_at))}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent>
                                {new Date(entry.created_at).toLocaleString(language === "fr" ? "fr-SN" : "en-GB")}
                              </TooltipContent>
                            </Tooltip>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  ) : (
                    <TableRow>
                      <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                        {correctionSearch || correctionDateFrom || correctionDateTo ? t("No matching corrections found.") : t("No Back Desk corrections logged yet.")}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>

            {totalCorrectionPages > 1 && (
              <div className="mt-4 flex items-center justify-between gap-2">
                <div className="text-sm text-muted-foreground">{t("Showing")}{paginatedCorrections.length} of {filteredCorrections.length} {t("entries")}
                </div>
                <div className="flex gap-1">
                  <Button aria-label={t("Previous")}
                    variant="outline"
                    size="sm"
                    onClick={() => setCorrectionPage((p) => Math.max(1, p - 1))}
                    disabled={correctionPage === 1}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <span className="px-2 py-1 text-sm">
                    {t("Page")} {correctionPage} of {totalCorrectionPages}
                  </span>
                  <Button aria-label={t("Next")}
                    variant="outline"
                    size="sm"
                    onClick={() => setCorrectionPage((p) => Math.min(totalCorrectionPages, p + 1))}
                    disabled={correctionPage === totalCorrectionPages}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
                <Select
                  value={String(correctionPageSize)}
                  onValueChange={(v) => {
                    setCorrectionPageSize(Number(v));
                    setCorrectionPage(1);
                  }}
                >
                  <SelectTrigger aria-label={t("Rows per page")} className="w-[110px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="10">10 / page</SelectItem>
                    <SelectItem value="20">20 / page</SelectItem>
                    <SelectItem value="50">50 / page</SelectItem>
                    <SelectItem value="100">100 / page</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
          </CardContent>
        </Card>
        <DeleteConfirmDialog
          open={showDeleteDialog}
          onOpenChange={setShowDeleteDialog}
          inspection={deleteInspection}
          onConfirm={confirmDelete}
          isPending={deleteMutation.isPending}
        />

        <BatchDeleteDialog
          open={showBatchDeleteDialog}
          onOpenChange={setShowBatchDeleteDialog}
          count={selectedRecordIds.size}
          onConfirm={handleBatchDelete}
          isPending={batchDeleteMutation.isPending}
        />

        <Dialog open={!!viewingRecord} onOpenChange={() => setViewingRecord(null)}>
          <DialogContent className="max-h-[88dvh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{t("Full Record")}</DialogTitle>
              <DialogDescription>{t("Complete data from")} {selectedTable}</DialogDescription>
            </DialogHeader>
            <pre className="rounded-lg bg-muted p-4 text-xs overflow-x-auto">
              {JSON.stringify(viewingRecord, null, 2)}
            </pre>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}

// Custom debounce hook
function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);
  useEffect(() => {
    const handler = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(handler);
  }, [value, delay]);
  return debouncedValue;
}
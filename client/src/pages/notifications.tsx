import { serverText } from "@/lib/server-text";
import { useResultsStart } from "@/hooks/use-results-start";
import { useNotificationInbox, type InboxAlert } from "@/lib/notification-inbox";
import { fr as french } from "date-fns/locale";
import { t, language, enumLabel } from "@/lib/language";
import { useState, useMemo } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  Check,
  Trash2,
  Search,
  ChevronLeft,
  ChevronRight,
  Loader2,
  MailOpen,
  Mail,
  CheckSquare,
  Square,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatDistanceToNow } from "date-fns";


const typeColors: Record<string, string> = {
  sale: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  customer: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  payment: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400",
  shipment: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400",
  low_stock: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
  system: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400",
};

export default function NotificationsPage() {
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Filter & pagination state
  const [filter, setFilter] = useState<"all" | "unread" | "read">("all");
  const [search, setSearch] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const resultStart=useResultsStart(currentPage,pageSize);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [showBulkDeleteDialog, setShowBulkDeleteDialog] = useState(false);

  // Queries
  const {query:{isLoading,isError,refetch,hasNextPage,fetchNextPage,isFetchingNextPage},alerts:notifications,target,dialog,unreadCount}=useNotificationInbox();

  // Mutations
  const markAsReadMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("PATCH", `/api/notifications/${id}/read`, { isRead: true });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
    },
  });

  const markAsUnreadMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("PATCH", `/api/notifications/${id}/read`, { isRead: false });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
    },
  });

  const markAllAsReadMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("PATCH", "/api/notifications/read-all");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
      toast({ title: t("All notifications marked as read") });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await apiRequest("DELETE", `/api/notifications/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
      toast({ title: t("Notification deleted") });
    },
  });

  const bulkDeleteMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      await Promise.all(ids.map((id) => apiRequest("DELETE", `/api/notifications/${id}`)));
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
      setSelectedIds(new Set());
      setShowBulkDeleteDialog(false);
      toast({ title: `${selectedIds.size} ${t("notification(s) deleted")}` });
    },
    onError: () => {
      toast({ title: t("Failed to delete some notifications"), variant: "destructive" });
    },
  });

  const bulkMarkAsReadMutation = useMutation({
    mutationFn: async (ids: number[]) => {
      await Promise.all(
        ids.map((id) => apiRequest("PATCH", `/api/notifications/${id}/read`, { isRead: true }))
      );
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/notifications"] });
      setSelectedIds(new Set());
      toast({ title: `${selectedIds.size} ${t("notification(s) marked as read")}` });
    },
  });

  // Derived data


  const filteredNotifications = useMemo(() => {
    let result = notifications;
    if (filter === "unread") result = result.filter((n) => !n.isRead);
    if (filter === "read") result = result.filter((n) => n.isRead);
    if (search.trim()) {
      const lower = search.toLowerCase();
      result = result.filter(
        (n) => `${n.title} ${n.message} ${serverText(n.title)} ${serverText(n.message)}`.toLowerCase().includes(lower)
      );
    }
    // Sort newest first
    return [...result].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }, [notifications, filter, search]);

  const paginatedNotifications = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredNotifications.slice(start, start + pageSize);
  }, [filteredNotifications, currentPage, pageSize]);

  const totalPages = Math.ceil(filteredNotifications.length / pageSize);

  // Reset page when filters change
  const handleFilterChange = (newFilter: typeof filter) => {
    setFilter(newFilter);
    setCurrentPage(1);
    setSelectedIds(new Set());
  };

  const handleSearchChange = (value: string) => {
    setSearch(value);
    setCurrentPage(1);
    setSelectedIds(new Set());
  };

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelectedIds(new Set(paginatedNotifications.map((n) => n.id)));
    } else {
      setSelectedIds(new Set());
    }
  };

  const handleSelectOne = (id: number, checked: boolean) => {
    const newSet = new Set(selectedIds);
    if (checked) newSet.add(id);
    else newSet.delete(id);
    setSelectedIds(newSet);
  };

  const handleBulkMarkRead = () => {
    bulkMarkAsReadMutation.mutate(Array.from(selectedIds));
  };

  const handleBulkDelete = () => {
    bulkDeleteMutation.mutate(Array.from(selectedIds));
  };

  const handleMarkReadToggle = (notification: InboxAlert) => {
    if (notification.isRead) {
      markAsUnreadMutation.mutate(notification.id);
    } else {
      markAsReadMutation.mutate(notification.id);
    }
  };

  // Loading skeleton
  if (isLoading) {
    return (
      <div className="space-y-6">
        <PageHeader title={t("Notifications")} description={t("View all your notifications")}>
          <Skeleton className="h-10 w-32" />
        </PageHeader>
        <div className="space-y-4">
          {Array.from({ length: 5 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-6">
                <div className="flex gap-4">
                  <Skeleton className="h-12 w-12 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-5 w-1/3" />
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-3 w-24" />
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if(isError)return <div role="alert">{language==="fr"?"Notifications indisponibles":"Notifications unavailable"} <Button onClick={()=>refetch()}>{t("Retry")}</Button></div>;
  const loadedUnread=notifications.filter(n=>!n.isRead).length;
  const hasUnread = unreadCount > 0;
  const anySelected = selectedIds.size > 0;

  return (
    <div className="space-y-6">
      {dialog}
      <PageHeader title={t("Notifications")} description={t("View all your notifications")}>
        <div className="flex flex-wrap gap-2">
          {anySelected && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={handleBulkMarkRead}
                disabled={bulkMarkAsReadMutation.isPending}
              >
                {bulkMarkAsReadMutation.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Check className="mr-2 h-4 w-4" />
                )}
                {t("Mark selected read")}
              </Button>
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setShowBulkDeleteDialog(true)}
                disabled={bulkDeleteMutation.isPending}
              >
                {bulkDeleteMutation.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Trash2 className="mr-2 h-4 w-4" />
                )}
                {t("Delete selected (")}{selectedIds.size})
              </Button>
            </>
          )}
          {hasUnread && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => markAllAsReadMutation.mutate()}
              disabled={markAllAsReadMutation.isPending}
            >
              {markAllAsReadMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              <Check className="mr-2 h-4 w-4" />
              {t("Mark all as read")}
            </Button>
          )}
        </div>
      </PageHeader>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          <Button
            variant={filter === "all" ? "default" : "outline"}
            size="sm"
            onClick={() => handleFilterChange("all")}
          >
            {t("All (")}{notifications.length})
          </Button>
          <Button
            variant={filter === "unread" ? "default" : "outline"}
            size="sm"
            onClick={() => handleFilterChange("unread")}
          >
            {t("Unread (")}{loadedUnread})
          </Button>
          <Button
            variant={filter === "read" ? "default" : "outline"}
            size="sm"
            onClick={() => handleFilterChange("read")}
          >
            {t("Read (")}{notifications.length - loadedUnread})
          </Button>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder={t("Search by title or message...")}
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="pl-9"
          />
        </div>
      </div>
      {hasNextPage && <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span>{language==="fr"?"Notifications chargées":"Notifications loaded"} · {notifications.length}</span>
        <Button variant="outline" disabled={isFetchingNextPage} onClick={()=>fetchNextPage()}>
          {language==="fr"?"Charger les plus anciennes":"Load older notifications"}
        </Button>
      </div>}
      {filteredNotifications.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16">
            <Bell className="h-16 w-16 text-muted-foreground/50 mb-4" />
            <h3 className="text-lg font-medium mb-2">{t("No notifications")}</h3>
            <p className="text-sm text-muted-foreground text-center">
              {search || filter !== "all"
                ? t("Try adjusting your filters or search")
                : t("You're all caught up! New notifications will appear here.")}
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          {paginatedNotifications.length > 0 && (
            <div className="flex items-center gap-2 px-4 py-2 bg-muted/30 rounded-md">
              <Checkbox
                id="select-all"
                aria-label={t("Select all")}
                checked={
                  paginatedNotifications.length > 0 &&
                  selectedIds.size === paginatedNotifications.length
                }
                onCheckedChange={handleSelectAll}
              />
              <label htmlFor="select-all" className="text-sm cursor-pointer">
                {t("Select all on this page")}
              </label>
              {anySelected && (
                <span className="text-xs text-muted-foreground ml-auto">
                  {selectedIds.size} {t("selected")}
                </span>
              )}
            </div>
          )}

          <div ref={resultStart} className="space-y-4">
            {paginatedNotifications.map((notification) => (
              <Card
                key={notification.id}
                className={`hover-elevate transition-all ${
                  !notification.isRead ? "border-primary/50 bg-primary/5" : ""
                }`}
                data-testid={`notification-${notification.id}`}
              >
                <CardContent className="p-3 sm:p-5">
                  <div className="flex items-start gap-2 sm:gap-4">
                    <Checkbox
                      aria-label={`${t("Select")} : ${serverText(notification.title)}`}
                      className="mt-1"
                      checked={selectedIds.has(notification.id)}
                      onCheckedChange={(checked) =>
                        handleSelectOne(notification.id, checked === true)
                      }
                    />
                    <div
                      className={`hidden sm:flex h-12 w-12 items-center justify-center rounded-full ${typeColors[notification.type]}`}
                    >
                      <Bell className="h-5 w-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <button type="button" disabled={!target(notification)} aria-haspopup={target(notification)?"dialog":undefined}
                          data-testid={"open-alert-"+notification.id}
                          className="min-w-0 flex-1 basis-52 space-y-1 text-left [overflow-wrap:anywhere] enabled:hover:text-primary"
                          onClick={event=>{
                            target(notification)?.open(event.currentTarget);
                            if(!notification.isRead)markAsReadMutation.mutate(notification.id);
                          }}>
                          <div className="flex items-center gap-2">
                            <h3 className="font-medium">{serverText(notification.title)}</h3>
                            {!notification.isRead && (
                              <span className="h-2 w-2 rounded-full bg-primary" />
                            )}
                          </div>
                          <p className="text-sm text-muted-foreground">
                            {serverText(notification.message)}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            <Badge
                              variant="outline"
                              className={`border-transparent capitalize ${typeColors[notification.type]}`}
                            >
                              {enumLabel(notification.type)}
                            </Badge>
                            <span className="text-xs text-muted-foreground">
                              {formatDistanceToNow(new Date(notification.createdAt), {
                                addSuffix: true, locale:language==="fr"?french:undefined,
                              })}
                            </span>
                          </div>
                          {target(notification) && <span className="block text-sm text-brand font-semibold">{language==="fr"?"Ouvrir le document":"Open document"} →</span>}
                        </button>
                        <div className="flex gap-1 shrink-0">
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => handleMarkReadToggle(notification)}
                            disabled={
                              notification.isRead
                                ? markAsUnreadMutation.isPending
                                : markAsReadMutation.isPending
                            }
                            title={notification.isRead ? t("Mark as unread") : t("Mark as read")}
                            data-testid={`button-mark-read-${notification.id}`}
                          >
                            {notification.isRead ? (
                              <Mail className="h-4 w-4" />
                            ) : (
                              <MailOpen className="h-4 w-4" />
                            )}
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-destructive hover:text-destructive"
                            onClick={() => deleteMutation.mutate(notification.id)}
                            disabled={deleteMutation.isPending}
                            title={t("Supprimer")}
                            data-testid={`button-delete-${notification.id}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
          {totalPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t">
              <div className="text-sm text-muted-foreground">{t("Showing")}{paginatedNotifications.length} {t("of")} {filteredNotifications.length} {t("notifications")}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage === 1}
                >
                  <ChevronLeft className="h-4 w-4" />{t("Previous")}</Button>
                <span className="text-sm">
                  {t("Page")} {currentPage} {t("of")} {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage === totalPages}
                >{t("Next")}<ChevronRight className="h-4 w-4 ml-1" />
                </Button>
                <Select
                  value={String(pageSize)}
                  onValueChange={(v) => {
                    setPageSize(Number(v));
                    setCurrentPage(1);
                  }}
                >
                  <SelectTrigger aria-label={t("Rows per page")} className="w-[100px]">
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
            </div>
          )}
        </>
      )}
      <Dialog open={showBulkDeleteDialog} onOpenChange={setShowBulkDeleteDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-5 w-5" />{t("Delete")}{selectedIds.size} {t("notification(s)")}
            </DialogTitle>
            <DialogDescription>
              {t("This action cannot be undone. These notifications will be permanently deleted.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowBulkDeleteDialog(false)}>{t("Cancel")}</Button>
            <Button variant="destructive" onClick={handleBulkDelete}>
              {bulkDeleteMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {t("Delete All")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
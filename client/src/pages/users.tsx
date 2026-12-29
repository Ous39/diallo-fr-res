import { Label } from "@/components/ui/label";
import { serverText } from "@/lib/server-text";
import { t } from "@/lib/language";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { format } from "date-fns";
import {
  Users,
  Plus,
  Pencil,
  Loader2,
  Shield,
  ShieldOff,
  UserCheck,
  UserX,
  Eye,
  KeyRound,
  Activity,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth-context";
import type { User, ActivityLog } from "@shared/schema";

type UserWithoutSensitive = Omit<User, "password" | "twoFactorSecret" | "twoFactorBackupCodes"> & { shopName?: string | null };

type BranchOption = { id: number; name: string; code: string; isActive?: boolean };

type AccountLimits = {
  isOwner: boolean;
  totalUserLimit: number | null;
  usersCreatedByMe: number;
  canCreateAdmins: boolean;
  adminAccountLimit: number | null;
  adminAccountsCreatedByMe: number;
};

const userSchema = z.object({
  email: z.string().email(t("Invalid email address")),
  password: z.string().min(8, t("Utilisez au moins 8 caractères")).optional().or(z.literal("")),
  firstName: z.string().min(1, t("First name is required")),
  lastName: z.string().min(1, t("Last name is required")),
  role: z.enum(["admin", "employee", "back_desk", "developer"]),
  shopId: z.union([z.coerce.number(), z.literal("none"), z.literal("")]).optional(),
  phone: z.string().optional(),
});

// The device’s own list: it opens reliably on every phone and browser.
const listClass = "flex h-11 w-full rounded-md border border-input bg-card px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring";

type UserForm = z.infer<typeof userSchema>;

export default function UsersPage() {
  const { user: currentUser, isBackDesk, isDeveloper } = useAuth();
  const { toast } = useToast();
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserWithoutSensitive | null>(null);
  const [toggleUserId, setToggleUserId] = useState<number | null>(null);
  const [reset2faUserId, setReset2faUserId] = useState<number | null>(null);
  const [viewingActivityUserId, setViewingActivityUserId] = useState<number | null>(null);

  const { data: users = [], isLoading } = useQuery<UserWithoutSensitive[]>({
    queryKey: ["/api/users"],
  });

  const { data: branches = [] } = useQuery<BranchOption[]>({
    queryKey: ["/api/shops"],
  });

  const { data: accountLimits } = useQuery<AccountLimits>({
    queryKey: ["/api/admin/account-limits"],
  });

  const { data: userActivity = [], isLoading: isLoadingActivity } = useQuery<ActivityLog[]>({
    queryKey: ["/api/users", viewingActivityUserId, "activity"],
    queryFn: async () => {
      if (!viewingActivityUserId) return [];
      const res = await fetch(`/api/users/${viewingActivityUserId}/activity`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error(t("Failed to fetch activity"));
      return res.json();
    },
    enabled: !!viewingActivityUserId,
  });

  // Owner only: how many devices this account may use at the same time. Empty means the general limit.
  const { data: controls } = useQuery<{ devices: { all: number; users: Record<string, number> } }>({ queryKey: ["/api/backdesk/client-controls"], enabled: isBackDesk });
  const [devices, setDevices] = useState("");

  const form = useForm<z.input<typeof userSchema>, unknown, UserForm>({
    resolver: zodResolver(userSchema),
    defaultValues: {
      email: "",
      password: "",
      firstName: "",
      lastName: "",
      role: "employee",
      shopId: "none",
      phone: "",
    },
  });

  const createMutation = useMutation({
    mutationFn: async (data: UserForm) => {
      const res = await apiRequest("POST", "/api/users", data);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setIsDialogOpen(false);
      form.reset();
      toast({ title: t("User created successfully") });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to create user"),
        description: error.message,
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, data }: { id: number; data: UserForm }) => {
      const updateData = { ...data };
      if (!updateData.password) {
        delete updateData.password;
      }
      const res = await apiRequest("PATCH", `/api/users/${id}`, updateData);
      if (isBackDesk && devices !== String(controls?.devices.users[id] ?? "")) {
        await apiRequest("POST", "/api/backdesk/client-controls", { devices: { user: { id, limit: devices ? Number(devices) : null } } });
        queryClient.invalidateQueries({ queryKey: ["/api/backdesk/client-controls"] });
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setIsDialogOpen(false);
      setEditingUser(null);
      form.reset();
      toast({ title: t("User updated successfully") });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to update user"),
        description: error.message,
      });
    },
  });

  const toggleActiveMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("POST", `/api/users/${id}/toggle-active`);
      return res.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setToggleUserId(null);
      toast({ 
        title: data.isActive ? t("User activated") : t("User deactivated") 
      });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to toggle user status"),
        description: error.message,
      });
    },
  });

  const reset2faMutation = useMutation({
    mutationFn: async (id: number) => {
      const res = await apiRequest("POST", `/api/users/${id}/reset-2fa`);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setReset2faUserId(null);
      toast({ title: t("Two-factor authentication reset successfully") });
    },
    onError: (error: any) => {
      toast({
        variant: "destructive",
        title: t("Failed to reset 2FA"),
        description: error.message,
      });
    },
  });

  const handleOpenCreate = () => {
    setEditingUser(null);
    form.reset({
      email: "",
      password: "",
      firstName: "",
      lastName: "",
      role: "employee",
      shopId: "none",
      phone: "",
    });
    setIsDialogOpen(true);
  };

  const handleOpenEdit = (user: UserWithoutSensitive) => {
    setEditingUser(user);
    setDevices(String(controls?.devices.users[user.id] ?? ""));
    form.reset({
      email: user.email,
      password: "",
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role as "admin" | "employee" | "back_desk" | "developer",
      shopId: (user as any).shopId || "none",
      phone: user.phone || "",
    });
    setIsDialogOpen(true);
  };

  const onSubmit = (data: UserForm) => {
    if (!isBackDesk && (data.role === "back_desk" || data.role === "developer")) {
      toast({
        variant: "destructive",
        title: t("Not allowed"),
        description: t("You are not allowed to create this role."),
      });
      return;
    }

    if (!isBackDesk && data.role === "admin" && !accountLimits?.canCreateAdmins) {
      toast({
        variant: "destructive",
        title: t("Not allowed"),
        description: t("Your account is not allowed to create Administrator accounts."),
      });
      return;
    }

    if (editingUser) {
      updateMutation.mutate({ id: editingUser.id, data });
    } else {
      if (!data.password) {
        toast({
          variant: "destructive",
          title: t("Password required"),
          description: t("Please enter a password for the new user"),
        });
        return;
      }
      createMutation.mutate(data);
    }
  };

  const canChooseAdmin = isBackDesk || !!accountLimits?.canCreateAdmins || editingUser?.role === "admin";

  const activeUsers = users.filter((u) => u.isActive);
  const adminCount = users.filter((u) => u.role === "admin" || u.role === "back_desk" || u.role === "developer").length;
  const developerCount = users.filter((u) => u.role === "developer").length;

  const getRoleLabel = (role: string) => role === "back_desk" ? t("Back Desk") : role === "developer" ? t("Developer") : role === "admin" ? t("Admin") : t("Employee");

  const getActivityBadge = (action: string) => {
    if (action.includes("create") || action.includes("add")) {
      return "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400";
    }
    if (action.includes("update") || action.includes("edit")) {
      return "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400";
    }
    if (action.includes("delete") || action.includes("remove") || action.includes("deactivate")) {
      return "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400";
    }
    if (action.includes("login") || action.includes("logged")) {
      return "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400";
    }
    return "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400";
  };

  const viewingUser = users.find((u) => u.id === viewingActivityUserId);

  return (
    <div className="space-y-6">
      <PageHeader
        title={t("User Management")}
        description={t("Add and manage user accounts")}
        action={{
          label: t("Add User"),
          onClick: handleOpenCreate,
          icon: Plus,
        }}
      />

      <div className="user-summary grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("Total Users")}</CardTitle>
            <Users className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-total-users">
              {users.length}
            </div>
            <p className="text-xs text-muted-foreground">{activeUsers.length} {t("active")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("Administrators")}</CardTitle>
            <Shield className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-admin-count">
              {adminCount}
            </div>
            <p className="text-xs text-muted-foreground">{t("Includes admins/developers")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">{t("Employees")}</CardTitle>
            <UserCheck className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold" data-testid="text-employee-count">
              {users.length - adminCount}
            </div>
            <p className="text-xs text-muted-foreground">{t("With limited access")}</p>
          </CardContent>
        </Card>
        {!isBackDesk && accountLimits && (
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">{t("Account Limit")}</CardTitle>
              <Shield className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                {accountLimits.usersCreatedByMe}/{accountLimits.totalUserLimit ?? "∞"}
              </div>
              <p className="text-xs text-muted-foreground">
                {t("Admin accounts:")} {accountLimits.canCreateAdmins ? `${accountLimits.adminAccountsCreatedByMe}/${accountLimits.adminAccountLimit ?? "∞"}` : t("Not enabled")}
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t("All Users")}</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : users.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <Users className="h-12 w-12 mx-auto mb-4 opacity-50" />
              <p>{t("No users found")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <div className="user-table"><Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Name")}</TableHead>
                    <TableHead>{t("E-mail")}</TableHead>
                    <TableHead>{t("Role")}</TableHead>
                    <TableHead>{t("Branch")}</TableHead>
                    <TableHead>{t("Status")}</TableHead>
                    <TableHead>2FA</TableHead>
                    <TableHead>{t("Last Login")}</TableHead>
                    <TableHead className="text-right">{t("Actions")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map((user) => (
                    <TableRow key={user.id} data-testid={`row-user-${user.id}`}>
                      <TableCell className="font-medium">
                        {user.firstName} {user.lastName}
                        {user.id === currentUser?.id && (
                          <Badge variant="outline" className="ml-2 text-xs">{t("You")}</Badge>
                        )}
                      </TableCell>
                      <TableCell>{user.email}</TableCell>
                      <TableCell>
                        <Badge variant={user.role === "admin" || user.role === "back_desk" || user.role === "developer" ? "default" : "secondary"}>
                          {user.role === "back_desk" || user.role === "admin" || user.role === "developer" ? (
                            <><Shield className="h-3 w-3 mr-1" /> {getRoleLabel(user.role)}</>
                          ) : (
                            <><ShieldOff className="h-3 w-3 mr-1" /> {t("Employee")}</>
                          )}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{(user as any).shopName || t("General")}</Badge>
                      </TableCell>
                      <TableCell>
                        {user.isActive ? (
                          <Badge className="bg-green-600">{t("Active")}</Badge>
                        ) : (
                          <Badge variant="destructive">{t("Inactive")}</Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        {user.twoFactorEnabled ? (
                          <Badge variant="outline" className="text-green-600 border-green-600">
                            {t("Enabled")}
                          </Badge>
                        ) : (
                          <span className="text-muted-foreground text-sm">{t("Disabled")}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {user.lastLogin ? (
                          <span className="text-sm">
                            {format(new Date(user.lastLogin), "PPp")}
                          </span>
                        ) : (
                          <span className="text-muted-foreground text-sm">{t("Never")}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => setViewingActivityUserId(user.id)}
                            title={t("View Activity")}
                            data-testid={`button-activity-${user.id}`}
                          >
                            <Activity className="h-4 w-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => handleOpenEdit(user)}
                            title={t("Modifier")}
                            data-testid={`button-edit-${user.id}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          {user.id !== currentUser?.id && (
                            <>
                              <Button
                                size="icon"
                                variant="ghost"
                                onClick={() => setToggleUserId(user.id)}
                                title={user.isActive ? t("Deactivate") : t("Activate")}
                                data-testid={`button-toggle-${user.id}`}
                              >
                                {user.isActive ? (
                                  <UserX className="h-4 w-4 text-destructive" />
                                ) : (
                                  <UserCheck className="h-4 w-4 text-green-600" />
                                )}
                              </Button>
                              {user.twoFactorEnabled && (
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => setReset2faUserId(user.id)}
                                  title={t("Reset 2FA")}
                                  data-testid={`button-reset2fa-${user.id}`}
                                >
                                  <KeyRound className="h-4 w-4 text-orange-500" />
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table></div>
            </div>
          )}
        </CardContent>
      </Card>
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingUser ? t("Edit User") : t("Add New User")}
            </DialogTitle>
            <DialogDescription>
              {editingUser 
                ? t("Update user information. Leave password blank to keep current password.")
                : t("Create a new user account.")}
            </DialogDescription>
          </DialogHeader>
          <Form {...form}>
            <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="firstName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("First Name")}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="John"
                          data-testid="input-firstName"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="lastName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Last Name")}</FormLabel>
                      <FormControl>
                        <Input
                          placeholder="Doe"
                          data-testid="input-lastName"
                          {...field}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <FormField
                control={form.control}
                name="email"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("E-mail")}</FormLabel>
                    <FormControl>
                      <Input
                        type="email"
                        placeholder="john@example.com"
                        data-testid="input-email"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="password"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t("Password")}
                    </FormLabel>
                    <FormControl>
                      <Input
                        type="password"
                        placeholder={editingUser ? "••••••••" : t("Enter password")}
                        data-testid="input-password"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="phone"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Phone (Optional)")}</FormLabel>
                    <FormControl>
                      <Input
                        placeholder="+221 77 123 45 67"
                        data-testid="input-phone"
                        {...field}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="role"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Role")}</FormLabel>
                    <FormControl>
                      <select data-testid="select-role" className={listClass} {...field}>
                        {isBackDesk && <option value="back_desk">{t("Owner / System Controller")}</option>}
                        {isBackDesk && <option value="developer">{t("Developer / UI Maintainer")}</option>}
                        <option value="admin" disabled={!canChooseAdmin}>{t("Administrator")}{canChooseAdmin ? "" : ` (${t("owner’s permission needed")})`}</option>
                        <option value="employee">{t("Employee")}</option>
                      </select>
                    </FormControl>
                    <FormMessage />
                    {!isBackDesk && !accountLimits?.canCreateAdmins && (
                      <p className="text-xs text-muted-foreground">{t("To allow administrators to create administrators, the owner opens Owner console › Owner settings.")}</p>
                    )}
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="shopId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Shop / Branch")}</FormLabel>
                    <FormControl>
                      <select data-testid="select-user-branch" className={listClass} {...field} value={String(field.value || "none")}>
                        <option value="none">{t("General / no branch")}</option>
                        {branches.map(branch => <option key={branch.id} value={String(branch.id)}>{branch.name} ({branch.code})</option>)}
                      </select>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              {isBackDesk && editingUser && <div className="grid gap-2">
                <Label htmlFor="user-devices">{t("Devices signed in at the same time")}</Label>
                <select id="user-devices" className={listClass} value={devices} onChange={event => setDevices(event.target.value)}>
                  <option value="">{t("Same as other accounts")} ({controls?.devices.all ?? 1})</option>
                  {[1, 2, 3, 4, 5].map(count => <option key={count} value={count}>{count} {count === 1 ? t("device") : t("devices")}</option>)}
                </select>
              </div>}
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsDialogOpen(false)}
                >{t("Cancel")}</Button>
                <Button
                  type="submit"
                  disabled={createMutation.isPending || updateMutation.isPending}
                  data-testid="button-save-user"
                >
                  {(createMutation.isPending || updateMutation.isPending) && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  {editingUser ? t("Update") : t("Create User")}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
      <AlertDialog open={toggleUserId !== null} onOpenChange={() => setToggleUserId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {users.find((u) => u.id === toggleUserId)?.isActive
                ? t("Deactivate User")
                : t("Activate User")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {users.find((u) => u.id === toggleUserId)?.isActive
                ? t("This user will no longer be able to log in. You can reactivate them later.")
                : t("This user will be able to log in and access the system again.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Annuler")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => toggleUserId && toggleActiveMutation.mutate(toggleUserId)}
              className={
                users.find((u) => u.id === toggleUserId)?.isActive
                  ? "bg-destructive text-destructive-foreground hover:bg-destructive/90"
                  : ""
              }
            >
              {users.find((u) => u.id === toggleUserId)?.isActive ? t("Deactivate") : t("Activate")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={reset2faUserId !== null} onOpenChange={() => setReset2faUserId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Reset Two-Factor Authentication")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("This will disable 2FA for this user. They will need to set it up again if they want to use it.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Annuler")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => reset2faUserId && reset2faMutation.mutate(reset2faUserId)}
            >
              {t("Reset 2FA")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={viewingActivityUserId !== null} onOpenChange={() => setViewingActivityUserId(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {t("Activity Log -")} {viewingUser?.firstName} {viewingUser?.lastName}
            </DialogTitle>
            <DialogDescription>
              {t("Recent actions performed by this user")}
            </DialogDescription>
          </DialogHeader>
          <div className="min-w-0 pr-4">
            {isLoadingActivity ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : userActivity.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                <Activity className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>{t("No activity recorded for this user")}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {userActivity.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-start gap-3 p-3 rounded-lg border bg-card"
                  >
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <Badge className={getActivityBadge(log.action)}>
                          {serverText(log.action)}
                        </Badge>
                        <span className="text-sm text-muted-foreground">
                          {serverText(log.entityType)}
                        </span>
                      </div>
                      {log.details && (
                        <p className="text-sm text-muted-foreground">{serverText(log.details)}</p>
                      )}
                      <p className="text-xs text-muted-foreground mt-1">
                        {format(new Date(log.createdAt), "PPp")}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

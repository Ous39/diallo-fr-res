import { enumLabel } from "@/lib/language";
import { t } from "@/lib/language";
import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useAuth } from "@/lib/auth-context";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Loader2, User, Lock, Shield, Eye, EyeOff, Smartphone } from "lucide-react";

const profileFormSchema = z.object({
  firstName: z.string().min(1, t("First name is required")),
  lastName: z.string().min(1, t("Last name is required")),
  phone: z.string().optional(),
});

const passwordFormSchema = z.object({
  currentPassword: z.string().min(1, t("Current password is required")),
  newPassword: z.string().min(8, t("Utilisez au moins 8 caractères")),
  confirmPassword: z.string().min(1, t("Please confirm your password")),
}).refine(data => data.newPassword === data.confirmPassword, {
  message: t("Passwords don't match"),
  path: ["confirmPassword"],
});

type ProfileFormData = z.infer<typeof profileFormSchema>;
type PasswordFormData = z.infer<typeof passwordFormSchema>;

interface UserProfile {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
  role: string;
  isActive: boolean;
  twoFactorEnabled: boolean;
  createdAt: string;
}

interface TwoFactorStatus {
  enabled: boolean;
  backupCodesRemaining?: number;
}

interface TwoFactorSetupData {
  secret: string;
  qrCode: string;
}

export default function ProfilePage() {
  const { user: authUser } = useAuth();
  const { toast } = useToast();
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [setupDialogOpen, setSetupDialogOpen] = useState(false);
  const [disableDialogOpen, setDisableDialogOpen] = useState(false);
  const [setupData, setSetupData] = useState<TwoFactorSetupData | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");

  const { data: profile, isLoading } = useQuery<UserProfile>({
    queryKey: ["/api/profile"],
  });

  const profileForm = useForm<ProfileFormData>({
    resolver: zodResolver(profileFormSchema),
    defaultValues: {
      firstName: "",
      lastName: "",
      phone: "",
    },
    values: profile ? {
      firstName: profile.firstName,
      lastName: profile.lastName,
      phone: profile.phone || "",
    } : undefined,
  });

  const passwordForm = useForm<PasswordFormData>({
    resolver: zodResolver(passwordFormSchema),
    defaultValues: {
      currentPassword: "",
      newPassword: "",
      confirmPassword: "",
    },
  });

  const updateProfileMutation = useMutation({
    mutationFn: async (data: ProfileFormData) => {
      return apiRequest("PUT", "/api/profile", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
      queryClient.invalidateQueries({ queryKey: ["/api/user"] });
      toast({
        title: t("Profile updated"),
        description: t("Your profile has been updated successfully."),
      });
    },
    onError: () => {
      toast({
        title: t("Error"),
        description: t("Failed to update profile. Please try again."),
        variant: "destructive",
      });
    },
  });

  const changePasswordMutation = useMutation({
    mutationFn: async (data: PasswordFormData) => {
      const response = await apiRequest("PUT", "/api/profile", {
        currentPassword: data.currentPassword,
        newPassword: data.newPassword,
      });
      return response;
    },
    onSuccess: () => {
      toast({
        title: t("Password changed"),
        description: t("Your password has been changed successfully."),
      });
      passwordForm.reset();
    },
    onError: async (error: any) => {
      let message = "Failed to change password. Please check your current password.";
      if (error?.message) {
        message = error.message;
      } else if (error?.response) {
        try {
          const data = await error.response.json();
          message = data.message || message;
        } catch {}
      }
      toast({
        title: t("Error"),
        description: message,
        variant: "destructive",
      });
    },
  });

  const { data: twoFactorStatus, refetch: refetchTwoFactorStatus } = useQuery<TwoFactorStatus>({
    queryKey: ["/api/auth/2fa/status"],
  });

  const setup2FAMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/auth/2fa/setup");
      return res.json();
    },
    onSuccess: (data) => {
      setSetupData(data);
      setSetupDialogOpen(true);
    },
    onError: () => {
      toast({
        title: t("Error"),
        description: t("Failed to start 2FA setup. Please try again."),
        variant: "destructive",
      });
    },
  });

  const verify2FAMutation = useMutation({
    mutationFn: async (code: string) => {
      const res = await apiRequest("POST", "/api/auth/2fa/verify", { code });
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: t("2FA Enabled"),
        description: t("Two-factor authentication has been enabled for your account."),
      });
      setSetupDialogOpen(false);
      setSetupData(null);
      setVerifyCode("");
      refetchTwoFactorStatus();
      queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
    },
    onError: () => {
      toast({
        title: t("Error"),
        description: t("Invalid verification code. Please try again."),
        variant: "destructive",
      });
    },
  });

  const disable2FAMutation = useMutation({
    mutationFn: async ({ password, code }: { password: string; code: string }) => {
      const res = await apiRequest("POST", "/api/auth/2fa/disable", { password, code });
      return res.json();
    },
    onSuccess: () => {
      toast({
        title: t("2FA Disabled"),
        description: t("Two-factor authentication has been disabled for your account."),
      });
      setDisableDialogOpen(false);
      setDisablePassword("");
      setDisableCode("");
      refetchTwoFactorStatus();
      queryClient.invalidateQueries({ queryKey: ["/api/profile"] });
    },
    onError: () => {
      toast({
        title: t("Error"),
        description: t("Failed to disable 2FA. Check your password and code."),
        variant: "destructive",
      });
    },
  });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight" data-testid="text-page-title">{t("My Profile")}</h1>
        <p className="text-muted-foreground">
          {t("Manage your account settings and preferences")}
        </p>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <User className="h-5 w-5" />
              {t("Account Information")}
            </CardTitle>
            <CardDescription>
              {t("View your account details")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("E-mail")}</span>
              <span className="font-medium" data-testid="text-profile-email">{profile?.email}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("Role")}</span>
              <Badge variant={profile?.role === "admin" || profile?.role === "back_desk" ? "default" : "secondary"} data-testid="badge-profile-role">
                {enumLabel(profile?.role)}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("Status")}</span>
              <Badge variant={profile?.isActive ? "default" : "destructive"} data-testid="badge-profile-status">
                {profile?.isActive ? t("Active") : t("Inactive")}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">2FA</span>
              <Badge variant={profile?.twoFactorEnabled ? "default" : "outline"} data-testid="badge-profile-2fa">
                {profile?.twoFactorEnabled ? t("Enabled") : t("Disabled")}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Shield className="h-5 w-5" />
              {t("Security Status")}
            </CardTitle>
            <CardDescription>
              {t("Manage your account security")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div>
                <p className="font-medium">{t("Two-Factor Authentication")}</p>
                <p className="text-sm text-muted-foreground">
                  {twoFactorStatus?.enabled
                    ? t("Your account is protected with 2FA")
                    : t("Enable 2FA for enhanced security")}
                </p>
                {twoFactorStatus?.enabled && twoFactorStatus.backupCodesRemaining !== undefined && (
                  <p className="text-sm text-muted-foreground">
                    {twoFactorStatus.backupCodesRemaining} {t("backup codes remaining")}
                  </p>
                )}
              </div>
              {twoFactorStatus?.enabled ? (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setDisableDialogOpen(true)}
                  data-testid="button-disable-2fa"
                >
                  {t("Disable 2FA")}
                </Button>
              ) : (
                <Button
                  size="sm"
                  onClick={() => setup2FAMutation.mutate()}
                  disabled={setup2FAMutation.isPending}
                  data-testid="button-enable-2fa"
                >
                  {setup2FAMutation.isPending && (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  )}
                  <Smartphone className="mr-2 h-4 w-4" />
                  {t("Enable 2FA")}
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>

      <Separator />

      {(authUser?.role === "admin" || authUser?.role === "back_desk") && (
        <Card>
          <CardHeader>
            <CardTitle>{t("Personal Information")}</CardTitle>
            <CardDescription>
              {t("Update your personal details")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Form {...profileForm}>
              <form onSubmit={profileForm.handleSubmit((data) => updateProfileMutation.mutate(data))} className="space-y-4">
                <div className="grid gap-4 md:grid-cols-2">
                  <FormField
                    control={profileForm.control}
                    name="firstName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("First Name")}</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            data-testid="input-profile-firstname"
                            placeholder={t("Enter your first name")}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <FormField
                    control={profileForm.control}
                    name="lastName"
                    render={({ field }) => (
                      <FormItem>
                        <FormLabel>{t("Last Name")}</FormLabel>
                        <FormControl>
                          <Input
                            {...field}
                            data-testid="input-profile-lastname"
                            placeholder={t("Enter your last name")}
                          />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                </div>
                <FormField
                  control={profileForm.control}
                  name="phone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t("Phone Number")}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          data-testid="input-profile-phone"
                          placeholder={t("Enter your phone number")}
                        />
                      </FormControl>
                      <FormDescription>{t("Optional contact number")}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <Button 
                  type="submit" 
                  disabled={updateProfileMutation.isPending}
                  data-testid="button-save-profile"
                >
                  {updateProfileMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {t("Save Changes")}
                </Button>
              </form>
            </Form>
          </CardContent>
        </Card>
      )}

      {authUser?.role !== "admin" && (
        <Card>
          <CardHeader>
            <CardTitle>{t("Personal Information")}</CardTitle>
            <CardDescription>
              {t("Your personal details (managed by admin)")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("First Name")}</span>
              <span className="font-medium">{profile?.firstName}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("Last Name")}</span>
              <span className="font-medium">{profile?.lastName}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t("Phone")}</span>
              <span className="font-medium">{profile?.phone || t("Not set")}</span>
            </div>
            <p className="text-sm text-muted-foreground mt-4">
              {t("Contact an administrator to update your personal information.")}
            </p>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Lock className="h-5 w-5" />
            {t("Change Password")}
          </CardTitle>
          <CardDescription>
            {t("Update your password to keep your account secure")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Form {...passwordForm}>
            <form onSubmit={passwordForm.handleSubmit((data) => changePasswordMutation.mutate(data))} className="space-y-4">
              <FormField
                control={passwordForm.control}
                name="currentPassword"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Current Password")}</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <Input
                          {...field}
                          type={showCurrentPassword ? "text" : "password"}
                          data-testid="input-current-password"
                          placeholder={t("Enter your current password")}
                        />
                        <Button aria-label={t("Show or hide password")}
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                          onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                        >
                          {showCurrentPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </Button>
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={passwordForm.control}
                name="newPassword"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("New Password")}</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <Input
                          {...field}
                          type={showNewPassword ? "text" : "password"}
                          data-testid="input-new-password"
                          placeholder={t("Enter your new password")}
                        />
                        <Button aria-label={t("Show or hide password")}
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                          onClick={() => setShowNewPassword(!showNewPassword)}
                        >
                          {showNewPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </Button>
                      </div>
                    </FormControl>
                    <FormDescription>{t("Utilisez au moins 8 caractères")}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={passwordForm.control}
                name="confirmPassword"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t("Confirm New Password")}</FormLabel>
                    <FormControl>
                      <div className="relative">
                        <Input
                          {...field}
                          type={showConfirmPassword ? "text" : "password"}
                          data-testid="input-confirm-password"
                          placeholder={t("Confirm your new password")}
                        />
                        <Button aria-label={t("Show or hide password")}
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                          onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                        >
                          {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </Button>
                      </div>
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <Button 
                type="submit" 
                disabled={changePasswordMutation.isPending}
                data-testid="button-change-password"
              >
                {changePasswordMutation.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t("Change Password")}
              </Button>
            </form>
          </Form>
        </CardContent>
      </Card>
      <Dialog open={setupDialogOpen} onOpenChange={setSetupDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Set Up Two-Factor Authentication")}</DialogTitle>
            <DialogDescription>
              {t("Scan the QR code with your authenticator app (Google Authenticator, Authy, etc.)")}
            </DialogDescription>
          </DialogHeader>
          {setupData && (
            <div className="space-y-4">
              <div className="flex justify-center">
                <img src={setupData.qrCode} alt={t("2FA QR Code")} className="border rounded-lg" />
              </div>
              <div className="text-center">
                <p className="text-sm text-muted-foreground mb-1">{t("Or enter this code manually:")}</p>
                <code className="bg-muted px-2 py-1 rounded text-sm">{setupData.secret}</code>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-medium">{t("Enter the 6-digit code from your app:")}</p>
                <InputOTP
                  value={verifyCode}
                  onChange={setVerifyCode}
                  maxLength={6}
                  data-testid="input-setup-2fa-code"
                >
                  <InputOTPGroup>
                    <InputOTPSlot index={0} />
                    <InputOTPSlot index={1} />
                    <InputOTPSlot index={2} />
                    <InputOTPSlot index={3} />
                    <InputOTPSlot index={4} />
                    <InputOTPSlot index={5} />
                  </InputOTPGroup>
                </InputOTP>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setSetupDialogOpen(false);
              setSetupData(null);
              setVerifyCode("");
            }}>{t("Cancel")}</Button>
            <Button
              onClick={() => verify2FAMutation.mutate(verifyCode)}
              disabled={verifyCode.length !== 6 || verify2FAMutation.isPending}
              data-testid="button-confirm-2fa-setup"
            >
              {verify2FAMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {t("Verify & Enable")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <Dialog open={disableDialogOpen} onOpenChange={setDisableDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Disable Two-Factor Authentication")}</DialogTitle>
            <DialogDescription>
              {t("Enter your password and a code from your authenticator app to disable 2FA.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">{t("Mot de passe")}</label>
              <Input
                type="password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                placeholder={t("Enter your password")}
                data-testid="input-disable-2fa-password"
              />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">{t("Authentication Code")}</label>
              <InputOTP
                value={disableCode}
                onChange={setDisableCode}
                maxLength={6}
                data-testid="input-disable-2fa-code"
              >
                <InputOTPGroup>
                  <InputOTPSlot index={0} />
                  <InputOTPSlot index={1} />
                  <InputOTPSlot index={2} />
                  <InputOTPSlot index={3} />
                  <InputOTPSlot index={4} />
                  <InputOTPSlot index={5} />
                </InputOTPGroup>
              </InputOTP>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => {
              setDisableDialogOpen(false);
              setDisablePassword("");
              setDisableCode("");
            }}>{t("Cancel")}</Button>
            <Button
              variant="destructive"
              onClick={() => disable2FAMutation.mutate({ password: disablePassword, code: disableCode })}
              disabled={!disablePassword || disableCode.length !== 6 || disable2FAMutation.isPending}
              data-testid="button-confirm-disable-2fa"
            >
              {disable2FAMutation.isPending && (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              )}
              {t("Disable 2FA")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

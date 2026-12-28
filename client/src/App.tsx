import { preferences } from "@/lib/preferences";
import "./workspace.css";
import "./modules.css";
import GuestShop from "@/pages/guest-shop";
import { LanguageSwitch } from "@/components/language-switch";
import { language, t } from "@/lib/language";
import { lazy, Suspense, useEffect, useState, useLayoutEffect, useRef } from "react";
import { Switch, Route, useLocation } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ThemeProvider } from "@/lib/theme-context";
import { AuthProvider, useAuth } from "@/lib/auth-context";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { PosBottomNav } from "@/components/pos-bottom-nav";
import { AppSidebar, PageFinder } from "@/components/app-sidebar";
import { ThemeToggle } from "@/components/theme-toggle";
import { NotificationBell } from "@/components/notification-bell";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Building2, CheckCircle2, Store } from "lucide-react";
import { AppErrorBoundary } from "@/components/error-boundary";
import { PageLoading } from "@/components/ui-state";
import { usePageAccess } from "@/lib/page-permissions";

import LandingPage from "@/pages/landing";
import LoginPage from "@/pages/login";
const DashboardPage = lazy(() => import("@/pages/dashboard"));
const ProductsPage = lazy(() => import("@/pages/products"));
const ProductFormPage = lazy(() => import("@/pages/product-form"));
const CustomersPage = lazy(() => import("@/pages/customers"));
const CustomerFormPage = lazy(() => import("@/pages/customer-form"));
const SalesPage = lazy(() => import("@/pages/sales"));
const QuickCheckout = lazy(() => import("@/pages/quick-checkout"));
const SaleReceiptPage = lazy(() => import("@/pages/sale-receipt"));
const SaleFormPage = lazy(() => import("@/pages/sale-form"));
const PaymentsPage = lazy(() => import("@/pages/payments"));
const InventoryPage = lazy(() => import("@/pages/inventory"));
const SuppliersPage = lazy(() => import("@/pages/suppliers"));
const OrdersPage = lazy(() => import("@/pages/orders"));
const OrderFormPage = lazy(() => import("@/pages/order-form"));
const OrderDetailsPage = lazy(() => import("@/pages/order-details"));
const ReportsPage = lazy(() => import("@/pages/reports"));
const CurrencyPage = lazy(() => import("@/pages/currency"));
const NotificationsPage = lazy(() => import("@/pages/notifications"));
const ActivityLogPage = lazy(() => import("@/pages/activity-log"));
const SettingsPage = lazy(() => import("@/pages/settings"));
const ExpensesPage = lazy(() => import("@/pages/expenses"));
const UsersPage = lazy(() => import("@/pages/users"));
const SettlementsPage = lazy(() => import("@/pages/settlements"));
const FollowUpsPage = lazy(() => import("@/pages/follow-ups"));
const AppointmentsPage = lazy(() => import("@/pages/appointments"));
const CustomPagesPage = lazy(() => import("@/pages/custom-pages"));
const CustomPageView = lazy(() => import("@/pages/custom-page-view"));
const ProfilePage = lazy(() => import("@/pages/profile"));
const PagePermissionsPage = lazy(() => import("@/pages/page-permissions"));
const WarehousePage = lazy(() => import("@/pages/warehouse"));
const CreditorsPage = lazy(() => import("@/pages/creditors"));
const DebtorsPage = lazy(() => import("@/pages/debtors"));
const PublicPortalPage = lazy(() => import("@/pages/public-portal"));
const BackDeskConsolePage = lazy(() => import("@/pages/backdesk-console"));
const DeveloperStudioPage = lazy(() => import("@/pages/developer-studio"));
const BranchesPage = lazy(() => import("@/pages/branches"));
const HelpPage = lazy(() => import("@/pages/help"));
const NotFound = lazy(() => import("@/pages/not-found"));
const AccessDeniedPage = lazy(() => import("@/pages/access-denied"));

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoading, sessionFailed, retrySession } = useAuth();
  const [, setLocation] = useLocation();
  useEffect(()=>{
    if(!isLoading&&!user&&!sessionFailed)setLocation("/staff",{replace:true});
  },[isLoading,user,sessionFailed,setLocation]);

  if (isLoading) return <PageLoading message={t("Vérification de votre session…")} />;
  if (!user&&sessionFailed) return <div className="mx-auto grid max-w-sm gap-4 px-5 py-20 text-center">
    <p role="alert">{language==="fr"?"Impossible de vérifier la session. Vérifiez la connexion au serveur.":"Could not check your session. Check the connection to the POS server."}</p>
    <button className="rounded-lg bg-primary p-3 text-primary-foreground" onClick={retrySession}>{language==="fr"?"Réessayer":"Retry"}</button>
  </div>;
  if(!user)return null;
  return <>{children}</>;
}


function PageAccessRoute({ pagePath, children }: { pagePath: string; children: React.ReactNode }) {
  const { isChecking, canAccess } = usePageAccess(pagePath);

  if (isChecking) {
    return <PageLoading message={t("Vérification des autorisations…")} />;
  }

  if (!canAccess) {
    return (
      <AppLayout>
        <AccessDeniedPage description={t("This page is not enabled for your account. Ask an authorized administrator to update your page permissions.")} />
      </AppLayout>
    );
  }

  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { isAdmin, isLoading } = useAuth();
  const [, setLocation] = useLocation();

  if (isLoading) {
    return <PageLoading message={t("Vérification de votre session…")} />;
  }

  if (!isAdmin) {
    return (
      <AppLayout>
        <AccessDeniedPage description={t("This area is only available to authorized management accounts.")} />
      </AppLayout>
    );
  }

  return <>{children}</>;
}

function DeveloperRoute({ children }: { children: React.ReactNode }) {
  const { isBackDesk, isDeveloper, isLoading } = useAuth();

  if (isLoading) {
    return <PageLoading message={t("Checking developer access...")} />;
  }

  if (!isBackDesk && !isDeveloper) {
    return (
      <AppLayout>
        <AccessDeniedPage description={t("Developer Studio is only available to Owner and Developer accounts.")} />
      </AppLayout>
    );
  }

  return <>{children}</>;
}

function BackDeskRoute({ children }: { children: React.ReactNode }) {
  const { isBackDesk, isLoading } = useAuth();

  if (isLoading) {
    return <PageLoading message={t("Checking Back Desk access...")} />;
  }

  if (!isBackDesk) {
    return (
      <AppLayout>
        <AccessDeniedPage description={t("Back Desk Console is restricted to the Owner / Back Desk account only. Admin accounts keep normal administrator access only.")} />
      </AppLayout>
    );
  }

  return <>{children}</>;
}

function BranchScopeSelector() {
  const { isAdmin, isBackDesk } = useAuth();
  useEffect(() => {
    const sync = () => setActiveShopId(preferences.getItem("activeShopId") || "all");
    window.addEventListener("active-shop-changed", sync);
    return () => window.removeEventListener("active-shop-changed", sync);
  }, []);
  const [activeShopId, setActiveShopId] = useState(() => preferences.getItem("activeShopId") || "all");
  const [branches, setBranches] = useState<any[]>([]);
  const [branchControl, setBranchControl] = useState<{ enabledForAdmin?: boolean; branchesCreated?: number } | null>(null);
  const [isLoadingBranches, setIsLoadingBranches] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    let isMounted = true;
    setIsLoadingBranches(true);

    Promise.all([
      fetch("/api/shops/access-control", { credentials: "include" }).then((res) => (res.ok ? res.json() : null)),
      fetch("/api/shops", { credentials: "include" }).then((res) => (res.ok ? res.json() : [])),
    ])
      .then(([control, shops]) => {
        if (!isMounted) return;
        const availableBranches = Array.isArray(shops) ? shops.filter((shop) => shop?.isActive !== false) : [];
        const storedShopId = preferences.getItem("activeShopId") || "all";
        const canUseBranchScope = !!control?.enabledForAdmin || isBackDesk;
        const storedBranchExists = storedShopId === "all" || availableBranches.some((shop) => String(shop.id) === storedShopId);

        if (!canUseBranchScope || !storedBranchExists) {
          preferences.setItem("activeShopId", "all");
          setActiveShopId("all");
        }

        setBranchControl(control);
        setBranches(availableBranches);
      })
      .catch(() => {
        if (!isMounted) return;
        preferences.setItem("activeShopId", "all");
        setActiveShopId("all");
        setBranchControl(null);
        setBranches([]);
      })
      .finally(() => {
        if (isMounted) setIsLoadingBranches(false);
      });

    return () => {
      isMounted = false;
    };
  }, [isAdmin]);

  if (!isAdmin) return null;
  if (!isBackDesk && !branchControl?.enabledForAdmin) return null;

  const activeBranch = branches.find((branch) => String(branch.id) === activeShopId);
  const selectedLabel = activeShopId === "all" ? t("Toutes les boutiques") : activeBranch?.name || t("Selected branch");

  const handleBranchChange = (value: string) => {
    setActiveShopId(value);
    preferences.setItem("activeShopId", value);
    window.dispatchEvent(new CustomEvent("active-shop-changed", { detail: { shopId: value } }));
    queryClient.invalidateQueries();
  };

  return (
    <section className="branch-picker" aria-label={t("Branch data scope")}>
          <Select value={activeShopId} onValueChange={handleBranchChange} disabled={isLoadingBranches}>
            <SelectTrigger className="w-full h-10 gap-2 bg-card [&>span]:truncate" title={selectedLabel}
              aria-label={t("Select a shop")}
              data-testid="select-active-branch-scope"
            >
              <SelectValue placeholder={isLoadingBranches ? t("Chargement…") : t("Choisir une boutique")} />
            </SelectTrigger>
            <SelectContent
              align="end"
              className="z-[80] max-h-[min(22rem,70vh)] w-[min(var(--radix-select-trigger-width),calc(100vw-2rem))] min-w-[16rem] bg-popover text-popover-foreground"
            >
              <SelectItem value="all" className="cursor-pointer">
                <span className="flex min-w-0 items-center gap-2">
                  <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{t("Toutes les boutiques")}</span>
                  {activeShopId === "all" && <CheckCircle2 className="ml-auto h-3.5 w-3.5 shrink-0 text-primary" />}
                </span>
              </SelectItem>
              {branches.map((branch) => (
                <SelectItem key={branch.id} value={String(branch.id)} className="cursor-pointer">
                  <span className="flex min-w-0 items-center gap-2">
                    <Store className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="truncate">{branch.name}</span>
                    {String(branch.id) === activeShopId && <CheckCircle2 className="ml-auto h-3.5 w-3.5 shrink-0 text-primary" />}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
    </section>
  );
}


function BranchesRouteGate({ children }: { children: React.ReactNode }) {
  const { isBackDesk } = useAuth();
  const [, setLocation] = useLocation();
  const [isChecking, setIsChecking] = useState(true);
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    if (isBackDesk) {
      setAllowed(true);
      setIsChecking(false);
      return;
    }
    fetch("/api/shops/access-control", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((control) => {
        const canOpen = Boolean(control?.enabledForAdmin);
        setAllowed(canOpen);
      })
      .catch(() => {
        setAllowed(false);
      })
      .finally(() => setIsChecking(false));
  }, [isBackDesk, setLocation]);

  if (isChecking) {
    return <PageLoading message={t("Vérification des autorisations…")} />;
  }

  if (!allowed) {
    return <AccessDeniedPage description={t("Branch management is not enabled for this account.")} />;
  }
  return <>{children}</>;
}

function useDeveloperUiConfig() {
  useEffect(() => {
    let isMounted = true;
    fetch("/api/ui-config", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((config) => {
        if (!isMounted || !config) return;
        const root = document.documentElement;
        if (config.primaryHsl) {
          root.style.setProperty("--primary", config.primaryHsl);
          root.style.setProperty("--ring", config.primaryHsl);
          root.style.setProperty("--sidebar-primary", config.primaryHsl);
          root.style.setProperty("--chart-1", config.primaryHsl);
        }
        root.dataset.uiDensity = config.density === "compact" ? "compact" : "comfortable";
        root.dataset.uiRadius = config.themeRadius || "soft";
        root.dataset.uiFontScale = config.fontScale || "normal";
        root.dataset.uiTableMode = config.tableMode || "comfortable";
        root.dataset.uiPageWidth = config.pageWidth || "fluid";
        root.dataset.uiMotion = config.animationLevel || "full";
      })
      .catch(() => undefined);
    return () => {
      isMounted = false;
    };
  }, []);
}

function AppLayout({ children }: { children: React.ReactNode }) {
  useDeveloperUiConfig();
  const [path] = useLocation();
  const dock = !path.endsWith("/edit") || /^\/(sales|orders)\//.test(path);
  const bar=useRef<HTMLElement>(null);
  useLayoutEffect(()=>{
    const header=bar.current;
    if(!header)return;
    // The branch selector wraps onto a second line on phones.
    const root=document.documentElement;
    function measure(){
      root.style.setProperty("--staff-bar",Math.ceil(header!.getBoundingClientRect().height)+"px");
    }
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(header);
    return ()=>{observer.disconnect();root.style.removeProperty("--staff-bar")};
  },[]);
  useLayoutEffect(()=>{window.scrollTo({top:0,left:0,behavior:"instant"});},[path]);
  const sidebarStyle = {
    "--sidebar-width": "15.5rem",
    "--sidebar-width-icon": "3rem",
  };

  return (
    <SidebarProvider style={sidebarStyle as React.CSSProperties}>
      <div className="workspace flex min-h-screen w-full overflow-x-clip bg-background text-foreground" data-dock={dock}>
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <header ref={bar} className="workspace-bar">
            <SidebarTrigger className="h-10 w-10" data-testid="button-sidebar-toggle"/>
            <PageFinder/>
            <BranchScopeSelector/>
            <div className="bar-actions">
              <NotificationBell />
              <LanguageSwitch />
              <ThemeToggle />
            </div>
          </header>
          <main className="app-main flex-1 min-w-0 overflow-x-clip p-3 sm:p-4 md:p-6 lg:p-8">
            <AppErrorBoundary>
              <Suspense fallback={<PageLoading />}>{children}</Suspense>
            </AppErrorBoundary>
          </main>
          {dock && <PosBottomNav/>}
        </div>
      </div>
    </SidebarProvider>
  );
}

function Router() {
  return (
    <Switch>
      <Route path="/shop" component={GuestShop} />
      <Route path="/" component={GuestShop} />
      <Route path="/staff" component={LoginPage} />
      <Route path="/login" component={LoginPage} />

      <Route path="/dashboard">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/dashboard">
            <AppLayout>
              <DashboardPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/products">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/products">
            <AppLayout>
              <ProductsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/products/new">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/products">
            <AppLayout>
              <ProductFormPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/products/:id">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/products">
            <AppLayout>
              <ProductFormPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/products/:id/edit">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/products">
            <AppLayout>
              <ProductFormPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/customers">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/customers">
            <AppLayout>
              <CustomersPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/customers/new">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/customers">
            <AppLayout>
              <CustomerFormPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/customers/:id">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/customers">
            <AppLayout>
              <CustomerFormPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/customers/:id/edit">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/customers">
            <AppLayout>
              <CustomerFormPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/sales">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/sales">
            <AppLayout>
              <SalesPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/sales/new">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/sales">
            <AppLayout>
              <QuickCheckout key="sales" />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/sales/:id">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/sales">
            <AppLayout>
              <SaleReceiptPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/sales/:id/edit">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/sales">
            <AppLayout>
              <SaleFormPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/payments">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/payments">
            <AppLayout>
              <PaymentsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/payments/new">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/payments">
            <AppLayout>
              <PaymentsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/inventory">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/inventory">
            <AppLayout>
              <InventoryPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/suppliers">
        <ProtectedRoute>
          <AdminRoute>
            <PageAccessRoute pagePath="/suppliers">
              <AppLayout>
                <SuppliersPage />
              </AppLayout>
            </PageAccessRoute>
          </AdminRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/orders">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/orders">
            <AppLayout>
              <OrdersPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/orders/new">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/orders">
            <AppLayout>
              <QuickCheckout key="orders" orderMode />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/orders/:id">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/orders">
            <AppLayout>
              <OrderDetailsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/orders/:id/edit">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/orders">
            <AppLayout>
              <OrderFormPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/reports">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/reports">
            <AppLayout>
              <ReportsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/users">
        <ProtectedRoute>
          <AdminRoute>
            <PageAccessRoute pagePath="/users">
              <AppLayout>
                <UsersPage />
              </AppLayout>
            </PageAccessRoute>
          </AdminRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/branches">
        <ProtectedRoute>
          <AdminRoute>
            <PageAccessRoute pagePath="/branches">
              <BranchesRouteGate>
                <AppLayout>
                  <BranchesPage />
                </AppLayout>
              </BranchesRouteGate>
            </PageAccessRoute>
          </AdminRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/expenses">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/expenses">
            <AppLayout>
              <ExpensesPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/settlements">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/settlements">
            <AppLayout>
              <SettlementsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/warehouse">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/warehouse">
            <AppLayout>
              <WarehousePage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/creditors">
        <ProtectedRoute>
          <AdminRoute>
            <PageAccessRoute pagePath="/creditors">
              <AppLayout>
                <CreditorsPage />
              </AppLayout>
            </PageAccessRoute>
          </AdminRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/debtors">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/debtors">
            <AppLayout>
              <DebtorsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/currency">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/currency">
            <AppLayout>
              <CurrencyPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/notifications">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/notifications">
            <AppLayout>
              <NotificationsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/activity-log">
        <ProtectedRoute>
          <AdminRoute>
            <PageAccessRoute pagePath="/activity-log">
              <AppLayout>
                <ActivityLogPage />
              </AppLayout>
            </PageAccessRoute>
          </AdminRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/settings">
        <ProtectedRoute>
          <AdminRoute>
            <PageAccessRoute pagePath="/settings">
              <AppLayout>
                <SettingsPage />
              </AppLayout>
            </PageAccessRoute>
          </AdminRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/follow-ups">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/follow-ups">
            <AppLayout>
              <FollowUpsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/appointments">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/appointments">
            <AppLayout>
              <AppointmentsPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/custom-pages">
        <ProtectedRoute>
          <AdminRoute>
            <PageAccessRoute pagePath="/custom-pages">
              <AppLayout>
                <CustomPagesPage />
              </AppLayout>
            </PageAccessRoute>
          </AdminRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/page/:slug">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/custom-pages">
            <AppLayout>
              <CustomPageView />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/profile">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/profile">
            <AppLayout>
              <ProfilePage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/help">
        <ProtectedRoute>
          <PageAccessRoute pagePath="/help">
            <AppLayout>
              <HelpPage />
            </AppLayout>
          </PageAccessRoute>
        </ProtectedRoute>
      </Route>


      <Route path="/developer-studio">
        <ProtectedRoute>
          <DeveloperRoute>
            <AppLayout>
              <DeveloperStudioPage />
            </AppLayout>
          </DeveloperRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/backdesk-console">
        <ProtectedRoute>
          <BackDeskRoute>
            <AppLayout>
              <BackDeskConsolePage />
            </AppLayout>
          </BackDeskRoute>
        </ProtectedRoute>
      </Route>

      <Route path="/page-permissions">
        <ProtectedRoute>
          <AdminRoute>
            <PageAccessRoute pagePath="/page-permissions">
              <AppLayout>
                <PagePermissionsPage />
              </AppLayout>
            </PageAccessRoute>
          </AdminRoute>
        </ProtectedRoute>
      </Route>
      <Route path="/public" component={PublicPortalPage} />
      <Route>
        <NotFound />
      </Route>
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <AuthProvider>
          <TooltipProvider>
            <Toaster />
            <AppErrorBoundary>
              <Suspense fallback={<PageLoading />}>
                <Router />
              </Suspense>
            </AppErrorBoundary>
          </TooltipProvider>
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;

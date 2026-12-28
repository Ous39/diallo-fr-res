import { useEffect, useState } from "react";
import { Search, ArrowRight, Plus, X } from "lucide-react";
import { Command, CommandInput, CommandList, CommandEmpty, CommandGroup, CommandItem } from "@/components/ui/command";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useSidebar } from "@/components/ui/sidebar";
import { t, language } from "@/lib/language";
import { Link, useLocation } from "wouter";
import logo from "@/assets/diallo-logo.png";
import {
  LayoutDashboard,
  Package,
  Warehouse,
  Truck,
  Users,
  ShoppingCart,
  CreditCard,
  ClipboardList,
  Bell,
  BarChart3,
  Settings,
  LogOut,
  Building2,
  Store,
  CalendarDays,
  CircleDollarSign,
  Receipt,
  UserCog,
  Wallet,
  Phone,
  Clock,
  FileText,
  Shield,
  User,
  ArrowLeftRight,
  HandCoins,
  History,
  HelpCircle,
  Wrench,
  Code2,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { useQuery } from "@tanstack/react-query";
import { InstallApp } from "@/components/install-app";
import { useActionAccess } from "@/lib/action-permissions";
import { useAuth } from "@/lib/auth-context";
import { canAccessPageByPermissions, useCurrentUserPagePermissions } from "@/lib/page-permissions";

const groups = [
  { title: t("Accueil & ventes"), items: [
    { title: t("Tableau de bord"), url: "/dashboard", icon: LayoutDashboard },
    { title: t("Ventes"), url: "/sales", icon: ShoppingCart },
    { title: t("Commandes"), url: "/orders", icon: CalendarDays },
    { title: t("Paiements"), url: "/payments", icon: CreditCard },
  ]},
  { title: t("Stock & achats"), items: [
    { title: t("Produits"), url: "/products", icon: Package },
    { title: t("Inventaire"), url: "/inventory", icon: Warehouse },
    { title: t("Mouvements de stock"), url: "/warehouse", icon: ArrowLeftRight },
    { title: t("Fournisseurs"), url: "/suppliers", icon: Truck },
    { title: t("Boutiques / Succursales"), url: "/branches", icon: Store },
  ]},
  { title: t("Clients & finances"), items: [
    { title: t("Clients"), url: "/customers", icon: Users },
    { title: t("Suivis"), url: "/follow-ups", icon: Phone },
    { title: t("Dettes fournisseurs"), url: "/creditors", icon: HandCoins },
    { title: t("Créances clients"), url: "/debtors", icon: Wallet },
    { title: t("Dépenses"), url: "/expenses", icon: Receipt },
    { title: t("Clôtures de caisse"), url: "/settlements", icon: ClipboardList },
    { title: t("Rapports"), url: "/reports", icon: BarChart3 },
  ]},
];
const adminItems = [
  { title: t("Utilisateurs"), url: "/users", icon: UserCog },
  { title: t("Autorisations"), url: "/page-permissions", icon: Shield },
  { title: t("Journal d’activité"), url: "/activity-log", icon: ClipboardList },
  { title: t("Paramètres"), url: "/settings", icon: Settings },
];

const fr=language==="fr";
export function useNavigation() {
  const [location] = useLocation();
  const { user, logout, isAdmin, isBackDesk, isDeveloper } = useAuth();
  const { data: uiConfig } = useQuery<{ sidebarTitle: string; sidebarSubtitle: string }>({
    queryKey: ["/api/ui-config"],
    enabled: !!user,
    staleTime: 60_000,
  });

  const { data: branchControl } = useQuery<{ enabledForAdmin: boolean; branchesCreated: number }>({
    queryKey: ["/api/shops/access-control"],
    enabled: isAdmin,
    staleTime: 30_000,
  });

  const { data: permissions = [] } = useCurrentUserPagePermissions();

  const canCreate=useActionAccess("sales.create").canAccess;
  const canReport=useActionAccess("reports.finance").canAccess;
  const visible = (item: {url:string}) => isAdmin
    ? item.url !== "/branches" || isBackDesk || !!branchControl?.enabledForAdmin
    : canAccessPageByPermissions(item.url, permissions) && (item.url !== "/reports" || canReport);
  const canOrder=useActionAccess("orders.create").canAccess && visible({url:"/orders"});
  const sections=groups.map(group=>({...group,items:group.items.filter(visible)}));
  return {sections,canOrder,canCreate:canCreate&&visible({url:"/sales"}),user,uiConfig,isAdmin,isDeveloper,isBackDesk,location,handleLogout:logout};
}

export function PageFinder(){
  const {sections,isAdmin,canCreate,canOrder}=useNavigation();
  const [,go]=useLocation();
  const [open,setOpen]=useState(false);
  useEffect(()=>{
    function shortcut(e:KeyboardEvent){
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="k"&&!e.altKey){
        e.preventDefault();
        setOpen(v=>!v);
      }
    }
    window.addEventListener("keydown",shortcut);
    return ()=>window.removeEventListener("keydown",shortcut);
  },[]);
  const title=fr?"Rechercher une page":"Find a page";
  const list=[
    ...sections,
    {title:fr?"Raccourcis":"Shortcuts",items:[
      ...(canCreate?[{url:"/sales/new",title:t("Nouvelle vente"),icon:ShoppingCart}]:[]),
      ...(canOrder?[{url:"/orders/new",title:fr?"Nouvelle commande":"New order",icon:Plus}]:[]),
      {url:"/profile",title:fr?"Mon profil":"My profile",icon:User},
      {url:"/help",title:fr?"Aide":"Help",icon:HelpCircle},
    ]},
    ...(isAdmin?[{title:t("Administration"),items:adminItems}]:[])
  ];
  return <>
    <button className="page-finder" aria-label={title} aria-haspopup="dialog" onClick={()=>setOpen(true)}>
      <Search size={17}/><span>{title}</span><kbd>Ctrl K</kbd>
    </button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="p-0 overflow-hidden" aria-describedby={undefined}>
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <Command>
          <CommandInput placeholder={title+"…"} className="pr-10 h-14"/>
          <CommandList className="max-h-[min(58dvh,460px)] p-2">
            <CommandEmpty>{fr?"Aucune page trouvée":"No matching pages"}</CommandEmpty>
            {list.map(group=>group.items.length>0 && <CommandGroup heading={group.title} key={group.title}>
              {group.items.map(item=><CommandItem key={item.url} value={item.title+" "+item.url} className="gap-3 py-3 cursor-pointer"
                onSelect={()=>{setOpen(false);go(item.url)}}>
                <item.icon size={17}/>{item.title}<ArrowRight size={14} className="ml-auto opacity-50"/>
              </CommandItem>)}
            </CommandGroup>)}
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  </>;
}

export function AppSidebar() {
  const {sections,user,uiConfig,isAdmin,isBackDesk,isDeveloper,canCreate,location,handleLogout}=useNavigation();
  const {setOpenMobile}=useSidebar();
  const close=()=>setOpenMobile(false);
  function links(items:typeof adminItems){
    return <SidebarGroupContent><SidebarMenu>
      {items.map(item=>{
        const active=location===item.url || location.startsWith(item.url+"/");
        return <SidebarMenuItem key={item.url}><SidebarMenuButton asChild isActive={active}>
          <Link href={item.url} onClick={close} aria-current={active?"page":undefined}>
            <item.icon/><span>{item.title}</span>
          </Link>
        </SidebarMenuButton></SidebarMenuItem>
      })}
    </SidebarMenu></SidebarGroupContent>
  }

  return (
    <Sidebar>
      <SidebarHeader className="border-b border-sidebar-border">
        <div className="flex items-center gap-3 px-2 py-3">
          <img 
            src={logo} 
            alt="Diallo & Frères" 
            className="h-10 w-10 rounded-lg object-cover"
          />
          <div className="flex flex-col group-data-[collapsible=icon]:hidden">
            <span className="font-semibold text-base">{uiConfig?.sidebarTitle || "Diallo & Frères"}</span>
            <span className="text-xs text-muted-foreground">{t(uiConfig?.sidebarSubtitle || "Quincaillerie générale")}</span>

          </div>
        </div>
        <button className="absolute right-3 top-5 p-2 md:hidden" onClick={close} aria-label={fr?"Fermer":"Close"}><X size={18}/></button>
      </SidebarHeader>

      <SidebarContent>
        {canCreate && <div className="px-4 pt-4"><Link className="nav-create" onClick={close} href="/sales/new"><Plus size={18}/>{t("Nouvelle vente")}</Link></div>}
        {sections.map(group=>group.items.length>0 && <SidebarGroup key={group.title}>
          <SidebarGroupLabel>{group.title}</SidebarGroupLabel>{links(group.items)}
        </SidebarGroup>)}
        {isAdmin && <SidebarGroup>
          <details open={adminItems.some(item=>item.url===location)||undefined}>
            <summary className="cursor-pointer px-2 py-2 text-sm">{t("Administration")}</summary>
            {links(adminItems)}
          </details>
        </SidebarGroup>}
        <SidebarGroup>{links([{url:"/help",title:fr?"Aide":"Help",icon:HelpCircle}])}</SidebarGroup>
        <div className="px-4 pb-4"><InstallApp className="w-full border-sidebar-border bg-transparent" /></div>
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild className="w-full justify-start gap-3 h-auto py-3">
              <Link href="/profile" aria-label={t("Profile")} onClick={close} data-testid="nav-profile">
                <Avatar className="h-8 w-8">
                  <AvatarFallback className="bg-primary/10 text-primary text-sm font-medium">
                    {user?.firstName?.[0]}{user?.lastName?.[0]}
                  </AvatarFallback>
                </Avatar>
                <div className="flex flex-col items-start group-data-[collapsible=icon]:hidden">
                  <span className="text-sm font-medium">{user?.firstName} {user?.lastName}</span>
                  <span className="text-xs text-muted-foreground capitalize">{isBackDesk ? t("Propriétaire") : isDeveloper ? t("Développeur") : isAdmin?"Admin":fr?"Employé":"Staff"}</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              onClick={handleLogout}
              tooltip={t("Déconnexion")}
              aria-label={t("Déconnexion")}
              data-testid="button-logout"
            >
              <LogOut className="h-4 w-4" />
              <span className="sr-only">{t("Déconnexion")}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

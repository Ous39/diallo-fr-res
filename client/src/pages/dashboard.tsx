import { serverText } from "@/lib/server-text";
import {useTransactionPopup} from "@/components/transaction-popup";
import {useActionAccess} from "@/lib/action-permissions";
import {useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {Link} from "wouter";
import {ArrowUpRight, ShoppingCart, ClipboardList, Users, Package, Wallet, RefreshCw, QrCode, ReceiptText, Plus, Warehouse, ArrowRight, CircleDollarSign, CalendarDays, ChartNoAxesCombined, type LucideIcon} from "lucide-react";
import {Area,AreaChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from "recharts";
import {formatDistanceToNow} from "date-fns";
import {StatusBadge} from "@/components/status-badge";
import {Button} from "@/components/ui/button";
import {Skeleton} from "@/components/ui/skeleton";
import {formatGMD} from "@/components/currency-display";
import {useNavigation} from "@/components/app-sidebar";
import {language,t,enumLabel} from "@/lib/language";
import {withBranchScope,getActiveShopIdForScope} from "@/lib/queryClient";

interface DashboardStats {
  scope:"business"|"personal";
  dailyRevenue:{date:string;revenue:string}[];
  totalSales: number;
  totalRevenue: string;
  totalCustomers: number;
  totalProducts: number;
  lowStockProducts: number;
  pendingPayments: string;
  totalOrders: number;
  pendingOrders: number;
  recentSales: Array<{
    id: number;
    invoiceNumber: string;
    customerName: string;
    total: string;
    paymentStatus: string;
    createdAt: string;
  }>;
  recentOrders: Array<{
    id: number;
    orderNumber: string;
    customerName: string;
    totalAmount?: string;
    total?: string;
    status: string;
    createdAt: string;
  }>;
  lowStockItems: Array<{
    id: number;
    name: string;
    sku: string;
    currentStock: number;
    threshold: number;
  }>;
  recentActivity: Array<{
    id: number;
    action: string;
    entityType: string;
    userName: string;
    createdAt: string;
  }>;
}


const fr=language==="fr";
const tr=(f:string,e:string)=>fr?f:e;
const locale=fr?"fr-SN":"en-GB";
const axisNumber=new Intl.NumberFormat(locale,{notation:"compact",maximumFractionDigits:1});
const dateLabel=(day:string)=>new Date(day+"T12:00:00Z").toLocaleDateString(locale,{day:"numeric",month:"short",timeZone:"Africa/Dakar"});

function Metric({title,value,icon:Icon,tone,href}:{title:string;value:string|number;icon:LucideIcon;tone:string;href?:string}){
  const body=<><div className="metric-icon"><Icon size={18}/></div><span>{title}</span><strong>{value}</strong></>;
  return href?<Link className={"metric "+tone} href={href}>{body}</Link>:<div className={"metric "+tone}>{body}</div>;
}

function Panel({title,href,id,children}:{title:string;href:string;id:string;children:React.ReactNode}){
  return <section className="dash-panel">
    <header><h2>{title}</h2><Link href={href} data-testid={id} className="text-brand text-sm font-semibold inline-flex items-center gap-1">{tr("Voir tout","View all")}<ArrowRight size={15}/></Link></header>
    <div className="dash-feed">{children}</div>
  </section>;
}

function Revenue({rows}:{rows:DashboardStats["dailyRevenue"]}){
  const [days,setDays]=useState(7);
  const data=rows.slice(-days).map(row=>({...row,revenue:Number(row.revenue)}));
  const sum=data.reduce((total,row)=>total+row.revenue,0);
  return <section className="dash-panel revenue-chart">
    <header>
      <h2>{tr("Évolution des ventes","Sales trend")}</h2>
      <div className="period-choices">{[7,30].map(n=><button key={n} aria-pressed={days===n} onClick={()=>setDays(n)}>{n} {tr("jours","days")}</button>)}</div>
    </header>
    <div className="flex flex-wrap items-baseline gap-x-3 px-5 mb-4"><strong className="text-xl tabular-nums">{formatGMD(sum)}</strong>
      <span className="text-xs text-muted-foreground">{dateLabel(data[0].date)} – {dateLabel(data[data.length-1].date)}</span>
    </div>
    <div className="h-[206px] pr-4 text-xs" role="img" aria-label={tr("Ventes par jour","Daily sales")+" · "+formatGMD(sum)}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{left:0,right:12,top:7,bottom:3}}>
          <defs><linearGradient id="sales-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--brand-ink)" stopOpacity=".28"/>
            <stop offset="100%" stopColor="var(--brand-ink)" stopOpacity=".02"/>
          </linearGradient></defs>
          <CartesianGrid stroke="hsl(var(--border))" vertical={false} strokeDasharray="4 4"/>
          <XAxis dataKey="date" tickFormatter={dateLabel} minTickGap={16} axisLine={false} tickLine={false} tick={{fill:"hsl(var(--muted-foreground))"}} dy={6}/>
          <YAxis tickFormatter={v=>axisNumber.format(v)} width={54} axisLine={false} tickLine={false} tick={{fill:"hsl(var(--muted-foreground))"}}/>
          <Tooltip labelFormatter={d=>dateLabel(String(d))} formatter={value=>[formatGMD(Number(value)),t("Ventes")]} contentStyle={{background:"hsl(var(--card))",border:"1px solid hsl(var(--border))",borderRadius:10}}/>
          <Area type="monotone" dataKey="revenue" stroke="var(--brand-ink)" strokeWidth={2.7} fill="url(#sales-fill)" isAnimationActive={false} dot={days===7?{r:3,fill:"hsl(var(--card))"}:false}/>
        </AreaChart>
      </ResponsiveContainer>
    </div>
  </section>;
}

export default function DashboardPage(){
  const popup=useTransactionPopup();
  const {user,canCreate,canOrder,isAdmin,sections}=useNavigation();
  const canEditProducts=useActionAccess("products.edit").canAccess;
  const accessible=(href:string)=>sections.some(group=>group.items.some(item=>item.url===href));
  const endpoint="/api/dashboard/stats";
  const {data:stats,isLoading,isFetching,refetch}=useQuery<DashboardStats>({
    queryKey:[endpoint,user?.id,getActiveShopIdForScope()],
    queryFn:async()=>{
      const response=await fetch(withBranchScope(endpoint),{credentials:"include",cache:"no-store"});
      if(!response.ok)throw Error("Dashboard unavailable");
      return response.json();
    },refetchInterval:60000
  });
  if(isLoading)return <div className="space-y-4"><Skeleton className="h-12 w-56"/><Skeleton className="h-32"/><Skeleton className="h-72"/></div>;
  if(!stats||!stats.dailyRevenue?.length||(!isAdmin&&stats.scope!=="personal"))return <div role="alert">{tr("Tableau de bord indisponible","Dashboard unavailable")} <Button onClick={()=>refetch()}>{t("Retry")}</Button></div>;
  const full=isAdmin&&stats.scope==="business";
  const shortcuts=[
    ...(canOrder?[{href:"/orders/new",label:tr("Nouvelle commande","New order"),icon:ClipboardList}]:[]),
    ...(accessible("/customers")?[{href:"/customers/new",label:t("Ajouter un client"),icon:Users}]:[]),
    ...(canEditProducts&&accessible("/products")?[{href:"/products/new",label:t("Ajouter un produit"),icon:Package}]:[]),
    ...(accessible("/payments")?[{href:"/payments",label:t("Paiements"),icon:CircleDollarSign}]:[]),
    ...(accessible("/inventory")?[{href:"/inventory",label:t("Inventaire"),icon:Warehouse}]:[]),
    ...(accessible("/orders")?[{href:"/api/orders/qr-poster",label:tr("Affiche QR boutique","Store QR poster"),icon:QrCode}]:[])
  ];
  return <div className="dashboard">
    {popup.dialog}
    <div className="page-header flex flex-wrap items-center justify-between gap-3">
      <div><h1>{tr("Bonjour","Hello")}, {user?.firstName}</h1>
        <p className="flex items-center gap-2 text-sm text-muted-foreground mt-1"><CalendarDays size={15}/>{new Date().toLocaleDateString(locale,{weekday:"long",year:"numeric",month:"long",day:"numeric",timeZone:"Africa/Dakar"})}</p>
      </div>
      <div className="flex gap-2">
        <Button size="icon" variant="outline" aria-label={t("Actualiser")} disabled={isFetching} onClick={()=>refetch()}><RefreshCw className={isFetching?"animate-spin":""}/></Button>
        {canCreate&&<Button asChild><Link href="/sales/new"><Plus/>{t("Nouvelle vente")}</Link></Button>}
      </div>
    </div>
    <div className={"dash-metrics"+(full?"":" personal")}>
      <Metric tone="featured" title={full?tr("Chiffre d’affaires total","Total revenue"):tr("Mes ventes cumulées","My sales revenue")} icon={ChartNoAxesCombined} value={formatGMD(stats.totalRevenue)}/>
      {full?<><Metric title={tr("Ventes","Sales")} icon={ReceiptText} value={stats.totalSales} tone="blue" href="/sales"/>
        <Metric title={tr("Commandes en cours","Active orders")} icon={ClipboardList} value={stats.pendingOrders} tone="teal" href="/orders"/>
        <Metric title={tr("Reste à encaisser","Outstanding")} icon={Wallet} value={formatGMD(stats.pendingPayments)} tone="amber" href="/payments"/>
      </>:<>
        <Metric title={tr("Mes ventes du jour","My sales today")} icon={ShoppingCart} value={formatGMD(stats.dailyRevenue[29].revenue)} tone="teal"/>
        <Metric title={tr("Mes 7 derniers jours","My last 7 days")} icon={CalendarDays} value={formatGMD(stats.dailyRevenue.slice(-7).reduce((n,d)=>n+Number(d.revenue),0))} tone="blue"/>
      </>}
    </div>
    <div className="dash-pair">
      <Revenue rows={stats.dailyRevenue}/>
      {shortcuts.length>0&&<section className="dash-panel quick-links">
        <header><h2>{tr("Accès rapide","Quick actions")}</h2></header>
        {shortcuts.map(({href,icon:Icon,label})=>{
          const body=<><Icon size={17}/><span>{label}</span><ArrowUpRight size={15}/></>;
          return href.startsWith("/api/")?<a key={href} href={href} target="_blank" rel="noopener noreferrer">{body}</a>:<Link href={href} key={href}>{body}</Link>;
        })}
      </section>}
    </div>
    {full&&<>
      <div className="dash-pair">
        <Panel title={tr("Ventes récentes","Recent sales")} href="/sales" id="link-view-all-sales">
          {!stats.recentSales.length&&<p>{tr("Aucune vente enregistrée","No sales yet")}</p>}
          {stats.recentSales.map(s=><Link key={s.id} {...(accessible("/sales") ? popup.link("sales",s.id) : {href:"/sales/"+s.id})} data-testid={"recent-sale-"+s.id}>
            <span>{s.invoiceNumber}<small>{/^Walk-in|^Client comptoir/.test(s.customerName)?tr("Client comptoir","Walk-in customer"):s.customerName}</small></span>
            <strong>{formatGMD(s.total)}</strong><StatusBadge status={s.paymentStatus}/>
          </Link>)}
        </Panel>
        <Panel title={tr("Stock faible","Low stock")+" · "+stats.lowStockProducts} href="/inventory" id="link-view-inventory">
          {!stats.lowStockItems.length&&<p>{tr("Stock suffisant","Stock levels are healthy")}</p>}
          {stats.lowStockItems.map(item=><Link key={item.id} href="/inventory" data-testid={"low-stock-"+item.id}>
            <span>{item.name}<small>{item.sku}</small></span><strong>{item.currentStock}</strong>
            <StatusBadge status={Number(item.currentStock)>0?"low_stock":"out_of_stock"}/>
          </Link>)}
        </Panel>
      </div>
      <div className="dash-pair">
        <Panel title={tr("Commandes récentes","Recent orders")} href="/orders" id="link-view-all-orders">
          {!stats.recentOrders.length&&<p>{tr("Aucune commande enregistrée","No orders yet")}</p>}
          {stats.recentOrders.map(o=><Link key={o.id} {...(accessible("/orders") ? popup.link("orders",o.id) : {href:"/orders/"+o.id})} data-testid={"recent-order-"+o.id}>
            <span>{o.customerName}<small>{o.orderNumber}</small></span><strong>{formatGMD(o.totalAmount??o.total??0)}</strong><StatusBadge status={o.status}/>
          </Link>)}
        </Panel>
        <Panel title={tr("Activité récente","Recent activity")} href="/activity-log" id="link-view-activity">
          {!stats.recentActivity.length&&<p>{tr("Aucune activité","No activity yet")}</p>}
          {stats.recentActivity.slice(0,5).map(a=><div key={a.id} data-testid={"activity-"+a.id}>
            <span>{a.userName}<small>{serverText(a.action)} · {serverText(a.entityType)}</small></span>
            <small>{formatDistanceToNow(new Date(a.createdAt),{addSuffix:true})}</small>
          </div>)}
        </Panel>
      </div>
      <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
        <Link href="/customers">{t("Clients")} · {stats.totalCustomers}</Link>
        <Link href="/products">{t("Produits")} · {stats.totalProducts}</Link>
        <Link href="/orders">{t("Commandes")} · {stats.totalOrders}</Link>
      </div>
    </>}
  </div>;
}

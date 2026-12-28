import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useLocation } from "wouter";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Filter, Inbox, Plus, QrCode, RefreshCw, Search, X, type LucideIcon } from "lucide-react";
import { language } from "@/lib/language";
import { Button } from "@/components/ui/button";
import "./transaction-list.css";

export const fr = language==="fr";
export const tr = (f:string,e:string)=>fr?f:e;
const periods:Record<string,string> = {
  all:tr("Toutes les dates","All dates"), today:tr("Aujourd’hui","Today"),
  week:tr("7 derniers jours","Last 7 days"), month:tr("Ce mois","This month")
};

// The shop's accounting day starts at midnight in Dakar (UTC year-round).
export function withinPeriod(date:Date, period:string, today:string) {
  if(period==="all")return true;
  const timestamp=new Date(date).getTime();
  if(!Number.isFinite(timestamp))return false;
  const day=new Date(timestamp).toISOString().slice(0,10);
  if(period==="today")return day===today;
  if(period==="month")return day.startsWith(today.slice(0,7));
  return day<=today && timestamp>=Date.parse(today)-6*86400000;
}

export const normalize = (text:string)=>text.trim().normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const dayFormat = new Intl.DateTimeFormat(fr?"fr-SN":"en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"Africa/Dakar"});
const timeFormat = new Intl.DateTimeFormat(fr?"fr-SN":"en-GB",{hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:"Africa/Dakar"});
export function RowDate({date,scheduled}:{date:Date;scheduled?:Date|null}) {
  const d=new Date(date);
  return <span className="tx-date">
    <span>{dayFormat.format(d)}</span> <small>{timeFormat.format(d)}</small>
    {scheduled&&<small className="tx-scheduled">{tr("Prévu le ","Due ")}{dayFormat.format(new Date(scheduled))}</small>}
  </span>;
}

export function useListFilters(initial:string) {
  const [query,setQuery]=useState("");
  const [status,setStatus]=useState(initial);
  const [period,setPeriod]=useState("all");
  const [size,setSize]=useState(10);
  const [page,setPage]=useState(1);
  const [camera,setCamera]=useState(false);
  const records=useRef<HTMLDivElement>(null);
  // Only move the records. Keep focus in the search field or page controls.
  useLayoutEffect(()=>{
    if(records.current)records.current.scrollTop=0;
  },[query,status,period,page,size]);
  function change(update:()=>void){update();setPage(1);}
  return {
    query,status,period,size,page,camera,setCamera,records,
    setPage,
    today:new Date().toISOString().slice(0,10),
    search:(q:string)=>change(()=>setQuery(q)),
    filter:(s:string)=>change(()=>setStatus(s)),
    date:(p:string)=>change(()=>setPeriod(p)),
    limit:(n:number)=>change(()=>setSize(n)),
    clear:()=>change(()=>{setQuery("");setStatus("all");setPeriod("all");})
  };
}
type Filters = ReturnType<typeof useListFilters>;
export type Metric = {
  label:string; value:ReactNode; Icon:LucideIcon; tone:string; active?:boolean; onClick?:()=>void;
};
function Picker({value,items,label,Icon,change,testId}:{
  value:string;items:Record<string,string>;label:string;Icon:LucideIcon;change:(s:string)=>void;testId?:string;
}) {
  return <label className="tx-picker">
    <Icon size={16}/><span>{items[value]}</span><ChevronDown size={15}/>
    <select value={value} aria-label={label} data-testid={testId} onChange={e=>change(e.target.value)}>
      {Object.entries(items).map(([key,text])=><option key={key} value={key}>{text}</option>)}
    </select>
  </label>;
}

type Props<T> = {
  kind:"orders"|"sales"; title:string; subtitle:string; createLabel:string; canCreate:boolean;
  metrics:Metric[]; filters:Filters; statuses:Record<string,string>;
  placeholder:string; scan?:ReactNode; scanning?:boolean; onSubmit:()=>void;
  isLoading:boolean; isError:boolean; refresh:()=>void; refreshing:boolean;
  rows:T[]; renderRow:(row:T)=>ReactNode; headings:string[];
};
export function TransactionList<T>(props:Props<T>) {
  const {title,subtitle,kind,createLabel,metrics,filters:f,rows,statuses,isLoading,isError,refresh}=props;
  const [,go]=useLocation();
  const pages=Math.ceil(rows.length/f.size);
  const page=Math.min(f.page,pages||1);
  const start=(page-1)*f.size;
  const sales=kind==="sales";
  return <section className={"tx-list tx-"+kind}>
    <header className="tx-heading">
      <div><h1>{title}</h1><p>{subtitle}</p></div>
      {props.canCreate&&<Button className="tx-create" onClick={()=>go("/"+kind+"/new")}><Plus/>{createLabel}</Button>}
    </header>
    <div className="tx-metrics">
      {metrics.map(({Icon,label,value,tone,onClick,active})=>{
        const body=<><span className="tx-icon"><Icon size={19}/></span><span className="tx-stat"><span>{label}</span>
          <strong>{isLoading||isError?"—":value}</strong></span></>;
        return onClick ? <button key={label} className="tx-metric" data-tone={tone} aria-pressed={active} onClick={onClick}>{body}</button>
          : <div key={label} className="tx-metric" data-tone={tone}>{body}</div>;
      })}
    </div>
    <div className="tx-panel">
      <form className="tx-tools" onSubmit={e=>{e.preventDefault();props.onSubmit();}}>
        <div className="tx-search">
          <Search size={18}/>
          <input type="search" autoComplete="off" enterKeyHint="search" aria-label={props.placeholder} value={f.query}
            data-testid={"input-search-"+kind} placeholder={props.placeholder} onChange={e=>f.search(e.target.value)}/>
          {f.query&&<button type="button" aria-label={tr("Effacer","Clear")} onClick={()=>f.search("")}><X size={16}/></button>}
        </div>
        <Picker value={f.status} items={statuses} label={tr("Statut","Status")} Icon={Filter} change={f.filter} testId="select-status-filter"/>
        <Picker value={f.period} items={periods} label={tr("Date de création","Date created")} Icon={CalendarDays} change={f.date}/>
        <button type="button" className="tx-scan" aria-label={tr("Scanner","Scan")} title={tr("Scanner","Scan")} data-testid={sales?"scan-invoice":"scan-order"} aria-expanded={f.camera}
          disabled={props.scanning} onClick={()=>f.setCamera(!f.camera)}><QrCode size={19}/><span>{tr("Scanner","Scan")}</span></button>
        <button type="button" className="tx-refresh" onClick={refresh} aria-label={tr("Actualiser","Refresh")} title={tr("Actualiser","Refresh")}>
          <RefreshCw size={17} className={props.refreshing?"animate-spin":""}/>
        </button>
      </form>
      {props.scan&&<div className="tx-scanner">{props.scan}</div>}
      {isLoading?<div className="tx-empty" role="status">{tr("Chargement…","Loading…")}</div>
        :isError?<div className="tx-empty" role="alert">{tr("Chargement impossible.","Unable to load records.")}<Button variant="outline" onClick={refresh}>{tr("Réessayer","Retry")}</Button></div>
        :!rows.length?<div className="tx-empty"><Inbox size={34}/>{sales?tr("Aucune vente trouvée","No matching sales"):tr("Aucune commande trouvée","No matching orders")}
          {(f.query||f.status!=="all"||f.period!=="all")&&<Button variant="outline" onClick={f.clear}>{tr("Tout afficher","Show all")}</Button>}</div>
        :<>
          <div className="tx-records" ref={f.records} role="region" tabIndex={0} aria-label={title}>
            <div className="tx-columns" aria-hidden="true">{props.headings.map((h,i)=><span key={i}>{h}</span>)}</div>
            {rows.slice(start,start+f.size).map(props.renderRow)}
          </div>
          <div className="tx-pagination">
            <span aria-live="polite">{start+1}–{Math.min(start+f.size,rows.length)} {tr("sur","of")} {rows.length}</span>
            <select aria-label={tr("Lignes par page","Rows per page")} value={f.size} onChange={e=>f.limit(Number(e.target.value))}>
              {[10,25,50,100].map(n=><option key={n} value={n}>{n} / page</option>)}
            </select>
            <button aria-label={tr("Précédent","Previous")} disabled={page<=1} onClick={()=>f.setPage(page-1)}><ChevronLeft size={18}/></button>
            <button aria-label={tr("Suivant","Next")} disabled={page>=pages} onClick={()=>f.setPage(page+1)}><ChevronRight size={18}/></button>
          </div>
        </>}
    </div>
  </section>;
}

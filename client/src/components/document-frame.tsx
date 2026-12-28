import type { ReactNode } from "react";
import { ArrowLeft, ClipboardList, ReceiptText } from "lucide-react";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { language } from "@/lib/language";

type Props = {
  popup: boolean;
  kind: "sales" | "orders";
  title: string;
  number: string;
  issued: string;
  actions: ReactNode;
  children: ReactNode;
};

export function DocumentFrame({popup, kind, title, number, issued, actions, children}: Props) {
  const [, go] = useLocation();
  const Icon = kind === "sales" ? ReceiptText : ClipboardList;
  return <div className={popup ? "tx-document" : "mx-auto space-y-4 " + (kind === "sales" ? "max-w-4xl invoice-detail" : "max-w-6xl")}>
    <header className="flex flex-wrap items-center gap-3 [overflow-wrap:anywhere]">
      {popup ? <span className="tx-document-icon"><Icon size={21}/></span> :
        <Button variant="outline" size="icon" onClick={()=>go("/"+kind)} aria-label={language === "fr" ? "Retour" : "Back"}><ArrowLeft/></Button>}
      <div className="flex-1 min-w-0">
        <h1 className="text-xl font-bold">{title} <span className="text-sm font-medium">{number}</span></h1>
        <p className="text-xs text-muted-foreground mt-1">{issued}</p>
      </div>
      <div className="tx-document-actions flex flex-wrap w-full gap-2 md:w-auto empty:hidden">{actions}</div>
    </header>
    <div className="tx-document-body space-y-4 [overflow-wrap:anywhere]">{children}</div>
  </div>;
}

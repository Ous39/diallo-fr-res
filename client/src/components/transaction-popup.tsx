import { useEffect, useState, useRef, type MouseEvent } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useIsMutating } from "@tanstack/react-query";
import { X } from "lucide-react";
import { language } from "@/lib/language";
import OrderDetailsPage from "@/pages/order-details";
import SaleReceiptPage from "@/pages/sale-receipt";
import "./transaction-popup.css";

type Kind = "orders" | "sales";
type Selection = { kind: Kind; id: number; trigger: Element | null };

export function useTransactionPopup() {
  const [selection, setSelection] = useState<Selection | null>(null);
  function open(kind: Kind, id: number, trigger = document.activeElement) {
    setSelection(current => current ?? { kind, id, trigger });
  }
  function link(kind: Kind, id: number) {
    return {
      href: "/" + kind + "/" + id,
      "aria-haspopup": "dialog" as const,
      onClick(event: MouseEvent<HTMLAnchorElement>) {
        // Preserve the normal browser shortcuts for opening an independent tab.
        if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        event.preventDefault();
        open(kind, id, event.currentTarget);
      },
    };
  }
  return {
    open, link,
    dialog: selection && <TransactionPopup {...selection} close={() => setSelection(null)} />,
  };
}

function TransactionPopup({ kind, id, trigger, close }: Selection & { close: () => void }) {
  const fr = language === "fr";
  const order = kind === "orders";
  const content = useRef<HTMLDivElement>(null);
  const pending = useIsMutating({ mutationKey: ["order-action", id] }) > 0;
  const label = order ? (fr ? "Détails de la commande" : "Order details") : (fr ? "Détails de la vente" : "Sale details");
  useEffect(() => {
    window.addEventListener("active-shop-changed", close);
    return () => window.removeEventListener("active-shop-changed", close);
  }, [close]);
  return <Dialog.Root open onOpenChange={next => { if (!next && !pending) close(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px]" />
      <Dialog.Content ref={content} className={"tx-popup tx-popup-" + kind} aria-describedby={undefined}
        onPointerDownOutside={event => {
          // Keep an accidental tap outside the panel from clearing a cash or transfer entry.
          if (content.current?.querySelector('form[data-has-entry="true"]')) event.preventDefault();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          const target = trigger?.isConnected && trigger !== document.body ? trigger : document.querySelector(".tx-search input");
          if (target instanceof HTMLElement) target.focus({preventScroll:true});
        }}>
        <Dialog.Title className="sr-only">{label}</Dialog.Title>
        <Dialog.Close className="tx-popup-close" disabled={pending} aria-label={fr ? "Fermer" : "Close"}>
          <X size={19}/>
        </Dialog.Close>
        {order ? <OrderDetailsPage previewId={id} onCancelled={close}/> : <SaleReceiptPage previewId={id} onCancelled={close}/>}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

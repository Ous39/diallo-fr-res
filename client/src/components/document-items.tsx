import {Package} from "lucide-react";
import {language,enumLabel} from "@/lib/language";
import {formatGMD} from "@/components/currency-display";

type Line={
  id:number;productId:number;productName?:string;productSku?:string;product?:{name?:string};
  saleQuantity?:string|null;quantity:string;salesMethodName?:string|null;unitPrice:string;totalPrice:string;
};
export function DocumentItems({items,order=false}:{items:Line[];order?:boolean}){
  const fr=language==="fr";
  const label=order?(fr?"Articles commandés":"Order items"):(fr?"Articles":"Items");
  return <section aria-label={label}>
    <div className="flex justify-between gap-2 border-y bg-muted/60 py-3 px-4 sm:px-5 text-xs font-semibold text-muted-foreground">
      <span>{label} ({items.length})</span><span>{fr?"Montant":"Amount"}</span>
    </div>
    <div className="divide-y px-4 sm:px-5">
      {items.map(item=>{
        const title=item.productName?.trim();
        const name=(title && title!=="—" ? title : item.product?.name?.trim()) ||
          item.productSku || (fr?"Produit":"Product")+" #"+item.productId;
        const method=item.salesMethodName||"";
        const unit=["meter","metre"].includes(method)?"m":enumLabel(method);
        return <div key={item.id} className="flex items-start gap-3 py-4">
          <div className="hidden sm:grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-muted text-muted-foreground"><Package size={19}/></div>
          <div className="flex-1 min-w-0 [overflow-wrap:anywhere]">
            <h3 className="font-semibold text-card-foreground" data-testid={order?"order-product-name":"invoice-product-name"}>{name}</h3>
            <p className="text-sm text-muted-foreground mt-1">
              {item.productSku && item.productSku!==name && <span>{item.productSku} · </span>}
              {Number(item.saleQuantity??item.quantity)} {unit} × {formatGMD(item.unitPrice)}
            </p>
            {order && item.saleQuantity!=null && Number(item.saleQuantity)!==Number(item.quantity) &&
              <small className="text-muted-foreground">{fr?"Quantité de stock":"Base stock quantity"} · {Number(item.quantity)}</small>}
          </div>
          <strong className="text-right max-w-[44%] tabular-nums [overflow-wrap:anywhere]">{formatGMD(item.totalPrice)}</strong>
        </div>;
      })}
    </div>
  </section>;
}

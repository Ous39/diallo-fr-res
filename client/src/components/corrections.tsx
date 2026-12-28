import { useEffect, useState } from "react";
import { useQuery,useMutation,useQueryClient } from "@tanstack/react-query";
import { Ban,Clock } from "lucide-react";
import { apiRequest } from "@/lib/queryClient";
import { useActionAccess } from "@/lib/action-permissions";
import { language } from "@/lib/language";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Dialog,DialogContent,DialogTitle,DialogDescription } from "@/components/ui/dialog";
import { withinWindow,parsePolicy,type CorrectionKey } from "@shared/correction-window";

const fr=language==="fr";
export function useCorrectionPolicy(){
  const query=useQuery({queryKey:["/api/transaction-windows"],staleTime:0,refetchOnWindowFocus:true,refetchInterval:30000});
  const policy=parsePolicy(query.data);
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const timer=setInterval(()=>setNow(Date.now()),5000);
    return ()=>clearInterval(timer);
  },[]);
  function allowed(action:CorrectionKey,created?:Date|string){
    return !!(policy&&!query.isError&&!policy.disabled?.includes(action)&&created&&withinWindow(created,policy[action],Math.max(now,Date.now())));
  }
  return {policy,allowed,loading:query.isLoading,failed:query.isError||(!query.isLoading&&!policy),retry:query.refetch};
}

export function useWindows(){return useCorrectionPolicy().allowed;}

export function CancelDocument({kind,record,onCancelled,disabled}:{
  kind:"sales"|"orders";record:{id:number;createdAt:Date;updatedAt:Date;orderNumber?:string;invoiceNumber?:string};
  onCancelled:()=>void;disabled?:boolean;
}){
  const sale=kind==="sales";
  const access=useActionAccess(sale?"sales.undo":"orders.cancel");
  const rules=useCorrectionPolicy();
  const action=sale?"saleCancel":"orderCancel";
  const allowed=rules.allowed(action,record.createdAt);
  const [open,setOpen]=useState(false);
  const [reason,setReason]=useState("");
  const client=useQueryClient();
  const {toast}=useToast();
  const cancel=useMutation({
    mutationKey:["cancel-document",kind,record.id],
    mutationFn:async()=>apiRequest(sale?"POST":"DELETE","/api/"+kind+"/"+record.id+(sale?"/cancel":""),{
      reason:reason.trim(),expectedUpdatedAt:record.updatedAt
    }),
    onSuccess:()=>{
      setOpen(false);
      onCancelled();
      // The document no longer exists for the POS: refresh everything except the page about it.
      void client.invalidateQueries({predicate:({queryKey})=>!queryKey.join("/").startsWith(`/api/${kind}/${record.id}/`)&&queryKey.join("/")!==`/api/${kind}/${record.id}`});
      window.dispatchEvent(new CustomEvent("document-cancelled",{detail:{kind,id:record.id}}));
      toast({title:sale?(fr?"Vente annulée":"Sale cancelled"):(fr?"Commande annulée":"Order cancelled")});
    }
  });
  if(!access.canAccess||rules.policy?.disabled?.includes(action)||rules.loading)return null;
  const title=sale?(fr?"Annuler la vente":"Cancel sale"):(fr?"Annuler la commande":"Cancel order");
  return <div className="flex flex-wrap items-center justify-end gap-2 p-3">
    {allowed?<Button type="button" variant="outline" className="text-destructive" disabled={disabled} onClick={()=>setOpen(true)} data-testid="cancel-document">
      <Ban/>{title}
    </Button>:<span className="flex gap-2 items-center text-muted-foreground text-xs"><Clock size={14}/>{fr?"Annulation indisponible":"Cancellation unavailable"}</span>}
    <Dialog open={open} onOpenChange={value=>{if(!cancel.isPending)setOpen(value)}}>
      <DialogContent className="grid-cols-1">
        <DialogTitle className="pr-6">{title}?</DialogTitle>
        <DialogDescription className="break-words">{(sale?record.invoiceNumber:record.orderNumber)+" · "}
          {sale?(fr?"Le stock sera rétabli et le solde du client sera réduit.":"Stock will be restored and the customer’s outstanding balance reduced."):
            (fr?"La commande sera fermée sans encaissement.":"The order will be closed without collecting payment.")}
        </DialogDescription>
        <label className="grid gap-2 text-sm">{fr?"Motif obligatoire":"Reason required"}
          <textarea className="min-h-20 rounded-lg border p-2 bg-background" maxLength={300} value={reason} onChange={e=>setReason(e.target.value)}/>
        </label>
        {cancel.error&&<p role="alert" className="text-sm text-destructive">{cancel.error.message}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={cancel.isPending} onClick={()=>setOpen(false)}>{fr?"Retour":"Go back"}</Button>
          <Button variant="destructive" disabled={!allowed||cancel.isPending||reason.trim().length<3} onClick={()=>cancel.mutate()}>{title}</Button>
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}

export function EditLocked({back,disabled}:{back:()=>void;disabled?:boolean}){
  return <div role="alert" className="mx-auto max-w-lg space-y-4 rounded-xl border bg-card p-6">
    <Clock/><h1>{fr?"Modification indisponible":"Editing unavailable"}</h1>
    <p>{disabled?(fr?"L’administrateur a désactivé la modification de ces documents.":"An administrator has turned off editing for these documents."):fr?"Le délai est dépassé ou ce document est verrouillé.":"The time limit has passed or this document is locked."}</p>
    <Button onClick={back}>{fr?"Retour":"Back"}</Button>
  </div>;
}

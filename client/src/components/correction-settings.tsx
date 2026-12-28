import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { correctionHours, correctionKeys, policyKey, type CorrectionPolicy } from "@shared/correction-window";
import { apiRequest } from "@/lib/queryClient";
import { language } from "@/lib/language";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Clock } from "lucide-react";

export function CorrectionSettings(){
  const fr=language==="fr";
  const cache=useQueryClient();
  const {data,isError}=useQuery<CorrectionPolicy>({queryKey:["/api/transaction-windows"]});
  const [draft,setDraft]=useState<CorrectionPolicy>();
  const policy=draft??data;
  const save=useMutation({
    mutationFn:async (updated:CorrectionPolicy)=>{
      await apiRequest("POST","/api/settings",{key:policyKey,value:JSON.stringify(updated)});
      return updated;
    },
    onSuccess:updated=>{
      cache.setQueryData(["/api/transaction-windows"],updated);
      setDraft(undefined);
      void cache.invalidateQueries({queryKey:["/api/settings"]});
    }
  });
  function update(next:CorrectionPolicy){
    save.reset();
    setDraft(next);
  }
  const labels=fr?["Modifier une vente","Annuler une vente","Modifier une commande","Annuler une commande"]:
    ["Edit sale","Cancel sale","Edit order","Cancel order"];
  return <section className="rounded-xl border bg-card p-4 sm:p-6 space-y-4">
    <h2 className="flex items-center gap-2 font-semibold"><Clock size={18}/>{fr?"Délais de modification et d’annulation":"Edit and cancellation limits"}</h2>
    <p className="text-sm text-muted-foreground">{fr?"Le délai commence à la création du document et s’applique à toutes les boutiques, y compris aux administrateurs.":"Time starts when the document is created. Limits apply to all branches and include administrators."}</p>
    {policy&&<div className="grid gap-3 sm:grid-cols-2">{correctionKeys.map((key,i)=>{
      const enabled=!policy.disabled?.includes(key);
      return <div key={key} className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border p-3">
        <div className="flex flex-1 items-center justify-between gap-2 basis-44">
          <label className="text-sm font-semibold cursor-pointer" htmlFor={key+"Enabled"}>{labels[i]}</label>
          <Switch id={key+"Enabled"} data-testid={key+"Enabled"} checked={enabled} disabled={save.isPending}
            onCheckedChange={on=>update({...policy,disabled:correctionKeys.filter(k=>k===key?!on:policy.disabled?.includes(k))})}/>
        </div>
        <label className="min-w-0 flex-1 basis-28">
          <span className="sr-only">{labels[i]} · {fr?"Délai":"Time limit"}</span>
          <select className="w-full h-11 rounded-lg border px-2 bg-background text-sm disabled:text-muted-foreground" data-testid={key}
            value={enabled?policy[key]:""} disabled={!enabled||save.isPending}
            onChange={e=>update({...policy,[key]:Number(e.target.value)})}>
            {!enabled&&<option value="">{fr?"Désactivé":"Off"}</option>}
            {correctionHours.map(h=><option key={h} value={h}>{h===168?(fr?"7 jours":"7 days"):h+(fr?" h":h===1?" hour":" hours")}</option>)}
          </select>
        </label>
      </div>;
    })}</div>}
    <Button disabled={!draft||save.isPending} onClick={()=>draft&&save.mutate(draft)}>{fr?"Enregistrer":"Save changes"}</Button>
    {save.isSuccess&&<span className="ml-3" role="status">{fr?"Enregistré":"Saved"}</span>}
    {(save.isError||isError)&&<p role="alert">{fr?"Délais indisponibles. Réessayez.":"Could not load or save limits. Please retry."}</p>}
  </section>;
}

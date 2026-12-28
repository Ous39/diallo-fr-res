import { serverText } from "@/lib/server-text";
import { t } from "@/lib/language";
import { useRef, useState } from "react";
import { Link } from "wouter";
import { Bell, CheckCheck, ChevronRight, ClipboardList, ReceiptText, Volume2, VolumeX } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import { fr as french } from "date-fns/locale";
import { language } from "@/lib/language";
import { useNotificationSound } from "@/lib/notification-sound";
import { useNotificationInbox } from "@/lib/notification-inbox";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";

const fr = language==="fr";
export function NotificationBell() {
  const [open,setOpen]=useState(false);
  const trigger=useRef<HTMLButtonElement>(null);
  const openingDocument=useRef(false);
  const {query,alerts,unreadCount,userId,target,dialog}=useNotificationInbox(true);
  const {enabled,toggle}=useNotificationSound(userId,query.data?.pages[0]);
  const client=useQueryClient();
  const {toast}=useToast();
  const update=useMutation({
    mutationFn:async(id:number|"all")=>{
      await apiRequest("PATCH",id==="all"?"/api/notifications/read-all":"/api/notifications/"+id+"/read",{isRead:true});
    },
    onSuccess:()=>client.invalidateQueries({queryKey:["/api/notifications"]}),
    onError:()=>toast({variant:"destructive",title:fr?"Lecture non enregistrée. Réessayez.":"Could not mark as read. Try again."}),
  });
  return <>
    <Popover open={open} onOpenChange={value=>{
      setOpen(value);
      if(value){openingDocument.current=false;void query.refetch();}
    }}>
      <PopoverTrigger asChild>
        <Button ref={trigger} variant="ghost" size="icon" className="relative shrink-0" aria-label={`Notifications (${unreadCount})`}
          data-testid="button-notifications">
          <Bell className="h-5 w-5"/>
          {unreadCount>0 && <span className="absolute top-0 right-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-bold text-destructive-foreground ring-2 ring-card">
            {unreadCount>99?"99+":unreadCount}
          </span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} aria-label={t("Notifications")}
        onCloseAutoFocus={e=>{if(openingDocument.current)e.preventDefault();}}
        className="w-[min(24rem,calc(100vw-1rem))] max-h-[min(34rem,var(--radix-popover-content-available-height))] flex flex-col overflow-hidden rounded-xl p-0">
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <h2 className="font-semibold">{t("Notifications")}</h2>
          <Button variant="outline" size="sm" className="px-2 text-xs" aria-pressed={enabled} onClick={toggle} data-testid="notification-sound">
            {enabled?<Volume2/>:<VolumeX/>}
            {fr?(enabled?"Son activé":"Son coupé"):(enabled?"Sound on":"Muted")}
          </Button>
        </div>
        <div className="flex flex-wrap justify-between items-center gap-1 px-4 py-1.5 border-y bg-muted/40 text-xs">
          <span>{unreadCount} {fr?"non lues":"unread"}</span>
          {unreadCount>0 && <Button variant="ghost" size="sm" className="px-1 text-xs text-brand"
            disabled={update.isPending} onClick={()=>update.mutate("all")} data-testid="button-mark-all-read">
            <CheckCheck/>{fr?"Tout marquer comme lu":"Mark all read"}
          </Button>}
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain divide-y">
          {query.isError && <div role="alert" className="text-sm p-4">
            {fr?"Notifications indisponibles":"Notifications unavailable"}
            <Button variant="outline" className="ml-2" onClick={()=>query.refetch()}>{fr?"Réessayer":"Retry"}</Button>
          </div>}
          {!query.isError && !alerts.length && <p className="p-8 text-center text-sm text-muted-foreground">
            {query.isLoading?(fr?"Chargement…":"Loading…"):(fr?"Aucune notification":"No notifications yet")}
          </p>}
          {alerts.map(alert=>{
            const destination=target(alert);
            const Icon=destination?.kind==="orders"?ClipboardList:destination?ReceiptText:Bell;
            return <button type="button" key={alert.id} data-testid={"notification-"+alert.id}
              aria-haspopup={destination?"dialog":undefined}
              className={"flex w-full items-center text-left gap-3 px-4 py-3 hover:bg-muted "+(!alert.isReadByUser?"bg-primary/5":"")}
              onClick={()=>{
                if(!alert.isReadByUser)update.mutate(alert.id);
                if(destination){
                  openingDocument.current=true;
                  setOpen(false);
                  destination.open(trigger.current);
                }
              }}>
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border bg-card text-brand"><Icon size={18}/></span>
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block text-sm font-semibold">{serverText(alert.title)}
                  {!alert.isReadByUser && <span className="inline-block ml-2 w-2 h-2 rounded-full bg-primary"/>}
                </span>
                <span className="block text-xs text-muted-foreground mt-1">{serverText(alert.message)}</span>
                <span className="block mt-1 text-xs text-muted-foreground">{formatDistanceToNow(new Date(alert.createdAt),{addSuffix:true,locale:fr?french:undefined})}</span>
              </span>
              {destination && <ChevronRight className="text-brand shrink-0" size={16}/>}
            </button>;
          })}
        </div>
        <Link className="block text-center border-t py-3 text-sm font-semibold text-brand" href="/notifications" onClick={()=>setOpen(false)}>
          {fr?"Toutes les notifications":"View all notifications"}
        </Link>
      </PopoverContent>
    </Popover>
    {dialog}
  </>;
}

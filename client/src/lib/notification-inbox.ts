import { useSyncExternalStore } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useNavigation } from "@/components/app-sidebar";
import { useTransactionPopup } from "@/components/transaction-popup";
import { getActiveShopIdForScope } from "@/lib/queryClient";
import type { Notification } from "@shared/schema";

export type InboxAlert = Omit<Notification, "data"> & {
  data?: {entity?:string; id?:number; saleId?:number} | null;
  isReadByUser:boolean;
  unreadCount?:number;
};

function subscribe(shopChanged:()=>void) {
  window.addEventListener("active-shop-changed",shopChanged);
  return ()=>window.removeEventListener("active-shop-changed",shopChanged);
}

export function useNotificationInbox(poll = false) {
  const {user,sections} = useNavigation();
  const shop = useSyncExternalStore(subscribe,getActiveShopIdForScope);
  const popup = useTransactionPopup();
  const query = useInfiniteQuery({
    queryKey:["/api/notifications",user?.id,shop,poll?"bell":"inbox"],
    initialPageParam:0,
    getNextPageParam:(last:InboxAlert[])=>last.length===50 ? last[last.length-1].id : undefined,
    enabled: !!user,
    refetchInterval: poll ? 15000 : false,
    queryFn: async ({signal,pageParam}):Promise<InboxAlert[]>=>{
      const url = new URL("/api/notifications",location.origin);
      if(shop) url.searchParams.set("shopId",shop);
      if(pageParam) url.searchParams.set("before",String(pageParam));
      const response = await fetch(url,{credentials:"include", cache:"no-store",signal});
      if(!response.ok) throw Error("Notifications unavailable");
      return response.json();
    }
  });
  const alerts = query.data?.pages.flat() ?? [];
  function target(alert: InboxAlert) {
    const {data,type} = alert;
    const kind = type==="order" ? "orders" : type==="sale" || type==="payment" ? "sales" : null;
    const id = type==="payment" ? data?.saleId : data?.id;
    if (!kind || !id || !Number.isSafeInteger(id) || id<1) return null;
    if (!sections.some(section=>section.items.some(item=>item.url==="/"+kind))) return null;
    return {kind,open:(trigger:Element|null)=>popup.open(kind,id,trigger)};
  }
  return {query,alerts,target,dialog:popup.dialog,userId:user?.id,
    unreadCount:alerts[0]?.unreadCount ?? alerts.filter(n=>!n.isReadByUser).length};
}

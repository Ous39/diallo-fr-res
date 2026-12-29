import { Link, useLocation } from "wouter";
import { Home, Plus, ShoppingCart, ClipboardList, Users } from "lucide-react";
import { language, t } from "@/lib/language";
import { useNavigation } from "./app-sidebar";

export function PosBottomNav(){
  const [path]=useLocation();
  const {sections,canCreate}=useNavigation();
  const items=[
    {href:"/dashboard",icon:Home,label:language==="fr"?"Accueil":"Home"},
    {href:"/sales",icon:ShoppingCart,label:t("Ventes")},
    {href:"/sales/new",icon:Plus,label:language==="fr"?"Vendre":"Sell"},
    {href:"/orders",icon:ClipboardList,label:t("Commandes")},
    {href:"/customers",icon:Users,label:t("Clients")}
  ].filter(item=>item.href==="/sales/new"?canCreate:sections.some(group=>group.items.some(link=>link.url===item.href)));
  if(items.length<2)return null;
  return <nav className="pos-dock" aria-label={language==="fr"?"Accès rapide":"Quick access"}>
    {items.map(({href,icon:Icon,label})=><Link href={href} key={href}
      aria-current={path===href||(path!=="/sales/new"&&path.startsWith(href+"/"))?"page":undefined}
      onClick={event=>{
        // The checkout keeps an unfinished cart on hold, so leaving it needs no warning.
        if(path!==href||event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
        event.preventDefault();
        window.scrollTo({top:0,behavior:"instant"});
      }}
      className={href==="/sales/new"?"dock-sell":""}>
      <Icon size={20}/><span>{label}</span>
    </Link>)}
  </nav>;
}

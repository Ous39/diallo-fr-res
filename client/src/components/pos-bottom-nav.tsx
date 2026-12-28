import { confirmAction } from "@/lib/confirm-action";
import { Link, useLocation } from "wouter";
import { Home, Plus, ShoppingCart, ClipboardList, Users } from "lucide-react";
import { language, t } from "@/lib/language";
import { useNavigation } from "./app-sidebar";

export function PosBottomNav(){
  const [path,go]=useLocation();
  const fr=language==="fr";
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
      onClick={async event=>{
        if(event.ctrlKey||event.metaKey||event.shiftKey||event.altKey||event.button!==0)return;
        const cart=document.querySelector<HTMLButtonElement>(".df-pos .df-review-button");
        if(path===href){event.preventDefault();window.scrollTo({top:0,behavior:"instant"});return;}
        if(!cart)return;
        event.preventDefault();
        if(cart.disabled)return;
        if(await confirmAction(fr?"Quitter le panier ?":"Leave the cart?",
          fr?"Les articles non enregistrés seront retirés.":"Unsaved items will be removed.",
          fr?"Quitter":"Leave"))go(href);
      }}
      className={href==="/sales/new"?"dock-sell":""}>
      <Icon size={20}/><span>{label}</span>
    </Link>)}
  </nav>;
}

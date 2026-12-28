import { preferences } from "@/lib/preferences";
import { confirmAction } from "@/lib/confirm-action";
import { language } from '@/lib/language';
export function LanguageSwitch(){return <select aria-label="Language / Langue" value={language} className="rounded-md border bg-background px-2 py-2 text-sm" onChange={async e=>{
 const next=e.target.value;
 if(next===language)return;
 const fr=language==="fr";
 if(!await confirmAction(fr?"Changer de langue ?":"Change language?",
   fr?"Les modifications non enregistrées seront perdues.":"Unsaved changes will be lost.",
   fr?"Changer":"Change language"))return;
 if(preferences.setItem('diallo-language',next))location.reload();
 else {
   const address=new URL(location.href);
   address.searchParams.set("lang",next);
   location.replace(address.href);
 }}}><option value="en">English</option><option value="fr">Français</option></select>}

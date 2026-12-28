import { language } from "./language";

const fr = language === "fr";

// The top layer keeps confirmations above drawers and traps focus until dismissed.
function ask(title:string, detail:string, input:boolean, action?:string) {
  return new Promise<string|null>(resolve=>{
    const dialog = document.createElement("dialog");
    dialog.className = "fixed inset-0 m-auto w-[min(92vw,25rem)] rounded-2xl border bg-background p-0 text-foreground shadow-2xl backdrop:bg-black/50";
    dialog.setAttribute("aria-labelledby","confirmation-heading");
    const form = document.createElement("form");
    form.className = "grid gap-4 p-6";
    const heading = document.createElement("h2");
    heading.id = "confirmation-heading";
    heading.className = "text-lg font-semibold";
    heading.textContent = title;
    form.append(heading);
    if(detail){
      const body = document.createElement("p");
      body.className = "text-sm text-muted-foreground";
      body.textContent = detail;
      form.append(body);
    }
    const field = document.createElement("input");
    if(input) {
      field.className = "w-full rounded-lg border bg-background p-3";
      field.setAttribute("aria-label", title);
      field.required = true;
      field.maxLength = 300;
      form.append(field);
    }
    const row = document.createElement("div");
    row.className = "flex flex-wrap justify-end gap-2 pt-2";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = fr ? "Annuler" : "Cancel";
    cancel.className = "min-h-11 rounded-lg border px-4 font-medium hover:bg-muted";
    cancel.onclick = () => dialog.close();
    const accept = document.createElement("button");
    accept.type = "submit";
    accept.textContent = action || (fr ? "Confirmer" : "Confirm");
    accept.className = "min-h-11 rounded-lg bg-primary px-4 font-medium text-primary-foreground hover:opacity-90";
    row.append(cancel,accept);
    form.append(row);
    form.onsubmit = event => {
      event.preventDefault();
      if(!input || field.value.trim()) dialog.close("accepted");
    };
    dialog.onclose = () => {
      dialog.remove();
      resolve(dialog.returnValue==="accepted" ? (input ? field.value.trim() : "ok") : null);
    };
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
    (input ? field : cancel).focus();
  });
}
export async function confirmAction(title:string, detail="", action?:string) {
  return (await ask(title,detail,false,action)) !== null;
}
export const requestText = (frTitle:string,enTitle:string) => ask(fr ? frTitle : enTitle,"",true);

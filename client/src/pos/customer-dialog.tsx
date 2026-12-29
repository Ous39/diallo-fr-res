import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiRequest } from "@/lib/queryClient";
import { customerWithPhone, searchCustomers, type Customer } from "./cart";
import { tr } from "./text";

/** Pick a customer, add one in a few seconds, or go on without one. */
export function CustomerDialog({ customers, orderMode, walkInLabel, close, choose, walkIn, created }: {
  customers: Customer[]; orderMode: boolean; walkInLabel: string; close: () => void;
  choose: (customer: Customer) => void; walkIn: (label: string) => void; created: (customer: Customer) => void;
}) {
  const box = useRef<HTMLDialogElement>(null);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<null | { name: string; phone: string; type: string }>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => { box.current?.showModal(); }, []);

  const found = searchCustomers(customers, search);
  const known = form ? customerWithPhone(customers, form.phone) : undefined;
  const digits = search.replace(/[\s+.-]/g, "");
  const startForm = () => setForm(/^\d{3,}$/.test(digits) ? { name: "", phone: search.trim(), type: "retail" } : { name: search.trim() || walkInLabel, phone: "", type: "retail" });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form || saving || known || !form.name.trim()) return;
    setSaving(true); setError("");
    try {
      const customer: Customer = await (await apiRequest("POST", "/api/customers", { name: form.name.trim(), phone: form.phone.trim(), type: form.type })).json();
      created(customer);
    } catch (failure) {
      setError((failure as { code?: string }).code === "DUPLICATE_PHONE"
        ? tr("Ce numéro est déjà utilisé par un autre client.", "This number already belongs to another customer.") : (failure as Error).message);
    } finally { setSaving(false); }
  }

  return (
    <dialog ref={box} className="df-dialog" aria-labelledby="df-customer-title" data-testid="customer-dialog" onClose={close}
      onClick={event => { if (event.target === box.current) box.current?.close(); }}>
      <div className="df-dialog-body">
        <div className="df-dialog-head">
          <h2 id="df-customer-title">{form ? tr("Nouveau client", "New customer") : tr("Choisir le client", "Choose the customer")}</h2>
          <button type="button" className="df-remove" aria-label={tr("Fermer", "Close")} onClick={() => box.current?.close()}>×</button>
        </div>
        {error && <p role="alert" className="df-error">{error}</p>}
        {form ? (
          <form onSubmit={save} className="df-form">
            <label>{tr("Nom", "Name")}<input autoFocus data-testid="new-customer-name" required maxLength={100} autoComplete="off" value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
            <label>{tr("Téléphone", "Phone")}<input data-testid="new-customer-phone" type="tel" maxLength={30} autoComplete="off" value={form.phone} onChange={event => setForm({ ...form, phone: event.target.value })} /></label>
            <label>{tr("Tarif", "Price list")}
              <select value={form.type} onChange={event => setForm({ ...form, type: event.target.value })}>
                <option value="retail">{tr("Détail", "Retail")}</option><option value="wholesale">{tr("Gros", "Wholesale")}</option>
              </select>
            </label>
            {known && <button type="button" className="df-match" disabled={known.isActive === false} onClick={() => choose(known)}>
              {tr("Client trouvé", "Customer found")} · {known.name} · {known.isActive === false ? tr("Inactif", "Inactive") : tr("Sélectionner →", "Select →")}
            </button>}
            <div className="df-dialog-actions">
              <button type="button" onClick={() => { setForm(null); setError(""); }}>{tr("Retour", "Back")}</button>
              <button type="submit" className="df-primary" data-testid="save-new-customer" disabled={saving || !!known || !form.name.trim()}>{saving ? tr("Enregistrement…", "Saving…") : tr("Enregistrer et choisir", "Save and select")}</button>
            </div>
          </form>
        ) : (
          <>
            <input autoFocus type="search" data-testid="customer-search" aria-label={tr("Rechercher un client", "Search customers")} placeholder={tr("Nom ou téléphone…", "Name or phone…")} value={search}
              onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter" && found.length === 1) choose(found[0]); }} />
            <div className="df-customer-list">
              {!orderMode && !search && <button type="button" onClick={() => walkIn("")}><strong>{tr("Client comptoir", "Walk-in customer")}</strong></button>}
              {found.slice(0, 40).map(customer => (
                <button type="button" key={customer.id} data-customer={customer.id} onClick={() => choose(customer)}><strong>{customer.name}</strong><small>{customer.phone}</small></button>
              ))}
              {!found.length && search && <p className="df-empty">{tr("Aucun client trouvé.", "No customer found.")}</p>}
              {found.length > 40 && <p className="df-empty">{tr("Précisez la recherche pour voir les autres.", "Refine the search to see the others.")}</p>}
            </div>
            <div className="df-dialog-actions">
              {!orderMode && search.trim() && !/^\d+$/.test(digits) &&
                <button type="button" data-testid="receipt-name" onClick={() => walkIn(search.trim().slice(0, 100))}>{tr("Nom sur le reçu seulement", "Name on receipt only")}</button>}
              <button type="button" className="df-primary" data-testid="new-customer" onClick={startForm}>＋ {tr("Nouveau client", "New customer")}</button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}

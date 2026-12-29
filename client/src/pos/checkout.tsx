import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { PauseCircle, Search, SlidersHorizontal, UserRound } from "lucide-react";
import { TransactionResult } from "@/components/transaction-result";
import { useTransactionPopup } from "@/components/transaction-popup";
import { confirmAction } from "@/lib/confirm-action";
import { preferences } from "@/lib/preferences";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { createGuestRequestId, initialSalesMethod, scaled } from "@shared/guest-order";
import {
  cashSuggestions, emptyTicket, exceedsStock, findByCode, holdTicket, lineTotal, MAX_HELD, priceListOf, priceOf, problemOf, readHeld, requestBody,
  scanDetector, searchProducts, step, stockOf, totalsOf, type Customer, type HeldTicket, type Line, type Method, type PriceList, type Product, type Ticket,
} from "./cart";
import { CustomerDialog } from "./customer-dialog";
import { ProductPhoto } from "./product-photo";
import { categories, french, money, payMethods, payModes, problems, tr, unitName } from "./text";
import "./checkout.css";

const PAGE = 60;
const amountOf = (value: string) => money(scaled(String(value)));
const wideScreen = () => matchMedia("(min-width: 1001px)").matches;

function useWide() {
  const [wide, setWide] = useState(wideScreen);
  useEffect(() => {
    const query = matchMedia("(min-width: 1001px)"), change = () => setWide(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return wide;
}

const ProductCard = memo(function ProductCard({ product, list, inCart, favorite, disabled, add, toggle }: {
  product: Product; list: PriceList; inCart: boolean; favorite: boolean; disabled: boolean; add: (product: Product) => void; toggle: (id: number) => void;
}) {
  const stock = stockOf(product);
  return (
    <div className="df-product-wrap">
      {inCart && <span className="df-in-cart">✓ {tr("Panier", "In cart")}</span>}
      <button type="button" className="df-favorite" data-fav={product.id} aria-pressed={favorite} aria-label={`${tr("Favori", "Favourite")} : ${product.name}`} onClick={() => toggle(product.id)}>{favorite ? "★" : "☆"}</button>
      <button type="button" className="df-product" data-product={product.id} disabled={disabled || stock <= 0} onClick={() => add(product)}>
        <ProductPhoto product={product} />
        <div className="df-product-info">
          <strong>{product.name}</strong>
          <small>{product.sku} · {unitName(product.unit)}</small>
          <span className={`df-stock ${stock <= Number(product.lowStockThreshold || 0) ? "low" : ""}`}>{stock > 0 ? `${stock.toLocaleString(french ? "fr-SN" : "en-GB")} ${tr("en stock", "in stock")}` : tr("Rupture de stock", "Out of stock")}</span>
        </div>
        <div className="df-product-price"><strong>{amountOf(priceOf(product, list))}</strong><span aria-hidden>＋</span></div>
      </button>
    </div>
  );
});

export function Checkout({ orderMode, scope, userId, canPay, canDiscount }: {
  orderMode: boolean; scope: string; userId: number; canPay: boolean; canDiscount: boolean;
}) {
  const popup = useTransactionPopup();
  const wide = useWide();
  const rights = { orderMode, canPay };

  const productQuery = useQuery<Product[]>({ queryKey: ["/api/products", "checkout", scope], queryFn: async () => (await apiRequest("GET", "/api/products")).json() });
  // An account without the customers page can still serve walk-in customers.
  const customerQuery = useQuery<Customer[]>({ queryKey: ["/api/customers", "checkout", scope], retry: false, queryFn: async () => (await apiRequest("GET", "/api/customers")).json() });
  const products = useMemo(() => (productQuery.data ?? []).filter(product => product.isActive !== false), [productQuery.data]);
  const customers = customerQuery.data ?? [];

  const heldKey = `pos-held:${userId}:${scope}:${orderMode ? "order" : "sale"}`;
  const [held, setHeldState] = useState<HeldTicket[]>(() => readHeld(preferences.getItem(heldKey)));
  const favoriteKey = `pos-favorites:${userId}`;
  const [favorites, setFavorites] = useState<Set<number>>(() => { try { return new Set(JSON.parse(preferences.getItem(favoriteKey) ?? "[]")); } catch { return new Set(); } });

  const startingTicket = () => ({ ...emptyTicket(), mode: canPay ? "full" as const : "credit" as const });
  const [ticket, setTicketState] = useState<Ticket>(startingTicket);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [sort, setSort] = useState<"name" | "price">("name");
  const [stockOnly, setStockOnly] = useState(false);
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [success, setSuccess] = useState<any>(null);

  // Scans can arrive faster than the screen redraws, so the current ticket also lives outside React's state.
  const live = useRef({ ticket, requestId: createGuestRequestId(), held, saving: false });
  const methods = useRef(new Map<number, Method[]>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const searchBox = useRef<HTMLInputElement>(null);
  const catalog = useRef<HTMLDivElement>(null);
  const cartFields = useRef<HTMLDivElement>(null);

  const update = useCallback((change: (now: Ticket) => Ticket) => { live.current.ticket = change(live.current.ticket); setTicketState(live.current.ticket); }, []);
  const patch = (part: Partial<Ticket>) => update(now => ({ ...now, ...part }));
  const setHeld = useCallback((next: HeldTicket[]) => { live.current.held = next; setHeldState(next); preferences.setItem(heldKey, JSON.stringify(next)); }, [heldKey]);
  const fail = useCallback((message: string) => { setError(message); setNotice(""); if (message && !wideScreen()) window.scrollTo({ top: 0, behavior: "instant" }); }, []);
  const focusSearch = () => { if (wideScreen()) searchBox.current?.focus({ preventScroll: true }); };
  const startOver = useCallback(() => {
    live.current.requestId = createGuestRequestId();
    update(startingTicket);
    setReviewing(false); setSearch(""); setError(""); setNotice("");
    cartFields.current?.scrollTo(0, 0);
  }, [update]);

  // Keep stock figures in the cart in step with the catalogue.
  useEffect(() => {
    if (!productQuery.data) return;
    const byId = new Map(productQuery.data.map(product => [product.id, product]));
    update(now => now.lines.length ? { ...now, lines: now.lines.map(line => ({ ...line, product: byId.get(line.product.id) ?? line.product })) } : now);
  }, [productQuery.data, update]);

  // Leaving the page by any route puts an unfinished cart on hold instead of losing it.
  useEffect(() => {
    const keep = () => {
      const { ticket: now, requestId, held: list } = live.current;
      if (now.lines.length) preferences.setItem(heldKey, JSON.stringify([holdTicket(now, requestId, Date.now()), ...list.filter(one => one.id !== requestId)].slice(0, MAX_HELD)));
    };
    const back = (event: PageTransitionEvent) => { if (event.persisted) preferences.setItem(heldKey, JSON.stringify(live.current.held)); };
    window.addEventListener("pagehide", keep);
    window.addEventListener("pageshow", back);
    return () => { window.removeEventListener("pagehide", keep); window.removeEventListener("pageshow", back); keep(); };
  }, [heldKey]);

  useEffect(() => {
    const cancelled = (event: Event) => {
      const { kind, id } = (event as CustomEvent).detail ?? {};
      if (kind === (orderMode ? "orders" : "sales")) setSuccess((now: any) => now?.id === id ? null : now);
    };
    window.addEventListener("document-cancelled", cancelled);
    return () => window.removeEventListener("document-cancelled", cancelled);
  }, [orderMode]);

  async function loadMethods(id: number, fresh = false) {
    const cached = methods.current.get(id);
    if (cached && !fresh) return cached;
    const all: Method[] = await (await apiRequest("GET", `/api/products/${id}/sales-methods`)).json();
    const usable = all.filter(method => method.isActive !== false && Number(method.factor) > 0);
    methods.current.set(id, usable);
    return usable;
  }

  // One after the other, so that quick scans are all counted.
  const add = useCallback((product: Product) => {
    if (live.current.saving) return;
    queue.current = queue.current.then(async () => {
      try {
        const available = await loadMethods(product.id);
        const method = initialSalesMethod(available, stockOf(product));
        if (!method) return fail(tr(`Configurez une unité de vente pour ${product.name}.`, `Set up a selling unit for ${product.name}.`));
        let refused = false;
        update(now => {
          const at = now.lines.findIndex(line => line.product.id === product.id && line.method.id === method.id);
          const lines: Line[] = at < 0 ? [...now.lines, { product, methods: available, method, qty: "1" }]
            : now.lines.map((line, index) => index === at ? { ...line, qty: step(line.qty, 1)! } : line);
          refused = exceedsStock(lines, product);
          return refused ? now : { ...now, lines };
        });
        setSuccess(null);
        if (refused) fail(tr(`Stock insuffisant pour ${product.name}.`, `Not enough stock for ${product.name}.`));
        else { setError(""); setNotice(tr(`${product.name} ajouté`, `${product.name} added`)); }
      } catch (failure) { fail((failure as Error).message); }
    });
    focusSearch();
  }, [fail, update]);

  const addCode = useCallback((code: string) => {
    const product = findByCode(products, code);
    if (!product) return fail(tr(`Aucun produit pour le code ${code}.`, `No product for code ${code}.`));
    setSearch("");
    if (stockOf(product) <= 0) return fail(tr(`${product.name} est en rupture de stock.`, `${product.name} is out of stock.`));
    add(product);
  }, [products, add, fail]);

  /** Products, units and prices as they are now. Lines that can no longer be sold are dropped and named. */
  async function refreshLines(lines: { productId: number; methodId: number; qty: string }[]) {
    const { data } = await productQuery.refetch();
    const byId = new Map((data ?? products).map(product => [product.id, product]));
    const kept: Line[] = []; let dropped = 0;
    for (const line of lines) {
      const product = byId.get(line.productId);
      const available = product && product.isActive !== false ? await loadMethods(product.id, true).catch(() => null) : null;
      const method = available?.find(one => one.id === line.methodId);
      if (product && available && method) kept.push({ product, methods: available, method, qty: line.qty }); else dropped++;
    }
    return { kept, dropped };
  }

  function hold() {
    const now = live.current;
    if (!now.ticket.lines.length || now.saving) return;
    if (now.held.length >= MAX_HELD) return fail(tr("Trop de paniers en attente. Terminez-en un d’abord.", "Too many carts on hold. Finish one first."));
    setHeld([holdTicket(now.ticket, now.requestId, Date.now()), ...now.held.filter(one => one.id !== now.requestId)]);
    startOver();
    setNotice(tr("Panier mis en attente. Le stock n’est pas réservé.", "Cart on hold. Stock is not reserved."));
    focusSearch();
  }
  async function resume(id: string) {
    const chosen = live.current.held.find(one => one.id === id);
    if (!chosen || live.current.saving) return;
    const current = live.current;
    const others = current.held.filter(one => one.id !== id);
    setHeld(current.ticket.lines.length ? [holdTicket(current.ticket, current.requestId, Date.now()), ...others] : others);
    startOver(); setSuccess(null);
    current.requestId = chosen.id;
    const { kept, dropped } = await refreshLines(chosen.lines);
    const customer = customers.find(one => one.id === chosen.customerId && one.isActive !== false) ?? null;
    update(now => ({ ...now, lines: kept, customer, label: customer ? "" : chosen.customerId ? "" : chosen.label, priceList: chosen.priceList, discount: canDiscount ? chosen.discount : "" }));
    if (dropped) fail(tr(`${dropped} article(s) ne sont plus disponibles et ont été retirés.`, `${dropped} item(s) are no longer available and were removed.`));
  }

  const totals = totalsOf(ticket);
  const problem = problemOf(ticket, rights);
  const list = priceListOf(ticket);

  async function submit() {
    const now = live.current;
    if (now.saving || problemOf(now.ticket, rights)) return;
    now.saving = true; setSaving(true); setError(""); setNotice("");
    try {
      const document = await (await apiRequest("POST", orderMode ? "/api/orders" : "/api/sales", requestBody(now.ticket, now.requestId, orderMode))).json();
      const finished = now.requestId;
      startOver();
      if (now.held.some(one => one.id === finished)) setHeld(now.held.filter(one => one.id !== finished));
      setSuccess(document);
      window.scrollTo({ top: 0, behavior: "instant" });
      void queryClient.invalidateQueries();
      if (orderMode) popup.open("orders", document.id);
    } catch (failure) {
      const { status, message } = failure as Error & { status?: number };
      if (!status || status >= 500) fail(tr("Pas de réponse du serveur. Réessayez sans modifier le panier : rien ne sera enregistré deux fois.", "No answer from the server. Try again without changing the cart: nothing will be recorded twice."));
      else {
        fail(message);
        // The price or the stock may have changed: show today's figures.
        const { kept } = await refreshLines(now.ticket.lines.map(line => ({ productId: line.product.id, methodId: line.method.id, qty: line.qty })));
        if (kept.length) update(current => ({ ...current, lines: kept }));
      }
    } finally { now.saving = false; setSaving(false); }
  }

  async function clear() {
    if (!ticket.lines.length || !await confirmAction(tr("Vider le panier ?", "Clear the cart?"), tr("Tous les articles seront retirés.", "All items will be removed."), tr("Vider", "Clear"))) return;
    startOver();
  }

  const latest = useRef({ addCode, hold, submit, search, setSearch });
  latest.current = { addCode, hold, submit, search, setSearch };
  useEffect(() => {
    const scan = scanDetector();
    let before: { ticket: Ticket; search: string } | null = null;
    const key = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || document.querySelector("dialog[open],[role=dialog]")) return;
      const run = { F2: () => { setReviewing(false); requestAnimationFrame(() => searchBox.current?.select()); }, F4: () => setPicking(true), F8: () => latest.current.hold(), F9: () => void latest.current.submit() }[event.key];
      if (run) { event.preventDefault(); if (!event.repeat) run(); return; }
      const { started, code } = scan(event.key, event.timeStamp);
      if (started) before = { ticket: live.current.ticket, search: latest.current.search };
      if (!code) return;
      event.preventDefault(); event.stopPropagation();
      // Undo what the scanner typed into the field that had the cursor.
      if (before) { const old = before; update(() => old.ticket); latest.current.setSearch(""); }
      latest.current.addCode(code);
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, [update]);

  const searched = useDeferredValue(search);
  const visible = useMemo(() => {
    const found = searchProducts(products, searched).filter(product => (category === "all" || product.category === category)
      && (!stockOnly || stockOf(product) > 0) && (!favoriteOnly || favorites.has(product.id)));
    return found.sort((a, b) => sort === "price" ? Number(a.retailPrice) - Number(b.retailPrice) : a.name.localeCompare(b.name, "fr"));
  }, [products, searched, category, stockOnly, favoriteOnly, favorites, sort]);
  useEffect(() => { setShown(PAGE); catalog.current?.scrollTo(0, 0); }, [searched, category, stockOnly, favoriteOnly, sort, view]);

  const present = useMemo(() => new Set(products.map(product => product.category)), [products]);
  const options: [string, string][] = [["all", tr("Tous", "All")], ...Object.entries(categories).filter(([key]) => present.has(key))];
  const chooseCategory = (key: string) => {
    setCategory(key);
    requestAnimationFrame(() => document.querySelector(`.df-tabs [data-category="${key}"]`)?.scrollIntoView({ block: "nearest", inline: "center" }));
  };
  const toggleFavorite = useCallback((id: number) => setFavorites(now => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    preferences.setItem(favoriteKey, JSON.stringify([...next]));
    return next;
  }), [favoriteKey]);
  const inCart = useMemo(() => new Set(ticket.lines.map(line => line.product.id)), [ticket.lines]);

  function searchKey(event: ReactKeyboardEvent) {
    if (event.key === "Escape") return setSearch("");
    if (event.key !== "Enter" || !search.trim()) return;
    event.preventDefault();
    const only = searchProducts(products, search);
    if (findByCode(products, search)) addCode(search);
    else if (only.length === 1 && stockOf(only[0]) > 0) { setSearch(""); add(only[0]); }
    else if (!only.length) addCode(search);
  }
  const setLine = (index: number, part: Partial<Line> | null) => {
    update(now => ({ ...now, lines: part ? now.lines.map((line, at) => at === index ? { ...line, ...part } : line) : now.lines.filter((_, at) => at !== index) }));
    if (!live.current.ticket.lines.length) setReviewing(false);
  };
  const pickCustomer = (customer: Customer | null, label = "") => { patch({ customer, label }); setPicking(false); };

  const loading = productQuery.isLoading;
  const showPayment = !orderMode;
  const showPaid = showPayment && ticket.mode !== "credit" && (ticket.mode === "partial" || ticket.method === "cash");
  const suggestions = showPaid && ticket.mode === "full" && totals.total !== null ? cashSuggestions(totals.total) : [];
  const count = ticket.lines.length;

  return (
    <div className={`df-pos ${orderMode ? "df-order" : ""} ${reviewing ? "df-review" : ""}`}>
      <div className="df-head">
        <div>
          <h1>{orderMode ? tr("Nouvelle commande", "New order") : tr("Nouvelle vente", "New sale")}</h1>
          <p>{orderMode ? tr("Choisissez les articles et ouvrez la commande pour encaisser.", "Choose the items, then open the order to take payment.") : tr("Choisissez les articles, vérifiez le panier et encaissez.", "Choose the items, check the cart and take payment.")}</p>
        </div>
        <Link href={orderMode ? "/orders" : "/sales"} className="df-secondary">{orderMode ? tr("Commandes", "Orders") : tr("Historique des ventes", "Sales history")}</Link>
      </div>
      {(error || productQuery.isError) && <div role="alert" className="df-error">{error || (productQuery.error as Error).message}
        {productQuery.isError && !error && <button type="button" onClick={() => void productQuery.refetch()}>{tr("Réessayer", "Retry")}</button>}</div>}
      <p className="sr-only" role="status">{notice}</p>
      {success && <div className="df-success"><TransactionResult doc={success} view={() => popup.open(orderMode ? "orders" : "sales", success.id)}
        dismiss={() => { setSuccess(null); requestAnimationFrame(() => searchBox.current?.focus({ preventScroll: true })); }} /></div>}
      {held.length > 0 && <div className="df-held" role="group" aria-label={tr("Paniers en attente", "Carts on hold")}>
        <PauseCircle size={18} aria-hidden /><strong>{tr("En attente", "On hold")}</strong>
        {held.map(one => <span key={one.id} className="df-held-item">
          <button type="button" data-held={one.id} disabled={saving || loading} onClick={() => void resume(one.id)}>
            {one.label || tr("Client comptoir", "Walk-in")} · {one.lines.length} · {new Date(one.at).toLocaleTimeString(french ? "fr-SN" : "en-GB", { hour: "2-digit", minute: "2-digit" })}</button>
          <button type="button" className="df-remove" aria-label={`${tr("Supprimer le panier en attente", "Delete the cart on hold")} : ${one.label || tr("Client comptoir", "Walk-in")}`}
            onClick={async () => { if (await confirmAction(tr("Supprimer ce panier en attente ?", "Delete this cart on hold?"), "", tr("Supprimer", "Delete"))) setHeld(live.current.held.filter(other => other.id !== one.id)); }}>×</button>
        </span>)}
      </div>}
      <div className="df-grid">
        <section className="df-panel" aria-label={tr("Articles", "Items")}>
          <div className="df-panelhead"><h2>1. {tr("Choisir les articles", "Choose items")}</h2><span>{visible.length} {visible.length === 1 ? tr("produit", "product") : tr("produits", "products")}</span></div>
          <label className="df-search"><Search size={19} aria-hidden />
            <input id="df-search" ref={searchBox} type="search" aria-label={tr("Rechercher un produit", "Search for a product")} placeholder={tr("Nom, réf. ou code-barres…", "Name, ref. or barcode…")}
              value={search} autoComplete="off" aria-keyshortcuts="F2" onChange={event => setSearch(event.target.value)} onKeyDown={searchKey} />
            <kbd>F2</kbd></label>
          <div className="df-categories">
            <div className="df-tabs" role="group" aria-label={tr("Toutes les catégories", "All categories")}>
              {options.map(([key, name]) => <button type="button" key={key} data-category={key} aria-pressed={category === key} className={category === key ? "selected" : ""} onClick={() => chooseCategory(key)}>{name}</button>)}
            </div>
            <label className="df-category-picker" title={tr("Toutes les catégories", "All categories")}><SlidersHorizontal size={20} aria-hidden />
              <select id="df-category" aria-label={tr("Toutes les catégories", "All categories")} value={category} onChange={event => chooseCategory(event.target.value)}>
                {options.map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
          </div>
          <details className="df-options" open={wide || filtersOpen} onToggle={event => { if (!wideScreen()) setFiltersOpen(event.currentTarget.open); }}>
            <summary>{tr("Affichage et filtres", "Display and filters")}</summary>
            <div className="df-tools">
              <button type="button" data-act="grid" aria-pressed={view === "grid"} className={view === "grid" ? "selected" : ""} onClick={() => setView("grid")}>▦ Photos</button>
              <button type="button" data-act="list" aria-pressed={view === "list"} className={view === "list" ? "selected" : ""} onClick={() => setView("list")}>☰ {tr("Liste", "List")}</button>
              <button type="button" data-act="stock" aria-pressed={stockOnly} className={stockOnly ? "selected" : ""} onClick={() => setStockOnly(!stockOnly)}>{tr("En stock", "In stock")}</button>
              <button type="button" data-act="favorites" aria-pressed={favoriteOnly} className={favoriteOnly ? "selected" : ""} onClick={() => setFavoriteOnly(!favoriteOnly)}>★ {tr("Favoris", "Favourites")}</button>
              <label>{tr("Tri", "Sort")} <select id="df-sort" value={sort} onChange={event => setSort(event.target.value as "name" | "price")}><option value="name">{tr("Nom", "Name")}</option><option value="price">{tr("Prix", "Price")}</option></select></label>
            </div>
          </details>
          <div ref={catalog} className={`df-products df-${view}`}>
            {loading && <p>{tr("Chargement des produits…", "Loading products…")}</p>}
            {visible.slice(0, shown).map(product => <ProductCard key={product.id} product={product} list={list} inCart={inCart.has(product.id)} favorite={favorites.has(product.id)} disabled={saving} add={add} toggle={toggleFavorite} />)}
            {visible.length > shown && <button type="button" className="df-more" onClick={() => setShown(shown + PAGE)}>{tr("Afficher plus", "Show more")} ({visible.length - shown})</button>}
            {!loading && !visible.length && <p className="df-empty">{products.length ? tr("Aucun produit trouvé.", "No product found.") : tr("Aucun produit dans cette boutique.", "No products in this branch.")}</p>}
          </div>
        </section>

        <section className="df-panel df-cart" aria-label={tr("Panier", "Cart")}>
          <div ref={cartFields} className="df-cart-fields">
            <button type="button" className="df-back" data-act="browse" onClick={() => setReviewing(false)}>← {tr("Ajouter des articles", "Add items")}</button>
            <div className="df-panelhead"><h2>2. {tr("Panier", "Cart")}</h2><span>{count} {count === 1 ? tr("article", "item") : tr("articles", "items")}</span></div>
            {!customerQuery.isError && <div className="df-field">
              <span id="df-customer-label">{tr("Client", "Customer")}{orderMode && ` (${tr("obligatoire", "required")})`}</span>
              <button type="button" id="df-customer" aria-describedby="df-customer-label" aria-keyshortcuts="F4" disabled={saving} onClick={() => setPicking(true)}>
                <UserRound size={17} aria-hidden /><strong>{ticket.customer?.name ?? (ticket.label || (orderMode ? tr("Choisir le client", "Choose the customer") : tr("Client comptoir", "Walk-in customer")))}</strong><kbd>F4</kbd></button>
            </div>}
            {!ticket.customer && !orderMode && <label>{tr("Tarif", "Price list")}<select id="df-type" value={ticket.priceList} disabled={saving} onChange={event => patch({ priceList: event.target.value as PriceList })}>
              <option value="retail">{tr("Détail", "Retail")}</option><option value="wholesale">{tr("Gros", "Wholesale")}</option></select></label>}
            <div className="df-lines">
              {ticket.lines.map((line, index) => (
                <div className="df-line" key={`${line.product.id}:${line.method.id}:${index}`}>
                  <div className="df-line-top"><ProductPhoto product={line.product} /><strong>{line.product.name}</strong>
                    <button type="button" className="df-remove" data-remove={index} disabled={saving} aria-label={`${tr("Retirer", "Remove")} ${line.product.name}`} onClick={() => setLine(index, null)}>×</button></div>
                  <div className="df-line-controls">
                    <select aria-label={`${tr("Unité", "Unit")} : ${line.product.name}`} data-method={index} disabled={saving} value={line.method.id} onChange={event => setLine(index, { method: line.methods.find(method => method.id === Number(event.target.value))! })}>
                      {line.methods.map(method => <option key={method.id} value={method.id}>{unitName(method.methodName)}</option>)}</select>
                    <div className="df-step">
                      <button type="button" data-minus={index} disabled={saving} aria-label={`${tr("Diminuer", "Decrease")} : ${line.product.name}`} onClick={() => { const qty = step(line.qty, -1); setLine(index, qty ? { qty } : null); }}>−</button>
                      <input data-qty={index} aria-label={`${tr("Quantité", "Quantity")} : ${line.product.name}`} inputMode="decimal" maxLength={11} disabled={saving} value={line.qty} onFocus={event => event.target.select()} onChange={event => setLine(index, { qty: event.target.value })} />
                      <button type="button" data-plus={index} disabled={saving} aria-label={`${tr("Augmenter", "Increase")} : ${line.product.name}`} onClick={() => setLine(index, { qty: step(line.qty, 1)! })}>+</button>
                    </div>
                    <strong>{money(lineTotal(line, list))}</strong>
                  </div>
                  <small>{amountOf(priceOf(line.method, list))} / {unitName(line.method.methodName)}</small>
                </div>
              ))}
              {!count && <div className="df-empty">{tr("Votre panier est vide.", "Your cart is empty.")}<br />{tr("Appuyez sur un article ou scannez son code-barres.", "Tap an item or scan its barcode.")}</div>}
            </div>
            <div className="df-totals">
              {showPayment && <div><span>{tr("Sous-total", "Subtotal")}</span><strong>{money(totals.subtotal)}</strong></div>}
              {showPayment && canDiscount && <label>{tr("Remise (F CFA)", "Discount (CFA F)")}<input id="df-discount" inputMode="decimal" maxLength={13} placeholder="0" disabled={saving} value={ticket.discount} onChange={event => patch({ discount: event.target.value })} /></label>}
              <div className="df-total"><span>{tr("Total à payer", "Total due")}</span><strong>{money(orderMode ? totals.subtotal : totals.total)}</strong></div>
            </div>
            {showPayment && <>
              <h2>3. {tr("Encaissement", "Payment")}</h2>
              <div className="df-tabs df-paytabs" role="group" aria-label={tr("Encaissement", "Payment")}>
                {(["full", "partial", "credit"] as const).filter(mode => canPay || mode === "credit").map(mode => <button type="button" key={mode} data-paymode={mode} aria-pressed={ticket.mode === mode} className={ticket.mode === mode ? "selected" : ""} disabled={saving} onClick={() => patch({ mode, paid: "" })}>{payModes[mode]}</button>)}
              </div>
              {ticket.mode !== "credit" && <label>{tr("Mode de paiement", "Payment method")}<select id="df-payment" value={ticket.method} disabled={saving} onChange={event => patch({ method: event.target.value as Ticket["method"], paid: "", reference: "" })}>
                {Object.entries(payMethods).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>}
              {showPaid && <label>{ticket.mode === "partial" ? tr("Montant versé", "Deposit paid") : tr("Montant reçu", "Amount received")}
                <input id="df-paid" inputMode="decimal" maxLength={13} disabled={saving} placeholder={ticket.mode === "full" && totals.total !== null ? money(totals.total) : ""} value={ticket.paid} onChange={event => patch({ paid: event.target.value })} /></label>}
              {suggestions.length > 0 && <div className="df-cash" role="group" aria-label={tr("Billets reçus", "Banknotes received")}>
                <button type="button" data-cash="exact" aria-pressed={!ticket.paid} className={!ticket.paid ? "selected" : ""} disabled={saving} onClick={() => patch({ paid: "" })}>Exact</button>
                {suggestions.map(value => { const text = String(value / 100n); return <button type="button" key={text} data-cash={text} aria-pressed={ticket.paid === text} className={ticket.paid === text ? "selected" : ""} disabled={saving} onClick={() => patch({ paid: text })}>{Number(text).toLocaleString(french ? "fr-SN" : "en-GB")}</button>; })}
              </div>}
              {ticket.mode !== "credit" && ticket.method !== "cash" && <label>{tr("Référence du paiement vérifiée (obligatoire)", "Verified payment reference (required)")}<input id="df-reference" maxLength={100} disabled={saving} value={ticket.reference} onChange={event => patch({ reference: event.target.value })} /></label>}
              {totals.due > 0n && <div className="df-balance"><span>{tr("Reste à payer", "Balance due")}</span><strong>{money(totals.due)}</strong></div>}
              {totals.change > 0n && <div className="df-balance df-change" data-testid="change"><span>{tr("Monnaie à rendre", "Change to give")}</span><strong>{money(totals.change)}</strong></div>}
            </>}
            {count > 0 && problem && <small className="df-warning" role="status">{problems[problem]}</small>}
          </div>
          <div className="df-confirm">
            <div className="df-final-total"><span>Total</span><strong>{money(orderMode ? totals.subtotal : totals.total)}</strong>
              {showPayment && count > 0 && <button type="button" className="df-jump" data-act="payment" disabled={saving} onClick={() => {
                const fields = cartFields.current!; fields.scrollTop = fields.scrollHeight; fields.querySelector<HTMLElement>(".df-paytabs .selected")?.focus({ preventScroll: true });
              }}>{tr("Paiement", "Payment")} ↓</button>}</div>
            <button type="button" className="df-primary" data-act="submit" aria-keyshortcuts="F9" disabled={saving || loading || !!problem} onClick={() => void submit()}>
              {saving ? tr("Enregistrement…", "Saving…") : orderMode ? tr("Enregistrer la commande", "Save order") : tr("Valider la vente", "Confirm sale")}<kbd>F9</kbd></button>
            <div className="df-secondary-actions">
              <button type="button" data-act="hold" title={tr("Mettre le panier en attente", "Put the cart on hold")} aria-keyshortcuts="F8" disabled={saving || !count} onClick={hold}>{tr("Attente", "Hold")}<kbd>F8</kbd></button>
              <button type="button" className="df-clear" data-act="clear" disabled={saving || !count} onClick={() => void clear()}>{tr("Vider", "Clear")}</button>
            </div>
          </div>
        </section>
      </div>
      {count > 0 && <button type="button" className="df-review-button" data-act="review" disabled={saving} onClick={() => { setReviewing(true); window.scrollTo({ top: 0, behavior: "instant" }); }}>
        <span>{tr("Voir le panier", "View cart")} ({count})</span><strong>{money(orderMode ? totals.subtotal : totals.total)} →</strong></button>}
      {picking && !customerQuery.isError && <CustomerDialog customers={customers} orderMode={orderMode} walkInLabel={ticket.label} close={() => setPicking(false)}
        choose={pickCustomer} walkIn={label => pickCustomer(null, label)} created={customer => { void customerQuery.refetch(); pickCustomer(customer); }} />}
      {popup.dialog}
    </div>
  );
}

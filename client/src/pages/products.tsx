import { amount } from "@/lib/units";
import { RecordsPager } from "@/components/records-pager";
import { useResultsStart } from "@/hooks/use-results-start";
import { language, t } from "@/lib/language";
import { useState, useMemo, useEffect } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { Plus, Search, Package, Edit, Archive, ArchiveRestore, ChevronLeft, ChevronRight, PackageX, PackageOpen, RefreshCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { PageHeader } from "@/components/page-header";
import { formatGMD } from "@/components/currency-display";
import { Skeleton } from "@/components/ui/skeleton";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useActionAccess } from "@/lib/action-permissions";
import type { Product } from "@shared/schema";
import { filterCatalog, stockStatus, type CatalogView } from "@shared/catalog";

type Item = Product & { currentStock: number };
const tr = (fr: string, en: string) => language === "fr" ? fr : en;
const categories: Record<Product["category"], string> = {
  electrical: tr("Électricité", "Electrical"), cables: tr("Fils et câbles", "Cables & wires"),
  lighting: tr("Éclairage", "Lighting"), plumbing: tr("Plomberie", "Plumbing"),
  sanitary: tr("Sanitaire", "Sanitary ware"), tools: tr("Quincaillerie et outillage", "Tools & hardware"),
  cement: tr("Ciment", "Cement"), steel: tr("Fer à béton", "Steel"),
  construction: tr("Matériaux de construction", "Construction"), paint: tr("Peinture", "Paint"),
  adhesives: tr("Colles et mastics", "Adhesives"), other: tr("Divers", "Other"),
  fruit: tr("Fruits", "Fruit"), vegetable: tr("Légumes", "Vegetables"),
};
const labels = {
  active: tr("Produits actifs", "Active products"), available: tr("En stock", "In stock"),
  low: tr("Stock faible", "Low stock"), out: tr("En rupture", "Out of stock"),
  archived: tr("Archivés", "Archived"),
};
const views = [
  { key: "active", icon: Package, color: "text-primary" },
  { key: "low", icon: PackageOpen, color: "text-amber-600 dark:text-amber-400" },
  { key: "out", icon: PackageX, color: "text-destructive" },
  { key: "archived", icon: Archive, color: "text-muted-foreground" },
] as const;
const dots = { available: "bg-emerald-500", low: "bg-amber-500", out: "bg-red-500", archived: "bg-slate-400" };
const archive = tr("Archiver", "Archive");
const restore = tr("Restaurer", "Restore");

function ProductPhoto({ product }: { product: Item }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [product.imageUrl]);
  return (
    <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
      {product.imageUrl && !failed
        ? <img className="h-full w-full object-cover" src={product.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
        : <Package className="h-7 w-7 text-muted-foreground" />}
    </div>
  );
}

export default function ProductsPage() {
  const [, navigate] = useLocation();
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [view, setView] = useState<CatalogView>("active");
  const [target, setTarget] = useState<Item | null>(null);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(12);
  const resultStart=useResultsStart(page,size,JSON.stringify([search,view,category]));
  const { toast } = useToast();
  const canEdit = useActionAccess("products.edit").canAccess;
  const { data: products = [], isLoading, isError, isFetching, refetch } = useQuery<Item[]>({
    queryKey: ["/api/products"],
  });
  const changeStatus = useMutation({
    mutationFn: async (item: Item) => {
      if (!canEdit) throw Error(tr("Accès refusé", "Access denied"));
      const url = `/api/products/${item.id}`;
      if (item.isActive) await apiRequest("DELETE", url);
      else await apiRequest("PATCH", url, { isActive: true });
    },
    onSuccess: (_, item) => {
      queryClient.invalidateQueries({ queryKey: ["/api/products"] });
      setNotice(item.name + " · " + (item.isActive ? tr("Produit archivé", "Product archived") : tr("Produit restauré", "Product restored")));
    },
    onError: (error: Error) => toast({ variant: "destructive", title: tr("Échec de la mise à jour", "Update failed"), description: error.message }),
  });

  const { counts, matches } = useMemo(() => filterCatalog(products, search, category, view), [products, search, category, view]);
  const totalPages = Math.max(1, Math.ceil(matches.length / size));
  const current = Math.min(page, totalPages);
  const start = (current - 1) * size;
  useEffect(() => setPage(1), [search, category, view, size]);
  useEffect(() => setPage(previous => Math.min(previous, totalPages)), [totalPages]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const reset = () => { setSearch(""); setCategory("all"); setView("active"); };
  const filtered = !!search || category !== "all" || view !== "active";
  const edit = (item: Item) => navigate(`/products/${item.id}/edit`);

  return (
    <div className="module-page module-products">
      <PageHeader title={t("Produits")} description={t("Gérez vos articles, prix et unités de vente.")}
        action={canEdit ? { label: t("Ajouter un produit"), onClick: () => navigate("/products/new"), icon: Plus } : undefined} />
      <div className="module-summary grid grid-cols-2 gap-3 lg:grid-cols-4" role="group" aria-label={tr("Filtrer par stock", "Filter by stock")}>
        {views.map(({ key, icon: Icon, color }) => (
          <button key={key} type="button" aria-pressed={view === key} data-testid={`filter-${key}`}
            className={`flex min-w-0 items-center justify-between gap-2 rounded-xl border p-3 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring sm:p-4 ${view === key ? "border-primary bg-primary/5 ring-1 ring-primary" : "bg-card hover:bg-muted"}`}
            onClick={() => setView(key)}>
            <span><span className="block text-xs font-medium text-muted-foreground sm:text-sm">{labels[key]}</span>
              <span className="mt-1 block text-2xl font-semibold tabular-nums">{isLoading || isError ? "—" : counts[key]}</span></span>
            <Icon aria-hidden="true" className={`h-5 w-5 shrink-0 ${color}`} />
          </button>
        ))}
      </div>
      <div className="module-tools flex flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-auto sm:flex-1">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" placeholder={tr("Nom ou SKU…", "Name or SKU…")} aria-label={tr("Rechercher un produit", "Search products")}
            value={search} onChange={e => setSearch(e.target.value)} className="pl-9" data-testid="input-search-products" />
        </div>
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger className="min-w-0 flex-1 sm:max-w-[230px]" aria-label={tr("Catégorie", "Category")} data-testid="select-category-filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tr("Toutes les catégories", "All categories")}</SelectItem>
            {Object.entries(categories).filter(([key]) => products.some(p => p.category === key)).map(([key, name]) =>
              <SelectItem key={key} value={key}>{name}</SelectItem>)}
          </SelectContent>
        </Select>
        {filtered && <Button variant="ghost" onClick={reset}><X className="mr-1 h-4 w-4" />{tr("Effacer", "Reset")}</Button>}
        <Button variant="outline" size="icon" aria-label={tr("Actualiser", "Refresh")} disabled={isFetching} onClick={() => refetch()}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
        </Button>
      </div>
      {notice && <p role="status" className="break-words rounded-md bg-muted px-3 py-2 text-sm">{notice}</p>}
      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => <Skeleton key={i} className="h-44 rounded-xl" />)}
        </div>
      ) : isError ? (
        <Card className="space-y-3 p-8 text-center" role="alert">
          <p>{tr("Impossible de charger les produits.", "Could not load products.")}</p>
          <Button variant="outline" onClick={() => refetch()}>{tr("Réessayer", "Try again")}</Button>
        </Card>
      ) : matches.length === 0 ? (
        <Card className="space-y-3 p-8 text-center">
          <Package className="mx-auto h-10 w-10 text-muted-foreground" />
          <h2 className="font-medium">{t("Aucun produit trouvé")}</h2>
          {filtered && <Button variant="outline" onClick={reset}>{tr("Afficher les produits actifs", "Show active products")}</Button>}
        </Card>
      ) : (
        <>
          <div ref={resultStart} className="module-records module-cards" tabIndex={0} role="region" aria-label={t("Produits")}>
            {matches.slice(start, start + size).map(item => {
              const status = stockStatus(item);
              return (
                <Card key={item.id} className="min-w-0" data-testid={`product-card-${item.id}`}>
                  <CardContent className="product-row flex h-full flex-col gap-4 p-4">
                    <div className="product-main flex gap-3">
                      <ProductPhoto product={item} />
                      <div className="min-w-0">
                        <button type="button" className="break-words text-left font-semibold hover:underline [overflow-wrap:anywhere]"
                          onClick={() => navigate(`/products/${item.id}`)}>{item.name}</button>
                        <p className="mt-0.5 break-all font-mono text-xs text-muted-foreground">{item.sku}</p>
                        <p className="mt-1 text-xs text-muted-foreground">{categories[item.category]}</p>
                      </div>
                    </div>
                    <div className="product-stock mt-auto flex flex-wrap items-center justify-between gap-2">
                      <Badge variant="secondary" className="gap-1.5 font-medium">
                        <span className={`h-2 w-2 rounded-full ${dots[status]}`} />{labels[status]}
                      </Badge>
                      <span className="break-all text-sm font-medium tabular-nums">{amount(item.currentStock, item.unit)}</span>
                    </div>
                    <div className="product-price flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                      <div>
                        <p className="text-xs text-muted-foreground">{t("Détail / Gros")}</p>
                        <p className="text-sm font-medium tabular-nums">{formatGMD(item.retailPrice)} / {formatGMD(item.wholesalePrice)}</p>
                      </div>
                      {canEdit && (
                        <div className="flex gap-1">
                          <Button variant="ghost" size="icon" aria-label={tr("Modifier", "Edit") + " " + item.name}
                            onClick={() => edit(item)} data-testid={`button-edit-product-${item.id}`}>
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button variant={item.isActive ? "ghost" : "outline"} size={item.isActive ? "icon" : "sm"}
                            aria-label={(item.isActive ? archive : restore) + " " + item.name} title={item.isActive ? archive : restore}
                            onClick={() => setTarget(item)} disabled={changeStatus.isPending}
                            data-testid={`button-${item.isActive ? "delete" : "restore"}-product-${item.id}`}>
                            {item.isActive ? <Archive className="h-4 w-4" /> : <><ArchiveRestore className="mr-2 h-4 w-4" />{restore}</>}
                          </Button>
                        </div>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <RecordsPager total={matches.length} page={current} size={size} onPage={setPage} onSize={setSize} sizes={[12,24,48,96]} />
        </>
      )}
      <AlertDialog open={!!target} onOpenChange={open => { if (!open) setTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words">{target?.isActive ? archive : restore} « {target?.name} » ?</AlertDialogTitle>
            <AlertDialogDescription>
              {target?.isActive
                ? tr("Le produit ne sera plus en vente. Le stock et l’historique seront conservés.", "This stops sales of this product and keeps its stock and transaction history.")
                : tr("Le produit sera de nouveau actif. Sa visibilité en boutique restera inchangée.", "The product will be active again. Its online visibility setting will stay the same.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Annuler")}</AlertDialogCancel>
            <AlertDialogAction disabled={changeStatus.isPending} onClick={() => target && changeStatus.mutate(target)}>
              {target?.isActive ? archive : restore}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

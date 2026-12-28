type StockItem = {
  name: string;
  sku: string;
  category: string;
  isActive: boolean;
  currentStock: number;
  lowStockThreshold: number;
};

export type CatalogView = "active" | "low" | "out" | "archived";

export function stockStatus(product: StockItem) {
  if (!product.isActive) return "archived";
  if (product.currentStock <= 0) return "out";
  if (product.currentStock <= product.lowStockThreshold) return "low";
  return "available";
}

function searchable(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
}

// Counts reflect the same search and category as the displayed results.
export function filterCatalog<T extends StockItem>(products: T[], search: string, category: string, view: CatalogView) {
  const query = searchable(search);
  const counts = { active: 0, low: 0, out: 0, archived: 0 };
  const matches = products.filter(product => {
    if (category !== "all" && product.category !== category) return false;
    if (query && !searchable(product.name).includes(query) && !searchable(product.sku).includes(query)) return false;
    const status = stockStatus(product);
    if (product.isActive) counts.active++;
    if (status !== "available") counts[status]++;
    return view === "active" ? product.isActive : status === view;
  });
  return { counts, matches };
}

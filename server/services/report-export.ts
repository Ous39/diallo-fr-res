export type ExportRow = Record<string, string | number>;
export type ExportTable = { title: string; headers: string[]; rows: (string | number)[][] };

const captions: Record<string, [string, string]> = {
  sales: ["Sales", "Ventes"], orders: ["Orders", "Commandes"], products: ["Products", "Produits"],
  customers: ["Customers", "Clients"], inventory: ["Inventory", "Stocks"], payments: ["Payments", "Paiements"],
  salesSummary: ["Sales", "Ventes"], customerStats: ["Customers", "Clients"], paymentStats: ["Payments", "Paiements"],
  inventoryStats: ["Current stock", "Stock actuel"], totalSales: ["Sales count", "Nombre de ventes"],
  totalRevenue: ["Revenue", "Chiffre d’affaires"], averageOrder: ["Average sale", "Vente moyenne"],
  topProducts: ["Top products", "Produits les plus vendus"], totalCustomers: ["Customers", "Clients"],
  newCustomers: ["New customers", "Nouveaux clients"], topCustomers: ["Top customers", "Meilleurs clients"],
  totalProducts: ["Active products", "Produits actifs"], lowStockCount: ["Low or empty stock", "Stock faible ou épuisé"],
  totalValue: ["Total value", "Valeur totale"], totalCollected: ["Collected", "Encaissé"],
  pendingAmount: ["Outstanding", "Solde dû"], overdueAmount: ["Overdue", "En retard"],
  totalOrders: ["Total orders", "Commandes"], completedOrders: ["Completed", "Terminées"],
  pendingOrders: ["Open", "En cours"], cancelledOrders: ["Cancelled", "Annulées"],
  averageOrderValue: ["Average order", "Commande moyenne"], orderTimeline: ["Order status", "État des commandes"],
  topCustomersByOrders: ["Top customers", "Meilleurs clients"], name: ["Name", "Nom"], status: ["Status", "État"],
  quantity: ["Quantity", "Quantité"], revenue: ["Sales before discounts", "Ventes avant remises"],
  orderCount: ["Orders", "Commandes"], totalSpent: ["Purchases", "Achats"], count: ["Count", "Nombre"],
  totalSold: ["Sold", "Vendu"], stockLevel: ["Available", "Disponible"], stockThreshold: ["Threshold", "Seuil"],
  averagePrice: ["Avg. price", "Prix moyen"], performanceScore: ["Score", "Score"], sku: ["SKU", "SKU"], id: ["ID", "ID"],
  pending: ["Pending", "En attente"], delivered: ["Delivered", "Livrée"], processing: ["Processing", "En préparation"],
  confirmed: ["Confirmed", "Confirmée"], cancelled: ["Cancelled", "Annulée"], completed: ["Completed", "Terminée"],
  paid: ["Paid", "Payée"], partial: ["Partial", "Partiel"], approved: ["Approved", "Approuvée"],
  overdue: ["Overdue", "En retard"], sale: ["Sale", "Vente"], payment: ["Payment", "Paiement"], expense: ["Expense", "Dépense"],
};

export function caption(key: string, fr: boolean) {
  return captions[key]?.[fr ? 1 : 0] ?? key;
}

// Keep summaries and ranked lists in separate rectangular tables for PDF and CSV.
export function reportTables(type: string, data: Record<string, unknown> | ExportRow[], fr: boolean) {
  const tables: ExportTable[] = [];
  function visit(section: string, part: Record<string, unknown> | ExportRow[]) {
    const title = caption(section, fr);
    if (Array.isArray(part)) {
      if (!part.length) return;
      const keys = Object.keys(part[0]);
      tables.push({ title, headers: keys.map(k => caption(k, fr)),
        rows: part.map(row => keys.map(k => k === "status" ? caption(String(row[k]), fr) : row[k] ?? "")) });
      return;
    }
    const rows: (string | number)[][] = [];
    const children: [string, Record<string, unknown> | ExportRow[]][] = [];
    for (const [key, value] of Object.entries(part)) {
      if (value && typeof value === "object") children.push([key, value as Record<string, unknown> | ExportRow[]]);
      else rows.push([caption(key, fr), String(value ?? "")]);
    }
    if (rows.length) tables.push({ title, headers: fr ? ["Indicateur", "Valeur"] : ["Metric", "Value"], rows });
    for (const [key, child] of children) visit(key, child);
  }
  visit(type, data);
  return tables;
}

export function settlementTables(summary: any, details: any[], fr: boolean): ExportTable[] {
  const tr = (en: string, french: string) => fr ? french : en;
  const amount = (n: number) => Number(n).toFixed(2);
  const staff = summary.user ? summary.user.firstName + " " + summary.user.lastName : tr("All staff", "Tout le personnel");
  return [{
    title: tr("Summary", "Résumé") + " · " + staff,
    headers: [tr("Metric", "Indicateur"), tr("Count", "Nombre"), "XOF"],
    rows: [
      [tr("Sales", "Ventes"), summary.sales.count, amount(summary.sales.total)],
      [tr("Paid on these sales", "Payé sur ces ventes"), "", amount(summary.sales.collected)],
      [tr("Outstanding", "Reste à payer"), "", amount(summary.sales.outstanding)],
      [tr("Receipts in period", "Encaissements de la période"), summary.payments.count, amount(summary.payments.total)],
      [tr("Expenses", "Dépenses"), summary.expenses.count, amount(summary.expenses.total)],
      [tr("Approved expenses", "Dépenses approuvées"), "", amount(summary.expenses.approved)],
      [tr("Pending expenses", "Dépenses en attente"), "", amount(summary.expenses.pending)],
      [tr("Receipts less approved expenses", "Encaissements moins dépenses approuvées"), "", amount(summary.netPosition)],
    ],
  }, {
    title: tr("Transactions", "Opérations"),
    headers: ["Type", "Date", tr("Reference", "Référence"), "Description", "XOF", tr("Status", "État")],
    rows: details.map(d => [
      caption(d.type, fr), new Date(d.date).toISOString().slice(0, 10), d.reference,
      fr && d.type !== "expense" ? String(d.description).replace(/^Sale to /, "Vente à ").replace(/^Payment from /, "Paiement de ").replace(/^Debt collection$/, "Recouvrement") : d.description,
      amount(d.amount), caption(d.status || "", fr),
    ]),
  }];
}

export function csvCell(value: unknown) {
  const raw = String(value ?? "");
  const text = /^\s*[=+@-]/.test(raw) && !/^-\d+(?:\.\d+)?$/.test(raw) ? "'" + raw : raw;
  return '"' + text.replace(/"/g, '""') + '"';
}

export function csvTables(tables: ExportTable[], fr: boolean) {
  return "\uFEFF" + (tables.length ? tables.map(table =>
    [[table.title], table.headers, ...table.rows].map(row => row.map(csvCell).join(",")).join("\r\n")
  ).join("\r\n\r\n") : fr ? "Aucune donnée" : "No data");
}

export function htmlText(value: unknown) {
  return String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

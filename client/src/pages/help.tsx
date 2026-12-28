import { useMemo, useState } from "react";
import { Link } from "wouter";
import { BarChart3, ClipboardList, CreditCard, HelpCircle, Package, Receipt, Scale, Search, ShoppingCart, Truck, UserRound, Users, Warehouse } from "lucide-react";
import { InstallApp, InstallGuide } from "@/components/install-app";
import { PageHeader } from "@/components/page-header";
import { Input } from "@/components/ui/input";
import { language, t } from "@/lib/language";
import { usePageAccess } from "@/lib/page-permissions";

type Text = [french: string, english: string];
interface Topic { path: string; icon: typeof Package; title: Text; summary: Text; steps: Text[]; note?: Text }

const topics: Topic[] = [
  { path: "/sales/new", icon: ShoppingCart, title: ["Faire une vente", "Make a sale"],
    summary: ["Encaisser un client à la caisse.", "Serve a customer at the counter."],
    steps: [
      ["Touchez un article, cherchez son nom ou scannez son code-barres.", "Tap an item, search for its name or scan its barcode."],
      ["Vérifiez les quantités et la remise dans le panier.", "Check quantities and discount in the cart."],
      ["Choisissez le mode de paiement et le montant reçu.", "Choose the payment method and the amount received."],
      ["Validez, rendez la monnaie affichée, puis imprimez ou partagez le reçu.", "Confirm, give the change shown, then print or share the receipt."],
    ],
    note: ["F2 : rechercher · F4 : client · F8 : mettre en attente · F9 : valider.", "F2: search · F4: customer · F8: hold · F9: confirm."] },
  { path: "/orders", icon: ClipboardList, title: ["Traiter une commande", "Handle an order"],
    summary: ["Commandes en ligne ou préparées au comptoir.", "Online orders or orders prepared at the counter."],
    steps: [
      ["Ouvrez la commande ou scannez son QR.", "Open the order or scan its QR code."],
      ["Vérifiez les articles et encaissez : la commande devient une vente.", "Check the items and take payment: the order becomes a sale."],
      ["Après le paiement complet, confirmez la remise au client.", "Once fully paid, confirm the pickup."],
    ],
    note: ["Le stock diminue à l’encaissement, pas à la création de la commande.", "Stock goes down when payment is taken, not when the order is created."] },
  { path: "/payments", icon: CreditCard, title: ["Encaisser un solde", "Collect a balance"],
    summary: ["Enregistrer un paiement sur une facture impayée.", "Record a payment on an unpaid invoice."],
    steps: [
      ["Choisissez la facture du client.", "Choose the customer’s invoice."],
      ["Saisissez le montant et la référence si ce n’est pas des espèces.", "Enter the amount, and the reference if it is not cash."],
    ] },
  { path: "/products", icon: Package, title: ["Ajouter un produit", "Add a product"],
    summary: ["Prix, photo, code-barres et unités de vente.", "Price, photo, barcode and selling units."],
    steps: [
      ["Choisissez la plus petite unité vendue comme unité de stock (pièce, mètre…).", "Choose the smallest unit you sell as the stock unit (piece, metre…)."],
      ["Ajoutez les autres façons de vendre, par exemple un carton de 12.", "Add the other ways you sell it, for example a box of 12."],
      ["Fixez le seuil d’alerte de stock.", "Set the low-stock alert level."],
    ] },
  { path: "/inventory", icon: Warehouse, title: ["Recevoir du stock", "Receive stock"],
    summary: ["Chaque livraison crée un lot avec son prix d’achat.", "Each delivery creates a batch with its own cost."],
    steps: [
      ["Choisissez le produit, la quantité et le coût.", "Choose the product, quantity and cost."],
      ["Choisissez le fournisseur si une partie reste à payer.", "Choose the supplier if part of it is still owed."],
    ],
    note: ["Les plus anciens lots sont vendus en premier.", "The oldest batches are sold first."] },
  { path: "/warehouse", icon: Truck, title: ["Corriger le stock", "Correct the stock"],
    summary: ["Casse, retour, perte ou erreur de comptage.", "Damage, return, loss or counting mistake."],
    steps: [
      ["Choisissez le type de mouvement, le produit et la quantité.", "Choose the movement type, product and quantity."],
      ["Indiquez le motif.", "Give the reason."],
    ] },
  { path: "/customers", icon: Users, title: ["Clients et crédit", "Customers and credit"],
    summary: ["Coordonnées, limite de crédit et historique.", "Contact details, credit limit and history."],
    steps: [
      ["Créez le client avec son téléphone.", "Create the customer with a phone number."],
      ["Fixez une limite de crédit avant de vendre à crédit.", "Set a credit limit before selling on credit."],
    ] },
  { path: "/debtors", icon: UserRound, title: ["Suivre les dettes des clients", "Follow customer debts"],
    summary: ["Factures impayées et autres dettes.", "Unpaid invoices and other debts."],
    steps: [["Ouvrez le client, puis enregistrez son paiement.", "Open the customer, then record the payment."]] },
  { path: "/creditors", icon: Truck, title: ["Payer un fournisseur", "Pay a supplier"],
    summary: ["Ce que la boutique doit aux fournisseurs.", "What the shop owes its suppliers."],
    steps: [["Choisissez le fournisseur et enregistrez le paiement : le plus ancien achat est réglé d’abord.", "Choose the supplier and record the payment: the oldest purchase is settled first."]] },
  { path: "/expenses", icon: Receipt, title: ["Enregistrer une dépense", "Record an expense"],
    summary: ["Transport, factures, fournitures…", "Transport, bills, supplies…"],
    steps: [
      ["Saisissez la catégorie, le montant et la description.", "Enter the category, amount and description."],
      ["Une personne autorisée doit l’approuver avant la clôture.", "Someone with permission must approve it before the cash-up."],
    ] },
  { path: "/settlements", icon: Scale, title: ["Clôturer la caisse", "Close the till"],
    summary: ["Comparer l’argent compté à l’argent attendu.", "Compare counted cash with expected cash."],
    steps: [
      ["Choisissez la date, la boutique et l’employé.", "Choose the date, branch and staff member."],
      ["Saisissez le fonds initial et les espèces comptées.", "Enter the opening float and the cash counted."],
      ["Expliquez tout écart, puis envoyez pour approbation.", "Explain any difference, then submit for approval."],
    ],
    note: ["Après approbation, les paiements et dépenses de la période sont verrouillés.", "After approval, the payments and expenses of that period are locked."] },
  { path: "/reports", icon: BarChart3, title: ["Lire les rapports", "Read the reports"],
    summary: ["Ventes, bénéfices, stock et dettes.", "Sales, profit, stock and debts."],
    steps: [["Choisissez la période et la boutique, puis exportez si besoin.", "Choose the period and branch, then export if needed."]],
    note: ["Bénéfice = ventes − coût des marchandises − dépenses approuvées.", "Profit = sales − cost of goods − approved expenses."] },
];

const say = (text: Text) => text[language === "fr" ? 0 : 1];
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function TopicCard({ topic }: { topic: Topic }) {
  const { canAccess } = usePageAccess(topic.path.replace(/\/new$/, ""));
  if (!canAccess) return null;
  const Icon = topic.icon;
  return (
    <details className="rounded-xl border bg-card p-4" data-testid={`help-${topic.path}`}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-3">
        <Icon className="h-5 w-5 shrink-0 text-primary" aria-hidden />
        <span><strong className="block">{say(topic.title)}</strong><span className="text-sm text-muted-foreground">{say(topic.summary)}</span></span>
      </summary>
      <ol className="mt-3 list-decimal space-y-2 pl-6 text-sm">{topic.steps.map(step => <li key={step[1]}>{say(step)}</li>)}</ol>
      {topic.note && <p className="mt-3 rounded-lg bg-muted p-3 text-sm">{say(topic.note)}</p>}
      <Link href={topic.path} className="mt-3 inline-flex min-h-11 items-center text-sm font-medium text-primary underline">{say(["Ouvrir cette page", "Open this page"])}</Link>
    </details>
  );
}

export default function HelpPage() {
  const [search, setSearch] = useState("");
  const found = useMemo(() => {
    const term = plain(search.trim());
    return topics.filter(topic => plain([topic.title, topic.summary, ...topic.steps, topic.note ?? ["", ""]].map(text => say(text as Text)).join(" ")).includes(term));
  }, [search]);
  return (
    <div className="space-y-6">
      <PageHeader title={t("Help Center")} description={say(["Les tâches de tous les jours, étape par étape.", "Everyday tasks, step by step."])} />
      <label className="relative block max-w-xl">
        <span className="sr-only">{say(["Rechercher dans l’aide", "Search help"])}</span>
        <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input type="search" className="pl-9" value={search} onChange={event => setSearch(event.target.value)} placeholder={say(["Rechercher : remise, crédit, stock…", "Search: discount, credit, stock…"])} />
      </label>
      <div className="grid items-start gap-3 md:grid-cols-2">{found.map(topic => <TopicCard key={topic.path} topic={topic} />)}</div>
      {!search && <section className="grid gap-4 rounded-xl border bg-card p-5">
        <h2 className="text-lg font-semibold">{say(["Installer l’application", "Install the app"])}</h2>
        <InstallGuide />
        <InstallApp className="justify-self-start" />
      </section>}
      {!found.length && <p className="flex items-center gap-2 text-muted-foreground"><HelpCircle className="h-5 w-5" aria-hidden />{say(["Aucun résultat. Essayez un autre mot.", "No results. Try another word."])}</p>}
    </div>
  );
}

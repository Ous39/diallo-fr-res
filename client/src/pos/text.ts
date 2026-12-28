import { formatGMD } from "@/components/currency-display";
import { language } from "@/lib/language";
import { fixed } from "@shared/guest-order";
import type { Problem } from "./cart";

export const french = language === "fr";
export const tr = (fr: string, en: string) => french ? fr : en;
export const money = (minor: bigint | null) => minor === null ? "—" : formatGMD(fixed(minor));

const both = (list: Record<string, [string, string]>) => Object.fromEntries(Object.entries(list).map(([key, text]) => [key, text[french ? 0 : 1]]));
export const categories = both({
  electrical: ["Électricité", "Electrical"], cables: ["Câbles", "Cables"], lighting: ["Éclairage", "Lighting"], plumbing: ["Plomberie", "Plumbing"],
  sanitary: ["Sanitaire", "Sanitary ware"], tools: ["Outillage", "Tools"], cement: ["Ciment", "Cement"], steel: ["Fer", "Steel"],
  construction: ["Construction", "Construction"], paint: ["Peinture", "Paint"], adhesives: ["Colles", "Adhesives"], other: ["Divers", "Other"],
});
const units = both({
  piece: ["pièce", "piece"], unit: ["unité", "unit"], meter: ["mètre", "metre"], metre: ["mètre", "metre"], roll: ["rouleau", "roll"], box: ["boîte", "box"],
  carton: ["carton", "carton"], set: ["ensemble", "set"], bag: ["sac", "bag"], ton: ["tonne", "tonne"],
});
export const unitName = (unit: string) => units[unit] ?? (unit || units.unit);
export const payModes = both({ full: ["Payé intégralement", "Paid in full"], partial: ["Acompte", "Deposit"], credit: ["À crédit", "On credit"] });
export const payMethods = both({
  cash: ["Espèces", "Cash"], mobile_money: ["Mobile money (Wave / Orange Money)", "Mobile money (Wave / Orange Money)"],
  bank_transfer: ["Virement bancaire", "Bank transfer"], cheque: ["Chèque", "Cheque"],
});
export const problems = both({
  empty: ["Ajoutez un produit au panier.", "Add a product to the cart."],
  quantity: ["Vérifiez les quantités (précision : 0,01).", "Check the quantities (precision: 0.01)."],
  stock: ["La quantité dépasse le stock disponible.", "The quantity is more than the available stock."],
  discount: ["Remise invalide.", "Invalid discount."],
  "order-customer": ["Choisissez le client de la commande.", "Choose the customer for this order."],
  "credit-customer": ["Choisissez un client pour vendre à crédit.", "Choose a customer to sell on credit."],
  "no-payment-right": ["Votre compte ne peut pas enregistrer de paiement.", "Your account cannot record payments."],
  given: ["Le montant reçu est insuffisant ou invalide.", "The amount received is too low or invalid."],
  deposit: ["L’acompte doit être supérieur à zéro et inférieur au total.", "The deposit must be above zero and below the total."],
  reference: ["Saisissez la référence du paiement vérifié.", "Enter the verified payment reference."],
}) as Record<Problem, string>;

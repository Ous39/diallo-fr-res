import { serverMessages } from "@/lib/server-messages";
import { amount } from "@/lib/units";
// The server stores activity and notifications in English and answers some requests in English.
// Everything here turns those texts into French when they are shown; unknown text passes through unchanged.
const exact: Record<string, string> = {
  // Sign-in and account
  "Unauthorized": "Reconnectez-vous.", "Sign in again": "Reconnectez-vous.", "Invalid session": "Reconnectez-vous.",
  "Invalid email or password": "E-mail ou mot de passe incorrect", "Invalid credentials": "E-mail ou mot de passe incorrect",
  "Account is disabled": "Ce compte est désactivé", "Login failed": "Connexion impossible",
  "Verification failed": "Vérification impossible", "Invalid verification code": "Code incorrect",
  "No pending two-factor authentication": "Recommencez la connexion", "Password is incorrect": "Mot de passe incorrect",
  "Current password is incorrect": "Mot de passe actuel incorrect", "Email already in use": "Cet e-mail est déjà utilisé",
  "Invalid email address": "Adresse e-mail invalide", "Ask an administrator to change your details": "Demandez à un administrateur de modifier vos informations",
  "You are not allowed to create this role.": "Vous ne pouvez pas créer ce rôle.", "You are not allowed to assign this role.": "Vous ne pouvez pas attribuer ce rôle.",
  "Your account is not allowed to create Administrator accounts.": "Votre compte ne peut pas créer d’administrateur.",
  "Cannot change your own role": "Vous ne pouvez pas changer votre propre rôle", "Cannot deactivate your own account": "Vous ne pouvez pas désactiver votre propre compte",
  "Access denied": "Accès refusé", "Access denied. This area is restricted.": "Accès refusé. Cette partie est réservée.",
  "Access denied. You do not have permission to open this area.": "Accès refusé. Vous n’avez pas l’autorisation nécessaire.",
  "No active branch assigned": "Aucune boutique active ne vous est attribuée",
  // Branches, products and stock
  "Branch code already exists": "Ce code de boutique existe déjà", "Branch not found": "Boutique introuvable",
  "The default branch cannot be deactivated": "La boutique principale ne peut pas être désactivée",
  "Product not found": "Produit introuvable", "Invalid product data": "Informations du produit invalides", "SKU already exists": "Cette référence existe déjà",
  "Invalid product or pricing data": "Produit ou prix invalide", "Invalid pricing methods": "Méthodes de vente invalides",
  "Duplicate methods or multiple default methods": "Méthodes en double ou plusieurs méthodes par défaut",
  "Invalid quantity or cost precision": "Quantité ou coût trop précis", "Valid product is required": "Choisissez un produit",
  "Quantity must be greater than 0": "La quantité doit être supérieure à 0", "Amount paid cannot exceed total cost": "Le montant payé dépasse le coût total",
  "Batch not found": "Lot introuvable", "Valid batch is required": "Choisissez un lot", "Invalid movement type": "Type de mouvement invalide",
  "Posted purchase amounts cannot be edited. Use a supplier payment or authorized correction.": "Le montant d’un achat enregistré ne peut pas être modifié. Enregistrez un paiement fournisseur ou une correction autorisée.",
  "Cannot reassign a posted purchase to another supplier": "Un achat enregistré ne peut pas changer de fournisseur",
  // Suppliers and customers
  "Invalid supplier data": "Informations du fournisseur invalides", "Supplier not found": "Fournisseur introuvable", "Supplier is in another branch": "Ce fournisseur appartient à une autre boutique",
  "Supplier has an outstanding balance. Clear creditor balance before deleting.": "Ce fournisseur a un solde à payer. Réglez-le avant de le supprimer.",
  "Customer not found": "Client introuvable", "Invalid customer data": "Informations du client invalides", "Customer credit limit exceeded": "La limite de crédit du client est dépassée", "Select an active customer in this branch": "Choisissez un client actif de cette boutique", "Manual debt not found": "Dette introuvable",
  // Sales, payments and orders
  "Sale not found": "Vente introuvable", "At least one sale item is required": "Ajoutez au moins un article", "Sale total exceeds limit": "Le total de la vente est trop élevé",
  "Cancellation reason required": "Indiquez le motif de l’annulation", "Reload the sale before cancelling.": "Rechargez la vente avant de l’annuler.",
  "Converted orders are locked": "Une commande encaissée est verrouillée", "Invalid stock quantity": "Quantité invalide",
  "Check discount, prices and payments already recorded": "Vérifiez la remise, les prix et les paiements déjà enregistrés",
  "Reload the invoice before recording payment": "Rechargez la facture avant d’enregistrer le paiement", "Invalid payment amount": "Montant invalide",
  "Payment amount must be greater than zero": "Le montant doit être supérieur à zéro", "Invalid payment method": "Mode de paiement invalide",
  "Verified payment reference required": "Saisissez la référence du paiement vérifié", "This invoice is already fully paid": "Cette facture est déjà payée",
  "Invoice outside your branch": "Cette facture appartient à une autre boutique", "You cannot record payment for another shop's sale": "Cette vente appartient à une autre boutique",
  "Order not found": "Commande introuvable", "Order is locked": "Cette commande est verrouillée", "Order not found in selected branch": "Commande introuvable dans cette boutique",
  "Invalid order QR code": "QR de commande invalide", "Order conversion failed": "La commande n’a pas pu être encaissée", "Payment failed": "Paiement non enregistré", "Pickup failed": "Remise non enregistrée",
  "Enter valid payment details and verified non-cash reference": "Vérifiez le paiement et saisissez la référence (hors espèces)",
  "Invalid payment or missing verified reference": "Paiement invalide ou référence manquante",
  "Invalid document number": "Numéro de document invalide", "Document unavailable": "Document indisponible", "Could not prepare document": "Document non préparé",
  "Check the WhatsApp number": "Vérifiez le numéro WhatsApp", "WhatsApp media delivery is not configured": "L’envoi automatique par WhatsApp n’est pas configuré",
  // Expenses, settlements and reports
  "Expense not found": "Dépense introuvable", "Invalid expense data": "Informations de la dépense invalides", "Cannot edit approved expense": "Une dépense approuvée ne peut plus être modifiée",
  "Cannot delete approved expense": "Une dépense approuvée ne peut pas être supprimée", "No pending expenses": "Aucune dépense en attente",
  "Please select a specific shop/branch before creating a settlement.": "Choisissez une boutique avant de créer une clôture.",
  "Selected staff member is not active or does not exist.": "Cet employé n’est pas actif ou n’existe pas.",
  "Selected staff member does not belong to the selected shop/branch. Please choose staff from the active branch.": "Cet employé n’appartient pas à la boutique choisie.",
  "Enter the counted cash total in XOF": "Saisissez le total des espèces comptées", "Settlement not found": "Clôture introuvable",
  "This settlement is already locked or reviewed.": "Cette clôture est déjà verrouillée ou traitée.",
  "Invalid date range": "Période invalide", "From date cannot be after to date": "La date de début doit précéder la date de fin", "Invalid date format": "Date invalide",
  "Invalid data": "Informations invalides", "Follow-up not found": "Suivi introuvable", "Record not found": "Enregistrement introuvable", "This table is read only": "Cette table est en lecture seule",
  "No valid fields supplied": "Aucun champ valide",
  // Files
  "Use JPEG, PNG or WebP images": "Utilisez une image JPEG, PNG ou WebP", "Invalid image or file exceeds 5 MB": "Image invalide ou de plus de 5 Mo",
  "Failed to fetch": "Connexion au serveur impossible. Vérifiez le réseau.",
  // Notifications
  "New Product Added": "Nouveau produit", "New Stock Added": "Stock ajouté", "New Customer Added": "Nouveau client", "New Sale Created": "Nouvelle vente", "Sale Updated": "Vente modifiée",
  "Payment Received": "Paiement reçu", "New Order Created": "Nouvelle commande", "Order Updated": "Commande modifiée", "New Expense Record": "Nouvelle dépense", "New Follow-up Created": "Nouveau suivi",
  // Activity: actions
  "logged in": "s’est connecté", "logged out": "s’est déconnecté", "updated profile": "a modifié son profil", "changed password": "a changé son mot de passe",
  "enabled two-factor authentication": "a activé la vérification en deux étapes", "disabled two-factor authentication": "a désactivé la vérification en deux étapes",
  "regenerated 2FA backup codes": "a renouvelé ses codes de secours", "created branch": "a créé une boutique", "updated branch": "a modifié une boutique",
  "created": "a créé", "updated": "a modifié", "archived": "a archivé", "deleted": "a supprimé", "added stock": "a ajouté du stock", "updated supplier products": "a modifié les produits du fournisseur",
  "recorded payment": "a enregistré un paiement", "updated status": "a changé le statut", "released inventory": "a libéré le stock", "converted": "a encaissé une commande",
  "order balance paid": "a encaissé un solde", "collected": "a remis une commande", "added settlement notes": "a ajouté des notes de clôture", "marked settlement as reconciled": "a validé le rapprochement",
  "submitted cash settlement": "a envoyé une clôture", "approved cash settlement": "a approuvé une clôture", "rejected cash settlement": "a rejeté une clôture", "adjusted cash settlement": "a ajusté une clôture",
  "bulk approved expenses": "a approuvé des dépenses", "updated currency rate": "a modifié un taux", "created user": "a créé un utilisateur", "updated user": "a modifié un utilisateur",
  "reset 2FA for user": "a réinitialisé la vérification d’un utilisateur", "updated Back Desk client controls": "a modifié les réglages du propriétaire", "updated setting": "a modifié un réglage",
  "created expense": "a créé une dépense", "updated expense": "a modifié une dépense", "deleted expense": "a supprimé une dépense", "approved expense": "a approuvé une dépense",
  "uploaded product image": "a envoyé une photo", "updated product image": "a changé une photo", "created follow-up": "a créé un suivi", "updated follow-up": "a modifié un suivi",
  "completed follow-up": "a terminé un suivi", "deleted follow-up": "a supprimé un suivi", "updated page permissions": "a modifié les accès aux pages", "updated action permissions": "a modifié les autorisations",
  "recorded stock movement": "a enregistré un mouvement de stock", "made supplier payment": "a payé un fournisseur", "saved settlement": "a enregistré une clôture",
  // Activity: what it was about
  "auth": "connexion", "user": "utilisateur", "shop": "boutique", "product": "produit", "product_sales_methods": "méthodes de vente", "inventory": "stock", "inventory_batch": "lot",
  "supplier": "fournisseur", "customer": "client", "sale": "vente", "payment": "paiement", "order": "commande", "settlement": "clôture", "cash_settlement": "clôture de caisse",
  "currency_rate": "taux de change", "settings": "réglages", "expense": "dépense", "product_image": "photo", "follow_up": "suivi", "notifications": "notifications",
  "Session opened on this device": "Session ouverte sur cet appareil",
  "Single-device session activated": "Session ouverte sur cet appareil",
  // Stock movements
  "Sale FIFO allocation": "Vente", "Revised sale FIFO allocation": "Vente modifiée", "Sale revision": "Vente modifiée", "Unpaid sale cancelled": "Vente annulée",
  "purchase": "achat", "sale_return": "retour de vente", "sale_reversed": "vente annulée", "manual": "manuel", "Stock received": "Stock reçu", "Purchase": "Achat", "Sale": "Vente",
  "New stock received": "Nouveau stock reçu", "Supplier delivery": "Livraison fournisseur", "Opening balance": "Stock de départ", "Warehouse issue": "Sortie d’entrepôt", "Internal usage": "Usage interne",
  "Manual stock release": "Sortie manuelle", "Physical count correction": "Correction après comptage", "System reconciliation": "Rapprochement du stock", "Stock recount": "Nouveau comptage",
  "Store transfer": "Transfert de boutique", "Branch movement": "Mouvement entre boutiques", "Warehouse relocation": "Changement d’entrepôt", "Customer return": "Retour client",
  "Supplier return received": "Retour fournisseur reçu", "Returned good stock": "Retour en bon état", "Broken item": "Article cassé", "Expired stock": "Stock périmé", "Spoilage/loss": "Perte",
  // Owner console: state of the system
  "Database connection": "Connexion à la base de données", "PostgreSQL is responding.": "PostgreSQL répond.", "Database query failed.": "La base de données ne répond pas.",
  "Back Desk table map": "Tables de la console", "All configured Back Desk tables exist.": "Toutes les tables prévues existent.",
  "Session security": "Sécurité des sessions", "SESSION_SECRET is configured.": "SESSION_SECRET est défini.", "SESSION_SECRET should be set to at least 32 characters before production.": "Définissez SESSION_SECRET avec au moins 32 caractères avant la mise en service.",
  "Receipt share security": "Sécurité du partage des reçus", "Secure receipt share token secret is available.": "Le secret de partage des reçus est défini.", "Set RECEIPT_SHARE_SECRET for production receipt sharing.": "Définissez RECEIPT_SHARE_SECRET pour partager des reçus.",
  "Public app URL": "Adresse publique", "Set PUBLIC_APP_URL to your live domain before sharing receipts externally.": "Définissez PUBLIC_APP_URL avec votre domaine avant de partager des reçus.",
  "Upload handling": "Photos des produits", "Product image storage is accessible.": "Le dossier des photos est accessible.", "Check PRODUCT_UPLOAD_DIR and its read/write permissions.": "Vérifiez PRODUCT_UPLOAD_DIR et ses droits de lecture et d’écriture.",
  "healthy": "bon", "warning": "à surveiller", "critical": "critique",
  "transport": "transport", "utilities": "factures", "fuel": "carburant", "salary": "salaire", "maintenance": "entretien", "supplies": "fournitures", "food": "repas", "miscellaneous": "divers",
};

const readable = (text: string, french: boolean) => text.replace(/^(\d+(?:\.\d+)?) (\S+)$/, (_all, value, unit) => amount(value, unit, french));

const patterns: [RegExp, (...parts: string[]) => string][] = [
  [/^Insufficient stock for (.+)\. Available: (\S+) (.*), Requested: (\S+) (.*)$/s, (name, left, unit, asked) => `Stock insuffisant pour ${name}. Disponible : ${left} ${unit}, demandé : ${asked} ${unit}`],
  [/^Credit limit exceeded\. Limit: (.+), Current Balance: (.+), Requested credit: (.+)$/, (limit, now, asked) => `Limite de crédit dépassée. Limite : ${limit}, solde actuel : ${now}, crédit demandé : ${asked}`],
  [/^Payment cannot exceed the outstanding balance of XOF (.+)$/, amount => `Le paiement dépasse le solde dû de ${amount} XOF`],
  [/^Invalid price for (.+)$/, name => `Prix invalide pour ${name}`],
  [/^Selected pricing method for (.+) is inactive$/, name => `Cette méthode de vente est désactivée pour ${name}`],
  [/^Invalid (?:converted stock|converted) quantity for (.+)$/, name => `Quantité invalide pour ${name}`],
  [/^Action denied\./, () => "Action refusée. Demandez l’autorisation à un administrateur."],
  [/^Page access denied\./, () => "Accès refusé. Demandez l’accès à cette page à un administrateur."],
  [/^Account creation limit reached\. You can create up to (\d+).*$/, n => `Limite atteinte : vous pouvez créer ${n} compte(s).`],
  [/^Administrator account limit reached\. You can create up to (\d+).*$/, n => `Limite atteinte : vous pouvez créer ${n} administrateur(s).`],
  [/^Date range cannot exceed (\d+) days$/, n => `La période ne peut pas dépasser ${n} jours`],
  [/^Failed to /, () => "L’opération n’a pas abouti. Réessayez."],
  [/^New product added: (.+)$/s, name => `Produit ajouté : ${name}`],
  [/^New stock batch added for (.+): (.+)$/s, (name, added) => `Stock ajouté pour ${name} : ${readable(added, true)}`],
  [/^Public origin (.+)$/, url => `Adresse publique : ${url}`],
  [/^(\d+) configured table\(s\) are missing: (.+)$/s, (n, names) => `${n} table(s) manquante(s) : ${names}`],
  [/^New customer added: (.+)$/s, name => `Client ajouté : ${name}`],
  [/^(Invoice|Receipt|Sales receipt|Delivery note|Sale) (\S+) created for (.+)$/s, (_kind, number, name) => `Vente ${number} enregistrée pour ${name}`],
  [/^(.*?)(\S+) was updated successfully$/s, (_kind, number) => `La vente ${number} a été modifiée`],
  [/^(\S+) XOF received from (.+) for invoice (\S+)$/s, (amount, name, number) => `${amount} XOF reçus de ${name} pour la facture ${number}`],
  [/^Order (\S+) created for (.+)$/s, (number, name) => `Commande ${number} créée pour ${name}`],
  [/^Order (\S+) was updated$/, number => `La commande ${number} a été modifiée`],
  [/^Expense of XOF (\S+) recorded for (.+)$/s, (amount, category) => `Dépense de ${amount} XOF : ${exact[category] ?? category}`],
  [/^Follow-up scheduled for (.+): (.+)$/s, (name, note) => `Suivi prévu pour ${name} : ${note === "No notes" ? "sans note" : note}`],
  [/^(transport|utilities|fuel|salary|maintenance|supplies|food|miscellaneous): (.+)$/, (category, rest) => `${exact[category]} : ${/^\d+\.\d\d$/.test(rest) ? rest + " XOF" : rest}`],
  [/^Batch (\S+)$/, number => `Lot ${number}`],
  [/^Updated batch (\S+)$/, number => `Lot ${number} modifié`],
  [/^Updated pricing methods for (.+)$/s, name => `Méthodes de vente de ${name}`],
  [/^Approved (\d+) expenses$/, n => `${n} dépenses approuvées`],
  [/^Paid XOF (.+)$/, amount => `Payé : ${amount} XOF`],
  [/^(\d+) products$/, n => `${n} produits`],
  [/^(\S+) XOF for (\S+)$/, (amount, number) => `${amount} XOF pour ${number}`],
];

/** Text that came from the server, in the language of the interface. "Français / English" pairs are split. */
export function serverText(message: string, french = document.documentElement.lang !== "en") {
  return translated(message, french).replace(/\bXOF (\d+(?:\.\d+)?)|\b(\d+(?:\.\d+)?) XOF\b/g, (_all, after, before) => `${Number(after ?? before).toLocaleString(french ? "fr-SN" : "en-GB")} F\u00a0CFA`);
}

function translated(message: string, french: boolean): string {
  const parts = message.split(" / ");
  if (parts.length === 2 && /[éèàçêùôî’]|\b(le|la|les|de|un|une|cette?|votre|vous)\b/i.test(parts[0])) return parts[french ? 0 : 1];
  // Counter sales carry a technical name, and stock is stored as "80.00 piece".
  message = message.replace(/Walk-in(?:Retail|Wholesale)Sale - .*? -\d{12}/g, french ? "client comptoir" : "walk-in customer");
  if (!french) return /^(Revised )?[Ss]ale FIFO allocation$/.test(message) ? (message.startsWith("R") ? "Sale changed" : "Sale") : message.replace(/^(New stock batch added for .+: )(.+)$/s, (_all, start, added) => start + readable(added, false));
  if (Object.hasOwn(exact, message)) return exact[message];
  if (Object.hasOwn(serverMessages, message)) return serverMessages[message];
  for (const [pattern, write] of patterns) {
    const found = pattern.exec(message);
    if (found) return write(...found.slice(1));
  }
  return message;
}

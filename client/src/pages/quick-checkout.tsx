import { useEffect, useState } from "react";
import { useActionAccess } from "@/lib/action-permissions";
import { useAuth } from "@/lib/auth-context";
import { t } from "@/lib/language";
import { getActiveShopIdForScope } from "@/lib/queryClient";
import { Checkout } from "@/pos/checkout";

export default function QuickCheckout({ orderMode = false }: { orderMode?: boolean }) {
  const { user } = useAuth();
  const access = useActionAccess(orderMode ? "orders.create" : "sales.create");
  const payment = useActionAccess("payments.create");
  const discount = useActionAccess("sales.edit");
  const [scope, setScope] = useState(() => getActiveShopIdForScope() || "all");
  useEffect(() => {
    const change = () => setScope(getActiveShopIdForScope() || "all");
    window.addEventListener("active-shop-changed", change);
    return () => window.removeEventListener("active-shop-changed", change);
  }, []);
  if (access.isChecking || payment.isChecking || discount.isChecking) return <p>{t("Vérification des autorisations…")}</p>;
  if (!access.canAccess) return <p>{t("Vous n’avez pas encore l’autorisation de vendre. Demandez-la à un administrateur.")}</p>;
  // A different branch or kind of document is a different checkout: nothing may carry over.
  return <Checkout key={`${orderMode}:${scope}`} orderMode={orderMode} scope={scope} userId={user!.id}
    canPay={payment.canAccess} canDiscount={discount.canAccess} />;
}

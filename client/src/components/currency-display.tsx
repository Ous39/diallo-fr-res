import { language } from "@/lib/language";
import { useQuery } from "@tanstack/react-query";
import type { CurrencyRate } from "@shared/schema";

interface CurrencyDisplayProps {
  amount: number | string;
  currency?: string;
  showConversion?: boolean;
  className?: string;
}

export function CurrencyDisplay({
  amount,
  currency = "XOF",
  showConversion = false,
  className,
}: CurrencyDisplayProps) {
  const { data: rates = [] } = useQuery<CurrencyRate[]>({
    queryKey: ["/api/currency-rates"],
    enabled: showConversion && currency !== "XOF",
  });

  const numAmount = typeof amount === "string" ? parseFloat(amount) : amount;

  const formatCurrency = (value: number, curr: string) => {
    return new Intl.NumberFormat(language === "fr" ? "fr-SN" : "en-GB", {
      style: "currency",
      currency: curr === "XOF" ? "XOF" : curr,
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(value);
  };

  if (!showConversion || currency === "XOF") {
    return (
      <span className={className} data-testid="currency-display">
        {formatCurrency(numAmount, "XOF")}
      </span>
    );
  }

  const rate = rates.find((r) => r.fromCurrency === currency);
  const convertedAmount = rate ? numAmount / parseFloat(rate.rate) : null;

  return (
    <span className={className} data-testid="currency-display">
      {formatCurrency(numAmount, "XOF")}
      {convertedAmount !== null && (
        <span className="text-muted-foreground text-sm ml-1">
          ({formatCurrency(convertedAmount, currency)})
        </span>
      )}
    </span>
  );
}

export function formatGMD(amount: number | string): string {
  const numAmount = typeof amount === "string" ? parseFloat(amount) : amount;
  return new Intl.NumberFormat(language === "fr" ? "fr-SN" : "en-GB", {
    style: "currency",
    currency: "XOF",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(numAmount);
}

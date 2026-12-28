// Compare international and local Senegalese numbers without changing their display.
export function customerPhoneKey(phone?: string | null) {
  const digits = phone?.replace(/\D/g, "").replace(/^00/, "") || "";
  if (!digits || /^0+$/.test(digits)) return "";
  return digits.length === 9 && !phone?.trim().startsWith("+") ? "221" + digits : digits;
}

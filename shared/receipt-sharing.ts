// Empty selects a contact in WhatsApp. Invalid input must never target a guessed recipient.
export function whatsappNumber(input: string): string | null {
  const value = input.trim();
  if (!value) return "";
  if (!/^\+?[\d\s().-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, "");
  const international = value.startsWith("+") || digits.startsWith("00");
  const number = digits.startsWith("00") ? digits.slice(2) : digits;
  if (!international && number.length === 9 && /^[1-9]/.test(number)) return "221" + number;
  if (!/^[1-9]\d{7,14}$/.test(number) || /^221(?![1-9]\d{8}$)/.test(number)) return null;
  return number;
}

export function whatsappUrl(input: string, message: string) {
  const phone = whatsappNumber(input);
  if (phone === null || !message.trim()) return null;
  return "https://wa.me/" + phone + "?text=" + encodeURIComponent(message);
}

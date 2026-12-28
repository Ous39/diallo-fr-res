// Existing database stores monetary values at scale 2 and inventory at scale 2.
// Exact integer hundredths, with half-up line rounding, preserve existing records.
export const MAX_AMOUNT_MINOR = 9_999_999_999n;
export function scaled(value: string | number, places = 2): bigint {
  const text = typeof value === 'number' ? String(value) : value;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match || (match[2]?.length || 0) > places) throw new Error('Unsupported decimal precision');
  return BigInt(match[1]) * 10n ** BigInt(places) + BigInt((match[2] || '').padEnd(places,'0') || '0');
}
export function fixed(value:bigint,places=2):string {
  if(value<0n)return "-"+fixed(-value,places);
  const digits=value.toString().padStart(places+1,'0');
  return places?`${digits.slice(0,-places)}.${digits.slice(-places)}`:digits;
}
export function lineAmount(qty:string|number, price:string|number):bigint {
  const quantity=scaled(qty), unitPrice=scaled(price);
  if (quantity <= 0n) throw new Error('Quantity must be positive');
  const result=(quantity*unitPrice+50n)/100n;
  if (result>MAX_AMOUNT_MINOR) throw new Error('Amount exceeds limit');
  return result;
}
export function stockAmount(qty:string|number,factor:string|number):bigint {
  const q=scaled(qty), f=scaled(factor,6), numerator=q*f;
  if (q<=0n || f<=0n || numerator % 1_000_000n!==0n) throw new Error('Quantity cannot be represented in base stock units');
  const result=numerator/1_000_000n;
  if(result<=0n || result>MAX_AMOUNT_MINOR) throw new Error('Quantity exceeds limit');
  return result;
}
export function createGuestRequestId():string {
  // getRandomValues works even on HTTP LAN development (randomUUID requires secure context).
  const b=crypto.getRandomValues(new Uint8Array(16));b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
  const h=Array.from(b,v=>v.toString(16).padStart(2,'0')).join('');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}

/** Allow the first cart line to use a smaller unit for an opened package.
 * Repeated scans must not silently change the unit as the cart fills up.
 */
export function initialSalesMethod<T extends { factor: string | number; isDefault?: boolean }>(
  methods: T[], stock: number,
): T | undefined {
  const preferred = methods.find(m => m.isDefault) ?? methods[0];
  if (!preferred || Number(preferred.factor) <= stock) return preferred;
  return methods.find(method => {
    try {
      return stockAmount(1, method.factor) <= scaled(stock);
    } catch {
      return false;
    }
  }) ?? preferred;
}

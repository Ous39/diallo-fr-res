import { scaled } from "./guest-order.ts";
// Stock is stored to 0.01 of the base unit. 1/12 of a box can never be stored exactly,
// so such a unit could be configured but never sold. 0.001 is fine: ten at a time is exact.
export function smallestExactQuantity(factor: string | number): number | null {
  const micro = scaled(Number(factor).toFixed(6), 6);
  if (micro <= 0n) return null;
  for (let quantity = 1; quantity <= 1000; quantity++) if ((BigInt(quantity) * micro) % 10_000n === 0n) return quantity;
  // Half units are sold as 0.5, 1.5…; hundredths are allowed in a sale line.
  return null;
}
export function inexactMethods<T extends { methodName: string; factor: string | number }>(methods: T[]) {
  return methods.filter(method => smallestExactQuantity(method.factor) === null);
}

// Slows down password guessing. Counts per account and address, so someone guessing from
// elsewhere cannot lock a cashier out of the till, plus a much higher limit per account.
type Entry = { failures: number; resetAt: number };
const entries = new Map<string, Entry>();
export const WINDOW_MS = 5 * 60_000, PER_ADDRESS = 8, PER_ACCOUNT = 60;

const keys = (email: string, ip: string) => {
  const account = email.trim().toLowerCase();
  return [[`${account}|${ip}`, PER_ADDRESS], [account, PER_ACCOUNT]] as const;
};
export function loginDelay(email: string, ip: string, now = Date.now()): number {
  return Math.max(0, ...keys(email, ip).map(([key, limit]) => {
    const entry = entries.get(key);
    return entry && entry.failures >= limit ? entry.resetAt - now : 0;
  }));
}
export function loginFailed(email: string, ip: string, now = Date.now()) {
  if (entries.size > 5000) for (const [key, entry] of entries) if (entry.resetAt <= now) entries.delete(key);
  for (const [key] of keys(email, ip)) {
    const entry = entries.get(key);
    if (entry && entry.resetAt > now) entry.failures++;
    else entries.set(key, { failures: 1, resetAt: now + WINDOW_MS });
  }
}
export function loginSucceeded(email: string, ip: string) { for (const [key] of keys(email, ip)) entries.delete(key); }

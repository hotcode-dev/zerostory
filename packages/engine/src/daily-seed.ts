const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Returns a YYYY-MM-DD calendar date string using the local timezone (or UTC when `utc` is true).
 */
export function getDailyDateString(date: Date = new Date(), utc = false): string {
  const year = utc ? date.getUTCFullYear() : date.getFullYear();
  const month = String((utc ? date.getUTCMonth() : date.getMonth()) + 1).padStart(2, "0");
  const day = String(utc ? date.getUTCDate() : date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function isIsoDateString(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const parts = value.split("-");
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  if (!Number.isInteger(y) || y < 1970 || y > 9999) return false;
  if (!Number.isInteger(m) || m < 1 || m > 12) return false;
  if (!Number.isInteger(d) || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d;
}

/**
 * Derives a deterministic, positive 31-bit integer seed (`1..0x7fffffff`)
 * from a world slug and an ISO calendar date string (`YYYY-MM-DD`).
 */
export function deriveDailySeed(slug: string, dateStr: string): number {
  const input = `zerostory:daily:v1:${slug}:${dateStr}`;
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const positive = (h >>> 0) & 0x7fffffff;
  return positive === 0 ? 1 : positive;
}

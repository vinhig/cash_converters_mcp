/** Collapse NBSP/narrow-NBSP and all whitespace into single spaces. */
export function cleanText(value: string | null | undefined): string {
  if (!value) return "";
  return value.replace(/[\u00a0\u202f]/g, " ").replace(/\s+/g, " ").trim();
}

/** Lower-case, strip diacritics and punctuation, for tolerant matching. */
export function normalize(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/[^a-z0-9%]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Parse a price as displayed by the store, e.g. `149,99 €`, `1 800,00 €`,
 * `299.99`. Returns null when no number can be found.
 */
export function parsePrice(value: string): number | null {
  const raw = cleanText(value).replace(/[^\d.,-]/g, "");
  if (!raw || !/\d/.test(raw)) return null;

  let normalized = raw;
  const lastComma = raw.lastIndexOf(",");
  const lastDot = raw.lastIndexOf(".");

  if (lastComma !== -1 && lastDot !== -1) {
    if (lastComma > lastDot) {
      // 1.234,56 -> 1234.56
      normalized = raw.replace(/\./g, "").replace(",", ".");
    } else {
      // 1,234.56 -> 1234.56
      normalized = raw.replace(/,/g, "");
    }
  } else if (lastComma !== -1) {
    normalized = raw.replace(/\./g, "").replace(",", ".");
  } else if (lastDot !== -1) {
    const decimals = raw.length - lastDot - 1;
    // Treat 1.234 as thousands, 299.99 as decimals.
    normalized = decimals === 3 ? raw.replace(/\./g, "") : raw;
  }

  const parsed = Number.parseFloat(normalized.replace(/(?!^)-/g, ""));
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatEuro(value: number): string {
  return `${value.toFixed(2).replace(".", ",")} €`;
}

/** True when every query token occurs in the target after normalization. */
export function matchesQuery(target: string, query: string): boolean {
  const tokens = normalize(query).split(" ").filter((token) => token.length > 0);
  if (tokens.length === 0) return true;
  const haystack = normalize(target);
  return tokens.every((token) => haystack.includes(token));
}

export function uniqueBy<T>(items: T[], key: (item: T) => string | number): T[] {
  const seen = new Set<string | number>();
  const result: T[] = [];
  for (const item of items) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    result.push(item);
  }
  return result;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

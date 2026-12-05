import type { Lang } from "./types.js";

export interface Config {
  defaultLang: Lang;
  timeoutMs: number;
  minIntervalMs: number;
  cacheTtlMs: number;
  productCacheTtlMs: number;
  facetsCacheTtlMs: number;
  maxScanPages: number;
  maxRetries: number;
  cooldownMs: number;
  failureThreshold: number;
  userAgent: string;
  cacheMaxEntries: number;
}

function intFromEnv(name: string, fallback: number, min = 0): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
}

export function loadConfig(): Config {
  const lang = process.env.CC_LANG === "nl" ? "nl" : "fr";
  return {
    defaultLang: lang,
    timeoutMs: intFromEnv("CC_TIMEOUT_MS", 60_000, 1),
    // Deliberately slow: the site's WAF blocks clients that send bursts.
    minIntervalMs: intFromEnv("CC_MIN_INTERVAL_MS", 2_000, 0),
    cacheTtlMs: intFromEnv("CC_CACHE_TTL_MS", 10 * 60_000, 0),
    productCacheTtlMs: intFromEnv("CC_PRODUCT_CACHE_TTL_MS", 30 * 60_000, 0),
    facetsCacheTtlMs: intFromEnv("CC_FACETS_CACHE_TTL_MS", 24 * 60 * 60_000, 0),
    maxScanPages: intFromEnv("CC_MAX_SCAN_PAGES", 3, 1),
    maxRetries: intFromEnv("CC_MAX_RETRIES", 1, 0),
    cooldownMs: intFromEnv("CC_COOLDOWN_MS", 5 * 60_000, 0),
    failureThreshold: intFromEnv("CC_FAILURE_THRESHOLD", 2, 1),
    userAgent:
      process.env.CC_USER_AGENT ??
      "Mozilla/5.0 (compatible; cash-converters-mcp/0.1; MCP server)",
    cacheMaxEntries: intFromEnv("CC_CACHE_MAX_ENTRIES", 300, 1),
  };
}

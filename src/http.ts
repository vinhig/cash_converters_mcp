import { spawn, spawnSync } from "node:child_process";
import type { Config } from "./config.js";
import { CashConvertersError } from "./errors.js";
import { sleep } from "./utils.js";

export interface FetchOptions {
  /** Override the default cache TTL for this request. Use 0 to skip the cache. */
  ttlMs?: number;
}

export interface HtmlFetcher {
  get(url: string, options?: FetchOptions): Promise<string>;
  clearCache(): void;
}

interface CacheEntry {
  expiresAt: number;
  value: string;
}

interface TransportResult {
  status: number;
  body: string;
  retryAfterMs: number | null;
}

const CURL_STATUS_MARKER = "\n__CC_HTTP_STATUS__";

/**
 * HTML fetcher with an in-memory TTL cache, polite request pacing, retries and
 * a circuit breaker. One instance is shared by all tools.
 *
 * Subclasses only need to implement `request()`; caching, throttling and
 * cooldown behaviour live here.
 */
export class HttpHtmlFetcher implements HtmlFetcher {
  protected readonly config: Config;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inflight = new Map<string, Promise<string>>();
  private readonly fetchImpl: typeof fetch;
  private lastRequestAt = 0;
  private throttleQueue: Promise<void> = Promise.resolve();
  private blockedUntil = 0;
  private consecutiveFailures = 0;
  private lastFailureReason = "";

  constructor(config: Config, fetchImpl: typeof fetch = globalThis.fetch) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  async get(url: string, options: FetchOptions = {}): Promise<string> {
    const ttlMs = options.ttlMs ?? this.config.cacheTtlMs;
    if (ttlMs > 0) {
      const cached = this.cache.get(url);
      if (cached && cached.expiresAt > Date.now()) return cached.value;
      if (cached) this.cache.delete(url);
    }

    this.assertNotCoolingDown();

    const pending = this.inflight.get(url);
    if (pending) return pending;

    const promise = this.fetchWithRetries(url)
      .then((body) => {
        if (ttlMs > 0) {
          this.cache.set(url, { expiresAt: Date.now() + ttlMs, value: body });
          this.evictIfNeeded();
        }
        return body;
      })
      .finally(() => {
        this.inflight.delete(url);
      });

    this.inflight.set(url, promise);
    return promise;
  }

  clearCache(): void {
    this.cache.clear();
  }

  /** Perform one HTTP request. Throws for network/timeout errors. */
  protected async request(url: string): Promise<TransportResult> {
    const response = await this.fetchImpl(url, {
      headers: {
        "User-Agent": this.config.userAgent,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "fr-BE,fr;q=0.9,nl-BE;q=0.8,nl;q=0.7,en;q=0.5",
        Referer: refererFor(url),
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "same-origin",
        "Upgrade-Insecure-Requests": "1",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(this.config.timeoutMs),
    });
    return {
      status: response.status,
      body: await response.text(),
      retryAfterMs: parseRetryAfter(response.headers.get("retry-after")),
    };
  }

  private async fetchWithRetries(url: string): Promise<string> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= this.config.maxRetries; attempt += 1) {
      await this.throttle();

      try {
        const result = await this.request(url);

        if (result.status >= 200 && result.status < 300) {
          this.consecutiveFailures = 0;
          return result.body;
        }

        if (result.status === 403) {
          this.enterCooldown(this.config.cooldownMs, "HTTP 403");
          throw this.statusError(url, result.status);
        }
        if (result.status === 429) {
          const retryAfterMs = result.retryAfterMs ?? this.config.cooldownMs;
          this.enterCooldown(Math.max(retryAfterMs, this.config.cooldownMs), "HTTP 429");
          throw this.statusError(url, result.status);
        }
        if (result.status >= 500 && attempt < this.config.maxRetries) {
          await sleep(result.retryAfterMs ?? 1_000 * 2 ** attempt);
          continue;
        }

        throw this.statusError(url, result.status);
      } catch (error) {
        if (error instanceof CashConvertersError) throw error;
        lastError = error;

        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        this.recordFailure(isTimeout ? "timeout" : "network error");

        if (isTimeout) {
          // Retrying a slow/tarpitted endpoint doubles the wait for the user.
          throw new CashConvertersError(
            "TIMEOUT",
            `Request to ${url} timed out after ${this.config.timeoutMs} ms.`,
            {
              hint: "The site may be slow, blocking or throttling this client. Wait before retrying.",
            },
          );
        }

        if (attempt >= this.config.maxRetries) {
          throw new CashConvertersError(
            isTimeout ? "TIMEOUT" : "NETWORK",
            isTimeout
              ? `Request to ${url} timed out after ${this.config.timeoutMs} ms.`
              : `Could not reach ${url}: ${error instanceof Error ? error.message : String(error)}`,
            {
              hint: isTimeout
                ? "The site may be blocking or throttling this client. Wait before retrying."
                : "Check your internet connection and retry.",
            },
          );
        }
        await sleep(1_000 * 2 ** attempt);
      }
    }

    throw new CashConvertersError(
      "NETWORK",
      `Could not reach ${url}: ${lastError instanceof Error ? lastError.message : String(lastError)}`,
    );
  }

  private assertNotCoolingDown(): void {
    const remaining = this.blockedUntil - Date.now();
    if (remaining <= 0) return;
    throw new CashConvertersError(
      "BLOCKED",
      `Pausing requests to cashconverters.be for ${Math.ceil(remaining / 1000)} more second(s) after ${this.lastFailureReason}.`,
      {
        hint: "This cooldown protects the site (and your IP) from rate limiting. Retry after the indicated delay.",
      },
    );
  }

  private enterCooldown(ms: number, reason: string): void {
    if (ms <= 0) return;
    this.blockedUntil = Math.max(this.blockedUntil, Date.now() + ms);
    this.lastFailureReason = reason;
    if (process.env.CC_DEBUG) {
      process.stderr.write(
        `cash-converters-mcp: cooldown ${Math.round(ms / 1000)}s (${reason})\n`,
      );
    }
  }

  private recordFailure(reason: string): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.config.failureThreshold) {
      this.enterCooldown(this.config.cooldownMs, reason);
    }
  }

  private statusError(url: string, status: number): CashConvertersError {
    if (status === 403) {
      return new CashConvertersError(
        "BLOCKED",
        `Cash Converters refused the request (HTTP 403) for ${url}.`,
        {
          status,
          hint: "The site's anti-bot filter blocked this client. Wait at least 10–15 minutes before retrying; do not retry in a loop.",
        },
      );
    }
    if (status === 404) {
      return new CashConvertersError("NOT_FOUND", `Page not found (HTTP 404): ${url}`, {
        status,
        hint: "Check the product id or URL.",
      });
    }
    if (status === 429) {
      return new CashConvertersError(
        "BLOCKED",
        `Cash Converters rate-limited this client (HTTP 429) for ${url}.`,
        {
          status,
          hint: "Wait several minutes before retrying. The server has paused outbound requests to protect your IP.",
        },
      );
    }
    return new CashConvertersError(
      "HTTP_ERROR",
      `Cash Converters returned HTTP ${status} for ${url}.`,
      { status },
    );
  }

  /** Serialize requests and keep at least `minIntervalMs` between them. */
  private throttle(): Promise<void> {
    const run = async () => {
      const wait = this.config.minIntervalMs - (Date.now() - this.lastRequestAt);
      if (wait > 0) await sleep(wait);
      this.lastRequestAt = Date.now();
    };
    const next = this.throttleQueue.then(run, run);
    this.throttleQueue = next.catch(() => undefined);
    return next;
  }

  private evictIfNeeded(): void {
    while (this.cache.size > this.config.cacheMaxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}

/**
 * Uses the system `curl` binary. The site's WAF tarpits Node's TLS fingerprint
 * (requests eventually succeed but take 20–40 s); curl gets a normal response
 * in a few seconds. Falls back to `HttpHtmlFetcher` when curl is unavailable.
 */
export class CurlHtmlFetcher extends HttpHtmlFetcher {
  protected override async request(url: string): Promise<TransportResult> {
    const args = [
      "-q", // ignore ~/.curlrc
      "-sS",
      "-L",
      "--compressed",
      "--connect-timeout",
      "8",
      "--max-time",
      String(Math.max(1, Math.ceil(this.config.timeoutMs / 1000))),
      "-A",
      this.config.userAgent,
      "-H",
      "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
      "-H",
      "Accept-Language: fr-BE,fr;q=0.9,nl-BE;q=0.8,nl;q=0.7,en;q=0.5",
      "-H",
      `Referer: ${refererFor(url)}`,
      "-H",
      "Sec-Fetch-Dest: document",
      "-H",
      "Sec-Fetch-Mode: navigate",
      "-H",
      "Sec-Fetch-Site: same-origin",
      "-H",
      "Upgrade-Insecure-Requests: 1",
      "-w",
      `${CURL_STATUS_MARKER}%{http_code}`,
      url,
    ];

    const { code, stdout, stderr } = await runCurl(args);
    if (code === 28 || /timed out/i.test(stderr)) {
      const error = new Error(`curl timed out after ${this.config.timeoutMs} ms`);
      error.name = "TimeoutError";
      throw error;
    }

    const markerIndex = stdout.lastIndexOf(CURL_STATUS_MARKER);
    if (markerIndex === -1) {
      throw new Error(`curl exited with code ${code}: ${stderr.trim() || "empty response"}`);
    }
    const status = Number.parseInt(stdout.slice(markerIndex + CURL_STATUS_MARKER.length).trim(), 10);
    if (!Number.isFinite(status) || status === 0) {
      throw new Error(`curl exited with code ${code}: ${stderr.trim() || "no HTTP status"}`);
    }

    return {
      status,
      body: stdout.slice(0, markerIndex),
      retryAfterMs: null,
    };
  }
}

interface CurlResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

function runCurl(args: string[]): Promise<CurlResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("curl", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > 20 * 1024 * 1024) child.kill();
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number.parseInt(value, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : null;
}

/** Navigate from the unfiltered page, like a browser following a facet link. */
function refererFor(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return "https://www.cashconverters.be/";
  }
}

export function createFetcher(config: Config): HtmlFetcher {
  const backend = (process.env.CC_HTTP_BACKEND ?? "auto").toLowerCase();
  if (backend === "fetch") return new HttpHtmlFetcher(config);
  if (backend === "curl" || (backend === "auto" && hasCurl())) {
    return new CurlHtmlFetcher(config);
  }
  return new HttpHtmlFetcher(config);
}

function hasCurl(): boolean {
  const result = spawnSync("curl", ["-q", "--version"], { stdio: "ignore" });
  return result.status === 0;
}

import { describe, expect, it, vi } from "vitest";
import type { Config } from "../src/config.js";
import { HttpHtmlFetcher } from "../src/http.js";

const CONFIG: Config = {
  defaultLang: "fr",
  timeoutMs: 2_000,
  minIntervalMs: 0,
  cacheTtlMs: 60_000,
  productCacheTtlMs: 60_000,
  facetsCacheTtlMs: 60_000,
  maxScanPages: 1,
  maxRetries: 0,
  cooldownMs: 60_000,
  failureThreshold: 1,
  userAgent: "test-agent",
  cacheMaxEntries: 10,
};

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: { "content-type": "text/html" } });
}

describe("HttpHtmlFetcher", () => {
  it("caches responses", async () => {
    const fetchImpl = vi.fn(async () => htmlResponse("<html>ok</html>"));
    const fetcher = new HttpHtmlFetcher(CONFIG, fetchImpl as unknown as typeof fetch);

    expect(await fetcher.get("https://example.com/a")).toBe("<html>ok</html>");
    expect(await fetcher.get("https://example.com/a")).toBe("<html>ok</html>");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("deduplicates concurrent requests for the same URL", async () => {
    let resolveResponse: ((response: Response) => void) | undefined;
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolvePromise) => {
          resolveResponse = resolvePromise;
        }),
    );
    const fetcher = new HttpHtmlFetcher(CONFIG, fetchImpl as unknown as typeof fetch);

    const first = fetcher.get("https://example.com/a");
    const second = fetcher.get("https://example.com/a");
    await vi.waitFor(() => expect(resolveResponse).toBeDefined());
    resolveResponse!(htmlResponse("<html>ok</html>"));
    expect(await Promise.all([first, second])).toEqual(["<html>ok</html>", "<html>ok</html>"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("skips the cache with ttl 0", async () => {
    const fetchImpl = vi.fn(async () => htmlResponse("<html>ok</html>"));
    const fetcher = new HttpHtmlFetcher(CONFIG, fetchImpl as unknown as typeof fetch);

    await fetcher.get("https://example.com/a", { ttlMs: 0 });
    await fetcher.get("https://example.com/a", { ttlMs: 0 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("maps 403 to BLOCKED", async () => {
    const fetchImpl = vi.fn(async () => htmlResponse("forbidden", 403));
    const fetcher = new HttpHtmlFetcher(CONFIG, fetchImpl as unknown as typeof fetch);
    await expect(fetcher.get("https://example.com/a")).rejects.toMatchObject({ code: "BLOCKED" });
  });

  it("maps 404 to NOT_FOUND", async () => {
    const fetchImpl = vi.fn(async () => htmlResponse("missing", 404));
    const fetcher = new HttpHtmlFetcher(CONFIG, fetchImpl as unknown as typeof fetch);
    await expect(fetcher.get("https://example.com/a")).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("maps 500 to HTTP_ERROR when retries are disabled", async () => {
    const fetchImpl = vi.fn(async () => htmlResponse("boom", 500));
    const fetcher = new HttpHtmlFetcher(CONFIG, fetchImpl as unknown as typeof fetch);
    await expect(fetcher.get("https://example.com/a")).rejects.toMatchObject({
      code: "HTTP_ERROR",
      status: 500,
    });
  });

  it("sends the configured user agent", async () => {
    const fetchImpl = vi.fn(async () => htmlResponse("<html>ok</html>"));
    const fetcher = new HttpHtmlFetcher(CONFIG, fetchImpl as unknown as typeof fetch);
    await fetcher.get("https://example.com/a");
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["User-Agent"]).toBe("test-agent");
  });

  it("enters a cooldown after a timeout and fails fast afterwards", async () => {
    const fetchImpl = vi.fn(async () => {
      const error = new Error("timed out");
      error.name = "TimeoutError";
      throw error;
    });
    const fetcher = new HttpHtmlFetcher(CONFIG, fetchImpl as unknown as typeof fetch);

    await expect(fetcher.get("https://example.com/a")).rejects.toMatchObject({ code: "TIMEOUT" });
    await expect(fetcher.get("https://example.com/b")).rejects.toMatchObject({ code: "BLOCKED" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("enters a cooldown after a 403", async () => {
    const fetchImpl = vi.fn(async () => htmlResponse("forbidden", 403));
    const fetcher = new HttpHtmlFetcher(CONFIG, fetchImpl as unknown as typeof fetch);

    await expect(fetcher.get("https://example.com/a")).rejects.toMatchObject({ code: "BLOCKED" });
    await expect(fetcher.get("https://example.com/b")).rejects.toMatchObject({ code: "BLOCKED" });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

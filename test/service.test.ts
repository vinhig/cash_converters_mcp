import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Config } from "../src/config.js";
import { CashConvertersError } from "../src/errors.js";
import type { FetchOptions, HtmlFetcher } from "../src/http.js";
import { CashConvertersSite } from "../src/service.js";

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

const CONFIG: Config = {
  defaultLang: "fr",
  timeoutMs: 1_000,
  minIntervalMs: 0,
  cacheTtlMs: 0,
  productCacheTtlMs: 0,
  facetsCacheTtlMs: 0,
  maxScanPages: 2,
  maxRetries: 0,
  cooldownMs: 60_000,
  failureThreshold: 2,
  userAgent: "test",
  cacheMaxEntries: 10,
};

class FixtureFetcher implements HtmlFetcher {
  readonly calls: string[] = [];

  async get(url: string, _options?: FetchOptions): Promise<string> {
    this.calls.push(url);
    if (!url.startsWith("https://")) {
      throw new CashConvertersError("INVALID_INPUT", `Relative URL passed to fetcher: ${url}`);
    }
    if (/^https:\/\/www\.cashconverters\.be\/fr\/$/.test(url)) return fixture("home-fr.html");
    if (/^https:\/\/www\.cashconverters\.be\/nl\/$/.test(url)) return fixture("home-nl.html");
    if (url.includes("/index.php?controller=product")) return fixture("product-fr-1312180.html");
    if (url.includes("/fr/gsm/1312180-")) return fixture("product-fr-1312180.html");
    if (url.includes("/nl/zoeken")) return fixture("search-nl-iphone.html");
    if (url.includes("/fr/recherche")) return fixture("search-fr-iphone.html");
    if (url.includes("/nl/2-home")) return fixture("store-nl-jet.html");
    if (url.includes("/fr/2-categories")) return fixture("store-fr-jet.html");
    if (url.includes("/fr/137-gsm")) return fixture("category-fr-gsm.html");
    if (url.includes("/nl/137-")) return fixture("category-fr-gsm.html");
    throw new CashConvertersError("NOT_FOUND", `No fixture for ${url}`);
  }

  clearCache(): void {}
}

function makeSite(): { site: CashConvertersSite; fetcher: FixtureFetcher } {
  const fetcher = new FixtureFetcher();
  return { site: new CashConvertersSite(fetcher, CONFIG), fetcher };
}

describe("search_products", () => {
  it("searches globally by text", async () => {
    const { site } = makeSite();
    const result = await site.search({ query: "iphone" });
    expect(result.total).toBe(1018);
    expect(result.approximate).toBe(false);
    expect(result.items).toHaveLength(21);
    expect(result.items[0]?.price).toBe(149.99);
    expect(result.appliedFilters.query).toBe("iphone");
  });

  it("browses a category with native price filter and sort", async () => {
    const { site, fetcher } = makeSite();
    const result = await site.search({
      category: "gsm",
      priceMax: 100,
      sort: "price_asc",
      limit: 5,
    });
    expect(result.total).toBeNull();
    expect(result.approximate).toBe(true);
    expect(result.scannedPages).toBe(1);
    expect(result.items).toHaveLength(5);
    expect(result.items.every((item) => item.price !== null && item.price <= 100)).toBe(true);
    expect(result.appliedFilters.categoryId).toBe(137);
    expect(result.hasMore).toBe(true);
    const requested = fetcher.calls.find((url) => url.includes("/fr/137-gsm"))!;
    expect(requested).toContain("q=Prix-");
    expect(requested).toContain("order=product.price.asc");
  });

  it("filters search results by category client-side", async () => {
    const { site } = makeSite();
    const result = await site.search({ query: "iphone", category: "gsm", limit: 5 });
    expect(result.approximate).toBe(true);
    expect(result.total).toBeNull();
    expect(result.scannedPages).toBe(1);
    expect(result.items).toHaveLength(5);
    expect(result.items.every((item) => item.url.includes("/fr/gsm/"))).toBe(true);
    expect(result.note).toMatch(/filtered by category/i);
  });

  it("browses a store through the all-products listing", async () => {
    const { site, fetcher } = makeSite();
    const result = await site.search({ store: "Jette" });
    expect(result.total).toBe(1434);
    expect(result.items).toHaveLength(21);
    expect(result.appliedFilters.store).toBe("Jette");
    const requested = fetcher.calls.find((url) => url.includes("/fr/2-categories"))!;
    expect(requested).toContain("Magasin-JETTE");
  });

  it("uses the search page when store and price are combined with a query", async () => {
    const { site, fetcher } = makeSite();
    const result = await site.search({ query: "iphone", store: "Jette", priceMax: 200, limit: 5 });
    const requested = fetcher.calls.find((url) => url.includes("/fr/recherche"))!;
    expect(requested).toContain("Prix-");
    expect(requested).not.toContain("Magasins-JETTE");
    expect(result.approximate).toBe(true);
    expect(result.note).toMatch(/Store filtering was applied client-side/i);
  });

  it("applies brand filters in a category", async () => {
    const { site, fetcher } = makeSite();
    const result = await site.search({ category: "gsm", brand: "apple", limit: 5 });
    expect(result.appliedFilters.brand).toBe("APPLE");
    expect(result.approximate).toBe(false);
    const requested = fetcher.calls.find((url) => url.includes("/fr/137-gsm?q="))!;
    expect(requested).toContain("Marque-APPLE");
  });

  it("supports the Dutch site", async () => {
    const { site, fetcher } = makeSite();
    const result = await site.search({ query: "iphone", lang: "nl", limit: 3 });
    expect(result.total).toBe(1018);
    expect(result.items).toHaveLength(3);
    expect(fetcher.calls.some((url) => url.includes("/nl/zoeken"))).toBe(true);
  });

  it("rejects unknown stores with a helpful error", async () => {
    const { site } = makeSite();
    await expect(site.search({ store: "Atlantis" })).rejects.toMatchObject({
      code: "INVALID_FILTER",
      message: expect.stringContaining("Atlantis"),
    });
  });

  it("rejects unknown brands with suggestions", async () => {
    const { site } = makeSite();
    await expect(site.search({ category: "gsm", brand: "SonyEricsson" })).rejects.toMatchObject({
      code: "INVALID_FILTER",
    });
  });

  it("requires at least one filter", async () => {
    const { site } = makeSite();
    await expect(site.search({})).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});

describe("get_product", () => {
  it("loads a product by id", async () => {
    const { site, fetcher } = makeSite();
    const product = await site.getProduct({ id: 1312180 });
    expect(product.id).toBe(1312180);
    expect(product.price).toBe(299.99);
    expect(product.store).toBe("COUILLET");
    expect(product.images).toHaveLength(1);
    expect(fetcher.calls[0]).toContain("id_product=1312180");
  });

  it("loads a product by URL and infers the language", async () => {
    const { site } = makeSite();
    const product = await site.getProduct({
      url: "https://www.cashconverters.be/fr/gsm/1312180-gsm-apple-iphone-16-128gb-88-avec-boite.html",
    });
    expect(product.id).toBe(1312180);
  });

  it("rejects URLs from other hosts", async () => {
    const { site } = makeSite();
    await expect(site.getProduct({ url: "https://example.com/fr/x" })).rejects.toMatchObject({
      code: "INVALID_INPUT",
    });
  });

  it("rejects a missing id and url", async () => {
    const { site } = makeSite();
    await expect(site.getProduct({})).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});

describe("find_deals", () => {
  it("returns the cheapest items in a category under a price cap", async () => {
    const { site } = makeSite();
    const deals = await site.findDeals({ category: "gsm", maxPrice: 100, limit: 5 });
    expect(deals.approximate).toBe(true);
    expect(deals.items).toHaveLength(5);
    expect(deals.items.every((item) => item.price !== null && item.price <= 100)).toBe(true);
    expect(deals.appliedFilters.maxPrice).toBe(100);
    const prices = deals.items.map((item) => item.price!);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
  });

  it("scans listing pages for keyword deals", async () => {
    const { site } = makeSite();
    const deals = await site.findDeals({ query: "iphone", category: "gsm", limit: 3 });
    expect(deals.approximate).toBe(true);
    expect(deals.scannedPages).toBeGreaterThanOrEqual(1);
    expect(deals.items.length).toBeGreaterThan(0);
    expect(deals.items.every((item) => item.url.includes("/fr/gsm/"))).toBe(true);
  });

  it("requires a query or category", async () => {
    const { site } = makeSite();
    await expect(site.findDeals({})).rejects.toMatchObject({ code: "INVALID_INPUT" });
  });
});

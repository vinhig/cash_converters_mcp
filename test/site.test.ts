import { describe, expect, it } from "vitest";
import {
  buildFacetQuery,
  buildUrl,
  descendantSlugs,
  matchBrand,
  matchStore,
  resolveCategory,
  resolveLang,
} from "../src/site.js";
import { FALLBACK_STORES } from "../src/stores.js";

describe("category resolution", () => {
  it("accepts ids, slugs and names in both languages", () => {
    expect(resolveCategory("gsm", "fr").id).toBe(137);
    expect(resolveCategory("137", "fr").id).toBe(137);
    expect(resolveCategory("137-gsm", "fr").id).toBe(137);
    expect(resolveCategory("ordinateurs portables", "fr").id).toBe(135);
    expect(resolveCategory("mobiele telefoons", "nl").id).toBe(137);
    expect(resolveCategory(135, "nl").id).toBe(135);
  });

  it("reports ambiguous categories with hints", () => {
    expect(() => resolveCategory("console", "fr")).toThrowError(/ambiguous|several/i);
  });

  it("includes descendants when filtering by a parent category", () => {
    const informatique = resolveCategory("informatique", "fr");
    const slugs = descendantSlugs(informatique, "fr");
    expect(slugs.has("informatique")).toBe(true);
    expect(slugs.has("ordinateurs portables")).toBe(true);
    expect(slugs.has("imprimantes")).toBe(true);
    expect(slugs.has("gsm")).toBe(false);
  });
});

describe("facet query builder", () => {
  it("builds the store facet for search and listing contexts", () => {
    expect(buildFacetQuery({ store: "JETTE" }, "fr", "search")).toBe("Magasins-JETTE");
    expect(buildFacetQuery({ store: "JETTE" }, "fr", "listing")).toBe("Magasin-JETTE");
    expect(buildFacetQuery({ store: "JETTE" }, "nl", "search")).toBe("Winkels-JETTE");
    expect(buildFacetQuery({ store: "JETTE" }, "nl", "listing")).toBe("Winkel-JETTE");
  });

  it("joins multiple facets with a slash", () => {
    expect(
      buildFacetQuery({ store: "JETTE", brand: "APPLE", priceMin: 10, priceMax: 200 }, "fr", "listing"),
    ).toBe("Magasin-JETTE/Marque-APPLE/Prix-€-10-200");
  });
});

describe("URL builder", () => {
  it("builds a search URL with filters, sort and page", () => {
    const url = buildUrl({
      lang: "fr",
      query: "iphone",
      facets: { store: "JETTE", priceMax: 200 },
      sort: "price_asc",
      page: 2,
    });
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/fr/recherche");
    expect(parsed.searchParams.get("s")).toBe("iphone");
    expect(parsed.searchParams.get("q")).toBe("Magasins-JETTE/Prix-€-0-200");
    expect(parsed.searchParams.get("order")).toBe("product.price.asc");
    expect(parsed.searchParams.get("page")).toBe("2");
  });

  it("builds a category URL in the requested language", () => {
    const url = buildUrl({
      lang: "nl",
      category: resolveCategory("gsm", "nl"),
      facets: { brand: "APPLE" },
    });
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/nl/137-mobiele-telefoons");
    expect(parsed.searchParams.get("q")).toBe("Merken-APPLE");
  });

  it("uses the all-products listing for store-only searches", () => {
    const url = buildUrl({ lang: "fr", storeOnly: true, facets: { store: "JETTE" } });
    const parsed = new URL(url);
    expect(parsed.pathname).toBe("/fr/2-categories");
    expect(parsed.searchParams.get("q")).toBe("Magasin-JETTE");
  });
});

describe("store and brand matching", () => {
  it("matches store names despite case, accents and escaping", () => {
    expect(matchStore("jette", FALLBACK_STORES)?.value).toBe("JETTE");
    expect(matchStore("Saint-Gilles", FALLBACK_STORES)?.value).toBe("SAINT\\-GILLES");
    expect(matchStore("Braine l'Alleud", FALLBACK_STORES)?.value).toBe("BRAINE l'ALLEUD");
    expect(matchStore("Liège centre", FALLBACK_STORES)?.value).toBe("LIEGE CENTRE");
    expect(matchStore("Atlantis", FALLBACK_STORES)).toBeNull();
  });

  it("matches brand facet values", () => {
    const options = [
      { label: "APPLE", value: "APPLE" },
      { label: "iphone", value: "iphone " },
      { label: "SAMSUNG", value: "SAMSUNG" },
    ];
    expect(matchBrand("apple", options)).toBe("APPLE");
    expect(matchBrand("iPhone", options)).toBe("iphone ");
    expect(matchBrand("Sony", options)).toBeNull();
  });
});

describe("language resolution", () => {
  it("defaults to French", () => {
    expect(resolveLang(undefined, "fr")).toBe("fr");
    expect(resolveLang("nl", "fr")).toBe("nl");
    expect(resolveLang("de" as never, "fr")).toBe("fr");
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseListing } from "../src/parsers/listing.js";
import { parseProductPage } from "../src/parsers/product.js";
import { parseFacetOptions, parseBrandOptions, parsePriceFacet } from "../src/parsers/facets.js";
import { parsePrice, matchesQuery } from "../src/utils.js";

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

describe("parsePrice", () => {
  it("parses Belgian price formats", () => {
    expect(parsePrice("149,99 €")).toBe(149.99);
    expect(parsePrice("1 800,00 €")).toBe(1800);
    expect(parsePrice("1.234,56 €")).toBe(1234.56);
    expect(parsePrice("299.99")).toBe(299.99);
    expect(parsePrice("4,99")).toBe(4.99);
    expect(parsePrice("")).toBeNull();
  });
});

describe("matchesQuery", () => {
  it("requires all tokens and ignores accents", () => {
    expect(matchesQuery("Téléphone Apple iPhone 13", "iphone")).toBe(true);
    expect(matchesQuery("Téléphone Apple iPhone 13", "apple 13")).toBe(true);
    expect(matchesQuery("Téléphone Apple iPhone 13", "telephone")).toBe(true);
    expect(matchesQuery("Téléphone Apple iPhone 13", "samsung")).toBe(false);
  });
});

describe("listing parser", () => {
  it("parses a search page", () => {
    const page = parseListing(fixture("search-fr-iphone.html"));
    expect(page.total).toBe(1018);
    expect(page.items).toHaveLength(21);
    expect(page.inconsistent).toBe(false);

    const first = page.items[0]!;
    expect(first.id).toBe(1297245);
    expect(first.name).toContain("iphone");
    expect(first.price).toBe(149.99);
    expect(first.priceFormatted).toBe("149,99 €");
    expect(first.store).toBe("LIEGE CENTRE");
    expect(first.url).toMatch(/^https:\/\/www\.cashconverters\.be\/fr\/gsm\//);
    expect(first.image).toMatch(/^https:\/\/www\.cashconverters\.be\//);
  });

  it("parses a price-filtered category page", () => {
    const page = parseListing(fixture("category-fr-gsm.html"));
    expect(page.total).toBe(735);
    expect(page.items).toHaveLength(21);
    expect(page.items.every((item) => item.price !== null && item.price <= 100)).toBe(true);
    const prices = page.items.map((item) => item.price!);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
  });

  it("detects the site's empty-result quirk", () => {
    const html = `
      <div id="js-product-list-top"><div class="total-products"><p>Il y a 1 produit.</p></div></div>
      <section id="products"></section>`;
    const page = parseListing(html);
    expect(page.total).toBe(1);
    expect(page.items).toHaveLength(0);
    expect(page.inconsistent).toBe(true);
  });
});

describe("product parser", () => {
  it("extracts the full product JSON", () => {
    const product = parseProductPage(
      fixture("product-fr-1312180.html"),
      "https://www.cashconverters.be/fr/gsm/1312180-x.html",
    );
    expect(product.id).toBe(1312180);
    expect(product.name).toContain("iphone 16");
    expect(product.price).toBe(299.99);
    expect(product.currency).toBe("EUR");
    expect(product.store).toBe("COUILLET");
    expect(product.reference).toBe("008611270085");
    expect(product.category).toBe("gsm");
    expect(product.brand).toContain("Apple");
    expect(product.model).toBe("avec boite");
    expect(product.availability.inStock).toBe(true);
    expect(product.availability.quantity).toBe(1);
    expect(product.images).toHaveLength(1);
    expect(product.images[0]?.large).toMatch(/large_default/);
    expect(product.similar.length).toBeGreaterThan(0);
    expect(product.conditionNotes).toContain("Ecran defectueux");
  });
});

describe("facet parser", () => {
  it("extracts all stores from the home page footer", () => {
    const stores = parseFacetOptions(fixture("home-fr.html"), ["Magasin", "Magasins"]);
    expect(stores).toHaveLength(38);
    expect(stores[0]).toMatchObject({ value: "ANTWERPEN", label: "Anvers" });
    expect(stores.some((store) => store.value === "JETTE")).toBe(true);
    expect(stores.some((store) => store.value === "SAINT\\-GILLES")).toBe(true);
  });

  it("extracts brand facets with counts", () => {
    const brands = parseBrandOptions(fixture("category-fr-gsm.html"), "Marque");
    expect(brands.length).toBeGreaterThan(5);
    expect(brands.some((brand) => brand.value === "APPLE")).toBe(true);
  });

  it("reads the price slider bounds", () => {
    const bounds = parsePriceFacet(fixture("category-fr-gsm.html"));
    expect(bounds).not.toBeNull();
    expect(bounds!.min).toBeGreaterThanOrEqual(0);
    expect(bounds!.max).toBeGreaterThan(bounds!.min!);
  });
});

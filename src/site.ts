import { CATEGORIES, type CategoryNode } from "./catalog.js";
import { CashConvertersError } from "./errors.js";
import { normalize } from "./utils.js";
import type { Lang, SortOrder, StoreInfo } from "./types.js";

export const ORIGIN = "https://www.cashconverters.be";

export interface LanguagePaths {
  /** Global search page. */
  search: string;
  /** Category page listing every product (used for store-wide browsing). */
  storeListing: string;
  /** Store facet key on category/store-listing pages (singular). */
  storeFacet: string;
  /** Store facet key on the global search page (plural). */
  searchStoreFacet: string;
  brandFacet: string;
  priceFacet: string;
}

export const LANGUAGE_PATHS: Record<Lang, LanguagePaths> = {
  fr: {
    search: "/fr/recherche",
    storeListing: "/fr/2-categories",
    storeFacet: "Magasin",
    searchStoreFacet: "Magasins",
    brandFacet: "Marque",
    priceFacet: "Prix",
  },
  nl: {
    search: "/nl/zoeken",
    storeListing: "/nl/2-home",
    storeFacet: "Winkel",
    searchStoreFacet: "Winkels",
    brandFacet: "Merken",
    priceFacet: "Prijs",
  },
};

const SORT_PARAM: Record<SortOrder, string | null> = {
  relevance: null,
  price_asc: "product.price.asc",
  price_desc: "product.price.desc",
  name_asc: "product.name.asc",
  name_desc: "product.name.desc",
};

export function resolveLang(lang: Lang | undefined, fallback: Lang = "fr"): Lang {
  return lang === "nl" || lang === "fr" ? lang : fallback;
}

const BY_ID = new Map<number, CategoryNode>(CATEGORIES.map((c) => [c.id, c]));
const CHILDREN = new Map<number, CategoryNode[]>();
for (const category of CATEGORIES) {
  if (category.parentId === null) continue;
  const siblings = CHILDREN.get(category.parentId) ?? [];
  siblings.push(category);
  CHILDREN.set(category.parentId, siblings);
}

export function getCategoryById(id: number): CategoryNode | undefined {
  return BY_ID.get(id);
}

export function rootCategories(): CategoryNode[] {
  return CATEGORIES.filter((c) => c.parentId === null);
}

/**
 * Resolve a category from an id, a slug (`gsm`, `137-gsm`) or a FR/NL name.
 * Throws INVALID_FILTER with suggestions when ambiguous or unknown.
 */
export function resolveCategory(input: string | number, lang: Lang): CategoryNode {
  const raw = String(input).trim();
  if (raw === "") {
    throw new CashConvertersError("INVALID_INPUT", "Category cannot be empty.");
  }

  if (/^\d+$/.test(raw)) {
    const byId = BY_ID.get(Number(raw));
    if (byId) return byId;
    throw unknownCategory(raw, lang);
  }

  const underscored = raw.replace(/^\d+-/, "");
  const normalizedInput = normalize(underscored);
  const normalizedFull = normalize(raw);

  const matches = CATEGORIES.filter((category) => {
    const names = [category.name.fr, category.name.nl].map(normalize);
    const slugs = [category.slug.fr, category.slug.nl].map(normalize);
    return (
      slugs.includes(normalizedInput) ||
      names.includes(normalizedInput) ||
      slugs.includes(normalizedFull) ||
      names.includes(normalizedFull)
    );
  });

  if (matches.length === 1 && matches[0]) return matches[0];
  if (matches.length > 1) {
    throw new CashConvertersError(
      "INVALID_FILTER",
      `Category "${raw}" is ambiguous. Candidates: ${matches
        .slice(0, 8)
        .map((c) => `${c.name[lang]} (${c.id})`)
        .join(", ")}`,
      { hint: "Pass the numeric category id to disambiguate." },
    );
  }

  // Partial match, e.g. "console" or "telephonie".
  const partial = CATEGORIES.filter((category) => {
    const haystack = `${category.name.fr} ${category.name.nl} ${category.slug.fr} ${category.slug.nl}`;
    return normalize(haystack).includes(normalizedInput);
  });
  if (partial.length === 1 && partial[0]) return partial[0];
  if (partial.length > 1) {
    throw new CashConvertersError(
      "INVALID_FILTER",
      `Category "${raw}" matches several categories: ${partial
        .slice(0, 8)
        .map((c) => `${c.name[lang]} (${c.id})`)
        .join(", ")}`,
      { hint: "Pass the numeric category id to disambiguate." },
    );
  }

  throw unknownCategory(raw, lang);
}

function unknownCategory(raw: string, lang: Lang): CashConvertersError {
  const sample = rootCategories()
    .map((c) => `${c.name[lang]} (${c.id})`)
    .join(", ");
  return new CashConvertersError("INVALID_FILTER", `Unknown category "${raw}".`, {
    hint: `Try one of: ${sample}. Run scripts/generate-catalog.ts to refresh the catalog.`,
  });
}

export function categoryPath(category: CategoryNode, lang: Lang): string {
  return `/${lang}/${category.id}-${category.slug[lang]}`;
}

export function descendantSlugs(category: CategoryNode, lang: Lang): Set<string> {
  const slugs = new Set<string>([normalize(category.slug[lang])]);
  const queue = [...(CHILDREN.get(category.id) ?? [])];
  while (queue.length > 0) {
    const node = queue.shift();
    if (!node) continue;
    slugs.add(normalize(node.slug[lang]));
    queue.push(...(CHILDREN.get(node.id) ?? []));
  }
  return slugs;
}

export function searchPath(lang: Lang): string {
  return LANGUAGE_PATHS[lang].search;
}

export function storeListingPath(lang: Lang): string {
  return LANGUAGE_PATHS[lang].storeListing;
}

export function productByIdUrl(lang: Lang, id: number | string): string {
  return `${ORIGIN}/${lang}/index.php?controller=product&id_product=${encodeURIComponent(String(id))}`;
}

export interface FacetInput {
  store?: string;
  brand?: string;
  priceMin?: number;
  priceMax?: number;
}

/**
 * Build the PrestaShop `q` facet string. Multiple facets are separated by `/`.
 * Store and brand values are passed as-is; the URL builder encodes them.
 */
export function buildFacetQuery(
  facets: FacetInput,
  lang: Lang,
  context: "search" | "listing",
): string | undefined {
  const paths = LANGUAGE_PATHS[lang];
  const parts: string[] = [];

  if (facets.store) {
    const key = context === "search" ? paths.searchStoreFacet : paths.storeFacet;
    parts.push(`${key}-${facets.store}`);
  }
  if (facets.brand) {
    parts.push(`${paths.brandFacet}-${facets.brand}`);
  }
  if (facets.priceMin !== undefined || facets.priceMax !== undefined) {
    const min = Math.max(0, Math.floor(facets.priceMin ?? 0));
    const max = Math.max(min, Math.ceil(facets.priceMax ?? 999_999));
    parts.push(`${paths.priceFacet}-€-${min}-${max}`);
  }

  return parts.length > 0 ? parts.join("/") : undefined;
}

export interface UrlOptions {
  lang: Lang;
  query?: string;
  category?: CategoryNode;
  storeOnly?: boolean;
  facets?: FacetInput;
  sort?: SortOrder;
  page?: number;
}

export function buildUrl(options: UrlOptions): string {
  const { lang } = options;
  const isSearch = !options.category && !options.storeOnly;
  const path = isSearch
    ? searchPath(lang)
    : options.category
      ? categoryPath(options.category, lang)
      : storeListingPath(lang);

  const url = new URL(path, ORIGIN);
  if (options.query) url.searchParams.set("s", options.query);

  const facetQuery = buildFacetQuery(options.facets ?? {}, lang, isSearch ? "search" : "listing");
  if (facetQuery) url.searchParams.set("q", facetQuery);

  const order = SORT_PARAM[options.sort ?? "relevance"];
  if (order) url.searchParams.set("order", order);
  if (options.page && options.page > 1) url.searchParams.set("page", String(options.page));

  return url.toString();
}

export function matchStore(input: string, stores: StoreInfo[]): StoreInfo | null {
  const needle = normalize(input.replace(/\\/g, ""));
  if (!needle) return null;
  const exact = stores.find(
    (store) =>
      normalize(store.value.replace(/\\/g, "")) === needle ||
      normalize(store.label) === needle ||
      normalize(store.slug) === needle,
  );
  if (exact) return exact;
  const partial = stores.filter((store) =>
    normalize(`${store.value} ${store.label} ${store.slug}`.replace(/\\/g, "")).includes(needle),
  );
  return partial.length === 1 ? (partial[0] ?? null) : null;
}

export function matchBrand(input: string, options: Array<{ label: string; value: string }>): string | null {
  const needle = normalize(input);
  const exact = options.find(
    (option) => normalize(option.value) === needle || normalize(option.label) === needle,
  );
  if (exact) return exact.value;
  const partial = options.filter((option) =>
    normalize(`${option.value} ${option.label}`).includes(needle),
  );
  return partial.length === 1 ? (partial[0]?.value ?? null) : null;
}

export function suggestBrands(input: string, options: Array<{ label: string; value: string }>): string[] {
  const needle = normalize(input);
  return options
    .filter((option) => normalize(`${option.value} ${option.label}`).includes(needle))
    .slice(0, 10)
    .map((option) => option.value);
}

import type { Config } from "./config.js";
import { CashConvertersError } from "./errors.js";
import type { HtmlFetcher } from "./http.js";
import { parseBrandOptions, parseFacetOptions, type FacetOption } from "./parsers/facets.js";
import { parseListing } from "./parsers/listing.js";
import { parseProductPage } from "./parsers/product.js";
import {
  buildUrl,
  categoryPath,
  descendantSlugs,
  matchBrand,
  matchStore,
  ORIGIN,
  productByIdUrl,
  resolveCategory,
  resolveLang,
  storeListingPath,
  suggestBrands,
} from "./site.js";
import { FALLBACK_STORES } from "./stores.js";
import type {
  DealResult,
  Lang,
  ListingItem,
  ListingPage,
  ProductDetail,
  SearchFilters,
  SearchResult,
  SortOrder,
  StoreInfo,
} from "./types.js";
import { cleanText, matchesQuery, normalize, uniqueBy } from "./utils.js";

const PAGE_SIZE = 21;
const MAX_LIMIT = 42;

interface ResolvedFilters {
  lang: Lang;
  query: string | null;
  category: ReturnType<typeof resolveCategory> | null;
  store: StoreInfo | null;
  brand: string | null;
  priceMin: number | null;
  priceMax: number | null;
  sort: SortOrder;
  page: number;
  limit: number;
}

interface PageScan {
  items: ListingItem[];
  total: number | null;
  scannedPages: number;
  hasMore: boolean;
  inconsistent: boolean;
}

export class CashConvertersSite {
  private readonly fetcher: HtmlFetcher;
  private readonly config: Config;
  private readonly storesCache = new Map<Lang, { expiresAt: number; stores: StoreInfo[] }>();
  private readonly brandCache = new Map<string, { expiresAt: number; options: FacetOption[] }>();

  constructor(fetcher: HtmlFetcher, config: Config) {
    this.fetcher = fetcher;
    this.config = config;
  }

  async search(input: SearchFilters): Promise<SearchResult> {
    const filters = await this.resolveFilters(input);
    if (!filters.query && !filters.category && !filters.store && !filters.brand && filters.priceMin === null && filters.priceMax === null) {
      throw new CashConvertersError(
        "INVALID_INPUT",
        "Nothing to search for. Provide at least one of query, category, store, brand, priceMin or priceMax.",
        { hint: 'Example: {"query": "iphone", "priceMax": 200}' },
      );
    }

    const useListing = this.shouldUseListing(filters);
    const page = filters.page;
    const queryFilter =
      useListing && filters.query
        ? (item: ListingItem) => matchesQuery(item.name, filters.query ?? "")
        : undefined;
    const categoryFilter =
      !useListing && filters.category
        ? this.categoryPredicate(filters.category, filters.lang)
        : undefined;
    const priceFilter = this.pricePredicate(filters);
    const storeFilter =
      !useListing && filters.store && this.hasPriceFilter(filters)
        ? this.storePredicate(filters.store)
        : undefined;
    const predicate = combinePredicates([queryFilter, categoryFilter, priceFilter, storeFilter]);

    if (useListing) {
      const urlForPage = (pageNumber: number) => this.listingUrl(filters, pageNumber);
      if (predicate) {
        const scan = await this.scanPages(urlForPage, page, filters.limit, predicate);
        return this.filteredResult(filters, scan, useListing);
      }
      const listing = await this.fetchListingPage(urlForPage(page));
      const items = listing.items.slice(0, filters.limit);
      return {
        total: listing.total,
        approximate: false,
        page,
        pageSize: items.length,
        hasMore: this.hasMore(page, listing, items.length),
        appliedFilters: this.appliedFilters(filters),
        items,
        ...(listing.inconsistent ? { note: this.inconsistentNote(listing) } : {}),
      };
    }

    // Search context: global search, optionally filtered by category slug.
    if (predicate) {
      const urlForPage = (pageNumber: number) => this.searchUrl(filters, pageNumber);
      const scan = await this.scanPages(urlForPage, page, filters.limit, predicate);
      return this.filteredResult(filters, scan, false);
    }

    const listing = await this.fetchListingPage(this.searchUrl(filters, page));
    const items = listing.items.slice(0, filters.limit);
    return {
      total: listing.total,
      approximate: false,
      page,
      pageSize: items.length,
      hasMore: this.hasMore(page, listing, items.length),
      appliedFilters: this.appliedFilters(filters),
      items,
      ...(listing.inconsistent ? { note: this.inconsistentNote(listing) } : {}),
    };
  }

  async getProduct(input: { id?: string | number; url?: string; lang?: Lang }): Promise<ProductDetail> {
    const { url, lang } = this.productUrl(input);
    const html = await this.fetcher.get(url, { ttlMs: this.config.productCacheTtlMs });
    try {
      return parseProductPage(html, url);
    } catch (error) {
      throw new CashConvertersError(
        "PARSE_ERROR",
        `Could not parse the product page at ${url}: ${error instanceof Error ? error.message : String(error)}`,
        { hint: "The site layout may have changed. Please report this." },
      );
    }
  }

  async findDeals(input: {
    query?: string;
    category?: string | number;
    store?: string;
    brand?: string;
    maxPrice?: number;
    limit?: number;
    lang?: Lang;
  }): Promise<DealResult> {
    const limit = clampInt(input.limit ?? 5, 1, 50);
    const filters = await this.resolveFilters({
      query: input.query,
      category: input.category,
      store: input.store,
      brand: input.brand,
      priceMax: input.maxPrice,
      sort: "price_asc",
      limit,
      lang: input.lang,
    });

    if (!filters.query && !filters.category && !filters.store && !filters.brand && filters.priceMax === null) {
      throw new CashConvertersError(
        "INVALID_INPUT",
        "find_deals needs a scope: query, category, store, brand or maxPrice.",
        { hint: 'Example: {"query": "iphone", "maxPrice": 300}' },
      );
    }

    const useListing = this.shouldUseListing(filters);
    const queryFilter =
      useListing && filters.query
        ? (item: ListingItem) => matchesQuery(item.name, filters.query ?? "")
        : undefined;
    const categoryFilter =
      !useListing && filters.category
        ? this.categoryPredicate(filters.category, filters.lang)
        : undefined;
    const priceFilter = this.pricePredicate(filters);
    const storeFilter =
      !useListing && filters.store && this.hasPriceFilter(filters)
        ? this.storePredicate(filters.store)
        : undefined;
    const predicate = combinePredicates([queryFilter, categoryFilter, priceFilter, storeFilter]);
    const urlForPage = (pageNumber: number) =>
      useListing ? this.listingUrl(filters, pageNumber) : this.searchUrl(filters, pageNumber);

    const scan = await this.scanPages(urlForPage, 1, limit, predicate);
    const items = uniqueBy(scan.items, (item) => item.id).slice(0, limit);
    const capped = scan.scannedPages >= this.config.maxScanPages && scan.hasMore;
    const approximate = Boolean(predicate) || capped;
    const notes: string[] = [];
    if (queryFilter) {
      notes.push(
        `The site has no category-scoped text search, so results are the cheapest keyword matches among the first ${scan.scannedPages} scanned page(s).`,
      );
    }
    if (categoryFilter) {
      notes.push(
        `The site cannot combine a text search with a category, so results were filtered by category after searching (first ${scan.scannedPages} page(s)).`,
      );
    }
    if (priceFilter) {
      notes.push(
        "Prices were checked against the displayed price; the site's price facet uses the regular price, so some items are filtered out.",
      );
    }
    if (storeFilter) {
      notes.push(
        "Store filtering was applied client-side because the search page cannot combine store and price facets.",
      );
    }
    if (capped) {
      notes.push(
        `Stopped after ${scan.scannedPages} page(s) (CC_MAX_SCAN_PAGES); more results may exist.`,
      );
    }
    if (scan.inconsistent) notes.push(this.inconsistentNote(scan));

    return {
      approximate,
      scannedPages: scan.scannedPages,
      items,
      appliedFilters: {
        ...this.appliedFilters(filters),
        maxPrice: filters.priceMax,
      },
      ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
    };
  }

  // --- internals -----------------------------------------------------------

  private async resolveFilters(input: SearchFilters): Promise<ResolvedFilters> {
    const lang = resolveLang(input.lang, this.config.defaultLang);
    const query = cleanText(input.query) || null;
    const category = input.category !== undefined ? resolveCategory(input.category, lang) : null;
    const store = input.store ? await this.resolveStore(input.store, lang) : null;
    const brand = input.brand
      ? await this.resolveBrand(input.brand, lang, category)
      : null;

    const priceMin = input.priceMin !== undefined ? validatePrice(input.priceMin, "priceMin") : null;
    const priceMax = input.priceMax !== undefined ? validatePrice(input.priceMax, "priceMax") : null;
    if (priceMin !== null && priceMax !== null && priceMin > priceMax) {
      throw new CashConvertersError(
        "INVALID_INPUT",
        `priceMin (${priceMin}) is greater than priceMax (${priceMax}).`,
      );
    }

    const sort = input.sort ?? "relevance";
    if (!isSortOrder(sort)) {
      throw new CashConvertersError(
        "INVALID_INPUT",
        `Unknown sort "${String(sort)}". Use relevance, price_asc, price_desc, name_asc or name_desc.`,
      );
    }

    return {
      lang,
      query,
      category,
      store,
      brand,
      priceMin,
      priceMax,
      sort,
      page: clampInt(input.page ?? 1, 1, 10_000),
      limit: clampInt(input.limit ?? PAGE_SIZE, 1, MAX_LIMIT),
    };
  }

  private shouldUseListing(filters: ResolvedFilters): boolean {
    if (!filters.query) return true;
    // The search page has no brand facet; everything else can be combined on
    // the search results (one native facet + client-side filtering).
    return Boolean(filters.brand);
  }

  private searchUrl(filters: ResolvedFilters, page: number): string {
    const hasPrice = filters.priceMin !== null || filters.priceMax !== null;
    return buildUrl({
      lang: filters.lang,
      query: filters.query ?? undefined,
      facets: {
        // The search page renders nothing when store and price facets are
        // combined. Prefer the price facet and filter the store client-side.
        store: hasPrice ? undefined : filters.store?.value,
        priceMin: filters.priceMin ?? undefined,
        priceMax: filters.priceMax ?? undefined,
      },
      sort: filters.sort,
      page,
    });
  }

  private listingUrl(filters: ResolvedFilters, page: number): string {
    return buildUrl({
      lang: filters.lang,
      category: filters.category ?? undefined,
      storeOnly: filters.category === null,
      facets: {
        store: filters.store?.value,
        brand: filters.brand ?? undefined,
        priceMin: filters.priceMin ?? undefined,
        priceMax: filters.priceMax ?? undefined,
      },
      sort: filters.sort,
      page,
    });
  }

  private categoryPredicate(
    category: NonNullable<ResolvedFilters["category"]>,
    lang: Lang,
  ): (item: ListingItem) => boolean {
    const slugs = descendantSlugs(category, lang);
    return (item) => {
      const slug = productCategorySlug(item.url);
      return slug !== null && slugs.has(normalize(slug));
    };
  }

  /**
   * The site's price facet filters on the regular (pre-discount) price, so a
   * discounted item can fall below `priceMin`. Re-check the displayed price.
   */
  private pricePredicate(filters: ResolvedFilters): ((item: ListingItem) => boolean) | undefined {
    if (filters.priceMin === null && filters.priceMax === null) return undefined;
    return (item) => {
      if (item.price === null) return false;
      if (filters.priceMin !== null && item.price < filters.priceMin) return false;
      if (filters.priceMax !== null && item.price > filters.priceMax) return false;
      return true;
    };
  }

  private hasPriceFilter(filters: ResolvedFilters): boolean {
    return filters.priceMin !== null || filters.priceMax !== null;
  }

  private storePredicate(store: StoreInfo): (item: ListingItem) => boolean {
    const wanted = new Set([
      normalize(store.value.replace(/\\/g, "")),
      normalize(store.label),
      normalize(store.slug),
    ]);
    return (item) => {
      if (!item.store) return false;
      return wanted.has(normalize(item.store.replace(/\\/g, "")));
    };
  }

  private async scanPages(
    urlForPage: (page: number) => string,
    startPage: number,
    limit: number,
    predicate?: (item: ListingItem) => boolean,
  ): Promise<PageScan> {
    const items: ListingItem[] = [];
    const seen = new Set<number>();
    let total: number | null = null;
    let scannedPages = 0;
    let inconsistent = false;
    let lastPageFull = false;
    let stoppedByLimit = false;

    for (let offset = 0; offset < this.config.maxScanPages; offset += 1) {
      const pageNumber = startPage + offset;
      const listing = await this.fetchListingPage(urlForPage(pageNumber));
      scannedPages += 1;
      if (listing.total !== null) total = listing.total;
      if (listing.inconsistent) inconsistent = true;

      const accepted = predicate ? listing.items.filter(predicate) : listing.items;
      for (const item of accepted) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        items.push(item);
      }
      lastPageFull = listing.items.length >= PAGE_SIZE;

      if (items.length >= limit) {
        stoppedByLimit = true;
        break;
      }
      if (listing.items.length === 0 || !lastPageFull) break;
    }

    const scannedThrough = (startPage + scannedPages - 1) * PAGE_SIZE;
    const hasMore =
      stoppedByLimit && (total === null || scannedThrough < total);
    return {
      items: items.slice(0, limit),
      total,
      scannedPages,
      hasMore,
      inconsistent: inconsistent && items.length === 0,
    };
  }

  private filteredResult(filters: ResolvedFilters, scan: PageScan, usedListing: boolean): SearchResult {
    const notes: string[] = [];
    if (filters.query && filters.category && !usedListing) {
      notes.push(
        "The site cannot combine a text search with a category, so results were filtered by category after searching.",
      );
    }
    if (usedListing && filters.query) {
      notes.push("Keyword filtering was applied to the listing results.");
    }
    if (filters.priceMin !== null || filters.priceMax !== null) {
      notes.push(
        "Prices were checked against the displayed price; the site's price facet uses the regular price, so some items are filtered out.",
      );
    }
    if (!usedListing && filters.store && this.hasPriceFilter(filters)) {
      notes.push(
        "Store filtering was applied client-side because the search page cannot combine store and price facets.",
      );
    }
    if (scan.scannedPages >= this.config.maxScanPages) {
      notes.push(
        `Scanned the first ${scan.scannedPages} page(s); more results may exist. Raise CC_MAX_SCAN_PAGES for a deeper scan.`,
      );
    }
    if (scan.inconsistent) notes.push(this.inconsistentNote(scan));

    return {
      total: null,
      approximate: true,
      scannedPages: scan.scannedPages,
      page: filters.page,
      pageSize: scan.items.length,
      hasMore: scan.hasMore,
      appliedFilters: this.appliedFilters(filters),
      items: scan.items,
      ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
    };
  }

  private appliedFilters(filters: ResolvedFilters): SearchResult["appliedFilters"] {
    return {
      query: filters.query,
      category: filters.category ? filters.category.name[filters.lang] : null,
      categoryId: filters.category?.id ?? null,
      store: filters.store?.label ?? null,
      brand: filters.brand,
      priceMin: filters.priceMin,
      priceMax: filters.priceMax,
      sort: filters.sort,
      lang: filters.lang,
    };
  }

  private hasMore(page: number, listing: ListingPage, returned: number): boolean {
    if (listing.items.length > returned) return true;
    if (listing.total !== null) {
      return page * PAGE_SIZE < listing.total;
    }
    return listing.items.length >= PAGE_SIZE;
  }

  private inconsistentNote(listing: Pick<ListingPage, "total">): string {
    return `The site reported ${listing.total ?? "some"} result(s) but rendered no product cards for this filter combination. Try removing a filter.`;
  }

  private async fetchListingPage(url: string): Promise<ListingPage> {
    const html = await this.fetcher.get(url);
    return parseListing(html);
  }

  private productUrl(input: { id?: string | number; url?: string; lang?: Lang }): {
    url: string;
    lang: Lang;
  } {
    if (input.id !== undefined && input.id !== null && String(input.id).trim() !== "") {
      const id = Number(input.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new CashConvertersError("INVALID_INPUT", `Invalid product id "${String(input.id)}".`);
      }
      const lang = resolveLang(input.lang, this.config.defaultLang);
      return { url: productByIdUrl(lang, id), lang };
    }

    if (input.url) {
      let parsed: URL;
      try {
        parsed = new URL(input.url);
      } catch {
        throw new CashConvertersError("INVALID_INPUT", `Invalid URL "${input.url}".`);
      }
      if (!/^(www\.)?cashconverters\.be$/i.test(parsed.hostname)) {
        throw new CashConvertersError(
          "INVALID_INPUT",
          `URL must be on cashconverters.be, got ${parsed.hostname}.`,
        );
      }
      const match = parsed.pathname.match(/^\/(fr|nl)\//);
      if (!match) {
        throw new CashConvertersError(
          "INVALID_INPUT",
          "URL must point to a product page under /fr/ or /nl/.",
        );
      }
      const lang = resolveLang(input.lang, match[1] as Lang);
      return { url: parsed.toString(), lang };
    }

    throw new CashConvertersError("INVALID_INPUT", "Provide a product id or a product URL.");
  }

  private async resolveStore(input: string, lang: Lang): Promise<StoreInfo> {
    const stores = await this.getStores(lang);
    const match = matchStore(input, stores);
    if (match) return match;
    throw new CashConvertersError("INVALID_FILTER", `Unknown store "${input}".`, {
      hint: `Known stores: ${stores
        .slice(0, 12)
        .map((store) => store.label)
        .join(", ")}…`,
    });
  }

  private async resolveBrand(
    input: string,
    lang: Lang,
    category: ResolvedFilters["category"],
  ): Promise<string> {
    const options = await this.getBrandOptions(lang, category);
    if (options.length === 0) {
      throw new CashConvertersError(
        "INVALID_FILTER",
        `No brand filter is available${category ? ` for category "${category.name[lang]}"` : ""}.`,
        { hint: "Try searching without the brand filter." },
      );
    }
    const match = matchBrand(input, options);
    if (match) return match;
    const suggestions = suggestBrands(input, options);
    throw new CashConvertersError("INVALID_FILTER", `Unknown brand "${input}".`, {
      hint:
        suggestions.length > 0
          ? `Did you mean: ${suggestions.join(", ")}?`
          : `Available brands include: ${options
              .slice(0, 10)
              .map((option) => option.value)
              .join(", ")}…`,
    });
  }

  private async getStores(lang: Lang): Promise<StoreInfo[]> {
    const cached = this.storesCache.get(lang);
    if (cached && cached.expiresAt > Date.now()) return cached.stores;

    let stores: StoreInfo[] = [];
    try {
      // The home page footer lists every store without any active filter, so
      // the facet values are clean. (Facet links on filtered pages concatenate
      // store names, e.g. "JETTE-MONS".)
      const html = await this.fetcher.get(`https://www.cashconverters.be/${lang}/`, {
        ttlMs: this.config.facetsCacheTtlMs,
      });
      const options = parseFacetOptions(html, ["Magasin", "Magasins", "Winkel", "Winkels"]);
      stores = options.map((option) => {
        const fallback = FALLBACK_STORES.find(
          (store) => normalize(store.value.replace(/\\/g, "")) === normalize(option.value.replace(/\\/g, "")),
        );
        return {
          value: option.value,
          label: fallback?.label ?? (cleanText(option.label) || option.value),
          slug: fallback?.slug ?? normalize(option.value).replace(/\s+/g, "-"),
        };
      });
    } catch {
      stores = FALLBACK_STORES;
    }

    if (stores.length < 5) stores = FALLBACK_STORES;
    stores = uniqueBy(stores, (store) => normalize(store.value));
    this.storesCache.set(lang, {
      expiresAt: Date.now() + this.config.facetsCacheTtlMs,
      stores,
    });
    return stores;
  }

  private async getBrandOptions(
    lang: Lang,
    category: ResolvedFilters["category"],
  ): Promise<FacetOption[]> {
    const key = `${lang}:${category?.id ?? 0}`;
    const cached = this.brandCache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.options;

    const path =
      category !== null
        ? categoryPath(category, lang)
        : storeListingPath(lang);
    const html = await this.fetcher.get(`${ORIGIN}${path}`, { ttlMs: this.config.facetsCacheTtlMs });
    const brandFacet = lang === "fr" ? "Marque" : "Merken";
    const options = parseBrandOptions(html, brandFacet);
    this.brandCache.set(key, {
      expiresAt: Date.now() + this.config.facetsCacheTtlMs,
      options,
    });
    return options;
  }
}

function combinePredicates(
  predicates: Array<((item: ListingItem) => boolean) | undefined>,
): ((item: ListingItem) => boolean) | undefined {
  const active = predicates.filter(
    (predicate): predicate is (item: ListingItem) => boolean => predicate !== undefined,
  );
  if (active.length === 0) return undefined;
  return (item) => active.every((predicate) => predicate(item));
}

function productCategorySlug(url: string): string | null {
  try {
    const parts = new URL(url).pathname.split("/").filter(Boolean);
    if (parts.length < 3) return null;
    const slug = parts[1];
    return slug ? decodeURIComponent(slug) : null;
  } catch {
    return null;
  }
}

function validatePrice(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new CashConvertersError("INVALID_INPUT", `${name} must be a non-negative number.`);
  }
  return value;
}

function clampInt(value: number, min: number, max: number): number {
  const parsed = Number.isFinite(value) ? Math.trunc(value) : min;
  return Math.min(Math.max(parsed, min), max);
}

function isSortOrder(value: string): value is SortOrder {
  return ["relevance", "price_asc", "price_desc", "name_asc", "name_desc"].includes(value);
}

export type Lang = "fr" | "nl";

export type SortOrder = "relevance" | "price_asc" | "price_desc" | "name_asc" | "name_desc";

export interface ListingItem {
  id: number;
  name: string;
  price: number | null;
  priceFormatted: string | null;
  currency: "EUR";
  store: string | null;
  url: string;
  image: string | null;
  onSale: boolean;
  oldPrice?: number | null;
}

export interface ListingPage {
  items: ListingItem[];
  total: number | null;
  /** True when the page reported a total but the card list was empty (site quirk). */
  inconsistent: boolean;
}

export interface SearchFilters {
  query?: string;
  category?: string | number;
  store?: string;
  brand?: string;
  priceMin?: number;
  priceMax?: number;
  sort?: SortOrder;
  page?: number;
  limit?: number;
  lang?: Lang;
}

export interface SearchResult {
  total: number | null;
  approximate: boolean;
  scannedPages?: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  appliedFilters: {
    query: string | null;
    category: string | null;
    categoryId: number | null;
    store: string | null;
    brand: string | null;
    priceMin: number | null;
    priceMax: number | null;
    sort: SortOrder;
    lang: Lang;
  };
  items: ListingItem[];
  note?: string;
}

export interface ProductImage {
  small: string | null;
  medium: string | null;
  large: string | null;
}

export interface ProductFeature {
  name: string;
  value: string;
}

export interface ProductDetail {
  id: number;
  name: string;
  url: string;
  price: number | null;
  priceFormatted: string | null;
  currency: "EUR";
  originalPrice: number | null;
  discount: {
    amount: number | null;
    percentage: number | null;
  };
  reference: string | null;
  sku: string | null;
  category: string | null;
  store: string | null;
  brand: string | null;
  model: string | null;
  features: ProductFeature[];
  availability: {
    code: string | null;
    message: string | null;
    quantity: number | null;
    inStock: boolean | null;
  };
  conditionNotes: string[];
  description: string | null;
  images: ProductImage[];
  dateAdded: string | null;
  dateUpdated: string | null;
  priceValidUntil: string | null;
  similar: ListingItem[];
}

export interface DealResult {
  approximate: boolean;
  scannedPages: number;
  items: ListingItem[];
  appliedFilters: SearchResult["appliedFilters"] & {
    maxPrice: number | null;
  };
  note?: string;
}

export interface StoreInfo {
  /** Value used in the site's `q=` facet (e.g. `JETTE`, `SAINT\-GILLES`). */
  value: string;
  label: string;
  /** URL-friendly form of the value. */
  slug: string;
}

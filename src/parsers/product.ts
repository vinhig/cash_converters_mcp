import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { ORIGIN } from "../site.js";
import type { ProductDetail, ProductFeature, ProductImage } from "../types.js";
import { cleanText, formatEuro, parsePrice } from "../utils.js";
import { parseCards } from "./listing.js";

interface RawProductData {
  id_product?: number | string;
  id?: number | string;
  name?: string;
  link?: string;
  reference?: string;
  category?: string;
  category_name?: string;
  price_amount?: number | string;
  price_without_reduction?: number | string;
  reduction?: number | string;
  discount_percentage?: number | string | null;
  quantity?: number | string;
  availability?: string;
  availability_message?: string;
  description?: string;
  description_short?: string;
  date_add?: string;
  date_upd?: string;
  features?: Array<{ name?: string; value?: string }>;
  images?: Array<{
    bySize?: Record<string, { url?: string }>;
    small?: { url?: string };
    medium?: { url?: string };
    large?: { url?: string };
  }>;
  cover?: {
    bySize?: Record<string, { url?: string }>;
    small?: { url?: string };
    medium?: { url?: string };
    large?: { url?: string };
  };
}

interface JsonLdProduct {
  name?: string;
  description?: string;
  category?: string;
  sku?: string;
  image?: string | string[];
  offers?: {
    price?: number | string;
    priceCurrency?: string;
    availability?: string;
    priceValidUntil?: string;
  };
}

export function parseProductPage(html: string, pageUrl: string): ProductDetail {
  const $ = cheerio.load(html);
  const data = findProductData($);
  const jsonLd = findJsonLdProduct($);

  if (!data && !jsonLd) {
    throw new Error("Could not find product data on the page.");
  }

  const id =
    toNumber(data?.id_product ?? data?.id) ??
    toNumber(pageUrl.match(/\/(\d+)-[^/]*\.html/)?.[1]);
  if (id === null) {
    throw new Error("Product id is missing from the page data.");
  }

  const name = cleanText(data?.name ?? jsonLd?.name ?? $("h1").first().text());
  const price =
    toNumber(data?.price_amount) ??
    parsePrice(String(data?.price_without_reduction ?? "")) ??
    toNumber(jsonLd?.offers?.price) ??
    null;
  const originalPrice = toNumber(data?.price_without_reduction);
  const features = (data?.features ?? [])
    .map((feature) => ({
      name: cleanText(feature.name),
      value: cleanText(feature.value),
    }))
    .filter((feature) => feature.name !== "" || feature.value !== "");

  const availabilityCode = data?.availability ?? jsonLd?.offers?.availability ?? null;
  const quantity = toNumber(data?.quantity);
  const inStock = computeInStock(quantity, availabilityCode);

  const images = extractImages(data);
  if (images.length === 0) {
    const ldImage = Array.isArray(jsonLd?.image) ? jsonLd?.image[0] : jsonLd?.image;
    const ogImage = $('meta[property="og:image"]').attr("content");
    const fallback = ldImage ?? ogImage;
    if (fallback) {
      images.push({ small: fallback, medium: fallback, large: fallback });
    }
  }

  const similar = parseCards($).filter((item) => item.id !== id).slice(0, 6);

  const description =
    cleanText(data?.description_short) ||
    cleanText($("#description .product-description").first().text()) ||
    cleanText(jsonLd?.description) ||
    null;

  const discountAmount =
    originalPrice !== null && price !== null && originalPrice > price
      ? round2(originalPrice - price)
      : null;
  const discountPercentage =
    toNumber(data?.discount_percentage) ??
    (discountAmount !== null && originalPrice !== null && originalPrice > 0
      ? round2((discountAmount / originalPrice) * 100)
      : null);

  return {
    id,
    name,
    url: data?.link ?? $('meta[property="og:url"]').attr("content") ?? pageUrl,
    price,
    priceFormatted: price !== null ? formatEuro(price) : null,
    currency: "EUR",
    originalPrice: discountAmount !== null ? originalPrice : null,
    discount: {
      amount: discountAmount,
      percentage: discountPercentage,
    },
    reference: cleanText(data?.reference) || null,
    sku: cleanText(jsonLd?.sku) || cleanText(data?.reference) || null,
    category: cleanText(data?.category_name ?? data?.category ?? jsonLd?.category) || null,
    store: featureValue(features, ["magasin", "winkel", "store"]),
    brand: featureValue(features, ["marque", "merken", "brand"]),
    model: featureValue(features, ["modele", "model"]),
    features,
    availability: {
      code: availabilityCode,
      message: cleanText(data?.availability_message) || null,
      quantity,
      inStock,
    },
    conditionNotes: extractConditionNotes(name, description),
    description,
    images,
    dateAdded: data?.date_add ?? null,
    dateUpdated: data?.date_upd ?? null,
    priceValidUntil: jsonLd?.offers?.priceValidUntil ?? null,
    similar,
  };
}

function findProductData($: CheerioAPI): RawProductData | null {
  let best: RawProductData | null = null;
  $("[data-product]").each((_, element) => {
    const raw = $(element).attr("data-product");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as RawProductData;
      if (parsed && (parsed.id_product !== undefined || parsed.id !== undefined)) {
        if (!best || raw.length > JSON.stringify(best).length) best = parsed;
      }
    } catch {
      // Some elements may carry unrelated or malformed JSON.
    }
  });
  return best;
}

function findJsonLdProduct($: CheerioAPI): JsonLdProduct | null {
  let found: JsonLdProduct | null = null;
  $('script[type="application/ld+json"]').each((_, element) => {
    if (found) return;
    const raw = $(element).text();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as unknown;
      found = findProductNode(parsed);
    } catch {
      // Ignore malformed JSON-LD blocks.
    }
  });
  return found;
}

function findProductNode(value: unknown): JsonLdProduct | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findProductNode(item);
      if (found) return found;
    }
    return null;
  }
  if (!value || typeof value !== "object") return null;

  const record = value as Record<string, unknown>;
  const types = Array.isArray(record["@type"]) ? record["@type"] : [record["@type"]];
  if (types.includes("Product")) return record as JsonLdProduct;

  const graph = record["@graph"];
  return graph ? findProductNode(graph) : null;
}

function extractImages(data: RawProductData | null): ProductImage[] {
  const raw = data?.images ?? (data?.cover ? [data.cover] : []);
  const seen = new Set<string>();
  const images: ProductImage[] = [];

  for (const image of raw) {
    const large = pickImageUrl(image, "large_default", "large");
    const medium = pickImageUrl(image, "home_default", "medium_default", "medium");
    const small = pickImageUrl(image, "small_default", "cart_default", "small");
    const key = large ?? medium ?? small;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    images.push({
      small: absolutize(small),
      medium: absolutize(medium),
      large: absolutize(large),
    });
  }
  return images;
}

function pickImageUrl(
  image: NonNullable<RawProductData["images"]>[number],
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = image.bySize?.[key]?.url ?? (image as Record<string, { url?: string }>)[key]?.url;
    if (value) return value;
  }
  return null;
}

function absolutize(url: string | null): string | null {
  if (!url) return null;
  if (url.startsWith("//")) return `https:${url}`;
  if (url.startsWith("/")) return `${ORIGIN}${url}`;
  return url;
}

function featureValue(features: ProductFeature[], names: string[]): string | null {
  const feature = features.find((item) =>
    names.includes(item.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()),
  );
  return feature?.value || null;
}

function computeInStock(quantity: number | null, code: string | null): boolean | null {
  if (quantity !== null) return quantity > 0;
  if (!code) return null;
  if (/out_of_stock|unavailable|soldout/i.test(code)) return false;
  if (/in_stock|available|last_remaining|last_items/i.test(code)) return true;
  return null;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    const parsed = Number.parseFloat(value.replace(",", "."));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

const CONDITION_PATTERNS: Array<{ pattern: RegExp; note: string }> = [
  { pattern: /sans\s+bo[iî]te/i, note: "sans boîte" },
  { pattern: /avec\s+bo[iî]te/i, note: "avec boîte" },
  { pattern: /sans\s+emballage/i, note: "sans emballage" },
  { pattern: /d[ée]fectueu[ux]?/i, note: "défaut mentionné dans le titre" },
  { pattern: /cass[ée]e?/i, note: "cassé" },
  { pattern: /reconditionn[ée]e?/i, note: "reconditionné" },
  { pattern: /comme\s+neuf/i, note: "comme neuf" },
  { pattern: /\bneuf\b/i, note: "neuf" },
];

function extractConditionNotes(name: string, description: string | null): string[] {
  const notes = new Set<string>();
  const parenthetical = name.match(/\(([^)]{3,120})\)/);
  if (parenthetical?.[1]) notes.add(cleanText(parenthetical[1]));

  const battery = name.match(/batterie\s*(\d{1,3})\s*%/i);
  if (battery?.[1]) notes.add(`batterie ${battery[1]} %`);

  for (const { pattern, note } of CONDITION_PATTERNS) {
    if (pattern.test(name) || (description ? pattern.test(description) : false)) {
      notes.add(note);
    }
  }
  return [...notes];
}

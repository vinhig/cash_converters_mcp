import * as cheerio from "cheerio";
import { cleanText } from "../utils.js";

export interface FacetOption {
  label: string;
  value: string;
  count: number | null;
  href: string;
}

/**
 * Extract the options of a facet (store, brand, ...) from a listing page.
 *
 * PrestaShop encodes filters as `?q=<FacetName>-<value>` and joins multiple
 * facets with `/`. This function also accepts the plural store keys used on
 * the search page ("Magasins" / "Winkels").
 */
export function parseFacetOptions(html: string, facetKeys: string[]): FacetOption[] {
  const $ = cheerio.load(html);
  const options = new Map<string, FacetOption>();

  $("a[href*='q=']").each((_, element) => {
    const $link = $(element);
    const href = $link.attr("href") ?? "";
    const rawQuery = queryValue(href);
    if (!rawQuery) return;

    for (const part of rawQuery.split("/")) {
      for (const key of facetKeys) {
        if (!part.startsWith(`${key}-`)) continue;
        const value = part.slice(key.length + 1);
        if (!value || options.has(value)) continue;

        const $magnitude = $link.find(".magnitude").first();
        const count = $magnitude.length > 0 ? Number.parseInt($magnitude.text().replace(/[^\d]/g, ""), 10) : null;

        options.set(value, {
          value,
          label: cleanText($link.text()).replace(/\s*\(\d+\)\s*$/, ""),
          count: Number.isFinite(count) ? count : null,
          href,
        });
      }
    }
  });

  return [...options.values()];
}

function queryValue(href: string): string | null {
  const match = href.match(/[?&]q=([^&#]*)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1].replace(/\+/g, "%20"));
  } catch {
    return match[1];
  }
}

export function parseBrandOptions(html: string, brandFacet: string): FacetOption[] {
  return parseFacetOptions(html, [brandFacet]);
}

export function parsePriceFacet(
  html: string,
): { min: number | null; max: number | null } | null {
  const $ = cheerio.load(html);
  const $slider = $(".faceted-slider").first();
  if ($slider.length === 0) return null;
  const min = Number.parseInt($slider.attr("data-slider-min") ?? "", 10);
  const max = Number.parseInt($slider.attr("data-slider-max") ?? "", 10);
  return {
    min: Number.isFinite(min) ? min : null,
    max: Number.isFinite(max) ? max : null,
  };
}

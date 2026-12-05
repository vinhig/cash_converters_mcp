import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { ORIGIN } from "../site.js";
import type { ListingItem, ListingPage } from "../types.js";
import { cleanText, parsePrice, uniqueBy } from "../utils.js";

function absolute(url: string | undefined): string | null {
  if (!url) return null;
  if (url.startsWith("//")) return `https:${url}`;
  if (url.startsWith("/")) return `${ORIGIN}${url}`;
  return url;
}

/**
 * Parse the product cards inside a listing page (search, category or store).
 * `root` can be the whole document or a section of it.
 */
export function parseCards($: CheerioAPI, root: string | cheerio.Cheerio<any> = "body"): ListingItem[] {
  const items: ListingItem[] = [];
  $(root)
    .find("article.product-miniature")
    .addBack("article.product-miniature")
    .each((_, element) => {
      const $card = $(element);
      const id = Number($card.attr("data-id-product") ?? "");
      if (!Number.isFinite(id) || id <= 0) return;

      const $link = $card
        .find("a.thumbnail.product-thumbnail")
        .first()
        .add($card.find("h2.product-title a").first());
      const url = absolute($link.attr("href"));
      if (!url) return;

      const name = cleanText($card.find("h2.product-title a").first().text());
      const $price = $card.find(".product-price-and-shipping .price, span.price").first();
      const priceText = cleanText($price.text());
      const price = parsePrice(priceText);
      const $oldPrice = $card.find(".regular-price").first();
      const oldPrice = $oldPrice.length > 0 ? parsePrice($oldPrice.text()) : null;

      const $store = $card.find("span.magasin").first().clone();
      $store.find("i").remove();
      const store = cleanText($store.text()) || null;

      const image = absolute(
        $card.find("img").first().attr("src") ??
          $card.find("img").first().attr("data-full-size-image-url"),
      );

      items.push({
        id,
        name,
        price,
        priceFormatted: priceText || null,
        currency: "EUR",
        store,
        url,
        image,
        onSale: $card.find(".product-flag.on-sale, .discount").length > 0,
        oldPrice,
      });
    });

  return uniqueBy(items, (item) => item.id);
}

export function parseTotal($: CheerioAPI): number | null {
  const text = cleanText($("#js-product-list-top .total-products, .total-products").first().text());
  if (!text) return null;

  const match = text.match(/([\d][\d\s.,]*)\s*(?:produits?|producten)/i);
  if (match?.[1]) {
    const parsed = Number.parseInt(match[1].replace(/[^\d]/g, ""), 10);
    return Number.isFinite(parsed) ? parsed : null;
  }

  if (/aucun produit|geen producten|no products/i.test(text)) return 0;
  return null;
}

export function parseListing(html: string): ListingPage {
  const $ = cheerio.load(html);
  const items = parseCards($);
  const total = parseTotal($);
  return {
    items,
    total,
    inconsistent: total !== null && total > 0 && items.length === 0,
  };
}

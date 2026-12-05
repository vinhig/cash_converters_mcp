import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CashConvertersSite } from "../service.js";
import { errorResult, jsonResult } from "./result.js";

const sortSchema = z
  .enum(["relevance", "price_asc", "price_desc", "name_asc", "name_desc"])
  .describe("Sort order (default: relevance).");

const langSchema = z
  .enum(["fr", "nl"])
  .describe("Site language to use (default: fr).")
  .optional();

const inputSchema = {
  query: z
    .string()
    .min(1)
    .describe(
      "Free-text search, e.g. 'iphone 13', 'playstation 5', 'canapé'. Matches product titles.",
    )
    .optional(),
  category: z
    .union([z.string(), z.number()])
    .describe(
      "Category id (e.g. 137), slug (e.g. 'gsm') or name (e.g. 'ordinateurs portables').",
    )
    .optional(),
  store: z
    .string()
    .describe("Physical store name, e.g. 'Jette', 'Mons', 'Liège centre'.")
    .optional(),
  brand: z
    .string()
    .describe(
      "Brand/model facet, e.g. 'APPLE', 'SAMSUNG'. Brands vary per category; an unknown brand returns the available ones.",
    )
    .optional(),
  priceMin: z.number().nonnegative().describe("Minimum price in EUR.").optional(),
  priceMax: z.number().nonnegative().describe("Maximum price in EUR.").optional(),
  sort: sortSchema.optional(),
  page: z
    .number()
    .int()
    .min(1)
    .describe("Result page (21 items per page). Default 1.")
    .optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(42)
    .describe("Maximum items to return (default 21).")
    .optional(),
  lang: langSchema,
};

export function registerSearchTool(server: McpServer, site: CashConvertersSite): void {
  server.registerTool(
    "search_products",
    {
      title: "Search Cash Converters Belgium",
      description: `Search second-hand products on cashconverters.be (Belgium).

Supports a text query and/or a category, plus store, brand and price filters. Returns product id, title, price, store, URL and image. Use get_product with an item id for full details.

Notes:
- 21 items per page; pass page to paginate.
- Results are a snapshot; stock changes constantly (one-off second-hand items).
- When the site cannot combine filters natively, the server filters client-side and marks the response with "approximate": true and "scannedPages".
- Brand filtering works best with a category; otherwise it is applied to the all-products listing.
- Price filtering uses the site's native price facet.`,
      inputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        return jsonResult(await site.search(args));
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}

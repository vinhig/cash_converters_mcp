import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CashConvertersSite } from "../service.js";
import { errorResult, jsonResult } from "./result.js";

const inputSchema = {
  query: z
    .string()
    .min(1)
    .describe("What to look for, e.g. 'iphone', 'ps5', 'vélo électrique'.")
    .optional(),
  category: z
    .union([z.string(), z.number()])
    .describe("Category id, slug or name to search within.")
    .optional(),
  store: z.string().describe("Restrict to one physical store, e.g. 'Jette'.").optional(),
  brand: z.string().describe("Restrict to a brand facet value, e.g. 'APPLE'.").optional(),
  maxPrice: z
    .number()
    .nonnegative()
    .describe("Maximum price in EUR, e.g. 300.")
    .optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .describe("How many deals to return (default 5).")
    .optional(),
  lang: z.enum(["fr", "nl"]).describe("Site language (default: fr).").optional(),
};

export function registerDealsTool(server: McpServer, site: CashConvertersSite): void {
  server.registerTool(
    "find_deals",
    {
      title: "Find cheapest Cash Converters items",
      description: `Find the cheapest second-hand items matching a query or category on cashconverters.be.

Always sorted by price ascending. Combine with maxPrice, store and brand filters. Use this for "what is the cheapest iPhone 13?", "cheapest console under 100 EUR", etc.

When a text query is combined with category-level filters, the site has no native category+text search, so the server scans a limited number of pages and keeps the cheapest keyword matches. The response then has "approximate": true and "scannedPages".`,
      inputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        return jsonResult(await site.findDeals(args));
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}

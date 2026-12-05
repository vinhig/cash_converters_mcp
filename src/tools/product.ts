import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { CashConvertersSite } from "../service.js";
import { errorResult, jsonResult } from "./result.js";

const inputSchema = {
  id: z
    .union([z.string(), z.number()])
    .describe("Numeric product id, e.g. 1312180.")
    .optional(),
  url: z
    .string()
    .url()
    .describe("Full product URL on cashconverters.be.")
    .optional(),
  lang: z
    .enum(["fr", "nl"])
    .describe("Language used when only an id is given (default: fr).")
    .optional(),
};

export function registerProductTool(server: McpServer, site: CashConvertersSite): void {
  server.registerTool(
    "get_product",
    {
      title: "Get Cash Converters product",
      description: `Get full details for one second-hand product on cashconverters.be.

Pass either a numeric id (from search_products) or a product URL. Returns price, original price/discount, SKU/reference, store, category, features (Magasin/Marque/Modèle), stock, image sizes, description, condition notes extracted from the title, and similar items.

The store sells unique used items, so availability can change between calls.`,
      inputSchema,
      annotations: {
        readOnlyHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        return jsonResult(await site.getProduct(args));
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}

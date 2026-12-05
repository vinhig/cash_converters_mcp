import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CashConvertersSite } from "./service.js";
import { registerDealsTool } from "./tools/deals.js";
import { registerProductTool } from "./tools/product.js";
import { registerSearchTool } from "./tools/search.js";

export const SERVER_NAME = "cash-converters-mcp";
export const SERVER_VERSION = "0.1.0";

export function createServer(site: CashConvertersSite): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Tools for browsing second-hand products on cashconverters.be (Belgium). Use search_products to find items, get_product for full details, and find_deals for the cheapest matches. Prices are in EUR and stock changes constantly.",
    },
  );

  registerSearchTool(server, site);
  registerProductTool(server, site);
  registerDealsTool(server, site);

  return server;
}

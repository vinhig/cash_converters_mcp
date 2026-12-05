import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import type { Config } from "../src/config.js";
import { CashConvertersError } from "../src/errors.js";
import type { FetchOptions, HtmlFetcher } from "../src/http.js";
import { createServer } from "../src/server.js";
import { CashConvertersSite } from "../src/service.js";

const CONFIG: Config = {
  defaultLang: "fr",
  timeoutMs: 1_000,
  minIntervalMs: 0,
  cacheTtlMs: 0,
  productCacheTtlMs: 0,
  facetsCacheTtlMs: 0,
  maxScanPages: 1,
  maxRetries: 0,
  cooldownMs: 60_000,
  failureThreshold: 2,
  userAgent: "test",
  cacheMaxEntries: 10,
};

function fixture(name: string): string {
  return readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
}

class FixtureFetcher implements HtmlFetcher {
  async get(url: string, _options?: FetchOptions): Promise<string> {
    if (/^https:\/\/www\.cashconverters\.be\/fr\/$/.test(url)) return fixture("home-fr.html");
    if (url.includes("/index.php?controller=product")) return fixture("product-fr-1312180.html");
    if (url.includes("/fr/recherche")) return fixture("search-fr-iphone.html");
    if (url.includes("/fr/137-gsm")) return fixture("category-fr-gsm.html");
    if (url.includes("/fr/2-categories")) return fixture("store-fr-jet.html");
    throw new CashConvertersError("NOT_FOUND", `No fixture for ${url}`);
  }

  clearCache(): void {}
}

async function connectClient() {
  const site = new CashConvertersSite(new FixtureFetcher(), CONFIG);
  const server = createServer(site);
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server };
}

describe("MCP server", () => {
  it("registers the three tools", async () => {
    const { client, server } = await connectClient();
    const tools = await client.listTools();
    expect(tools.tools.map((tool) => tool.name).sort()).toEqual([
      "find_deals",
      "get_product",
      "search_products",
    ]);
    await client.close();
    await server.close();
  });

  it("serves search results as JSON text", async () => {
    const { client, server } = await connectClient();
    const result = await client.callTool({
      name: "search_products",
      arguments: { query: "iphone", limit: 2 },
    });
    expect(result.isError).toBeFalsy();
    const text = (result.content as Array<{ type: string; text: string }>)[0]!.text;
    const payload = JSON.parse(text) as { total: number; items: Array<{ id: number }> };
    expect(payload.total).toBe(1018);
    expect(payload.items).toHaveLength(2);
    await client.close();
    await server.close();
  });

  it("serves product details", async () => {
    const { client, server } = await connectClient();
    const result = await client.callTool({
      name: "get_product",
      arguments: { id: 1312180 },
    });
    const text = (result.content as Array<{ type: string; text: string }>)[0]!.text;
    const payload = JSON.parse(text) as { id: number; store: string };
    expect(payload.id).toBe(1312180);
    expect(payload.store).toBe("COUILLET");
    await client.close();
    await server.close();
  });

  it("returns structured errors for invalid input", async () => {
    const { client, server } = await connectClient();
    const result = await client.callTool({ name: "search_products", arguments: {} });
    expect(result.isError).toBe(true);
    const text = (result.content as Array<{ type: string; text: string }>)[0]!.text;
    expect(JSON.parse(text).error.code).toBe("INVALID_INPUT");
    await client.close();
    await server.close();
  });
});

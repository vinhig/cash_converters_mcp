#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { createFetcher } from "./http.js";
import { createServer } from "./server.js";
import { CashConvertersSite } from "./service.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const fetcher = createFetcher(config);
  const site = new CashConvertersSite(fetcher, config);
  const server = createServer(site);
  const transport = new StdioServerTransport();

  await server.connect(transport);
  if (process.env.CC_DEBUG) {
    process.stderr.write(
      `cash-converters-mcp ready (lang=${config.defaultLang}, min interval=${config.minIntervalMs} ms)\n`,
    );
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `cash-converters-mcp failed to start: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
  );
  process.exit(1);
});

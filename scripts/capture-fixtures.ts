/**
 * Refreshes the HTML fixtures used by the test-suite.
 *
 * Usage: npm run capture
 *
 * This is polite by design: one request every CC_MIN_INTERVAL_MS (default 2 s).
 * If the site blocks you (403 or a timeout), stop and wait 10–15 minutes.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));
const INTERVAL_MS = Number.parseInt(process.env.CC_MIN_INTERVAL_MS ?? "2000", 10);
const USER_AGENT =
  process.env.CC_USER_AGENT ?? "Mozilla/5.0 (compatible; cash-converters-mcp/0.1; MCP server)";

const TARGETS: Array<{ file: string; url: string }> = [
  { file: "home-fr.html", url: "https://www.cashconverters.be/fr/" },
  { file: "home-nl.html", url: "https://www.cashconverters.be/nl/" },
  {
    file: "search-fr-iphone.html",
    url: "https://www.cashconverters.be/fr/recherche?s=iphone",
  },
  {
    file: "search-nl-iphone.html",
    url: "https://www.cashconverters.be/nl/zoeken?s=iphone",
  },
  {
    file: "category-fr-gsm.html",
    url: "https://www.cashconverters.be/fr/137-gsm?q=Prix-%E2%82%AC-0-100&order=product.price.asc",
  },
  {
    file: "product-fr-1312180.html",
    url: "https://www.cashconverters.be/fr/gsm/1312180-gsm-apple-iphone-16-128gb-88-avec-boite.html",
  },
  {
    file: "store-fr-jet.html",
    url: "https://www.cashconverters.be/fr/2-categories?q=Magasin-JETTE",
  },
  {
    file: "store-nl-jet.html",
    url: "https://www.cashconverters.be/nl/2-home?q=Winkel-JETTE",
  },
];

const sleep = (ms: number) => new Promise((resolvePromise) => setTimeout(resolvePromise, ms));

for (const [index, target] of TARGETS.entries()) {
  if (index > 0) await sleep(INTERVAL_MS);
  process.stdout.write(`Fetching ${target.file} … `);
  try {
    const referer = new URL(target.url);
    referer.search = "";
    const response = await fetch(target.url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept:
          "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "fr-BE,fr;q=0.9,nl-BE;q=0.8,nl;q=0.7,en;q=0.5",
        Referer: referer.toString(),
        "Sec-Fetch-Dest": "document",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Site": "same-origin",
        "Upgrade-Insecure-Requests": "1",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      process.stdout.write(`HTTP ${response.status}\n`);
      if (response.status === 403 || response.status === 429) {
        process.stderr.write("Blocked/rate-limited. Stop now and wait 10–15 minutes.\n");
        process.exit(1);
      }
      continue;
    }
    const body = await response.text();
    writeFileSync(resolve(ROOT, "test/fixtures", target.file), body);
    process.stdout.write(`${body.length} bytes\n`);
  } catch (error) {
    process.stdout.write(`failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.stderr.write("Request failed. Stop now and wait before retrying.\n");
    process.exit(1);
  }
}

process.stdout.write("Fixtures updated. Run npm run generate:catalog if the navigation changed.\n");

# cash-converters-mcp

An unofficial [MCP](https://modelcontextprotocol.io) server for
[Cash Converters Belgium](https://www.cashconverters.be/). It exposes the
second-hand catalogue — search, product details and cheapest-item lookup — to
MCP clients such as OpenCode, Claude Desktop, Cursor, etc.

The store has no public API, so the server reads the public HTML pages
(respecting a deliberately slow request rate) and parses them with
[cheerio](https://cheerio.js.org/).

## Tools

| Tool | What it does |
|---|---|
| `search_products` | Search by text, category, store, brand and price. Returns id, title, price, store, URL and image. |
| `get_product` | Full details for one item: price, discount, SKU, store, features, stock, images, condition notes and similar items. |
| `find_deals` | Cheapest items for a query or category, sorted by price ascending. |

### Examples

```jsonc
// Cheapest iPhone 13s in Jette under 300 EUR
{ "tool": "find_deals", "arguments": {
  "query": "iphone 13", "store": "Jette", "maxPrice": 300, "limit": 5
} }

// Browse GSM products in Mons
{ "tool": "search_products", "arguments": {
  "category": "gsm", "store": "Mons", "sort": "price_asc", "page": 1
} }

// Details for a specific item
{ "tool": "get_product", "arguments": { "id": 1312180 } }
```

Filters accept human-friendly values: category ids (`137`), slugs (`gsm`) or
names (`ordinateurs portables`, `mobiele telefoons`); store names (`Jette`,
`Saint-Gilles`, `Liège centre`). Use `lang: "nl"` for the Dutch site (default
is French).

## Why it is slow on purpose

Cash Converters' WAF blocks clients that send bursts. **Hammering the site will
get your IP temporarily blocked** (connection accepted, then no response).

Defaults are therefore conservative:

- at least **2 seconds** between HTTP requests, one request at a time;
- retries capped at 1 (timeouts are never retried);
- a **circuit breaker**: after a 403/429 or repeated timeouts, the server stops
  making requests for 5 minutes and returns a `BLOCKED` error instead of
  hanging;
- TTL caches: 10 min for searches, 30 min for products, 24 h for facet/store data;
- at most 3 pages are scanned when the site cannot combine filters natively.

The site also tarpits Node's TLS fingerprint: requests eventually succeed but
can take 20–40 s, while `curl` gets the same page in a few seconds. The server
therefore uses the system `curl` when available (`CC_HTTP_BACKEND=auto`) and
falls back to Node's `fetch` otherwise. The search page itself can be slow
(up to ~40 s when uncached), hence the 60 s timeout.

If you do get blocked: stop the server, wait 10–15 minutes, and do not retry in
a loop. Raise `CC_MIN_INTERVAL_MS` if it happens repeatedly. Cached results are
still served while cooling down.

## Install

```bash
git clone <this repo> cash_converters_mcp
cd cash_converters_mcp
npm install
npm run build
```

Node.js 20+ is required (tested on Node 26).

## Use with OpenCode

Add the server to `opencode.json` (or `~/.config/opencode/opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "cash-converters": {
      "type": "local",
      "command": ["node", "/absolute/path/to/cash_converters_mcp/dist/index.js"],
      "enabled": true,
      "environment": {
        "CC_LANG": "fr"
      }
    }
  }
}
```

## Use with Claude Desktop

`claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "cash-converters": {
      "command": "node",
      "args": ["/absolute/path/to/cash_converters_mcp/dist/index.js"],
      "env": { "CC_LANG": "fr" }
    }
  }
}
```

## Configuration

All settings are optional environment variables:

| Variable | Default | Description |
|---|---|---|
| `CC_LANG` | `fr` | Default site language (`fr` or `nl`). |
| `CC_MIN_INTERVAL_MS` | `2000` | Minimum delay between HTTP requests. |
| `CC_TIMEOUT_MS` | `60000` | Per-request timeout (the search page can be slow). |
| `CC_MAX_RETRIES` | `1` | Retries for 5xx/network errors. |
| `CC_COOLDOWN_MS` | `300000` | Pause after a block/rate-limit (5 min). |
| `CC_FAILURE_THRESHOLD` | `2` | Consecutive timeouts/network errors before cooldown. |
| `CC_CACHE_TTL_MS` | `600000` | Search/listing cache TTL (10 min). |
| `CC_PRODUCT_CACHE_TTL_MS` | `1800000` | Product cache TTL (30 min). |
| `CC_FACETS_CACHE_TTL_MS` | `86400000` | Store/brand facet cache TTL (24 h). |
| `CC_MAX_SCAN_PAGES` | `3` | Max pages scanned for client-side filtering. |
| `CC_CACHE_MAX_ENTRIES` | `300` | In-memory cache entry limit. |
| `CC_USER_AGENT` | browser-compatible MCP UA | Override the HTTP User-Agent. |
| `CC_HTTP_BACKEND` | `auto` | `auto`, `curl` or `fetch`. `curl` avoids the site WAF tarpitting Node. |
| `CC_DEBUG` | unset | Log cooldowns and startup info to stderr. |

## How it reads the site

The site is PrestaShop 1.7 with a custom theme. Relevant pages:

| Data | URL |
|---|---|
| Search | `/fr/recherche?s=iphone` (NL: `/nl/zoeken?s=iphone`) |
| Category | `/fr/137-gsm?page=2` |
| Store inventory | `/fr/2-categories?q=Magasin-JETTE` (NL: `/nl/2-home`) |
| Product | `/fr/index.php?controller=product&id_product=1312180` |
| Facets | `?q=Magasin-JETTE/Marque-APPLE/Prix-€-0-100` |

Product pages embed a full JSON object in `[data-product]`, which is the main
source for `get_product`; JSON-LD is a fallback. Listings are parsed from
`article.product-miniature` cards (21 per page).

### Site quirks handled by the server

- The search page cannot combine store + price facets (it reports “1 produit”
  but renders none), and has no brand facet. The server uses one native facet
  and filters the other client-side.
- The site's price facet uses the **regular (pre-discount) price**, so a
  discounted item can appear below `priceMin`. Displayed prices are re-checked
  and the response is marked approximate.
- The search page cannot combine a text query with a category. The server
  searches globally and filters by the product's category slug.
- Brand facets only exist on listing pages, not on the search page.
- Prices use comma decimals and non-breaking spaces (`149,99 €`).
- Store facet values contain literal backslashes (`SAINT\-GILLES`).
- Listing titles are truncated with `...`; call `get_product` for the full title.

Responses set `approximate: true` and `scannedPages` whenever client-side
filtering was used, so the model knows the result is not exhaustive.

## Limitations

- Unofficial and read-only. No reservation, cart or checkout actions.
- Prices, stock and items change constantly (unique second-hand pieces).
- Listing titles may be truncated; use `get_product`.
- Brand names are category-specific and inconsistent (`APPLE`, `iphone`,
  `xiaomi`); unknown values return the available options.
- The catalogue is regenerated from the site's navigation by
  `npm run generate:catalog`; run it if categories change.

## Development

```bash
npm run dev          # run from src with tsx
npm run typecheck
npm test             # offline tests against saved HTML fixtures
npm run build
npm run capture      # refresh test fixtures (network, polite rate)
npm run generate:catalog
```

Tests use committed fixtures under `test/fixtures/` and never touch the
network. `npm run capture` and `npm run generate:catalog` do make requests; run
them sparingly.

## Disclaimer

This project is not affiliated with Cash Converters. It reads publicly
available pages for personal use. Respect the site's terms of use and
`robots.txt`; do not use it for bulk crawling. Product data and trademarks
belong to their respective owners.

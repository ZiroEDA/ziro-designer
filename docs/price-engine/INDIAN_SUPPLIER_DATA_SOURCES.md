# Indian Supplier Data Sources Evaluation

Evaluated read-only via `robots.txt` on `2026-12-12`. **No live scraping is enabled in the browser bundle.** All adapters ship with `enabled: false` and `tosReviewed: false` until explicit Terms of Service approval.

| Supplier | Storefront | `robots.txt` Status | Key Rules / Sitemap | Adapter ID | Default State |
|---|---|---|---|---|---|
| **ElectronicsComp** | OpenCart | `HTTP 200` | Disallows `product/search`, `sort`, `limit`, `checkout`, `account`, `affiliate`, `page`. Sitemap: `/sitemap.xml`. | `electronicscomp` | Disabled (`tosReviewed=false`) |
| **KTRON** | WooCommerce + Cloudflare | `HTTP 200` | `Content-Signal: search=yes,ai-train=no,use=reference`; **`Crawl-delay: 5`** (max 12 req/min). Sitemap: `/sitemap_index.xml`. | `ktron` | Disabled (`tosReviewed=false`) |
| **Robu.in** | Custom / GraphQL SSR | `HTTP 200` | Disallows `/api/`, `/checkout/`, `/cart/`, `/account/` for `User-agent: *`. Sitemap: `/sitemap.xml`. | `robu` | Disabled (`tosReviewed=false`) |
| **Quartz Components** | Shopify | `HTTP 200` | Public product, collection, page HTML crawlable. Has `agents.md` / UCP discovery. | `quartzcomponents` | Disabled (`tosReviewed=false`) |
| **Robopro.in** | WooCommerce | `HTTP 200` | Standard WooCommerce disallows. Sitemap: `/sitemap_index.xml`. | `robopro` | Disabled (`tosReviewed=false`) |
| **SpareRobo.com** | WooCommerce | `HTTP 200` | Standard WooCommerce disallows. Sitemap: `/sitemap_index.xml`. | `sparerobo` | Disabled (`tosReviewed=false`) |
| **element14 India** | IBM WCS / Akamai | `HTTP 200` (search page: **`HTTP 403 Forbidden`**) | Direct scraping blocked by bot protection. Disallows `/graphql` (except specific operations), `/jsp/`, `/shop/`, `/page/`. Use official element14 Product Search API (`partner.element14.com`, store `in.element14.com`) or authorized INR CSV/JSON export. | `element14` | Disabled (`robotsAllowed=false`, `tosReviewed=false`) |

## Permitted Data Ingestion Path Today
- Authorized CSV / TSV / JSON supplier feeds imported via **Import INR Feed** in the ZIROPART BOM modal or **Import Feed** in the ZIROPART Catalog.
- Every imported row is validated for `currency === 'INR'`, `country === 'IN'`, positive decimal price, valid pack quantity, and non-empty product identity before persistence in IndexedDB (or Supabase `ziropart_*` tables when configured).
- Foreign supplier prices (USD/EUR/CNY) are strictly excluded from India mode and never converted into fake INR local prices.

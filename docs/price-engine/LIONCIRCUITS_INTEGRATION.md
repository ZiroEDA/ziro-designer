# LionCircuits Integration & ZIROPART Architecture

## End-to-End Pipeline
`SCH_SYMBOL` (`eeschema`) → `buildBom()` (`strict groupBy`) → `extractBomComponent()` (`ziropart/bom_extract.ts`) → `matchComponentToProduct()` (`ziropart/matcher.ts`) → `SupplierAdapterRegistry` / `LionCircuitsConnector` / `element14 API` → `evaluateIndianBomCost()` (`ziropart/india_pricing.ts`) → Local Cache (`designer/.ziropart-cache/`) / Supabase (`ziropart_*`) → `ZiroPartBomModal.tsx`.

## LionCircuits Audit Summary (2026-12-24)
- `https://www.lioncircuits.com/robots.txt` (`HTTP 200`): `User-agent: * Allow: /`, `Sitemap: https://www.lioncircuits.com/sitemap.xml`.
- `https://www.lioncircuits.com/parts/<MPN>` (`HTTP 200`): Server-rendered Next.js (`__NEXT_DATA__` `pageProps`) + `application/ld+json` `Product` schema containing MPN, manufacturer, short description, datasheet URL, technical specs JSON, INR price, and availability.
- Terms of Service URLs (`/terms`, `/terms-and-conditions`, `/terms-of-service`) returned `404`.
- **Policy:** `LionCircuitsConnector` ships disabled by default (`enabled: false`, `tosReviewed: false`) until explicit commercial extraction permission is granted (`LIONCIRCUITS_LIVE_ENABLED=true`).

## Environment Variables (Server-Side Only — `designer/.env.local`, gitignored)
- `ELEMENT14_API_KEY`: Official element14 Product Search API key (`partner.element14.com`). Never prefixed with `VITE_`; never exposed to the browser bundle.
- `ELEMENT14_STORE_ID`: Default `in.element14.com`.
- `LIONCIRCUITS_LIVE_ENABLED`: Optional `true` after commercial authorization (default `false`).
- `ZIROPART_REFRESH_INTERVAL_HOURS`: Default `48` (2 days; 1–720h).

## Retrieval Statuses
- `VERIFIED_PRICE`
- `ESTIMATED_PRICE`
- `NO_MATCH`
- `PRICE_UNAVAILABLE`
- `INCOMPLETE_BOM_DATA`
- `SOURCE_UNAVAILABLE`
- `STALE_PRICE`

## Supabase Migrations
1. `20261207000000_ziropart.sql`
2. `20261207010000_ziropart_part_number.sql`
3. `20261211000000_india_bom_price_engine.sql`
4. `20261217000000_ziropart_crawler_jobs.sql`
5. `20261224000000_lioncircuits_source.sql`
6. `20261224010000_scheduled_48h_refresh.sql`

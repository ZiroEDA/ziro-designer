# ZIROPART — Architecture Design (`@ziroeda/ziropart`)

**Feature Name:** ZIROPART — Electronic Component Catalog & Price Engine  
**Branch:** `price-engine`

---

## 1. Design Principles

1. **Non-API Primary Retrieval & Zero Fabricated Pricing:** ZiroPart ingests pricing from permitted catalog imports (authorized CSV/TSV/JSON feeds and distributor quote/BOM exports) or explicitly ToS-approved non-API adapters. Live supplier APIs are never required, undocumented APIs are never used, and unavailable prices are always surfaced explicitly as `unavailable` (never fabricated fallbacks).
2. **Source Concealment in User-Facing Surfaces:** Public API responses (`PublicCatalogPart`, `PublicLinePriceResponse`) and normal UI views **never** expose supplier names, supplier SKUs, product URLs, or extraction methods. Source URLs, supplier SKUs, raw response hashes, and timestamps live strictly inside internal catalog/database records (`SupplierOfferRecord`, `sources`, `supplier_products`, `price_history`) for verification, audit, and refresh.
3. **Clear Pricing Status & Tiers:**
   - Displays quantity tiers (`1+`, `10+`, `30+`, `100+`, etc.) **only** when actually present in valid pricing data (`selectPriceBreak` picks the highest threshold `<= quantity`).
   - Distinguishes **Verified** vs **Estimated** (e.g., stale TTL or currency-converted) vs **Unavailable** (`Price unavailable`).
   - Displays **Currency** (`USD`, `EUR`, `INR`, etc.) explicitly.
   - Displays **Stock** only when `stockVerified === true` and `stockQty !== null`.
   - Records internal `updatedAt` timestamps (`updated_at` displayed concisely as age/status without exposing suppliers).
4. **Pure Monorepo Layering:**
   - `@ziroeda/ziropart` (`ziropart/` workspace package): pure TypeScript domain logic, ingestion parsers, Decimal arithmetic, catalog search/filter engine, BOM cost evaluator, public projection, and local catalog persistence interface. Imports **no** `designer/` or React modules.
   - `supabase/migrations/20261207000000_ziropart.sql`: Postgres schema + atomic RPCs + strict RLS policies separating public read projections from internal provenance tables.
   - `designer/src/ziropart/`: Browser catalog store (IndexedDB + seed symbol-link metadata + permitted feed importer), **ZIROPART Catalog** modal/drawer UI, and **ZIROPART BOM Cost** UI wired into `EESCHEMA_APP` without modifying unrelated modules.
   - `eeschema/`: Minimal extension to `PICKED_SYMBOL`, `SCH_SYMBOL.fromPicked`, and `EESCHEMA_APP` so any catalog selection places a standard KiCad symbol carrying `Manufacturer`, `MPN`, `Footprint`, `Datasheet`, `Value`, `Description`, and `ZiroPart` (`ZIRO-XXXXXX`).

---

## 2. Logical Module Breakdown (`@ziroeda/ziropart`)

| Module | File | Responsibility |
|---|---|---|
| Core Types | `ziropart/types.ts` | Internal vs public domain types (`ZiroId`, `CatalogPartRecord`, `InternalOfferRecord`, `PriceBreak`, `SourceConfig`, `PublicPartSummary`, `PublicLinePrice`, `BomCostResult`) |
| ZIRO IDs | `ziropart/ziro_id.ts` | Deterministic `ZIRO-XXXXXX` formatter/validator decoupled from supplier SKUs |
| Normalization | `ziropart/normalize.ts` | Canonical MPN & package/footprint normalization, price string cleanup, ISO currency validation, strict price-break sorting |
| Price Tiers & Math | `ziropart/price_break.ts` | `decimal.js`-backed unit price selection (`1+`, `10+`, `30+`, `100+`, `...`), currency conversion with explicit `isEstimated` flag, extended subtotal calculation |
| Freshness & Validation | `ziropart/freshness.ts`, `ziropart/validation.ts` | `fresh` / `stale` / `expired` TTL evaluation, anomaly/quarantine checks (negative/zero/NaN prices, non-monotonic breaks, huge price jumps), ToS gate (`assertSourceCanEnable`) |
| Expected Price & BOM Costing | `ziropart/expected_price.ts`, `ziropart/bom_cost.ts` | Line-level expected pricing, BOM cost aggregation (`totalEstimatedCost`, priced vs unpriced line counts, missing-price handling — never fakes $0 as verified), currency rollup |
| Feed / Catalog Ingestion | `ziropart/importer.ts` | Permitted CSV / TSV / JSON catalog & price-break importer (validates rows, deduplicates MPNs, quarantines invalid prices, stores source URLs internally only, assigns/reuses `ZIRO-XXXXXX`) |
| Catalog Search & Store | `ziropart/catalog.ts` | Multi-criteria search & category/manufacturer/package/stock filtering over catalog items; stock KiCad symbol/footprint matcher |
| Public Projection | `ziropart/public_projection.ts` | Strips internal provenance (`sourceId`, `supplierSku`, `productUrl`, `rawRef`) before crossing any client/UI boundary |
| Storage & Backend Interface | `ziropart/backend.ts` | `ZiroPartBackend` interface + `MemoryZiroPartStore` for unit tests and offline composition |

---

## 3. Data Layer Schema (`supabase/migrations/20261207000000_ziropart.sql`)

```
parts (public read)                 sources (service-role only, tos_reviewed gate)
  id (uuid PK)                        id (text PK), type, enabled, tos_reviewed, cache_allowed,
  ziro_id ('ZIRO-XXXXXX' UNIQUE)      show_attribution, attribution_text, ttl_price_s, ttl_stock_s
  mpn, normalized_mpn, manufacturer
  category, package, description    supplier_products (service-role only)
  symbol_lib_id, footprint_lib_id     part_id -> parts, source_id -> sources,
  datasheet_url, image_url, specs     supplier_sku, product_url, match_source

price_current (internal provenance, service-role only)
  supplier_product_id PK, currency, price_breaks jsonb, stock_qty, stock_verified,
  updated_at, fetched_at, is_estimated, needs_review

public_part_pricing VIEW / RPC (client read)
  Exposes ONLY: ziro_id, mpn, manufacturer, category, package, symbol_lib_id,
  footprint_lib_id, unit/tier summary, currency, stock_qty (when verified), status,
  updated_at — NEVER source_id, supplier_sku, or product_url.

price_history / price_quarantine / price_reports / refresh_jobs (service-role / report insert)
```

---

## 4. Placement & BOM End-to-End Flow

```
[ZIROPART Catalog Dialog / Panel]
   │ Search (MPN / Value / Category / Package / Specs)
   │ Inspect Price Tiers (1+, 10+, 30+, 100+ when available) & Verified Stock
   │ Click [Place]
   ▼
[EESCHEMA_APP.PickFromZiroPart / PlaceSymbol Tool]
   │ Loads LibSymbol from hosted KiCad library (or fallback stub if custom/offline)
   │ Builds SymbolChooserResult + UserFields:
   │   Value, Footprint, Datasheet, Description, Manufacturer, MPN, ZiroPart
   ▼
[SCH_SYMBOL.fromPicked] ──► Places annotated symbol on Schematic Sheet (.kicad_sch)
   │                                │
   │                                ▼ (F8 Update PCB / BOM Export / ZiroPart BOM)
   │                         [buildBom + evaluateBomCost]
   └────────────────────────► Computes Unit Price, Tier, Subtotal, Missing/Estimated Status,
                              and Automatic Estimated Total Cost (no user budget input)
```

---

## 5. Initial Scope Boundaries
- **In Scope:** Component catalog & search, permitted CSV/TSV/JSON catalog import, KiCad library linking, schema + RLS SQL, validation/quarantine/freshness/currency engine, schematic placement with metadata preservation, BOM cost calculation & UI, unit/integration/build verification.
- **Out of Scope (Phase 1):** PCBA assembly pricing, live scraping of restricted websites, supplier checkout/cart APIs, fabrication pricing UI (may revisit PCB stackup hooks later only if needed).

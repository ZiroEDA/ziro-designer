# ZIROPART — Data Sources & Compliance Investigation

**Branch:** `price-engine`  
**Policy Constraint:** Do NOT use supplier APIs as primary price retrieval, do NOT use undocumented/private APIs, do NOT bypass anti-bot controls, and do NOT invent fake prices.

---

## 1. Repository Audit Findings

Inspection of `ziro-designer` (`designer/public/{symbols,footprints}/index.json`, `designer/src/libraryHosts.ts`, `common/`, `eeschema/`, `pcbnew/`) shows:
- The repository already contains hosted KiCad symbol library indexes and footprint library indexes (`designer/public/symbols/index.json`, `designer/public/footprints/index.json`).
- These indexes contain library names, symbol/footprint names, unit counts, and power-symbol flags **only**. They do **not** contain MPNs, manufacturers, prices, currencies, or stock counts.
- No distributor pricing CSV, API integration, or EasyEDA component catalog exists in the repository prior to `price-engine`.

---

## 2. Candidate Supplier Evaluation (Non-API vs Permitted Sources)

| Supplier | Open Bulk CSV / Public Catalog Feed? | Automated Product Page Scraping Allowed? | Price & Tiers / Currency / Stock Availability | Update Frequency | Assessment for ZiroPart |
|---|---|---|---|---|---|
| **LCSC** | No public unauthenticated full-catalog bulk CSV download; LCSC offers user BOM CSV tool workflows (`lcsc.com` BOM upload) and commercial APIs. | **Restricted** without authorization: Cloudflare / anti-bot protections and ToS harvesting clauses apply; `robots.txt` restricts automated mass extraction. | Tiers (typically 1+, 10+, 30+, 100+, etc.), USD/CNY, live stock in portal/B2B feeds. | Real-time in commercial channels. | Do **not** scrape without explicit written authorization. Support **authorized BOM/catalog CSV exports imported by the user/admin** cleanly into ZiroPart, with internal source attribution metadata hidden from end users. |
| **DigiKey** | No unrestricted public CSV dump of full catalog; users export quotes/myLists CSVs manually and authorized partners use commercial feeds / OAuth API. | **Prohibited** by DigiKey Terms of Use (`robots.txt` & bot mitigation prohibit headless/scripted scraping). | Full quantity breaks, USD & regional currencies, verified stock counts. | High frequency. | Do **not** scrape. Ingest via **authorized quote/catalog CSV import** (`CatalogImporter`) or formal partner feed when provisioned. |
| **Mouser** | No public full-catalog CSV feed; BOM tool / quote exports exist for logged-in customers, plus Search API. | **Prohibited** by Mouser Terms of Use against automated web scraping/harvesting. | Quantity price breaks, regional currencies, verified stock. | High frequency. | Do **not** scrape. Support only **user/admin-supplied authorized exports/feeds**. |
| **Farnell / element14** | No public open bulk catalog download; enterprise procurement partners can request scheduled XML/CSV catalog data feeds under commercial agreement. | **Prohibited** under site Terms of Use. | Quantity breaks, GBP/EUR/USD, regional stock. | Scheduled enterprise feed or transactional. | Eligible **only** under an explicit commercial/enterprise data-feed agreement (`FeedAdapter` with `tosReviewed = true`). |
| **RS Components** | No public bulk CSV download; supports B2B custom feeds / punchout for approved corporate accounts. | **Prohibited** under Terms of Use / anti-bot controls. | Quantity breaks, GBP/EUR/USD, stock. | Scheduled enterprise feed. | Eligible **only** under formal B2B feed agreement. |

### Aggregator & Manufacturer Notes
- Manufacturer websites (TI, ST, Microchip, Vishay, Yageo, Murata, etc.) may expose open mechanical/electrical datasheet metadata or parametric tables (checking per-site `robots.txt` and Terms before enabling any adapter), and **KiCad's own open GPL/CC-BY-SA libraries already present in ZIROEDA** provide verified schematic symbols, footprints, keywords, descriptions, and datasheet links where defined in `.kicad_sym`.

---

## 3. Practical Ingestion Strategy Implemented in ZiroPart

Because no public supplier permits unauthenticated bulk scraping and supplier APIs are excluded as the primary retrieval mechanism:

1. **Structural Catalog & Importer First (No Fake Pricing):**
   - ZiroPart includes a compliant, strict **Catalog Feed Importer** (`ziropart/importer.ts`) accepting standard delimited **CSV / TSV / JSON** component catalogs (e.g., authorized supplier catalog feeds, exported distributor BOM quotes, internal distributor price sheets, or curated KiCad+MPN+price manifests).
   - Required fields: MPN (or Manufacturer + Part identifier), optional internal source URL/SKU (stored internally, stripped from UI), currency, price breaks (`1+`, `10+`, `30+`, `100+`, etc.), stock count + explicit `stockVerified` flag, and timestamp.
   - Invalid/negative/malformed prices are **quarantined**, never coerced into fake values.
2. **Real KiCad Library Bridge (Unpriced Structural Catalog Entries):**
   - Existing ZIROEDA symbol libraries (`designer/public/symbols/index.json` + lazy `.kicad_sym` metadata like Datasheet, Footprint, Description, Keywords) can populate structural component entries paired with KiCad symbols/footprints.
   - Until paired with a permitted pricing feed/import, those entries clearly show **`Price unavailable`** and omit unverified stock rather than fabricating prices.
3. **Database & Worker Gate (`tos_reviewed` / `enabled`):**
   - In both Postgres (`supabase/migrations/20261207000000_ziropart.sql`) and `@ziroeda/ziropart`, any external source record is blocked from activation unless `tosReviewed === true` (`CHECK (NOT enabled OR tos_reviewed)`).
   - No test or production code path makes live HTTP requests to any supplier site.

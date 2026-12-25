# ZIROPART India Price Engine — Root Cause Analysis

## Symptom Observed
In the ZIROPART India BOM Price Engine modal:
- Country: `India (INR)`
- BOM items: `38`
- Required components: `72`
- Priced items: `0`
- Available items: `0`
- Match confidence: `No Match`
- Component cost: `Unavailable`

## Verified Root Causes (Source-Code Trace)
1. **Empty disconnected in-memory store (`designer/src/ziropart/store.ts`):**
   - `indianOffers` was initialized as `[]` and was never hydrated from IndexedDB.
   - `ensureZiroPartHydrated()` restored `imported_feeds` into `ZiroPartCatalog`, NOT into `indianOffers`.
   - `getIndianSupplierOffers()` returned only the empty `indianOffers` array instead of also reading INR offers already imported into `ZiroPartCatalog`.
2. **All live Indian supplier adapters disabled by policy (`ziropart/suppliers/indian_adapters.ts`):**
   - `RobuSupplierAdapter`, `RoboproSupplierAdapter`, and `SpareRoboSupplierAdapter` intentionally ship with `enabled: false, tosReviewed: false`.
   - Without an authorized imported feed or an approved server-side worker, `evaluateIndianBomCost()` received zero eligible offers.
3. **Missing shorthand EDA value normalization (`ziropart/matcher.ts`):**
   - Common KiCad/BOM shorthand values such as `100n` (no trailing `F`), `4u7`, `10u`, `4k7`, and `220R` returned `null` from `normalizeFarads()` / `normalizeOhms()`.
4. **Source URL exposure in UI (`designer/src/ziropart/ZiroPartBomModal.tsx`):**
   - The `Product` column rendered `<a href={line.productUrl}>View</a>` links in the user-facing table. Removed so URLs remain internal metadata only.

## Fixes Implemented
- Upgraded `ziropart/matcher.ts` to normalize shorthand capacitance (`100n`, `4u7`, `10u`, `100uF`, `4.7nF`) and resistance (`4k7`, `10k`, `220R`) values alongside exact MPN matching (`SM02B-SRSS-TB`, `RCLAMP0502BA`).
- Added `ziropart/india_feed.ts` with `parseIndianSupplierFeed()` and `extractInrOffersFromCatalog()`.
- Upgraded IndexedDB (`ziroeda-ziropart-v1` v2) in `designer/src/ziropart/store.ts` to persist `indian_offers`, hydrate them on load, and merge INR offers from `ZiroPartCatalog`.
- Added `ElectronicsCompSupplierAdapter`, `KtronSupplierAdapter`, and `QuartzComponentsSupplierAdapter` (all disabled by default pending ToS review).
- Added the **Import INR Feed** drawer inside `ZiroPartBomModal.tsx` and removed external source links from the UI table.

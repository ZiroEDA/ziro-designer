# BOM Extraction Implementation

## Changes Made
- **`ziropart/bom_extract.ts`:** Added `extractBomComponent()` covering component classification, alias-aware field extraction, electrical specs, datasheet sanitization, generic-symbol detection, and completeness validation.
- **`designer/src/ziropart/store.ts`:** Updated `getActiveSchBomRows()` to call `buildBom()` with strict procurement grouping: `['Value', 'Footprint', 'MPN', 'Manufacturer', 'ZiroPart', 'Package']`. Upstream `eeschema/exporters/bom.ts` defaults remain untouched to preserve KiCad parity tests.
- **`ziropart/india_pricing.ts`:** Skips supplier matching for `Insufficient Specifications` rows and preserves `voltageRating` and `supplierSku` on `ComponentMatchSpec`.
- **`designer/src/ziropart/ZiroPartBomModal.tsx`:** Updated the **BOM** tab to display `Reference`, `Component`, `Value`, `Manufacturer`, `MPN`, `Footprint`, `ZIROPART #`, `Qty`, `Completeness`, `Missing Specs`, and `Datasheet` (`Datasheet Unavailable` when absent).

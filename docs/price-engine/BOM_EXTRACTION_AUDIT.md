# BOM Extraction Audit

## Data Flow Traced
`SCH_SYMBOL` (`eeschema/types.ts`) → `buildBom()` (`eeschema/exporters/bom.ts`) → `getActiveSchBomRows()` (`designer/src/ziropart/store.ts`) → `extractBomComponent()` (`ziropart/bom_extract.ts`) → `evaluateIndianBomCost()` (`ziropart/india_pricing.ts`) → `ZiroPartBomModal.tsx`.

## Root Causes Found
1. **Unconfigured generic symbol values:** When a user places a bare `Device:R` symbol without editing its properties, the schematic stores `Value = "R"`, `Footprint = ""`, `MPN = ""`, and `Datasheet = "~"`. Showing `R` is accurate to the source data, not a parser bug—but previously it lacked completeness diagnostics and was passed directly to supplier matching.
2. **Over-broad default BOM grouping:** `buildBom()` defaults to `groupBy: ['Value', 'Footprint']` (`eeschema/exporters/bom.ts:38`). Two `10k` `0603` resistors with different MPNs would collapse into one row, dropping the second symbol's MPN, manufacturer, and datasheet.
3. **Limited field extraction in UI:** `ZiroPartBomModal.tsx` only read `Value`, `Footprint`, `Manufacturer`, `MPN`, and `ZiroPart`, ignoring `Datasheet`, `Description`, `SKU`, `Voltage`, `Power`, `Tolerance`, `Pitch`, `PinCount`, and `Dielectric`.

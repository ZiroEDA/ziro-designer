# BOM Component Data Validation

Every BOM row receives a `DataCompleteness` classification and a `missingFields` list before entering supplier matching.

## Statuses
- **`Complete`:** Has `MPN`, `Package`/`Footprint`, and all required category-specific fields.
- **`Partially Complete`:** Has meaningful electrical/package or MPN data, with some secondary fields missing.
- **`Insufficient Specifications`:** Generic placeholder value (e.g., `R`, `C`, `D`) with no MPN and no electrical value, or missing both `MPN` and `Package`/`Footprint`.

## Integration with Price Engine
- Rows marked `Insufficient Specifications` are **not** passed into supplier matching and display **`Insufficient Specifications`** instead of misleading approximate matches.
- Original project field values are never silently overwritten.

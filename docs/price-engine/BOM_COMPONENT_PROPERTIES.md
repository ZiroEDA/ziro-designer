# BOM Component Properties

Implemented in `ziropart/bom_extract.ts` via `extractBomComponent(row)`.

## Core Fields Extracted
- `refs`, `qty`, `dnp`
- `componentType` (`Resistor`, `Capacitor`, `Inductor`, `Diode`, `LED`, `Transistor`, `IC`, `Connector`, `Other`)
- `componentName`, `value`, `manufacturer`, `mpn`, `ziropartPartNumber`, `footprint`, `packageName`, `supplierSku`
- `datasheetUrl` (`null` when empty or KiCad placeholder `~`; preserves valid `http(s)://` URLs verbatim)

## Optional Electrical Specifications
Extracted strictly when present in symbol fields (never fabricated):
- `resistance`, `capacitance`, `inductance`
- `voltageRating`, `currentRating`, `powerRating`
- `tolerance`, `dielectric`, `pinCount`, `pitch`, `orientation`, `temperatureRange`, `technology`

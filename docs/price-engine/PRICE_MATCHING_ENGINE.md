# ZIROPART Component Matching Engine

Implemented in `ziropart/matcher.ts`.

## Matching Priority
1. **Manufacturer + Exact MPN** (`+100` score)
2. **Exact Supplier SKU** (`+95` score)
3. **Exact MPN** (`+85` score)
4. **Component Value** (`+35` score, including KiCad/European shorthand normalization)
5. **Package / Footprint** (`+30` SMD / `+25` THT)
6. **Electrical Voltage Rating** (`+15` when `candidateVoltage >= requiredVoltage`)
7. **Component Category** (`+10`)

## Safety Rejections (Hard `No Match`)
- SMD vs Through-Hole mismatch (e.g., `Resistor_SMD:R_0603_1608Metric` vs `Axial`).
- Incompatible SMD package size (e.g., `0603` vs `0805`).
- Insufficient capacitor/component voltage rating (e.g., `16V` required vs `6.3V` offer).

## Shorthand Notation Supported
- Capacitance: `100n` → `100nF`, `4u7` → `4.7µF`, `10u` → `10µF`, `100uF` → `100µF`, `4.7nF` → `4.7nF`.
- Resistance: `4k7` → `4.7kΩ`, `10k` → `10kΩ`, `220R` → `220Ω`, `1M` → `1MΩ`.
- Exact MPNs: `SM02B-SRSS-TB`, `RCLAMP0502BA` (normalized case-insensitively ignoring punctuation/spaces).

## Confidence Bands
- `Exact Match` (score >= 95, no user confirmation needed)
- `High Confidence` (score >= 65, no user confirmation needed)
- `Possible Match` (score >= 35 with value/package match, flagged `needsUserConfirmation: true`)
- `No Match`

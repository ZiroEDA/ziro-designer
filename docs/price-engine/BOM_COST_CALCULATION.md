# BOM Cost Calculation (INR)

Implemented in `ziropart/india_pricing.ts` using zero-dependency `bigint` fixed-point decimal arithmetic (`ziropart/decimal.ts`). Binary floating-point numbers are never used for currency math.

## Formulas
- **Unit-based pricing (`packQty === 1`):**
  - `purchaseQty = max(requiredQty, moq)`
  - `procurementCost = purchaseQty × unitPrice`
- **Pack-based pricing (`packQty > 1`):**
  - `purchasePacks = ceil(max(requiredQty, moq) / packQty)`
  - `purchaseQty = purchasePacks × packQty`
  - `unitPrice = packPrice / packQty`
  - `procurementCost = purchasePacks × packPrice`

## Example
- Required: `15` resistors
- Listing: Pack of `10` for `₹20`
- Result: `unitPrice = ₹2.00`, `purchasePacks = 2`, `purchaseQty = 20`, `procurementCost = ₹40.00`

## Honesty Rules
- Unmatched or unavailable prices are **never** treated as `₹0`.
- `GST` and `shipping` are **never** silently added unless explicitly verified on the supplier listing.
- The total is clearly labeled **Estimated Component Cost (INR)**.
- When no Indian supplier offer exists, the line shows:
  `"Indian supplier pricing is currently unavailable for this component."`

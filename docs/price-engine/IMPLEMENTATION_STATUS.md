# ZIROPART India Price Engine — Implementation Status

## Completed & Verified
- Automatic schematic BOM extraction with reference grouping and metadata retention (`ZiroPart`, `MPN`, `Manufacturer`, `Footprint`, `Value`).
- Persistent, immutable `ZP-000001`-style sequential ZIROPART Part Numbers (`ziropart/ziro_id.ts`, Supabase migration `20261207010000_ziropart_part_number.sql`).
- Shorthand-aware component matching engine (`ziropart/matcher.ts`) covering `100n`, `4u7`, `10u`, `100uF`, `4.7nF`, `SM02B-SRSS-TB`, `RCLAMP0502BA`, and safety rejections.
- Six Indian supplier adapters registered in `SupplierAdapterRegistry` (`robu`, `robopro`, `sparerobo`, `electronicscomp`, `ktron`, `quartzcomponents`) — all disabled by default pending ToS review.
- Authorized INR feed parser (`ziropart/india_feed.ts`) + IndexedDB persistence (`ziroeda-ziropart-v1` v2) + automatic merge with INR offers in `ZiroPartCatalog`.
- `ZiroPartBomModal.tsx` updated with **Import INR Feed** drawer, no external source links in the UI, INR (`₹`) display, supplier breakdown, and CSV export.
- Supabase migration `20261211000000_india_bom_price_engine.sql` extended with all six Indian suppliers.

## Honest Limitations
- **No live web scraping executes in the browser or without ToS approval.** Until an authorized supplier feed is imported (via **Import INR Feed**) or an approved server-side ingestion worker populates `ziropart_price_current`, live pricing remains `Unavailable`.
- **No fake or fabricated prices** are bundled or generated.
- Local environment runs offline-first in IndexedDB (`docker`, `supabase`, and `psql` are not installed locally).
- Automated tests use clearly labeled **fixture data**, not live scraped supplier prices.

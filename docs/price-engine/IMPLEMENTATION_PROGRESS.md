# ZIROPART Implementation Progress

**Branch:** `price-engine` (`cbdf64801`)

## Status Legend
- `[x]` Completed and verified
- `[ ]` Pending

## Milestones

- [x] **Phase 0/2 — Git Synchronization & Branch Setup:** Verified `origin/main` at `cbdf64801`, created and checked out `price-engine` without discarding local changes.
- [x] **Phase 1/4 — Repository Audit & Data Source Research:** Inspected schematic editor, `PanelSymbolChooser` / `DialogSymbolChooser`, `SCH_SYMBOL.fromPicked`, `buildBom` / `DIALOG_SYMBOL_FIELDS_TABLE`, `board_netlist_updater.ts`, `supabase/migrations/`, and non-API compliance across LCSC, DigiKey, Mouser, Farnell, RS Components.
- [x] **Phase 3/4 — `@ziroeda/ziropart` Core & Data Layer:** Implemented `ziropart/` (`decimal.ts`, `types.ts`, `ziro_id.ts`, `normalize.ts`, `freshness.ts`, `price_break.ts`, `validation.ts`, `public_projection.ts`, `importer.ts`, `catalog.ts`, `bom_cost.ts`, `backend.ts`), Supabase schema + RLS (`supabase/migrations/20261207000000_ziropart.sql`), and static RLS checks (`supabase/tests/rls_ziropart.sql`).
- [x] **Unique Part Number System (`ZP-XXXXXX`):** Implemented sequence-backed `ZiroPartSequenceAllocator` (`ZP-000001`, `ZP-000002`, ...), strict Manufacturer+MPN+Package+Specs deduplication, concurrency-safe `registerComponentAsync`, legacy backfill, and Supabase migration `supabase/migrations/20261207010000_ziropart_part_number.sql` (`ziropart_part_number_seq`, `ziropart_part_number`, immutability trigger, advisory-locked `register_ziropart_component` RPC).
- [x] **Phase 5 — ZIROPART UI Integration:** Added `designer/src/ziropart/{ziropart.css,store.ts,ZiroPartCatalogPanel.tsx,ZiroPartBomModal.tsx,ZiroPartDock.tsx}` and integrated `ZIROPART Catalog` tab into `DialogSymbolChooser` plus `ZiroPartDock` in `designer/src/App.tsx`.
- [x] **Phase 6 — Component Placement Integration:** Extended `PICKED_SYMBOL` / `SymbolChooserResult` / `SCH_SYMBOL.fromPicked` with `UserFields` (`Manufacturer`, `MPN`, `ZiroPart`) and added direct placement via `SchScriptApi`.
- [x] **Phase 7 — BOM Integration:** Wired `ZiroPartBomModal` into `EESCHEMA_APP` and `DIALOG_SYMBOL_FIELDS_TABLE`, calculating unit prices, tier breaks, subtotals, `ZP-XXXXXX` column, and Estimated Total automatically.
- [x] **Phase 9 — Verification & Local Server:**
  - Biome check (`0` errors on all 26 ZiroPart files)
  - `pnpm -r typecheck` (`0` errors across all workspace packages including `qa` and `designer`)
  - Vitest (`6/6` ZiroPart test files, `20/20` tests passing; parity tests in `sch_menubar`, `sch_toolbars`, `panel_bom_presets`, `symbol_chooser_initial_focus`, `sch_place_symbol_tool`, `build_BOM_from_board` passing)
  - Vite production build (`@ziroeda/designer` `tsc --noEmit && vite build` succeeded)
  - Local dev server started on `http://localhost:5173/`

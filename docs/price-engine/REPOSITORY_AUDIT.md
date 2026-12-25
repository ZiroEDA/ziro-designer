# ZIROEDA Repository Audit — ZiroPart & Price Engine

**Branch:** `price-engine` (branched from `main` at `cbdf64801`)  
**Repository:** `c:\Users\Kamal\Desktop\ZiroEDA\ziro-designer` (`https://github.com/KartikHariramani/ziro-designer.git`)

---

## 1. Architecture Overview

ZIROEDA (`ziro-designer`) is a browser-based KiCad-compatible EDA monorepo managed with `pnpm` workspaces (`pnpm@10.33.0`, TypeScript `^5.7.3`, React `18.3.1`, Vite `6.0.7`, Biome `^2.5.3`, Vitest `^3.0.5`).

Architectural invariants enforced by `STRUCTURE.md` and `PHILOSOPHY.md`:
- **Package isolation:** Core KiCad-mirroring engine packages (`common/`, `eeschema/`, `pcbnew/`, `cvpcb/`, `3d-viewer/`, `gerbview/`, `pagelayout_editor/`, `bitmap2component/`, `pcb_calculator/`, `libs/*`, `external/*`) **must never import `designer/`**. App-specific bridges live in `designer/src/editors/*` (e.g., `EESCHEMA_APP`, `PANEL_SYMBOL_CHOOSER_APP`, `PCBNEW_APP`).
- **KiCad file compatibility:** Native `.kicad_sch`, `.kicad_sym`, `.kicad_pcb`, `.kicad_mod`, `.kicad_pro`, and `.kicad_wks` files must remain strictly upstream-KiCad compatible. ZIROEDA stores component procurement attributes (`Manufacturer`, `MPN`, `ZiroPart`, `Datasheet`, `Footprint`, `Value`, `Description`) using standard KiCad symbol fields rather than custom S-expression tokens.
- **Offline-first PWA:** `designer/` builds a static PWA (`vite-plugin-pwa`, Workbox precache ceiling in `designer/src/App.tsx`). Projects live in IndexedDB (`designer/src/home/projectStore.ts`) and optionally sync to Supabase when auth/cloud env vars are configured.

---

## 2. Relevant Files and Directories

| Area | Path | Purpose |
|---|---|---|
| Workspace config | `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `biome.json` | Root scripts (`build`, `test`, `typecheck`, `lint`, `format`), strict TS flags, Biome rules |
| Web app shell | `designer/src/App.tsx`, `designer/src/main.tsx`, `designer/vite.config.ts` | Lazy editor mounts, `AiDock`, PWA config |
| Cloud & auth | `designer/src/cloud/backend.ts`, `designer/src/cloud/supabaseBackend.ts`, `designer/src/auth/supabaseClient.ts` | `CloudBackend` abstraction, AES-256-GCM E2EE sync, `authEnabled` env gate |
| Supabase SQL | `supabase/migrations/*.sql`, `supabase/tests/run_rls_tests.sh` | PostgreSQL tables, RLS policies, RPC functions, `pgTAP`/psql RLS tests |
| Serverless endpoints | `api/github/*.js`, `functions/api/github/*.js`, `vercel.json`, `wrangler.toml` | Portable ESM functions (Vercel + Cloudflare Pages via `toPagesFunction`) |
| Schematic model & tools | `eeschema/sch_symbol.ts`, `eeschema/picksymbol.ts`, `eeschema/tools/sch_drawing_tools.ts`, `eeschema/tools/mutate.ts`, `eeschema/sch_screen.ts` | `SCH_SYMBOL.fromPicked`, `PICKED_SYMBOL`, `PlaceSymbol` coroutine, `makeSymbol` |
| Schematic editor UI | `eeschema/sch_edit_frame_ui.tsx`, `eeschema/menubar.ts`, `eeschema/widgets/panel_symbol_chooser.tsx`, `designer/src/editors/schematic/{eeschema_app.tsx,symbol_chooser_app.tsx,dialogs/dialog_symbol_chooser.tsx}` | Schematic frame, menus, docked panes (`<DockSash>`), `DialogSymbolChooser`, `PanelSymbolChooser` |
| Hosted symbol/footprint libraries | `designer/src/libraryHosts.ts`, `designer/src/libraryPreload.ts`, `designer/src/libraryBundleStore.ts`, `designer/public/{symbols,footprints}/index.json` | R2-hosted `.kicad_sym` / `.kicad_mod` library index & bundles |
| BOM & fields | `eeschema/exporters/bom.ts`, `pcbnew/build_BOM_from_board.ts`, `eeschema/dialogs/dialog_symbol_fields_table.tsx`, `eeschema/dialogs/dialog_symbol_fields_table_base.tsx`, `common/settings/bom_settings.ts`, `common/template_fieldnames.ts` | `buildBom`, `buildBomFromBoard`, `DIALOG_SYMBOL_FIELDS_TABLE`, `BOM_PRESET`, `IP2581_BOM` (`mfg`, `MPN`, `dist`, `distPN`) |
| PCB model & stats | `pcbnew/board.ts`, `pcbnew/board_design_settings.ts`, `pcbnew/board_statistics.ts`, `pcbnew/board_statistics_report.ts`, `pcbnew/board_stackup_manager/board_stackup.ts` | Board geometry/layers/stackup/statistics (bare PCB fabrication hooks if ever added later) |
| AI assistant pane | `ai/ai_dock.tsx`, `ai/sch_bridge.ts`, `ai/pcb_bridge.ts`, `ai/app_bridge.ts` | Docked assistant pattern (`registerAiBridge`, `SchScriptApi`) |
| Tests | `qa/package.json`, `qa/vitest.config.ts`, `qa/unittests/**` | Unit & pseudo-browser tests (`pnpm -C qa test`) |

---

## 3. Existing Component Search Flow

There is **no** existing EasyEDA/LCSC-style electronic component catalog, MPN search, parametric filter, pricing table, or stock indicator in the repository.

What exists today:
1. `designer/public/symbols/index.json` and `designer/public/footprints/index.json` list KiCad stock symbol/footprint libraries (`name`, `count`, `names`, `power`, `units`) hosted on Cloudflare R2 (`designer/src/libraryHosts.ts`).
2. `PanelSymbolChooser` (`eeschema/widgets/panel_symbol_chooser.tsx`) renders a `LibTree` on the left and a `SymbolPreviewWidget` + `FootprintSelectWidget` + `FootprintPreviewWidget` on the right, talking to `designer/` through `PANEL_SYMBOL_CHOOSER_APP` (`designer/src/editors/schematic/symbol_chooser_app.tsx`).
3. Individual `.kicad_sym` libraries are fetched on demand (or preloaded via `libraryBundleStore.ts`) when the user expands/searches inside `PanelSymbolChooser`.

---

## 4. Existing Component Placement Flow

1. **Interactive Schematic Placement (`Place > Place Symbols`, hotkey `A`):**
   - `SCH_DRAWING_TOOLS::PlaceSymbol` (`eeschema/tools/sch_drawing_tools.ts:213-540`) invokes `m_frame.PickSymbolFromLibrary(...)`.
   - `SchEditFrame` (`eeschema/sch_edit_frame_ui.tsx:6738-6753`) renders `DialogSymbolChooser` (`designer/src/editors/schematic/dialogs/dialog_symbol_chooser.tsx`).
   - `DialogSymbolChooser` resolves `SymbolChooserResult` (`eeschema/picksymbol.ts:22-32`), which `chooserToPicked` (`eeschema/sch_edit_frame_ui.tsx:471-493`) converts into `PICKED_SYMBOL`.
   - `SCH_SYMBOL.fromPicked` (`eeschema/sch_symbol.ts:303-330`) constructs the `SCH_SYMBOL` and applies `aSel.Fields` (currently only updating the 5 mandatory `FIELD_T` fields: `Reference`, `Value`, `Footprint`, `Datasheet`, `Description`; custom fields are not yet applied in `fromPicked`).
   - `PlaceSymbol` attaches the symbol to the cursor preview, auto-annotates it, and commits on click via `SCH_COMMIT`.
2. **Programmatic Placement (`SchScriptApi` / `makeSymbol`):**
   - `eeschema/tools/mutate.ts` exports `placeSymbol`, `placeSymbolInstance`, `makeSymbol`, and `replaceSymbol` used by `ai/sch_bridge.ts`.

---

## 5. Existing BOM Flow

- `eeschema/exporters/bom.ts` (`buildBom`) iterates schematic sheets, groups symbols by identical fields + DNP status (excluding symbols marked `exclude_from_bom`), sorts reference lists, and emits `BomRow[]` (`{ refs, qty, fields, dnp }`).
- `pcbnew/build_BOM_from_board.ts` (`buildBomFromBoard`) provides equivalent grouping from `BOARD` footprints.
- `DIALOG_SYMBOL_FIELDS_TABLE` (`eeschema/dialogs/dialog_symbol_fields_table.tsx` & `_base.tsx`), opened via `Tools > Generate Bill of Materials...` (`eeschema/menubar.ts:322`) or toolbar `bom`, lets users inspect/edit fields, group symbols, preview delimited CSV text, and download the exported BOM via `onOutputFile`.
- `common/template_fieldnames.ts` defines standard IPC-2581 fields (`mfg`, `MPN`, `dist`, `distPN`), confirming `Manufacturer` / `MPN` compatibility.
- **Gap:** None of the BOM views or exporters perform MPN/ZiroPart lookup, currency conversion, quantity price-break tier lookup, unit/extended cost calculation, missing-price flagging, or total estimated BOM calculation.

---

## 6. Existing Pricing, APIs, Fallbacks & Caches

- **None exist.** Searches across `designer/`, `eeschema/`, `pcbnew/`, `common/`, `api/`, and `functions/` confirm zero supplier API calls, zero pricing engines, zero supplier scrapers, and zero fallback price generators.
- All prior mentions of `easyeda` in `designer/src` relate solely to importing EasyEDA Std/Pro project files (`designer/src/home/import_project.ts`), cloud project list style comments (`designer/src/cloud/catalog.ts`), and hash routing (`designer/src/nav/route.ts`).

---

## 7. Integration Points & Risks

### Clean Integration Points
1. New workspace package `ziropart/` (`@ziroeda/ziropart`) holding pure domain logic (ZIRO IDs, catalog storage/search, non-API feed ingestion/import, price normalization, currency handling, quantity price breaks, validation/quarantine, freshness, BOM cost rollup, public projection hiding source links/names).
2. Supabase SQL schema & RLS migration `supabase/migrations/*_ziropart.sql` + `supabase/tests/rls_ziropart.sql` following existing security patterns (provenance tables restricted from anonymous/authenticated clients; only public pricing/catalog exposed safely).
3. Placement hook in `PICKED_SYMBOL` / `SCH_SYMBOL.fromPicked` (`eeschema/picksymbol.ts`, `eeschema/sch_screen.ts`, `eeschema/sch_symbol.ts`, `eeschema/sch_edit_frame_ui.tsx`) adding optional `UserFields` so ZiroPart parts attach `Manufacturer`, `MPN`, `ZiroPart`, `Datasheet`, `Footprint`, `Value`, and `Description` cleanly.
4. Catalog & BOM Cost UI injected from `designer/` (following the `DialogSymbolChooser` / `PanelSymbolChooser` / `AiDock` inversion pattern so `eeschema` never imports `designer/`), integrated into:
   - Schematic Editor `Choose Symbol` / **ZIROPART Component Catalog** (search, category filter, specs, symbol/footprint preview, expected price tiers `1+`/`10+`/`30+`/`100+` when supported, verified stock only, feed import tool, **Place** action into `PlaceSymbol` cursor/canvas), and
   - **BOM Cost & Pricing** view wired alongside/inside the Schematic Editor BOM workflow (`Tools > Generate Bill of Materials...` and quick **BOM Cost** action) computing line unit price, tier used, subtotal, missing-price status, and Estimated Total without any user budget input.

### Key Risks & Mitigations
- **Legal/ToS supplier restrictions:** Major suppliers forbid unpermitted scraping (`DATA_SOURCES.md`). Mitigation: ZiroPart uses **non-API catalog imports / permitted structured feeds** only, stores source metadata strictly internally (never in public UI/API), gates automated fetch adapters behind explicit `tosReviewed && robotsAllowed && enabled` assertions, and **never invents fake prices** (`Price unavailable` shown whenever verified/imported data is absent).
- **Offline / No-Supabase mode:** `authEnabled` is `false` locally without env vars. Mitigation: `@ziroeda/ziropart` works 100% locally using IndexedDB / in-memory catalog store backed by authorized catalog imports + real KiCad library mapping, while sharing exact schemas with Supabase.
- **PWA Precaching & Circular Deps:** Follow `STRUCTURE.md` dependency direction (`@ziroeda/ziropart` imports only tiny `decimal.js` arithmetic or zero UI deps; `designer/` hosts React catalog/BOM views and wires them via `EESCHEMA_APP`).
- **Windows CRLF vs Biome:** Upstream files on Windows checkout have CRLF (`␍`), so Biome checks must run against touched ZiroPart paths rather than reformatting unrelated upstream files.

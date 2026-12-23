// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The SCH_ITEM `Plot` family - LIB_SYMBOL::Plot / PlotFields, SCH_SHAPE, SCH_PIN (PlotPinType,
 * PlotPinTexts), SCH_FIELD, SCH_TEXT, SCH_TEXTBOX - checked against KiCad's own output.
 *
 * `golden/` is `kicad-cli sym export svg -t _builtin_default` (10.0.6) of plot_symbols.kicad_sym,
 * symbols picked from the installed libraries to cover every shape, every pin decoration, text,
 * text boxes, multi-unit and De Morgan, plus one written here, EDGE_OUTSIDE: pin names outside
 * the body, non-logic pins both ways, a size-0 name and a size-0 number, and a dashed outline
 * drawn before the pins (the pen must be back to solid for them); `golden_hidden/` adds `--include-hidden-pins
 * --include-hidden-fields` for two of them. This replays `EESCHEMA_JOBS_HANDLER::doSymExportSvg`
 * (eeschema_jobs_handler.cpp:967) - eeschema/eeschema_jobs_handler.ts - and compares the documents byte for byte, the
 * date in `<title>` taken from the golden.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { LIB_SYMBOL } from '@ziroeda/eeschema/lib_symbol.js';
import { SCH_IO_KICAD_SEXPR_PARSER } from '@ziroeda/eeschema/sch_io/kicad_sexpr/sch_io_kicad_sexpr_parser.js';
import { symbolUnitSvg } from '@ziroeda/eeschema/eeschema_jobs_handler.js';

const DIR = fileURLToPath(new URL('../../data/eeschema/plot_symbol_svg/', import.meta.url));

const symbols = new Map<string, LIB_SYMBOL>();
new SCH_IO_KICAD_SEXPR_PARSER(
  readFileSync(`${DIR}plot_symbols.kicad_sym`, 'utf8'),
  'plot_symbols.kicad_sym',
).ParseLib(symbols);

/** `<title>... date 2026-10-24T06:37:12 </title>` as the local time SVG_PLOTTER printed. */
function goldenDate(aSvg: string): Date {
  const m = /date (\d+)-(\d+)-(\d+)T(\d+):(\d+):(\d+)/.exec(aSvg)!;
  return new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!);
}

for (const [folder, hidden] of [
  ['golden', false],
  ['golden_hidden', true],
] as const) {
  describe(`${folder}: kicad-cli sym export svg`, () => {
    for (const file of readdirSync(`${DIR}${folder}`).sort()) {
      // Ohmmeter's text item is "Ω" (U+03A9), which newstroke_font.ts carries since it took every
      // block before CJK: its strokes are KiCad's, not the '?' they fell back to.
      it(file, () => {
        const m = /^(.+)_unit(\d+)(_demorgan)?\.svg$/.exec(file)!;
        const symbol = symbols.get(m[1]!)!;
        const golden = readFileSync(`${DIR}${folder}/${file}`, 'utf8');

        const ours = symbolUnitSvg(symbol, +m[2]!, m[3] ? 2 : 1, file, goldenDate(golden), hidden);

        expect(ours).toBe(golden);
      });
    }
  });
}

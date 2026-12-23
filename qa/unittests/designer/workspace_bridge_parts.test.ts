// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The workspace's Libraries and Modules pages (designer/src/workspace_bridge/parts.ts): the parts
 * inside the account's library folders, their pictures, and deleting and downloading them.
 *
 * Edits are on the text: deleting a symbol must leave every other byte of its library as it was,
 * and a symbol's picture is kicad-cli's `sym export svg` of it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  cropToContent,
  listParts,
  type PartFile,
  partDeletion,
  partDownload,
  partSvg,
  scanSymbols,
  symbolsOnly,
  withoutSymbol,
} from '@ziroeda/designer/src/workspace_bridge/parts.js';

const DATA = resolve(__dirname, '../../data');

/**
 * A library with a derived symbol, and strings holding a lone bracket and an escaped quote: a
 * scan that counted brackets inside strings would end "Base" and "Other" in the wrong place.
 */
const BASE = `(symbol "Base"
\t\t(property "Value" "Base (a \\"q\\"")
\t\t(symbol "Base_0_1"
\t\t\t(rectangle (start -1 1) (end 1 -1))
\t\t)
\t)`;
const CHILD = `(symbol "Child"
\t\t(extends "Base")
\t\t(property "Value" "Child")
\t)`;
const OTHER = `(symbol "Other"
\t\t(property "Value" "x)")
\t)`;
const LIB = `(kicad_symbol_lib
\t(version 20241209)
\t(generator "kicad_symbol_editor")
\t(generator_version "9.0")
\t${BASE}
\t${CHILD}
\t${OTHER}
)
`;

const files = (m: Record<string, string | Uint8Array>): PartFile[] =>
  Object.entries(m).map(([name, v]) => ({ name, size: v.length, modified: 7 }));
const reader =
  (m: Record<string, string | Uint8Array>) =>
  async (n: string): Promise<string | null> => {
    const v = m[n];
    return v === undefined ? null : typeof v === 'string' ? v : new TextDecoder().decode(v);
  };

describe('symbols in a library file', () => {
  it('finds each top-level symbol, past brackets and quotes inside strings', () => {
    expect(scanSymbols(LIB).map((s) => [s.name, s.extends ?? null])).toEqual([
      ['Base', null],
      ['Child', 'Base'],
      ['Other', null],
    ]);
    // each span is exactly the symbol's own text, as written above
    expect(scanSymbols(LIB).map((s) => LIB.slice(s.start, s.end))).toEqual([BASE, CHILD, OTHER]);
  });

  it('deleting one leaves every other byte as it was', () => {
    // the symbol, its indent and its newline - nothing else
    expect(withoutSymbol(LIB, 'Other')).toBe(LIB.replace(`\t${OTHER}\n`, ''));
    expect(withoutSymbol(LIB, 'Child')).toBe(LIB.replace(`\t${CHILD}\n`, ''));
  });

  it('will not leave a derived symbol without its parent', () => {
    expect(() => withoutSymbol(LIB, 'Base')).toThrow(/"Child" is derived from "Base"/);
    expect(() => withoutSymbol(LIB, 'Nope')).toThrow(/not in this library/);
  });

  it('one symbol on its own keeps the header, and brings its parent', () => {
    const one = symbolsOnly(LIB, ['Child']);
    expect(one.startsWith('(kicad_symbol_lib\n\t(version 20241209)')).toBe(true);
    expect(scanSymbols(one).map((s) => s.name)).toEqual(['Base', 'Child']);
    expect(one.trimEnd().endsWith(')')).toBe(true);
    expect(scanSymbols(symbolsOnly(LIB, ['Other'])).map((s) => s.name)).toEqual(['Other']);
  });
});

describe('the parts of each kind of folder', () => {
  it('lists symbols from a library file and from a folder library', async () => {
    const m = {
      'Mine.kicad_sym': LIB,
      'Split.kicad_symdir/Solo.kicad_sym': '(kicad_symbol_lib\n\t(symbol "Solo"\n\t)\n)\n',
      'notes.txt': 'x',
    };
    const parts = await listParts('symbols', files(m), reader(m));
    expect(parts.map((p) => [p.lib, p.name, p.extends ?? null])).toEqual([
      ['Mine.kicad_sym', 'Base', null],
      ['Mine.kicad_sym', 'Child', 'Base'],
      ['Mine.kicad_sym', 'Other', null],
      ['Split.kicad_symdir', 'Solo', null],
    ]);
  });

  it('lists footprints, models and design blocks, and what each block draws', async () => {
    const m = {
      'Mine.pretty/R_0603.kicad_mod': '(footprint "R_0603")',
      'Mine.pretty/notes.txt': 'x',
      'board.step': 'x',
      'Pkg.3dshapes/QFN.wrl': 'x',
      'Blocks.kicad_blocks/Amp.kicad_block/Amp.kicad_sch': 'x',
      'Blocks.kicad_blocks/Amp.kicad_block/Amp.json': '{}',
      'Blocks.kicad_blocks/Usb.kicad_block/Usb.kicad_pcb': 'x',
    };
    const fp = await listParts('footprints', files(m), reader(m));
    expect(fp.map((p) => [p.lib, p.name])).toEqual([['Mine.pretty', 'R_0603']]);
    const models = await listParts('models3d', files(m), reader(m));
    expect(models.map((p) => [p.lib, p.name])).toEqual([
      ['', 'board.step'],
      ['Pkg.3dshapes', 'QFN.wrl'],
    ]);
    const blocks = await listParts('designBlocks', files(m), reader(m));
    expect(blocks.map((p) => [p.name, !!p.schematic, !!p.board])).toEqual([
      ['Amp', true, false],
      ['Usb', false, true],
    ]);
  });
});

describe('deleting and downloading parts', () => {
  const m = {
    'Mine.kicad_sym': LIB,
    'Mine.pretty/R_0603.kicad_mod': '(footprint "R_0603")',
    'Blocks.kicad_blocks/Amp.kicad_block/Amp.kicad_sch': 'x',
  };

  it('deletes a parent with its child in one go, but not a parent alone', async () => {
    const both = await partDeletion(
      'symbols',
      [
        { lib: 'Mine.kicad_sym', name: 'Base' },
        { lib: 'Mine.kicad_sym', name: 'Child' },
      ],
      files(m),
      reader(m),
    );
    const text = new TextDecoder().decode(both.write[0]!.bytes);
    expect(scanSymbols(text).map((s) => s.name)).toEqual(['Other']);
    await expect(
      partDeletion('symbols', [{ lib: 'Mine.kicad_sym', name: 'Base' }], files(m), reader(m)),
    ).rejects.toThrow(/derived from/);
  });

  it('removes a footprint file and a whole design block folder', async () => {
    const fp = await partDeletion(
      'footprints',
      [{ lib: 'Mine.pretty', name: 'R_0603' }],
      files(m),
      reader(m),
    );
    expect(fp).toEqual({ write: [], remove: ['Mine.pretty/R_0603.kicad_mod'] });
    const b = await partDeletion(
      'designBlocks',
      [{ lib: 'Blocks.kicad_blocks', name: 'Amp' }],
      files(m),
      reader(m),
    );
    expect(b.remove).toEqual(['Blocks.kicad_blocks/Amp.kicad_block']);
    await expect(
      partDeletion('footprints', [{ lib: 'Mine.pretty', name: 'Gone' }], files(m), reader(m)),
    ).rejects.toThrow(/not in your library/);
  });

  it('downloads one part as its own file, several as one zip', async () => {
    const bytes = async (n: string) => {
      const v = (m as Record<string, string>)[n];
      return v === undefined ? null : new TextEncoder().encode(v);
    };
    const zip = (e: Record<string, Uint8Array>) =>
      new TextEncoder().encode(Object.keys(e).sort().join(','));
    const one = await partDownload(
      'symbols',
      [{ lib: 'Mine.kicad_sym', name: 'Other' }],
      files(m),
      bytes,
      zip,
    );
    expect(one.name).toBe('Other.kicad_sym');
    expect(scanSymbols(new TextDecoder().decode(one.bytes)).map((s) => s.name)).toEqual(['Other']);
    const fp = await partDownload(
      'footprints',
      [{ lib: 'Mine.pretty', name: 'R_0603' }],
      files(m),
      bytes,
      zip,
    );
    expect(fp.name).toBe('R_0603.kicad_mod');
    const block = await partDownload(
      'designBlocks',
      [{ lib: 'Blocks.kicad_blocks', name: 'Amp' }],
      files(m),
      bytes,
      zip,
    );
    expect(block.name).toBe('Amp.zip');
    expect(new TextDecoder().decode(block.bytes)).toBe(
      'Blocks.kicad_blocks/Amp.kicad_block/Amp.kicad_sch',
    );
  });
});

describe('pictures', () => {
  it("a symbol's is kicad-cli's sym export svg of it", async () => {
    const lib = readFileSync(
      resolve(DATA, 'eeschema/plot_symbol_svg/plot_symbols.kicad_sym'),
      'utf8',
    );
    const golden = readFileSync(
      resolve(DATA, 'eeschema/plot_symbol_svg/golden/R_unit1.svg'),
      'utf8',
    );
    const m = { 'Mine.kicad_sym': lib };
    const svg = await partSvg('symbols', { lib: 'Mine.kicad_sym', name: 'R' }, files(m), reader(m));
    // the same document, but for the <title>'s file name and date
    const body = (s: string) => s.replace(/<title>.*<\/title>/, '');
    expect(body(svg!)).toBe(body(golden));
  });

  it("a footprint's is drawn on a board of its own, fit to it", async () => {
    const fp = readFileSync(resolve(DATA, 'custom_pads_1pin.kicad_mod'), 'utf8');
    const m = { 'Mine.pretty/Pad.kicad_mod': fp };
    const svg = await partSvg(
      'footprints',
      { lib: 'Mine.pretty', name: 'Pad' },
      files(m),
      reader(m),
    );
    expect(svg).toContain('<path');
    const box = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg!)!;
    // a pad or two, not an A4 page
    expect(Number(box[1])).toBeLessThan(40);
    expect(Number(box[2])).toBeLessThan(40);
  }, 60_000);

  it("a design block's is its schematic, drawn in to what is on it", async () => {
    const sch = readFileSync(resolve(DATA, 'eeschema/plot_sheet/sheet.kicad_sch'), 'utf8');
    const m = { 'B.kicad_blocks/Amp.kicad_block/Amp.kicad_sch': sch };
    const svg = await partSvg(
      'designBlocks',
      { lib: 'B.kicad_blocks', name: 'Amp' },
      files(m),
      reader(m),
    );
    const box = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg!)!;
    expect(Number(box[1])).toBeLessThan(297);
    expect(svg).toContain('<path');
  }, 60_000);

  it('cropping keeps what is drawn and drops the page around it', () => {
    const page =
      '<svg width="297mm" height="210mm" viewBox="0.0000 0.0000 297.0000 210.0000">' +
      '<rect x="0.0000" y="0.0000" width="297.0000" height="210.0000" />' +
      '<path d="M100 50\nL120 60\n" /></svg>';
    const out = cropToContent(page, 0);
    expect(out).toContain('viewBox="100.0000 50.0000 20.0000 10.0000"');
    expect(out).toContain('width="20.0000mm" height="10.0000mm"');
  });
});

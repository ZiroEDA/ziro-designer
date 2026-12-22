// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The workspace's Libraries and Modules pages: the account's library folders, one row per
 * library, as the designer's file manager holds them.
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { libraryEntries } from '@ziroeda/designer/src/workspace_bridge/handlers.js';

const f = (name: string, size: number, modified: number) => ({ name, size, modified });

describe('libraryEntries', () => {
  it('one row per top-level entry, a folder counting what it holds directly', () => {
    expect(
      libraryEntries([
        // the newest first, so "modified" has to be the latest and not the last listed
        f('Mine.pretty/C_0402.kicad_mod', 200, 9),
        f('Mine.pretty/R_0402.kicad_mod', 300, 5),
        f('Mine.kicad_sym', 1000, 3),
        // a design block is itself a folder: one block, two files
        f('Blocks.kicad_blocks/psu.kicad_block/psu.kicad_sch', 50, 1),
        f('Blocks.kicad_blocks/psu.kicad_block/psu.json', 10, 2),
        f('Blocks.kicad_blocks/led.kicad_block/led.kicad_sch', 40, 7),
      ]),
    ).toEqual([
      { name: 'Blocks.kicad_blocks', folder: true, items: 2, bytes: 100, modified: 7 },
      { name: 'Mine.kicad_sym', folder: false, items: null, bytes: 1000, modified: 3 },
      { name: 'Mine.pretty', folder: true, items: 2, bytes: 500, modified: 9 },
    ]);
  });

  it('orders by codepoint, so capitals come first as in the file manager', () => {
    expect(
      libraryEntries([f('b.step', 1, 1), f('A.step', 1, 1), f('a.step', 1, 1)]).map((e) => e.name),
    ).toEqual(['A.step', 'a.step', 'b.step']);
  });

  it('an empty folder lists nothing', () => {
    expect(libraryEntries([])).toEqual([]);
  });
});

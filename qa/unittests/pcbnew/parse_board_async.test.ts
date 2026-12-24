// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * `ParseBoardAsync`: the board parser run in time slices, handing the thread back at upstream's
 * `checkpoint()` - the top of each of the board's top-level items - so a large board read on the
 * window's thread does not freeze it. The board it reads is the one `ParseBoard` reads.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FormatBoard,
  ParseBoard,
  ParseBoardAsync,
} from '@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js';

const TEXT = readFileSync(
  resolve(__dirname, '../../data/pcbnew/resave/StickHub_kicad_cli.kicad_pcb'),
  'utf8',
);

/**
 * The `(kicad_pcb …)` list's own items, counted from the text alone: each opening bracket one
 * level in. Quoted strings may hold brackets, and quotes escaped with a backslash.
 */
function topLevelItems(text: string): number {
  let depth = 0,
    items = 0,
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '(') {
      depth++;
      if (depth === 2) items++;
    } else if (c === ')') depth--;
  }
  return items;
}

describe('ParseBoardAsync', () => {
  it('reads the board ParseBoard reads', async () => {
    const board = await ParseBoardAsync(TEXT, async () => undefined);
    expect(board).not.toBeNull();
    expect(FormatBoard(board!)).toBe(FormatBoard(ParseBoard(TEXT)));
  });

  it('hands the thread back at every checkpoint - each top-level item after the header - given no budget', async () => {
    let yields = 0;
    await ParseBoardAsync(
      TEXT,
      async () => {
        yields++;
      },
      () => false,
      0,
    );
    expect(topLevelItems(TEXT)).toBeGreaterThan(100);
    // The first item, `(version …)`, is parseHeader's, read before the items' loop.
    expect(TEXT).toMatch(/^\(kicad_pcb\s*\(version /);
    expect(yields).toBe(topLevelItems(TEXT) - 1);
  });

  it('keeps the thread until its budget has gone by', async () => {
    let yields = 0;
    await ParseBoardAsync(
      TEXT,
      async () => {
        yields++;
      },
      () => false,
      1e9,
    );
    expect(yields).toBe(0);
  });

  it('stops at the checkpoint where it is told to', async () => {
    let yields = 0;
    const board = await ParseBoardAsync(
      TEXT,
      async () => {
        yields++;
      },
      () => yields === 3,
      0,
    );
    expect(board).toBeNull();
    expect(yields).toBe(3);
  });

  it('refuses a footprint file, as ParseBoard does', async () => {
    const fp = '(footprint "R" (version 20241229) (generator "pcbnew") (layer "F.Cu"))';
    expect(() => ParseBoard(fp)).toThrow('Not a board file');
    await expect(ParseBoardAsync(fp, async () => undefined)).rejects.toThrow('Not a board file');
  });
});

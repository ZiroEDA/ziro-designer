// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * What Order PCB gives a manufacturer: the board's size as priced, and a zip of the Gerbers and
 * drill files under the names fabs ask KiCad users for. That the bytes of a Gerber are KiCad's is
 * fab_outputs_real_boards_oracle's; this is which files, and that none is missing.
 */
import { readFileSync } from 'node:fs';
import { unzipSync } from '../../../designer/node_modules/fflate/esm/index.mjs';
import { describe, expect, it } from 'vitest';
import {
  boardBaseName,
  boardFacts,
  fabFiles,
  fabZip,
} from '@ziroeda/designer/src/order/fab_files.js';
import { ParseBoard } from '@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js';

const load = (aName: string) =>
  ParseBoard(
    readFileSync(
      new URL(`../../data/pcbnew/resave/${aName}.kicad_pcb`, import.meta.url).pathname,
      'utf8',
    ),
  );

const rect = (aLine: number, aClosed = true): string => {
  const pts = [
    [10, 10],
    [78.6, 10],
    [78.6, 63.3],
    [10, 63.3],
    [10, 10],
  ];
  const lines = pts
    .slice(1, aClosed ? undefined : -1)
    .map(
      (p, i) =>
        `(gr_line (start ${pts[i]!.join(' ')}) (end ${p.join(' ')}) (stroke (width ${aLine}) (type default)) (layer "Edge.Cuts"))`,
    );
  return `(kicad_pcb (version 20241229) (generator "pcbnew") (general (thickness 1.6)) (paper "A4")
    (layers (0 "F.Cu" signal) (4 "In1.Cu" signal) (6 "In2.Cu" signal) (2 "B.Cu" signal) (25 "Edge.Cuts" user))
    (net 0 "") ${lines.join('\n')})`;
};

describe('the board as a manufacturer prices it', () => {
  it('is the outline, whatever the width of the line it is drawn with', () => {
    const want = { widthMm: 68.6, heightMm: 53.3, layers: 4 };
    expect(boardFacts(ParseBoard(rect(0.05)))).toEqual(want);
    expect(boardFacts(ParseBoard(rect(2)))).toEqual(want);
  });
  it('is nothing without a closed outline', () => {
    expect(boardFacts(ParseBoard(rect(0.05, false)))).toBeNull();
  });
});

describe('the files a manufacturer is given', () => {
  const board = load('ecc83-pp');
  const before = board.GetFileName();
  const files = fabFiles(board, 'demos/ecc83-pp.kicad_pcb');

  it('are every copper, mask, silkscreen, paste and outline layer, and both drill files', () => {
    // This board calls its copper layers top_cu and bottom_cu; KiCad names a file after the layer.
    expect([...files.keys()].sort()).toEqual([
      'ecc83-pp-B_Mask.gbs',
      'ecc83-pp-B_Paste.gbp',
      'ecc83-pp-B_Silkscreen.gbo',
      'ecc83-pp-Edge_Cuts.gm1',
      'ecc83-pp-F_Mask.gts',
      'ecc83-pp-F_Paste.gtp',
      'ecc83-pp-F_Silkscreen.gto',
      'ecc83-pp-NPTH.drl',
      'ecc83-pp-PTH.drl',
      'ecc83-pp-bottom_cu.gbl',
      'ecc83-pp-top_cu.gtl',
    ]);
  });
  it('are whole Gerbers in 4.6 mm and Excellon in mm', () => {
    for (const [name, bytes] of files) {
      const text = new TextDecoder().decode(bytes);
      if (name.endsWith('.drl')) {
        expect(text).toContain('METRIC');
        expect(text.trimEnd().endsWith('M30')).toBe(true);
      } else {
        expect(text).toContain('%FSLAX46Y46*%');
        expect(text).toContain('%MOMM*%');
        expect(text.trimEnd().endsWith('M02*')).toBe(true);
      }
    }
  });
  it('have the inner copper of a 4-layer board', () => {
    const names = [...fabFiles(ParseBoard(rect(0.05)), 'four.kicad_pcb').keys()];
    expect(names).toEqual(expect.arrayContaining(['four-In1_Cu.g1', 'four-In2_Cu.g2']));
  });
  it('leave the board as it was', () => {
    expect(board.GetFileName()).toBe(before);
  });
  it('travel as one flat zip named after the board', () => {
    const zip = fabZip(board, 'demos/ecc83-pp.kicad_pcb');
    expect(zip.name).toBe('ecc83-pp-gerbers.zip');
    expect(Object.keys(unzipSync(zip.bytes)).sort()).toEqual([...files.keys()].sort());
    expect(boardBaseName('')).toBe('board');
  });
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The router's routed-path length, against lengths KiCad measured itself.
 *
 * A saved tuning pattern records what KiCad's own placer read when it finished
 * (`last_tuning_length`, `last_tuning`), beside the tracks it left behind. So
 * the expectations here are KiCad's answers, read off its test boards.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { BOARD } from '@ziroeda/pcbnew/board.js';
import { ParseBoard } from '@ziroeda/pcbnew/pcb_io/kicad_sexpr/pcb_io_kicad_sexpr.js';
import type { PCB_TRACK } from '@ziroeda/pcbnew/pcb_track.js';
import { setRouterIface, type PnsBoardItem } from '@ziroeda/pcbnew/router/pns_item.js';
import { PNS_KICAD_IFACE } from '@ziroeda/pcbnew/router/pns_kicad_iface.js';
import { PnsNode } from '@ziroeda/pcbnew/router/pns_node.js';
import { PnsTopology } from '@ziroeda/pcbnew/router/pns_topology.js';

const DATA = new URL('../../data/pcbnew/', import.meta.url);

function load(aName: string): BOARD {
  const b = ParseBoard(readFileSync(new URL(`${aName}.kicad_pcb`, DATA), 'utf8'));
  b.BuildConnectivity();
  return b;
}

/** `lineLength` as the placers ask for it: the tuning path, plus both pad-to-die lengths. */
function routedLength(aBoard: BOARD, aTrack: PCB_TRACK): number {
  const iface = new PNS_KICAD_IFACE(aBoard);
  setRouterIface(iface);

  const node = new PnsNode();
  node.beginBulkAdd();
  iface.syncWorld(node);
  node.finalizeBulkAdd();
  node.fixupVirtualVias();

  const item = node.findItemByParent(aTrack as unknown as PnsBoardItem)!;
  const t = new PnsTopology(node).assembleTuningPath(iface.tuningHost, item);

  return (
    (t.startPad?.getPadToDie() ?? 0) +
    (t.endPad?.getPadToDie() ?? 0) +
    iface.calculateRoutedPathLength(t.path, t.startPad, t.endPad, null)
  );
}

/** The track of `aNet` that some tuning pattern owns. */
function tunedTrack(aBoard: BOARD, aNet: string): PCB_TRACK {
  for (const g of aBoard.Generators())
    for (const i of g.GetItems()) {
      const t = i as unknown as PCB_TRACK;
      if (t.GetNetname() === aNet) return t;
    }

  throw new Error(`no tuned track on ${aNet}`);
}

describe('CalculateRoutedPathLength against KiCad', () => {
  it('reads the length KiCad stored to the nanometre, give or take one rounding', () => {
    // (last_tuning_length 42.717283), the longer lane of the pair.
    const b = load('diff_pair_uncoupled_tuning_drc');
    const longest = Math.max(
      routedLength(b, tunedTrack(b, '/DIFF_P')),
      routedLength(b, tunedTrack(b, '/DIFF_N')),
    );

    expect(Math.abs(longest - 42717283)).toBeLessThanOrEqual(1);
  });

  it.each([
    // (last_tuning "45.0000 mm (tuned)") and "75.9800 mm (too short)": four decimals.
    ['test_proj', '/TEST1_P', 45_000_000],
    ['tuning_generators_load_save', '', 75_980_000],
    // (last_tuning "3000.00 mils (tuned)")
    ['issue22536', 'Net-(J1-Pin_1)', 76_200_000],
  ])('%s %s', (aName, aNet, aLength) => {
    const b = load(aName);

    expect(Math.abs(routedLength(b, tunedTrack(b, aNet)) - aLength)).toBeLessThanOrEqual(50);
  });
});

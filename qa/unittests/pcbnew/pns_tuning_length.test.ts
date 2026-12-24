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
import type { PAD } from '@ziroeda/pcbnew/pad.js';
import type { PCB_TRACK } from '@ziroeda/pcbnew/pcb_track.js';
import type { PnsSegment } from '@ziroeda/pcbnew/router/pns_segment.js';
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

describe('the path a tuner measures', () => {
  function world(aBoard: BOARD): { node: PnsNode; iface: PNS_KICAD_IFACE } {
    const iface = new PNS_KICAD_IFACE(aBoard);
    setRouterIface(iface);
    const node = new PnsNode();
    node.beginBulkAdd();
    iface.syncWorld(node);
    node.finalizeBulkAdd();
    node.fixupVirtualVias();
    return { node, iface };
  }

  it('walks through a pad in the middle of the trace (test_pns_tuning_path_through_pad.cpp)', () => {
    const b = load('tuning_path_through_pad');
    const net = b.Tracks().filter((t) => t.GetNetname() === 'Net-(R1-Pad2)');
    const pad = b
      .Footprints()
      .find((f) => f.GetReference() === 'R1')!
      .Pads()
      .find((p) => p.GetNumber() === '2')!
      .GetPosition();
    const at = (p: { x: number; y: number }): boolean => p.x === pad.x && p.y === pad.y;
    const start = net.find((t) => at(t.GetStart()) || at(t.GetEnd()))!;

    const { node, iface } = world(b);
    const { path, startPad, endPad } = new PnsTopology(node).assembleTuningPath(
      iface.tuningHost,
      node.findItemByParent(start as unknown as PnsBoardItem)!,
    );
    const ref = (s: typeof startPad): string =>
      (s!.parent() as unknown as PAD).GetParentFootprint()!.GetReference();

    expect([ref(startPad), ref(endPad)].sort()).toEqual(['R1', 'TP1']);
    expect(iface.calculateRoutedPathLength(path, startPad, endPad, null)).toBeGreaterThan(
      net.reduce((s, t) => s + t.GetLength(), 0) * 0.9,
    );
  });

  it('stops a pair where its track width changes (test_pns_diff_pair_tuning_width.cpp)', () => {
    const b = load('issue23550');
    const { node } = world(b);
    const track = b.Tracks().find((t) => t.m_Uuid === '5ca809fb-b7f4-4a3c-b239-272a2b12320f')!;
    const pair = new PnsTopology(node).assembleDiffPair(
      node.findItemByParent(track as unknown as PnsBoardItem)!,
    )!;

    for (const line of [pair.pLine(), pair.nLine()]) {
      expect(line.width()).toBe(85_000);
      expect(line.links().length).toBeGreaterThan(0);
      for (const link of line.links()) expect((link as PnsSegment).width()).toBe(85_000);
    }
  });
});

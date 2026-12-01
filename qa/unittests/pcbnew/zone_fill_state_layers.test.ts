// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * ZONE::SetFillState installs a fill computed on the worker's copy of the board. That copy's zone
 * can be on fewer layers than the window's (inner layers added since it was made), and the
 * window's zone must still have a fill - empty - on every layer it is on: SetLayerSet keeps that
 * invariant and GetFilledPolysList's .at() relies on it. Sentry JAVASCRIPT-REACT-29 / 2A: saving
 * and clicking threw "no fill for layer In1_Cu" on a board whose worker fill had only F.Cu.
 */
import { describe, expect, it } from 'vitest';
import { LSET } from '@ziroeda/common/lset.js';
import { PCB_LAYER_ID } from '@ziroeda/common/layer_id.js';
import { BOARD } from '@ziroeda/pcbnew/board.js';
import { ZONE } from '@ziroeda/pcbnew/zone.js';

const MM = 1_000_000;

function zoneOn(board: BOARD, layers: PCB_LAYER_ID[]): ZONE {
  const z = new ZONE(board);
  for (const p of [
    { x: 0, y: 0 },
    { x: 10 * MM, y: 0 },
    { x: 10 * MM, y: 10 * MM },
    { x: 0, y: 10 * MM },
  ])
    z.AppendCorner(p, -1);
  z.SetLayerSet(new LSET(layers));
  return z;
}

describe('ZONE.SetFillState', () => {
  it('leaves an empty fill on a layer the worker zone was not on', () => {
    const board = new BOARD();
    const worker = zoneOn(board, [PCB_LAYER_ID.F_Cu]);
    const window = zoneOn(board, [PCB_LAYER_ID.F_Cu, PCB_LAYER_ID.In1_Cu]);

    window.SetFillState(worker.GetFillState());

    expect(window.GetFilledPolysList(PCB_LAYER_ID.F_Cu).OutlineCount()).toBe(0);
    expect(window.GetFilledPolysList(PCB_LAYER_ID.In1_Cu).OutlineCount()).toBe(0);
  });

  it('still takes the fill the worker poured', () => {
    const board = new BOARD();
    const worker = zoneOn(board, [PCB_LAYER_ID.F_Cu]);
    worker.GetFilledPolysList(PCB_LAYER_ID.F_Cu).Append(worker.Outline());
    const window = zoneOn(board, [PCB_LAYER_ID.F_Cu, PCB_LAYER_ID.In1_Cu]);

    window.SetFillState(worker.GetFillState());

    expect(window.GetFilledPolysList(PCB_LAYER_ID.F_Cu).OutlineCount()).toBe(1);
    expect(window.GetFilledPolysList(PCB_LAYER_ID.In1_Cu).OutlineCount()).toBe(0);
  });
});

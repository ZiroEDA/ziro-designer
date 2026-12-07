// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] The window dock's layout model (designer/src/nav/window_layout.ts): which open frames
 * share the tab, where each tile sits, and what closing, dragging and bringing a frame forward do
 * to it. Every expected rectangle is worked out from the layout's geometry by hand.
 */
import { describe, expect, it } from 'vitest';
import {
  arrange,
  dividers,
  isOnScreen,
  isTiled,
  MIN_FRACTION,
  moveDivider,
  SINGLE,
  tileRects,
  type WindowLayout,
  withoutWindow,
  withWindow,
} from '@ziroeda/designer/src/nav/window_layout.js';

const columns2: WindowLayout = { mode: 'columns', tiles: ['schematic', 'pcb'], split: [0.5] };

describe('arrange', () => {
  it('tiles the picked frames, in the order they were picked', () => {
    // Not alphabetical, so a sorted (or any other reordered) pick would show.
    const l = arrange('columns', ['symbols', 'pcb'], 'schematic', ['schematic', 'pcb', 'symbols']);
    expect(l).toEqual({ mode: 'columns', tiles: ['symbols', 'pcb'], split: [0.5] });
  });

  it('with fewer than two picked, tiles the frame in front and then the latest opened', () => {
    const l = arrange('rows', [], 'pcb', ['schematic', 'gerber', 'pcb', 'symbols']);
    // pcb in front; then the others newest first: symbols, gerber, (schematic dropped at 3).
    expect(l.tiles).toEqual(['pcb', 'symbols', 'gerber']);
    expect(l.split).toEqual([1 / 3, 2 / 3]);
  });

  it('shows no more frames than the mode holds', () => {
    const open = ['schematic', 'pcb', 'symbols', 'footprints', 'gerber'] as const;
    expect(arrange('columns', [...open], null, open).tiles).toHaveLength(3);
    expect(arrange('grid', [...open], null, open).tiles).toHaveLength(4);
  });

  it('is single with fewer than two open frames, or when single is asked for', () => {
    expect(arrange('columns', [], 'pcb', ['pcb'])).toEqual(SINGLE);
    expect(arrange('single', ['pcb', 'schematic'], 'pcb', ['pcb', 'schematic'])).toEqual(SINGLE);
  });

  it('leaves out a picked frame that is no longer open', () => {
    const l = arrange('columns', ['pcb', 'gerber', 'schematic'], null, ['schematic', 'pcb']);
    expect(l.tiles).toEqual(['pcb', 'schematic']);
  });

  it('puts two frames asked for as a grid side by side', () => {
    const l = arrange('grid', [], 'pcb', ['schematic', 'pcb']);
    expect(l.mode).toBe('columns');
    expect(tileRects(l)).toEqual([
      { left: 0, top: 0, width: 0.5, height: 1 },
      { left: 0.5, top: 0, width: 0.5, height: 1 },
    ]);
  });
});

describe('tileRects', () => {
  it('splits columns and rows at their dividers', () => {
    expect(tileRects({ mode: 'columns', tiles: ['schematic', 'pcb'], split: [0.3] })).toEqual([
      { left: 0, top: 0, width: 0.3, height: 1 },
      { left: 0.3, top: 0, width: 0.7, height: 1 },
    ]);
    expect(tileRects({ mode: 'rows', tiles: ['schematic', 'pcb'], split: [0.25] })).toEqual([
      { left: 0, top: 0, width: 1, height: 0.25 },
      { left: 0, top: 0.25, width: 1, height: 0.75 },
    ]);
  });

  it('lays three in a grid as one tall frame beside two stacked', () => {
    const l: WindowLayout = {
      mode: 'grid',
      tiles: ['schematic', 'pcb', 'symbols'],
      split: [0.6, 0.4],
    };
    const r = tileRects(l);
    expect(r[0]).toEqual({ left: 0, top: 0, width: 0.6, height: 1 });
    expect(r[1]!.left).toBeCloseTo(0.6);
    expect(r[1]!.width).toBeCloseTo(0.4);
    expect(r[1]!.height).toBeCloseTo(0.4);
    expect(r[2]!.top).toBeCloseTo(0.4);
    expect(r[2]!.height).toBeCloseTo(0.6);
  });

  it('lays four in a grid as two by two', () => {
    const l: WindowLayout = {
      mode: 'grid',
      tiles: ['schematic', 'pcb', 'symbols', 'footprints'],
      split: [0.5, 0.5],
    };
    expect(tileRects(l)).toEqual([
      { left: 0, top: 0, width: 0.5, height: 0.5 },
      { left: 0.5, top: 0, width: 0.5, height: 0.5 },
      { left: 0, top: 0.5, width: 0.5, height: 0.5 },
      { left: 0.5, top: 0.5, width: 0.5, height: 0.5 },
    ]);
  });

  it('is the whole tab when single', () => {
    expect(tileRects(SINGLE)).toEqual([{ left: 0, top: 0, width: 1, height: 1 }]);
  });
});

describe('dividers and moveDivider', () => {
  it('a three-frame grid has a full-height divider and one across the right column only', () => {
    const l: WindowLayout = {
      mode: 'grid',
      tiles: ['schematic', 'pcb', 'symbols'],
      split: [0.6, 0.4],
    };
    expect(dividers(l)).toEqual([
      { index: 0, axis: 'x', at: 0.6, from: 0, to: 1 },
      { index: 1, axis: 'y', at: 0.4, from: 0.6, to: 1 },
    ]);
  });

  it('a divider follows the drag but leaves every frame at least MIN_FRACTION', () => {
    expect(moveDivider(columns2, 0, 0.42).split).toEqual([0.42]);
    expect(moveDivider(columns2, 0, 0.01).split).toEqual([MIN_FRACTION]);
    expect(moveDivider(columns2, 0, 0.99).split).toEqual([1 - MIN_FRACTION]);
  });

  it('a divider stops MIN_FRACTION short of its neighbour', () => {
    const three: WindowLayout = {
      mode: 'columns',
      tiles: ['schematic', 'pcb', 'symbols'],
      split: [0.3, 0.6],
    };
    expect(moveDivider(three, 0, 0.59).split[0]).toBeCloseTo(0.6 - MIN_FRACTION);
    expect(moveDivider(three, 1, 0.31).split[1]).toBeCloseTo(0.3 + MIN_FRACTION);
  });

  it('ignores a divider that does not exist', () => {
    expect(moveDivider(columns2, 3, 0.4)).toBe(columns2);
  });
});

describe('closing and bringing frames forward', () => {
  it('closing one of two tiled frames leaves the other alone on screen', () => {
    expect(withoutWindow(columns2, 'pcb')).toEqual(SINGLE);
  });

  it('closing one of three in a grid puts the other two side by side, evenly', () => {
    const l: WindowLayout = {
      mode: 'grid',
      tiles: ['schematic', 'pcb', 'symbols'],
      split: [0.7, 0.3],
    };
    expect(withoutWindow(l, 'pcb')).toEqual({
      mode: 'columns',
      tiles: ['schematic', 'symbols'],
      split: [0.5],
    });
  });

  it('closing a frame that is not tiled changes nothing', () => {
    expect(withoutWindow(columns2, 'gerber')).toBe(columns2);
  });

  it('a frame added to the layout takes a tile of its own while there is room', () => {
    expect(withWindow(columns2, '3d')).toEqual({
      mode: 'columns',
      tiles: ['schematic', 'pcb', '3d'],
      split: [1 / 3, 2 / 3],
    });
    const full: WindowLayout = {
      mode: 'columns',
      tiles: ['schematic', 'pcb', 'symbols'],
      split: [0.3, 0.6],
    };
    expect(withWindow(full, '3d')).toBe(full);
    expect(withWindow(columns2, 'pcb')).toBe(columns2);
    expect(withWindow(SINGLE, 'pcb')).toBe(SINGLE);
  });

  it('is on screen: the frame in front alone when single, every tile when tiled, none at home', () => {
    expect(isOnScreen(SINGLE, 'pcb', 'pcb')).toBe(true);
    expect(isOnScreen(SINGLE, 'pcb', 'schematic')).toBe(false);
    expect(isOnScreen(columns2, 'pcb', 'schematic')).toBe(true);
    expect(isOnScreen(columns2, 'pcb', 'symbols')).toBe(false);
    expect(isOnScreen(columns2, 'home', 'pcb')).toBe(false);
  });

  it('a frame in front that is not tiled is shown alone, over a tiling that is kept', () => {
    // The 3D viewer opened from the board: the whole tab, the schematic and board out of sight.
    expect(isTiled(columns2, '3d')).toBe(false);
    expect(isOnScreen(columns2, '3d', '3d')).toBe(true);
    expect(isOnScreen(columns2, '3d', 'pcb')).toBe(false);
    expect(isOnScreen(columns2, '3d', 'schematic')).toBe(false);
    // Back to one of its frames, the tiling is on screen again.
    expect(isTiled(columns2, 'schematic')).toBe(true);
    expect(isOnScreen(columns2, 'schematic', 'pcb')).toBe(true);
  });
});

describe('tileSpecOf: what an address says of a layout', () => {
  it('names the tiles of a tiled layout with the frame in front', async () => {
    const { tileSpecOf } = await import('@ziroeda/designer/src/nav/route.js');
    expect(tileSpecOf(columns2, 'pcb')).toEqual({
      mode: 'columns',
      tiles: ['schematic', 'pcb'],
      split: [0.5],
    });
  });

  it('says nothing for one frame, or at the project manager', async () => {
    const { tileSpecOf } = await import('@ziroeda/designer/src/nav/route.js');
    expect(tileSpecOf(SINGLE, 'pcb')).toBeUndefined();
    expect(tileSpecOf(columns2, 'home')).toBeUndefined();
    // A frame shown alone in front of the tiling: a link shows that frame, alone.
    expect(tileSpecOf(columns2, '3d')).toBeUndefined();
  });

  it('leaves out a library browser, and what is left shares the tab evenly', async () => {
    const { tileSpecOf } = await import('@ziroeda/designer/src/nav/route.js');
    const l: WindowLayout = {
      mode: 'grid',
      tiles: ['schematic', 'fpviewer', 'pcb'],
      split: [0.7, 0.3],
    };
    expect(tileSpecOf(l, 'pcb')).toEqual({
      mode: 'columns',
      tiles: ['schematic', 'pcb'],
      split: [0.5],
    });
    expect(
      tileSpecOf({ mode: 'columns', tiles: ['schematic', 'symviewer'], split: [0.5] }, 'schematic'),
    ).toBeUndefined();
  });
});

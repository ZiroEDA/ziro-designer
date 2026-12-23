// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * [ours] The window manager's half of having several KiCad frames open.
 *
 * In KiCad every editor is its own top-level window: the project manager, the schematic editor
 * and the board editor are all open at once, and the desktop's window manager lists them in its
 * taskbar and tiles them side by side. A browser tab has one window, so the app is its own
 * window manager: the frames that are open (the dock lists them) and how the ones on screen
 * share the tab (one at a time, side by side, stacked, or a grid).
 *
 * Pure data, so it is testable without React; `WindowDock.tsx` draws it and App applies it.
 */

/** A frame the dock can list: every view but the project manager, which is always there. */
export type WindowKind =
  | 'schematic'
  | 'pcb'
  | 'symbols'
  | 'footprints'
  | 'calculator'
  | 'drawingsheet'
  | 'image'
  | 'gerber'
  | 'fpviewer'
  | 'symviewer'
  | 'simulator'
  /**
   * EDA_3D_VIEWER_FRAME: a KIWAY_PLAYER of its own upstream (parented to the board editor), so a
   * window of its own here, though the board editor still owns it and shows it.
   */
  | '3d';

/**
 * How the frames on screen share the tab: one at a time; side by side (columns); one above the
 * other (rows); or a grid - three as one tall frame beside two stacked, four as two by two.
 */
export type LayoutMode = 'single' | 'columns' | 'rows' | 'grid';

export interface WindowLayout {
  mode: LayoutMode;
  /** The frames on screen, in tile order (left to right, top to bottom). Empty when single. */
  tiles: WindowKind[];
  /**
   * Where the dividers sit, as fractions of the tab. Columns and rows: one boundary between each
   * pair of tiles, increasing. Grid: [x of the vertical divider, y of the horizontal one].
   */
  split: number[];
}

export interface TileRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A divider the user can drag: which split entry it moves, and along which axis. */
export interface Divider {
  index: number;
  axis: 'x' | 'y';
  /** The divider's line, in tab fractions: its position on `axis`, and its extent across. */
  at: number;
  from: number;
  to: number;
}

export const SINGLE: WindowLayout = { mode: 'single', tiles: [], split: [] };

/** The most frames each mode shows. */
export const MAX_TILES: Record<LayoutMode, number> = { single: 1, columns: 3, rows: 3, grid: 4 };

/** No frame narrower or shorter than this fraction of the tab: its toolbars need some room. */
export const MIN_FRACTION = 0.15;

const even = (n: number): number[] => Array.from({ length: n - 1 }, (_, i) => (i + 1) / n);

/** A grid needs three frames to be one: two in a grid are side by side. */
const fit = (mode: LayoutMode, count: number): LayoutMode =>
  mode === 'grid' && count < 3 ? 'columns' : mode;

function defaultSplit(mode: LayoutMode, count: number): number[] {
  if (mode === 'grid') return [0.5, 0.5];
  return mode === 'single' ? [] : even(count);
}

/**
 * The layout for \a mode, filled from \a picked (the frames the user selected in the dock) when
 * it holds two or more, else from the frame in front followed by the others most recently
 * opened. A mode that cannot show at least two frames is single.
 */
export function arrange(
  mode: LayoutMode,
  picked: readonly WindowKind[],
  active: WindowKind | null,
  open: readonly WindowKind[],
): WindowLayout {
  if (mode === 'single') return SINGLE;
  const pool =
    picked.length >= 2
      ? [...picked]
      : [...(active ? [active] : []), ...[...open].reverse().filter((k) => k !== active)];
  const tiles = [...new Set(pool)].filter((k) => open.includes(k)).slice(0, MAX_TILES[mode]);
  if (tiles.length < 2) return SINGLE;
  const m = fit(mode, tiles.length);
  return { mode: m, tiles, split: defaultSplit(m, tiles.length) };
}

/** Where tile \a i of \a layout sits, in fractions of the tab. */
export function tileRects(layout: WindowLayout): TileRect[] {
  const { mode, tiles, split } = layout;
  const n = tiles.length;
  if (mode === 'single' || n === 0) return [{ left: 0, top: 0, width: 1, height: 1 }];
  if (mode === 'columns' || mode === 'rows') {
    const edges = [0, ...split, 1];
    return tiles.map((_, i) => {
      const a = edges[i]!;
      const b = edges[i + 1]!;
      return mode === 'columns'
        ? { left: a, top: 0, width: b - a, height: 1 }
        : { left: 0, top: a, width: 1, height: b - a };
    });
  }
  const [x, y] = [split[0] ?? 0.5, split[1] ?? 0.5];
  if (n === 3)
    return [
      { left: 0, top: 0, width: x, height: 1 },
      { left: x, top: 0, width: 1 - x, height: y },
      { left: x, top: y, width: 1 - x, height: 1 - y },
    ];
  return [
    { left: 0, top: 0, width: x, height: y },
    { left: x, top: 0, width: 1 - x, height: y },
    { left: 0, top: y, width: x, height: 1 - y },
    { left: x, top: y, width: 1 - x, height: 1 - y },
  ];
}

/** The dividers between the tiles of \a layout. */
export function dividers(layout: WindowLayout): Divider[] {
  const { mode, tiles, split } = layout;
  if (mode === 'columns' || mode === 'rows') {
    const axis = mode === 'columns' ? 'x' : 'y';
    return split.map((at, index) => ({ index, axis, at, from: 0, to: 1 }));
  }
  if (mode === 'grid' && tiles.length >= 3) {
    const [x, y] = [split[0] ?? 0.5, split[1] ?? 0.5];
    return [
      { index: 0, axis: 'x', at: x, from: 0, to: 1 },
      { index: 1, axis: 'y', at: y, from: tiles.length === 3 ? x : 0, to: 1 },
    ];
  }
  return [];
}

/**
 * \a layout with divider \a index dragged to \a at, kept so that no tile it bounds gets smaller
 * than MIN_FRACTION.
 */
export function moveDivider(layout: WindowLayout, index: number, at: number): WindowLayout {
  const split = [...layout.split];
  if (index < 0 || index >= split.length) return layout;
  let lo = MIN_FRACTION;
  let hi = 1 - MIN_FRACTION;
  if (layout.mode === 'columns' || layout.mode === 'rows') {
    lo = (split[index - 1] ?? 0) + MIN_FRACTION;
    hi = (split[index + 1] ?? 1) - MIN_FRACTION;
  }
  split[index] = Math.min(hi, Math.max(lo, at));
  return { ...layout, split };
}

/**
 * \a layout without \a kind, as when its frame is closed. A layout left with one frame is
 * single; the others keep their order and share the tab evenly.
 */
export function withoutWindow(layout: WindowLayout, kind: WindowKind): WindowLayout {
  if (!layout.tiles.includes(kind)) return layout;
  const tiles = layout.tiles.filter((k) => k !== kind);
  if (tiles.length < 2) return SINGLE;
  const m = fit(layout.mode, tiles.length);
  return { mode: m, tiles, split: defaultSplit(m, tiles.length) };
}

/**
 * \a layout with \a kind added as a tile of its own while there is room for one more: the arrange
 * menu's "Add to the layout" for a frame shown alone. Single, full, or already tiled: unchanged.
 */
export function withWindow(layout: WindowLayout, kind: WindowKind): WindowLayout {
  if (layout.mode === 'single' || layout.tiles.includes(kind)) return layout;
  if (layout.tiles.length >= MAX_TILES[layout.mode]) return layout;
  const tiles = [...layout.tiles, kind];
  return { mode: layout.mode, tiles, split: defaultSplit(layout.mode, tiles.length) };
}

/**
 * Whether the tiles are what is on screen: a tiled layout with one of its frames in front. Any
 * other frame brought forward - opened from a frame, picked in the dock - is shown alone, the
 * whole tab, as a program opens over a tiled desktop; the tiling is kept, and comes back with
 * any of its frames.
 */
export function isTiled(layout: WindowLayout, view: WindowKind | 'home'): boolean {
  return layout.mode !== 'single' && view !== 'home' && layout.tiles.includes(view);
}

/** Whether \a kind is on screen when \a view is in front. */
export function isOnScreen(
  layout: WindowLayout,
  view: WindowKind | 'home',
  kind: WindowKind,
): boolean {
  if (view === 'home') return false;
  return isTiled(layout, view) ? layout.tiles.includes(kind) : view === kind;
}

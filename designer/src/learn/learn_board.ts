// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The board editor's side of the Learn protocol (learn_protocol.ts): the summary of the open board
 * a course page checks its steps against, and where a mark on it lands on the screen.
 */
import { SHAPE_T } from '@ziroeda/common/eda_shape.js';
import { PCB_IU_PER_MM } from '@ziroeda/common/eda_units.js';
import { RPT_SEVERITY_ERROR } from '@ziroeda/common/reporter.js';
import { SHAPE_POLY_SET } from '@ziroeda/kimath/src/geometry/shape_poly_set.js';
import type { BOARD } from '@ziroeda/pcbnew/board.js';
import type { PcbScriptApi } from '@ziroeda/pcbnew/browser/pcb_script_api.js';
import type { FOOTPRINT } from '@ziroeda/pcbnew/footprint.js';
import type { PCB_SHAPE } from '@ziroeda/pcbnew/pcb_shape.js';
import type { PCB_TEXT } from '@ziroeda/pcbnew/pcb_text.js';
import type { LearnBoard, LearnMark } from './learn_protocol.js';

let pcbApi: PcbScriptApi | null = null;

/** The board frame registers here for as long as it exists (PcbEditor's registerScriptApi). */
export function registerLearnPcb(api: PcbScriptApi): () => void {
  pcbApi = api;
  return () => {
    if (pcbApi === api) pcbApi = null;
  };
}

export const learnPcbApi = (): PcbScriptApi | null => pcbApi;

const mm = (iu: number): number => Math.round((iu / PCB_IU_PER_MM) * 1000) / 1000;

/** A part's own area: its courtyard, or its pads and drawings when it has none. */
function partBox(fp: FOOTPRINT): { x: number; y: number; w: number; h: number } {
  const yard = fp.GetCourtyard(fp.GetLayer());
  const box = yard.OutlineCount() > 0 ? yard.BBox() : fp.GetBoundingBox();
  return {
    x: mm(box.GetX()),
    y: mm(box.GetY()),
    w: mm(box.GetWidth()),
    h: mm(box.GetHeight()),
  };
}

/** The board as the course sees it, in mm. */
export function summariseBoard(board: BOARD, moving: boolean): LearnBoard {
  const connectivity = board.GetConnectivity();
  const edge = new SHAPE_POLY_SET();
  const closed = board.GetBoardPolygonOutlines(edge, false) && edge.OutlineCount() === 1;
  const parts = board.Footprints().map((fp) => {
    const at = fp.GetPosition();
    const box = partBox(fp);
    const corners = [
      [box.x, box.y],
      [box.x + box.w, box.y],
      [box.x, box.y + box.h],
      [box.x + box.w, box.y + box.h],
    ];
    return {
      ref: fp.GetReference(),
      x: mm(at.x),
      y: mm(at.y),
      angle: ((Math.round(fp.GetOrientationDegrees()) % 360) + 360) % 360,
      box,
      inside:
        closed &&
        corners.every(([x, y]) => edge.Contains({ x: x! * PCB_IU_PER_MM, y: y! * PCB_IU_PER_MM })),
    };
  });

  const joined: string[][] = [];
  const seen = new Set<string>();
  for (const fp of board.Footprints())
    for (const pad of fp.Pads()) {
      const name = `${fp.GetReference()}.${pad.GetNumber()}`;
      if (!pad.GetNumber() || seen.has(name)) continue;
      const group = new Set([name]);
      for (const item of connectivity.GetConnectedItems(pad))
        for (const p of connectivity.GetConnectedPads(item)) {
          const ref = p.GetParentFootprint()?.GetReference();
          if (ref && p.GetNumber()) group.add(`${ref}.${p.GetNumber()}`);
        }
      for (const g of group) seen.add(g);
      joined.push([...group]);
    }

  const holes = [];
  const texts = [];
  for (const item of board.Drawings()) {
    if (item.GetClass() === 'PCB_SHAPE' && item.GetLayerName() === 'Edge.Cuts') {
      const shape = item as PCB_SHAPE;
      if (shape.GetShape() !== SHAPE_T.CIRCLE) continue;
      const c = shape.GetCenter();
      holes.push({ x: mm(c.x), y: mm(c.y), r: mm(shape.GetRadius()) });
    } else if (item.GetClass() === 'PCB_TEXT') {
      const text = item as PCB_TEXT;
      const at = text.GetPosition();
      texts.push({ text: text.GetText(), layer: text.GetLayerName(), x: mm(at.x), y: mm(at.y) });
    }
  }

  const bds = board.GetDesignSettings();
  const outline = edge.BBox();
  return {
    parts,
    moving,
    outline: closed
      ? {
          x: mm(outline.GetX()),
          y: mm(outline.GetY()),
          w: mm(outline.GetWidth()),
          h: mm(outline.GetHeight()),
        }
      : null,
    edges: board.Drawings().filter((d) => d.GetLayerName() === 'Edge.Cuts').length,
    holes,
    joined,
    tracks: board.Tracks().length,
    unrouted: connectivity.GetUnconnectedCount(false),
    zones: board.Zones().map((z) => ({ net: z.GetNetname(), filled: z.IsFilled() })),
    nets: [...board.GetNetInfo()]
      .filter((n) => n.GetNetname() !== '')
      .map((n) => ({ name: n.GetNetname(), track: mm(n.GetNetClassSlow().GetTrackWidth()) })),
    rules: {
      clearance: mm(bds.m_MinClearance),
      widths: bds.m_TrackWidthList.map(mm),
      classes: [...bds.m_NetSettings.GetNetclasses()].map(([name, c]) => ({
        name,
        track: c.HasTrackWidth() ? mm(c.GetTrackWidth()) : null,
      })),
      assigned: bds.m_NetSettings
        .GetNetclassPatternAssignments()
        .map(([matcher, to]) => ({ net: matcher.GetPattern(), to })),
    },
    texts,
    markers: board.Markers().map((m) => ({
      severity: m.GetSeverity() === RPT_SEVERITY_ERROR ? 'error' : 'warning',
      message: m.GetRCItem()?.GetErrorMessage(false) ?? '',
    })),
  };
}

/** What the shown board holds; null with none open. */
export function learnBoard(): LearnBoard | null {
  const board = pcbApi?.board();
  if (!board) return null;
  const moving = [...board.Footprints(), ...board.Drawings()].some((i) => i.IsMoving());
  return summariseBoard(board, moving);
}

/** Where \a mark is on the board (mm), or null when its part is not there. */
export function boardMark(mark: LearnMark): { x: number; y: number; w: number; h: number } | null {
  const board = pcbApi?.board();
  if (!board) return null;
  if (mark.kind === 'box') return mark;
  const fp = board.Footprints().find((f) => f.GetReference() === mark.ref);
  if (!fp) return null;
  if (mark.kind === 'part') return partBox(fp);
  const pad = fp.Pads().find((p) => p.GetNumber() === mark.pin);
  if (!pad) return null;
  const at = pad.GetPosition();
  return { x: mm(at.x), y: mm(at.y), w: 0, h: 0 };
}

/** The board view's mm-to-canvas transform, read afresh as it is zoomed and moved. */
export function boardToCanvas(x: number, y: number): { x: number; y: number } | null {
  const view = pcbApi?.frame()?.GetCanvas()?.GetView();
  return view ? view.ToScreen({ x: x * PCB_IU_PER_MM, y: y * PCB_IU_PER_MM }) : null;
}

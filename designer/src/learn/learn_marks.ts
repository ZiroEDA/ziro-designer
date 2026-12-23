// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The Learn guide's marks: rings and dashed areas drawn over the sheet or the board in front. They
 * are plain elements above the canvas that let the mouse through, so the editors know nothing of
 * them, and they are put back in place on every frame because the view zooms and scrolls under them.
 */
import { boardMark, boardToCanvas } from './learn_board.js';
import { sheetMark, sheetToCanvas } from './learn_host.js';
import type { LearnBox, LearnMark, LearnView } from './learn_protocol.js';

/** [ours] The smallest ring, so a pin seen from far off can still be found. */
const MIN_SIZE = 22;

type Place = (mark: LearnMark) => LearnBox | null;
type ToCanvas = (x: number, y: number) => { x: number; y: number } | null;

const VIEWS: Partial<Record<LearnView, { place: Place; to: ToCanvas }>> = {
  schematic: { place: sheetMark, to: sheetToCanvas },
  pcb: { place: boardMark, to: boardToCanvas },
};

/** The drawing area of the window in front. */
function canvasBox(): DOMRect | null {
  for (const el of document.querySelectorAll('#root .ze-canvas-wrap'))
    if (el.checkVisibility({ visibilityProperty: true })) return el.getBoundingClientRect();
  return null;
}

/** The part of the sheet or board on screen, in mm. */
export function seenArea(view: LearnView): LearnBox | null {
  const to = VIEWS[view]?.to;
  const canvas = canvasBox();
  const origin = to?.(0, 0);
  const unit = to?.(1, 1);
  if (!canvas || !origin || !unit) return null;
  const scale = unit.x - origin.x;
  if (!(scale > 0)) return null;
  return {
    x: -origin.x / scale,
    y: -origin.y / scale,
    w: canvas.width / scale,
    h: canvas.height / scale,
  };
}

/** Put \a marks over the canvas in \a layer, which holds one element for each. */
export function drawMarks(layer: HTMLElement, marks: readonly LearnMark[], view: LearnView): void {
  const v = VIEWS[view];
  const canvas = v && marks.length > 0 ? canvasBox() : null;
  layer.style.display = canvas ? '' : 'none';
  if (!canvas || !v) return;
  layer.style.left = `${canvas.left}px`;
  layer.style.top = `${canvas.top}px`;
  layer.style.width = `${canvas.width}px`;
  layer.style.height = `${canvas.height}px`;
  marks.forEach((mark, i) => {
    const el = layer.children[i] as HTMLElement | undefined;
    if (!el) return;
    const at = v.place(mark);
    const a = at && v.to(at.x, at.y);
    const b = at && v.to(at.x + at.w, at.y + at.h);
    el.style.display = a && b ? '' : 'none';
    if (!a || !b) return;
    const free = mark.kind === 'box' ? 0 : MIN_SIZE;
    const w = Math.max(b.x - a.x, free);
    const h = Math.max(b.y - a.y, free);
    el.style.left = `${(a.x + b.x - w) / 2}px`;
    el.style.top = `${(a.y + b.y - h) / 2}px`;
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
  });
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/** Where the Learn guide's card stands (designer/src/learn/learn_targets.ts). */
import { describe, expect, it } from 'vitest';
import { placeCard } from '@ziroeda/designer/src/learn/learn_targets.js';

const VIEW = { width: 1440, height: 900, bottom: 30 };
const CARD = { width: 320, height: 200 };
const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
});

describe('placeCard', () => {
  it('stands right of the control, centred on it, with the pointer on its middle', () => {
    expect(placeCard(box(100, 400, 80, 40), CARD, VIEW)).toEqual({
      left: 194, // 100 + 80 + the 14 gap
      top: 320, // the middle, 420, less half the card
      side: 'right',
      pointer: 100,
    });
  });

  it('takes the side the lesson asks for when there is room there', () => {
    expect(placeCard(box(600, 400, 80, 40), CARD, VIEW, 'below')).toEqual({
      left: 480,
      top: 454,
      side: 'below',
      pointer: 160,
    });
  });

  it('takes another side when the one asked for has no room', () => {
    // 1300 + 100 + 14 + 320 runs past the window's right edge.
    expect(placeCard(box(1300, 400, 100, 40), CARD, VIEW, 'right').side).toBe('left');
  });

  it('keeps to the window near a corner, and still points at the control', () => {
    const spot = placeCard(box(100, 20, 80, 40), CARD, VIEW);
    expect(spot.top).toBe(12);
    expect(spot.pointer).toBe(28); // the control's middle, 40, less the card's top
  });

  it('stands at the top of a pane taller than itself', () => {
    expect(placeCard(box(0, 50, 280, 800), CARD, VIEW).top).toBe(50);
  });

  it('never covers the control it points at', () => {
    for (let x = 0; x <= 1380; x += 60)
      for (let y = 0; y <= 840; y += 60) {
        const t = box(x, y, 60, 30);
        const s = placeCard(t, CARD, VIEW);
        const clear =
          s.left >= t.left + t.width ||
          s.left + CARD.width <= t.left ||
          s.top >= t.top + t.height ||
          s.top + CARD.height <= t.top;
        expect(clear, `${x},${y}`).toBe(true);
      }
  });

  it('stands in the bottom right corner, above the status bar, with nothing to point at', () => {
    expect(placeCard(null, CARD, VIEW)).toEqual({ left: 1108, top: 658, side: null, pointer: 0 });
  });
});

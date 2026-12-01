// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * CALLBACK_GAL turns a stroke glyph into outlines with TransformOvalToPolygon at the line width.
 * At width 0 the oval is clamped to a zero-height box and nothing is left, so upstream's
 * `poly.Outline( 0 )` reads past the end. Formatting an outline-font text's render cache meets
 * exactly that (its thickness is 0) when a glyph in the cache is a stroke glyph, and the board
 * save threw "this.m_polys[e] is undefined" (Sentry JAVASCRIPT-REACT-28, a ja-JP board).
 */
import { describe, expect, it } from 'vitest';
import { CALLBACK_GAL } from '@ziroeda/common/callback_gal.js';
import { STROKE_GLYPH } from '@ziroeda/common/font/glyph.js';
import type { SHAPE_LINE_CHAIN } from '@ziroeda/kimath/src/geometry/shape_line_chain.js';

function strokeGlyph(): STROKE_GLYPH {
  const g = new STROKE_GLYPH();
  g.strokes.push([
    { x: 0, y: 0 },
    { x: 1_000_000, y: 0 },
  ]);
  return g;
}

describe('CALLBACK_GAL stroke glyph to outlines', () => {
  it('draws nothing, and does not throw, for a pen with no width', () => {
    const outlines: SHAPE_LINE_CHAIN[] = [];
    const gal = new CALLBACK_GAL((c: SHAPE_LINE_CHAIN) => outlines.push(c));
    gal.SetLineWidth(0);

    expect(() => gal.DrawGlyph(strokeGlyph(), 0, 1)).not.toThrow();
    expect(outlines).toHaveLength(0);
  });

  it('draws the one oval for a pen with width', () => {
    const outlines: SHAPE_LINE_CHAIN[] = [];
    const gal = new CALLBACK_GAL((c: SHAPE_LINE_CHAIN) => outlines.push(c));
    gal.SetLineWidth(150_000);

    gal.DrawGlyph(strokeGlyph(), 0, 1);

    expect(outlines).toHaveLength(1);
    expect(outlines[0]!.PointCount()).toBeGreaterThan(4);
  });
});

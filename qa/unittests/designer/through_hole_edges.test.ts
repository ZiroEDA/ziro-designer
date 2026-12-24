// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The 3D board body's walls skip an edge that runs through a plated through hole
 * (`aThroughHoles->IntersectAny`, layer_triangles.cpp:197): here, an edge whose midpoint lies in
 * a hole's box, a point on the box's edge counting as in (EPS = 1e-6). `throughHoleEdgeTest`
 * files the holes in a grid; its answers must be the ones asking every hole gives.
 */
import { describe, expect, it } from 'vitest';
import { throughHoleEdgeTest } from '@ziroeda/3d-viewer/pcb3d.js';

type Pt = [number, number];

/** A drill ring: a polygon of `n` points about (cx, cy). */
function ring(cx: number, cy: number, r: number, n = 16): Pt[] {
  return Array.from({ length: n }, (_, i) => {
    const a = (2 * Math.PI * i) / n;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)] as Pt;
  });
}

/** The rule, asked of every hole: the midpoint inside a hole's box grown by 1e-6. */
function everyHole(holes: Pt[][][], a: Pt, b: Pt): boolean {
  const mx = (a[0] + b[0]) / 2,
    my = (a[1] + b[1]) / 2;
  return holes.some((poly) => {
    const xs = poly[0]!.map((p) => p[0]),
      ys = poly[0]!.map((p) => p[1]);
    return (
      mx >= Math.min(...xs) - 1e-6 &&
      mx <= Math.max(...xs) + 1e-6 &&
      my >= Math.min(...ys) - 1e-6 &&
      my <= Math.max(...ys) + 1e-6
    );
  });
}

/** A seeded generator, so a failure names the same edges every run. */
function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('throughHoleEdgeTest', () => {
  const holes: Pt[][][] = [[ring(2, 3, 0.5)], [ring(-4, -1, 0.25)]];
  const inHole = throughHoleEdgeTest(holes);

  it('skips an edge of a hole ring', () => {
    const r = holes[0]![0]!;
    expect(inHole(r[0]!, r[1]!)).toBe(true);
    const s = holes[1]![0]!;
    expect(inHole(s[5]!, s[6]!)).toBe(true);
  });

  it('keeps an edge of the outline, away from every hole', () => {
    expect(inHole([10, 10], [10, 12])).toBe(false);
    expect(inHole([0, 0], [1, 0])).toBe(false);
  });

  it("counts a midpoint on the box's edge, to within 1e-6, as in", () => {
    // The first hole's box: x 1.5 .. 2.5, y about 2.5 .. 3.5.
    expect(inHole([2.5 + 5e-7, 3], [2.5 + 5e-7, 3])).toBe(true);
    expect(inHole([2.5 + 1e-5, 3], [2.5 + 1e-5, 3])).toBe(false);
    expect(inHole([1.5 - 5e-7, 3], [1.5 - 5e-7, 3])).toBe(true);
    expect(inHole([1.5 - 1e-5, 3], [1.5 - 1e-5, 3])).toBe(false);
  });

  it('keeps every edge when there are no holes', () => {
    expect(throughHoleEdgeTest([])([0, 0], [1, 1])).toBe(false);
  });

  it('answers as asking every hole does, on a board of holes of many sizes', () => {
    const rnd = random(7);
    const many: Pt[][][] = Array.from({ length: 300 }, () => [
      ring(rnd() * 80 - 40, rnd() * 60 - 30, 0.15 + rnd() * 0.6, 8 + Math.floor(rnd() * 24)),
    ]);
    // One mounting hole far bigger than the rest makes the cells big; answers must not change.
    many.push([ring(5, 5, 3.2, 32)]);
    const test = throughHoleEdgeTest(many);
    let skipped = 0;
    const edges: [Pt, Pt][] = [];
    // The holes' own edges, as the body's hole rings give them, and edges anywhere at all.
    for (const poly of many) {
      const r = poly[0]!;
      for (let i = 0; i < r.length; i++) edges.push([r[i]!, r[(i + 1) % r.length]!]);
    }
    for (let i = 0; i < 4000; i++) {
      const a: Pt = [rnd() * 90 - 45, rnd() * 70 - 35];
      edges.push([a, [a[0] + rnd() - 0.5, a[1] + rnd() - 0.5]]);
    }
    for (const [a, b] of edges) {
      const want = everyHole(many, a, b);
      if (want) skipped++;
      expect(test(a, b), `edge ${a} - ${b}`).toBe(want);
    }
    // Both answers were asked for, many times over.
    expect(skipped).toBeGreaterThan(1000);
    expect(edges.length - skipped).toBeGreaterThan(1000);
  });
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * The app's side of the Learn protocol (learn_protocol.ts): what the editors tell the dock, and
 * the summary of the sheet the course page checks its steps against.
 */
import {
  type LibSymbol,
  type SchScriptApi,
  type Schematic,
  computeNetlist,
  enumeratePins,
  schSymbolLibraryName,
} from '@ziroeda/eeschema';
import type { SCH_EDIT_FRAME } from '@ziroeda/eeschema/sch_edit_frame.js';
import type { SCH_LINE } from '@ziroeda/eeschema/sch_line.js';
import type { SCH_SYMBOL } from '@ziroeda/eeschema/sch_symbol.js';
import { SCH_IU_PER_MM } from '@ziroeda/common/eda_units.js';
import type { LearnBox, LearnErcLine, LearnMark, LearnSchematic } from './learn_protocol.js';

let schApi: SchScriptApi | null = null;

/** The schematic frame registers here for as long as it exists (SchematicEditor's registerScriptApi). */
export function registerLearnSch(api: SchScriptApi): () => void {
  schApi = api;
  return () => {
    liveFrame = null;
    liveUntil = 0;
    if (schApi === api) schApi = null;
  };
}

export function learnSchApi(): SchScriptApi | null {
  return schApi;
}

const field = (fields: readonly { key: string; value: string }[], key: string): string =>
  fields.find((f) => f.key === key)?.value ?? '';

const mm = (iu: number): number => iu / SCH_IU_PER_MM;

/** The sheet as the course sees it: parts, nets by pin, and what is left unconnected. */
export function summariseSchematic(doc: Schematic, file: string): LearnSchematic {
  const libs = new Map<string, LibSymbol>(doc.libSymbols.map((l) => [l.libId, l]));
  const pins = enumeratePins(doc, libs);
  const byId = new Map(pins.map((p) => [p.id, p]));
  const netlist = computeNetlist(doc, libs);
  const flagged = new Set(doc.noConnects.map((n) => `${n.at.x},${n.at.y}`));

  const nets = [];
  const unconnected: string[] = [];
  for (const net of netlist.nets) {
    const onNet = net.items.map((id) => byId.get(id)).filter((p) => p !== undefined);
    if (onNet.length === 0) continue;
    const named = onNet.filter((p) => !p.isPowerSymbol).map((p) => `${p.ref}.${p.number}`);
    if (onNet.length === 1) {
      const p = onNet[0]!;
      if (!p.isPowerSymbol && !flagged.has(`${p.at.x},${p.at.y}`))
        unconnected.push(`${p.ref}.${p.number}`);
      continue;
    }
    nets.push({ name: net.name.replace(/^\//, ''), pins: named });
  }

  return {
    file,
    symbols: doc.symbols.map((s) => {
      const lib = libs.get(schSymbolLibraryName(s));
      return {
        ref: field(s.fields, 'Reference'),
        value: field(s.fields, 'Value'),
        lib: s.libId,
        footprint: field(s.fields, 'Footprint'),
        power: lib?.isPower ?? false,
      };
    }),
    nets,
    wires: doc.lines.filter((l) => l.kind === 'wire').length,
    labels: doc.labels.filter((l) => l.kind !== 'text').map((l) => l.text),
    unconnected,
    boxes: doc.graphics.flatMap((g) =>
      g.kind === 'rectangle'
        ? [
            {
              x: mm(Math.min(g.start.x, g.end.x)),
              y: mm(Math.min(g.start.y, g.end.y)),
              w: mm(Math.abs(g.end.x - g.start.x)),
              h: mm(Math.abs(g.end.y - g.start.y)),
            },
          ]
        : [],
    ),
    texts: doc.labels
      .filter((l) => l.kind === 'text')
      .map((l) => ({ text: l.text, x: mm(l.at.x), y: mm(l.at.y) })),
    title: {
      title: doc.titleBlock?.title ?? '',
      date: doc.titleBlock?.date ?? '',
      rev: doc.titleBlock?.rev ?? '',
      company: doc.titleBlock?.company ?? '',
    },
  };
}

/** [ours] How long a read of the live sheet is good for: marks are drawn on every frame. */
const FRAME_MS = 200;
let liveFrame: SCH_EDIT_FRAME | null = null;
let liveUntil = 0;

/** The live schematic frame, brought up to date with the window. */
export function schFrame(): SCH_EDIT_FRAME | null {
  const now = performance.now();
  if (now >= liveUntil) {
    liveFrame = schApi?.readLive?.((f) => f) ?? null;
    liveUntil = now + FRAME_MS;
  }
  return liveFrame;
}

interface Point {
  x: number;
  y: number;
}

/** The longest straight piece of the wire that starts at \a from; a level one, if there is any. */
export function longestRun(wires: readonly [Point, Point][], from: Point): [Point, Point] | null {
  const same = (a: Point, b: Point) => a.x === b.x && a.y === b.y;
  const reached: Point[] = [from];
  const run = new Set<[Point, Point]>();
  for (let i = 0; i < reached.length; i++)
    for (const w of wires) {
      if (run.has(w) || !w.some((p) => same(p, reached[i]!))) continue;
      run.add(w);
      reached.push(...w);
    }
  const level = [...run].filter(([a, b]) => a.y === b.y);
  const length = ([a, b]: [Point, Point]) => Math.hypot(b.x - a.x, b.y - a.y);
  return (level.length > 0 ? level : [...run]).sort((a, b) => length(b) - length(a))[0] ?? null;
}

/** Where \a mark is on the sheet (mm), or null when its part is not there. */
export function sheetMark(mark: LearnMark): LearnBox | null {
  if (mark.kind === 'box') return mark;
  const frame = schFrame();
  for (const item of frame?.GetScreen()?.Items() ?? []) {
    if (item.GetClass() !== 'SCH_SYMBOL') continue;
    const symbol = item as SCH_SYMBOL;
    if (symbol.GetRef(frame!.GetCurrentSheet()) !== mark.ref) continue;
    if (mark.kind === 'part') {
      const box = symbol.GetBodyAndPinsBoundingBox();
      return {
        x: mm(box.GetX()),
        y: mm(box.GetY()),
        w: mm(box.GetWidth()),
        h: mm(box.GetHeight()),
      };
    }
    const pin = symbol.GetPins().find((p) => p.GetNumber() === mark.pin);
    if (!pin) return null;
    const at = pin.GetPosition();
    if (mark.kind === 'wire') {
      const wires = [...frame!.GetScreen()!.Items()]
        .filter((i) => i.GetClass() === 'SCH_LINE' && (i as SCH_LINE).IsWire())
        .map((i): [Point, Point] => [
          (i as SCH_LINE).GetStartPoint(),
          (i as SCH_LINE).GetEndPoint(),
        ]);
      const run = longestRun(wires, at);
      return (
        run && { x: mm((run[0].x + run[1].x) / 2), y: mm((run[0].y + run[1].y) / 2), w: 0, h: 0 }
      );
    }
    return { x: mm(at.x), y: mm(at.y), w: 0, h: 0 };
  }
  return null;
}

/** The sheet view's mm-to-canvas transform, read afresh as it is zoomed and moved. */
export function sheetToCanvas(x: number, y: number): { x: number; y: number } | null {
  const view = schFrame()?.GetCanvas()?.GetView();
  return view ? view.ToScreen({ x: x * SCH_IU_PER_MM, y: y * SCH_IU_PER_MM }) : null;
}

export function schErc(): LearnErcLine[] {
  if (!schApi?.doc()) return [];
  return schApi.erc().map((v) => ({ severity: v.severity, code: v.code, message: v.message }));
}

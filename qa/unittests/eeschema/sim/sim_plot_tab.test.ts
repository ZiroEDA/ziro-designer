// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * mathplot and SIM_PLOT_TAB against KiCad's own: qa/data/eeschema/sim_plot/*.txt are scenarios, and
 * each .out is every draw call mathplot.cpp and sim_plot_tab.cpp made for one, recorded by
 * qa/probes/sim_plot_oracle.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatF, formatG } from '@ziroeda/common/string_utils.js';
import { SIM_PLOT_COLORS } from '@ziroeda/eeschema/sim/sim_plot_colors.js';
import { EVT_SIM_CURSOR_UPDATE, SIM_PLOT_TAB } from '@ziroeda/eeschema/sim/sim_plot_tab.js';
import type { wxColour } from '@ziroeda/wx/colour.js';
import { wxBrushStyle, wxClientDC, type wxPoint } from '@ziroeda/wx/dc.js';
import {
  wxEVT_LEFT_DCLICK,
  wxEVT_LEFT_DOWN,
  wxEVT_LEFT_UP,
  wxEVT_MIDDLE_DOWN,
  wxEVT_MOTION,
  wxEVT_MOUSEWHEEL,
  type wxEventType,
  wxEvtHandler,
  wxMouseEvent,
  wxMouseWheelAxis,
} from '@ziroeda/wx/wx_event.js';
import { describe, expect, it } from 'vitest';

const DATA = join(import.meta.dirname, '../../../data/eeschema/sim_plot');

const hex = (c: wxColour): string =>
  [c.r, c.g, c.b]
    .map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('');

/** The oracle's REC_DC: 7 x 14 characters, and a line of text for each call. */
class REC_DC extends wxClientDC {
  private m_fg = '';

  constructor(
    w: number,
    h: number,
    private readonly out: string[],
  ) {
    super({ canvas: {} } as CanvasRenderingContext2D, { x: w, y: h });
  }

  private penText(): string {
    const pen = this.GetPen();
    return `pen=${hex(pen.GetColour())}/${pen.GetWidth()}/${pen.GetStyle() - 100}`;
  }

  private brushText(): string {
    const brush = this.GetBrush();
    return brush.GetStyle() === wxBrushStyle.wxBRUSHSTYLE_TRANSPARENT
      ? 'brush=none'
      : `brush=${hex(brush.GetColour())}`;
  }

  override SetTextForeground(c: wxColour): void {
    this.m_fg = hex(c);
  }
  override GetTextExtent(s: string): { x: number; y: number } {
    return { x: 7 * s.length, y: s === '' ? 0 : 14 };
  }
  override DrawText(t: string, x: number, y: number): void {
    this.out.push(`text ${x} ${y} ${this.m_fg} [${t}]`);
  }
  override DrawLine(a: number | wxPoint, b: number | wxPoint, c?: number, d?: number): void {
    this.out.push(`line ${a} ${b} ${c} ${d} ${this.penText()}`);
  }
  override DrawLines(p: readonly wxPoint[]): void {
    this.out.push(`lines ${this.penText()}${p.map(({ x, y }) => ` ${x},${y}`).join('')}`);
  }
  override DrawPoint(x: number, y: number): void {
    this.out.push(`point ${x} ${y} ${this.penText()}`);
  }
  override DrawRectangle(x: number, y: number, w: number, h: number): void {
    this.out.push(`rect ${x} ${y} ${w} ${h} ${this.penText()} ${this.brushText()}`);
  }
  override DrawPolygon(p: readonly wxPoint[]): void {
    this.out.push(
      `polygon ${this.penText()} ${this.brushText()}${p.map(({ x, y }) => ` ${x},${y}`).join('')}`,
    );
  }
  override SetClippingRegion(x: number, y: number, w: number, h: number): void {
    this.out.push(`clip ${x} ${y} ${w} ${h}`);
  }
  override DestroyClippingRegion(): void {
    this.out.push('unclip');
  }
}

/** The oracle's makeData(). */
function makeData(
  xKind: string,
  x0: number,
  dx: number,
  yKind: string,
  amp: number,
  period: number,
  n: number,
  sweep: number,
): { xs: number[]; ys: number[] } {
  const xs: number[] = [];
  const ys: number[] = [];
  let x = x0;

  for (let i = 0; i < n; i++) {
    const k = sweep > 0 ? i % sweep : i;

    if (k === 0) x = x0;
    else if (xKind === 'lin') x = x0 + k * dx;
    else x *= dx;

    const t = (k % period) / period;
    let y = 0;

    if (yKind === 'tri') y = amp * (t < 0.5 ? 4 * t - 1 : 3 - 4 * t);
    else if (yKind === 'step') y = t < 0.5 ? 0 : amp;
    else if (yKind === 'decay') y = amp / (1 + (k * k) / period);
    else if (yKind === 'holes') y = k % 7 === 3 ? Number.NaN : k % 11 === 5 ? Infinity : amp * t;

    if (sweep > 0) y *= 1 + Math.trunc(i / sweep);

    xs.push(x);
    ys.push(y);
  }

  return { xs, ys };
}

function run(aScenario: string): string[] {
  const out: string[] = [];
  let tab!: SIM_PLOT_TAB;
  let w = 0;
  let h = 0;

  SIM_PLOT_COLORS.FillDefaultColorList(false);

  const event = (type: wxEventType, x: number, y: number, left = false, middle = false) => {
    const e = new wxMouseEvent(type);
    e.SetPosition({ x, y });
    e.state.SetLeftDown(left);
    e.state.SetMiddleDown(middle);
    return e;
  };

  for (const line of aScenario.split('\n')) {
    const [op, ...args] = line.split(' ');

    if (!op || op.startsWith('#')) continue;

    out.push(`> ${line}`);

    const n = args.map(Number);
    const win = tab?.GetPlotWin();

    switch (op) {
      case 'dark':
        SIM_PLOT_COLORS.FillDefaultColorList(n[0] !== 0);
        break;
      case 'tab':
        tab = new SIM_PLOT_TAB(args.join(' '), null);
        break;
      case 'size':
        [w, h] = [n[0]!, n[1]!];
        win.SetClientSize(w, h);
        break;
      case 'trace': {
        const [sweeps, size, multi] = [n[9]!, n[10]!, n[11]!];
        const { xs, ys } = makeData(
          args[2]!,
          n[3]!,
          n[4]!,
          args[5]!,
          n[6]!,
          n[7]!,
          n[8]!,
          sweeps > 1 ? size : 0,
        );
        tab.SetTraceData(
          tab.GetOrAddTrace(args[0]!, n[1]!),
          xs,
          ys,
          sweeps,
          size < 0 ? Number.POSITIVE_INFINITY : size,
          multi !== 0,
          multi === 2 ? ['R1=1k', 'R1=2k'] : [],
        );
        break;
      }
      case 'reset':
        tab.ResetScales(n[0] !== 0);
        break;
      case 'grid':
        tab.ShowGrid(n[0] !== 0);
        break;
      case 'legend':
        tab.ShowLegend(true);
        tab.SetLegendPosition({ x: n[0]!, y: n[1]! });
        break;
      case 'dotted':
        tab.SetDottedSecondary(n[0] !== 0);
        break;
      case 'scale':
        if (n[0] === 1) tab.SetY1Scale(n[1] !== 0, n[2]!, n[3]!);
        if (n[0] === 2) tab.SetY2Scale(n[1] !== 0, n[2]!, n[3]!);
        if (n[0] === 3) tab.SetY3Scale(n[1] !== 0, n[2]!, n[3]!);
        break;
      case 'cursor':
        tab.EnableCursor(tab.GetTrace(args[0]!, n[1]!)!, n[2]!, args[0]!);
        break;
      case 'uncursor':
        tab.DisableCursor(tab.GetTrace(args[0]!, n[1]!)!, n[2]!);
        break;
      case 'cursorx':
        tab.GetTrace(args[0]!, n[1]!)!.GetCursor(n[2]!)!.SetCoordX(n[3]!);
        break;
      case 'del':
        tab.DeleteTrace(args[0]!, n[1]!);
        break;
      case 'wheel': {
        const e = event(wxEVT_MOUSEWHEEL, n[1]!, n[2]!);
        e.m_wheelRotation = n[0]!;
        e.m_wheelAxis = n[4]
          ? wxMouseWheelAxis.wxMOUSE_WHEEL_HORIZONTAL
          : wxMouseWheelAxis.wxMOUSE_WHEEL_VERTICAL;
        e.SetControlDown(args[3] === 'ctrl');
        e.SetShiftDown(args[3] === 'shift');
        e.SetAltDown(args[3] === 'alt');
        win.onMouseWheel(e);
        break;
      }
      case 'actions':
        tab.ApplyPreferences({
          mouse_wheel_actions: {
            vertical_unmodified: n[0]!,
            vertical_with_ctrl: n[1]!,
            vertical_with_shift: n[2]!,
            vertical_with_alt: n[3]!,
            horizontal: n[4]!,
          },
        });
        break;
      case 'down':
        win.onMouseLeftDown(event(wxEVT_LEFT_DOWN, n[0]!, n[1]!, true));
        break;
      case 'drag':
        win.onMouseMove(event(wxEVT_MOTION, n[0]!, n[1]!, true));
        break;
      case 'up':
        win.onMouseLeftRelease(event(wxEVT_LEFT_UP, n[0]!, n[1]!));
        break;
      case 'dclick':
        win.onMouseLeftDClick(event(wxEVT_LEFT_DCLICK, n[0]!, n[1]!, true));
        break;
      case 'mdown':
        win.OnMouseMiddleDown(event(wxEVT_MIDDLE_DOWN, n[0]!, n[1]!, false, true));
        break;
      case 'mdrag':
        win.onMouseMove(event(wxEVT_MOTION, n[0]!, n[1]!, false, true));
        break;
      case 'menu':
        win.OnMenu(2000 + n[0]!);
        break;
      case 'locky':
        win.LockY(n[0] !== 0);
        break;
      case 'language':
        tab.OnLanguageChanged();
        break;
      case 'plot': {
        const dc = new REC_DC(w, h, out);
        const g = (v: number) => formatG(v, 12);

        win.SetScr(w, h);
        dc.SetTextForeground(win.GetForegroundColour());
        for (let i = 0; i < win.CountAllLayers(); i++) win.GetLayer(i)!.Plot(dc, win);

        out.push(
          `labels ${tab.GetLabelX()}|${tab.GetLabelY1()}|${tab.GetLabelY2()}|${tab.GetLabelY3()} ` +
            `units ${tab.GetUnitsX()}|${tab.GetUnitsY1()}|${tab.GetUnitsY2()}|${tab.GetUnitsY3()}`,
          `view ${g(win.GetPosX())} ${g(win.GetPosY())} ${g(win.GetScaleX())} ${g(win.GetScaleY())} ` +
            `undo ${win.UndoZoomStackSize()} ${win.RedoZoomStackSize()}`,
        );

        for (const [id, trace] of tab.GetTraces()) {
          for (const [cid, c] of trace.GetCursors()) {
            if (!c) continue;
            const { x, y } = c.GetCoords();
            out.push(
              `cursor ${id} ${cid} ${formatG(x, 10)} ${Number.isNaN(y) ? 'nan' : formatG(y, 10)}`,
            );
          }
        }
        break;
      }
      default:
        throw new Error(op);
    }
  }

  return out;
}

describe("the plot draws what KiCad's does", () => {
  it.each(['tran', 'ac', 'cursors', 'dc', 'noise_fft_sp', 'zoom'])('%s', (name) => {
    const read = (ext: string) => readFileSync(join(DATA, `${name}.${ext}`), 'utf8');
    // -nan and nan are one value, and a sign x86 gives it
    const expected = read('out').replaceAll('-nan', 'nan').trimEnd().split('\n');
    const ours = run(read('txt'));

    const at = ours.findIndex((line, i) => line !== expected[i]);
    const step = ours
      .slice(0, at + 1)
      .filter((line) => line.startsWith('>'))
      .at(-1);
    expect(at === -1 ? null : { step, at, ours: ours[at], KiCad: expected[at] }).toBeNull();
    expect(ours.length).toBe(expected.length);
  });
});

describe('the pieces the recordings cannot show', () => {
  it('centres a label as wxDC does, an odd space rounding down on either side', () => {
    const out: string[] = [];
    const dc = new REC_DC(100, 100, out);

    // 14 x 14 text: ( 2 * 10 + 21 - 14 ) / 2 and ( 2 * 10 + 17 - 14 ) / 2
    dc.DrawLabel('ab', { x: 10, y: 10, width: 21, height: 17 });
    // wider than its rectangle: ( 20 + 9 - 14 ) / 2
    dc.DrawLabel('ab', { x: 10, y: 10, width: 9, height: 14 });

    expect(out.map((line) => line.split(' ').slice(0, 3).join(' '))).toEqual([
      'text 13 11',
      'text 7 10',
    ]);
  });

  it("formats a tie and a zero as C's %f", () => {
    // printf '%.0f %.0f %.0f %.2f %.2f %.1f %.1f' 0.5 1.5 2.5 0.125 0.375 -0.25 -0
    expect(
      [
        [0.5, 0],
        [1.5, 0],
        [2.5, 0],
        [0.125, 2],
        [0.375, 2],
        [-0.25, 1],
        [-0, 1],
      ].map(([v, p]) => formatF(v!, p!)),
    ).toEqual(['0', '2', '2', '0.12', '0.38', '-0.2', '-0.0']);
  });

  it("lists its traces in std::map's order", () => {
    const tab = new SIM_PLOT_TAB('.tran 1 10', null);

    for (const name of ['V(b)', 'V(a)', 'I(R1)']) tab.GetOrAddTrace(name, 0x101);

    expect(tab.GetTraces().map(([, trace]) => trace.GetDisplayName())).toEqual([
      'I(R1)',
      'V(a)',
      'V(b)',
    ]);
  });
});

describe('SIM_PLOT_TAB', () => {
  it('tells its parent when a cursor comes, goes, or is placed by a paint', async () => {
    const parent = new wxEvtHandler();
    let updates = 0;
    parent.Connect(EVT_SIM_CURSOR_UPDATE, () => updates++);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

    const tab = new SIM_PLOT_TAB('.tran 1 10', parent);
    const trace = tab.GetOrAddTrace('V(a)', 0x101);
    tab.SetTraceData(trace, [0, 5, 10], [0, 1, 2], 1, Number.POSITIVE_INFINITY);
    tab.GetPlotWin().SetClientSize(400, 300);

    tab.EnableCursor(trace, 1, 'V(a)');
    expect(updates).toBe(0);
    await settle();
    expect(updates).toBe(1);

    tab.GetPlotWin().OnPaint(new REC_DC(400, 300, []));
    await settle();
    expect(updates).toBe(2);

    tab.DisableCursor(trace, 1);
    await settle();
    expect(updates).toBe(3);
  });
});

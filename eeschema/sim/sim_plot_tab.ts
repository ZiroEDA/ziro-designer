// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_plot_tab.{h,cpp}`: `SIM_PLOT_TAB`, a tab with a plot, its `TRACE`s and the
 * `CURSOR`s on them.
 */
import { distance, inverted, mix } from '@ziroeda/common/gal/color4d.js';
import { formatF } from '@ziroeda/common/string_utils.js';
import {
  type MouseWheelActionSet,
  mpALIGN_BORDER_RIGHT,
  mpALIGN_BOTTOM,
  mpALIGN_LEFT,
  mpALIGN_RIGHT,
  mpFXYVector,
  mpInfoLayer,
  mpInfoLegend,
  type mpScaleBase,
  mpScaleX,
  type mpScaleXBase,
  mpScaleXLog,
  mpScaleY,
  mpWindow,
  pow10,
  type TICK_LABEL,
} from '@ziroeda/common/widgets/mathplot.js';
import { KiROUND } from '@ziroeda/kimath/src/math/util.js';
import type { wxColour } from '@ziroeda/wx/colour.js';
import {
  type wxClientDC,
  wxBrush,
  wxNORMAL_FONT,
  wxPen,
  wxPenStyle,
  type wxPoint,
} from '@ziroeda/wx/dc.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxEvent, type wxEvtHandler, wxNewEventType, wxQueueEvent } from '@ziroeda/wx/wx_event.js';
import { wxCmp } from '@ziroeda/wx/wxstring.js';
import { COLOR_SET, SIM_PLOT_COLORS } from './sim_plot_colors.js';
import type { SIM_PREFERENCES } from './sim_preferences.js';
import { SIM_TAB } from './sim_tab.js';
import {
  MagnitudeToDb,
  SIM_TYPE,
  SPT_AC_GAIN,
  SPT_AC_PHASE,
  SPT_CURRENT,
  SPT_POWER,
  SPT_UNKNOWN,
  SPT_VOLTAGE,
  SPT_Y_AXIS_MASK,
} from './sim_types.js';
import { SPICE_VALUE } from './spice_value.js';

export const EVT_SIM_CURSOR_UPDATE = wxNewEventType();

const cursorUpdate = (): wxEvent => new wxEvent(EVT_SIM_CURSOR_UPDATE, true);

/** exponent, suffix. Upstream lists T and P after these, and its loop stops before them. */
const SI_POWERS: readonly (readonly [number, string])[] = [
  [-18, 'a'],
  [-15, 'f'],
  [-12, 'p'],
  [-9, 'n'],
  [-6, 'u'],
  [-3, 'm'],
  [0, ''],
  [3, 'k'],
  [6, 'M'],
  [9, 'G'],
];

function getSISuffix(x: number, unit: string): { power: number; suffix: string } {
  const abs = Math.abs(x);

  for (const [exponent, suffix] of SI_POWERS) {
    const r_cur = pow10(exponent);

    if (abs >= r_cur && abs < r_cur * 1000.0) return { power: exponent, suffix: suffix + unit };
  }

  return { power: 0, suffix: unit };
}

function countSignificantDigits(k: number): number {
  while (k && k % 10 === 0) k = Math.trunc(k / 10);

  let n = 0;

  while (k !== 0) {
    n++;
    k = Math.trunc(k / 10);
  }

  return n;
}

function countDecimalDigits(x: number, maxDigits: number): number {
  if (!Number.isFinite(x)) return 0;

  const k = Math.trunc((x - Math.floor(x)) * pow10(maxDigits));

  // check for trailing 9's
  return Math.min(countSignificantDigits(k), countSignificantDigits(k + 1));
}

const MAX_DIGITS = 3;
const MAX_DISAMBIGUATION_DIGITS = 6;

/** What LIN_SCALE<> adds to the scale it derives from. */
class LIN_FORMAT {
  private m_base_axis_label = '';

  constructor(readonly m_unit: string) {}

  /** `LIN_SCALE::formatLabels()`: label the ticks and return the axis name with its SI suffix. */
  format(aLabels: TICK_LABEL[], aMaxVis: number, aName: string): string {
    const { power, suffix } = getSISuffix(aMaxVis, this.m_unit);
    const sf = pow10(power);
    let digits = 0;
    let duplicateLabels = false;

    for (const l of aLabels) digits = Math.max(digits, countDecimalDigits(l.pos / sf, MAX_DIGITS));

    do {
      aLabels.forEach((l, ii) => {
        l.label = formatF(l.pos / sf, digits);
        l.visible = true;

        if (ii > 0 && l.label === aLabels[ii - 1]!.label) duplicateLabels = true;
      });
    } while (duplicateLabels && ++digits <= MAX_DISAMBIGUATION_DIGITS);

    if (this.m_base_axis_label === '') this.m_base_axis_label = aName;

    return `${this.m_base_axis_label} (${suffix})`;
  }
}

/** A scale that knows the unit it is in. */
interface UNIT_SCALE {
  GetUnits(): string;
}

/** `LIN_SCALE<mpScaleX>`. */
class LIN_SCALE_X extends mpScaleX implements UNIT_SCALE {
  private readonly m_format: LIN_FORMAT;

  constructor(name: string, unit: string, flags: number) {
    super(name, flags, false);
    this.m_format = new LIN_FORMAT(unit);
  }

  GetUnits(): string {
    return this.m_format.m_unit;
  }

  protected override formatLabels(): void {
    this.SetName(
      this.m_format.format(this.m_tickLabels, this.AbsVisibleMaxValue(), this.GetName()),
    );
  }
}

/** `LIN_SCALE<mpScaleY>`. */
class LIN_SCALE_Y extends mpScaleY implements UNIT_SCALE {
  private readonly m_format: LIN_FORMAT;

  constructor(name: string, unit: string, flags: number) {
    super(name, flags, false);
    this.m_format = new LIN_FORMAT(unit);
  }

  GetUnits(): string {
    return this.m_format.m_unit;
  }

  protected override formatLabels(): void {
    this.SetName(
      this.m_format.format(this.m_tickLabels, this.AbsVisibleMaxValue(), this.GetName()),
    );
  }
}

class TIME_SCALE extends LIN_SCALE_X {
  protected m_startTime = 0.0;
  protected m_endTime = 1.0;

  override ExtendDataRange(minV: number, maxV: number): void {
    super.ExtendDataRange(minV, maxV);

    // Time is never longer than the simulation itself
    if (this.m_minV < this.m_startTime) this.m_minV = this.m_startTime;

    if (this.m_maxV > this.m_endTime) this.m_maxV = this.m_endTime;
  }

  SetStartAndEnd(aStartTime: number, aEndTime: number): void {
    this.m_startTime = aStartTime;
    this.m_endTime = aEndTime;
    this.ResetDataRange();
  }

  override ResetDataRange(): void {
    this.m_minV = this.m_startTime;
    this.m_maxV = this.m_endTime;
    this.m_rangeSet = true;
  }
}

/** `LOG_SCALE<mpScaleXLog>`. */
class LOG_SCALE extends mpScaleXLog implements UNIT_SCALE {
  constructor(
    name: string,
    private readonly m_unit: string,
    flags: number,
  ) {
    super(name, flags, false);
  }

  GetUnits(): string {
    return this.m_unit;
  }

  protected override formatLabels(): void {
    for (const l of this.m_tickLabels) {
      const { power, suffix } = getSISuffix(l.pos, this.m_unit);
      const value = l.pos / pow10(power);

      l.label = formatF(value, countDecimalDigits(value, MAX_DIGITS)) + suffix;
      l.visible = true;
    }
  }
}

const unitsOf = (aScale: mpScaleBase | null): string =>
  aScale instanceof LOG_SCALE || aScale instanceof LIN_SCALE_X || aScale instanceof LIN_SCALE_Y
    ? aScale.GetUnits()
    : '';

/** The first index in [aBegin, aEnd) whose value is above \a aValue: `std::upper_bound`. */
function upperBound(
  aData: ArrayLike<number>,
  aBegin: number,
  aEnd: number,
  aValue: number,
): number {
  let first = aBegin;
  let count = aEnd - aBegin;

  while (count > 0) {
    const step = count >> 1;

    if (!(aValue < aData[first + step]!)) {
      first += step + 1;
      count -= step + 1;
    } else {
      count = step;
    }
  }

  return first;
}

const DRAG_MARGIN = 10;

/** Cursor attached to a trace to follow its values. */
export class CURSOR extends mpInfoLayer {
  private m_updateRequired = true;
  private m_updateRef = false;
  private m_coords: wxPoint = { x: 0, y: 0 };
  private m_window: mpWindow | null = null;
  private m_sweepIndex = 0;
  private m_snapToNearest = false;
  private m_snapTargetY = 0;

  constructor(private readonly m_trace: TRACE) {
    super({ x: 0, y: 0, width: DRAG_MARGIN, height: DRAG_MARGIN });
  }

  SetX(aX: number): void {
    this.m_reference.x = 0;
    this.m_updateRef = true;
    this.Move({ x: aX, y: 0 });
  }

  Update(): void {
    this.m_updateRequired = true;
  }

  GetCoords(): Readonly<wxPoint> {
    return this.m_coords;
  }

  SetCoordX(aValue: number): void {
    const oldCoords = { ...this.m_coords };

    this.doSetCoordX(aValue);
    this.m_updateRequired = false;
    this.m_updateRef = true;

    if (this.m_window) {
      super.Move({
        x: this.m_window.x2p(this.m_trace.x2s(this.m_coords.x - oldCoords.x)),
        y: this.m_window.y2p(this.m_trace.y2s(this.m_coords.y - oldCoords.y)),
      });

      this.m_window.Refresh();
    }
  }

  override Move(aDelta: wxPoint): void {
    this.Update();

    if (this.hasSweeps() && this.m_window) {
      const plotY = this.m_window.p2y(this.m_reference.y + aDelta.y);
      this.m_snapTargetY = this.m_trace.s2y(plotY);
      this.m_snapToNearest = true;
    }

    super.Move(aDelta);
  }

  /** Whether the trace holds several runs, laid end to end. */
  private hasSweeps(): boolean {
    return (
      this.m_trace.IsMultiRun() &&
      this.m_trace.GetSweepCount() > 1 &&
      this.m_trace.GetSweepSize() !== Number.POSITIVE_INFINITY
    );
  }

  /** On to the next run. */
  override OnDoubleClick(aPoint: wxPoint, aWindow: mpWindow): boolean {
    if (!this.Inside(aPoint) || !this.hasSweeps() || this.m_trace.GetSweepSize() === 0) {
      return false;
    }

    const sweepCount = this.m_trace.GetSweepCount();

    if (this.m_sweepIndex < 0 || this.m_sweepIndex >= sweepCount) this.m_sweepIndex = 0;

    this.m_sweepIndex = (this.m_sweepIndex + 1) % sweepCount;

    this.Update();
    this.m_updateRef = true;
    this.m_window = aWindow;
    aWindow.Refresh();

    return true;
  }

  /** The trace at the cursor's x, between the samples of [aStart, aEnd); null outside them. */
  private interpolate(aStart: number, aEnd: number): number | null {
    const dataX = this.m_trace.GetDataX();
    const dataY = this.m_trace.GetDataY();
    const maxIdx = upperBound(dataX, aStart, aEnd, this.m_coords.x);
    const minIdx = maxIdx - 1;

    if (minIdx < aStart || maxIdx >= aEnd || maxIdx >= dataX.length) return null;

    const leftX = dataX[minIdx]!;
    const rightX = dataX[maxIdx]!;
    const leftY = dataY[minIdx]!;
    const rightY = dataY[maxIdx]!;

    return leftY + ((rightY - leftY) / (rightX - leftX)) * (this.m_coords.x - leftX);
  }

  private doSetCoordX(aValue: number): void {
    this.m_coords.x = aValue;

    const count = this.m_trace.GetDataX().length;

    if (count <= 1) return;

    const snapToNearest = this.m_snapToNearest;
    this.m_snapToNearest = false;

    let startIdx = 0;
    let endIdx = count;
    const sweepCount = this.m_trace.GetSweepCount();
    const sweepSize = this.m_trace.GetSweepSize();
    const hasSweeps = this.hasSweeps() && sweepSize > 0;

    if (snapToNearest && hasSweeps && Number.isFinite(this.m_snapTargetY)) {
      let bestDistance = Number.POSITIVE_INFINITY;

      for (let sweepIdx = 0; sweepIdx < sweepCount; ++sweepIdx) {
        const candidateStart = sweepIdx * sweepSize;
        const candidateEnd = Math.min(count, candidateStart + sweepSize);

        if (candidateStart >= candidateEnd) continue;

        const value = this.interpolate(candidateStart, candidateEnd);

        if (value === null) continue;

        // NaN, from two samples at one x, is nearer than nothing
        const distanceY = Math.abs(value - this.m_snapTargetY);

        if (distanceY < bestDistance) {
          bestDistance = distanceY;
          this.m_sweepIndex = sweepIdx;
        }
      }
    }

    if (hasSweeps && sweepCount * sweepSize <= count) {
      if (this.m_sweepIndex < 0 || this.m_sweepIndex >= sweepCount) {
        this.m_sweepIndex = Math.max(sweepCount - 1, 0);
      }

      startIdx = this.m_sweepIndex * sweepSize;
      endIdx = Math.min(count, startIdx + sweepSize);
    } else {
      this.m_sweepIndex = 0;
    }

    // Simulation may not be complete yet, or we may have a cursor off the beginning or end
    // of the data.  Either way, that's where the user put it.  Don't second guess them; just
    // leave its y value undefined.
    this.m_coords.y = this.interpolate(startIdx, endIdx) ?? Number.NaN;
  }

  private getID(): string {
    for (const [id, cursor] of this.m_trace.GetCursors()) {
      if (cursor === this) return String(id);
    }

    return '';
  }

  override Plot(aDC: wxClientDC, aWindow: mpWindow): void {
    if (!this.m_window) this.m_window = aWindow;

    if (!this.m_visible || this.m_trace.GetDataX().length <= 1) return;

    if (this.m_updateRequired) {
      this.doSetCoordX(this.m_trace.s2x(aWindow.p2x(this.m_dim.x)));
      this.m_updateRequired = false;

      // Notify the parent window about the changes
      const parent = aWindow.GetParent();

      if (parent) wxQueueEvent(parent, cursorUpdate());
    } else {
      this.m_updateRef = true;
    }

    if (this.m_updateRef) {
      this.UpdateReference();
      this.m_updateRef = false;
    }

    if (!Number.isFinite(this.m_coords.x)) return;

    // A silent trace interpolates to no y value at all, so carry the x cursor on its own
    const hasY = Number.isFinite(this.m_coords.y);

    // Line length in horizontal and vertical dimensions
    const cursorPos = {
      x: aWindow.x2p(this.m_trace.x2s(this.m_coords.x)),
      y: hasY ? aWindow.y2p(this.m_trace.y2s(this.m_coords.y)) : 0,
    };

    const leftPx = aWindow.GetMarginLeft();
    const rightPx = aWindow.GetScrX() - aWindow.GetMarginRight();
    const topPx = aWindow.GetMarginTop();
    const bottomPx = aWindow.GetScrY() - aWindow.GetMarginBottom();

    const fg = aWindow.GetForegroundColour();
    const cursorColor = mix(this.m_trace.GetTraceColour(), fg, 0.6);
    const textColor = distance(cursorColor, fg) < 0.66 ? inverted(fg) : fg;

    aDC.SetPen(
      new wxPen(
        cursorColor,
        this.GetPen().GetWidth(),
        this.m_continuous ? wxPenStyle.wxPENSTYLE_SOLID : wxPenStyle.wxPENSTYLE_LONG_DASH,
      ),
    );

    if (hasY && topPx < cursorPos.y && cursorPos.y < bottomPx) {
      aDC.DrawLine(leftPx, cursorPos.y, rightPx, cursorPos.y);
    }

    if (!(leftPx < cursorPos.x && cursorPos.x < rightPx)) return;

    aDC.DrawLine(cursorPos.x, topPx, cursorPos.x, bottomPx);

    const id = this.getID();
    const size = aDC.GetTextExtent('M');
    const textRect = {
      x: cursorPos.x + 1 - (size.x >> 1),
      y: topPx - 4 - size.y,
      width: size.x,
      height: size.y,
    };

    // Because a "1" looks off-center if it's actually centred.
    if (id === '1') textRect.x -= 1;

    // We want an equalateral triangle, so use size.y for both axes.
    // Make sure it's an even number so the slopes of the sides will be identical.
    const side = ((size.y + 3) >> 1) * 2;
    const brush = new wxBrush();

    brush.SetColour(this.m_trace.GetTraceColour());
    aDC.SetBrush(brush);
    aDC.DrawPolygon([
      { x: cursorPos.x - 1 - side / 2, y: topPx - side },
      { x: cursorPos.x + 1 + side / 2, y: topPx - side },
      { x: cursorPos.x, y: topPx },
    ]);

    aDC.SetTextForeground(textColor);
    aDC.DrawLabel(id, textRect);

    if (!this.hasSweeps()) return;

    const runLabel =
      this.m_trace.GetMultiRunLabels()[this.m_sweepIndex] ??
      _('Run %d').replace('%d', String(this.m_sweepIndex + 1));
    const runSize = aDC.GetTextExtent(runLabel);
    // textRect.GetRight() + 6, inflated by 3 and 1
    const runRect = {
      x: textRect.x + textRect.width - 1 + 6 - 3,
      y: textRect.y - 1,
      width: runSize.x + 6,
      height: runSize.y + 2,
    };
    const labelBrush = new wxBrush();

    labelBrush.SetColour(aWindow.GetBackgroundColour());
    aDC.SetPen(new wxPen(cursorColor, 1));
    aDC.SetBrush(labelBrush);
    aDC.DrawRectangle(runRect.x, runRect.y, runRect.width, runRect.height);
    aDC.SetTextForeground(cursorColor);
    aDC.DrawLabel(runLabel, runRect);
  }

  override Inside(aPoint: wxPoint): boolean {
    if (!this.m_window) return false;

    // An undefined coordinate draws no line, so it offers nothing to grab
    const { x, y } = this.m_coords;

    return (
      (Number.isFinite(x) &&
        Math.abs(aPoint.x - this.m_window.x2p(this.m_trace.x2s(x))) <= DRAG_MARGIN) ||
      (Number.isFinite(y) &&
        Math.abs(aPoint.y - this.m_window.y2p(this.m_trace.y2s(y))) <= DRAG_MARGIN)
    );
  }

  override UpdateReference(): void {
    if (!this.m_window) return;

    // An undefined coordinate has no pixel, so keep the last good reference for a drag to
    // measure against
    if (Number.isFinite(this.m_coords.x)) {
      this.m_reference.x = this.m_window.x2p(this.m_trace.x2s(this.m_coords.x));
    }

    if (Number.isFinite(this.m_coords.y)) {
      this.m_reference.y = this.m_window.y2p(this.m_trace.y2s(this.m_coords.y));
    }
  }
}

export class TRACE extends mpFXYVector {
  private readonly m_cursors = new Map<number, CURSOR | null>();
  private m_traceColour: wxColour = { r: 0, g: 0, b: 0, a: 0 };
  private m_isMultiRun = false;
  private m_multiRunLabels: readonly string[] = [];

  constructor(
    aName: string,
    private readonly m_traceType: number,
  ) {
    super(aName);
    this.SetContinuity(true);
    this.ShowName(false);
    this.SetName(aName);
  }

  override SetName(aName: string): void {
    for (const cursor of this.m_cursors.values()) cursor?.SetName(aName);

    super.SetName(aName);

    if (this.m_traceType & SPT_AC_GAIN) this.m_displayName = aName + _(' (gain)');
    else if (this.m_traceType & SPT_AC_PHASE) this.m_displayName = aName + _(' (phase)');
    else this.m_displayName = aName;
  }

  /** Assigns new data set for the trace. aX and aY need to have the same length. */
  override SetData(aX: ArrayLike<number>, aY: ArrayLike<number>): void {
    for (const cursor of this.m_cursors.values()) cursor?.Update();

    super.SetData(aX, aY);
  }

  GetDataX(): ArrayLike<number> {
    return this.m_xs;
  }

  GetDataY(): ArrayLike<number> {
    return this.m_ys;
  }

  HasCursor(aCursorId: number): boolean {
    return this.GetCursor(aCursorId) !== null;
  }

  SetCursor(aCursorId: number, aCursor: CURSOR | null): void {
    this.m_cursors.set(aCursorId, aCursor);
  }

  GetCursor(aCursorId: number): CURSOR | null {
    return this.m_cursors.get(aCursorId) ?? null;
  }

  /** The cursors by id, lowest first. */
  GetCursors(): [number, CURSOR | null][] {
    return [...this.m_cursors].sort(([a], [b]) => a - b);
  }

  GetType(): number {
    return this.m_traceType;
  }

  SetTraceColour(aColour: wxColour): void {
    this.m_traceColour = aColour;
  }

  GetTraceColour(): wxColour {
    return this.m_traceColour;
  }

  SetIsMultiRun(aIsMultiRun: boolean): void {
    this.m_isMultiRun = aIsMultiRun;
  }

  IsMultiRun(): boolean {
    return this.m_isMultiRun;
  }

  SetMultiRunLabels(aLabels: readonly string[]): void {
    this.m_multiRunLabels = aLabels;
  }

  GetMultiRunLabels(): readonly string[] {
    return this.m_multiRunLabels;
  }
}

/** The swept quantity of a `.dc` command by its first letter: the axis name and its unit. */
const DC_AXES: Record<string, { name: () => string; unit: string }> = {
  v: { name: () => _('Voltage (swept)'), unit: 'V' },
  i: { name: () => _('Current (swept)'), unit: 'A' },
  r: { name: () => _('Resistance (swept)'), unit: '\u2126' },
  t: { name: () => _('Temperature (swept)'), unit: '°C' },
};

/** `KIUI::GetStatusFont( m_plotWin )`: the window's own font. */
const STATUS_FONT = wxNORMAL_FONT;

export class SIM_PLOT_TAB extends SIM_TAB {
  m_LastLegendPosition: wxPoint;

  private readonly m_colors = new SIM_PLOT_COLORS();
  private readonly m_sessionTraceColors = new Map<string, wxColour>();
  private readonly m_plotWin: mpWindow;
  private readonly m_traces = new Map<string, TRACE>();
  private m_axis_x: mpScaleXBase | null = null;
  private m_axis_y1: mpScaleY | null = null;
  private m_axis_y2: mpScaleY | null = null;
  private m_axis_y3: mpScaleY | null = null;
  private readonly m_legend: mpInfoLegend;
  private m_dotted_cp = false;
  /** Measurements (and their format strings). */
  private readonly m_measurements: [string, string][] = [];

  constructor(aSimCommand: string, parent: wxEvtHandler | null) {
    super(aSimCommand, parent);

    this.m_plotWin = new mpWindow(this);
    this.m_plotWin.LimitView(true);
    this.m_plotWin.SetMargins(30, 70, 45, 70);
    this.UpdatePlotColors();

    this.updateAxes();

    // a mpInfoLegend displays le name of traces on the left top panel corner:
    this.m_legend = new mpInfoLegend({ x: 0, y: 0, width: 200, height: 40 }); // [data]
    this.m_legend.SetVisible(false);
    this.m_plotWin.AddLayer(this.m_legend);
    this.m_LastLegendPosition = this.m_legend.GetPosition();

    this.m_plotWin.UpdateAll();
  }

  override ApplyPreferences(aPrefs: SIM_PREFERENCES): void {
    const s = aPrefs.mouse_wheel_actions;
    const actions: MouseWheelActionSet = {
      verticalUnmodified: s.vertical_unmodified,
      verticalWithCtrl: s.vertical_with_ctrl,
      verticalWithShift: s.vertical_with_shift,
      verticalWithAlt: s.vertical_with_alt,
      horizontal: s.horizontal,
    };

    this.m_plotWin.SetMouseWheelActions(actions);
  }

  GetLabelX(): string {
    return this.m_axis_x?.GetName() ?? '';
  }

  GetLabelY1(): string {
    return this.m_axis_y1?.GetName() ?? '';
  }

  GetLabelY2(): string {
    return this.m_axis_y2?.GetName() ?? '';
  }

  GetLabelY3(): string {
    return this.m_axis_y3?.GetName() ?? '';
  }

  GetY1Scale(): ReturnType<mpScaleBase['GetAxisMinMax']> {
    return this.m_axis_y1?.GetAxisMinMax() ?? { locked: false, range: null };
  }

  GetY2Scale(): ReturnType<mpScaleBase['GetAxisMinMax']> {
    return this.m_axis_y2?.GetAxisMinMax() ?? { locked: false, range: null };
  }

  GetY3Scale(): ReturnType<mpScaleBase['GetAxisMinMax']> {
    return this.m_axis_y3?.GetAxisMinMax() ?? { locked: false, range: null };
  }

  SetY1Scale(aLock: boolean, aMin: number, aMax: number): void {
    this.m_axis_y1?.SetAxisMinMax(aLock, aMin, aMax);
  }

  SetY2Scale(aLock: boolean, aMin: number, aMax: number): void {
    this.m_axis_y2?.SetAxisMinMax(aLock, aMin, aMax);
  }

  SetY3Scale(aLock: boolean, aMin: number, aMax: number): void {
    this.m_axis_y3?.SetAxisMinMax(aLock, aMin, aMax);
  }

  GetUnitsX(): string {
    return unitsOf(this.m_axis_x);
  }

  GetUnitsY1(): string {
    return unitsOf(this.m_axis_y1);
  }

  GetUnitsY2(): string {
    return unitsOf(this.m_axis_y2);
  }

  GetUnitsY3(): string {
    return unitsOf(this.m_axis_y3);
  }

  /** The traces by id, in std::map's order. */
  GetTraces(): [string, TRACE][] {
    return [...this.m_traces].sort(([a], [b]) => wxCmp(a, b));
  }

  GetTrace(aVecName: string, aType: number): TRACE | null {
    return this.m_traces.get(this.getTraceId(aVecName, aType)) ?? null;
  }

  private axes(): mpScaleBase[] {
    return [this.m_axis_x, this.m_axis_y1, this.m_axis_y2, this.m_axis_y3].filter(
      (axis) => axis !== null,
    );
  }

  ShowGrid(aEnable: boolean): void {
    for (const axis of this.axes()) axis.SetTicks(!aEnable);

    this.m_plotWin.UpdateAll();
  }

  IsGridShown(): boolean {
    if (!this.m_axis_x || !this.m_axis_y1) return false;

    return !this.m_axis_x.GetTicks();
  }

  ShowLegend(aEnable: boolean): void {
    this.m_legend.SetVisible(aEnable);
    this.m_plotWin.UpdateAll();
  }

  IsLegendShown(): boolean {
    return this.m_legend.IsVisible();
  }

  GetLegendPosition(): wxPoint {
    return this.m_legend.GetPosition();
  }

  SetLegendPosition(aPosition: wxPoint): void {
    this.m_legend.Move(aPosition);
    this.m_legend.UpdateReference();
    this.m_LastLegendPosition = aPosition;
  }

  /** Draw secondary signal traces (current or phase) with dotted lines */
  SetDottedSecondary(aEnable: boolean): void {
    this.m_dotted_cp = aEnable;

    for (const trace of this.m_traces.values()) this.UpdateTraceStyle(trace);

    this.m_plotWin.UpdateAll();
  }

  GetDottedSecondary(): boolean {
    return this.m_dotted_cp;
  }

  GetPlotWin(): mpWindow {
    return this.m_plotWin;
  }

  Measurements(): [string, string][] {
    return this.m_measurements;
  }

  private getTraceId(aVectorName: string, aType: number): string {
    return `${aVectorName}${aType & SPT_Y_AXIS_MASK}`;
  }

  /** Name an axis aligned as \a aAlign and put it on the plot. */
  private addAxis<T extends mpScaleBase>(aAxis: T, aAlign: number): T {
    aAxis.SetNameAlign(aAlign);
    this.m_plotWin.AddLayer(aAxis);

    return aAxis;
  }

  private addLogX(): mpScaleXBase {
    return this.addAxis(new LOG_SCALE('', 'Hz', mpALIGN_BOTTOM), mpALIGN_BOTTOM);
  }

  private addY(aUnit: string, aAlign: number, aMaster: mpScaleY | null = null): mpScaleY {
    const axis = new LIN_SCALE_Y('', aUnit, aAlign);

    axis.SetMasterScale(aMaster);

    return this.addAxis(axis, aAlign);
  }

  /** Create/Ensure axes are available for plotting */
  private updateAxes(aNewTraceType: number = SPT_UNKNOWN): void {
    const simType = this.GetSimType();

    switch (simType) {
      case SIM_TYPE.ST_AC:
      case SIM_TYPE.ST_SP: {
        const isAC = simType === SIM_TYPE.ST_AC;

        if (!this.m_axis_x) {
          this.m_axis_x = this.addLogX();
          this.m_axis_y1 = this.addY(isAC ? 'dB' : '', mpALIGN_LEFT);
          this.m_axis_y2 = this.addY('°', mpALIGN_RIGHT, this.m_axis_y1);
        }

        this.m_axis_x.SetName(_('Frequency'));
        this.m_axis_y1?.SetName(isAC ? _('Gain') : _('Amplitude'));
        this.m_axis_y2?.SetName(_('Phase'));
        break;
      }

      case SIM_TYPE.ST_DC:
        this.prepareDCAxes(aNewTraceType);
        break;

      case SIM_TYPE.ST_NOISE:
        if (!this.m_axis_x) {
          this.m_axis_x = this.addLogX();

          if ((aNewTraceType & SPT_CURRENT) === 0) this.m_axis_y1 = this.addY('', mpALIGN_LEFT);
          else this.m_axis_y2 = this.addY('', mpALIGN_RIGHT);
        }

        this.m_axis_x.SetName(_('Frequency'));
        this.m_axis_y1?.SetName(_('Noise (V/√Hz)'));
        this.m_axis_y2?.SetName(_('Noise (A/√Hz)'));
        break;

      case SIM_TYPE.ST_FFT:
        if (!this.m_axis_x) {
          this.m_axis_x = this.addLogX();
          this.m_axis_y1 = this.addY('dB', mpALIGN_LEFT);
        }

        this.m_axis_x.SetName(_('Frequency'));
        this.m_axis_y1?.SetName(_('Intensity'));
        break;

      case SIM_TYPE.ST_TRAN:
        if (!this.m_axis_x) {
          this.m_axis_x = this.addAxis(new TIME_SCALE('', 's', mpALIGN_BOTTOM), mpALIGN_BOTTOM);
          this.m_axis_y1 = this.addY('V', mpALIGN_LEFT);
          this.m_axis_y2 = this.addY('A', mpALIGN_RIGHT, this.m_axis_y1);
        }

        this.m_axis_x.SetName(_('Time'));
        this.m_axis_y1?.SetName(_('Voltage'));
        this.m_axis_y2?.SetName(_('Current'));

        if (aNewTraceType & SPT_POWER) this.EnsureThirdYAxisExists();

        this.m_axis_y3?.SetName(_('Power'));
        break;
    }

    if (simType === SIM_TYPE.ST_TRAN || simType === SIM_TYPE.ST_DC) {
      if (this.m_axis_y3) {
        this.m_plotWin.SetMargins(30, 160, 45, 70);
        this.m_axis_y2?.SetNameAlign(mpALIGN_BORDER_RIGHT);
        this.m_axis_y3.SetAlign(mpALIGN_BORDER_RIGHT);
        this.m_axis_y3.SetNameAlign(mpALIGN_BORDER_RIGHT);
      } else {
        this.m_plotWin.SetMargins(30, 70, 45, 70);
        this.m_axis_y2?.SetNameAlign(mpALIGN_RIGHT);
      }
    }

    for (const axis of this.axes()) axis.SetFont(STATUS_FONT);

    this.UpdateAxisVisibility();
  }

  /** Construct the plot axes for DC simulation plot. */
  private prepareDCAxes(aNewTraceType: number): void {
    const sim_cmd = this.GetSimCommand().toLowerCase();

    if (!sim_cmd.startsWith('.dc')) return;

    // Make sure that we have a reliable default (even if incorrectly labeled)
    const { name, unit } = DC_AXES[sim_cmd.slice(3).trimStart()[0] ?? ''] ?? DC_AXES.v!;

    this.m_axis_x ??= this.addAxis(new LIN_SCALE_X('', unit, mpALIGN_BOTTOM), mpALIGN_BOTTOM);
    this.m_axis_x.SetName(name());

    this.m_axis_y1 ??= this.addY('V', mpALIGN_LEFT);
    this.m_axis_y2 ??= this.addY('A', mpALIGN_RIGHT);
    this.m_axis_y1.SetName(_('Voltage (measured)'));
    this.m_axis_y2.SetName(_('Current'));

    if (aNewTraceType & SPT_POWER) this.EnsureThirdYAxisExists();

    this.m_axis_y3?.SetName(_('Power'));
  }

  EnsureThirdYAxisExists(): void {
    if (!this.m_axis_y3) {
      this.m_plotWin.SetMargins(30, 160, 45, 70);
      this.m_axis_y3 = this.addY('W', mpALIGN_BORDER_RIGHT, this.m_axis_y1);
    }

    this.m_axis_y3.SetAlign(mpALIGN_BORDER_RIGHT);
    this.m_axis_y3.SetNameAlign(mpALIGN_BORDER_RIGHT);
    this.m_axis_y2?.SetNameAlign(mpALIGN_BORDER_RIGHT);
  }

  UpdatePlotColors(): void {
    // Update bg and fg colors:
    this.m_plotWin.SetColourTheme(
      this.m_colors.GetPlotColor(COLOR_SET.BACKGROUND),
      this.m_colors.GetPlotColor(COLOR_SET.FOREGROUND),
      this.m_colors.GetPlotColor(COLOR_SET.AXIS),
    );

    this.m_plotWin.UpdateAll();
  }

  override OnLanguageChanged(): void {
    this.updateAxes();
    this.m_plotWin.UpdateAll();
  }

  UpdateTraceStyle(trace: TRACE): void {
    const type = trace.GetType();
    const secondary = !(type & SPT_AC_GAIN) && (type & (SPT_AC_PHASE | SPT_CURRENT)) !== 0;
    const penStyle =
      secondary && this.m_dotted_cp ? wxPenStyle.wxPENSTYLE_DOT : wxPenStyle.wxPENSTYLE_SOLID;

    trace.SetPen(new wxPen(trace.GetTraceColour(), 2, penStyle));
    this.m_sessionTraceColors.set(trace.GetName(), trace.GetTraceColour());
  }

  GetOrAddTrace(aVectorName: string, aType: number): TRACE {
    const existing = this.GetTrace(aVectorName, aType);

    if (existing) return existing;

    const simType = this.GetSimType();

    this.updateAxes(aType);

    if (simType === SIM_TYPE.ST_TRAN || simType === SIM_TYPE.ST_DC) {
      if (![...this.m_traces.values()].some((candidate) => candidate.GetType() & SPT_VOLTAGE)) {
        this.m_axis_y2?.SetMasterScale(null);
        this.m_axis_y3?.SetMasterScale(null);
      }
    }

    const trace = new TRACE(aVectorName, aType);

    trace.SetTraceColour(
      this.m_sessionTraceColors.get(aVectorName) ??
        this.m_colors.GenerateColor(this.m_sessionTraceColors),
    );

    this.UpdateTraceStyle(trace);
    this.m_traces.set(this.getTraceId(aVectorName, aType), trace);

    this.m_plotWin.AddLayer(trace);

    return trace;
  }

  /** Whether \a aTrace reads against the second Y axis: phase, and any current but an AC one. */
  private onSecondAxis(aTrace: TRACE): boolean {
    return (
      (aTrace.GetType() & SPT_AC_PHASE) !== 0 ||
      (this.GetSimType() !== SIM_TYPE.ST_AC && (aTrace.GetType() & SPT_CURRENT) !== 0)
    );
  }

  SetTraceData(
    trace: TRACE,
    aX: ArrayLike<number>,
    aY: ArrayLike<number>,
    aSweepCount: number,
    aSweepSize: number,
    aIsMultiRun = false,
    aMultiRunLabels: readonly string[] = [],
  ): void {
    // log( 0 ) is not valid.
    const skip = this.m_axis_x instanceof LOG_SCALE && aX.length > 0 && aX[0] === 0 ? 1 : 0;
    const xs = Float64Array.from({ length: aX.length - skip }, (_v, i) => aX[i + skip]!);
    const ys = Float64Array.from({ length: aY.length - skip }, (_v, i) => aY[i + skip]!);
    const simType = this.GetSimType();

    if (simType === SIM_TYPE.ST_AC || simType === SIM_TYPE.ST_FFT) {
      const isPhase = (trace.GetType() & SPT_AC_PHASE) !== 0;

      for (let i = 0; i < ys.length; i++) {
        // degrees, or decibels: NaN where there is no signal
        ys[i] = isPhase ? (ys[i]! * 180.0) / Math.PI : MagnitudeToDb(ys[i]!);
      }
    }

    trace.SetData(xs, ys);
    trace.SetSweepCount(aSweepCount);
    trace.SetSweepSize(aSweepSize);
    trace.SetIsMultiRun(aIsMultiRun);
    trace.SetMultiRunLabels(aMultiRunLabels);

    if (this.onSecondAxis(trace)) trace.SetScale(this.m_axis_x, this.m_axis_y2);
    else if (trace.GetType() & SPT_POWER) trace.SetScale(this.m_axis_x, this.m_axis_y3);
    else trace.SetScale(this.m_axis_x, this.m_axis_y1);

    for (const [, cursor] of trace.GetCursors()) cursor?.SetCoordX(cursor.GetCoords().x);

    this.UpdateAxisVisibility();
  }

  private UpdateAxisVisibility(): void {
    let hasY1Traces = false;
    let hasY2Traces = false;
    let hasY3Traces = false;

    for (const trace of this.m_traces.values()) {
      if (trace.GetType() & SPT_POWER) hasY3Traces = true;
      else if (this.onSecondAxis(trace)) hasY2Traces = true;
      else hasY1Traces = true;
    }

    let visibilityChanged = false;

    const show = (axis: mpScaleY | null, visible: boolean): void => {
      if (axis && axis.IsVisible() !== visible) {
        axis.SetVisible(visible);
        visibilityChanged = true;
      }
    };

    show(this.m_axis_y1, hasY1Traces);
    show(this.m_axis_y2, hasY2Traces);
    show(this.m_axis_y3, hasY3Traces);

    if (visibilityChanged) this.m_plotWin.UpdateAll();
  }

  /** `DeleteTrace( aTrace )`, or `DeleteTrace( aVectorName, aTraceType )`. */
  DeleteTrace(aTrace: TRACE): boolean;
  DeleteTrace(aVectorName: string, aTraceType: number): boolean;
  DeleteTrace(a: TRACE | string, aTraceType = 0): boolean {
    const aTrace = typeof a === 'string' ? this.GetTrace(a, aTraceType) : a;

    if (!aTrace) return false;

    for (const [name, trace] of this.m_traces) {
      if (trace === aTrace) this.m_traces.delete(name);
    }

    for (const [, cursor] of aTrace.GetCursors()) {
      if (cursor) this.m_plotWin.DelLayer(cursor, true);
    }

    this.m_plotWin.DelLayer(aTrace, true);
    this.ResetScales(false);
    this.UpdateAxisVisibility();

    return true;
  }

  /** Turn on/off the cursor for a particular trace. */
  EnableCursor(aTrace: TRACE, aCursorId: number, aSignalName: string): void {
    const cursor = new CURSOR(aTrace);
    const win = this.m_plotWin;
    const width = win.GetXScreen() - win.GetMarginLeft() - win.GetMarginRight();
    const center = win.GetMarginLeft() + KiROUND(width * (aCursorId === 1 ? 0.4 : 0.6));

    cursor.SetName(aSignalName);
    cursor.SetX(center);

    aTrace.SetCursor(aCursorId, cursor);
    win.AddLayer(cursor);

    // Notify the parent window about the changes
    wxQueueEvent(this, cursorUpdate());
  }

  DisableCursor(aTrace: TRACE, aCursorId: number): void {
    const cursor = aTrace.GetCursor(aCursorId);

    if (!cursor) return;

    aTrace.SetCursor(aCursorId, null);
    this.m_plotWin.DelLayer(cursor, true);

    // Notify the parent window about the changes
    wxQueueEvent(this, cursorUpdate());
  }

  /** Reset scale ranges to fit the current traces. */
  ResetScales(aIncludeX: boolean): void {
    if (this.m_axis_x && aIncludeX) {
      this.m_axis_x.ResetDataRange();

      if (this.m_axis_x instanceof TIME_SCALE && this.GetSimType() === SIM_TYPE.ST_TRAN) {
        // .tran step end start
        const [, , end, start] = this.GetSimCommand()
          .split(/[ \t\r\n]+/)
          .filter((token) => token !== '');

        this.m_axis_x.SetStartAndEnd(
          new SPICE_VALUE(start ?? 0.0).ToDouble(),
          new SPICE_VALUE(end ?? 1.0).ToDouble(),
        );
      }
    }

    this.m_axis_y1?.ResetDataRange();
    this.m_axis_y2?.ResetDataRange();
    this.m_axis_y3?.ResetDataRange();

    for (const [, trace] of this.GetTraces()) trace.UpdateScales();
  }
}

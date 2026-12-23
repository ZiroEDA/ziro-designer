// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `common/widgets/mathplot.{h,cpp}`: KiCad's copy of wxMathPlot, the plot the simulator draws.
 * `mpWindow` is a window's state and handlers; `mathplot_ui.tsx` is the canvas it is shown on.
 *
 * Coordinates are ints where the C++ has wxCoord, truncated as its casts truncate.
 */
import { stdSort } from '@ziroeda/clipper2/clipper.core.js';
import { type wxColour, wxBLACK, wxWHITE } from '@ziroeda/wx/colour.js';
import { wxBOTH, wxHORIZONTAL, wxVERTICAL } from '@ziroeda/wx/defs.js';
import {
  type wxClientDC,
  wxBrush,
  wxBrushStyle,
  type wxFont,
  wxNORMAL_FONT,
  wxPen,
  wxPenStyle,
  type wxPoint,
  wxSMALL_FONT,
} from '@ziroeda/wx/dc.js';
import { wxMenu } from '@ziroeda/wx/menu.js';
import {
  type wxEvtHandler,
  wxMOD_ALT,
  wxMOD_CONTROL,
  wxMOD_NONE,
  wxMOD_SHIFT,
  type wxMouseEvent,
  wxMouseWheelAxis,
} from '@ziroeda/wx/wx_event.js';
import { _ } from '@ziroeda/wx/translation.js';

// Legend margins
const mpLEGEND_MARGIN = 5;
const mpLEGEND_LINEWIDTH = 10;

const INT_MIN = -2147483648;

/** `(int) x`: truncated; what does not fit is INT_MIN, as x86's cvttsd2si gives. */
const toInt = (x: number): number =>
  x > INT_MIN - 1 && x < 2147483648 ? Math.trunc(x) + 0 : INT_MIN;

/** `pow( 10, n )` of a whole n: exactly the double nearest it, as glibc's is. */
export const pow10 = (n: number): number => (Number.isInteger(n) ? Number(`1e${n}`) : 10 ** n);

/** `std::max`, whose NaN rules are not Math.max's. */
const stdMax = (a: number, b: number): number => (a < b ? b : a);

/** The least and greatest finite value; null when there is none. */
export function mpFiniteRange(aValues: ArrayLike<number>): { min: number; max: number } | null {
  let min = Number.NaN;
  let max = Number.NaN;

  for (let i = 0; i < aValues.length; i++) {
    const value = aValues[i]!;

    if (!Number.isFinite(value)) continue;

    if (!(min <= value)) min = value;
    if (!(max >= value)) max = value;
  }

  return Number.isNaN(min) ? null : { min, max };
}

export enum mpID {
  FIT = 2000, // !< Fit view to match bounding box of all layers
  ZOOM_UNDO,
  ZOOM_REDO,
  ZOOM_IN, // !< Zoom into view at clickposition / window center
  ZOOM_OUT, // !< Zoom out
  CENTER, // !< Center view on click position
}

export enum mpLayerType {
  mpLAYER_UNDEF, // !< Layer type undefined
  mpLAYER_AXIS, // !< Axis type layer
  mpLAYER_PLOT, // !< Plot type layer
  mpLAYER_INFO, // !< Info box type layer
  mpLAYER_BITMAP, // !< Bitmap type layer
}

const copyPen = (aPen: wxPen): wxPen =>
  new wxPen(aPen.GetColour(), aPen.GetWidth(), aPen.GetStyle());

// -----------------------------------------------------------------------------
// mpLayer
// -----------------------------------------------------------------------------

export abstract class mpLayer {
  protected m_font: wxFont = wxNORMAL_FONT;
  protected m_pen = new wxPen(wxBLACK, 1);
  protected m_brush = new wxBrush();
  protected m_name = '';
  protected m_displayName = '';
  protected m_continuous = false; // !< a continuous line, or a set of points
  protected m_showName = true;
  protected m_type = mpLayerType.mpLAYER_UNDEF;
  protected m_visible = true;

  /** Whether the layer has a bounding box, or draws over what the others bound. */
  HasBBox(): boolean {
    return true;
  }

  IsInfo(): boolean {
    return false;
  }

  GetMinX(): number {
    return -1;
  }

  GetMaxX(): number {
    return 1;
  }

  GetMinY(): number {
    return -1;
  }

  GetMaxY(): number {
    return 1;
  }

  abstract Plot(dc: wxClientDC, w: mpWindow): void;

  GetName(): string {
    return this.m_name;
  }

  GetDisplayName(): string {
    return this.m_displayName === '' ? this.m_name : this.m_displayName;
  }

  GetFont(): wxFont {
    return this.m_font;
  }

  GetPen(): wxPen {
    return this.m_pen;
  }

  SetContinuity(continuity: boolean): void {
    this.m_continuous = continuity;
  }

  GetContinuity(): boolean {
    return this.m_continuous;
  }

  ShowName(show: boolean): void {
    this.m_showName = show;
  }

  SetName(name: string): void {
    this.m_name = name;
  }

  SetFont(font: wxFont): void {
    this.m_font = font;
  }

  SetPen(pen: wxPen): void {
    this.m_pen = copyPen(pen);
  }

  GetLayerType(): mpLayerType {
    return this.m_type;
  }

  IsVisible(): boolean {
    return this.m_visible;
  }

  SetVisible(show: boolean): void {
    this.m_visible = show;
  }

  GetBrush(): wxBrush {
    return this.m_brush;
  }

  SetBrush(brush: wxBrush): void {
    this.m_brush = brush;
  }
}

// -----------------------------------------------------------------------------
// mpInfoLayer
// -----------------------------------------------------------------------------

export interface wxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const TRANSPARENT_BRUSH = new wxBrush();
TRANSPARENT_BRUSH.SetStyle(wxBrushStyle.wxBRUSHSTYLE_TRANSPARENT);

/** A box over the plot, that the mouse can move: the legend, a cursor. */
export class mpInfoLayer extends mpLayer {
  protected m_dim: wxRect;
  protected m_reference: wxPoint; // !< Holds the reference point for movements
  protected m_winX = 1; // !< Holds the mpWindow size. Used to rescale position when window is
  protected m_winY = 1; //    resized.

  constructor(rect: wxRect = { x: 0, y: 0, width: 1, height: 1 }, brush = TRANSPARENT_BRUSH) {
    super();
    this.m_dim = { ...rect };
    this.m_brush = brush;
    this.m_reference = { x: rect.x, y: rect.y };
    this.m_type = mpLayerType.mpLAYER_INFO;
  }

  override HasBBox(): boolean {
    return false;
  }

  override IsInfo(): boolean {
    return true;
  }

  Inside(point: wxPoint): boolean {
    const { x, y, width, height } = this.m_dim;

    return point.x >= x && point.y >= y && point.x < x + width && point.y < y + height;
  }

  OnDoubleClick(_point: wxPoint, _w: mpWindow): boolean {
    return false;
  }

  Move(delta: wxPoint): void {
    this.m_dim.x = this.m_reference.x + delta.x;
    this.m_dim.y = this.m_reference.y + delta.y;
  }

  UpdateReference(): void {
    this.m_reference.x = this.m_dim.x;
    this.m_reference.y = this.m_dim.y;
  }

  /** Adjust relative position inside the window. */
  protected followWindow(w: mpWindow): void {
    // Avoid dividing by 0
    const scrx = w.GetScrX() || 1;
    const scry = w.GetScrY() || 1;

    if (this.m_winX === scrx && this.m_winY === scry) return;

    if (this.m_winX > 1) this.m_dim.x = toInt((this.m_dim.x * scrx) / this.m_winX);

    if (this.m_winY > 1) {
      this.m_dim.y = toInt((this.m_dim.y * scry) / this.m_winY);
      this.UpdateReference();
    }

    // Finally update window size
    this.m_winX = scrx;
    this.m_winY = scry;
  }

  override Plot(dc: wxClientDC, w: mpWindow): void {
    if (!this.m_visible) return;

    this.followWindow(w);

    dc.SetPen(this.m_pen);
    dc.SetBrush(this.m_brush);
    dc.DrawRectangle(this.m_dim.x, this.m_dim.y, this.m_dim.width, this.m_dim.height);
  }

  GetPosition(): wxPoint {
    return { x: this.m_dim.x, y: this.m_dim.y };
  }

  GetSize(): { x: number; y: number } {
    return { x: this.m_dim.width, y: this.m_dim.height };
  }
}

/** The legend: the name of each plot layer beside a stroke of its pen. */
export class mpInfoLegend extends mpInfoLayer {
  override Plot(dc: wxClientDC, w: mpWindow): void {
    if (!this.m_visible) return;

    this.followWindow(w);

    dc.SetBrush(this.m_brush);
    dc.SetFont(this.m_font);

    const baseWidth = mpLEGEND_MARGIN * 2 + mpLEGEND_LINEWIDTH;
    let textX = baseWidth;
    let textY = mpLEGEND_MARGIN;
    const layers: mpLayer[] = [];

    for (let p = 0; p < w.CountAllLayers(); p++) {
      const layer = w.GetLayer(p)!;

      if (layer.GetLayerType() === mpLayerType.mpLAYER_PLOT && layer.IsVisible()) {
        const extent = dc.GetTextExtent(layer.GetDisplayName());

        layers.push(layer);
        textX = textX > extent.x + baseWidth ? textX : extent.x + baseWidth + mpLEGEND_MARGIN;
        textY += extent.y;
      }
    }

    dc.SetPen(this.m_pen);
    dc.SetBrush(this.m_brush);
    this.m_dim.width = textX;

    // Don't draw any thing if there are no visible layers
    if (textY === mpLEGEND_MARGIN) return;

    textY += mpLEGEND_MARGIN;
    this.m_dim.height = textY;
    dc.DrawRectangle(this.m_dim.x, this.m_dim.y, this.m_dim.width, this.m_dim.height);

    layers.forEach((layer, plotCount) => {
      const label = layer.GetDisplayName();
      const { y: tmpY } = dc.GetTextExtent(label);
      const posY = this.m_dim.y + mpLEGEND_MARGIN + plotCount * tmpY + (tmpY >> 1);

      dc.SetPen(layer.GetPen());
      dc.DrawLine(
        this.m_dim.x + mpLEGEND_MARGIN,
        posY,
        this.m_dim.x + mpLEGEND_LINEWIDTH + mpLEGEND_MARGIN,
        posY,
      );
      dc.DrawText(
        label,
        this.m_dim.x + baseWidth,
        this.m_dim.y + mpLEGEND_MARGIN + plotCount * tmpY,
      );
    });
  }
}

// -----------------------------------------------------------------------------
// mpLayer implementations - functions
// -----------------------------------------------------------------------------

export const mpALIGNMASK = 0x03;
export const mpALIGN_RIGHT = 0x00;
export const mpALIGN_CENTER = 0x01;
export const mpALIGN_LEFT = 0x02;
export const mpALIGN_TOP = mpALIGN_RIGHT;
export const mpALIGN_BOTTOM = mpALIGN_LEFT;
export const mpALIGN_BORDER_BOTTOM = 0x04;
export const mpALIGN_BORDER_TOP = 0x05;
export const mpALIGN_FAR_RIGHT = 0x06;
export const mpALIGN_BORDER_LEFT = mpALIGN_BORDER_BOTTOM;
export const mpALIGN_BORDER_RIGHT = mpALIGN_BORDER_TOP;
export const mpALIGN_NE = 0x00;
export const mpALIGN_NW = 0x01;
export const mpALIGN_SW = 0x02;
export const mpALIGN_SE = 0x03;

// mpFX and mpFY, plots of a function of one coordinate, are not here: KiCad draws neither.

/** A plot of a sequence of points. */
export abstract class mpFXY extends mpLayer {
  protected m_flags: number; // !< Holds label alignment
  // Data to calculate label positioning
  protected maxDrawX = 0;
  protected minDrawX = 0;
  protected maxDrawY = 0;
  protected minDrawY = 0;
  protected m_scaleX: mpScaleBase | null = null;
  protected m_scaleY: mpScaleBase | null = null;

  constructor(name = '', flags = mpALIGN_NE) {
    super();
    this.m_name = name;
    this.m_flags = flags;
    this.m_type = mpLayerType.mpLAYER_PLOT;
  }

  protected abstract Rewind(): void;

  protected SetSweepWindow(_aSweepIdx: number): void {
    this.Rewind();
  }

  /** The next point, or null at the end. */
  protected abstract GetNextXY(): wxPoint | null;

  abstract GetCount(): number;

  GetSweepCount(): number {
    return 1;
  }

  protected UpdateViewBoundary(xnew: number, ynew: number): void {
    // Keep track of how many points have been drawn and the bounding box
    this.maxDrawX = xnew > this.maxDrawX ? xnew : this.maxDrawX;
    this.minDrawX = xnew < this.minDrawX ? xnew : this.minDrawX;
    this.maxDrawY = this.maxDrawY > ynew ? this.maxDrawY : ynew;
    this.minDrawY = this.minDrawY < ynew ? this.minDrawY : ynew;
  }

  override Plot(dc: wxClientDC, w: mpWindow): void {
    // If trace doesn't have any data yet then it won't have any scale set.  In any case, there's
    // nothing to plot.
    if (!this.GetCount()) return;

    if (!this.m_scaleX || !this.m_scaleY) return;

    if (!this.m_visible) return;

    const startPx = w.GetMarginLeft();
    const endPx = w.GetScrX() - w.GetMarginRight();
    const minYpx = w.GetMarginTop();
    const maxYpx = w.GetScrY() - w.GetMarginBottom();

    // Check for a collapsed window before we try to allocate a negative number of points
    if (endPx <= startPx || minYpx >= maxYpx) return;

    dc.SetPen(this.m_pen);

    // Do this to reset the counters to evaluate bounding box for label positioning
    this.Rewind();

    const first = this.GetNextXY();

    if (first && Number.isFinite(first.x) && Number.isFinite(first.y)) {
      this.maxDrawX = toInt(first.x);
      this.minDrawX = toInt(first.x);
      this.maxDrawY = toInt(first.y);
      this.minDrawY = toInt(first.y);
    }

    this.Rewind();

    dc.SetClippingRegion(startPx, minYpx, endPx - startPx + 1, maxYpx - minYpx + 1);

    if (this.m_continuous) {
      for (let sweep = 0; sweep < this.GetSweepCount(); ++sweep) {
        this.SetSweepWindow(sweep);
        this.plotSweep(dc, w, startPx, endPx);
      }
    } else {
      this.plotPoints(dc, w, startPx, endPx, minYpx, maxYpx);
    }

    if (this.m_name !== '' && this.m_showName) {
      dc.SetFont(this.m_font);

      const extent = dc.GetTextExtent(this.m_name);
      const align = this.m_flags & mpALIGNMASK;
      const west = align === mpALIGN_NW || align === mpALIGN_SW;
      const north = align === mpALIGN_NW || align === mpALIGN_NE;

      dc.DrawText(
        this.m_name,
        west ? this.minDrawX + 8 : this.maxDrawX - extent.x - 8,
        north ? this.maxDrawY + 8 : this.minDrawY - extent.y - 8,
      );
    }

    dc.DestroyClippingRegion();
  }

  private plotPoints(
    dc: wxClientDC,
    w: mpWindow,
    startPx: number,
    endPx: number,
    minYpx: number,
    maxYpx: number,
  ): void {
    let first = true;
    let ix = 0;
    const ys = new Set<number>();

    for (let xy = this.GetNextXY(); xy; xy = this.GetNextXY()) {
      // a non-finite sample has no position on the axis, so there is nothing to draw
      if (!Number.isFinite(xy.x) || !Number.isFinite(xy.y)) continue;

      const newX = w.x2p(this.m_scaleX!.TransformToPlot(xy.x));
      const newY = w.y2p(this.m_scaleY!.TransformToPlot(xy.y));

      if (first) {
        ix = newX;
        first = false;
      }

      if (newX === ix) {
        // continue until a new X coordinate is reached; collect all unique points
        ys.add(newY);
        continue;
      }

      const sorted = [...ys];
      stdSort(sorted, (a, b) => a < b);

      for (const iy of sorted) {
        if (ix >= startPx && ix <= endPx && iy >= minYpx && iy <= maxYpx) {
          // for some reason DrawPoint does not use the current pen, so we use
          // DrawLine for fat pens
          if (this.m_pen.GetWidth() <= 1) dc.DrawPoint(ix, iy);
          else dc.DrawLine(ix, iy, ix, iy);

          this.UpdateViewBoundary(ix, iy);
        }
      }

      ys.clear();
      ix = newX;
      ys.add(newY);
    }
  }

  private plotSweep(dc: wxClientDC, w: mpWindow, startPx: number, endPx: number): void {
    let count = 0;
    let x0 = 0; // X position of merged current vertical line
    let ymin0 = 0; // y min coord of merged current vertical line
    let ymax0 = 0; // y max coord of merged current vertical line
    let dupx0 = 0; // count of currently merged vertical lines
    let line_startX = 0; // starting point of the current line to draw

    // A buffer to store coordinates of lines to draw
    let pointList: wxPoint[] = [];
    let offRight = false;

    // Short verticals spoil anti-aliasing on Retina displays, so only significant
    // aggregations are worth the ink; the user can zoom in for detail
    const flushVertical = (): void => {
      if (count && dupx0 > 1 && Math.abs(ymax0 - ymin0) > 2) dc.DrawLine(x0, ymin0, x0, ymax0);
    };

    const flushPolyline = (): void => {
      if (pointList.length > 1) {
        // Second pass optimization is to merge horizontal segments.  This improves
        // the look of dotted lines, keeps the point count down, and it's easy.
        const penStyle = dc.GetPen().GetStyle();
        const isSolidPen =
          penStyle === wxPenStyle.wxPENSTYLE_SOLID ||
          penStyle === wxPenStyle.wxPENSTYLE_TRANSPARENT;
        const chunkSize = isSolidPen ? 100000 : 100000 / 500;
        const last = pointList[pointList.length - 1]!;
        let drawPoints: wxPoint[] = [pointList[0]!];

        for (let ii = 1; ii < pointList.length - 1; ii++) {
          const back = drawPoints[drawPoints.length - 1]!;
          const point = pointList[ii]!;

          // Skip intermediate points between the first point and the last point of the segment
          // candidate. This optimization merges horizontal line segments, which breaks non-solid
          // pen styles by altering segment lengths.
          if (isSolidPen && back.y === point.y && back.y === pointList[ii + 1]!.y) continue;

          drawPoints.push(point);

          if (drawPoints.length > chunkSize) {
            dc.DrawLines(drawPoints);
            // Restart the line with the current point
            drawPoints = [point];
          }
        }

        // push the last point to draw in list
        const back = drawPoints[drawPoints.length - 1]!;

        if (back.x !== last.x || back.y !== last.y) drawPoints.push(last);

        dc.DrawLines(drawPoints);
      }

      pointList = [];
      count = 0;

      // offRight allows one point past the right edge so the line reaches it; each
      // run of points gets that allowance for itself
      offRight = false;
    };

    // Our first-pass optimization is to exclude points outside the view, and aggregate all
    // contiguous y values found at a single x value into a vertical line.
    for (let xy = this.GetNextXY(), next: wxPoint | null; xy; xy = next) {
      next = this.GetNextXY();

      // A non-finite sample has no position on the axis, so end the run of points here and
      // let the trace show a gap rather than a line bridging the missing data
      if (!Number.isFinite(xy.x) || !Number.isFinite(xy.y)) {
        flushVertical();
        flushPolyline();
        continue;
      }

      const x1 = w.x2p(this.m_scaleX!.TransformToPlot(xy.x));
      const y1 = w.y2p(this.m_scaleY!.TransformToPlot(xy.y));

      // Note that we can't start *right* at the edge of the view because we need to
      // interpolate between two points, one of which might be outside the view.
      // Note: x1 is a value truncated from px by w.x2p(). So to be sure the first point
      // is drawn, the x1 low limit is startPx-1 in plot coordinates
      if (x1 < startPx - 1) {
        // Past the last sample upstream's next is still that sample
        const nextX = (next ?? xy).x;

        // a non-finite neighbour cannot pull this point into view
        if (!Number.isFinite(nextX)) continue;

        if (w.x2p(this.m_scaleX!.TransformToPlot(nextX)) < startPx - 1) continue;
      } else if (x1 > endPx) {
        if (offRight) continue;
        offRight = true;
      }

      if (!count || line_startX !== x1) {
        flushVertical();

        x0 = x1;
        ymin0 = ymax0 = y1;
        dupx0 = 0;

        pointList.push({ x: x1, y: y1 });

        line_startX = x1;
        count++;
      } else {
        ymin0 = Math.min(ymin0, y1);
        ymax0 = Math.max(ymax0, y1);
        x0 = x1;
        dupx0++;
      }
    }

    flushPolyline();
  }

  SetScale(scaleX: mpScaleBase | null, scaleY: mpScaleBase | null): void {
    this.m_scaleX = scaleX;
    this.m_scaleY = scaleY;

    this.UpdateScales();
  }

  UpdateScales(): void {
    // Bounds are NaN when the layer holds nothing plottable on that axis; extending the range
    // with them would poison it for every other layer
    if (Number.isFinite(this.GetMinX()) && Number.isFinite(this.GetMaxX())) {
      this.m_scaleX?.ExtendDataRange(this.GetMinX(), this.GetMaxX());
    }

    if (Number.isFinite(this.GetMinY()) && Number.isFinite(this.GetMaxY())) {
      this.m_scaleY?.ExtendDataRange(this.GetMinY(), this.GetMaxY());
    }
  }

  s2x(plotCoordX: number): number {
    return this.m_scaleX ? this.m_scaleX.TransformFromPlot(plotCoordX) : plotCoordX;
  }

  s2y(plotCoordY: number): number {
    return this.m_scaleY ? this.m_scaleY.TransformFromPlot(plotCoordY) : plotCoordY;
  }

  x2s(x: number): number {
    return this.m_scaleX ? this.m_scaleX.TransformToPlot(x) : x;
  }

  y2s(y: number): number {
    return this.m_scaleY ? this.m_scaleY.TransformToPlot(y) : y;
  }
}

// -----------------------------------------------------------------------------
// mpLayer implementations - furniture (scales, ...)
// -----------------------------------------------------------------------------

export interface TICK_LABEL {
  pos: number;
  label: string;
  visible: boolean;
}

const newLabel = (pos: number): TICK_LABEL => ({ pos, label: '', visible: true });

/** The round step nearest a tenth to a twentieth of the range. */
function bestTickStep(minVvis: number, maxVvis: number): number {
  let minErr = 1000000000000.0;
  let bestStep = 1.0;

  for (let i = 10; i <= 20; i += 2) {
    const curr_step = Math.abs(maxVvis - minVvis) / i;
    const base = pow10(Math.floor(Math.log10(curr_step)));
    const stepInt = Math.floor(curr_step / base) * base;
    const err = Math.abs(curr_step - stepInt);

    if (err < minErr) {
      minErr = err;
      bestStep = stepInt;
    }
  }

  return bestStep;
}

export abstract class mpScaleBase extends mpLayer {
  protected m_tickValues: number[] = [];
  protected m_tickLabels: TICK_LABEL[] = [];
  protected m_offset = 0;
  protected m_scale = 1;
  protected m_absVisibleMaxV = 0;
  protected m_flags = 0; // !< Flag for axis alignment
  protected m_nameFlags = mpALIGN_BORDER_BOTTOM;
  protected m_ticks = true; // !< Flag to toggle between ticks or grid
  protected m_minV = 0;
  protected m_maxV = 0;
  protected m_rangeSet = false;
  protected m_axisLocked = false;
  protected m_axisMin = 0;
  protected m_axisMax = 0;
  protected m_maxLabelHeight = 1;
  protected m_maxLabelWidth = 1;

  constructor() {
    super();
    this.m_font = wxSMALL_FONT;
    this.m_pen = new wxPen(wxGREY, 1);
    this.m_type = mpLayerType.mpLAYER_AXIS;
  }

  abstract IsHorizontal(): boolean;

  override HasBBox(): boolean {
    return false;
  }

  SetAlign(align: number): void {
    this.m_flags = align;
  }

  SetNameAlign(align: number): void {
    this.m_nameFlags = align;
  }

  SetTicks(enable: boolean): void {
    this.m_ticks = enable;
  }

  GetTicks(): boolean {
    return this.m_ticks;
  }

  GetDataRange(): { minV: number; maxV: number } {
    return { minV: this.m_minV, maxV: this.m_maxV };
  }

  ExtendDataRange(minV: number, maxV: number): void {
    if (!this.m_rangeSet) {
      this.m_minV = minV;
      this.m_maxV = maxV;
      this.m_rangeSet = true;
    } else {
      this.m_minV = Math.min(minV, this.m_minV);
      this.m_maxV = Math.max(maxV, this.m_maxV);
    }

    if (this.m_minV === this.m_maxV) {
      this.m_minV = this.m_minV - 1.0;
      this.m_maxV = this.m_maxV + 1.0;
    }
  }

  ResetDataRange(): void {
    this.m_rangeSet = false;
  }

  AbsMaxValue(): number {
    return stdMax(Math.abs(this.m_maxV), Math.abs(this.m_minV));
  }

  AbsVisibleMaxValue(): number {
    return this.m_absVisibleMaxV;
  }

  SetAxisMinMax(lock: boolean, minV: number, maxV: number): void {
    this.m_axisLocked = lock;
    this.m_axisMin = minV;
    this.m_axisMax = maxV;
  }

  /** Whether the axis is locked, and its limits: the locked ones, or the end ticks; else null. */
  GetAxisMinMax(): { locked: boolean; range: { min: number; max: number } | null } {
    let range: { min: number; max: number } | null = null;

    if (this.m_axisLocked) {
      range = { min: this.m_axisMin, max: this.m_axisMax };
    } else if (this.m_tickValues.length > 0) {
      range = { min: this.m_tickValues[0]!, max: this.m_tickValues[this.m_tickValues.length - 1]! };
    }

    return { locked: this.m_axisLocked, range };
  }

  abstract TransformToPlot(x: number): number;
  abstract TransformFromPlot(xplot: number): number;

  protected computeLabelExtents(dc: wxClientDC): void {
    this.m_maxLabelHeight = 0;
    this.m_maxLabelWidth = 0;

    for (const tickLabel of this.m_tickLabels) {
      const extent = dc.GetTextExtent(tickLabel.label);

      this.m_maxLabelHeight = Math.max(extent.y, this.m_maxLabelHeight);
      this.m_maxLabelWidth = Math.max(extent.x, this.m_maxLabelWidth);
    }
  }

  protected updateTickLabels(dc: wxClientDC): void {
    this.formatLabels();
    this.computeLabelExtents(dc);
  }

  protected abstract getVisibleDataRange(w: mpWindow): { minV: number; maxV: number };
  protected abstract recalculateTicks(dc: wxClientDC, w: mpWindow): void;
  protected formatLabels(): void {}

  /** Move the ticks so that one falls on zero, when one nearly does, and label them all. */
  protected labelTicks(zeroOffset: number, bestStep: number): void {
    if (zeroOffset <= bestStep) this.m_tickValues = this.m_tickValues.map((t) => t - zeroOffset);

    this.m_tickLabels = this.m_tickValues.map(newLabel);
  }

  protected drawWith(dc: wxClientDC, aStyle: wxPenStyle): void {
    this.m_pen.SetStyle(aStyle);
    dc.SetPen(this.m_pen);
  }
}

/** Ticks are never this many: only a step lost in the value's own precision gets here. */
const TICK_LIMIT = 1000;

export abstract class mpScaleXBase extends mpScaleBase {
  constructor(name = 'X', flags = mpALIGN_CENTER, ticks = true) {
    super();
    this.m_name = name;
    this.m_flags = flags;
    this.m_ticks = ticks;
  }

  override IsHorizontal(): boolean {
    return true;
  }

  protected override getVisibleDataRange(w: mpWindow): { minV: number; maxV: number } {
    return {
      minV: this.TransformFromPlot(w.p2x(w.GetMarginLeft())),
      maxV: this.TransformFromPlot(w.p2x(w.GetScrX() - w.GetMarginRight())),
    };
  }

  override Plot(dc: wxClientDC, w: mpWindow): void {
    this.m_offset = -this.m_minV;
    this.m_scale = 1.0 / (this.m_maxV - this.m_minV);

    this.recalculateTicks(dc, w);

    if (!this.m_visible) return;

    dc.SetPen(this.m_pen);
    dc.SetFont(this.m_font);

    const flags = this.m_flags;
    const extend = w.GetScrX();
    let orgy = 0;

    if (flags === mpALIGN_CENTER) orgy = w.y2p(0);
    if (flags === mpALIGN_TOP) orgy = w.GetMarginTop();
    if (flags === mpALIGN_BOTTOM) orgy = w.GetScrY() - w.GetMarginBottom();
    if (flags === mpALIGN_BORDER_BOTTOM) orgy = w.GetScrY() - 1;
    if (flags === mpALIGN_BORDER_TOP) orgy = 1;

    const startPx = w.GetMarginLeft();
    const endPx = w.GetScrX() - w.GetMarginRight();
    const minYpx = w.GetMarginTop();
    const maxYpx = w.GetScrY() - w.GetMarginBottom();

    // Control labels height to decide where to put axis name (below labels or on top of axis).
    const labelH = this.m_maxLabelHeight;

    for (const tp of this.m_tickValues) {
      const p = toInt((this.TransformToPlot(tp) - w.GetPosX()) * w.GetScaleX());

      if (p < startPx || p > endPx) continue;

      if (this.m_ticks) {
        // draw axis ticks
        dc.DrawLine(p, orgy, p, flags === mpALIGN_BORDER_BOTTOM ? orgy - 4 : orgy + 4);
        continue;
      }

      // draw grid dotted lines
      this.drawWith(dc, wxPenStyle.wxPENSTYLE_DOT);

      if (flags === mpALIGN_BOTTOM) {
        dc.DrawLine(p, orgy + 4, p, minYpx);
        this.drawWith(dc, wxPenStyle.wxPENSTYLE_SOLID);
        dc.DrawLine(p, orgy + 4, p, orgy - 4);
      } else if (flags === mpALIGN_TOP) {
        dc.DrawLine(p, orgy - 4, p, maxYpx);
      } else {
        dc.DrawLine(p, minYpx, p, maxYpx);
      }

      this.drawWith(dc, wxPenStyle.wxPENSTYLE_SOLID);
    }

    this.drawWith(dc, wxPenStyle.wxPENSTYLE_SOLID);
    dc.DrawLine(startPx, minYpx, endPx, minYpx);
    dc.DrawLine(startPx, maxYpx, endPx, maxYpx);

    // Actually draw labels, taking care of not overlapping them, and distributing them
    // regularly
    for (const tickLabel of this.m_tickLabels) {
      if (!tickLabel.visible) continue;

      const p = toInt((this.TransformToPlot(tickLabel.pos) - w.GetPosX()) * w.GetScaleX());

      if (p < startPx || p > endPx) continue;

      const { x: tx, y: ty } = dc.GetTextExtent(tickLabel.label);
      const above = flags === mpALIGN_BORDER_BOTTOM || flags === mpALIGN_TOP;

      dc.DrawText(tickLabel.label, p - (tx >> 1), above ? orgy - 4 - ty : orgy + 4);
    }

    // Draw axis name
    const { x: tx, y: ty } = dc.GetTextExtent(this.m_name);

    switch (this.m_nameFlags) {
      case mpALIGN_BORDER_BOTTOM:
        dc.DrawText(this.m_name, extend - tx - 4, orgy - 8 - ty - labelH);
        break;

      case mpALIGN_BOTTOM:
        dc.DrawText(this.m_name, ((endPx + startPx) >> 1) - (tx >> 1), orgy + 6 + labelH);
        break;

      case mpALIGN_CENTER:
        dc.DrawText(this.m_name, extend - tx - 4, orgy - 4 - ty);
        break;

      case mpALIGN_TOP:
        if (w.GetMarginTop() > ty + labelH + 8) {
          dc.DrawText(this.m_name, (endPx - startPx - tx) >> 1, orgy - 6 - ty - labelH);
        } else {
          dc.DrawText(this.m_name, extend - tx - 4, orgy + 4);
        }

        break;

      case mpALIGN_BORDER_TOP:
        dc.DrawText(this.m_name, extend - tx - 4, orgy + 6 + labelH);
        break;
    }
  }
}

export class mpScaleX extends mpScaleXBase {
  override TransformToPlot(x: number): number {
    return (x + this.m_offset) * this.m_scale;
  }

  override TransformFromPlot(xplot: number): number {
    return xplot / this.m_scale - this.m_offset;
  }

  protected override recalculateTicks(dc: wxClientDC, w: mpWindow): void {
    const { minV: minVvis, maxV: maxVvis } = this.getVisibleDataRange(w);

    this.m_absVisibleMaxV = stdMax(Math.abs(minVvis), Math.abs(maxVvis));

    this.m_tickValues = [];
    this.m_tickLabels = [];

    let bestStep = bestTickStep(minVvis, maxVvis);
    let numberSteps = Math.floor((maxVvis - minVvis) / bestStep);

    // Half the number of ticks according to window size.
    // The value 96 is used to have only 4 ticks when m_scrX is 268.
    // For each 96 device context units, is possible to add a new tick.
    while (numberSteps - 2.0 >= w.GetXScreen() / 96.0) {
      bestStep *= 2;
      numberSteps = Math.floor((maxVvis - minVvis) / bestStep);
    }

    let v = Math.floor(minVvis / bestStep) * bestStep;
    let zeroOffset = 100000000.0;

    // Upstream has no limit here, and hangs where mpScaleY gives up.
    while (v < maxVvis && this.m_tickValues.length < TICK_LIMIT) {
      this.m_tickValues.push(v);

      if (Math.abs(v) < zeroOffset) zeroOffset = Math.abs(v);

      v += bestStep;
    }

    if (this.m_tickValues.length === TICK_LIMIT) this.m_tickValues = [];

    this.labelTicks(zeroOffset, bestStep);
    this.updateTickLabels(dc);
  }
}

export class mpScaleXLog extends mpScaleXBase {
  constructor(name = 'log(X)', flags = mpALIGN_CENTER, ticks = true) {
    super(name, flags, ticks);
  }

  override TransformToPlot(x: number): number {
    const xlogmin = Math.log10(this.m_minV);
    const xlogmax = Math.log10(this.m_maxV);

    return (Math.log10(x) - xlogmin) / (xlogmax - xlogmin);
  }

  override TransformFromPlot(xplot: number): number {
    const xlogmin = Math.log10(this.m_minV);
    const xlogmax = Math.log10(this.m_maxV);

    return 10.0 ** (xplot * (xlogmax - xlogmin) + xlogmin);
  }

  protected override recalculateTicks(dc: wxClientDC, w: mpWindow): void {
    const { minV, maxV } = this.GetDataRange();
    const { minV: minVvis, maxV: maxVvis } = this.getVisibleDataRange(w);
    const minDecade = pow10(Math.floor(Math.log10(minV)));
    const maxDecade = pow10(Math.ceil(Math.log10(maxV)));
    let visibleDecades = Math.log(maxVvis / minVvis) / Math.log(10);
    let step = 10.0;

    this.m_tickValues = [];
    this.m_tickLabels = [];

    if (minDecade === 0.0) return;

    // Half the number of ticks according to window size.
    // The value 96 is used to have only 4 ticks when m_scrX is 268.
    // For each 96 device context units, is possible to add a new tick.
    while (visibleDecades - 2 >= w.GetXScreen() / 96.0) {
      step *= 10.0;
      visibleDecades = Math.log(maxVvis / minVvis) / Math.log(step);

      if (!Number.isFinite(visibleDecades)) break;
    }

    for (let d = minDecade; d <= maxDecade; d *= step) {
      this.m_tickLabels.push(newLabel(d));

      for (let dd = d; dd < d * step; dd += d) {
        if (visibleDecades < 2) this.m_tickLabels.push(newLabel(dd));

        this.m_tickValues.push(dd);
      }
    }

    this.updateTickLabels(dc);
  }
}

/**
 * Upstream's mpScaleY declares an m_flags and an m_ticks of its own over mpScaleBase's. Its Plot()
 * reads its own, which only the constructor sets; SetAlign(), SetTicks() and GetTicks() are the
 * base's, and reach the ones it never draws from.
 */
export class mpScaleY extends mpScaleBase {
  private readonly m_yFlags: number;
  private readonly m_yTicks: boolean;
  protected m_masterScale: mpScaleY | null = null;

  constructor(name = 'Y', flags = mpALIGN_CENTER, ticks = true) {
    super();
    this.m_name = name;
    this.m_yFlags = flags;
    this.m_yTicks = ticks;
    this.m_nameFlags = mpALIGN_BORDER_LEFT;
  }

  override IsHorizontal(): boolean {
    return false;
  }

  override TransformToPlot(x: number): number {
    return (x + this.m_offset) * this.m_scale;
  }

  override TransformFromPlot(xplot: number): number {
    return xplot / this.m_scale - this.m_offset;
  }

  /** Put this scale's ticks at \a masterScale's, so both share its grid lines. */
  SetMasterScale(masterScale: mpScaleY | null): void {
    this.m_masterScale = masterScale;
  }

  protected override getVisibleDataRange(w: mpWindow): { minV: number; maxV: number } {
    return {
      minV: this.TransformFromPlot(w.p2y(w.GetScrY() - w.GetMarginBottom())),
      maxV: this.TransformFromPlot(w.p2y(w.GetMarginTop())),
    };
  }

  private computeSlaveTicks(w: mpWindow, aMaster: mpScaleY): void {
    // No need for slave ticks when there aren't 2 main ticks for them to go between
    if (aMaster.m_tickValues.length < 2) return;

    const p0 = aMaster.TransformToPlot(aMaster.m_tickValues[0]!);
    const p1 = aMaster.TransformToPlot(aMaster.m_tickValues[1]!);

    this.m_scale = 1.0 / (this.m_maxV - this.m_minV);
    this.m_offset = -this.m_minV;

    const y_slave0 = p0 / this.m_scale;
    const y_slave1 = p1 / this.m_scale;

    const dy_slave = y_slave1 - y_slave0;
    const exponent = Math.floor(Math.log10(dy_slave));
    const base = dy_slave / pow10(exponent);

    const dy_scaled = (Math.ceil(2.0 * base) / 2.0) * pow10(exponent);

    const minvv = Math.floor(this.getVisibleDataRange(w).minV / dy_scaled) * dy_scaled;

    this.m_scale = 1.0 / (this.m_maxV - this.m_minV);
    this.m_scale *= dy_slave / dy_scaled;

    this.m_offset = p0 / this.m_scale - minvv;

    this.m_tickValues = [];
    this.m_tickLabels = [];
    this.m_absVisibleMaxV = 0;

    for (const tickValue of aMaster.m_tickValues) {
      const m = this.TransformFromPlot(aMaster.TransformToPlot(tickValue));

      this.m_tickValues.push(m);
      this.m_tickLabels.push(newLabel(m));
      this.m_absVisibleMaxV = stdMax(this.m_absVisibleMaxV, Math.abs(m));
    }
  }

  protected override recalculateTicks(dc: wxClientDC, w: mpWindow): void {
    let minVvis: number;
    let maxVvis: number;

    if (this.m_axisLocked) {
      minVvis = this.m_axisMin;
      maxVvis = this.m_axisMax;
      this.m_offset = -this.m_axisMin;
      this.m_scale = 1.0 / (this.m_axisMax - this.m_axisMin);
    } else if (this.m_masterScale) {
      this.computeSlaveTicks(w, this.m_masterScale);
      this.updateTickLabels(dc);

      return;
    } else {
      ({ minV: minVvis, maxV: maxVvis } = this.getVisibleDataRange(w));
    }

    this.m_absVisibleMaxV = stdMax(Math.abs(minVvis), Math.abs(maxVvis));
    this.m_tickValues = [];
    this.m_tickLabels = [];

    let bestStep = bestTickStep(minVvis, maxVvis);
    let numberSteps = Math.floor((maxVvis - minVvis) / bestStep);

    // Half the number of ticks according to window size.
    // For each 32 device context units, is possible to add a new tick.
    while (numberSteps >= w.GetYScreen() / 32.0) {
      bestStep *= 2;
      numberSteps = Math.floor((maxVvis - minVvis) / bestStep);
    }

    let v = Math.floor(minVvis / bestStep) * bestStep;
    let zeroOffset = 100000000.0;

    while (v <= maxVvis && this.m_tickValues.length < TICK_LIMIT) {
      this.m_tickValues.push(v);

      if (Math.abs(v) < zeroOffset) zeroOffset = Math.abs(v);

      v += bestStep;
    }

    // something weird happened...
    if (this.m_tickValues.length === TICK_LIMIT) this.m_tickValues = [];

    this.labelTicks(zeroOffset, bestStep);
    this.updateTickLabels(dc);
  }

  override Plot(dc: wxClientDC, w: mpWindow): void {
    this.m_offset = -this.m_minV;
    this.m_scale = 1.0 / (this.m_maxV - this.m_minV);

    this.recalculateTicks(dc, w);

    if (!this.m_visible) return;

    dc.SetPen(this.m_pen);
    dc.SetFont(this.m_font);

    const flags = this.m_yFlags;
    let orgx = 0;

    if (flags === mpALIGN_CENTER) orgx = w.x2p(0);
    if (flags === mpALIGN_LEFT) orgx = w.GetMarginLeft();
    if (flags === mpALIGN_RIGHT) orgx = w.GetScrX() - w.GetMarginRight();
    if (flags === mpALIGN_FAR_RIGHT) orgx = w.GetScrX() - (w.GetMarginRight() >> 1);
    if (flags === mpALIGN_BORDER_RIGHT) orgx = w.GetScrX() - 1;
    if (flags === mpALIGN_BORDER_LEFT) orgx = 1;

    const endPx = w.GetScrX() - w.GetMarginRight();
    const minYpx = w.GetMarginTop();
    const maxYpx = w.GetScrY() - w.GetMarginBottom();

    // Draw line
    dc.DrawLine(orgx, minYpx, orgx, maxYpx);

    for (const tp of this.m_tickValues) {
      const p = toInt((w.GetPosY() - this.TransformToPlot(tp)) * w.GetScaleY());

      if (p < minYpx || p > maxYpx) continue;

      if (this.m_yTicks) {
        // Draw axis ticks
        if (flags === mpALIGN_BORDER_LEFT) dc.DrawLine(orgx, p, orgx + 4, p);
        else dc.DrawLine(orgx - 4, p, orgx, p);
      } else {
        dc.DrawLine(orgx - 4, p, orgx + 4, p);

        this.drawWith(dc, wxPenStyle.wxPENSTYLE_DOT);
        dc.DrawLine(orgx - 4, p, endPx, p);
        this.drawWith(dc, wxPenStyle.wxPENSTYLE_SOLID);
      }
    }

    for (const tickLabel of this.m_tickLabels) {
      const p = toInt((w.GetPosY() - this.TransformToPlot(tickLabel.pos)) * w.GetScaleY());

      if (!tickLabel.visible || p < minYpx || p > maxYpx) continue;

      const { x: tx, y: ty } = dc.GetTextExtent(tickLabel.label);
      const right =
        flags === mpALIGN_BORDER_LEFT || flags === mpALIGN_RIGHT || flags === mpALIGN_FAR_RIGHT;

      dc.DrawText(tickLabel.label, right ? orgx + 4 : orgx - 4 - tx, p - (ty >> 1));
    }

    // Draw axis name
    const { x: tx, y: ty } = dc.GetTextExtent(this.m_name);

    switch (this.m_nameFlags) {
      case mpALIGN_BORDER_LEFT:
        dc.DrawText(this.m_name, 8, 4);
        break;

      case mpALIGN_LEFT:
      case mpALIGN_RIGHT:
      case mpALIGN_FAR_RIGHT:
        dc.DrawText(this.m_name, orgx - (tx >> 1), minYpx - ty - 4);
        break;

      case mpALIGN_CENTER:
        dc.DrawText(this.m_name, orgx + 4, 4);
        break;

      case mpALIGN_BORDER_RIGHT:
        dc.DrawText(this.m_name, orgx - 6 - tx, 4);
        break;
    }
  }
}

// -----------------------------------------------------------------------------
// mpWindow
// -----------------------------------------------------------------------------

export enum MouseWheelAction {
  NONE,
  PAN_LEFT_RIGHT,
  PAN_RIGHT_LEFT,
  PAN_UP_DOWN,
  ZOOM,
  ZOOM_HORIZONTALLY,
  ZOOM_VERTICALLY,
  COUNT, // Internal use only
}

export interface MouseWheelActionSet {
  verticalUnmodified: MouseWheelAction;
  verticalWithCtrl: MouseWheelAction;
  verticalWithShift: MouseWheelAction;
  verticalWithAlt: MouseWheelAction;
  horizontal: MouseWheelAction;
}

/** The cursors mpWindow sets, as wx names them. */
export type mpCursor =
  | 'wxCURSOR_MAGNIFIER'
  | 'wxCURSOR_ARROW'
  | 'wxCURSOR_SIZING'
  | 'wxCURSOR_SIZEWE';

/** What wxWindow does for mpWindow: the canvas that shows it. */
export interface mpWindowView {
  Refresh(): void;
  SetCursor(aCursor: mpCursor): void;
  PopupMenu(aMenu: wxMenu, aX: number, aY: number): void;
}

/** xMin, xMax, yMin, yMax. */
type ZOOM = readonly [number, number, number, number];

export class mpWindow {
  static zoomIncrementalFactor = 1.1;

  private readonly m_parent: wxEvtHandler | null;
  private m_view: mpWindowView | null = null;
  private m_clientSize = { x: 128, y: 128 }; // SetSizeHints( 128, 128 )

  protected m_layers: mpLayer[] = [];
  protected readonly m_popmenu = new wxMenu();
  protected m_bgColour: wxColour = wxWHITE;
  protected m_fgColour: wxColour = wxBLACK;
  protected m_axColour: wxColour = wxBLACK;

  protected m_minX = 0; // !< Global layer bounding box, left border incl.
  protected m_maxX = 0;
  protected m_minY = 0;
  protected m_maxY = 0;
  protected m_scaleX = 1; // !< Current view's X scale
  protected m_scaleY = 1;
  protected m_posX = 0; // !< Current view's X position
  protected m_posY = 0;
  protected m_scrX = 64; // !< Current view's X dimension
  protected m_scrY = 64;
  protected m_clickedX = 0; // !< Last mouse click X position, for centering and zooming the view
  protected m_clickedY = 0;

  protected m_yLocked = false;

  // These are the area of the plot the user asked for, without the gaps.
  protected m_desiredXmin = 0;
  protected m_desiredXmax = 1;
  protected m_desiredYmin = 0;
  protected m_desiredYmax = 1;

  // These are gaps between the curve extrema and the edges of the plot area, expressed as
  // a factor of global layer bounding box width/height.
  protected m_topBottomPlotGapFactor = 0.03;
  protected m_leftRightPlotGapFactor = 0;

  protected m_marginTop = 0;
  protected m_marginRight = 0;
  protected m_marginBottom = 0;
  protected m_marginLeft = 0;

  protected m_enableMouseNavigation = true; // !< For pan/zoom with the mouse.
  protected m_enableLimitedView = false;
  protected m_mouseWheelActions = mpWindow.defaultMouseWheelActions();
  protected m_mouseMClick: wxPoint = { x: 0, y: 0 }; // !< For the middle button "drag" feature
  protected m_mouseLClick: wxPoint = { x: 0, y: 0 }; // !< Starting coords for zoom selection
  protected m_movingInfoLayer: mpInfoLayer | null = null;
  protected m_zooming = false;
  protected m_zoomRect: wxRect = { x: 0, y: 0, width: 0, height: 0 };

  protected m_undoZoomStack: ZOOM[] = [];
  protected m_redoZoomStack: ZOOM[] = [];

  constructor(parent: wxEvtHandler | null = null) {
    this.m_parent = parent;

    this.m_popmenu.Append(
      mpID.ZOOM_UNDO,
      _('Undo Last Zoom'),
      _('Return zoom to level prior to last zoom action'),
    );
    this.m_popmenu.Append(
      mpID.ZOOM_REDO,
      _('Redo Last Zoom'),
      _('Return zoom to level prior to last zoom undo'),
    );
    this.m_popmenu.AppendSeparator();
    this.m_popmenu.Append(mpID.ZOOM_IN, _('Zoom In'), _('Zoom in plot view.'));
    this.m_popmenu.Append(mpID.ZOOM_OUT, _('Zoom Out'), _('Zoom out plot view.'));
    this.m_popmenu.Append(
      mpID.CENTER,
      _('Center on Cursor'),
      _('Center plot view to this position'),
    );
    this.m_popmenu.Append(mpID.FIT, _('Fit on Screen'), _('Set plot view to show all items'));

    this.UpdateAll();
  }

  // ---- wxWindow -----------------------------------------------------------------

  GetParent(): wxEvtHandler | null {
    return this.m_parent;
  }

  /** The canvas showing this window, or null when none does. */
  SetView(aView: mpWindowView | null): void {
    this.m_view = aView;
  }

  Refresh(): void {
    this.m_view?.Refresh();
  }

  GetClientSize(): { x: number; y: number } {
    return this.m_clientSize;
  }

  /** The canvas has been laid out: the wxSizeEvent. */
  SetClientSize(aWidth: number, aHeight: number): void {
    if (aWidth === this.m_clientSize.x && aHeight === this.m_clientSize.y) return;

    this.m_clientSize = { x: aWidth, y: aHeight };
    this.OnSize();
  }

  GetBackgroundColour(): wxColour {
    return this.m_bgColour;
  }

  GetForegroundColour(): wxColour {
    return this.m_fgColour;
  }

  // ---- mouse ----------------------------------------------------------------------

  /** Mouse handler, for detecting when the user drags with the middle button. */
  OnMouseMiddleDown(event: wxMouseEvent): void {
    this.m_mouseMClick = { x: event.GetX(), y: event.GetY() };
  }

  /** Process mouse wheel events. */
  onMouseWheel(event: wxMouseEvent): void {
    if (!this.m_enableMouseNavigation) {
      event.Skip();
      return;
    }

    const actions = this.m_mouseWheelActions;
    let action: MouseWheelAction;

    if (event.m_wheelAxis === wxMouseWheelAxis.wxMOUSE_WHEEL_HORIZONTAL) {
      action = actions.horizontal;
    } else {
      switch (event.state.GetModifiers()) {
        case wxMOD_NONE:
          action = actions.verticalUnmodified;
          break;
        case wxMOD_CONTROL:
          action = actions.verticalWithCtrl;
          break;
        case wxMOD_SHIFT:
          action = actions.verticalWithShift;
          break;
        case wxMOD_ALT:
          action = actions.verticalWithAlt;
          break;
        default:
          event.Skip();
          return;
      }
    }

    this.PerformMouseWheelAction(event, action);
  }

  /** If the user "drags" with the middle button pressed, do "pan". */
  onMouseMove(event: wxMouseEvent): void {
    if (!this.m_enableMouseNavigation) {
      event.Skip();
      return;
    }

    let cursor: mpCursor = 'wxCURSOR_MAGNIFIER';

    if (event.MiddleIsDown()) {
      cursor = 'wxCURSOR_ARROW';

      // The change:
      const Ax = this.m_mouseMClick.x - event.GetX();
      const Ay = this.m_mouseMClick.y - event.GetY();

      // For the next event, use relative to this coordinates.
      this.m_mouseMClick = { x: event.GetX(), y: event.GetY() };

      if (Ax) {
        const Ax_units = Ax / this.m_scaleX;
        this.SetXView(
          this.m_posX + Ax_units,
          this.m_desiredXmax + Ax_units,
          this.m_desiredXmin + Ax_units,
        );
      }

      if (Ay) {
        const Ay_units = -Ay / this.m_scaleY;
        this.SetYView(
          this.m_posY + Ay_units,
          this.m_desiredYmax + Ay_units,
          this.m_desiredYmin + Ay_units,
        );
      }

      if (Ax || Ay) this.UpdateAll();
    } else if (event.LeftIsDown()) {
      const delta = {
        x: event.GetX() - this.m_mouseLClick.x,
        y: event.GetY() - this.m_mouseLClick.y,
      };

      if (this.m_movingInfoLayer) {
        cursor = infoCursor(this.m_movingInfoLayer);
        this.m_movingInfoLayer.Move(delta);
        this.m_zooming = false;
      } else {
        this.m_zooming = true;
        this.m_zoomRect = { ...this.m_mouseLClick, width: delta.x, height: delta.y };
      }

      this.UpdateAll();
    } else {
      for (const layer of this.m_layers) {
        if (
          layer instanceof mpInfoLayer &&
          layer.IsVisible() &&
          layer.Inside(event.GetPosition())
        ) {
          cursor = infoCursor(layer);
        }
      }
    }

    this.m_view?.SetCursor(cursor);

    event.Skip();
  }

  onMouseLeftDown(event: wxMouseEvent): void {
    this.m_mouseLClick = { x: event.GetX(), y: event.GetY() };
    this.m_zooming = true;
    this.m_movingInfoLayer = this.IsInsideInfoLayer(event.GetPosition());

    event.Skip();
  }

  onMouseLeftDClick(event: wxMouseEvent): void {
    const pointClicked = event.GetPosition();

    if (this.IsInsideInfoLayer(pointClicked)?.OnDoubleClick(pointClicked, this)) {
      this.UpdateAll();
      return;
    }

    event.Skip();
  }

  onMouseLeftRelease(event: wxMouseEvent): void {
    const release = { x: event.GetX(), y: event.GetY() };
    const press = this.m_mouseLClick;

    this.m_zooming = false;

    if (this.m_movingInfoLayer) {
      this.m_movingInfoLayer.UpdateReference();
      this.m_movingInfoLayer = null;
    } else if (release.x !== press.x || release.y !== press.y) {
      this.ZoomRect(press, release);
    }

    event.Skip();
  }

  /** Mouse handler, will show context menu. */
  OnShowPopupMenu(event: wxMouseEvent): void {
    this.m_clickedX = event.GetX();
    this.m_clickedY = event.GetY();

    this.m_popmenu.Enable(mpID.ZOOM_UNDO, this.m_undoZoomStack.length > 0);
    this.m_popmenu.Enable(mpID.ZOOM_REDO, this.m_redoZoomStack.length > 0);

    this.m_view?.PopupMenu(this.m_popmenu, event.GetX(), event.GetY());
  }

  /** The menu's EVT_MENU entries. */
  OnMenu(aId: number): void {
    switch (aId) {
      case mpID.CENTER:
        this.OnCenter();
        break;
      case mpID.FIT:
        this.OnFit();
        break;
      case mpID.ZOOM_IN:
        this.ZoomIn({ ...this.m_mouseMClick });
        break;
      case mpID.ZOOM_OUT:
        this.ZoomOut();
        break;
      case mpID.ZOOM_UNDO:
        this.ZoomUndo();
        break;
      case mpID.ZOOM_REDO:
        this.ZoomRedo();
        break;
    }
  }

  // ---- the view ---------------------------------------------------------------------

  GetScaleX(): number {
    return this.m_scaleX;
  }

  GetScaleY(): number {
    return this.m_scaleY;
  }

  GetPosX(): number {
    return this.m_posX;
  }

  GetPosY(): number {
    return this.m_posY;
  }

  GetScrX(): number {
    return this.m_scrX;
  }

  GetXScreen(): number {
    return this.m_scrX;
  }

  GetScrY(): number {
    return this.m_scrY;
  }

  GetYScreen(): number {
    return this.m_scrY;
  }

  SetPos(posX: number, posY: number): void {
    this.m_posX = posX;
    this.m_posY = posY;
    this.UpdateAll();
  }

  SetScr(scrX: number, scrY: number): void {
    this.m_scrX = scrX;
    this.m_scrY = scrY;
  }

  p2x(pixelCoordX: number): number {
    return this.m_posX + pixelCoordX / this.m_scaleX;
  }

  p2y(pixelCoordY: number): number {
    return this.m_posY - pixelCoordY / this.m_scaleY;
  }

  x2p(x: number): number {
    return toInt((x - this.m_posX) * this.m_scaleX);
  }

  y2p(y: number): number {
    return toInt((this.m_posY - y) * this.m_scaleY);
  }

  EnableMousePanZoom(enabled: boolean): void {
    this.m_enableMouseNavigation = enabled;
  }

  SetMouseWheelActions(s: MouseWheelActionSet): void {
    this.m_mouseWheelActions = s;
  }

  /** Fit all the layers, or the given limits, in one direction or both. */
  Fit(): void;
  Fit(
    xMin: number,
    xMax: number,
    yMin: number,
    yMax: number,
    printSize?: { x: number; y: number } | null,
    directions?: number,
  ): void;
  Fit(
    xMin?: number,
    xMax = 0,
    yMin = 0,
    yMax = 0,
    printSize: { x: number; y: number } | null = null,
    directions = wxBOTH,
  ): void {
    if (xMin === undefined) {
      if (this.UpdateBBox()) this.Fit(this.m_minX, this.m_maxX, this.m_minY, this.m_maxY);

      return;
    }

    // Provide a gap between the extrema of the curve and the top/bottom edges of the
    // plot area. Not to be confused with the left/right/top/bottom margins outside the plot area.
    const xGap = Math.abs(xMax - xMin) * this.m_leftRightPlotGapFactor;
    const yGap = Math.abs(yMax - yMin) * this.m_topBottomPlotGapFactor;
    const { x: newScrX, y: newScrY } = printSize ?? this.GetClientSize();

    // Compute the width/height in pixels for the plot area.
    const plotScreenWidth = newScrX - this.m_marginLeft - this.m_marginRight;
    const plotScreenHeight = newScrY - this.m_marginTop - this.m_marginBottom;

    // Adjust scale so that desired X/Y span plus extra gap fits in the plot area
    const desiredSpanX = xMax + xGap - (xMin - xGap);
    const desiredSpanY = yMax + yGap - (yMin - yGap);
    const newScaleX = desiredSpanX !== 0 ? plotScreenWidth / desiredSpanX : 1;
    const newScaleY = desiredSpanY !== 0 ? plotScreenHeight / desiredSpanY : 1;

    if ((directions & wxHORIZONTAL) !== 0 || printSize) {
      // Don't commit the passed desired bounds when printing
      if (!printSize) {
        this.m_desiredXmin = xMin;
        this.m_desiredXmax = xMax;
      }

      this.m_scrX = newScrX;
      this.m_scaleX = newScaleX;
      this.m_posX = xMin - xGap - this.m_marginLeft / newScaleX;
    }

    if ((directions & wxVERTICAL) !== 0 || printSize) {
      if (!printSize) {
        this.m_desiredYmin = yMin;
        this.m_desiredYmax = yMax;
      }

      this.m_scrY = newScrY;
      this.m_scaleY = newScaleY;
      this.m_posY = yMax + yGap + this.m_marginTop / newScaleY;
    }

    if (!printSize) this.UpdateAll();
  }

  AdjustLimitedView(directions = wxBOTH): void {
    if (!this.m_enableLimitedView) return;

    // The m_desired* members are expressed in plot coordinates.
    // They should be clamped against their respective m_minX, m_maxX, m_minY, m_maxY limits.

    if ((directions & wxHORIZONTAL) !== 0) {
      if (this.m_desiredXmin < this.m_minX) {
        const diff = this.m_minX - this.m_desiredXmin;
        this.m_posX += diff;
        this.m_desiredXmax += diff;
        this.m_desiredXmin = this.m_minX;
      }

      if (this.m_desiredXmax > this.m_maxX) {
        const diff = this.m_desiredXmax - this.m_maxX;
        this.m_posX -= diff;
        this.m_desiredXmin -= diff;
        this.m_desiredXmax = this.m_maxX;
      }
    }

    if ((directions & wxVERTICAL) !== 0) {
      if (this.m_desiredYmin < this.m_minY) {
        const diff = this.m_minY - this.m_desiredYmin;
        this.m_posY += diff;
        this.m_desiredYmax += diff;
        this.m_desiredYmin = this.m_minY;
      }

      if (this.m_desiredYmax > this.m_maxY) {
        const diff = this.m_desiredYmax - this.m_maxY;
        this.m_posY -= diff;
        this.m_desiredYmin -= diff;
        this.m_desiredYmax = this.m_maxY;
      }
    }
  }

  protected SetXView(pos: number, desiredMax: number, desiredMin: number): void {
    this.m_posX = pos;
    this.m_desiredXmax = desiredMax;
    this.m_desiredXmin = desiredMin;
    this.AdjustLimitedView(wxHORIZONTAL);
  }

  protected SetYView(pos: number, desiredMax: number, desiredMin: number): void {
    this.m_posY = pos;
    this.m_desiredYmax = desiredMax;
    this.m_desiredYmin = desiredMin;
    this.AdjustLimitedView(wxVERTICAL);
  }

  /** Zoom about \a centerPoint; about the middle of the plot when there is none. */
  ZoomIn(
    centerPoint: wxPoint | null = null,
    zoomFactor = mpWindow.zoomIncrementalFactor,
    directions = wxBOTH,
  ): void {
    this.DoZoom(centerPoint, zoomFactor, directions);
  }

  ZoomOut(
    centerPoint: wxPoint | null = null,
    zoomFactor = mpWindow.zoomIncrementalFactor,
    directions = wxBOTH,
  ): void {
    this.DoZoom(centerPoint, 1.0 / (zoomFactor || 1.0), directions);
  }

  private zoomNow(): ZOOM {
    return [this.m_desiredXmin, this.m_desiredXmax, this.m_desiredYmin, this.m_desiredYmax];
  }

  ZoomRect(p0: wxPoint, p1: wxPoint): void {
    this.pushZoomUndo(this.zoomNow());

    // Constrain given rectangle to plot area
    const clampX = (x: number): number =>
      Math.min(Math.max(x, this.m_marginLeft), this.m_scrX - this.m_marginRight);
    const clampY = (y: number): number =>
      Math.min(Math.max(y, this.m_marginTop), this.m_scrY - this.m_marginBottom);

    // Compute the 2 corners in graph coordinates:
    const p0x = this.p2x(clampX(p0.x));
    const p0y = this.p2y(clampY(p0.y));
    const p1x = this.p2x(clampX(p1.x));
    const p1y = this.p2y(clampY(p1.y));

    // Order them:
    let zoom_y_min = p0y < p1y ? p0y : p1y;
    let zoom_y_max = p0y > p1y ? p0y : p1y;

    if (this.m_yLocked) {
      zoom_y_min = this.m_desiredYmin;
      zoom_y_max = this.m_desiredYmax;
    }

    this.Fit(p0x < p1x ? p0x : p1x, p0x > p1x ? p0x : p1x, zoom_y_min, zoom_y_max);

    // Even with the input rectangle constrained to the plot area, it's still possible for the
    // resulting view to exceed limits when a portion of the gap is grabbed.
    this.AdjustLimitedView();

    // These additional checks are needed because AdjustLimitedView only adjusts the position
    // and not the scale.
    this.refit(this.ViewNeedsRefitting(wxBOTH));
  }

  private refit(aDirections: number): void {
    if (aDirections !== 0) {
      this.Fit(this.m_minX, this.m_maxX, this.m_minY, this.m_maxY, null, aDirections);
    }
  }

  protected pushZoomUndo(aZoom: ZOOM): void {
    this.m_undoZoomStack.push(aZoom);
    this.m_redoZoomStack = [];
  }

  ZoomUndo(): void {
    const zoom = this.m_undoZoomStack.pop();

    if (!zoom) return;

    this.m_redoZoomStack.push(this.zoomNow());
    this.Fit(...zoom);
    this.AdjustLimitedView();
  }

  ZoomRedo(): void {
    const zoom = this.m_redoZoomStack.pop();

    if (!zoom) return;

    this.m_undoZoomStack.push(this.zoomNow());
    this.Fit(...zoom);
    this.AdjustLimitedView();
  }

  UndoZoomStackSize(): number {
    return this.m_undoZoomStack.length;
  }

  RedoZoomStackSize(): number {
    return this.m_redoZoomStack.length;
  }

  OnFit(): void {
    this.pushZoomUndo(this.zoomNow());

    this.Fit();
  }

  OnCenter(): void {
    ({ x: this.m_scrX, y: this.m_scrY } = this.GetClientSize());

    const centerX = toInt((this.m_scrX - this.m_marginLeft - this.m_marginRight) / 2);
    const centerY = toInt((this.m_scrY - this.m_marginTop - this.m_marginBottom) / 2);

    this.SetPos(this.p2x(this.m_clickedX - centerX), this.p2y(this.m_clickedY - centerY));
  }

  protected static defaultMouseWheelActions(): MouseWheelActionSet {
    return {
      verticalUnmodified: MouseWheelAction.ZOOM,
      verticalWithCtrl: MouseWheelAction.PAN_LEFT_RIGHT,
      verticalWithShift: MouseWheelAction.PAN_UP_DOWN,
      verticalWithAlt: MouseWheelAction.NONE,
      horizontal: MouseWheelAction.NONE,
    };
  }

  OnSize(): void {
    // Try to fit again with the new window size:
    this.Fit(...this.zoomNow());
  }

  // ---- layers -----------------------------------------------------------------------

  AddLayer(layer: mpLayer, refreshDisplay = true): boolean {
    this.m_layers.push(layer);

    if (refreshDisplay) this.UpdateAll();

    return true;
  }

  DelLayer(layer: mpLayer, refreshDisplay = true): boolean {
    const i = this.m_layers.indexOf(layer);

    if (i < 0) return false;

    this.m_layers.splice(i, 1);

    // Upstream deletes the layer being dragged and keeps the pointer.
    if (this.m_movingInfoLayer === layer) this.m_movingInfoLayer = null;

    if (refreshDisplay) this.UpdateAll();

    return true;
  }

  DelAllLayers(refreshDisplay = true): void {
    this.m_layers = [];
    this.m_movingInfoLayer = null;

    if (refreshDisplay) this.UpdateAll();
  }

  CountAllLayers(): number {
    return this.m_layers.length;
  }

  GetLayer(position: number): mpLayer | null {
    return this.m_layers[position] ?? null;
  }

  GetLayerByName(name: string): mpLayer | null {
    return this.m_layers.find((layer) => layer.GetName() === name) ?? null;
  }

  /** Paint handler, will plot all attached layers. */
  OnPaint(dc: wxClientDC): void {
    ({ x: this.m_scrX, y: this.m_scrY } = dc.GetSize());

    this.paint(dc);

    if (this.m_zooming) {
      const { x, y, width, height } = this.m_zoomRect;

      dc.SetPen(new wxPen(this.m_fgColour, 1, wxPenStyle.wxPENSTYLE_DOT));
      dc.SetBrush(TRANSPARENT_BRUSH);
      dc.DrawRectangle(x, y, width, height);
    }
  }

  private paint(dc: wxClientDC): void {
    const brush = new wxBrush();

    // Draw background:
    brush.SetColour(this.m_bgColour);
    dc.SetPen(new wxPen(wxBLACK, 1, wxPenStyle.wxPENSTYLE_TRANSPARENT));
    dc.SetBrush(brush);
    dc.SetTextForeground(this.m_fgColour);
    dc.DrawRectangle(0, 0, this.m_scrX, this.m_scrY);

    // Draw all the layers:
    for (const layer of [...this.m_layers]) layer.Plot(dc, this);
  }

  /** `SaveScreenshot( aImage )`: the plot as it is shown, on \a dc, without a zoom rectangle. */
  SaveScreenshot(dc: wxClientDC): void {
    const size = { x: this.m_scrX, y: this.m_scrY };

    this.Fit(...this.zoomNow(), size);
    this.paint(dc);
  }

  protected DoZoom(centerPoint: wxPoint | null, zoomFactor: number, directions: number): void {
    if (this.m_yLocked) {
      if (directions === wxVERTICAL) return;

      directions = wxHORIZONTAL;
    }

    const horizontally = (directions & wxHORIZONTAL) !== 0;
    const vertically = (directions & wxVERTICAL) !== 0;

    this.pushZoomUndo(this.zoomNow());

    // Preserve the position of the clicked point:
    const c = { x: 0, y: 0 };

    if (!centerPoint) {
      ({ x: this.m_scrX, y: this.m_scrY } = this.GetClientSize());
      c.x = toInt((this.m_scrX - this.m_marginLeft - this.m_marginRight) / 2) + this.m_marginLeft;
      c.y = toInt((this.m_scrY - this.m_marginTop - this.m_marginBottom) / 2) + this.m_marginTop;
    } else {
      c.x = Math.min(Math.max(centerPoint.x, this.m_marginLeft), this.m_scrX - this.m_marginRight);
      c.y = Math.min(Math.max(centerPoint.y, this.m_marginTop), this.m_scrY - this.m_marginBottom);
    }

    // Zoom in/out:
    const MAX_SCALE = 1e6;
    const newScaleX = horizontally ? this.m_scaleX * zoomFactor : this.m_scaleX;
    const newScaleY = vertically ? this.m_scaleY * zoomFactor : this.m_scaleY;

    // Baaaaad things happen when you zoom in too much..
    if (newScaleX > MAX_SCALE || newScaleY > MAX_SCALE) return;

    if (horizontally) {
      // Transform the clicked X point to layer coordinates:
      const prior_layer_x = this.p2x(c.x);

      // Adjust the new X scale and plot X origin:
      this.m_scaleX = newScaleX;
      this.m_posX = prior_layer_x - c.x / newScaleX;

      this.RecomputeDesiredX();
    }

    if (vertically) {
      // Transform the clicked Y point to layer coordinates:
      const prior_layer_y = this.p2y(c.y);

      // Adjust the new Y scale and plot Y origin:
      this.m_scaleY = newScaleY;
      this.m_posY = prior_layer_y + c.y / newScaleY;

      this.RecomputeDesiredY();
    }

    this.AdjustLimitedView(directions);

    // These additional checks are needed because AdjustLimitedView only adjusts the position
    // and not the scale.
    // If the view is still out-of-limits after AdjustLimitedView is called, perform a Fit
    // along the offending dimension(s).
    if (zoomFactor < 1.0) this.refit(this.ViewNeedsRefitting(directions));

    this.UpdateAll();
  }

  protected RecomputeDesiredX(): void {
    const plotScreenWidth = this.m_scrX - this.m_marginLeft - this.m_marginRight;
    const plotSpanX = plotScreenWidth / this.m_scaleX;
    const desiredSpanX = plotSpanX / (2 * this.m_leftRightPlotGapFactor + 1);
    const xGap = desiredSpanX * this.m_leftRightPlotGapFactor;

    this.m_desiredXmin = this.m_posX + this.m_marginLeft / this.m_scaleX + xGap;
    this.m_desiredXmax = this.m_desiredXmin + desiredSpanX;
  }

  protected RecomputeDesiredY(): void {
    const plotScreenHeight = this.m_scrY - this.m_marginTop - this.m_marginBottom;
    const plotSpanY = plotScreenHeight / this.m_scaleY;
    const desiredSpanY = plotSpanY / (2 * this.m_topBottomPlotGapFactor + 1);
    const yGap = desiredSpanY * this.m_topBottomPlotGapFactor;

    this.m_desiredYmax = this.m_posY - this.m_marginTop / this.m_scaleY - yGap;
    this.m_desiredYmin = this.m_desiredYmax - desiredSpanY;
  }

  protected ViewNeedsRefitting(directions: number): number {
    if (!this.m_enableLimitedView) return 0;

    // Allow a gap between the extrema of the curve and the edges of the plot area. Not to be
    // confused with the left/right/top/bottom margins outside the plot area.
    const xGap = Math.abs(this.m_maxX - this.m_minX) * this.m_leftRightPlotGapFactor;
    const yGap = Math.abs(this.m_maxY - this.m_minY) * this.m_topBottomPlotGapFactor;

    let result = 0;

    if (
      (directions & wxHORIZONTAL) !== 0 &&
      (this.m_desiredXmax > this.m_maxX + xGap || this.m_desiredXmin < this.m_minX - xGap)
    ) {
      result |= wxHORIZONTAL;
    }

    if (
      (directions & wxVERTICAL) !== 0 &&
      (this.m_desiredYmax > this.m_maxY + yGap || this.m_desiredYmin < this.m_minY - yGap)
    ) {
      result |= wxVERTICAL;
    }

    return result;
  }

  protected PerformMouseWheelAction(event: wxMouseEvent, action: MouseWheelAction): void {
    const change = event.m_wheelRotation;
    const changeUnitsX = change / this.m_scaleX;
    const changeUnitsY = change / this.m_scaleY;
    const clickPt = { x: event.GetX(), y: event.GetY() };

    const panX = (aBy: number): void => {
      this.SetXView(this.m_posX + aBy, this.m_desiredXmax + aBy, this.m_desiredXmin + aBy);
      this.UpdateAll();
    };

    const zoom = (aDirections: number): void => {
      if (change > 0) this.ZoomIn(clickPt, mpWindow.zoomIncrementalFactor, aDirections);
      else this.ZoomOut(clickPt, mpWindow.zoomIncrementalFactor, aDirections);
    };

    switch (action) {
      case MouseWheelAction.PAN_LEFT_RIGHT:
        panX(changeUnitsX);
        break;

      case MouseWheelAction.PAN_RIGHT_LEFT:
        panX(-changeUnitsX);
        break;

      case MouseWheelAction.PAN_UP_DOWN:
        if (!this.m_yLocked) {
          this.SetYView(
            this.m_posY + changeUnitsY,
            this.m_desiredYmax + changeUnitsY,
            this.m_desiredYmin + changeUnitsY,
          );
          this.UpdateAll();
        }

        break;

      case MouseWheelAction.ZOOM:
        zoom(wxBOTH);
        break;

      case MouseWheelAction.ZOOM_HORIZONTALLY:
        zoom(wxHORIZONTAL);
        break;

      case MouseWheelAction.ZOOM_VERTICALLY:
        zoom(wxVERTICAL);
        break;
    }
  }

  protected UpdateBBox(): boolean {
    this.m_minX = 0.0;
    this.m_maxX = 1.0;
    this.m_minY = 0.0;
    this.m_maxY = 1.0;

    return true;
  }

  UpdateAll(): void {
    this.UpdateBBox();
    this.Refresh();
  }

  SetMargins(top: number, right: number, bottom: number, left: number): void {
    this.m_marginTop = top;
    this.m_marginRight = right;
    this.m_marginBottom = bottom;
    this.m_marginLeft = left;
  }

  GetMarginTop(): number {
    return this.m_marginTop;
  }

  GetMarginRight(): number {
    return this.m_marginRight;
  }

  GetMarginBottom(): number {
    return this.m_marginBottom;
  }

  GetMarginLeft(): number {
    return this.m_marginLeft;
  }

  IsInsideInfoLayer(point: wxPoint): mpInfoLayer | null {
    for (const layer of this.m_layers) {
      if (layer instanceof mpInfoLayer && layer.Inside(point)) return layer;
    }

    return null;
  }

  SetColourTheme(bgColour: wxColour, drawColour: wxColour, axesColour: wxColour): void {
    this.m_bgColour = bgColour;
    this.m_fgColour = drawColour;
    this.m_axColour = axesColour;

    // Cycle between layers to set colours and properties to them
    for (const layer of this.m_layers) {
      // Get the old pen to modify only colour, not style or width.
      const pen = copyPen(layer.GetPen());

      if (layer.GetLayerType() === mpLayerType.mpLAYER_AXIS) {
        pen.SetColour(axesColour);
        layer.SetPen(pen);
      } else if (layer.GetLayerType() === mpLayerType.mpLAYER_INFO) {
        pen.SetColour(drawColour);
        layer.SetPen(pen);
      }
    }
  }

  GetAxesColour(): wxColour {
    return this.m_axColour;
  }

  LimitView(aEnable: boolean): void {
    this.m_enableLimitedView = aEnable;
  }

  LockY(aLock: boolean): void {
    this.m_yLocked = aLock;
  }

  GetYLocked(): boolean {
    return this.m_yLocked;
  }
}

const infoCursor = (aLayer: mpInfoLayer): mpCursor =>
  aLayer instanceof mpInfoLegend ? 'wxCURSOR_SIZING' : 'wxCURSOR_SIZEWE';

/** `*wxGREY_PEN`'s colour: wxStockGDI's "GREY". */
const wxGREY: wxColour = { r: 128 / 255, g: 128 / 255, b: 128 / 255, a: 1 };

// -----------------------------------------------------------------------------
// mpFXYVector
// -----------------------------------------------------------------------------

/** mpFXY over two arrays, that may hold several sweeps end to end. */
export class mpFXYVector extends mpFXY {
  protected m_xs: ArrayLike<number> = [];
  protected m_ys: ArrayLike<number> = [];
  protected m_index = 0; // internal counter for the "GetNextXY" interface
  protected m_sweepWindow = 0; // last m_index of the current sweep
  protected m_minX = -1;
  protected m_maxX = 1;
  protected m_minY = -1;
  protected m_maxY = 1;
  protected m_sweepCount = 1; // sweeps to split data into
  /** Data-points in each sweep; Infinity for upstream's std::numeric_limits<size_t>::max(). */
  protected m_sweepSize = Number.POSITIVE_INFINITY;

  SetData(xs: ArrayLike<number>, ys: ArrayLike<number>): void {
    // Check if the data vectors are of the same size
    if (xs.length !== ys.length) return;

    this.m_xs = xs;
    this.m_ys = ys;

    // An axis with nothing finite to show is left NaN so UpdateScales() knows this layer cannot
    // constrain it
    const none = { min: Number.NaN, max: Number.NaN };

    ({ min: this.m_minX, max: this.m_maxX } = mpFiniteRange(xs) ?? none);
    ({ min: this.m_minY, max: this.m_maxY } = mpFiniteRange(ys) ?? none);
  }

  SetSweepCount(aSweepCount: number): void {
    this.m_sweepCount = aSweepCount;
  }

  SetSweepSize(aSweepSize: number): void {
    this.m_sweepSize = aSweepSize;
  }

  GetSweepSize(): number {
    return this.m_sweepSize;
  }

  Clear(): void {
    this.m_xs = [];
    this.m_ys = [];
  }

  override GetMinX(): number {
    return this.m_minX;
  }

  override GetMinY(): number {
    return this.m_minY;
  }

  override GetMaxX(): number {
    return this.m_maxX;
  }

  override GetMaxY(): number {
    return this.m_maxY;
  }

  override GetCount(): number {
    return this.m_xs.length;
  }

  override GetSweepCount(): number {
    return this.m_sweepCount;
  }

  protected override Rewind(): void {
    this.m_index = 0;
    this.m_sweepWindow = Number.POSITIVE_INFINITY;
  }

  protected override SetSweepWindow(aSweepIdx: number): void {
    this.m_index = aSweepIdx === 0 ? 0 : aSweepIdx * this.m_sweepSize;
    this.m_sweepWindow = (aSweepIdx + 1) * this.m_sweepSize;
  }

  protected override GetNextXY(): wxPoint | null {
    if (this.m_index >= this.m_xs.length || this.m_index >= this.m_sweepWindow) return null;

    return { x: this.m_xs[this.m_index]!, y: this.m_ys[this.m_index++]! };
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `wxDC` for a browser: a device context on a page-sized canvas, as far as
 * KiCad's wxDC print path calls it (`common/gr_basic.cpp`, `gr_text.cpp`,
 * `BITMAP_BASE::DrawBitmap`, the drawing sheet's `PrintWsItem`s and
 * `wxPrintout`'s page fitting).
 *
 * The coordinate mapping is wx's, and measured, not recalled
 * (`qa/probes/printout_fit_probe.cpp`): a logical coordinate is offset by the
 * logical origin, scaled by the user scale in double, rounded to a whole
 * device unit, and offset by the device origin; `DeviceToLogical` is the
 * inverse, rounded again; the `Rel` forms scale and round only.
 *
 * What is recalled rather than measured, because GTK will not run a print
 * operation without a printer here: the printer DC strokes a pen `width`
 * logical units wide - scaled like everything else, not a whole device unit -
 * with the round cap and join a default `wxPen` has (peninfobase.h:110-111),
 * and draws an arc counter-clockwise, as `wxDC::DrawArc` is documented to.
 * `wxGtkPrinterDCImpl` does not override `CanUseTransformMatrix`, so it is
 * `wxDCImpl`'s `false` (gtk/print.h:214-312, dc.h:540).
 */

import type { CANVAS_2D } from '@ziroeda/cairo/cairo.js';
import { type wxColour, wxBLACK, wxColourToCss } from './colour.js';
import type { WX_IMAGE } from './wx_image.js';

export enum wxPenStyle {
  wxPENSTYLE_INVALID = -1,
  wxPENSTYLE_SOLID = 100,
  wxPENSTYLE_DOT,
  wxPENSTYLE_LONG_DASH,
  wxPENSTYLE_SHORT_DASH,
  wxPENSTYLE_DOT_DASH,
  wxPENSTYLE_USER_DASH,
  wxPENSTYLE_TRANSPARENT,
}

export enum wxBrushStyle {
  wxBRUSHSTYLE_INVALID = -1,
  wxBRUSHSTYLE_SOLID = 100,
  wxBRUSHSTYLE_TRANSPARENT = 106,
}

/** `wxPen`: the colour, width, style and dashes GRSetColorPen gives it. */
export class wxPen {
  private m_ok: boolean;
  private m_colour: wxColour = wxBLACK;
  private m_width = 1;
  private m_style = wxPenStyle.wxPENSTYLE_SOLID;
  private m_dashes: number[] = [];

  /** `wxPen()` is not Ok until something is set; `wxPen( colour, width )` is. */
  constructor(aColour?: wxColour, aWidth = 1, aStyle = wxPenStyle.wxPENSTYLE_SOLID) {
    this.m_ok = aColour !== undefined;
    if (aColour) this.m_colour = aColour;
    this.m_width = aWidth;
    this.m_style = aStyle;
  }

  IsOk(): boolean {
    return this.m_ok;
  }

  GetColour(): wxColour {
    return this.m_colour;
  }

  SetColour(aColour: wxColour): void {
    this.m_colour = aColour;
    this.m_ok = true;
  }

  GetWidth(): number {
    return this.m_width;
  }

  SetWidth(aWidth: number): void {
    this.m_width = aWidth;
    this.m_ok = true;
  }

  GetStyle(): wxPenStyle {
    return this.m_style;
  }

  SetStyle(aStyle: wxPenStyle): void {
    this.m_style = aStyle;
    this.m_ok = true;
  }

  SetDashes(aDashes: readonly number[]): void {
    this.m_dashes = [...aDashes];
  }

  GetDashes(): readonly number[] {
    return this.m_dashes;
  }
}

/** `wxBrush`: a colour, solid or transparent. */
export class wxBrush {
  private m_colour: wxColour = wxBLACK;
  private m_style = wxBrushStyle.wxBRUSHSTYLE_SOLID;

  GetColour(): wxColour {
    return this.m_colour;
  }

  SetColour(aColour: wxColour): void {
    this.m_colour = aColour;
  }

  GetStyle(): wxBrushStyle {
    return this.m_style;
  }

  SetStyle(aStyle: wxBrushStyle): void {
    this.m_style = aStyle;
  }
}

export interface wxPoint {
  x: number;
  y: number;
}

/** `wxRound`: to the nearest integer, halves away from zero. */
/** An int has no negative zero, so neither does this. */
export const wxRound = (x: number): number => (x < 0 ? -Math.round(-x) : Math.round(x)) + 0;

/**
 * The page canvas' 2D context: Cairo's (`CANVAS_2D`, which wxGTK draws through and
 * `CAIRO_PRINT_GAL` draws the same page with), and the two calls only a wxDC makes.
 */
type WX_DC_2D = CANVAS_2D & Partial<Pick<CanvasRenderingContext2D, 'ellipse' | 'setLineDash'>>;

export class wxDC {
  readonly ctx: WX_DC_2D;
  readonly image: CanvasImageSource;
  private readonly m_width: number;
  private readonly m_height: number;
  private readonly m_ppi: number;

  private m_userScaleX = 1;
  private m_userScaleY = 1;
  private m_logicalOriginX = 0;
  private m_logicalOriginY = 0;
  private m_deviceOriginX = 0;
  private m_deviceOriginY = 0;
  private m_signX = 1;
  private m_signY = 1;

  private m_pen = new wxPen();
  private m_brush = new wxBrush();

  /**
   * @param aCtx is the page's 2D context and `aImage` the canvas behind it.
   * @param aSize is the page in device units, `aPPI` their density.
   */
  constructor(
    aCtx: WX_DC_2D,
    aImage: CanvasImageSource,
    aSize: { x: number; y: number },
    aPPI: number,
  ) {
    this.ctx = aCtx;
    this.image = aImage;
    this.m_width = aSize.x;
    this.m_height = aSize.y;
    this.m_ppi = aPPI;
  }

  /** `GetSize()`: the page, in device units. */
  GetSize(): { x: number; y: number } {
    return { x: this.m_width, y: this.m_height };
  }

  /** `GetPPI()`: device units per inch, the same on both axes. */
  GetPPI(): number {
    return this.m_ppi;
  }

  // ---- the coordinate system --------------------------------------------------

  SetUserScale(x: number, y: number): void {
    this.m_userScaleX = x;
    this.m_userScaleY = y;
  }

  GetUserScale(): { x: number; y: number } {
    return { x: this.m_userScaleX, y: this.m_userScaleY };
  }

  SetLogicalOrigin(x: number, y: number): void {
    this.m_logicalOriginX = x;
    this.m_logicalOriginY = y;
  }

  GetLogicalOrigin(): wxPoint {
    return { x: this.m_logicalOriginX, y: this.m_logicalOriginY };
  }

  SetDeviceOrigin(x: number, y: number): void {
    this.m_deviceOriginX = x;
    this.m_deviceOriginY = y;
  }

  GetDeviceOrigin(): wxPoint {
    return { x: this.m_deviceOriginX, y: this.m_deviceOriginY };
  }

  SetAxisOrientation(aXLeftRight: boolean, aYBottomUp: boolean): void {
    this.m_signX = aXLeftRight ? 1 : -1;
    this.m_signY = aYBottomUp ? -1 : 1;
  }

  /** `wxDC::CanUseTransformMatrix()`: a printer DC cannot (dc.h:540). */
  CanUseTransformMatrix(): boolean {
    return false;
  }

  LogicalToDeviceX(x: number): number {
    return (
      wxRound((x - this.m_logicalOriginX) * this.m_signX * this.m_userScaleX) + this.m_deviceOriginX
    );
  }

  LogicalToDeviceY(y: number): number {
    return (
      wxRound((y - this.m_logicalOriginY) * this.m_signY * this.m_userScaleY) + this.m_deviceOriginY
    );
  }

  LogicalToDeviceXRel(x: number): number {
    return wxRound(x * this.m_userScaleX);
  }

  LogicalToDeviceYRel(y: number): number {
    return wxRound(y * this.m_userScaleY);
  }

  DeviceToLogicalX(x: number): number {
    return (
      wxRound((x - this.m_deviceOriginX) / this.m_userScaleX) * this.m_signX + this.m_logicalOriginX
    );
  }

  DeviceToLogicalY(y: number): number {
    return (
      wxRound((y - this.m_deviceOriginY) / this.m_userScaleY) * this.m_signY + this.m_logicalOriginY
    );
  }

  DeviceToLogicalXRel(x: number): number {
    return wxRound(x / this.m_userScaleX);
  }

  DeviceToLogicalYRel(y: number): number {
    return wxRound(y / this.m_userScaleY);
  }

  // ---- pen and brush ----------------------------------------------------------

  SetPen(aPen: wxPen): void {
    this.m_pen = aPen;
  }

  GetPen(): wxPen {
    return this.m_pen;
  }

  SetBrush(aBrush: wxBrush): void {
    this.m_brush = aBrush;
  }

  GetBrush(): wxBrush {
    return this.m_brush;
  }

  // ---- drawing ------------------------------------------------------------------

  private stroking(): boolean {
    return this.m_pen.IsOk() && this.m_pen.GetStyle() !== wxPenStyle.wxPENSTYLE_TRANSPARENT;
  }

  private filling(): boolean {
    return this.m_brush.GetStyle() === wxBrushStyle.wxBRUSHSTYLE_SOLID;
  }

  private applyPen(): void {
    const ctx = this.ctx;
    const scale = Math.abs(this.m_userScaleX);
    ctx.strokeStyle = wxColourToCss(this.m_pen.GetColour());
    ctx.lineWidth = Math.max(this.m_pen.GetWidth(), 0) * scale;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (this.m_pen.GetStyle() === wxPenStyle.wxPENSTYLE_USER_DASH) {
      // A dash is in units of the pen width, as wxPen::SetDashes documents.
      const w = Math.max(ctx.lineWidth, 1);
      ctx.setLineDash?.(this.m_pen.GetDashes().map((d) => d * w));
    } else {
      ctx.setLineDash?.([]);
    }
  }

  private dev(x: number, y: number): [number, number] {
    return [this.LogicalToDeviceX(x), this.LogicalToDeviceY(y)];
  }

  DrawLine(x1: number, y1: number, x2: number, y2: number): void;
  DrawLine(aStart: wxPoint, aEnd: wxPoint): void;
  DrawLine(a: number | wxPoint, b: number | wxPoint, c?: number, d?: number): void {
    const [x1, y1, x2, y2] =
      typeof a === 'number'
        ? [a, b as number, c!, d!]
        : [a.x, a.y, (b as wxPoint).x, (b as wxPoint).y];

    if (!this.stroking()) return;

    const ctx = this.ctx;
    this.applyPen();
    ctx.beginPath();
    ctx.moveTo(...this.dev(x1, y1));
    ctx.lineTo(...this.dev(x2, y2));
    ctx.stroke();
  }

  /** `DrawPolygon( n, points )`, filled by the odd-even rule wx defaults to. */
  DrawPolygon(aPoints: readonly wxPoint[]): void {
    if (aPoints.length === 0) return;

    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(...this.dev(aPoints[0]!.x, aPoints[0]!.y));

    for (let i = 1; i < aPoints.length; ++i) ctx.lineTo(...this.dev(aPoints[i]!.x, aPoints[i]!.y));

    ctx.closePath();

    if (this.filling()) {
      ctx.fillStyle = wxColourToCss(this.m_brush.GetColour());
      ctx.fill('evenodd');
    }

    if (this.stroking()) {
      this.applyPen();
      ctx.stroke();
    }
  }

  /**
   * `DrawArc( x1, y1, x2, y2, xc, yc )`: counter-clockwise from the first
   * point to the second around the centre; a whole circle when they coincide;
   * a pie when the brush fills.
   */
  DrawArc(x1: number, y1: number, x2: number, y2: number, xc: number, yc: number): void;
  DrawArc(aStart: wxPoint, aEnd: wxPoint, aCentre: wxPoint): void;
  DrawArc(
    a: number | wxPoint,
    b: number | wxPoint,
    c: number | wxPoint,
    d?: number,
    e?: number,
    f?: number,
  ): void {
    const [x1, y1, x2, y2, xc, yc] =
      typeof a === 'number'
        ? [a, b as number, c as number, d!, e!, f!]
        : [a.x, a.y, (b as wxPoint).x, (b as wxPoint).y, (c as wxPoint).x, (c as wxPoint).y];

    const [dxc, dyc] = this.dev(xc, yc);
    const [dx1, dy1] = this.dev(x1, y1);
    const [dx2, dy2] = this.dev(x2, y2);
    const radius = Math.hypot(dx1 - dxc, dy1 - dyc);
    const a1 = Math.atan2(dy1 - dyc, dx1 - dxc);
    const full = x1 === x2 && y1 === y2;
    const a2 = full ? a1 - 2 * Math.PI : Math.atan2(dy2 - dyc, dx2 - dxc);

    const ctx = this.ctx;
    ctx.beginPath();

    if (this.filling()) ctx.moveTo(dxc, dyc);

    // Counter-clockwise as it is seen: device y runs down, so `anticlockwise`.
    ctx.arc(dxc, dyc, radius, a1, a2, true);

    if (this.filling()) {
      ctx.closePath();
      ctx.fillStyle = wxColourToCss(this.m_brush.GetColour());
      ctx.fill();
    }

    if (this.stroking()) {
      this.applyPen();
      ctx.stroke();
    }
  }

  /** `DrawEllipse( x, y, width, height )`: the box, logical. */
  DrawEllipse(x: number, y: number, aWidth: number, aHeight: number): void {
    const [dx, dy] = this.dev(x, y);
    const dw = this.LogicalToDeviceXRel(aWidth);
    const dh = this.LogicalToDeviceYRel(aHeight);
    const ctx = this.ctx;

    ctx.beginPath();

    if (ctx.ellipse)
      ctx.ellipse(dx + dw / 2, dy + dh / 2, Math.abs(dw / 2), Math.abs(dh / 2), 0, 0, 2 * Math.PI);
    else ctx.arc(dx + dw / 2, dy + dh / 2, Math.abs(dw / 2), 0, 2 * Math.PI);

    if (this.filling()) {
      ctx.fillStyle = wxColourToCss(this.m_brush.GetColour());
      ctx.fill();
    }

    if (this.stroking()) {
      this.applyPen();
      ctx.stroke();
    }
  }

  /**
   * `DrawBitmap( bitmap, x, y, useMask )`: the image with its top left at the
   * logical point, one bitmap pixel to one logical unit.
   */
  DrawBitmap(aImage: WX_IMAGE, x: number, y: number, _aUseMask = true): void {
    const w = aImage.GetWidth();
    const h = aImage.GetHeight();
    const rgb = aImage.GetData();

    if (!rgb || w <= 0 || h <= 0) return;

    const alpha = aImage.GetAlpha();
    const rgba = new Uint8ClampedArray(w * h * 4);

    for (let i = 0; i < w * h; ++i) {
      rgba[i * 4] = rgb[i * 3]!;
      rgba[i * 4 + 1] = rgb[i * 3 + 1]!;
      rgba[i * 4 + 2] = rgb[i * 3 + 2]!;
      rgba[i * 4 + 3] = alpha ? alpha[i]! : 255;
    }

    const tile =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(w, h)
        : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const tctx = tile.getContext('2d') as CanvasRenderingContext2D | null;

    if (!tctx) return;

    tctx.putImageData(new ImageData(rgba, w, h), 0, 0);

    const [dx, dy] = this.dev(x, y);
    this.ctx.drawImage(
      tile as CanvasImageSource,
      dx,
      dy,
      this.LogicalToDeviceXRel(w),
      this.LogicalToDeviceYRel(h),
    );
  }
}

/** `wxFont`, as far as a DC reads it: its size in CSS px, its families and its weight. */
export interface wxFont {
  readonly size: number;
  readonly family: string;
  readonly bold?: boolean;
}

/** A point is 1/72 inch, a CSS pixel 1/96. */
export const pointsToPx = (aPoints: number): number => (aPoints * 96) / 72;

/**
 * `*wxNORMAL_FONT` and `*wxSMALL_FONT`, measured (`qa/probes/dc_pen_probe.cpp`): the 11 pt GUI
 * font, and `wxFONTFAMILY_SWISS` two points smaller.
 */
export const wxNORMAL_FONT: wxFont = { size: pointsToPx(11), family: 'system-ui, sans-serif' };
export const wxSMALL_FONT: wxFont = { size: pointsToPx(9), family: 'sans-serif' };

/**
 * `wxClientDC` / `wxMemoryDC`: a screen DC, drawing through Cairo as wxGTK3's all do
 * (`wxGCDC`). Measured with `qa/probes/dc_pen_probe.cpp`: an odd pen's path is moved half a pixel
 * so it covers whole ones; a dot is as long as the pen is wide with that and two more between,
 * a long dash 19 with 9 between, every end round; a rectangle covers its width and height, edge
 * included.
 */
export class wxClientDC extends wxDC {
  private m_font: wxFont = wxNORMAL_FONT;
  private m_textForeground: wxColour = wxBLACK;
  private readonly m_ctx: CanvasRenderingContext2D;

  constructor(aCtx: CanvasRenderingContext2D, aSize: { x: number; y: number }) {
    super(aCtx as unknown as WX_DC_2D, aCtx.canvas, aSize, 96);
    this.m_ctx = aCtx;
  }

  SetFont(aFont: wxFont): void {
    this.m_font = aFont;
  }

  SetTextForeground(aColour: wxColour): void {
    this.m_textForeground = aColour;
  }

  private applyFont(): TextMetrics {
    const { size, family, bold } = this.m_font;

    this.m_ctx.font = `${bold ? 'bold ' : ''}${size}px ${family}`;
    this.m_ctx.textBaseline = 'alphabetic';

    return this.m_ctx.measureText('');
  }

  private static lineHeight(aMetrics: TextMetrics): number {
    return Math.ceil(aMetrics.fontBoundingBoxAscent + aMetrics.fontBoundingBoxDescent);
  }

  GetTextExtent(aText: string): { x: number; y: number } {
    const line = this.applyFont();

    return {
      x: Math.ceil(this.m_ctx.measureText(aText).width),
      y: aText === '' ? 0 : wxClientDC.lineHeight(line),
    };
  }

  /** `DrawText( text, x, y )`: \a x, \a y the top left of the line. */
  DrawText(aText: string, x: number, y: number): void {
    const line = this.applyFont();

    this.m_ctx.fillStyle = wxColourToCss(this.m_textForeground);
    this.m_ctx.fillText(aText, x, y + line.fontBoundingBoxAscent);
  }

  /** `DrawLabel( text, rect, wxALIGN_CENTER )`: `( left + right + 1 - width ) / 2`, in integers. */
  DrawLabel(aText: string, aRect: { x: number; y: number; width: number; height: number }): void {
    const extent = this.GetTextExtent(aText);

    this.DrawText(
      aText,
      Math.trunc((2 * aRect.x + aRect.width - extent.x) / 2),
      Math.trunc((2 * aRect.y + aRect.height - extent.y) / 2),
    );
  }

  /** The pen on the context; false when it draws nothing. */
  private pen(): boolean {
    const pen = this.GetPen();
    const width = Math.max(pen.GetWidth(), 1);

    if (!pen.IsOk() || pen.GetStyle() === wxPenStyle.wxPENSTYLE_TRANSPARENT) return false;

    this.m_ctx.strokeStyle = wxColourToCss(pen.GetColour());
    this.m_ctx.lineWidth = width;
    this.m_ctx.lineCap = 'round';
    this.m_ctx.lineJoin = 'round';

    switch (pen.GetStyle()) {
      case wxPenStyle.wxPENSTYLE_DOT:
        this.m_ctx.setLineDash([width, width + 2]);
        break;
      case wxPenStyle.wxPENSTYLE_LONG_DASH:
        this.m_ctx.setLineDash([19, 9]);
        break;
      default:
        this.m_ctx.setLineDash([]);
    }

    return true;
  }

  /** Fill and stroke \a aPath, offset as the pen asks. */
  private path(aPath: (aOffset: number) => void, aFill: boolean): void {
    const ctx = this.m_ctx;
    const stroke = this.pen();

    ctx.beginPath();
    aPath(stroke && Math.max(this.GetPen().GetWidth(), 1) % 2 === 1 ? 0.5 : 0);

    if (aFill && this.GetBrush().GetStyle() === wxBrushStyle.wxBRUSHSTYLE_SOLID) {
      ctx.fillStyle = wxColourToCss(this.GetBrush().GetColour());
      ctx.fill('evenodd');
    }

    if (stroke) ctx.stroke();
  }

  private polyline(aPoints: readonly wxPoint[], aOffset: number): void {
    aPoints.forEach(({ x, y }, i) => {
      if (i === 0) this.m_ctx.moveTo(x + aOffset, y + aOffset);
      else this.m_ctx.lineTo(x + aOffset, y + aOffset);
    });
  }

  override DrawLine(x1: number, y1: number, x2: number, y2: number): void;
  override DrawLine(aStart: wxPoint, aEnd: wxPoint): void;
  override DrawLine(a: number | wxPoint, b: number | wxPoint, c?: number, d?: number): void {
    this.DrawLines(
      typeof a === 'number'
        ? [
            { x: a, y: b as number },
            { x: c!, y: d! },
          ]
        : [a, b as wxPoint],
    );
  }

  DrawLines(aPoints: readonly wxPoint[]): void {
    this.path((offset) => this.polyline(aPoints, offset), false);
  }

  DrawPoint(x: number, y: number): void {
    if (!this.pen()) return;

    this.m_ctx.fillStyle = wxColourToCss(this.GetPen().GetColour());
    this.m_ctx.fillRect(x, y, 1, 1);
  }

  DrawRectangle(x: number, y: number, aWidth: number, aHeight: number): void {
    if (aWidth === 0 || aHeight === 0) return;

    this.path((offset) => {
      const less = offset ? 1 : 0;
      this.m_ctx.rect(x + offset, y + offset, aWidth - less, aHeight - less);
    }, true);
  }

  override DrawPolygon(aPoints: readonly wxPoint[]): void {
    this.path((offset) => {
      this.polyline(aPoints, offset);
      this.m_ctx.closePath();
    }, true);
  }

  SetClippingRegion(x: number, y: number, aWidth: number, aHeight: number): void {
    this.m_ctx.save();
    this.m_ctx.beginPath();
    this.m_ctx.rect(x, y, aWidth, aHeight);
    this.m_ctx.clip();
  }

  DestroyClippingRegion(): void {
    this.m_ctx.restore();
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `pcbnew/generators/pcb_tuning_pattern.h` / `.cpp`: `PCB_TUNING_PATTERN`,
 * the one `PCB_GENERATOR` KiCad ships — a length-tuning meander on a
 * track (single, differential pair, or pair skew), stored in the file as
 * a `(generated (type "tuning_pattern") …)` with its baseline and settings.
 *
 * The item half: construction, the properties the file carries
 * (`GetProperties` / `SetProperties`), the outline, the transforms, hit
 * testing, the accessors. The tool half - `CreateNew`, `EditStart` / `Update` /
 * `EditFinish` / `EditCancel` / `Remove`, the edit points - drives
 * GENERATOR_TOOL's router. `DRAWING_TOOL::PlaceTuningPattern`, which upstream
 * defines in this file, is in drawing_tool.ts. `m_settings` is the router's
 * `MeanderSettings` (pns_meander.ts), which is `PNS::MEANDER_SETTINGS`.
 */

import { EDA_ITEM, type EDA_DRAW_FRAME_LIKE } from '@ziroeda/common/eda_item.js';
import { IN_EDIT, IS_NEW } from '@ziroeda/common/eda_item_flags.js';
import { type EdaUnits, messageTextFromValue, pcbIUScale } from '@ziroeda/common/eda_units.js';
import { GAL_LAYER_ID, PCB_LAYER_ID, F_Cu } from '@ziroeda/common/layer_id.js';
import { LSET } from '@ziroeda/common/lset.js';
import { COORD_TYPES_T } from '@ziroeda/common/origin_transforms.js';
import {
  ENUM_MAP,
  type INSPECTABLE_ITEM,
  NO_SETTER,
  PG_CHOICES,
  PROPERTY,
  PROPERTY_DISPLAY,
  PROPERTY_ENUM,
  TYPE_BOOL,
  TYPE_CAST,
  TYPE_COLOR4D,
  TYPE_DOUBLE,
  TYPE_INT,
  TYPE_OPT_INT,
  TYPE_STRING,
} from '@ziroeda/common/properties/property.js';
import { PROPERTY_MANAGER, REGISTER_TYPE } from '@ziroeda/common/properties/property_mgr.js';

import type { STRING_ANY_MAP } from '@ziroeda/common/string_any_map.js';
import { unescapeString } from '@ziroeda/common/string_utils.js';
import type { UNITS_PROVIDER } from '@ziroeda/common/units_provider.js';
import { MSG_PANEL_ITEM } from '@ziroeda/common/widgets/msgpanel.js';
import type { FLIP_DIRECTION } from '@ziroeda/core/mirror.js';
import { KICAD_T } from '@ziroeda/core/typeinfo.js';
import { ARC_LOW_DEF } from '@ziroeda/kimath/src/base_units.js';
import type { EDA_ANGLE } from '@ziroeda/kimath/src/geometry/eda_angle.js';
import { KIGEOM_ShapeHitTest } from '@ziroeda/kimath/src/geometry/geometry_utils.js';
import { SHAPE_LINE_CHAIN } from '@ziroeda/kimath/src/geometry/shape_line_chain.js';
import { CornerStrategy, SHAPE_POLY_SET } from '@ziroeda/kimath/src/geometry/shape_poly_set.js';
import { BOX2I } from '@ziroeda/kimath/src/math/box2.js';
import { KiROUND } from '@ziroeda/kimath/src/math/util.js';
import {
  ECOORD_MAX,
  EuclideanNorm,
  Perpendicular,
  ResizeI,
  SquaredEuclideanNorm,
  type VECTOR2I,
  add,
  divideI,
  sub,
} from '@ziroeda/kimath/src/math/vector2.js';
import { SEG } from '@ziroeda/kimath/src/geometry/seg.js';
import { SHAPE_ARC } from '@ziroeda/kimath/src/geometry/shape_arc.js';
import type { MINOPTMAX } from '@ziroeda/core/minoptmax.js';
import { EDIT_POINT, type EDIT_POINTS } from '@ziroeda/common/tool/edit_points.js';
import { GRID_CONSTRAINT_TYPE } from '@ziroeda/common/tool/edit_constraints.js';
import { EVENTS } from '@ziroeda/common/tool/actions.js';
import { DRAW_CONTEXT } from '@ziroeda/common/preview_items/draw_context.js';
import { GetConstantGlyphHeight } from '@ziroeda/common/preview_items/preview_utils.js';
import {
  type Color4d,
  fromHSL,
  parseColor4d,
  toHSL,
  withAlpha,
} from '@ziroeda/common/gal/color4d.js';
import { FONT } from '@ziroeda/common/font/font.js';
import { METRICS } from '@ziroeda/common/font/font_metrics.js';
import { GR_TEXT_H_ALIGN_T, TEXT_ATTRIBUTES } from '@ziroeda/common/font/text_attributes.js';
import type { VIEW } from '@ziroeda/common/view/view.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { RotatePoint } from '@ziroeda/kimath/src/trigo.js';
import type { BOARD } from '../board.js';
import type { BOARD_CONNECTED_ITEM } from '../board_connected_item.js';
import { BOARD_ITEM } from '../board_item.js';
import { GENERATORS_MGR } from '../generators_mgr.js';
import type { NETCLASS } from '@ziroeda/common/netclass.js';
import type { NETINFO_ITEM } from '../netinfo.js';
import type { BOARD_COMMIT } from '../board_commit.js';
import { DRC_CONSTRAINT, DRC_CONSTRAINT_OPTIONS, DRC_CONSTRAINT_T } from '../drc/drc_rule.js';
import type { MinOptMax } from '../drc/drc_rule_view.js';
import type { PCB_BASE_EDIT_FRAME } from '../pcb_base_edit_frame.js';
import type { GENERATOR_TOOL } from '../tools/generator_tool.js';
import { PCB_GENERATOR } from '../pcb_generator.js';
import { PCB_GROUP } from '../pcb_group.js';
import { PCB_ARC, PCB_TRACK } from '../pcb_track.js';
import { type PnsItem, PnsKind, type PnsLinkedItem } from '../router/pns_item.js';
import type { PnsArc } from '../router/pns_arc.js';
import type { PNS_KICAD_IFACE } from '../router/pns_kicad_iface.js';
import { PnsLine, PnsLineChain } from '../router/pns_line.js';
import { ObstacleSet, PnsConstraintType } from '../router/pns_node.js';
import { PnsSegment } from '../router/pns_segment.js';
import { PnsSolid } from '../router/pns_solid.js';
import { PnsDpMeanderPlacer } from '../router/pns_dp_meander_placer.js';
import {
  PNS_COLLISION,
  PNS_HOVER_ITEM,
  ROUTER_PREVIEW_ITEM,
} from '../router/router_preview_item.js';
import {
  MEANDER_DELAY_UNCONSTRAINED,
  MEANDER_LENGTH_UNCONSTRAINED,
  type MeanderSettings,
  MeanderSide,
  MeanderStyle,
  copyMeanderSettings,
  defaultMeanderSettings,
  minOptMaxMax,
  minOptMaxMin,
  minOptMaxOpt,
  setTargetLength,
  setTargetLengthDelay,
  setTargetLengthDelayFromConstraint,
  setTargetLengthFromConstraint,
  setTargetSkew,
  setTargetSkewDelay,
  setTargetSkewDelayFromConstraint,
  setTargetSkewFromConstraint,
} from '../router/pns_meander.js';
import { PnsMeanderPlacerBase, PnsTuningStatus } from '../router/pns_meander_placer_base.js';
import { type PnsRouter, PnsRouterMode } from '../router/pns_router.js';
import { _ } from '@ziroeda/wx/translation.js';
import { _HKI } from '@ziroeda/include/i18n_utility.js';

export enum LENGTH_TUNING_MODE {
  SINGLE = 0,
  DIFF_PAIR,
  DIFF_PAIR_SKEW,
}

export const { SINGLE, DIFF_PAIR, DIFF_PAIR_SKEW } = LENGTH_TUNING_MODE;

function tuningFromString(aStr: string): LENGTH_TUNING_MODE {
  if (aStr === 'single') return LENGTH_TUNING_MODE.SINGLE;
  if (aStr === 'diff_pair') return LENGTH_TUNING_MODE.DIFF_PAIR;
  if (aStr === 'diff_pair_skew') return LENGTH_TUNING_MODE.DIFF_PAIR_SKEW;

  // wxFAIL_MSG( "Unknown length tuning token" )
  return LENGTH_TUNING_MODE.SINGLE;
}

function tuningToString(aTuning: LENGTH_TUNING_MODE): string {
  switch (aTuning) {
    case LENGTH_TUNING_MODE.SINGLE:
      return 'single';
    case LENGTH_TUNING_MODE.DIFF_PAIR:
      return 'diff_pair';
    case LENGTH_TUNING_MODE.DIFF_PAIR_SKEW:
      return 'diff_pair_skew';
    default:
      return '';
  }
}

function sideFromString(aStr: string): MeanderSide {
  if (aStr === 'default') return MeanderSide.MEANDER_SIDE_DEFAULT;
  if (aStr === 'left') return MeanderSide.MEANDER_SIDE_LEFT;
  if (aStr === 'right') return MeanderSide.MEANDER_SIDE_RIGHT;

  // wxFAIL_MSG( "Unknown length-tuning side token" )
  return MeanderSide.MEANDER_SIDE_DEFAULT;
}

function statusToString(aStatus: PnsTuningStatus): string {
  switch (aStatus) {
    case PnsTuningStatus.TOO_LONG:
      return 'too_long';
    case PnsTuningStatus.TOO_SHORT:
      return 'too_short';
    case PnsTuningStatus.TUNED:
      return 'tuned';
    default:
      return '';
  }
}

function statusFromString(aStr: string): PnsTuningStatus {
  if (aStr === 'too_long') return PnsTuningStatus.TOO_LONG;
  if (aStr === 'too_short') return PnsTuningStatus.TOO_SHORT;
  if (aStr === 'tuned') return PnsTuningStatus.TUNED;

  // wxFAIL_MSG( "Unknown tuning status token" )
  return PnsTuningStatus.TUNED;
}

function sideToString(aValue: MeanderSide): string {
  switch (aValue) {
    case MeanderSide.MEANDER_SIDE_DEFAULT:
      return 'default';
    case MeanderSide.MEANDER_SIDE_LEFT:
      return 'left';
    case MeanderSide.MEANDER_SIDE_RIGHT:
      return 'right';
    default:
      return '';
  }
}

const DEG2RAD = (deg: number): number => (deg * Math.PI) / 180.0;

/** `static fromPNSMode( PNS::ROUTER_MODE )`. */
export function fromPNSMode(aRouterMode: PnsRouterMode): LENGTH_TUNING_MODE {
  switch (aRouterMode) {
    case PnsRouterMode.PNS_MODE_TUNE_DIFF_PAIR:
      return LENGTH_TUNING_MODE.DIFF_PAIR;
    case PnsRouterMode.PNS_MODE_TUNE_DIFF_PAIR_SKEW:
      return LENGTH_TUNING_MODE.DIFF_PAIR_SKEW;
    default:
      return LENGTH_TUNING_MODE.SINGLE;
  }
}

/** `MINOPTMAX<int>` as the router's settings hold it. */
export function minOptMaxOf(aValue: MINOPTMAX): MinOptMax {
  const out: MinOptMax = {};

  if (aValue.HasMin()) out.min = aValue.Min();
  if (aValue.HasOpt()) out.opt = aValue.Opt();
  if (aValue.HasMax()) out.max = aValue.Max();

  return out;
}

const isTimeDomain = (aConstraint: DRC_CONSTRAINT): boolean =>
  aConstraint.GetOption(DRC_CONSTRAINT_OPTIONS.TIME_DOMAIN);

/** The two targets a length constraint sets, one from its value and one from `MINOPTMAX<int>()`. */
function setLengthTargets(
  aSettings: MeanderSettings,
  aValue: MinOptMax,
  aIsTimeDomain: boolean,
): void {
  setTargetLengthDelayFromConstraint(aSettings, aIsTimeDomain ? aValue : {});
  setTargetLengthFromConstraint(aSettings, aIsTimeDomain ? {} : aValue);
  aSettings.isTimeDomain = aIsTimeDomain;
}

/** `wxSYS_COLOUR_BTNFACE` / `BTNTEXT`, as ROUTER_STATUS_VIEW_ITEM cites them. */
const BTNFACE: Color4d = parseColor4d('#373737');
const BTNTEXT: Color4d = parseColor4d('#f7f7f7');

/** `TUNING_STATUS_VIEW_ITEM`: the length read-out beside the cursor while tuning. */
export class TUNING_STATUS_VIEW_ITEM extends EDA_ITEM {
  protected m_frame: PCB_BASE_EDIT_FRAME;
  protected m_pos: VECTOR2I = { x: 0, y: 0 };
  protected m_min = 0.0;
  protected m_max = 0.0;
  protected m_current = 0.0;
  protected m_currentLabel = '';
  protected m_currentText = '';
  protected m_minText = '';
  protected m_maxText = '';
  protected m_isTimeDomain = false;

  constructor(aFrame: PCB_BASE_EDIT_FRAME) {
    // `EDA_ITEM( NOT_USED )`: never added to anything, just a preview
    super(KICAD_T.NOT_USED);
    this.m_frame = aFrame;
  }

  override GetClass(): string {
    return 'TUNING_STATUS';
  }

  override GetPosition(): VECTOR2I {
    return this.m_pos;
  }

  override SetPosition(aPos: VECTOR2I): void {
    this.m_pos = aPos;
  }

  private text(aValue: number, aAddUnitLabel: boolean): string {
    return this.m_frame
      .GetUnitsProvider()
      .MessageTextFromValue(aValue, aAddUnitLabel, this.m_isTimeDomain ? 'time' : 'distance');
  }

  SetMinMax(aMin: number, aMax: number): void {
    this.m_min = aMin;
    this.m_minText = this.text(aMin, false);
    this.m_max = aMax;
    this.m_maxText = this.text(aMax, false);
  }

  ClearMinMax(): void {
    this.m_min = 0.0;
    this.m_minText = '---';
    this.m_max = Number.MAX_VALUE;
    this.m_maxText = '---';
  }

  SetCurrent(aCurrent: number, aLabel: string): void {
    this.m_current = aCurrent;
    this.m_currentText = this.text(aCurrent, true);
    this.m_currentLabel = aLabel;
  }

  SetIsTimeDomain(aIsTimeDomain: boolean): void {
    this.m_isTimeDomain = aIsTimeDomain;
  }

  override ViewBBox(): BOX2I {
    // this is an edit-time artefact; no reason to try and be smart with the bounding box
    // (besides, we can't tell the text extents without a view to know what the scale is)
    const tmp = new BOX2I({ x: 0, y: 0 }, { x: 0, y: 0 });
    tmp.SetMaximum();
    return tmp;
  }

  override ViewGetLayers(): number[] {
    return [GAL_LAYER_ID.LAYER_UI_START, GAL_LAYER_ID.LAYER_UI_START + 1];
  }

  override ViewDraw(aLayer: number, aView: VIEW): void {
    const gal = aView.GetGAL()!;
    const drawingDropShadows = aLayer === GAL_LAYER_ID.LAYER_UI_START;

    gal.Save();
    gal.Scale({ x: 1, y: 1 });

    const headerDims = GetConstantGlyphHeight(gal, -2);
    const textDims = GetConstantGlyphHeight(gal, -1);
    const font = FONT.GetFont();
    const fontMetrics = METRICS.Default();
    const textAttrs = new TEXT_ATTRIBUTES();

    const glyphWidth = textDims.GlyphSize.x;
    const margin = { x: KiROUND(glyphWidth * 0.4), y: glyphWidth };
    const size = {
      x: glyphWidth * 25 + margin.x * 2,
      y: headerDims.GlyphSize.y + textDims.GlyphSize.y,
    };
    const offset = { x: margin.x * 2, y: -(size.y + margin.y * 2) };
    const origin = add(this.GetPosition(), offset);

    if (drawingDropShadows) {
      gal.SetIsFill(true);
      gal.SetIsStroke(true);
      gal.SetLineWidth(gal.GetScreenWorldMatrix().GetScale().x * 2);
      gal.SetStrokeColor(BTNTEXT);
      gal.SetFillColor(withAlpha(BTNFACE, 0.9));

      gal.DrawRectangle(sub(origin, margin), add(add(origin, size), margin));
      gal.Restore();
      return;
    }

    // Choose colors with reasonable contrasting with the background
    const { lightness } = toHSL(BTNFACE);
    const red = fromHSL(0.0, 1.0, lightness < 0.5 ? 0.7 : 0.3);
    const green = fromHSL(120.0, 1.0, lightness < 0.5 ? 0.8 : 0.2);

    gal.SetIsFill(false);
    gal.SetIsStroke(true);
    gal.SetStrokeColor(BTNTEXT);
    textAttrs.m_Halign = GR_TEXT_H_ALIGN_T.GR_TEXT_H_ALIGN_LEFT;

    // Prevent text flipping when view is flipped
    if (gal.IsFlippedX()) {
      textAttrs.m_Mirrored = true;
      textAttrs.m_Halign = GR_TEXT_H_ALIGN_T.GR_TEXT_H_ALIGN_RIGHT;
    }

    const draw = (aText: string, aPos: VECTOR2I): void =>
      font.Draw(gal, aText, { ...aPos }, { x: 0, y: 0 }, textAttrs, fontMetrics);

    textAttrs.m_Size = headerDims.GlyphSize;
    textAttrs.m_StrokeWidth = headerDims.StrokeWidth;

    const textPos = { ...origin };
    draw(this.m_currentLabel, textPos);

    textPos.x += glyphWidth * 11 + margin.x;
    draw(_('min'), textPos);

    textPos.x += glyphWidth * 7 + margin.x;
    draw(_('max'), textPos);

    textAttrs.m_Size = textDims.GlyphSize;
    textAttrs.m_StrokeWidth = textDims.StrokeWidth;

    textPos.x = origin.x;
    textPos.y = origin.y + KiROUND(headerDims.LinePitch * 1.3);
    gal.SetStrokeColor(this.m_current < this.m_min || this.m_current > this.m_max ? red : green);
    draw(this.m_currentText, textPos);

    textPos.x += glyphWidth * 11 + margin.x;
    gal.SetStrokeColor(this.m_current < this.m_min ? red : green);
    draw(this.m_minText, textPos);

    textPos.x += glyphWidth * 7 + margin.x;
    gal.SetStrokeColor(this.m_current > this.m_max ? red : green);
    draw(this.m_maxText, textPos);

    gal.Restore();
  }
}

/** `static snapToNearestTrack( aP, aBoard, aNet, &aNearestTrack )`. */
function snapToNearestTrack(
  aP: VECTOR2I,
  aBoard: BOARD,
  aNet: NETINFO_ITEM | null,
): { point: VECTOR2I; track: PCB_TRACK | null } {
  let minDist_sq = ECOORD_MAX;
  let closestPt = aP;
  let nearestTrack: PCB_TRACK | null = null;

  for (const track of aBoard.Tracks()) {
    if (aNet && track.GetNet() !== aNet) continue;

    const nearest =
      track instanceof PCB_ARC
        ? new SHAPE_ARC(
            track.GetStart(),
            track.GetMid(),
            track.GetEnd(),
            track.GetWidth(),
          ).NearestPoint(aP)
        : new SEG(track.GetStart(), track.GetEnd()).NearestPoint(aP);

    const dist_sq = SquaredEuclideanNorm(sub(nearest, aP));

    if (dist_sq < minDist_sq) {
      minDist_sq = dist_sq;
      closestPt = nearest;
      nearestTrack = track;
    }
  }

  return { point: { ...closestPt }, track: nearestTrack };
}

/**
 * `static pickSegment( aRouter, aWhere, aLayer, aPointOut, aBaseline )`.
 * Upstream's candidate slot 0 is never filled, so only slot 1 is here.
 */
function pickSegment(
  aRouter: PnsRouter,
  aWhere: VECTOR2I,
  aLayer: number,
  aBaseline: SHAPE_LINE_CHAIN | null = null,
): { item: PnsLinkedItem; point: VECTOR2I } | null {
  const sizes = aRouter.sizes();
  const maxSlopRadius = sizes.clearance + Math.trunc(sizes.trackWidth / 2);

  let best: { item: PnsLinkedItem; point: VECTOR2I } | null = null;
  let dist = ECOORD_MAX;
  let distBaseline = ECOORD_MAX;

  for (const slopRadius of [0, maxSlopRadius]) {
    for (const item of aRouter.queryHoverItems(aWhere, slopRadius).items()) {
      if (!item.ofKind(PnsKind.SEGMENT_T | PnsKind.ARC_T)) continue;

      if (!item.isRoutable()) continue;

      if (!item.layers().overlaps(aLayer)) continue;

      let nearest: VECTOR2I;
      let target: VECTOR2I;

      if (item.ofKind(PnsKind.ARC_T)) {
        const a = (item as PnsArc).cArc();
        const arc = new SHAPE_ARC(a.p0, a.arcMid, a.p1, a.width);

        nearest = arc.NearestPoint(aWhere);
        target = arc.GetArcMid();
      } else {
        const s = (item as PnsSegment).seg();

        nearest = new SEG(s.a, s.b).NearestPoint(aWhere);
        target = new BOX2I(s.a, sub(s.b, s.a)).Centre();
      }

      const d = SquaredEuclideanNorm(sub(nearest, aWhere));

      if (d > dist) continue;

      if (aBaseline && aBaseline.PointCount() > 0) {
        const dcBaseline =
          aBaseline.SegmentCount() > 0
            ? aBaseline.SquaredDistance(target)
            : SquaredEuclideanNorm(sub(aBaseline.CPoint(0), target));

        if (dcBaseline > distBaseline) continue;

        distBaseline = dcBaseline;
      }

      best = { item: item as PnsLinkedItem, point: nearest };
      dist = d;
    }
  }

  return best;
}

/** `static getPNSLine( aStart, aEnd, router, layer, aStartOut, aEndOut )`. */
function getPNSLine(
  aStart: VECTOR2I,
  aEnd: VECTOR2I,
  aRouter: PnsRouter,
  aLayer: number,
): { line: PnsLine; start: VECTOR2I; end: VECTOR2I } | null {
  const world = aRouter.world();
  const startItem = pickSegment(aRouter, aStart, aLayer);
  const endItem = pickSegment(aRouter, aEnd, aLayer);

  // An unset out-parameter upstream is VECTOR2I()
  const start = startItem?.point ?? { x: 0, y: 0 };
  const end = endItem?.point ?? { x: 0, y: 0 };

  for (const testItem of [startItem, endItem]) {
    if (!testItem) continue;

    const line = world.assembleLine(testItem.item, null, false, false);
    const oldChain = line.cLine().toShapeLineChain();

    if (oldChain.PointOnEdge(start, 1) && oldChain.PointOnEdge(end, 1)) return { line, start, end };
  }

  return null;
}

/** `aChain.Split( aStart, aEnd, pre, mid, post )`. */
function splitChain(
  aChain: SHAPE_LINE_CHAIN,
  aStart: VECTOR2I,
  aEnd: VECTOR2I,
): [SHAPE_LINE_CHAIN, SHAPE_LINE_CHAIN, SHAPE_LINE_CHAIN] {
  const pre = new SHAPE_LINE_CHAIN();
  const mid = new SHAPE_LINE_CHAIN();
  const post = new SHAPE_LINE_CHAIN();

  aChain.Split(aStart, aEnd, pre, mid, post);

  return [pre, mid, post];
}

/** `PNS::LINE( aBase, aChain )`. */
function lineWithChain(aBase: PnsLine, aChain: SHAPE_LINE_CHAIN): PnsLine {
  const chain = new PnsLineChain();
  chain.assignShapeLineChain(aChain);
  return PnsLine.fromBase(aBase, chain);
}

const MODE_STATUS_TEXT = (aStatus: PnsTuningStatus): string => {
  switch (aStatus) {
    case PnsTuningStatus.TOO_LONG:
      return _('too long');
    case PnsTuningStatus.TOO_SHORT:
      return _('too short');
    case PnsTuningStatus.TUNED:
      return _('tuned');
    default:
      return _('unknown');
  }
};

export class PCB_TUNING_PATTERN extends PCB_GENERATOR {
  static readonly GENERATOR_TYPE = 'tuning_pattern';
  static readonly DISPLAY_NAME = _HKI('Tuning Pattern');

  protected m_end: VECTOR2I;

  protected m_settings: MeanderSettings;

  protected m_baseLine: SHAPE_LINE_CHAIN | null = null;
  protected m_baseLineCoupled: SHAPE_LINE_CHAIN | null = null;

  protected m_trackWidth: number;
  protected m_diffPairGap: number;

  protected m_tuningMode: LENGTH_TUNING_MODE;

  protected m_lastNetName = '';
  protected m_tuningInfo = '';
  protected m_tuningLength: number;

  protected m_tuningStatus: PnsTuningStatus;

  protected m_updateSideFromEnd: boolean;

  constructor(
    aParent: BOARD_ITEM | null = null,
    aLayer: PCB_LAYER_ID = F_Cu,
    aMode: LENGTH_TUNING_MODE = LENGTH_TUNING_MODE.SINGLE,
  ) {
    super(aParent, aLayer);
    this.m_trackWidth = 0;
    this.m_diffPairGap = 0;
    this.m_tuningMode = aMode;
    this.m_tuningLength = 0;
    this.m_tuningStatus = PnsTuningStatus.TUNED;
    this.m_updateSideFromEnd = false;
    this.m_settings = defaultMeanderSettings();

    this.m_generatorType = PCB_TUNING_PATTERN.GENERATOR_TYPE;
    this.m_name = PCB_TUNING_PATTERN.DISPLAY_NAME;
    this.m_end = { x: pcbIUScale.mmToIU(10), y: 0 };
    this.m_settings.initialSide = MeanderSide.MEANDER_SIDE_LEFT;
  }

  /** `PCB_TUNING_PATTERN( const PCB_TUNING_PATTERN& )`, the compiler-generated copy. */
  static override copyOf(aOther: PCB_TUNING_PATTERN): PCB_TUNING_PATTERN {
    const copy = new PCB_TUNING_PATTERN(aOther.GetParent() as BOARD_ITEM | null);
    copy.assignTuningPattern(aOther);
    (copy as { m_Uuid: unknown }).m_Uuid = aOther.m_Uuid;
    return copy;
  }

  /** The compiler-generated `operator=` for this level. */
  assignTuningPattern(aOther: PCB_TUNING_PATTERN): this {
    this.assignGenerator(aOther);
    this.m_end = { ...aOther.m_end };
    this.m_settings = copyMeanderSettings(aOther.m_settings);
    this.m_baseLine = aOther.m_baseLine ? new SHAPE_LINE_CHAIN(aOther.m_baseLine) : null;
    this.m_baseLineCoupled = aOther.m_baseLineCoupled
      ? new SHAPE_LINE_CHAIN(aOther.m_baseLineCoupled)
      : null;
    this.m_trackWidth = aOther.m_trackWidth;
    this.m_diffPairGap = aOther.m_diffPairGap;
    this.m_tuningMode = aOther.m_tuningMode;
    this.m_lastNetName = aOther.m_lastNetName;
    this.m_tuningInfo = aOther.m_tuningInfo;
    this.m_tuningLength = aOther.m_tuningLength;
    this.m_tuningStatus = aOther.m_tuningStatus;
    this.m_updateSideFromEnd = aOther.m_updateSideFromEnd;
    return this;
  }

  override GetGeneratorType(): string {
    return 'tuning_pattern';
  }

  override GetItemDescription(_aUnitsProvider: UNITS_PROVIDER | null, _aFull: boolean): string {
    return _('Tuning Pattern');
  }

  override GetFriendlyName(): string {
    return _('Tuning Pattern');
  }

  override GetPluralName(): string {
    return _('Tuning Patterns');
  }

  override GetCommitMessage(): string {
    return _('Edit Tuning Pattern');
  }

  override GetMenuImage(): string {
    switch (this.m_tuningMode) {
      case SINGLE:
        return 'ps_tune_length';
      case DIFF_PAIR:
        return 'ps_diff_pair_tune_length';
      case DIFF_PAIR_SKEW:
        return 'ps_diff_pair_tune_phase';
    }

    return _('unknown');
  }

  static CreateNew(
    _aTool: GENERATOR_TOOL,
    _aFrame: PCB_BASE_EDIT_FRAME,
    aStartItem: BOARD_CONNECTED_ITEM,
    aMode: LENGTH_TUNING_MODE,
  ): PCB_TUNING_PATTERN {
    const board = aStartItem.GetBoard()!;
    const bds = board.GetDesignSettings();
    const layer = aStartItem.GetLayer();
    const netclass = aStartItem.GetEffectiveNetClass();

    const pattern = new PCB_TUNING_PATTERN(board as unknown as BOARD_ITEM, layer, aMode);
    const settings = copyMeanderSettings(
      aMode === SINGLE
        ? bds.m_SingleTrackMeanderSettings
        : aMode === DIFF_PAIR
          ? bds.m_DiffPairMeanderSettings
          : bds.m_SkewMeanderSettings,
    );

    pattern.m_settings = settings;

    if (aMode === SINGLE || aMode === DIFF_PAIR) {
      const constraint = bds.m_DRCEngine!.EvalRules(
        DRC_CONSTRAINT_T.LENGTH_CONSTRAINT,
        aStartItem,
        null,
        layer,
      );

      if (!constraint.IsNull())
        setLengthTargets(settings, minOptMaxOf(constraint.GetValue()), isTimeDomain(constraint));
      else if (netclass.HasTuningProfile()) {
        // Check if the tuning profile has time domain tuning enabled
        if (PCB_TUNING_PATTERN.timeDomainTuningEnabled(board, netclass))
          settings.isTimeDomain = true;
      }
    } else {
      const constraint = bds.m_DRCEngine!.EvalRules(
        DRC_CONSTRAINT_T.SKEW_CONSTRAINT,
        aStartItem,
        null,
        layer,
      );

      if (!constraint.IsNull()) {
        const value = minOptMaxOf(constraint.GetValue());

        // Both arms as upstream writes them: the delay goes into the length delay
        // target, and either one sets the time domain. EditStart settles both.
        if (isTimeDomain(constraint)) {
          setTargetSkewFromConstraint(settings, {});
          setTargetLengthDelayFromConstraint(settings, value);
        } else {
          setTargetSkewFromConstraint(settings, value);
          setTargetSkewDelayFromConstraint(settings, {});
        }

        settings.isTimeDomain = true;
      }
    }

    pattern.SetFlags(IS_NEW);
    settings.netClass = netclass;

    return pattern;
  }

  /** `TUNING_PROFILE::m_EnableTimeDomainTuning` of the net class's profile. */
  private static timeDomainTuningEnabled(aBoard: BOARD, aNetClass: NETCLASS): boolean {
    return aBoard.GetTuningProfiles().GetTuningProfile(aNetClass.GetTuningProfile())
      .m_EnableTimeDomainTuning;
  }

  /** The net's other half's offset from ours, halved: the pair's centreline. */
  private centerlineOffsets(): [VECTOR2I, VECTOR2I] {
    const coupled = this.m_baseLineCoupled;

    if (this.m_tuningMode === DIFF_PAIR && coupled && coupled.SegmentCount() > 0) {
      return [
        divideI(sub(coupled.CPoint(0), this.m_origin), 2),
        divideI(sub(coupled.CLastPoint(), this.m_end), 2),
      ];
    }

    return [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
    ];
  }

  EditStart(aTool: GENERATOR_TOOL, aBoard: BOARD, aCommit: BOARD_COMMIT | null): void {
    if (aCommit) {
      if (this.IsNew()) aCommit.Add(this);
      else aCommit.Modify(this);
    }

    this.SetFlags(IN_EDIT);

    const router = aTool.Router()!;
    const layer = aTool.GetInterface()!.GetPNSLayerFromBoardLayer(this.GetLayer());

    aTool.ClearRouterChanges();
    aTool.SyncRouterWorld(aCommit === null);

    const resolver = router.getRuleResolver()!;

    if (!this.baselineValid()) this.initBaseLines(router, layer, aBoard);

    if (this.m_updateSideFromEnd) {
      let centerlineOffsetEnd: VECTOR2I = { x: 0, y: 0 };

      if (
        this.m_tuningMode === DIFF_PAIR &&
        this.m_baseLineCoupled &&
        this.m_baseLineCoupled.SegmentCount() > 0
      ) {
        centerlineOffsetEnd = divideI(
          sub(this.m_baseLineCoupled.CLastPoint(), this.m_baseLine!.CLastPoint()),
          2,
        );
      }

      const last =
        this.m_baseLine && this.m_baseLine.SegmentCount() > 0
          ? this.m_baseLine.CSegment(-1)
          : new SEG(this.m_origin, this.m_end);
      const baseEnd = new SEG(add(last.A, centerlineOffsetEnd), add(last.B, centerlineOffsetEnd));

      if (baseEnd.A.x !== baseEnd.B.x || baseEnd.A.y !== baseEnd.B.y) {
        this.m_settings.initialSide =
          baseEnd.Side(this.m_end) < 0
            ? MeanderSide.MEANDER_SIDE_LEFT
            : MeanderSide.MEANDER_SIDE_RIGHT;
      }

      this.m_updateSideFromEnd = false;
    }

    const snapped = snapToNearestTrack(this.m_origin, aBoard, null);
    const track = snapped.track;
    this.m_origin = snapped.point;

    if (!track) return;

    const netclass = track.GetEffectiveNetClass();
    this.m_settings.netClass = netclass;

    if (this.m_settings.overrideCustomRules) return;

    const net = track.GetNet();
    const dummy = (aTrack: PCB_TRACK | null, aNet: NETINFO_ITEM | null): PnsSegment => {
      const item = new PnsSegment();
      item.setParent(aTrack as unknown as Parameters<PnsItem['setParent']>[0]);
      item.setNet(aNet);
      return item;
    };
    const modified = (): void => aTool.GetManager()!.PostEvent(EVENTS.SelectedItemsModified);

    let coupledItem: PnsSegment | null = null;

    if (this.m_tuningMode !== SINGLE) {
      const coupledNet = aBoard.DpCoupledNet(net);

      coupledItem = dummy(
        coupledNet ? snapToNearestTrack(this.m_origin, aBoard, coupledNet).track : null,
        coupledNet,
      );
    }

    if (this.m_tuningMode === DIFF_PAIR_SKEW) {
      const constraint = resolver.queryConstraint(
        PnsConstraintType.CT_DIFF_PAIR_SKEW,
        dummy(track, net),
        coupledItem,
        layer,
      );

      if (constraint) {
        setTargetSkewDelayFromConstraint(
          this.m_settings,
          constraint.isTimeDomain ? constraint.value : {},
        );
        setTargetSkewFromConstraint(
          this.m_settings,
          constraint.isTimeDomain ? {} : constraint.value,
        );
        this.m_settings.isTimeDomain = constraint.isTimeDomain;
        modified();
      }
    } else {
      const constraint = resolver.queryConstraint(
        PnsConstraintType.CT_LENGTH,
        dummy(track, net),
        coupledItem,
        layer,
      );

      if (constraint) {
        setLengthTargets(this.m_settings, constraint.value, constraint.isTimeDomain);
        modified();
      } else if (netclass.HasTuningProfile()) {
        this.m_settings.isTimeDomain = PCB_TUNING_PATTERN.timeDomainTuningEnabled(aBoard, netclass);
        modified();
      }
    }
  }

  protected baselineValid(): boolean {
    const valid = (aChain: SHAPE_LINE_CHAIN | null): boolean =>
      aChain !== null && aChain.PointCount() > 1;

    if (this.m_tuningMode === DIFF_PAIR || this.m_tuningMode === DIFF_PAIR_SKEW)
      return valid(this.m_baseLine) && valid(this.m_baseLineCoupled);

    return valid(this.m_baseLine);
  }

  /** `initBaseLine`: the stretch of the net's line between the two points, or null. */
  protected initBaseLine(
    aRouter: PnsRouter,
    aPNSLayer: number,
    aBoard: BOARD,
    aStart: VECTOR2I,
    aEnd: VECTOR2I,
    aNet: NETINFO_ITEM | null,
  ): { start: VECTOR2I; end: VECTOR2I; baseLine: SHAPE_LINE_CHAIN | null } {
    const start = snapToNearestTrack(aStart, aBoard, aNet).point;
    const end = snapToNearestTrack(aEnd, aBoard, aNet).point;

    const startItem = pickSegment(aRouter, start, aPNSLayer);
    const endItem = pickSegment(aRouter, end, aPNSLayer);

    if (!startItem || !endItem) return { start, end, baseLine: null };

    const line = aRouter.world().assembleLine(startItem.item);
    const [, mid] = splitChain(line.cLine().toShapeLineChain(), startItem.point, endItem.point);

    return { start, end, baseLine: mid };
  }

  protected initBaseLines(aRouter: PnsRouter, aPNSLayer: number, aBoard: BOARD): boolean {
    this.m_baseLineCoupled = null;

    const snapped = snapToNearestTrack(this.m_origin, aBoard, null);
    this.m_origin = snapped.point;

    if (!snapped.track) return false;

    const net = snapped.track.GetNet();
    const primary = this.initBaseLine(aRouter, aPNSLayer, aBoard, this.m_origin, this.m_end, net);

    this.m_origin = primary.start;
    this.m_end = primary.end;

    if (!primary.baseLine) return false;

    this.m_baseLine = primary.baseLine;

    // Generate both baselines even if we're skewing.  We need the coupled baseline to run the
    // DRC rules against.
    if (this.m_tuningMode === DIFF_PAIR || this.m_tuningMode === DIFF_PAIR_SKEW) {
      const coupledNet = aBoard.DpCoupledNet(net);

      if (!coupledNet) return false;

      const coupled = this.initBaseLine(
        aRouter,
        aPNSLayer,
        aBoard,
        this.m_origin,
        this.m_end,
        coupledNet,
      );

      if (!coupled.baseLine) return false;

      this.m_baseLineCoupled = coupled.baseLine;
    }

    return true;
  }

  protected removeToBaseline(
    aRouter: PnsRouter,
    aPNSLayer: number,
    aBaseLine: SHAPE_LINE_CHAIN,
  ): boolean {
    const found = getPNSLine(aBaseLine.CPoint(0), aBaseLine.CLastPoint(), aRouter, aPNSLayer);

    if (!found) return false;

    const { line: pnsLine } = found;
    const iface = aRouter.getInterface()!;
    const world = aRouter.world();
    const [pre, , post] = splitChain(pnsLine.cLine().toShapeLineChain(), found.start, found.end);

    for (const li of pnsLine.links()) iface.removeItem(li);

    world.removeLine(pnsLine);

    const straightChain = new SHAPE_LINE_CHAIN();
    straightChain.Append(pre);
    straightChain.Append(aBaseLine);
    straightChain.Append(post);
    straightChain.Simplify();

    const straightLine = lineWithChain(pnsLine, straightChain);

    world.addLine(straightLine, false);

    for (const li of straightLine.links()) iface.addItem(li);

    return true;
  }

  /** `UNLOCKER`: this pattern unlocked while `aBody` runs. */
  private unlocked<T>(aBody: () => T): T {
    const wasLocked = this.IsLocked();
    this.SetLocked(false);

    try {
      return aBody();
    } finally {
      if (wasLocked) this.SetLocked(true);
    }
  }

  Remove(aTool: GENERATOR_TOOL, _aBoard: BOARD, aCommit: BOARD_COMMIT | null): void {
    this.unlocked(() => {
      this.SetFlags(IN_EDIT);

      const router = aTool.Router()!;

      router.syncWorld();

      aCommit!.Remove(this);

      aTool.ClearRouterChanges();

      // PNS layers and PCB layers have different coding. so convert PCB layer to PNS layer
      const pnslayer = aTool.GetInterface()!.GetPNSLayerFromBoardLayer(this.GetLayer());

      if (this.baselineValid()) {
        let success = this.removeToBaseline(router, pnslayer, this.m_baseLine!);

        if (this.m_tuningMode === DIFF_PAIR)
          success = this.removeToBaseline(router, pnslayer, this.m_baseLineCoupled!) && success;

        if (!success) this.recoverBaseline(router, pnslayer);
      }

      for (const pnsChanges of aTool.GetRouterChanges()) {
        for (const item of [...pnsChanges.removedItems]) {
          item.ClearSelected();
          aCommit!.Remove(item);
        }

        for (const item of [...pnsChanges.addedItems]) aCommit!.Add(item);
      }
    });
  }

  protected recoverBaseline(aRouter: PnsRouter, aPNSLayer: number): boolean {
    const queryItem = new PnsSolid();
    const chain = this.getOutline();

    queryItem.setShape({
      kind: 'poly',
      pts: chain.CPoints().map((p) => ({ x: p.x, y: p.y })),
      r: 0,
    });
    queryItem.setLayer(aPNSLayer);

    let lineWidth = 0;

    const obstacles = new ObstacleSet();
    const branch = aRouter.world().branch();

    branch.queryColliding(queryItem, obstacles, { useClearanceEpsilon: false });

    for (const obs of obstacles.items()) {
      const item = obs.item;

      if (!item?.ofKind(PnsKind.SEGMENT_T | PnsKind.ARC_T)) continue;

      const width = (item as PnsSegment).width();

      if (lineWidth === 0 || width < lineWidth) lineWidth = width;

      if (chain.PointInside(item.anchor(0), 10) && chain.PointInside(item.anchor(1), 10))
        branch.removeItem(item);
    }

    if (lineWidth === 0) lineWidth = pcbIUScale.mmToIU(0.1); // Fallback

    if (this.baselineValid()) {
      const board = this.GetBoard()!;
      const recoverNet = board.FindNet(this.m_lastNetName);
      const recover = (aBaseLine: SHAPE_LINE_CHAIN, aNet: NETINFO_ITEM | null): void => {
        const recoverLine = new PnsLine();

        recoverLine.setLayer(aPNSLayer);
        recoverLine.setWidth(lineWidth);
        recoverLine.line().assignShapeLineChain(aBaseLine);
        recoverLine.setNet(aNet);
        branch.addLine(recoverLine, false);
      };

      recover(this.m_baseLine!, recoverNet);

      if (this.m_tuningMode === DIFF_PAIR || this.m_tuningMode === DIFF_PAIR_SKEW)
        recover(this.m_baseLineCoupled!, board.DpCoupledNet(recoverNet));
    }

    aRouter.commitRouting(branch);

    return true;
  }

  protected resetToBaseline(
    aTool: GENERATOR_TOOL,
    aPNSLayer: number,
    aBaseLine: SHAPE_LINE_CHAIN,
    aPrimary: boolean,
  ): boolean {
    const router = aTool.Router()!;
    const found = getPNSLine(aBaseLine.CPoint(0), aBaseLine.CLastPoint(), router, aPNSLayer);

    if (!found) return true;

    const { line: pnsLine } = found;
    const branch = router.world().branch();
    const straightChain = new SHAPE_LINE_CHAIN();
    const [oldPre, , oldPost] = splitChain(
      pnsLine.cLine().toShapeLineChain(),
      found.start,
      found.end,
    );

    straightChain.Append(oldPre);
    straightChain.Append(aBaseLine);
    straightChain.Append(oldPost);
    straightChain.Simplify();

    branch.removeLine(pnsLine);

    let start = straightChain.NearestPoint(this.m_origin);
    let end = straightChain.NearestPoint(this.m_end);

    if (aPrimary) {
      // Don't allow points too close
      if (EuclideanNorm(sub(end, start)) < pcbIUScale.mmToIU(0.1)) {
        start = found.start;
        end = found.end;
      }

      this.m_origin = { ...start };
      this.m_end = { ...end };
    }

    const [pre, mid, post] = splitChain(straightChain, start, end);
    const newLineChain = new SHAPE_LINE_CHAIN();

    newLineChain.Append(pre);
    newLineChain.Append(mid);
    newLineChain.Append(post);

    if (aPrimary) this.m_baseLine = mid;
    else this.m_baseLineCoupled = mid;

    const newLine = lineWithChain(pnsLine, newLineChain);

    branch.addLine(newLine, false);
    router.commitRouting(branch);

    const iface = aTool.GetInterface()!;
    const clearance = iface.getRuleResolver()!.clearance(newLine, null);

    iface.displayItem(newLine, clearance, true, PNS_COLLISION);

    return true;
  }

  Update(aTool: GENERATOR_TOOL, aBoard: BOARD, _aCommit: BOARD_COMMIT | null): boolean {
    if (!this.HasFlag(IN_EDIT)) return false;

    return this.unlocked(() => this.update(aTool, aBoard));
  }

  private update(aTool: GENERATOR_TOOL, aBoard: BOARD): boolean {
    const view = aTool.GetManager()!.GetView();
    const router = aTool.Router()!;
    const iface = aTool.GetInterface() as PNS_KICAD_IFACE;
    const pcblayer = this.GetLayer();

    iface.SetStartLayerFromPCBNew(pcblayer);

    if (router.routingInProgress()) router.stopRouting();

    // PNS layers and PCB layers have different coding. so convert PCB layer to PNS layer
    const pnslayer = iface.GetPNSLayerFromBoardLayer(pcblayer);

    if (!this.baselineValid()) {
      this.initBaseLines(router, pnslayer, aBoard);
    } else {
      this.resetToBaseline(aTool, pnslayer, this.m_baseLine!, true);

      this.m_origin = { ...this.m_baseLine!.CPoint(0) };
      this.m_end = { ...this.m_baseLine!.CLastPoint() };

      if (this.m_tuningMode === DIFF_PAIR)
        this.resetToBaseline(aTool, pnslayer, this.m_baseLineCoupled!, false);
    }

    if (view) {
      for (const pnsCommit of aTool.GetRouterChanges()) {
        for (const item of pnsCommit.removedItems) view.Hide(item, true, true);
      }
    }

    // Snap points
    if (!this.m_baseLine) return false;

    const startItem = pickSegment(router, this.m_origin, pnslayer, this.m_baseLine);
    const endItem = pickSegment(router, this.m_end, pnslayer, this.m_baseLine);

    if (!startItem || !endItem) return false;

    // The placer may drop the link's geometry; upstream reads these after Move().
    const startWidth = (startItem.item as PnsSegment).width();
    const startNet = startItem.item.net();

    router.setMode(this.GetPNSMode());

    if (!router.startRouting(startItem.point, startItem.item, pnslayer)) return false;

    const placer = router.placer() as unknown as PnsMeanderPlacerBase;

    this.m_settings.keepEndpoints = true; // Required for re-grouping
    placer.updateSettings(copyMeanderSettings(this.m_settings));

    router.move(this.m_end, null);

    if (placer instanceof PnsDpMeanderPlacer) {
      this.m_trackWidth = placer.getOriginPair().width();
      this.m_diffPairGap = placer.getOriginPair().gap();
    } else {
      this.m_trackWidth = startWidth;
      this.m_diffPairGap = router.sizes().diffPairGap;
    }

    this.m_settings = copyMeanderSettings(placer.meanderSettings());
    this.m_lastNetName = iface.getNetName(startNet);
    this.m_tuningStatus = placer.tuningStatus();
    this.m_tuningLength = placer.tuningLengthResult();

    // The tool manager's settings are the frame's; its units are the frame's units.
    const frame = aTool.GetManager()!.GetToolHolder() as unknown as PCB_BASE_EDIT_FRAME | null;
    const units: EdaUnits = this.m_settings.isTimeDomain ? 'ps' : (frame?.GetUserUnits() ?? 'mm');
    const result = messageTextFromValue(pcbIUScale, units, this.m_tuningLength);

    this.m_tuningInfo = `${result} (${MODE_STATUS_TEXT(this.m_tuningStatus)})`;

    return true;
  }

  EditFinish(aTool: GENERATOR_TOOL, aBoard: BOARD, aCommit: BOARD_COMMIT | null): void {
    if (!this.HasFlag(IN_EDIT)) return;

    this.ClearFlags(IN_EDIT);

    const view = aTool.GetManager()!.GetView();
    const router = aTool.Router()!;
    const bounds = this.getOutline();
    const epsilon = aBoard.GetDesignSettings().GetDRCEpsilon();

    aTool.GetInterface()!.eraseView();

    if (router.routingInProgress()) {
      const forceFinish = true;
      const forceCommit = false;

      router.fixRoute(this.m_end, null, forceFinish, forceCommit);
      router.stopRouting();
    }

    for (const pnsCommit of aTool.GetRouterChanges()) {
      for (const item of [...pnsCommit.removedItems]) {
        if (view) view.Hide(item, false);

        aCommit!.Remove(item);
      }

      for (const item of [...pnsCommit.addedItems]) {
        aCommit!.Add(item);

        if (item instanceof PCB_TRACK) {
          if (
            bounds.PointInside(item.GetStart(), epsilon) &&
            bounds.PointInside(item.GetEnd(), epsilon)
          )
            this.AddItem(item);
        }
      }
    }
  }

  EditCancel(aTool: GENERATOR_TOOL, _aBoard: BOARD, _aCommit: BOARD_COMMIT | null): void {
    if (!this.HasFlag(IN_EDIT)) return;

    this.ClearFlags(IN_EDIT);

    aTool.GetInterface()!.eraseView();

    const view = aTool.GetManager()!.GetView();

    if (view) {
      for (const pnsCommit of aTool.GetRouterChanges()) {
        for (const item of pnsCommit.removedItems) view.Hide(item, false);
      }
    }

    aTool.Router()!.stopRouting();
  }

  /** The first baseline segment moved onto the centreline, where the handles hang from. */
  private handleBase(aCenterlineOffset: VECTOR2I): SEG {
    const base =
      this.m_baseLine && this.m_baseLine.SegmentCount() > 0
        ? this.m_baseLine.CSegment(0)
        : new SEG(this.m_origin, this.m_end);

    return new SEG(add(base.A, aCenterlineOffset), add(base.B, aCenterlineOffset));
  }

  /** The positions of the four edit points: the two ends, the amplitude and the spacing. */
  private handlePositions(): [VECTOR2I, VECTOR2I, VECTOR2I, VECTOR2I] {
    const [offset, offsetEnd] = this.centerlineOffsets();
    const base = this.handleBase(offset);
    const along = sub(base.B, base.A);

    let amplitude = this.m_settings.maxAmplitude + KiROUND(this.m_trackWidth / 2.0);

    if (this.m_tuningMode === DIFF_PAIR) amplitude += this.m_trackWidth + this.m_diffPairGap;

    if (this.m_settings.initialSide === MeanderSide.MEANDER_SIDE_LEFT) amplitude *= -1;

    const widthHandleOffset = ResizeI(Perpendicular(along), amplitude);
    const spacingHandleOffset = add(
      widthHandleOffset,
      ResizeI(along, KiROUND(this.m_settings.spacing * 1.5)),
    );

    return [
      add(this.m_origin, offset),
      add(this.m_end, offsetEnd),
      add(base.A, widthHandleOffset),
      add(base.A, spacingHandleOffset),
    ];
  }

  override MakeEditPoints(aPoints: EDIT_POINTS): boolean {
    for (const position of this.handlePositions()) aPoints.AddPoint(position);

    aPoints.Point(2).SetGridConstraint(GRID_CONSTRAINT_TYPE.IGNORE_GRID);
    aPoints.Point(3).SetGridConstraint(GRID_CONSTRAINT_TYPE.IGNORE_GRID);

    return true;
  }

  override UpdateFromEditPoints(aEditPoints: EDIT_POINTS): boolean {
    const [offset, offsetEnd] = this.centerlineOffsets();
    const base = this.handleBase(offset);
    const step = pcbIUScale.mmToIU(0.01);
    // `KiROUND( value / step ) * step`: an integer division, so it truncates.
    const toStep = (aValue: number): number => Math.trunc(aValue / step) * step;

    this.m_origin = sub(aEditPoints.Point(0).GetPosition(), offset);
    this.m_end = sub(aEditPoints.Point(1).GetPosition(), offsetEnd);

    if (aEditPoints.Point(2).IsActive()) {
      const wHandle = aEditPoints.Point(2).GetPosition();

      let value = base.LineDistance(wHandle);

      value -= KiROUND(this.m_trackWidth / 2.0);

      if (this.m_tuningMode === DIFF_PAIR) value -= this.m_trackWidth + this.m_diffPairGap;

      this.SetMaxAmplitude(toStep(value));

      this.m_settings.initialSide =
        base.Side(wHandle) < 0 ? MeanderSide.MEANDER_SIDE_LEFT : MeanderSide.MEANDER_SIDE_RIGHT;
    }

    if (aEditPoints.Point(3).IsActive()) {
      const wHandle = aEditPoints.Point(2).GetPosition();
      const sHandle = aEditPoints.Point(3).GetPosition();

      this.SetSpacing(toStep(KiROUND(new SEG(base.A, wHandle).LineDistance(sHandle) / 1.5)));
    }

    return true;
  }

  override UpdateEditPoints(aEditPoints: EDIT_POINTS): boolean {
    this.handlePositions().forEach((position, i) => aEditPoints.Point(i).SetPosition(position));

    return true;
  }

  override ViewDraw(_aLayer: number, aView: VIEW): void {
    if (!this.IsSelected() && !this.IsNew()) return;

    const ctx = new DRAW_CONTEXT(aView);
    const size = Math.max(
      KiROUND(aView.ToWorld(EDIT_POINT.POINT_SIZE) * 0.8),
      pcbIUScale.mmToIU(0.05),
    );
    const dashed = (aChain: SHAPE_LINE_CHAIN, aGap: number, aDeEmphasised: boolean): void => {
      for (let i = 0; i < aChain.SegmentCount(); i++) {
        const seg = aChain.CSegment(i);
        ctx.DrawLineDashed(seg.A, seg.B, size, aGap, aDeEmphasised);
      }
    };

    if (!this.HasFlag(IN_EDIT)) {
      const gap = Math.trunc(size / 6);

      if (this.m_baseLine) dashed(this.m_baseLine, gap, true);
      else ctx.DrawLineDashed(this.m_origin, this.m_end, size, gap, false);

      if (this.m_tuningMode === DIFF_PAIR && this.m_baseLineCoupled)
        dashed(this.m_baseLineCoupled, gap, true);
    }

    dashed(this.getOutline(), Math.trunc(size / 2), false);
  }

  override Move(aMoveVector: VECTOR2I): void {
    this.m_origin = add(this.m_origin, aMoveVector);
    this.m_end = add(this.m_end, aMoveVector);

    if (!this.HasFlag(IN_EDIT)) {
      PCB_GROUP.prototype.Move.call(this, aMoveVector);

      if (this.m_baseLine) this.m_baseLine.Move(aMoveVector);

      if (this.m_baseLineCoupled) this.m_baseLineCoupled.Move(aMoveVector);
    }
  }

  override Rotate(aRotCentre: VECTOR2I, aAngle: EDA_ANGLE): void {
    if (!this.HasFlag(IN_EDIT)) {
      PCB_GENERATOR.prototype.Rotate.call(this, aRotCentre, aAngle);
      this.m_end = RotatePoint(this.m_end, aRotCentre, aAngle);

      if (this.m_baseLine) this.m_baseLine.Rotate(aAngle, aRotCentre);

      if (this.m_baseLineCoupled) this.m_baseLineCoupled.Rotate(aAngle, aRotCentre);
    }
  }

  override Flip(aCentre: VECTOR2I, aFlipDirection: FLIP_DIRECTION): void {
    if (!this.HasFlag(IN_EDIT)) {
      PCB_GENERATOR.prototype.Flip.call(this, aCentre, aFlipDirection);

      this.baseMirror(aCentre, aFlipDirection);
    }
  }

  override Mirror(aCentre: VECTOR2I, aFlipDirection: FLIP_DIRECTION): void {
    if (!this.HasFlag(IN_EDIT)) {
      PCB_GENERATOR.prototype.Mirror.call(this, aCentre, aFlipDirection);

      this.baseMirror(aCentre, aFlipDirection);
    }
  }

  override SetLayer(aLayer: PCB_LAYER_ID): void {
    PCB_GENERATOR.prototype.SetLayer.call(this, aLayer);

    for (const item of this.GetBoardItems()) item.SetLayer(aLayer);
  }

  override GetLayer(): PCB_LAYER_ID {
    for (const item of this.GetBoardItems()) {
      if (item instanceof PCB_TRACK) return item.GetLayer();
    }

    return PCB_GENERATOR.prototype.GetLayer.call(this);
  }

  override GetBoundingBox(): BOX2I {
    return this.getOutline().BBox();
  }

  override ViewGetLayers(): number[] {
    return [GAL_LAYER_ID.LAYER_ANCHOR, this.GetLayer()];
  }

  override HitTest(aPosition: VECTOR2I, aAccuracy?: number): boolean;
  override HitTest(aRect: BOX2I, aContained: boolean, aAccuracy?: number): boolean;
  override HitTest(aPoly: SHAPE_LINE_CHAIN, aContained: boolean): boolean;
  override HitTest(a: VECTOR2I | BOX2I | SHAPE_LINE_CHAIN, b?: number | boolean, c = 0): boolean {
    if (a instanceof BOX2I) {
      const aRect = a;
      const aContained = b as boolean;
      const aAccuracy = c;
      let anyItems = false;

      for (const item of this.GetBoardItems()) {
        anyItems = true;

        if (aContained) {
          if (!item.HitTest(aRect, true, aAccuracy)) return false;
        } else if (item.HitTest(aRect, false, aAccuracy)) {
          return true;
        }
      }

      if (anyItems) return aContained;

      const sel = new BOX2I(aRect.GetOrigin(), aRect.GetSize());

      if (aAccuracy) sel.Inflate(aAccuracy);

      const selPoly = new SHAPE_LINE_CHAIN(
        [
          sel.GetOrigin(),
          { x: sel.GetRight(), y: sel.GetTop() },
          sel.GetEnd(),
          { x: sel.GetLeft(), y: sel.GetBottom() },
        ],
        true,
      );

      return KIGEOM_ShapeHitTest(selPoly, this.getOutline(), aContained);
    }

    if (a instanceof SHAPE_LINE_CHAIN) {
      const aPoly = a;
      const aContained = b as boolean;
      let anyItems = false;

      for (const item of this.GetBoardItems()) {
        anyItems = true;

        if (aContained) {
          if (!item.HitTest(aPoly, true)) return false;
        } else if (item.HitTest(aPoly, false)) {
          return true;
        }
      }

      if (anyItems) return aContained;

      return KIGEOM_ShapeHitTest(aPoly, this.getOutline(), aContained);
    }

    const aAccuracy = (b as number | undefined) ?? 0;
    return this.getOutline().Collide(a, aAccuracy);
  }

  override ViewBBox(): BOX2I {
    return this.GetBoundingBox();
  }

  override Clone(): PCB_TUNING_PATTERN {
    return PCB_TUNING_PATTERN.copyOf(this);
  }

  // void ViewDraw( int aLayer, KIGFX::VIEW* aView ) const override final;   -- VIEW pending (#636 stage 5)

  GetEnd(): VECTOR2I {
    return this.m_end;
  }

  SetEnd(aValue: VECTOR2I): void {
    this.m_end = { x: aValue.x, y: aValue.y };
  }

  GetEndX(): number {
    return this.m_end.x;
  }

  SetEndX(aValue: number): void {
    this.m_end.x = aValue;
  }

  GetEndY(): number {
    return this.m_end.y;
  }

  SetEndY(aValue: number): void {
    this.m_end.y = aValue;
  }

  GetWidth(): number {
    for (const item of this.GetBoardItems()) if (item instanceof PCB_TRACK) return item.GetWidth();

    return this.m_trackWidth;
  }

  SetWidth(aValue: number): void {
    this.m_trackWidth = aValue;

    for (const item of this.GetBoardItems()) if (item instanceof PCB_TRACK) item.SetWidth(aValue);
  }

  GetNetCode(): number {
    for (const item of this.GetBoardItems()) if (isConnectedItem(item)) return item.GetNetCode();

    return 0;
  }

  SetNetCode(aNetCode: number): void {
    const board = this.GetBoard();

    if (board) {
      const net = board.FindNet(aNetCode);

      if (net) this.m_lastNetName = net.GetNetname();
      else this.m_lastNetName = '';
    }

    for (const item of this.GetBoardItems()) if (isConnectedItem(item)) item.SetNetCode(aNetCode);
  }

  HasSolderMask(): boolean {
    for (const item of this.GetBoardItems())
      if (item instanceof PCB_TRACK) return item.HasSolderMask();

    return true;
  }

  SetHasSolderMask(aVal: boolean): void {
    for (const item of this.GetBoardItems())
      if (item instanceof PCB_TRACK) item.SetHasSolderMask(aVal);
  }

  GetLocalSolderMaskMargin(): number | undefined {
    for (const item of this.GetBoardItems())
      if (item instanceof PCB_TRACK) return item.GetLocalSolderMaskMargin();

    return undefined;
  }

  SetLocalSolderMaskMargin(aMargin: number | undefined): void {
    for (const item of this.GetBoardItems())
      if (item instanceof PCB_TRACK) item.SetLocalSolderMaskMargin(aMargin);
  }

  GetTuningMode(): LENGTH_TUNING_MODE {
    return this.m_tuningMode;
  }

  SetTuningMode(aMode: LENGTH_TUNING_MODE): void {
    this.m_tuningMode = aMode;
  }

  // The un-meandered route the pattern was placed over; the outline is derived from it.
  GetBaseLine(): SHAPE_LINE_CHAIN | null {
    return this.m_baseLine;
  }
  SetBaseLine(aBaseLine: SHAPE_LINE_CHAIN): void {
    this.m_baseLine = new SHAPE_LINE_CHAIN(aBaseLine);
  }

  GetBaseLineCoupled(): SHAPE_LINE_CHAIN | null {
    return this.m_baseLineCoupled;
  }
  SetBaseLineCoupled(aBaseLine: SHAPE_LINE_CHAIN): void {
    this.m_baseLineCoupled = new SHAPE_LINE_CHAIN(aBaseLine);
  }

  GetDiffPairGap(): number {
    return this.m_diffPairGap;
  }
  SetDiffPairGap(aValue: number): void {
    this.m_diffPairGap = aValue;
  }

  GetLastNetName(): string {
    return this.m_lastNetName;
  }
  SetLastNetName(aNetName: string): void {
    this.m_lastNetName = aNetName;
  }

  GetPNSMode(): PnsRouterMode {
    switch (this.m_tuningMode) {
      case LENGTH_TUNING_MODE.SINGLE:
        return PnsRouterMode.PNS_MODE_TUNE_SINGLE;
      case LENGTH_TUNING_MODE.DIFF_PAIR:
        return PnsRouterMode.PNS_MODE_TUNE_DIFF_PAIR;
      case LENGTH_TUNING_MODE.DIFF_PAIR_SKEW:
        return PnsRouterMode.PNS_MODE_TUNE_DIFF_PAIR_SKEW;
      default:
        return PnsRouterMode.PNS_MODE_TUNE_SINGLE;
    }
  }

  GetSettings(): MeanderSettings {
    return this.m_settings;
  }

  /** `GetSettings() = aSettings`. */
  SetSettings(aSettings: MeanderSettings): void {
    this.m_settings = copyMeanderSettings(aSettings);
  }

  GetMinAmplitude(): number {
    return this.m_settings.minAmplitude;
  }

  SetMinAmplitude(aValue: number): void {
    aValue = Math.max(aValue, 0);

    this.m_settings.minAmplitude = aValue;

    if (this.m_settings.maxAmplitude < this.m_settings.minAmplitude)
      this.m_settings.maxAmplitude = this.m_settings.minAmplitude;
  }

  GetMaxAmplitude(): number {
    return this.m_settings.maxAmplitude;
  }

  SetMaxAmplitude(aValue: number): void {
    aValue = Math.max(aValue, 0);

    this.m_settings.maxAmplitude = aValue;

    if (this.m_settings.maxAmplitude < this.m_settings.minAmplitude)
      this.m_settings.minAmplitude = this.m_settings.maxAmplitude;
  }

  UpdateSideFromEnd(): void {
    this.m_updateSideFromEnd = true;
  }

  GetInitialSide(): MeanderSide {
    return this.m_settings.initialSide;
  }

  SetInitialSide(aValue: MeanderSide): void {
    this.m_settings.initialSide = aValue;
  }

  GetSpacing(): number {
    return this.m_settings.spacing;
  }

  SetSpacing(aValue: number): void {
    this.m_settings.spacing = aValue;
  }

  GetTargetLength(): number | undefined {
    if (minOptMaxOpt(this.m_settings.targetLength) === MEANDER_LENGTH_UNCONSTRAINED)
      return undefined;

    return minOptMaxOpt(this.m_settings.targetLength);
  }

  SetTargetLength(aValue: number | undefined): void {
    this.m_settings.isTimeDomain = false;

    if (aValue !== undefined) setTargetLength(this.m_settings, aValue);
    else setTargetLength(this.m_settings, MEANDER_LENGTH_UNCONSTRAINED);
  }

  GetTargetDelay(): number | undefined {
    if (minOptMaxOpt(this.m_settings.targetLengthDelay) === MEANDER_DELAY_UNCONSTRAINED)
      return undefined;

    return minOptMaxOpt(this.m_settings.targetLengthDelay);
  }

  SetTargetDelay(aValue: number | undefined): void {
    this.m_settings.isTimeDomain = true;

    if (aValue !== undefined) setTargetLengthDelay(this.m_settings, aValue);
    else setTargetLengthDelay(this.m_settings, MEANDER_DELAY_UNCONSTRAINED);
  }

  GetTargetSkew(): number {
    return minOptMaxOpt(this.m_settings.targetSkew);
  }

  SetTargetSkew(aValue: number): void {
    setTargetSkew(this.m_settings, aValue);
  }

  GetTargetSkewDelay(): number {
    return minOptMaxOpt(this.m_settings.targetSkewDelay);
  }

  SetTargetSkewDelay(aValue: number): void {
    setTargetSkewDelay(this.m_settings, aValue);
  }

  GetOverrideCustomRules(): boolean {
    return this.m_settings.overrideCustomRules;
  }

  SetOverrideCustomRules(aOverride: boolean): void {
    this.m_settings.overrideCustomRules = aOverride;
  }

  GetCornerRadiusPercentage(): number {
    return this.m_settings.cornerRadiusPercentage;
  }

  SetCornerRadiusPercentage(aValue: number): void {
    this.m_settings.cornerRadiusPercentage = aValue;
  }

  IsSingleSided(): boolean {
    return this.m_settings.singleSided;
  }

  SetSingleSided(aValue: boolean): void {
    this.m_settings.singleSided = aValue;
  }

  IsRounded(): boolean {
    return this.m_settings.cornerStyle === MeanderStyle.MEANDER_STYLE_ROUND;
  }

  SetRounded(aFlag: boolean): void {
    this.m_settings.cornerStyle = aFlag
      ? MeanderStyle.MEANDER_STYLE_ROUND
      : MeanderStyle.MEANDER_STYLE_CHAMFER;
  }

  override GetRowData(): [string, string][] {
    const data = PCB_GENERATOR.prototype.GetRowData.call(this);
    data.push(['Net', this.m_lastNetName]);
    data.push([_HKI('Tuning'), this.m_tuningInfo]);
    return data;
  }

  override GetProperties(): STRING_ANY_MAP {
    const props = PCB_GENERATOR.prototype.GetProperties.call(this);

    props.set_('tuning_mode', tuningToString(this.m_tuningMode));
    props.set_('initial_side', sideToString(this.m_settings.initialSide));
    props.set_('last_status', statusToString(this.m_tuningStatus));
    props.set_('is_time_domain', this.m_settings.isTimeDomain);

    props.set_('end', { ...this.m_end });
    props.set_('corner_radius_percent', this.m_settings.cornerRadiusPercentage);
    props.set_('single_sided', this.m_settings.singleSided);
    props.set_('rounded', this.m_settings.cornerStyle === MeanderStyle.MEANDER_STYLE_ROUND);

    props.set_iu('max_amplitude', this.m_settings.maxAmplitude);
    props.set_iu('min_amplitude', this.m_settings.minAmplitude);
    props.set_iu('min_spacing', this.m_settings.spacing);
    props.set_iu('target_length_min', minOptMaxMin(this.m_settings.targetLength));
    props.set_iu('target_length', minOptMaxOpt(this.m_settings.targetLength));
    props.set_iu('target_length_max', minOptMaxMax(this.m_settings.targetLength));
    props.set_iu('target_delay_min', minOptMaxMin(this.m_settings.targetLengthDelay));
    props.set_iu('target_delay', minOptMaxOpt(this.m_settings.targetLengthDelay));
    props.set_iu('target_delay_max', minOptMaxMax(this.m_settings.targetLengthDelay));
    props.set_iu('target_skew_min', minOptMaxMin(this.m_settings.targetSkew));
    props.set_iu('target_skew', minOptMaxOpt(this.m_settings.targetSkew));
    props.set_iu('target_skew_max', minOptMaxMax(this.m_settings.targetSkew));
    props.set_iu('last_track_width', this.m_trackWidth);
    props.set_iu('last_diff_pair_gap', this.m_diffPairGap);
    props.set_iu('last_tuning_length', this.m_tuningLength);

    props.set_('last_netname', this.m_lastNetName);
    props.set_('override_custom_rules', this.m_settings.overrideCustomRules);

    if (this.m_baseLine) props.set_('base_line', new SHAPE_LINE_CHAIN(this.m_baseLine));

    if (this.m_baseLineCoupled)
      props.set_('base_line_coupled', new SHAPE_LINE_CHAIN(this.m_baseLineCoupled));

    return props;
  }

  override SetProperties(aProps: STRING_ANY_MAP): void {
    PCB_GENERATOR.prototype.SetProperties.call(this, aProps);

    const tuningMode = aProps.get_to<string>('tuning_mode', 'string') ?? '';
    this.m_tuningMode = tuningFromString(tuningMode);

    const side = aProps.get_to<string>('initial_side', 'string') ?? '';
    this.m_settings.initialSide = sideFromString(side);

    const status = aProps.get_to<string>('last_status', 'string') ?? '';
    this.m_tuningStatus = statusFromString(status);

    const isTimeDomain = aProps.get_to<boolean>('is_time_domain', 'boolean');
    if (isTimeDomain !== undefined) this.m_settings.isTimeDomain = isTimeDomain;

    const end = aProps.get_to<VECTOR2I>('end', 'object');
    if (end !== undefined) this.m_end = { x: end.x, y: end.y };

    const cornerRadius = aProps.get_to<number>('corner_radius_percent', 'number');
    if (cornerRadius !== undefined)
      this.m_settings.cornerRadiusPercentage = Math.trunc(cornerRadius);

    const singleSided = aProps.get_to<boolean>('single_sided', 'boolean');
    if (singleSided !== undefined) this.m_settings.singleSided = singleSided;

    // aProps.get_to( "side", m_settings.m_initialSide ): a string never converts to the enum

    const rounded = aProps.get_to<boolean>('rounded', 'boolean') ?? false;
    this.m_settings.cornerStyle = rounded
      ? MeanderStyle.MEANDER_STYLE_ROUND
      : MeanderStyle.MEANDER_STYLE_CHAMFER;

    // long long int val: a double read from the file, scaled, then truncated.
    const iuLL = (aKey: string): number | undefined => {
      const v = aProps.get_to_iu<number>(aKey, 'number');
      return v === undefined ? undefined : Math.trunc(v);
    };

    let val = iuLL('target_length') ?? 0; // `val` is uninitialised in the C++ when absent
    setTargetLength(this.m_settings, val);

    let opt = iuLL('target_length_min');
    if (opt !== undefined) this.m_settings.targetLength.min = opt;

    opt = iuLL('target_length_max');
    if (opt !== undefined) this.m_settings.targetLength.max = opt;

    val = iuLL('target_delay') ?? 0;
    setTargetLengthDelay(this.m_settings, val);

    opt = iuLL('target_delay_min');
    if (opt !== undefined) this.m_settings.targetLengthDelay.min = opt;

    opt = iuLL('target_delay_max');
    if (opt !== undefined) this.m_settings.targetLengthDelay.max = opt;

    const int_val = iuLL('target_skew') ?? 0;
    setTargetSkew(this.m_settings, int_val);

    opt = iuLL('target_skew_min');
    if (opt !== undefined) this.m_settings.targetSkew.min = opt;

    opt = iuLL('target_skew_max');
    if (opt !== undefined) this.m_settings.targetSkew.max = opt;

    const maxAmplitude = iuLL('max_amplitude');
    if (maxAmplitude !== undefined) this.m_settings.maxAmplitude = maxAmplitude;

    const minAmplitude = iuLL('min_amplitude');
    if (minAmplitude !== undefined) this.m_settings.minAmplitude = minAmplitude;

    const spacing = iuLL('min_spacing');
    if (spacing !== undefined) this.m_settings.spacing = spacing;

    const trackWidth = iuLL('last_track_width');
    if (trackWidth !== undefined) this.m_trackWidth = trackWidth;

    const diffPairGap = iuLL('last_diff_pair_gap');
    if (diffPairGap !== undefined) this.m_diffPairGap = diffPairGap;

    const tuningLength = iuLL('last_tuning_length');
    if (tuningLength !== undefined) this.m_tuningLength = tuningLength;

    const overrideCustomRules = aProps.get_to<boolean>('override_custom_rules', 'boolean');
    if (overrideCustomRules !== undefined)
      this.m_settings.overrideCustomRules = overrideCustomRules;

    const lastNetName = aProps.get_to<string>('last_netname', 'string');
    if (lastNetName !== undefined) this.m_lastNetName = lastNetName;

    const baseLine = aProps.get_opt<SHAPE_LINE_CHAIN>('base_line', 'object');

    if (baseLine instanceof SHAPE_LINE_CHAIN) this.m_baseLine = new SHAPE_LINE_CHAIN(baseLine);

    const baseLineCoupled = aProps.get_opt<SHAPE_LINE_CHAIN>('base_line_coupled', 'object');

    if (baseLineCoupled instanceof SHAPE_LINE_CHAIN)
      this.m_baseLineCoupled = new SHAPE_LINE_CHAIN(baseLineCoupled);

    // Reconstruct m_tuningInfo from loaded length and status
    if (this.m_tuningLength !== 0) {
      const units: EdaUnits = this.m_settings.isTimeDomain ? 'ps' : 'mm';
      const lengthStr = messageTextFromValue(pcbIUScale, units, this.m_tuningLength);

      this.m_tuningInfo = `${lengthStr} (${MODE_STATUS_TEXT(this.m_tuningStatus)})`;
    }
  }

  override async ShowPropertiesDialog(aEditFrame: PCB_BASE_EDIT_FRAME): Promise<void> {
    const settings = copyMeanderSettings(this.m_settings);
    let constraint = new DRC_CONSTRAINT();

    const [startItem] = this.GetBoardItems();

    if (startItem) {
      constraint = this.GetBoard()!
        .GetDesignSettings()
        .m_DRCEngine!.EvalRules(
          this.m_tuningMode === DIFF_PAIR_SKEW
            ? DRC_CONSTRAINT_T.SKEW_CONSTRAINT
            : DRC_CONSTRAINT_T.LENGTH_CONSTRAINT,
          startItem,
          null,
          this.GetLayer(),
        );

      // Upstream writes a skew constraint into the length targets here too.
      if (!constraint.IsNull() && !settings.overrideCustomRules)
        setLengthTargets(settings, minOptMaxOf(constraint.GetValue()), isTimeDomain(constraint));
    }

    const next = await aEditFrame.ShowTuningPatternPropertiesDialog(
      settings,
      this.GetPNSMode(),
      constraint,
    );

    if (!next) return;

    const generatorTool = aEditFrame
      .GetToolManager()!
      .FindTool('pcbnew.Generators') as unknown as GENERATOR_TOOL;

    // `BOARD_COMMIT commit( aEditFrame )`, made by the tool: the board's items are read in
    // workers, and BOARD_COMMIT's own imports reach the frames' windows.
    const commit = generatorTool.NewCommit();
    commit.Modify(this);
    this.m_settings = next;
    const board = this.GetBoard()!;

    this.EditStart(generatorTool, board, commit);
    this.Update(generatorTool, board, commit);
    this.EditFinish(generatorTool, board, commit);

    commit.Push(_('Edit Tuning Pattern'));
  }

  override GetPreviewItems(
    aTool: GENERATOR_TOOL,
    aFrame: PCB_BASE_EDIT_FRAME,
    aStatusItemsOnly = false,
  ): EDA_ITEM[] {
    const previewItems: EDA_ITEM[] = [];
    const placer = aTool.Router()!.placer() as unknown;

    if (!(placer instanceof PnsMeanderPlacerBase)) return previewItems;

    if (!aStatusItemsOnly) {
      const view = aFrame.GetCanvas()!.GetView()!;

      for (const item of placer.tunedPath().items())
        previewItems.push(
          new ROUTER_PREVIEW_ITEM(item, aTool.GetInterface()!, view, PNS_HOVER_ITEM),
        );
    }

    const statusItem = new TUNING_STATUS_VIEW_ITEM(aFrame);
    const s = this.m_settings;

    // Upstream sets the limits before the domain, so a delay's limits are
    // formatted as lengths.
    if (this.m_tuningMode === DIFF_PAIR_SKEW) {
      const target = s.isTimeDomain ? s.targetSkewDelay : s.targetSkew;
      statusItem.SetMinMax(minOptMaxMin(target), minOptMaxMax(target));
    } else {
      const target = s.isTimeDomain ? s.targetLengthDelay : s.targetLength;
      const unconstrained = s.isTimeDomain
        ? MEANDER_DELAY_UNCONSTRAINED
        : MEANDER_LENGTH_UNCONSTRAINED;

      if (minOptMaxOpt(target) === unconstrained) statusItem.ClearMinMax();
      else statusItem.SetMinMax(minOptMaxMin(target), minOptMaxMax(target));
    }

    statusItem.SetIsTimeDomain(s.isTimeDomain);

    statusItem.SetCurrent(
      s.isTimeDomain ? placer.tuningDelayResult() : placer.tuningLengthResult(),
      this.m_tuningMode === DIFF_PAIR_SKEW
        ? _('current skew')
        : s.isTimeDomain
          ? _('current delay')
          : _('current length'),
    );

    statusItem.SetPosition(aFrame.GetToolManager()!.GetMousePosition());
    previewItems.push(statusItem);

    return previewItems;
  }

  override GetMsgPanelInfo(aFrame: EDA_DRAW_FRAME_LIKE, aList: MSG_PANEL_ITEM[]): void {
    let primaryNet: NETINFO_ITEM | null = null;
    let coupledNet: NETINFO_ITEM | null = null;
    let primaryItem: PCB_TRACK | null = null;
    let coupledItem: PCB_TRACK | null = null;
    let netclass: NETCLASS | null = null;
    let width = 0;
    let mixedWidth = false;

    aList.push(new MSG_PANEL_ITEM(_('Type'), this.GetFriendlyName()));

    for (const member of this.GetItems()) {
      if (member instanceof PCB_TRACK) {
        const track = member;

        if (!primaryNet) {
          primaryItem = track;
          primaryNet = track.GetNet();
        } else if (!coupledNet && track.GetNet() !== primaryNet) {
          coupledItem = track;
          coupledNet = track.GetNet();
        }

        if (!netclass) netclass = track.GetEffectiveNetClass();

        if (!width) width = track.GetWidth();
        else if (width !== track.GetWidth()) mixedWidth = true;
      }
    }

    if (coupledNet) {
      aList.push(
        new MSG_PANEL_ITEM(
          _('Nets'),
          `${unescapeString(primaryNet!.GetNetname())}, ${unescapeString(coupledNet.GetNetname())}`,
        ),
      );
    } else if (primaryNet) {
      aList.push(new MSG_PANEL_ITEM(_('Net'), unescapeString(primaryNet.GetNetname())));
    }

    if (netclass)
      aList.push(
        new MSG_PANEL_ITEM(_('Resolved Netclass'), unescapeString(netclass.GetHumanReadableName())),
      );

    aList.push(new MSG_PANEL_ITEM(_('Layer'), this.LayerMaskDescribe()));

    if (width && !mixedWidth)
      aList.push(new MSG_PANEL_ITEM(_('Width'), aFrame.MessageTextFromValue(width)));

    const board = this.GetBoard()!;
    const time = (aValue: number): string => aFrame.MessageTextFromValue(aValue, true, 'time');
    const row = (aLabel: string, aText: string): void => {
      aList.push(new MSG_PANEL_ITEM(aLabel, aText));
    };

    // Display full track length (in Pcbnew)
    if (primaryItem && primaryItem.GetNetCode() > 0) {
      const [, trackLen, lenPadToDie, trackDelay, delayPadToDie] =
        board.GetTrackLength(primaryItem);

      if (coupledItem && coupledItem.GetNetCode() > 0) {
        const [, coupledLen, , coupledTrackDelay] = board.GetTrackLength(coupledItem);

        if (trackDelay === 0.0 || coupledTrackDelay === 0.0)
          row(
            _('Routed Lengths'),
            `${aFrame.MessageTextFromValue(trackLen)}, ${aFrame.MessageTextFromValue(coupledLen)}`,
          );
        else row(_('Routed Delays'), `${time(trackDelay)}, ${time(coupledTrackDelay)}`);
      } else if (trackDelay === 0.0) {
        row(_('Routed Length'), aFrame.MessageTextFromValue(trackLen));
      } else {
        row(_('Routed Delay'), time(trackDelay));
      }

      if (lenPadToDie !== 0 && delayPadToDie === 0.0) {
        row(_('Pad To Die Length'), aFrame.MessageTextFromValue(lenPadToDie));
        row(_('Full Length'), aFrame.MessageTextFromValue(trackLen + lenPadToDie));
      } else if (delayPadToDie > 0.0) {
        row(_('Pad To Die Delay'), time(delayPadToDie));
        row(_('Full Delay'), time(trackDelay + delayPadToDie));
      }
    }

    const s = this.m_settings;
    const skew = this.m_tuningMode === DIFF_PAIR_SKEW;
    const constraint =
      board
        .GetDesignSettings()
        .m_DRCEngine?.EvalRules(
          skew ? DRC_CONSTRAINT_T.SKEW_CONSTRAINT : DRC_CONSTRAINT_T.LENGTH_CONSTRAINT,
          primaryItem,
          coupledItem,
          this.GetLayer(),
        ) ?? new DRC_CONSTRAINT();

    if (constraint.IsNull() || s.overrideCustomRules) {
      let caption: string;

      if (skew)
        caption = wxFormat(
          _('Target Skew: %s'),
          aFrame.MessageTextFromValue(minOptMaxOpt(s.targetSkew)),
        );
      else if (s.isTimeDomain)
        caption = wxFormat(_('Target Delay: %s'), time(minOptMaxOpt(s.targetLengthDelay)));
      else
        caption = wxFormat(
          _('Target Length: %s'),
          aFrame.MessageTextFromValue(minOptMaxOpt(s.targetLength)),
        );

      row(caption, _('(from tuning pattern properties)'));
    } else {
      const msg = aFrame.MessageTextFromMinOptMax(
        constraint.GetValue(),
        !skew && s.isTimeDomain ? 'time' : 'distance',
      );
      const caption = skew
        ? _('Skew Constraints: %s')
        : s.isTimeDomain
          ? _('Delay Constraints: %s')
          : _('Length Constraints: %s');

      if (msg !== '') row(wxFormat(caption, msg), wxFormat(_('(from %s)'), constraint.GetName()));
    }
  }

  protected override swapData(aImage: BOARD_ITEM): void {
    // std::swap( *this, *static_cast<PCB_TUNING_PATTERN*>( aImage ) )
    const image = aImage as PCB_TUNING_PATTERN;
    const tmp = PCB_TUNING_PATTERN.copyOf(this);
    this.assignTuningPattern(image);
    image.assignTuningPattern(tmp);
  }

  protected getOutline(): SHAPE_LINE_CHAIN {
    if (this.m_baseLine) {
      let clampedMaxAmplitude = this.m_settings.maxAmplitude;
      let minAllowedAmplitude = 0;
      const baselineOffset =
        this.m_tuningMode === DIFF_PAIR
          ? Math.trunc((this.m_diffPairGap + this.m_trackWidth) / 2)
          : 0;

      if (this.m_settings.cornerStyle === MeanderStyle.MEANDER_STYLE_ROUND) {
        minAllowedAmplitude = baselineOffset + this.m_trackWidth;
      } else {
        const correction = Math.trunc(this.m_trackWidth * Math.tan(1 - Math.tan(DEG2RAD(22.5))));
        minAllowedAmplitude = baselineOffset + correction;
      }

      clampedMaxAmplitude = Math.max(clampedMaxAmplitude, minAllowedAmplitude);

      if (this.m_settings.singleSided) {
        const clBase = new SHAPE_LINE_CHAIN(this.m_baseLine);
        const left = new SHAPE_LINE_CHAIN();
        const right = new SHAPE_LINE_CHAIN();

        if (this.m_tuningMode !== DIFF_PAIR) {
          const amplitude = clampedMaxAmplitude + KiROUND(this.m_trackWidth / 2.0);

          const chain = new SHAPE_LINE_CHAIN();

          if (
            clBase.OffsetLine(
              amplitude,
              CornerStrategy.ROUND_ALL_CORNERS,
              ARC_LOW_DEF,
              left,
              right,
              true,
            )
          ) {
            chain.Append(this.m_settings.initialSide >= 0 ? right : left);
            chain.Append(clBase.Reverse());
            chain.SetClosed(true);

            return chain;
          }
        } else if (this.m_tuningMode === DIFF_PAIR && this.m_baseLineCoupled) {
          const amplitude =
            clampedMaxAmplitude + this.m_trackWidth + KiROUND(this.m_diffPairGap / 2.0);

          const clCoupled = new SHAPE_LINE_CHAIN(this.m_baseLineCoupled);
          const chain1 = new SHAPE_LINE_CHAIN();
          const chain2 = new SHAPE_LINE_CHAIN();

          if (
            clBase.OffsetLine(
              amplitude,
              CornerStrategy.ROUND_ALL_CORNERS,
              ARC_LOW_DEF,
              left,
              right,
              true,
            )
          ) {
            if (this.m_settings.initialSide >= 0) chain1.Append(right);
            else chain1.Append(left);

            if (
              clBase.OffsetLine(
                KiROUND(this.m_trackWidth / 2.0),
                CornerStrategy.ROUND_ALL_CORNERS,
                ARC_LOW_DEF,
                left,
                right,
                true,
              )
            ) {
              if (this.m_settings.initialSide >= 0) chain1.Append(left.Reverse());
              else chain1.Append(right.Reverse());
            }

            chain1.SetClosed(true);
          }

          if (
            clCoupled.OffsetLine(
              amplitude,
              CornerStrategy.ROUND_ALL_CORNERS,
              ARC_LOW_DEF,
              left,
              right,
              true,
            )
          ) {
            if (this.m_settings.initialSide >= 0) chain2.Append(right);
            else chain2.Append(left);

            if (
              clCoupled.OffsetLine(
                KiROUND(this.m_trackWidth / 2.0),
                CornerStrategy.ROUND_ALL_CORNERS,
                ARC_LOW_DEF,
                left,
                right,
                true,
              )
            ) {
              if (this.m_settings.initialSide >= 0) chain2.Append(left.Reverse());
              else chain2.Append(right.Reverse());
            }

            chain2.SetClosed(true);
          }

          const merged = new SHAPE_POLY_SET();
          merged.BooleanAdd(new SHAPE_POLY_SET(chain1), new SHAPE_POLY_SET(chain2));

          if (merged.OutlineCount() > 0) return merged.Outline(0);
        }
      }

      // Not single-sided / fallback
      const poly = new SHAPE_POLY_SET();

      let amplitude = 0;

      if (this.m_tuningMode === DIFF_PAIR)
        amplitude =
          clampedMaxAmplitude + Math.trunc(this.m_diffPairGap / 2) + KiROUND(this.m_trackWidth);
      else amplitude = clampedMaxAmplitude + KiROUND(this.m_trackWidth / 2.0);

      poly.OffsetLineChain(
        this.m_baseLine,
        amplitude,
        CornerStrategy.ROUND_ALL_CORNERS,
        ARC_LOW_DEF,
        false,
      );

      if (this.m_tuningMode === DIFF_PAIR && this.m_baseLineCoupled) {
        const polyCoupled = new SHAPE_POLY_SET();
        polyCoupled.OffsetLineChain(
          this.m_baseLineCoupled,
          amplitude,
          CornerStrategy.ROUND_ALL_CORNERS,
          ARC_LOW_DEF,
          false,
        );

        poly.ClearArcs();
        polyCoupled.ClearArcs();

        const merged = new SHAPE_POLY_SET();
        merged.BooleanAdd(poly, polyCoupled);

        if (merged.OutlineCount() > 0) return merged.Outline(0);
      }

      if (poly.OutlineCount() > 0) return poly.Outline(0);
    }

    return new SHAPE_LINE_CHAIN();
  }

  protected override baseMirror(aCentre: VECTOR2I, aFlipDirection: FLIP_DIRECTION): void {
    super.baseMirror(aCentre, aFlipDirection);

    if (this.m_baseLine) {
      this.m_baseLine.Mirror(aCentre, aFlipDirection);
      this.m_origin = this.m_baseLine.CPoint(0);
      this.m_end = this.m_baseLine.CLastPoint();
    }

    if (this.m_baseLineCoupled) this.m_baseLineCoupled.Mirror(aCentre, aFlipDirection);

    if (this.m_settings.initialSide === MeanderSide.MEANDER_SIDE_RIGHT)
      this.m_settings.initialSide = MeanderSide.MEANDER_SIDE_LEFT;
    else this.m_settings.initialSide = MeanderSide.MEANDER_SIDE_RIGHT;
  }
}

/** `dynamic_cast<BOARD_CONNECTED_ITEM*>`. */
function isConnectedItem(aItem: BOARD_ITEM): aItem is BOARD_CONNECTED_ITEM {
  return (
    typeof (aItem as BOARD_CONNECTED_ITEM).GetNetCode === 'function' &&
    typeof (aItem as BOARD_CONNECTED_ITEM).SetNetCode === 'function'
  );
}

// static GENERATORS_MGR::REGISTER<PCB_TUNING_PATTERN> registerMe;
GENERATORS_MGR.Instance().Register(
  PCB_TUNING_PATTERN.GENERATOR_TYPE,
  PCB_TUNING_PATTERN.DISPLAY_NAME,
  () => new PCB_TUNING_PATTERN(),
);

// Also register under the 7.99 name
// static REGISTER_LEGACY_TUNING_PATTERN<PCB_TUNING_PATTERN> registerMeToo;
GENERATORS_MGR.Instance().Register(
  'meanders',
  PCB_TUNING_PATTERN.DISPLAY_NAME,
  () => new PCB_TUNING_PATTERN(),
);

void KICAD_T;

/**
 * `static struct PCB_TUNING_PATTERN_DESC` (pcbnew/generators/pcb_tuning_pattern.cpp).
 */
(() => {
  ENUM_MAP.Instance<LENGTH_TUNING_MODE>('LENGTH_TUNING_MODE')
    .Map(LENGTH_TUNING_MODE.SINGLE, _HKI('Single track'))
    .Map(LENGTH_TUNING_MODE.DIFF_PAIR, _HKI('Differential pair'))
    .Map(LENGTH_TUNING_MODE.DIFF_PAIR_SKEW, _HKI('Diff pair skew'));

  // ENUM_MAP<PNS::MEANDER_SIDE> is filled beside the enum, in pns_meander.ts:
  // this module and the router's are an import cycle, and the enum is not
  // yet initialised when this registration runs from the router's side.

  const propMgr = PROPERTY_MANAGER.Instance();
  REGISTER_TYPE(PCB_TUNING_PATTERN);
  propMgr.AddTypeCast(new TYPE_CAST(PCB_TUNING_PATTERN, PCB_GENERATOR));
  propMgr.AddTypeCast(new TYPE_CAST(PCB_TUNING_PATTERN, BOARD_ITEM));
  propMgr.InheritsAfter(PCB_TUNING_PATTERN, PCB_GENERATOR);
  propMgr.InheritsAfter(PCB_TUNING_PATTERN, BOARD_ITEM);

  const layerEnum = ENUM_MAP.Instance<PCB_LAYER_ID>('PCB_LAYER_ID');

  if (layerEnum.Choices().GetCount() === 0) {
    layerEnum.Undefined(PCB_LAYER_ID.UNDEFINED_LAYER);

    for (const layer of LSET.AllLayersMask().Seq()) layerEnum.Map(layer, LSET.Name(layer));
  }

  const layer = new PROPERTY_ENUM<PCB_TUNING_PATTERN, PCB_LAYER_ID>(
    PCB_TUNING_PATTERN,
    'Layer',
    'SetLayer',
    'GetLayer',
    layerEnum,
  );
  layer.SetChoices(layerEnum.Choices());
  propMgr.ReplaceProperty(BOARD_ITEM, 'Layer', layer);

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, number>(
      PCB_TUNING_PATTERN,
      'Width',
      'SetWidth',
      'GetWidth',
      TYPE_INT,
      PROPERTY_DISPLAY.PT_SIZE,
    ),
  );

  propMgr.AddProperty(
    new PROPERTY_ENUM<PCB_TUNING_PATTERN, number>(
      PCB_TUNING_PATTERN,
      'Net',
      'SetNetCode',
      'GetNetCode',
      TYPE_INT,
      PROPERTY_DISPLAY.PT_NET,
    ),
  );

  const groupTechLayers = _HKI('Technical Layers');

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, boolean>(
      PCB_TUNING_PATTERN,
      _HKI('Soldermask'),
      'SetHasSolderMask',
      'HasSolderMask',
      TYPE_BOOL,
    ),
    groupTechLayers,
  );

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, number | undefined>(
      PCB_TUNING_PATTERN,
      _HKI('Soldermask Margin Override'),
      'SetLocalSolderMaskMargin',
      'GetLocalSolderMaskMargin',
      TYPE_OPT_INT,
      PROPERTY_DISPLAY.PT_SIZE,
    ),
    groupTechLayers,
  );

  const groupTab = _HKI('Pattern Properties');

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, number>(
      PCB_TUNING_PATTERN,
      _HKI('End X'),
      'SetEndX',
      'GetEndX',
      TYPE_INT,
      PROPERTY_DISPLAY.PT_SIZE,
      COORD_TYPES_T.ABS_X_COORD,
    ),
    groupTab,
  );

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, number>(
      PCB_TUNING_PATTERN,
      _HKI('End Y'),
      'SetEndY',
      'GetEndY',
      TYPE_INT,
      PROPERTY_DISPLAY.PT_SIZE,
      COORD_TYPES_T.ABS_Y_COORD,
    ),
    groupTab,
  );

  propMgr.AddProperty(
    new PROPERTY_ENUM<PCB_TUNING_PATTERN, LENGTH_TUNING_MODE>(
      PCB_TUNING_PATTERN,
      _HKI('Tuning Mode'),
      NO_SETTER,
      'GetTuningMode',
      ENUM_MAP.Instance<LENGTH_TUNING_MODE>('LENGTH_TUNING_MODE'),
    ),
    groupTab,
  );

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, number>(
      PCB_TUNING_PATTERN,
      _HKI('Min Amplitude'),
      'SetMinAmplitude',
      'GetMinAmplitude',
      TYPE_INT,
      PROPERTY_DISPLAY.PT_SIZE,
      COORD_TYPES_T.ABS_X_COORD,
    ),
    groupTab,
  );

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, number>(
      PCB_TUNING_PATTERN,
      _HKI('Max Amplitude'),
      'SetMaxAmplitude',
      'GetMaxAmplitude',
      TYPE_INT,
      PROPERTY_DISPLAY.PT_SIZE,
      COORD_TYPES_T.ABS_X_COORD,
    ),
    groupTab,
  );

  propMgr.AddProperty(
    new PROPERTY_ENUM<PCB_TUNING_PATTERN, MeanderSide>(
      PCB_TUNING_PATTERN,
      _HKI('Initial Side'),
      'SetInitialSide',
      'GetInitialSide',
      ENUM_MAP.Instance<MeanderSide>('PNS::MEANDER_SIDE'),
    ),
    groupTab,
  );

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, number>(
      PCB_TUNING_PATTERN,
      _HKI('Min Spacing'),
      'SetSpacing',
      'GetSpacing',
      TYPE_INT,
      PROPERTY_DISPLAY.PT_SIZE,
      COORD_TYPES_T.ABS_X_COORD,
    ),
    groupTab,
  );

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, number>(
      PCB_TUNING_PATTERN,
      _HKI('Corner Radius %'),
      'SetCornerRadiusPercentage',
      'GetCornerRadiusPercentage',
      TYPE_INT,
      PROPERTY_DISPLAY.PT_DEFAULT,
      COORD_TYPES_T.NOT_A_COORD,
    ),
    groupTab,
  );

  const isSkew = (aItem: INSPECTABLE_ITEM): boolean => {
    if (aItem instanceof PCB_TUNING_PATTERN) return aItem.GetTuningMode() === DIFF_PAIR_SKEW;

    return false;
  };

  const isTimeDomain = (aItem: INSPECTABLE_ITEM): boolean => {
    if (aItem instanceof PCB_TUNING_PATTERN) return aItem.GetSettings().isTimeDomain;

    return false;
  };

  const isLengthIsSpaceDomain = (aItem: INSPECTABLE_ITEM): boolean =>
    !isSkew(aItem) && !isTimeDomain(aItem);

  const isLengthIsTimeDomain = (aItem: INSPECTABLE_ITEM): boolean =>
    !isSkew(aItem) && isTimeDomain(aItem);

  const isSkewIsSpaceDomain = (aItem: INSPECTABLE_ITEM): boolean =>
    isSkew(aItem) && !isTimeDomain(aItem);

  const isSkewIsTimeDomain = (aItem: INSPECTABLE_ITEM): boolean =>
    isSkew(aItem) && isTimeDomain(aItem);

  propMgr
    .AddProperty(
      new PROPERTY<PCB_TUNING_PATTERN, number | undefined>(
        PCB_TUNING_PATTERN,
        _HKI('Target Length'),
        'SetTargetLength',
        'GetTargetLength',
        TYPE_OPT_INT,
        PROPERTY_DISPLAY.PT_SIZE,
        COORD_TYPES_T.ABS_X_COORD,
      ),
      groupTab,
    )
    .SetAvailableFunc(isLengthIsSpaceDomain);

  propMgr
    .AddProperty(
      new PROPERTY<PCB_TUNING_PATTERN, number | undefined>(
        PCB_TUNING_PATTERN,
        _HKI('Target Delay'),
        'SetTargetDelay',
        'GetTargetDelay',
        TYPE_OPT_INT,
        PROPERTY_DISPLAY.PT_TIME,
        COORD_TYPES_T.NOT_A_COORD,
      ),
      groupTab,
    )
    .SetAvailableFunc(isLengthIsTimeDomain);

  propMgr
    .AddProperty(
      new PROPERTY<PCB_TUNING_PATTERN, number>(
        PCB_TUNING_PATTERN,
        _HKI('Target Skew'),
        'SetTargetSkew',
        'GetTargetSkew',
        TYPE_INT,
        PROPERTY_DISPLAY.PT_SIZE,
        COORD_TYPES_T.ABS_X_COORD,
      ),
      groupTab,
    )
    .SetAvailableFunc(isSkewIsSpaceDomain);

  propMgr
    .AddProperty(
      new PROPERTY<PCB_TUNING_PATTERN, number>(
        PCB_TUNING_PATTERN,
        _HKI('Target Skew Delay'),
        'SetTargetSkewDelay',
        'GetTargetSkewDelay',
        TYPE_INT,
        PROPERTY_DISPLAY.PT_TIME,
        COORD_TYPES_T.NOT_A_COORD,
      ),
      groupTab,
    )
    .SetAvailableFunc(isSkewIsTimeDomain);

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, boolean>(
      PCB_TUNING_PATTERN,
      _HKI('Override Custom Rules'),
      'SetOverrideCustomRules',
      'GetOverrideCustomRules',
      TYPE_BOOL,
    ),
    groupTab,
  );

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, boolean>(
      PCB_TUNING_PATTERN,
      _HKI('Single-sided'),
      'SetSingleSided',
      'IsSingleSided',
      TYPE_BOOL,
    ),
    groupTab,
  );

  propMgr.AddProperty(
    new PROPERTY<PCB_TUNING_PATTERN, boolean>(
      PCB_TUNING_PATTERN,
      _HKI('Rounded'),
      'SetRounded',
      'IsRounded',
      TYPE_BOOL,
    ),
    groupTab,
  );
})();

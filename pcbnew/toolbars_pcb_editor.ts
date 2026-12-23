// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * PCB editor toolbar layouts, transcribed from KiCad pcbnew's
 * `toolbars_pcb_editor.cpp` (PCB_EDIT_TOOLBAR_SETTINGS::DefaultToolbarConfig,
 * TOOLBAR_LOC::LEFT / RIGHT / TOP_MAIN). Separators mirror AppendSeparator;
 * AppendGroup entries become ToolGroup palette buttons (ACTION_TOOLBAR
 * groups: one button showing the selected action, long-press for the rest).
 */

import { browserSafeKey } from '@ziroeda/common/browser_reserved.js';
import type { ToolbarDefaults } from '@ziroeda/common/tool/ui/toolbar_configuration.js';
import type { ToolEntry } from '@ziroeda/common/tool/action_toolbar_types.js';
import { type EdaUnits, pcbIUScale, toUserUnit, unitLabelText } from '@ziroeda/common/eda_units.js';
import type { BOARD_DESIGN_SETTINGS } from './board_design_settings.js';
import { _ } from '@ziroeda/wx/translation.js';
import { _HKI } from '@ziroeda/include/i18n_utility.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';

const sep: ToolEntry = 'sep';

/**
 * Not yet implemented in the web canvas, shown greyed in its upstream
 * position (repo convention) until each tool is ported end-to-end.
 */
const todo = { disabled: true } as const;

/**
 * The `AppendControl` slots. The frame supplies each widget through
 * `Toolbar`'s `controls` prop, exactly as KiCad registers a factory per
 * control with `RegisterCustomToolbarControlFactory`
 * (`toolbars_pcb_editor.cpp:417,434,453` and `eda_draw_frame.cpp:233,256`).
 */
export const PCB_CONTROL = {
  currentVariant: 'currentVariant',
  trackWidth: 'trackWidth',
  viaDiameter: 'viaDiameter',
  layerSelector: 'layerSelector',
  gridSelect: 'gridSelect',
  zoomSelect: 'zoomSelect',
  overrideLocks: 'overrideLocks',
} as const;

/** TOP_MAIN toolbar. */
export const PCB_TOP_TOOLBAR: ToolEntry[] = [
  // doNew/open appear only when Kiface().IsSingle(), standalone pcbnew. This
  // editor is project-hosted (KiCad project mode), so they are not shown.
  { id: 'save', icon: 'save', title: 'Save' },
  sep,
  { id: 'boardSetup', icon: 'boardSetup', title: _HKI('Board setup') },
  sep,
  { id: 'pageSettings', icon: 'pageSettings', title: 'Page settings' },
  { id: 'print', icon: 'print', title: 'Print' },
  { id: 'plot', icon: 'plot', title: _HKI('Plot') },
  sep,
  { id: 'undo', icon: 'undo', title: 'Undo' },
  { id: 'redo', icon: 'redo', title: 'Redo' },
  sep,
  { id: 'find', icon: 'find', title: 'Find' },
  sep,
  { id: 'zoomRedraw', icon: 'zoomRedraw', title: 'Redraw view' },
  { id: 'zoomIn', icon: 'zoomIn', title: 'Zoom in' },
  { id: 'zoomOut', icon: 'zoomOut', title: 'Zoom out' },
  { id: 'zoomFit', icon: 'zoomFit', title: 'Zoom to fit board' },
  { id: 'zoomFitObjects', icon: 'zoomFitObjects', title: 'Zoom to fit objects' },
  { id: 'zoomTool', icon: 'zoomTool', title: 'Zoom to selection' },
  sep,
  { id: 'rotateCCW', icon: 'rotateCCW', title: 'Rotate counterclockwise' },
  { id: 'rotateCW', icon: 'rotateCW', title: 'Rotate clockwise' },
  { id: 'mirrorV', icon: 'mirrorV', title: 'Mirror vertically' },
  { id: 'mirrorH', icon: 'mirrorH', title: 'Mirror horizontally' },
  // Only Group / Ungroup live on the toolbar (toolbars_pcb_editor.cpp); Add to
  // Group / Remove from Group are right-click-only (GROUP_CONTEXT_MENU).
  { id: 'group', icon: 'group', title: 'Group items' },
  { id: 'ungroup', icon: 'ungroup', title: 'Ungroup items' },
  { id: 'lock', icon: 'lock', title: _HKI('Lock') },
  { id: 'unlock', icon: 'unlock', title: _HKI('Unlock') },
  sep,
  { id: 'footprintEditor', icon: 'footprintEditor', title: _HKI('Footprint Editor') },
  { id: 'footprintBrowser', icon: 'footprintBrowser', title: _HKI('Footprint Library Browser') },
  { id: 'threeDViewer', icon: 'threeDViewer', title: '3D Viewer (Alt+3)' },
  sep,
  { id: 'updatePcbFromSch', icon: 'updatePcbFromSch', title: 'Update PCB from Schematic... (F8)' },
  { id: 'runDRC', icon: 'runDRC', title: _HKI('Design Rules Checker') },
  sep,
  { id: 'showEeschema', icon: 'showEeschema', title: 'Open schematic in Schematic Editor' },
  // `AppendControl( PCB_ACTION_TOOLBAR_CONTROLS::currentVariant )`
  // (`toolbars_pcb_editor.cpp:360`), a wxChoice with no separator before it.
  // A comment here used to claim the editor rendered this as the toolbar's
  // trailing control; it passed no such prop and the dropdown was simply absent.
  { control: PCB_CONTROL.currentVariant },
  // `AppendControl( ACTION_TOOLBAR_CONTROLS::ipcScripting )` (`:361`) follows,
  // and renders NOTHING here. Its factory (`:458-484`) emits a separator and
  // PCB_ACTIONS::showPythonConsole only `if( scriptingAvailable ||
  // haveApiPlugins )`, where scriptingAvailable is `SCRIPTING::IsWxAvailable()`.
  // A desktop KiCad built with wxPython shows the console button; a build
  // without it ends the bar here, and so does a browser port with neither
  // wxPython nor an IPC plugin manager. This is the branch, not an omission.
];

/**
 * TOP_AUX toolbar (`toolbars_pcb_editor.cpp:365-386`): five controls, two
 * actions and five separators. This is a real toolbar upstream — an
 * `ACTION_TOOLBAR` docked at `.Top().Layer(5)` — not a strip of loose widgets.
 */
export const PCB_AUX_TOOLBAR: ToolEntry[] = [
  { control: PCB_CONTROL.trackWidth },
  // `.ToolbarState( TOOLBAR_STATE::TOGGLE )` (pcb_actions.cpp:1412) — a check
  // button, whose state is `GetDesignSettings().m_UseConnectedTrackWidth`
  // (pcb_edit_frame.cpp:1250). It was `disabled` here, so the one control on
  // this bar that KiCad shows *checked* rendered greyed out.
  {
    id: 'autoTrackWidth',
    icon: 'autoTrackWidth',
    title:
      'Automatically select track width\nWhen routing from an existing track use its width instead of the current width setting',
    toggle: true,
  },
  sep,
  { control: PCB_CONTROL.viaDiameter },
  sep,
  { control: PCB_CONTROL.layerSelector },
  {
    id: 'selectLayerPair',
    icon: 'selectLayerPair',
    title: 'Set Layer Pair...\nChange active layer pair for routing',
  },
  sep,
  { control: PCB_CONTROL.gridSelect },
  sep,
  { control: PCB_CONTROL.zoomSelect },
  sep,
  { control: PCB_CONTROL.overrideLocks },
];

/** LEFT (view options) toolbar. */
export const PCB_LEFT_TOOLBAR: ToolEntry[] = [
  { id: 'toggleGrid', icon: 'toggleGrid', title: _HKI('Show grid'), toggle: true },
  {
    id: 'toggleGridOverrides',
    icon: 'toggleGridOverrides',
    title: 'Toggle grid overrides',
    toggle: true,
  },
  {
    id: 'togglePolarCoords',
    icon: 'togglePolarCoords',
    title: 'Display polar coordinates',
    toggle: true,
  },
  // None of these nine actions is a toggle upstream, so none of the three
  // group buttons can ever paint checked — they cycle and light only on hover.
  // `millimetersUnits` / `inchesUnits` / `milsUnits` (`actions.cpp:1113-1131`),
  // `cursorSmallCrosshairs` / `cursorFullCrosshairs` / `cursor45Crosshairs`
  // (`:1182-1201`) and `lineModeFree` / `lineMode90` / `lineMode45`
  // (`pcb_actions.cpp:1501-1520`) all declare `.Flags( AF_NONE )` and no
  // `ToolbarState`, so `AddGroup`'s `isToggleEntry` is false and the item is
  // wxITEM_NORMAL. The tool groups further down — selection modes, routing,
  // tuning — are the opposite case and DO stay lit, because their actions
  // declare `TOOLBAR_STATE::TOGGLE`.
  {
    group: _HKI('Units'),
    cycleOnClick: true,
    actions: [
      { id: 'unitsMm', icon: 'unitsMm', title: 'Units in millimetres' },
      { id: 'unitsInches', icon: 'unitsInches', title: 'Units in inches' },
      { id: 'unitsMils', icon: 'unitsMils', title: 'Units in mils' },
    ],
  },
  {
    group: _HKI('Crosshair modes'),
    cycleOnClick: true,
    actions: [
      { id: 'crosshairSmall', icon: 'crosshairSmall', title: _HKI('Small crosshairs') },
      { id: 'crosshairFull', icon: 'crosshairFull', title: 'Full-window crosshairs' },
      { id: 'crosshair45', icon: 'crosshair45', title: '45° crosshairs' },
    ],
  },
  sep,
  {
    group: _HKI('Line modes'),
    cycleOnClick: true,
    actions: [
      { id: 'lineModeFree', icon: 'lineModeFree', title: 'Line mode: free angle' },
      { id: 'lineMode90', icon: 'lineMode90', title: 'Line mode: 90°' },
      { id: 'lineMode45', icon: 'lineMode45', title: 'Line mode: 45°' },
    ],
  },
  sep,
  { id: 'showRatsnest', icon: 'showRatsnest', title: 'Show ratsnest', toggle: true },
  {
    id: 'ratsnestLineMode',
    icon: 'ratsnestLineMode',
    title: 'Curved ratsnest lines',
    toggle: true,
  },
  sep,
  { id: 'highContrast', icon: 'highContrast', title: 'High-contrast display mode', toggle: true },
  {
    id: 'toggleNetHighlight',
    icon: 'toggleNetHighlight',
    title: 'Toggle net highlighting',
    toggle: true,
  },
  sep,
  {
    id: 'zoneDisplayFilled',
    icon: 'zoneDisplayFilled',
    title: _HKI('Show filled areas of zones'),
    toggle: true,
  },
  {
    id: 'zoneDisplayOutline',
    icon: 'zoneDisplayOutline',
    title: _HKI('Show only zone boundaries'),
    toggle: true,
  },
  sep,
  { id: 'padDisplayMode', icon: 'padDisplayMode', title: 'Sketch pads', toggle: true },
  { id: 'viaDisplayMode', icon: 'viaDisplayMode', title: 'Sketch vias', toggle: true },
  { id: 'trackDisplayMode', icon: 'trackDisplayMode', title: 'Sketch tracks', toggle: true },
  sep,
  {
    id: 'showLayersManager',
    icon: 'showLayersManager',
    title: 'Show Appearance manager',
    toggle: true,
  },
  { id: 'showProperties', icon: 'showProperties', title: 'Show Properties panel', toggle: true },
];

/**
 * RIGHT (tools) toolbar. Entries and grouping transcribed 1:1 from
 * PCB_EDIT_TOOLBAR_SETTINGS::DefaultToolbarConfig, TOOLBAR_LOC::RIGHT.
 * Titles are TOOL_ACTION::GetButtonTooltip(): friendly name, default
 * hotkey in parentheses, then the tooltip line.
 */
export const PCB_RIGHT_TOOLBAR: ToolEntry[] = [
  {
    group: _HKI('Selection modes'),
    actions: [
      {
        id: 'selectSetRect',
        icon: 'selectSetRect',
        title: 'Rectangle\nSet selection mode to use rectangle',
      },
      {
        id: 'selectSetLasso',
        icon: 'selectSetLasso',
        title: 'Lasso\nSet selection mode to use polygon lasso',
      },
    ],
  },
  {
    id: 'localRatsnestTool',
    icon: 'localRatsnestTool',
    title: 'Local Ratsnest\nToggle ratsnest display of selected item(s)',
  },
  sep,
  { id: 'placeFootprint', icon: 'placeFootprint', title: 'Place Footprints (A)' },
  {
    group: _HKI('Track routing tools'),
    actions: [
      {
        id: 'routeSingleTrack',
        icon: 'routeSingleTrack',
        title: 'Route Single Track (X)\nRoute tracks',
      },
      {
        id: 'routeDiffPair',
        icon: 'routeDiffPair',
        title: 'Route Differential Pair (6)\nRoute differential pairs',
      },
    ],
  },
  {
    group: _HKI('Track tuning tools'),
    actions: [
      {
        id: 'tuneSingleTrack',
        icon: 'tuneSingleTrack',
        title: 'Tune Length of a Single Track (7)',
        ...todo,
      },
      {
        id: 'tuneDiffPair',
        icon: 'tuneDiffPair',
        title: 'Tune Length of a Differential Pair (8)',
        ...todo,
      },
      { id: 'tuneSkew', icon: 'tuneSkew', title: 'Tune Skew of a Differential Pair (9)', ...todo },
    ],
  },
  {
    id: 'drawVia',
    icon: 'drawVia',
    title: 'Place Vias (Ctrl+Shift+X)\nPlace free-standing vias',
  },
  { id: 'drawZone', icon: 'drawZone', title: 'Draw Filled Zones (Ctrl+Shift+Z)' },
  { id: 'drawRuleArea', icon: 'drawRuleArea', title: 'Draw Rule Areas (Ctrl+Shift+K)' },
  sep,
  { id: 'drawLine', icon: 'drawLine', title: 'Draw Lines (Ctrl+Shift+L)' },
  { id: 'drawArc', icon: 'drawArc', title: 'Draw Arcs (Ctrl+Shift+A)' },
  { id: 'drawRectangle', icon: 'drawRectangle', title: _HKI('Draw Rectangles') },
  { id: 'drawCircle', icon: 'drawCircle', title: 'Draw Circles (Ctrl+Shift+C)' },
  { id: 'drawPolygon', icon: 'drawPolygon', title: 'Draw Polygons (Ctrl+Shift+P)' },
  { id: 'drawBezier', icon: 'drawBezier', title: 'Draw Bezier Curve (Ctrl+Shift+B)' },
  {
    id: 'placeReferenceImage',
    icon: 'placeReferenceImage',
    title:
      'Place Reference Images\nAdd bitmap images to be used as reference (images will not be included in any output)',
  },
  // Ctrl+Shift+T upstream, which the browser keeps for reopen-closed-tab. The
  // button advertises the key this app actually binds, because
  // `hotkeys_inventory.ts` reads the accelerator back out of this title: a
  // literal here would put a key in the Hotkey List that nothing can press.
  { id: 'placeText', icon: 'placeText', title: `Draw Text (${browserSafeKey('Ctrl+Shift+T')})` },
  { id: 'drawTextBox', icon: 'drawTextBox', title: _HKI('Draw Text Boxes') },
  { id: 'drawTable', icon: 'drawTable', title: _HKI('Draw Tables') },
  {
    group: _HKI('Dimension objects'),
    actions: [
      {
        id: 'drawOrthogonalDimension',
        icon: 'drawOrthogonalDimension',
        title: 'Draw Orthogonal Dimensions (Ctrl+Shift+H)',
      },
      {
        id: 'drawAlignedDimension',
        icon: 'drawAlignedDimension',
        title: _HKI('Draw Aligned Dimensions'),
      },
      {
        id: 'drawCenterDimension',
        icon: 'drawCenterDimension',
        title: _HKI('Draw Center Dimensions'),
      },
      {
        id: 'drawRadialDimension',
        icon: 'drawRadialDimension',
        title: _HKI('Draw Radial Dimensions'),
      },
      { id: 'drawLeader', icon: 'drawLeader', title: _HKI('Draw Leaders') },
    ],
  },
  { id: 'placeBarcode', icon: 'placeBarcode', title: 'Add Barcode\nAdd a barcode' },
  { id: 'deleteTool', icon: 'deleteTool', title: 'Interactive Delete Tool\nDelete clicked items' },
  sep,
  {
    group: _HKI('PCB origins and points'),
    actions: [
      {
        id: 'gridSetOrigin',
        icon: 'gridSetOrigin',
        title: 'Grid Origin\nPlace the grid origin point',
      },
      {
        id: 'drillOrigin',
        icon: 'drillOrigin',
        title:
          'Drill/Place File Origin\nPlace origin point for drill files and component placement files',
      },
    ],
  },
  {
    id: 'placePoint',
    icon: 'placePoint',
    title: 'Place Point\nAdd reference/snap points',
  },
  {
    id: 'measureTool',
    icon: 'measureTool',
    title: 'Measure Tool (Ctrl+Shift+M)\nInteractively measure distance between points',
  },
];

// The Selection Filter's categories moved to `widgets/panel_selection_filter.tsx`
// with the widget that draws them: PANEL_SELECTION_FILTER is one wx widget that
// both PCB_EDIT_FRAME and FOOTPRINT_EDIT_FRAME dock, and a table under one
// launcher's toolbar module is a table the other launcher cannot reach.

/**
 * `PCB_EDIT_TOOLBAR_SETTINGS::DefaultToolbarConfig`
 * (`pcbnew/toolbars_pcb_editor.cpp:140-410`), keyed by `TOOLBAR_LOC`.
 *
 * pcbnew is the one editor here with all four: `TOOLBAR_LOC::TOP_AUX` is the
 * second row of controls (`:365`), not `std::nullopt` as it is in pl_editor and
 * eeschema.
 */
export const PCB_DEFAULT_TOOLBARS: ToolbarDefaults = {
  LEFT: PCB_LEFT_TOOLBAR,
  RIGHT: PCB_RIGHT_TOOLBAR,
  TOP_MAIN: PCB_TOP_TOOLBAR,
  TOP_AUX: PCB_AUX_TOOLBAR,
};

/**
 * `ComboBoxUnits( aUnits, aValue, aIncludeLabel )` (toolbars_pcb_editor.cpp:608):
 * a size in a combo entry, to KiCad's fixed precision per unit.
 */
export function ComboBoxUnits(aUnits: EdaUnits, aValue: number, aIncludeLabel = true): string {
  let digits: number;

  switch (aUnits) {
    case 'mm':
      digits = 3;
      break;
    case 'mils':
      digits = 2;
      break;
    case 'in':
      digits = 5;
      break;
    default:
      digits = 0;
  }

  let text = toUserUnit(pcbIUScale, aUnits, aValue).toFixed(digits);

  if (aIncludeLabel) text += unitLabelText(aUnits, 'distance');

  return text;
}

/** What a filled `wxChoice` holds: its strings and the selected row. */
export interface SELECT_BOX_CONTENT {
  items: string[];
  selection: number;
}

/**
 * `PCB_EDIT_FRAME::UpdateTrackWidthSelectBox` (toolbars_pcb_editor.cpp:633):
 * the board's pre-defined track widths, in both units. Like upstream it resets
 * an out-of-range width index to 0.
 */
export function TrackWidthSelectBoxContent(
  aSettings: BOARD_DESIGN_SETTINGS,
  aUnits: [EdaUnits, EdaUnits],
  aShowNetclass: boolean,
  aShowEdit: boolean,
): SELECT_BOX_CONTENT {
  const [primaryUnit, secondaryUnit] = aUnits;
  const items: string[] = [];

  if (aShowNetclass) items.push(_('Track: use netclass width'));

  for (let ii = 1; ii < aSettings.m_TrackWidthList.length; ii++) {
    const size = aSettings.m_TrackWidthList[ii]!;
    items.push(
      wxFormat(
        _('Track: %s (%s)'),
        ComboBoxUnits(primaryUnit, size),
        ComboBoxUnits(secondaryUnit, size),
      ),
    );
  }

  if (aShowEdit) {
    items.push('---');
    items.push(_('Edit Pre-defined Sizes...'));
  }

  if (aSettings.GetTrackWidthIndex() >= aSettings.m_TrackWidthList.length)
    aSettings.SetTrackWidthIndex(0);

  // GetTrackWidthIndex() can be < 0 if no board loaded
  // So in this case select the first select box item available (use netclass)
  return { items, selection: Math.max(0, aSettings.GetTrackWidthIndex()) };
}

/** `PCB_EDIT_FRAME::UpdateViaSizeSelectBox` (toolbars_pcb_editor.cpp:676). */
export function ViaSizeSelectBoxContent(
  aSettings: BOARD_DESIGN_SETTINGS,
  aUnits: [EdaUnits, EdaUnits],
  aShowNetclass: boolean,
  aShowEdit: boolean,
): SELECT_BOX_CONTENT {
  const [primaryUnit, secondaryUnit] = aUnits;
  const items: string[] = [];

  if (aShowNetclass) items.push(_('Via: use netclass sizes'));

  for (let ii = 1; ii < aSettings.m_ViasDimensionsList.length; ii++) {
    const viaDimension = aSettings.m_ViasDimensionsList[ii]!;
    const diam = viaDimension.m_Diameter;
    const hole = viaDimension.m_Drill;
    let priStr: string;
    let secStr: string;

    if (hole > 0) {
      priStr = `${ComboBoxUnits(primaryUnit, diam, false)} / ${ComboBoxUnits(primaryUnit, hole, true)}`;
      secStr = `${ComboBoxUnits(secondaryUnit, diam, false)} / ${ComboBoxUnits(secondaryUnit, hole, true)}`;
    } else {
      priStr = ComboBoxUnits(primaryUnit, diam, true);
      secStr = ComboBoxUnits(secondaryUnit, diam, true);
    }

    items.push(wxFormat(_('Via: %s (%s)'), priStr, secStr));
  }

  if (aShowEdit) {
    items.push('---');
    items.push(_('Edit Pre-defined Sizes...'));
  }

  if (aSettings.GetViaSizeIndex() >= aSettings.m_ViasDimensionsList.length)
    aSettings.SetViaSizeIndex(0);

  return { items, selection: Math.max(0, aSettings.GetViaSizeIndex()) };
}

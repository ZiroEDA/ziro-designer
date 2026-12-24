// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/simulator_frame_ui.{h,cpp}` and `legacy_workbook.cpp`: `SIMULATOR_FRAME_UI`, the
 * main user interface for running simulations. Its windows are `simulator_frame_ui_base.tsx`.
 *
 * It contains a workbook with multiple tabs, each tab holding a SIM_PLOT_TAB, a specific simulation
 * command (.TRAN, .AC, etc.), and simulation settings (save all currents, etc.). Each plot can have
 * multiple TRACEs, identified by a signal (V(OUT), I(R2), etc.) and a type. The simulator outputs
 * simple signals in a vector of the same name; complex signals (such as V(OUT) / V(IN)) are stored
 * in vectors of the format "user%d".
 *
 * What asks the simulator something waits for its worker, so those members are async. The ones a
 * user or a timer starts go through SIMULATOR_FRAME::Serialize, which gives them the one-at-a-time
 * order the UI thread gives them upstream; the rest are called from inside such a turn.
 */
import { ADVANCED_CFG } from '@ziroeda/common/advanced_config.js';
import { SaveClipboard } from '@ziroeda/common/clipboard.js';
import { DisplayErrorMessage } from '@ziroeda/common/confirm.js';
import { CombinedMatcherContext, EdaCombinedMatcher } from '@ziroeda/common/eda_pattern_match.js';
import type { EMBEDDED_FILES } from '@ziroeda/common/embedded_files.js';
import { KI_PARAM_ERROR } from '@ziroeda/common/exceptions.js';
import { parseColor4d } from '@ziroeda/common/gal/color4d.js';
import {
  GRID_TRICKS,
  GRIDTRICKS_ID_COPY,
  GRIDTRICKS_ID_DELETE,
  GRIDTRICKS_ID_SELECT,
} from '@ziroeda/common/grid_tricks.js';
import type { KIID } from '@ziroeda/common/kiid.js';
import { NULL_REPORTER } from '@ziroeda/common/reporter.js';
import { DumpJson } from '@ziroeda/common/settings/json_dump.js';
import type { JsonValue } from '@ziroeda/common/settings/json_settings.js';
import { strNumCmp, unescapeString } from '@ziroeda/common/string_utils.js';
import { WX_GRID } from '@ziroeda/common/widgets/wx_grid.js';
import { WorkbookFileExtension } from '@ziroeda/common/wildcards_and_files_ext.js';
import { wxAuiNotebook } from '@ziroeda/wx/aui_notebook.js';
import { wxColourToCss } from '@ziroeda/wx/colour.js';
import {
  wxFileExists,
  wxMakeRelativeTo,
  wxReadFileSync,
  wxWriteFileSync,
} from '@ziroeda/wx/filefn.js';
import {
  wxALIGN_CENTER,
  wxALIGN_LEFT,
  wxEVT_GRID_CELL_CHANGED,
  wxGridCellAttr,
  wxGridCellBoolRenderer,
  type wxGridCellCoords,
  wxGridCellRenderer,
  type wxGridEvent,
} from '@ziroeda/wx/grid.js';
import { type wxMenu, type wxMenuEvent, wxID_OK } from '@ziroeda/wx/menu.js';
import { wxSplitterWindow } from '@ziroeda/wx/splitter_window.js';
import { wxTextCtrl } from '@ziroeda/wx/textctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import { type wxEvent, wxEvtHandler, wxQueueEvent, wxTimer } from '@ziroeda/wx/wx_event.js';
import { wxSearchCtrl } from '@ziroeda/wx/wx_search_ctrl.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import type { EeschemaSettings } from '../eeschema_settings.js';
import {
  NETLIST_EXPORTER_SPICE,
  OPTION_ADJUST_INCLUDE_PATHS,
  OPTION_ADJUST_PASSIVE_VALS,
  OPTION_DEFAULT_FLAGS,
  OPTION_SAVE_ALL_CURRENTS,
  OPTION_SAVE_ALL_DISSIPATIONS,
  OPTION_SAVE_ALL_EVENTS,
  OPTION_SAVE_ALL_VOLTAGES,
} from '../netlist_exporters/netlist_exporter_spice.js';
import type { SCH_EDIT_FRAME } from '../sch_edit_frame.js';
import type { SCH_SHEET_PATH } from '../sch_sheet_path.js';
import { SCH_SYMBOL } from '../sch_symbol.js';
import { RUN_MODE, TUNER_SLIDER } from '../widgets/tuner_slider.js';
import { SIM_LIB_MGR } from './sim_lib_mgr.js';
import { SIM_PLOT_COLORS } from './sim_plot_colors.js';
import { CURSOR, EVT_SIM_CURSOR_UPDATE, SIM_PLOT_TAB, type TRACE } from './sim_plot_tab.js';
import type { SIM_PREFERENCES } from './sim_preferences.js';
import { SIM_NOPLOT_TAB, SIM_TAB } from './sim_tab.js';
import {
  SIM_TYPE,
  type SIM_TRACE_TYPE,
  SPT_AC_GAIN,
  SPT_AC_PHASE,
  SPT_CURRENT,
  SPT_LIN_FREQUENCY,
  SPT_POWER,
  SPT_SP_AMP,
  SPT_SWEEP,
  SPT_TIME,
  SPT_UNKNOWN,
  SPT_VOLTAGE,
  SPT_Y_AXIS_MASK,
  simUpdateEvent,
} from './sim_types.js';
import type { SIMULATOR_FRAME } from './simulator_frame.js';
import { SPICE_CIRCUIT_MODEL } from './spice_circuit_model.js';
import type { SPICE_GENERATOR } from './spice_generator.js';
import { SPICE_SIMULATOR } from './spice_simulator.js';
import { SPICE_VALUE, SPICE_VALUE_FORMAT } from './spice_value.js';

export enum SIGNALS_GRID_COLUMNS {
  COL_SIGNAL_NAME = 0,
  COL_SIGNAL_SHOW,
  COL_SIGNAL_COLOR,
  COL_CURSOR_1,
  COL_CURSOR_2,
}

export enum CURSORS_GRID_COLUMNS {
  COL_CURSOR_NAME = 0,
  COL_CURSOR_SIGNAL,
  COL_CURSOR_X,
  COL_CURSOR_Y,
}

export enum MEASUREMENTS_GRID_COLUMNS {
  COL_MEASUREMENT = 0,
  COL_MEASUREMENT_VALUE,
  COL_MEASUREMENT_FORMAT,
}

const { COL_SIGNAL_NAME, COL_SIGNAL_SHOW, COL_SIGNAL_COLOR, COL_CURSOR_1, COL_CURSOR_2 } =
  SIGNALS_GRID_COLUMNS;
const { COL_CURSOR_NAME, COL_CURSOR_SIGNAL, COL_CURSOR_X, COL_CURSOR_Y } = CURSORS_GRID_COLUMNS;
const { COL_MEASUREMENT, COL_MEASUREMENT_VALUE, COL_MEASUREMENT_FORMAT } =
  MEASUREMENTS_GRID_COLUMNS;

/** `COL_CURSOR_1` is cursor 1, and every column after it the next one. */
const cursorOfColumn = (aCol: number): number => aCol - 2;
const columnOfCursor = (aCursorId: number): number => aCursorId + 2;

enum MYID {
  MEASURE_MIN = 1101, // GRIDTRICKS_FIRST_CLIENT_ID
  MEASURE_MAX,
  MEASURE_AVG,
  MEASURE_RMS,
  MEASURE_PP,
  MEASURE_MIN_AT,
  MEASURE_MAX_AT,
  MEASURE_INTEGRAL,
  FOURIER,
  FORMAT_VALUE,
  DELETE_MEASUREMENT,
}

const MEASURE_FUNCTIONS: Partial<Record<number, string>> = {
  [MYID.MEASURE_MIN]: 'MIN',
  [MYID.MEASURE_MAX]: 'MAX',
  [MYID.MEASURE_AVG]: 'AVG',
  [MYID.MEASURE_RMS]: 'RMS',
  [MYID.MEASURE_PP]: 'PP',
  [MYID.MEASURE_MIN_AT]: 'MIN_AT',
  [MYID.MEASURE_MAX_AT]: 'MAX_AT',
  [MYID.MEASURE_INTEGRAL]: 'INTEG',
};

/** 20 frames/second. */
const REFRESH_INTERVAL = 50;

/** What a grid cell showing a colour draws with (`GRID_CELL_COLOR_RENDERER`). */
export class SIGNAL_COLOR_RENDERER extends wxGridCellRenderer {}

/** The rows of every selected cell in \a aCol, blocks first, then single cells. */
function selectedRows(aGrid: WX_GRID, aCol: number): number[] {
  const rows: number[] = [];
  const topLeft = aGrid.GetSelectionBlockTopLeft();
  const bottomRight = aGrid.GetSelectionBlockBottomRight();

  topLeft.forEach((cell: wxGridCellCoords, i: number) => {
    if (cell.GetCol() !== aCol) return;

    for (let j = cell.GetRow(); j <= bottomRight[i]!.GetRow(); j++) rows.push(j);
  });

  for (const cell of aGrid.GetSelectedCells()) if (cell.GetCol() === aCol) rows.push(cell.GetRow());

  return rows;
}

export class SIGNALS_GRID_TRICKS extends GRID_TRICKS {
  private m_menuRow = 0;
  private m_menuCol = 0;

  constructor(
    private readonly m_parent: SIMULATOR_FRAME_UI,
    aGrid: WX_GRID,
  ) {
    super(aGrid);
  }

  protected override showPopupMenu(aMenu: wxMenu, aEvent: wxGridEvent): void {
    const panel = this.m_parent.GetCurrentSimTab();

    if (!panel) return;

    this.m_menuRow = aEvent.GetRow();
    this.m_menuCol = aEvent.GetCol();

    const simType = panel.GetSimType();
    const { ST_TRAN, ST_AC, ST_DC, ST_SP } = SIM_TYPE;

    if (this.m_menuCol === COL_SIGNAL_NAME) {
      if (!this.m_grid.IsInSelection(this.m_menuRow, this.m_menuCol)) this.m_grid.ClearSelection();

      this.m_grid.SetGridCursor(this.m_menuRow, this.m_menuCol);

      if (![ST_TRAN, ST_AC, ST_DC, ST_SP].includes(simType)) return;

      aMenu.Append(MYID.MEASURE_MIN, _('Measure Min'));
      aMenu.Append(MYID.MEASURE_MAX, _('Measure Max'));
      aMenu.Append(MYID.MEASURE_AVG, _('Measure Average'));
      aMenu.Append(MYID.MEASURE_RMS, _('Measure RMS'));
      aMenu.Append(MYID.MEASURE_PP, _('Measure Peak-to-peak'));

      if (simType === ST_AC || simType === ST_SP) {
        aMenu.Append(MYID.MEASURE_MIN_AT, _('Measure Frequency of Min'));
        aMenu.Append(MYID.MEASURE_MAX_AT, _('Measure Frequency of Max'));
      } else {
        aMenu.Append(MYID.MEASURE_MIN_AT, _('Measure Time of Min'));
        aMenu.Append(MYID.MEASURE_MAX_AT, _('Measure Time of Max'));
      }

      aMenu.Append(MYID.MEASURE_INTEGRAL, _('Measure Integral'));

      if (simType === ST_TRAN) {
        aMenu.AppendSeparator();
        aMenu.Append(MYID.FOURIER, _('Perform Fourier Analysis...'));
      }

      aMenu.AppendSeparator();
      aMenu.Append(GRIDTRICKS_ID_COPY, `${_('Copy Signal Name')}\tCtrl+C`);

      aMenu.AppendSeparator();
      aMenu.Append(GRIDTRICKS_ID_SELECT, _('Create new cursor...'));
    } else {
      aMenu.Append(GRIDTRICKS_ID_SELECT, _('Create new cursor...'));

      if (this.m_menuCol > COL_CURSOR_2) {
        const msg = this.m_grid.GetColLabelValue(this.m_grid.GetNumberCols() - 1);

        aMenu.AppendSeparator();
        aMenu.Append(GRIDTRICKS_ID_DELETE, wxFormat(_('Delete %s...'), msg));
      }
    }

    this.m_grid.PopupMenu(aMenu, (aId) => this.onPopupSelection(aId));
  }

  protected override doPopupSelection(aEvent: wxMenuEvent): void {
    const signals = selectedRows(this.m_grid, COL_SIGNAL_NAME).map((row) =>
      this.m_grid.GetCellValue(row, COL_SIGNAL_NAME),
    );

    if (signals.length < 1) signals.push(this.m_grid.GetCellValue(this.m_menuRow, this.m_menuCol));

    const id = aEvent.GetId();
    const func = MEASURE_FUNCTIONS[id];

    if (func !== undefined) {
      void this.m_parent.Serialize(async () => {
        for (const signal of signals) await this.addMeasurement(func, signal);
      });
    } else if (id === MYID.FOURIER) {
      void this.doFourier(signals);
    } else if (id === GRIDTRICKS_ID_COPY) {
      SaveClipboard(signals.join('\r'));
    } else if (id === GRIDTRICKS_ID_SELECT) {
      this.m_parent.CreateNewCursor();
    } else if (id === GRIDTRICKS_ID_DELETE) {
      this.m_parent.DeleteCursor();
    }
  }

  private async addMeasurement(aCmd: string, aSignal: string): Promise<void> {
    let signal = aSignal;

    if (signal.endsWith(_(' (phase)'))) return;

    for (const suffix of [_(' (gain)'), _(' (amplitude)')]) {
      if (signal.endsWith(suffix)) {
        // Upstream cuts 7 characters off both, which leaves half of " (amplitude)" behind
        signal = signal.slice(0, -suffix.length);

        if (signal.toUpperCase().startsWith('V(')) signal = `vdb${signal.slice(1)}`;

        break;
      }
    }

    await this.m_parent.AddMeasurement(`${aCmd} ${signal}`);
  }

  private async doFourier(aSignals: readonly string[]): Promise<void> {
    const title =
      aSignals.length === 1
        ? wxFormat(_('Fourier Analysis of %s'), aSignals[0]!)
        : _('Fourier Analyses of Multiple Signals');
    const answer = await this.m_parent.TextEntry(_('Fundamental frequency:'), title, '1K');

    if (answer === null) return;

    await this.m_parent.Serialize(async () => {
      for (const signal of aSignals) await this.m_parent.DoFourier(signal, answer || '1K');
    });
  }
}

export class CURSORS_GRID_TRICKS extends GRID_TRICKS {
  private m_menuRow = 0;
  private m_menuCol = 0;

  constructor(
    private readonly m_parent: SIMULATOR_FRAME_UI,
    aGrid: WX_GRID,
  ) {
    super(aGrid);
  }

  protected override showPopupMenu(aMenu: wxMenu, aEvent: wxGridEvent): void {
    this.m_menuRow = aEvent.GetRow();
    this.m_menuCol = aEvent.GetCol();

    if (this.m_menuCol === COL_CURSOR_X || this.m_menuCol === COL_CURSOR_Y) {
      const msg = this.m_grid.GetColLabelValue(this.m_menuCol);

      aMenu.Append(MYID.FORMAT_VALUE, wxFormat(_('Format %s...'), msg));
      aMenu.AppendSeparator();
    }

    super.showPopupMenu(aMenu, aEvent);
  }

  protected override doPopupSelection(aEvent: wxMenuEvent): void {
    if (aEvent.GetId() === MYID.FORMAT_VALUE) void this.formatValue();
    else super.doPopupSelection(aEvent);
  }

  private getSignalName(aRow: number): string {
    return this.m_grid.GetCellValue(aRow, COL_CURSOR_SIGNAL).replace(/\[2 - 1\]$/, '');
  }

  private async formatValue(): Promise<void> {
    const menuRow = this.m_menuRow;
    const axis = this.m_menuCol - COL_CURSOR_X;
    const format = this.m_parent.GetCursorFormat(menuRow, axis).clone();

    if (!(await this.m_parent.FormatValueDialog(format))) return;

    for (let row = 0; row < this.m_grid.GetNumberRows(); ++row) {
      if (this.getSignalName(row) === this.getSignalName(menuRow))
        this.m_parent.SetCursorFormat(row, axis, format.clone());
    }
  }
}

export class MEASUREMENTS_GRID_TRICKS extends GRID_TRICKS {
  private m_menuRow = 0;
  private m_menuCol = 0;

  constructor(
    private readonly m_parent: SIMULATOR_FRAME_UI,
    aGrid: WX_GRID,
  ) {
    super(aGrid);
  }

  protected override showPopupMenu(aMenu: wxMenu, aEvent: wxGridEvent): void {
    this.m_menuRow = aEvent.GetRow();
    this.m_menuCol = aEvent.GetCol();

    if (!this.m_grid.IsInSelection(this.m_menuRow, this.m_menuCol)) this.m_grid.ClearSelection();

    this.m_grid.SetGridCursor(this.m_menuRow, this.m_menuCol);

    if (this.m_menuCol === COL_MEASUREMENT_VALUE)
      aMenu.Append(MYID.FORMAT_VALUE, _('Format Value...'));

    if (this.m_menuRow < this.m_grid.GetNumberRows() - 1)
      aMenu.Append(MYID.DELETE_MEASUREMENT, _('Delete Measurement'));

    aMenu.AppendSeparator();

    super.showPopupMenu(aMenu, aEvent);
  }

  protected override doPopupSelection(aEvent: wxMenuEvent): void {
    if (aEvent.GetId() === MYID.FORMAT_VALUE) {
      void this.formatValue();
    } else if (aEvent.GetId() === MYID.DELETE_MEASUREMENT) {
      const measurements = selectedRows(this.m_grid, COL_MEASUREMENT);

      if (measurements.length < 1) measurements.push(this.m_menuRow);

      // When deleting a row, we'll change the indexes.
      // To avoid problems, we can start with the highest indexes.
      for (const row of measurements.sort((a, b) => b - a)) this.m_parent.DeleteMeasurement(row);

      this.m_grid.ClearSelection();

      this.m_parent.OnModify();
    } else {
      super.doPopupSelection(aEvent);
    }
  }

  private async formatValue(): Promise<void> {
    const row = this.m_menuRow;
    const format = this.m_parent.GetMeasureFormat(row);

    if (!(await this.m_parent.FormatValueDialog(format))) return;

    await this.m_parent.Serialize(async () => {
      this.m_parent.SetMeasureFormat(row, format);
      await this.m_parent.UpdateMeasurement(row);
      this.m_parent.OnModify();
    });
  }
}

/** Voltages first, then by name. */
export function sortSignals(aSignals: string[]): string[] {
  const isVoltage = (aSignal: string): boolean => aSignal.toUpperCase().startsWith('V');

  return aSignals.sort((lhs, rhs) =>
    isVoltage(lhs) !== isVoltage(rhs)
      ? isVoltage(lhs)
        ? -1
        : 1
      : strNumCmp(lhs, rhs, true /* ignore case */),
  );
}

const vectorNameFromSignalId = (aUserDefinedSignalId: number): string =>
  `user${aUserDefinedSignalId}`;

/** `wxStringTokenizer( aText, aDelimiters, wxTOKEN_STRTOK )` */
const tokenize = (aText: string, aDelimiters: RegExp): string[] =>
  aText.split(aDelimiters).filter((token) => token !== '');

/** Both halves of what an AC or S-parameter analysis gives for one signal; else the signal alone. */
function subTypes(aSimType: SIM_TYPE, aTraceType: number): number[] {
  if (aSimType === SIM_TYPE.ST_AC) return [aTraceType | SPT_AC_GAIN, aTraceType | SPT_AC_PHASE];
  if (aSimType === SIM_TYPE.ST_SP) return [aTraceType | SPT_SP_AMP, aTraceType | SPT_AC_PHASE];
  return [aTraceType];
}

/** A signal as the grid lists it for that analysis. */
function signalVariants(aSimType: SIM_TYPE, aSignal: string): string[] {
  if (aSimType === SIM_TYPE.ST_AC) return [aSignal + _(' (gain)'), aSignal + _(' (phase)')];
  if (aSimType === SIM_TYPE.ST_SP) return [aSignal + _(' (amplitude)'), aSignal + _(' (phase)')];
  return [aSignal];
}

/**
 * `applyUserDefinedSignals`' quoteNetNames: SPICE expressions need quoted versions of the netnames
 * since KiCad allows '-' and '/' in netnames.
 */
export function quoteNetNames(aExpression: string, aNetnames: Iterable<string>): string {
  const mask = new Array<boolean>(aExpression.length).fill(false);

  for (const netname of aNetnames) {
    if (netname === '') continue;

    for (
      let pos = aExpression.indexOf(netname);
      pos !== -1;
      pos = aExpression.indexOf(netname, pos + 1)
    ) {
      mask.fill(true, pos, pos + netname.length); // Mark the positions of the netname
    }
  }

  for (let i = 0; i < aExpression.length; ++i) {
    if (!mask[i] || (i > 0 && mask[i - 1])) continue;

    for (let j = i + 1; j < aExpression.length; ++j) {
      if (mask[j]) continue;
      if (!/[0-9A-Za-z_/+\-~.]/.test(aExpression[j]!)) break;

      mask[j] = true;
    }
  }

  let quotedNetnames = '';
  let startQuote = true;

  // put quotes around all the positions that were found above
  for (let i = 0; i < aExpression.length; i++) {
    if (mask[i] === startQuote) {
      quotedNetnames += '"';
      startQuote = !startQuote;
    }

    quotedNetnames += aExpression[i];
  }

  return startQuote ? quotedNetnames : `${quotedNetnames}"`;
}

interface MULTI_RUN_TRACE {
  xValues: ArrayLike<number>;
  yValues: (ArrayLike<number> | undefined)[];
}

/** `MULTI_RUN_STEP::overrides`: what each tuner is set to for one run. */
type MULTI_RUN_STEP = Map<TUNER_SLIDER, number>;

/** The X vector of a refresh, asked for once and shared by its traces. */
interface DATA_X {
  data?: Float64Array;
}

/** Keys the workbook writes from a C++ `double`. */
const WORKBOOK_DOUBLE_KEYS: ReadonlySet<string> = new Set(['position', 'min', 'max']);

type JsonObject = { [key: string]: JsonValue };

/** A workbook member of the type it must be; upstream's json throws `type_error` alike. */
function member(aJson: JsonValue | undefined, aKey: string, aType: 'string'): string;
function member(aJson: JsonValue | undefined, aKey: string, aType: 'number'): number;
function member(aJson: JsonValue | undefined, aKey: string, aType: 'boolean'): boolean;
function member(aJson: JsonValue | undefined, aKey: string, aType: string): unknown {
  const value = (aJson as JsonObject | undefined)?.[aKey];

  if (typeof value !== aType) throw new TypeError(`workbook: ${aKey} is not a ${aType}`);

  return value;
}

const list = (aJson: JsonValue | undefined): JsonValue[] => (Array.isArray(aJson) ? aJson : []);

const readOnlyAttr = (): wxGridCellAttr => {
  const attr = new wxGridCellAttr();
  attr.SetReadOnly();
  return attr;
};

/** A check box; read-only: not really; we delegate interactivity to GRID_TRICKS. */
const checkAttr = (): wxGridCellAttr => {
  const attr = readOnlyAttr();
  attr.SetRenderer(new wxGridCellBoolRenderer());
  attr.SetAlignment(wxALIGN_CENTER, wxALIGN_CENTER);
  return attr;
};

const colorAttr = (): wxGridCellAttr => {
  const attr = new wxGridCellAttr();
  attr.SetRenderer(new SIGNAL_COLOR_RENDERER());
  attr.SetAlignment(wxALIGN_CENTER, wxALIGN_CENTER);
  attr.SetReadOnly(false);
  return attr;
};

function makeGrid(
  aRows: number,
  aColumns: readonly (readonly [aLabel: string, aWidth: number])[],
): WX_GRID {
  const grid = new WX_GRID();

  grid.CreateGrid(aRows, aColumns.length);
  aColumns.forEach(([label, width], col) => {
    grid.SetColLabelValue(col, label);
    grid.SetColSize(col, width);
  });
  grid.SetDefaultCellAlignment(wxALIGN_LEFT, wxALIGN_CENTER);

  return grid;
}

export class SIMULATOR_FRAME_UI extends wxEvtHandler {
  m_SuppressGridEvents = 0;

  // simulator_frame_ui_base.cpp's windows
  readonly m_splitterLeftRight = new wxSplitterWindow('vertical', 700);
  readonly m_splitterPlotAndConsole = new wxSplitterWindow('horizontal', 500);
  readonly m_splitterSignals = new wxSplitterWindow('horizontal', 0);
  readonly m_splitterCursors = new wxSplitterWindow('horizontal', 0);
  readonly m_splitterMeasurements = new wxSplitterWindow('horizontal', 0);
  readonly m_plotNotebook = new wxAuiNotebook<SIM_TAB>();
  readonly m_simConsole = new wxTextCtrl();
  readonly m_filter = new wxSearchCtrl();
  readonly m_signalsGrid: WX_GRID;
  readonly m_cursorsGrid: WX_GRID;
  readonly m_measurementsGrid: WX_GRID;
  readonly m_signalsGridTricks: GRID_TRICKS;
  readonly m_cursorsGridTricks: GRID_TRICKS;
  readonly m_measurementsGridTricks: GRID_TRICKS;

  private m_signals: string[] = [];
  private m_userDefinedSignals = new Map<number, string>();
  private m_tuners: TUNER_SLIDER[] = [];
  private m_tunerOverrides: MULTI_RUN_STEP = new Map();
  private readonly m_multiRunState = {
    active: false,
    tuners: [] as TUNER_SLIDER[],
    steps: [] as MULTI_RUN_STEP[],
    currentStep: 0,
    storedSteps: 0,
    storePending: false,
    traces: new Map<string, MULTI_RUN_TRACE>(),
  };
  private readonly m_netnames = new Set<string>();
  /** Cursors 1 and 2, their difference, then cursor 3 and on: [X, Y]. */
  private m_cursorFormatsDyn: [SPICE_VALUE_FORMAT, SPICE_VALUE_FORMAT][] = [];
  private m_darkMode = true;
  private m_plotNumber = 0;
  private readonly m_refreshTimer = new wxTimer(() => void this.onRefreshTimer());
  private m_preferences: SIM_PREFERENCES;
  /** One past the last cursor in m_signalsGrid. */
  private m_customCursorsCnt = 3;
  private m_onTuners: (() => void) | null = null;

  constructor(
    private readonly m_simulatorFrame: SIMULATOR_FRAME,
    private readonly m_schematicFrame: SCH_EDIT_FRAME,
    aSettings: EeschemaSettings['simulator'],
  ) {
    super();

    this.m_splitterPlotAndConsole.SetSashGravity(0.8);
    this.m_splitterPlotAndConsole.SetMinimumPaneSize(50);
    this.m_splitterLeftRight.SetSashGravity(0.7);
    this.m_splitterLeftRight.SetMinimumPaneSize(50);
    this.m_splitterSignals.SetSashGravity(0.5);
    this.m_splitterSignals.SetMinimumPaneSize(20);
    this.m_splitterCursors.SetSashGravity(0.2);
    this.m_splitterCursors.SetMinimumPaneSize(20);
    this.m_splitterMeasurements.SetSashGravity(0.2);
    this.m_splitterMeasurements.SetMinimumPaneSize(20);

    this.m_signalsGrid = makeGrid(0, [
      [_('Signal'), 207],
      [_('Plot'), 33],
      [_('Color'), 38],
      [_('Cursor 1'), 55],
      [_('Cursor 2'), 55],
    ]);
    this.m_cursorsGrid = makeGrid(0, [
      [_('Cursor'), 45],
      [_('Signal'), 162],
      [_('Time'), 90],
      [_('Value'), 90],
    ]);
    this.m_measurementsGrid = makeGrid(1, [
      [_('Measurement'), 297],
      [_('Value'), 90],
      [_('Format'), 0],
    ]);

    // Get the previous size and position of windows:
    this.m_preferences = aSettings;
    this.LoadSettings(aSettings);

    this.m_filter.SetDescriptiveText(_('Filter'));
    this.m_filter.BindText(() => this.OnFilterText());

    this.m_signalsGridTricks = new SIGNALS_GRID_TRICKS(this, this.m_signalsGrid);
    this.m_cursorsGridTricks = new CURSORS_GRID_TRICKS(this, this.m_cursorsGrid);
    this.m_measurementsGridTricks = new MEASUREMENTS_GRID_TRICKS(this, this.m_measurementsGrid);

    this.m_signalsGrid.SetColAttr(COL_SIGNAL_NAME, readOnlyAttr());
    this.m_cursorsGrid.SetColAttr(COL_CURSOR_NAME, readOnlyAttr());
    this.m_cursorsGrid.SetColAttr(COL_CURSOR_SIGNAL, readOnlyAttr());
    this.m_cursorsGrid.SetColAttr(COL_CURSOR_Y, readOnlyAttr());
    this.m_measurementsGrid.SetColAttr(COL_MEASUREMENT_VALUE, readOnlyAttr());

    this.CustomCursorsInit();

    // Prepare the color list to plot traces
    SIM_PLOT_COLORS.FillDefaultColorList(this.m_darkMode);

    this.Connect(EVT_SIM_CURSOR_UPDATE, () => this.onPlotCursorUpdate());
    this.m_signalsGrid.Connect(wxEVT_GRID_CELL_CHANGED, (e: wxGridEvent) =>
      this.onSignalsGridCellChanged(e),
    );
    this.m_cursorsGrid.Connect(wxEVT_GRID_CELL_CHANGED, (e: wxGridEvent) =>
      this.onCursorsGridCellChanged(e),
    );
    this.m_measurementsGrid.Connect(
      wxEVT_GRID_CELL_CHANGED,
      (e: wxGridEvent) => void this.Serialize(() => this.onMeasurementsGridCellChanged(e)),
    );
  }

  /** What no handler here takes goes to the frame, as a wxCommandEvent does. */
  override ProcessEvent(aEvent: wxEvent): boolean {
    return super.ProcessEvent(aEvent) || this.m_simulatorFrame.ProcessEvent(aEvent);
  }

  /** `~SIMULATOR_FRAME_UI` */
  Destroy(): void {
    this.m_refreshTimer.Stop();
  }

  Serialize<T>(aWork: () => Promise<T>): Promise<T> {
    return this.m_simulatorFrame.Serialize(aWork);
  }

  /** `WX_TEXT_ENTRY_DIALOG`: null when cancelled. */
  TextEntry(aMessage: string, aCaption: string, aValue: string): Promise<string | null> {
    return this.m_simulatorFrame.TextEntryDialog(aMessage, aCaption, aValue);
  }

  /** `DIALOG_SIM_FORMAT_VALUE`: whether OK; \a aFormat then holds the answer. */
  async FormatValueDialog(aFormat: SPICE_VALUE_FORMAT): Promise<boolean> {
    return (
      (await this.m_simulatorFrame.ShowModalDialog('DIALOG_SIM_FORMAT_VALUE', aFormat)) === wxID_OK
    );
  }

  private async onRefreshTimer(): Promise<void> {
    await this.Serialize(async () => {
      // A run that ended while this waited its turn has its own, final, refresh
      if (this.simulator().IsRunning()) await this.OnSimRefresh(false);
    });

    if (this.simulator().IsRunning()) this.m_refreshTimer.Start(REFRESH_INTERVAL, true);
  }

  // ---- cursors -------------------------------------------------------------------------------

  private static newCursorFormat(): [SPICE_VALUE_FORMAT, SPICE_VALUE_FORMAT] {
    return [new SPICE_VALUE_FORMAT(3, '~s'), new SPICE_VALUE_FORMAT(3, '~V')];
  }

  /** Init handler for custom cursors; the built-in ones are 1 and 2. */
  private CustomCursorsInit(): void {
    this.m_cursorFormatsDyn = [0, 1, 2].map(() => SIMULATOR_FRAME_UI.newCursorFormat());
    this.m_customCursorsCnt = 3;
  }

  /** Creates a column at the end of m_signalsGrid named "Cursor n" ( n = m_customCursorsCnt ). */
  CreateNewCursor(): void {
    this.m_cursorFormatsDyn.push(SIMULATOR_FRAME_UI.newCursorFormat());

    const cols = this.m_signalsGrid.GetNumberCols();

    this.m_signalsGrid.InsertCols(cols, 1);
    this.m_signalsGrid.SetColLabelValue(cols, `${_('Cursor ')}${this.m_customCursorsCnt}`);

    this.m_customCursorsCnt++;

    this.updateSignalsGrid();
    this.updatePlotCursors();
    this.OnModify();
  }

  /** Deletes the last m_signalsGrid "Cursor n" column. */
  DeleteCursor(): void {
    const col = this.m_signalsGrid.GetNumberCols() - 1;

    if (col <= COL_CURSOR_2) return;

    // Now we need to find the active cursor and deactivate before removing the column
    const plotTab = this.currentPlotTab();

    for (const [, trace] of plotTab?.GetTraces() ?? [])
      plotTab!.DisableCursor(trace, cursorOfColumn(col));

    this.m_signalsGrid.DeleteCols(col, 1);
    this.m_cursorFormatsDyn.pop();
    this.m_customCursorsCnt--;
    this.m_plotNotebook.Refresh();
    this.updateSignalsGrid();
    this.updatePlotCursors();
    this.OnModify();
  }

  ShowChangedLanguage(): void {
    for (let ii = 0; ii < this.m_plotNotebook.GetPageCount(); ++ii) {
      const simTab = this.m_plotNotebook.GetPage(ii);

      simTab.OnLanguageChanged();
      this.m_plotNotebook.SetPageText(
        ii,
        SIMULATOR_FRAME_UI.pageTitle(ii + 1, simTab.GetSimType()),
      );
    }

    this.m_filter.SetDescriptiveText(_('Filter'));

    this.m_signalsGrid.SetColLabelValue(COL_SIGNAL_NAME, _('Signal'));
    this.m_signalsGrid.SetColLabelValue(COL_SIGNAL_SHOW, _('Plot'));
    this.m_signalsGrid.SetColLabelValue(COL_SIGNAL_COLOR, _('Color'));
    this.m_signalsGrid.SetColLabelValue(COL_CURSOR_1, _('Cursor 1'));
    this.m_signalsGrid.SetColLabelValue(COL_CURSOR_2, _('Cursor 2'));

    this.m_cursorsGrid.SetColLabelValue(COL_CURSOR_NAME, _('Cursor'));
    this.m_cursorsGrid.SetColLabelValue(COL_CURSOR_SIGNAL, _('Signal'));
    this.m_cursorsGrid.SetColLabelValue(COL_CURSOR_X, _('Time'));
    this.m_cursorsGrid.SetColLabelValue(COL_CURSOR_Y, _('Value'));
    this.updatePlotCursors();
    this.m_onTuners?.();
  }

  // ---- settings ------------------------------------------------------------------------------

  LoadSettings(aCfg: EeschemaSettings['simulator']): void {
    // Subwindow sizes should be > 0
    const sashes: [wxSplitterWindow, number][] = [
      [this.m_splitterLeftRight, aCfg.plot_panel_width],
      [this.m_splitterPlotAndConsole, aCfg.plot_panel_height],
      [this.m_splitterSignals, aCfg.signal_panel_height],
      [this.m_splitterCursors, aCfg.cursors_panel_height],
      [this.m_splitterMeasurements, aCfg.measurements_panel_height],
    ];

    for (const [splitter, position] of sashes) if (position > 0) splitter.SetSashPosition(position);

    this.m_darkMode = !aCfg.white_background;
    this.m_preferences = aCfg;
  }

  SaveSettings(aCfg: EeschemaSettings['simulator']): void {
    aCfg.plot_panel_width = this.m_splitterLeftRight.GetSashPosition();
    aCfg.plot_panel_height = this.m_splitterPlotAndConsole.GetSashPosition();
    aCfg.signal_panel_height = this.m_splitterSignals.GetSashPosition();
    aCfg.cursors_panel_height = this.m_splitterCursors.GetSashPosition();
    aCfg.measurements_panel_height = this.m_splitterMeasurements.GetSashPosition();
    aCfg.white_background = !this.m_darkMode;
  }

  /** Called when settings are changed via the common Preferences dialog. */
  ApplyPreferences(aPrefs: SIM_PREFERENCES): void {
    this.m_preferences = aPrefs;

    for (const simTab of this.tabs()) simTab.ApplyPreferences(aPrefs);
  }

  /**
   * Load the currently active workbook stored in the project settings. If there is none, make a
   * tab for the simulation command the schematic states.
   */
  async InitWorkbook(): Promise<void> {
    const settings = this.simulator().Settings()!;
    const workbookFilename = settings.GetWorkbookFilename();
    let loadFromSchematic = false;

    if (workbookFilename !== '') {
      const name = workbookFilename.slice(workbookFilename.lastIndexOf('/') + 1);
      const filename = this.m_schematicFrame.Prj().AbsolutePath(name);

      if (!wxFileExists(filename)) {
        this.m_simulatorFrame
          .GetInfoBar()
          ?.ShowMessageFor(
            wxFormat(
              _("Workbook file '%s' not found. Loading simulation settings from schematic."),
              filename,
            ),
            8000,
            'warning',
          );

        settings.SetWorkbookFilename('');
        loadFromSchematic = true;
      } else if (!(await this.LoadWorkbook(filename))) {
        settings.SetWorkbookFilename('');
      }
    } else {
      loadFromSchematic = true;
    }

    if (loadFromSchematic && (await this.m_simulatorFrame.LoadSimulator('', 0))) {
      const schTextSimCommand = this.circuitModel().GetSchTextSimCommand();

      if (schTextSimCommand !== '') {
        const simTab = await this.NewSimTab(schTextSimCommand);
        simTab.SetSimOptions(OPTION_DEFAULT_FLAGS);
      }

      this.rebuildSignalsList();
      this.rebuildSignalsGrid();
    }
  }

  // ---- the signals ---------------------------------------------------------------------------

  /** Rebuild the filtered list of signals in the signals grid. */
  private rebuildSignalsGrid(): void {
    this.suppressGridEvents(() => {
      this.m_signalsGrid.ClearRows();

      const plotPanel = this.currentPlotTab();

      if (!plotPanel) return;

      const simType = plotPanel.GetSimType();
      let signals: string[];

      if (simType === SIM_TYPE.ST_FFT) {
        const tokens = tokenize(plotPanel.GetSimCommand(), /[ \t\r\n]+/);
        const fft = tokens.findIndex((token) => token.toLowerCase() === 'fft');

        signals = fft === -1 ? [] : tokens.slice(fft + 1);
      } else {
        // NB: m_signals are already broken out into gain/phase, but m_userDefinedSignals are
        // as the user typed them
        signals = [...this.m_signals];

        for (const [, signal] of this.userSignals())
          signals.push(...signalVariants(simType, signal));

        sortSignals(signals);
      }

      const matcher = new EdaCombinedMatcher(
        (this.m_filter.GetValue() || '*').toUpperCase(),
        CombinedMatcherContext.SIGNAL,
      );

      for (const signal of signals) {
        if (matcher.find(signal.toUpperCase()) < 0) continue;

        const row = this.m_signalsGrid.GetNumberRows();

        this.m_signalsGrid.AppendRows(1);
        this.m_signalsGrid.SetCellValue(row, COL_SIGNAL_NAME, signal);
        this.updateSignalsGridRow(row);
      }
    });
  }

  /** Rebuild the list of signals available from the netlist (not the filtered one). */
  private rebuildSignalsList(): void {
    this.m_signals = [];

    const { ST_AC, ST_DC, ST_FFT, ST_NOISE, ST_SP, ST_TRAN, ST_UNKNOWN } = SIM_TYPE;
    const options = this.m_simulatorFrame.GetCurrentOptions();
    let simType = this.m_simulatorFrame.GetCurrentSimType();

    if (simType === ST_UNKNOWN) simType = ST_TRAN;

    const model = this.circuitModel();
    const addSignal = (aSignalName: string): void => {
      this.m_signals.push(...signalVariants(simType, aSignalName));
    };
    /** Every item that has a model, with what writes it. */
    const forEachItem = (
      aVisit: (
        aItem: ReturnType<SPICE_CIRCUIT_MODEL['GetItems']>[number],
        aModel: NonNullable<ReturnType<SPICE_CIRCUIT_MODEL['GetItems']>[number]['model']>,
        aGenerator: SPICE_GENERATOR,
      ) => void,
    ): void => {
      for (const item of model.GetItems())
        if (item.model) aVisit(item, item.model, item.model.SpiceGenerator());
    };

    if (options & OPTION_SAVE_ALL_VOLTAGES && [ST_TRAN, ST_DC, ST_AC, ST_FFT].includes(simType)) {
      for (const net of model.GetNets()) {
        // netnames are escaped (can contain "{slash}" for '/') Unscape them:
        const netname = NETLIST_EXPORTER_SPICE.ConvertToSpiceMarkup(unescapeString(net));

        // "unconnected-(" in SPICE markup
        if (netname === 'GND' || netname === '0' || netname.startsWith('unconnected-_')) continue;

        this.m_netnames.add(netname);
        addSignal(`V(${netname})`);
      }
    }

    if (options & OPTION_SAVE_ALL_CURRENTS && [ST_TRAN, ST_DC, ST_AC].includes(simType)) {
      // Add all possible currents for the device.
      forEachItem((item, _model, generator) => {
        for (const name of generator.CurrentNames(item)) addSignal(name);
      });
    }

    if (options & OPTION_SAVE_ALL_DISSIPATIONS && [ST_TRAN, ST_DC].includes(simType)) {
      forEachItem((item, itemModel, generator) => {
        if (itemModel.GetPinCount() >= 2) addSignal(`P(${generator.ItemName(item)})`);
      });
    }

    if (simType === ST_NOISE) {
      addSignal('inoise_spectrum');
      addSignal('onoise_spectrum');
    }

    if (simType === ST_SP) {
      const portnums: string[] = [];

      forEachItem((item, itemModel, generator) => {
        // We are only looking for voltage sources in .SP mode
        if (!generator.ItemName(item).startsWith('V')) return;

        const portnum = itemModel.FindParam('portnum')?.value ?? '';

        if (portnum !== '') portnums.push(portnum);
      });

      for (const portnum1 of portnums)
        for (const portnum2 of portnums) addSignal(`S_${portnum1}_${portnum2}`);
    }

    // Add .SAVE and .PROBE directives
    for (const directive of model.GetDirectives()) {
      for (const line of tokenize(directive, /[\r\n]+/)) {
        const params = /^\.(?:SAVE|PROBE)([\s\S]*)$/.exec(line.toUpperCase());

        for (const signal of tokenize(params?.[1] ?? '', /[ \t]+/)) addSignal(signal);
      }
    }
  }

  private static pageTitle(aNumber: number, aSimType: SIM_TYPE): string {
    return wxFormat(_('Analysis %u - '), aNumber) + SPICE_SIMULATOR.TypeToName(aSimType, true);
  }

  /** Create a new simulation tab for a given simulation type, and select it. */
  async NewSimTab(aSimCommand: string): Promise<SIM_TAB> {
    const simType = SPICE_CIRCUIT_MODEL.CommandToSimType(aSimCommand);
    const simTab = SIM_TAB.IsPlottable(simType)
      ? new SIM_PLOT_TAB(aSimCommand, this)
      : new SIM_NOPLOT_TAB(aSimCommand, this);

    simTab.ApplyPreferences(this.m_preferences);

    this.onPlotChanging();
    this.m_plotNotebook.AddPage(
      simTab,
      SIMULATOR_FRAME_UI.pageTitle(++this.m_plotNumber, simType),
      true,
    );
    await this.onPlotChanged();

    return simTab;
  }

  private OnFilterText(): void {
    this.rebuildSignalsGrid();
  }

  /**
   * Get the simulator output vector name for a given signal name, and its trace type. For
   * user-defined signals we display the user-oriented signal name such as "V(out)-V(in)", but the
   * simulator vector we actually have to plot will be "user0" or some-such.
   */
  private vectorNameFromSignalName(
    aPlotTab: SIM_PLOT_TAB | null,
    aSignalName: string,
  ): { vectorName: string; traceType: number } {
    let traceType: number = SPT_UNKNOWN;

    if (aPlotTab?.GetSimType() === SIM_TYPE.ST_NOISE) {
      traceType = this.getNoiseSource().toUpperCase().startsWith('I') ? SPT_CURRENT : SPT_VOLTAGE;
    } else {
      switch (aSignalName[0]?.toUpperCase()) {
        case 'V':
          traceType = SPT_VOLTAGE;
          break;
        case 'I':
          traceType = SPT_CURRENT;
          break;
        case 'P':
          traceType = SPT_POWER;
          break;
      }
    }

    let name = aSignalName;

    for (const [suffix, type] of [
      [_(' (amplitude)'), SPT_SP_AMP],
      [_(' (gain)'), SPT_AC_GAIN],
      [_(' (phase)'), SPT_AC_PHASE],
    ] as const) {
      if (name.endsWith(suffix)) {
        name = name.slice(0, -suffix.length);
        traceType |= type;
        break;
      }
    }

    for (const [id, signal] of this.userSignals()) {
      if (name === signal) {
        if (SIMULATOR_FRAME_UI.looksLikePower(signal))
          traceType = (traceType & (SPT_AC_GAIN | SPT_AC_PHASE | SPT_SP_AMP)) | SPT_POWER;

        return { vectorName: vectorNameFromSignalId(id), traceType };
      }
    }

    return { vectorName: name, traceType };
  }

  private static looksLikePower(aExpression: string): boolean {
    const expr = aExpression.toUpperCase();

    return (
      expr.includes(':POWER') || (expr.includes('*') && expr.includes('V(') && expr.includes('I('))
    );
  }

  private onSignalsGridCellChanged(aEvent: wxGridEvent): void {
    if (this.m_SuppressGridEvents > 0) return;

    const plotTab = this.currentPlotTab();

    if (!plotTab) return;

    // Read now: with several rows toggled together, each one's turn ends in updateSignalsGrid(),
    // which shows the rows still waiting as they were.
    const col = aEvent.GetCol();
    const text = this.m_signalsGrid.GetCellValue(aEvent.GetRow(), col);
    const signalName = this.m_signalsGrid.GetCellValue(aEvent.GetRow(), COL_SIGNAL_NAME);

    void this.Serialize(() => this.changeSignal(plotTab, signalName, col, text));
  }

  private async changeSignal(
    plotTab: SIM_PLOT_TAB,
    signalName: string,
    col: number,
    text: string,
  ): Promise<void> {
    const { vectorName, traceType } = this.vectorNameFromSignalName(plotTab, signalName);

    if (col === COL_SIGNAL_SHOW) {
      if (text === '1') await this.updateTrace(vectorName, traceType, plotTab);
      else plotTab.DeleteTrace(vectorName, traceType);

      plotTab.GetPlotWin().UpdateAll();

      // Update enabled/visible states of other controls
      this.updateSignalsGrid();
      this.updatePlotCursors();
      this.OnModify();
    } else if (col === COL_SIGNAL_COLOR) {
      const trace = plotTab.GetTrace(vectorName, traceType);

      if (trace) {
        trace.SetTraceColour(parseColor4d(text));
        plotTab.UpdateTraceStyle(trace);
        plotTab.UpdatePlotColors();
        this.OnModify();
      }
    } else if (col >= COL_CURSOR_1) {
      const id = cursorOfColumn(col);
      let activeTrace: TRACE | null = null;

      if (text === '1') {
        activeTrace = plotTab.GetTrace(vectorName, traceType);

        if (activeTrace) plotTab.EnableCursor(activeTrace, id, signalName);

        this.OnModify();
      }

      // Turn off cursor on other signals.
      for (const [, trace] of plotTab.GetTraces()) {
        if (trace !== activeTrace && trace.HasCursor(id)) {
          plotTab.DisableCursor(trace, id);
          this.OnModify();
        }
      }

      // Update cursor checkboxes (which are really radio buttons)
      this.updateSignalsGrid();
    }
  }

  private onCursorsGridCellChanged(aEvent: wxGridEvent): void {
    const plotTab = this.currentPlotTab();

    // Every other column is read-only
    if (this.m_SuppressGridEvents > 0 || !plotTab || aEvent.GetCol() !== COL_CURSOR_X) return;

    const row = aEvent.GetRow();
    const cursorName = this.m_cursorsGrid.GetCellValue(row, COL_CURSOR_NAME);
    let value: number;

    try {
      value = new SPICE_VALUE(this.m_cursorsGrid.GetCellValue(row, COL_CURSOR_X)).ToDouble();
    } catch (e) {
      // Upstream lets this reach the application's handler; the cell goes back to what it was
      if (!(e instanceof KI_PARAM_ERROR)) throw e;

      this.updatePlotCursors();
      return;
    }

    if (cursorName === _('Diff')) {
      const cursor1 = this.findCursor(plotTab, 1);

      if (cursor1)
        this.findCursor(plotTab, 2)?.cursor.SetCoordX(cursor1.cursor.GetCoords().x + value);
    } else {
      this.findCursor(plotTab, Number(cursorName))?.cursor.SetCoordX(value);
    }

    this.updatePlotCursors();
    this.OnModify();
  }

  // ---- measurements --------------------------------------------------------------------------

  GetMeasureFormat(aRow: number): SPICE_VALUE_FORMAT {
    return SPICE_VALUE_FORMAT.FromString(
      this.m_measurementsGrid.GetCellValue(aRow, COL_MEASUREMENT_FORMAT),
    );
  }

  SetMeasureFormat(aRow: number, aFormat: SPICE_VALUE_FORMAT): void {
    this.m_measurementsGrid.SetCellValue(aRow, COL_MEASUREMENT_FORMAT, aFormat.ToString());
  }

  /** Delete a row from the measurements grid; the last one is for type-in. */
  DeleteMeasurement(aRow: number): void {
    if (aRow < this.m_measurementsGrid.GetNumberRows() - 1)
      this.m_measurementsGrid.DeleteRows(aRow, 1);
  }

  private async onMeasurementsGridCellChanged(aEvent: wxGridEvent): Promise<void> {
    // Every other column is read-only
    if (!this.currentPlotTab() || aEvent.GetCol() !== COL_MEASUREMENT) return;

    await this.UpdateMeasurement(aEvent.GetRow());
    this.updateMeasurementsFromGrid();
    this.OnModify();

    // Always leave a single empty row for type-in
    const grid = this.m_measurementsGrid;
    const rowCount = grid.GetNumberRows();
    let emptyRows = 0;

    while (emptyRows < rowCount && !grid.GetCellValue(rowCount - 1 - emptyRows, COL_MEASUREMENT))
      emptyRows++;

    if (emptyRows > 1) grid.DeleteRows(rowCount - (emptyRows - 1), emptyRows - 1);
    else if (emptyRows === 0) grid.AppendRows(1);
  }

  /** `OnUpdateUI`: the legend is dragged on the plot itself. */
  OnUpdateUI(): void {
    const plotTab = this.currentPlotTab();

    if (!plotTab) return;

    const position = plotTab.GetLegendPosition();
    const last = plotTab.m_LastLegendPosition;

    if (position.x !== last.x || position.y !== last.y) {
      plotTab.m_LastLegendPosition = position;
      this.OnModify();
    }
  }

  /**
   * The user measurement looks something like:
   *    MAX V(out)
   *
   * We need to send ngspice a "MEAS" command with the analysis type, an output variable name,
   * and the signal name.  For our example above, this looks something like:
   *    MEAS TRAN meas_result_0 MAX V(out)
   *
   * This is also a good time to harvest the signal name prefix so we know what units to show on
   * the result.  For instance, for:
   *    MAX P(out)
   * we want to show:
   *    15W
   */
  async UpdateMeasurement(aRow: number): Promise<void> {
    const plotTab = this.currentPlotTab();

    if (!plotTab || aRow >= this.m_measurementsGrid.GetNumberRows()) return;

    const typed = this.m_measurementsGrid.GetCellValue(aRow, COL_MEASUREMENT);
    let text = typed;

    if (text === '') {
      this.m_measurementsGrid.SetCellValue(aRow, COL_MEASUREMENT_VALUE, '');
      return;
    }

    const match = /^ *([a-zA-Z_]+) +([a-zA-Z]*)\(([^)]+)\)/.exec(text);

    if (match) {
      const func = match[1]!.toUpperCase();
      const signalType = match[2]!.toUpperCase();

      // Our syntax is different from ngspice for power signals
      if (!signalType.endsWith('DB') && signalType.startsWith('P'))
        text = `${func} ${match[3]!}:power`;

      const fmt = this.GetMeasureFormat(aRow);

      fmt.UpdateUnits(SIMULATOR_FRAME_UI.measureUnits(func, signalType, plotTab.GetSimType()));
      this.SetMeasureFormat(aRow, fmt);

      this.updateMeasurementsFromGrid();
    }

    let result = '?';

    if (this.m_simulatorFrame.SimFinished()) {
      const simType = SPICE_SIMULATOR.TypeToName(plotTab.GetSimType(), true);
      const resultName = `meas_result_${aRow}`;
      const cmd = `meas ${simType} ${resultName} ${text}`;

      await this.simulator().Command(`echo ${cmd}`);
      await this.simulator().Command(cmd);

      const resultVec = await this.simulator().GetGainVector(resultName);

      if (resultVec.length > 0)
        result = new SPICE_VALUE(resultVec[0]!).ToString(this.GetMeasureFormat(aRow));
    }

    // The row may have been typed in, or gone, while the simulator answered
    if (this.m_measurementsGrid.GetCellValue(aRow, COL_MEASUREMENT) === typed)
      this.m_measurementsGrid.SetCellValue(aRow, COL_MEASUREMENT_VALUE, result);
  }

  private static measureUnits(aFunc: string, aSignalType: string, aSimType: SIM_TYPE): string {
    const { ST_AC, ST_DISTO, ST_FFT, ST_NOISE, ST_SENS, ST_SP, ST_TRAN } = SIM_TYPE;
    let units = 'V';

    if (aSignalType.endsWith('DB')) units = 'dB';
    else if (aSignalType.startsWith('I')) units = 'A';
    else if (aSignalType.startsWith('P')) units = 'W';

    if (aFunc.endsWith('_AT')) return aSimType === ST_AC || aSimType === ST_SP ? 'Hz' : 's';

    if (aFunc.startsWith('INTEG')) {
      if (aSimType === ST_TRAN) return aSignalType.startsWith('P') ? 'J' : `${units}.s`;

      // If there is a vector, it is frequency
      if ([ST_AC, ST_SP, ST_DISTO, ST_NOISE, ST_FFT, ST_SENS].includes(aSimType))
        return `${units}·Hz`;

      return `${units}·?`;
    }

    return units;
  }

  /** Add a measurement to the measurements grid. */
  async AddMeasurement(aCmd: string): Promise<void> {
    const grid = this.m_measurementsGrid;
    const rows = Array.from({ length: grid.GetNumberRows() }, (_v, row) =>
      grid.GetCellValue(row, COL_MEASUREMENT),
    );

    // Don't create duplicates
    if (rows.includes(aCmd) || !this.currentPlotTab()) return;

    let row = rows.indexOf('');

    if (row === -1) {
      row = rows.length;
      grid.AppendRows(1);
    }

    grid.SetCellValue(row, COL_MEASUREMENT, aCmd);

    await this.UpdateMeasurement(row);
    this.updateMeasurementsFromGrid();
    this.OnModify();

    // Always leave at least one empty row for type-in:
    if (grid.GetCellValue(grid.GetNumberRows() - 1, COL_MEASUREMENT) !== '') grid.AppendRows(1);
  }

  async DoFourier(aSignal: string, aFundamental: string): Promise<void> {
    await this.simulator().Command(
      `fourier ${new SPICE_VALUE(aFundamental).ToSpiceString()} ${aSignal}`,
    );
    this.FlushSimConsole();
  }

  // ---- tuners --------------------------------------------------------------------------------

  /** The panel's redraw: the tuners are not a grid. */
  SetTunersListener(aListener: (() => void) | null): void {
    this.m_onTuners = aListener;
  }

  GetTuners(): readonly TUNER_SLIDER[] {
    return this.m_tuners;
  }

  /** Add a tuner for a symbol. */
  AddTuner(aSheetPath: SCH_SHEET_PATH, aSymbol: SCH_SYMBOL): void {
    if (!this.currentPlotTab()) {
      DisplayErrorMessage(
        _(
          'The current analysis must have a plot in order to tune the value of a passive R, L, C model or voltage or current source.',
        ),
      );
      return;
    }

    const ref = aSymbol.GetRef(aSheetPath);

    // Do not add multiple instances for the same component.
    if (this.m_tuners.some((tuner) => tuner.GetSymbolRef() === ref)) return;

    if (!this.GetExporter().FindItem(ref)) return;

    try {
      this.m_tuners = [...this.m_tuners, new TUNER_SLIDER(this, aSheetPath, aSymbol)];
      this.m_onTuners?.();
      this.OnModify();
    } catch (e) {
      if (!(e instanceof KI_PARAM_ERROR)) throw e;

      DisplayErrorMessage(e.message);
    }
  }

  /**
   * Safely update a field of the associated symbol without dereferencing the symbol.
   */
  UpdateTunerValue(aSheetPath: SCH_SHEET_PATH, aSymbol: KIID, aRef: string, aValue: string): void {
    const fail = (aWhy: string): void =>
      DisplayErrorMessage(`${_('Could not apply tuned value(s):')} ${wxFormat(aWhy, aRef)}`);
    const schematic = this.m_schematicFrame.Schematic();
    const variant = schematic.GetCurrentVariant();
    const symbol = aSheetPath.ResolveItem(aSymbol);

    if (!(symbol instanceof SCH_SYMBOL)) {
      fail(_('%s not found'));
      return;
    }

    const mgr = new SIM_LIB_MGR(this.m_schematicFrame.Prj());
    const embeddedFilesStack: EMBEDDED_FILES[] = [schematic.GetEmbeddedFiles()];
    const symbolEmbeddedFiles = symbol.GetEmbeddedFiles();

    if (symbolEmbeddedFiles) {
      embeddedFilesStack.push(symbolEmbeddedFiles);
      symbol.GetLibSymbolRef()?.AppendParentEmbeddedFiles(embeddedFilesStack);
    }

    mgr.SetFilesStack(embeddedFilesStack);

    const { model } = mgr.CreateModel(aSheetPath, symbol, true, 0, variant, new NULL_REPORTER());
    const tunerParam = model.GetTunerParam();

    if (!tunerParam) {
      fail(_('%s is not tunable'));
      return;
    }

    model.SetParamValue(tunerParam.info.name, aValue);
    model.WriteFields(symbol.GetFields(), aSheetPath, variant);

    this.m_schematicFrame.UpdateItem(symbol, false, true);
    this.m_schematicFrame.OnModify();
  }

  RemoveTuner(aTuner: TUNER_SLIDER): void {
    this.m_tuners = this.m_tuners.filter((tuner) => tuner !== aTuner);

    if (this.m_multiRunState.tuners.includes(aTuner)) this.clearMultiRunState();

    this.m_tunerOverrides.delete(aTuner);
    this.m_onTuners?.();
    this.OnModify();
  }

  /** Apply component values specified using tuner sliders to the current netlist. */
  private async applyTuners(): Promise<void> {
    const problems: string[] = [];

    for (const tuner of this.m_tuners) {
      const ref = tuner.GetSymbolRef();
      const { symbol, sheetPath } = tuner.GetSymbol();

      if (!(sheetPath.ResolveItem(symbol) instanceof SCH_SYMBOL)) {
        problems.push(wxFormat(_('%s not found'), ref));
        continue;
      }

      const item = this.GetExporter().FindItem(ref);

      if (!item?.model?.GetTunerParam()) {
        problems.push(wxFormat(_('%s is not tunable'), ref));
        continue;
      }

      const floatVal = this.m_tunerOverrides.get(tuner) ?? tuner.GetValue().ToDouble();

      await this.simulator().Command(item.model.SpiceGenerator().TunerCommand(item, floatVal));
    }

    if (problems.length > 0)
      DisplayErrorMessage(`${_('Could not apply tuned value(s):')}\n${problems.join('\n')}`);
  }

  // ---- traces --------------------------------------------------------------------------------

  /** Return the netlist exporter object used for simulations. */
  GetExporter(): SPICE_CIRCUIT_MODEL {
    return this.circuitModel();
  }

  private consoleText(aText: string): void {
    this.m_simConsole.AppendText(aText);
    this.m_simConsole.SetInsertionPointEnd();
  }

  /** Add a new trace to the current plot. */
  async AddTrace(aName: string, aType: SIM_TRACE_TYPE): Promise<void> {
    const simTab = this.GetCurrentSimTab();

    if (!simTab) {
      this.consoleText(_('Error: no current simulation.\n'));
      return;
    }

    const simType = simTab.GetSimType();

    if (simType === SIM_TYPE.ST_UNKNOWN) {
      this.consoleText(_('Error: simulation type not defined.\n'));
      return;
    }

    if (!SIM_TAB.IsPlottable(simType)) {
      this.consoleText(_("Error: simulation type doesn't support plotting.\n"));
      return;
    }

    if (simTab instanceof SIM_PLOT_TAB) {
      // Upstream asks for SPT_AC_GAIN in an S-parameter plot too, which has no such trace
      for (const type of subTypes(simType, aType)) await this.updateTrace(aName, type, simTab);

      simTab.GetPlotWin().UpdateAll();
    }

    this.updateSignalsGrid();
    this.OnModify();
  }

  UserDefinedSignals(): ReadonlyMap<number, string> {
    return this.m_userDefinedSignals;
  }

  /** By id, in std::map's order. */
  private userSignals(): [number, string][] {
    return [...this.m_userDefinedSignals].sort(([a], [b]) => a - b);
  }

  async SetUserDefinedSignals(aNewSignals: ReadonlyMap<number, string>): Promise<void> {
    for (const plotTab of this.tabs()) {
      if (!(plotTab instanceof SIM_PLOT_TAB)) continue;

      for (const [id, existingSignal] of this.userSignals()) {
        const { vectorName, traceType } = this.vectorNameFromSignalName(plotTab, existingSignal);
        const newSignal = aNewSignals.get(id);

        for (const type of subTypes(plotTab.GetSimType(), traceType)) {
          if (newSignal === undefined) plotTab.DeleteTrace(vectorName, type);
          else plotTab.GetTrace(vectorName, type)?.SetName(newSignal);
        }
      }
    }

    this.m_userDefinedSignals = new Map(aNewSignals);

    if (this.m_simulatorFrame.SimFinished()) await this.applyUserDefinedSignals();

    this.rebuildSignalsList();
    this.rebuildSignalsGrid();
    this.updatePlotCursors();
    this.OnModify();
  }

  /** Update a trace in a particular SIM_PLOT_TAB, adding it if there is none. */
  private async updateTrace(
    aVectorName: string,
    aTraceType: number,
    aPlotTab: SIM_PLOT_TAB,
    aDataX: DATA_X = {},
    aClearData = false,
  ): Promise<void> {
    const simulator = this.simulator();

    if (!this.m_simulatorFrame.SimFinished() && !simulator.IsRunning()) {
      aPlotTab.GetOrAddTrace(aVectorName, aTraceType);
      return;
    }

    const simType = aPlotTab.GetSimType();
    const traceType = (aTraceType & SPT_Y_AXIS_MASK) | SIMULATOR_FRAME_UI.getXAxisType(simType);
    let simVectorName = aVectorName;

    if (traceType & SPT_POWER) {
      const open = aVectorName.indexOf('(');
      const close = aVectorName.lastIndexOf(')');

      // AfterFirst( '(' ) is empty without one, BeforeLast( ')' ) too
      simVectorName = `${open === -1 || close < open ? '' : aVectorName.slice(open + 1, close)}:power`;
    }

    // First, handle the x axis
    let dataX: Float64Array = new Float64Array(0);

    if (!aClearData) {
      if (!aDataX.data) {
        const xAxisName = await simulator.GetXAxis(simType);

        if (xAxisName === '') return;

        aDataX.data = await simulator.GetGainVector(xAxisName);
      }

      dataX = aDataX.data;
    }

    const size = dataX.length;
    const dataY = await (simType === SIM_TYPE.ST_DC
      ? simulator.GetGainVector(simVectorName, -1)
      : traceType & SPT_AC_PHASE
        ? simulator.GetPhaseVector(simVectorName, size)
        : simulator.GetGainVector(simVectorName, size));

    let sweepCount = 1;
    let sweepSize = Number.POSITIVE_INFINITY;

    if (simType === SIM_TYPE.ST_DC) {
      const source2 = this.circuitModel().ParseDCCommand(aPlotTab.GetSimCommand())?.source2;

      if (source2) {
        const v = source2.m_vend.minus(source2.m_vstart).dividedBy(source2.m_vincrement);

        sweepCount = Math.round(v.ToDouble()) + 1;
        sweepSize = Math.trunc(size / sweepCount);
      }
    }

    if (this.m_multiRunState.storePending)
      this.recordMultiRunData(aVectorName, traceType, dataX, dataY);

    const multiRun = this.m_multiRunState.traces.get(`${aVectorName}|${traceType}`);

    if (multiRun) {
      this.setMultiRunData(aPlotTab.GetOrAddTrace(aVectorName, traceType), multiRun, aPlotTab);
      return;
    }

    const trace = aPlotTab.GetOrAddTrace(aVectorName, traceType);

    if (dataY.length >= size) aPlotTab.SetTraceData(trace, dataX, dataY, sweepCount, sweepSize);
  }

  /** Every run so far as one trace, each labelled with the values it was tuned to. */
  private setMultiRunData(aTrace: TRACE, aData: MULTI_RUN_TRACE, aPlotTab: SIM_PLOT_TAB): void {
    const sweepSize = aData.xValues.length;
    const runs = aData.yValues.filter((runY) => runY?.length === sweepSize);

    if (runs.length === 0) return;

    const combinedX = new Float64Array(sweepSize * runs.length);
    const combinedY = new Float64Array(sweepSize * runs.length);

    runs.forEach((runY, i) => {
      combinedX.set(aData.xValues, i * sweepSize);
      combinedY.set(runY!, i * sweepSize);
    });

    const labels = this.m_multiRunState.steps
      .slice(0, runs.length)
      .map((step) =>
        [...step]
          .map(
            ([tuner, value]) => `${tuner.GetSymbolRef()}=${new SPICE_VALUE(value).ToSpiceString()}`,
          )
          .join(', '),
      );

    aPlotTab.SetTraceData(aTrace, combinedX, combinedY, runs.length, sweepSize, true, labels);
  }

  /** `signalsGridCursorUpdate` for every column of a row: what the signal's trace, if any, has. */
  private updateSignalsGridRow(aRow: number): void {
    const plotTab = this.currentPlotTab();
    const grid = this.m_signalsGrid;
    const { vectorName, traceType } = this.vectorNameFromSignalName(
      plotTab,
      grid.GetCellValue(aRow, COL_SIGNAL_NAME),
    );
    const trace = plotTab?.GetTrace(vectorName, traceType) ?? null;

    grid.SetAttr(aRow, COL_SIGNAL_SHOW, checkAttr());
    grid.SetCellValue(aRow, COL_SIGNAL_SHOW, trace ? '1' : '');

    grid.SetAttr(aRow, COL_SIGNAL_COLOR, trace ? colorAttr() : readOnlyAttr());
    grid.SetCellValue(
      aRow,
      COL_SIGNAL_COLOR,
      trace ? wxColourToCss(trace.GetPen().GetColour()) : '',
    );

    for (let id = 1; id < this.m_customCursorsCnt; id++) {
      const col = columnOfCursor(id);

      grid.SetAttr(aRow, col, trace ? checkAttr() : readOnlyAttr());
      grid.SetCellValue(aRow, col, trace?.HasCursor(id) ? '1' : '');
    }
  }

  /** Update the values in the signals grid. */
  private updateSignalsGrid(): void {
    for (let row = 0; row < this.m_signalsGrid.GetNumberRows(); ++row)
      this.updateSignalsGridRow(row);

    this.m_signalsGrid.Refresh();
  }

  /** Apply user-defined signals to the SPICE session. */
  private async applyUserDefinedSignals(): Promise<void> {
    for (const [id, signal] of this.userSignals()) {
      await this.simulator().Command(`echo let user${id} = ${signal}`);
      await this.simulator().Command(`let user${id} = ${quoteNetNames(signal, this.m_netnames)}`);
    }
  }

  // ---- the workbook --------------------------------------------------------------------------

  /** Load plot, signal, cursor, measurement, etc. settings from a file. */
  async LoadWorkbook(aPath: string): Promise<boolean> {
    const data = wxReadFileSync(aPath);

    if (!data) return false;

    const text = new TextDecoder().decode(data);
    const firstLine = text.split(/\r?\n/, 1)[0]!;
    const legacy = firstLine.startsWith('version ') || toLong(firstLine) !== null;

    this.m_plotNotebook.DeleteAllPages();
    this.m_userDefinedSignals.clear();

    if (!(legacy ? await this.loadLegacyWorkbook(text) : await this.loadJsonWorkbook(text)))
      return false;

    this.rebuildSignalsList();

    this.rebuildSignalsGrid();
    this.updatePlotCursors();
    this.rebuildMeasurementsGrid();

    this.rememberWorkbook(aPath);

    return true;
  }

  /** Remember the workbook's filename, relative to the project. */
  private rememberWorkbook(aPath: string): void {
    this.simulator()
      .Settings()!
      .SetWorkbookFilename(wxMakeRelativeTo(aPath, this.m_schematicFrame.Prj().GetProjectPath()));
  }

  private async loadJsonWorkbook(aText: string): Promise<boolean> {
    try {
      const js = JSON.parse(aText) as JsonObject;
      const traceInfo: [SIM_PLOT_TAB, JsonValue[]][] = [];

      for (const tab_js of list(js.tabs) as JsonObject[]) {
        const { simCommand, simOptions } = readCommands(list(tab_js.commands));
        const simTab = await this.NewSimTab(simCommand);

        simTab.SetSimOptions(simOptions);

        if (simTab instanceof SIM_PLOT_TAB) {
          traceInfo.push([simTab, list(tab_js.traces)]);
          loadPlotTab(simTab, tab_js);
        }
      }

      list(js.user_defined_signals).forEach((signal, ii) => {
        this.m_userDefinedSignals.set(ii, String(signal));
      });

      const simTab = this.GetCurrentSimTab();

      if (simTab) {
        await this.m_simulatorFrame.LoadSimulator(simTab.GetSimCommand(), simTab.GetSimOptions());

        this.m_plotNotebook
          .GetPage(0)
          .SetLastSchTextSimCommand(member(js, 'last_sch_text_sim_command', 'string'));
      }

      // The last cursor's number; 2 in a workbook from before there were more
      const lastCursor = typeof js.custom_cursors === 'number' ? js.custom_cursors : 2;

      while (this.m_customCursorsCnt <= lastCursor) this.CreateNewCursor();

      for (const [plotTab, traces_js] of traceInfo) {
        for (const trace_js of traces_js as JsonObject[]) this.loadTrace(plotTab, trace_js);

        plotTab.UpdatePlotColors();
      }
    } catch (e) {
      if (e instanceof SyntaxError || e instanceof TypeError) {
        console.warn('Json error reading the workbook:', e.message);
        return false;
      }

      throw e;
    }

    return true;
  }

  private loadTrace(aPlotTab: SIM_PLOT_TAB, aTraceJs: JsonObject): void {
    const signalName = member(aTraceJs, 'signal', 'string');
    const { vectorName } = this.vectorNameFromSignalName(aPlotTab, signalName);
    const trace = aPlotTab.GetOrAddTrace(vectorName, member(aTraceJs, 'trace_type', 'number'));

    const setFormat = (aIndex: number, aCursorJs: JsonValue): void => {
      this.m_cursorFormatsDyn[aIndex] = [
        SPICE_VALUE_FORMAT.FromString(member(aCursorJs, 'x_format', 'string')),
        SPICE_VALUE_FORMAT.FromString(member(aCursorJs, 'y_format', 'string')),
      ];
    };

    if (aTraceJs.cursorD) setFormat(2, aTraceJs.cursorD);

    for (let id = 1; id < this.m_customCursorsCnt; id++) {
      const cursor_js = aTraceJs[`cursor${id}`];

      if (!cursor_js) continue;

      this.addCursor(aPlotTab, trace, signalName, id, member(cursor_js, 'position', 'number'));
      setFormat(formatIndex(id), cursor_js);
    }

    if (typeof aTraceJs.color === 'string') {
      trace.SetTraceColour(parseColor4d(aTraceJs.color));
      aPlotTab.UpdateTraceStyle(trace);
    }
  }

  private addCursor(
    aPlotTab: SIM_PLOT_TAB,
    aTrace: TRACE,
    aSignalName: string,
    aCursorId: number,
    aPosition: number,
  ): void {
    const cursor = new CURSOR(aTrace);

    cursor.SetName(aSignalName);
    cursor.SetCoordX(aPosition);

    aTrace.SetCursor(aCursorId, cursor);
    aPlotTab.GetPlotWin().AddLayer(cursor);
  }

  /** `legacy_workbook.cpp`: the workbooks of KiCad 5 to 7, one value to a line. */
  private async loadLegacyWorkbook(aText: string): Promise<boolean> {
    const lines = aText.split(/\r?\n/);
    let current = 0;

    const next = (): string => lines[current++] ?? '';
    const expecting = (aMsg: string): false => {
      DisplayErrorMessage(wxFormat(_('Error loading workbook: line %d: %s.'), current, aMsg));
      return false;
    };

    let version = 1;

    if (lines[0]!.startsWith('version ')) {
      const stated = toLong(next().slice(8));

      if (stated === null) return expecting(_('expecting version'));

      version = stated;
    }

    const tabCount = toLong(next());

    if (tabCount === null) return expecting(_('expecting simulation tab count'));

    const traceInfo: [SIM_PLOT_TAB, [number, string, string][]][] = [];

    for (let i = 0; i < tabCount; ++i) {
      if (toLong(next()) === null) return expecting(_('expecting simulation tab type'));

      const { simCommand, simOptions } = readLegacyCommand(unescapeString(next()), version);
      const simTab = await this.NewSimTab(simCommand);
      const plotTab = simTab instanceof SIM_PLOT_TAB ? simTab : null;

      simTab.SetSimOptions(simOptions);

      const tracesCount = toLong(next());

      if (tracesCount === null) return expecting(_('expecting trace count'));

      const traces: [number, string, string][] = [];

      for (let j = 0; j < tracesCount; ++j) {
        const traceType = toLong(next());

        if (traceType === null) return expecting(_('expecting trace type'));

        const name = next();

        if (name === '') return expecting(_('expecting trace name'));

        const param = next();

        if (param === '') return expecting(_('expecting trace color'));

        traces.push([traceType, name, param]);
      }

      if (plotTab) traceInfo.push([plotTab, traces]);

      if (version > 4) {
        const measurementCount = toLong(next());

        if (measurementCount === null) return expecting(_('expecting measurement count'));

        for (let ii = 0; ii < measurementCount; ++ii) {
          const measurement = next();

          if (measurement === '') return expecting(_('expecting measurement definition'));

          const format = next();

          if (format === '') return expecting(_('expecting measurement format definition'));

          plotTab?.Measurements().push([measurement, format]);
        }
      }
    }

    const userDefinedSignalCount = toLong(next()) ?? 0;

    for (let ii = 0; ii < userDefinedSignalCount; ++ii) this.m_userDefinedSignals.set(ii, next());

    for (const [plotTab, traces] of traceInfo) {
      for (const [traceType, signalName, param] of traces) {
        if (traceType === SPT_UNKNOWN && signalName === '$LEGEND') {
          const [x, y] = param.split(' ');

          if (y !== undefined) plotTab.SetLegendPosition({ x: toLong(x!) ?? 0, y: toLong(y) ?? 0 });

          plotTab.ShowLegend(true);
        } else {
          const { vectorName } = this.vectorNameFromSignalName(plotTab, signalName);
          const trace = plotTab.GetOrAddTrace(vectorName, traceType);

          if (version >= 4) this.parseTraceParams(plotTab, trace, signalName, param);
        }
      }

      plotTab.UpdatePlotColors();
    }

    const simTab = this.GetCurrentSimTab();

    if (simTab) {
      await this.m_simulatorFrame.LoadSimulator(simTab.GetSimCommand(), simTab.GetSimOptions());

      if (version >= 5) this.m_plotNotebook.GetPage(0).SetLastSchTextSimCommand(next());
    }

    return true;
  }

  private parseTraceParams(
    aPlotTab: SIM_PLOT_TAB,
    aTrace: TRACE,
    aSignalName: string,
    aParams: string,
  ): void {
    for (const item of aParams.split('|')) {
      const cursor = /^cursor([12D])/.exec(item)?.[1];

      if (item.startsWith('rgb')) {
        aTrace.SetTraceColour(parseColor4d(item));
        aPlotTab.UpdateTraceStyle(aTrace);
      } else if (cursor !== undefined) {
        const parts = item.split(':');

        if (parts.length !== 3) continue;

        // Upstream reads these into m_cursorFormats, which nothing shows any more
        this.m_cursorFormatsDyn[cursor === 'D' ? 2 : Number(cursor) - 1] = [
          SPICE_VALUE_FORMAT.FromString(parts[1]!),
          SPICE_VALUE_FORMAT.FromString(parts[2]!),
        ];

        if (cursor !== 'D') {
          const x = Number.parseFloat(parts[0]!.slice(parts[0]!.indexOf('=') + 1));

          this.addCursor(aPlotTab, aTrace, aSignalName, Number(cursor), x);
        }
      } else if (item === 'dottedSecondary') {
        aPlotTab.SetDottedSecondary(true);
      } else if (item === 'hideGrid') {
        aPlotTab.ShowGrid(false);
      }
    }
  }

  private saveTrace(aTrace: TRACE): JsonObject {
    const trace_js: JsonObject = {
      trace_type: aTrace.GetType(),
      signal: this.findSignalName(aTrace.GetDisplayName()),
      color: wxColourToCss(aTrace.GetTraceColour()),
    };
    const formats = (aIndex: number): JsonObject => ({
      x_format: this.m_cursorFormatsDyn[aIndex]![0].ToString(),
      y_format: this.m_cursorFormatsDyn[aIndex]![1].ToString(),
    });

    for (let id = 1; id < this.m_customCursorsCnt; id++) {
      const cursor = aTrace.GetCursor(id);

      // Each cursor with its own formats, where loadJsonWorkbook looks for them; upstream writes
      // the next one's for cursors 1 and 2, and the previous one's from cursor 4 on
      if (cursor)
        trace_js[`cursor${id}`] = { position: cursor.GetCoords().x, ...formats(formatIndex(id)) };
    }

    if (aTrace.GetCursor(1) || aTrace.GetCursor(2)) trace_js.cursorD = formats(2);

    return trace_js;
  }

  private findSignalName(aVectorName: string): string {
    const suffix =
      [_(' (phase)'), _(' (gain)')].find((candidate) => aVectorName.endsWith(candidate)) ?? '';
    const vectorName = aVectorName.slice(0, aVectorName.length - suffix.length);

    for (const [id, signal] of this.userSignals())
      if (vectorName === vectorNameFromSignalId(id)) return signal + suffix;

    return aVectorName;
  }

  private saveTab(aSimTab: SIM_TAB): JsonObject {
    const options = aSimTab.GetSimOptions();
    const commands_js: JsonValue[] = [aSimTab.GetSimCommand()];

    if (options & OPTION_ADJUST_INCLUDE_PATHS) commands_js.push('.kicad adjustpaths');
    if (options & OPTION_SAVE_ALL_VOLTAGES) commands_js.push('.save all');
    if (options & OPTION_SAVE_ALL_CURRENTS) commands_js.push('.probe alli');
    if (options & OPTION_SAVE_ALL_DISSIPATIONS) commands_js.push('.probe allp');
    if (!(options & OPTION_SAVE_ALL_EVENTS)) commands_js.push('.kicad esavenone');

    const tab_js: JsonObject = {
      analysis: SPICE_SIMULATOR.TypeToName(aSimTab.GetSimType(), true),
      commands: commands_js,
    };

    if (!(aSimTab instanceof SIM_PLOT_TAB)) return tab_js;

    tab_js.traces = aSimTab.GetTraces().map(([, trace]) => this.saveTrace(trace));
    tab_js.measurements = aSimTab.Measurements().map(([expr, format]) => ({ expr, format }));
    tab_js.dottedSecondary = aSimTab.GetDottedSecondary();
    tab_js.showGrid = aSimTab.IsGridShown();

    for (const [key, scale] of [
      ['fixedY1scale', aSimTab.GetY1Scale()],
      ['fixedY2scale', aSimTab.GetY2Scale()],
      ['fixedY3scale', aSimTab.GetY3Scale()],
    ] as const) {
      if (scale.locked && scale.range) tab_js[key] = { min: scale.range.min, max: scale.range.max };
    }

    if (aSimTab.IsLegendShown()) {
      const { x, y } = aSimTab.GetLegendPosition();
      tab_js.legend = { x, y };
    }

    const plotWin = aSimTab.GetPlotWin();

    tab_js.margins = {
      left: plotWin.GetMarginLeft(),
      right: plotWin.GetMarginRight(),
      top: plotWin.GetMarginTop(),
      bottom: plotWin.GetMarginBottom(),
    };

    return tab_js;
  }

  /** Save plot, signal, cursor, measurement, etc. settings to a file. */
  SaveWorkbook(aPath: string): boolean {
    this.updateMeasurementsFromGrid();

    const filename = `${aPath.replace(/\.[^./]*$/, '')}.${WorkbookFileExtension}`;
    const js: JsonObject = {
      version: 7,
      tabs: this.tabs().map((simTab) => this.saveTab(simTab)),
      user_defined_signals: this.userSignals().map(([, signal]) => signal),
      custom_cursors: this.m_customCursorsCnt - 1, // Since we start +1 on init
    };

    // Store the value of any simulation command found on the schematic sheet in a SCH_TEXT
    // object.  If this changes we want to warn the user and ask them if they want to update
    // the corresponding panel's sim command.
    if (this.m_plotNotebook.GetPageCount() > 0) {
      js.last_sch_text_sim_command = this.m_plotNotebook.GetPage(0).GetLastSchTextSimCommand();
    }

    const text = new TextEncoder().encode(DumpJson(js, WORKBOOK_DOUBLE_KEYS));

    if (!wxWriteFileSync(filename, text)) return false;

    this.rememberWorkbook(filename);

    return true;
  }

  /** Return X axis for a given simulation type. */
  private static getXAxisType(aType: SIM_TYPE): SIM_TRACE_TYPE {
    switch (aType) {
      case SIM_TYPE.ST_AC:
      case SIM_TYPE.ST_SP:
      case SIM_TYPE.ST_FFT:
      case SIM_TYPE.ST_NOISE:
        return SPT_LIN_FREQUENCY;
      case SIM_TYPE.ST_DC:
        return SPT_SWEEP;
      case SIM_TYPE.ST_TRAN:
        return SPT_TIME;
      default:
        return SPT_UNKNOWN;
    }
  }

  private getNoiseSource(): string {
    const command = this.GetCurrentSimTab()?.GetSimCommand() ?? '';

    return this.circuitModel().ParseNoiseCommand(command)?.source ?? '';
  }

  // ---- the panels ----------------------------------------------------------------------------

  IsSimConsoleShown(): boolean {
    return this.m_splitterPlotAndConsole.IsWindowShown(2);
  }

  ToggleSimConsole(): void {
    this.m_splitterPlotAndConsole.ShowWindow(2, !this.IsSimConsoleShown());
  }

  IsSimSidePanelShown(): boolean {
    return this.m_splitterLeftRight.IsWindowShown(2);
  }

  ToggleSimSidePanel(): void {
    this.m_splitterLeftRight.ShowWindow(2, !this.IsSimSidePanelShown());
  }

  DarkModePlots(): boolean {
    return this.m_darkMode;
  }

  ToggleDarkModePlots(): void {
    this.m_darkMode = !this.m_darkMode;

    // Rebuild the color list to plot traces
    SIM_PLOT_COLORS.FillDefaultColorList(this.m_darkMode);

    // Now send changes to all SIM_PLOT_TAB
    for (const simTab of this.tabs()) if (simTab instanceof SIM_PLOT_TAB) simTab.UpdatePlotColors();
  }

  // ---- the notebook --------------------------------------------------------------------------

  private tabs(): SIM_TAB[] {
    return Array.from({ length: this.m_plotNotebook.GetPageCount() }, (_v, i) =>
      this.m_plotNotebook.GetPage(i),
    );
  }

  /** Return the currently opened plot panel (or null if there is none). */
  GetCurrentSimTab(): SIM_TAB | null {
    return this.m_plotNotebook.GetCurrentPage();
  }

  private currentPlotTab(): SIM_PLOT_TAB | null {
    const simTab = this.GetCurrentSimTab();

    return simTab instanceof SIM_PLOT_TAB ? simTab : null;
  }

  GetSimTab(aType: SIM_TYPE): SIM_TAB | null {
    return this.tabs().find((candidate) => candidate.GetSimType() === aType) ?? null;
  }

  GetSimTabIndex(aPlot: SIM_TAB): number {
    return this.m_plotNotebook.GetPageIndex(aPlot);
  }

  /**
   * Return true if a tab other than \a aExcept records \a aPlotName as its ngspice plot.
   *
   * Guards plot destruction so a rerun never frees a plot another tab still references (e.g. an
   * FFT that consumes a TRAN plot, or a run that produced no new plot and reported a stale one).
   */
  IsPlotOwnedByOtherTab(aExcept: SIM_TAB, aPlotName: string): boolean {
    return (
      aPlotName !== '' &&
      this.tabs().some((tab) => tab !== aExcept && tab.GetSpicePlotName() === aPlotName)
    );
  }

  /** A click on the tab of page \a aPage. */
  SelectTab(aPage: number): void {
    if (aPage === this.m_plotNotebook.GetSelection()) return;

    this.onPlotChanging();
    this.m_plotNotebook.SetSelection(aPage);
    void this.Serialize(() => this.onPlotChanged());
  }

  /** `onPlotClose`, the page going, and `onPlotClosed`. */
  CloseTab(aPage: number): void {
    const wasCurrent = aPage === this.m_plotNotebook.GetSelection();

    this.OnModify();

    if (wasCurrent) this.onPlotChanging();

    this.m_plotNotebook.DeletePage(aPage);

    void this.Serialize(async () => {
      if (wasCurrent && this.GetCurrentSimTab()) await this.onPlotChanged();

      this.rebuildSignalsList();
      this.rebuildSignalsGrid();
      this.updatePlotCursors();

      if (this.GetCurrentSimTab()?.GetSimType() !== SIM_TYPE.ST_OP) {
        this.m_schematicFrame.Schematic().ClearOperatingPoints();
        this.m_schematicFrame.RefreshOperatingPointDisplay();
        this.m_schematicFrame.GetCanvas()?.Refresh();
      }
    });
  }

  private updateMeasurementsFromGrid(): void {
    const measurements = this.currentPlotTab()?.Measurements();

    if (!measurements) return;

    measurements.length = 0;

    for (let row = 0; row < this.m_measurementsGrid.GetNumberRows(); ++row) {
      const measurement = this.m_measurementsGrid.GetCellValue(row, COL_MEASUREMENT);

      if (measurement !== '')
        measurements.push([
          measurement,
          this.m_measurementsGrid.GetCellValue(row, COL_MEASUREMENT_FORMAT),
        ]);
    }
  }

  private onPlotChanging(): void {
    this.m_measurementsGrid.ClearRows();
  }

  private async updateMeasurements(): Promise<void> {
    for (let row = 0; row < this.m_measurementsGrid.GetNumberRows(); ++row)
      await this.UpdateMeasurement(row);
  }

  async OnPlotSettingsChanged(): Promise<void> {
    this.rebuildSignalsList();
    this.rebuildSignalsGrid();
    this.updatePlotCursors();

    this.rebuildMeasurementsGrid();
    await this.updateMeasurements();
  }

  private async onPlotChanged(): Promise<void> {
    const simTab = this.GetCurrentSimTab();

    if (simTab) await this.simulator().Command(`setplot ${simTab.GetSpicePlotName()}`);

    await this.OnPlotSettingsChanged();
  }

  /** Rebuild the measurements grid for the current plot. */
  private rebuildMeasurementsGrid(): void {
    const grid = this.m_measurementsGrid;
    const plotTab = this.currentPlotTab();

    grid.ClearRows();

    if (!plotTab) return;

    for (const [measurement, format] of plotTab.Measurements()) {
      const row = grid.GetNumberRows();

      grid.AppendRows();
      grid.SetCellValue(row, COL_MEASUREMENT, measurement);
      grid.SetCellValue(row, COL_MEASUREMENT_FORMAT, format);
    }

    const { ST_AC, ST_DC, ST_SP, ST_TRAN } = SIM_TYPE;

    // Empty row at end
    if ([ST_TRAN, ST_AC, ST_DC, ST_SP].includes(plotTab.GetSimType())) grid.AppendRows();
  }

  private simulator(): SPICE_SIMULATOR {
    return this.m_simulatorFrame.GetSimulator();
  }

  private circuitModel(): SPICE_CIRCUIT_MODEL {
    return this.m_simulatorFrame.GetCircuitModel();
  }

  // ---- the cursors grid ----------------------------------------------------------------------

  /** `SUPPRESS_GRID_CELL_EVENTS` */
  private suppressGridEvents(aWork: () => void): void {
    this.m_SuppressGridEvents++;

    try {
      aWork();
    } finally {
      this.m_SuppressGridEvents--;
    }
  }

  private findCursor(
    aPlotTab: SIM_PLOT_TAB,
    aCursorId: number,
  ): { cursor: CURSOR; name: string; units: string } | null {
    for (const [, trace] of aPlotTab.GetTraces()) {
      const cursor = trace.GetCursor(aCursorId);

      if (cursor) return { cursor, ...SIMULATOR_FRAME_UI.axisY(aPlotTab, trace) };
    }

    return null;
  }

  /** The label and the units of the Y axis \a aTrace is read against. */
  private static axisY(aPlotTab: SIM_PLOT_TAB, aTrace: TRACE): { name: string; units: string } {
    const type = aTrace.GetType();
    const ac = aPlotTab.GetSimType() === SIM_TYPE.ST_AC;

    if (type & (ac ? SPT_AC_PHASE : SPT_CURRENT) && (ac || !(type & SPT_POWER)))
      return { name: aPlotTab.GetLabelY2(), units: aPlotTab.GetUnitsY2() };

    if (!ac && type & SPT_POWER)
      return { name: aPlotTab.GetLabelY3(), units: aPlotTab.GetUnitsY3() };

    return { name: aPlotTab.GetLabelY1(), units: aPlotTab.GetUnitsY1() };
  }

  /** Update the cursor values (in the grid) and graphics (in the plot window). */
  private updatePlotCursors(): void {
    this.suppressGridEvents(() => {
      const grid = this.m_cursorsGrid;

      grid.ClearRows();

      const plotTab = this.currentPlotTab();

      if (!plotTab) return;

      const addRow = (
        aFormat: number,
        aName: string,
        aSignal: string,
        aUnits: string,
        x: number,
        y: number,
      ): void => {
        const row = grid.GetNumberRows();
        const formats = this.m_cursorFormatsDyn[aFormat]!;

        formats[0].UpdateUnits(plotTab.GetUnitsX());
        formats[1].UpdateUnits(aUnits);

        const pending = !this.m_simulatorFrame.SimFinished();

        grid.AppendRows(1);
        grid.SetCellValue(row, COL_CURSOR_NAME, aName);
        grid.SetCellValue(row, COL_CURSOR_SIGNAL, aSignal);
        grid.SetCellValue(
          row,
          COL_CURSOR_X,
          Number.isNaN(x) ? '--' : new SPICE_VALUE(x).ToString(formats[0]),
        );
        grid.SetCellValue(
          row,
          COL_CURSOR_Y,
          pending || Number.isNaN(y) ? '--' : new SPICE_VALUE(y).ToString(formats[1]),
        );
      };

      const addCursorRow = (
        aId: number,
        aFound: NonNullable<ReturnType<typeof this.findCursor>>,
      ): void => {
        const { x, y } = aFound.cursor.GetCoords();

        addRow(formatIndex(aId), String(aId), aFound.cursor.GetName(), aFound.units, x, y);
      };

      const cursor1 = this.findCursor(plotTab, 1);
      const cursor2 = this.findCursor(plotTab, 2);

      if (cursor1) addCursorRow(1, cursor1);
      if (cursor2) addCursorRow(2, cursor2);

      if (cursor1 && cursor2 && cursor1.units === cursor2.units) {
        const from = cursor1.cursor;
        const to = cursor2.cursor;
        const signal =
          from.GetName() === to.GetName()
            ? `${to.GetName()}[2 - 1]`
            : `${to.GetName()} - ${from.GetName()}`;

        addRow(
          2,
          _('Diff'),
          signal,
          cursor1.units,
          to.GetCoords().x - from.GetCoords().x,
          to.GetCoords().y - from.GetCoords().y,
        );
      }

      // Set up the labels
      grid.SetColLabelValue(COL_CURSOR_X, plotTab.GetLabelX());

      let valColName = _('Value');

      if (cursor1) {
        if (!cursor2 || cursor1.name === cursor2.name) valColName = cursor1.name;
      } else if (cursor2) {
        valColName = cursor2.name;
      }

      for (let id = 3; id < this.m_customCursorsCnt; id++) {
        const found = this.findCursor(plotTab, id);

        if (!found) continue;

        addCursorRow(id, found);

        if (valColName !== found.name) valColName = _('Value');
      }

      grid.SetColLabelValue(COL_CURSOR_Y, valColName);
    });

    this.m_cursorsGrid.Refresh();
  }

  GetCursorFormat(aCursorId: number, aValueCol: number): SPICE_VALUE_FORMAT {
    return this.m_cursorFormatsDyn[aCursorId]![aValueCol]!;
  }

  SetCursorFormat(aCursorId: number, aValueCol: number, aFormat: SPICE_VALUE_FORMAT): void {
    this.m_cursorFormatsDyn[aCursorId]![aValueCol] = aFormat;
    this.onPlotCursorUpdate();
  }

  private onPlotCursorUpdate(): void {
    this.updatePlotCursors();
    this.OnModify();
  }

  // ---- the run -------------------------------------------------------------------------------

  async OnSimUpdate(): Promise<void> {
    this.currentPlotTab()?.ResetScales(true);

    // Drop any buffered output from the previous run and clear the console widget.
    this.m_simulatorFrame.TakeSimReportMessages();
    this.m_simConsole.Clear();

    this.prepareMultiRunState();

    // Do not export netlist, it is already stored in the simulator
    await this.applyTuners();

    this.m_refreshTimer.Start(REFRESH_INTERVAL, true);
  }

  FlushSimConsole(): void {
    const messages = this.m_simulatorFrame.TakeSimReportMessages();

    if (messages !== '') this.consoleText(messages);
  }

  SimPlotVectors(): Promise<string[]> {
    return this.simulator().AllVectors();
  }

  Signals(): string[] {
    return sortSignals([...this.m_signals, ...this.userSignals().map(([, signal]) => signal)]);
  }

  async OnSimRefresh(aFinal: boolean): Promise<void> {
    this.FlushSimConsole();

    if (aFinal) this.m_refreshTimer.Stop();

    const simTab = this.GetCurrentSimTab();

    if (!simTab) return;

    const state = this.m_multiRunState;
    const storeMultiRun = aFinal && state.active && state.currentStep < state.steps.length;

    state.storePending = storeMultiRun;

    const simType = simTab.GetSimType();
    const simulator = this.simulator();

    // FFT is run synchronously in StartSimulation(), which stores the new FFT plot name before
    // refreshing.  Ensure ngspice is on that plot before accessing its vectors.  Other simulation
    // refreshes must not run setplot here, or a rerun would switch ngspice back to a stale plot.
    if (aFinal && simType === SIM_TYPE.ST_FFT && simTab.GetSpicePlotName() !== '')
      await simulator.Command(`setplot ${simTab.GetSpicePlotName()}`);

    if (aFinal) {
      await this.applyUserDefinedSignals();
      this.updateSignalsGrid();
    }

    if (simTab instanceof SIM_PLOT_TAB) {
      simTab.SetSpicePlotName(await simulator.CurrentPlotName());

      if (simType === SIM_TYPE.ST_NOISE && aFinal) await this.showNoiseResults(simTab);

      await this.refreshTraces(simTab, aFinal);
    } else if (simType === SIM_TYPE.ST_OP && aFinal) {
      await this.showOperatingPoint();
    } else if (simType === SIM_TYPE.ST_PZ && aFinal) {
      this.consoleText(_('\n\nSimulation results:\n\n'));
      await simulator.Command('print all');
      this.FlushSimConsole();
    }

    // Non-plottable analyses (op, pz, tf, sens, disto) still create an ngspice plot; record its
    // name so a rerun can destroy it instead of leaking the vectors.
    if (aFinal && !(simTab instanceof SIM_PLOT_TAB))
      simTab.SetSpicePlotName(await simulator.CurrentPlotName());

    if (storeMultiRun) {
      state.storePending = false;
      state.storedSteps = state.currentStep + 1;
    }

    if (aFinal && state.active) {
      if (state.currentStep + 1 < state.steps.length) {
        state.currentStep++;
        wxQueueEvent(this, simUpdateEvent());
      } else {
        // The steps stay: they are what the finished runs' labels are made of
        state.active = false;
        state.currentStep = 0;
        state.storePending = false;
        this.m_tunerOverrides.clear();
      }
    }
  }

  private async showNoiseResults(aSimTab: SIM_TAB): Promise<void> {
    const simulator = this.simulator();

    this.consoleText(_('\n\nSimulation results:\n\n'));

    // The simulator will create noise1 & noise2 on the first run, noise3 and noise4
    // on the second, etc.  The first plot for each run contains the spectral density
    // noise vectors and second contains the integrated noise.
    const number = Number.parseInt(aSimTab.GetSpicePlotName().slice(5), 10);

    for (const vec of await simulator.AllVectors()) {
      const [value] = await simulator.GetRealVector(vec, 1);

      if (value !== undefined)
        this.consoleText(`${vec}: ${new SPICE_VALUE(value).ToSpiceString()}V\n`);
    }

    await simulator.Command(`setplot noise${number - 1}`);
    aSimTab.SetSpicePlotName(await simulator.CurrentPlotName());
  }

  /** If there are any signals plotted, update them; what is no longer a signal goes. */
  private async refreshTraces(aPlotTab: SIM_PLOT_TAB, aFinal: boolean): Promise<void> {
    const simType = aPlotTab.GetSimType();
    const traceMap = new Map<TRACE, { vector: string; type: number; clear: boolean }>();

    // NB: m_signals are already broken out into gain/phase, but m_userDefinedSignals are
    // as the user typed them
    for (const signal of this.m_signals) {
      const { vectorName, traceType } = this.vectorNameFromSignalName(aPlotTab, signal);
      const trace = aPlotTab.GetTrace(vectorName, traceType);

      if (trace) traceMap.set(trace, { vector: vectorName, type: traceType, clear: false });
    }

    // A user-defined signal is only made when the run ends
    for (const [, signal] of this.userSignals()) {
      const { vectorName, traceType } = this.vectorNameFromSignalName(aPlotTab, signal);

      for (const type of subTypes(simType, traceType)) {
        const trace = aPlotTab.GetTrace(vectorName, type);

        if (trace) traceMap.set(trace, { vector: vectorName, type, clear: !aFinal });
      }
    }

    // Two passes so that DC-sweep sub-traces get deleted and re-created:
    for (const [, trace] of aPlotTab.GetTraces())
      if (!traceMap.has(trace)) aPlotTab.DeleteTrace(trace);

    const dataX: DATA_X = {};

    for (const { vector, type, clear } of traceMap.values())
      await this.updateTrace(vector, type, aPlotTab, dataX, clear);

    aPlotTab.GetPlotWin().UpdateAll();

    if (aFinal) {
      await this.updateMeasurements();
      aPlotTab.ResetScales(true);
    }

    aPlotTab.GetPlotWin().Fit();

    this.updatePlotCursors();
  }

  private async showOperatingPoint(): Promise<void> {
    const simulator = this.simulator();
    const units: Record<number, string> = {
      [SPT_VOLTAGE]: 'V',
      [SPT_CURRENT]: 'A',
      [SPT_POWER]: 'W',
    };
    let text = _('\n\nSimulation results:\n\n');

    for (const vec of await simulator.AllVectors()) {
      const [value] = await simulator.GetRealVector(vec, 1);

      if (value === undefined) continue;

      const { type, signal } = this.circuitModel().VectorToSignal(vec);
      const tab = 25; // characters
      const padding = signal.length < tab ? tab - signal.length : 1;

      text += `${signal}:${' '.repeat(padding)}${new SPICE_VALUE(value).ToSpiceString()}${units[type] ?? '?'}\n`;

      // V(net) and I(R1) are kept by what is in the parentheses
      let name = units[type] !== undefined ? signal.slice(2, -1) : signal;

      if (type === SPT_POWER) name += ':power';

      this.m_schematicFrame.Schematic().SetOperatingPoint(name, value);
    }

    this.consoleText(text);
  }

  // ---- multi-run -----------------------------------------------------------------------------

  private clearMultiRunState(): void {
    const state = this.m_multiRunState;

    state.active = false;
    state.tuners = [];
    state.steps = [];
    state.currentStep = 0;
    state.storePending = false;
    state.traces.clear();
    state.storedSteps = 0;

    this.m_tunerOverrides.clear();
  }

  private prepareMultiRunState(): void {
    this.m_tunerOverrides.clear();

    const state = this.m_multiRunState;
    const multiTuners = this.m_tuners.filter((tuner) => tuner.GetRunMode() === RUN_MODE.MULTI);

    if (multiTuners.length === 0) {
      this.clearMultiRunState();
      return;
    }

    const tunersChanged =
      multiTuners.length !== state.tuners.length ||
      multiTuners.some((tuner, i) => tuner !== state.tuners[i]);

    if (state.active && tunersChanged) this.clearMultiRunState();

    if (!state.active) {
      this.clearMultiRunState();

      state.tuners = multiTuners;
      state.steps = this.calculateMultiRunSteps(multiTuners);

      if (state.steps.length < 2) {
        state.steps = [];
        return;
      }

      state.active = true;
    }

    for (const [tuner, value] of state.steps[state.currentStep] ?? [])
      this.m_tunerOverrides.set(tuner, value);
  }

  /** Every combination of the tuners' values, the last tuner's fastest, up to the limit. */
  private calculateMultiRunSteps(aTuners: readonly TUNER_SLIDER[]): MULTI_RUN_STEP[] {
    const limit = Math.max(1, ADVANCED_CFG.GetCfg().m_SimulatorMultiRunCombinationLimit);
    let steps: MULTI_RUN_STEP[] = [new Map()];

    for (const tuner of aTuners) {
      const start = tuner.GetMin().ToDouble();
      const stepCount = tuner.GetStepCount();
      const increment = (tuner.GetMax().ToDouble() - start) / (stepCount - 1);

      steps = steps
        .flatMap((step) =>
          Array.from({ length: stepCount }, (_v, ii) =>
            new Map(step).set(tuner, start + increment * ii),
          ),
        )
        .slice(0, limit);
    }

    return steps;
  }

  private recordMultiRunData(
    aVectorName: string,
    aTraceType: number,
    aX: ArrayLike<number>,
    aY: ArrayLike<number>,
  ): void {
    if (aX.length === 0 || aY.length === 0) return;

    const key = `${aVectorName}|${aTraceType}`;
    let trace = this.m_multiRunState.traces.get(key);

    if (!trace) {
      trace = { xValues: aX, yValues: [] };
      this.m_multiRunState.traces.set(key, trace);
    }

    if (trace.xValues.length === aX.length) trace.yValues[this.m_multiRunState.currentStep] = aY;
  }

  OnModify(): void {
    this.m_simulatorFrame.OnModify();
  }
}

/** Where cursor \a aCursorId's formats are in m_cursorFormatsDyn: 2 is the difference's. */
function formatIndex(aCursorId: number): number {
  return aCursorId < 3 ? aCursorId - 1 : aCursorId;
}

/** `wxString::ToLong`: the whole string, or null. */
function toLong(aText: string): number | null {
  return /^\s*[+-]?\d+$/.test(aText) ? Number(aText) : null;
}

/** What each of a tab's commands other than the analysis itself turns on. */
const OPTION_COMMANDS: readonly (readonly [string, number])[] = [
  ['.kicad adjustpaths', OPTION_ADJUST_INCLUDE_PATHS],
  ['.save all', OPTION_SAVE_ALL_VOLTAGES],
  ['.probe alli', OPTION_SAVE_ALL_CURRENTS],
  ['.probe allp', OPTION_SAVE_ALL_DISSIPATIONS],
];

function readCommands(aCommands: readonly JsonValue[]): { simCommand: string; simOptions: number } {
  let simCommand = '';
  let simOptions = OPTION_ADJUST_PASSIVE_VALS | OPTION_SAVE_ALL_EVENTS;

  for (const cmd of aCommands) {
    const option = OPTION_COMMANDS.find(([name]) => cmd === name)?.[1];

    if (option !== undefined) simOptions |= option;
    else if (cmd === '.kicad esavenone') simOptions &= ~OPTION_SAVE_ALL_EVENTS;
    else simCommand += String(cmd).trimEnd();
  }

  return { simCommand, simOptions };
}

function readLegacyCommand(
  aCommand: string,
  aVersion: number,
): { simCommand: string; simOptions: number } {
  let simCommand = '';
  let simOptions = OPTION_DEFAULT_FLAGS;

  if (aVersion >= 2)
    simOptions &= ~(
      OPTION_ADJUST_INCLUDE_PATHS |
      OPTION_SAVE_ALL_VOLTAGES |
      OPTION_SAVE_ALL_CURRENTS
    );

  if (aVersion >= 3) simOptions &= ~OPTION_SAVE_ALL_DISSIPATIONS;

  for (const line of tokenize(aCommand, /[\r\n]+/)) {
    const option = OPTION_COMMANDS.find(([name]) => line.startsWith(name))?.[1];

    if (option !== undefined) simOptions |= option;
    else simCommand += `${line}\n`;
  }

  return { simCommand, simOptions };
}

/** A plot tab's own members of the workbook; its traces wait for the netlist. */
function loadPlotTab(aPlotTab: SIM_PLOT_TAB, aTabJs: JsonObject): void {
  const plotWin = aPlotTab.GetPlotWin();

  for (const m_js of list(aTabJs.measurements))
    aPlotTab
      .Measurements()
      .push([member(m_js, 'expr', 'string'), member(m_js, 'format', 'string')]);

  aPlotTab.SetDottedSecondary(member(aTabJs, 'dottedSecondary', 'boolean'));
  aPlotTab.ShowGrid(member(aTabJs, 'showGrid', 'boolean'));

  if (aTabJs.fixedY3scale) aPlotTab.EnsureThirdYAxisExists();

  for (const [scale_js, set] of [
    [aTabJs.fixedY1scale, aPlotTab.SetY1Scale],
    [aTabJs.fixedY2scale, aPlotTab.SetY2Scale],
    [aTabJs.fixedY3scale, aPlotTab.SetY3Scale],
  ] as const) {
    if (!scale_js) continue;

    set.call(aPlotTab, true, member(scale_js, 'min', 'number'), member(scale_js, 'max', 'number'));
    plotWin.LockY(true);
  }

  if (aTabJs.legend) {
    aPlotTab.SetLegendPosition({
      x: member(aTabJs.legend, 'x', 'number'),
      y: member(aTabJs.legend, 'y', 'number'),
    });
    aPlotTab.ShowLegend(true);
  }

  if (aTabJs.margins) {
    plotWin.SetMargins(
      member(aTabJs.margins, 'top', 'number'),
      member(aTabJs.margins, 'right', 'number'),
      member(aTabJs.margins, 'bottom', 'number'),
      member(aTabJs.margins, 'left', 'number'),
    );
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `SIMULATOR_CONTROL` (eeschema/tools/simulator_control.{h,cpp}): the actions of the simulator
 * window - its workbook, its analyses, its plot and the runs.
 */
import { SaveClipboard } from '@ziroeda/common/clipboard.js';
import { WX_STRING_REPORTER } from '@ziroeda/common/reporter.js';
import { STRING_FORMATTER } from '@ziroeda/common/richio.js';
import { formatG } from '@ziroeda/common/string_utils.js';
import { ACTIONS } from '@ziroeda/common/tool/actions.js';
import type { TOOL_EVENT } from '@ziroeda/common/tool/tool_event.js';
import { SYNC_HANDLER, TOOL_INTERACTIVE } from '@ziroeda/common/tool/tool_interactive.js';
import { mpWindow } from '@ziroeda/common/widgets/mathplot.js';
import {
  WorkbookFileExtension,
  workbookFileWildcard,
} from '@ziroeda/common/wildcards_and_files_ext.js';
import { bytesToBase64 } from '@ziroeda/common/drawing_sheet/ds_bitmap.js';
import {
  wxFD_FILE_MUST_EXIST,
  wxFD_OPEN,
  wxFD_OVERWRITE_PROMPT,
  wxFD_SAVE,
  wxHORIZONTAL,
  wxVERTICAL,
} from '@ziroeda/wx/defs.js';
import { wxID_OK } from '@ziroeda/wx/menu.js';
import { _ } from '@ziroeda/wx/translation.js';
import { SIM_PLOT_TAB } from '../sim/sim_plot_tab.js';
import type { SIMULATOR_FRAME } from '../sim/simulator_frame.js';
import { SCH_ACTIONS } from './sch_actions.js';

/** `ExportPlotAsCSV`'s SEPARATOR. */
const SEPARATOR = ';';
const MIME_BASE64_LENGTH = 76;

/** `NETLIST_VIEW_DIALOG`: the netlist, and what was said making it. */
export interface NETLIST_VIEW_DIALOG_ARG {
  netlist: string;
  reporter: WX_STRING_REPORTER;
}

/** `DIALOG_USER_DEFINED_SIGNALS`: the signals, which OK replaces. */
export interface USER_DEFINED_SIGNALS_ARG {
  signals: ReadonlyMap<number, string>;
}

export class SIMULATOR_CONTROL extends TOOL_INTERACTIVE {
  constructor() {
    super('eeschema.SimulatorControl');
  }

  override Reset(): void {}

  private frame(): SIMULATOR_FRAME {
    return this.getEditFrame<SIMULATOR_FRAME>()!;
  }

  private plotTab(): SIM_PLOT_TAB | null {
    const simTab = this.frame().GetCurrentSimTab();

    return simTab instanceof SIM_PLOT_TAB ? simTab : null;
  }

  private workbook(): string {
    return this.frame().GetSimulator().Settings()!.GetWorkbookFilename();
  }

  private projectName(): string {
    return this.frame().Prj().GetProjectName() || _('noname');
  }

  private getDefaultFilename(): string {
    const workbook = this.workbook();

    return (
      workbook.slice(workbook.lastIndexOf('/') + 1) ||
      `${this.projectName()}.${WorkbookFileExtension}`
    );
  }

  private getDefaultPath(): string {
    const path = this.frame().Prj().AbsolutePath(this.workbook());

    return path.slice(0, path.lastIndexOf('/'));
  }

  NewAnalysisTab(): number {
    void this.frame().NewAnalysis();
    return 0;
  }

  async OpenWorkbook(): Promise<void> {
    const path = await this.frame().ShowFileDialog(
      _('Open Simulation Workbook'),
      this.getDefaultPath(),
      '',
      workbookFileWildcard(),
      wxFD_OPEN | wxFD_FILE_MUST_EXIST,
    );

    if (path !== null) await this.frame().LoadWorkbook(path);
  }

  async SaveWorkbook(aAs: boolean): Promise<void> {
    let filename: string | null = aAs ? '' : this.workbook();

    if (filename === '') {
      filename = await this.frame().ShowFileDialog(
        _('Save Simulation Workbook As'),
        this.getDefaultPath(),
        this.getDefaultFilename(),
        workbookFileWildcard(),
        wxFD_SAVE | wxFD_OVERWRITE_PROMPT,
      );
    }

    if (filename !== null) this.frame().SaveWorkbook(this.frame().Prj().AbsolutePath(filename));
  }

  private async screenshot(): Promise<Blob | null> {
    const plotTab = this.plotTab();

    return plotTab ? await this.frame().Screenshot(plotTab.GetPlotWin()) : null;
  }

  async ExportPlotAsPNG(): Promise<void> {
    const png = await this.screenshot();

    if (png) this.frame().Download(png, `${this.projectName()}.png`);
  }

  async ExportPlotToClipboard(): Promise<void> {
    // The clipboard takes the promise, so that it is asked while the click still counts
    const png = this.screenshot().then((aPng) => aPng ?? new Blob([], { type: 'image/png' }));

    if (this.plotTab())
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).catch(() => {});
  }

  async ExportPlotToSchematic(): Promise<void> {
    const png = await this.screenshot();

    if (!png) return;

    // Create a SCH_BITMAP data string
    const data = bytesToBase64(new Uint8Array(await png.arrayBuffer()));
    let text = '(image (at 0 0)\n  (data\n';

    for (let first = 0; first < data.length; first += MIME_BASE64_LENGTH)
      text += `    "${data.slice(first, first + MIME_BASE64_LENGTH)}"\n`;

    SaveClipboard(`${text}  )\n)\n`);

    const schematicFrame = this.frame().GetSchematicFrame();

    schematicFrame.Raise();
    schematicFrame.GetToolManager()?.PostAction(ACTIONS.paste);
  }

  async ExportPlotAsCSV(): Promise<void> {
    const plotTab = this.plotTab();
    const traces = plotTab?.GetTraces().map(([, trace]) => trace) ?? [];

    if (!plotTab || traces.length === 0) return;

    const simulator = this.frame().GetSimulator();
    const xAxisName = await simulator.GetXAxis(plotTab.GetSimType());
    const row = (aCells: readonly string[]): string =>
      `${aCells.map((cell) => cell + SEPARATOR).join('')}\r\n`;

    // write column header names on the first row
    let csv = row([xAxisName, ...traces.map((trace) => trace.GetDisplayName())]);

    // write each row's numerical value
    const dataX = traces[0]!.GetDataX();

    for (let curRow = 0; curRow < dataX.length; curRow++) {
      // A trace of a signal not in this run is shorter; upstream throws on it
      const values = traces.map((trace) => trace.GetDataY()[curRow]);

      csv += row([
        formatG(dataX[curRow]!, 6),
        ...values.map((value) => (value === undefined ? '' : formatG(value, 6))),
      ]);
    }

    this.frame().Download(new Blob([csv], { type: 'text/csv' }), `${this.projectName()}.csv`);
  }

  Zoom(aEvent: TOOL_EVENT): number {
    const plot = this.plotTab()?.GetPlotWin();

    if (!plot) return 0;

    const factor = mpWindow.zoomIncrementalFactor;

    if (aEvent.IsAction(ACTIONS.zoomInCenter)) plot.ZoomIn();
    else if (aEvent.IsAction(ACTIONS.zoomOutCenter)) plot.ZoomOut();
    else if (aEvent.IsAction(ACTIONS.zoomInHorizontally)) plot.ZoomIn(null, factor, wxHORIZONTAL);
    else if (aEvent.IsAction(ACTIONS.zoomOutHorizontally)) plot.ZoomOut(null, factor, wxHORIZONTAL);
    else if (aEvent.IsAction(ACTIONS.zoomInVertically)) plot.ZoomIn(null, factor, wxVERTICAL);
    else if (aEvent.IsAction(ACTIONS.zoomOutVertically)) plot.ZoomOut(null, factor, wxVERTICAL);
    else if (aEvent.IsAction(ACTIONS.zoomFitScreen)) plot.OnFit();

    return 0;
  }

  UndoZoom(): number {
    this.plotTab()?.GetPlotWin().ZoomUndo();
    return 0;
  }

  RedoZoom(): number {
    this.plotTab()?.GetPlotWin().ZoomRedo();
    return 0;
  }

  ToggleSimConsolePanel(): number {
    this.frame().ToggleSimConsole();
    return 0;
  }

  ToggleSimSidePanel(): number {
    this.frame().ToggleSimSidePanel();
    return 0;
  }

  /** One of the plot's own switches turned over, which changes the workbook. */
  private togglePlot(aToggle: (aPlotTab: SIM_PLOT_TAB) => void): number {
    const plotTab = this.plotTab();

    if (plotTab) {
      aToggle(plotTab);
      this.frame().OnModify();
    }

    return 0;
  }

  ToggleGrid(): number {
    return this.togglePlot((plotTab) => plotTab.ShowGrid(!plotTab.IsGridShown()));
  }

  ToggleLegend(): number {
    return this.togglePlot((plotTab) => plotTab.ShowLegend(!plotTab.IsLegendShown()));
  }

  ToggleDottedSecondary(): number {
    return this.togglePlot((plotTab) => plotTab.SetDottedSecondary(!plotTab.GetDottedSecondary()));
  }

  ToggleDarkModePlots(): number {
    this.frame().ToggleDarkModePlots();
    return 0;
  }

  EditAnalysisTab(): number {
    void this.frame().EditAnalysis();
    return 0;
  }

  async RunSimulation(): Promise<void> {
    const frame = this.frame();
    const simulator = frame.GetSimulator();

    if (simulator.IsRunning()) {
      await simulator.Stop();
      return;
    }

    if (!frame.GetCurrentSimTab()) await frame.NewAnalysis();

    if (frame.GetCurrentSimTab()) await frame.StartSimulation();
  }

  /** The schematic's own picker, in the schematic's window. */
  private pickInSchematic(aAction: typeof SCH_ACTIONS.simProbe): number {
    const schematicFrame = this.frame().GetSchematicFrame();

    schematicFrame.Raise();
    schematicFrame.GetToolManager()?.PostAction(aAction);
    return 0;
  }

  Probe(): number {
    return this.pickInSchematic(SCH_ACTIONS.simProbe);
  }

  Tune(): number {
    return this.pickInSchematic(SCH_ACTIONS.simTune);
  }

  async EditUserDefinedSignals(): Promise<void> {
    const dlg: USER_DEFINED_SIGNALS_ARG = { signals: this.frame().UserDefinedSignals() };

    if ((await this.frame().ShowModalDialog('DIALOG_USER_DEFINED_SIGNALS', dlg)) === wxID_OK)
      await this.frame().SetUserDefinedSignals(dlg.signals);
  }

  ShowNetlist(): number {
    const frame = this.frame();
    const formatter = new STRING_FORMATTER();
    const reporter = new WX_STRING_REPORTER();

    frame
      .GetCircuitModel()
      .GetNetlist(frame.GetCurrentSimCommand(), frame.GetCurrentOptions(), formatter, reporter);

    const dlg: NETLIST_VIEW_DIALOG_ARG = { netlist: formatter.GetString(), reporter };

    void frame.ShowModalDialog('NETLIST_VIEW_DIALOG', dlg);
    return 0;
  }

  protected override setTransitions(): void {
    const go = (
      aAction: typeof SCH_ACTIONS.simProbe,
      aHandler: (aEvent: TOOL_EVENT) => number | Promise<void>,
    ): void =>
      this.Go(
        SYNC_HANDLER((aEvent: TOOL_EVENT) => {
          const result = aHandler.call(this, aEvent);

          return typeof result === 'number' ? result : 0;
        }),
        aAction.MakeEvent(),
      );

    go(SCH_ACTIONS.newAnalysisTab, this.NewAnalysisTab);
    go(SCH_ACTIONS.openWorkbook, this.OpenWorkbook);
    go(SCH_ACTIONS.saveWorkbook, () => this.SaveWorkbook(false));
    go(SCH_ACTIONS.saveWorkbookAs, () => this.SaveWorkbook(true));
    go(SCH_ACTIONS.exportPlotAsPNG, this.ExportPlotAsPNG);
    go(SCH_ACTIONS.exportPlotAsCSV, this.ExportPlotAsCSV);
    go(SCH_ACTIONS.exportPlotToClipboard, this.ExportPlotToClipboard);
    go(SCH_ACTIONS.exportPlotToSchematic, this.ExportPlotToSchematic);

    go(SCH_ACTIONS.toggleSimConsole, this.ToggleSimConsolePanel);
    go(SCH_ACTIONS.toggleSimSidePanel, this.ToggleSimSidePanel);

    for (const action of [
      ACTIONS.zoomInCenter,
      ACTIONS.zoomOutCenter,
      ACTIONS.zoomInHorizontally,
      ACTIONS.zoomOutHorizontally,
      ACTIONS.zoomInVertically,
      ACTIONS.zoomOutVertically,
      ACTIONS.zoomFitScreen,
    ])
      go(action, this.Zoom);

    go(ACTIONS.zoomUndo, this.UndoZoom);
    go(ACTIONS.zoomRedo, this.RedoZoom);
    go(ACTIONS.toggleGrid, this.ToggleGrid);
    go(SCH_ACTIONS.toggleLegend, this.ToggleLegend);
    go(SCH_ACTIONS.toggleDottedSecondary, this.ToggleDottedSecondary);
    go(SCH_ACTIONS.toggleDarkModePlots, this.ToggleDarkModePlots);

    go(SCH_ACTIONS.simAnalysisProperties, this.EditAnalysisTab);
    go(SCH_ACTIONS.runSimulation, this.RunSimulation);
    go(SCH_ACTIONS.stopSimulation, this.RunSimulation);
    go(SCH_ACTIONS.simProbe, this.Probe);
    go(SCH_ACTIONS.simTune, this.Tune);

    go(SCH_ACTIONS.editUserDefinedSignals, this.EditUserDefinedSignals);
    go(SCH_ACTIONS.showNetlist, this.ShowNetlist);
  }
}

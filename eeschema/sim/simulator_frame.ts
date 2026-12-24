// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/simulator_frame.{h,cpp}`: `SIMULATOR_FRAME`, the simulator window: the simulator,
 * the circuit model it runs, and what starts, stops and reports a run. Its panels are
 * SIMULATOR_FRAME_UI; the window itself is `simulator_frame_ui_base.tsx`.
 *
 * Upstream everything here happens on the UI thread, one thing after another. The simulator
 * answers from a worker here, so whatever has to ask it something takes its turn in Serialize().
 */
import {
  DisplayErrorMessage,
  DisplayInfoMessage,
  handleUnsavedChanges,
  IsOK,
  type UnsavedChangesResult,
} from '@ziroeda/common/confirm.js';
import { KIWAY_PLAYER } from '@ziroeda/common/kiway_player.js';
import { Pgm } from '@ziroeda/common/pgm_base.js';
import { unityScale } from '@ziroeda/common/eda_units.js';
import { FRAME_T } from '@ziroeda/common/frame_type.js';
import {
  NULL_REPORTER,
  RPT_SEVERITY_ERROR,
  RPT_SEVERITY_UNDEFINED,
  RPT_SEVERITY_WARNING,
  WX_STRING_REPORTER,
} from '@ziroeda/common/reporter.js';
import type { APP_SETTINGS_BASE } from '@ziroeda/common/settings/app_settings.js';
import { ACTION_CONDITIONS } from '@ziroeda/common/tool/action_manager.js';
import { ACTIONS } from '@ziroeda/common/tool/actions.js';
import { COMMON_CONTROL } from '@ziroeda/common/tool/common_control.js';
import { TOOL_DISPATCHER } from '@ziroeda/common/tool/tool_dispatcher.js';
import { TOOL_MANAGER } from '@ziroeda/common/tool/tool_manager.js';
import type { mpWindow } from '@ziroeda/common/widgets/mathplot.js';
import type { ChooserFilter } from '@ziroeda/wx/filedlg.js';
import { wxFileExists, wxIsFileWritable } from '@ziroeda/wx/filefn.js';
import { wxID_CANCEL, wxID_OK } from '@ziroeda/wx/menu.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxEvent, wxQueueEvent } from '@ziroeda/wx/wx_event.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { DIALOG_SIM_COMMAND } from '../dialogs/dialog_sim_command.js';
import {
  currentEeschemaSettings,
  eeschemaKifaceSettings,
  updateEeschemaSettings,
} from '../eeschema_settings.js';
import { OPTION_DEFAULT_FLAGS } from '../netlist_exporters/netlist_exporter_spice.js';
import type { SCH_EDIT_FRAME } from '../sch_edit_frame.js';
import type { SCH_SHEET_PATH } from '../sch_sheet_path.js';
import type { SCH_SYMBOL } from '../sch_symbol.js';
import type { SCHEMATIC_SETTINGS } from '../schematic_settings.js';
import { SCH_ACTIONS } from '../tools/sch_actions.js';
import { SIMULATOR_CONTROL } from '../tools/simulator_control.js';
import { CreateSimulatorInstance } from './ngspice.js';
import { SIM_PLOT_TAB } from './sim_plot_tab.js';
import type { SIM_TAB } from './sim_tab.js';
import {
  EVT_SIM_FINISHED,
  EVT_SIM_STARTED,
  EVT_SIM_UPDATE,
  SIM_TYPE,
  SPT_CURRENT,
  SPT_VOLTAGE,
} from './sim_types.js';
import { SIMULATOR_FRAME_UI } from './simulator_frame_ui.js';
import { SPICE_CIRCUIT_MODEL } from './spice_circuit_model.js';
import {
  NGSPICE_COMPATIBILITY_MODE,
  type NGSPICE_SETTINGS,
  type SPICE_SETTINGS,
} from './spice_settings.js';
import { SIM_STATE, type SPICE_SIMULATOR } from './spice_simulator.js';

/** The dialogs the window shows for the frame; each is handed the object it edits. */
export type SIMULATOR_DIALOG =
  | 'DIALOG_SIM_COMMAND'
  | 'DIALOG_SIM_FORMAT_VALUE'
  | 'DIALOG_USER_DEFINED_SIGNALS'
  | 'NETLIST_VIEW_DIALOG';

/** What the window answers for the frame. */
export interface SIMULATOR_FRAME_HOOKS {
  /** `SetTitle( title )`. */
  setTitle?(aTitle: string): void;
  /** `Destroy()`. */
  destroy?(): void;
  /** `SetCursor( wxCURSOR_ARROWWAIT )`, and back. */
  setBusy?(aBusy: boolean): void;
  /** `dlg.ShowModal()` on one of the frame's dialogs. */
  showModal?(aDialog: SIMULATOR_DIALOG, aArg: unknown): Promise<number>;
  /** `WX_TEXT_ENTRY_DIALOG`: null when cancelled. */
  textEntry?(aMessage: string, aCaption: string, aValue: string): Promise<string | null>;
  /** `wxFileDialog`: null when cancelled. */
  fileDialog?(
    aTitle: string,
    aDefaultDir: string,
    aDefaultFile: string,
    aWildcard: ChooserFilter,
    aStyle: number,
  ): Promise<string | null>;
  /** `UnsavedChangesDialog( this, aMessage )`. */
  unsavedChanges?(aMessage: string): Promise<UnsavedChangesResult>;
  /** `mpWindow::SaveScreenshot` as a PNG. */
  screenshot?(aPlot: mpWindow): Promise<Blob>;
  /** A file made for the user: it goes to their computer, not into the project. */
  download?(aFile: Blob, aFileName: string): void;
}

/** Don't let the dialog grow too tall: you may not be able to get to the OK button. */
const MAX_MESSAGES = 20;

export class SIMULATOR_FRAME extends KIWAY_PLAYER {
  private readonly m_ui: SIMULATOR_FRAME_UI;
  private readonly m_simulator: SPICE_SIMULATOR = CreateSimulatorInstance();
  private readonly m_circuitModel: SPICE_CIRCUIT_MODEL;
  private readonly m_consoleReporter = new WX_STRING_REPORTER();
  private m_simFinished = false;
  private m_workbookModified = false;
  /** The turns of Serialize(), each starting when the one before it is done. */
  private m_turns: Promise<unknown> = Promise.resolve();
  /** An EVT_SIM_UPDATE is waiting for its turn, and will see whatever changes until then. */
  private m_updateQueued = false;
  /** The runs started, and the last one whose end was taken in: a run ends once. */
  private m_runs = 0;
  private m_finishedRun = 0;

  constructor(
    private readonly m_schematicFrame: SCH_EDIT_FRAME,
    private readonly hooks: SIMULATOR_FRAME_HOOKS = {},
  ) {
    super(FRAME_T.FRAME_SIMULATOR, unityScale, 'unscaled');

    this.m_aboutTitle = _('ZiroEDA Schematic Editor');
    this.SetKiway(m_schematicFrame.Kiway());

    this.m_ui = new SIMULATOR_FRAME_UI(
      this,
      m_schematicFrame,
      structuredClone(currentEeschemaSettings().simulator),
    );
    this.LoadSettings(this.config());

    const cfg = this.ngspiceSettings();

    this.m_simulator.SetSettings(cfg);

    if (cfg.GetWorkbookFilename() === '')
      cfg.SetCompatibilityMode(NGSPICE_COMPATIBILITY_MODE.LT_PSPICE);

    this.m_circuitModel = new SPICE_CIRCUIT_MODEL(m_schematicFrame.Schematic());

    this.setupTools();
    this.setupUIConditions();

    this.GetEventHandler().Connect(EVT_SIM_UPDATE, () => void this.onUpdateSim());
    this.GetEventHandler().Connect(EVT_SIM_STARTED, () => this.hooks.setBusy?.(true));
    this.GetEventHandler().Connect(EVT_SIM_FINISHED, () => void this.onSimFinished());
  }

  /**
   * The constructor's half that needs the simulator: it reports to this frame from here on, it
   * loads, and so does the workbook.
   */
  async Start(): Promise<void> {
    this.m_simulator.SetReporter(this.m_consoleReporter);
    this.m_simulator.SetSimStateListener({
      OnSimStateChange: (_aObject, aNewState) =>
        wxQueueEvent(
          this.GetEventHandler(),
          new wxEvent(aNewState === SIM_STATE.SIM_IDLE ? EVT_SIM_FINISHED : EVT_SIM_STARTED, true),
        ),
    });

    await this.Serialize(async () => {
      await this.m_simulator.Init();
      await this.m_ui.InitWorkbook();
      this.m_ui.FlushSimConsole();
    });

    this.clearModified();
  }

  /**
   * Run \a aWork when what was handed in before it is done. Work that is part of a turn calls what
   * it needs directly: waiting for a turn of its own it would wait for itself.
   */
  Serialize<T>(aWork: () => Promise<T>): Promise<T> {
    const turn = this.m_turns.then(aWork);

    this.m_turns = turn.catch(() => {});
    return turn;
  }

  private setupTools(): void {
    this.m_toolManager = new TOOL_MANAGER();
    this.m_toolManager.SetEnvironment(null, null, null, this.config(), this);
    this.m_toolDispatcher = new TOOL_DISPATCHER(this.m_toolManager);

    // Register tools
    this.m_toolManager.RegisterTool(new COMMON_CONTROL());
    this.m_toolManager.RegisterTool(new SIMULATOR_CONTROL());
    this.m_toolManager.InitTools();
  }

  override ShowChangedLanguage(): void {
    this.UpdateTitle();
    this.m_ui.ShowChangedLanguage();
  }

  /** `Prj().GetProjectFile().m_SchematicSettings->m_NgspiceSettings` */
  private ngspiceSettings(): NGSPICE_SETTINGS {
    return (this.Prj().GetProjectFile().m_SchematicSettings as unknown as SCHEMATIC_SETTINGS)
      .m_NgspiceSettings;
  }

  override config(): APP_SETTINGS_BASE {
    return eeschemaKifaceSettings();
  }

  override SaveSettings(aCfg: APP_SETTINGS_BASE): void {
    super.SaveSettings(aCfg);
    updateEeschemaSettings((cfg) => this.m_ui.SaveSettings(cfg.simulator));

    this.saveNgspiceSettings();
  }

  /**
   * The workbook's name and the compatibility mode into the project. Upstream leaves writing the
   * project file to the schematic's next save; the window's save here does not write it, and a
   * browser tab closes without asking, so it is written now.
   */
  private saveNgspiceSettings(): void {
    if (!this.ngspiceSettings().SaveToFile()) return;

    this.m_schematicFrame.OnModify();
    Pgm().GetSettingsManager().SaveProject(this.Prj());
  }

  override CommonSettingsChanged(aFlags = 0): void {
    super.CommonSettingsChanged(aFlags);
    this.m_ui.ApplyPreferences(currentEeschemaSettings().simulator);
  }

  GetUI(): SIMULATOR_FRAME_UI {
    return this.m_ui;
  }

  /** @return the current schematic frame */
  GetSchematicFrame(): SCH_EDIT_FRAME {
    return this.m_schematicFrame;
  }

  GetSimulator(): SPICE_SIMULATOR {
    return this.m_simulator;
  }

  GetCircuitModel(): SPICE_CIRCUIT_MODEL {
    return this.m_circuitModel;
  }

  SimFinished(): boolean {
    return this.m_simFinished;
  }

  GetCurrentSimCommand(): string {
    return this.GetCurrentSimTab()?.GetSimCommand() ?? this.m_circuitModel.GetSchTextSimCommand();
  }

  GetCurrentSimType(): SIM_TYPE {
    return SPICE_CIRCUIT_MODEL.CommandToSimType(this.GetCurrentSimCommand());
  }

  GetCurrentOptions(): number {
    return this.GetCurrentSimTab()?.GetSimOptions() ?? OPTION_DEFAULT_FLAGS;
  }

  /** Set the main window title bar text. */
  UpdateTitle(): void {
    const filename = this.Prj().AbsolutePath(this.ngspiceSettings().GetWorkbookFilename());
    const exists = wxFileExists(filename);
    const name = filename.slice(filename.lastIndexOf('/') + 1).replace(/(.)\.[^.]*$/, '$1');
    let title = this.m_workbookModified ? `*${name}` : name;

    if (exists && !wxIsFileWritable(filename)) title += ` ${_('[Read Only]')}`;
    if (!exists) title += ` ${_('[Unsaved]')}`;

    this.hooks.setTitle?.(`${title} \u2014 ${_('SPICE Simulator')}`);
  }

  private showNetlistErrors(aReporter: WX_STRING_REPORTER): void {
    if (!aReporter.HasMessage()) return;

    let lines = aReporter.GetMessages().split('\n');

    if (lines.length > MAX_MESSAGES) lines = [...lines.slice(0, MAX_MESSAGES), '...'];

    if (aReporter.HasMessageOfSeverity(RPT_SEVERITY_UNDEFINED | RPT_SEVERITY_ERROR))
      DisplayErrorMessage(_('Errors during netlist generation.'), lines.join('\n'));
    else if (aReporter.HasMessageOfSeverity(RPT_SEVERITY_WARNING))
      void DisplayInfoMessage(_('Warnings during netlist generation.'), lines.join('\n'));
  }

  /** Check and load the current netlist into the simulator. */
  async LoadSimulator(aSimCommand: string, aSimOptions: number): Promise<boolean> {
    if (
      !(await this.m_schematicFrame.ReadyToNetlist(
        _('Simulator requires a fully annotated schematic.'),
      ))
    )
      return false;

    return this.ReloadSimulator(aSimCommand, aSimOptions);
  }

  /** Re-send the current command and settings to the simulator. Use the existing netlist. */
  async ReloadSimulator(aSimCommand: string, aSimOptions: number): Promise<boolean> {
    const reporter = new WX_STRING_REPORTER();
    const success = await this.m_simulator.Attach(
      this.m_circuitModel,
      aSimCommand,
      aSimOptions,
      this.Prj().GetProjectPath(),
      reporter,
    );

    this.showNetlistErrors(reporter);
    return success;
  }

  /** Free the ngspice plot of a tab's previous run, unless another tab still shows it. */
  private async destroyTabPlot(aSimTab: SIM_TAB): Promise<void> {
    const oldPlotName = aSimTab.GetSpicePlotName();

    if (oldPlotName === '') return;

    aSimTab.SetSpicePlotName('');

    // A run may report a plot that another tab still owns (e.g. an FFT deriving from a TRAN plot,
    // or an aborted run that produced nothing new).  Never destroy such a shared plot.
    if (this.m_ui.IsPlotOwnedByOtherTab(aSimTab, oldPlotName)) return;

    // A noise run produces a pair of plots (odd spectral density noiseN, even integrated
    // noiseN+1). Destroy both regardless of which of the pair the tab happened to record.
    const noise = /^noise(\d+)$/.exec(oldPlotName);

    if (noise) {
      const number = Number(noise[1]);
      const spectral = number % 2 === 0 ? number - 1 : number;

      await this.m_simulator.Command(`destroy noise${spectral}`);
      await this.m_simulator.Command(`destroy noise${spectral + 1}`);
    } else {
      await this.m_simulator.Command(`destroy ${oldPlotName}`);
    }
  }

  StartSimulation(): Promise<void> {
    return this.Serialize(() => this.startSimulation());
  }

  private async startSimulation(): Promise<void> {
    const simTab = this.GetCurrentSimTab();

    if (!simTab) return;

    if (/(^|\n)FFT/.test(simTab.GetSimCommand().toUpperCase())) {
      await this.startFFT(simTab);
      return;
    }

    const command = this.m_circuitModel.GetSchTextSimCommand();

    if (
      this.m_ui.GetSimTabIndex(simTab) === 0 &&
      command !== simTab.GetLastSchTextSimCommand() &&
      (simTab.GetLastSchTextSimCommand() === '' ||
        (await IsOK(
          _(
            'Schematic sheet simulation command directive has changed.  Do you wish to update the Simulation Command?',
          ),
        )))
    ) {
      simTab.SetSimCommand(command);
      simTab.SetLastSchTextSimCommand(command);
      this.OnModify();
    }

    if (!(await this.LoadSimulator(simTab.GetSimCommand(), simTab.GetSimOptions()))) return;

    if (this.m_simulator.IsRunning()) {
      DisplayErrorMessage(_('Another simulation is already running.'));
      return;
    }

    this.m_simFinished = false;

    // Free this tab's previous plot only once the rerun is committed, so a failed netlist or
    // a busy simulator leaves the existing results intact.  Other tabs' plots must survive
    // (e.g. an FFT consumes a prior TRAN plot).
    await this.run(simTab);

    // Netlist from schematic may have changed; update signals list, measurements list,
    // etc.
    await this.m_ui.OnPlotSettingsChanged();
  }

  private async startFFT(aSimTab: SIM_TAB): Promise<void> {
    const tranSpicePlot = this.m_ui.GetSimTab(SIM_TYPE.ST_TRAN)?.GetSpicePlotName() ?? '';

    if (tranSpicePlot === '') {
      DisplayErrorMessage(
        _(
          'You must run a TRAN simulation first; its results will be used for the fast Fourier transform.',
        ),
      );
      return;
    }

    // Free the tab's previous FFT plot before recomputing; destroyTabPlot() leaves the
    // shared TRAN plot it derives from untouched.
    await this.destroyTabPlot(aSimTab);

    this.hooks.setBusy?.(true);
    await this.m_simulator.Command(`setplot ${tranSpicePlot}`);

    for (const command of aSimTab.GetSimCommand().split('\n'))
      await this.m_simulator.Command(command);

    this.hooks.setBusy?.(false);

    aSimTab.SetSpicePlotName(await this.m_simulator.CurrentPlotName());
    await this.m_ui.OnSimRefresh(true);
  }

  private async run(aSimTab: SIM_TAB | null): Promise<void> {
    if (aSimTab) await this.destroyTabPlot(aSimTab);

    await this.m_ui.OnSimUpdate();
    this.m_runs++;
    await this.m_simulator.Run();
  }

  /** Create a new plot tab for a given simulation type. */
  NewSimTab(aSimCommand: string): Promise<SIM_TAB> {
    return this.m_ui.NewSimTab(aSimCommand);
  }

  SimPlotVectors(): Promise<string[]> {
    return this.m_ui.SimPlotVectors();
  }

  Signals(): string[] {
    return this.m_ui.Signals();
  }

  UserDefinedSignals(): ReadonlyMap<number, string> {
    return this.m_ui.UserDefinedSignals();
  }

  SetUserDefinedSignals(aSignals: ReadonlyMap<number, string>): Promise<void> {
    return this.Serialize(() => this.m_ui.SetUserDefinedSignals(aSignals));
  }

  /** Add a voltage trace for a given net to the current plot. */
  AddVoltageTrace(aNetName: string): Promise<void> {
    return this.Serialize(() => this.m_ui.AddTrace(aNetName, SPT_VOLTAGE));
  }

  /** Add a current trace for a given device to the current plot. */
  AddCurrentTrace(aDeviceName: string): Promise<void> {
    return this.Serialize(() => this.m_ui.AddTrace(aDeviceName, SPT_CURRENT));
  }

  /** Add a tuner for a symbol. */
  AddTuner(aSheetPath: SCH_SHEET_PATH, aSymbol: SCH_SYMBOL): void {
    this.m_ui.AddTuner(aSheetPath, aSymbol);
  }

  /** Return the current tab (or null if there is none). */
  GetCurrentSimTab(): SIM_TAB | null {
    return this.m_ui.GetCurrentSimTab();
  }

  private currentPlotTab(): SIM_PLOT_TAB | null {
    const simTab = this.GetCurrentSimTab();

    return simTab instanceof SIM_PLOT_TAB ? simTab : null;
  }

  /**
   * Making the tabs and cursors of a workbook does not count as modifying it. Clear the modified
   * flag after all the events that made have been processed.
   */
  private clearModified(): void {
    this.UpdateTitle();
    this.CallAfter(() => {
      this.m_workbookModified = false;
      this.UpdateTitle();
    });
  }

  /** Load plot settings from a file. */
  async LoadWorkbook(aPath: string): Promise<boolean> {
    if (await this.Serialize(() => this.m_ui.LoadWorkbook(aPath))) {
      this.clearModified();
      return true;
    }

    DisplayErrorMessage(wxFormat(_('Unable to load or parse file %s'), aPath));
    return false;
  }

  /** Save plot settings to a file. */
  SaveWorkbook(aPath: string): boolean {
    if (!this.m_ui.SaveWorkbook(aPath)) return false;

    this.saveNgspiceSettings();

    this.m_workbookModified = false;
    this.UpdateTitle();
    return true;
  }

  ToggleSimConsole(): void {
    this.m_ui.ToggleSimConsole();
  }

  ToggleSimSidePanel(): void {
    this.m_ui.ToggleSimSidePanel();
  }

  ToggleDarkModePlots(): void {
    this.m_ui.ToggleDarkModePlots();
  }

  /** The netlist read again, its problems shown, and DIALOG_SIM_COMMAND ready for \a aCommand. */
  private commandDialog(aCommand: string, aOptions: number): DIALOG_SIM_COMMAND {
    const reporter = new WX_STRING_REPORTER();

    this.m_circuitModel.ReadSchematicAndLibraries(OPTION_DEFAULT_FLAGS, reporter);
    this.showNetlistErrors(reporter);

    const dlg = new DIALOG_SIM_COMMAND(
      this,
      this.m_circuitModel,
      this.m_simulator.Settings() as SPICE_SETTINGS,
    );

    dlg.SetSimCommand(aCommand);
    dlg.SetSimOptions(aOptions);
    return dlg;
  }

  /** Shows a dialog for editing the current tab's simulation command. */
  async EditAnalysis(): Promise<boolean> {
    const simTab = this.GetCurrentSimTab();

    if (!simTab) return false;

    const dlg = this.commandDialog(simTab.GetSimCommand(), simTab.GetSimOptions());

    dlg.SetPlotSettings(simTab);

    if ((await this.ShowModalDialog('DIALOG_SIM_COMMAND', dlg)) !== wxID_OK) return false;

    await this.Serialize(async () => {
      simTab.SetSimCommand(dlg.GetSimCommand());
      await dlg.ApplySettings(simTab);
      await this.m_ui.OnPlotSettingsChanged();
    });
    this.OnModify();
    return true;
  }

  /** `SIMULATOR_CONTROL::NewAnalysisTab`'s dialog, and the tab it describes. */
  async NewAnalysis(): Promise<void> {
    const dlg = this.commandDialog('*', OPTION_DEFAULT_FLAGS);

    if ((await this.ShowModalDialog('DIALOG_SIM_COMMAND', dlg)) !== wxID_OK) return;

    await this.Serialize(async () => {
      await dlg.ApplySettings(await this.NewSimTab(dlg.GetSimCommand()));
    });
    this.OnModify();
  }

  // ---- what the window does ------------------------------------------------------------------

  ShowModalDialog(aDialog: SIMULATOR_DIALOG, aArg: unknown): Promise<number> {
    return this.hooks.showModal?.(aDialog, aArg) ?? Promise.resolve(wxID_CANCEL);
  }

  TextEntryDialog(aMessage: string, aCaption: string, aValue: string): Promise<string | null> {
    return this.hooks.textEntry?.(aMessage, aCaption, aValue) ?? Promise.resolve(null);
  }

  ShowFileDialog(
    ...aArgs: Parameters<NonNullable<SIMULATOR_FRAME_HOOKS['fileDialog']>>
  ): Promise<string | null> {
    return this.hooks.fileDialog?.(...aArgs) ?? Promise.resolve(null);
  }

  Screenshot(aPlot: mpWindow): Promise<Blob> | null {
    return this.hooks.screenshot?.(aPlot) ?? null;
  }

  Download(aFile: Blob, aFileName: string): void {
    this.hooks.download?.(aFile, aFileName);
  }

  // ---- closing -------------------------------------------------------------------------------

  /**
   * `Close( aForce )`: whether the window went. The user may keep it to save the workbook, unless
   * the schematic it simulates is going.
   */
  async Close(aForce = false): Promise<boolean> {
    if (this.m_isClosing) return true;
    if (!aForce && !(await this.canCloseWindow())) return false;

    this.m_isClosing = true;
    this.doCloseWindow();
    return true;
  }

  private async canCloseWindow(): Promise<boolean> {
    if (!this.m_workbookModified || !this.hooks.unsavedChanges) return true;

    const workbook = this.ngspiceSettings().GetWorkbookFilename();
    const filename =
      workbook.slice(workbook.lastIndexOf('/') + 1) ||
      `${this.Prj().GetProjectName() || 'noname'}.wbk`;

    return handleUnsavedChanges(
      await this.hooks.unsavedChanges(_('Save changes to workbook?')),
      () => this.SaveWorkbook(this.Prj().AbsolutePath(filename)),
    );
  }

  private doCloseWindow(): void {
    // Cancel a running simProbe or simTune tool
    this.m_schematicFrame.GetToolManager()?.PostAction(ACTIONS.cancelInteractive);

    this.SaveSettings(this.config());
    this.m_ui.Destroy();

    this.m_simulator.SetSimStateListener(null);
    this.m_simulator.SetReporter(null);

    if (this.m_simulator.IsRunning()) void this.m_simulator.Stop();

    // Prevent memory leak on exit by deleting all simulation vectors
    void this.m_simulator.Clean();
    void this.m_simulator.Attach(null, '', 0, '', new NULL_REPORTER());

    this.hooks.destroy?.();
  }

  // ---- the run's events ----------------------------------------------------------------------

  protected override setupUIConditions(): void {
    super.setupUIConditions();

    const mgr = this.m_toolManager!.GetActionManager();
    const enable = (x: () => boolean): ACTION_CONDITIONS => new ACTION_CONDITIONS().Enable(x);
    const check = (x: () => boolean): ACTION_CONDITIONS => new ACTION_CONDITIONS().Check(x);

    const havePlot = (): boolean => this.currentPlotTab() !== null;
    const simRunning = (): boolean => this.m_simulator.IsRunning();
    const simFinished = (): boolean => this.m_simFinished;

    for (const action of [
      SCH_ACTIONS.exportPlotAsPNG,
      SCH_ACTIONS.exportPlotAsCSV,
      SCH_ACTIONS.exportPlotToClipboard,
      SCH_ACTIONS.exportPlotToSchematic,
    ])
      mgr.SetConditions(action, enable(havePlot));

    mgr.SetConditions(
      SCH_ACTIONS.toggleSimSidePanel,
      check(() => this.m_ui.IsSimSidePanelShown()),
    );
    mgr.SetConditions(
      SCH_ACTIONS.toggleSimConsole,
      check(() => this.m_ui.IsSimConsoleShown()),
    );

    mgr.SetConditions(
      ACTIONS.zoomUndo,
      enable(() => (this.currentPlotTab()?.GetPlotWin().UndoZoomStackSize() ?? 0) > 0),
    );
    mgr.SetConditions(
      ACTIONS.zoomRedo,
      enable(() => (this.currentPlotTab()?.GetPlotWin().RedoZoomStackSize() ?? 0) > 0),
    );
    mgr.SetConditions(
      ACTIONS.toggleGrid,
      check(() => this.currentPlotTab()?.IsGridShown() ?? false),
    );
    mgr.SetConditions(
      SCH_ACTIONS.toggleLegend,
      check(() => this.currentPlotTab()?.IsLegendShown() ?? false),
    );
    mgr.SetConditions(
      SCH_ACTIONS.toggleDottedSecondary,
      check(() => this.currentPlotTab()?.GetDottedSecondary() ?? false),
    );
    mgr.SetConditions(
      SCH_ACTIONS.toggleDarkModePlots,
      check(() => this.m_ui.DarkModePlots()),
    );

    mgr.SetConditions(
      SCH_ACTIONS.simAnalysisProperties,
      enable(() => this.GetCurrentSimTab() !== null),
    );
    mgr.SetConditions(
      SCH_ACTIONS.runSimulation,
      enable(() => !simRunning()),
    );
    mgr.SetConditions(SCH_ACTIONS.stopSimulation, enable(simRunning));
    mgr.SetConditions(SCH_ACTIONS.simProbe, enable(simFinished));
    mgr.SetConditions(SCH_ACTIONS.simTune, enable(simFinished));
  }

  TakeSimReportMessages(): string {
    const messages = this.m_consoleReporter.GetMessages();

    this.m_consoleReporter.Clear();
    return messages;
  }

  private async onSimFinished(): Promise<void> {
    await this.Serialize(async () => {
      // A run started since then ends with an event of its own
      if (this.IsClosing() || this.m_simulator.IsRunning() || this.m_finishedRun === this.m_runs)
        return;

      this.m_finishedRun = this.m_runs;
      this.hooks.setBusy?.(false);
      this.m_schematicFrame.Schematic().ClearOperatingPoints();
      this.m_simFinished = true;

      await this.m_ui.OnSimRefresh(true);

      this.m_schematicFrame.RefreshOperatingPointDisplay();
      this.m_schematicFrame.GetCanvas()?.Refresh();
    });
  }

  private async onUpdateSim(): Promise<void> {
    // skip update when events are triggered too often and previous call didn't end yet
    if (this.m_updateQueued) return;

    this.m_updateQueued = true;

    await this.Serialize(async () => {
      this.m_updateQueued = false;

      if (this.IsClosing()) return;
      if (this.m_simulator.IsRunning()) await this.m_simulator.Stop();

      // Tuner drags and multi-run steps rerun through here without going through
      // StartSimulation(), so free the prior plot to keep repeated updates from leaking.
      await this.run(this.GetCurrentSimTab());
    });
  }

  override OnModify(): void {
    super.OnModify();
    this.m_workbookModified = true;
    this.UpdateTitle();
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `DIALOG_SIM_COMMAND` (eeschema/dialogs/dialog_sim_command.{h,cpp}) over DIALOG_SIM_COMMAND_BASE:
 * one simulation tab's command, taken apart into the controls of its kind of analysis and put
 * together again by OK, and how its plot is set up.
 */
import { type JSX, useState } from 'react';
import { DisplayErrorMessage } from '@ziroeda/common/confirm.js';
import { CombinedMatcherContext, EdaCombinedMatcher } from '@ziroeda/common/eda_pattern_match.js';
import {
  DoubleValueFromString,
  messageTextFromValue,
  unityScale,
} from '@ziroeda/common/eda_units.js';
import { wxCheckBox } from '@ziroeda/wx/checkbox.js';
import { wxCheckListBox } from '@ziroeda/wx/checklst.js';
import { wxChoice } from '@ziroeda/wx/choice.js';
import { wxTextCtrl } from '@ziroeda/wx/textctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxSearchCtrl } from '@ziroeda/wx/wx_search_ctrl.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import {
  OPTION_ADJUST_INCLUDE_PATHS,
  OPTION_DEFAULT_FLAGS,
  OPTION_SAVE_ALL_CURRENTS,
  OPTION_SAVE_ALL_DISSIPATIONS,
  OPTION_SAVE_ALL_EVENTS,
  OPTION_SAVE_ALL_VOLTAGES,
} from '../netlist_exporters/netlist_exporter_spice.js';
import { DEVICE_T } from '../sim/sim_model_types.js';
import { SIM_PLOT_TAB } from '../sim/sim_plot_tab.js';
import type { SIM_TAB } from '../sim/sim_tab.js';
import { SIM_TYPE } from '../sim/sim_types.js';
import { SIM_VALUE } from '../sim/sim_value.js';
import { SPICE_CIRCUIT_MODEL } from '../sim/spice_circuit_model.js';
import {
  NGSPICE_COMPATIBILITY_MODE,
  NGSPICE_SETTINGS,
  type SPICE_SETTINGS,
} from '../sim/spice_settings.js';
import { SPICE_SIMULATOR } from '../sim/spice_simulator.js';
import { SPICE_VALIDATOR, SPICE_VALUE } from '../sim/spice_value.js';
import type { SIMULATOR_FRAME } from '../sim/simulator_frame.js';
import { DIALOG_SIM_COMMAND_BASE } from './dialog_sim_command_base.js';

/** The pages of `m_simPages`, in the order they are added. */
export enum SIM_PAGE {
  AC,
  DC,
  OP,
  TRAN,
  FFT,
  NOISE,
  SP,
  CUSTOM,
  PZ,
}

/** `SCALE_TYPE`, by its `scaleToString`. */
const SCALES = ['dec', 'oct', 'lin'] as const;

const PAGE_OF_TYPE: ReadonlyMap<SIM_TYPE, SIM_PAGE> = new Map([
  [SIM_TYPE.ST_AC, SIM_PAGE.AC],
  [SIM_TYPE.ST_SP, SIM_PAGE.SP],
  [SIM_TYPE.ST_DC, SIM_PAGE.DC],
  [SIM_TYPE.ST_PZ, SIM_PAGE.PZ],
  [SIM_TYPE.ST_NOISE, SIM_PAGE.NOISE],
  [SIM_TYPE.ST_TRAN, SIM_PAGE.TRAN],
  [SIM_TYPE.ST_OP, SIM_PAGE.OP],
  [SIM_TYPE.ST_FFT, SIM_PAGE.FFT],
]);

/** What `m_commandType` lists. */
const COMMAND_TYPES: readonly SIM_TYPE[] = [
  SIM_TYPE.ST_OP,
  SIM_TYPE.ST_DC,
  SIM_TYPE.ST_AC,
  SIM_TYPE.ST_TRAN,
  SIM_TYPE.ST_PZ,
  SIM_TYPE.ST_NOISE,
  SIM_TYPE.ST_SP,
  SIM_TYPE.ST_FFT,
  SIM_TYPE.ST_UNKNOWN,
];

/** The rows of `m_compatibilityMode`. */
const COMPATIBILITY_MODES: readonly NGSPICE_COMPATIBILITY_MODE[] = [
  NGSPICE_COMPATIBILITY_MODE.USER_CONFIG,
  NGSPICE_COMPATIBILITY_MODE.NGSPICE,
  NGSPICE_COMPATIBILITY_MODE.PSPICE,
  NGSPICE_COMPATIBILITY_MODE.LTSPICE,
  NGSPICE_COMPATIBILITY_MODE.LT_PSPICE,
  NGSPICE_COMPATIBILITY_MODE.HSPICE,
];

const typeTitle = (aType: SIM_TYPE): string =>
  `${SPICE_SIMULATOR.TypeToName(aType, true)}  \u2014  ${SPICE_SIMULATOR.TypeToName(aType, false)}`;

const tokenize = (aText: string): string[] => aText.split(/[ \t\r\n]+/).filter((t) => t !== '');

/** A token of a command as a control shows it; '' for one that is not a value. */
function toSpiceString(aToken: string | undefined): string {
  try {
    return aToken ? new SPICE_VALUE(aToken).ToSpiceString() : '';
  } catch {
    return '';
  }
}

/** One of the two sources of the DC page. */
export class DC_SOURCE_CTRLS {
  readonly type = new wxChoice([_('V'), _('I'), _('R'), _('TEMP')]);
  readonly source = new wxChoice();
  readonly start = new wxTextCtrl();
  readonly stop = new wxTextCtrl();
  readonly incr = new wxTextCtrl();
  unit = 'V';

  constructor() {
    this.type.SetSelection(0);
  }
}

/** One of the three Y axes of the plot page. */
export class Y_SCALE_CTRLS {
  shown = false;
  units = '';
  readonly lock = new wxCheckBox(_('Fixed %s scale'));
  readonly min = new wxTextCtrl();
  readonly max = new wxTextCtrl();
}

export class DIALOG_SIM_COMMAND {
  m_title = '';
  m_commandTypeShown = false;
  readonly m_commandType = new wxChoice();
  m_page = SIM_PAGE.OP;

  /** The scale radio boxes are never shown; a command keeps the scale it came with. */
  private m_acScale = 0;
  readonly m_acPointsNumber = new wxTextCtrl();
  readonly m_acFreqStart = new wxTextCtrl();
  readonly m_acFreqStop = new wxTextCtrl();

  readonly m_dc = [new DC_SOURCE_CTRLS(), new DC_SOURCE_CTRLS()] as const;
  readonly m_dcEnable2 = new wxCheckBox(_('Source 2'));

  readonly m_transStep = new wxTextCtrl();
  readonly m_transFinal = new wxTextCtrl();
  readonly m_transInitial = new wxTextCtrl();
  readonly m_transMaxStep = new wxTextCtrl();
  readonly m_useInitialConditions = new wxCheckBox(_('Use initial conditions'));

  readonly m_inputSignalsFilter = new wxSearchCtrl();
  readonly m_inputSignalsList = new wxCheckListBox();
  readonly m_linearize = new wxCheckBox(_('Linearize inputs before performing FFT'), true);

  readonly m_noiseMeas = new wxChoice();
  readonly m_noiseRef = new wxChoice();
  readonly m_noiseSrc = new wxChoice();
  private m_noiseScale = 0;
  readonly m_noisePointsNumber = new wxTextCtrl();
  readonly m_noiseFreqStart = new wxTextCtrl();
  readonly m_noiseFreqStop = new wxTextCtrl();
  readonly m_saveAllNoise = new wxCheckBox(_('Save contributions from all noise generators'), true);

  private m_spScale = 0;
  readonly m_spPointsNumber = new wxTextCtrl();
  readonly m_spFreqStart = new wxTextCtrl();
  readonly m_spFreqStop = new wxTextCtrl();
  readonly m_spDoNoise = new wxCheckBox(_('Compute noise current correlation matrix'));

  readonly m_customTxt = new wxTextCtrl();

  readonly m_pzFunctionType = new wxChoice([
    _('(output voltage) / (input voltage)'),
    _('(output voltage) / (input current)'),
  ]);
  readonly m_pzInput = new wxChoice();
  readonly m_pzInputRef = new wxChoice();
  readonly m_pzOutput = new wxChoice();
  readonly m_pzOutputRef = new wxChoice();
  readonly m_pzAnalyses = new wxChoice([_('Poles and Zeros'), _('Poles'), _('Zeros'), '']);

  readonly m_fixIncludePaths = new wxCheckBox(
    _('Add full path for .include library directives'),
    true,
  );
  readonly m_saveAllVoltages = new wxCheckBox(_('Save all voltages'));
  readonly m_saveAllCurrents = new wxCheckBox(_('Save all currents'));
  readonly m_saveAllDissipations = new wxCheckBox(_('Save all power dissipations'));
  readonly m_saveAllEvents = new wxCheckBox(_('Save all digital event data'));
  readonly m_compatibilityMode = new wxChoice([
    _('User configuration'),
    _('Spice'),
    _('PSpice'),
    _('LTSpice'),
    _('PSpice and LTSpice'),
    _('HSpice'),
  ]);

  readonly m_y = [new Y_SCALE_CTRLS(), new Y_SCALE_CTRLS(), new Y_SCALE_CTRLS()] as const;
  readonly m_grid = new wxCheckBox(_('Show grid'), true);
  readonly m_legend = new wxCheckBox(_('Show legend'));
  readonly m_dottedSecondary = new wxCheckBox(_('Dotted current/phase'), true);
  readonly m_marginLeft = new wxTextCtrl();
  readonly m_marginTop = new wxTextCtrl();
  readonly m_marginRight = new wxTextCtrl();
  readonly m_marginBottom = new wxTextCtrl();

  private m_simCommand = '';
  private readonly m_spiceValidator = new SPICE_VALIDATOR();
  private readonly m_spiceEmptyValidator = new SPICE_VALIDATOR(true);
  private readonly m_fftInputSignals = new Set<string>();

  constructor(
    private readonly m_simulatorFrame: SIMULATOR_FRAME,
    private readonly m_circuitModel: SPICE_CIRCUIT_MODEL,
    private readonly m_settings: SPICE_SETTINGS,
  ) {
    this.m_marginLeft.SetValue('70');
    this.m_marginTop.SetValue('30');
    this.m_marginRight.SetValue('70');
    this.m_marginBottom.SetValue('45');

    this.m_pzFunctionType.SetSelection(0);
    this.m_pzAnalyses.SetSelection(0);
    this.m_compatibilityMode.SetSelection(0);
    this.m_inputSignalsFilter.SetDescriptiveText(_('Filter'));

    this.updateDCSources(0);
    this.updateDCSources(1);

    // NoiseRef is optional
    this.m_noiseRef.Append('');

    const nets = [...m_circuitModel.GetNets()];

    for (const choice of [
      this.m_pzInput,
      this.m_pzInputRef,
      this.m_pzOutput,
      this.m_pzOutputRef,
      this.m_noiseMeas,
      this.m_noiseRef,
    ])
      choice.Append(nets);

    for (const item of m_circuitModel.GetItems())
      if (item.model?.GetDeviceType() === DEVICE_T.V) this.m_noiseSrc.Append(item.refName);
  }

  GetSimCommand(): string {
    return this.m_simCommand;
  }

  SetSimCommand(aCommand: string): void {
    this.parseCommand(aCommand);
    this.m_simCommand = aCommand;

    // refreshUIControls()
    this.OnDCEnableSecondSource();
    this.OnFilterText();
  }

  SetSimOptions(aOptions: number): void {
    this.m_fixIncludePaths.SetValue((aOptions & OPTION_ADJUST_INCLUDE_PATHS) !== 0);
    this.m_saveAllVoltages.SetValue((aOptions & OPTION_SAVE_ALL_VOLTAGES) !== 0);
    this.m_saveAllCurrents.SetValue((aOptions & OPTION_SAVE_ALL_CURRENTS) !== 0);
    this.m_saveAllDissipations.SetValue((aOptions & OPTION_SAVE_ALL_DISSIPATIONS) !== 0);
    this.m_saveAllEvents.SetValue((aOptions & OPTION_SAVE_ALL_EVENTS) !== 0);
  }

  HasCompatibilityMode(): boolean {
    return this.m_settings instanceof NGSPICE_SETTINGS;
  }

  TransferDataToWindow(): boolean {
    /// @todo one day it could interpret the sim command and fill out appropriate fields.
    if (this.m_customTxt.GetValue() === '') this.LoadDirectives();

    this.m_fixIncludePaths.SetValue(this.m_settings.GetFixIncludePaths());

    if (this.m_settings instanceof NGSPICE_SETTINGS)
      this.m_compatibilityMode.SetSelection(
        COMPATIBILITY_MODES.indexOf(this.m_settings.GetCompatibilityMode()),
      );

    return true;
  }

  SetPlotSettings(aSimTab: SIM_TAB): void {
    if (!(aSimTab instanceof SIM_PLOT_TAB)) return;

    const axes = [
      [aSimTab.GetLabelY1(), aSimTab.GetUnitsY1(), aSimTab.GetY1Scale()],
      [aSimTab.GetLabelY2(), aSimTab.GetUnitsY2(), aSimTab.GetY2Scale()],
      [aSimTab.GetLabelY3(), aSimTab.GetUnitsY3(), aSimTab.GetY3Scale()],
    ] as const;

    axes.forEach(([label, units, { locked, range }], ii) => {
      if (label === '') return;

      const ctrls = this.m_y[ii]!;

      ctrls.shown = true;
      ctrls.units = units;
      ctrls.lock.SetLabel(wxFormat(_('Fixed %s scale'), label));
      ctrls.lock.SetValue(locked);

      if (range && !Number.isNaN(range.min)) ctrls.min.SetValue(SIM_VALUE.Normalize(range.min));
      if (range && !Number.isNaN(range.max)) ctrls.max.SetValue(SIM_VALUE.Normalize(range.max));
    });

    this.m_grid.SetValue(aSimTab.IsGridShown());
    this.m_legend.SetValue(aSimTab.IsLegendShown());
    this.m_dottedSecondary.SetValue(aSimTab.GetDottedSecondary());

    const plot = aSimTab.GetPlotWin();
    const show = (aCtrl: wxTextCtrl, aValue: number): void =>
      aCtrl.SetValue(messageTextFromValue(unityScale, 'unscaled', aValue, false));

    show(this.m_marginLeft, plot.GetMarginLeft());
    show(this.m_marginTop, plot.GetMarginTop());
    show(this.m_marginRight, plot.GetMarginRight());
    show(this.m_marginBottom, plot.GetMarginBottom());
  }

  /** The page's own validators, in the order its controls are made. */
  private validate(...aCtrls: readonly wxTextCtrl[]): boolean {
    return aCtrls.every((ctrl) => this.m_spiceValidator.Validate(ctrl));
  }

  /** @return string of four SPICE values if values are correct, empty string upon error. */
  private evaluateDCControls(aCtrls: DC_SOURCE_CTRLS): string {
    let dcSource = aCtrls.source.GetStringSelection();

    if (dcSource === '') {
      DisplayErrorMessage(_('A DC source must be specified.'));
      return '';
    }

    if (!this.validate(aCtrls.start, aCtrls.stop, aCtrls.incr)) return '';

    // pick device name from exporter when something different than temperature is selected
    if (dcSource !== 'TEMP') dcSource = this.m_circuitModel.GetItemName(dcSource);

    return [dcSource, ...[aCtrls.start, aCtrls.stop, aCtrls.incr].map(spiceOf)].join(' ');
  }

  TransferDataFromWindow(): boolean {
    // The simulator dependent settings always get transferred.
    if (this.m_settings instanceof NGSPICE_SETTINGS) {
      const mode = COMPATIBILITY_MODES[this.m_compatibilityMode.GetSelection()];

      if (mode !== undefined) this.m_settings.SetCompatibilityMode(mode);
    }

    const command = this.commandOfPage();

    if (command === null) return false;

    this.m_simCommand = this.m_simCommand === command ? command : command.trimEnd();
    this.m_settings.SetFixIncludePaths(this.m_fixIncludePaths.GetValue());
    return true;
  }

  /** The command the shown page describes; null when it is not complete. */
  private commandOfPage(): string | null {
    switch (this.m_page) {
      case SIM_PAGE.AC: // AC small-signal analysis
        if (!this.validate(this.m_acFreqStart, this.m_acFreqStop)) return null;

        return `.ac ${SCALES[this.m_acScale]} ${this.m_acPointsNumber.GetValue()} ${spiceOf(
          this.m_acFreqStart,
        )} ${spiceOf(this.m_acFreqStop)}`;

      case SIM_PAGE.SP: // S-params analysis
        if (!this.validate(this.m_spFreqStart, this.m_spFreqStop)) return null;

        // Upstream tests the pointer to the check box and so always asks for the noise
        return `.sp ${SCALES[this.m_spScale]} ${this.m_spPointsNumber.GetValue()} ${spiceOf(
          this.m_spFreqStart,
        )} ${spiceOf(this.m_spFreqStop)} ${this.m_spDoNoise.GetValue() ? '1' : ''}`;

      case SIM_PAGE.DC: {
        // DC transfer analysis
        const src1 = this.evaluateDCControls(this.m_dc[0]);

        if (src1 === '') return null;
        if (!this.m_dcEnable2.IsChecked()) return `.dc ${src1}`;

        const src2 = this.evaluateDCControls(this.m_dc[1]);

        if (src2 === '') return null;

        if (this.m_dc[0].source.GetStringSelection() === this.m_dc[1].source.GetStringSelection()) {
          DisplayErrorMessage(_('Source 1 and Source 2 must be different.'));
          return null;
        }

        return `.dc ${src1} ${src2}`;
      }

      case SIM_PAGE.FFT: {
        // Fast Fourier transform
        const vectors = this.m_inputSignalsList
          .GetStrings()
          .filter((_signal, ii) => this.m_inputSignalsList.IsChecked(ii))
          .map((signal) => ` ${signal}`)
          .join('');

        return `${this.m_linearize.IsChecked() ? `linearize${vectors}\n` : ''}fft${vectors}`;
      }

      case SIM_PAGE.PZ: // Pole-zero analyses
        return [
          '.pz',
          this.m_pzInput.GetStringSelection(),
          this.m_pzInputRef.GetStringSelection(),
          this.m_pzOutput.GetStringSelection(),
          this.m_pzOutputRef.GetStringSelection(),
          this.m_pzFunctionType.GetSelection() === 1 ? 'cur' : 'vol',
          ['pz', 'pol', 'zer'][this.m_pzAnalyses.GetSelection()] ?? 'pz',
        ].join(' ');

      case SIM_PAGE.NOISE: {
        // Noise analysis
        if (this.m_noiseFreqStart.GetValue() === '' || this.m_noiseFreqStop.GetValue() === '') {
          DisplayErrorMessage(_('A frequency range must be specified.'));
          return null;
        }

        // Upstream leaves the page's validators out here, and throws on what they would refuse
        if (!this.validate(this.m_noiseFreqStart, this.m_noiseFreqStop)) return null;

        const ref = this.m_noiseRef.GetStringSelection();

        // Upstream looks the reference node up among the items, where a net never is; the
        // command then has an empty one
        return `.noise v(${this.m_noiseMeas.GetStringSelection()}${ref === '' ? '' : `,${ref}`}) ${[
          this.m_noiseSrc.GetStringSelection(),
          SCALES[this.m_noiseScale],
          this.m_noisePointsNumber.GetValue(),
          spiceOf(this.m_noiseFreqStart),
          spiceOf(this.m_noiseFreqStop),
          this.m_saveAllNoise.GetValue() ? '1' : '',
        ].join(' ')}`;
      }

      case SIM_PAGE.OP: // DC operating point analysis
        return '.op';

      case SIM_PAGE.TRAN:
        return this.transientCommand();

      case SIM_PAGE.CUSTOM: // Custom directives
        return this.m_customTxt.GetValue();
    }
  }

  private transientCommand(): string | null {
    if (
      !this.validate(this.m_transStep, this.m_transFinal) ||
      !this.m_spiceEmptyValidator.Validate(this.m_transInitial) ||
      !this.m_spiceEmptyValidator.Validate(this.m_transMaxStep)
    )
      return null;

    const timeStep = new SPICE_VALUE(this.m_transStep.GetValue());
    const finalTime = new SPICE_VALUE(this.m_transFinal.GetValue());
    const initial = this.m_transInitial.GetValue();
    const startTime = initial === '' ? new SPICE_VALUE(0) : new SPICE_VALUE(initial);
    let optionals = this.m_useInitialConditions.GetValue() ? 'uic' : '';

    if (this.m_transMaxStep.GetValue() !== '') {
      optionals = `${spiceOf(this.m_transMaxStep)} ${optionals}`;
    } else if (optionals !== '') {
      const maxStep = finalTime.minus(startTime).dividedBy(new SPICE_VALUE(50));

      optionals = `${(maxStep.ToDouble() > timeStep.ToDouble() ? timeStep : maxStep).ToSpiceString()} ${optionals}`;
    }

    if (initial !== '') optionals = `${startTime.ToSpiceString()} ${optionals}`;
    else if (optionals !== '') optionals = `0 ${optionals}`;

    return `.tran ${timeStep.ToSpiceString()} ${finalTime.ToSpiceString()} ${optionals}`;
  }

  async ApplySettings(aTab: SIM_TAB): Promise<void> {
    let options = OPTION_DEFAULT_FLAGS;

    if (!this.m_fixIncludePaths.GetValue()) options &= ~OPTION_ADJUST_INCLUDE_PATHS;
    if (!this.m_saveAllVoltages.GetValue()) options &= ~OPTION_SAVE_ALL_VOLTAGES;
    if (!this.m_saveAllCurrents.GetValue()) options &= ~OPTION_SAVE_ALL_CURRENTS;
    if (!this.m_saveAllDissipations.GetValue()) options &= ~OPTION_SAVE_ALL_DISSIPATIONS;
    if (!this.m_saveAllEvents.GetValue()) options &= ~OPTION_SAVE_ALL_EVENTS;

    aTab.SetSimOptions(options);
    await this.m_simulatorFrame.ReloadSimulator(this.m_simCommand, options);

    if (!(aTab instanceof SIM_PLOT_TAB)) return;

    const [y1, y2, y3] = this.m_y;
    const scaleOf = (aCtrls: Y_SCALE_CTRLS): [boolean, number, number] => [
      aCtrls.lock.GetValue(),
      SIM_VALUE.ToDouble(aCtrls.min.GetValue()),
      SIM_VALUE.ToDouble(aCtrls.max.GetValue()),
    ];

    if (aTab.GetLabelY1() !== '') aTab.SetY1Scale(...scaleOf(y1));
    if (aTab.GetLabelY2() !== '') aTab.SetY2Scale(...scaleOf(y2));
    if (aTab.GetLabelY3() !== '') aTab.SetY3Scale(...scaleOf(y3));

    const plot = aTab.GetPlotWin();
    const toInt = (aCtrl: wxTextCtrl): number =>
      Math.trunc(DoubleValueFromString(aCtrl.GetValue()));

    plot.LockY(this.m_y.some((ctrls) => ctrls.lock.GetValue()));

    aTab.ShowGrid(this.m_grid.GetValue());
    aTab.ShowLegend(this.m_legend.GetValue());
    aTab.SetDottedSecondary(this.m_dottedSecondary.GetValue());

    plot.SetMargins(
      toInt(this.m_marginTop),
      toInt(this.m_marginRight),
      toInt(this.m_marginBottom),
      toInt(this.m_marginLeft),
    );

    plot.AdjustLimitedView();
    plot.UpdateAll();
  }

  /** The row of `m_dcSourceType`, whatever language it is written in. */
  private sourceType(aIndex: 0 | 1): string {
    return ['V', 'I', 'R', 'T'][this.m_dc[aIndex].type.GetSelection()] ?? '';
  }

  /** Update DC sweep source with symbols from schematic. */
  private updateDCSources(aIndex: 0 | 1): void {
    const { source } = this.m_dc[aIndex];
    const type = this.sourceType(aIndex);
    let prevSelection = source.GetStringSelection();
    let sources: string[];

    if (type !== 'T') {
      const device = { R: DEVICE_T.R, V: DEVICE_T.V, I: DEVICE_T.I }[type];

      sources = this.m_circuitModel
        .GetItems()
        .filter((item) => device !== undefined && item.model?.GetDeviceType() === device)
        .map((item) => item.refName);
    } else {
      prevSelection = 'TEMP';
      sources = [prevSelection];
    }

    source.Enable(type !== 'T' && (aIndex === 0 || this.m_dcEnable2.IsChecked()));
    source.Clear();
    source.Append([...new Set(sources)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));

    // Try to restore the previous selection, if possible
    source.SetStringSelection(prevSelection);
  }

  private updateDCUnits(aIndex: 0 | 1): void {
    this.m_dc[aIndex].unit = { V: 'V', I: 'A', R: 'Ω', T: '°C' }[this.sourceType(aIndex)] ?? '';
  }

  private showDCSource(
    aIndex: 0 | 1,
    aParams: { m_source: string } & Record<'m_vstart' | 'm_vend' | 'm_vincrement', SPICE_VALUE>,
  ): void {
    const ctrls = this.m_dc[aIndex];
    const isTemperature = aParams.m_source.toUpperCase() === 'TEMP';

    ctrls.type.SetSelection(
      isTemperature ? 3 : ['V', 'I', 'R'].indexOf(aParams.m_source.charAt(0)),
    );
    this.updateDCSources(aIndex);
    this.updateDCUnits(aIndex);
    ctrls.source.SetStringSelection(aParams.m_source);
    ctrls.start.SetValue(aParams.m_vstart.ToSpiceString());
    ctrls.stop.SetValue(aParams.m_vend.ToSpiceString());
    ctrls.incr.SetValue(aParams.m_vincrement.ToSpiceString());
  }

  /** Parse a Spice directive (e.g. ".tran 10n 1000n"). */
  private parseCommand(aCommand: string): void {
    if (aCommand === '') return;

    if (aCommand === '*') {
      this.m_title = _('New Simulation Tab');
      this.m_commandType.Clear();
      this.m_commandType.Append(COMMAND_TYPES.map(typeTitle));
      this.m_commandType.SetSelection(0);
      this.m_commandTypeShown = true;
      this.m_page = SIM_PAGE.OP;
      return;
    }

    const simType = SPICE_CIRCUIT_MODEL.CommandToSimType(aCommand);

    this.m_title = typeTitle(simType);
    this.m_commandTypeShown = false;
    this.m_page = PAGE_OF_TYPE.get(simType) ?? SIM_PAGE.CUSTOM;

    const tokens = tokenize(aCommand).slice(1);
    const scaleOf = (aToken: string | undefined): number =>
      Math.max(
        SCALES.findIndex((scale) => scale === aToken?.toLowerCase()),
        0,
      );

    switch (simType) {
      case SIM_TYPE.ST_AC:
        this.m_acScale = scaleOf(tokens[0]);
        this.m_acPointsNumber.SetValue(tokens[1] ?? '');
        this.m_acFreqStart.SetValue(toSpiceString(tokens[2]));
        this.m_acFreqStop.SetValue(toSpiceString(tokens[3]));
        break;

      case SIM_TYPE.ST_SP:
        this.m_spScale = scaleOf(tokens[0]);
        this.m_spPointsNumber.SetValue(tokens[1] ?? '');
        this.m_spFreqStart.SetValue(toSpiceString(tokens[2]));
        this.m_spFreqStop.SetValue(toSpiceString(tokens[3]));
        this.m_spDoNoise.SetValue(toSpiceString(tokens[4]) === '1');
        break;

      case SIM_TYPE.ST_DC: {
        const params = this.m_circuitModel.ParseDCCommand(aCommand);

        if (!params) break;

        if (params.source2) this.m_dcEnable2.SetValue(true);

        this.showDCSource(0, params.source1);

        if (params.source2) this.showDCSource(1, params.source2);

        break;
      }

      case SIM_TYPE.ST_PZ: {
        const params = this.m_circuitModel.ParsePZCommand(aCommand);

        if (!params) break;

        this.m_pzInput.SetStringSelection(params.input);
        this.m_pzInputRef.SetStringSelection(params.inputRef);
        this.m_pzOutput.SetStringSelection(params.output);
        this.m_pzOutputRef.SetStringSelection(params.outputRef);
        this.m_pzFunctionType.SetSelection(params.transferFunction.toLowerCase() === 'cur' ? 1 : 0);
        this.m_pzAnalyses.SetSelection(params.poles ? (params.zeros ? 0 : 1) : 2);
        break;
      }

      case SIM_TYPE.ST_NOISE: {
        const params = this.m_circuitModel.ParseNoiseCommand(aCommand);

        if (!params) break;

        this.m_noiseMeas.SetStringSelection(params.output);
        this.m_noiseRef.SetStringSelection(params.ref);
        this.m_noiseSrc.SetStringSelection(params.source ?? '');
        this.m_noiseScale = scaleOf(params.scale);
        this.m_noisePointsNumber.SetValue(params.pts?.ToSpiceString() ?? '');
        this.m_noiseFreqStart.SetValue(params.fStart?.ToSpiceString() ?? '');
        this.m_noiseFreqStop.SetValue(params.fStop?.ToSpiceString() ?? '');
        this.m_saveAllNoise.SetValue(params.saveAll);
        break;
      }

      case SIM_TYPE.ST_TRAN:
        this.m_transStep.SetValue(toSpiceString(tokens[0]));
        this.m_transFinal.SetValue(toSpiceString(tokens[1]));

        // Initial time, max step and uic are optional fields
        this.m_transInitial.SetValue(toSpiceString(tokens[2]));
        this.m_transMaxStep.SetValue(toSpiceString(tokens[3]));
        this.m_useInitialConditions.SetValue(tokens[4] === 'uic');
        break;

      case SIM_TYPE.ST_FFT:
        for (const token of tokens) this.m_fftInputSignals.add(token);
        break;

      case SIM_TYPE.ST_OP:
        break;

      default:
        break;
    }
  }

  OnCommandType(): void {
    this.m_page =
      PAGE_OF_TYPE.get(COMMAND_TYPES[this.m_commandType.GetSelection()]!) ?? SIM_PAGE.CUSTOM;
  }

  OnSwapDCSources(): void {
    const [dc1, dc2] = this.m_dc;

    for (const field of ['start', 'stop', 'incr'] as const) {
      const text = dc1[field].GetValue();

      dc1[field].SetValue(dc2[field].GetValue());
      dc2[field].SetValue(text);
    }

    const src1 = dc1.source.GetSelection();
    const src2 = dc2.source.GetSelection();
    const type = dc1.type.GetSelection();

    dc1.type.SetSelection(dc2.type.GetSelection());
    dc2.type.SetSelection(type);

    this.OnDCSourceSelected(0);
    this.OnDCSourceSelected(1);

    dc1.source.SetSelection(src2);
    dc2.source.SetSelection(src1);
  }

  OnDCSourceSelected(aIndex: 0 | 1): void {
    this.updateDCSources(aIndex);
    this.updateDCUnits(aIndex);
  }

  OnDCEnableSecondSource(): void {
    const enabled = this.m_dcEnable2.IsChecked();
    const dc2 = this.m_dc[1];

    dc2.type.Enable(enabled);
    dc2.source.Enable(enabled && this.sourceType(1) !== 'T');
    dc2.start.Enable(enabled);
    dc2.stop.Enable(enabled);
    dc2.incr.Enable(enabled);
  }

  LoadDirectives(): void {
    this.m_customTxt.SetValue(this.m_circuitModel.GetSchTextSimCommand());
  }

  OnFilterText(): void {
    const list = this.m_inputSignalsList;

    list.GetStrings().forEach((signal, ii) => {
      if (list.IsChecked(ii)) this.m_fftInputSignals.add(signal);
      else this.m_fftInputSignals.delete(signal);
    });

    list.Clear();

    const matcher = new EdaCombinedMatcher(
      (this.m_inputSignalsFilter.GetValue() || '*').toUpperCase(),
      CombinedMatcherContext.SIGNAL,
    );

    for (const signal of this.m_simulatorFrame.Signals()) {
      if (!matcher.find(signal.toUpperCase())) continue;

      list.Append(signal);

      if (this.m_fftInputSignals.has(signal)) list.Check(list.GetCount() - 1);
    }
  }
}

function spiceOf(aCtrl: wxTextCtrl): string {
  return new SPICE_VALUE(aCtrl.GetValue()).ToSpiceString();
}

export function DialogSimCommand({
  dlg,
  onOk,
  onCancel,
}: {
  dlg: DIALOG_SIM_COMMAND;
  onOk: () => void;
  onCancel: () => void;
}): JSX.Element {
  // The controls redraw themselves; what the dialog shows and hides is redrawn from here
  const [, refresh] = useState(() => dlg.TransferDataToWindow() && 0);

  return (
    <DIALOG_SIM_COMMAND_BASE
      dlg={dlg}
      onChange={() => refresh((n) => Number(n) + 1)}
      onOK={() => {
        if (dlg.TransferDataFromWindow()) onOk();
      }}
      onCancel={onCancel}
    />
  );
}

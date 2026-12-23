// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_tab.{h,cpp}`: `SIM_TAB`, one simulation in the simulator's notebook, and the
 * tab of a simulation with nothing to plot. What they look like is `sim_tab_ui.tsx`.
 */
import { _ } from '@ziroeda/wx/translation.js';
import { type wxEvent, wxEvtHandler } from '@ziroeda/wx/wx_event.js';
import { OPTION_DEFAULT_FLAGS } from '../netlist_exporters/netlist_exporter_spice.js';
import type { SIM_PREFERENCES } from './sim_preferences.js';
import { SIM_TYPE } from './sim_types.js';
import { SPICE_CIRCUIT_MODEL } from './spice_circuit_model.js';

export abstract class SIM_TAB extends wxEvtHandler {
  private m_simCommand: string;
  private m_simOptions: number = OPTION_DEFAULT_FLAGS;
  private m_lastSchTextSimCommand = '';
  private m_spicePlotName = '';

  constructor(
    aSimCommand: string,
    private readonly m_parent: wxEvtHandler | null,
  ) {
    super();
    this.m_simCommand = aSimCommand;
  }

  /** What no handler here takes goes to the parent, as a wxCommandEvent does. */
  override ProcessEvent(aEvent: wxEvent): boolean {
    return super.ProcessEvent(aEvent) || (this.m_parent?.ProcessEvent(aEvent) ?? false);
  }

  static IsPlottable(aSimType: SIM_TYPE): boolean {
    switch (aSimType) {
      case SIM_TYPE.ST_AC:
      case SIM_TYPE.ST_DC:
      case SIM_TYPE.ST_SP:
      case SIM_TYPE.ST_TRAN:
      case SIM_TYPE.ST_NOISE:
      case SIM_TYPE.ST_FFT:
        return true;

      default:
        return false;
    }
  }

  abstract OnLanguageChanged(): void;

  ApplyPreferences(_aPrefs: SIM_PREFERENCES): void {}

  GetSimType(): SIM_TYPE {
    return SPICE_CIRCUIT_MODEL.CommandToSimType(this.m_simCommand);
  }

  GetSimCommand(): string {
    return this.m_simCommand;
  }

  SetSimCommand(aSimCommand: string): void {
    this.m_simCommand = aSimCommand;
  }

  GetSimOptions(): number {
    return this.m_simOptions;
  }

  SetSimOptions(aOptions: number): void {
    this.m_simOptions = aOptions;
  }

  GetLastSchTextSimCommand(): string {
    return this.m_lastSchTextSimCommand;
  }

  SetLastSchTextSimCommand(aCmd: string): void {
    this.m_lastSchTextSimCommand = aCmd;
  }

  GetSpicePlotName(): string {
    return this.m_spicePlotName;
  }

  SetSpicePlotName(aPlotName: string): void {
    this.m_spicePlotName = aPlotName;
  }
}

export class SIM_NOPLOT_TAB extends SIM_TAB {
  /** `m_textInfo`'s label. */
  m_textInfo = '';

  constructor(aSimCommand: string, parent: wxEvtHandler | null) {
    super(aSimCommand, parent);
    this.OnLanguageChanged();
  }

  override OnLanguageChanged(): void {
    this.m_textInfo = _(
      'Simulation provided no plots. Please refer to console window for results.',
    );
  }
}

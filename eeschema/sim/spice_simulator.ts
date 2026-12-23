// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/spice_simulator.{h,cpp}`: `SPICE_SIMULATOR`, what the simulator window drives. */
import type { Reporter } from '@ziroeda/common/reporter.js';
import { _ } from '@ziroeda/wx/translation.js';
import { SIM_TYPE } from './sim_types.js';
import { SIMULATOR } from './simulator.js';
import type { SPICE_SETTINGS } from './spice_settings.js';

export enum SIM_STATE {
  SIM_IDLE,
  SIM_RUNNING,
}

/** Interface to receive simulation updates from #SPICE_SIMULATOR class. */
export interface SIM_STATE_LISTENER {
  /** Called when a simulation starts or finishes. */
  OnSimStateChange(aObject: SIMULATOR, aNewState: SIM_STATE): void;
}

/** `COMPLEX`, a vector of them: the parts apart. */
export interface COMPLEX_VECTOR {
  re: Float64Array;
  im: Float64Array;
}

export abstract class SPICE_SIMULATOR extends SIMULATOR {
  /** Reporter object to receive simulation log. */
  protected m_reporter: Reporter | null = null;
  protected m_stateListener: SIM_STATE_LISTENER | null = null;
  /** We don't own this.  We are just borrowing it from the #SCHEMATIC_SETTINGS. */
  protected m_settings: SPICE_SETTINGS | null = null;

  /** Initialize the simulator using the optional \a aSettings. */
  abstract Init(aSettings?: SPICE_SETTINGS | null): Promise<void>;

  /** Load a netlist for the simulation. */
  abstract LoadNetlist(aNetlist: string): Promise<boolean>;

  /** Execute a Spice command as if it was typed into console. */
  abstract Command(aCmd: string): Promise<boolean>;

  /** Return X axis name for a given simulation type */
  abstract GetXAxis(aType: SIM_TYPE): Promise<string>;

  /** Set a #REPORTER object to receive the simulation log. */
  SetReporter(aReporter: Reporter | null): void {
    this.m_reporter = aReporter;
  }

  /** Set a #SIM_STATE_LISTENER object to receive simulation state transitions. */
  SetSimStateListener(aListener: SIM_STATE_LISTENER | null): void {
    this.m_stateListener = aListener;
  }

  /** @return the current simulation plot name (tran1, tran2, etc.) */
  abstract CurrentPlotName(): Promise<string>;

  /** @return list of simulation vector (signal) names. */
  abstract AllVectors(): Promise<string[]>;

  /**
   * Return a requested vector with complex values. If the vector is real, then the imaginary part
   * is set to 0 in all values.
   *
   * @param aName is the vector named in Spice convention (e.g. V(3), I(R1)).
   * @param aMaxLen is max count of returned values; if -1 (default) all available ones.
   * @return Requested vector. It might be empty if there is no vector with requested name.
   */
  abstract GetComplexVector(aName: string, aMaxLen?: number): Promise<COMPLEX_VECTOR>;

  /** Real values; the real part of a complex vector. */
  abstract GetRealVector(aName: string, aMaxLen?: number): Promise<Float64Array>;

  /** The imaginary part of a complex vector; nothing for a real one. */
  abstract GetImaginaryVector(aName: string, aMaxLen?: number): Promise<Float64Array>;

  /** Magnitude values. */
  abstract GetGainVector(aName: string, aMaxLen?: number): Promise<Float64Array>;

  /** Phase values. */
  abstract GetPhaseVector(aName: string, aMaxLen?: number): Promise<Float64Array>;

  /** Return current SPICE netlist used by the simulator. */
  abstract GetNetlist(): string;

  /** @return a list of simulator setting command strings. */
  abstract GetSettingCommands(): string[];

  /** Return the simulator configuration settings. */
  Settings(): SPICE_SETTINGS | null {
    return this.m_settings;
  }

  /** `Settings() = …`: upstream hands out a reference. */
  SetSettings(aSettings: SPICE_SETTINGS | null): void {
    this.m_settings = aSettings;
  }

  /**
   * Return a string with simulation name based on enum.
   *
   * @param aShortName if true, "TRAN", "OP"; if false, "Transient Analysis", "DC Operating Point".
   */
  static TypeToName(aType: SIM_TYPE, aShortName: boolean): string {
    switch (aType) {
      case SIM_TYPE.ST_OP:
        return aShortName ? 'OP' : _('DC Operating Point');
      case SIM_TYPE.ST_AC:
        return aShortName ? 'AC' : _('Small-Signal Analysis');
      case SIM_TYPE.ST_DC:
        return aShortName ? 'DC' : _('DC Sweep Analysis');
      case SIM_TYPE.ST_TRAN:
        return aShortName ? 'TRAN' : _('Transient Analysis');
      case SIM_TYPE.ST_DISTO:
        return aShortName ? 'DISTO' : _('Small-Signal Distortion Analysis');
      case SIM_TYPE.ST_NOISE:
        return aShortName ? 'NOISE' : _('Noise Analysis');
      case SIM_TYPE.ST_PZ:
        return aShortName ? 'PZ' : _('Pole-Zero Analysis');
      case SIM_TYPE.ST_SENS:
        return aShortName ? 'SENS' : _('Sensitivity Analysis');
      case SIM_TYPE.ST_TF:
        return aShortName ? 'TF' : _('Transfer Function Analysis');
      case SIM_TYPE.ST_SP:
        return aShortName ? 'SP' : _('S-Parameter Analysis');
      case SIM_TYPE.ST_FFT:
        return aShortName ? 'FFT' : _('Frequency Content Analysis');
      default:
        return aShortName ? 'Custom' : _('Custom');
    }
  }
}

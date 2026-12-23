// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/simulator.h`: `SIMULATION_MODEL` and `SIMULATOR`.
 *
 * The simulator works on another thread, so what upstream returns is a promise here, and
 * `GetMutex` has nothing to guard: the thread answers one question at a time.
 */
import type { Reporter } from '@ziroeda/common/reporter.js';

/** `SIMULATION_MODEL`: what a simulator can be given to simulate. */
export type SIMULATION_MODEL = object;

export abstract class SIMULATOR {
  /** Model that should be simulated. */
  protected m_simModel: SIMULATION_MODEL | null = null;

  /**
   * Point out the model that will be used in future simulations.
   * @return True in case of success, false otherwise.
   */
  async Attach(
    aModel: SIMULATION_MODEL | null,
    _aSimCommand: string,
    _aSimOptions: number,
    _aInputPath: string,
    _aReporter: Reporter,
  ): Promise<boolean> {
    this.m_simModel = aModel;
    return true;
  }

  /** Execute the simulation with currently loaded netlist. */
  abstract Run(): Promise<boolean>;

  /** Halt the simulation. */
  abstract Stop(): Promise<boolean>;

  /** Check if simulation is running at the moment. */
  abstract IsRunning(): boolean;

  /** Cleans simulation data (i.e. all vectors) */
  abstract Clean(): Promise<void>;
}

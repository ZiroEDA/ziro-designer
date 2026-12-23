// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_library.{h,cpp}`: `SIM_LIBRARY`, the named models of one library file. Its
 * static `Create`, which names both subclasses, is in `sim_model_create.ts`.
 */
import type { Reporter } from '@ziroeda/common/reporter.js';
import type { SIM_MODEL } from './sim_model.js';

/** `SIM_LIBRARY::MODEL`. */
export interface SIM_LIBRARY_MODEL {
  name: string;
  model: SIM_MODEL;
}

/** `m_pathResolver`: a path in a library, and the library that names it, to a file. */
export type SIM_PATH_RESOLVER = (aPath: string, aRelativeLib: string) => string;

export abstract class SIM_LIBRARY {
  m_modelNames: string[] = [];
  /** Null while its model waits for the second pass. */
  m_models: (SIM_MODEL | null)[] = [];
  protected m_filePath = '';

  constructor(readonly m_pathResolver: SIM_PATH_RESOLVER) {}

  ReadFile(aFilePath: string, _aReporter: Reporter): void {
    this.m_filePath = aFilePath;
  }

  /** SPICE names are case-insensitive. */
  FindModel(aModelName: string): SIM_MODEL | null {
    const wanted = aModelName.toLowerCase();
    const ii = this.m_modelNames.findIndex((name) => name.toLowerCase() === wanted);

    return ii < 0 ? null : this.m_models[ii]!;
  }

  GetModels(): SIM_LIBRARY_MODEL[] {
    return this.m_modelNames.map((name, ii) => ({ name, model: this.m_models[ii]! }));
  }

  GetFilePath(): string {
    return this.m_filePath;
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_library_spice.{h,cpp}`: `SIM_LIBRARY_SPICE`, a file of SPICE models. */
import type { Reporter } from '@ziroeda/common/reporter.js';
import { SIM_LIBRARY } from './sim_library.js';
import { SPICE_LIBRARY_PARSER } from './spice_library_parser.js';

export class SIM_LIBRARY_SPICE extends SIM_LIBRARY {
  private readonly m_spiceLibraryParser = new SPICE_LIBRARY_PARSER(this);

  override ReadFile(aFilePath: string, aReporter: Reporter): void {
    super.ReadFile(aFilePath, aReporter);
    this.m_spiceLibraryParser.ReadFile(aFilePath, aReporter);
  }
}

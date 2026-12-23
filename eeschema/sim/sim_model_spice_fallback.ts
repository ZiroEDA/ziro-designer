// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_model_spice_fallback.{h,cpp}`: `SIM_MODEL_SPICE_FALLBACK`, SPICE code of a
 * type KiCad knows whose parameters it could not read.
 */
import { IO_ERROR } from '@ziroeda/common/exceptions.js';
import { CreateModelOfType } from './sim_model_create.js';
import { SIM_MODEL_SPICE, SPICE_GENERATOR_SPICE } from './sim_model_spice.js';
import type { TYPE } from './sim_model_types.js';

export class SIM_MODEL_SPICE_FALLBACK extends SIM_MODEL_SPICE {
  /**
   * Upstream means to copy the parameter list of the model it *should* have had, but loops over
   * its own, which is empty; so there are none.
   */
  constructor(aType: TYPE, aRawSpiceCode = '') {
    super(aType, SPICE_GENERATOR_SPICE);
    this.m_spiceCode = aRawSpiceCode;
  }

  GetSpiceCode(): string {
    return this.m_spiceCode;
  }

  override AssignSymbolPinNumberToModelPin(aModelPin: number | string, aNumber: string): void {
    try {
      super.AssignSymbolPinNumberToModelPin(aModelPin, aNumber);
    } catch (e) {
      if (!(e instanceof IO_ERROR)) throw e;

      // This is a fall-back, so we won't necessarily know the pin names.  If we didn't find
      // it, then just create a new pin.
      this.m_modelPins.push({ modelPinName: `${aModelPin}`, symbolPinNumber: aNumber });
    }
  }

  /** If we're a fall-back for a paticular model type, then return its pin names */
  override GetPinNames(): readonly string[] {
    return CreateModelOfType(this.GetType()).GetPinNames();
  }

  protected override doFindParam(aParamName: string): number {
    const idx = super.doFindParam(aParamName);

    // Look for escaped param names as a second pass (as they're less common)
    return idx >= 0 ? idx : super.doFindParam(`${aParamName}_`);
  }
}

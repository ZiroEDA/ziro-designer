// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_model_ideal.{h,cpp}`: `SIM_MODEL_IDEAL`, a plain R, C or L. */
import { formatG } from '@ziroeda/common/plotters/fmt.js';
import { type PARAM, PARAM_INFO, SIM_MODEL } from './sim_model.js';
import { TYPE } from './sim_model_types.js';
import { SIM_VALUE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

export class SPICE_GENERATOR_IDEAL extends SPICE_GENERATOR {
  override ModelLine(_aItem: SPICE_ITEM): string {
    return '';
  }

  override ItemLine(aItem: SPICE_ITEM): string {
    const modelName = SIM_VALUE.ToSpice(this.m_model.GetParam(0).value);

    return modelName === '' ? '' : super.ItemLine({ ...aItem, modelName });
  }

  override TunerCommand(aItem: SPICE_ITEM, aValue: number): string {
    return `alter @${aItem.model!.SpiceGenerator().ItemName(aItem)}=${formatG(aValue, 6)}`;
  }
}

const PARAMS: Partial<Record<TYPE, PARAM_INFO>> = {
  [TYPE.R]: new PARAM_INFO({ name: 'r', description: 'Resistance', unit: 'Ω' }),
  [TYPE.C]: new PARAM_INFO({ name: 'c', description: 'Capacitance', unit: 'F' }),
  [TYPE.L]: new PARAM_INFO({ name: 'l', description: 'Inductance', unit: 'H' }),
};

export class SIM_MODEL_IDEAL extends SIM_MODEL {
  constructor(aType: TYPE) {
    super(aType, SPICE_GENERATOR_IDEAL);
    this.AddParam(PARAMS[aType]!);
  }

  override GetTunerParam(): PARAM {
    return this.GetParam(0);
  }

  override HasPrimaryValue(): boolean {
    return true;
  }

  override GetPinNames(): readonly string[] {
    return ['+', '-'];
  }
}

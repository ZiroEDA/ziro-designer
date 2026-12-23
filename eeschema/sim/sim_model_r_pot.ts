// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_model_r_pot.{h,cpp}`: `SIM_MODEL_R_POT`, a potentiometer. */
import { formatG } from '@ziroeda/common/plotters/fmt.js';
import { type PARAM, PARAM_INFO, SIM_MODEL } from './sim_model.js';
import { TYPE } from './sim_model_types.js';
import { SIM_VALUE, SIM_VALUE_TYPE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

export class SPICE_GENERATOR_R_POT extends SPICE_GENERATOR {
  override ModelLine(aItem: SPICE_ITEM): string {
    const r = SIM_VALUE.ToSpice(this.m_model.FindParam('r')!.value);
    const position = SIM_VALUE.ToSpice(this.m_model.FindParam('pos')!.value);

    return position !== ''
      ? `.model ${aItem.modelName} potentiometer( r=${r} position=${position} )\n`
      : `.model ${aItem.modelName} potentiometer( r=${r} )\n`;
  }

  override TunerCommand(aItem: SPICE_ITEM, aValue: number): string {
    const name = aItem.model!.SpiceGenerator().ItemName(aItem);

    return `altermod @${name}[position]=${formatG(aValue, 6)}`;
  }
}

const PARAMS: readonly PARAM_INFO[] = [
  new PARAM_INFO({
    name: 'r',
    type: SIM_VALUE_TYPE.TYPE_STRING,
    unit: 'Ω',
    description: 'Resistance',
  }),
  new PARAM_INFO({ name: 'pos', defaultValue: '0.5', description: 'Wiper position' }),
];

export class SIM_MODEL_R_POT extends SIM_MODEL {
  constructor() {
    super(TYPE.R_POT, SPICE_GENERATOR_R_POT);
    for (const info of PARAMS) this.AddParam(info);
  }

  override GetTunerParam(): PARAM | null {
    return this.FindParam('pos');
  }

  override HasPrimaryValue(): boolean {
    return true;
  }

  override GetPinNames(): readonly string[] {
    return ['r0', 'wiper', 'r1'];
  }
}

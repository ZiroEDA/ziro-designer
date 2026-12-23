// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_model_behavioral.{h,cpp}`: `SIM_MODEL_BEHAVIORAL`, a value that is an expression. */
import { PARAM_INFO, SIM_MODEL } from './sim_model.js';
import { TYPE } from './sim_model_types.js';
import { SIM_VALUE, SIM_VALUE_TYPE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

export class SPICE_GENERATOR_BEHAVIORAL extends SPICE_GENERATOR {
  override ModelLine(_aItem: SPICE_ITEM): string {
    return '';
  }

  override ItemLine(aItem: SPICE_ITEM): string {
    const type = this.m_model.GetType();
    const prefix = type === TYPE.V_BEHAVIORAL ? 'V=' : type === TYPE.I_BEHAVIORAL ? 'I=' : '';
    const modelName = prefix + SIM_VALUE.ToSpice(this.m_model.GetParam(0).value);

    return super.ItemLine({ ...aItem, modelName });
  }
}

const makeParams = (name: string, description: string, unit: string): PARAM_INFO =>
  new PARAM_INFO({ name, description, unit, type: SIM_VALUE_TYPE.TYPE_STRING });

const PARAMS: Partial<Record<TYPE, PARAM_INFO>> = {
  [TYPE.R_BEHAVIORAL]: makeParams('r', 'Expression for resistance', 'Ω'),
  [TYPE.C_BEHAVIORAL]: makeParams('c', 'Expression for capacitance', 'F'),
  [TYPE.L_BEHAVIORAL]: makeParams('l', 'Expression for inductance', 'H'),
  [TYPE.V_BEHAVIORAL]: makeParams('v', 'Expression for voltage', 'V'),
  [TYPE.I_BEHAVIORAL]: makeParams('i', 'Expression for current', 'A'),
};

export class SIM_MODEL_BEHAVIORAL extends SIM_MODEL {
  constructor(aType: TYPE) {
    super(aType, SPICE_GENERATOR_BEHAVIORAL);
    this.AddParam(PARAMS[aType]!);
  }

  override GetPinNames(): readonly string[] {
    return ['+', '-'];
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_model_l_mutual.{h,cpp}`: `SIM_MODEL_L_MUTUAL`, coupled inductors. */
import { PARAM_INFO, SIM_MODEL } from './sim_model.js';
import { TYPE } from './sim_model_types.js';
import { SIM_VALUE, SIM_VALUE_TYPE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

export class SPICE_GENERATOR_L_MUTUAL extends SPICE_GENERATOR {
  override ItemModelName(_aItem: SPICE_ITEM): string {
    return '';
  }

  override ItemParams(): string {
    let result = '';

    for (let ii = 0; ii < this.m_model.GetParamCount(); ++ii) {
      result += ` ${SIM_VALUE.ToSpice(this.m_model.GetParam(ii).value)}`;
    }

    return result;
  }
}

const inductor = (n: 1 | 2): PARAM_INFO =>
  new PARAM_INFO({
    name: `l${n}`,
    type: SIM_VALUE_TYPE.TYPE_STRING,
    unit: '(Reference)',
    description: `Inductor ${n}`,
    isSpiceInstanceParam: true,
  });

const PARAMS: readonly PARAM_INFO[] = [
  inductor(1),
  inductor(2),
  new PARAM_INFO({ name: 'k', description: 'Coupling coefficient', isSpiceInstanceParam: true }),
];

export class SIM_MODEL_L_MUTUAL extends SIM_MODEL {
  constructor() {
    super(TYPE.K, SPICE_GENERATOR_L_MUTUAL);
    for (const info of PARAMS) this.AddParam(info);
  }
}

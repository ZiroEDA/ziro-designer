// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_model_tline.{h,cpp}`: `SIM_MODEL_TLINE`, transmission lines (both are LTRA). */
import { formatG } from '@ziroeda/common/plotters/fmt.js';
import { PARAM_INFO, SIM_MODEL } from './sim_model.js';
import { TYPE } from './sim_model_types.js';
import { SIM_VALUE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

export class SPICE_GENERATOR_TLINE extends SPICE_GENERATOR {
  override ModelLine(aItem: SPICE_ITEM): string {
    const value = (aName: string) => this.m_model.FindParam(aName)!.value;
    const spice = (aName: string) => SIM_VALUE.ToSpice(value(aName));

    if (this.m_model.GetType() === TYPE.TLINE_Z0) {
      const z0 = SIM_VALUE.ToDouble(value('z0'));
      const td = SIM_VALUE.ToDouble(value('td'));

      if (Number.isNaN(z0) || Number.isNaN(td)) return `.model ${aItem.modelName} LTRA()\n`;

      const l = formatG(td * z0, 6);
      const c = formatG(td / z0, 6);

      return `.model ${aItem.modelName} LTRA( r=0 l=${l} g=0 c=${c} len=1 )\n`;
    }

    return (
      `.model ${aItem.modelName} LTRA( r=${spice('r')} l=${spice('l')} g=${spice('g')}` +
      ` c=${spice('c')} len=${spice('len')} )\n`
    );
  }
}

const Z0_PARAMS: readonly PARAM_INFO[] = [
  new PARAM_INFO({
    name: 'z0',
    unit: 'Ω',
    description: 'Characteristic impedance',
    isInstanceParam: true,
  }),
  new PARAM_INFO({
    name: 'td',
    unit: 's',
    description: 'Transmission delay',
    isInstanceParam: true,
  }),
];

const RLGC_PARAMS: readonly PARAM_INFO[] = [
  new PARAM_INFO({ name: 'len', unit: 'm', description: 'Length', isInstanceParam: true }),
  new PARAM_INFO({
    name: 'r',
    unit: 'Ω/m',
    defaultValue: '0',
    description: 'Resistance per length',
  }),
  new PARAM_INFO({
    name: 'l',
    unit: 'H/m',
    defaultValue: '0',
    description: 'Inductance per length',
  }),
  new PARAM_INFO({
    name: 'g',
    unit: '1/(Ω m)',
    defaultValue: '0',
    description: 'Conductance per length',
  }),
  new PARAM_INFO({
    name: 'c',
    unit: 'F/m',
    defaultValue: '0',
    description: 'Capacitance per length',
  }),
];

export class SIM_MODEL_TLINE extends SIM_MODEL {
  constructor(aType: TYPE) {
    super(aType, SPICE_GENERATOR_TLINE);

    for (const info of aType === TYPE.TLINE_Z0 ? Z0_PARAMS : RLGC_PARAMS) this.AddParam(info);
  }

  override GetPinNames(): readonly string[] {
    return ['1+', '1-', '2+', '2-'];
  }
}

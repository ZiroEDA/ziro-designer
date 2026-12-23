// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_model_switch.{h,cpp}`: `SIM_MODEL_SWITCH`, voltage and current controlled switches. */
import { PARAM_INFO, SIM_MODEL, type SIM_MODEL_PIN } from './sim_model.js';
import { TYPE } from './sim_model_types.js';
import { SIM_VALUE_TYPE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

export class SPICE_GENERATOR_SWITCH extends SPICE_GENERATOR {
  override ItemLine(aItem: SPICE_ITEM): string {
    if (this.m_model.GetType() === TYPE.SW_V) return super.ItemLine(aItem);

    // wxCHECK_MSG: "Missing two pin net names for SW_I"
    if (aItem.pinNetNames.length < 2) return '';

    // Current switches measure input current through a voltage source. (Upstream's line leaves
    // that source's name out.)
    const modelName = `V__${aItem.refName} ${aItem.modelName}`;

    return (
      `${aItem.pinNetNames[0]} ${aItem.pinNetNames[1]} 0\n` +
      super.ItemLine({ ...aItem, modelName })
    );
  }

  override ItemParams(): string {
    let result = '';

    for (let ii = 0; ii < this.m_model.GetParamCount(); ++ii) {
      const param = this.m_model.GetParam(ii);

      // The only instance param is "ic", which is positional.
      if (param.info.isSpiceInstanceParam && param.value !== 'none') result += ` ${param.value}`;
    }

    return result;
  }

  protected override GetPins(): readonly SIM_MODEL_PIN[] {
    const pin = (ii: number) => this.m_model.GetPin(ii);

    return this.m_model.GetType() === TYPE.SW_V
      ? [pin(2), pin(3), pin(0), pin(1)]
      : [pin(2), pin(3)];
  }
}

const makeParamInfos = (
  aUnit: string,
  aQuantity: string,
  aSpiceSuffix: string,
  aInitialDefault: string,
): readonly PARAM_INFO[] => [
  new PARAM_INFO({
    name: 'thr',
    unit: aUnit,
    defaultValue: '0',
    description: `Threshold ${aQuantity}`,
    spiceModelName: `${aSpiceSuffix}t`,
  }),
  new PARAM_INFO({
    name: 'his',
    unit: aUnit,
    defaultValue: '0',
    description: `Hysteresis ${aQuantity}`,
    spiceModelName: `${aSpiceSuffix}h`,
  }),
  new PARAM_INFO({
    name: 'ron',
    unit: 'Ω',
    defaultValue: '1',
    description: 'Resistance when closed',
  }),
  new PARAM_INFO({
    name: 'roff',
    unit: 'Ω',
    defaultValue: '1e+12',
    description: 'Resistance when open',
  }),
  new PARAM_INFO({
    name: 'ic',
    type: SIM_VALUE_TYPE.TYPE_STRING,
    defaultValue: aInitialDefault,
    description: 'Initial state',
    isSpiceInstanceParam: true,
    enumValues: ['none', 'off', 'on'],
  }),
];

const VSW = makeParamInfos('V', 'voltage', 'v', 'none');
// "1" is upstream's default, though it is none of the three values
const ISW = makeParamInfos('A', 'current', 'i', '1');

export class SIM_MODEL_SWITCH extends SIM_MODEL {
  constructor(aType: TYPE) {
    super(aType, SPICE_GENERATOR_SWITCH);

    for (const info of aType === TYPE.SW_V ? VSW : ISW) this.AddParam(info);
  }

  override GetPinNames(): readonly string[] {
    return ['ctrl+', 'ctrl-', 'no+', 'no-'];
  }

  override requiresSpiceModelLine(_aItem: SPICE_ITEM): boolean {
    return true;
  }
}

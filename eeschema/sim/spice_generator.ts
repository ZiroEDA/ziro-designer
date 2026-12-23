// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/spice_generator.{h,cpp}`: the SPICE text a model writes. */
import type { SCH_FIELD } from '../sch_field.js';
import type { SIM_MODEL, SIM_MODEL_PIN } from './sim_model.js';
import { CATEGORY } from './sim_model_types.js';
import { SIM_VALUE } from './sim_value.js';

export interface SPICE_ITEM {
  refName: string;
  pinNumbers: string[];
  pinNetNames: string[];
  baseModelName: string;
  modelName: string;
  model: SIM_MODEL | null;
  fields: SCH_FIELD[];
}

export function makeSpiceItem(aItem: Partial<SPICE_ITEM> = {}): SPICE_ITEM {
  return {
    refName: '',
    pinNumbers: [],
    pinNetNames: [],
    baseModelName: '',
    modelName: '',
    model: null,
    fields: [],
    ...aItem,
  };
}

export class SPICE_GENERATOR {
  constructor(protected readonly m_model: SIM_MODEL) {}

  ModelName(aItem: SPICE_ITEM): string {
    if (aItem.baseModelName === '') return `__${aItem.refName}`;

    if (this.m_model.requiresSpiceModelLine(aItem))
      return `${aItem.refName}.${aItem.baseModelName}`;

    return aItem.baseModelName;
  }

  ModelLine(aItem: SPICE_ITEM): string {
    if (!this.m_model.requiresSpiceModelLine(aItem)) return '';

    let result = `.model ${aItem.modelName} `;
    const indentLength = result.length;
    const spiceInfo = this.m_model.GetSpiceInfo();

    result += spiceInfo.modelType;

    if (!spiceInfo.isDefaultLevel && spiceInfo.level !== '') result += ` level=${spiceInfo.level}`;

    if (spiceInfo.version !== '') result += ` version=${spiceInfo.version}`;

    result += '\n';

    for (let ii = 0; ii < this.m_model.GetParamCount(); ++ii) {
      const param = this.m_model.GetParam(ii);

      if (param.info.isSpiceInstanceParam) continue;

      let name = param.info.spiceModelName;

      if (name === '') {
        // Because of collisions with instance parameters, we append some model parameters
        // with "_".
        name = param.info.name.endsWith('_') ? param.info.name.slice(0, -1) : param.info.name;
      }

      const value = SIM_VALUE.ToSpice(param.value);

      if (value === '') continue;

      if (param.info.category === CATEGORY.FLAGS) {
        if (value === '1') result += `+${name}\n`;
      } else {
        result += `+${' '.repeat(indentLength - 1)}${name}=${value}\n`;
      }
    }

    // Don't send SPICE empty models.
    if (result.length === indentLength + 1 /* line ending */) return '';

    return result;
  }

  /** Upstream fills a copy's missing pins and then writes from the original; so does this. */
  ItemLine(aItem: SPICE_ITEM): string {
    return `${this.ItemName(aItem)}${this.ItemPins(aItem)}${this.ItemModelName(aItem)}${this.ItemParams()}\n`;
  }

  ItemName(aItem: SPICE_ITEM): string {
    const itemType = this.m_model.GetSpiceInfo().itemType;

    if (aItem.refName !== '' && aItem.refName.startsWith(itemType)) return aItem.refName;

    return `${itemType}${aItem.refName}`;
  }

  ItemPins(aItem: SPICE_ITEM): string {
    let result = '';
    let ncCounter = 0;

    for (const pin of this.GetPins()) {
      const index = aItem.pinNumbers.indexOf(pin.symbolPinNumber);

      if (index < 0) result += ` NC-${aItem.refName}-${ncCounter++}`;
      else result += ` ${aItem.pinNetNames[index]!}`;
    }

    return result;
  }

  ItemModelName(aItem: SPICE_ITEM): string {
    return ` ${aItem.modelName}`;
  }

  ItemParams(): string {
    let result = '';

    for (let ii = 0; ii < this.m_model.GetParamCount(); ++ii) {
      const param = this.m_model.GetParam(ii);

      if (!param.info.isSpiceInstanceParam) continue;

      const name = param.info.spiceInstanceName || param.info.name;
      const value = SIM_VALUE.ToSpice(param.value);

      if (param.info.category === CATEGORY.FLAGS) {
        if (value === '1') result += ` ${name}`;
      } else if (value !== '') {
        result += ` ${name}=${value}`;
      }
    }

    return result;
  }

  /** No tuning available by default. */
  TunerCommand(_aItem: SPICE_ITEM, _aValue: number): string {
    return '';
  }

  CurrentNames(aItem: SPICE_ITEM): string[] {
    return [`I(${this.ItemName(aItem)})`];
  }

  Preview(aItem: SPICE_ITEM): string {
    let spiceCode = this.ModelLine(aItem);
    const itemLine = this.ItemLine(aItem);

    if (spiceCode !== '') spiceCode += '\n';

    return (spiceCode + itemLine).trim();
  }

  protected GetPins(): readonly SIM_MODEL_PIN[] {
    return this.m_model.GetPins();
  }
}

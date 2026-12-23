// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_model_raw_spice.{h,cpp}`: `SIM_MODEL_RAW_SPICE`, SPICE text KiCad passes
 * through without understanding it.
 */
import { PARAM_INFO, SIM_MODEL, strtol } from './sim_model.js';
import { TYPE } from './sim_model_types.js';
import { SIM_VALUE, SIM_VALUE_TYPE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

/** `SIM_MODEL_RAW_SPICE::SPICE_PARAM`: the indexes of the three parameters. */
export enum SPICE_PARAM {
  TYPE,
  MODEL,
  LIB,
}

export class SPICE_GENERATOR_RAW_SPICE extends SPICE_GENERATOR {
  override ModelLine(_aItem: SPICE_ITEM): string {
    return '';
  }

  override ItemName(aItem: SPICE_ITEM): string {
    const type = this.m_model.GetParam(SPICE_PARAM.TYPE).value;

    return aItem.refName !== '' && aItem.refName.startsWith(type)
      ? aItem.refName
      : `${type}${aItem.refName}`;
  }

  override ItemPins(aItem: SPICE_ITEM): string {
    if (this.GetPins().length > 0) return super.ItemPins(aItem);

    // If we don't know what pins the model has, just output the symbol's pins
    return aItem.pinNetNames.map((name) => ` ${name}`).join('');
  }

  override ItemModelName(_aItem: SPICE_ITEM): string {
    return '';
  }

  override ItemParams(): string {
    return ` ${SIM_VALUE.ToSpice(this.m_model.GetParam(SPICE_PARAM.MODEL).value)}`;
  }

  override Preview(_aItem: SPICE_ITEM): string {
    return this.ItemParams();
  }
}

const makeParamInfo = (name: string, description: string): PARAM_INFO =>
  new PARAM_INFO({
    name,
    description,
    type: SIM_VALUE_TYPE.TYPE_STRING,
    isSpiceInstanceParam: true,
  });

const PARAMS: readonly PARAM_INFO[] = [
  makeParamInfo('type', 'Spice element type'),
  makeParamInfo('model', 'Model name or value'),
  makeParamInfo('lib', 'Library path to include'),
];

export class SIM_MODEL_RAW_SPICE extends SIM_MODEL {
  private m_spiceCode: string;

  constructor(aSpiceSource = '') {
    super(TYPE.RAWSPICE, SPICE_GENERATOR_RAW_SPICE);
    this.m_spiceCode = aSpiceSource;

    for (const info of PARAMS) this.AddParam(info);

    this.SetParamValue('model', aSpiceSource);
  }

  SetSource(aSpiceSource: string): void {
    this.m_spiceCode = aSpiceSource;
  }

  GetSource(): string {
    return this.m_baseModel
      ? (this.m_baseModel as SIM_MODEL_RAW_SPICE).GetSource()
      : this.m_spiceCode;
  }

  override AssignSymbolPinNumberToModelPin(aModelPin: number | string, aNumber: string): void {
    if (typeof aModelPin === 'number') {
      super.AssignSymbolPinNumberToModelPin(aModelPin, aNumber);
      return;
    }

    // SPICE doesn't name model inputs so we have to assume they're indexes here.
    const pinIndex = strtol(aModelPin);

    if (pinIndex <= 0) return;

    while (this.m_modelPins.length < pinIndex) {
      this.m_modelPins.push({
        modelPinName: `${this.m_modelPins.length + 1}`,
        symbolPinNumber: '',
      });
    }

    this.m_modelPins[pinIndex - 1]!.symbolPinNumber = aNumber;
  }

  override requiresSpiceModelLine(_aItem: SPICE_ITEM): boolean {
    return false;
  }
}

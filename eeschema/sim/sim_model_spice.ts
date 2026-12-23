// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_model_spice.{h,cpp}`: `SIM_MODEL_SPICE`, a model that can be read from SPICE
 * code. Its static `Create` is in `sim_model_create.ts` with SIM_MODEL's.
 */
import { SIM_MODEL } from './sim_model.js';
import type { TYPE } from './sim_model_types.js';
import { NOTATION } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';
import { SPICE_MODEL_PARSER } from './spice_model_parser.js';

export class SPICE_GENERATOR_SPICE extends SPICE_GENERATOR {
  override Preview(aItem: SPICE_ITEM): string {
    const model = this.m_model as SIM_MODEL_SPICE;
    const base = model.GetBaseModel() as SIM_MODEL_SPICE | null;
    let spiceCode = this.ModelLine(aItem) || model.m_spiceCode || base?.m_spiceCode || '';
    const itemLine = this.ItemLine({ ...aItem, refName: '' });

    if (spiceCode !== '' && itemLine !== '') spiceCode += '\n\n';

    return (spiceCode + itemLine).trim();
  }
}

export class SIM_MODEL_SPICE extends SIM_MODEL {
  m_spiceCode = '';
  readonly m_spiceModelParser: SPICE_MODEL_PARSER;

  constructor(
    aType: TYPE,
    aSpiceGenerator: new (aModel: SIM_MODEL) => SPICE_GENERATOR,
    aSpiceModelParser: new (aModel: SIM_MODEL_SPICE) => SPICE_MODEL_PARSER = SPICE_MODEL_PARSER,
  ) {
    super(aType, aSpiceGenerator);
    this.m_spiceModelParser = new aSpiceModelParser(this);
  }

  SetParamFromSpiceCode(
    aParamName: string,
    aParamValue: string,
    aNotation: NOTATION = NOTATION.SPICE,
  ): void {
    this.SetParamValue(aParamName, aParamValue, aNotation);
  }
}

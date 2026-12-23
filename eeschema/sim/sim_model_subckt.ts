// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/** `eeschema/sim/sim_model_subckt.{h,cpp}`: `SIM_MODEL_SUBCKT`, a `.subckt` from a library. */
import { PARAM_INFO, type SIM_MODEL } from './sim_model.js';
import { SIM_MODEL_SPICE } from './sim_model_spice.js';
import { parseOrThrow } from './sim_model_serializer.js';
import { TYPE } from './sim_model_types.js';
import type { SIM_LIBRARY } from './sim_library.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';
import { spiceUnitGrammar } from './spice_grammar.js';
import { SPICE_MODEL_PARSER } from './spice_model_parser.js';

export class SPICE_GENERATOR_SUBCKT extends SPICE_GENERATOR {
  override ModelLine(_aItem: SPICE_ITEM): string {
    return '';
  }

  override CurrentNames(aItem: SPICE_ITEM): string[] {
    const name = this.ItemName(aItem);
    const pins = this.GetPins();

    if (pins.length === 2) return [`I(${name})`];

    return pins.map((pin) => `I(${name}:${pin.modelPinName})`);
  }
}

const SELECTOR = new Set([
  'dotSubckt',
  'modelName',
  'dotSubcktPinName',
  'dotSubcktParams',
  'param',
  'paramValue',
]);

export class SPICE_MODEL_PARSER_SUBCKT extends SPICE_MODEL_PARSER {
  override ReadModel(_aLibrary: SIM_LIBRARY, aSpiceCode: string): void {
    const root = parseOrThrow(spiceUnitGrammar, aSpiceCode, 'from_content', SELECTOR);
    const model = this.m_model;

    for (const unit of root.children) {
      for (const sub of unit.children) {
        if (sub.is_type('dotSubcktPinName')) {
          model.AddPin({
            modelPinName: sub.string(),
            symbolPinNumber: `${model.GetPinCount() + 1}`,
          });
        } else if (sub.is_type('dotSubcktParams')) {
          let info: PARAM_INFO | null = null;

          for (const n of sub.children) {
            if (n.is_type('param')) {
              info = new PARAM_INFO({
                name: n.string(),
                isInstanceParam: true,
                isSpiceInstanceParam: true,
              });
              model.AddParam(info);
            } else if (info) {
              info.defaultValue = n.string();
            }
          }
        }
      }
    }

    model.m_spiceCode = aSpiceCode;
  }
}

export class SIM_MODEL_SUBCKT extends SIM_MODEL_SPICE {
  constructor() {
    super(TYPE.SUBCKT, SPICE_GENERATOR_SUBCKT, SPICE_MODEL_PARSER_SUBCKT);
  }

  override SetBaseModel(aBaseModel: SIM_MODEL): void {
    super.SetBaseModel(aBaseModel);

    // Pins aren't constant for subcircuits, so they need to be copied from the base model.
    for (const pin of aBaseModel.GetPins()) this.AddPin({ ...pin });

    // Same for parameters.
    for (let ii = 0; ii < aBaseModel.GetParamCount(); ++ii) {
      this.AddParam(aBaseModel.GetParam(ii).info);
    }
  }

  GetSpiceCode(): string {
    if (this.m_spiceCode !== '') return this.m_spiceCode;

    return this.m_baseModel instanceof SIM_MODEL_SUBCKT ? this.m_baseModel.GetSpiceCode() : '';
  }
}

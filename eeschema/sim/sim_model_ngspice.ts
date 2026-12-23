// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_model_ngspice.{h,cpp}`: `SIM_MODEL_NGSPICE`, ngspice's built-in semiconductor
 * models.
 *
 * `sim_model_ngspice_data.json` is every table in `sim_model_ngspice_data_*.cpp`, written by
 * `tools/ngspice/extract_model_data.py`.
 */
import { THROW_IO_ERROR } from '@ziroeda/common/exceptions.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { iequals, PARAM_INFO } from './sim_model.js';
import DATA from './sim_model_ngspice_data.json';
import { SIM_MODEL_SPICE, SPICE_GENERATOR_SPICE } from './sim_model_spice.js';
import { CATEGORY, DEVICE_T, type DIR, TYPE } from './sim_model_types.js';
import { NOTATION, type SIM_VALUE_TYPE } from './sim_value.js';
import type { SPICE_ITEM } from './spice_generator.js';

export class SPICE_GENERATOR_NGSPICE extends SPICE_GENERATOR_SPICE {
  override CurrentNames(aItem: SPICE_ITEM): string[] {
    const name = this.ItemName(aItem);

    switch (this.m_model.GetDeviceType()) {
      case DEVICE_T.NPN:
      case DEVICE_T.PNP:
        return [`I(${name}:c)`, `I(${name}:b)`, `I(${name}:e)`];

      case DEVICE_T.NJFET:
      case DEVICE_T.PJFET:
      case DEVICE_T.NMES:
      case DEVICE_T.PMES:
      case DEVICE_T.NMOS:
      case DEVICE_T.PMOS:
        return [`I(${name}:d)`, `I(${name}:g)`, `I(${name}:s)`];

      case DEVICE_T.R:
      case DEVICE_T.C:
      case DEVICE_T.L:
      case DEVICE_T.D:
        return super.CurrentNames(aItem);

      default:
        return [];
    }
  }
}

type PARAM_ROW = readonly [
  name: string,
  id: number,
  dir: DIR,
  type: SIM_VALUE_TYPE,
  unit: string,
  category: CATEGORY,
  defaultValue?: string,
  description?: string,
  isSpiceInstanceParam?: boolean,
];

type MODEL_ROW = readonly [
  name: string,
  variant1: string,
  variant2: string,
  pinNames: readonly string[],
  description: string,
  modelParams: readonly PARAM_ROW[],
  instanceParams: readonly PARAM_ROW[],
];

export interface MODEL_INFO {
  name: string;
  variant1: string;
  variant2: string;
  pinNames: readonly string[];
  description: string;
  modelParams: readonly PARAM_INFO[];
  instanceParams: readonly PARAM_INFO[];
}

/** `SIM_MODEL_NGSPICE::MODEL_TYPE`, by name. */
export type MODEL_TYPE = keyof typeof DATA | 'NONE';

export const MODEL_TYPES = Object.keys(DATA) as MODEL_TYPE[];

const makeParamInfo = (aRow: PARAM_ROW): PARAM_INFO =>
  new PARAM_INFO({
    name: aRow[0],
    id: aRow[1],
    dir: aRow[2],
    type: aRow[3],
    unit: aRow[4],
    category: aRow[5],
    defaultValue: aRow[6] ?? '',
    description: aRow[7] ?? '',
    isSpiceInstanceParam: aRow[8] ?? false,
  });

const s_modelInfos = new Map<MODEL_TYPE, MODEL_INFO>();

export function ModelInfo(aType: MODEL_TYPE): MODEL_INFO {
  let info = s_modelInfos.get(aType);

  if (!info) {
    const row = (aType === 'NONE'
      ? ['', '', '', [], '', [], []]
      : DATA[aType]) as unknown as MODEL_ROW;

    info = {
      name: row[0],
      variant1: row[1],
      variant2: row[2],
      pinNames: row[3],
      description: row[4],
      modelParams: row[5].map(makeParamInfo),
      instanceParams: row[6].map(makeParamInfo),
    };
    s_modelInfos.set(aType, info);
  }

  return info;
}

/** The families whose KiCad name is not ngspice's. */
const FAMILY_NAMES: Readonly<Record<string, MODEL_TYPE>> = {
  D: 'DIODE',
  GUMMELPOON: 'BJT',
  SHICHMANHODGES: 'JFET',
  PARKERSKELLERN: 'JFET2',
  STATZ: 'MES',
  YTTERDAL: 'MESA',
};

/** Parameters LTspice writes that mean nothing here, and unused ones. */
const IGNORED: readonly (readonly [RegExp, RegExp])[] = [
  [/^/, /^(mfg|type)$/i],
  [/^D$/, /^(perim|isw|ns|rsw|cjsw|vjsw|mjsw|fcs)$/i],
  [/^(NPN|PNP)_/, /^(icrating|vceo)$/i],
  [/_GUMMELPOON$/, /^(bvcbo|nbvcbo|tbvcbo1|tbvcbo2|bvbe|ibvbe|nbvbe)$/i],
  [/_VDMOS$/, /^(vds|ron|qg)$/i],
];

export class SIM_MODEL_NGSPICE extends SIM_MODEL_SPICE {
  constructor(aType: TYPE) {
    super(aType, SPICE_GENERATOR_NGSPICE);

    const modelInfo = ModelInfo(this.getModelType());

    for (const info of modelInfo.instanceParams) {
      // For now, only the geometry and flags parameters.
      if (
        info.category === CATEGORY.PRINCIPAL ||
        info.category === CATEGORY.GEOMETRY ||
        info.category === CATEGORY.FLAGS
      ) {
        this.AddParam(info);
      }
    }

    for (const info of modelInfo.modelParams) this.AddParam(info);
  }

  override GetPinNames(): readonly string[] {
    return ModelInfo(this.getModelType()).pinNames;
  }

  override SetParamFromSpiceCode(
    aParamName: string,
    aValue: string,
    aNotation: NOTATION = NOTATION.SPICE,
  ): void {
    // "level" and "version" are not really parameters - they're part of the type - so silently
    // ignore them.
    if (iequals(aParamName, 'level') || iequals(aParamName, 'version')) return;

    // First we try to use the name as is. Note that you can't set instance parameters from this
    // function, it's for ".model" cards, not for instantiations. Escaped param names are a
    // second pass (as they're less common).
    for (const name of [aParamName, `${aParamName}_`]) {
      const idx = this.m_params.findIndex(
        ({ info }) =>
          !info.isSpiceInstanceParam &&
          info.category !== CATEGORY.SUPERFLUOUS &&
          info.Matches(name),
      );

      if (idx >= 0) {
        this.SetParamValue(idx, aValue, aNotation);
        return;
      }
    }

    // One Spice param can have multiple names. Now we search the base model parameters without
    // excluding superfluous parameters (which may be aliases to non-superfluous parameters), for
    // an actual parameter with the same id.
    const alias = ModelInfo(this.getModelType()).modelParams.find((i) => i.Matches(aParamName));

    if (alias) {
      const idx = this.m_params.findIndex(
        ({ info }) => info.category !== CATEGORY.SUPERFLUOUS && info.id === alias.id,
      );

      if (idx >= 0) {
        this.SetParamValue(idx, aValue, aNotation);
        return;
      }
    }

    const type = TYPE[this.GetType()];

    if (!IGNORED.some(([types, names]) => types.test(type) && names.test(aParamName))) {
      THROW_IO_ERROR(wxFormat("Unknown simulation model parameter '%s'", aParamName));
    }
  }

  protected override doFindParam(aParamName: string): number {
    const idx = super.doFindParam(aParamName);

    // Look for escaped param names as a second pass (as they're less common)
    return idx >= 0 ? idx : super.doFindParam(`${aParamName}_`);
  }

  private getModelType(): MODEL_TYPE {
    const name = TYPE[this.GetType()]!;

    if (name === 'NONE') return 'NONE';

    const family = name.replace(/^[NP](PN|NP|JFET|MES|MOS)_/, '');

    return FAMILY_NAMES[family] ?? (family as MODEL_TYPE);
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/spice_model_parser.{h,cpp}`: `SPICE_MODEL_PARSER`, the KiCad type and parameters
 * of a `.model` card.
 */
import { THROW_IO_ERROR } from '@ziroeda/common/exceptions.js';
import { wxLogTrace } from '@ziroeda/common/trace_helpers.js';
import { type node, parse, parse_error } from '@ziroeda/pegtl';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import type { SIM_LIBRARY } from './sim_library.js';
import type { SIM_MODEL } from './sim_model.js';
import { SpiceInfo, TYPE, TYPES } from './sim_model_types.js';
import type { SIM_MODEL_SPICE } from './sim_model_spice.js';
import { parseOrThrow } from './sim_model_serializer.js';
import { spiceUnitGrammar } from './spice_grammar.js';

const traceSpiceModelParser = 'KICAD_SPICE_MODEL_PARSER';

const SELECTOR = new Set([
  'dotModelAko',
  'dotModelCPL',
  'dotModel',
  'modelName',
  'dotModelType',
  'param',
  'paramValue',
  'dotSubckt',
]);

/** The model an "A Kind Of" card starts from. */
function findParent(aLibrary: SIM_LIBRARY, aAko: node): SIM_MODEL {
  const modelName = aAko.children[0]!.string();
  const akoName = aAko.children[1]!.string();
  const sourceModel = aLibrary.FindModel(akoName);

  if (!sourceModel) {
    THROW_IO_ERROR(
      wxFormat(
        _("Could not find parent model '%s' for \"A Kind Of\" model '%s'"),
        akoName,
        modelName,
      ),
    );
  }

  return sourceModel;
}

export class SPICE_MODEL_PARSER {
  constructor(protected readonly m_model: SIM_MODEL_SPICE) {}

  /**
   * The type `aSpiceCode` defines (NONE when it cannot be read), or null on the first pass for
   * one that may refer to other models: those wait until every self-contained model is loaded.
   */
  static ReadType(aLibrary: SIM_LIBRARY, aSpiceCode: string, aFirstPass: boolean): TYPE | null {
    let root: node | null;

    try {
      root = parse(spiceUnitGrammar, aSpiceCode, 'Spice_Code', SELECTOR);
    } catch (e) {
      if (!(e instanceof parse_error)) throw e;
      wxLogTrace(traceSpiceModelParser, () => e.what());
      return TYPE.NONE;
    }

    const unit = root!.children[0];

    switch (unit?.type) {
      case 'dotModelAko':
        return aFirstPass ? null : findParent(aLibrary, unit).GetType();

      case 'dotModelCPL':
        // CPL (Coupled Multiconductor Line) has no native KiCad model type.
        // Treat it as raw SPICE so the code is passed through to ngspice.
        return TYPE.RAWSPICE;

      case 'dotModel': {
        let paramName = '';
        let typeString = '';
        let level = '';
        let version = '';

        for (const sub of unit.children) {
          if (sub.is_type('dotModelType')) {
            typeString = sub.string();

            const type = SPICE_MODEL_PARSER.ReadTypeFromSpiceStrings(typeString);

            if (type !== TYPE.RAWSPICE) return type;
          } else if (sub.is_type('param')) {
            paramName = sub.string();
          } else if (sub.is_type('paramValue')) {
            if (paramName === 'level') level = sub.string();
            else if (paramName === 'version') version = sub.string();
          }
        }

        // Type was not determined from Spice type string alone, so now we take `level` and
        // `version` variables into account too.
        return SPICE_MODEL_PARSER.ReadTypeFromSpiceStrings(typeString, level, version, false);
      }

      case 'dotSubckt':
        return aFirstPass ? null : TYPE.SUBCKT;
    }

    return TYPE.NONE;
  }

  /**
   * The Spice param=value pairs as the model's parameters and values (for many models the
   * correspondence is not exact, so this is overridden).
   */
  ReadModel(aLibrary: SIM_LIBRARY, aSpiceCode: string): void {
    const root = parseOrThrow(spiceUnitGrammar, aSpiceCode, 'Spice_Code', SELECTOR);

    for (const unit of root.children) {
      if (unit.is_type('dotModelAko')) {
        const sourceModel = findParent(aLibrary, unit);

        for (let ii = 0; ii < sourceModel.GetParamCount(); ++ii) {
          this.m_model.SetParamValue(ii, sourceModel.GetParam(ii).value);
        }
      } else if (!unit.is_type('dotModel')) {
        continue;
      }

      let paramName = '';

      for (const sub of unit.children) {
        if (sub.is_type('param')) paramName = sub.string();
        else if (sub.is_type('paramValue')) {
          this.m_model.SetParamFromSpiceCode(paramName, sub.string());
        }
      }
    }

    this.m_model.m_spiceCode = aSpiceCode;
  }

  protected static ReadTypeFromSpiceStrings(
    aTypeString: string,
    aLevel = '',
    aVersion = '',
    aSkipDefaultLevel = true,
  ): TYPE {
    const inputLevel = aLevel.split('.')[0]!;
    const inputType = aTypeString.toUpperCase();
    const vdmos = inputType.startsWith('VDMOS');
    const pchan = vdmos && inputType.includes('PCHAN');

    for (const candidate of TYPES) {
      const info = SpiceInfo(candidate);

      if (info.modelType === '') continue;

      if (vdmos && info.modelType.startsWith('VDMOS')) {
        if (info.modelType.endsWith(pchan ? 'PCHAN' : 'NCHAN')) return candidate;
      } else if (inputType.startsWith(info.modelType)) {
        if (info.version !== aVersion) continue;

        if (info.level === inputLevel) return candidate;

        if (!aSkipDefaultLevel && info.isDefaultLevel && aLevel === '') return candidate;
      }
    }

    // If the type string is not recognized, demote to a raw Spice element. This way the user
    // won't have an error if there is a type KiCad does not recognize.
    return TYPE.RAWSPICE;
  }
}

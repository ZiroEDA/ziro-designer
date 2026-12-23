// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * The factories that name every subclass: `SIM_MODEL::Create`'s overloads (sim_model.cpp),
 * `SIM_MODEL_SPICE::Create` (sim_model_spice.cpp) and `SIM_LIBRARY::Create` (sim_library.cpp).
 *
 * Upstream they are static members of the base classes. An ES module that both defines a base
 * class and imports its subclasses is an import cycle that fails at load, so they are one step
 * apart from the classes here.
 */
import { IO_ERROR } from '@ziroeda/common/exceptions.js';
import { NULL_REPORTER, type Reporter, RPT_SEVERITY_ERROR } from '@ziroeda/common/reporter.js';
import { FIELD_T } from '@ziroeda/common/template_fieldnames.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { GetFieldValue, type SCH_FIELD } from '../sch_field.js';
import type { SCH_PIN } from '../sch_pin.js';
import type { SIM_LIBRARY, SIM_PATH_RESOLVER } from './sim_library.js';
import { SIM_LIBRARY_IBIS } from './sim_library_ibis.js';
import { SIM_LIBRARY_SPICE } from './sim_library_spice.js';
import { SIM_MODEL } from './sim_model.js';
import { SIM_MODEL_BEHAVIORAL } from './sim_model_behavioral.js';
import { SIM_MODEL_IBIS } from './sim_model_ibis.js';
import { SIM_MODEL_IDEAL } from './sim_model_ideal.js';
import { SIM_MODEL_L_MUTUAL } from './sim_model_l_mutual.js';
import { SIM_MODEL_NGSPICE } from './sim_model_ngspice.js';
import { SIM_MODEL_R_POT } from './sim_model_r_pot.js';
import { SIM_MODEL_RAW_SPICE } from './sim_model_raw_spice.js';
import { SIM_MODEL_SOURCE } from './sim_model_source.js';
import { SIM_MODEL_SPICE } from './sim_model_spice.js';
import { SIM_MODEL_SPICE_FALLBACK } from './sim_model_spice_fallback.js';
import { SIM_MODEL_SUBCKT } from './sim_model_subckt.js';
import { SIM_MODEL_SWITCH } from './sim_model_switch.js';
import { SIM_MODEL_TLINE } from './sim_model_tline.js';
import {
  DEVICE_T,
  SIM_PARAMS_FIELD,
  SIM_PINS_FIELD,
  SIM_VALUE_FIELD,
  TYPE,
  TypeInfo,
} from './sim_model_types.js';
import { SIM_MODEL_XSPICE } from './sim_model_xspice.js';
import { SPICE_MODEL_PARSER } from './spice_model_parser.js';

/** `SIM_MODEL::Create( TYPE )`. */
export function CreateModelOfType(aType: TYPE): SIM_MODEL {
  switch (aType) {
    case TYPE.R:
    case TYPE.C:
    case TYPE.L:
      return new SIM_MODEL_IDEAL(aType);

    case TYPE.R_POT:
      return new SIM_MODEL_R_POT();

    case TYPE.K:
      return new SIM_MODEL_L_MUTUAL();

    case TYPE.R_BEHAVIORAL:
    case TYPE.C_BEHAVIORAL:
    case TYPE.L_BEHAVIORAL:
    case TYPE.V_BEHAVIORAL:
    case TYPE.I_BEHAVIORAL:
      return new SIM_MODEL_BEHAVIORAL(aType);

    case TYPE.TLINE_Z0:
    case TYPE.TLINE_RLGC:
      return new SIM_MODEL_TLINE(aType);

    case TYPE.SW_V:
    case TYPE.SW_I:
      return new SIM_MODEL_SWITCH(aType);

    case TYPE.SUBCKT:
      return new SIM_MODEL_SUBCKT();

    case TYPE.XSPICE:
      return new SIM_MODEL_XSPICE(aType);

    case TYPE.RAWSPICE:
      return new SIM_MODEL_RAW_SPICE();
  }

  switch (TypeInfo(aType).deviceType) {
    // The rest of V and I, and the controlled sources
    case DEVICE_T.V:
    case DEVICE_T.I:
    case DEVICE_T.E:
    case DEVICE_T.F:
    case DEVICE_T.G:
    case DEVICE_T.H:
      return new SIM_MODEL_SOURCE(aType);

    case DEVICE_T.KIBIS:
      return new SIM_MODEL_IBIS(aType);

    default:
      return new SIM_MODEL_NGSPICE(aType);
  }
}

/** `SIM_MODEL::Create( aType, aPins, aReporter )`. */
export function CreateDefaultModel(aType: TYPE, aPins: readonly SCH_PIN[]): SIM_MODEL {
  const model = CreateModelOfType(aType);

  model.ReadDataFields(null, false, 0, aPins);
  return model;
}

/** A model of `aType`, or the special class its base model is one of, on top of that base. */
function derive(aBaseModel: SIM_MODEL, aType: TYPE): SIM_MODEL {
  const model =
    aBaseModel instanceof SIM_MODEL_SPICE_FALLBACK
      ? new SIM_MODEL_SPICE_FALLBACK(aType)
      : aBaseModel instanceof SIM_MODEL_RAW_SPICE
        ? new SIM_MODEL_RAW_SPICE()
        : CreateModelOfType(aType);

  model.SetBaseModel(aBaseModel);
  return model;
}

function reportReadError(
  aFields: readonly SCH_FIELD[],
  aError: unknown,
  aReporter: Reporter,
): void {
  if (!(aError instanceof IO_ERROR)) throw aError;

  aReporter.Report(
    wxFormat(
      _("Error reading simulation model from symbol '%s':\n%s"),
      GetFieldValue(aFields, FIELD_T.REFERENCE),
      aError.Problem(),
    ),
    RPT_SEVERITY_ERROR,
  );
}

/**
 * `SIM_MODEL::Create( aBaseModel, aPins[, aFields, aResolve, aDepth], aReporter )`. No base model
 * means the model wasn't found in the library, so that is a fallback.
 */
export function CreateModelFromBase(
  aBaseModel: SIM_MODEL | null,
  aPins: readonly SCH_PIN[],
  aFields: readonly SCH_FIELD[] | null,
  aResolve: boolean,
  aDepth: number,
  aReporter: Reporter,
): SIM_MODEL {
  let model: SIM_MODEL;

  if (aBaseModel) {
    let type = aBaseModel.GetType();

    // The symbol says which of the IBIS types it is; the other models are of their base's type.
    if (aFields && aBaseModel instanceof SIM_MODEL_IBIS) {
      const override = SIM_MODEL.ReadTypeFromFields(aFields, aResolve, aDepth, new NULL_REPORTER());

      if (override !== TYPE.NONE) type = override;
    }

    model = derive(aBaseModel, type);
  } else {
    model = new SIM_MODEL_SPICE_FALLBACK(
      aFields ? SIM_MODEL.ReadTypeFromFields(aFields, aResolve, aDepth, aReporter) : TYPE.NONE,
    );
  }

  try {
    model.ReadDataFields(aFields, aResolve, aDepth, aPins);
  } catch (e) {
    reportReadError(aFields ?? [], e, aReporter);
  }

  return model;
}

/** `SIM_MODEL::Create( aFields, aResolve, aDepth, aPins, aReporter )`. */
export function CreateModelFromFields(
  aFields: readonly SCH_FIELD[],
  aResolve: boolean,
  aDepth: number,
  aPins: readonly SCH_PIN[],
  aReporter: Reporter,
): SIM_MODEL {
  const type = SIM_MODEL.ReadTypeFromFields(aFields, aResolve, aDepth, aReporter);
  const model = CreateModelOfType(type);

  try {
    model.ReadDataFields(aFields, aResolve, aDepth, aPins);
    return model;
  } catch (e) {
    if (!(e instanceof IO_ERROR)) throw e;

    if (!aResolve) {
      aReporter.Report(e.What(), RPT_SEVERITY_ERROR);
      return model;
    }
  }

  // Just because we can't parse it doesn't mean that a SPICE interpreter can't.  Fall
  // back to a raw spice code model.
  const raw = new SIM_MODEL_RAW_SPICE(
    GetFieldValue(aFields, SIM_PARAMS_FIELD, aResolve, aDepth) ||
      GetFieldValue(aFields, SIM_VALUE_FIELD, aResolve, aDepth),
  );

  try {
    raw.createPins(aPins);
    raw.Serializer().ParsePins(GetFieldValue(aFields, SIM_PINS_FIELD, aResolve, aDepth));
  } catch (e) {
    // We own the pin syntax, so if we can't parse it then there's an error.
    reportReadError(aFields, e, aReporter);
  }

  return raw;
}

/** `SIM_MODEL_SPICE::Create`: null when the code has to wait for the second pass. */
export function CreateSpiceModel(
  aLibrary: SIM_LIBRARY,
  aSpiceCode: string,
  aFirstPass: boolean,
): SIM_MODEL_SPICE | null {
  const type = SPICE_MODEL_PARSER.ReadType(aLibrary, aSpiceCode, aFirstPass);

  if (type === null) return null;

  const model = CreateModelOfType(type);

  if (model instanceof SIM_MODEL_SPICE) {
    try {
      model.m_spiceModelParser.ReadModel(aLibrary, aSpiceCode);
      return model;
    } catch (e) {
      if (!(e instanceof IO_ERROR)) throw e;
    }
  }

  // Fall back to raw spice code
  return new SIM_MODEL_SPICE_FALLBACK(type, aSpiceCode);
}

/** `SIM_LIBRARY::Create`. */
export function CreateLibrary(
  aFilePath: string,
  aReporter: Reporter,
  aResolver: SIM_PATH_RESOLVER,
): SIM_LIBRARY {
  const library = aFilePath.endsWith('ibs')
    ? new SIM_LIBRARY_IBIS(aResolver)
    : new SIM_LIBRARY_SPICE(aResolver);

  library.ReadFile(aFilePath, aReporter);
  return library;
}

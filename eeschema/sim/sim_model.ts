// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_model.{h,cpp}`: `SIM_MODEL`, a symbol's simulation model - its pins, its
 * parameters, the SPICE it writes and the symbol fields it is stored in.
 *
 * The static `Create` overloads name every subclass, and the subclasses extend this one, so they
 * live in `sim_model_create.ts`; the device and type tables are in `sim_model_types.ts`.
 * `MigrateSimModel` (legacy `Spice_*` fields) is not ported yet.
 */
import { THROW_IO_ERROR } from '@ziroeda/common/exceptions.js';
import { type Reporter, RPT_SEVERITY_ERROR } from '@ziroeda/common/reporter.js';
import { FIELD_T } from '@ziroeda/common/template_fieldnames.js';
import { stdSort } from '@ziroeda/clipper2/clipper.core.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';
import { GetFieldValue, type SCH_FIELD, SetFieldValue } from '../sch_field.js';
import type { SCH_PIN } from '../sch_pin.js';
import type { SCH_SHEET_PATH } from '../sch_sheet_path.js';
import { SIM_MODEL_SERIALIZER } from './sim_model_serializer.js';
import {
  CATEGORY,
  DeviceInfo,
  DIR,
  SIM_DEVICE_FIELD,
  SIM_DEVICE_SUBTYPE_FIELD,
  SIM_LEGACY_ENABLE_FIELD_V7,
  SIM_LIBRARY_FIELD,
  SIM_NAME_FIELD,
  SIM_PARAMS_FIELD,
  SIM_PINS_FIELD,
  SIM_VALUE_FIELD,
  SpiceInfo,
  TYPE,
  TypeInfo,
  TYPES,
  type DEVICE_INFO,
  type DEVICE_T,
  type SPICE_INFO,
  type TYPE_INFO,
} from './sim_model_types.js';
import { isPlainNumber, NOTATION, SIM_VALUE, SIM_VALUE_TYPE } from './sim_value.js';
import { SPICE_GENERATOR, type SPICE_ITEM } from './spice_generator.js';

/** `SIM_LIBRARY_IBIS::DIFF_FIELD`, here so that reading it does not need the IBIS library. */
export const IBIS_DIFF_FIELD = 'Sim.Ibis.Diff';

/** boost::iequals. */
export const iequals = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** C's `(int) strtol( s, nullptr, 10 )`: 0 when there is no number. */
export function strtol(aText: string): number {
  return Number.parseInt(/^\s*[+-]?\d+/.exec(aText)?.[0] ?? '0', 10);
}

export interface SIM_MODEL_PIN {
  readonly modelPinName: string;
  symbolPinNumber: string;
}

/** `SIM_MODEL_PIN::NOT_CONNECTED`. */
export const NOT_CONNECTED = -1;

/** `SIM_MODEL::PARAM::INFO`. */
export class PARAM_INFO {
  name = '';
  id = 0;
  dir = DIR.DIR_INOUT;
  type = SIM_VALUE_TYPE.TYPE_FLOAT;
  unit = '';
  category = CATEGORY.PRINCIPAL;
  defaultValue = '';
  description = '';
  isSpiceInstanceParam = false;
  isInstanceParam = false;
  spiceModelName = '';
  spiceInstanceName = '';
  enumValues: readonly string[] = [];

  constructor(aInfo: Partial<Omit<PARAM_INFO, 'Matches'>> = {}) {
    Object.assign(this, aInfo);
  }

  Matches(aName: string): boolean {
    return iequals(this.name, aName);
  }
}

/** `SIM_MODEL::PARAM`: a value beside the shared description of what it is. */
export class PARAM {
  value = '';

  constructor(readonly info: PARAM_INFO) {}

  Matches(aName: string): boolean {
    return this.info.Matches(aName);
  }
}

/** What `InferSimModel` hands back through its four out-parameters. */
export interface INFERRED_MODEL {
  inferred: boolean;
  deviceType: string;
  modelType: string;
  modelParams: string;
  pinMap: string;
}

/** What `InferSimModel` reads of the symbol: an SCH_SYMBOL's pins, or a LIB_SYMBOL's graphical ones. */
export interface INFER_SYMBOL {
  prefix: string;
  pins: readonly { GetNumber(): string }[];
}

export class SIM_MODEL {
  protected m_params: PARAM[] = [];
  protected m_modelPins: SIM_MODEL_PIN[] = [];
  protected m_baseModel: SIM_MODEL | null = null;
  protected readonly m_serializer: SIM_MODEL_SERIALIZER;

  private readonly m_spiceGenerator: SPICE_GENERATOR;
  private readonly m_type: TYPE;
  private m_isEnabled = true;
  private m_isStoredInValue = false;

  constructor(
    aType: TYPE,
    aSpiceGenerator: new (aModel: SIM_MODEL) => SPICE_GENERATOR = SPICE_GENERATOR,
  ) {
    this.m_type = aType;
    this.m_spiceGenerator = new aSpiceGenerator(this);
    this.m_serializer = new SIM_MODEL_SERIALIZER(this);
  }

  /**
   * The type the Device and Type fields name. Its message names the symbol only when the fields
   * hold a REFERENCE, and SIM_LIB_MGR copies every field it passes as a USER one.
   */
  static ReadTypeFromFields(
    aFields: readonly SCH_FIELD[],
    aResolve: boolean,
    aDepth: number,
    aReporter: Reporter,
  ): TYPE {
    const device = GetFieldValue(aFields, SIM_DEVICE_FIELD, aResolve, aDepth);
    const subtype = GetFieldValue(aFields, SIM_DEVICE_SUBTYPE_FIELD, aResolve, aDepth);

    if (device !== '') {
      for (const type of TYPES) {
        const info = TypeInfo(type);

        if (subtype === info.fieldValue && device === DeviceInfo(info.deviceType).fieldValue) {
          return type;
        }
      }
    }

    if (subtype === '') return TYPE.NONE;

    const reference = GetFieldValue(aFields, FIELD_T.REFERENCE);

    aReporter.Report(
      reference !== ''
        ? wxFormat(_("No simulation model definition found for symbol '%s'."), reference)
        : _('No simulation model definition found.'),
      RPT_SEVERITY_ERROR,
    );

    return TYPE.NONE;
  }

  SpiceGenerator(): SPICE_GENERATOR {
    return this.m_spiceGenerator;
  }

  Serializer(): SIM_MODEL_SERIALIZER {
    return this.m_serializer;
  }

  /** Null fields read as if every one were empty. */
  ReadDataFields(
    aFields: readonly SCH_FIELD[] | null,
    aResolve: boolean,
    aDepth: number,
    aPins: readonly SCH_PIN[],
  ): void {
    const value = (aName: string) => GetFieldValue(aFields, aName, aResolve, aDepth);

    this.SwitchSingleEndedDiff(value(IBIS_DIFF_FIELD) === '1');
    this.m_serializer.ParseEnable(value(SIM_LEGACY_ENABLE_FIELD_V7));

    this.createPins(aPins);
    this.m_serializer.ParsePins(value(SIM_PINS_FIELD));

    if (!this.m_serializer.ParseParams(value(SIM_PARAMS_FIELD))) {
      this.m_serializer.ParseValue(value(SIM_VALUE_FIELD));
    }
  }

  WriteFields(
    aFields: SCH_FIELD[],
    aSheetPath: SCH_SHEET_PATH | null = null,
    aVariantName = '',
  ): void {
    // Remove duplicate fields: they are at the end of list. The search stops one short of the
    // checked item's neighbour, as upstream's does.
    for (let ii = aFields.length - 1; ii > 0; ii--) {
      const name = aFields[ii]!.GetName();
      const found = aFields.findIndex((f) => f.GetName() === name);

      if (found < ii - 1) aFields.splice(ii, 1);
    }

    const set = (aName: string, aValue: string) =>
      SetFieldValue(aFields, aName, aValue, false, aSheetPath, aVariantName);

    set(SIM_DEVICE_FIELD, this.m_serializer.GenerateDevice());
    set(SIM_DEVICE_SUBTYPE_FIELD, this.m_serializer.GenerateDeviceSubtype());
    set(SIM_LEGACY_ENABLE_FIELD_V7, this.m_serializer.GenerateEnable());
    set(SIM_PINS_FIELD, this.m_serializer.GeneratePins());
    set(SIM_PARAMS_FIELD, this.m_serializer.GenerateParams());

    if (this.IsStoredInValue()) set(SIM_VALUE_FIELD, this.m_serializer.GenerateValue());
  }

  GetSpiceInfo(): SPICE_INFO {
    return SpiceInfo(this.m_type);
  }

  AddPin(aPin: SIM_MODEL_PIN): void {
    this.m_modelPins.push(aPin);
  }

  ClearPins(): void {
    this.m_modelPins = [];
  }

  FindModelPinIndex(aSymbolPinNumber: string): number {
    // NOT_CONNECTED is findIndex's own "none"
    return this.m_modelPins.findIndex((pin) => pin.symbolPinNumber === aSymbolPinNumber);
  }

  AddParam(aInfo: PARAM_INFO): void {
    const param = new PARAM(aInfo);

    // Enums are initialized with their default values.
    if (aInfo.enumValues.length >= 1) param.value = aInfo.defaultValue;

    this.m_params.push(param);
  }

  GetDeviceInfo(): DEVICE_INFO {
    return DeviceInfo(this.GetDeviceType());
  }

  GetTypeInfo(): TYPE_INFO {
    return TypeInfo(this.m_type);
  }

  GetDeviceType(): DEVICE_T {
    return this.GetTypeInfo().deviceType;
  }

  GetType(): TYPE {
    return this.m_type;
  }

  GetBaseModel(): SIM_MODEL | null {
    return this.m_baseModel;
  }

  SetBaseModel(aBaseModel: SIM_MODEL): void {
    this.m_baseModel = aBaseModel;
  }

  GetPinNames(): readonly string[] {
    return [];
  }

  GetPinCount(): number {
    return this.m_modelPins.length;
  }

  GetPin(aIndex: number): SIM_MODEL_PIN {
    return this.m_modelPins[aIndex]!;
  }

  GetPins(): readonly SIM_MODEL_PIN[] {
    return this.m_modelPins;
  }

  /** By model pin index, or by model pin name. */
  AssignSymbolPinNumberToModelPin(aModelPin: number | string, aSymbolPinNumber: string): void {
    if (typeof aModelPin === 'number') {
      const pin = this.m_modelPins[aModelPin];

      if (pin) pin.symbolPinNumber = aSymbolPinNumber;

      return;
    }

    let pin = this.m_modelPins.find((p) => p.modelPinName === aModelPin);

    // If aPinName wasn't in fact a name, see if it's a raw (1-based) index.  This is required
    // for legacy files which didn't use pin names.
    pin ??= this.m_modelPins[strtol(aModelPin) - 1];

    if (!pin) THROW_IO_ERROR(wxFormat(_("Unknown simulation model pin '%s'"), aModelPin));

    pin.symbolPinNumber = aSymbolPinNumber;
  }

  GetParamCount(): number {
    return this.m_params.length;
  }

  /** The base model's parameter unless it's overridden. */
  GetParam(aParamIndex: number): PARAM {
    const param = this.m_params[aParamIndex]!;

    return this.m_baseModel && param.value === '' ? this.m_baseModel.GetParam(aParamIndex) : param;
  }

  GetTunerParam(): PARAM | null {
    return null;
  }

  FindParam(aParamName: string): PARAM | null {
    const idx = this.doFindParam(aParamName);

    return idx >= 0 ? this.GetParam(idx) : null;
  }

  /** The actual parameter. */
  GetParamOverride(aParamIndex: number): PARAM {
    return this.m_params[aParamIndex]!;
  }

  /** Always the base parameter if it exists. */
  GetBaseParam(aParamIndex: number): PARAM {
    return this.m_baseModel?.GetParam(aParamIndex) ?? this.m_params[aParamIndex]!;
  }

  SetParamValue(aParam: number | string, aValue: string, aNotation: NOTATION = NOTATION.SI): void {
    let idx = aParam;

    if (typeof idx === 'string') {
      idx = this.doFindParam(idx);

      if (idx < 0) THROW_IO_ERROR(wxFormat("Unknown simulation model parameter '%s'", aParam));
    }

    // Notation conversion is very slow.  Avoid if possible.
    const convert = aValue.includes(',') || (aNotation !== NOTATION.SI && !isPlainNumber(aValue));

    this.doSetParamValue(
      idx,
      convert ? SIM_VALUE.ConvertNotation(aValue, aNotation, NOTATION.SI) : aValue,
    );
  }

  /** Can modifying a model parameter also modify other parameters? */
  HasAutofill(): boolean {
    return false;
  }

  HasPrimaryValue(): boolean {
    return false;
  }

  SetIsEnabled(aIsEnabled: boolean): void {
    this.m_isEnabled = aIsEnabled;
  }

  IsEnabled(): boolean {
    return this.m_isEnabled;
  }

  SetIsStoredInValue(aIsStoredInValue: boolean): void {
    if (this.HasPrimaryValue()) this.m_isStoredInValue = aIsStoredInValue;
  }

  IsStoredInValue(): boolean {
    return this.m_isStoredInValue;
  }

  SwitchSingleEndedDiff(_aDiff: boolean): void {}

  /**
   * Default pin sequence: model pins are the same as symbol pins. Excess model pins are set as
   * Not Connected, and an optional one ("<name>") is left out.
   */
  createPins(aSymbolPins: readonly SCH_PIN[]): void {
    this.GetPinNames().forEach((name, ii) => {
      const symbolPin = aSymbolPins[ii];

      if (symbolPin) this.AddPin({ modelPinName: name, symbolPinNumber: symbolPin.GetNumber() });
      else if (!/^<.*>$/.test(name)) this.AddPin({ modelPinName: name, symbolPinNumber: '' });
    });
  }

  protected doFindParam(aParamName: string): number {
    for (let ii = 0; ii < this.GetParamCount(); ++ii) {
      if (this.GetParam(ii).Matches(aParamName)) return ii;
    }

    return -1;
  }

  protected doSetParamValue(aParamIndex: number, aValue: string): void {
    this.m_params[aParamIndex]!.value = aValue;
  }

  requiresSpiceModelLine(aItem: SPICE_ITEM): boolean {
    // SUBCKTs are a single level; there's never a baseModel.
    if (this.m_type === TYPE.SUBCKT) return false;

    // Model must be written if there's no base model or the base model is an internal model
    if (!this.m_baseModel || aItem.baseModelName === '') return true;

    const baseParams = this.m_baseModel.m_params;

    return this.m_params.some((param, ii) => {
      // Instance parameters are written in item lines; empty ones are the default value
      if (param.info.isSpiceInstanceParam || param.value === '') return false;

      const baseValue = baseParams[ii]!.value;

      // The normalized compare is mostly for early 7.0 files, which wrote all parameters to the
      // Sim.Params field in normalized format
      return (
        param.value !== baseValue &&
        param.value !== SIM_VALUE.Normalize(SIM_VALUE.ToDouble(baseValue))
      );
    });
  }

  /**
   * An R, L, C, V or I model from the reference prefix and the Value of a two-pin symbol that
   * does not say.
   *
   * SPICE notation is case-insensitive and always uses "." for decimals; the Sim.* fields use SI
   * notation with a fixed decimal separator. A Value was typed by a person, so a ',' or '.' before
   * exactly three digits may be a thousands separator; {@link convertSeparators} works out which.
   */
  static InferSimModel(
    aSymbol: INFER_SYMBOL,
    aFields: readonly SCH_FIELD[],
    aResolve: boolean,
    aDepth: number,
    aNotation: NOTATION,
  ): INFERRED_MODEL {
    const field = (aName: string) => GetFieldValue(aFields, aName, aResolve, aDepth);
    const { prefix } = aSymbol;
    const library = field(SIM_LIBRARY_FIELD);
    const modelName = field(SIM_NAME_FIELD);
    let value = field(SIM_VALUE_FIELD);

    // Sorted by a plain string compare (not the natural one CreateModel uses)
    const pins = [...aSymbol.pins];
    stdSort(pins, (a, b) => a.GetNumber() < b.GetNumber());

    const result: INFERRED_MODEL = {
      inferred: false,
      deviceType: field(SIM_DEVICE_FIELD),
      modelType: field(SIM_DEVICE_SUBTYPE_FIELD),
      modelParams: field(SIM_PARAMS_FIELD),
      pinMap: field(SIM_PINS_FIELD),
    };

    if (pins.length !== 2) return result;

    const { deviceType, modelType } = result;
    const unspecified = deviceType === '' && modelType === '' && value !== '';
    const finish = (): INFERRED_MODEL => {
      if (result.deviceType === '') result.deviceType = prefix.slice(0, 1);

      if (result.pinMap === '')
        result.pinMap = `${pins[0]!.GetNumber()}=+ ${pins[1]!.GetNumber()}=-`;

      result.inferred = true;
      return result;
    };

    if (
      (/^[RLC]$/.test(deviceType) && modelType === '') ||
      (library === '' && modelName === '' && unspecified && /^[RLC]/.test(prefix))
    ) {
      if (result.modelParams === '') {
        const param = prefix.slice(0, 1).toLowerCase();
        const ideal = IDEAL_VALUE.exec(value);

        if (ideal) {
          const text = matchedValue(ideal, aNotation);

          if (text === null) return result;

          result.modelParams = `${param}="${text}"`;
        } else {
          // Behavioral
          result.modelType = '=';
          result.modelParams = `${param}="${value}"`;
        }
      }

      return finish();
    }

    if (
      (/^[VI]$/.test(deviceType) && (modelType === '' || modelType === 'DC')) ||
      (unspecified && /^[VI]/.test(prefix))
    ) {
      if (value !== '') {
        let param = 'dc';

        if (value.startsWith('DC ')) {
          value = value.slice(3);
        } else if (value.startsWith('AC ')) {
          value = value.slice(3);
          param = 'ac';
        }

        const source = SOURCE_VALUE.exec(value);
        const text = source ? matchedValue(source, aNotation) : value;

        if (text === null) return result;

        result.modelParams = `${param}="${text}" ${result.modelParams}`;
      }

      if (result.modelType === '') result.modelType = 'DC';

      return finish();
    }

    return result;
  }
}

/** A number with an optional prefix and unit, and what follows a unit used as the separator (4k7). */
const IDEAL_VALUE =
  /^([0-9,. ]+)([fFpPnNuUmMkKgGtTμµ𝛍𝜇𝝁 ]|M(e|E)(g|G))?([fFhHΩΩ𝛀𝛺𝝮rR]|ohm)?([-1-9 ]*)([fFhHΩΩ𝛀𝛺𝝮rR]|ohm)?$/u;
const SOURCE_VALUE =
  /^([0-9,. ]+)([fFpPnNuUmMkKgGtTμµ𝛍𝜇𝝁 ]|M(e|E)(g|G))?([vVaA])?([-1-9 ]*)([vVaA])?$/u;

/** The text either pattern's groups make: "4k7" is 4.7k. Null when the separators make no sense. */
function matchedValue(aMatch: RegExpExecArray, aNotation: NOTATION): string | null {
  const mantissa = convertSeparators(aMatch[1]!);

  if (mantissa === null) return null;

  const exponent = convertNotation(aMatch[2] ?? '', aNotation);
  const fraction = aMatch[6] ?? '';

  return mantissa.includes('.') || fraction === ''
    ? `${mantissa}${exponent}`
    : `${mantissa}.${fraction}${exponent}`;
}

function convertNotation(aUnits: string, aNotation: NOTATION): string {
  // The grammar only handles ASCII. These two look the same, but are U+00B5 and U+03BC
  if (aUnits === '\u00b5' || aUnits === '\u03bc') return 'u';

  if (aNotation === NOTATION.SPICE) return aUnits === 'M' ? 'Meg' : aUnits;

  return iequals(aUnits, 'meg') ? 'M' : aUnits;
}

/** `convertSeparators`: thousands separators out, the decimal one as '.'; null when ill-formed. */
function convertSeparators(aMantissa: string): string | null {
  const mantissa = aMantissa.replaceAll(' ', '');
  const other = (c: string) => (c === '.' ? ',' : '.');
  let ambiguous = '';
  let thousands = '';
  let thousandsFound = false;
  let decimal = '';
  let decimalFound = false;
  let digits = 0;

  for (let ii = mantissa.length - 1; ii >= 0; --ii) {
    const c = mantissa[ii]!;

    if (c >= '0' && c <= '9') {
      digits += 1;
      continue;
    }

    if (decimal !== '') {
      // We've previously found a non-ambiguous separator...
      if (c === decimal) {
        // decimal before thousands, or more than one decimal
        if (thousandsFound || decimalFound) return null;
        decimalFound = true;
      } else {
        // thousands not followed by 3 digits
        if (digits !== 3) return null;
        thousandsFound = true;
      }
    } else if (ambiguous !== '') {
      // We've previously found a separator, but we don't know for sure which...
      if (c === ambiguous) {
        // They both must be thousands separators
        thousands = ambiguous;
        decimal = other(c);
      } else {
        // The first must have been a decimal, and this must be a thousands.
        decimal = ambiguous;
        decimalFound = true;
        thousands = c;
      }
      thousandsFound = true;
    } else if ((ii === 1 && mantissa[0] === '0') || digits !== 3) {
      // This is the first separator. If it's preceeded by a '0' (only), or if it's followed by
      // some number of digits not equal to 3, then it -must- be a decimal separator.
      decimal = c;
      decimalFound = true;
      thousands = other(c);
    } else {
      // In all other cases we don't really know what it is yet.
      ambiguous = c;
    }

    digits = 0;
  }

  // If we found nothing difinitive then we have to assume SPICE-native syntax
  if (decimal === '') {
    decimal = '.';
    thousands = ',';
  }

  return mantissa.replaceAll(thousands, '').replaceAll(decimal, '.');
}

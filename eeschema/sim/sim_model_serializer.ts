// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_model_serializer.{h,cpp}`: `SIM_MODEL_SERIALIZER`, a model as the text of its
 * symbol's `Sim.*` and Value fields, and `SIM_MODEL_SERIALIZER_GRAMMAR`.
 */
import { THROW_IO_ERROR } from '@ziroeda/common/exceptions.js';
import { strNumCmp } from '@ziroeda/common/string_utils.js';
import { stdSort } from '@ziroeda/clipper2/clipper.core.js';
import {
  alnum,
  any,
  eof,
  identifier,
  if_must,
  istring,
  list,
  must,
  not_at,
  not_one,
  one,
  opt,
  parse,
  parse_error,
  plus,
  rule,
  seq,
  sor,
  space,
  star,
  type node,
  type RULE,
} from '@ziroeda/pegtl';
import type { SIM_MODEL } from './sim_model.js';
import { CATEGORY } from './sim_model_types.js';
import { NOTATION, SIM_VALUE_TYPE, number } from './sim_value.js';
import type { PARAM } from './sim_model.js';

// SIM_MODEL_SERIALIZER_GRAMMAR

const sep = plus(space);

const pinSymbolPinNumber = rule('pinSymbolPinNumber', plus(not_at(sep), not_one('=')));
const pinName = rule('pinName', plus(not_at(sep), any));
const pinAssignment = rule('pinAssignment', seq(pinSymbolPinNumber, one('='), pinName));
const pinSequence = list(pinAssignment, sep);
const pinSequenceGrammar = seq(
  opt(sep),
  opt(pinSequence),
  opt(sep),
  must(eof, 'expected end of string'),
);

const param = rule('param', identifier);

const unquotedString = rule('unquotedString', plus(not_at(sep), any));
// Allow \" and \\ inside quoted values so nested quotes (e.g. model="… infile=\"file\"") work.
const escapedChar = seq(one('\\'), one('"', '\\'));
const quotedStringContent = rule('quotedStringContent', star(sor(escapedChar, not_one('"'))));
const quotedString = seq(one('"'), quotedStringContent, one('"'));

const flagParam = rule(
  'flagParam',
  sor(
    seq(istring('off'), not_at(alnum)), // VDMOS
    seq(istring('thermal'), not_at(alnum)), // VDMOS
    seq(istring('xpart'), not_at(alnum)), // BSIM1
  ),
);

const fieldParamValuePair = sor(
  flagParam,
  if_must(
    param,
    opt(sep),
    must(one('='), "expected '='"),
    opt(sep),
    must(sor(quotedString, unquotedString), 'expected quoted or unquoted string'),
  ),
);
const fieldParamValuePairsGrammar = seq(
  opt(sep),
  opt(list(fieldParamValuePair, sep)),
  opt(sep),
  must(eof, 'expected end of string'),
);

const fieldInferValueGrammar = seq(
  opt(sep),
  must(
    sor(
      one('R', 'C', 'L', 'V', 'I'),
      rule('number', number(SIM_VALUE_TYPE.TYPE_FLOAT, NOTATION.SI)),
    ),
    "expected 'R', 'C', 'L', 'V', 'I' or a number",
  ),
  opt(sep),
  must(eof, 'expected end of string'),
);

const PARAM_SELECTOR = new Set(['param', 'flagParam', 'quotedStringContent', 'unquotedString']);
const PIN_SELECTOR = new Set(['pinAssignment', 'pinSymbolPinNumber', 'pinName']);
const VALUE_SELECTOR = new Set(['number']);

/** The parse, a grammar's `parse_error` thrown on as the IO_ERROR upstream makes of it. */
export function parseOrThrow(
  aGrammar: RULE,
  aText: string,
  aSource: string,
  aSelector: ReadonlySet<string>,
): node {
  try {
    return parse(aGrammar, aText, aSource, aSelector)!;
  } catch (e) {
    if (e instanceof parse_error) THROW_IO_ERROR(e.what());
    throw e;
  }
}

export class SIM_MODEL_SERIALIZER {
  constructor(private readonly m_model: SIM_MODEL) {}

  GenerateDevice(): string {
    return this.m_model.GetDeviceInfo().fieldValue;
  }

  GenerateDeviceSubtype(): string {
    return this.m_model.GetTypeInfo().fieldValue;
  }

  GenerateValue(): string {
    return this.m_model.GetParamOverride(0).value || this.m_model.GetDeviceInfo().fieldValue;
  }

  GenerateParams(): string {
    const pairs: string[] = [];
    const model = this.m_model;

    for (let i = 0; i < model.GetParamCount(); ++i) {
      if (i === 0 && model.IsStoredInValue()) continue;

      const p = model.GetParamOverride(i);

      if (p.value === '' && !(i === 0 && model.HasPrimaryValue() && !model.IsStoredInValue())) {
        continue;
      }

      const baseModel = model.GetBaseModel();

      if (baseModel && baseModel.GetParam(i).value === p.value) continue;

      // If the parameter is an enum and the value is default, don't write anything.
      if (p.info.enumValues.length >= 1 && p.value === p.info.defaultValue) continue;

      const pair = this.generateParamValuePair(p);

      if (pair !== '') pairs.push(pair); // Prevent adding empty spaces.
    }

    return pairs.join(' ');
  }

  GeneratePins(): string {
    // m_model.GetPins() returns pins in the order they appear in the model, but the keys in the
    // key=value pairs we create here are symbol pin numbers, so we sort the pins so that they are
    // ordered by the latter instead.
    const pins = [...this.m_model.GetPins()];

    stdSort(pins, (lhs, rhs) => strNumCmp(lhs.symbolPinNumber, rhs.symbolPinNumber, true) < 0);

    return pins
      .filter((pin) => pin.symbolPinNumber !== '')
      .map((pin) => `${pin.symbolPinNumber}=${pin.modelPinName}`)
      .join(' ');
  }

  GenerateEnable(): string {
    return this.m_model.IsEnabled() ? '' : '0';
  }

  ParseValue(aValue: string): void {
    const root = parseOrThrow(fieldInferValueGrammar, aValue, 'Value field', VALUE_SELECTOR);

    for (const n of root.children) {
      if (n.string() !== '') this.m_model.SetParamValue(0, n.string());
    }

    this.m_model.SetIsStoredInValue(true);
  }

  /** False when the model has a primary value and the text did not give it. */
  ParseParams(aParams: string): boolean {
    const root = parseOrThrow(
      fieldParamValuePairsGrammar,
      aParams,
      'Sim.Params field',
      PARAM_SELECTOR,
    );
    const model = this.m_model;
    let paramName = '';
    let isPrimaryValueSet = false;

    for (const n of root.children) {
      if (n.is_type('param')) {
        paramName = n.string();
      } else if (n.is_type('flagParam')) {
        model.SetParamValue(n.string(), '1', NOTATION.SI);
      } else {
        const text = n.string();

        model.SetParamValue(
          paramName,
          n.is_type('quotedStringContent') ? text.replace(/\\(["\\])/g, '$1') : text,
          NOTATION.SI,
        );

        if (model.GetParam(0).info.Matches(paramName)) isPrimaryValueSet = true;
      }
    }

    return !model.HasPrimaryValue() || model.HasAutofill() || isPrimaryValueSet;
  }

  ParsePins(aPins: string): void {
    if (aPins === '') return;

    const root = parseOrThrow(pinSequenceGrammar, aPins, 'Sim.Pins field', PIN_SELECTOR);

    for (const n of root.children) {
      this.m_model.AssignSymbolPinNumberToModelPin(
        n.children[1]!.string(),
        n.children[0]!.string(),
      );
    }
  }

  ParseEnable(aEnable: string): void {
    if (/^[nf0]/i.test(aEnable)) this.m_model.SetIsEnabled(false);
  }

  protected generateParamValuePair(aParam: PARAM): string {
    let name = aParam.info.name;

    // Because of collisions with instance parameters, we append some model parameters with "_".
    if (name.endsWith('_')) name = name.slice(0, -1);

    let value = aParam.value;

    if (aParam.info.category === CATEGORY.FLAGS) return value === '1' ? name : '';

    if (value === '' || /[ "\\]/.test(value)) value = `"${value.replace(/[\\"]/g, '\\$&')}"`;

    return `${name}=${value}`;
  }
}

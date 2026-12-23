// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/sim_value.{h,cpp}`: `SIM_VALUE` and its grammar, numbers in SI notation (`1M` is
 * mega) and SPICE notation (`1Meg` is, `1M` is milli).
 */
import { formatG } from '@ziroeda/common/plotters/fmt.js';
import {
  alpha,
  digit,
  eof,
  istring,
  must,
  one,
  opt,
  parse,
  parse_error,
  plus,
  rule,
  seq,
  sor,
  star,
  type node,
  type RULE,
} from '@ziroeda/pegtl';

export enum NOTATION {
  SI,
  SPICE,
}

export enum SIM_VALUE_TYPE {
  TYPE_BOOL,
  TYPE_INT,
  TYPE_FLOAT,
  TYPE_COMPLEX,
  TYPE_STRING,
  TYPE_BOOL_VECTOR,
  TYPE_INT_VECTOR,
  TYPE_FLOAT_VECTOR,
  TYPE_COMPLEX_VECTOR,
}

type NUMBER_TYPE = SIM_VALUE_TYPE.TYPE_INT | SIM_VALUE_TYPE.TYPE_FLOAT;

// SIM_VALUE_GRAMMAR

const digits = plus(digit);
const sign = one('+', '-');
const intPart = rule('intPart', seq(opt(sign), digits));
const fracPart = rule('fracPart', digits);

const significandFloat = rule(
  'significand',
  sor(
    seq(intPart, one('.'), fracPart),
    seq(intPart, one('.')),
    intPart,
    seq(one('.'), fracPart),
    one('.'),
    one('-'),
  ),
);
const significandInt = rule('significand', intPart);

const exponent = rule('exponent', seq(opt(sign), opt(digits)));
const exponentWithPrefix = seq(one('e', 'E'), exponent);

const UNIT_PREFIXES: Record<NUMBER_TYPE, Record<NOTATION, RULE>> = {
  [SIM_VALUE_TYPE.TYPE_INT]: {
    [NOTATION.SI]: one('k', 'K', 'M', 'G', 'T', 'P', 'E'),
    [NOTATION.SPICE]: sor(istring('k'), istring('Meg'), istring('G'), istring('T')),
  },
  [SIM_VALUE_TYPE.TYPE_FLOAT]: {
    [NOTATION.SI]: one('a', 'f', 'p', 'n', 'u', 'm', 'k', 'K', 'M', 'G', 'T', 'P', 'E'),
    [NOTATION.SPICE]: sor(
      istring('f'),
      istring('p'),
      istring('n'),
      istring('u'),
      istring('Meg'), // "Meg" must be before "m".
      istring('m'),
      istring('k'),
      istring('G'),
      istring('T'),
    ),
  },
};

/** `number< ValueType, Notation >`: every part optional, so it matches the empty string too. */
export function number(aType: NUMBER_TYPE, aNotation: NOTATION): RULE {
  return seq(
    opt(aType === SIM_VALUE_TYPE.TYPE_INT ? significandInt : significandFloat),
    opt(exponentWithPrefix),
    opt(rule('unitPrefix', UNIT_PREFIXES[aType][aNotation])),
    // garbageSuffix: SPICE ignores letters after the prefix ("10uF")
    aNotation === NOTATION.SPICE ? star(alpha) : () => true,
  );
}

const numberGrammar = (aType: NUMBER_TYPE, aNotation: NOTATION): RULE =>
  seq(must(number(aType, aNotation)), must(eof));

const GRAMMARS: Record<NUMBER_TYPE, Record<NOTATION, RULE>> = {
  [SIM_VALUE_TYPE.TYPE_INT]: {
    [NOTATION.SI]: numberGrammar(SIM_VALUE_TYPE.TYPE_INT, NOTATION.SI),
    [NOTATION.SPICE]: numberGrammar(SIM_VALUE_TYPE.TYPE_INT, NOTATION.SPICE),
  },
  [SIM_VALUE_TYPE.TYPE_FLOAT]: {
    [NOTATION.SI]: numberGrammar(SIM_VALUE_TYPE.TYPE_FLOAT, NOTATION.SI),
    [NOTATION.SPICE]: numberGrammar(SIM_VALUE_TYPE.TYPE_FLOAT, NOTATION.SPICE),
  },
};

/** `CALL_INSTANCE` asserts on the other types and calls nothing. */
const isNumberType = (aType: SIM_VALUE_TYPE): aType is NUMBER_TYPE =>
  aType === SIM_VALUE_TYPE.TYPE_INT || aType === SIM_VALUE_TYPE.TYPE_FLOAT;

/** `SIM_VALUE_GRAMMAR::IsValid`. */
export function IsValid(
  aString: string,
  aValueType: SIM_VALUE_TYPE = SIM_VALUE_TYPE.TYPE_FLOAT,
  aNotation: NOTATION = NOTATION.SI,
): boolean {
  if (!isNumberType(aValueType)) return true;

  try {
    parse(GRAMMARS[aValueType][aNotation], aString, 'from_content');
  } catch (e) {
    if (e instanceof parse_error) return false;
    throw e;
  }

  return true;
}

// SIM_VALUE_PARSER

export interface PARSE_RESULT {
  isOk: boolean;
  isEmpty: boolean;
  significand: string;
  intPart?: number;
  fracPart?: number;
  exponent?: number;
  unitPrefixExponent?: number;
}

const SELECTOR = new Set(['significand', 'intPart', 'fracPart', 'exponent', 'unitPrefix']);

const INT64_MAX = 9223372036854775807n;

/** `std::stoll`: null where it throws std::out_of_range. */
function stoll(aString: string): number | null {
  const value = BigInt(aString.replace(/^\+/, ''));

  return value > INT64_MAX || value < -INT64_MAX - 1n ? null : Number(value);
}

export function Parse(
  aString: string,
  aNotation: NOTATION = NOTATION.SI,
  aValueType: SIM_VALUE_TYPE = SIM_VALUE_TYPE.TYPE_FLOAT,
): PARSE_RESULT {
  const result: PARSE_RESULT = { isOk: true, isEmpty: true, significand: '' };

  if (!isNumberType(aValueType)) return result;

  let root: node | null;

  try {
    root = parse(GRAMMARS[aValueType][aNotation], aString, 'from_content', SELECTOR);
  } catch (e) {
    if (!(e instanceof parse_error)) throw e;
    result.isOk = false;
    return result;
  }

  for (const n of root!.children) {
    if (n.is_type('significand')) {
      result.significand = n.string();
      result.isEmpty = false;

      for (const sub of n.children) {
        const value = stoll(sub.string());

        if (value === null) result.isOk = false;
        else if (sub.is_type('intPart')) result.intPart = value;
        else result.fracPart = value;
      }
    } else if (n.is_type('exponent')) {
      // std::stoi throws invalid_argument for "1e" and "1e+", which Parse() turns into !isOk
      if (!/\d/.test(n.string())) {
        result.isOk = false;
        return result;
      }

      result.exponent = Number.parseInt(n.string(), 10);
      result.isEmpty = false;
    } else {
      result.unitPrefixExponent = UnitPrefixToExponent(n.string(), aNotation);
      result.isEmpty = false;
    }
  }

  return result;
}

const SI_EXPONENTS: Readonly<Record<string, number>> = {
  a: -18,
  f: -15,
  p: -12,
  n: -9,
  u: -6,
  m: -3,
  k: 3,
  K: 3,
  M: 6,
  G: 9,
  T: 12,
  P: 15,
  E: 18,
};

const SPICE_EXPONENTS: Readonly<Record<string, number>> = {
  f: -15,
  p: -12,
  n: -9,
  u: -6,
  m: -3,
  k: 3,
  meg: 6,
  g: 9,
  t: 12,
};

export function UnitPrefixToExponent(aPrefix: string, aNotation: NOTATION = NOTATION.SI): number {
  if (aNotation === NOTATION.SI) return SI_EXPONENTS[aPrefix[0] ?? ''] ?? 0;

  return SPICE_EXPONENTS[aPrefix.toLowerCase()] ?? 0;
}

/** The prefix for a power of ten, and the power it takes away (`aExponentReduction`). */
export function ExponentToUnitPrefix(
  aExponent: number,
  aNotation: NOTATION = NOTATION.SI,
): { prefix: string; reduction: number } {
  const si = aNotation === NOTATION.SI;

  if (si && aExponent >= -18 && aExponent <= -15) return { prefix: 'a', reduction: -18 };
  if (aExponent >= -15 && aExponent < -12) return { prefix: 'f', reduction: -15 };
  if (aExponent >= -12 && aExponent < -9) return { prefix: 'p', reduction: -12 };
  if (aExponent >= -9 && aExponent < -6) return { prefix: 'n', reduction: -9 };
  if (aExponent >= -6 && aExponent < -3) return { prefix: 'u', reduction: -6 };
  if (aExponent >= -3 && aExponent < 0) return { prefix: 'm', reduction: -3 };
  if (aExponent >= 0 && aExponent < 3) return { prefix: '', reduction: 0 };
  if (aExponent >= 3 && aExponent < 6) return { prefix: 'k', reduction: 3 };
  if (aExponent >= 6 && aExponent < 9) return { prefix: si ? 'M' : 'Meg', reduction: 6 };
  if (aExponent >= 9 && aExponent < 12) return { prefix: 'G', reduction: 9 };
  if (aExponent >= 12 && aExponent < 15) return { prefix: 'T', reduction: 12 };
  if (si && aExponent >= 15 && aExponent < 18) return { prefix: 'P', reduction: 15 };
  if (si && aExponent >= 18 && aExponent <= 21) return { prefix: 'E', reduction: 18 };

  return { prefix: '', reduction: 0 };
}

/** `fast_float::from_chars` over a matched significand: "." and "-" alone leave 0. */
function significandToDouble(aSignificand: string): number {
  const value = Number.parseFloat(aSignificand);

  return Number.isNaN(value) ? 0 : value;
}

const isPlainNumber = (aString: string): boolean => /^[.0-9]*$/.test(aString);

export class SIM_VALUE {
  static ConvertNotation(aString: string, aFromNotation: NOTATION, aToNotation: NOTATION): string {
    const result = Parse(aString.replaceAll(',', '.'), aFromNotation);

    if (result.isOk && !result.isEmpty && result.significand !== '') {
      const power = (result.exponent ?? 0) + (result.unitPrefixExponent ?? 0);
      const { prefix, reduction } = ExponentToUnitPrefix(power, aToNotation);

      return (
        formatG(significandToDouble(result.significand) * 10 ** (power - reduction), 6) + prefix
      );
    }

    return aString;
  }

  static Normalize(aValue: number): string {
    const { prefix, reduction } = ExponentToUnitPrefix(Math.log10(Math.abs(aValue)), NOTATION.SI);

    return formatG(aValue / 10 ** reduction, 6) + prefix;
  }

  static ToSpice(aString: string): string {
    // Notation conversion is very slow.  Avoid if possible.
    if (isPlainNumber(aString)) return aString;

    return SIM_VALUE.ConvertNotation(aString, NOTATION.SI, NOTATION.SPICE);
  }

  static ToDouble(aString: string, aDefault = Number.NaN): number {
    const result = Parse(aString, NOTATION.SI);

    if (result.isOk && !result.isEmpty && result.significand !== '') {
      const power = (result.exponent ?? 0) + (result.unitPrefixExponent ?? 0);

      return significandToDouble(result.significand) * 10 ** power;
    }

    return aDefault;
  }

  static ToInt(aString: string, aDefault = -1): number {
    const result = Parse(aString, NOTATION.SI);

    if (
      result.isOk &&
      !result.isEmpty &&
      result.intPart !== undefined &&
      (result.fracPart === undefined || result.fracPart === 0)
    ) {
      const power = (result.exponent ?? 0) + (result.unitPrefixExponent ?? 0);

      if (power >= 0) return Math.trunc(result.intPart) * Math.trunc(10 ** power);
    }

    return aDefault;
  }

  static Equal(aLH: number, aRH: string): boolean {
    return Math.abs(aLH - SIM_VALUE.ToDouble(aRH)) <= Number.EPSILON;
  }
}

export { isPlainNumber };

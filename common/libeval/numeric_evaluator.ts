// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `NUMERIC_EVALUATOR` (common/libeval/numeric_evaluator.{h,cpp}) and its grammar
 * (common/libeval/grammar.lemon): the arithmetic a numeric field takes, with units, or for unscaled
 * values SI prefixes, which may stand in the decimal point's place (4k7).
 *
 * The grammar's precedence is kept as it is written, lowest first: `%nonassoc VAR ASSIGN SEMCOL`,
 * `%left PLUS MINUS`, `%right UNIT`, `%left DIVIDE MULT`. A unit so binds looser than a product:
 * `10/2 in` is (10/2) in.
 */
import type { EdaUnits } from '../eda_units.js';
import { UIDouble2Str } from '../string_utils.js';

enum Unit {
  Invalid,
  UM,
  MM,
  CM,
  Inch,
  Mil,
  Degrees,
  SI,
  Femtoseconds,
  Picoseconds,
  PsPerInch,
  PsPerCm,
  PsPerMm,
}

type Token =
  | { token: 'ENDS' }
  | { token: 'VALUE' | 'UNIT'; value: number }
  | { token: 'VAR'; text: string }
  | { token: '+' | '-' | '*' | '/' | '(' | ')' | '=' | ';' };

/** What an expression reduced to: `numEval::TokenType`. */
interface Result {
  value: number;
  valid: boolean;
}

/** The grammar's precedences. */
const PREC_SUM = 1;
const PREC_UNIT = 2;
const PREC_PRODUCT = 3;

class SyntaxError_ extends Error {}

/** [data] The conversions of `getToken()`, from each unit into the default one. */
const CONVERSIONS: ReadonlyMap<Unit, ReadonlyMap<Unit, number>> = new Map<
  Unit,
  ReadonlyMap<Unit, number>
>([
  [
    Unit.MM,
    new Map<Unit, number>([
      [Unit.Inch, 25.4],
      [Unit.Mil, 25.4 / 1000.0],
      [Unit.UM, 1 / 1000.0],
      [Unit.MM, 1.0],
      [Unit.CM, 10.0],
    ]),
  ],
  [
    Unit.Inch,
    new Map<Unit, number>([
      [Unit.Inch, 1.0],
      [Unit.Mil, 1.0 / 1000.0],
      [Unit.UM, 1.0 / 25400.0],
      [Unit.MM, 1.0 / 25.4],
      [Unit.CM, 1.0 / 2.54],
    ]),
  ],
  [
    Unit.Mil,
    new Map<Unit, number>([
      [Unit.Inch, 1000.0],
      [Unit.Mil, 1.0],
      [Unit.UM, 1.0 / 25.4],
      [Unit.MM, 1000.0 / 25.4],
      [Unit.CM, 1000.0 / 2.54],
    ]),
  ],
  [Unit.Degrees, new Map<Unit, number>([[Unit.Degrees, 1.0]])],
  [
    Unit.Picoseconds,
    new Map<Unit, number>([
      [Unit.Picoseconds, 1.0],
      [Unit.Femtoseconds, 1.0 / 1000.0],
    ]),
  ],
  [
    Unit.Femtoseconds,
    new Map<Unit, number>([
      [Unit.Picoseconds, 1000.0],
      [Unit.Femtoseconds, 1.0],
    ]),
  ],
  [
    Unit.PsPerInch,
    new Map<Unit, number>([
      [Unit.PsPerInch, 1.0],
      [Unit.PsPerCm, 2.54],
      [Unit.PsPerMm, 25.4],
    ]),
  ],
  [
    Unit.PsPerCm,
    new Map<Unit, number>([
      [Unit.PsPerInch, 1.0 / 2.54],
      [Unit.PsPerCm, 1.0],
      [Unit.PsPerMm, 10.0],
    ]),
  ],
  [
    Unit.PsPerMm,
    new Map<Unit, number>([
      [Unit.PsPerInch, 1.0 / 25.4],
      [Unit.PsPerCm, 1.0 / 10.0],
      [Unit.PsPerMm, 1.0],
    ]),
  ],
]);

/** [data] `checkUnit()`'s spellings, in the order it tries them. */
const UNIT_NAMES: readonly (readonly [string, Unit])[] = [
  ['um', Unit.UM],
  ['ps/in', Unit.PsPerInch],
  ['ps/cm', Unit.PsPerCm],
  ['ps/mm', Unit.PsPerMm],
  ['fs', Unit.Femtoseconds],
  ['ps', Unit.Picoseconds],
  ['mm', Unit.MM],
  ['cm', Unit.CM],
  ['in', Unit.Inch],
  ['mil', Unit.Mil],
  ['thou', Unit.Mil],
];

/**
 * [data] `IsOldSchoolDecimalSeparator`: the IEC 60062 letters. The two micro signs of its table are
 * never met: the text is read a byte at a time and each is two.
 */
const SI_SCALERS: Readonly<Record<string, number>> = {
  p: 1.0e-12,
  n: 1.0e-9,
  u: 1.0e-6,
  m: 1.0e-3,
  L: 1.0e-3,
  R: 1.0,
  F: 1.0,
  k: 1.0e3,
  K: 1.0e3,
  M: 1.0e6,
  G: 1.0e9,
  T: 1.0e12,
};

const DEFAULT_UNITS: Readonly<Partial<Record<EdaUnits, Unit>>> = {
  mm: Unit.MM,
  mils: Unit.Mil,
  in: Unit.Inch,
  degrees: Unit.Degrees,
  fs: Unit.Femtoseconds,
  ps: Unit.Picoseconds,
  'ps/in': Unit.PsPerInch,
  'ps/cm': Unit.PsPerCm,
  'ps/mm': Unit.PsPerMm,
  unscaled: Unit.SI,
};

const isAlpha = (aCh: string | undefined): boolean => aCh !== undefined && /^[A-Za-z]$/.test(aCh);
const isAlnum = (aCh: string | undefined): boolean =>
  aCh !== undefined && /^[A-Za-z0-9]$/.test(aCh);

export class NUMERIC_EVALUATOR {
  private m_defaultUnits = Unit.MM;
  private m_input = '';
  private m_pos = 0;
  /** `m_token.token`: the text of the result, or of the last number read when there is none. */
  private m_token = '';
  private m_parseError = true;
  private m_originalText = '';
  private readonly m_varMap = new Map<string, number>();

  /** The parser's lookahead. */
  private m_next: Token = { token: 'ENDS' };

  constructor(aUnits: EdaUnits) {
    this.SetDefaultUnits(aUnits);
  }

  /** Clear parser state but not the defined variables. */
  Clear(): void {
    this.m_token = '';
    this.m_input = '';
    this.m_pos = 0;
    this.m_parseError = true;
    this.m_originalText = '';
  }

  SetDefaultUnits(aUnits: EdaUnits): void {
    this.m_defaultUnits = DEFAULT_UNITS[aUnits] ?? Unit.MM;
  }

  IsValid(): boolean {
    return !this.m_parseError;
  }

  Result(): string {
    return this.m_token;
  }

  OriginalText(): string {
    return this.m_originalText;
  }

  SetVar(aString: string, aValue: number): void {
    this.m_varMap.set(aString, aValue);
  }

  /** The variable's value; one that is not defined is 0.0, and an error. */
  GetVar(aString: string): number {
    const value = this.m_varMap.get(aString);

    if (value === undefined) {
      this.m_parseError = true;
      return 0.0;
    }

    return value;
  }

  RemoveVar(aString: string): void {
    this.m_varMap.delete(aString);
  }

  ClearVar(): void {
    this.m_varMap.clear();
  }

  /** Evaluate \a aString; false when it is no expression. */
  Process(aString: string): boolean {
    this.Clear();
    this.m_originalText = aString;
    this.m_input = aString;
    this.m_token = '0';
    this.m_parseError = false;

    if (aString === '') return true;

    try {
      this.m_next = this.getToken();
      this.parseStatements();
    } catch (e) {
      if (!(e instanceof SyntaxError_)) throw e;

      this.m_parseError = true;
    }

    return !this.m_parseError;
  }

  // ---- grammar.lemon ---------------------------------------------------------------------------

  /** `in ::= in stmt`. */
  private parseStatements(): void {
    while (this.m_next.token !== 'ENDS') {
      const { value, valid } = this.parseExpr(0);
      const { token } = this.m_next as Token; // moved on by parseExpr()

      if (token === ';') {
        this.parseSetResult(Number.NaN);
        this.advance();
      } else if (token === 'ENDS') {
        this.parseSetResult(valid ? value : Number.NaN);
      } else {
        throw new SyntaxError_();
      }
    }
  }

  private parseExpr(aMinPrec: number): Result {
    let lhs = this.parsePrimary();

    for (;;) {
      const next = this.m_next;

      if (next.token === 'UNIT' && PREC_UNIT > aMinPrec) {
        this.advance();
        lhs = { value: lhs.value * next.value, valid: lhs.valid };
      } else if ((next.token === '+' || next.token === '-') && PREC_SUM > aMinPrec) {
        this.advance();
        const rhs = this.parseExpr(PREC_SUM);
        lhs = {
          value: next.token === '+' ? lhs.value + rhs.value : lhs.value - rhs.value,
          valid: rhs.valid,
        };
      } else if ((next.token === '*' || next.token === '/') && PREC_PRODUCT > aMinPrec) {
        this.advance();
        const rhs = this.parseExpr(PREC_PRODUCT);

        if (next.token === '/' && rhs.value === 0.0) this.m_parseError = true; // Divide by zero

        lhs = {
          value: next.token === '*' ? lhs.value * rhs.value : lhs.value / rhs.value,
          valid: rhs.valid,
        };
      } else {
        return lhs;
      }
    }
  }

  private parsePrimary(): Result {
    const tok = this.m_next;

    this.advance();

    switch (tok.token) {
      case 'VALUE':
        return { value: tok.value, valid: true };

      // A sign has the precedence of a sum: -2*3 is -(2*3)
      case '-': {
        const { value, valid } = this.parseExpr(PREC_SUM);
        return { value: -value, valid };
      }

      case '+':
        return this.parseExpr(PREC_SUM);

      case 'VAR': {
        if (this.m_next.token !== '=') return { value: this.GetVar(tok.text), valid: true };

        this.advance();
        const { value } = this.parseExpr(0);

        this.SetVar(tok.text, value);
        return { value, valid: false };
      }

      case '(': {
        const result = this.parseExpr(0);

        if (this.m_next.token !== ')') throw new SyntaxError_();

        this.advance();
        return result;
      }

      default:
        throw new SyntaxError_();
    }
  }

  private advance(): void {
    this.m_next = this.getToken();
  }

  private parseSetResult(aValue: number): void {
    this.m_token = Number.isNaN(aValue) ? 'NaN' : UIDouble2Str(aValue);
  }

  // ---- the tokenizer ---------------------------------------------------------------------------

  private getToken(): Token {
    while (this.m_input[this.m_pos] === ' ') this.m_pos++;

    const ch = this.m_input[this.m_pos];

    if (ch === undefined) return { token: 'ENDS' };

    if (this.isDigit(ch) || this.isDecimalSeparator(ch))
      return { token: 'VALUE', value: this.extractNumber() };

    const unit = this.checkUnit();

    if (unit) return { token: 'UNIT', value: unit.factor };

    if (isAlpha(ch)) {
      const start = this.m_pos;

      while (isAlnum(this.m_input[this.m_pos])) this.m_pos++;

      return { token: 'VAR', text: this.m_input.slice(start, this.m_pos) };
    }

    this.m_pos++;

    if ('+-*/()=;'.includes(ch)) return { token: ch as '+' };

    throw new SyntaxError_(); // invalid character
  }

  private allowInfix(): boolean {
    return this.m_defaultUnits === Unit.SI;
  }

  private isDigit(aCh: string | undefined): boolean {
    return aCh !== undefined && aCh >= '0' && aCh <= '9';
  }

  /** `IsDecimalSeparator`, whose locale separator is always one of the two here. */
  private isDecimalSeparator(aCh: string | undefined): boolean {
    return (
      aCh === '.' ||
      aCh === ',' ||
      (this.allowInfix() && aCh !== undefined && Object.hasOwn(SI_SCALERS, aCh))
    );
  }

  private extractNumber(): number {
    let haveSeparator = false;
    let scaler = 1.0;
    let text = '';
    let ch = this.m_input[this.m_pos];

    do {
      if (this.isDecimalSeparator(ch)) {
        if (haveSeparator) break;

        haveSeparator = true;
        scaler = SI_SCALERS[ch!] ?? scaler;
        text += '.';
      } else {
        text += ch;
      }

      ch = this.m_input[++this.m_pos];
    } while (this.isDigit(ch) || this.isDecimalSeparator(ch));

    this.m_token = text;
    return (Number.parseFloat(text) || 0) * scaler;
  }

  /** The unit at the cursor, as the factor into the default units; null when there is none. */
  private checkUnit(): { factor: number } | null {
    const rest = this.m_input.slice(this.m_pos);
    let unit = Unit.Invalid;
    let length = 0;
    let siScaler = 1.0;

    if (rest[0] === '"' || rest[0] === '°') {
      unit = rest[0] === '"' ? Unit.Inch : Unit.Degrees;
      length = 1;
    } else {
      const found = UNIT_NAMES.find(
        ([name]) => rest.startsWith(name) && !isAlnum(rest[name.length]),
      );

      if (found) {
        unit = found[1];
        length = found[0].length;
      } else if (this.allowInfix() && Object.hasOwn(SI_SCALERS, rest[0]!)) {
        unit = Unit.SI;
        length = 1;
        siScaler = SI_SCALERS[rest[0]!]!;
      }
    }

    if (unit === Unit.Invalid) return null;

    this.m_pos += length;

    if (this.m_defaultUnits === Unit.SI) return { factor: siScaler };

    // A unit that does not convert leaves the token's value as it was made, zero
    return { factor: CONVERSIONS.get(this.m_defaultUnits)?.get(unit) ?? 0 };
  }
}

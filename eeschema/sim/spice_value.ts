// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
// Portions derived from KiCad, copyright The KiCad Developers. See NOTICE.md.
/**
 * `eeschema/sim/spice_value.{h,cpp}`: `SPICE_VALUE`, a number with a SPICE unit prefix, and
 * `SPICE_VALUE_FORMAT`, how to show one. SPICE_VALIDATOR checks a dialog's.
 */
import { DisplayErrorMessage } from '@ziroeda/common/confirm.js';
import { formatG } from '@ziroeda/common/plotters/fmt.js';
import { KiROUND } from '@ziroeda/kimath/src/math/util.js';
import type { wxTextCtrl } from '@ziroeda/wx/textctrl.js';
import { _ } from '@ziroeda/wx/translation.js';
import { wxFormat } from '@ziroeda/wx/wxstring.js';

export enum UNIT_PREFIX {
  PFX_FEMTO = -15,
  PFX_PICO = -12,
  PFX_NANO = -9,
  PFX_MICRO = -6,
  PFX_MILI = -3,
  PFX_NONE = 0,
  PFX_KILO = 3,
  PFX_MEGA = 6,
  PFX_GIGA = 9,
  PFX_TERA = 12,
}

/** `sscanf( s, "%lf…" )`'s number: strtod's decimal and inf/nan forms, after leading space. */
const STRTOD = /^[ \t\n\v\f\r]*([+-]?(?:(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|inf(?:inity)?|nan))/i;

function spicePrefix(aPrefix: UNIT_PREFIX): string {
  switch (aPrefix) {
    case UNIT_PREFIX.PFX_FEMTO:
      return 'f';
    case UNIT_PREFIX.PFX_PICO:
      return 'p';
    case UNIT_PREFIX.PFX_NANO:
      return 'n';
    case UNIT_PREFIX.PFX_MICRO:
      return 'u';
    case UNIT_PREFIX.PFX_MILI:
      return 'm';
    case UNIT_PREFIX.PFX_NONE:
      return '';
    case UNIT_PREFIX.PFX_KILO:
      return 'k';
    case UNIT_PREFIX.PFX_MEGA:
      return 'Meg';
    case UNIT_PREFIX.PFX_GIGA:
      return 'G';
    case UNIT_PREFIX.PFX_TERA:
      return 'T';
    default:
      return '';
  }
}

function siPrefix(aPrefix: UNIT_PREFIX): string {
  if (aPrefix === UNIT_PREFIX.PFX_KILO) return 'K';
  if (aPrefix === UNIT_PREFIX.PFX_MEGA) return 'M';

  return spicePrefix(aPrefix);
}

/**
 * Precision and range info for formatting values: the number of significant digits to show, and the
 * SI unit prefix for the range or '~' for auto-range, with the units.  For instance "mV" or "~Hz".
 */
export class SPICE_VALUE_FORMAT {
  constructor(
    public Precision = 3,
    public Range = '~V',
  ) {}

  /** `FromString`: "3~V". */
  static FromString(aString: string): SPICE_VALUE_FORMAT {
    if (aString === '') return new SPICE_VALUE_FORMAT();

    const digit = aString[0]!;

    return new SPICE_VALUE_FORMAT(/\d/.test(digit) ? Number(digit) : 0, aString.slice(1));
  }

  ToString(): string {
    return `${Math.min(Math.max(this.Precision, 0), 9)}${this.Range}`;
  }

  UpdateUnits(aUnits: string): void {
    const first = this.Range[0] ?? '';

    if (first === '~' || SPICE_VALUE.ParseSIPrefix(first) !== UNIT_PREFIX.PFX_NONE) {
      this.Range = first + aUnits;
    } else {
      this.Range = aUnits;
    }
  }

  clone(): SPICE_VALUE_FORMAT {
    return new SPICE_VALUE_FORMAT(this.Precision, this.Range);
  }
}

export class SPICE_VALUE {
  private m_base = 0;
  private m_prefix: UNIT_PREFIX = UNIT_PREFIX.PFX_NONE;
  private m_spiceStr = false;

  constructor(aValue: string | number = 0, aPrefix: UNIT_PREFIX = UNIT_PREFIX.PFX_NONE) {
    if (typeof aValue === 'number') {
      this.m_base = aValue;
      this.m_prefix = aPrefix;
      this.Normalize();
      return;
    }

    if (aValue === '') return;

    // sscanf( s, "%lf%7s", &m_base, units ): a failed %lf leaves m_base 0 and reads no units.
    const m = STRTOD.exec(aValue);

    if (!m) {
      this.Normalize();
      return;
    }

    const num = m[1]!.toLowerCase().replace(/^([+-]?)inf(inity)?$/, '$1Infinity');
    this.m_base = /nan$/.test(num) ? Number.NaN : Number(num);

    const units = (
      /^[ \t\n\v\f\r]*(\S{1,7})/.exec(aValue.substring(m[0].length))?.[1] ?? ''
    ).toLowerCase();

    if (units === '') {
      this.Normalize();
      return;
    }

    this.m_spiceStr = true;

    if (units === 'meg') {
      this.m_prefix = UNIT_PREFIX.PFX_MEGA;
    } else {
      switch (units[0]) {
        case 'f':
          this.m_prefix = UNIT_PREFIX.PFX_FEMTO;
          break;
        case 'p':
          this.m_prefix = UNIT_PREFIX.PFX_PICO;
          break;
        case 'n':
          this.m_prefix = UNIT_PREFIX.PFX_NANO;
          break;
        case 'u':
          this.m_prefix = UNIT_PREFIX.PFX_MICRO;
          break;
        case 'm':
          this.m_prefix = UNIT_PREFIX.PFX_MILI;
          break;
        case 'k':
          this.m_prefix = UNIT_PREFIX.PFX_KILO;
          break;
        case 'g':
          this.m_prefix = UNIT_PREFIX.PFX_GIGA;
          break;
        case 't':
          this.m_prefix = UNIT_PREFIX.PFX_TERA;
          break;
        default:
          this.m_prefix = UNIT_PREFIX.PFX_NONE;
          break;
      }
    }

    this.Normalize();
  }

  /** Move the base into [1, 1000) by changing the prefix, within femto..tera. */
  Normalize(): void {
    while (Math.abs(this.m_base) >= 1000.0) {
      if (this.m_prefix === UNIT_PREFIX.PFX_TERA)
        // this is the biggest unit available
        break;

      this.m_base *= 0.001;
      this.m_prefix = this.m_prefix + 3;
    }

    while (this.m_base !== 0.0 && Math.abs(this.m_base) < 1.0) {
      if (this.m_prefix === UNIT_PREFIX.PFX_FEMTO)
        // this is the smallest unit available
        break;

      this.m_base *= 1000.0;
      this.m_prefix = this.m_prefix - 3;
    }
  }

  ToDouble(): number {
    let res = this.m_base;

    if (this.m_prefix !== UNIT_PREFIX.PFX_NONE) res *= 10 ** this.m_prefix;

    return res;
  }

  /**
   * `ToString()`: as when converting double to string (e.g. 123456.789); with a format, to its
   * precision and range.
   */
  ToString(aFormat?: SPICE_VALUE_FORMAT): string {
    if (!aFormat) return SPICE_VALUE.StripZeros(this.ToDouble().toFixed(3));

    let range = aFormat.Range;

    if (range.endsWith('°')) {
      let degrees = this.m_base * 10 ** this.m_prefix;

      // EDA_ANGLE::Normalize180
      while (degrees <= -180.0) degrees += 360.0;
      while (degrees > 180.0) degrees -= 360.0;

      return `${degrees.toFixed(aFormat.Precision)}°`;
    }

    // Upstream normalises itself here; nothing it shows depends on that.
    let mantissa = this.m_base;

    if (range.startsWith('~')) {
      range = siPrefix(this.m_prefix) + range.slice(1);
    } else {
      mantissa *= 10 ** (this.m_prefix - SPICE_VALUE.ParseSIPrefix(range[0] ?? ''));
    }

    let scale = 0;

    while (Math.abs(mantissa) >= 10.0) {
      mantissa *= 0.1;
      scale += 1;
    }

    while (mantissa !== 0.0 && Math.abs(mantissa) < 1.0) {
      mantissa *= 10;
      scale -= 1;
    }

    mantissa = KiROUND(mantissa * 10 ** (aFormat.Precision - 1));
    mantissa *= 10 ** (scale - aFormat.Precision + 1);

    let res = mantissa.toFixed(Math.max(0, aFormat.Precision - scale - 1));

    // If we have an excessively long number, switch to scientific notation
    if (res.length > aFormat.Precision + scale + 1) res = formatG(mantissa, 6);

    return res + range;
  }

  /** `ToNormalizedDouble`: the value under its prefix, and that prefix as SPICE spells it. */
  ToNormalizedDouble(): { value: number; prefix: string } {
    return { value: this.m_base, prefix: spicePrefix(this.m_prefix) };
  }

  /** A normal string or a Spice format one, depending on the original value format. */
  ToOrigString(): string {
    return this.m_spiceStr ? this.ToSpiceString() : this.ToString();
  }

  static ParseSIPrefix(aChar: string): UNIT_PREFIX {
    switch (aChar) {
      case 'f':
        return UNIT_PREFIX.PFX_FEMTO;
      case 'p':
        return UNIT_PREFIX.PFX_PICO;
      case 'n':
        return UNIT_PREFIX.PFX_NANO;
      case 'u':
        return UNIT_PREFIX.PFX_MICRO;
      case 'm':
        return UNIT_PREFIX.PFX_MILI;
      case 'K':
        return UNIT_PREFIX.PFX_KILO;
      case 'M':
        return UNIT_PREFIX.PFX_MEGA;
      case 'G':
        return UNIT_PREFIX.PFX_GIGA;
      case 'T':
        return UNIT_PREFIX.PFX_TERA;
      default:
        return UNIT_PREFIX.PFX_NONE;
    }
  }

  equals(aOther: SPICE_VALUE): boolean {
    return this.m_prefix === aOther.m_prefix && this.m_base === aOther.m_base;
  }

  /** `operator+`, both numbers converted to the smaller prefix. */
  plus(aOther: SPICE_VALUE): SPICE_VALUE {
    const diff = this.m_prefix - aOther.m_prefix;
    const sum =
      diff > 0
        ? new SPICE_VALUE(this.m_base * 10 ** diff + aOther.m_base, aOther.m_prefix)
        : new SPICE_VALUE(this.m_base + aOther.m_base * 10 ** -diff, this.m_prefix);

    sum.m_spiceStr = this.m_spiceStr || aOther.m_spiceStr;
    return sum;
  }

  /** `operator-` */
  minus(aOther: SPICE_VALUE): SPICE_VALUE {
    const negated = new SPICE_VALUE(-aOther.m_base, aOther.m_prefix);

    negated.m_spiceStr = aOther.m_spiceStr;
    return this.plus(negated);
  }

  /** `operator*` */
  times(aOther: SPICE_VALUE): SPICE_VALUE {
    const product = new SPICE_VALUE(this.m_base * aOther.m_base, this.m_prefix + aOther.m_prefix);

    product.m_spiceStr = this.m_spiceStr || aOther.m_spiceStr;
    return product;
  }

  /** `operator/` */
  dividedBy(aOther: SPICE_VALUE): SPICE_VALUE {
    const quotient = new SPICE_VALUE(this.m_base / aOther.m_base, this.m_prefix - aOther.m_prefix);

    quotient.m_spiceStr = this.m_spiceStr || aOther.m_spiceStr;
    return quotient;
  }

  /** `wxString::FromCDouble( m_base )` (an ostream at the default precision: `%g`), zeros
   * stripped, then the SPICE prefix. */
  ToSpiceString(): string {
    return SPICE_VALUE.StripZeros(formatG(this.m_base, 6)) + spicePrefix(this.m_prefix);
  }

  IsSpiceString(): boolean {
    return this.m_spiceStr;
  }

  /** Trailing fractional zeros, then a bare decimal point, removed. */
  static StripZeros(aString: string): string {
    let s = aString;

    if (s.includes(',') || s.includes('.')) {
      while (s.endsWith('0')) s = s.slice(0, -1);

      if (s.endsWith('.') || s.endsWith(',')) s = s.slice(0, -1);
    }

    return s;
  }
}

/** `SPICE_VALIDATOR`: whether a text control holds a SPICE value, saying so when it does not. */
export class SPICE_VALIDATOR {
  /** @param m_emptyAllowed is it valid to get an empty value? */
  constructor(private readonly m_emptyAllowed = false) {}

  Validate(aText: wxTextCtrl): boolean {
    const text = aText.GetValue();

    if (text === '') {
      if (this.m_emptyAllowed) return true;

      DisplayErrorMessage(_('Please, fill required fields'));
      return false;
    }

    // In countries where the decimal separator is not a point, if the user
    // has not used a point, replace the decimal separator by the point, as needed
    // by spice simulator which uses the "C" decimal separator
    const value = text.replaceAll(',', '.');

    try {
      new SPICE_VALUE(value);
    } catch {
      DisplayErrorMessage(wxFormat(_("'%s' is not a valid SPICE value."), text));
      return false;
    }

    if (value !== text) aText.SetValue(value);

    return true;
  }
}

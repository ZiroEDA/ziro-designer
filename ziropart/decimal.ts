// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

/**
 * Exact base-10 decimal arithmetic over bigint to eliminate binary floating-point
 * rounding error in currency, price-break, and BOM rollup calculations without
 * adding external runtime dependencies.
 */

export interface ParsedDecimal {
  readonly coeff: bigint;
  readonly scale: number;
}

const DECIMAL_RE = /^([+-])?(?:(\d+)(?:\.(\d*))?|\.(\d+))$/;

export function parseDecimal(raw: string | number): ParsedDecimal {
  const input = typeof raw === 'number' ? String(raw) : raw.trim();
  if (!input) {
    throw new Error('Empty decimal value');
  }

  // Handle scientific notation if present (e.g., 1.2e-4)
  let normalized = input;
  if (/[eE]/.test(input)) {
    const expMatch = /^([+-]?\d+(?:\.\d+)?)[eE]([+-]?\d+)$/.exec(input);
    if (!expMatch) {
      throw new Error(`Invalid decimal literal: ${raw}`);
    }
    const mantissa = expMatch[1]!;
    const exponent = Number.parseInt(expMatch[2]!, 10);
    const neg = mantissa.startsWith('-');
    const unsigned = mantissa.replace(/^[+-]/, '');
    const [whole = '0', frac = ''] = unsigned.split('.');
    const digits = whole + frac;
    const newExp = -frac.length + exponent;
    if (newExp >= 0) {
      normalized = (neg ? '-' : '') + digits + '0'.repeat(newExp);
    } else {
      const point = digits.length + newExp;
      if (point <= 0) {
        normalized = `${neg ? '-' : ''}0.${'0'.repeat(-point)}${digits}`;
      } else {
        normalized = `${neg ? '-' : ''}${digits.slice(0, point)}.${digits.slice(point)}`;
      }
    }
  }

  const m = DECIMAL_RE.exec(normalized);
  if (!m) {
    throw new Error(`Invalid decimal literal: ${raw}`);
  }
  const sign = m[1] === '-' ? -1n : 1n;
  const intPart = m[2] ?? '0';
  const fracPart = m[3] ?? m[4] ?? '';
  const digits = (intPart + fracPart).replace(/^0+(?=\d)/, '') || '0';
  const coeff = sign * BigInt(digits);
  return {
    coeff: coeff === 0n ? 0n : coeff,
    scale: coeff === 0n ? 0 : fracPart.length,
  };
}

export function formatDecimal(dec: ParsedDecimal, minFrac = 0, maxFrac?: number): string {
  const targetScale =
    maxFrac !== undefined ? Math.min(dec.scale, maxFrac) : Math.max(dec.scale, minFrac);
  const rounded = roundHalfUp(dec, Math.max(targetScale, minFrac));
  const neg = rounded.coeff < 0n;
  const abs = neg ? -rounded.coeff : rounded.coeff;
  const s = rounded.scale;
  const rawDigits = abs.toString();

  if (s === 0) {
    const out = rawDigits + (minFrac > 0 ? `.${'0'.repeat(minFrac)}` : '');
    return neg && abs > 0n ? `-${out}` : out;
  }

  const padded = rawDigits.padStart(s + 1, '0');
  const intPart = padded.slice(0, padded.length - s);
  let fracPart = padded.slice(padded.length - s);
  if (minFrac < s) {
    fracPart = fracPart.replace(/0+$/, '');
    if (fracPart.length < minFrac) {
      fracPart = fracPart.padEnd(minFrac, '0');
    }
  }
  const body = fracPart.length > 0 ? `${intPart}.${fracPart}` : intPart;
  return neg && abs > 0n ? `-${body}` : body;
}

export function normalizeDecimalString(raw: string | number): string {
  return formatDecimal(parseDecimal(raw));
}

export function roundHalfUp(dec: ParsedDecimal, scale: number): ParsedDecimal {
  if (scale < 0) {
    throw new Error(`Scale must be >= 0, got ${scale}`);
  }
  if (dec.scale === scale) return dec;
  if (dec.scale < scale) {
    const factor = 10n ** BigInt(scale - dec.scale);
    return { coeff: dec.coeff * factor, scale };
  }
  const diff = dec.scale - scale;
  const divisor = 10n ** BigInt(diff);
  const neg = dec.coeff < 0n;
  const abs = neg ? -dec.coeff : dec.coeff;
  const quotient = abs / divisor;
  const remainder = abs % divisor;
  const half = divisor / 2n;
  const roundedAbs = remainder >= half ? quotient + 1n : quotient;
  return {
    coeff: neg && roundedAbs > 0n ? -roundedAbs : roundedAbs,
    scale,
  };
}

export function alignDecimals(a: ParsedDecimal, b: ParsedDecimal): [bigint, bigint, number] {
  const scale = Math.max(a.scale, b.scale);
  const aCoeff = a.coeff * 10n ** BigInt(scale - a.scale);
  const bCoeff = b.coeff * 10n ** BigInt(scale - b.scale);
  return [aCoeff, bCoeff, scale];
}

export function compareDecimals(
  a: string | number | ParsedDecimal,
  b: string | number | ParsedDecimal,
): number {
  const da = typeof a === 'object' ? a : parseDecimal(a);
  const db = typeof b === 'object' ? b : parseDecimal(b);
  const [ca, cb] = alignDecimals(da, db);
  if (ca < cb) return -1;
  if (ca > cb) return 1;
  return 0;
}

export function addDecimals(a: string | number, b: string | number): string {
  const [ca, cb, scale] = alignDecimals(parseDecimal(a), parseDecimal(b));
  return formatDecimal({ coeff: ca + cb, scale });
}

export function subtractDecimals(a: string | number, b: string | number): string {
  const [ca, cb, scale] = alignDecimals(parseDecimal(a), parseDecimal(b));
  return formatDecimal({ coeff: ca - cb, scale });
}

export function multiplyDecimals(
  a: string | number,
  b: string | number,
  maxScale?: number,
): string {
  const da = parseDecimal(a);
  const db = parseDecimal(b);
  const prod: ParsedDecimal = { coeff: da.coeff * db.coeff, scale: da.scale + db.scale };
  if (maxScale !== undefined && prod.scale > maxScale) {
    return formatDecimal(roundHalfUp(prod, maxScale));
  }
  return formatDecimal(prod);
}

export function divideDecimals(a: string | number, b: string | number, scale = 8): string {
  const da = parseDecimal(a);
  const db = parseDecimal(b);
  if (db.coeff === 0n) {
    throw new Error('Division by zero');
  }
  const neg = da.coeff < 0n !== db.coeff < 0n;
  const num = (da.coeff < 0n ? -da.coeff : da.coeff) * 10n ** BigInt(scale + 1 + db.scale);
  const den = (db.coeff < 0n ? -db.coeff : db.coeff) * 10n ** BigInt(da.scale);
  const rawQ = num / den;
  const lastDigit = rawQ % 10n;
  const q = rawQ / 10n + (lastDigit >= 5n ? 1n : 0n);
  return formatDecimal({ coeff: neg && q > 0n ? -q : q, scale });
}

export function formatCurrencyAmount(raw: string | number, minFrac = 2, maxFrac = 4): string {
  const dec = parseDecimal(raw);
  return formatDecimal(dec, minFrac, maxFrac);
}

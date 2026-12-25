// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { compareDecimals, normalizeDecimalString, parseDecimal } from './decimal.js';
import type { PriceBreak } from './types.js';

const CURRENCY_SYMBOLS: Readonly<Record<string, string>> = {
  $: 'USD',
  US$: 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '₹': 'INR',
  RS: 'INR',
  INR: 'INR',
  '¥': 'CNY',
  RMB: 'CNY',
  CNY: 'CNY',
  JPY: 'JPY',
  USD: 'USD',
  EUR: 'EUR',
  GBP: 'GBP',
  CAD: 'CAD',
  AUD: 'AUD',
};

const MFR_SUFFIX_RE =
  /\b(INCORPORATED|INC\.?|CORP\.?|CORPORATION|CO\.?,?\s*LTD\.?|LTD\.?|LLC|GMBH|AG|S\.A\.|SEMICONDUCTOR|ELECTRONICS|TECHNOLOGY|TECHNOLOGIES|TECH)\b/gi;

export function normalizeMpn(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[\s\-_./,]+/g, '');
}

export function normalizeManufacturer(raw: string): string {
  const collapsed = raw
    .trim()
    .toUpperCase()
    .replace(MFR_SUFFIX_RE, ' ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
  return collapsed;
}

export function normalizePackageName(raw: string): string {
  const s = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (!s) return '';
  // Normalize bare Imperial/Metric chip packages when unambiguous (e.g. "0603 (1608Metric)" -> "0603")
  const chipMatch = /^(0201|0402|0603|0805|1206|1210|2010|2512)\b/.exec(s);
  if (chipMatch) return chipMatch[1]!;
  return s;
}

export function normalizeCurrencyCode(raw: string | null | undefined, fallback = 'USD'): string {
  if (!raw) return fallback.toUpperCase();
  const cleaned = raw.trim().toUpperCase().replace(/\s+/g, '');
  if (CURRENCY_SYMBOLS[cleaned]) return CURRENCY_SYMBOLS[cleaned]!;
  if (/^[A-Z]{3}$/.test(cleaned)) return cleaned;
  // Handle single-char symbol inside string
  for (const [sym, code] of Object.entries(CURRENCY_SYMBOLS)) {
    if (cleaned.startsWith(sym) && sym.length <= 3) return code;
  }
  return fallback.toUpperCase();
}

export function parsePriceInput(
  raw: string | number,
  defaultCurrency = 'USD',
): { unitPrice: string; currency: string } | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return {
      unitPrice: normalizeDecimalString(raw),
      currency: normalizeCurrencyCode(defaultCurrency),
    };
  }
  const text = raw.trim();
  if (!text) return null;

  let currency = normalizeCurrencyCode(defaultCurrency);
  let numPart = text;

  for (const [sym, code] of Object.entries(CURRENCY_SYMBOLS)) {
    if (numPart.toUpperCase().startsWith(sym)) {
      currency = code;
      numPart = numPart.slice(sym.length).trim();
      break;
    }
  }

  // Strip commas cleanly when formatting thousands like "1,234.56"
  numPart = numPart.replace(/,/g, '').replace(/\s+/g, '');
  // Trailing ISO code like "12.50 USD"
  const trailCode = /^([+-]?\d+(?:\.\d+)?)\s*([A-Za-z]{3})$/.exec(numPart);
  if (trailCode) {
    numPart = trailCode[1]!;
    currency = normalizeCurrencyCode(trailCode[2], currency);
  }

  try {
    const dec = parseDecimal(numPart);
    if (dec.coeff <= 0n) return null;
    return {
      unitPrice: normalizeDecimalString(numPart),
      currency,
    };
  } catch {
    return null;
  }
}

/**
 * Normalizes and validates raw price breaks into ascending `minQty` order.
 * Rejects duplicate tiers or breaks where higher quantity yields strictly higher unit price.
 */
export function sortAndValidatePriceBreaks(breaks: readonly PriceBreak[]): PriceBreak[] {
  const byQty = new Map<number, string>();
  for (const br of breaks) {
    if (!Number.isInteger(br.minQty) || br.minQty < 1) {
      throw new Error(`Invalid price break minQty: ${br.minQty}`);
    }
    const dec = parseDecimal(br.unitPrice);
    if (dec.coeff <= 0n) {
      throw new Error(`Price break at qty ${br.minQty} must be positive`);
    }
    const norm = normalizeDecimalString(br.unitPrice);
    const prev = byQty.get(br.minQty);
    if (prev === undefined || compareDecimals(norm, prev) < 0) {
      byQty.set(br.minQty, norm);
    }
  }

  const sorted = [...byQty.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([minQty, unitPrice]) => ({ minQty, unitPrice }));

  for (let i = 1; i < sorted.length; i++) {
    if (compareDecimals(sorted[i]!.unitPrice, sorted[i - 1]!.unitPrice) > 0) {
      throw new Error(
        `Non-monotonic price breaks: qty ${sorted[i]!.minQty} (${sorted[i]!.unitPrice}) > qty ${sorted[i - 1]!.minQty} (${sorted[i - 1]!.unitPrice})`,
      );
    }
  }
  return sorted;
}

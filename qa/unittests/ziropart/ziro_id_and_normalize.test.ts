// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { describe, expect, it } from 'vitest';
import {
  ZiroPartSequenceAllocator,
  formatZiroPartNumber,
  isValidZiroId,
  isValidZiroPartNumber,
  normalizeCurrencyCode,
  normalizeManufacturer,
  normalizeMpn,
  normalizePackageName,
  parsePriceInput,
  parseZiroPartNumber,
  sortAndValidatePriceBreaks,
} from '@ziroeda/ziropart';

describe('ZIROPART IDs & Normalization', () => {
  it('formats, validates, and sequentially allocates ZP-XXXXXX part numbers', () => {
    expect(formatZiroPartNumber(1)).toBe('ZP-000001');
    expect(formatZiroPartNumber(42)).toBe('ZP-000042');
    expect(isValidZiroPartNumber('ZP-000001')).toBe(true);
    expect(isValidZiroPartNumber('C12345')).toBe(false);
    expect(isValidZiroId('ZIRO-104250')).toBe(true);
    expect(parseZiroPartNumber('ZP-000042')).toBe(42n);
    expect(() => formatZiroPartNumber(0)).toThrow();

    const seq = new ZiroPartSequenceAllocator(1n);
    expect(seq.allocateNext()).toBe('ZP-000001');
    expect(seq.allocateNext()).toBe('ZP-000002');
    seq.advancePast(['ZP-000010']);
    expect(seq.allocateNext()).toBe('ZP-000011');
  });

  it('normalizes MPNs, manufacturers, packages, and currencies', () => {
    expect(normalizeMpn('stm32f103c8t6')).toBe('STM32F103C8T6');
    expect(normalizeMpn('RC0603FR-07 10KL')).toBe('RC0603FR0710KL');
    expect(normalizeManufacturer('Texas Instruments Incorporated')).toBe('TEXAS INSTRUMENTS');
    expect(normalizeManufacturer('Yageo Corp.')).toBe('YAGEO');
    expect(normalizePackageName('0603 (1608Metric)')).toBe('0603');
    expect(normalizeCurrencyCode('$')).toBe('USD');
    expect(normalizeCurrencyCode('€')).toBe('EUR');
    expect(normalizeCurrencyCode('₹')).toBe('INR');
    expect(normalizeCurrencyCode('inr')).toBe('INR');
  });

  it('parses price strings with symbols or trailing currency codes and rejects <= 0', () => {
    expect(parsePriceInput('$0.0145')).toEqual({ unitPrice: '0.0145', currency: 'USD' });
    expect(parsePriceInput('1,234.50 EUR')).toEqual({ unitPrice: '1234.5', currency: 'EUR' });
    expect(parsePriceInput('0')).toBeNull();
    expect(parsePriceInput('-1.50')).toBeNull();
    expect(parsePriceInput('N/A')).toBeNull();
  });

  it('sorts valid price breaks and rejects non-monotonic breaks', () => {
    expect(
      sortAndValidatePriceBreaks([
        { minQty: 100, unitPrice: '0.0080' },
        { minQty: 1, unitPrice: '0.0200' },
        { minQty: 10, unitPrice: '0.0120' },
      ]),
    ).toEqual([
      { minQty: 1, unitPrice: '0.02' },
      { minQty: 10, unitPrice: '0.012' },
      { minQty: 100, unitPrice: '0.008' },
    ]);

    expect(() =>
      sortAndValidatePriceBreaks([
        { minQty: 1, unitPrice: '0.01' },
        { minQty: 10, unitPrice: '0.05' },
      ]),
    ).toThrow(/Non-monotonic/);
  });
});

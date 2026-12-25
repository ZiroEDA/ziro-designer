// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/** The ZIRO Parts tab's search: values read as quantities, categories and parts in one box. */
import type { ZIRO_CATEGORY, ZIRO_ROW } from '@ziroeda/eeschema/widgets/ziro_parts.js';
import { parseQuantity, queryWords, ZIRO_SEARCH } from '@ziroeda/eeschema/widgets/ziro_search.js';
import { describe, expect, it } from 'vitest';

const part = (
  mpn: string,
  sub: string,
  size: string,
  specs: [string, string][],
  in_stock = true,
): ZIRO_ROW => ({
  zid: `Z-${mpn}`,
  mpn,
  maker: 'Murata',
  size,
  price: null,
  in_stock,
  category: sub === 'chip' ? 'resistors' : 'capacitors',
  sub,
  description: '',
  page: '',
  specs,
});

const CATALOGUE: { categories: ZIRO_CATEGORY[]; parts: ZIRO_ROW[] } = {
  categories: [
    {
      slug: 'capacitors',
      name: 'Capacitors',
      keywords: 'cap',
      subs: [
        { slug: 'ceramic', name: 'Ceramic', keywords: 'mlcc', count: 3 },
        { slug: 'tantalum', name: 'Tantalum', count: 1 },
      ],
    },
    { slug: 'resistors', name: 'Resistors', subs: [{ slug: 'chip', name: 'Chip', count: 1 }] },
  ],
  parts: [
    part(
      'OUT100N',
      'ceramic',
      '0603',
      [
        ['Capacitance', '100nF'],
        ['Voltage', '50V'],
      ],
      false,
    ),
    part('GRM100N', 'ceramic', '0603', [
      ['Capacitance', '100nF'],
      ['Voltage', '50V'],
    ]),
    part('GRM100N16', 'ceramic', '0402', [
      ['Capacitance', '100nF'],
      ['Voltage', '16V'],
    ]),
    part('T491', 'tantalum', 'A', [
      ['Capacitance', '10uF'],
      ['Voltage', '16V'],
    ]),
    part('RC0603', 'chip', '0603', [
      ['Resistance', '4.7kΩ'],
      ['Power', '100mW'],
    ]),
  ],
};
const find = (q: string) => {
  const search = new ZIRO_SEARCH(CATALOGUE.categories);
  search.Add(CATALOGUE.parts);
  return search.Find(q).map((p) => p.mpn);
};

describe('a value is read as the quantity it is', () => {
  it.each([
    ['100nF', 1e-7, 'F'],
    ['0.1uF', 1e-7, 'F'],
    ['.1µf', 1e-7, 'F'],
    ['4k7', 4700, ''],
    ['4.7kΩ', 4700, 'Ω'],
    ['0R1', 0.1, 'Ω'],
    ['10K', 10000, ''],
    ['1M', 1e6, ''],
    ['100mW', 0.1, 'W'],
    ['2n2', 2.2e-9, ''],
  ])('%s', (text, value, unit) => {
    const q = parseQuantity(text)!;
    expect(q.value).toBeCloseTo(value, 15);
    expect([q.unit, q.marked]).toEqual([unit, true]);
  });

  it('a size is not marked as one, and a part number is none', () => {
    expect(parseQuantity('0603')?.marked).toBe(false);
    expect(parseQuantity('AMS1117')).toBeNull();
    expect(parseQuantity('±10%')).toBeNull();
  });

  it('a number and its unit are one word', () => {
    expect(queryWords('10 uF 50 V 0603')).toEqual(['10uF', '50V', '0603']);
  });
});

describe('one box for categories, types and parts', () => {
  it('finds the same value however it is written, in stock first', () => {
    const same = ['GRM100N', 'GRM100N16', 'OUT100N'];
    for (const q of ['100nF', '0.1uF', '0.1 uF', '100n']) expect(find(q)).toEqual(same);
  });

  it('narrows by size and voltage', () => {
    expect(find('100nF 0603')).toEqual(['GRM100N', 'OUT100N']);
    expect(find('100nF 16V')).toEqual(['GRM100N16']);
  });

  it('a unit keeps other quantities out: 16V is not 16 of anything else', () => {
    expect(find('10u 16V')).toEqual(['T491']);
    expect(find('4k7 0603')).toEqual(['RC0603']);
    expect(find('4.7kF')).toEqual([]);
  });

  it('a category, its short name or a type finds its parts', () => {
    expect(find('capacitor')).toHaveLength(4);
    expect(find('caps')).toHaveLength(4);
    expect(find('tantalum')).toEqual(['T491']);
    expect(find('mlcc 100nF 0402')).toEqual(['GRM100N16']);
    expect(find('ceramic 10uF')).toEqual([]);
  });

  it('the very part number comes first, then those that start with it', () => {
    expect(find('grm100n')).toEqual(['GRM100N', 'GRM100N16']);
    expect(find('out100n')).toEqual(['OUT100N']);
  });

  it('no words are every part, as the catalogue orders them', () => {
    expect(find('  ')).toEqual(CATALOGUE.parts.map((p) => p.mpn));
  });
});

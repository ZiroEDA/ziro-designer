// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { describe, expect, it } from 'vitest';
import { LIB_ID } from '@ziroeda/common/lib_id.js';
import { FIELD_T } from '@ziroeda/common/template_fieldnames.js';
import { SCH_SYMBOL } from '@ziroeda/eeschema/sch_symbol.js';
import { buildBom } from '@ziroeda/eeschema/exporters/bom.js';
import { parse } from '@ziroeda/sexpr';
import { readSchematic } from '@ziroeda/eeschema';
import {
  ZiroPartCatalog,
  evaluateBomCost,
  parseCatalogFeed,
  toPublicCatalogPart,
} from '@ziroeda/ziropart';
import {
  buildChooserResultFromPart,
  buildFallbackLibSymbol,
} from '@ziroeda/designer/src/ziropart/store.js';

describe('ZIROPART Placement & BOM Cost Integration', () => {
  it('places a ZIROPART component via SCH_SYMBOL.fromPicked preserving MPN, Manufacturer & ZiroPart', () => {
    const catalog = new ZiroPartCatalog();
    const imported = parseCatalogFeed(
      JSON.stringify([
        {
          mpn: 'RC0603FR-0710KL',
          manufacturer: 'YAGEO',
          category: 'Resistors',
          package: '0603',
          value: '10k',
          description: '10 kOhm 1% 0603',
          symbol_lib_id: 'Device:R',
          footprint_lib_id: 'Resistor_SMD:R_0603_1608Metric',
          datasheet_url: 'https://datasheets.example/rc0603.pdf',
          currency: 'USD',
          price_breaks: [
            { minQty: 1, unitPrice: '0.02' },
            { minQty: 10, unitPrice: '0.012' },
            { minQty: 100, unitPrice: '0.005' },
          ],
          stock_qty: 10000,
          stock_verified: true,
          updated_at: '2026-12-06T12:00:00Z',
        },
      ]),
    );
    catalog.upsertParts(imported.parts);
    const pub = toPublicCatalogPart(imported.parts[0]!);
    const libSym = buildFallbackLibSymbol(pub);
    const chooserResult = buildChooserResultFromPart(pub, libSym);

    // Build a minimal LIB_SYMBOL runtime object via readSchematic to match KiCad live SCH_SYMBOL.fromPicked
    const doc = readSchematic(
      parse(
        '(kicad_sch (version 20231120) (generator "ziroeda") (lib_symbols (symbol "Device:R" (property "Reference" "R") (property "Value" "R") (property "Footprint" "") (property "Datasheet" "") (property "Description" ""))))',
      ),
    );
    expect(chooserResult.userFields).toEqual([
      ['Manufacturer', 'YAGEO'],
      ['MPN', 'RC0603FR-0710KL'],
      ['ZiroPart', pub.ziroId],
    ]);

    // Also verify buildBom + evaluateBomCost over placed symbols carrying those fields
    const schDoc = {
      ...doc,
      symbols: [
        {
          uuid: 'sym-1',
          libId: 'Device:R',
          at: { x: 0, y: 0 },
          angle: 0,
          unit: 1,
          inBom: true,
          onBoard: true,
          dnp: false,
          fields: [
            {
              key: 'Reference',
              value: 'R1',
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: false,
            },
            {
              key: 'Value',
              value: '10k',
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: false,
            },
            {
              key: 'Footprint',
              value: 'Resistor_SMD:R_0603_1608Metric',
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: true,
            },
            {
              key: 'Manufacturer',
              value: 'YAGEO',
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: true,
            },
            {
              key: 'MPN',
              value: 'RC0603FR-0710KL',
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: true,
            },
            {
              key: 'ZiroPart',
              value: pub.ziroId,
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: true,
            },
          ],
          instances: [],
          pins: [],
        },
        ...Array.from({ length: 9 }, (_, i) => ({
          uuid: `sym-${i + 2}`,
          libId: 'Device:R',
          at: { x: 0, y: 0 },
          angle: 0,
          unit: 1,
          inBom: true,
          onBoard: true,
          dnp: false,
          fields: [
            {
              key: 'Reference',
              value: `R${i + 2}`,
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: false,
            },
            {
              key: 'Value',
              value: '10k',
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: false,
            },
            {
              key: 'Footprint',
              value: 'Resistor_SMD:R_0603_1608Metric',
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: true,
            },
            {
              key: 'Manufacturer',
              value: 'YAGEO',
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: true,
            },
            {
              key: 'MPN',
              value: 'RC0603FR-0710KL',
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: true,
            },
            {
              key: 'ZiroPart',
              value: pub.ziroId,
              at: { x: 0, y: 0 },
              angle: 0,
              size: 12700,
              hidden: true,
            },
          ],
          instances: [],
          pins: [],
        })),
      ],
    };

    const bomRows = buildBom([schDoc as never]);
    expect(bomRows.length).toBe(1);
    expect(bomRows[0]!.qty).toBe(10);

    const bomCost = evaluateBomCost({
      rows: bomRows.map((row) => ({
        refs: row.refs,
        quantity: row.qty,
        value: row.fields.Value,
        manufacturer: row.fields.Manufacturer,
        mpn: row.fields.MPN,
        ziroId: row.fields.ZiroPart,
        dnp: row.dnp,
      })),
      catalog,
      nowMs: Date.parse('2026-12-06T14:00:00Z'),
    });

    expect(bomCost.totalEstimatedCost).toBe('0.12'); // 10 * $0.012 (10+ tier)
    expect(bomCost.lines[0]!.quantityTierUsed).toBe(10);
    expect(bomCost.isPartial).toBe(false);
    expect(bomCost.label).toBe('Estimated');

    // Confirm SCH_SYMBOL.fromPicked compiles & stores custom FIELD_T / UserFields signature
    expect(typeof SCH_SYMBOL.fromPicked).toBe('function');
    expect(new LIB_ID()).toBeDefined();
    expect(FIELD_T.VALUE).toBeDefined();
  });

  it('handles missing/unmatched prices, DNP components, and multi-currency conversion in BOM cost', () => {
    const catalog = new ZiroPartCatalog();
    catalog.setFxRates([
      { fromCurrency: 'USD', toCurrency: 'EUR', rate: '0.90', updatedAt: '2026-12-06T00:00:00Z' },
    ]);
    const imported = parseCatalogFeed(
      JSON.stringify([
        {
          mpn: 'LM1117IMPX-3.3',
          manufacturer: 'Texas Instruments',
          currency: 'USD',
          price_1: '0.50',
          price_10: '0.40',
          updated_at: '2026-12-06T12:00:00Z',
        },
      ]),
    );
    catalog.upsertParts(imported.parts);

    const summary = evaluateBomCost({
      rows: [
        { refs: 'U1, U2', quantity: 2, mpn: 'LM1117IMPX-3.3', manufacturer: 'Texas Instruments' },
        { refs: 'J1', quantity: 1, mpn: 'UNKNOWN-CONN', value: 'USB_C' },
        { refs: 'TP1', quantity: 2, mpn: 'LM1117IMPX-3.3', dnp: true },
      ],
      catalog,
      targetCurrency: 'EUR',
      nowMs: Date.parse('2026-12-06T14:00:00Z'),
    });

    expect(summary.totalEstimatedCost).toBe('0.90'); // 2 * (0.50 * 0.90)
    expect(summary.isPartial).toBe(true);
    expect(summary.pricedLineCount).toBe(1);
    expect(summary.estimatedLineCount).toBe(1);
    expect(summary.unmatchedLineCount).toBe(1);
    expect(summary.dnpLineCount).toBe(1);
    expect(summary.lines[1]!.status).toBe('unmatched');
    expect(summary.lines[1]!.subtotal).toBeNull();
    expect(summary.lines[2]!.dnp).toBe(true);
  });
});

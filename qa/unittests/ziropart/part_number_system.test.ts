// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { describe, expect, it } from 'vitest';
import {
  buildBom,
  makeSymbol,
  placeSymbolInstance,
  readSchematic,
  serializeSchematic,
} from '@ziroeda/eeschema';
import { parse } from '@ziroeda/sexpr';
import {
  ZiroPartCatalog,
  evaluateBomCost,
  normalizeManufacturer,
  normalizeMpn,
  parseCatalogFeed,
  toPublicCatalogPart,
} from '@ziroeda/ziropart';
import { buildFallbackLibSymbol } from '@ziroeda/designer/src/ziropart/store.js';

describe('ZIROPART Unique Part Number System (ZP-XXXXXX)', () => {
  it('assigns unique sequential ZP-XXXXXX numbers and reuses them on re-import, price refresh, and supplier changes', () => {
    const catalog = new ZiroPartCatalog();

    const feed1 = [
      'mpn,manufacturer,category,package,currency,1+,stock,stock_verified,source_id,supplier_sku,updated_at',
      'RC0603FR-0710KL,Yageo,Resistors,0603,USD,0.02,1000,true,vendor-a,SKU-1,2026-12-06T10:00:00Z',
      'CL10B104KB8NNNC,Samsung,Capacitors,0603,USD,0.03,2000,true,vendor-a,SKU-2,2026-12-06T10:00:00Z',
    ].join('\n');

    const res1 = parseCatalogFeed(feed1, { catalog });
    expect(res1.parts[0]!.ziropartPartNumber).toBe('ZP-000001');
    expect(res1.parts[1]!.ziropartPartNumber).toBe('ZP-000002');

    // Re-import with updated price & second supplier SKU -> preserves ZP-000001
    const feed2 = [
      'mpn,manufacturer,category,package,currency,1+,stock,stock_verified,source_id,supplier_sku,updated_at',
      'RC0603FR-0710KL,Yageo Corp.,Resistors,0603,USD,0.015,1500,true,vendor-b,SKU-99,2026-12-06T12:00:00Z',
    ].join('\n');
    const res2 = parseCatalogFeed(feed2, { catalog });
    expect(res2.parts[0]!.ziropartPartNumber).toBe('ZP-000001');
    expect(res2.parts[0]!.offers.length).toBe(2);
    expect(catalog.count()).toBe(2);

    // Price refresh call preserves ZP-000001
    const refreshed = catalog.refreshOffer('ZP-000001', {
      offerId: 'vendor-a:SKU-1',
      ziroId: 'ZP-000001',
      sourceId: 'vendor-a',
      supplierSku: 'SKU-1-NEW',
      matchSource: 'feed',
      currency: 'USD',
      priceBreaks: [{ minQty: 1, unitPrice: '0.018' }],
      stockQty: 900,
      stockVerified: true,
      isEstimated: false,
      needsReview: false,
      updatedAt: '2026-12-06T14:00:00Z',
      fetchedAt: '2026-12-06T14:00:00Z',
    });
    expect(refreshed?.ziropartPartNumber).toBe('ZP-000001');

    // Search never increments sequence
    const seqBeforeSearch = catalog.sequence.peekNext();
    catalog.search({ query: 'RC0603' });
    catalog.search({ query: 'CL10' });
    expect(catalog.sequence.peekNext()).toBe(seqBeforeSearch);
  });

  it('prevents merging components with different packages or conflicting specs, and quarantines missing MPNs', () => {
    const catalog = new ZiroPartCatalog();

    const p0603 = catalog.registerComponent({
      mpn: 'TEST-PART-1',
      normalizedMpn: normalizeMpn('TEST-PART-1'),
      manufacturer: 'Acme',
      normalizedManufacturer: normalizeManufacturer('Acme'),
      category: 'Resistors',
      packageName: '0603',
      description: '10k 0603',
      symbolLibId: 'Device:R',
      footprintLibId: '',
      specs: { Resistance: '10k' },
      offers: [],
    });

    // Different package -> MUST get its own ZP part number
    const p0805 = catalog.registerComponent({
      mpn: 'TEST-PART-1',
      normalizedMpn: normalizeMpn('TEST-PART-1'),
      manufacturer: 'Acme',
      normalizedManufacturer: normalizeManufacturer('Acme'),
      category: 'Resistors',
      packageName: '0805',
      description: '10k 0805',
      symbolLibId: 'Device:R',
      footprintLibId: '',
      specs: { Resistance: '10k' },
      offers: [],
    });
    expect(p0603.ziropartPartNumber).toBe('ZP-000001');
    expect(p0805.ziropartPartNumber).toBe('ZP-000002');

    // Conflicting spec -> MUST NOT merge
    const pConflictingSpec = catalog.registerComponent({
      mpn: 'TEST-PART-1',
      normalizedMpn: normalizeMpn('TEST-PART-1'),
      manufacturer: 'Acme',
      normalizedManufacturer: normalizeManufacturer('Acme'),
      category: 'Resistors',
      packageName: '0603',
      description: '100k 0603',
      symbolLibId: 'Device:R',
      footprintLibId: '',
      specs: { Resistance: '100k' },
      offers: [],
    });
    expect(pConflictingSpec.ziropartPartNumber).toBe('ZP-000003');

    // Missing / generic MPNs in feeds are quarantined cleanly
    const genericRes = parseCatalogFeed('mpn,manufacturer\nGENERIC,Unassigned\n,Acme', { catalog });
    expect(genericRes.importedCount).toBe(0);
    expect(genericRes.quarantinedCount).toBe(2);
  });

  it('coalesces concurrent async registrations without generating duplicate ZP numbers', async () => {
    const catalog = new ZiroPartCatalog();
    const input = {
      mpn: 'STM32G030F6P6',
      normalizedMpn: normalizeMpn('STM32G030F6P6'),
      manufacturer: 'STMicroelectronics',
      normalizedManufacturer: normalizeManufacturer('STMicroelectronics'),
      category: 'Microcontrollers',
      packageName: 'TSSOP-20',
      description: 'ARM Cortex-M0+ MCU',
      symbolLibId: 'MCU_ST_STM32G0:STM32G030F6Px',
      footprintLibId: '',
      specs: {},
      offers: [],
    };

    const results = await Promise.all([
      catalog.registerComponentAsync(input),
      catalog.registerComponentAsync(input),
      catalog.registerComponentAsync(input),
      catalog.registerComponentAsync(input),
      catalog.registerComponentAsync(input),
    ]);

    expect(new Set(results.map((r) => r.ziropartPartNumber))).toEqual(new Set(['ZP-000001']));
    expect(catalog.count()).toBe(1);
    expect(catalog.sequence.peekNext()).toBe(2n);
  });

  it('backfills legacy catalog entries without overwriting existing ZP numbers', () => {
    const catalog = new ZiroPartCatalog();
    const backfilled = catalog.backfillLegacyRecords([
      {
        ziropartPartNumber: 'ZP-000005',
        ziroId: 'ZP-000005',
        mpn: 'EXISTING-PART',
        normalizedMpn: 'EXISTINGPART',
        manufacturer: 'TI',
        normalizedManufacturer: 'TI',
        category: 'ICs',
        packageName: 'SOIC-8',
        description: 'Already numbered',
        symbolLibId: 'Device:U',
        footprintLibId: '',
        specs: {},
        offers: [],
      },
      {
        ziroId: 'ZIRO-999001',
        ziropartPartNumber: null,
        mpn: 'LEGACY-UNNUMBERED',
        normalizedMpn: 'LEGACYUNNUMBERED',
        manufacturer: 'Microchip',
        normalizedManufacturer: 'MICROCHIP',
        category: 'ICs',
        packageName: 'DIP-8',
        description: 'Needs backfill',
        symbolLibId: 'Device:U',
        footprintLibId: '',
        specs: {},
        offers: [],
      },
    ]);

    expect(backfilled[0]!.ziropartPartNumber).toBe('ZP-000005');
    expect(backfilled[1]!.ziropartPartNumber).toBe('ZP-000006');
  });

  it('persists ZP-XXXXXX across 20x placement, schematic save/load, and BOM aggregation', () => {
    const catalog = new ZiroPartCatalog();
    const imported = parseCatalogFeed(
      JSON.stringify([
        {
          mpn: 'RC0603FR-0710KL',
          manufacturer: 'YAGEO',
          category: 'Resistors',
          package: '0603',
          value: '10k',
          symbol_lib_id: 'Device:R',
          footprint_lib_id: 'Resistor_SMD:R_0603_1608Metric',
          currency: 'USD',
          price_1: '0.02',
          price_10: '0.012',
          updated_at: '2026-12-06T12:00:00Z',
        },
      ]),
      { catalog },
    );
    const pub = toPublicCatalogPart(imported.parts[0]!);
    expect(pub.ziropartPartNumber).toBe('ZP-000001');

    const libSym = buildFallbackLibSymbol(pub);
    let doc = readSchematic(
      parse('(kicad_sch (version 20231120) (generator "ziroeda") (paper "A4") (lib_symbols))'),
    );

    // Place the same catalog component 20 times -> must NOT allocate new ZP numbers
    const seqBeforePlace = catalog.sequence.peekNext();
    for (let i = 0; i < 20; i++) {
      const sym = makeSymbol(libSym, { x: i * 25400, y: 0 }, { angle: 0 }, 1);
      const withRef = {
        ...sym,
        fields: sym.fields.map((f) => (f.key === 'Reference' ? { ...f, value: `R${i + 1}` } : f)),
      };
      doc = placeSymbolInstance(libSym, withRef).apply(doc);
    }
    expect(catalog.sequence.peekNext()).toBe(seqBeforePlace);

    // Save -> Load round-trip (.kicad_sch)
    const savedText = serializeSchematic(doc);
    const reloadedDoc = readSchematic(parse(savedText));
    const bomRows = buildBom([reloadedDoc]);

    expect(bomRows.length).toBe(1);
    expect(bomRows[0]!.qty).toBe(20);
    expect(bomRows[0]!.fields.ZiroPart).toBe('ZP-000001');
    expect(bomRows[0]!.fields.MPN).toBe('RC0603FR-0710KL');

    const cost = evaluateBomCost({
      rows: bomRows.map((r) => ({
        refs: r.refs,
        quantity: r.qty,
        value: r.fields.Value,
        manufacturer: r.fields.Manufacturer,
        mpn: r.fields.MPN,
        ziroId: r.fields.ZiroPart,
        dnp: r.dnp,
      })),
      catalog,
      nowMs: Date.parse('2026-12-06T14:00:00Z'),
    });
    expect(cost.lines[0]!.ziropartPartNumber).toBe('ZP-000001');
    expect(cost.lines[0]!.quantity).toBe(20);
    expect(cost.totalEstimatedCost).toBe('0.24'); // 20 * 0.012 (10+ tier)
  });
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { describe, expect, it } from 'vitest';
import {
  LocalZiroPartBackend,
  ZiroPartCatalog,
  assertNoLeakedProvenance,
  parseCatalogFeed,
  toAdminLinePrice,
  toPublicLinePrice,
} from '@ziroeda/ziropart';

const SAMPLE_CSV = [
  'mpn,manufacturer,category,package,symbol,footprint,currency,1+,10+,30+,100+,stock,stock_verified,source_id,supplier_sku,product_url,updated_at',
  'STM32F103C8T6,STMicroelectronics,Microcontrollers,LQFP-48,MCU_ST_STM32F1:STM32F103C8Tx,Package_QFP:LQFP-48_7x7mm_P0.5mm,USD,2.45,2.20,2.05,1.85,1200,true,vendor-a,SKU-9988,https://hidden-vendor.example/p/9988,2026-12-06T12:00:00Z',
  'NE555DR,Texas Instruments,Timers,SOIC-8,Timer:NE555D,Package_SO:SOIC-8_3.9x4.9mm_P1.27mm,USD,0.18,0.14,,0.09,8500,true,vendor-a,SKU-1122,https://hidden-vendor.example/p/1122,2026-12-06T12:00:00Z',
  'BAD-PRICE-PART,Generic,Resistors,0603,Device:R,Resistor_SMD:R_0603_1608Metric,USD,-0.50,,,,100,true,vendor-a,SKU-BAD,https://hidden-vendor.example/bad,2026-12-06T12:00:00Z',
].join('\n');

describe('ZIROPART Importer, Catalog Search & Provenance Isolation', () => {
  it('parses permitted CSV feeds, quarantines bad rows, and hides provenance from public search', () => {
    const imported = parseCatalogFeed(SAMPLE_CSV);
    expect(imported.importedCount).toBe(2);
    expect(imported.quarantinedCount).toBe(1);
    expect(imported.quarantined[0]!.details).toMatch(/BAD-PRICE-PART/);

    const catalog = new ZiroPartCatalog();
    catalog.registerSource({
      id: 'vendor-a',
      type: 'import',
      enabled: true,
      tosReviewed: true,
      robotsAllowed: true,
      cacheAllowed: true,
      showAttribution: false,
      maxReqPerMin: 0,
      ttlPriceS: 86400 * 7,
      ttlStockS: 3600,
    });
    catalog.upsertParts(imported.parts);

    const searchRes = catalog.search(
      { query: 'STM32', inStockOnly: true },
      Date.parse('2026-12-06T14:00:00Z'),
    );
    expect(searchRes.totalCount).toBe(1);
    const stm = searchRes.items[0]!;
    expect(stm.mpn).toBe('STM32F103C8T6');
    expect(stm.priceTiers.map((t) => t.label)).toEqual(['1+', '10+', '30+', '100+']);
    expect(stm.stockVerified).toBe(true);
    expect(stm.stockQty).toBe(1200);

    // Public search result MUST NEVER contain supplier SKUs, source IDs, or URLs
    assertNoLeakedProvenance(searchRes);
    const serialized = JSON.stringify(searchRes);
    expect(serialized).not.toContain('hidden-vendor.example');
    expect(serialized).not.toContain('SKU-9988');
    expect(serialized).not.toContain('vendor-a');

    // Public line price vs admin line price
    const rawPart = catalog.getByZiroId(stm.ziroId)!;
    const pubLine = toPublicLinePrice(rawPart, 35, {
      sources: catalog.getSources(),
      nowMs: Date.parse('2026-12-06T14:00:00Z'),
    });
    assertNoLeakedProvenance(pubLine);
    expect(pubLine.quantity_tier_used).toBe(30);
    expect(pubLine.unit_price).toBe('2.05');
    expect(pubLine.extended_price).toBe('71.75');

    const adminLine = toAdminLinePrice(rawPart, 35, {
      sources: catalog.getSources(),
      nowMs: Date.parse('2026-12-06T14:00:00Z'),
    });
    expect(adminLine.source_id).toBe('vendor-a');
    expect(adminLine.supplier_sku).toBe('SKU-9988');
    expect(adminLine.product_url).toBe('https://hidden-vendor.example/p/9988');
  });

  it('indexes KiCad symbol libraries (both symbols and names fields) as structural unpriced items without fabricating prices', async () => {
    const catalog = new ZiroPartCatalog();
    const added = catalog.indexKiCadSymbolLibraries([
      { name: 'Device', symbols: ['R', 'C', 'LED', 'GND'], power: ['GND'] },
      { name: 'Amplifier_Operational', symbols: ['LM358', 'TL072'] },
    ]);
    expect(added).toBe(5);

    const search = catalog.search({ query: 'LM358' });
    expect(search.categories).toContain('Amplifiers');
    expect(search.categories).toContain('Resistors');
    const lm = search.items.find((i) => i.symbolLibId === 'Amplifier_Operational:LM358');
    expect(lm).toBeDefined();
    expect(lm!.ziropartPartNumber).toMatch(/^ZP-\d{6}$/);
    expect(lm!.pricingStatus).toBe('unavailable');
    expect(lm!.priceTiers).toEqual([]);
    expect(lm!.stockVerified).toBe(false);
    expect(lm!.stockQty).toBeNull();
  });

  it('flags offers for review on reportWrongPrice', async () => {
    const catalog = new ZiroPartCatalog();
    const backend = new LocalZiroPartBackend(catalog);
    const res = await backend.importFeed(SAMPLE_CSV);
    const stm = res.parts[0]!;
    await backend.reportWrongPrice(stm.ziroId, 'Price spike mismatch', 'tester');

    const search = await backend.search({ query: 'STM32F103C8T6' });
    expect(search.items[0]!.needsReview).toBe(true);
    expect(search.items[0]!.pricingStatus).toBe('unavailable');
  });
});

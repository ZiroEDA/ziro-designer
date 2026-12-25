// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { describe, expect, it, vi } from 'vitest';
import {
  LionCircuitsConnector,
  calculateProcurementCost,
  evaluateIndianBomCost,
  parseLionCircuitsProductHtml,
} from '@ziroeda/ziropart';

const FIXED_NOW = Date.parse('2026-12-24T12:00:00Z');

// Saved fixture modeled on real www.lioncircuits.com/parts/CC0201JRNPO8BN150 SSR payload (clearly labeled fixture)
function makeLionCircuitsHtml(options: {
  mpn?: string;
  manufacturer?: string;
  price?: string | number | null;
  productUnavailable?: boolean;
  packageName?: string;
  includePrice?: boolean;
}): string {
  const mpn = options.mpn ?? 'CC0201JRNPO8BN150';
  const mfr = options.manufacturer ?? 'Yageo';
  const specs = options.packageName
    ? JSON.stringify([
        { name: 'Capacitance', value: '15 pF' },
        { name: 'Case/Package', value: options.packageName },
      ])
    : '[]';
  const nextData = JSON.stringify({
    props: {
      pageProps: {
        component: {
          mpn,
          manufacturer: mfr,
          short_description: `SMD Multilayer Ceramic Capacitor, 15 pF, 25 V, ${options.packageName ?? ''}`,
          datasheet: {
            url: 'https://prod-parts-data.s3.amazonaws.com/CC0201JRNPO8BN150/datasheet/1_CC0201JRNPO8BN150-Yageo-datasheet-182140217.pdf',
          },
          specs,
        },
        ...(options.includePrice !== false ? { price: options.price ?? 1.94 } : {}),
        productUnavailable: options.productUnavailable ?? false,
      },
    },
  });

  return `<html><head>
    <script id="__NEXT_DATA__" type="application/json">${nextData}</script>
  </head><body></body></html>`;
}

describe('LionCircuits connector, parser, validator, and pricing', () => {
  it('1. Exact MPN match returns VERIFIED_PRICE in INR', () => {
    const connector = new LionCircuitsConnector();
    const html = makeLionCircuitsHtml({ packageName: '0201' });
    const res = connector.extractAndValidateFromHtml(
      { mpn: 'CC0201JRNPO8BN150', manufacturer: 'Yageo', packageName: '0201' },
      html,
      'https://www.lioncircuits.com/parts/CC0201JRNPO8BN150',
      FIXED_NOW,
    );
    expect(res.status).toBe('VERIFIED_PRICE');
    expect(res.offer?.currency).toBe('INR');
    expect(res.offer?.unitPrice).toBe('1.94');
    expect(res.offer?.supplierName).toBe('LionCircuits');
  });

  it('2. Unknown MPN returns NO_MATCH', () => {
    const connector = new LionCircuitsConnector();
    const html = makeLionCircuitsHtml({ mpn: 'CC0201JRNPO8BN150' });
    const res = connector.extractAndValidateFromHtml(
      { mpn: 'UNKNOWN-MPN-999' },
      html,
      'https://www.lioncircuits.com/parts/UNKNOWN-MPN-999',
      FIXED_NOW,
    );
    expect(res.status).toBe('NO_MATCH');
    expect(res.offer).toBeNull();
  });

  it('3. Wrong manufacturer is rejected as NO_MATCH', () => {
    const connector = new LionCircuitsConnector();
    const html = makeLionCircuitsHtml({ mpn: 'CC0201JRNPO8BN150', manufacturer: 'Yageo' });
    const res = connector.extractAndValidateFromHtml(
      { mpn: 'CC0201JRNPO8BN150', manufacturer: 'Murata' },
      html,
      'https://www.lioncircuits.com/parts/CC0201JRNPO8BN150',
      FIXED_NOW,
    );
    expect(res.status).toBe('NO_MATCH');
    expect(res.reasons[0]).toMatch(/Manufacturer mismatch/i);
  });

  it('4. Missing package information still parses MPN cleanly without inventing package', () => {
    const parsed = parseLionCircuitsProductHtml(
      makeLionCircuitsHtml({ packageName: undefined }),
      'https://www.lioncircuits.com/parts/CC0201JRNPO8BN150',
      FIXED_NOW,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.packageName).toBeUndefined();
    expect(parsed?.mpn).toBe('CC0201JRNPO8BN150');
  });

  it('5. Product without a displayed price returns PRICE_UNAVAILABLE', () => {
    const connector = new LionCircuitsConnector();
    const html = makeLionCircuitsHtml({ includePrice: false, price: null });
    const res = connector.extractAndValidateFromHtml(
      { mpn: 'CC0201JRNPO8BN150' },
      html,
      'https://www.lioncircuits.com/parts/CC0201JRNPO8BN150',
      FIXED_NOW,
    );
    expect(res.status).toBe('PRICE_UNAVAILABLE');
    expect(res.offer).toBeNull();
  });

  it('6. Multiple price tiers select the matching quantity tier for 100 units', () => {
    const cost = calculateProcurementCost({
      requiredQty: 100,
      packPrice: '2.00',
      packQty: 1,
      currency: 'INR',
      priceBreaks: [
        { minQty: 1, unitPrice: '2.00' },
        { minQty: 10, unitPrice: '1.80' },
        { minQty: 100, unitPrice: '1.50' },
      ],
    });
    expect(cost.unitPrice).toBe('1.50');
    expect(cost.procurementCost).toBe('150');
  });

  it('7. Out-of-stock / productUnavailable component returns PRICE_UNAVAILABLE', () => {
    const connector = new LionCircuitsConnector();
    const html = makeLionCircuitsHtml({ productUnavailable: true, price: 1.94 });
    const res = connector.extractAndValidateFromHtml(
      { mpn: 'CC0201JRNPO8BN150' },
      html,
      'https://www.lioncircuits.com/parts/CC0201JRNPO8BN150',
      FIXED_NOW,
    );
    expect(res.status).toBe('PRICE_UNAVAILABLE');
    expect(res.offer).toBeNull();
  });

  it('8. Supplier timeout returns SOURCE_UNAVAILABLE without throwing', async () => {
    const connector = new LionCircuitsConnector({ enabled: true, tosReviewed: true });
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new Error('network timeout'));
    try {
      const res = await connector.searchProducts({ mpn: 'CC0201JRNPO8BN150' }, { timeoutMs: 50 });
      expect(res.ok).toBe(false);
      expect(res.error).toContain('SOURCE_UNAVAILABLE');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('9. Stale cached price is flagged STALE_PRICE in BOM evaluation', () => {
    const connector = new LionCircuitsConnector();
    const oldMs = Date.parse('2026-12-01T00:00:00Z');
    const html = makeLionCircuitsHtml({ packageName: '0201' });
    const lookup = connector.extractAndValidateFromHtml(
      { mpn: 'CC0201JRNPO8BN150', manufacturer: 'Yageo' },
      html,
      'https://www.lioncircuits.com/parts/CC0201JRNPO8BN150',
      oldMs,
    );
    expect(lookup.offer).not.toBeNull();

    const summary = evaluateIndianBomCost({
      rows: [
        {
          refs: 'C1',
          quantity: 10,
          mpn: 'CC0201JRNPO8BN150',
          manufacturer: 'Yageo',
          packageName: '0201',
        },
      ],
      offers: [lookup.offer!],
      country: 'IN',
      nowMs: FIXED_NOW,
    });
    expect(summary.staleLineCount).toBe(1);
    expect(summary.lines[0]?.retrievalStatus).toBe('STALE_PRICE');
    expect(summary.lines[0]?.procurementCost).toBe('19.4');
  });

  it('10. Duplicate supplier offers do not double-count BOM cost', () => {
    const connector = new LionCircuitsConnector();
    const html = makeLionCircuitsHtml({ packageName: '0201' });
    const lookup = connector.extractAndValidateFromHtml(
      { mpn: 'CC0201JRNPO8BN150', manufacturer: 'Yageo' },
      html,
      'https://www.lioncircuits.com/parts/CC0201JRNPO8BN150',
      FIXED_NOW,
    );
    const offer = lookup.offer!;
    const summary = evaluateIndianBomCost({
      rows: [
        {
          refs: 'C1,C2',
          quantity: 2,
          mpn: 'CC0201JRNPO8BN150',
          manufacturer: 'Yageo',
          packageName: '0201',
        },
      ],
      offers: [offer, offer],
      country: 'IN',
      nowMs: FIXED_NOW,
    });
    expect(summary.totalComponentCost).toBe('3.88');
    expect(summary.pricedLineCount).toBe(1);
    expect(summary.lines[0]?.retrievalStatus).toBe('VERIFIED_PRICE');
  });
});

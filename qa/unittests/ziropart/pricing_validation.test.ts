// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { describe, expect, it } from 'vitest';
import {
  assertSourceCanEnable,
  buildSupportedPriceTiers,
  evaluateFreshness,
  selectPriceBreak,
  toPublicCatalogPart,
  validateOfferRecord,
  type CatalogPartRecord,
  type SourceConfig,
} from '@ziroeda/ziropart';

const VERIFIED_SOURCE: SourceConfig = {
  id: 'dist-feed',
  type: 'import',
  enabled: true,
  tosReviewed: true,
  robotsAllowed: true,
  cacheAllowed: true,
  showAttribution: false,
  maxReqPerMin: 0,
  ttlPriceS: 86400,
  ttlStockS: 3600,
};

describe('ZIROPART Pricing, Tiers, Freshness & Validation', () => {
  it('selects the highest applicable price break and supports only data-backed tiers', () => {
    const breaks = [
      { minQty: 1, unitPrice: '0.12' },
      { minQty: 10, unitPrice: '0.095' },
      { minQty: 100, unitPrice: '0.060' },
    ];
    expect(selectPriceBreak(breaks, 1)).toEqual({ minQty: 1, unitPrice: '0.12' });
    expect(selectPriceBreak(breaks, 9)).toEqual({ minQty: 1, unitPrice: '0.12' });
    expect(selectPriceBreak(breaks, 10)).toEqual({ minQty: 10, unitPrice: '0.095' });
    expect(selectPriceBreak(breaks, 250)).toEqual({ minQty: 100, unitPrice: '0.060' });
    expect(selectPriceBreak([{ minQty: 10, unitPrice: '0.09' }], 5)).toBeNull();

    const tiers = buildSupportedPriceTiers(breaks, 'USD', 'USD');
    expect(tiers.tiers.map((t) => t.label)).toEqual(['1+', '10+', '100+']);
    expect(tiers.fxConverted).toBe(false);
  });

  it('marks currency conversion as estimated without fabricating unsupported currencies', () => {
    const tiers = buildSupportedPriceTiers([{ minQty: 1, unitPrice: '1.00' }], 'USD', 'EUR', [
      { fromCurrency: 'USD', toCurrency: 'EUR', rate: '0.92', updatedAt: '2026-12-01T00:00:00Z' },
    ]);
    expect(tiers.fxConverted).toBe(true);
    expect(tiers.currency).toBe('EUR');
    expect(tiers.tiers[0]!.unitPrice).toBe('0.92');
  });

  it('evaluates freshness TTL states and stock verification rules', () => {
    const now = Date.parse('2026-12-07T00:00:00Z');
    expect(evaluateFreshness('2026-12-06T20:00:00Z', now, 86400).status).toBe('fresh');
    expect(evaluateFreshness('2026-12-04T00:00:00Z', now, 86400, 86400 * 30).status).toBe('stale');
    expect(evaluateFreshness('2026-01-01T00:00:00Z', now, 86400, 86400 * 30).status).toBe(
      'expired',
    );

    const partWithUnverifiedStock: CatalogPartRecord = {
      ziroId: 'ZP-000001',
      ziropartPartNumber: 'ZP-000001',
      mpn: 'RC0603FR-0710KL',
      normalizedMpn: 'RC0603FR0710KL',
      manufacturer: 'YAGEO',
      normalizedManufacturer: 'YAGEO',
      category: 'Resistors',
      packageName: '0603',
      description: '10k 1% 0603 Resistor',
      symbolLibId: 'Device:R',
      footprintLibId: 'Resistor_SMD:R_0603_1608Metric',
      specs: {},
      offers: [
        {
          offerId: 'o1',
          ziroId: 'ZIRO-100001',
          sourceId: 'dist-feed',
          matchSource: 'import',
          currency: 'USD',
          priceBreaks: [{ minQty: 1, unitPrice: '0.01' }],
          stockQty: 5000,
          stockVerified: false,
          isEstimated: false,
          needsReview: false,
          updatedAt: '2026-12-06T20:00:00Z',
          fetchedAt: '2026-12-06T20:00:00Z',
        },
      ],
    };

    const pub = toPublicCatalogPart(partWithUnverifiedStock, {
      sources: new Map([[VERIFIED_SOURCE.id, VERIFIED_SOURCE]]),
      nowMs: now,
    });
    expect(pub.stockVerified).toBe(false);
    expect(pub.stockQty).toBeNull();
    expect(pub.pricingStatus).toBe('verified');
  });

  it('enforces ToS/robots source enablement checks and quarantines anomalous prices', () => {
    expect(() => assertSourceCanEnable({ ...VERIFIED_SOURCE, tosReviewed: false })).toThrow(
      /tosReviewed/,
    );
    expect(() => assertSourceCanEnable({ ...VERIFIED_SOURCE, robotsAllowed: false })).toThrow(
      /robotsAllowed/,
    );

    const anomaly = validateOfferRecord(
      {
        currency: 'USD',
        priceBreaks: [{ minQty: 1, unitPrice: '150.00' }],
        stockQty: 10,
        stockVerified: true,
        updatedAt: '2026-12-06T00:00:00Z',
      },
      '1.25',
    );
    expect(anomaly.ok).toBe(false);
    expect(anomaly.reason).toMatch(/Anomalous price jump/);
  });
});

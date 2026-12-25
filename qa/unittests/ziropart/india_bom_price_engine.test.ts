// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { describe, expect, it } from 'vitest';
import {
  BaseIndianSupplierAdapter,
  ElectronicsCompSupplierAdapter,
  INDIA_UNAVAILABLE_MESSAGE,
  KtronSupplierAdapter,
  QuartzComponentsSupplierAdapter,
  RoboproSupplierAdapter,
  RobuSupplierAdapter,
  SpareRoboSupplierAdapter,
  SupplierAdapterRegistry,
  ZiroPartCatalog,
  calculateProcurementCost,
  evaluateIndianBomCost,
  extractInrOffersFromCatalog,
  formatInr,
  isAllowedSupplierUrl,
  matchComponentToProduct,
  normalizeFarads,
  normalizeOhms,
  parseCatalogFeed,
  parseIndianSupplierFeed,
  type AdapterFetchResult,
  type SupplierProductCandidate,
} from '@ziroeda/ziropart';

const FIXED_NOW = Date.parse('2026-12-11T12:00:00Z');

function makeOffer(overrides: Partial<SupplierProductCandidate>): SupplierProductCandidate {
  return {
    supplierId: 'robu',
    supplierName: 'Robu.in',
    country: 'IN',
    supplierSku: 'ROBU-1001',
    productUrl: 'https://robu.in/product/10k-0603-resistor-pack-of-10/',
    title: '10k Ohm 0603 SMD Resistor Pack of 10',
    category: 'Resistor',
    manufacturer: 'Yageo',
    mpn: 'RC0603FR-0710KL',
    value: '10k',
    packageName: '0603',
    footprint: 'Resistor_SMD:R_0603_1608Metric',
    currency: 'INR',
    packPrice: '20',
    packQty: 10,
    unitPrice: '2',
    moq: 1,
    stockStatus: 'in_stock',
    stockQty: 500,
    gstStatus: 'unknown',
    shippingStatus: 'unknown',
    lastCheckedUtc: '2026-12-11T11:00:00Z',
    ...overrides,
  };
}

describe('India component matching engine', () => {
  it('scores exact Manufacturer + MPN as Exact Match', () => {
    const res = matchComponentToProduct(
      {
        manufacturer: 'Yageo',
        mpn: 'RC0603FR-0710KL',
        value: '10k',
        footprint: 'Resistor_SMD:R_0603_1608Metric',
        category: 'Resistor',
      },
      makeOffer({}),
    );
    expect(res.confidence).toBe('Exact Match');
    expect(res.needsUserConfirmation).toBe(false);
  });

  it('rejects incompatible SMD vs through-hole footprint', () => {
    const res = matchComponentToProduct(
      {
        value: '10k',
        footprint: 'Resistor_SMD:R_0603_1608Metric',
        category: 'Resistor',
      },
      makeOffer({
        mpn: undefined,
        packageName: 'Axial',
        footprint: 'Resistor_THT:R_Axial_DIN0207',
        title: '10k Ohm 1/4W Through Hole Axial Resistor',
      }),
    );
    expect(res.confidence).toBe('No Match');
    expect(res.rejectedReasons[0]).toMatch(/Incompatible mounting/i);
  });

  it('rejects insufficient capacitor voltage rating', () => {
    const res = matchComponentToProduct(
      {
        value: '100nF 16V',
        footprint: 'Capacitor_SMD:C_0603_1608Metric',
        voltageRating: '16V',
        category: 'Capacitor',
      },
      makeOffer({
        mpn: undefined,
        category: 'Capacitor',
        value: '100nF',
        voltageRating: '6.3V',
        title: '100nF 0603 Ceramic Capacitor 6.3V',
      }),
    );
    expect(res.confidence).toBe('No Match');
    expect(res.rejectedReasons[0]).toMatch(/voltage rating/i);
  });

  it('flags value+package match without MPN as High Confidence', () => {
    const res = matchComponentToProduct(
      {
        value: '10k',
        footprint: 'Resistor_SMD:R_0603_1608Metric',
        category: 'Resistor',
      },
      makeOffer({ mpn: undefined, manufacturer: undefined }),
    );
    expect(res.confidence).toBe('High Confidence');
  });

  it('marks value-only uncertain match as Possible Match requiring confirmation', () => {
    const res = matchComponentToProduct(
      {
        value: 'NE555',
      },
      makeOffer({
        mpn: undefined,
        manufacturer: undefined,
        value: 'NE555',
        packageName: undefined,
        footprint: undefined,
        title: 'NE555 Timer IC',
        category: 'IC',
      }),
    );
    expect(res.confidence).toBe('Possible Match');
    expect(res.needsUserConfirmation).toBe(true);
  });
});

describe('India pack pricing and country isolation', () => {
  it('calculates pack-based procurement cost exactly (15 required, pack of 10 @ ₹20 => ₹40)', () => {
    const cost = calculateProcurementCost({
      requiredQty: 15,
      packPrice: '20',
      packQty: 10,
      currency: 'INR',
    });
    expect(cost.unitPrice).toBe('2');
    expect(cost.purchasePacks).toBe(2);
    expect(cost.purchaseQty).toBe(20);
    expect(cost.procurementCost).toBe('40');
    expect(formatInr(cost.procurementCost)).toBe('₹40.00');
  });

  it('excludes foreign USD offers in India mode instead of converting', () => {
    const foreignOffer = makeOffer({
      supplierId: 'digikey',
      supplierName: 'DigiKey',
      country: 'US',
      currency: 'USD',
      packPrice: '0.10',
      packQty: 1,
      productUrl: 'https://digikey.com/en/products/detail/123',
    });

    const summary = evaluateIndianBomCost({
      rows: [
        {
          refs: 'R1, R2',
          quantity: 2,
          value: '10k',
          footprint: 'Resistor_SMD:R_0603_1608Metric',
          mpn: 'RC0603FR-0710KL',
          manufacturer: 'Yageo',
        },
      ],
      offers: [foreignOffer],
      country: 'IN',
      nowMs: FIXED_NOW,
    });

    expect(summary.totalComponentCost).toBeNull();
    expect(summary.unavailableLineCount).toBe(1);
    expect(summary.lines[0]?.unavailableMessage).toBe(INDIA_UNAVAILABLE_MESSAGE);
  });

  it('computes supplier-wise INR breakdown and stale flags', () => {
    const staleOffer = makeOffer({
      supplierId: 'robopro',
      supplierName: 'Robopro.in',
      supplierSku: 'RP-555',
      productUrl: 'https://robopro.in/product/ne555-dip8/',
      title: 'NE555P Timer IC DIP-8',
      category: 'IC',
      manufacturer: 'TI',
      mpn: 'NE555P',
      value: 'NE555',
      packageName: 'DIP-8',
      footprint: 'Package_DIP:DIP-8_W7.62mm',
      packPrice: '25',
      packQty: 1,
      unitPrice: '25',
      lastCheckedUtc: '2026-12-01T00:00:00Z',
    });

    const summary = evaluateIndianBomCost({
      rows: [
        {
          refs: 'R1, R2',
          quantity: 15,
          value: '10k',
          footprint: 'Resistor_SMD:R_0603_1608Metric',
          mpn: 'RC0603FR-0710KL',
          manufacturer: 'Yageo',
        },
        {
          refs: 'U1',
          quantity: 1,
          value: 'NE555',
          footprint: 'Package_DIP:DIP-8_W7.62mm',
          mpn: 'NE555P',
          manufacturer: 'TI',
        },
      ],
      offers: [makeOffer({}), staleOffer],
      country: 'IN',
      nowMs: FIXED_NOW,
    });

    expect(summary.totalComponentCost).toBe('65.00');
    expect(summary.pricedLineCount).toBe(2);
    expect(summary.staleLineCount).toBe(1);
    expect(summary.supplierBreakdown).toHaveLength(2);
  });
});

describe('Indian supplier adapters and security gates', () => {
  it('enforces ToS gate and ships all Indian adapters disabled by default', () => {
    expect(new RobuSupplierAdapter().enabled).toBe(false);
    expect(new RoboproSupplierAdapter().enabled).toBe(false);
    expect(new SpareRoboSupplierAdapter().enabled).toBe(false);
    expect(() => new RobuSupplierAdapter({ enabled: true, tosReviewed: false })).toThrow(
      /tosReviewed/,
    );
  });

  it('rejects arbitrary URLs outside supplier host allowlist (SSRF protection)', () => {
    expect(isAllowedSupplierUrl('https://robu.in/product/ne555/', ['robu.in'])).toBe(true);
    expect(isAllowedSupplierUrl('http://robu.in/product/ne555/', ['robu.in'])).toBe(false);
    expect(isAllowedSupplierUrl('https://evil.example/robu.in', ['robu.in'])).toBe(false);
    expect(isAllowedSupplierUrl('https://169.254.169.254/latest', ['robu.in'])).toBe(false);
  });

  it('parses JSON-LD Product fixture with pack price, INR currency, GST, and stock', () => {
    const adapter = new RoboproSupplierAdapter();
    const htmlFixture = `
      <html><head>
      <script type="application/ld+json">
      {
        "@context": "https://schema.org/",
        "@type": "Product",
        "name": "10k Ohm 0603 SMD Resistor Pack of 10 (Incl. GST)",
        "sku": "RP-R10K-10",
        "mpn": "RC0603FR-0710KL",
        "brand": { "@type": "Brand", "name": "Yageo" },
        "offers": {
          "@type": "Offer",
          "priceCurrency": "INR",
          "price": "20.00",
          "availability": "https://schema.org/InStock"
        }
      }
      </script>
      </head><body>In Stock</body></html>
    `;
    const parsed = adapter.extractProductDetails(
      htmlFixture,
      'https://robopro.in/product/10k-0603/',
      FIXED_NOW,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.currency).toBe('INR');
    expect(parsed?.packPrice).toBe('20');
    expect(parsed?.packQty).toBe(10);
    expect(parsed?.unitPrice).toBe('2');
    expect(parsed?.stockStatus).toBe('in_stock');
    expect(parsed?.gstStatus).toBe('included');
  });

  it('handles missing price and out-of-stock HTML fixtures cleanly', () => {
    const adapter = new SpareRoboSupplierAdapter();
    const htmlFixture = `
      <html><head>
      <script type="application/ld+json">
      {
        "@type": "Product",
        "name": "NE555P DIP-8 Timer IC",
        "sku": "SR-555",
        "offers": {
          "@type": "Offer",
          "priceCurrency": "INR",
          "availability": "https://schema.org/OutOfStock"
        }
      }
      </script>
      </head><body>Out of stock</body></html>
    `;
    const parsed = adapter.extractProductDetails(
      htmlFixture,
      'https://sparerobo.com/product/ne555p/',
      FIXED_NOW,
    );
    expect(parsed?.packPrice).toBeNull();
    expect(parsed?.unitPrice).toBeNull();
    expect(parsed?.stockStatus).toBe('out_of_stock');
  });

  it('isolates adapter errors in SupplierAdapterRegistry', async () => {
    class FailingAdapter extends BaseIndianSupplierAdapter {
      constructor() {
        super({
          id: 'broken',
          name: 'Broken',
          country: 'IN',
          baseUrl: 'https://robu.in',
          allowedHosts: ['robu.in'],
          enabled: false,
          tosReviewed: false,
          robotsAllowed: true,
          maxReqPerMin: 1,
        });
      }
      override async searchProducts(): Promise<
        AdapterFetchResult<readonly SupplierProductCandidate[]>
      > {
        throw new Error('simulated timeout');
      }
    }

    const registry = new SupplierAdapterRegistry([new FailingAdapter(), new RobuSupplierAdapter()]);
    const res = await registry.searchAll({ value: '10k' }, 'IN');
    expect(res.results).toHaveLength(2);
    expect(res.results[0]?.ok).toBe(false);
    expect(res.results[0]?.error).toContain('simulated timeout');
    expect(res.results[1]?.blocked).toBe(true);
  });

  it('registers all 6 Indian suppliers disabled by default with ToS gates', () => {
    const registry = new SupplierAdapterRegistry();
    const ids = registry.getAdapters('IN').map((a) => a.id);
    expect(ids).toEqual([
      'robu',
      'robopro',
      'sparerobo',
      'electronicscomp',
      'ktron',
      'quartzcomponents',
      'element14',
      'lioncircuits',
    ]);
    expect(new ElectronicsCompSupplierAdapter().enabled).toBe(false);
    expect(new KtronSupplierAdapter().maxReqPerMin).toBe(12);
    expect(new QuartzComponentsSupplierAdapter().enabled).toBe(false);
  });
});

describe('Shorthand EDA values, exact MPNs, and authorized INR feed ingestion', () => {
  it('normalizes European/KiCad shorthand capacitance and resistance values', () => {
    expect(normalizeFarads('100n')).toBeCloseTo(100e-9);
    expect(normalizeFarads('4u7')).toBeCloseTo(4.7e-6);
    expect(normalizeFarads('10u')).toBeCloseTo(10e-6);
    expect(normalizeFarads('100uF')).toBeCloseTo(100e-6);
    expect(normalizeFarads('4.7nF')).toBeCloseTo(4.7e-9);
    expect(normalizeOhms('4k7')).toBeCloseTo(4700);
    expect(normalizeOhms('220R')).toBeCloseTo(220);
  });

  it('matches BOM shorthand 4u7 capacitor and exact connector/TVS MPNs', () => {
    const capMatch = matchComponentToProduct(
      { value: '4u7', footprint: 'Capacitor_SMD:C_0805_2012Metric', category: 'Capacitor' },
      makeOffer({
        mpn: undefined,
        manufacturer: undefined,
        category: 'Capacitor',
        value: '4.7uF',
        packageName: '0805',
        footprint: 'Capacitor_SMD:C_0805_2012Metric',
        title: '4.7uF 25V X5R 0805 SMD MLCC Capacitor Pack of 10',
      }),
    );
    expect(capMatch.confidence).toBe('High Confidence');

    const connMatch = matchComponentToProduct(
      { mpn: 'SM02B-SRSS-TB', footprint: 'Connector_JST:JST_SH_SM02B-SRSS-TB_1x02-1MP' },
      makeOffer({
        supplierId: 'electronicscomp',
        supplierName: 'ElectronicsComp',
        mpn: 'SM02B-SRSS-TB',
        manufacturer: 'JST',
        title: 'JST SH 2-Pin SMD Connector SM02B-SRSS-TB',
        packageName: undefined,
        footprint: undefined,
      }),
    );
    expect(connMatch.confidence).toBe('Exact Match');

    const tvsMatch = matchComponentToProduct(
      { mpn: 'RCLAMP0502BA' },
      makeOffer({
        supplierId: 'ktron',
        supplierName: 'KTRON',
        mpn: 'RCLAMP0502BA',
        manufacturer: 'Semtech',
        title: 'RCLAMP0502BA ESD Protection Array',
        packageName: undefined,
        footprint: undefined,
      }),
    );
    expect(tvsMatch.confidence).toBe('Exact Match');
  });

  it('parses authorized INR CSV feeds, rejects non-INR/zero prices, and prices BOM automatically', () => {
    const csv = [
      'mpn,manufacturer,value,package,pack_price,pack_qty,currency,stock_status,supplier_sku',
      'RC0603FR-0710KL,Yageo,10k,0603,20,10,INR,in_stock,EC-R10K',
      'USD-PART,Acme,10k,0603,0.10,1,USD,in_stock,US-1',
      'ZERO-PART,Acme,10k,0603,0,1,INR,in_stock,EC-0',
    ].join('\n');

    const parsed = parseIndianSupplierFeed(csv, { defaultSupplierId: 'electronicscomp' });
    expect(parsed.offers).toHaveLength(1);
    expect(parsed.rejectedCount).toBe(2);
    expect(parsed.offers[0]?.supplierName).toBe('ElectronicsComp');
    expect(parsed.offers[0]?.unitPrice).toBe('2');

    const summary = evaluateIndianBomCost({
      rows: [
        {
          refs: 'R1,R2,R3,R4,R5,R6,R7,R8,R9,R10,R11,R12,R13,R14,R15',
          quantity: 15,
          mpn: 'RC0603FR-0710KL',
          manufacturer: 'Yageo',
          value: '10k',
          footprint: 'Resistor_SMD:R_0603_1608Metric',
        },
      ],
      offers: parsed.offers,
      country: 'IN',
      nowMs: FIXED_NOW,
    });
    expect(summary.totalComponentCost).toBe('40.00');
  });

  it('bridges INR offers imported into ZiroPartCatalog into India BOM pricing', () => {
    const cat = new ZiroPartCatalog();
    parseCatalogFeed(
      'mpn,manufacturer,value,package,price_1,currency,stock_qty,stock_verified,source_id\nRCLAMP0502BA,Semtech,TVS,SC-75,45,INR,20,true,ktron',
      { catalog: cat, defaultCurrency: 'INR' },
    );
    const inrOffers = extractInrOffersFromCatalog(cat);
    expect(inrOffers).toHaveLength(1);
    expect(inrOffers[0]?.supplierName).toBe('KTRON');
    expect(inrOffers[0]?.unitPrice).toBe('45');
  });
});

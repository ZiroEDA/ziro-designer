// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { describe, expect, it } from 'vitest';
import { evaluateIndianBomCost, extractBomComponent } from '@ziroeda/ziropart';

describe('BOM component extraction and validation', () => {
  it('marks generic resistor R as Insufficient Specifications with missing fields', () => {
    const ext = extractBomComponent({
      refs: 'R1,R2',
      qty: 2,
      dnp: false,
      fields: {
        Reference: 'R1',
        Value: 'R',
        Datasheet: '~',
      },
    });
    expect(ext.componentType).toBe('Resistor');
    expect(ext.isGenericValue).toBe(true);
    expect(ext.completeness).toBe('Insufficient Specifications');
    expect(ext.missingFields).toEqual(
      expect.arrayContaining(['Resistance', 'Tolerance', 'Power rating', 'Package', 'MPN']),
    );
    expect(ext.datasheetUrl).toBeNull();
  });

  it('extracts complete resistor specifications and datasheet URL', () => {
    const ext = extractBomComponent({
      refs: 'R3',
      qty: 1,
      dnp: false,
      fields: {
        Reference: 'R3',
        Value: '10k',
        Tolerance: '1%',
        Power: '0.25W',
        Footprint: 'Resistor_SMD:R_0603_1608Metric',
        Manufacturer: 'Yageo',
        MPN: 'RC0603FR-0710KL',
        ZiroPart: 'ZP-000001',
        Datasheet: 'https://example.com/datasheets/rc0603.pdf',
      },
    });
    expect(ext.completeness).toBe('Complete');
    expect(ext.missingFields).toHaveLength(0);
    expect(ext.packageName).toBe('0603');
    expect(ext.specs.resistance).toBe('10k');
    expect(ext.specs.tolerance).toBe('1%');
    expect(ext.specs.powerRating).toBe('0.25W');
    expect(ext.datasheetUrl).toBe('https://example.com/datasheets/rc0603.pdf');
    expect(ext.ziropartPartNumber).toBe('ZP-000001');
  });

  it('extracts capacitor shorthand value and voltage rating', () => {
    const ext = extractBomComponent({
      refs: 'C1',
      qty: 1,
      dnp: false,
      fields: {
        Reference: 'C1',
        Value: '100n',
        Voltage: '50V',
        Tolerance: '10%',
        Footprint: 'Capacitor_SMD:C_0603_1608Metric',
      },
    });
    expect(ext.componentType).toBe('Capacitor');
    expect(ext.specs.capacitance).toBe('100n');
    expect(ext.specs.voltageRating).toBe('50V');
    expect(ext.completeness).toBe('Partially Complete');
    expect(ext.missingFields).toContain('MPN');
  });

  it('extracts connector MPN, pitch, and pin count', () => {
    const ext = extractBomComponent({
      refs: 'J1',
      qty: 1,
      dnp: false,
      fields: {
        Reference: 'J1',
        Value: 'SM02B-SRSS-TB',
        MPN: 'SM02B-SRSS-TB',
        Manufacturer: 'JST',
        Pitch: '1.0mm',
        PinCount: '2',
        Footprint: 'Connector_JST:JST_SH_SM02B-SRSS-TB_1x02-1MP',
      },
    });
    expect(ext.componentType).toBe('Connector');
    expect(ext.completeness).toBe('Complete');
    expect(ext.specs.pitch).toBe('1.0mm');
    expect(ext.specs.pinCount).toBe('2');
  });

  it('blocks Insufficient Specifications rows from supplier matching in India BOM pricing', () => {
    const summary = evaluateIndianBomCost({
      rows: [
        {
          refs: 'R1,R2',
          quantity: 2,
          value: 'R',
          completeness: 'Insufficient Specifications',
        },
      ],
      offers: [
        {
          supplierId: 'robu',
          supplierName: 'Robu.in',
          country: 'IN',
          supplierSku: 'ROBU-1',
          productUrl: 'https://robu.in/product/10k/',
          title: '10k Resistor',
          currency: 'INR',
          packPrice: '10',
          packQty: 1,
          unitPrice: '10',
          moq: 1,
          stockStatus: 'in_stock',
          stockQty: 100,
          gstStatus: 'unknown',
          shippingStatus: 'unknown',
          lastCheckedUtc: '2026-12-12T00:00:00Z',
        },
      ],
      country: 'IN',
    });
    expect(summary.totalComponentCost).toBeNull();
    expect(summary.lines[0]?.matchConfidence).toBe('No Match');
    expect(summary.lines[0]?.unavailableMessage).toBe('Insufficient Specifications');
  });
});

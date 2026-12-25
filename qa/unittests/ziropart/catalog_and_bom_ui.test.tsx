// @vitest-environment happy-dom
// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ZiroPartCatalogPanel } from '@ziroeda/designer/src/ziropart/ZiroPartCatalogPanel.js';
import { ZiroPartBomModal } from '@ziroeda/designer/src/ziropart/ZiroPartBomModal.js';
import {
  getZiroPartCatalog,
  importCatalogFeedAndPersist,
} from '@ziroeda/designer/src/ziropart/store.js';

afterEach(() => {
  cleanup();
});

describe('ZIROPART Catalog & BOM UI', () => {
  it('displays ZIROPART branding, hides supplier links, renders valid tiers only, and handles Place', async () => {
    const csv = [
      'mpn,manufacturer,category,package,symbol,footprint,currency,1+,10+,30+,100+,stock,stock_verified,source_id,supplier_sku,product_url,updated_at',
      `ESP32-WROOM-32E,Espressif,RF & Wireless,Module,RF_Module:ESP32-WROOM-32,RF_Module:ESP32-WROOM-32,USD,3.10,2.80,,2.40,420,true,secret-supplier,SUP-SKU-77,https://secret-supplier.example.com/item/77,${new Date().toISOString()}`,
    ].join('\n');

    await importCatalogFeedAndPersist(csv, 'catalog-import');

    const placedParts: string[] = [];
    const { container } = render(
      <ZiroPartCatalogPanel
        initialQuery="ESP32-WROOM-32E"
        onPlacePart={(part) => {
          placedParts.push(part.mpn);
        }}
      />,
    );

    expect(container.textContent).toContain('ZIROPART');
    expect(container.textContent).toContain(
      getZiroPartCatalog().findBestMatch({ mpn: 'ESP32-WROOM-32E' })!.ziropartPartNumber,
    );
    expect(container.textContent).toContain('ESP32-WROOM-32E');
    expect(container.textContent).toContain('Espressif');
    expect(container.textContent).toContain('420 (Verified)');
    // Expected price tiers: only 1+, 10+, 100+ exist in feed (30+ omitted cleanly)
    expect(container.textContent).toContain('1+');
    expect(container.textContent).toContain('10+');
    expect(container.textContent).toContain('100+');
    expect(container.textContent).not.toContain('30+');

    // Supplier links/names/SKUs MUST NOT appear anywhere in rendered DOM
    expect(container.innerHTML).not.toContain('secret-supplier');
    expect(container.innerHTML).not.toContain('SUP-SKU-77');
    expect(container.innerHTML).not.toContain('LCSC Electronics');

    fireEvent.click(screen.getByRole('button', { name: 'Place' }));
    expect(placedParts).toEqual(['ESP32-WROOM-32E']);
  });

  it('computes automatic BOM estimated total cost without manual budget input and marks unavailable items', async () => {
    const part = getZiroPartCatalog().findBestMatch({ mpn: 'ESP32-WROOM-32E' });
    expect(part).not.toBeNull();

    const { container } = render(
      <ZiroPartBomModal
        rows={[
          {
            refs: 'U1, U2',
            qty: 2,
            dnp: false,
            fields: {
              Reference: 'U1, U2',
              Value: 'ESP32-WROOM-32E',
              Manufacturer: 'Espressif',
              MPN: 'ESP32-WROOM-32E',
              ZiroPart: part!.ziropartPartNumber,
            },
          },
          {
            refs: 'R1',
            qty: 1,
            dnp: false,
            fields: {
              Reference: 'R1',
              Value: 'CustomRes',
            },
          },
        ]}
        defaultCountry="GLOBAL"
        onClose={vi.fn()}
      />,
    );

    expect(container.textContent).toContain('Estimated Total Cost');
    expect(container.textContent).toContain(part!.ziropartPartNumber);
    // 2 * 3.10 USD = 6.20 USD
    expect(container.textContent).toContain('6.20 USD');
    expect(container.textContent).toContain('Partial');
    expect(container.textContent).toContain('Unmatched');
    expect(container.innerHTML).not.toContain('secret-supplier');
  });
});

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.
/**
 * ZIRO_PARTS_SOURCE (eeschema/widgets/ziro_parts.ts): the ZIRO Parts tab's catalogue, its
 * previews read from a part's files, and a part downloaded into a project that has no library
 * tables yet, through KiCad's REMOTE_SYMBOL_IMPORT_JOB.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LIB_ID } from '@ziroeda/common/lib_id.js';
import { PGM_BASE, Pgm, SETTINGS_MANAGER, SetPgm } from '@ziroeda/common/pgm_base.js';
import {
  PartLink,
  WithPrices,
  ZIRO_PARTS_SOURCE,
  type ZIRO_PART,
} from '@ziroeda/eeschema/widgets/ziro_parts.js';
import { MEMORY_FILESYSTEM, wxMountFileSystem, wxReadFileSync } from '@ziroeda/wx/filefn.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { schFrame } from './support/sch_tool_harness.js';

const R = readFileSync(resolve(__dirname, '../../data/R.kicad_sym'), 'utf8');
const FP =
  '(footprint "R_0603" (version 20241229) (generator "pcbnew") (layer "F.Cu") (pad "1" smd rect (at -0.8 0) (size 0.8 0.9) (layers "F.Cu")) (pad "2" smd rect (at 0.8 0) (size 0.8 0.9) (layers "F.Cu")))\n';
const BASE = 'http://localhost:9999';
const size = (t: string) => new TextEncoder().encode(t).length;
const sha = (t: string) => createHash('sha256').update(t).digest('hex');

const PART: ZIRO_PART = {
  zid: 'Z1',
  mpn: 'R',
  maker: 'Maker',
  value: '10k',
  current: '',
  dcr: '',
  tol: '1%',
  size: '0603',
  price: 1,
  category: 'resistors',
  sub: 'chip',
  footprint: 'R_0603',
  description: 'Resistor',
  datasheet: '/datasheets/Z1.pdf',
};

/** What the provider serves; the manifest's download URLs are site-relative, as ours are. */
const files: Record<string, { body: string; type: string }> = {
  '/.well-known/kicad-remote-provider': {
    type: 'application/json',
    body: JSON.stringify({
      provider_name: 'Test',
      provider_version: '1',
      api_base_url: BASE,
      panel_url: `${BASE}/panel`,
      allow_insecure_localhost: true,
      auth: { type: 'none' },
      capabilities: {
        web_ui_v1: true,
        parts_v1: true,
        direct_downloads_v1: true,
        inline_payloads_v1: false,
      },
      max_download_bytes: 1000000,
      supported_asset_types: ['symbol', 'footprint'],
      parts: { endpoint_template: '/parts/{part_id}.json' },
    }),
  },
  '/catalogue.json': {
    type: 'application/json',
    body: JSON.stringify({
      categories: [
        { slug: 'resistors', name: 'Resistors', subs: [{ slug: 'chip', name: 'Chip' }] },
      ],
      parts: [PART],
    }),
  },
  '/parts/Z1.json': {
    type: 'application/json',
    body: JSON.stringify({
      part_id: 'Z1',
      display_name: 'R',
      summary: 'Resistor',
      license: 'CC-BY-SA-4.0',
      assets: [
        {
          asset_type: 'footprint',
          name: 'R_0603.kicad_mod',
          target_library: 'parts',
          target_name: 'R_0603',
          content_type: 'application/x-kicad-footprint',
          size_bytes: size(FP),
          sha256: sha(FP),
          download_url: '/dl/fp',
          required: true,
        },
        {
          asset_type: 'symbol',
          name: 'R.kicad_sym',
          target_library: 'parts',
          target_name: 'R',
          content_type: 'application/x-kicad-symbol',
          size_bytes: size(R),
          sha256: sha(R),
          download_url: '/dl/sym',
          required: true,
        },
      ],
    }),
  },
  '/dl/sym': { type: 'application/x-kicad-symbol', body: R },
  '/dl/fp': { type: 'application/x-kicad-footprint', body: FP },
};

let unmount: () => void = () => {};
const source = () => new ZIRO_PARTS_SOURCE({ providerId: 'p', metadataUrl: BASE });

beforeEach(() => {
  SetPgm(new PGM_BASE(null, new SETTINGS_MANAGER()));
  const fs = new MEMORY_FILESYSTEM();
  fs.Write('demo.kicad_pro', new TextEncoder().encode('{}'));
  unmount = wxMountFileSystem('/demo', fs);
  Pgm().GetSettingsManager().LoadProject('/demo/demo.kicad_pro', {});
  vi.stubGlobal('fetch', async (url: string) => {
    const f = files[new URL(url).pathname];
    return f
      ? new Response(f.body, { status: 200, headers: { 'content-type': f.type } })
      : new Response('', { status: 404 });
  });
});

afterEach(() => {
  unmount();
  vi.unstubAllGlobals();
  SetPgm(null);
});

describe('ZIRO_PARTS_SOURCE', () => {
  it('reads the catalogue from the provider the metadata names', async () => {
    const c = await source().Catalogue();
    expect(c?.categories.map((x) => x.name)).toEqual(['Resistors']);
    expect(c?.parts.map((p) => p.zid)).toEqual(['Z1']);
  });

  it('says why when the provider cannot be found', async () => {
    const s = new ZIRO_PARTS_SOURCE({ providerId: 'p', metadataUrl: 'http://localhost:1/nothing' });
    expect(await s.Catalogue()).toBe(null);
    expect(s.MetadataError()).not.toBe('');
  });

  it('previews a part from its files, before it is downloaded', async () => {
    const s = source();
    expect((await s.Symbol(PART))?.libId).toBe('ziro:R');
    expect(await s.FootprintText(PART)).toBe(FP);
    expect(await s.DatasheetUrl(PART)).toBe(`${BASE}/datasheets/Z1.pdf`);
  });

  it("opens a part's link on the provider's site, and only ever a web address", () => {
    expect(PartLink('/go/Z300001', BASE)).toBe(`${BASE}/go/Z300001`);
    expect(PartLink('https://maker.example/a.pdf', BASE)).toBe('https://maker.example/a.pdf');
    expect(PartLink('javascript:alert(1)', BASE)).toBe(null);
    expect(PartLink('data:text/html,x', BASE)).toBe(null);
    expect(PartLink('/go/Z1', 'not a site')).toBe(null);
  });

  it("shows the store's price and stock while they are fresh, and never an old one", async () => {
    const at = Date.parse('2026-12-24T09:00:00Z');
    const catalogue = { categories: [], parts: [{ ...PART, price: null }] };
    const breaks: [number, number][] = [
      [1, 218.44],
      [10, 147.48],
    ];
    const shown = (checked: string, in_stock: boolean | null) =>
      WithPrices(
        catalogue,
        { gst_included: false, parts: { Z1: { price: 218.44, breaks, in_stock, checked } } },
        at,
      );
    const fresh = shown('2026-12-18T09:00:00Z', true);
    expect(fresh.gst_included).toBe(false);
    expect(fresh.parts[0]).toMatchObject({ price: 218.44, in_stock: true });
    const { PriceTable } = await import('@ziroeda/eeschema/widgets/panel_ziro_parts.js');
    const cells = [...PriceTable(fresh.parts[0]!).matchAll(/<t[dh][^>]*>([^<]*)/g)].map(
      (m) => m[1],
    );
    expect(cells).toEqual(['Qty', 'Price each', '1+', '₹218.44', '10+', '₹147.48']);
    expect(PriceTable({ ...PART, price_breaks: [[1, 5]] })).toBe('');

    expect(shown('2026-12-16T09:00:00Z', true).parts[0]!.price).toBeNull();
    expect(shown('not a date', true).parts[0]!.price).toBeNull();
    expect(shown('2026-12-24T08:00:00Z', null).parts[0]!.in_stock).toBeUndefined();
  });

  it('tells parts on the shelf from parts ordered in, and lists them in that order', async () => {
    const { InStockFirst, stockDetails, stockText } = await import(
      '@ziroeda/eeschema/widgets/panel_ziro_parts.js'
    );
    const part = (mpn: string, in_stock: boolean | null, days?: number, min_qty?: number) =>
      WithPrices(
        { categories: [], parts: [{ ...PART, mpn }] },
        {
          gst_included: false,
          parts: { Z1: { price: 1, breaks: [], in_stock, days, min_qty, checked: '2026-12-24' } },
        },
        Date.parse('2026-12-24T09:00:00Z'),
      ).parts[0]!;
    const parts = [
      part('OUT', false),
      part('UNKNOWN', null),
      part('ORDER', true, 10, 1),
      part('SHELF', true, 1, 21),
      part('ORDER2', true, 10),
    ];
    const order = (q: string) => InStockFirst(parts, q).map((p) => p.mpn);
    expect(order('')).toEqual(['SHELF', 'ORDER', 'ORDER2', 'UNKNOWN', 'OUT']);
    expect(order('out')).toEqual(['OUT', 'SHELF', 'ORDER', 'ORDER2', 'UNKNOWN']);
    expect(parts.map(stockText)).toEqual(['Out of stock', '', 'On order', 'In stock', 'On order']);
    expect(parts.map(stockDetails)).toEqual([
      'Out of stock',
      '',
      'On order, ships in up to 10 days',
      'In stock, ships in 1 day, minimum 21',
      'On order, ships in up to 10 days',
    ]);
  });

  it('lists parts out of stock last, but not the very part asked for', async () => {
    const { OutOfStockLast } = await import('@ziroeda/eeschema/widgets/panel_ziro_parts.js');
    const parts = [
      { ...PART, mpn: 'CPH3225A', in_stock: false },
      { ...PART, mpn: 'CPH3225A-2K', in_stock: true },
      { ...PART, mpn: 'XH311' }, // the store does not say: not known to be out of stock
    ];
    const order = (q: string) => OutOfStockLast(parts, q).map((p) => p.mpn);
    expect(order('')).toEqual(['CPH3225A-2K', 'XH311', 'CPH3225A']);
    expect(order('cph')).toEqual(['CPH3225A-2K', 'XH311', 'CPH3225A']);
    expect(order(' cph3225a ')).toEqual(['CPH3225A', 'CPH3225A-2K', 'XH311']);
  });

  it('finds a symbol by its symbol name when the part number is not a usable one', async () => {
    // the catalogue's symbol_name for a part number with '/' or ',' in it: the file's symbol is R
    const s = source();
    expect((await s.Symbol({ ...PART, mpn: 'R/X,1', symbol_name: 'R' }))?.libId).toBe('ziro:R');
    expect(await s.Symbol({ ...PART, mpn: 'R/X,1' })).toBe(null);
  });

  it('downloads a part into a project with no tables yet, and says what it saved', async () => {
    const error = { value: '' };
    const imported = await source().Import(schFrame(), PART, error);

    expect(error.value).toBe('');
    expect(imported).toEqual({ nickname: 'remote_parts', name: 'R' });
    expect(wxReadFileSync('/demo/RemoteLibrary/symbols/remote_parts.kicad_sym')).not.toBe(null);
    expect(new TextDecoder().decode(wxReadFileSync('/demo/sym-lib-table')!)).toContain(
      'remote_parts',
    );
    const sym = await schFrame().GetLibSymbol(new LIB_ID('remote_parts', 'R'));
    expect(sym?.GetFootprintField().GetText()).toBe('remote_parts:R_0603');
  });
});

describe('the ZIRO Parts list sorts a value by what it is', () => {
  it('reads the SI prefix, so nH comes before µH and mA before A', async () => {
    const { quantity } = await import('@ziroeda/eeschema/widgets/panel_ziro_parts.js');
    const values = ['2.2µH', '2.7nH', '330µH', '1mH'];
    expect([...values].sort((a, b) => quantity(a) - quantity(b))).toEqual([
      '2.7nH',
      '2.2µH',
      '330µH',
      '1mH',
    ]);
    expect(quantity('250mA')).toBeLessThan(quantity('1A'));
    expect(Number.isNaN(quantity(''))).toBe(true);
  });

  it('shows the columns and filters the parts in view are chosen by', async () => {
    const { listColumns, filterTitles } = await import(
      '@ziroeda/eeschema/widgets/panel_ziro_parts.js'
    );
    const { specColumns, specValue } = await import('@ziroeda/eeschema/widgets/ziro_parts.js');
    const resistor = {
      ...PART,
      specs: [
        ['Resistance', '4.7kΩ'],
        ['Tolerance', '±1%'],
        ['Power', '100mW'],
      ] as [string, string][],
    };
    const ic = {
      ...PART,
      specs: [
        ['Description', 'Quad comparator'],
        ['Voltage', '36V'],
      ] as [string, string][],
    };
    // resistors alone: their three specs, no inductor current, nothing blank
    expect(
      listColumns(specColumns([resistor]), [resistor, { ...resistor, in_stock: true }]),
    ).toEqual([
      'Part',
      'Price',
      'Stock',
      'Resistance',
      'Tolerance',
      'Power',
      'Package',
      'Manufacturer',
      'ZIRO Part#',
      'Datasheet',
    ]);
    // a catalogue that knows no price and no stock shows no empty Price or Stock column
    const unpriced = listColumns([], [{ ...resistor, price: null }]);
    expect(unpriced).toEqual(['Part', 'Package', 'Manufacturer', 'ZIRO Part#', 'Datasheet']);
    expect(filterTitles(specColumns([resistor]))).toEqual([
      'Package',
      'Manufacturer',
      'Resistance',
      'Tolerance',
      'Power',
    ]);
    // a description is a column but never a filter; a mixed list has both parts' specs, in order
    expect(specColumns([ic, resistor])).toEqual([
      'Description',
      'Voltage',
      'Resistance',
      'Tolerance',
      'Power',
    ]);
    expect(filterTitles(specColumns([ic]))).toEqual(['Package', 'Manufacturer', 'Voltage']);
    // five specs (CERN's inductors): only the first three become filters, so the row stays one row
    expect(filterTitles(['Value', 'Current', 'DCR', 'Tolerance', 'Voltage'])).toEqual([
      'Package',
      'Manufacturer',
      'Value',
      'Current',
      'DCR',
    ]);
    expect(specValue(resistor, 'Power')).toBe('100mW');
    expect(specValue(ic, 'Power')).toBe('');
    // an older catalogue without specs still reads as an inductor's
    expect(specColumns([{ ...PART, value: '2.2µH', current: '3A', dcr: '', tol: '±20%' }])).toEqual(
      ['Value', 'Rated current', 'Tolerance'],
    );
  });
});

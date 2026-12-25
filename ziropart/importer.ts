// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { ZiroPartCatalog, isGenericOrMissingMpn, type NewComponentInput } from './catalog.js';
import {
  normalizeCurrencyCode,
  normalizeManufacturer,
  normalizeMpn,
  normalizePackageName,
  parsePriceInput,
  sortAndValidatePriceBreaks,
} from './normalize.js';
import type {
  CatalogPartRecord,
  PriceBreak,
  QuarantineRecord,
  SupplierOfferRecord,
  ZiroPartNumber,
} from './types.js';
import { validateOfferRecord } from './validation.js';
import { ZiroPartSequenceAllocator, isValidZiroPartNumber } from './ziro_id.js';

export interface FeedImportResult {
  readonly parts: readonly CatalogPartRecord[];
  readonly importedCount: number;
  readonly quarantinedCount: number;
  readonly quarantined: readonly QuarantineRecord[];
}

export interface RawFeedItem {
  readonly ziropart_part_number?: string;
  readonly ziro_id?: string;
  readonly mpn?: string;
  readonly manufacturer?: string;
  readonly category?: string;
  readonly subcategory?: string;
  readonly package?: string;
  readonly value?: string;
  readonly description?: string;
  readonly symbol_lib_id?: string;
  readonly footprint_lib_id?: string;
  readonly datasheet_url?: string;
  readonly image_url?: string;
  readonly specs?: Readonly<Record<string, string>>;
  readonly currency?: string;
  readonly price_breaks?: readonly PriceBreak[] | string;
  readonly price_1?: string | number;
  readonly price_10?: string | number;
  readonly price_30?: string | number;
  readonly price_100?: string | number;
  readonly stock_qty?: number | string | null;
  readonly stock_verified?: boolean | string;
  readonly is_estimated?: boolean | string;
  readonly updated_at?: string;
  readonly source_id?: string;
  readonly supplier_sku?: string;
  readonly product_url?: string;
}

function parseCsvLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseBool(v: unknown, fallback = false): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'yes') return true;
    if (s === 'false' || s === '0' || s === 'no' || s === '') return false;
  }
  return fallback;
}

function parseStockQty(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number.parseInt(String(v).replace(/,/g, ''), 10);
  if (!Number.isFinite(n) || n < 0 || !Number.isInteger(n)) return Number.NaN;
  return n;
}

function parseBreaksField(
  raw: RawFeedItem,
  defaultCurrency: string,
): { breaks: PriceBreak[]; currency: string; error?: string } {
  let currency = normalizeCurrencyCode(raw.currency, defaultCurrency);
  const collected: PriceBreak[] = [];

  if (typeof raw.price_breaks === 'string' && raw.price_breaks.trim() !== '') {
    try {
      const parsed = JSON.parse(raw.price_breaks) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') {
            const minQty = Number(
              (item as { minQty?: unknown; qty?: unknown }).minQty ??
                (item as { qty?: unknown }).qty,
            );
            const rawUnit =
              (item as { unitPrice?: unknown; price?: unknown }).unitPrice ??
              (item as { price?: unknown }).price;
            const parsedPrice = parsePriceInput(String(rawUnit ?? ''), currency);
            if (!parsedPrice) {
              return {
                breaks: [],
                currency,
                error: `Invalid price break value "${String(rawUnit)}"`,
              };
            }
            currency = parsedPrice.currency;
            collected.push({ minQty, unitPrice: parsedPrice.unitPrice });
          }
        }
      }
    } catch {
      const segments = raw.price_breaks
        .split(/[;|]/)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const seg of segments) {
        const m = /^(\d+)\+?\s*[:=@]\s*(.+)$/.exec(seg);
        if (!m) {
          return { breaks: [], currency, error: `Malformed price break segment "${seg}"` };
        }
        const parsedPrice = parsePriceInput(m[2]!, currency);
        if (!parsedPrice) {
          return { breaks: [], currency, error: `Invalid unit price in "${seg}"` };
        }
        currency = parsedPrice.currency;
        collected.push({ minQty: Number.parseInt(m[1]!, 10), unitPrice: parsedPrice.unitPrice });
      }
    }
  } else if (Array.isArray(raw.price_breaks)) {
    for (const b of raw.price_breaks) {
      const parsedPrice = parsePriceInput(b.unitPrice, currency);
      if (!parsedPrice) {
        return { breaks: [], currency, error: `Invalid price break at qty ${b.minQty}` };
      }
      currency = parsedPrice.currency;
      collected.push({ minQty: b.minQty, unitPrice: parsedPrice.unitPrice });
    }
  }

  const tierEntries: [number, string | number | undefined][] = [
    [1, raw.price_1],
    [10, raw.price_10],
    [30, raw.price_30],
    [100, raw.price_100],
  ];
  for (const [qty, val] of tierEntries) {
    if (val === undefined || val === null || String(val).trim() === '') continue;
    const parsedPrice = parsePriceInput(val, currency);
    if (!parsedPrice) {
      return { breaks: [], currency, error: `Invalid tier ${qty}+ price "${String(val)}"` };
    }
    currency = parsedPrice.currency;
    collected.push({ minQty: qty, unitPrice: parsedPrice.unitPrice });
  }

  try {
    return { breaks: sortAndValidatePriceBreaks(collected), currency };
  } catch (err) {
    return {
      breaks: [],
      currency,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function importNormalizedItems(
  items: readonly RawFeedItem[],
  options: {
    catalog?: ZiroPartCatalog;
    allocator?: ZiroPartSequenceAllocator;
    defaultSourceId?: string;
    defaultCurrency?: string;
    importedAt?: string;
  } = {},
): FeedImportResult {
  const defaultSourceId = options.defaultSourceId ?? 'catalog-import';
  const defaultCurrency = normalizeCurrencyCode(options.defaultCurrency, 'USD');
  const importedAt = options.importedAt ?? new Date().toISOString();
  const targetCatalog =
    options.catalog ?? new ZiroPartCatalog(options.allocator ?? new ZiroPartSequenceAllocator(1n));

  const registeredParts = new Map<ZiroPartNumber, CatalogPartRecord>();
  const quarantined: QuarantineRecord[] = [];
  let importedCount = 0;

  for (const raw of items) {
    const mpn = (raw.mpn ?? '').trim();
    const manufacturer = (raw.manufacturer ?? '').trim();
    if (!mpn || isGenericOrMissingMpn(mpn)) {
      quarantined.push({
        reason: 'missing_mpn',
        details: 'Catalog row missing valid manufacturer part number (MPN)',
        sourceId: raw.source_id ?? defaultSourceId,
        rawRow: raw as unknown as Record<string, unknown>,
        createdAt: importedAt,
      });
      continue;
    }

    const normMpn = normalizeMpn(mpn);
    const normMfr = normalizeManufacturer(manufacturer || 'Unassigned');

    const parsedBreaks = parseBreaksField(raw, defaultCurrency);
    if (parsedBreaks.error) {
      quarantined.push({
        reason: 'invalid_price_breaks',
        details: `${mpn}: ${parsedBreaks.error}`,
        sourceId: raw.source_id ?? defaultSourceId,
        rawRow: raw as unknown as Record<string, unknown>,
        createdAt: importedAt,
      });
      continue;
    }

    const stockQty = parseStockQty(raw.stock_qty);
    if (stockQty !== null && Number.isNaN(stockQty)) {
      quarantined.push({
        reason: 'invalid_stock',
        details: `${mpn}: Invalid stock quantity "${String(raw.stock_qty)}"`,
        sourceId: raw.source_id ?? defaultSourceId,
        rawRow: raw as unknown as Record<string, unknown>,
        createdAt: importedAt,
      });
      continue;
    }

    const stockVerified = parseBool(raw.stock_verified, false) && stockQty !== null;
    const updatedAt = raw.updated_at?.trim() || importedAt;
    const isEstimated = parseBool(raw.is_estimated, false);
    const sourceId = raw.source_id?.trim() || defaultSourceId;
    const skuKey = raw.supplier_sku?.trim() || normMpn;

    const candidateOffer: SupplierOfferRecord = {
      offerId: `${sourceId}:${skuKey}`,
      ziroId: 'ZP-000001',
      sourceId,
      ...(raw.supplier_sku ? { supplierSku: raw.supplier_sku.trim() } : {}),
      ...(raw.product_url ? { productUrl: raw.product_url.trim() } : {}),
      matchSource: 'import',
      currency: parsedBreaks.currency,
      priceBreaks: parsedBreaks.breaks,
      stockQty,
      stockVerified,
      isEstimated,
      needsReview: false,
      updatedAt,
      fetchedAt: importedAt,
    };

    if (candidateOffer.priceBreaks.length > 0 || candidateOffer.stockQty !== null) {
      const check = validateOfferRecord(candidateOffer);
      if (!check.ok) {
        quarantined.push({
          reason: 'validation_failed',
          details: `${mpn}: ${check.reason ?? 'unknown validation error'}`,
          sourceId,
          rawRow: raw as unknown as Record<string, unknown>,
          createdAt: importedAt,
        });
        continue;
      }
    }

    const hasOfferData = candidateOffer.priceBreaks.length > 0 || stockVerified;
    const explicitPartNum = raw.ziropart_part_number ?? raw.ziro_id;
    const input: NewComponentInput = {
      ...(isValidZiroPartNumber(explicitPartNum) ? { ziropartPartNumber: explicitPartNum } : {}),
      mpn,
      normalizedMpn: normMpn,
      manufacturer: manufacturer || 'Unassigned',
      normalizedManufacturer: normMfr,
      category: raw.category?.trim() || 'Uncategorized',
      ...(raw.subcategory?.trim() ? { subcategory: raw.subcategory.trim() } : {}),
      packageName: normalizePackageName(raw.package ?? '') || (raw.package?.trim() ?? ''),
      ...(raw.value?.trim() ? { value: raw.value.trim() } : {}),
      description: raw.description?.trim() || '',
      symbolLibId: raw.symbol_lib_id?.trim() || 'Device:R',
      footprintLibId: raw.footprint_lib_id?.trim() || '',
      ...(raw.datasheet_url?.trim() ? { datasheetUrl: raw.datasheet_url.trim() } : {}),
      ...(raw.image_url?.trim() ? { imageUrl: raw.image_url.trim() } : {}),
      specs: raw.specs ?? {},
      offers: hasOfferData ? [candidateOffer] : [],
    };

    const registered = targetCatalog.registerComponent(input);
    registeredParts.set(registered.ziropartPartNumber, registered);
    importedCount++;
  }

  return {
    parts: [...registeredParts.values()],
    importedCount,
    quarantinedCount: quarantined.length,
    quarantined,
  };
}

const HEADER_ALIASES: Readonly<Record<string, keyof RawFeedItem>> = {
  ziropart_part_number: 'ziropart_part_number',
  ziropart: 'ziropart_part_number',
  part_number: 'ziropart_part_number',
  ziro_id: 'ziro_id',
  ziroid: 'ziro_id',
  mpn: 'mpn',
  'manufacturer part number': 'mpn',
  manufacturer_part_number: 'mpn',
  'part number': 'mpn',
  manufacturer: 'manufacturer',
  mfr: 'manufacturer',
  mfg: 'manufacturer',
  category: 'category',
  subcategory: 'subcategory',
  package: 'package',
  case: 'package',
  value: 'value',
  description: 'description',
  desc: 'description',
  symbol: 'symbol_lib_id',
  symbol_lib_id: 'symbol_lib_id',
  footprint: 'footprint_lib_id',
  footprint_lib_id: 'footprint_lib_id',
  datasheet: 'datasheet_url',
  datasheet_url: 'datasheet_url',
  image: 'image_url',
  image_url: 'image_url',
  currency: 'currency',
  price_breaks: 'price_breaks',
  price_1: 'price_1',
  '1+': 'price_1',
  'qty 1': 'price_1',
  price_10: 'price_10',
  '10+': 'price_10',
  'qty 10': 'price_10',
  price_30: 'price_30',
  '30+': 'price_30',
  'qty 30': 'price_30',
  price_100: 'price_100',
  '100+': 'price_100',
  'qty 100': 'price_100',
  stock: 'stock_qty',
  stock_qty: 'stock_qty',
  stock_verified: 'stock_verified',
  is_estimated: 'is_estimated',
  updated_at: 'updated_at',
  source_id: 'source_id',
  supplier_sku: 'supplier_sku',
  distpn: 'supplier_sku',
  product_url: 'product_url',
};

/**
 * Parses permitted CSV/TSV or JSON catalog feed content into normalized ZiroPart
 * records and quarantined validation failures. Supports standard headers as well
 * as common BOM/distributor quote columns (`1+`, `10+`, `30+`, `100+`, `MPN`).
 */
export function parseCatalogFeed(
  content: string,
  options: {
    format?: 'auto' | 'csv' | 'tsv' | 'json';
    catalog?: ZiroPartCatalog;
    allocator?: ZiroPartSequenceAllocator;
    defaultSourceId?: string;
    defaultCurrency?: string;
    importedAt?: string;
  } = {},
): FeedImportResult {
  const trimmed = content.trim();
  if (!trimmed) {
    return { parts: [], importedCount: 0, quarantinedCount: 0, quarantined: [] };
  }

  const fmt =
    options.format && options.format !== 'auto'
      ? options.format
      : trimmed.startsWith('[') || trimmed.startsWith('{')
        ? 'json'
        : trimmed.split(/\r?\n/)[0]?.includes('\t')
          ? 'tsv'
          : 'csv';

  if (fmt === 'json') {
    const parsed = JSON.parse(trimmed) as unknown;
    const rows = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { items?: unknown }).items)
        ? (parsed as { items: unknown[] }).items
        : [];
    return importNormalizedItems(rows as RawFeedItem[], options);
  }

  const delimiter = fmt === 'tsv' ? '\t' : ',';
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    return { parts: [], importedCount: 0, quarantinedCount: 0, quarantined: [] };
  }

  const headers = parseCsvLine(lines[0]!, delimiter).map((h) => h.toLowerCase());
  const rows: RawFeedItem[] = [];

  for (let r = 1; r < lines.length; r++) {
    const cells = parseCsvLine(lines[r]!, delimiter);
    const obj: Record<string, unknown> = {};
    const extraSpecs: Record<string, string> = {};
    for (let c = 0; c < headers.length; c++) {
      const header = headers[c]!;
      const value = cells[c] ?? '';
      if (!value) continue;
      const mapped = HEADER_ALIASES[header];
      if (mapped) {
        obj[mapped] = value;
      } else if (header.startsWith('spec:') || header.startsWith('spec_')) {
        extraSpecs[header.slice(5)] = value;
      }
    }
    if (Object.keys(extraSpecs).length > 0) {
      obj.specs = extraSpecs;
    }
    rows.push(obj as RawFeedItem);
  }

  return importNormalizedItems(rows, options);
}

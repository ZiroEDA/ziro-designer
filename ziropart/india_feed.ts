// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type { ZiroPartCatalog } from './catalog.js';
import { divideDecimals, normalizeDecimalString } from './decimal.js';
import type {
  GstStatus,
  ShippingStatus,
  StockStatus,
  SupplierProductCandidate,
} from './india_types.js';

export interface IndianFeedParseResult {
  readonly offers: readonly SupplierProductCandidate[];
  readonly rejectedCount: number;
  readonly errors: readonly string[];
}

function parseCsvRow(line: string, delimiter: string): string[] {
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

function safePositiveDecimal(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  const cleaned = String(raw)
    .replace(/[₹,\s]/g, '')
    .trim();
  if (!cleaned) return null;
  try {
    const norm = normalizeDecimalString(cleaned);
    if (norm === '0' || norm.startsWith('-')) return null;
    return norm;
  } catch {
    return null;
  }
}

function normalizeStockStatus(raw: unknown): StockStatus {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (s === 'in_stock' || s === 'instock' || s === 'in stock' || s === 'available') {
    return 'in_stock';
  }
  if (s === 'out_of_stock' || s === 'outofstock' || s === 'out of stock' || s === 'unavailable') {
    return 'out_of_stock';
  }
  if (s === 'low_stock' || s === 'low stock' || s === 'limited') {
    return 'low_stock';
  }
  return 'unknown';
}

function normalizeGstStatus(raw: unknown): GstStatus {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (s === 'included' || s === 'incl' || s === 'yes') return 'included';
  if (s === 'excluded' || s === 'excl' || s === 'no') return 'excluded';
  return 'unknown';
}

function normalizeShippingStatus(raw: unknown): ShippingStatus {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase();
  if (s === 'included' || s === 'free' || s === 'yes') return 'included';
  if (s === 'excluded' || s === 'extra' || s === 'no') return 'excluded';
  return 'unknown';
}

const SUPPLIER_NAMES: Readonly<Record<string, string>> = {
  robu: 'Robu.in',
  robopro: 'Robopro.in',
  sparerobo: 'SpareRobo.com',
  electronicscomp: 'ElectronicsComp',
  ktron: 'KTRON',
  quartzcomponents: 'Quartz Components',
  element14: 'element14 India',
  lioncircuits: 'LionCircuits',
};

/**
 * Parses an authorized Indian supplier CSV, TSV, or JSON feed into validated
 * INR SupplierProductCandidate records. Rejects non-INR currencies, missing/zero
 * prices, and empty titles instead of fabricating fallback prices.
 */
export function parseIndianSupplierFeed(
  content: string,
  options: {
    defaultSupplierId?: string;
    defaultSupplierName?: string;
    nowIso?: string;
  } = {},
): IndianFeedParseResult {
  const trimmed = content.trim();
  if (!trimmed) return { offers: [], rejectedCount: 0, errors: [] };

  const defaultSupplierId = (options.defaultSupplierId ?? 'manual-in-feed').trim().toLowerCase();
  const defaultSupplierName =
    options.defaultSupplierName ?? SUPPLIER_NAMES[defaultSupplierId] ?? defaultSupplierId;
  const nowIso = options.nowIso ?? new Date().toISOString();

  let rawRows: Record<string, unknown>[] = [];
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        rawRows = parsed.filter((r): r is Record<string, unknown> =>
          Boolean(r && typeof r === 'object'),
        );
      } else if (
        parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { items?: unknown }).items)
      ) {
        rawRows = (parsed as { items: unknown[] }).items.filter((r): r is Record<string, unknown> =>
          Boolean(r && typeof r === 'object'),
        );
      } else {
        return {
          offers: [],
          rejectedCount: 1,
          errors: ['JSON feed must be an array or { items: [] }.'],
        };
      }
    } catch (err) {
      return {
        offers: [],
        rejectedCount: 1,
        errors: [`Invalid JSON feed: ${err instanceof Error ? err.message : String(err)}`],
      };
    }
  } else {
    const delimiter = trimmed.split(/\r?\n/)[0]?.includes('\t') ? '\t' : ',';
    const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length < 2) {
      return {
        offers: [],
        rejectedCount: 0,
        errors: ['CSV/TSV feed must contain a header and at least one row.'],
      };
    }
    const headers = parseCsvRow(lines[0]!, delimiter).map((h) =>
      h.toLowerCase().replace(/\s+/g, '_'),
    );
    for (let i = 1; i < lines.length; i++) {
      const cells = parseCsvRow(lines[i]!, delimiter);
      const obj: Record<string, unknown> = {};
      for (let c = 0; c < headers.length; c++) {
        const key = headers[c]!;
        if (cells[c] !== undefined && cells[c] !== '') obj[key] = cells[c];
      }
      rawRows.push(obj);
    }
  }

  const offers: SupplierProductCandidate[] = [];
  const errors: string[] = [];
  let rejectedCount = 0;

  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i]!;
    const currency = String(row.currency ?? 'INR')
      .trim()
      .toUpperCase();
    if (currency !== 'INR') {
      rejectedCount++;
      errors.push(`Row ${i + 1}: rejected non-INR currency "${currency}" in India feed.`);
      continue;
    }

    const country = String(row.country ?? 'IN')
      .trim()
      .toUpperCase();
    if (country !== 'IN') {
      rejectedCount++;
      errors.push(`Row ${i + 1}: rejected non-India supplier country "${country}".`);
      continue;
    }

    const mpn = String(row.mpn ?? row.manufacturer_part_number ?? '').trim() || undefined;
    const value = String(row.value ?? '').trim() || undefined;
    const title = String(row.title ?? row.name ?? row.description ?? mpn ?? value ?? '').trim();
    if (!title) {
      rejectedCount++;
      errors.push(`Row ${i + 1}: missing product title, MPN, or value.`);
      continue;
    }

    const packPriceRaw =
      row.pack_price ??
      row.packPrice ??
      row.price_1 ??
      row.price ??
      row.unit_price ??
      row.unitPrice;
    const packPrice = safePositiveDecimal(packPriceRaw);
    if (!packPrice) {
      rejectedCount++;
      errors.push(`Row ${i + 1} (${title}): missing or non-positive INR price.`);
      continue;
    }

    const parsedPackQty = Number.parseInt(String(row.pack_qty ?? row.packQty ?? '1'), 10);
    const packQty = Number.isFinite(parsedPackQty) && parsedPackQty >= 1 ? parsedPackQty : 1;
    const parsedMoq = Number.parseInt(String(row.moq ?? '1'), 10);
    const moq = Number.isFinite(parsedMoq) && parsedMoq >= 1 ? parsedMoq : 1;
    const unitPrice = divideDecimals(packPrice, String(packQty), 6);

    const supplierId = String(row.supplier_id ?? row.supplierId ?? defaultSupplierId)
      .trim()
      .toLowerCase();
    const supplierName = String(
      row.supplier_name ?? row.supplierName ?? SUPPLIER_NAMES[supplierId] ?? defaultSupplierName,
    ).trim();

    const stockQtyNum =
      row.stock_qty !== undefined && row.stock_qty !== null && String(row.stock_qty).trim() !== ''
        ? Number.parseInt(String(row.stock_qty), 10)
        : null;
    const stockQty =
      stockQtyNum !== null && Number.isFinite(stockQtyNum) && stockQtyNum >= 0 ? stockQtyNum : null;

    offers.push({
      supplierId,
      supplierName,
      country: 'IN',
      supplierSku: String(row.supplier_sku ?? row.supplierSku ?? row.sku ?? '').trim(),
      productUrl: String(row.product_url ?? row.productUrl ?? '').trim(),
      title,
      category: String(row.category ?? '').trim() || undefined,
      manufacturer: String(row.manufacturer ?? row.mfr ?? row.brand ?? '').trim() || undefined,
      mpn,
      value,
      packageName: String(row.package ?? row.packageName ?? '').trim() || undefined,
      footprint: String(row.footprint ?? row.footprint_lib_id ?? '').trim() || undefined,
      voltageRating: String(row.voltage_rating ?? row.voltageRating ?? '').trim() || undefined,
      currency: 'INR',
      packPrice,
      packQty,
      unitPrice,
      moq,
      stockStatus: normalizeStockStatus(
        row.stock_status ?? row.stockStatus ?? (stockQty && stockQty > 0 ? 'in_stock' : 'unknown'),
      ),
      stockQty,
      gstStatus: normalizeGstStatus(row.gst_status ?? row.gstStatus),
      shippingStatus: normalizeShippingStatus(row.shipping_status ?? row.shippingStatus),
      lastCheckedUtc: String(row.last_checked_utc ?? row.updated_at ?? nowIso).trim() || nowIso,
      sourceNotes: String(row.source_notes ?? 'Authorized imported INR feed').trim(),
    });
  }

  return { offers, rejectedCount, errors };
}

/**
 * Extracts INR offers already present in the ZIROPART catalog so authorized
 * INR catalog imports automatically participate in the India BOM Price Engine.
 */
export function extractInrOffersFromCatalog(catalog: ZiroPartCatalog): SupplierProductCandidate[] {
  const out: SupplierProductCandidate[] = [];
  for (const part of catalog.getAllParts()) {
    for (const offer of part.offers) {
      if (offer.currency.toUpperCase() !== 'INR') continue;
      const firstBreak = offer.priceBreaks[0];
      if (!firstBreak) continue;
      out.push({
        supplierId: offer.sourceId,
        supplierName: SUPPLIER_NAMES[offer.sourceId] ?? offer.sourceId,
        country: 'IN',
        supplierSku: offer.supplierSku ?? part.ziropartPartNumber,
        productUrl: offer.productUrl ?? '',
        title: part.description || `${part.value ?? ''} ${part.mpn}`.trim(),
        category: part.category,
        manufacturer: part.manufacturer,
        mpn: part.mpn,
        value: part.value,
        packageName: part.packageName,
        footprint: part.footprintLibId,
        currency: 'INR',
        packPrice: firstBreak.unitPrice,
        packQty: 1,
        unitPrice: firstBreak.unitPrice,
        moq: firstBreak.minQty || 1,
        priceBreaks: offer.priceBreaks,
        stockStatus: offer.stockVerified
          ? (offer.stockQty ?? 0) > 0
            ? 'in_stock'
            : 'out_of_stock'
          : 'unknown',
        stockQty: offer.stockQty,
        gstStatus: 'unknown',
        shippingStatus: 'unknown',
        lastCheckedUtc: offer.updatedAt,
      });
    }
  }
  return out;
}

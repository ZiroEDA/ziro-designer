// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { addDecimals, divideDecimals, formatCurrencyAmount, multiplyDecimals } from './decimal.js';
import {
  INDIA_PRICING_CONFIG,
  INDIA_UNAVAILABLE_MESSAGE,
  type ComponentMatchSpec,
  type IndianBomProcurementLine,
  type IndianBomSummary,
  type ProcurementCostBreakdown,
  type SupplierCostSummary,
  type SupplierProductCandidate,
  type SupportedCountry,
} from './india_types.js';
import { rankMatchedOffers } from './matcher.js';
import { selectPriceBreak } from './price_break.js';

export const DEFAULT_INDIA_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Formats an exact decimal string in INR with the ₹ symbol.
 */
export function formatInr(value: string | null | undefined, minDecimals = 2): string {
  if (!value) return '—';
  const formatted = formatCurrencyAmount(value, minDecimals, 4);
  return `₹${formatted}`;
}

/**
 * Calculates unit vs pack-based procurement cost using exact fixed-point decimal math.
 *
 * Example: pack of 10 resistors for ₹20, BOM requires 15 resistors:
 *   unitPrice = 20 / 10 = ₹2
 *   purchasePacks = ceil(15 / 10) = 2
 *   procurementCost = 2 * ₹20 = ₹40
 */
export function calculateProcurementCost(options: {
  readonly requiredQty: number;
  readonly packPrice: string | null;
  readonly packQty: number;
  readonly moq?: number;
  readonly currency?: string;
  readonly priceBreaks?: readonly { readonly minQty: number; readonly unitPrice: string }[];
}): ProcurementCostBreakdown {
  const currency = (options.currency ?? 'INR').toUpperCase();
  const safeRequired = Math.max(0, Math.floor(options.requiredQty));
  const safePackQty = Math.max(1, Math.floor(options.packQty || 1));
  const safeMoq = Math.max(1, Math.floor(options.moq || 1));
  const effectiveQty = Math.max(safeRequired, safeMoq);

  if (options.priceBreaks && options.priceBreaks.length > 0 && safePackQty === 1) {
    const selected = selectPriceBreak(options.priceBreaks, effectiveQty);
    if (selected) {
      const unitPrice = selected.unitPrice;
      const procurementCost = multiplyDecimals(unitPrice, String(effectiveQty));
      return {
        requiredQty: safeRequired,
        packQty: 1,
        purchasePacks: effectiveQty,
        purchaseQty: effectiveQty,
        unitPrice,
        packPrice: unitPrice,
        procurementCost,
        currency,
      };
    }
  }

  if (!options.packPrice) {
    return {
      requiredQty: safeRequired,
      packQty: safePackQty,
      purchasePacks: 0,
      purchaseQty: 0,
      unitPrice: null,
      packPrice: null,
      procurementCost: null,
      currency,
    };
  }

  const purchasePacks = Math.ceil(effectiveQty / safePackQty);
  const purchaseQty = purchasePacks * safePackQty;
  const unitPrice = divideDecimals(options.packPrice, String(safePackQty), 6);
  const procurementCost = multiplyDecimals(options.packPrice, String(purchasePacks));

  return {
    requiredQty: safeRequired,
    packQty: safePackQty,
    purchasePacks,
    purchaseQty,
    unitPrice,
    packPrice: options.packPrice,
    procurementCost,
    currency,
  };
}

export interface IndianBomLineInput {
  readonly refs: string;
  readonly quantity: number;
  readonly value?: string;
  readonly footprint?: string;
  readonly packageName?: string;
  readonly manufacturer?: string;
  readonly mpn?: string;
  readonly category?: string;
  readonly voltageRating?: string;
  readonly supplierSku?: string;
  readonly completeness?: 'Complete' | 'Partially Complete' | 'Insufficient Specifications';
  readonly ziroPartNumber?: string | null;
  readonly dnp?: boolean;
  readonly excludeFromBom?: boolean;
}

/**
 * Evaluates a BOM using country-aware supplier pricing.
 * When `country === 'IN'`, ONLY Indian suppliers with INR pricing are eligible.
 * Foreign supplier prices are strictly excluded (never converted into fake INR local prices).
 */
export function evaluateIndianBomCost(options: {
  readonly rows: readonly IndianBomLineInput[];
  readonly offers: readonly SupplierProductCandidate[];
  readonly country?: SupportedCountry;
  readonly cacheTtlMs?: number;
  readonly nowMs?: number;
}): IndianBomSummary {
  const country: SupportedCountry = options.country ?? 'IN';
  const currency = country === 'IN' ? INDIA_PRICING_CONFIG.currency : 'USD';
  const cacheTtlMs = options.cacheTtlMs ?? DEFAULT_INDIA_CACHE_TTL_MS;
  const nowMs = options.nowMs ?? Date.now();

  const eligibleOffers = options.offers.filter((offer) => {
    if (country === 'IN') {
      return offer.country.toUpperCase() === 'IN' && offer.currency.toUpperCase() === 'INR';
    }
    return true;
  });

  const lines: IndianBomProcurementLine[] = [];
  const bySupplier = new Map<
    string,
    { supplierName: string; lineCount: number; totalCost: string; currency: string }
  >();

  let totalComponentCost = '0';
  let anyPriced = false;
  let totalRequiredQty = 0;
  let pricedLineCount = 0;
  let unavailableLineCount = 0;
  let dnpLineCount = 0;
  let staleLineCount = 0;
  let needsConfirmationCount = 0;

  for (const row of options.rows) {
    if (row.excludeFromBom) continue;
    const componentName = row.value?.trim() || row.mpn?.trim() || row.refs;
    const isDnp = Boolean(row.dnp);

    if (isDnp) {
      dnpLineCount++;
      lines.push({
        refs: row.refs,
        componentName,
        value: row.value ?? '',
        manufacturer: row.manufacturer ?? '',
        mpn: row.mpn ?? '',
        footprint: row.footprint ?? '',
        category: row.category ?? '',
        ziropartPartNumber: row.ziroPartNumber ?? null,
        requiredQty: row.quantity,
        dnp: true,
        supplierId: null,
        supplierName: null,
        supplierSku: null,
        productUrl: null,
        currency,
        unitPrice: null,
        packPrice: null,
        packQty: 1,
        purchasePacks: 0,
        purchaseQty: 0,
        procurementCost: null,
        stockStatus: 'unknown',
        gstStatus: 'unknown',
        shippingStatus: 'unknown',
        matchConfidence: 'No Match',
        retrievalStatus: 'INCOMPLETE_BOM_DATA',
        matchReasons: [],
        needsUserConfirmation: false,
        lastCheckedUtc: null,
        isStale: false,
        unavailableMessage: null,
        alternatives: [],
      });
      continue;
    }

    totalRequiredQty += row.quantity;

    if (row.completeness === 'Insufficient Specifications') {
      unavailableLineCount++;
      lines.push({
        refs: row.refs,
        componentName,
        value: row.value ?? '',
        manufacturer: row.manufacturer ?? '',
        mpn: row.mpn ?? '',
        footprint: row.footprint ?? '',
        category: row.category ?? '',
        ziropartPartNumber: row.ziroPartNumber ?? null,
        requiredQty: row.quantity,
        dnp: false,
        supplierId: null,
        supplierName: null,
        supplierSku: null,
        productUrl: null,
        currency,
        unitPrice: null,
        packPrice: null,
        packQty: 1,
        purchasePacks: 0,
        purchaseQty: 0,
        procurementCost: null,
        stockStatus: 'unknown',
        gstStatus: 'unknown',
        shippingStatus: 'unknown',
        matchConfidence: 'No Match',
        retrievalStatus: 'INCOMPLETE_BOM_DATA',
        matchReasons: [],
        needsUserConfirmation: true,
        lastCheckedUtc: null,
        isStale: false,
        unavailableMessage: 'Insufficient Specifications',
        alternatives: [],
      });
      continue;
    }

    const spec: ComponentMatchSpec = {
      ziroPartNumber: row.ziroPartNumber ?? undefined,
      reference: row.refs,
      name: componentName,
      category: row.category,
      manufacturer: row.manufacturer,
      mpn: row.mpn,
      supplierSku: row.supplierSku,
      value: row.value,
      footprint: row.footprint,
      packageName: row.packageName ?? row.footprint,
      voltageRating: row.voltageRating,
    };

    const matches = rankMatchedOffers(spec, eligibleOffers);
    const best = matches[0];

    if (
      !best ||
      (!best.product.packPrice &&
        (!best.product.priceBreaks || best.product.priceBreaks.length === 0))
    ) {
      unavailableLineCount++;
      lines.push({
        refs: row.refs,
        componentName,
        value: row.value ?? '',
        manufacturer: row.manufacturer ?? '',
        mpn: row.mpn ?? '',
        footprint: row.footprint ?? '',
        category: row.category ?? '',
        ziropartPartNumber: row.ziroPartNumber ?? null,
        requiredQty: row.quantity,
        dnp: false,
        supplierId: best?.product.supplierId ?? null,
        supplierName: best?.product.supplierName ?? null,
        supplierSku: best?.product.supplierSku ?? null,
        productUrl: best?.product.productUrl ?? null,
        currency,
        unitPrice: null,
        packPrice: null,
        packQty: best?.product.packQty ?? 1,
        purchasePacks: 0,
        purchaseQty: 0,
        procurementCost: null,
        stockStatus: best?.product.stockStatus ?? 'unknown',
        gstStatus: best?.product.gstStatus ?? 'unknown',
        shippingStatus: best?.product.shippingStatus ?? 'unknown',
        matchConfidence: best?.match.confidence ?? 'No Match',
        retrievalStatus: best ? 'PRICE_UNAVAILABLE' : 'NO_MATCH',
        matchReasons: best?.match.reasons ?? [],
        needsUserConfirmation: best?.match.needsUserConfirmation ?? false,
        lastCheckedUtc: best?.product.lastCheckedUtc ?? null,
        isStale: false,
        unavailableMessage:
          country === 'IN'
            ? INDIA_UNAVAILABLE_MESSAGE
            : 'Supplier pricing is currently unavailable for this component.',
        alternatives: matches.slice(1),
      });
      continue;
    }

    const p = best.product;
    const cost = calculateProcurementCost({
      requiredQty: row.quantity,
      packPrice: p.packPrice,
      packQty: p.packQty,
      moq: p.moq,
      currency: p.currency,
      priceBreaks: p.priceBreaks,
    });

    const checkedMs = Date.parse(p.lastCheckedUtc);
    const isStale = !Number.isNaN(checkedMs) && nowMs - checkedMs > cacheTtlMs;
    if (isStale) staleLineCount++;
    if (best.match.needsUserConfirmation) needsConfirmationCount++;

    if (cost.procurementCost !== null) {
      totalComponentCost = addDecimals(totalComponentCost, cost.procurementCost);
      anyPriced = true;
      pricedLineCount++;

      const prev = bySupplier.get(p.supplierId) ?? {
        supplierName: p.supplierName,
        lineCount: 0,
        totalCost: '0',
        currency: p.currency,
      };
      bySupplier.set(p.supplierId, {
        supplierName: p.supplierName,
        lineCount: prev.lineCount + 1,
        totalCost: addDecimals(prev.totalCost, cost.procurementCost),
        currency: p.currency,
      });
    } else {
      unavailableLineCount++;
    }

    lines.push({
      refs: row.refs,
      componentName,
      value: row.value ?? '',
      manufacturer: row.manufacturer || p.manufacturer || '',
      mpn: row.mpn || p.mpn || '',
      footprint: row.footprint ?? '',
      category: row.category || p.category || '',
      ziropartPartNumber: row.ziroPartNumber ?? null,
      requiredQty: row.quantity,
      dnp: false,
      supplierId: p.supplierId,
      supplierName: p.supplierName,
      supplierSku: p.supplierSku,
      productUrl: p.productUrl,
      currency: p.currency,
      unitPrice: cost.unitPrice,
      packPrice: cost.packPrice,
      packQty: cost.packQty,
      purchasePacks: cost.purchasePacks,
      purchaseQty: cost.purchaseQty,
      procurementCost: cost.procurementCost,
      stockStatus: p.stockStatus,
      gstStatus: p.gstStatus,
      shippingStatus: p.shippingStatus,
      matchConfidence: best.match.confidence,
      retrievalStatus: isStale
        ? 'STALE_PRICE'
        : best.match.confidence === 'Exact Match' && p.stockStatus === 'in_stock'
          ? 'VERIFIED_PRICE'
          : 'ESTIMATED_PRICE',
      matchReasons: best.match.reasons,
      needsUserConfirmation: best.match.needsUserConfirmation,
      lastCheckedUtc: p.lastCheckedUtc,
      isStale,
      unavailableMessage: null,
      alternatives: matches.slice(1),
    });
  }

  const supplierBreakdown: SupplierCostSummary[] = [...bySupplier.entries()].map(
    ([supplierId, v]) => ({
      supplierId,
      supplierName: v.supplierName,
      lineCount: v.lineCount,
      totalCost: formatCurrencyAmount(v.totalCost, 2, 4),
      currency: v.currency,
    }),
  );

  return {
    country,
    currency,
    lines,
    totalComponentCost: anyPriced ? formatCurrencyAmount(totalComponentCost, 2, 4) : null,
    totalRequiredQty,
    pricedLineCount,
    unavailableLineCount,
    dnpLineCount,
    staleLineCount,
    needsConfirmationCount,
    supplierBreakdown,
    isPartial: unavailableLineCount > 0,
    gstNote: 'GST is not added unless explicitly verified on the supplier listing.',
    shippingNote: 'Shipping charges are excluded from the component subtotal.',
  };
}

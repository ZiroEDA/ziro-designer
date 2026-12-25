// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { evaluateFreshness } from './freshness.js';
import {
  buildSupportedPriceTiers,
  computeExtendedPrice,
  convertCurrencyAmount,
  selectPriceBreak,
} from './price_break.js';
import type {
  AdminLinePrice,
  CatalogPartRecord,
  CurrencyConversionRate,
  PublicCatalogPart,
  PublicLinePrice,
  PublicPriceStatus,
  SourceConfig,
  SupplierOfferRecord,
} from './types.js';

const FORBIDDEN_PUBLIC_KEYS = new Set([
  'sourceId',
  'source_id',
  'supplierSku',
  'supplier_sku',
  'productUrl',
  'product_url',
  'matchSource',
  'match_source',
  'rawRef',
  'raw_ref',
  'offers',
]);

/**
 * Picks the best valid non-quarantined offer for pricing. Prefers verified fresh
 * offers over stale/estimated ones, and lower price among equivalent fresh offers.
 */
export function selectPrimaryOffer(
  part: CatalogPartRecord,
  sourcesById: ReadonlyMap<string, SourceConfig>,
  nowMs: number = Date.now(),
): { offer: SupplierOfferRecord; source?: SourceConfig } | null {
  const candidates = part.offers.filter((o) => {
    const src = sourcesById.get(o.sourceId);
    if (src && !src.enabled) return false;
    return !o.needsReview && o.priceBreaks.length > 0;
  });

  if (candidates.length === 0) {
    // Fall back to any offer bearing stock/needsReview metadata when no price breaks qualify
    const anyOffer = part.offers.find((o) => {
      const src = sourcesById.get(o.sourceId);
      return !src || src.enabled;
    });
    return anyOffer ? { offer: anyOffer, source: sourcesById.get(anyOffer.sourceId) } : null;
  }

  candidates.sort((a, b) => {
    const sa = sourcesById.get(a.sourceId);
    const sb = sourcesById.get(b.sourceId);
    const fa = evaluateFreshness(a.updatedAt, nowMs, sa?.ttlPriceS);
    const fb = evaluateFreshness(b.updatedAt, nowMs, sb?.ttlPriceS);
    const rank = (s: string) => (s === 'fresh' ? 0 : s === 'stale' ? 1 : 2);
    const dr = rank(fa.status) - rank(fb.status);
    if (dr !== 0) return dr;
    if (a.isEstimated !== b.isEstimated) return a.isEstimated ? 1 : -1;
    const pa = Number.parseFloat(a.priceBreaks[0]?.unitPrice ?? '999999');
    const pb = Number.parseFloat(b.priceBreaks[0]?.unitPrice ?? '999999');
    return pa - pb;
  });

  const best = candidates[0]!;
  return { offer: best, source: sourcesById.get(best.sourceId) };
}

function resolveAttribution(source?: SourceConfig): string | undefined {
  if (!source || !source.showAttribution || !source.attributionText) {
    return undefined;
  }
  return source.attributionText;
}

export function toPublicCatalogPart(
  part: CatalogPartRecord,
  options: {
    targetCurrency?: string;
    fxRates?: readonly CurrencyConversionRate[];
    sources?: ReadonlyMap<string, SourceConfig>;
    nowMs?: number;
  } = {},
): PublicCatalogPart {
  const targetCurrency = (options.targetCurrency ?? 'USD').toUpperCase();
  const fxRates = options.fxRates ?? [];
  const sources = options.sources ?? new Map<string, SourceConfig>();
  const nowMs = options.nowMs ?? Date.now();

  const picked = selectPrimaryOffer(part, sources, nowMs);
  if (!picked) {
    return {
      ziroId: part.ziroId,
      ziropartPartNumber: part.ziropartPartNumber,
      mpn: part.mpn,
      manufacturer: part.manufacturer,
      category: part.category,
      ...(part.subcategory ? { subcategory: part.subcategory } : {}),
      packageName: part.packageName,
      ...(part.value ? { value: part.value } : {}),
      description: part.description,
      symbolLibId: part.symbolLibId,
      footprintLibId: part.footprintLibId,
      ...(part.datasheetUrl ? { datasheetUrl: part.datasheetUrl } : {}),
      ...(part.imageUrl ? { imageUrl: part.imageUrl } : {}),
      specs: part.specs,
      pricingStatus: 'unavailable',
      currency: null,
      priceTiers: [],
      unitPrice1: null,
      stockQty: null,
      stockVerified: false,
      updatedAt: null,
      updatedAgeLabel: null,
      isEstimated: false,
      needsReview: false,
    };
  }

  const { offer, source } = picked;
  const fresh = evaluateFreshness(offer.updatedAt, nowMs, source?.ttlPriceS);
  const { tiers, currency, fxConverted } = buildSupportedPriceTiers(
    offer.priceBreaks,
    offer.currency,
    targetCurrency,
    fxRates,
  );

  let pricingStatus: PublicPriceStatus;
  if (offer.needsReview || tiers.length === 0 || fresh.status === 'expired') {
    pricingStatus = 'unavailable';
  } else if (fresh.status === 'stale') {
    pricingStatus = 'stale';
  } else if (offer.isEstimated || fxConverted) {
    pricingStatus = 'estimated';
  } else {
    pricingStatus = 'verified';
  }

  const attribution = resolveAttribution(source);
  const stockVerified = offer.stockVerified && offer.stockQty !== null;
  const unit1 = selectPriceBreak(
    tiers.map((t) => ({ minQty: t.minQty, unitPrice: t.unitPrice })),
    1,
  );

  return {
    ziroId: part.ziroId,
    ziropartPartNumber: part.ziropartPartNumber,
    mpn: part.mpn,
    manufacturer: part.manufacturer,
    category: part.category,
    ...(part.subcategory ? { subcategory: part.subcategory } : {}),
    packageName: part.packageName,
    ...(part.value ? { value: part.value } : {}),
    description: part.description,
    symbolLibId: part.symbolLibId,
    footprintLibId: part.footprintLibId,
    ...(part.datasheetUrl ? { datasheetUrl: part.datasheetUrl } : {}),
    ...(part.imageUrl ? { imageUrl: part.imageUrl } : {}),
    specs: part.specs,
    pricingStatus,
    currency: tiers.length > 0 ? currency : null,
    priceTiers: pricingStatus === 'unavailable' ? [] : tiers,
    unitPrice1:
      pricingStatus === 'unavailable' ? null : (unit1?.unitPrice ?? tiers[0]?.unitPrice ?? null),
    stockQty: stockVerified ? offer.stockQty : null,
    stockVerified,
    updatedAt: offer.updatedAt,
    updatedAgeLabel: fresh.ageLabel,
    isEstimated: pricingStatus === 'estimated' || pricingStatus === 'stale',
    needsReview: offer.needsReview,
    ...(attribution ? { attribution } : {}),
  };
}

export function toPublicLinePrice(
  part: CatalogPartRecord | null,
  quantity: number,
  options: {
    targetCurrency?: string;
    fxRates?: readonly CurrencyConversionRate[];
    sources?: ReadonlyMap<string, SourceConfig>;
    nowMs?: number;
  } = {},
): PublicLinePrice {
  if (!part) {
    return {
      ziro_id: null,
      ziropart_part_number: null,
      unit_price: null,
      extended_price: null,
      currency: null,
      quantity_tier_used: null,
      status: 'unmatched',
      updated_at: null,
    };
  }

  const sources = options.sources ?? new Map<string, SourceConfig>();
  const nowMs = options.nowMs ?? Date.now();
  const targetCurrency = (options.targetCurrency ?? 'USD').toUpperCase();
  const fxRates = options.fxRates ?? [];

  const picked = selectPrimaryOffer(part, sources, nowMs);
  if (!picked || picked.offer.needsReview || picked.offer.priceBreaks.length === 0) {
    return {
      ziro_id: part.ziroId,
      ziropart_part_number: part.ziropartPartNumber,
      unit_price: null,
      extended_price: null,
      currency: null,
      quantity_tier_used: null,
      status: 'unavailable',
      updated_at: picked?.offer.updatedAt ?? null,
    };
  }

  const { offer, source } = picked;
  const fresh = evaluateFreshness(offer.updatedAt, nowMs, source?.ttlPriceS);
  if (fresh.status === 'expired') {
    return {
      ziro_id: part.ziroId,
      ziropart_part_number: part.ziropartPartNumber,
      unit_price: null,
      extended_price: null,
      currency: null,
      quantity_tier_used: null,
      status: 'unavailable',
      updated_at: offer.updatedAt,
    };
  }

  const chosen = selectPriceBreak(offer.priceBreaks, quantity);
  if (!chosen) {
    return {
      ziro_id: part.ziroId,
      ziropart_part_number: part.ziropartPartNumber,
      unit_price: null,
      extended_price: null,
      currency: null,
      quantity_tier_used: null,
      status: 'unavailable',
      updated_at: offer.updatedAt,
    };
  }

  const converted = convertCurrencyAmount(
    chosen.unitPrice,
    offer.currency,
    targetCurrency,
    fxRates,
  );
  const unitPrice = converted ? converted.amount : chosen.unitPrice;
  const currency = converted ? converted.currency : offer.currency;
  const fxUsed = Boolean(converted?.converted);
  const extendedPrice = computeExtendedPrice(unitPrice, quantity);

  const status: PublicPriceStatus =
    fresh.status === 'stale' ? 'stale' : offer.isEstimated || fxUsed ? 'estimated' : 'verified';

  const attribution = resolveAttribution(source);

  return {
    ziro_id: part.ziroId,
    ziropart_part_number: part.ziropartPartNumber,
    unit_price: unitPrice,
    extended_price: extendedPrice,
    currency,
    quantity_tier_used: chosen.minQty,
    status,
    updated_at: offer.updatedAt,
    ...(attribution ? { attribution } : {}),
  };
}

export function toAdminLinePrice(
  part: CatalogPartRecord | null,
  quantity: number,
  options: {
    targetCurrency?: string;
    fxRates?: readonly CurrencyConversionRate[];
    sources?: ReadonlyMap<string, SourceConfig>;
    nowMs?: number;
  } = {},
): AdminLinePrice {
  const pub = toPublicLinePrice(part, quantity, options);
  const sources = options.sources ?? new Map<string, SourceConfig>();
  const picked = part ? selectPrimaryOffer(part, sources, options.nowMs ?? Date.now()) : null;
  return {
    ...pub,
    source_id: picked?.offer.sourceId ?? null,
    supplier_sku: picked?.offer.supplierSku ?? null,
    product_url: picked?.offer.productUrl ?? null,
    match_source: picked?.offer.matchSource ?? null,
    raw_ref: picked?.offer.rawRef ?? null,
  };
}

/**
 * Runtime/test assertion guaranteeing that public UI/API structures do not
 * accidentally leak supplier source IDs, supplier SKUs, or supplier URLs.
 */
export function assertNoLeakedProvenance(value: unknown, path = 'root'): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoLeakedProvenance(item, `${path}[${idx}]`));
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (FORBIDDEN_PUBLIC_KEYS.has(k)) {
      throw new Error(`Public payload leaked restricted provenance key "${k}" at ${path}`);
    }
    assertNoLeakedProvenance(v, `${path}.${k}`);
  }
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type { ZiroPartCatalog } from './catalog.js';
import { addDecimals, formatCurrencyAmount } from './decimal.js';
import { formatRelativeAge } from './freshness.js';
import { toPublicLinePrice } from './public_projection.js';
import type { BomCostLine, BomCostSummary, BomLineInput } from './types.js';

/**
 * Evaluates BOM component costs automatically from placed schematic/PCB components
 * and catalog price breaks. Handles missing/unmatched/unavailable prices cleanly
 * without fabricating $0 fallback unit prices.
 */
export function evaluateBomCost(options: {
  readonly rows: readonly BomLineInput[];
  readonly catalog: ZiroPartCatalog;
  readonly targetCurrency?: string;
  readonly nowMs?: number;
}): BomCostSummary {
  const targetCurrency = (options.targetCurrency ?? 'USD').toUpperCase();
  const nowMs = options.nowMs ?? Date.now();
  const fxRates = options.catalog.getFxRates();
  const sources = options.catalog.getSources();

  const lines: BomCostLine[] = [];
  let totalCost = '0';
  let anyPriced = false;
  let totalQuantity = 0;
  let pricedLineCount = 0;
  let verifiedLineCount = 0;
  let estimatedLineCount = 0;
  let unavailableLineCount = 0;
  let unmatchedLineCount = 0;
  let dnpLineCount = 0;

  for (const row of options.rows) {
    if (row.excludeFromBom) continue;
    const isDnp = Boolean(row.dnp);
    if (isDnp) dnpLineCount++;
    else totalQuantity += row.quantity;

    const matched = options.catalog.findBestMatch({
      ziroId: row.ziroId,
      mpn: row.mpn,
      manufacturer: row.manufacturer,
      value: row.value,
    });

    const componentName = row.value?.trim() || matched?.value || matched?.mpn || row.refs;
    const manufacturer = row.manufacturer?.trim() || matched?.manufacturer || '';
    const mpn = row.mpn?.trim() || matched?.mpn || '';

    if (isDnp) {
      lines.push({
        refs: row.refs,
        quantity: row.quantity,
        componentName,
        manufacturer,
        mpn,
        ziroId: matched?.ziroId ?? null,
        ziropartPartNumber: matched?.ziropartPartNumber ?? null,
        dnp: true,
        unitPrice: null,
        subtotal: null,
        currency: null,
        quantityTierUsed: null,
        status: matched ? 'unavailable' : 'unmatched',
        updatedAt: null,
        updatedAgeLabel: null,
        isEstimated: false,
      });
      continue;
    }

    const linePrice = toPublicLinePrice(matched, row.quantity, {
      targetCurrency,
      fxRates,
      sources,
      nowMs,
    });

    let updatedAgeLabel: string | null = null;
    if (linePrice.updated_at) {
      const ms = Date.parse(linePrice.updated_at);
      if (!Number.isNaN(ms)) {
        updatedAgeLabel = formatRelativeAge((nowMs - ms) / 1000);
      }
    }

    const isPriced =
      linePrice.unit_price !== null &&
      linePrice.extended_price !== null &&
      (linePrice.status === 'verified' ||
        linePrice.status === 'estimated' ||
        linePrice.status === 'stale');

    if (isPriced && linePrice.extended_price) {
      totalCost = addDecimals(totalCost, linePrice.extended_price);
      anyPriced = true;
      pricedLineCount++;
      if (linePrice.status === 'verified') verifiedLineCount++;
      else estimatedLineCount++;
    } else if (linePrice.status === 'unmatched') {
      unmatchedLineCount++;
    } else {
      unavailableLineCount++;
    }

    lines.push({
      refs: row.refs,
      quantity: row.quantity,
      componentName,
      manufacturer,
      mpn,
      ziroId: linePrice.ziro_id,
      ziropartPartNumber: linePrice.ziropart_part_number,
      dnp: false,
      unitPrice: linePrice.unit_price,
      subtotal: linePrice.extended_price,
      currency: linePrice.currency,
      quantityTierUsed: linePrice.quantity_tier_used,
      status: linePrice.status,
      updatedAt: linePrice.updated_at,
      updatedAgeLabel,
      isEstimated: linePrice.status === 'estimated' || linePrice.status === 'stale',
    });
  }

  const isPartial = unavailableLineCount > 0 || unmatchedLineCount > 0;

  return {
    targetCurrency,
    lines,
    totalEstimatedCost: anyPriced ? formatCurrencyAmount(totalCost, 2, 4) : null,
    totalQuantity,
    pricedLineCount,
    verifiedLineCount,
    estimatedLineCount,
    unavailableLineCount,
    unmatchedLineCount,
    dnpLineCount,
    isPartial,
    label: 'Estimated',
  };
}

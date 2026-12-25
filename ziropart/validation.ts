// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { compareDecimals, divideDecimals, parseDecimal } from './decimal.js';
import { sortAndValidatePriceBreaks } from './normalize.js';
import type { PriceBreak, SourceConfig, SupplierOfferRecord } from './types.js';

export interface OfferValidationResult {
  readonly ok: boolean;
  readonly reason?: string;
  readonly normalizedBreaks?: readonly PriceBreak[];
}

export const MAX_ANOMALOUS_PRICE_RATIO = 10;

export function assertSourceCanEnable(config: SourceConfig): void {
  if (!config.tosReviewed) {
    throw new Error(`Source "${config.id}" cannot be enabled until tosReviewed=true is verified.`);
  }
  if (!config.robotsAllowed) {
    throw new Error(`Source "${config.id}" cannot be enabled while robotsAllowed=false.`);
  }
  if (config.maxReqPerMin < 0 || !Number.isFinite(config.maxReqPerMin)) {
    throw new Error(`Invalid rate limit maxReqPerMin for source "${config.id}".`);
  }
  if (config.ttlPriceS <= 0 || config.ttlStockS <= 0) {
    throw new Error(`Invalid TTL configuration for source "${config.id}".`);
  }
}

export function validateOfferRecord(
  offer: Pick<
    SupplierOfferRecord,
    'currency' | 'priceBreaks' | 'stockQty' | 'stockVerified' | 'updatedAt'
  >,
  previousLowestUnitPrice?: string | null,
): OfferValidationResult {
  if (!/^[A-Z]{3}$/.test(offer.currency)) {
    return { ok: false, reason: `Invalid ISO currency: "${offer.currency}"` };
  }

  const updatedMs = Date.parse(offer.updatedAt);
  if (Number.isNaN(updatedMs)) {
    return { ok: false, reason: `Invalid updatedAt timestamp: "${offer.updatedAt}"` };
  }

  if (offer.stockQty !== null) {
    if (!Number.isInteger(offer.stockQty) || offer.stockQty < 0) {
      return { ok: false, reason: `Invalid stock quantity: ${String(offer.stockQty)}` };
    }
  }
  if (offer.stockVerified && offer.stockQty === null) {
    return { ok: false, reason: 'stockVerified=true requires non-null integer stockQty' };
  }

  let normalizedBreaks: PriceBreak[] = [];
  if (offer.priceBreaks.length > 0) {
    try {
      normalizedBreaks = sortAndValidatePriceBreaks(offer.priceBreaks);
    } catch (err) {
      return {
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      };
    }

    // Outlier protection vs previous confirmed price to quarantine corrupt feed scrapes
    if (previousLowestUnitPrice) {
      try {
        const prev = parseDecimal(previousLowestUnitPrice);
        const curr = parseDecimal(normalizedBreaks[0]!.unitPrice);
        if (prev.coeff > 0n && curr.coeff > 0n) {
          const ratioUp = divideDecimals(
            normalizedBreaks[0]!.unitPrice,
            previousLowestUnitPrice,
            4,
          );
          const ratioDown = divideDecimals(
            previousLowestUnitPrice,
            normalizedBreaks[0]!.unitPrice,
            4,
          );
          if (
            compareDecimals(ratioUp, MAX_ANOMALOUS_PRICE_RATIO) > 0 ||
            compareDecimals(ratioDown, MAX_ANOMALOUS_PRICE_RATIO) > 0
          ) {
            return {
              ok: false,
              reason: `Anomalous price jump (${previousLowestUnitPrice} -> ${normalizedBreaks[0]!.unitPrice}); quarantined for review`,
            };
          }
        }
      } catch {
        // Ignore malformed historical price
      }
    }
  }

  return { ok: true, normalizedBreaks };
}

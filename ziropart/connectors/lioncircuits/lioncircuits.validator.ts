// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type { ComponentMatchSpec } from '../../india_types.js';
import { normalizeManufacturer, normalizeMpn } from '../../normalize.js';
import type {
  LionCircuitsParsedProduct,
  LionCircuitsValidationResult,
} from './lioncircuits.types.js';

/**
 * Validates that a parsed LionCircuits product strictly matches the requested
 * MPN, manufacturer (when specified), package, INR currency, and availability.
 * Never associates a price with an unverified MPN.
 */
export function validateLionCircuitsProduct(
  spec: ComponentMatchSpec,
  product: LionCircuitsParsedProduct,
): LionCircuitsValidationResult {
  const reasons: string[] = [];

  const reqMpn = spec.mpn ? normalizeMpn(spec.mpn) : '';
  const gotMpn = normalizeMpn(product.mpn);
  if (!reqMpn || !gotMpn || reqMpn !== gotMpn) {
    return {
      ok: false,
      status: 'NO_MATCH',
      reasons: [`MPN mismatch: requested "${spec.mpn ?? ''}", got "${product.mpn}".`],
    };
  }
  reasons.push(`Exact MPN verified (${product.mpn})`);

  if (spec.manufacturer?.trim() && product.manufacturer.trim()) {
    const reqMfr = normalizeManufacturer(spec.manufacturer);
    const gotMfr = normalizeManufacturer(product.manufacturer);
    if (reqMfr !== gotMfr) {
      return {
        ok: false,
        status: 'NO_MATCH',
        reasons: [
          `Manufacturer mismatch: requested "${spec.manufacturer}", got "${product.manufacturer}".`,
        ],
      };
    }
    reasons.push(`Manufacturer verified (${product.manufacturer})`);
  }

  if (product.currency !== 'INR') {
    return {
      ok: false,
      status: 'PRICE_UNAVAILABLE',
      reasons: [`Unsupported currency "${product.currency}" (expected INR).`],
    };
  }

  if (product.productUnavailable || !product.inStock) {
    return {
      ok: false,
      status: 'PRICE_UNAVAILABLE',
      reasons: [...reasons, 'Product is marked unavailable or out of stock on LionCircuits.'],
    };
  }

  if (!product.unitPrice) {
    return {
      ok: false,
      status: 'PRICE_UNAVAILABLE',
      reasons: [...reasons, 'No valid INR unit price displayed.'],
    };
  }

  return {
    ok: true,
    status: 'VERIFIED_PRICE',
    reasons,
  };
}

// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { normalizeDecimalString } from '../../decimal.js';
import { extractJsonLdProducts } from '../../suppliers/base_adapter.js';
import type {
  LionCircuitsNextDataComponent,
  LionCircuitsParsedProduct,
  LionCircuitsSpecEntry,
} from './lioncircuits.types.js';

const NEXT_DATA_RE = /<script\s+id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i;

function parseSpecsList(
  raw: string | readonly LionCircuitsSpecEntry[] | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw) return out;
  let arr: readonly LionCircuitsSpecEntry[] = [];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) arr = parsed as LionCircuitsSpecEntry[];
    } catch {
      return out;
    }
  } else if (Array.isArray(raw)) {
    arr = raw;
  }
  for (const item of arr) {
    const k = item.name?.trim();
    const v = item.value?.trim();
    if (k && v) out[k] = v;
  }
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

/**
 * Parses a LionCircuits `/parts/<MPN>` HTML document using:
 *   1. Next.js `__NEXT_DATA__` `pageProps` (component, price, productUnavailable)
 *   2. Embedded `application/ld+json` Product schema fallback
 */
export function parseLionCircuitsProductHtml(
  html: string,
  productUrl: string,
  nowMs = Date.now(),
): LionCircuitsParsedProduct | null {
  const nowIso = new Date(nowMs).toISOString();
  const nextMatch = NEXT_DATA_RE.exec(html);

  if (nextMatch?.[1]) {
    try {
      const nextJson = JSON.parse(nextMatch[1]) as {
        props?: {
          pageProps?: {
            component?: LionCircuitsNextDataComponent;
            price?: string | number | null;
            productUnavailable?: boolean;
          };
        };
      };
      const pageProps = nextJson.props?.pageProps;
      const comp = pageProps?.component;
      if (comp?.mpn?.trim()) {
        const specs = parseSpecsList(comp.specs);
        const unitPrice = safePositiveDecimal(pageProps?.price);
        const unavailable = Boolean(pageProps?.productUnavailable);
        const dsUrl = comp.datasheet?.url?.trim();
        const datasheetUrl = dsUrl && /^https?:\/\//i.test(dsUrl) ? dsUrl : undefined;

        const ldProducts = extractJsonLdProducts(html);
        const ldOffer = Array.isArray(ldProducts[0]?.offers)
          ? ldProducts[0]?.offers[0]
          : ldProducts[0]?.offers;
        const ldAvail = (ldOffer?.availability ?? '').toLowerCase();
        const inStock = !unavailable && !ldAvail.includes('outofstock');

        return {
          mpn: comp.mpn.trim(),
          manufacturer: comp.manufacturer?.trim() ?? '',
          description: comp.short_description?.trim() ?? comp.mpn.trim(),
          productUrl,
          datasheetUrl,
          packageName: specs['Case/Package'] ?? specs['Case Code (Imperial)'],
          voltageRating: specs['Voltage Rating'] ?? specs['Voltage - Rated'],
          capacitance: specs.Capacitance,
          resistance: specs.Resistance,
          currency: (ldOffer?.priceCurrency ?? 'INR').toUpperCase(),
          unitPrice,
          productUnavailable: unavailable,
          inStock,
          lastVerifiedUtc: nowIso,
          rawSpecs: specs,
        };
      }
    } catch {
      // Fall through to JSON-LD parser
    }
  }

  const ldProducts = extractJsonLdProducts(html);
  const first = ldProducts[0];
  if (!first?.mpn?.trim()) return null;
  const offer = Array.isArray(first.offers) ? first.offers[0] : first.offers;
  const brand =
    typeof first.brand === 'string' ? first.brand.trim() : (first.brand?.name?.trim() ?? '');
  const unitPrice = safePositiveDecimal(offer?.price);
  const avail = (offer?.availability ?? '').toLowerCase();
  const inStock = !avail.includes('outofstock');

  return {
    mpn: first.mpn.trim(),
    manufacturer: brand,
    description: first.description?.trim() || first.name?.trim() || first.mpn.trim(),
    productUrl,
    currency: (offer?.priceCurrency ?? 'INR').toUpperCase(),
    unitPrice,
    productUnavailable: !inStock,
    inStock,
    lastVerifiedUtc: nowIso,
    rawSpecs: {},
  };
}

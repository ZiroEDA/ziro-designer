// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type {
  AdapterFetchResult,
  AdapterSearchOptions,
  ComponentMatchSpec,
  SupplierProductCandidate,
} from '../../india_types.js';
import { BaseIndianSupplierAdapter } from '../../suppliers/base_adapter.js';
import { parseLionCircuitsProductHtml } from './lioncircuits.parser.js';
import type { LionCircuitsRetrievalStatus } from './lioncircuits.types.js';
import { validateLionCircuitsProduct } from './lioncircuits.validator.js';

export interface LionCircuitsLookupResult {
  readonly status: LionCircuitsRetrievalStatus;
  readonly offer: SupplierProductCandidate | null;
  readonly reasons: readonly string[];
}

/**
 * LionCircuits connector (`https://www.lioncircuits.com/parts/<MPN>`).
 *
 * Audit notes (2026-12-24):
 * - `robots.txt` returns `User-agent: * Allow: /` and `Sitemap: https://www.lioncircuits.com/sitemap.xml`.
 * - Product pages SSR-render `__NEXT_DATA__` + `application/ld+json` with INR price,
 *   MPN, manufacturer, datasheet S3 URL, and technical specs.
 * - No public Terms of Service page exists (/terms, /terms-and-conditions, /terms-of-service return 404).
 *   Therefore live automated crawling is DISABLED by default (`enabled: false`, `tosReviewed: false`)
 *   until commercial authorization is explicitly set (`tosReviewed: true, enabled: true`).
 */
export class LionCircuitsConnector extends BaseIndianSupplierAdapter {
  constructor(overrides?: { enabled?: boolean; tosReviewed?: boolean }) {
    super({
      id: 'lioncircuits',
      name: 'LionCircuits',
      country: 'IN',
      baseUrl: 'https://www.lioncircuits.com',
      allowedHosts: ['www.lioncircuits.com', 'lioncircuits.com'],
      enabled: overrides?.enabled ?? false,
      tosReviewed: overrides?.tosReviewed ?? false,
      robotsAllowed: true,
      maxReqPerMin: 12,
    });
  }

  buildProductUrl(mpn: string): string {
    return `${this.baseUrl}/parts/${encodeURIComponent(mpn.trim())}`;
  }

  /**
   * Parses and validates a LionCircuits product HTML document against a requested
   * component spec, converting verified INR data into a normalized offer.
   */
  extractAndValidateFromHtml(
    spec: ComponentMatchSpec,
    html: string,
    productUrl: string,
    nowMs = Date.now(),
  ): LionCircuitsLookupResult {
    const parsed = parseLionCircuitsProductHtml(html, productUrl, nowMs);
    if (!parsed) {
      return {
        status: 'NO_MATCH',
        offer: null,
        reasons: ['Unable to parse LionCircuits product metadata from HTML.'],
      };
    }

    const validation = validateLionCircuitsProduct(spec, parsed);
    if (!validation.ok) {
      return {
        status: validation.status,
        offer: null,
        reasons: validation.reasons,
      };
    }

    const offer = this.normalizeProductData({
      supplierId: this.id,
      supplierName: this.name,
      country: 'IN',
      supplierSku: parsed.mpn,
      productUrl: parsed.productUrl,
      title: parsed.description,
      manufacturer: parsed.manufacturer,
      mpn: parsed.mpn,
      packageName: parsed.packageName,
      voltageRating: parsed.voltageRating,
      currency: parsed.currency,
      packPrice: parsed.unitPrice,
      packQty: 1,
      unitPrice: parsed.unitPrice,
      moq: 1,
      stockStatus: parsed.inStock ? 'in_stock' : 'out_of_stock',
      stockQty: null,
      gstStatus: 'unknown',
      shippingStatus: 'unknown',
      lastCheckedUtc: parsed.lastVerifiedUtc,
      sourceNotes: 'LionCircuits __NEXT_DATA__ / JSON-LD',
    });

    if (!offer) {
      return {
        status: 'PRICE_UNAVAILABLE',
        offer: null,
        reasons: ['Normalized LionCircuits product failed URL or decimal checks.'],
      };
    }

    return {
      status: 'VERIFIED_PRICE',
      offer,
      reasons: validation.reasons,
    };
  }

  override async searchProducts(
    spec: ComponentMatchSpec,
    options?: AdapterSearchOptions,
  ): Promise<AdapterFetchResult<readonly SupplierProductCandidate[]>> {
    const start = Date.now();
    if (!this.canMakeLiveRequest()) {
      return {
        ok: false,
        supplierId: this.id,
        data: [],
        blocked: true,
        error:
          'LionCircuits live extraction is disabled pending commercial Terms of Service authorization (SOURCE_UNAVAILABLE).',
        durationMs: Date.now() - start,
      };
    }
    if (!spec.mpn?.trim()) {
      return {
        ok: false,
        supplierId: this.id,
        data: [],
        error: 'Exact MPN is required for LionCircuits /parts/<MPN> lookup (NO_MATCH).',
        durationMs: Date.now() - start,
      };
    }

    const url = this.buildProductUrl(spec.mpn);
    await this.enforceRateLimit();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options?.timeoutMs ?? 12_000);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'ZiroEDA-PriceEngine/1.0' },
      });
      if (res.status === 404) {
        return {
          ok: true,
          supplierId: this.id,
          data: [],
          error: `MPN "${spec.mpn}" not found on LionCircuits (NO_MATCH).`,
          durationMs: Date.now() - start,
        };
      }
      if (!res.ok) {
        return {
          ok: false,
          supplierId: this.id,
          data: [],
          error: `LionCircuits returned HTTP ${res.status} (SOURCE_UNAVAILABLE).`,
          durationMs: Date.now() - start,
        };
      }
      const html = await res.text();
      const lookup = this.extractAndValidateFromHtml(spec, html, url, options?.nowMs ?? Date.now());
      return {
        ok: lookup.status === 'VERIFIED_PRICE' && lookup.offer !== null,
        supplierId: this.id,
        data: lookup.offer ? [lookup.offer] : [],
        error: lookup.offer ? undefined : `${lookup.status}: ${lookup.reasons.join(' ')}`,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        supplierId: this.id,
        data: [],
        error: `SOURCE_UNAVAILABLE: ${err instanceof Error ? err.message : String(err)}`,
        durationMs: Date.now() - start,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

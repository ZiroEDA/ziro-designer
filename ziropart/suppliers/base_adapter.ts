// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { divideDecimals, normalizeDecimalString } from '../decimal.js';
import type {
  AdapterFetchResult,
  AdapterSearchOptions,
  ComponentMatchSpec,
  GstStatus,
  ProductMatchResult,
  StockStatus,
  SupplierAdapter,
  SupplierProductCandidate,
} from '../india_types.js';
import { matchComponentToProduct } from '../matcher.js';

const JSON_LD_SCRIPT_RE =
  /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

const PACK_PATTERNS: readonly RegExp[] = [
  /\bpack\s+of\s+(\d{1,5})\b/i,
  /\bset\s+of\s+(\d{1,5})\b/i,
  /\b(\d{1,5})\s*(?:pcs|pieces|nos|units?)\s*(?:\/\s*pack|pack|set)?\b/i,
  /\((\d{1,5})\s*(?:pcs|pieces|pack|nos)\)/i,
  /\bx\s*(\d{1,5})\s*(?:pcs|nos)?\b/i,
];

const INR_PRICE_RE = /(?:₹|INR|Rs\.?)\s*([0-9][0-9,]*(?:\.[0-9]{1,4})?)/i;

/**
 * Validates that a product URL uses HTTPS and matches an explicitly allowed supplier host.
 * Prevents SSRF and blocks arbitrary user-supplied URL fetching.
 */
export function isAllowedSupplierUrl(url: string, allowedHosts: readonly string[]): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return allowedHosts.some((allowed) => {
      const a = allowed.toLowerCase();
      return host === a || host.endsWith(`.${a}`);
    });
  } catch {
    return false;
  }
}

export interface JsonLdProduct {
  readonly name?: string;
  readonly description?: string;
  readonly sku?: string;
  readonly mpn?: string;
  readonly brand?: string | { readonly name?: string };
  readonly url?: string;
  readonly category?: string;
  readonly offers?: JsonLdOffer | readonly JsonLdOffer[];
}

interface JsonLdOffer {
  readonly price?: string | number;
  readonly priceCurrency?: string;
  readonly availability?: string;
  readonly url?: string;
}

function findProductNodes(node: unknown, out: JsonLdProduct[]): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) findProductNodes(item, out);
    return;
  }
  const obj = node as Record<string, unknown>;
  const typeVal = obj['@type'];
  if (typeVal === 'Product' || (Array.isArray(typeVal) && typeVal.some((t) => t === 'Product'))) {
    out.push(obj as unknown as JsonLdProduct);
  }
  if (obj['@graph']) {
    findProductNodes(obj['@graph'], out);
  }
}

export function extractJsonLdProducts(rawHtmlOrJson: string): JsonLdProduct[] {
  const products: JsonLdProduct[] = [];
  const trimmed = rawHtmlOrJson.trim();

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      findProductNodes(JSON.parse(trimmed), products);
      return products;
    } catch {
      // Fall through to HTML script extraction
    }
  }

  JSON_LD_SCRIPT_RE.lastIndex = 0;
  let match = JSON_LD_SCRIPT_RE.exec(rawHtmlOrJson);
  while (match !== null) {
    const body = match[1]?.trim();
    if (body) {
      try {
        findProductNodes(JSON.parse(body), products);
      } catch {
        // Skip malformed JSON-LD blocks gracefully
      }
    }
    match = JSON_LD_SCRIPT_RE.exec(rawHtmlOrJson);
  }
  return products;
}

function detectGstStatus(text: string): GstStatus {
  if (/\b(?:incl(?:uding|\.)?\s*(?:of\s*)?gst|gst\s*included)\b/i.test(text)) return 'included';
  if (/\b(?:excl(?:uding|\.)?\s*gst|plus\s*gst|\+\s*gst|excluding\s*tax)\b/i.test(text)) {
    return 'excluded';
  }
  return 'unknown';
}

function mapSchemaAvailability(raw: string | undefined): StockStatus {
  if (!raw) return 'unknown';
  const low = raw.toLowerCase();
  if (low.includes('instock') || low.includes('in stock')) return 'in_stock';
  if (low.includes('outofstock') || low.includes('out of stock') || low.includes('soldout')) {
    return 'out_of_stock';
  }
  if (low.includes('limitedavailability') || low.includes('low stock')) return 'low_stock';
  return 'unknown';
}

function safePositiveDecimal(raw: string | number | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).replace(/,/g, '').trim();
  if (!cleaned) return null;
  try {
    const normalized = normalizeDecimalString(cleaned);
    if (normalized === '0' || normalized.startsWith('-')) return null;
    return normalized;
  } catch {
    return null;
  }
}

export interface BaseSupplierAdapterConfig {
  readonly id: string;
  readonly name: string;
  readonly country: string;
  readonly baseUrl: string;
  readonly allowedHosts: readonly string[];
  readonly enabled: boolean;
  readonly tosReviewed: boolean;
  readonly robotsAllowed: boolean;
  readonly maxReqPerMin: number;
}

/**
 * Shared base implementation for Indian electronics supplier adapters.
 * Enforces ToS/robots gates, host allowlisting, rate limiting, timeouts,
 * and structured JSON-LD extraction with exact fixed-point decimal math.
 */
export class BaseIndianSupplierAdapter implements SupplierAdapter {
  readonly id: string;
  readonly name: string;
  readonly country: string;
  readonly baseUrl: string;
  readonly allowedHosts: readonly string[];
  readonly enabled: boolean;
  readonly tosReviewed: boolean;
  readonly robotsAllowed: boolean;
  readonly maxReqPerMin: number;

  private lastRequestAtMs = 0;

  constructor(config: BaseSupplierAdapterConfig) {
    if (config.enabled && (!config.tosReviewed || !config.robotsAllowed)) {
      throw new Error(
        `Supplier adapter "${config.id}" cannot be enabled without tosReviewed=true and robotsAllowed=true.`,
      );
    }
    this.id = config.id;
    this.name = config.name;
    this.country = config.country;
    this.baseUrl = config.baseUrl;
    this.allowedHosts = config.allowedHosts;
    this.enabled = config.enabled;
    this.tosReviewed = config.tosReviewed;
    this.robotsAllowed = config.robotsAllowed;
    this.maxReqPerMin = config.maxReqPerMin;
  }

  protected canMakeLiveRequest(): boolean {
    return this.enabled && this.tosReviewed && this.robotsAllowed;
  }

  protected async enforceRateLimit(): Promise<void> {
    if (this.maxReqPerMin <= 0) return;
    const minGapMs = Math.ceil(60_000 / this.maxReqPerMin);
    const elapsed = Date.now() - this.lastRequestAtMs;
    if (elapsed < minGapMs) {
      await new Promise((resolve) => setTimeout(resolve, minGapMs - elapsed));
    }
    this.lastRequestAtMs = Date.now();
  }

  async searchProducts(
    _spec: ComponentMatchSpec,
    _options?: AdapterSearchOptions,
  ): Promise<AdapterFetchResult<readonly SupplierProductCandidate[]>> {
    const start = Date.now();
    if (!this.canMakeLiveRequest()) {
      return {
        ok: false,
        supplierId: this.id,
        data: [],
        blocked: true,
        error: `${this.name} live extraction is disabled pending ToS review and server-side runner configuration.`,
        durationMs: Date.now() - start,
      };
    }
    return {
      ok: false,
      supplierId: this.id,
      data: [],
      blocked: true,
      error: `${this.name} live HTTP search is executed only by the server-side worker, never in the browser.`,
      durationMs: Date.now() - start,
    };
  }

  extractPackQuantity(text: string): number {
    for (const re of PACK_PATTERNS) {
      const m = re.exec(text);
      if (m) {
        const qty = Number.parseInt(m[1]!, 10);
        if (Number.isFinite(qty) && qty >= 1 && qty <= 10_000) {
          return qty;
        }
      }
    }
    return 1;
  }

  extractPrice(rawHtmlOrJson: string): {
    currency: string;
    packPrice: string | null;
    packQty: number;
    gstStatus: GstStatus;
  } {
    const products = extractJsonLdProducts(rawHtmlOrJson);
    const first = products[0];
    const offer = Array.isArray(first?.offers) ? first.offers[0] : first?.offers;

    const jsonPrice = safePositiveDecimal(offer?.price);
    const title = first?.name ?? rawHtmlOrJson;
    const packQty = this.extractPackQuantity(title);
    const gstStatus = detectGstStatus(rawHtmlOrJson);

    if (jsonPrice) {
      return {
        currency: (offer?.priceCurrency ?? 'INR').toUpperCase(),
        packPrice: jsonPrice,
        packQty,
        gstStatus,
      };
    }

    const htmlMatch = INR_PRICE_RE.exec(rawHtmlOrJson);
    if (htmlMatch) {
      const parsed = safePositiveDecimal(htmlMatch[1]);
      if (parsed) {
        return {
          currency: 'INR',
          packPrice: parsed,
          packQty,
          gstStatus,
        };
      }
    }

    return {
      currency: 'INR',
      packPrice: null,
      packQty,
      gstStatus,
    };
  }

  extractStockStatus(rawHtmlOrJson: string): {
    stockStatus: StockStatus;
    stockQty: number | null;
  } {
    const products = extractJsonLdProducts(rawHtmlOrJson);
    const first = products[0];
    const offer = Array.isArray(first?.offers) ? first.offers[0] : first?.offers;

    if (offer?.availability) {
      const mapped = mapSchemaAvailability(offer.availability);
      if (mapped !== 'unknown') return { stockStatus: mapped, stockQty: null };
    }

    if (/\bout\s+of\s+stock\b|\bsold\s+out\b/i.test(rawHtmlOrJson)) {
      return { stockStatus: 'out_of_stock', stockQty: 0 };
    }
    if (/\bin\s+stock\b|\bavailable\b/i.test(rawHtmlOrJson)) {
      return { stockStatus: 'in_stock', stockQty: null };
    }
    return { stockStatus: 'unknown', stockQty: null };
  }

  extractProductDetails(
    rawHtmlOrJson: string,
    productUrl: string,
    nowMs = Date.now(),
  ): SupplierProductCandidate | null {
    if (!isAllowedSupplierUrl(productUrl, this.allowedHosts)) {
      return null;
    }

    const products = extractJsonLdProducts(rawHtmlOrJson);
    const product = products[0];
    const title = product?.name?.trim() ?? '';
    if (!title) return null;

    const price = this.extractPrice(rawHtmlOrJson);
    const stock = this.extractStockStatus(rawHtmlOrJson);
    const brand =
      typeof product?.brand === 'string' ? product.brand.trim() : product?.brand?.name?.trim();

    return this.normalizeProductData({
      supplierId: this.id,
      supplierName: this.name,
      country: this.country,
      supplierSku: product?.sku?.trim() || product?.mpn?.trim() || '',
      productUrl,
      title,
      category: product?.category?.trim(),
      manufacturer: brand || undefined,
      mpn: product?.mpn?.trim() || undefined,
      currency: price.currency,
      packPrice: price.packPrice,
      packQty: price.packQty,
      stockStatus: stock.stockStatus,
      stockQty: stock.stockQty,
      gstStatus: price.gstStatus,
      shippingStatus: 'unknown',
      lastCheckedUtc: new Date(nowMs).toISOString(),
    });
  }

  normalizeProductData(raw: Partial<SupplierProductCandidate>): SupplierProductCandidate | null {
    if (!raw.productUrl || !isAllowedSupplierUrl(raw.productUrl, this.allowedHosts)) {
      return null;
    }
    const title = raw.title?.trim();
    if (!title) return null;

    const packQty = Math.max(1, Math.floor(raw.packQty ?? this.extractPackQuantity(title)));
    const packPrice = raw.packPrice ? safePositiveDecimal(raw.packPrice) : null;
    const unitPrice = packPrice ? divideDecimals(packPrice, String(packQty), 6) : null;

    return {
      supplierId: raw.supplierId ?? this.id,
      supplierName: raw.supplierName ?? this.name,
      country: (raw.country ?? this.country).toUpperCase(),
      supplierSku: raw.supplierSku?.trim() ?? '',
      productUrl: raw.productUrl,
      title,
      category: raw.category,
      manufacturer: raw.manufacturer,
      mpn: raw.mpn,
      value: raw.value,
      packageName: raw.packageName,
      footprint: raw.footprint,
      voltageRating: raw.voltageRating,
      currency: (raw.currency ?? 'INR').toUpperCase(),
      packPrice,
      packQty,
      unitPrice,
      moq: Math.max(1, Math.floor(raw.moq ?? 1)),
      priceBreaks: raw.priceBreaks,
      stockStatus: raw.stockStatus ?? 'unknown',
      stockQty: raw.stockQty ?? null,
      gstStatus: raw.gstStatus ?? 'unknown',
      shippingStatus: raw.shippingStatus ?? 'unknown',
      lastCheckedUtc: raw.lastCheckedUtc ?? new Date().toISOString(),
      sourceNotes: raw.sourceNotes,
    };
  }

  validateProductMatch(
    spec: ComponentMatchSpec,
    candidate: SupplierProductCandidate,
  ): ProductMatchResult {
    return matchComponentToProduct(spec, candidate);
  }
}

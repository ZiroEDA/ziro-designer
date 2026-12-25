// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import type { SupplierProductCandidate } from '../india_types.js';
import type { BaseIndianSupplierAdapter } from '../suppliers/base_adapter.js';
import { isUrlPermittedByPolicy, type SupplierPermissionPolicy } from './permission_registry.js';

export type ExtractionStatus = 'ok' | 'partial' | 'missing_price' | 'rejected';

export interface CrawledProductResult {
  readonly status: ExtractionStatus;
  readonly product: SupplierProductCandidate | null;
  readonly reason?: string;
}

export interface CrawlJobSummary {
  readonly supplierId: string;
  readonly status: 'completed' | 'blocked_by_policy' | 'failed';
  readonly lastCrawlUtc: string;
  readonly durationMs: number;
  readonly productsDiscovered: number;
  readonly productsValidated: number;
  readonly productsRejected: number;
  readonly errors: readonly string[];
}

const LOC_TAG_RE = /<loc>\s*([^<\s]+)\s*<\/loc>/gi;
const META_TAG_RE = /<meta\s+([^>]+)>/gi;
const ATTR_RE = /([a-zA-Z0-9:_-]+)\s*=\s*["']([^"']*)["']/g;

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * Extracts and policy-filters product URLs from a standard XML sitemap.
 * Rejects disallowed paths (checkout/cart/search) and foreign domains.
 */
export function discoverUrlsFromSitemapXml(
  xmlContent: string,
  policy: SupplierPermissionPolicy,
  limit = 200,
): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  LOC_TAG_RE.lastIndex = 0;
  let match = LOC_TAG_RE.exec(xmlContent);
  while (match !== null && urls.length < limit) {
    const candidate = decodeXmlEntities(match[1]!.trim());
    if (!seen.has(candidate) && isUrlPermittedByPolicy(candidate, policy)) {
      seen.add(candidate);
      urls.push(candidate);
    }
    match = LOC_TAG_RE.exec(xmlContent);
  }
  return urls;
}

function extractMetaTags(html: string): Map<string, string> {
  const tags = new Map<string, string>();
  META_TAG_RE.lastIndex = 0;
  let match = META_TAG_RE.exec(html);
  while (match !== null) {
    const attrs = new Map<string, string>();
    ATTR_RE.lastIndex = 0;
    let attrMatch = ATTR_RE.exec(match[1]!);
    while (attrMatch !== null) {
      attrs.set(attrMatch[1]!.toLowerCase(), attrMatch[2]!.trim());
      attrMatch = ATTR_RE.exec(match[1]!);
    }
    const key = (attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase();
    const content = attrs.get('content') ?? '';
    if (key && content && !tags.has(key)) {
      tags.set(key, decodeXmlEntities(content));
    }
    match = META_TAG_RE.exec(html);
  }
  return tags;
}

/**
 * Extracts and validates structured product pricing from permitted HTML using:
 *   1. JSON-LD (`application/ld+json` Product schema) via the supplier adapter
 *   2. OpenGraph / product meta-tag fallback (`og:title`, `product:price:amount`)
 */
export function extractStructuredProduct(
  html: string,
  productUrl: string,
  adapter: BaseIndianSupplierAdapter,
  nowMs = Date.now(),
): CrawledProductResult {
  if (!adapter.allowedHosts.some((h) => productUrl.toLowerCase().includes(h.toLowerCase()))) {
    return {
      status: 'rejected',
      product: null,
      reason: 'Product URL host is outside supplier allowlist.',
    };
  }

  const fromJsonLd = adapter.extractProductDetails(html, productUrl, nowMs);
  if (fromJsonLd) {
    if (fromJsonLd.currency !== 'INR') {
      return {
        status: 'rejected',
        product: null,
        reason: `Rejected non-INR currency "${fromJsonLd.currency}".`,
      };
    }
    if (!fromJsonLd.packPrice) {
      return {
        status: 'missing_price',
        product: fromJsonLd,
        reason: 'Product metadata parsed, but no valid positive INR price found.',
      };
    }
    return { status: 'ok', product: fromJsonLd };
  }

  // Fallback to OpenGraph / product meta tags
  const meta = extractMetaTags(html);
  const title = meta.get('og:title') ?? meta.get('twitter:title') ?? '';
  const priceAmount = meta.get('product:price:amount') ?? meta.get('og:price:amount') ?? '';
  const currency = (
    meta.get('product:price:currency') ??
    meta.get('og:price:currency') ??
    'INR'
  ).toUpperCase();

  if (!title) {
    return {
      status: 'rejected',
      product: null,
      reason: 'No JSON-LD Product schema or OpenGraph title found.',
    };
  }
  if (currency !== 'INR') {
    return {
      status: 'rejected',
      product: null,
      reason: `Rejected non-INR meta currency "${currency}".`,
    };
  }

  const normalized = adapter.normalizeProductData({
    supplierId: adapter.id,
    supplierName: adapter.name,
    country: adapter.country,
    productUrl,
    title,
    currency,
    packPrice: priceAmount || null,
    packQty: adapter.extractPackQuantity(title),
    stockStatus: adapter.extractStockStatus(html).stockStatus,
    lastCheckedUtc: new Date(nowMs).toISOString(),
  });

  if (!normalized) {
    return { status: 'rejected', product: null, reason: 'Failed product normalization.' };
  }
  if (!normalized.packPrice) {
    return {
      status: 'missing_price',
      product: normalized,
      reason: 'Meta title found, but price is missing.',
    };
  }
  return { status: 'partial', product: normalized };
}

/**
 * Executes a permission-gated crawl batch over saved or fetched product HTML
 * documents, enforcing policy approval and tracking audit metrics.
 */
export async function runCrawlerBatch(options: {
  readonly policy: SupplierPermissionPolicy;
  readonly adapter: BaseIndianSupplierAdapter;
  readonly pages: readonly { readonly url: string; readonly html: string }[];
  readonly allowFixtureSimulation?: boolean;
  readonly nowMs?: number;
}): Promise<{
  readonly summary: CrawlJobSummary;
  readonly validatedProducts: readonly SupplierProductCandidate[];
}> {
  const start = Date.now();
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (
    !options.allowFixtureSimulation &&
    (!options.policy.enabled || !options.policy.tosReviewed || !options.policy.robotsReviewed)
  ) {
    return {
      summary: {
        supplierId: options.policy.supplierId,
        status: 'blocked_by_policy',
        lastCrawlUtc: nowIso,
        durationMs: Date.now() - start,
        productsDiscovered: options.pages.length,
        productsValidated: 0,
        productsRejected: 0,
        errors: [
          `${options.policy.supplierName} live crawl blocked: tosReviewed=${options.policy.tosReviewed}, enabled=${options.policy.enabled}.`,
        ],
      },
      validatedProducts: [],
    };
  }

  const validatedProducts: SupplierProductCandidate[] = [];
  const errors: string[] = [];
  let rejected = 0;

  for (const page of options.pages) {
    if (!isUrlPermittedByPolicy(page.url, options.policy)) {
      rejected++;
      errors.push(`Disallowed URL skipped: ${page.url}`);
      continue;
    }
    const res = extractStructuredProduct(page.html, page.url, options.adapter, nowMs);
    if ((res.status === 'ok' || res.status === 'partial') && res.product) {
      validatedProducts.push(res.product);
    } else {
      rejected++;
      if (res.reason) errors.push(`${page.url}: ${res.reason}`);
    }
  }

  return {
    summary: {
      supplierId: options.policy.supplierId,
      status: 'completed',
      lastCrawlUtc: nowIso,
      durationMs: Date.now() - start,
      productsDiscovered: options.pages.length,
      productsValidated: validatedProducts.length,
      productsRejected: rejected,
      errors,
    },
    validatedProducts,
  };
}

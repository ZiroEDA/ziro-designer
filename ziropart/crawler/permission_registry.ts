// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

export type PermittedExtractionMethod =
  | 'sitemap'
  | 'html_json_ld'
  | 'html_meta'
  | 'official_api'
  | 'csv_feed';

export interface SupplierPermissionPolicy {
  readonly supplierId: string;
  readonly supplierName: string;
  readonly country: string;
  readonly approvedDomains: readonly string[];
  readonly allowedPaths: readonly string[];
  readonly disallowedPaths: readonly string[];
  readonly permittedMethods: readonly PermittedExtractionMethod[];
  readonly rateLimitReqPerMin: number;
  readonly crawlDelaySeconds: number;
  readonly robotsReviewed: boolean;
  readonly tosReviewed: boolean;
  readonly storageAllowed: boolean;
  readonly publicPriceDisplayAllowed: boolean;
  readonly permissionReviewDate: string;
  readonly enabled: boolean;
  readonly notes: string;
}

/**
 * Audited permission policies for Indian electronics component suppliers.
 * Live HTTP crawling is disabled by default unless tosReviewed === true and
 * robotsReviewed === true. Authorized CSV/JSON feeds are always supported.
 */
export const INDIAN_SUPPLIER_POLICIES: readonly SupplierPermissionPolicy[] = [
  {
    supplierId: 'element14',
    supplierName: 'element14 India',
    country: 'IN',
    approvedDomains: ['in.element14.com', 'api.element14.com'],
    allowedPaths: ['/catalog/products'],
    disallowedPaths: ['/graphql', '/jsp/', '/shop/', '/page/'],
    permittedMethods: ['official_api', 'csv_feed'],
    rateLimitReqPerMin: 30,
    crawlDelaySeconds: 2,
    robotsReviewed: true,
    tosReviewed: false,
    storageAllowed: true,
    publicPriceDisplayAllowed: true,
    permissionReviewDate: '2026-12-12',
    enabled: false,
    notes:
      'Direct HTML search returns HTTP 403 Forbidden. Use official partner.element14.com Product Search API with server-side ELEMENT14_API_KEY or exported INR CSV.',
  },
  {
    supplierId: 'electronicscomp',
    supplierName: 'ElectronicsComp',
    country: 'IN',
    approvedDomains: ['www.electronicscomp.com', 'electronicscomp.com'],
    allowedPaths: ['/'],
    disallowedPaths: [
      '?route=product/search',
      '?route=checkout/',
      '?route=account/',
      '&sort',
      '&limit',
    ],
    permittedMethods: ['sitemap', 'html_json_ld', 'html_meta', 'csv_feed'],
    rateLimitReqPerMin: 10,
    crawlDelaySeconds: 6,
    robotsReviewed: true,
    tosReviewed: false,
    storageAllowed: false,
    publicPriceDisplayAllowed: false,
    permissionReviewDate: '2026-12-12',
    enabled: false,
    notes:
      'OpenCart storefront; robots.txt verified (sitemap.xml exposed). Terms URL returned HTTP 404; live crawl stays disabled pending explicit ToS verification.',
  },
  {
    supplierId: 'ktron',
    supplierName: 'KTRON',
    country: 'IN',
    approvedDomains: ['www.ktron.in', 'ktron.in'],
    allowedPaths: ['/'],
    disallowedPaths: ['/wp-admin/'],
    permittedMethods: ['sitemap', 'html_json_ld', 'html_meta', 'csv_feed'],
    rateLimitReqPerMin: 12,
    crawlDelaySeconds: 5,
    robotsReviewed: true,
    tosReviewed: false,
    storageAllowed: false,
    publicPriceDisplayAllowed: false,
    permissionReviewDate: '2026-12-12',
    enabled: false,
    notes:
      'robots.txt sets Crawl-delay: 5 and Content-Signal: search=yes,ai-train=no,use=reference. Disabled pending explicit ToS review.',
  },
  {
    supplierId: 'quartzcomponents',
    supplierName: 'Quartz Components',
    country: 'IN',
    approvedDomains: ['quartzcomponents.com', 'www.quartzcomponents.com'],
    allowedPaths: ['/products/'],
    disallowedPaths: ['/cart', '/checkout', '/account'],
    permittedMethods: ['sitemap', 'html_json_ld', 'html_meta', 'csv_feed'],
    rateLimitReqPerMin: 10,
    crawlDelaySeconds: 6,
    robotsReviewed: true,
    tosReviewed: false,
    storageAllowed: false,
    publicPriceDisplayAllowed: false,
    permissionReviewDate: '2026-12-12',
    enabled: false,
    notes:
      'Shopify storefront; Terms of Service page references scraping/automation. Live crawl disabled pending explicit ToS review.',
  },
  {
    supplierId: 'robu',
    supplierName: 'Robu.in',
    country: 'IN',
    approvedDomains: ['robu.in'],
    allowedPaths: ['/product/'],
    disallowedPaths: ['/api/', '/checkout/', '/cart/', '/account/'],
    permittedMethods: ['csv_feed'],
    rateLimitReqPerMin: 10,
    crawlDelaySeconds: 6,
    robotsReviewed: true,
    tosReviewed: false,
    storageAllowed: false,
    publicPriceDisplayAllowed: false,
    permissionReviewDate: '2026-12-12',
    enabled: false,
    notes:
      'Homepage returned HTTP 403 Forbidden to automated requests. Automated crawling disabled; use authorized CSV/JSON feed only.',
  },
  {
    supplierId: 'robopro',
    supplierName: 'Robopro.in',
    country: 'IN',
    approvedDomains: ['robopro.in'],
    allowedPaths: ['/product/'],
    disallowedPaths: ['/wp-admin/', '?add-to-cart='],
    permittedMethods: ['sitemap', 'html_json_ld', 'csv_feed'],
    rateLimitReqPerMin: 10,
    crawlDelaySeconds: 6,
    robotsReviewed: true,
    tosReviewed: false,
    storageAllowed: false,
    publicPriceDisplayAllowed: false,
    permissionReviewDate: '2026-12-12',
    enabled: false,
    notes: 'Standard WooCommerce robots.txt. Disabled pending explicit ToS review.',
  },
  {
    supplierId: 'sparerobo',
    supplierName: 'SpareRobo.com',
    country: 'IN',
    approvedDomains: ['sparerobo.com'],
    allowedPaths: ['/product/'],
    disallowedPaths: ['/wp-admin/', '?add-to-cart='],
    permittedMethods: ['sitemap', 'html_json_ld', 'csv_feed'],
    rateLimitReqPerMin: 10,
    crawlDelaySeconds: 6,
    robotsReviewed: true,
    tosReviewed: false,
    storageAllowed: false,
    publicPriceDisplayAllowed: false,
    permissionReviewDate: '2026-12-12',
    enabled: false,
    notes: 'Standard WooCommerce robots.txt. Disabled pending explicit ToS review.',
  },
  {
    supplierId: 'lioncircuits',
    supplierName: 'LionCircuits',
    country: 'IN',
    approvedDomains: ['www.lioncircuits.com', 'lioncircuits.com'],
    allowedPaths: ['/parts/'],
    disallowedPaths: [],
    permittedMethods: ['sitemap', 'html_json_ld', 'csv_feed'],
    rateLimitReqPerMin: 12,
    crawlDelaySeconds: 5,
    robotsReviewed: true,
    tosReviewed: false,
    storageAllowed: false,
    publicPriceDisplayAllowed: false,
    permissionReviewDate: '2026-12-24',
    enabled: false,
    notes:
      'robots.txt allows /. /parts/<MPN> SSR-renders __NEXT_DATA__ and JSON-LD in INR. Public ToS URLs returned 404; live crawling disabled pending commercial permission.',
  },
];

export function getSupplierPermissionPolicy(
  supplierId: string,
): SupplierPermissionPolicy | undefined {
  return INDIAN_SUPPLIER_POLICIES.find((p) => p.supplierId === supplierId);
}

/**
 * Checks whether a candidate URL is permitted by the supplier's domain allowlist
 * and robots.txt path rules. Rejects non-HTTPS and disallowed paths.
 */
export function isUrlPermittedByPolicy(url: string, policy: SupplierPermissionPolicy): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    const domainOk = policy.approvedDomains.some(
      (d) => host === d.toLowerCase() || host.endsWith(`.${d.toLowerCase()}`),
    );
    if (!domainOk) return false;

    const pathAndQuery = `${parsed.pathname}${parsed.search}`.toLowerCase();
    for (const dis of policy.disallowedPaths) {
      if (pathAndQuery.includes(dis.toLowerCase())) return false;
    }
    if (policy.allowedPaths.length === 0) return true;
    return policy.allowedPaths.some((a) =>
      parsed.pathname.toLowerCase().startsWith(a.toLowerCase()),
    );
  } catch {
    return false;
  }
}

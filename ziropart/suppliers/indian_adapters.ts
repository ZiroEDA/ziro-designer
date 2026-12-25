// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { BaseIndianSupplierAdapter } from './base_adapter.js';

/**
 * Robu.in adapter.
 * robots.txt verified 2026-12-11: disallows /api/, /checkout/, /cart/, /account/
 * for User-agent: *; exposes public sitemap at https://robu.in/sitemap.xml.
 * Disabled by default until explicit ToS review is confirmed.
 */
export class RobuSupplierAdapter extends BaseIndianSupplierAdapter {
  constructor(overrides?: { enabled?: boolean; tosReviewed?: boolean }) {
    super({
      id: 'robu',
      name: 'Robu.in',
      country: 'IN',
      baseUrl: 'https://robu.in',
      allowedHosts: ['robu.in'],
      enabled: overrides?.enabled ?? false,
      tosReviewed: overrides?.tosReviewed ?? false,
      robotsAllowed: true,
      maxReqPerMin: 10,
    });
  }
}

/**
 * Robopro.in adapter.
 * robots.txt verified 2026-12-11: standard WooCommerce robots.txt with public
 * sitemap at https://robopro.in/sitemap_index.xml.
 * Disabled by default until explicit ToS review is confirmed.
 */
export class RoboproSupplierAdapter extends BaseIndianSupplierAdapter {
  constructor(overrides?: { enabled?: boolean; tosReviewed?: boolean }) {
    super({
      id: 'robopro',
      name: 'Robopro.in',
      country: 'IN',
      baseUrl: 'https://robopro.in',
      allowedHosts: ['robopro.in'],
      enabled: overrides?.enabled ?? false,
      tosReviewed: overrides?.tosReviewed ?? false,
      robotsAllowed: true,
      maxReqPerMin: 10,
    });
  }
}

/**
 * SpareRobo.com adapter.
 * robots.txt verified 2026-12-11: standard WooCommerce robots.txt with public
 * sitemap at https://sparerobo.com/sitemap_index.xml.
 * Disabled by default until explicit ToS review is confirmed.
 */
export class SpareRoboSupplierAdapter extends BaseIndianSupplierAdapter {
  constructor(overrides?: { enabled?: boolean; tosReviewed?: boolean }) {
    super({
      id: 'sparerobo',
      name: 'SpareRobo.com',
      country: 'IN',
      baseUrl: 'https://sparerobo.com',
      allowedHosts: ['sparerobo.com'],
      enabled: overrides?.enabled ?? false,
      tosReviewed: overrides?.tosReviewed ?? false,
      robotsAllowed: true,
      maxReqPerMin: 10,
    });
  }
}

/**
 * ElectronicsComp.com adapter.
 * robots.txt verified 2026-12-12: OpenCart storefront; disallows search/sort/limit/checkout/account;
 * exposes public sitemap at https://www.electronicscomp.com/sitemap.xml.
 * Disabled by default until explicit ToS review is confirmed.
 */
export class ElectronicsCompSupplierAdapter extends BaseIndianSupplierAdapter {
  constructor(overrides?: { enabled?: boolean; tosReviewed?: boolean }) {
    super({
      id: 'electronicscomp',
      name: 'ElectronicsComp',
      country: 'IN',
      baseUrl: 'https://www.electronicscomp.com',
      allowedHosts: ['electronicscomp.com', 'www.electronicscomp.com'],
      enabled: overrides?.enabled ?? false,
      tosReviewed: overrides?.tosReviewed ?? false,
      robotsAllowed: true,
      maxReqPerMin: 10,
    });
  }
}

/**
 * KTRON India adapter.
 * robots.txt verified 2026-12-12: Content-Signal search=yes,ai-train=no,use=reference;
 * Crawl-delay: 5 (max 12 req/min); exposes https://www.ktron.in/sitemap_index.xml.
 * Disabled by default until explicit ToS review is confirmed.
 */
export class KtronSupplierAdapter extends BaseIndianSupplierAdapter {
  constructor(overrides?: { enabled?: boolean; tosReviewed?: boolean }) {
    super({
      id: 'ktron',
      name: 'KTRON',
      country: 'IN',
      baseUrl: 'https://www.ktron.in',
      allowedHosts: ['ktron.in', 'www.ktron.in'],
      enabled: overrides?.enabled ?? false,
      tosReviewed: overrides?.tosReviewed ?? false,
      robotsAllowed: true,
      maxReqPerMin: 12,
    });
  }
}

/**
 * Quartz Components adapter.
 * robots.txt verified 2026-12-12: Shopify storefront; public product HTML is crawlable.
 * Disabled by default until explicit ToS review is confirmed.
 */
export class QuartzComponentsSupplierAdapter extends BaseIndianSupplierAdapter {
  constructor(overrides?: { enabled?: boolean; tosReviewed?: boolean }) {
    super({
      id: 'quartzcomponents',
      name: 'Quartz Components',
      country: 'IN',
      baseUrl: 'https://quartzcomponents.com',
      allowedHosts: ['quartzcomponents.com', 'www.quartzcomponents.com'],
      enabled: overrides?.enabled ?? false,
      tosReviewed: overrides?.tosReviewed ?? false,
      robotsAllowed: true,
      maxReqPerMin: 10,
    });
  }
}

/**
 * element14 India (in.element14.com) adapter.
 * Verified 2026-12-12: robots.txt returns HTTP 200; direct automated HTTP requests
 * to search/product pages return HTTP 403 Forbidden (bot protection).
 * Use authorized element14 Product Search API (partner.element14.com, storeInfo.id=in.element14.com)
 * or exported INR CSV/JSON quotes instead of scraping.
 * Disabled by default.
 */
export class Element14IndiaSupplierAdapter extends BaseIndianSupplierAdapter {
  constructor(overrides?: { enabled?: boolean; tosReviewed?: boolean }) {
    super({
      id: 'element14',
      name: 'element14 India',
      country: 'IN',
      baseUrl: 'https://in.element14.com',
      allowedHosts: ['in.element14.com'],
      enabled: overrides?.enabled ?? false,
      tosReviewed: overrides?.tosReviewed ?? false,
      robotsAllowed: false,
      maxReqPerMin: 6,
    });
  }
}

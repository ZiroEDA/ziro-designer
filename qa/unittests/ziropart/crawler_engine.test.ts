// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 ZiroEDA and contributors.

import { describe, expect, it } from 'vitest';
import {
  ElectronicsCompSupplierAdapter,
  INDIAN_SUPPLIER_POLICIES,
  KtronSupplierAdapter,
  QuartzComponentsSupplierAdapter,
  discoverUrlsFromSitemapXml,
  extractStructuredProduct,
  getSupplierPermissionPolicy,
  isUrlPermittedByPolicy,
  runCrawlerBatch,
} from '@ziroeda/ziropart';

const FIXED_NOW = Date.parse('2026-12-17T00:00:00Z');

describe('Permission-aware supplier crawler engine', () => {
  it('enforces explicit ToS review and keeps unapproved live crawls disabled by default', () => {
    expect(INDIAN_SUPPLIER_POLICIES.length).toBeGreaterThanOrEqual(7);
    for (const policy of INDIAN_SUPPLIER_POLICIES) {
      expect(policy.enabled).toBe(false);
      expect(policy.permissionReviewDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('filters XML sitemaps strictly by approved domains and disallowed robots.txt paths', () => {
    const policy = getSupplierPermissionPolicy('quartzcomponents')!;
    const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
      <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
        <url><loc>https://quartzcomponents.com/products/10k-ohm-0603-resistor</loc></url>
        <url><loc>https://quartzcomponents.com/cart</loc></url>
        <url><loc>https://quartzcomponents.com/checkout</loc></url>
        <url><loc>https://evil.example/products/fake</loc></url>
        <url><loc>http://quartzcomponents.com/products/insecure-http</loc></url>
      </urlset>`;
    const urls = discoverUrlsFromSitemapXml(sitemap, policy);
    expect(urls).toEqual(['https://quartzcomponents.com/products/10k-ohm-0603-resistor']);
    expect(isUrlPermittedByPolicy('https://quartzcomponents.com/account', policy)).toBe(false);
  });

  it('extracts OpenGraph/product meta fallback when JSON-LD is absent', () => {
    const adapter = new ElectronicsCompSupplierAdapter();
    const html = `
      <html>
        <head>
          <meta property="og:title" content="100nF 50V 0603 Ceramic Capacitor Pack of 10" />
          <meta property="product:price:amount" content="30.00" />
          <meta property="product:price:currency" content="INR" />
        </head>
        <body>In Stock</body>
      </html>`;
    const res = extractStructuredProduct(
      html,
      'https://www.electronicscomp.com/100nf-0603-cap',
      adapter,
      FIXED_NOW,
    );
    expect(res.status).toBe('partial');
    expect(res.product?.currency).toBe('INR');
    expect(res.product?.packPrice).toBe('30');
    expect(res.product?.packQty).toBe(10);
    expect(res.product?.unitPrice).toBe('3');
    expect(res.product?.stockStatus).toBe('in_stock');
  });

  it('rejects non-INR meta pricing and flags missing prices without inventing zero', () => {
    const adapter = new QuartzComponentsSupplierAdapter();
    const nonInrHtml = `
      <html><head>
        <meta property="og:title" content="NE555 IC" />
        <meta property="product:price:amount" content="1.50" />
        <meta property="product:price:currency" content="USD" />
      </head></html>`;
    const r1 = extractStructuredProduct(
      nonInrHtml,
      'https://quartzcomponents.com/products/ne555',
      adapter,
      FIXED_NOW,
    );
    expect(r1.status).toBe('rejected');
    expect(r1.product).toBeNull();

    const noPriceHtml = `
      <html><head>
        <meta property="og:title" content="RCLAMP0502BA ESD Array" />
      </head><body>Out of stock</body></html>`;
    const r2 = extractStructuredProduct(
      noPriceHtml,
      'https://quartzcomponents.com/products/rclamp0502ba',
      adapter,
      FIXED_NOW,
    );
    expect(r2.status).toBe('missing_price');
    expect(r2.product?.packPrice).toBeNull();
  });

  it('blocks live crawl batches when ToS review is false, and validates fixture batches when allowed', async () => {
    const policy = getSupplierPermissionPolicy('ktron')!;
    const adapter = new KtronSupplierAdapter();
    const pages = [
      {
        url: 'https://www.ktron.in/product/jst-sm02b-srss-tb/',
        html: `<script type="application/ld+json">
          {"@type":"Product","name":"JST SM02B-SRSS-TB 2-Pin Connector","mpn":"SM02B-SRSS-TB","sku":"KT-SM02B","offers":{"@type":"Offer","price":"38","priceCurrency":"INR","availability":"https://schema.org/InStock"}}
        </script>`,
      },
      {
        url: 'https://www.ktron.in/wp-admin/secret',
        html: '<html></html>',
      },
    ];

    const blocked = await runCrawlerBatch({ policy, adapter, pages, nowMs: FIXED_NOW });
    expect(blocked.summary.status).toBe('blocked_by_policy');
    expect(blocked.validatedProducts).toHaveLength(0);

    const sim = await runCrawlerBatch({
      policy,
      adapter,
      pages,
      allowFixtureSimulation: true,
      nowMs: FIXED_NOW,
    });
    expect(sim.summary.status).toBe('completed');
    expect(sim.summary.productsDiscovered).toBe(2);
    expect(sim.summary.productsValidated).toBe(1);
    expect(sim.summary.productsRejected).toBe(1);
    expect(sim.validatedProducts[0]?.unitPrice).toBe('38');
  });
});

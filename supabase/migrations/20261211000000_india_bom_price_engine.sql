-- SPDX-License-Identifier: GPL-3.0-or-later
-- Copyright (C) 2026 ZiroEDA and contributors.
--
-- Extends ZIROPART schema for country-aware Indian BOM procurement pricing.
-- Idempotent migration: safe to re-run.
-- Never enables live scraping sources unless tos_reviewed = true.

BEGIN;

-- 1. Extend sources table with country / region awareness
ALTER TABLE IF EXISTS public.ziropart_sources
  ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT 'GLOBAL',
  ADD COLUMN IF NOT EXISTS display_name TEXT,
  ADD COLUMN IF NOT EXISTS base_url TEXT;

-- Register Indian electronics supplier candidates in DISABLED state pending ToS review
INSERT INTO public.ziropart_sources (
  id, type, enabled, tos_reviewed, robots_allowed, cache_allowed,
  show_attribution, max_req_per_min, ttl_price_s, ttl_stock_s,
  country_code, display_name, base_url
)
VALUES
  ('robu', 'scrape', FALSE, FALSE, TRUE, TRUE, FALSE, 10, 86400, 3600, 'IN', 'Robu.in', 'https://robu.in'),
  ('robopro', 'scrape', FALSE, FALSE, TRUE, TRUE, FALSE, 10, 86400, 3600, 'IN', 'Robopro.in', 'https://robopro.in'),
  ('sparerobo', 'scrape', FALSE, FALSE, TRUE, TRUE, FALSE, 10, 86400, 3600, 'IN', 'SpareRobo.com', 'https://sparerobo.com'),
  ('electronicscomp', 'scrape', FALSE, FALSE, TRUE, TRUE, FALSE, 10, 86400, 3600, 'IN', 'ElectronicsComp', 'https://www.electronicscomp.com'),
  ('ktron', 'scrape', FALSE, FALSE, TRUE, TRUE, FALSE, 12, 86400, 3600, 'IN', 'KTRON', 'https://www.ktron.in'),
  ('quartzcomponents', 'scrape', FALSE, FALSE, TRUE, TRUE, FALSE, 10, 86400, 3600, 'IN', 'Quartz Components', 'https://quartzcomponents.com'),
  ('element14', 'scrape', FALSE, FALSE, FALSE, TRUE, FALSE, 6, 86400, 3600, 'IN', 'element14 India', 'https://in.element14.com')
ON CONFLICT (id) DO NOTHING;

-- 2. Extend supplier_products with country, pack quantity, and match confidence
ALTER TABLE IF EXISTS public.ziropart_supplier_products
  ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT 'IN',
  ADD COLUMN IF NOT EXISTS pack_qty INTEGER NOT NULL DEFAULT 1 CHECK (pack_qty >= 1),
  ADD COLUMN IF NOT EXISTS match_confidence TEXT NOT NULL DEFAULT 'No Match'
    CHECK (match_confidence IN ('Exact Match', 'High Confidence', 'Possible Match', 'No Match'));

-- 3. Extend price_current with pack pricing, unit price, GST, and shipping status
ALTER TABLE IF EXISTS public.ziropart_price_current
  ADD COLUMN IF NOT EXISTS pack_price NUMERIC(18, 6),
  ADD COLUMN IF NOT EXISTS unit_price NUMERIC(18, 6),
  ADD COLUMN IF NOT EXISTS gst_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (gst_status IN ('included', 'excluded', 'unknown')),
  ADD COLUMN IF NOT EXISTS shipping_status TEXT NOT NULL DEFAULT 'unknown'
    CHECK (shipping_status IN ('included', 'excluded', 'unknown'));

-- 4. Index for country + currency + freshness queries
CREATE INDEX IF NOT EXISTS idx_ziropart_supplier_products_country
  ON public.ziropart_supplier_products (country_code, source_id);

CREATE INDEX IF NOT EXISTS idx_ziropart_price_current_currency
  ON public.ziropart_price_current (currency, fetched_at DESC);

COMMIT;

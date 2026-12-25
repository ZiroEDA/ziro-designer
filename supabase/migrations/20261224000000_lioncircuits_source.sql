-- SPDX-License-Identifier: GPL-3.0-or-later
-- Copyright (C) 2026 ZiroEDA and contributors.
--
-- Registers LionCircuits in ziropart_sources with enabled = FALSE and
-- tos_reviewed = FALSE pending commercial automated-extraction authorization.

BEGIN;

INSERT INTO public.ziropart_sources (
  id, type, enabled, tos_reviewed, robots_allowed, cache_allowed,
  show_attribution, max_req_per_min, ttl_price_s, ttl_stock_s,
  country_code, display_name, base_url, permission_review_date,
  approved_domains, permitted_methods, storage_allowed, public_display_allowed
)
VALUES (
  'lioncircuits', 'scrape', FALSE, FALSE, TRUE, FALSE,
  FALSE, 12, 86400, 3600,
  'IN', 'LionCircuits', 'https://www.lioncircuits.com', '2026-12-24',
  ARRAY['www.lioncircuits.com', 'lioncircuits.com'],
  ARRAY['sitemap', 'html_json_ld', 'csv_feed'],
  FALSE, FALSE
)
ON CONFLICT (id) DO NOTHING;

COMMIT;

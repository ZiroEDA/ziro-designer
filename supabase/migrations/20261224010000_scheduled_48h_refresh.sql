-- SPDX-License-Identifier: GPL-3.0-or-later
-- Copyright (C) 2026 ZiroEDA and contributors.
--
-- Configures 48-hour (2-day) scheduled refresh intervals and sync timestamps
-- on ziropart_sources for sustainable database-first price refreshing.

BEGIN;

ALTER TABLE IF EXISTS public.ziropart_sources
  ADD COLUMN IF NOT EXISTS refresh_interval_hours INTEGER NOT NULL DEFAULT 48
    CHECK (refresh_interval_hours BETWEEN 1 AND 720),
  ADD COLUMN IF NOT EXISTS last_sync_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS next_sync_at TIMESTAMPTZ;

UPDATE public.ziropart_sources
SET ttl_price_s = 172800,
    refresh_interval_hours = 48
WHERE country_code = 'IN'
  AND ttl_price_s < 172800;

CREATE INDEX IF NOT EXISTS idx_ziropart_sources_next_sync
  ON public.ziropart_sources (enabled, next_sync_at)
  WHERE enabled = TRUE;

COMMIT;

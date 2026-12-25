-- SPDX-License-Identifier: GPL-3.0-or-later
-- Copyright (C) 2026 ZiroEDA and contributors.
--
-- Extends ZIROPART schema with permission-aware crawler policies,
-- crawl job tracking, and internal audit logs. Idempotent migration.

BEGIN;

ALTER TABLE IF EXISTS public.ziropart_sources
  ADD COLUMN IF NOT EXISTS permission_review_date DATE,
  ADD COLUMN IF NOT EXISTS approved_domains TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS permitted_methods TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS storage_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS public_display_allowed BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.ziropart_crawl_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id TEXT NOT NULL REFERENCES public.ziropart_sources(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'blocked_by_policy', 'failed')),
  products_discovered INTEGER NOT NULL DEFAULT 0,
  products_validated INTEGER NOT NULL DEFAULT 0,
  products_rejected INTEGER NOT NULL DEFAULT 0,
  error_summary TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.ziropart_crawl_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES public.ziropart_crawl_jobs(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL REFERENCES public.ziropart_sources(id) ON DELETE CASCADE,
  internal_url TEXT NOT NULL,
  extraction_status TEXT NOT NULL CHECK (extraction_status IN ('ok', 'partial', 'missing_price', 'rejected')),
  message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ziropart_crawl_jobs_source_started
  ON public.ziropart_crawl_jobs (source_id, started_at DESC);

CREATE INDEX IF NOT EXISTS idx_ziropart_crawl_logs_job
  ON public.ziropart_crawl_logs (job_id);

-- RLS: Keep internal crawl jobs and logs strictly hidden from anonymous/end-user clients.
ALTER TABLE public.ziropart_crawl_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ziropart_crawl_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ziropart_crawl_jobs_no_public_read ON public.ziropart_crawl_jobs;
CREATE POLICY ziropart_crawl_jobs_no_public_read
  ON public.ziropart_crawl_jobs FOR SELECT USING (FALSE);

DROP POLICY IF EXISTS ziropart_crawl_logs_no_public_read ON public.ziropart_crawl_logs;
CREATE POLICY ziropart_crawl_logs_no_public_read
  ON public.ziropart_crawl_logs FOR SELECT USING (FALSE);

COMMIT;

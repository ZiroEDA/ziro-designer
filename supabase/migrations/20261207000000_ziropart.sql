-- ZIROPART: Electronic Component Catalog & Price Engine Schema
-- Ensures full supplier provenance remains internal (service_role only),
-- while authenticated/anonymous clients read sanitized pricing and can submit price reports.

CREATE SEQUENCE IF NOT EXISTS public.ziro_id_seq START 100001;

CREATE TABLE IF NOT EXISTS public.sources (
  id text PRIMARY KEY,
  type text NOT NULL CHECK (type IN ('feed', 'import', 'kicad_library', 'scrape')),
  enabled boolean NOT NULL DEFAULT false,
  tos_reviewed boolean NOT NULL DEFAULT false,
  robots_allowed boolean NOT NULL DEFAULT false,
  cache_allowed boolean NOT NULL DEFAULT false,
  show_attribution boolean NOT NULL DEFAULT false,
  attribution_text text,
  max_req_per_min integer NOT NULL DEFAULT 10 CHECK (max_req_per_min >= 0),
  ttl_price_s integer NOT NULL DEFAULT 604800 CHECK (ttl_price_s > 0),
  ttl_stock_s integer NOT NULL DEFAULT 3600 CHECK (ttl_stock_s > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sources_tos_gate CHECK (NOT enabled OR (tos_reviewed AND robots_allowed))
);

CREATE TABLE IF NOT EXISTS public.parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ziro_id text NOT NULL UNIQUE CHECK (ziro_id ~ '^ZIRO-\d{6,}$'),
  mpn text NOT NULL,
  normalized_mpn text NOT NULL,
  manufacturer text NOT NULL DEFAULT 'Unassigned',
  normalized_manufacturer text NOT NULL DEFAULT '',
  category text NOT NULL DEFAULT 'Uncategorized',
  subcategory text,
  package_name text NOT NULL DEFAULT '',
  value text,
  description text NOT NULL DEFAULT '',
  symbol_lib_id text NOT NULL DEFAULT '',
  footprint_lib_id text NOT NULL DEFAULT '',
  datasheet_url text,
  image_url text,
  specs jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (normalized_manufacturer, normalized_mpn)
);

CREATE INDEX IF NOT EXISTS idx_parts_normalized_mpn ON public.parts (normalized_mpn);
CREATE INDEX IF NOT EXISTS idx_parts_category ON public.parts (category);

CREATE TABLE IF NOT EXISTS public.supplier_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  part_id uuid NOT NULL REFERENCES public.parts (id) ON DELETE CASCADE,
  source_id text NOT NULL REFERENCES public.sources (id) ON DELETE CASCADE,
  supplier_sku text NOT NULL DEFAULT '',
  product_url text,
  match_source text NOT NULL DEFAULT 'import',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (part_id, source_id, supplier_sku)
);

CREATE TABLE IF NOT EXISTS public.price_current (
  supplier_product_id uuid PRIMARY KEY REFERENCES public.supplier_products (id) ON DELETE CASCADE,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  price_breaks jsonb NOT NULL DEFAULT '[]'::jsonb,
  stock_qty integer CHECK (stock_qty IS NULL OR stock_qty >= 0),
  stock_verified boolean NOT NULL DEFAULT false,
  is_estimated boolean NOT NULL DEFAULT false,
  needs_review boolean NOT NULL DEFAULT false,
  raw_ref text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  fetched_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.price_history (
  id bigserial PRIMARY KEY,
  supplier_product_id uuid NOT NULL REFERENCES public.supplier_products (id) ON DELETE CASCADE,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  price_breaks jsonb NOT NULL,
  stock_qty integer,
  stock_verified boolean NOT NULL DEFAULT false,
  observed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.price_quarantine (
  id bigserial PRIMARY KEY,
  source_id text REFERENCES public.sources (id) ON DELETE SET NULL,
  part_id uuid REFERENCES public.parts (id) ON DELETE SET NULL,
  reason text NOT NULL,
  details text NOT NULL,
  raw_row jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.price_reports (
  id bigserial PRIMARY KEY,
  ziro_id text NOT NULL REFERENCES public.parts (ziro_id) ON DELETE CASCADE,
  reported_by uuid REFERENCES auth.users (id) ON DELETE SET NULL,
  reason text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.refresh_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  part_id uuid NOT NULL REFERENCES public.parts (id) ON DELETE CASCADE,
  source_id text NOT NULL REFERENCES public.sources (id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_refresh_jobs_active_unique
  ON public.refresh_jobs (part_id, source_id)
  WHERE status IN ('queued', 'running');

-- Strict RLS: provenance tables are internal only (service_role bypasses RLS).
ALTER TABLE public.sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.supplier_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_current ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_quarantine ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.price_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refresh_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS parts_public_read ON public.parts;
CREATE POLICY parts_public_read ON public.parts
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS price_reports_insert_auth ON public.price_reports;
CREATE POLICY price_reports_insert_auth ON public.price_reports
  FOR INSERT TO authenticated WITH CHECK (reported_by = auth.uid());

-- Public-safe catalog view / RPC: strips source_id, supplier_sku, product_url, raw_ref.
CREATE OR REPLACE FUNCTION public.get_ziropart_public_pricing(p_ziro_id text)
RETURNS TABLE (
  ziro_id text,
  currency text,
  price_breaks jsonb,
  stock_qty integer,
  stock_verified boolean,
  is_estimated boolean,
  needs_review boolean,
  updated_at timestamptz,
  attribution text
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.ziro_id,
    pc.currency,
    pc.price_breaks,
    CASE WHEN pc.stock_verified THEN pc.stock_qty ELSE NULL END AS stock_qty,
    pc.stock_verified,
    pc.is_estimated,
    pc.needs_review,
    pc.updated_at,
    CASE WHEN s.show_attribution THEN s.attribution_text ELSE NULL END AS attribution
  FROM public.parts p
  JOIN public.supplier_products sp ON sp.part_id = p.id
  JOIN public.sources s ON s.id = sp.source_id AND s.enabled = true
  JOIN public.price_current pc ON pc.supplier_product_id = sp.id
  WHERE p.ziro_id = p_ziro_id
  ORDER BY pc.needs_review ASC, pc.updated_at DESC
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.report_wrong_price(p_ziro_id text, p_reason text DEFAULT '')
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.price_current pc
  SET needs_review = true
  FROM public.supplier_products sp
  JOIN public.parts p ON p.id = sp.part_id
  WHERE pc.supplier_product_id = sp.id AND p.ziro_id = p_ziro_id;

  INSERT INTO public.price_reports (ziro_id, reported_by, reason)
  VALUES (p_ziro_id, auth.uid(), COALESCE(p_reason, ''));
END;
$$;

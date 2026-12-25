-- ZIROPART Unique Part Number System (ZP-000001, ZP-000002, ...)
-- Adds persistent, sequence-backed, concurrency-safe, immutable `ziropart_part_number`
-- with safe backfill for existing catalog rows and deduplicating registration RPC.

CREATE SEQUENCE IF NOT EXISTS public.ziropart_part_number_seq START 1;

CREATE OR REPLACE FUNCTION public.format_ziropart_part_number(p_seq bigint)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT 'ZP-' || lpad(p_seq::text, 6, '0');
$$;

ALTER TABLE public.parts
  ADD COLUMN IF NOT EXISTS ziropart_part_number text;

-- Safe backfill for any existing catalog rows missing `ziropart_part_number`.
-- Preserves all existing columns/IDs and advances the sequence past existing ZP-* numbers.
DO $$
DECLARE
  v_max_seq bigint;
  v_row record;
BEGIN
  SELECT COALESCE(MAX(substring(ziropart_part_number FROM '^ZP-(\d+)$')::bigint), 0)
  INTO v_max_seq
  FROM public.parts
  WHERE ziropart_part_number ~ '^ZP-\d+$';

  IF v_max_seq > 0 THEN
    PERFORM setval('public.ziropart_part_number_seq', v_max_seq, true);
  END IF;

  FOR v_row IN
    SELECT id
    FROM public.parts
    WHERE ziropart_part_number IS NULL
    ORDER BY created_at ASC, id ASC
  LOOP
    UPDATE public.parts
    SET ziropart_part_number = public.format_ziropart_part_number(nextval('public.ziropart_part_number_seq'))
    WHERE id = v_row.id AND ziropart_part_number IS NULL;
  END LOOP;
END $$;

ALTER TABLE public.parts
  ALTER COLUMN ziropart_part_number
  SET DEFAULT public.format_ziropart_part_number(nextval('public.ziropart_part_number_seq'));

ALTER TABLE public.parts
  ALTER COLUMN ziropart_part_number SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'parts_ziropart_part_number_format'
  ) THEN
    ALTER TABLE public.parts
      ADD CONSTRAINT parts_ziropart_part_number_format
      CHECK (ziropart_part_number ~ '^ZP-\d{6,}$');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'parts_ziropart_part_number_key'
  ) THEN
    ALTER TABLE public.parts
      ADD CONSTRAINT parts_ziropart_part_number_key
      UNIQUE (ziropart_part_number);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_parts_ziropart_part_number
  ON public.parts (ziropart_part_number);

-- Update unique deduplication constraint to allow distinct packages for the same MPN
-- while keeping (normalized_manufacturer, normalized_mpn, package_name) deduplicated.
ALTER TABLE public.parts
  DROP CONSTRAINT IF EXISTS parts_normalized_manufacturer_normalized_mpn_key;

CREATE UNIQUE INDEX IF NOT EXISTS idx_parts_dedup_identity
  ON public.parts (normalized_manufacturer, normalized_mpn, package_name)
  WHERE normalized_mpn <> '';

-- Immutability guard: once assigned, ziropart_part_number cannot be altered.
CREATE OR REPLACE FUNCTION public.prevent_ziropart_part_number_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.ziropart_part_number IS NOT NULL
     AND NEW.ziropart_part_number IS DISTINCT FROM OLD.ziropart_part_number THEN
    RAISE EXCEPTION 'ziropart_part_number (%) is immutable once assigned', OLD.ziropart_part_number;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_parts_immutable_part_number ON public.parts;
CREATE TRIGGER trg_parts_immutable_part_number
  BEFORE UPDATE ON public.parts
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_ziropart_part_number_mutation();

-- Concurrency-safe component registration / deduplication RPC.
CREATE OR REPLACE FUNCTION public.register_ziropart_component(
  p_mpn text,
  p_normalized_mpn text,
  p_manufacturer text DEFAULT 'Unassigned',
  p_normalized_manufacturer text DEFAULT '',
  p_category text DEFAULT 'Uncategorized',
  p_package_name text DEFAULT '',
  p_value text DEFAULT NULL,
  p_description text DEFAULT '',
  p_symbol_lib_id text DEFAULT '',
  p_footprint_lib_id text DEFAULT '',
  p_datasheet_url text DEFAULT NULL,
  p_specs jsonb DEFAULT '{}'::jsonb
)
RETURNS TABLE (
  part_id uuid,
  ziropart_part_number text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing_id uuid;
  v_existing_pn text;
  v_new_pn text;
BEGIN
  IF p_normalized_mpn IS NOT NULL AND p_normalized_mpn <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtext(p_normalized_manufacturer || '::' || p_normalized_mpn || '::' || COALESCE(p_package_name, '')));

    SELECT id, parts.ziropart_part_number
    INTO v_existing_id, v_existing_pn
    FROM public.parts
    WHERE normalized_manufacturer = p_normalized_manufacturer
      AND normalized_mpn = p_normalized_mpn
      AND (package_name = '' OR COALESCE(p_package_name, '') = '' OR package_name = p_package_name)
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      RETURN QUERY SELECT v_existing_id, v_existing_pn;
      RETURN;
    END IF;
  END IF;

  v_new_pn := public.format_ziropart_part_number(nextval('public.ziropart_part_number_seq'));

  INSERT INTO public.parts (
    ziro_id,
    ziropart_part_number,
    mpn,
    normalized_mpn,
    manufacturer,
    normalized_manufacturer,
    category,
    package_name,
    value,
    description,
    symbol_lib_id,
    footprint_lib_id,
    datasheet_url,
    specs
  )
  VALUES (
    v_new_pn,
    v_new_pn,
    p_mpn,
    p_normalized_mpn,
    p_manufacturer,
    p_normalized_manufacturer,
    p_category,
    COALESCE(p_package_name, ''),
    p_value,
    COALESCE(p_description, ''),
    COALESCE(p_symbol_lib_id, ''),
    COALESCE(p_footprint_lib_id, ''),
    p_datasheet_url,
    COALESCE(p_specs, '{}'::jsonb)
  )
  RETURNING id, parts.ziropart_part_number INTO v_existing_id, v_existing_pn;

  RETURN QUERY SELECT v_existing_id, v_existing_pn;
END;
$$;

-- Public pricing lookup supporting both ziropart_part_number (ZP-*) and legacy ziro_id.
CREATE OR REPLACE FUNCTION public.get_ziropart_public_pricing_by_part_number(p_part_number text)
RETURNS TABLE (
  ziropart_part_number text,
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
    p.ziropart_part_number,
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
  WHERE p.ziropart_part_number = p_part_number OR p.ziro_id = p_part_number
  ORDER BY pc.needs_review ASC, pc.updated_at DESC
  LIMIT 1;
$$;

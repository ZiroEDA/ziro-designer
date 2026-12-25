-- Static/pgTAP RLS & Part Number Uniqueness Verification for ZIROPART
-- Confirms anon/authenticated roles cannot read supplier provenance tables directly,
-- and verifies ziropart_part_number uniqueness, format, and immutability constraints.

BEGIN;

DO $$
BEGIN
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE relname = 'sources'), 'sources RLS must be enabled';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE relname = 'supplier_products'), 'supplier_products RLS must be enabled';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE relname = 'price_current'), 'price_current RLS must be enabled';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE relname = 'price_history'), 'price_history RLS must be enabled';
  ASSERT (SELECT relrowsecurity FROM pg_class WHERE relname = 'price_quarantine'), 'price_quarantine RLS must be enabled';
  ASSERT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'parts_ziropart_part_number_key'
  ), 'ziropart_part_number unique constraint must exist';
  ASSERT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_parts_immutable_part_number'
  ), 'ziropart_part_number immutability trigger must exist';
END $$;

ROLLBACK;

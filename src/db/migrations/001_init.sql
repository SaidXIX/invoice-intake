-- Extraction results: accepted, rejected and failed (SPEC §9.1).
-- Money uses numeric; line item amounts are decimal strings inside jsonb.

CREATE TABLE IF NOT EXISTS invoice_extractions (
  id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at                  timestamptz NOT NULL DEFAULT now(),
  status                      text NOT NULL CHECK (status IN ('accepted', 'rejected', 'failed')),

  rejection_reason            text,
  rejection_reasons           jsonb NOT NULL DEFAULT '[]'::jsonb,
  warnings                    jsonb NOT NULL DEFAULT '[]'::jsonb,

  supplier_name               text,
  invoice_number              text,
  invoice_date                date,
  invoice_date_raw            text,
  currency                    char(3),
  total                       numeric(18, 2),
  tax_amount                  numeric(18, 2),
  line_items                  jsonb NOT NULL DEFAULT '[]'::jsonb,

  source_name                 text,
  external_id                 text,
  source_text                 text NOT NULL,
  source_sha256               char(64) NOT NULL,
  llm_draft                   jsonb,
  error                       jsonb,

  provider                    text,
  model                       text,
  prompt_version              text,
  attempts                    integer,
  duration_ms                 integer,
  llm_duration_ms             integer,
  input_tokens                integer,
  output_tokens               integer,
  cache_read_input_tokens     integer,
  cache_creation_input_tokens integer,
  estimated_cost_usd          numeric(12, 6),
  cost_without_cache_usd      numeric(12, 6),

  -- A failed row always carries its error; other rows never do.
  CONSTRAINT invoice_extractions_error_iff_failed CHECK ((status = 'failed') = (error IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS invoice_extractions_status_created_at_idx
  ON invoice_extractions (status, created_at);

-- Duplicate lookup (SPEC §8.4); deliberately not unique.
CREATE INDEX IF NOT EXISTS invoice_extractions_supplier_number_idx
  ON invoice_extractions (lower(supplier_name), invoice_number);

CREATE INDEX IF NOT EXISTS invoice_extractions_source_sha256_idx
  ON invoice_extractions (source_sha256);

-- Aggregate only. No prompts, CVs, URLs, IP addresses or account identifiers.
CREATE TABLE IF NOT EXISTS public.hirly_operations (
  day date NOT NULL DEFAULT ((now() AT TIME ZONE 'UTC')::date),
  category text NOT NULL,
  calls bigint NOT NULL DEFAULT 0,
  failures bigint NOT NULL DEFAULT 0,
  input_tokens bigint NOT NULL DEFAULT 0,
  cached_tokens bigint NOT NULL DEFAULT 0,
  output_tokens bigint NOT NULL DEFAULT 0,
  missing_usage bigint NOT NULL DEFAULT 0,
  peak_usd numeric(20,10) NOT NULL DEFAULT 0,
  PRIMARY KEY(day, category)
);
ALTER TABLE public.hirly_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hirly_operations FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='anon') THEN
    REVOKE ALL ON public.hirly_operations FROM anon;
  END IF;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname='authenticated') THEN
    REVOKE ALL ON public.hirly_operations FROM authenticated;
  END IF;
END $$;

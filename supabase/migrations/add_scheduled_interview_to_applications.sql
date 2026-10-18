ALTER TABLE public.applications
    ADD COLUMN IF NOT EXISTS interview_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS interview_timezone TEXT,
    ADD COLUMN IF NOT EXISTS interview_message TEXT;

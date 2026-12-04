-- =============================================================================
-- Migrasi Token Ujian Per Sesi Aktif (Sesi 1 & Sesi 2)
-- Token tidak lagi terpisah per mata pelajaran, melainkan per Sesi aktif
-- (1 token untuk seluruh jadwal Sesi 1, 1 token untuk seluruh jadwal Sesi 2).
-- Idempoten & backward-compatible.
-- =============================================================================

ALTER TABLE public.institution_settings
  ADD COLUMN IF NOT EXISTS session_1_token TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS session_1_token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS session_2_token TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS session_2_token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- Backfill session_1_token & session_2_token dari jadwal aktif yang sudah ada (jika kosong)
DO $$
DECLARE
  v_tok1 TEXT;
  v_tok2 TEXT;
BEGIN
  SELECT NULLIF(BTRIM(exam_token), '') INTO v_tok1
  FROM public.exams
  WHERE COALESCE(session_number, 1) = 1
    AND NULLIF(BTRIM(exam_token), '') IS NOT NULL
  ORDER BY is_active DESC, token_updated_at DESC
  LIMIT 1;

  SELECT NULLIF(BTRIM(exam_token), '') INTO v_tok2
  FROM public.exams
  WHERE session_number = 2
    AND NULLIF(BTRIM(exam_token), '') IS NOT NULL
  ORDER BY is_active DESC, token_updated_at DESC
  LIMIT 1;

  UPDATE public.institution_settings
  SET
    session_1_token = CASE
      WHEN NULLIF(BTRIM(session_1_token), '') IS NULL AND v_tok1 IS NOT NULL THEN v_tok1
      ELSE session_1_token
    END,
    session_2_token = CASE
      WHEN NULLIF(BTRIM(session_2_token), '') IS NULL AND v_tok2 IS NOT NULL THEN v_tok2
      ELSE session_2_token
    END
  WHERE id = '00000000-0000-4000-8000-000000000001';

  -- Samakan exam_token pada seluruh jadwal sesuai token sesinya
  UPDATE public.exams ex
  SET exam_token = ins.session_1_token,
      token_updated_at = ins.session_1_token_updated_at
  FROM public.institution_settings ins
  WHERE ins.id = '00000000-0000-4000-8000-000000000001'
    AND COALESCE(ex.session_number, 1) = 1
    AND NULLIF(BTRIM(ins.session_1_token), '') IS NOT NULL;

  UPDATE public.exams ex
  SET exam_token = ins.session_2_token,
      token_updated_at = ins.session_2_token_updated_at
  FROM public.institution_settings ins
  WHERE ins.id = '00000000-0000-4000-8000-000000000001'
    AND ex.session_number = 2
    AND NULLIF(BTRIM(ins.session_2_token), '') IS NOT NULL;
END $$;

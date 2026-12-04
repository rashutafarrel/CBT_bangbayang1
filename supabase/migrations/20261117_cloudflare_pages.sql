-- Run manually in the Supabase SQL Editor after schema.sql. No remote project is
-- modified by this repository change.

ALTER TABLE public.institution_settings
  ADD COLUMN IF NOT EXISTS admin_pin_hash TEXT;
ALTER TABLE public.institution_settings
  DROP COLUMN IF EXISTS admin_pin;

INSERT INTO public.institution_settings (
  id, school_name, logo_url, academic_year, exam_event_name, kkm_score
) VALUES (
  '00000000-0000-4000-8000-000000000001',
  'Madrasah CBT', '', '2025/2026', 'Sistem Ujian Berbasis Komputer', 75
)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.admin_login_attempts (
  identifier_hash TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE public.admin_login_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_login_attempts FROM anon, authenticated;

CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_exam_number_lower
  ON public.participants (LOWER(exam_number));

ALTER TABLE public.institution_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_results ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read active exams" ON public.exams;
DROP POLICY IF EXISTS "Service role full access" ON public.questions;
REVOKE ALL ON public.institution_settings, public.exams, public.participants,
  public.questions, public.exam_sessions, public.student_answers, public.exam_results
  FROM anon, authenticated;

DROP POLICY IF EXISTS "Service role upload cbt-assets" ON storage.objects;
DROP POLICY IF EXISTS "Public read cbt-assets" ON storage.objects;
CREATE POLICY "Public read cbt-assets" ON storage.objects
  FOR SELECT USING (bucket_id = 'cbt-assets');
INSERT INTO storage.buckets (id, name, public)
VALUES ('cbt-assets', 'cbt-assets', true)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

CREATE OR REPLACE FUNCTION public.save_student_answers(
  p_session_id UUID,
  p_answers JSONB,
  p_remaining_seconds INTEGER DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exam_id UUID;
  v_completed BOOLEAN;
  v_item JSONB;
  v_question_id UUID;
BEGIN
  SELECT exam_id, is_completed INTO v_exam_id, v_completed
  FROM public.exam_sessions
  WHERE id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi tidak ditemukan';
  END IF;
  IF v_completed THEN
    RAISE EXCEPTION 'Sesi ujian telah berakhir';
  END IF;
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'array' THEN
    RAISE EXCEPTION 'Format jawaban tidak valid';
  END IF;

  UPDATE public.exam_sessions
  SET remaining_seconds = LEAST(remaining_seconds, GREATEST(p_remaining_seconds, 0))
  WHERE id = p_session_id
    AND p_remaining_seconds IS NOT NULL;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_answers)
  LOOP
    v_question_id := (v_item->>'question_id')::UUID;
    IF NOT EXISTS (
      SELECT 1 FROM public.questions
      WHERE id = v_question_id AND exam_id = v_exam_id
    ) THEN
      RAISE EXCEPTION 'Soal tidak sesuai dengan ujian pada sesi ini';
    END IF;

    INSERT INTO public.student_answers (
      session_id, question_id, selected_option, is_doubtful, updated_at
    ) VALUES (
      p_session_id,
      v_question_id,
      NULLIF(v_item->>'selected_option', '')::CHAR(1),
      COALESCE((v_item->>'is_doubtful')::BOOLEAN, FALSE),
      NOW()
    )
    ON CONFLICT (session_id, question_id) DO UPDATE SET
      selected_option = EXCLUDED.selected_option,
      is_doubtful = EXCLUDED.is_doubtful,
      updated_at = EXCLUDED.updated_at;
  END LOOP;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_session_violation(
  p_session_id UUID,
  p_violations_count INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.exam_sessions%ROWTYPE;
BEGIN
  UPDATE public.exam_sessions
  SET violations_count = GREATEST(violations_count, LEAST(GREATEST(p_violations_count, 0), 10))
  WHERE id = p_session_id AND is_completed = FALSE
  RETURNING * INTO v_session;

  IF FOUND THEN
    RETURN to_jsonb(v_session);
  END IF;

  SELECT * INTO v_session FROM public.exam_sessions WHERE id = p_session_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  RETURN to_jsonb(v_session);
END;
$$;

CREATE OR REPLACE FUNCTION public.finalize_session_and_grade(
  p_session_id UUID,
  p_forced_cheating BOOLEAN DEFAULT FALSE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.exam_sessions%ROWTYPE;
  v_exam public.exams%ROWTYPE;
  v_participant public.participants%ROWTYPE;
  v_result public.exam_results%ROWTYPE;
  v_kkm INTEGER;
  v_total INTEGER;
  v_correct INTEGER;
  v_empty INTEGER;
  v_weight NUMERIC;
  v_earned NUMERIC;
  v_score NUMERIC(5, 2);
  v_cheating BOOLEAN;
BEGIN
  SELECT * INTO v_session
  FROM public.exam_sessions
  WHERE id = p_session_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT * INTO v_exam FROM public.exams WHERE id = v_session.exam_id;
  SELECT * INTO v_participant FROM public.participants WHERE id = v_session.participant_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Peserta pada sesi tidak ditemukan';
  END IF;

  IF v_session.is_completed THEN
    SELECT * INTO v_result
    FROM public.exam_results
    WHERE session_id = v_session.id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Sesi selesai tidak memiliki hasil penilaian';
    END IF;
    RETURN jsonb_build_object(
      'result', to_jsonb(v_result),
      'exam', to_jsonb(v_exam),
      'participant', to_jsonb(v_participant)
    );
  END IF;

  SELECT kkm_score INTO v_kkm
  FROM public.institution_settings
  WHERE id = '00000000-0000-4000-8000-000000000001';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pengaturan institusi belum tersedia';
  END IF;

  SELECT
    COUNT(*)::INTEGER,
    COUNT(*) FILTER (WHERE a.selected_option = q.correct_answer)::INTEGER,
    COUNT(*) FILTER (WHERE a.selected_option IS NULL OR a.id IS NULL)::INTEGER,
    COALESCE(SUM(q.score_weight), 0),
    COALESCE(SUM(q.score_weight) FILTER (WHERE a.selected_option = q.correct_answer), 0)
  INTO v_total, v_correct, v_empty, v_weight, v_earned
  FROM public.questions q
  LEFT JOIN public.student_answers a
    ON a.question_id = q.id AND a.session_id = v_session.id
  WHERE q.exam_id = v_session.exam_id;

  v_score := CASE WHEN v_weight > 0 THEN ROUND((v_earned / v_weight) * 100, 2) ELSE 0 END;
  v_cheating := COALESCE(p_forced_cheating, FALSE) OR v_session.violations_count >= 3;

  UPDATE public.exam_sessions
  SET is_completed = TRUE,
      end_time = NOW(),
      status = CASE WHEN v_cheating THEN 'Dicurigai Curang' ELSE 'Selesai' END
  WHERE id = v_session.id;

  INSERT INTO public.exam_results (
    exam_id, participant_id, session_id, total_questions, total_correct,
    total_wrong, total_empty, final_score, passing_status,
    integrity_status, violations_count, completed_at
  ) VALUES (
    v_session.exam_id,
    v_session.participant_id,
    v_session.id,
    v_total,
    v_correct,
    v_total - v_correct - v_empty,
    v_empty,
    v_score,
    CASE WHEN v_score >= v_kkm THEN 'Lulus' ELSE 'Belum Lulus' END,
    CASE WHEN v_cheating THEN 'Dicurigai Curang' ELSE 'Normal' END,
    v_session.violations_count,
    NOW()
  )
  ON CONFLICT (exam_id, participant_id) DO UPDATE SET
    session_id = EXCLUDED.session_id,
    total_questions = EXCLUDED.total_questions,
    total_correct = EXCLUDED.total_correct,
    total_wrong = EXCLUDED.total_wrong,
    total_empty = EXCLUDED.total_empty,
    final_score = EXCLUDED.final_score,
    passing_status = EXCLUDED.passing_status,
    integrity_status = EXCLUDED.integrity_status,
    violations_count = EXCLUDED.violations_count,
    completed_at = EXCLUDED.completed_at
  RETURNING * INTO v_result;

  RETURN jsonb_build_object(
    'result', to_jsonb(v_result),
    'exam', to_jsonb(v_exam),
    'participant', to_jsonb(v_participant)
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_participant_exam(
  p_participant_id UUID,
  p_exam_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.exam_sessions
  WHERE participant_id = p_participant_id AND exam_id = p_exam_id;
  DELETE FROM public.exam_results
  WHERE participant_id = p_participant_id AND exam_id = p_exam_id;
  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.check_admin_login_limit(p_identifier_hash TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempts INTEGER;
BEGIN
  DELETE FROM public.admin_login_attempts
  WHERE window_started_at < NOW() - INTERVAL '1 day';

  INSERT INTO public.admin_login_attempts AS existing_attempt (
    identifier_hash, window_started_at, attempts
  )
  VALUES (p_identifier_hash, NOW(), 1)
  ON CONFLICT (identifier_hash) DO UPDATE SET
    attempts = CASE
      WHEN existing_attempt.window_started_at <= NOW() - INTERVAL '15 minutes' THEN 1
      ELSE existing_attempt.attempts + 1
    END,
    window_started_at = CASE
      WHEN existing_attempt.window_started_at <= NOW() - INTERVAL '15 minutes' THEN NOW()
      ELSE existing_attempt.window_started_at
    END
  RETURNING attempts INTO v_attempts;

  RETURN v_attempts <= 5;
END;
$$;

CREATE OR REPLACE FUNCTION public.reset_admin_login_limit(p_identifier_hash TEXT)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.admin_login_attempts WHERE identifier_hash = p_identifier_hash;
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.import_questions_bulk(UUID, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_session_violation(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_participant_exam(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_admin_login_limit(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_admin_login_limit(TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.import_questions_bulk(UUID, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_session_violation(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_participant_exam(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_admin_login_limit(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_admin_login_limit(TEXT) TO service_role;

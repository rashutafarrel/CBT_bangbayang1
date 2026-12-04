-- Audit & Security Hardening Migration (Idempotent)
-- Run manually in the Supabase SQL Editor after previous migrations.
-- Fixes:
-- 1. Support mata_pelajaran_id (and legacy exam_id) in save_student_answers & finalize_session_and_grade
-- 2. Enforce server-side exam duration deadline in save_student_answers
-- 3. Return effective subject KKM in finalize_session_and_grade
-- 4. Add transactional import_subject_questions_bulk RPC
-- 5. Add reusable check_rate_limit RPC backed by admin_login_attempts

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
  v_mata_pelajaran_id BIGINT;
  v_duration_minutes INTEGER;
  v_start_time TIMESTAMPTZ;
  v_completed BOOLEAN;
  v_server_remaining INTEGER;
  v_effective_remaining INTEGER;
  v_item JSONB;
  v_question_id UUID;
BEGIN
  SELECT es.exam_id, es.start_time, es.is_completed, ex.mata_pelajaran_id, ex.duration_minutes
  INTO v_exam_id, v_start_time, v_completed, v_mata_pelajaran_id, v_duration_minutes
  FROM public.exam_sessions es
  JOIN public.exams ex ON ex.id = es.exam_id
  WHERE es.id = p_session_id
  FOR UPDATE OF es;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi tidak ditemukan';
  END IF;
  IF v_completed THEN
    RAISE EXCEPTION 'Sesi ujian telah berakhir';
  END IF;
  IF NOW() > (v_start_time + make_interval(mins => v_duration_minutes) + INTERVAL '45 seconds') THEN
    RAISE EXCEPTION 'Waktu ujian telah berakhir';
  END IF;
  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'array' THEN
    RAISE EXCEPTION 'Format jawaban tidak valid';
  END IF;

  v_server_remaining := GREATEST(
    0,
    FLOOR(EXTRACT(EPOCH FROM ((v_start_time + make_interval(mins => v_duration_minutes)) - NOW())))::INTEGER
  );
  v_effective_remaining := CASE
    WHEN p_remaining_seconds IS NULL THEN v_server_remaining
    ELSE LEAST(v_server_remaining, GREATEST(p_remaining_seconds, 0))
  END;

  UPDATE public.exam_sessions
  SET remaining_seconds = LEAST(remaining_seconds, v_effective_remaining)
  WHERE id = p_session_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_answers)
  LOOP
    v_question_id := (v_item->>'question_id')::UUID;
    IF NOT EXISTS (
      SELECT 1 FROM public.questions q
      WHERE q.id = v_question_id
        AND (
          (v_mata_pelajaran_id IS NOT NULL AND q.mata_pelajaran_id = v_mata_pelajaran_id)
          OR (v_mata_pelajaran_id IS NULL AND q.exam_id = v_exam_id)
        )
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
  v_kkm NUMERIC;
  v_total INTEGER;
  v_correct INTEGER;
  v_empty INTEGER;
  v_weight NUMERIC;
  v_earned NUMERIC;
  v_score NUMERIC(5, 2);
  v_cheating BOOLEAN;
BEGIN
  SELECT * INTO v_session FROM public.exam_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT * INTO v_exam FROM public.exams WHERE id = v_session.exam_id;
  SELECT * INTO v_participant FROM public.participants WHERE id = v_session.participant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Peserta pada sesi tidak ditemukan'; END IF;

  SELECT COALESCE(mp."Nilai KKM", ins.kkm_score)::NUMERIC INTO v_kkm
  FROM public.exams ex
  LEFT JOIN public.mata_pelajaran mp ON mp.id = ex.mata_pelajaran_id
  CROSS JOIN public.institution_settings ins
  WHERE ex.id = v_exam.id
    AND ins.id = '00000000-0000-4000-8000-000000000001';
  IF NOT FOUND THEN RAISE EXCEPTION 'Pengaturan KKM belum tersedia'; END IF;

  IF v_session.is_completed THEN
    SELECT * INTO v_result FROM public.exam_results WHERE session_id = v_session.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Sesi selesai tidak memiliki hasil penilaian'; END IF;
    RETURN jsonb_build_object(
      'result', to_jsonb(v_result),
      'exam', to_jsonb(v_exam),
      'participant', to_jsonb(v_participant),
      'kkm_score', v_kkm
    );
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
  WHERE (
    (v_exam.mata_pelajaran_id IS NOT NULL AND q.mata_pelajaran_id = v_exam.mata_pelajaran_id)
    OR (v_exam.mata_pelajaran_id IS NULL AND q.exam_id = v_session.exam_id)
  );

  v_score := CASE WHEN v_weight > 0 THEN ROUND((v_earned / v_weight) * 100, 2) ELSE 0 END;
  v_cheating := COALESCE(p_forced_cheating, FALSE) OR v_session.violations_count >= 3;

  UPDATE public.exam_sessions
  SET is_completed = TRUE,
      end_time = NOW(),
      remaining_seconds = 0,
      status = CASE WHEN v_cheating THEN 'Dicurigai Curang' ELSE 'Selesai' END
  WHERE id = v_session.id;

  INSERT INTO public.exam_results (
    exam_id, participant_id, session_id, total_questions, total_correct, total_wrong,
    total_empty, final_score, passing_status, integrity_status, violations_count, completed_at
  ) VALUES (
    v_session.exam_id, v_session.participant_id, v_session.id, v_total, v_correct,
    v_total - v_correct - v_empty, v_empty, v_score,
    CASE WHEN v_score >= v_kkm THEN 'Lulus' ELSE 'Belum Lulus' END,
    CASE WHEN v_cheating THEN 'Dicurigai Curang' ELSE 'Normal' END,
    v_session.violations_count, NOW()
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
    'participant', to_jsonb(v_participant),
    'kkm_score', v_kkm
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.import_subject_questions_bulk(
  p_mata_pelajaran_id BIGINT,
  p_mode TEXT DEFAULT 'append',
  p_questions JSONB DEFAULT '[]'::jsonb
)
RETURNS TABLE (
  inserted_count INTEGER,
  total_for_subject INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_next_num INTEGER := 0;
  v_inserted INTEGER := 0;
  v_total INTEGER := 0;
  v_q_text TEXT;
  v_img_url TEXT;
  v_opt_a TEXT;
  v_opt_b TEXT;
  v_opt_c TEXT;
  v_opt_d TEXT;
  v_opt_a_img TEXT;
  v_opt_b_img TEXT;
  v_opt_c_img TEXT;
  v_opt_d_img TEXT;
  v_key TEXT;
  v_weight NUMERIC(6, 2);
BEGIN
  IF p_mode NOT IN ('append', 'replace') THEN
    RAISE EXCEPTION 'Mode impor harus append atau replace';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.mata_pelajaran WHERE id = p_mata_pelajaran_id) THEN
    RAISE EXCEPTION 'Mata pelajaran tidak ditemukan';
  END IF;

  IF jsonb_typeof(p_questions) <> 'array' OR jsonb_array_length(p_questions) = 0 THEN
    RAISE EXCEPTION 'Daftar soal impor tidak boleh kosong';
  END IF;

  IF p_mode = 'replace' THEN
    DELETE FROM public.questions WHERE mata_pelajaran_id = p_mata_pelajaran_id;
    v_next_num := 1;
  ELSE
    SELECT COALESCE(MAX(question_number), 0) + 1
    INTO v_next_num
    FROM public.questions
    WHERE mata_pelajaran_id = p_mata_pelajaran_id;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_questions)
  LOOP
    v_q_text := COALESCE(BTRIM(v_item->>'question_text'), '');
    v_img_url := COALESCE(BTRIM(v_item->>'image_url'), '');
    v_opt_a := COALESCE(BTRIM(v_item->>'option_a'), '');
    v_opt_b := COALESCE(BTRIM(v_item->>'option_b'), '');
    v_opt_c := COALESCE(BTRIM(v_item->>'option_c'), '');
    v_opt_d := COALESCE(BTRIM(v_item->>'option_d'), '');
    v_opt_a_img := COALESCE(BTRIM(v_item->>'option_a_image'), '');
    v_opt_b_img := COALESCE(BTRIM(v_item->>'option_b_image'), '');
    v_opt_c_img := COALESCE(BTRIM(v_item->>'option_c_image'), '');
    v_opt_d_img := COALESCE(BTRIM(v_item->>'option_d_image'), '');
    v_key := UPPER(COALESCE(BTRIM(v_item->>'correct_answer'), ''));
    v_weight := GREATEST(COALESCE((v_item->>'score_weight')::NUMERIC(6, 2), 1.0), 0.5);

    IF v_q_text = '' AND v_img_url = '' THEN
      RAISE EXCEPTION 'Pertanyaan dan gambar soal tidak boleh keduanya kosong';
    END IF;

    IF (v_opt_a = '' AND v_opt_a_img = '')
      OR (v_opt_b = '' AND v_opt_b_img = '')
      OR (v_opt_c = '' AND v_opt_c_img = '')
      OR (v_opt_d = '' AND v_opt_d_img = '') THEN
      RAISE EXCEPTION 'Setiap opsi A-D wajib memiliki teks jawaban atau gambar';
    END IF;

    IF v_key NOT IN ('A', 'B', 'C', 'D') THEN
      RAISE EXCEPTION 'Kunci jawaban % harus berupa huruf A, B, C, atau D', v_key;
    END IF;

    INSERT INTO public.questions (
      exam_id,
      mata_pelajaran_id,
      question_number,
      question_text,
      image_url,
      option_a,
      option_b,
      option_c,
      option_d,
      option_a_image,
      option_b_image,
      option_c_image,
      option_d_image,
      correct_answer,
      score_weight
    ) VALUES (
      NULL,
      p_mata_pelajaran_id,
      v_next_num,
      v_q_text,
      v_img_url,
      v_opt_a,
      v_opt_b,
      v_opt_c,
      v_opt_d,
      v_opt_a_img,
      v_opt_b_img,
      v_opt_c_img,
      v_opt_d_img,
      v_key,
      v_weight
    );

    v_next_num := v_next_num + 1;
    v_inserted := v_inserted + 1;
  END LOOP;

  SELECT COUNT(*)::INTEGER INTO v_total FROM public.questions WHERE mata_pelajaran_id = p_mata_pelajaran_id;
  RETURN QUERY SELECT v_inserted, v_total;
END;
$$;

CREATE OR REPLACE FUNCTION public.check_rate_limit(
  p_identifier_hash TEXT,
  p_max_attempts INTEGER DEFAULT 10,
  p_window_minutes INTEGER DEFAULT 15
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempts INTEGER;
  v_window INTERVAL;
BEGIN
  v_window := make_interval(mins => GREATEST(p_window_minutes, 1));

  DELETE FROM public.admin_login_attempts
  WHERE window_started_at < NOW() - INTERVAL '1 day';

  INSERT INTO public.admin_login_attempts AS existing_attempt (
    identifier_hash, window_started_at, attempts
  )
  VALUES (p_identifier_hash, NOW(), 1)
  ON CONFLICT (identifier_hash) DO UPDATE SET
    attempts = CASE
      WHEN existing_attempt.window_started_at <= NOW() - v_window THEN 1
      ELSE existing_attempt.attempts + 1
    END,
    window_started_at = CASE
      WHEN existing_attempt.window_started_at <= NOW() - v_window THEN NOW()
      ELSE existing_attempt.window_started_at
    END
  RETURNING attempts INTO v_attempts;

  RETURN v_attempts <= GREATEST(p_max_attempts, 1);
END;
$$;

REVOKE ALL ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.import_subject_questions_bulk(BIGINT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.import_subject_questions_bulk(BIGINT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;

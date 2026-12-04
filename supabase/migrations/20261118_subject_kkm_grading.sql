-- Use the KKM configured on the related mata_pelajaran when grading a session.
-- The institution KKM remains only as a legacy fallback for exams without a subject link.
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

  IF v_session.is_completed THEN
    SELECT * INTO v_result FROM public.exam_results WHERE session_id = v_session.id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Sesi selesai tidak memiliki hasil penilaian'; END IF;
    RETURN jsonb_build_object('result', to_jsonb(v_result), 'exam', to_jsonb(v_exam), 'participant', to_jsonb(v_participant));
  END IF;

  SELECT COALESCE(mp."Nilai KKM", ins.kkm_score)::NUMERIC INTO v_kkm
  FROM public.exams ex
  LEFT JOIN public.mata_pelajaran mp ON mp.id = ex.mata_pelajaran_id
  CROSS JOIN public.institution_settings ins
  WHERE ex.id = v_exam.id
    AND ins.id = '00000000-0000-4000-8000-000000000001';
  IF NOT FOUND THEN RAISE EXCEPTION 'Pengaturan KKM belum tersedia'; END IF;

  SELECT COUNT(*)::INTEGER,
    COUNT(*) FILTER (WHERE a.selected_option = q.correct_answer)::INTEGER,
    COUNT(*) FILTER (WHERE a.selected_option IS NULL OR a.id IS NULL)::INTEGER,
    COALESCE(SUM(q.score_weight), 0),
    COALESCE(SUM(q.score_weight) FILTER (WHERE a.selected_option = q.correct_answer), 0)
  INTO v_total, v_correct, v_empty, v_weight, v_earned
  FROM public.questions q
  LEFT JOIN public.student_answers a ON a.question_id = q.id AND a.session_id = v_session.id
  WHERE q.exam_id = v_session.exam_id;

  v_score := CASE WHEN v_weight > 0 THEN ROUND((v_earned / v_weight) * 100, 2) ELSE 0 END;
  v_cheating := COALESCE(p_forced_cheating, FALSE) OR v_session.violations_count >= 3;

  UPDATE public.exam_sessions SET is_completed = TRUE, end_time = NOW(),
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
    session_id = EXCLUDED.session_id, total_questions = EXCLUDED.total_questions,
    total_correct = EXCLUDED.total_correct, total_wrong = EXCLUDED.total_wrong,
    total_empty = EXCLUDED.total_empty, final_score = EXCLUDED.final_score,
    passing_status = EXCLUDED.passing_status, integrity_status = EXCLUDED.integrity_status,
    violations_count = EXCLUDED.violations_count, completed_at = EXCLUDED.completed_at
  RETURNING * INTO v_result;

  RETURN jsonb_build_object('result', to_jsonb(v_result), 'exam', to_jsonb(v_exam), 'participant', to_jsonb(v_participant));
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN) TO service_role;

-- =============================================================================
-- Migrasi Fitur Soal Essay / Uraian + Koreksi Proktor & Penilaian Ulang Atomik
-- =============================================================================
-- Jalankan file ini di Supabase SQL Editor (aman dijalankan berulang / idempoten).
-- =============================================================================

-- 1. Kolom & Constraint Baru pada public.questions
ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS question_type TEXT NOT NULL DEFAULT 'multiple_choice',
  ADD COLUMN IF NOT EXISTS essay_reference_answer TEXT NOT NULL DEFAULT '';

ALTER TABLE public.questions
  ALTER COLUMN correct_answer DROP NOT NULL;

ALTER TABLE public.questions
  DROP CONSTRAINT IF EXISTS questions_question_type_check,
  DROP CONSTRAINT IF EXISTS questions_correct_answer_check,
  DROP CONSTRAINT IF EXISTS chk_option_a_content,
  DROP CONSTRAINT IF EXISTS chk_option_b_content,
  DROP CONSTRAINT IF EXISTS chk_option_c_content,
  DROP CONSTRAINT IF EXISTS chk_option_d_content;

ALTER TABLE public.questions
  ADD CONSTRAINT questions_question_type_check CHECK (question_type IN ('multiple_choice', 'essay')),
  ADD CONSTRAINT questions_correct_answer_check CHECK (
    (question_type = 'essay' AND correct_answer IS NULL)
    OR (question_type = 'multiple_choice' AND correct_answer IN ('A', 'B', 'C', 'D'))
  ),
  ADD CONSTRAINT chk_option_a_content CHECK (
    question_type = 'essay' OR NULLIF(BTRIM(option_a), '') IS NOT NULL OR NULLIF(BTRIM(option_a_image), '') IS NOT NULL
  ),
  ADD CONSTRAINT chk_option_b_content CHECK (
    question_type = 'essay' OR NULLIF(BTRIM(option_b), '') IS NOT NULL OR NULLIF(BTRIM(option_b_image), '') IS NOT NULL
  ),
  ADD CONSTRAINT chk_option_c_content CHECK (
    question_type = 'essay' OR NULLIF(BTRIM(option_c), '') IS NOT NULL OR NULLIF(BTRIM(option_c_image), '') IS NOT NULL
  ),
  ADD CONSTRAINT chk_option_d_content CHECK (
    question_type = 'essay' OR NULLIF(BTRIM(option_d), '') IS NOT NULL OR NULLIF(BTRIM(option_d_image), '') IS NOT NULL
  );

-- 2. Kolom Baru pada public.student_answers (Jawaban Uraian + Skor Koreksi Guru)
ALTER TABLE public.student_answers
  ADD COLUMN IF NOT EXISTS answer_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS essay_score NUMERIC(6, 2) NULL,
  ADD COLUMN IF NOT EXISTS essay_feedback TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS graded_at TIMESTAMPTZ NULL;

ALTER TABLE public.student_answers
  DROP CONSTRAINT IF EXISTS student_answers_essay_score_check;

ALTER TABLE public.student_answers
  ADD CONSTRAINT student_answers_essay_score_check CHECK (essay_score IS NULL OR essay_score >= 0);

-- 3. Kolom Status Koreksi Essay pada public.exam_results
ALTER TABLE public.exam_results
  ADD COLUMN IF NOT EXISTS essay_total INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS essay_graded INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS essay_grading_status TEXT NOT NULL DEFAULT 'none';

ALTER TABLE public.exam_results
  DROP CONSTRAINT IF EXISTS exam_results_essay_grading_status_check;

ALTER TABLE public.exam_results
  ADD CONSTRAINT exam_results_essay_grading_status_check CHECK (
    essay_grading_status IN ('none', 'pending', 'graded')
  );

-- 4. Update RPC save_student_answers untuk mendukung answer_text (soal essay)
CREATE OR REPLACE FUNCTION public.save_student_answers(
  p_session_id UUID,
  p_answers JSONB,
  p_remaining_seconds INTEGER DEFAULT NULL,
  p_participant_id UUID DEFAULT NULL,
  p_exam_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exam_id UUID;
  v_participant_id UUID;
  v_mata_pelajaran_id BIGINT;
  v_duration_minutes INTEGER;
  v_extra_minutes INTEGER;
  v_total_minutes INTEGER;
  v_start_time TIMESTAMPTZ;
  v_completed BOOLEAN;
  v_current_remaining INTEGER;
  v_server_remaining INTEGER;
  v_dedup_count INTEGER := 0;
  v_invalid_option_count INTEGER := 0;
  v_invalid_question_count INTEGER := 0;
  v_saved_count INTEGER := 0;
BEGIN
  SELECT
    es.exam_id,
    es.participant_id,
    es.start_time,
    es.is_completed,
    es.remaining_seconds,
    COALESCE(es.extra_minutes, 0),
    ex.mata_pelajaran_id,
    ex.duration_minutes
  INTO
    v_exam_id,
    v_participant_id,
    v_start_time,
    v_completed,
    v_current_remaining,
    v_extra_minutes,
    v_mata_pelajaran_id,
    v_duration_minutes
  FROM public.exam_sessions es
  JOIN public.exams ex ON ex.id = es.exam_id
  WHERE es.id = p_session_id
  FOR UPDATE OF es;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi tidak ditemukan';
  END IF;

  IF p_participant_id IS NOT NULL AND v_participant_id <> p_participant_id THEN
    RAISE EXCEPTION 'Kepemilikan sesi tidak valid';
  END IF;

  IF p_exam_id IS NOT NULL AND v_exam_id <> p_exam_id THEN
    RAISE EXCEPTION 'Jadwal ujian pada sesi tidak valid';
  END IF;

  IF v_completed THEN
    RAISE EXCEPTION 'Sesi ujian telah berakhir';
  END IF;

  v_total_minutes := GREATEST(v_duration_minutes, 1) + GREATEST(v_extra_minutes, 0);

  IF NOW() > (v_start_time + make_interval(mins => v_total_minutes) + INTERVAL '45 seconds') THEN
    RAISE EXCEPTION 'Waktu ujian telah berakhir';
  END IF;

  IF p_answers IS NULL OR jsonb_typeof(p_answers) <> 'array' THEN
    RAISE EXCEPTION 'Format jawaban tidak valid';
  END IF;

  IF jsonb_array_length(p_answers) > 250 THEN
    RAISE EXCEPTION 'Jumlah jawaban dalam satu batch melebihi batas maksimal';
  END IF;

  v_server_remaining := GREATEST(
    0,
    FLOOR(EXTRACT(EPOCH FROM ((v_start_time + make_interval(mins => v_total_minutes)) - NOW())))::INTEGER
  );

  UPDATE public.exam_sessions
  SET remaining_seconds = v_server_remaining,
      last_synced_at = NOW()
  WHERE id = p_session_id;

  IF jsonb_array_length(p_answers) = 0 THEN
    RETURN jsonb_build_object(
      'ok', TRUE,
      'saved_count', 0,
      'skipped_stale_count', 0,
      'remaining_seconds', v_server_remaining,
      'server_time', NOW()
    );
  END IF;

  WITH raw_items AS (
    SELECT
      (elem->>'question_id')::UUID AS question_id,
      NULLIF(BTRIM(COALESCE(elem->>'selected_option', '')), '') AS selected_option,
      LEFT(COALESCE(elem->>'answer_text', ''), 10000) AS answer_text,
      COALESCE((elem->>'is_doubtful')::BOOLEAN, FALSE) AS is_doubtful,
      GREATEST(COALESCE((elem->>'client_revision')::BIGINT, 0), 0) AS client_revision,
      ord
    FROM jsonb_array_elements(p_answers) WITH ORDINALITY AS t(elem, ord)
  ),
  dedup AS (
    SELECT DISTINCT ON (question_id)
      question_id,
      selected_option,
      answer_text,
      is_doubtful,
      client_revision
    FROM raw_items
    ORDER BY question_id, client_revision DESC, ord DESC
  )
  SELECT
    COUNT(*)::INTEGER,
    COUNT(*) FILTER (
      WHERE selected_option IS NOT NULL AND selected_option NOT IN ('A', 'B', 'C', 'D')
    )::INTEGER,
    COUNT(*) FILTER (
      WHERE NOT EXISTS (
        SELECT 1
        FROM public.questions q
        WHERE q.id = dedup.question_id
          AND (
            (v_mata_pelajaran_id IS NOT NULL AND q.mata_pelajaran_id = v_mata_pelajaran_id)
            OR (v_mata_pelajaran_id IS NULL AND q.exam_id = v_exam_id)
          )
      )
    )::INTEGER
  INTO v_dedup_count, v_invalid_option_count, v_invalid_question_count
  FROM dedup;

  IF v_invalid_option_count > 0 THEN
    RAISE EXCEPTION 'Opsi jawaban harus berupa A, B, C, D, atau kosong';
  END IF;

  IF v_invalid_question_count > 0 THEN
    RAISE EXCEPTION 'Soal tidak sesuai dengan ujian pada sesi ini';
  END IF;

  WITH raw_items AS (
    SELECT
      (elem->>'question_id')::UUID AS question_id,
      NULLIF(BTRIM(COALESCE(elem->>'selected_option', '')), '')::CHAR(1) AS selected_option,
      LEFT(COALESCE(elem->>'answer_text', ''), 10000) AS answer_text,
      COALESCE((elem->>'is_doubtful')::BOOLEAN, FALSE) AS is_doubtful,
      GREATEST(COALESCE((elem->>'client_revision')::BIGINT, 0), 0) AS client_revision,
      ord
    FROM jsonb_array_elements(p_answers) WITH ORDINALITY AS t(elem, ord)
  ),
  dedup AS (
    SELECT DISTINCT ON (question_id)
      question_id,
      selected_option,
      answer_text,
      is_doubtful,
      client_revision
    FROM raw_items
    ORDER BY question_id, client_revision DESC, ord DESC
  ),
  upserted AS (
    INSERT INTO public.student_answers (
      session_id,
      question_id,
      selected_option,
      answer_text,
      is_doubtful,
      client_revision,
      updated_at
    )
    SELECT
      p_session_id,
      d.question_id,
      d.selected_option,
      d.answer_text,
      d.is_doubtful,
      d.client_revision,
      NOW()
    FROM dedup d
    ORDER BY d.question_id
    ON CONFLICT (session_id, question_id) DO UPDATE SET
      selected_option = EXCLUDED.selected_option,
      answer_text = EXCLUDED.answer_text,
      is_doubtful = EXCLUDED.is_doubtful,
      client_revision = EXCLUDED.client_revision,
      updated_at = NOW()
    WHERE EXCLUDED.client_revision >= public.student_answers.client_revision
    RETURNING 1
  )
  SELECT COUNT(*)::INTEGER INTO v_saved_count FROM upserted;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'saved_count', v_saved_count,
    'skipped_stale_count', GREATEST(v_dedup_count - v_saved_count, 0),
    'remaining_seconds', v_server_remaining,
    'server_time', NOW()
  );
END;
$$;

-- 5. Update RPC finalize_session_and_grade untuk soal PG + Essay
CREATE OR REPLACE FUNCTION public.finalize_session_and_grade(
  p_session_id UUID,
  p_forced_cheating BOOLEAN DEFAULT FALSE,
  p_answers JSONB DEFAULT NULL,
  p_participant_id UUID DEFAULT NULL,
  p_exam_id UUID DEFAULT NULL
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
  v_wrong INTEGER;
  v_empty INTEGER;
  v_essay_total INTEGER;
  v_essay_graded INTEGER;
  v_essay_status TEXT;
  v_weight NUMERIC;
  v_earned NUMERIC;
  v_score NUMERIC(5, 2);
  v_cheating BOOLEAN;
  v_total_minutes INTEGER;
  v_within_grace BOOLEAN;
  v_invalid_option_count INTEGER := 0;
  v_invalid_question_count INTEGER := 0;
BEGIN
  SELECT * INTO v_session FROM public.exam_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_participant_id IS NOT NULL AND v_session.participant_id <> p_participant_id THEN
    RAISE EXCEPTION 'Kepemilikan sesi tidak valid';
  END IF;

  IF p_exam_id IS NOT NULL AND v_session.exam_id <> p_exam_id THEN
    RAISE EXCEPTION 'Jadwal ujian pada sesi tidak valid';
  END IF;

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
      'kkm_score', v_kkm,
      'already_completed', TRUE
    );
  END IF;

  v_total_minutes := GREATEST(v_exam.duration_minutes, 1) + GREATEST(COALESCE(v_session.extra_minutes, 0), 0);
  v_within_grace := NOW() <= (
    v_session.start_time + make_interval(mins => v_total_minutes) + INTERVAL '45 seconds'
  );

  IF v_within_grace
     AND p_answers IS NOT NULL
     AND jsonb_typeof(p_answers) = 'array'
     AND jsonb_array_length(p_answers) > 0
     AND jsonb_array_length(p_answers) <= 250 THEN
    WITH raw_items AS (
      SELECT
        (elem->>'question_id')::UUID AS question_id,
        NULLIF(BTRIM(COALESCE(elem->>'selected_option', '')), '') AS selected_option,
        LEFT(COALESCE(elem->>'answer_text', ''), 10000) AS answer_text,
        COALESCE((elem->>'is_doubtful')::BOOLEAN, FALSE) AS is_doubtful,
        GREATEST(COALESCE((elem->>'client_revision')::BIGINT, 0), 0) AS client_revision,
        ord
      FROM jsonb_array_elements(p_answers) WITH ORDINALITY AS t(elem, ord)
    ),
    dedup AS (
      SELECT DISTINCT ON (question_id)
        question_id,
        selected_option,
        answer_text,
        is_doubtful,
        client_revision
      FROM raw_items
      ORDER BY question_id, client_revision DESC, ord DESC
    )
    SELECT
      COUNT(*) FILTER (
        WHERE selected_option IS NOT NULL AND selected_option NOT IN ('A', 'B', 'C', 'D')
      )::INTEGER,
      COUNT(*) FILTER (
        WHERE NOT EXISTS (
          SELECT 1
          FROM public.questions q
          WHERE q.id = dedup.question_id
            AND (
              (v_exam.mata_pelajaran_id IS NOT NULL AND q.mata_pelajaran_id = v_exam.mata_pelajaran_id)
              OR (v_exam.mata_pelajaran_id IS NULL AND q.exam_id = v_session.exam_id)
            )
        )
      )::INTEGER
    INTO v_invalid_option_count, v_invalid_question_count
    FROM dedup;

    IF v_invalid_option_count = 0 AND v_invalid_question_count = 0 THEN
      WITH raw_items AS (
        SELECT
          (elem->>'question_id')::UUID AS question_id,
          NULLIF(BTRIM(COALESCE(elem->>'selected_option', '')), '')::CHAR(1) AS selected_option,
          LEFT(COALESCE(elem->>'answer_text', ''), 10000) AS answer_text,
          COALESCE((elem->>'is_doubtful')::BOOLEAN, FALSE) AS is_doubtful,
          GREATEST(COALESCE((elem->>'client_revision')::BIGINT, 0), 0) AS client_revision,
          ord
        FROM jsonb_array_elements(p_answers) WITH ORDINALITY AS t(elem, ord)
      ),
      dedup AS (
        SELECT DISTINCT ON (question_id)
          question_id,
          selected_option,
          answer_text,
          is_doubtful,
          client_revision
        FROM raw_items
        ORDER BY question_id, client_revision DESC, ord DESC
      )
      INSERT INTO public.student_answers (
        session_id,
        question_id,
        selected_option,
        answer_text,
        is_doubtful,
        client_revision,
        updated_at
      )
      SELECT
        v_session.id,
        d.question_id,
        d.selected_option,
        d.answer_text,
        d.is_doubtful,
        d.client_revision,
        NOW()
      FROM dedup d
      ORDER BY d.question_id
      ON CONFLICT (session_id, question_id) DO UPDATE SET
        selected_option = EXCLUDED.selected_option,
        answer_text = EXCLUDED.answer_text,
        is_doubtful = EXCLUDED.is_doubtful,
        client_revision = EXCLUDED.client_revision,
        updated_at = NOW()
      WHERE EXCLUDED.client_revision >= public.student_answers.client_revision;
    END IF;
  END IF;

  SELECT
    COUNT(*)::INTEGER,
    COUNT(*) FILTER (
      WHERE COALESCE(q.question_type, 'multiple_choice') = 'multiple_choice'
        AND a.selected_option = q.correct_answer
    )::INTEGER,
    COUNT(*) FILTER (
      WHERE COALESCE(q.question_type, 'multiple_choice') = 'multiple_choice'
        AND a.selected_option IS NOT NULL
        AND a.selected_option <> q.correct_answer
    )::INTEGER,
    COUNT(*) FILTER (
      WHERE (
        COALESCE(q.question_type, 'multiple_choice') = 'multiple_choice'
        AND (a.id IS NULL OR a.selected_option IS NULL)
      ) OR (
        q.question_type = 'essay'
        AND (a.id IS NULL OR NULLIF(BTRIM(COALESCE(a.answer_text, '')), '') IS NULL)
      )
    )::INTEGER,
    COUNT(*) FILTER (WHERE q.question_type = 'essay')::INTEGER,
    COUNT(*) FILTER (WHERE q.question_type = 'essay' AND a.essay_score IS NOT NULL)::INTEGER,
    COALESCE(SUM(q.score_weight), 0),
    COALESCE(SUM(
      CASE
        WHEN q.question_type = 'essay' THEN LEAST(GREATEST(COALESCE(a.essay_score, 0), 0), q.score_weight)
        WHEN a.selected_option = q.correct_answer THEN q.score_weight
        ELSE 0
      END
    ), 0)
  INTO v_total, v_correct, v_wrong, v_empty, v_essay_total, v_essay_graded, v_weight, v_earned
  FROM public.questions q
  LEFT JOIN public.student_answers a
    ON a.question_id = q.id AND a.session_id = v_session.id
  WHERE (
    (v_exam.mata_pelajaran_id IS NOT NULL AND q.mata_pelajaran_id = v_exam.mata_pelajaran_id)
    OR (v_exam.mata_pelajaran_id IS NULL AND q.exam_id = v_session.exam_id)
  );

  v_score := CASE WHEN v_weight > 0 THEN ROUND((v_earned / v_weight) * 100, 2) ELSE 0 END;
  v_essay_status := CASE
    WHEN v_essay_total = 0 THEN 'none'
    WHEN v_essay_graded >= v_essay_total THEN 'graded'
    ELSE 'pending'
  END;
  v_cheating := COALESCE(p_forced_cheating, FALSE) OR v_session.violations_count >= 3;

  UPDATE public.exam_sessions
  SET is_completed = TRUE,
      end_time = NOW(),
      remaining_seconds = 0,
      last_synced_at = COALESCE(last_synced_at, NOW()),
      status = CASE WHEN v_cheating THEN 'Dicurigai Curang' ELSE 'Selesai' END
  WHERE id = v_session.id;

  INSERT INTO public.exam_results (
    exam_id, participant_id, session_id, total_questions, total_correct, total_wrong,
    total_empty, essay_total, essay_graded, essay_grading_status,
    final_score, passing_status, integrity_status, violations_count, completed_at
  ) VALUES (
    v_session.exam_id, v_session.participant_id, v_session.id, v_total, v_correct,
    v_wrong, v_empty, v_essay_total, v_essay_graded, v_essay_status,
    v_score,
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
    essay_total = EXCLUDED.essay_total,
    essay_graded = EXCLUDED.essay_graded,
    essay_grading_status = EXCLUDED.essay_grading_status,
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
    'kkm_score', v_kkm,
    'already_completed', FALSE
  );
END;
$$;

-- 6. RPC Baru: Koreksi Essay oleh Guru/Proktor & Hitung Ulang Nilai Akhir Atomik
CREATE OR REPLACE FUNCTION public.grade_session_essays(
  p_session_id UUID,
  p_grades JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.exam_sessions%ROWTYPE;
  v_exam public.exams%ROWTYPE;
  v_result public.exam_results%ROWTYPE;
  v_kkm NUMERIC;
  v_item JSONB;
  v_q_id UUID;
  v_score_input NUMERIC(6, 2);
  v_feedback TEXT;
  v_q_weight NUMERIC(6, 2);
  v_q_type TEXT;
  v_total INTEGER;
  v_correct INTEGER;
  v_wrong INTEGER;
  v_empty INTEGER;
  v_essay_total INTEGER;
  v_essay_graded INTEGER;
  v_essay_status TEXT;
  v_weight NUMERIC;
  v_earned NUMERIC;
  v_score NUMERIC(5, 2);
BEGIN
  SELECT * INTO v_session FROM public.exam_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi ujian tidak ditemukan';
  END IF;

  IF NOT v_session.is_completed THEN
    RAISE EXCEPTION 'Sesi ujian masih berlangsung dan belum dapat dikoreksi';
  END IF;

  SELECT * INTO v_exam FROM public.exams WHERE id = v_session.exam_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal ujian tidak ditemukan';
  END IF;

  IF p_grades IS NULL OR jsonb_typeof(p_grades) <> 'array' OR jsonb_array_length(p_grades) = 0 THEN
    RAISE EXCEPTION 'Daftar nilai essay tidak boleh kosong';
  END IF;

  IF jsonb_array_length(p_grades) > 250 THEN
    RAISE EXCEPTION 'Jumlah penilaian essay melebihi batas maksimal';
  END IF;

  SELECT COALESCE(mp."Nilai KKM", ins.kkm_score)::NUMERIC INTO v_kkm
  FROM public.exams ex
  LEFT JOIN public.mata_pelajaran mp ON mp.id = ex.mata_pelajaran_id
  CROSS JOIN public.institution_settings ins
  WHERE ex.id = v_exam.id
    AND ins.id = '00000000-0000-4000-8000-000000000001';
  IF NOT FOUND THEN
    v_kkm := 75;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_grades)
  LOOP
    v_q_id := (v_item->>'question_id')::UUID;
    v_score_input := (v_item->>'essay_score')::NUMERIC(6, 2);
    v_feedback := LEFT(COALESCE(BTRIM(v_item->>'essay_feedback'), ''), 2000);

    SELECT q.score_weight, COALESCE(q.question_type, 'multiple_choice')
    INTO v_q_weight, v_q_type
    FROM public.questions q
    WHERE q.id = v_q_id
      AND (
        (v_exam.mata_pelajaran_id IS NOT NULL AND q.mata_pelajaran_id = v_exam.mata_pelajaran_id)
        OR (v_exam.mata_pelajaran_id IS NULL AND q.exam_id = v_session.exam_id)
      );

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Soal essay tidak sesuai dengan ujian pada sesi ini';
    END IF;

    IF v_q_type <> 'essay' THEN
      RAISE EXCEPTION 'Hanya soal bertipe essay yang dapat diberi nilai manual';
    END IF;

    IF v_score_input IS NULL OR v_score_input < 0 OR v_score_input > v_q_weight THEN
      RAISE EXCEPTION 'Skor essay harus berada antara 0 sampai bobot maksimal (%)', v_q_weight;
    END IF;

    INSERT INTO public.student_answers (
      session_id,
      question_id,
      selected_option,
      answer_text,
      is_doubtful,
      essay_score,
      essay_feedback,
      graded_at,
      updated_at
    ) VALUES (
      v_session.id,
      v_q_id,
      NULL,
      '',
      FALSE,
      v_score_input,
      v_feedback,
      NOW(),
      NOW()
    )
    ON CONFLICT (session_id, question_id) DO UPDATE SET
      essay_score = EXCLUDED.essay_score,
      essay_feedback = EXCLUDED.essay_feedback,
      graded_at = NOW();
  END LOOP;

  SELECT
    COUNT(*)::INTEGER,
    COUNT(*) FILTER (
      WHERE COALESCE(q.question_type, 'multiple_choice') = 'multiple_choice'
        AND a.selected_option = q.correct_answer
    )::INTEGER,
    COUNT(*) FILTER (
      WHERE COALESCE(q.question_type, 'multiple_choice') = 'multiple_choice'
        AND a.selected_option IS NOT NULL
        AND a.selected_option <> q.correct_answer
    )::INTEGER,
    COUNT(*) FILTER (
      WHERE (
        COALESCE(q.question_type, 'multiple_choice') = 'multiple_choice'
        AND (a.id IS NULL OR a.selected_option IS NULL)
      ) OR (
        q.question_type = 'essay'
        AND (a.id IS NULL OR NULLIF(BTRIM(COALESCE(a.answer_text, '')), '') IS NULL)
      )
    )::INTEGER,
    COUNT(*) FILTER (WHERE q.question_type = 'essay')::INTEGER,
    COUNT(*) FILTER (WHERE q.question_type = 'essay' AND a.essay_score IS NOT NULL)::INTEGER,
    COALESCE(SUM(q.score_weight), 0),
    COALESCE(SUM(
      CASE
        WHEN q.question_type = 'essay' THEN LEAST(GREATEST(COALESCE(a.essay_score, 0), 0), q.score_weight)
        WHEN a.selected_option = q.correct_answer THEN q.score_weight
        ELSE 0
      END
    ), 0)
  INTO v_total, v_correct, v_wrong, v_empty, v_essay_total, v_essay_graded, v_weight, v_earned
  FROM public.questions q
  LEFT JOIN public.student_answers a
    ON a.question_id = q.id AND a.session_id = v_session.id
  WHERE (
    (v_exam.mata_pelajaran_id IS NOT NULL AND q.mata_pelajaran_id = v_exam.mata_pelajaran_id)
    OR (v_exam.mata_pelajaran_id IS NULL AND q.exam_id = v_session.exam_id)
  );

  v_score := CASE WHEN v_weight > 0 THEN ROUND((v_earned / v_weight) * 100, 2) ELSE 0 END;
  v_essay_status := CASE
    WHEN v_essay_total = 0 THEN 'none'
    WHEN v_essay_graded >= v_essay_total THEN 'graded'
    ELSE 'pending'
  END;

  UPDATE public.exam_results
  SET total_questions = v_total,
      total_correct = v_correct,
      total_wrong = v_wrong,
      total_empty = v_empty,
      essay_total = v_essay_total,
      essay_graded = v_essay_graded,
      essay_grading_status = v_essay_status,
      final_score = v_score,
      passing_status = CASE WHEN v_score >= v_kkm THEN 'Lulus' ELSE 'Belum Lulus' END
  WHERE session_id = v_session.id
  RETURNING * INTO v_result;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rekap hasil ujian untuk sesi ini tidak ditemukan';
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'result', to_jsonb(v_result),
    'kkm_score', v_kkm
  );
END;
$$;

-- 7. Update RPC import_subject_questions_bulk untuk mendukung PG + Essay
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
  v_q_type TEXT;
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
  v_key CHAR(1);
  v_raw_key TEXT;
  v_essay_ref TEXT;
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
    v_q_type := LOWER(COALESCE(BTRIM(v_item->>'question_type'), 'multiple_choice'));
    IF v_q_type IN ('essay', 'uraian', 'esai') THEN
      v_q_type := 'essay';
    ELSE
      v_q_type := 'multiple_choice';
    END IF;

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
    v_raw_key := UPPER(COALESCE(BTRIM(v_item->>'correct_answer'), ''));
    v_essay_ref := LEFT(COALESCE(BTRIM(v_item->>'essay_reference_answer'), ''), 5000);
    v_weight := GREATEST(COALESCE((v_item->>'score_weight')::NUMERIC(6, 2), 1.0), 0.5);

    IF v_q_text = '' AND v_img_url = '' THEN
      RAISE EXCEPTION 'Pertanyaan dan gambar soal tidak boleh keduanya kosong';
    END IF;

    IF v_q_type = 'essay' THEN
      v_key := NULL;
      v_opt_a := '';
      v_opt_b := '';
      v_opt_c := '';
      v_opt_d := '';
      v_opt_a_img := '';
      v_opt_b_img := '';
      v_opt_c_img := '';
      v_opt_d_img := '';
    ELSE
      IF (v_opt_a = '' AND v_opt_a_img = '')
        OR (v_opt_b = '' AND v_opt_b_img = '')
        OR (v_opt_c = '' AND v_opt_c_img = '')
        OR (v_opt_d = '' AND v_opt_d_img = '') THEN
        RAISE EXCEPTION 'Setiap opsi A-D wajib memiliki teks jawaban atau gambar';
      END IF;

      IF v_raw_key NOT IN ('A', 'B', 'C', 'D') THEN
        RAISE EXCEPTION 'Kunci jawaban % harus berupa huruf A, B, C, atau D', v_raw_key;
      END IF;
      v_key := v_raw_key::CHAR(1);
      v_essay_ref := '';
    END IF;

    INSERT INTO public.questions (
      exam_id,
      mata_pelajaran_id,
      question_type,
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
      essay_reference_answer,
      score_weight
    ) VALUES (
      NULL,
      p_mata_pelajaran_id,
      v_q_type,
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
      v_essay_ref,
      v_weight
    );

    v_next_num := v_next_num + 1;
    v_inserted := v_inserted + 1;
  END LOOP;

  SELECT COUNT(*)::INTEGER INTO v_total FROM public.questions WHERE mata_pelajaran_id = p_mata_pelajaran_id;
  RETURN QUERY SELECT v_inserted, v_total;
END;
$$;

-- 8. Update RPC import_questions_bulk (legacy) untuk mendukung PG + Essay
CREATE OR REPLACE FUNCTION public.import_questions_bulk(
  p_exam_id UUID,
  p_mode TEXT DEFAULT 'append',
  p_questions JSONB DEFAULT '[]'::jsonb
)
RETURNS TABLE (
  inserted_count INTEGER,
  total_for_exam INTEGER
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item JSONB;
  v_num INTEGER;
  v_max_num INTEGER := 0;
  v_inserted INTEGER := 0;
  v_total INTEGER := 0;
  v_q_type TEXT;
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
  v_key CHAR(1);
  v_raw_key TEXT;
  v_essay_ref TEXT;
  v_weight NUMERIC(6, 2);
BEGIN
  IF p_mode NOT IN ('append', 'replace') THEN
    RAISE EXCEPTION 'Mode impor harus append atau replace';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.exams WHERE id = p_exam_id) THEN
    RAISE EXCEPTION 'Mata pelajaran ujian tidak ditemukan';
  END IF;

  IF jsonb_typeof(p_questions) <> 'array' OR jsonb_array_length(p_questions) = 0 THEN
    RAISE EXCEPTION 'Daftar soal impor tidak boleh kosong';
  END IF;

  IF p_mode = 'replace' THEN
    DELETE FROM public.questions WHERE exam_id = p_exam_id;
    v_max_num := 0;
  ELSE
    SELECT COALESCE(MAX(question_number), 0)
    INTO v_max_num
    FROM public.questions
    WHERE exam_id = p_exam_id;
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_questions)
  LOOP
    v_q_type := LOWER(COALESCE(BTRIM(v_item->>'question_type'), 'multiple_choice'));
    IF v_q_type IN ('essay', 'uraian', 'esai') THEN
      v_q_type := 'essay';
    ELSE
      v_q_type := 'multiple_choice';
    END IF;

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
    v_raw_key := UPPER(COALESCE(BTRIM(v_item->>'correct_answer'), ''));
    v_essay_ref := LEFT(COALESCE(BTRIM(v_item->>'essay_reference_answer'), ''), 5000);
    v_weight := GREATEST(COALESCE((v_item->>'score_weight')::NUMERIC(6, 2), 1.0), 0.5);

    IF v_q_text = '' AND v_img_url = '' THEN
      RAISE EXCEPTION 'Pertanyaan dan gambar soal tidak boleh keduanya kosong';
    END IF;

    IF v_q_type = 'essay' THEN
      v_key := NULL;
      v_opt_a := '';
      v_opt_b := '';
      v_opt_c := '';
      v_opt_d := '';
      v_opt_a_img := '';
      v_opt_b_img := '';
      v_opt_c_img := '';
      v_opt_d_img := '';
    ELSE
      IF (v_opt_a = '' AND v_opt_a_img = '')
        OR (v_opt_b = '' AND v_opt_b_img = '')
        OR (v_opt_c = '' AND v_opt_c_img = '')
        OR (v_opt_d = '' AND v_opt_d_img = '') THEN
        RAISE EXCEPTION 'Setiap opsi A-D wajib memiliki teks jawaban atau gambar';
      END IF;

      IF v_raw_key NOT IN ('A', 'B', 'C', 'D') THEN
        RAISE EXCEPTION 'Kunci jawaban % harus berupa huruf A, B, C, atau D', v_raw_key;
      END IF;
      v_key := v_raw_key::CHAR(1);
      v_essay_ref := '';
    END IF;

    v_num := COALESCE(NULLIF(v_item->>'question_number', '')::INTEGER, v_max_num + 1);
    IF v_num < 1 OR EXISTS (
      SELECT 1 FROM public.questions WHERE exam_id = p_exam_id AND question_number = v_num
    ) THEN
      v_max_num := v_max_num + 1;
      v_num := v_max_num;
    ELSE
      v_max_num := GREATEST(v_max_num, v_num);
    END IF;

    INSERT INTO public.questions (
      exam_id,
      question_type,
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
      essay_reference_answer,
      score_weight
    ) VALUES (
      p_exam_id,
      v_q_type,
      v_num,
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
      v_essay_ref,
      v_weight
    );

    v_inserted := v_inserted + 1;
  END LOOP;

  SELECT COUNT(*)::INTEGER INTO v_total FROM public.questions WHERE exam_id = p_exam_id;
  RETURN QUERY SELECT v_inserted, v_total;
END;
$$;

-- 9. Hak Akses RPC (Hanya service_role) & Reload Schema PostgREST
REVOKE ALL ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN, JSONB, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.grade_session_essays(UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.import_subject_questions_bulk(BIGINT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.import_questions_bulk(UUID, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN, JSONB, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.grade_session_essays(UUID, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.import_subject_questions_bulk(BIGINT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.import_questions_bulk(UUID, TEXT, JSONB) TO service_role;

NOTIFY pgrst, 'reload schema';

-- =============================================================================
-- Migrasi Kontrol Proktor Lanjutan, Jadwal Buka-Tutup Otomatis, & Opsi Nilai
-- Fitur Prioritas 1 Hari H Ujian:
-- 1. Jadwal buka-tutup otomatis (open_time, close_time, tz_offset_minutes) pada public.exams
-- 2. Opsi tampilkan/sembunyikan nilai ke siswa (show_score_to_student) pada public.exams
-- 3. Tambah waktu (extra_minutes) & waktu sinkron terakhir (last_synced_at) pada public.exam_sessions
-- 4. Upgrade RPC save_student_answers & finalize_session_and_grade agar memperhitungkan extra_minutes
--    dan memperbarui last_synced_at
-- 5. RPC atomik extend_session_time (per siswa) & extend_exam_sessions_time (per jadwal)
-- Idempoten & backward-compatible.
-- =============================================================================

ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS open_time TEXT NULL,
  ADD COLUMN IF NOT EXISTS close_time TEXT NULL,
  ADD COLUMN IF NOT EXISTS tz_offset_minutes SMALLINT NOT NULL DEFAULT 420,
  ADD COLUMN IF NOT EXISTS show_score_to_student BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.exam_sessions
  ADD COLUMN IF NOT EXISTS extra_minutes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'exam_sessions_extra_minutes_check'
      AND conrelid = 'public.exam_sessions'::regclass
  ) THEN
    ALTER TABLE public.exam_sessions
      ADD CONSTRAINT exam_sessions_extra_minutes_check
      CHECK (extra_minutes >= 0 AND extra_minutes <= 300);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_student_answers_session_updated
  ON public.student_answers (session_id, updated_at DESC);

-- Upgrade save_student_answers: respect extra_minutes and stamp last_synced_at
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

  -- Strictly compute remaining time from server clock + admin extra_minutes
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
      COALESCE((elem->>'is_doubtful')::BOOLEAN, FALSE) AS is_doubtful,
      GREATEST(COALESCE((elem->>'client_revision')::BIGINT, 0), 0) AS client_revision,
      ord
    FROM jsonb_array_elements(p_answers) WITH ORDINALITY AS t(elem, ord)
  ),
  dedup AS (
    SELECT DISTINCT ON (question_id)
      question_id,
      selected_option,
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
      COALESCE((elem->>'is_doubtful')::BOOLEAN, FALSE) AS is_doubtful,
      GREATEST(COALESCE((elem->>'client_revision')::BIGINT, 0), 0) AS client_revision,
      ord
    FROM jsonb_array_elements(p_answers) WITH ORDINALITY AS t(elem, ord)
  ),
  dedup AS (
    SELECT DISTINCT ON (question_id)
      question_id,
      selected_option,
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
      is_doubtful,
      client_revision,
      updated_at
    )
    SELECT
      p_session_id,
      d.question_id,
      d.selected_option,
      d.is_doubtful,
      d.client_revision,
      NOW()
    FROM dedup d
    ORDER BY d.question_id
    ON CONFLICT (session_id, question_id) DO UPDATE SET
      selected_option = EXCLUDED.selected_option,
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

-- Upgrade finalize_session_and_grade: respect extra_minutes in final delta merge grace check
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
  v_empty INTEGER;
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
        COALESCE((elem->>'is_doubtful')::BOOLEAN, FALSE) AS is_doubtful,
        GREATEST(COALESCE((elem->>'client_revision')::BIGINT, 0), 0) AS client_revision,
        ord
      FROM jsonb_array_elements(p_answers) WITH ORDINALITY AS t(elem, ord)
    ),
    dedup AS (
      SELECT DISTINCT ON (question_id)
        question_id,
        selected_option,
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
          COALESCE((elem->>'is_doubtful')::BOOLEAN, FALSE) AS is_doubtful,
          GREATEST(COALESCE((elem->>'client_revision')::BIGINT, 0), 0) AS client_revision,
          ord
        FROM jsonb_array_elements(p_answers) WITH ORDINALITY AS t(elem, ord)
      ),
      dedup AS (
        SELECT DISTINCT ON (question_id)
          question_id,
          selected_option,
          is_doubtful,
          client_revision
        FROM raw_items
        ORDER BY question_id, client_revision DESC, ord DESC
      )
      INSERT INTO public.student_answers (
        session_id,
        question_id,
        selected_option,
        is_doubtful,
        client_revision,
        updated_at
      )
      SELECT
        v_session.id,
        d.question_id,
        d.selected_option,
        d.is_doubtful,
        d.client_revision,
        NOW()
      FROM dedup d
      ORDER BY d.question_id
      ON CONFLICT (session_id, question_id) DO UPDATE SET
        selected_option = EXCLUDED.selected_option,
        is_doubtful = EXCLUDED.is_doubtful,
        client_revision = EXCLUDED.client_revision,
        updated_at = NOW()
      WHERE EXCLUDED.client_revision >= public.student_answers.client_revision;
    END IF;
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
      last_synced_at = COALESCE(last_synced_at, NOW()),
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
    'kkm_score', v_kkm,
    'already_completed', FALSE
  );
END;
$$;

-- Atomic per-student time extension RPC
CREATE OR REPLACE FUNCTION public.extend_session_time(
  p_session_id UUID,
  p_add_minutes INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_session public.exam_sessions%ROWTYPE;
  v_exam public.exams%ROWTYPE;
  v_new_extra INTEGER;
  v_total_minutes INTEGER;
  v_new_remaining INTEGER;
BEGIN
  IF p_add_minutes IS NULL OR p_add_minutes < 1 OR p_add_minutes > 180 THEN
    RAISE EXCEPTION 'Tambahan waktu harus antara 1 sampai 180 menit';
  END IF;

  SELECT * INTO v_session FROM public.exam_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sesi tidak ditemukan';
  END IF;

  IF v_session.is_completed THEN
    RAISE EXCEPTION 'Sesi ujian sudah selesai dan tidak dapat ditambah waktunya';
  END IF;

  SELECT * INTO v_exam FROM public.exams WHERE id = v_session.exam_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal ujian tidak ditemukan';
  END IF;

  v_new_extra := LEAST(300, COALESCE(v_session.extra_minutes, 0) + p_add_minutes);
  v_total_minutes := GREATEST(v_exam.duration_minutes, 1) + v_new_extra;
  v_new_remaining := GREATEST(
    0,
    FLOOR(EXTRACT(EPOCH FROM ((v_session.start_time + make_interval(mins => v_total_minutes)) - NOW())))::INTEGER
  );

  UPDATE public.exam_sessions
  SET extra_minutes = v_new_extra,
      remaining_seconds = v_new_remaining
  WHERE id = p_session_id
  RETURNING * INTO v_session;

  RETURN to_jsonb(v_session);
END;
$$;

-- Atomic per-schedule time extension RPC (all active sessions of an exam)
CREATE OR REPLACE FUNCTION public.extend_exam_sessions_time(
  p_exam_id UUID,
  p_add_minutes INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exam public.exams%ROWTYPE;
  v_updated_count INTEGER := 0;
BEGIN
  IF p_add_minutes IS NULL OR p_add_minutes < 1 OR p_add_minutes > 180 THEN
    RAISE EXCEPTION 'Tambahan waktu harus antara 1 sampai 180 menit';
  END IF;

  SELECT * INTO v_exam FROM public.exams WHERE id = p_exam_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Jadwal ujian tidak ditemukan';
  END IF;

  WITH updated AS (
    UPDATE public.exam_sessions es
    SET extra_minutes = LEAST(300, COALESCE(es.extra_minutes, 0) + p_add_minutes),
        remaining_seconds = GREATEST(
          0,
          FLOOR(
            EXTRACT(
              EPOCH FROM (
                (es.start_time + make_interval(
                  mins => GREATEST(v_exam.duration_minutes, 1) + LEAST(300, COALESCE(es.extra_minutes, 0) + p_add_minutes)
                )) - NOW()
              )
            )
          )::INTEGER
        )
    WHERE es.exam_id = p_exam_id
      AND es.is_completed = FALSE
    RETURNING es.id
  )
  SELECT COUNT(*)::INTEGER INTO v_updated_count FROM updated;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'exam_id', p_exam_id,
    'added_minutes', p_add_minutes,
    'updated_count', v_updated_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN, JSONB, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.extend_session_time(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.extend_exam_sessions_time(UUID, INTEGER) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN, JSONB, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.extend_session_time(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.extend_exam_sessions_time(UUID, INTEGER) TO service_role;

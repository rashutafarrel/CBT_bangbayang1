-- =============================================================================
-- CBT (Computer Based Test) — Skrip Instalasi Lengkap untuk Supabase Baru
-- =============================================================================
-- File ini merupakan gabungan versi final dari seluruh schema & migrasi:
--   - 9 Tabel utama + constraint & index performa (120+ peserta serentak)
--   - Seed 1 baris default institution_settings
--   - Row Level Security (RLS) ketat (hanya akses server via service_role/secret key)
--   - 11 Fungsi RPC PostgreSQL versi terbaru (autosave batch, penilaian atomik,
--     tambah waktu proktor, token sesi 1 & 2, impor soal massal, & rate limiting)
--   - Storage Bucket publik 'cbt-assets' untuk logo & gambar soal/opsi A-D
--
-- Cara pakai:
--   1. Buka Supabase Dashboard -> SQL Editor -> New Query
--   2. Salin seluruh isi file ini, tempelkan, lalu klik Run (cukup 1 kali).
--   3. Skrip ini bersifat idempoten (aman dijalankan ulang tanpa merusak data).
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- =============================================================================
-- 1. TABEL UTAMA (9 TABEL)
-- =============================================================================

-- 1.1 Master Mata Pelajaran
CREATE TABLE IF NOT EXISTS public.mata_pelajaran (
  id BIGSERIAL PRIMARY KEY,
  "Mata Pelajaran" TEXT NOT NULL,
  "Nama Guru" TEXT NOT NULL,
  "Kode MP" TEXT NOT NULL UNIQUE,
  "Nilai KKM" NUMERIC(6, 2) NOT NULL,
  "Kelas" TEXT NULL
);

-- 1.2 Pengaturan Institusi & Token Sesi Aktif (Sesi 1 & Sesi 2)
CREATE TABLE IF NOT EXISTS public.institution_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_name TEXT NOT NULL DEFAULT 'SDN Bangbayang I Kecamatan Lemahsugih',
  logo_url TEXT DEFAULT '',
  academic_year TEXT NOT NULL DEFAULT '2026/2027',
  exam_event_name TEXT NOT NULL DEFAULT 'Sistem Ujian Berbasis Komputer',
  kkm_score INTEGER NOT NULL DEFAULT 75 CHECK (kkm_score BETWEEN 0 AND 100),
  admin_pin_hash TEXT,
  session_1_token TEXT NOT NULL DEFAULT '',
  session_1_token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  session_2_token TEXT NOT NULL DEFAULT '',
  session_2_token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1.3 Jadwal Ujian
CREATE TABLE IF NOT EXISTS public.exams (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  mata_pelajaran_id BIGINT REFERENCES public.mata_pelajaran(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  subject_name TEXT NOT NULL,
  class_name TEXT NOT NULL DEFAULT '',
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
  exam_date DATE NOT NULL DEFAULT CURRENT_DATE,
  open_time TEXT NULL,
  close_time TEXT NULL,
  tz_offset_minutes SMALLINT NOT NULL DEFAULT 420,
  show_score_to_student BOOLEAN NOT NULL DEFAULT TRUE,
  session_number SMALLINT NOT NULL DEFAULT 1 CONSTRAINT exams_session_number_check CHECK (session_number IN (1, 2)),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  randomize_questions BOOLEAN NOT NULL DEFAULT FALSE,
  exam_token TEXT NOT NULL DEFAULT '',
  token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1.4 Peserta Ujian
CREATE TABLE IF NOT EXISTS public.participants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_number TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  class_name TEXT NOT NULL DEFAULT 'Umum',
  birth_place TEXT NOT NULL DEFAULT '',
  birth_date DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 1.5 Bank Soal (Pilihan Ganda A-D & Essay / Uraian, KaTeX, Gambar Stimulus & Gambar Opsi)
CREATE TABLE IF NOT EXISTS public.questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
  mata_pelajaran_id BIGINT REFERENCES public.mata_pelajaran(id) ON DELETE RESTRICT,
  question_type TEXT NOT NULL DEFAULT 'multiple_choice' CONSTRAINT questions_question_type_check CHECK (question_type IN ('multiple_choice', 'essay')),
  question_number INTEGER NOT NULL CHECK (question_number >= 1),
  question_text TEXT NOT NULL DEFAULT '',
  image_url TEXT NOT NULL DEFAULT '',
  option_a TEXT NOT NULL DEFAULT '',
  option_b TEXT NOT NULL DEFAULT '',
  option_c TEXT NOT NULL DEFAULT '',
  option_d TEXT NOT NULL DEFAULT '',
  option_a_image TEXT NOT NULL DEFAULT '',
  option_b_image TEXT NOT NULL DEFAULT '',
  option_c_image TEXT NOT NULL DEFAULT '',
  option_d_image TEXT NOT NULL DEFAULT '',
  correct_answer CHAR(1) NULL,
  essay_reference_answer TEXT NOT NULL DEFAULT '',
  score_weight NUMERIC(6, 2) NOT NULL DEFAULT 1.0 CHECK (score_weight >= 0.5),
  UNIQUE (exam_id, question_number),
  CONSTRAINT questions_correct_answer_check CHECK (
    (question_type = 'essay' AND correct_answer IS NULL)
    OR (question_type = 'multiple_choice' AND correct_answer IN ('A', 'B', 'C', 'D'))
  ),
  CONSTRAINT chk_question_content CHECK (
    NULLIF(BTRIM(question_text), '') IS NOT NULL OR NULLIF(BTRIM(image_url), '') IS NOT NULL
  ),
  CONSTRAINT chk_option_a_content CHECK (
    question_type = 'essay' OR NULLIF(BTRIM(option_a), '') IS NOT NULL OR NULLIF(BTRIM(option_a_image), '') IS NOT NULL
  ),
  CONSTRAINT chk_option_b_content CHECK (
    question_type = 'essay' OR NULLIF(BTRIM(option_b), '') IS NOT NULL OR NULLIF(BTRIM(option_b_image), '') IS NOT NULL
  ),
  CONSTRAINT chk_option_c_content CHECK (
    question_type = 'essay' OR NULLIF(BTRIM(option_c), '') IS NOT NULL OR NULLIF(BTRIM(option_c_image), '') IS NOT NULL
  ),
  CONSTRAINT chk_option_d_content CHECK (
    question_type = 'essay' OR NULLIF(BTRIM(option_d), '') IS NOT NULL OR NULLIF(BTRIM(option_d_image), '') IS NOT NULL
  )
);

-- 1.6 Sesi Ujian Peserta
CREATE TABLE IF NOT EXISTS public.exam_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  start_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  end_time TIMESTAMPTZ,
  remaining_seconds INTEGER NOT NULL,
  extra_minutes INTEGER NOT NULL DEFAULT 0 CONSTRAINT exam_sessions_extra_minutes_check CHECK (extra_minutes >= 0 AND extra_minutes <= 300),
  last_synced_at TIMESTAMPTZ NULL,
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  violations_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Sedang Ujian' CHECK (status IN ('Sedang Ujian', 'Selesai', 'Dicurigai Curang')),
  ip_address TEXT DEFAULT '',
  question_order UUID[] DEFAULT '{}',
  UNIQUE (exam_id, participant_id)
);

-- 1.7 Jawaban Siswa (Auto-Save Batch, Revision Guard & Koreksi Essay)
CREATE TABLE IF NOT EXISTS public.student_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.exam_sessions(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  selected_option CHAR(1) CONSTRAINT student_answers_selected_option_check CHECK (selected_option IN ('A', 'B', 'C', 'D')),
  answer_text TEXT NOT NULL DEFAULT '',
  is_doubtful BOOLEAN NOT NULL DEFAULT FALSE,
  essay_score NUMERIC(6, 2) NULL CONSTRAINT student_answers_essay_score_check CHECK (essay_score IS NULL OR essay_score >= 0),
  essay_feedback TEXT NOT NULL DEFAULT '',
  graded_at TIMESTAMPTZ NULL,
  client_revision BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, question_id)
);

-- 1.8 Rekapitulasi Nilai Akhir
CREATE TABLE IF NOT EXISTS public.exam_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  session_id UUID NOT NULL REFERENCES public.exam_sessions(id) ON DELETE CASCADE,
  total_questions INTEGER NOT NULL DEFAULT 0,
  total_correct INTEGER NOT NULL DEFAULT 0,
  total_wrong INTEGER NOT NULL DEFAULT 0,
  total_empty INTEGER NOT NULL DEFAULT 0,
  essay_total INTEGER NOT NULL DEFAULT 0,
  essay_graded INTEGER NOT NULL DEFAULT 0,
  essay_grading_status TEXT NOT NULL DEFAULT 'none' CONSTRAINT exam_results_essay_grading_status_check CHECK (essay_grading_status IN ('none', 'pending', 'graded')),
  final_score NUMERIC(5, 2) NOT NULL DEFAULT 0,
  passing_status TEXT NOT NULL CHECK (passing_status IN ('Lulus', 'Belum Lulus')),
  integrity_status TEXT NOT NULL DEFAULT 'Normal' CHECK (integrity_status IN ('Normal', 'Dicurigai Curang')),
  violations_count INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (exam_id, participant_id)
);

-- 1.9 Rate Limit Percobaan Login & Token
CREATE TABLE IF NOT EXISTS public.admin_login_attempts (
  identifier_hash TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts INTEGER NOT NULL DEFAULT 0
);

-- =============================================================================
-- 2. SEED PROFIL INSTITUSI DEFAULT
-- =============================================================================

INSERT INTO public.institution_settings (
  id, school_name, logo_url, academic_year, exam_event_name, kkm_score
) VALUES (
  '00000000-0000-4000-8000-000000000001',
  'SDN Bangbayang I Kecamatan Lemahsugih',
  '',
  '2026/2027',
  'Sistem Ujian Berbasis Komputer',
  75
)
ON CONFLICT (id) DO NOTHING;

-- =============================================================================
-- 3. INDEX PERFORMA (UNTUK 120+ PESERTA SERENTAK)
-- =============================================================================

CREATE INDEX IF NOT EXISTS idx_exams_date_session
  ON public.exams (exam_date, session_number, is_active);

CREATE INDEX IF NOT EXISTS idx_questions_exam_id
  ON public.questions (exam_id);

CREATE INDEX IF NOT EXISTS idx_questions_mata_pelajaran_id
  ON public.questions (mata_pelajaran_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_questions_subject_number
  ON public.questions (mata_pelajaran_id, question_number)
  WHERE mata_pelajaran_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_exam_number_lower
  ON public.participants (LOWER(exam_number));

CREATE INDEX IF NOT EXISTS idx_sessions_exam_participant
  ON public.exam_sessions (exam_id, participant_id);

CREATE INDEX IF NOT EXISTS idx_exam_sessions_exam_completed
  ON public.exam_sessions (exam_id, is_completed);

CREATE INDEX IF NOT EXISTS idx_answers_session_id
  ON public.student_answers (session_id);

CREATE INDEX IF NOT EXISTS idx_student_answers_session_updated
  ON public.student_answers (session_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_results_exam_id
  ON public.exam_results (exam_id);

-- =============================================================================
-- 4. ROW LEVEL SECURITY (RLS) & HAK AKSES KETAT
-- =============================================================================

ALTER TABLE public.mata_pelajaran ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.institution_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_login_attempts ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.mata_pelajaran,
  public.institution_settings,
  public.exams,
  public.participants,
  public.questions,
  public.exam_sessions,
  public.student_answers,
  public.exam_results,
  public.admin_login_attempts
  FROM anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role;

GRANT ALL PRIVILEGES ON TABLE
  public.mata_pelajaran,
  public.institution_settings,
  public.exams,
  public.participants,
  public.questions,
  public.exam_sessions,
  public.student_answers,
  public.exam_results,
  public.admin_login_attempts
  TO service_role;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- =============================================================================
-- 5. FUNGSI RPC POSTGRESQL (VERSI TERBARU)
-- =============================================================================

-- Hapus signature versi lama bila ada agar tidak terjadi ambiguitas overload
DROP FUNCTION IF EXISTS public.save_student_answers(UUID, JSONB, INTEGER);
DROP FUNCTION IF EXISTS public.finalize_session_and_grade(UUID, BOOLEAN);

-- 5.1 Autosave Jawaban Batch (Revision Guard + Extra Minutes + Server Clock)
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

-- 5.2 Finalisasi Sesi & Penilaian Atomik (Idempoten + Merge Sisa Jawaban PG/Essay + KKM Mapel)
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

-- 5.2b Koreksi Essay oleh Guru/Proktor & Hitung Ulang Nilai Akhir Atomik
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

-- 5.3 Pencatatan Pelanggaran Anti-Kecurangan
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

-- 5.4 Tambah Waktu Per Peserta (Atomik)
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

-- 5.5 Tambah Waktu Seluruh Peserta Aktif pada Satu Jadwal Ujian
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

-- 5.6 Reset Sesi & Nilai Peserta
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

-- 5.7 Impor Soal Massal per Mata Pelajaran (Transaksional, PG + Essay)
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

-- 5.8 Impor Soal Massal per Jadwal Ujian (Kompatibilitas Legacy, PG + Essay)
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

-- 5.9 Rate Limit Login Admin (Maks 5 percobaan / 15 menit)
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

-- 5.10 Rate Limit Umum (Login Siswa & Percobaan Token)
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

-- 5.11 Reset Counter Rate Limit Setelah Login/Token Berhasil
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

-- =============================================================================
-- 6. PERMISSIONS FUNGSI RPC (HANYA SERVICE_ROLE)
-- =============================================================================

REVOKE ALL ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN, JSONB, UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.grade_session_essays(UUID, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.record_session_violation(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.extend_session_time(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.extend_exam_sessions_time(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_participant_exam(UUID, UUID) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.import_subject_questions_bulk(BIGINT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.import_questions_bulk(UUID, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_admin_login_limit(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reset_admin_login_limit(TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.save_student_answers(UUID, JSONB, INTEGER, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.finalize_session_and_grade(UUID, BOOLEAN, JSONB, UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.grade_session_essays(UUID, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.record_session_violation(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.extend_session_time(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.extend_exam_sessions_time(UUID, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_participant_exam(UUID, UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.import_subject_questions_bulk(BIGINT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.import_questions_bulk(UUID, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_admin_login_limit(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.reset_admin_login_limit(TEXT) TO service_role;

-- =============================================================================
-- 7. SUPABASE STORAGE BUCKET & POLICY (cbt-assets)
-- =============================================================================

INSERT INTO storage.buckets (id, name, public)
VALUES ('cbt-assets', 'cbt-assets', true)
ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public;

DROP POLICY IF EXISTS "Service role upload cbt-assets" ON storage.objects;
DROP POLICY IF EXISTS "Public read cbt-assets" ON storage.objects;
CREATE POLICY "Public read cbt-assets" ON storage.objects
  FOR SELECT USING (bucket_id = 'cbt-assets');

-- Segarkan cache skema & izin PostgREST segera setelah eksekusi
NOTIFY pgrst, 'reload schema';

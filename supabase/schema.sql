-- =============================================================================
-- Madrasah CBT (Computer Based Test) — Supabase PostgreSQL 16 DDL, RLS & Import RPC
-- Pilihan Ganda 4 Opsi (A, B, C, D) + Dukungan Gambar Stimulus & Gambar Opsi dari Excel
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 0. Master Mata Pelajaran
CREATE TABLE IF NOT EXISTS public.mata_pelajaran (
  id BIGSERIAL PRIMARY KEY,
  "Mata Pelajaran" TEXT NOT NULL,
  "Nama Guru" TEXT NOT NULL,
  "Kode MP" TEXT NOT NULL UNIQUE,
  "Nilai KKM" NUMERIC(6, 2) NOT NULL,
  "Kelas" TEXT NULL
);

-- 1. Institution Settings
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

-- 2. Exams / Jadwal Ujian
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
  session_number SMALLINT NOT NULL DEFAULT 1 CHECK (session_number IN (1, 2)),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  randomize_questions BOOLEAN NOT NULL DEFAULT FALSE,
  exam_token TEXT NOT NULL DEFAULT '',
  token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Participants / Peserta Ujian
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

-- 4. Question Bank / Bank Soal (Pilihan Ganda A-D & Essay / Uraian, KaTeX & Gambar Stimulus/Opsi)
CREATE TABLE IF NOT EXISTS public.questions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID REFERENCES public.exams(id) ON DELETE CASCADE,
  mata_pelajaran_id BIGINT REFERENCES public.mata_pelajaran(id) ON DELETE RESTRICT,
  question_type TEXT NOT NULL DEFAULT 'multiple_choice' CHECK (question_type IN ('multiple_choice', 'essay')),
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

-- 5. Exam Sessions / Sesi Ujian Peserta
CREATE TABLE IF NOT EXISTS public.exam_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  exam_id UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
  participant_id UUID NOT NULL REFERENCES public.participants(id) ON DELETE CASCADE,
  start_time TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  end_time TIMESTAMPTZ,
  remaining_seconds INTEGER NOT NULL,
  extra_minutes INTEGER NOT NULL DEFAULT 0 CHECK (extra_minutes >= 0 AND extra_minutes <= 300),
  last_synced_at TIMESTAMPTZ NULL,
  is_completed BOOLEAN NOT NULL DEFAULT FALSE,
  violations_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Sedang Ujian' CHECK (status IN ('Sedang Ujian', 'Selesai', 'Dicurigai Curang')),
  ip_address TEXT DEFAULT '',
  question_order UUID[] DEFAULT '{}',
  UNIQUE (exam_id, participant_id)
);

-- 6. Student Answers / Jawaban Siswa (Auto-Save per Item, Opsi A-D & Essay)
CREATE TABLE IF NOT EXISTS public.student_answers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.exam_sessions(id) ON DELETE CASCADE,
  question_id UUID NOT NULL REFERENCES public.questions(id) ON DELETE CASCADE,
  selected_option CHAR(1) CHECK (selected_option IN ('A', 'B', 'C', 'D')),
  answer_text TEXT NOT NULL DEFAULT '',
  is_doubtful BOOLEAN NOT NULL DEFAULT FALSE,
  essay_score NUMERIC(6, 2) NULL CHECK (essay_score IS NULL OR essay_score >= 0),
  essay_feedback TEXT NOT NULL DEFAULT '',
  graded_at TIMESTAMPTZ NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (session_id, question_id)
);

-- 7. Exam Results / Rekapitulasi Nilai Akhir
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
  essay_grading_status TEXT NOT NULL DEFAULT 'none' CHECK (essay_grading_status IN ('none', 'pending', 'graded')),
  final_score NUMERIC(5, 2) NOT NULL DEFAULT 0,
  passing_status TEXT NOT NULL CHECK (passing_status IN ('Lulus', 'Belum Lulus')),
  integrity_status TEXT NOT NULL DEFAULT 'Normal' CHECK (integrity_status IN ('Normal', 'Dicurigai Curang')),
  violations_count INTEGER NOT NULL DEFAULT 0,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (exam_id, participant_id)
);

CREATE TABLE IF NOT EXISTS public.admin_login_attempts (
  identifier_hash TEXT PRIMARY KEY,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attempts INTEGER NOT NULL DEFAULT 0
);

-- Migrasi Idempoten untuk Tempat & Tanggal Lahir Peserta + Pembatasan Opsi A-D
ALTER TABLE public.participants
  ADD COLUMN IF NOT EXISTS birth_place TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS birth_date DATE;

ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS exam_token TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS class_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS mata_pelajaran_id BIGINT REFERENCES public.mata_pelajaran(id) ON DELETE RESTRICT;

ALTER TABLE public.questions
  ALTER COLUMN exam_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS mata_pelajaran_id BIGINT REFERENCES public.mata_pelajaran(id) ON DELETE RESTRICT;

ALTER TABLE public.institution_settings
  ADD COLUMN IF NOT EXISTS admin_pin_hash TEXT,
  ADD COLUMN IF NOT EXISTS session_1_token TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS session_1_token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS session_2_token TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS session_2_token_updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.institution_settings
  DROP COLUMN IF EXISTS admin_pin;

INSERT INTO public.institution_settings (
  id, school_name, logo_url, academic_year, exam_event_name, kkm_score
) VALUES (
  '00000000-0000-4000-8000-000000000001',
  'SDN Bangbayang I Kecamatan Lemahsugih', '', '2026/2027', 'Sistem Ujian Berbasis Komputer', 75
)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE public.questions
  DROP COLUMN IF EXISTS option_e,
  DROP COLUMN IF EXISTS option_e_image,
  ADD COLUMN IF NOT EXISTS question_type TEXT NOT NULL DEFAULT 'multiple_choice',
  ADD COLUMN IF NOT EXISTS essay_reference_answer TEXT NOT NULL DEFAULT '',
  ALTER COLUMN correct_answer DROP NOT NULL;

ALTER TABLE public.questions
  DROP CONSTRAINT IF EXISTS questions_question_type_check,
  DROP CONSTRAINT IF EXISTS questions_correct_answer_check;
ALTER TABLE public.questions
  ADD CONSTRAINT questions_question_type_check CHECK (question_type IN ('multiple_choice', 'essay')),
  ADD CONSTRAINT questions_correct_answer_check CHECK (
    (question_type = 'essay' AND correct_answer IS NULL)
    OR (question_type = 'multiple_choice' AND correct_answer IN ('A', 'B', 'C', 'D'))
  );

ALTER TABLE public.student_answers
  ADD COLUMN IF NOT EXISTS answer_text TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS essay_score NUMERIC(6, 2) NULL,
  ADD COLUMN IF NOT EXISTS essay_feedback TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS graded_at TIMESTAMPTZ NULL;

ALTER TABLE public.student_answers
  DROP CONSTRAINT IF EXISTS student_answers_selected_option_check;
ALTER TABLE public.student_answers
  ADD CONSTRAINT student_answers_selected_option_check CHECK (selected_option IN ('A', 'B', 'C', 'D'));

ALTER TABLE public.exam_results
  ADD COLUMN IF NOT EXISTS essay_total INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS essay_graded INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS essay_grading_status TEXT NOT NULL DEFAULT 'none';

-- Performance Indexes for 100+ Concurrent Exam Sessions
CREATE INDEX IF NOT EXISTS idx_questions_exam_id ON public.questions(exam_id);
CREATE INDEX IF NOT EXISTS idx_questions_mata_pelajaran_id ON public.questions(mata_pelajaran_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_questions_subject_number
  ON public.questions (mata_pelajaran_id, question_number)
  WHERE mata_pelajaran_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_participants_exam_number_lower
  ON public.participants (LOWER(exam_number));
CREATE INDEX IF NOT EXISTS idx_sessions_exam_participant ON public.exam_sessions(exam_id, participant_id);
CREATE INDEX IF NOT EXISTS idx_answers_session_id ON public.student_answers(session_id);
CREATE INDEX IF NOT EXISTS idx_results_exam_id ON public.exam_results(exam_id);

-- Row Level Security (RLS)
ALTER TABLE public.institution_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.participants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.student_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.exam_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mata_pelajaran ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public read active exams" ON public.exams;
DROP POLICY IF EXISTS "Service role full access" ON public.questions;

REVOKE ALL ON public.institution_settings, public.exams, public.participants,
  public.questions, public.exam_sessions, public.student_answers, public.exam_results
  FROM anon, authenticated;
REVOKE ALL ON public.mata_pelajaran FROM anon, authenticated;
REVOKE ALL ON public.admin_login_attempts FROM anon, authenticated;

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
-- RPC Impor Soal Massal dari Excel (Dukungan Mode Append/Replace & Gambar Opsi A-D)
-- =============================================================================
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
  v_key TEXT;
  v_rubric TEXT;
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
    IF v_q_type IN ('essay', 'uraian', 'esai', 'isian') THEN
      v_q_type := 'essay';
    ELSE
      v_q_type := 'multiple_choice';
    END IF;
    v_q_text := COALESCE(BTRIM(v_item->>'question_text'), '');
    v_img_url := COALESCE(BTRIM(v_item->>'image_url'), '');
    v_opt_a := CASE WHEN v_q_type = 'essay' THEN '' ELSE COALESCE(BTRIM(v_item->>'option_a'), '') END;
    v_opt_b := CASE WHEN v_q_type = 'essay' THEN '' ELSE COALESCE(BTRIM(v_item->>'option_b'), '') END;
    v_opt_c := CASE WHEN v_q_type = 'essay' THEN '' ELSE COALESCE(BTRIM(v_item->>'option_c'), '') END;
    v_opt_d := CASE WHEN v_q_type = 'essay' THEN '' ELSE COALESCE(BTRIM(v_item->>'option_d'), '') END;
    v_opt_a_img := CASE WHEN v_q_type = 'essay' THEN '' ELSE COALESCE(BTRIM(v_item->>'option_a_image'), '') END;
    v_opt_b_img := CASE WHEN v_q_type = 'essay' THEN '' ELSE COALESCE(BTRIM(v_item->>'option_b_image'), '') END;
    v_opt_c_img := CASE WHEN v_q_type = 'essay' THEN '' ELSE COALESCE(BTRIM(v_item->>'option_c_image'), '') END;
    v_opt_d_img := CASE WHEN v_q_type = 'essay' THEN '' ELSE COALESCE(BTRIM(v_item->>'option_d_image'), '') END;
    v_key := CASE WHEN v_q_type = 'essay' THEN NULL ELSE UPPER(COALESCE(BTRIM(v_item->>'correct_answer'), '')) END;
    v_rubric := CASE WHEN v_q_type = 'essay' THEN COALESCE(BTRIM(v_item->>'essay_reference_answer'), '') ELSE '' END;
    v_weight := GREATEST(COALESCE((v_item->>'score_weight')::NUMERIC(6, 2), 1.0), 0.5);

    IF v_q_text = '' AND v_img_url = '' THEN
      RAISE EXCEPTION 'Pertanyaan dan gambar soal tidak boleh keduanya kosong';
    END IF;

    IF v_q_type = 'multiple_choice' THEN
      IF (v_opt_a = '' AND v_opt_a_img = '')
        OR (v_opt_b = '' AND v_opt_b_img = '')
        OR (v_opt_c = '' AND v_opt_c_img = '')
        OR (v_opt_d = '' AND v_opt_d_img = '') THEN
        RAISE EXCEPTION 'Setiap opsi A-D wajib memiliki teks jawaban atau gambar';
      END IF;

      IF v_key NOT IN ('A', 'B', 'C', 'D') THEN
        RAISE EXCEPTION 'Kunci jawaban % harus berupa huruf A, B, C, atau D', v_key;
      END IF;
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
      v_rubric,
      v_weight
    );

    v_inserted := v_inserted + 1;
  END LOOP;

  SELECT COUNT(*)::INTEGER INTO v_total FROM public.questions WHERE exam_id = p_exam_id;
  RETURN QUERY SELECT v_inserted, v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.import_questions_bulk(UUID, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_questions_bulk(UUID, TEXT, JSONB) TO service_role;

-- Supabase Storage Bucket & Policies for Excel Imported Stimulus & Option A-D Images
INSERT INTO storage.buckets (id, name, public)
VALUES ('cbt-assets', 'cbt-assets', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public read cbt-assets" ON storage.objects;
CREATE POLICY "Public read cbt-assets" ON storage.objects
  FOR SELECT USING (bucket_id = 'cbt-assets');

DROP POLICY IF EXISTS "Service role upload cbt-assets" ON storage.objects;

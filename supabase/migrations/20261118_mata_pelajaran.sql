-- Master mata pelajaran and class metadata for schedules/question bank.
CREATE TABLE IF NOT EXISTS public.mata_pelajaran (
  id BIGSERIAL PRIMARY KEY,
  "Mata Pelajaran" TEXT NOT NULL,
  "Nama Guru" TEXT NOT NULL,
  "Kode MP" TEXT NOT NULL UNIQUE,
  "Nilai KKM" NUMERIC(6, 2) NOT NULL,
  "Kelas" TEXT NULL
);

ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS class_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS mata_pelajaran_id BIGINT REFERENCES public.mata_pelajaran(id) ON DELETE RESTRICT;

ALTER TABLE public.questions
  ALTER COLUMN exam_id DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS mata_pelajaran_id BIGINT REFERENCES public.mata_pelajaran(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_questions_mata_pelajaran_id ON public.questions(mata_pelajaran_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_questions_subject_number
  ON public.questions (mata_pelajaran_id, question_number)
  WHERE mata_pelajaran_id IS NOT NULL;

ALTER TABLE public.mata_pelajaran ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.mata_pelajaran FROM anon, authenticated;

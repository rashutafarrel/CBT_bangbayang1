-- =============================================================================
-- Migrasi Sesi Ujian (Sesi 1 & Sesi 2) pada tabel public.exams
-- Memisahkan jadwal Pelajaran A (Sesi 1) dan Pelajaran B (Sesi 2) secara aman.
-- Idempoten & backward-compatible: jadwal lama otomatis bernilai Sesi 1 (DEFAULT 1).
-- =============================================================================

ALTER TABLE public.exams
  ADD COLUMN IF NOT EXISTS session_number SMALLINT NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'exams_session_number_check'
      AND conrelid = 'public.exams'::regclass
  ) THEN
    ALTER TABLE public.exams
      ADD CONSTRAINT exams_session_number_check CHECK (session_number IN (1, 2));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_exams_date_session
  ON public.exams (exam_date, session_number, is_active);

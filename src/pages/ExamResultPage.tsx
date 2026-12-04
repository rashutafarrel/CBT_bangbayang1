import React from 'react';
import { Award, CheckCircle2, Clock, FileDown, LogOut, Printer, ShieldAlert, XCircle } from 'lucide-react';
import { exportStudentReceiptPDF } from '../lib/export-utils';
import { NightSkyBackdrop } from '../components/NightSkyBackdrop';
import { formatExamSessionLabel } from '../utils/cbt-logic';
import type {
  Exam,
  ExamResult,
  HiddenExamSubmissionReceipt,
  InstitutionSettings,
  Participant,
} from '../types/cbt';

interface ExamResultPageProps {
  institution: InstitutionSettings;
  participant: Participant;
  exam: Exam;
  result: ExamResult | null;
  scoreHidden?: boolean;
  submissionReceipt?: HiddenExamSubmissionReceipt;
  kkmScore?: number;
  onLogout: () => void;
}

export const ExamResultPage: React.FC<ExamResultPageProps> = ({
  institution,
  participant,
  exam,
  result,
  scoreHidden,
  submissionReceipt,
  kkmScore,
  onLogout,
}) => {
  const hideScore = Boolean(scoreHidden) || !result || exam.show_score_to_student === false;
  const effectiveKkm = kkmScore ?? institution.kkm_score;
  const integrityStatus = result?.integrity_status ?? submissionReceipt?.integrity_status ?? 'Aman';
  const violationsCount = result?.violations_count ?? submissionReceipt?.violations_count ?? 0;
  const completedAt =
    result?.completed_at ?? submissionReceipt?.completed_at ?? new Date().toISOString();
  const totalQuestions =
    result?.total_questions ?? submissionReceipt?.total_questions ?? exam.question_count ?? 0;
  const flagged = integrityStatus === 'Dicurigai Curang';
  const passed = result?.passing_status === 'Lulus';
  const essayTotal = Number(result?.essay_total ?? submissionReceipt?.essay_total ?? 0);
  const essayGraded = Number(result?.essay_graded ?? 0);
  const essayStatus =
    result?.essay_grading_status ?? submissionReceipt?.essay_grading_status ?? 'none';
  const hasPendingEssays = essayTotal > 0 && essayStatus === 'pending';

  return (
    <div className="relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col items-center justify-center p-6">
      <NightSkyBackdrop variant="subtle" />
      <div className="relative z-10 overflow-hidden max-w-2xl w-full bg-white/94 dark:bg-[#141046]/90 backdrop-blur-md border border-slate-200 dark:border-[#AEC6E5]/18 rounded-2xl shadow-lg shadow-[#1E0F75]/6 dark:shadow-[#040212]/50 p-6 sm:p-8 space-y-6 print-only-card">
        <div
          className="no-print absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#1C1DAB] via-[#3785D8] to-[#E793C6]"
          aria-hidden="true"
        />
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 dark:border-[#AEC6E5]/12 pb-5">
          <div className="space-y-1">
            <p className="text-xs font-medium text-indigo-700 dark:text-[#C08CE2]">
              {institution.exam_event_name} · {institution.academic_year}
            </p>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
              {hideScore
                ? 'Jawaban Berhasil Dikirim'
                : hasPendingEssays
                  ? 'Nilai Sementara (Menunggu Koreksi Essay)'
                  : 'Rekapitulasi Nilai Akhir'}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">{institution.school_name}</p>
          </div>

          {hideScore ? (
            <div className="text-left sm:text-right">
              <span className="text-xs text-slate-500 dark:text-slate-400 block">
                Status Pengiriman
              </span>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold mt-1 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                Tersimpan di Server
              </span>
            </div>
          ) : hasPendingEssays ? (
            <div className="text-left sm:text-right">
              <span className="text-xs text-slate-500 dark:text-slate-400 block">
                Status Penilaian
              </span>
              <span className="inline-flex items-center gap-1.5 text-sm font-semibold mt-1 text-amber-700 dark:text-amber-400">
                <Clock className="w-4 h-4" />
                Menunggu Koreksi Guru
              </span>
            </div>
          ) : (
            <div className="text-left sm:text-right">
              <span className="text-xs text-slate-500 dark:text-slate-400 block">
                Status Kelulusan
              </span>
              <span
                className={`inline-flex items-center gap-1.5 text-sm font-semibold mt-1 ${
                  passed
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {passed ? <Award className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                {result.passing_status}
              </span>
            </div>
          )}
        </div>

        {/* Participant & Exam Identity */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm border-b border-slate-100 dark:border-slate-800 pb-6">
          <div>
            <span className="text-xs text-slate-500 dark:text-slate-400 block">Nomor Peserta</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-50 mt-1 block">
              {participant.exam_number}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500 dark:text-slate-400 block">Nama Peserta</span>
            <span className="font-semibold text-slate-900 dark:text-slate-50 mt-1 block">
              {participant.full_name}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500 dark:text-slate-400 block">Mata Pelajaran</span>
            <span className="font-medium text-slate-900 dark:text-slate-100 mt-1 block">
              {exam.subject_name} · {formatExamSessionLabel(exam.session_number)}
            </span>
          </div>
          <div>
            <span className="text-xs text-slate-500 dark:text-slate-400 block">Kelas / Rombel</span>
            <span className="font-medium text-slate-900 dark:text-slate-100 mt-1 block">
              {participant.class_name}
            </span>
          </div>
        </div>

        {/* Score Hero OR Hidden-Score Confirmation */}
        {hideScore ? (
          <div
            data-testid="score-hidden-confirmation"
            className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-6 h-6 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-slate-900 dark:text-slate-50">
                  Ujian Selesai &amp; Jawaban Tercatat Aman
                </h2>
                <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                  Seluruh jawaban Anda untuk mata pelajaran{' '}
                  <strong className="text-slate-900 dark:text-slate-50">{exam.subject_name}</strong>{' '}
                  telah diterima dan tersimpan permanen di server sekolah.
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  Nilai akhir tidak ditampilkan pada layar peserta sesuai pengaturan panitia ujian
                  dan akan diumumkan secara resmi oleh sekolah.
                  {hasPendingEssays &&
                    ` Jawaban essay Anda (${essayTotal} soal) juga telah terekam untuk dikoreksi oleh guru.`}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-4 border-t border-emerald-200/70 dark:border-emerald-800/60 text-xs">
              <div>
                <span className="text-slate-600 dark:text-slate-400 block">Jumlah Soal Ujian</span>
                <span className="font-mono tabular-nums font-bold text-sm text-slate-900 dark:text-slate-50 mt-0.5 block">
                  {totalQuestions} Soal
                </span>
              </div>
              <div>
                <span className="text-slate-600 dark:text-slate-400 block">
                  Waktu Konfirmasi Server
                </span>
                <span className="font-mono tabular-nums font-bold text-sm text-slate-900 dark:text-slate-50 mt-0.5 block">
                  {new Date(completedAt).toLocaleString('id-ID')}
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4 border-b border-slate-100 dark:border-slate-800 pb-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                  {hasPendingEssays
                    ? 'Nilai Sementara — Khusus Pilihan Ganda (Skala 0 – 100)'
                    : 'Skor Akhir (Skala 0 – 100)'}
                </p>
                <p
                  data-testid="final-score-value"
                  className="text-5xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50 mt-1"
                >
                  {Number(result.final_score).toFixed(2).replace(/\.?0+$/, '')}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 tabular-nums">
                  Standar Ketuntasan Minimal (KKM): {effectiveKkm}
                </p>
              </div>

              <div className="grid grid-cols-4 gap-5 sm:gap-7 text-left sm:text-center">
                <div>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    {essayTotal > 0 ? 'PG Benar' : 'Benar'}
                  </span>
                  <span className="text-2xl font-mono font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-1 block">
                    {result.total_correct}
                  </span>
                </div>
                <div>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    {essayTotal > 0 ? 'PG Salah' : 'Salah'}
                  </span>
                  <span className="text-2xl font-mono font-bold text-rose-700 dark:text-rose-400 tabular-nums mt-1 block">
                    {result.total_wrong}
                  </span>
                </div>
                <div>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    {essayTotal > 0 ? 'Essay' : 'Kosong'}
                  </span>
                  <span className="text-2xl font-mono font-bold text-slate-600 dark:text-slate-400 tabular-nums mt-1 block">
                    {essayTotal > 0 ? essayTotal : result.total_empty}
                  </span>
                </div>
                <div>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">Total</span>
                  <span className="text-2xl font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-1 block">
                    {result.total_questions}
                  </span>
                </div>
              </div>
            </div>

            {hasPendingEssays && (
              <div className="rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                Terdapat <strong className="font-mono">{essayTotal}</strong> soal essay yang sedang
                menunggu koreksi guru ({essayGraded}/{essayTotal} terkoreksi). Nilai akhir dan
                status kelulusan akan diperbarui otomatis setelah koreksi selesai.
              </div>
            )}
          </div>
        )}

        {/* Integrity Summary */}
        <div
          className={`flex flex-wrap items-center justify-between gap-3 py-1 text-xs ${
            flagged
              ? 'text-rose-700 dark:text-rose-400'
              : 'text-slate-600 dark:text-slate-400'
          }`}
        >
          <div className="flex items-center gap-2">
            {flagged ? (
              <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            <span>
              Status Integritas:{' '}
              <strong className="text-slate-900 dark:text-slate-100">{integrityStatus}</strong> (
              {violationsCount} pelanggaran tercatat)
            </span>
          </div>
          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {new Date(completedAt).toLocaleTimeString('id-ID')}
          </span>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 no-print">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => window.print()}
              className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-sm font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak Bukti</span>
            </button>

            {!hideScore && result && (
              <button
                type="button"
                onClick={() =>
                  exportStudentReceiptPDF({
                    institution,
                    participant,
                    exam,
                    result,
                    kkmScore: effectiveKkm,
                  })
                }
                className="px-4 py-2.5 rounded-xl nightsky-btn-primary text-sm font-semibold inline-flex items-center gap-2 cursor-pointer"
              >
                <FileDown className="w-4 h-4" />
                <span>Unduh PDF</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onLogout}
            className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>{hideScore ? 'Selesai & Keluar' : 'Keluar'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

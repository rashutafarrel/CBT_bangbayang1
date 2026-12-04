import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  Calendar,
  Clock,
  KeyRound,
  LogOut,
  Play,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { startStudentExam } from '../lib/api';
import { NightSkyBackdrop } from '../components/NightSkyBackdrop';
import {
  formatExamSessionLabel,
  formatExamWindowRange,
  formatTimeMMSS,
  normalizeExamSessionNumber,
} from '../utils/cbt-logic';
import type { ActiveExamBootstrap, StudentDashboardData } from '../types/cbt';
import { repairMojibake } from '../utils/text';

interface StudentDashboardPageProps {
  dashboard: StudentDashboardData;
  onStartExam: (bootstrap: ActiveExamBootstrap) => void;
  onLogout: () => void;
}

export const StudentDashboardPage: React.FC<StudentDashboardPageProps> = ({
  dashboard,
  onStartExam,
  onLogout,
}) => {
  const { institution, participant, exam, has_existing_session, remaining_seconds } = dashboard;
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const examSession = normalizeExamSessionNumber(exam.session_number);
  const windowRange = formatExamWindowRange(exam.open_time, exam.close_time);

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = token.trim().toUpperCase();
    if (!cleaned) {
      setErrorMsg('Harap masukkan Token Ujian yang diberikan oleh Admin / Proktor.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const bootstrap = await startStudentExam({
        participant_id: participant.id,
        exam_id: exam.id,
        token: cleaned,
        student_ticket: dashboard.student_ticket,
      });
      onStartExam(bootstrap);
    } catch (err) {
      setErrorMsg((err as Error).message || 'Token ujian tidak valid.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <NightSkyBackdrop variant="subtle" />

      {/* Top Bar */}
      <header className="sticky top-0 z-20 border-b border-slate-200 dark:border-[#AEC6E5]/15 bg-white/88 dark:bg-[#0D0930]/85 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between gap-6">
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-50 truncate">
            {institution.school_name}
          </span>

          <span className="hidden md:block text-xs text-slate-500 dark:text-[#AEC6E5] truncate">
            {institution.exam_event_name} · {institution.academic_year}
          </span>

          <button
            type="button"
            onClick={onLogout}
            className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-[#1E0F75]/80 dark:hover:bg-[#1C1DAB] text-xs font-semibold text-slate-700 dark:text-[#CBD8E8] inline-flex items-center gap-2 shrink-0 whitespace-nowrap transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Ganti Peserta</span>
          </button>
        </div>
      </header>

      <main className="relative z-10 flex-1 max-w-5xl w-full mx-auto px-6 py-8 lg:py-12 space-y-8">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-indigo-700 dark:text-[#C08CE2]">
            Konfirmasi Identitas · Langkah 2 dari 2
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-50 tracking-tight text-balance">
            Dashboard Peserta Didik
          </h1>
          <p className="text-sm text-slate-600 dark:text-[#AEC6E5] max-w-2xl">
            Pastikan data diri dan mata pelajaran di bawah ini sudah benar, kemudian masukkan token
            aktif dari pengawas ruangan untuk memulai ujian.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Left Card: Student Profile */}
          <section
            aria-label="Data Peserta Didik"
            className="lg:col-span-6 bg-white/92 dark:bg-[#141046]/88 backdrop-blur-md border border-slate-200 dark:border-[#AEC6E5]/18 rounded-2xl p-6 flex flex-col justify-between gap-6"
          >
            <div className="space-y-5">
              <div className="flex items-center gap-3.5 border-b border-slate-100 dark:border-[#AEC6E5]/12 pb-4">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-[#1E0F75]/80 border border-indigo-200 dark:border-[#3785D8]/45 flex items-center justify-center text-indigo-700 dark:text-[#7BB4F0] shrink-0">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                    Data Peserta Didik
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Identitas resmi terdaftar di sistem CBT
                  </p>
                </div>
              </div>

              <dl className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Nama Lengkap</dt>
                  <dd className="font-semibold text-slate-900 dark:text-slate-50 text-right">
                    {participant.full_name}
                  </dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">No. Peserta</dt>
                  <dd className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-50 text-right">
                    {participant.exam_number}
                  </dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Kelas / Rombel</dt>
                  <dd className="font-medium text-slate-900 dark:text-slate-100 text-right">
                    {participant.class_name}
                  </dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Tempat Lahir</dt>
                  <dd className="font-medium text-slate-700 dark:text-slate-300 text-right">
                    {participant.birth_place || '-'}
                  </dd>
                </div>
                <div className="py-3 flex items-center justify-between gap-4">
                  <dt className="text-slate-500 dark:text-slate-400">Tanggal Lahir</dt>
                  <dd className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300 text-right">
                    {participant.birth_date || '-'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/70 p-4 flex items-start gap-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
              <span>
                Setelah menekan tombol <strong className="text-slate-900 dark:text-slate-100">Mulai Ujian</strong>, perangkat
                memasuki mode layar penuh dan sistem pengawasan integritas otomatis aktif.
              </span>
            </div>
          </section>

          {/* Right Card: Exam Summary & Token Input */}
          <section
            aria-label="Konfirmasi Ujian dan Token"
            className="lg:col-span-6 bg-white/92 dark:bg-[#141046]/88 backdrop-blur-md border border-slate-200 dark:border-[#AEC6E5]/18 rounded-2xl p-6 flex flex-col justify-between gap-6"
          >
            <div className="space-y-5">
              <div className="flex items-center gap-3.5 border-b border-slate-100 dark:border-[#AEC6E5]/12 pb-4">
                <div className="w-10 h-10 rounded-xl bg-[#F7EFFB] dark:bg-[#C08CE2]/15 border border-[#C08CE2]/45 dark:border-[#C08CE2]/35 flex items-center justify-center text-[#7A3EA8] dark:text-[#E793C6] shrink-0">
                  <BookOpenCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                    Ujian &amp; Token Akses
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Rincian mata pelajaran yang akan dikerjakan
                  </p>
                </div>
              </div>

              <div className="space-y-4">
                <div>
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400 flex items-center gap-2">
                    <span
                      className={`font-semibold ${
                        examSession === 2
                          ? 'text-[#9A3A7A] dark:text-[#E793C6]'
                          : 'text-indigo-700 dark:text-[#7BB4F0]'
                      }`}
                    >
                      {formatExamSessionLabel(examSession)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{repairMojibake(exam.title)}</span>
                  </p>
                  <p className="text-xl font-bold text-slate-900 dark:text-slate-50 mt-1">
                    {repairMojibake(exam.subject_name)}
                  </p>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Tanggal</span>
                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-1 inline-flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      {exam.exam_date}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Durasi</span>
                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-1 inline-flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {exam.duration_minutes} Menit
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Jumlah Soal</span>
                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-1 block">
                      {exam.question_count ?? 0} Soal
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 dark:text-slate-400 block">Jam Akses</span>
                    <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-1 block">
                      {windowRange || 'Fleksibel'}
                    </span>
                  </div>
                </div>

                {has_existing_session && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3">
                    <span>Sesi aktif ditemukan — sisa waktu tersimpan</span>
                    <strong className="font-mono tabular-nums text-sm">
                      {formatTimeMMSS(remaining_seconds)}
                    </strong>
                  </div>
                )}
              </div>
            </div>

            <form onSubmit={handleStart} className="space-y-4 pt-4 border-t border-slate-100 dark:border-slate-800">
              <div className="space-y-1.5">
                <label
                  htmlFor="exam_token_input"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Token {formatExamSessionLabel(examSession)}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="exam_token_input"
                    name="exam_token"
                    type="text"
                    autoComplete="off"
                    maxLength={12}
                    placeholder="Contoh: A7K9P2"
                    value={token}
                    onChange={(e) => setToken(e.target.value.toUpperCase())}
                    className="w-full h-12 pl-10 pr-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 text-base font-mono font-bold tracking-[0.22em] uppercase focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
                  />
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Minta token aktif {formatExamSessionLabel(examSession)} kepada pengawas ruangan.
                </p>
              </div>

              {errorMsg && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full h-12 px-5 rounded-xl nightsky-btn-primary disabled:opacity-50 text-sm font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Play className="w-4 h-4" />
                <span>
                  {submitting
                    ? 'Memverifikasi Token...'
                    : has_existing_session
                      ? 'Lanjutkan Ujian'
                      : 'Mulai Ujian'}
                </span>
              </button>
            </form>
          </section>
        </div>
      </main>
    </div>
  );
};

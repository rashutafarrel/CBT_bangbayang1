import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock,
  Lock,
  ShieldCheck,
  User,
  Hash,
  X,
} from 'lucide-react';
import { studentLogin } from '../lib/api';
import { NightSkyBackdrop } from '../components/NightSkyBackdrop';
import { GlobalFooter } from '../components/GlobalFooter';
import type {
  Exam,
  ExamSessionNumber,
  InstitutionSettings,
  StudentDashboardData,
} from '../types/cbt';
import {
  evaluateExamScheduleWindow,
  filterActiveTodayExams,
  filterExamsBySession,
  formatExamSessionLabel,
  formatExamWindowRange,
  normalizeExamSessionNumber,
  sortExamsBySession,
} from '../utils/cbt-logic';
import { repairMojibake } from '../utils/text';

interface StudentLoginPageProps {
  institution: InstitutionSettings;
  exams: Exam[];
  onLoginSuccess: (dashboard: StudentDashboardData) => void;
  onGoToAdmin: () => void;
}

export const StudentLoginPage: React.FC<StudentLoginPageProps> = ({
  institution,
  exams,
  onLoginSuccess,
  onGoToAdmin,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const visibleTodayExams = useMemo(
    () => filterActiveTodayExams(exams, nowMs),
    [exams, nowMs]
  );
  const sortedExams = useMemo(
    () => sortExamsBySession(visibleTodayExams),
    [visibleTodayExams]
  );
  const session1Exams = useMemo(() => filterExamsBySession(sortedExams, 1), [sortedExams]);
  const session2Exams = useMemo(() => filterExamsBySession(sortedExams, 2), [sortedExams]);

  const [examNumber, setExamNumber] = useState('');
  const [fullName, setFullName] = useState('');
  const [selectedSession, setSelectedSession] = useState<ExamSessionNumber>(() =>
    session1Exams.length > 0 ? 1 : session2Exams.length > 0 ? 2 : 1
  );
  const [selectedExamId, setSelectedExamId] = useState(
    (session1Exams[0] || session2Exams[0] || sortedExams[0])?.id || ''
  );
  const [loading, setLoading] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  const sessionExams = selectedSession === 1 ? session1Exams : session2Exams;

  useEffect(() => {
    setLogoFailed(false);
  }, [institution.logo_url]);

  useEffect(() => {
    if (selectedSession === 1 && session1Exams.length === 0 && session2Exams.length > 0) {
      setSelectedSession(2);
      setSelectedExamId(session2Exams[0].id);
      return;
    }
    if (selectedSession === 2 && session2Exams.length === 0 && session1Exams.length > 0) {
      setSelectedSession(1);
      setSelectedExamId(session1Exams[0].id);
      return;
    }
    const list = selectedSession === 1 ? session1Exams : session2Exams;
    if (list.length > 0 && !list.some((item) => item.id === selectedExamId)) {
      setSelectedExamId(list[0].id);
    } else if (list.length === 0 && selectedExamId) {
      setSelectedExamId('');
    }
  }, [selectedSession, session1Exams, session2Exams, selectedExamId]);

  const [errorModal, setErrorModal] = useState<{
    open: boolean;
    title: string;
    message: string;
    variant: 'not_found' | 'already_completed' | 'validation';
  }>({ open: false, title: '', message: '', variant: 'validation' });

  const activeExamId = sessionExams.some((item) => item.id === selectedExamId)
    ? selectedExamId
    : sessionExams[0]?.id || '';

  const selectedExam = sessionExams.find((item) => item.id === activeExamId) || null;
  const selectedWindow = selectedExam ? evaluateExamScheduleWindow(selectedExam, nowMs) : null;

  const handleSelectSession = (session: ExamSessionNumber) => {
    setSelectedSession(session);
    const list = session === 1 ? session1Exams : session2Exams;
    setSelectedExamId(list[0]?.id || '');
  };

  const handlePickExamFromSchedule = (exam: Exam) => {
    const sess = normalizeExamSessionNumber(exam.session_number);
    setSelectedSession(sess);
    setSelectedExamId(exam.id);
    const input = document.getElementById('exam_number');
    if (input) input.focus();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!examNumber.trim() || !fullName.trim() || !activeExamId) {
      setErrorModal({
        open: true,
        title: 'Data Belum Lengkap',
        message: 'Harap isi Nomor Peserta, Nama Peserta, dan pilih mata pelajaran ujian.',
        variant: 'validation',
      });
      return;
    }

    setLoading(true);
    try {
      const bootstrap = await studentLogin({
        exam_number: examNumber.trim(),
        full_name: fullName.trim(),
        exam_id: activeExamId,
      });
      onLoginSuccess(bootstrap);
    } catch (err) {
      const customErr = err as Error & { code?: string; title?: string };
      setErrorModal({
        open: true,
        title: customErr.title || 'Akses Ditolak',
        message: customErr.message || 'Terjadi kesalahan saat memverifikasi peserta.',
        variant:
          customErr.code === 'ALREADY_COMPLETED'
            ? 'already_completed'
            : customErr.code === 'NOT_FOUND'
              ? 'not_found'
              : 'validation',
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <NightSkyBackdrop variant="hero" />

      {/* Top Bar Contract: 3 clean zones */}
      <header className="relative z-20 sticky top-0 border-b border-slate-200/80 dark:border-[#AEC6E5]/15 bg-white/85 dark:bg-[#0D0930]/82 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3 sm:gap-8">
          <a
            href="#login-peserta"
            className="text-sm sm:text-base font-bold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap min-w-0 truncate sm:max-w-md"
          >
            {institution.school_name}
          </a>

          <nav
            aria-label="Navigasi Portal Siswa"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-400"
          >
            <a
              href="#login-peserta"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Ruang Login
            </a>
            <a
              href="#jadwal-aktif"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Jadwal Aktif
            </a>
            <a
              href="#tata-tertib"
              className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            >
              Tata Tertib
            </a>
          </nav>

          <button
            type="button"
            onClick={onGoToAdmin}
            className="px-4 py-2 rounded-lg bg-[#1E0F75] hover:bg-[#1C1DAB] dark:bg-[#CBD8E8] dark:hover:bg-white text-white dark:text-[#1E0F75] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-2"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Panel Proktor</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 max-w-6xl w-full mx-auto px-6 py-10 lg:py-14 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
        {/* Left Column: Institution Identity, Interactive Exam Schedule & Guidelines */}
        <section className="lg:col-span-6 space-y-8">
          <div className="flex items-start gap-4">
            {institution.logo_url && !logoFailed ? (
              <img
                src={institution.logo_url}
                alt={`Logo ${institution.school_name}`}
                referrerPolicy="no-referrer"
                onError={() => setLogoFailed(true)}
                className="w-16 h-16 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0 bg-white dark:bg-slate-900"
              />
            ) : (
              <div className="w-16 h-16 rounded-xl bg-indigo-50 dark:bg-[#1E0F75]/80 border border-indigo-200 dark:border-[#3785D8]/45 flex items-center justify-center shrink-0 text-indigo-700 dark:text-[#AEC6E5] shadow-xs">
                <BookOpen className="w-7 h-7" />
              </div>
            )}

            <div className="space-y-1.5 min-w-0">
              <p className="text-sm font-medium text-indigo-700 dark:text-[#C08CE2]">
                {institution.exam_event_name} · Tahun Pelajaran {institution.academic_year}
              </p>
              <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-slate-50 tracking-tight leading-tight text-balance">
                Sistem Ujian Berbasis Komputer
              </h1>
              <p className="text-base font-medium text-slate-600 dark:text-[#AEC6E5]">
                {institution.school_name}
              </p>
            </div>
          </div>

          {/* Active Exam Schedule */}
          <div id="jadwal-aktif" className="space-y-3 scroll-mt-24">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Jadwal Ujian Aktif Hari Ini
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {sortedExams.length} jadwal tersedia
              </span>
            </div>

            {sortedExams.length === 0 ? (
              <div className="rounded-xl border border-slate-200 dark:border-[#AEC6E5]/18 bg-white/90 dark:bg-[#141046]/82 backdrop-blur-md p-6 text-center space-y-1.5">
                <CalendarClock className="w-5 h-5 text-slate-400 dark:text-[#AEC6E5] mx-auto" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  Belum ada jadwal ujian aktif untuk hari ini
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Jadwal yang ditampilkan hanya ujian yang berlangsung hari ini dan belum ditutup.
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 dark:border-[#AEC6E5]/18 bg-white/90 dark:bg-[#141046]/82 backdrop-blur-md divide-y divide-slate-100 dark:divide-[#AEC6E5]/12 overflow-hidden">
                {sortedExams.map((ex) => {
                  const examSession = normalizeExamSessionNumber(ex.session_number);
                  const windowEval = evaluateExamScheduleWindow(ex, nowMs);
                  const windowRange = formatExamWindowRange(ex.open_time, ex.close_time);
                  const isSelected = activeExamId === ex.id;
                  return (
                    <button
                      key={ex.id}
                      type="button"
                      onClick={() => handlePickExamFromSchedule(ex)}
                      className={`w-full text-left px-4 py-3.5 flex items-center justify-between gap-4 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-indigo-50/80 dark:bg-[#1C1DAB]/35'
                          : 'hover:bg-slate-50 dark:hover:bg-[#1E0F75]/45'
                      }`}
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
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
                          <span>Kelas {repairMojibake(ex.class_name || 'Semua Kelas')}</span>
                          {windowEval.hasWindow && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span
                                className={`font-medium ${
                                  windowEval.status === 'open'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : windowEval.status === 'upcoming'
                                      ? 'text-sky-700 dark:text-sky-400'
                                      : 'text-rose-700 dark:text-rose-400'
                                }`}
                              >
                                {windowEval.label}
                              </span>
                            </>
                          )}
                        </div>

                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {repairMojibake(ex.subject_name)}
                        </p>

                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                          {ex.subject_code ? `${ex.subject_code} · ` : ''}
                          {ex.question_count ?? 0} soal
                          {windowRange ? ` · ${windowRange}` : ''}
                        </p>
                      </div>

                      <div className="shrink-0 text-right space-y-1">
                        <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-medium text-slate-700 dark:text-slate-300">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          {ex.duration_minutes}m
                        </span>
                        {isSelected && (
                          <span className="block text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                            Dipilih
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Compact Exam Rules Section */}
          <div
            id="tata-tertib"
            className="border-t border-slate-200 dark:border-slate-800 pt-6 space-y-3 scroll-mt-24"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Tata Tertib Singkat Peserta
            </h2>
            <ul className="space-y-2.5 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              <li className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <span>
                  Masukkan Nomor Peserta dan Nama Lengkap persis seperti tertera pada kartu ujian.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" />
                <span>
                  Ujian berjalan dalam mode layar penuh; berpindah tab atau aplikasi dihitung sebagai
                  pelanggaran integritas.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <Clock className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 mt-0.5" />
                <span>
                  Jawaban tersimpan otomatis secara berkala dan tetap aman meskipun koneksi terputus
                  sementara.
                </span>
              </li>
            </ul>
          </div>
        </section>

        {/* Right Column: Primary Login Card (Dominant Focal Anchor) */}
        <section className="lg:col-span-6 scroll-mt-24" id="login-peserta">
          <div className="relative overflow-hidden bg-white/92 dark:bg-[#141046]/88 backdrop-blur-md border border-slate-200 dark:border-[#AEC6E5]/18 rounded-2xl shadow-lg shadow-[#1E0F75]/6 dark:shadow-[#040212]/50 p-6 sm:p-8 space-y-6">
            <div
              className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#1C1DAB] via-[#3785D8] to-[#E793C6]"
              aria-hidden="true"
            />
            <div className="space-y-1.5 border-b border-slate-100 dark:border-[#AEC6E5]/12 pb-5">
              <h2 className="text-xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
                Login Peserta Ujian
              </h2>
              <p className="text-sm text-slate-600 dark:text-[#AEC6E5]">
                Verifikasi identitas kartu peserta lalu pilih sesi dan mata pelajaran ujian Anda.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-1.5">
                <label
                  htmlFor="exam_number"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Nomor Peserta
                </label>
                <div className="relative">
                  <Hash className="w-4 h-4 text-slate-400 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="exam_number"
                    name="exam_number"
                    type="text"
                    autoComplete="off"
                    placeholder="Contoh: 2026-001"
                    value={examNumber}
                    onChange={(e) => setExamNumber(e.target.value)}
                    className="w-full h-11 pl-10 pr-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 text-sm font-mono focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="full_name"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Nama Lengkap Peserta
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="full_name"
                    name="full_name"
                    type="text"
                    autoComplete="off"
                    placeholder="Masukkan nama sesuai kartu ujian"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    className="w-full h-11 pl-10 pr-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 text-sm focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-sm font-medium text-slate-700 dark:text-slate-300">
                  Sesi Ujian
                </span>
                <div
                  className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800"
                  role="group"
                  aria-label="Pilih Sesi Ujian"
                >
                  <button
                    type="button"
                    onClick={() => handleSelectSession(1)}
                    className={`py-2.5 px-3.5 rounded-lg text-sm font-semibold transition-all cursor-pointer flex items-center justify-between ${
                      selectedSession === 1
                        ? 'bg-white dark:bg-[#1E0F75] text-indigo-700 dark:text-[#AEC6E5] shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <span>Sesi 1</span>
                    <span className="text-xs font-mono tabular-nums opacity-80">
                      {session1Exams.length} mapel
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectSession(2)}
                    className={`py-2.5 px-3.5 rounded-lg text-sm font-semibold transition-all cursor-pointer flex items-center justify-between ${
                      selectedSession === 2
                        ? 'bg-white dark:bg-[#1E0F75] text-[#9A3A7A] dark:text-[#E793C6] shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    <span>Sesi 2</span>
                    <span className="text-xs font-mono tabular-nums opacity-80">
                      {session2Exams.length} mapel
                    </span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="exam_id"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  Mata Pelajaran ({formatExamSessionLabel(selectedSession)})
                </label>
                <select
                  id="exam_id"
                  name="exam_id"
                  value={activeExamId}
                  onChange={(e) => setSelectedExamId(e.target.value)}
                  className="w-full h-11 px-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-sm focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
                >
                  {sessionExams.length === 0 ? (
                    <option value="">
                      Tidak ada ujian aktif di {formatExamSessionLabel(selectedSession)}
                    </option>
                  ) : (
                    sessionExams.map((ex) => {
                      const windowRange = formatExamWindowRange(ex.open_time, ex.close_time);
                      return (
                        <option key={ex.id} value={ex.id}>
                          {repairMojibake(ex.subject_name)} — Kelas{' '}
                          {repairMojibake(ex.class_name || 'Semua Kelas')}
                          {windowRange ? ` · ${windowRange}` : ''} ({ex.duration_minutes} Menit)
                        </option>
                      );
                    })
                  )}
                </select>

                {selectedWindow && selectedWindow.status === 'upcoming' && (
                  <div className="mt-2.5 px-3.5 py-2.5 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/70 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
                    <Clock className="w-4 h-4 shrink-0 mt-0.5 text-sky-600 dark:text-sky-400" />
                    <span>{selectedWindow.message}</span>
                  </div>
                )}

                {selectedWindow && selectedWindow.status === 'closed' && (
                  <div className="mt-2.5 px-3.5 py-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <span>
                      {selectedWindow.message} Hanya peserta dengan sesi aktif yang dapat melanjutkan.
                    </span>
                  </div>
                )}
              </div>

              <button
                type="submit"
                disabled={
                  loading ||
                  sessionExams.length === 0 ||
                  selectedWindow?.status === 'upcoming'
                }
                className="w-full h-12 px-5 rounded-xl nightsky-btn-primary disabled:opacity-50 disabled:cursor-not-allowed text-sm font-semibold cursor-pointer inline-flex items-center justify-center gap-2"
              >
                <span>
                  {loading
                    ? 'Memverifikasi Data...'
                    : selectedWindow?.status === 'upcoming'
                      ? `Belum Dibuka (${selectedWindow.openTime})`
                      : 'Masuk Ruang Ujian'}
                </span>
                {!loading && selectedWindow?.status !== 'upcoming' && (
                  <ArrowRight className="w-4 h-4" />
                )}
              </button>
            </form>
          </div>
        </section>
      </main>

      <GlobalFooter />

      {/* Error / Blocking Modal */}
      {errorModal.open && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="login-error-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl p-6 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/70 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                  <AlertCircle className="w-5 h-5" />
                </div>
                <h3
                  id="login-error-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-50"
                >
                  {errorModal.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setErrorModal((prev) => ({ ...prev, open: false }))}
                aria-label="Tutup dialog"
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {errorModal.message}
            </p>

            <button
              type="button"
              onClick={() => setErrorModal((prev) => ({ ...prev, open: false }))}
              className="w-full py-2.5 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-sm font-semibold transition-colors cursor-pointer"
            >
              Mengerti
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

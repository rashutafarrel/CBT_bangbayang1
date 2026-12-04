import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  KeyRound,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Timer,
  Users,
} from 'lucide-react';
import {
  extendExamSessionsTime,
  extendSessionTime,
  forceSubmitSession,
  regenerateSessionToken,
  resetParticipantExam,
} from '../../lib/api';
import type { AdminOverviewData } from '../../lib/api';
import type { ExamSessionNumber } from '../../types/cbt';
import {
  formatExamSessionLabel,
  formatExamWindowRange,
  formatRelativeSyncTime,
  formatTimeMMSS,
  normalizeExamSessionNumber,
  sortExamsBySession,
} from '../../utils/cbt-logic';
import { repairMojibake } from '../../utils/text';

interface AdminResetTabProps {
  data: AdminOverviewData;
  onRefresh: () => Promise<void>;
}

type SessionStatusFilter = '' | 'active' | 'stale' | 'completed' | 'flagged';

const TIME_EXTENSION_PRESETS = [5, 10, 15, 30];
const EXAM_SESSIONS: ExamSessionNumber[] = [1, 2];

export const AdminResetTab: React.FC<AdminResetTabProps> = ({ data, onRefresh }) => {
  const { sessions, participants, exams, metrics, session_tokens } = data;
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [confirmResetKey, setConfirmResetKey] = useState<string | null>(null);
  const [confirmForceSubmitId, setConfirmForceSubmitId] = useState<string | null>(null);
  const [extendSessionId, setExtendSessionId] = useState<string | null>(null);
  const [extendSessionMinutes, setExtendSessionMinutes] = useState<number>(10);
  const [extendExamId, setExtendExamId] = useState<string | null>(null);
  const [extendExamMinutes, setExtendExamMinutes] = useState<number>(15);
  const [tokenBusySession, setTokenBusySession] = useState<ExamSessionNumber | null>(null);
  const [copiedSession, setCopiedSession] = useState<ExamSessionNumber | null>(null);
  const [feedback, setFeedback] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState('');
  const [sessionFilter, setSessionFilter] = useState<'' | '1' | '2'>('');
  const [statusFilter, setStatusFilter] = useState<SessionStatusFilter>('');
  const [subjectFilter, setSubjectFilter] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const ticker = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(ticker);
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void onRefresh();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, onRefresh]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
      setNowMs(Date.now());
    } finally {
      setRefreshing(false);
    }
  };

  const pMap = new Map(participants.map((p) => [p.id, p]));
  const eMap = new Map(exams.map((e) => [e.id, e]));
  const activeExams = sortExamsBySession(exams.filter((exam) => exam.is_active));

  const activeSessionCount = sessions.filter((s) => !s.is_completed).length;
  const completedSessionCount = sessions.filter((s) => s.is_completed).length;
  const staleSessionCount = sessions.filter(
    (s) => !s.is_completed && formatRelativeSyncTime(s.last_synced_at, nowMs).isStale
  ).length;
  const flaggedSessionCount = sessions.filter(
    (s) => s.violations_count > 0 || s.status === 'Dicurigai Curang'
  ).length;

  const subjectOptions = Array.from(
    new Set(
      sessions
        .map((session) => eMap.get(session.exam_id)?.subject_name)
        .filter((subject): subject is string => Boolean(subject)),
    ),
  ).sort((a, b) => a.localeCompare(b, 'id'));

  const classOptions = Array.from(
    new Set(
      sessions
        .map((session) => {
          const participant = pMap.get(session.participant_id);
          const exam = eMap.get(session.exam_id);
          return participant?.class_name || exam?.class_name;
        })
        .filter((className): className is string => Boolean(className)),
    ),
  ).sort((a, b) => a.localeCompare(b, 'id'));

  const normalizedSearch = searchTerm.trim().toLocaleLowerCase('id');
  const filteredSessions = sessions.filter((session) => {
    const participant = pMap.get(session.participant_id);
    const exam = eMap.get(session.exam_id);
    const searchableText = `${participant?.full_name || ''} ${participant?.exam_number || ''}`
      .toLocaleLowerCase('id');
    const sessionClass = participant?.class_name || exam?.class_name || '';
    const examSession = String(normalizeExamSessionNumber(exam?.session_number));
    const isStale = !session.is_completed && formatRelativeSyncTime(session.last_synced_at, nowMs).isStale;
    const isFlagged = session.violations_count > 0 || session.status === 'Dicurigai Curang';

    const matchesStatus =
      !statusFilter ||
      (statusFilter === 'active' && !session.is_completed) ||
      (statusFilter === 'stale' && isStale) ||
      (statusFilter === 'completed' && session.is_completed) ||
      (statusFilter === 'flagged' && isFlagged);

    return (
      (!normalizedSearch || searchableText.includes(normalizedSearch)) &&
      (!sessionFilter || examSession === sessionFilter) &&
      matchesStatus &&
      (!subjectFilter || exam?.subject_name === subjectFilter) &&
      (!classFilter || sessionClass === classFilter)
    );
  });

  const hasFilters = Boolean(
    searchTerm || sessionFilter || statusFilter || subjectFilter || classFilter
  );

  const handleReset = async (participantId: string, examId: string, label: string) => {
    const key = `reset:${participantId}:${examId}`;
    setBusyKey(key);
    setConfirmResetKey(null);
    setFeedback('');
    try {
      await resetParticipantExam(participantId, examId);
      await onRefresh();
      setFeedback(`Sesi ujian "${label}" berhasil direset. Peserta dapat login kembali.`);
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleForceSubmit = async (sessionId: string, label: string) => {
    const key = `force:${sessionId}`;
    setBusyKey(key);
    setConfirmForceSubmitId(null);
    setFeedback('');
    try {
      const res = await forceSubmitSession(sessionId);
      await onRefresh();
      const scoreInfo =
        res.result && typeof res.result.final_score === 'number'
          ? ` (Skor akhir: ${Number(res.result.final_score).toFixed(0)})`
          : '';
      setFeedback(
        res.already_completed
          ? `Sesi "${label}" sudah selesai sebelumnya.${scoreInfo}`
          : `Sesi "${label}" berhasil dipaksa selesai dan langsung dinilai.${scoreInfo}`
      );
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleExtendSession = async (sessionId: string, minutes: number, label: string) => {
    const safeMinutes = Math.max(1, Math.min(180, Math.floor(minutes)));
    const key = `extend-session:${sessionId}`;
    setBusyKey(key);
    setExtendSessionId(null);
    setFeedback('');
    try {
      await extendSessionTime(sessionId, safeMinutes);
      await onRefresh();
      setFeedback(`Waktu pengerjaan untuk "${label}" berhasil ditambah +${safeMinutes} menit.`);
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleExtendExam = async (examId: string, minutes: number, subjectName: string) => {
    const safeMinutes = Math.max(1, Math.min(180, Math.floor(minutes)));
    const key = `extend-exam:${examId}`;
    setBusyKey(key);
    setExtendExamId(null);
    setFeedback('');
    try {
      const res = await extendExamSessionsTime(examId, safeMinutes);
      await onRefresh();
      setFeedback(
        res.updated_count > 0
          ? `Berhasil menambah +${safeMinutes} menit untuk ${res.updated_count} peserta aktif pada jadwal "${subjectName}".`
          : `Tidak ada peserta yang sedang mengerjakan pada jadwal "${subjectName}" saat ini.`
      );
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setBusyKey(null);
    }
  };

  const handleRegenerateSessionToken = async (sessionNumber: ExamSessionNumber) => {
    setTokenBusySession(sessionNumber);
    setFeedback('');
    try {
      const updated = await regenerateSessionToken(sessionNumber);
      await onRefresh();
      setFeedback(
        `Token baru untuk ${formatExamSessionLabel(sessionNumber)} berhasil dibuat: ${updated.token}`
      );
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setTokenBusySession(null);
    }
  };

  const handleCopySessionToken = async (sessionNumber: ExamSessionNumber, token: string) => {
    if (!token || token === '------') return;
    try {
      await navigator.clipboard.writeText(token);
      setCopiedSession(sessionNumber);
      setTimeout(
        () => setCopiedSession((prev) => (prev === sessionNumber ? null : prev)),
        1800
      );
    } catch {
      // Fallback ignored if clipboard denied
    }
  };

  const toggleQuickStatusFilter = (target: SessionStatusFilter) => {
    setStatusFilter((prev) => (prev === target ? '' : target));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Monitoring Ujian
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Kelola token per sesi aktif, pantau progres &amp; sinkronisasi peserta, serta lakukan tambah waktu, paksa selesai, atau reset sesi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => setAutoRefresh((prev) => !prev)}
            className={`h-9 px-3.5 rounded-xl border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
              autoRefresh
                ? 'bg-emerald-600 border-emerald-600 text-white'
                : 'bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
            }`}
          >
            {autoRefresh ? 'Auto-Refresh: Aktif (15d)' : 'Auto-Refresh: Nonaktif'}
          </button>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleManualRefresh()}
            className="h-9 px-3.5 rounded-xl bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 disabled:opacity-50 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Memperbarui...' : 'Refresh Data'}</span>
          </button>
        </div>
      </div>

      {/* Real-time Monitoring KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => toggleQuickStatusFilter('active')}
          className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
            statusFilter === 'active'
              ? 'bg-indigo-50/80 dark:bg-indigo-500/15 border-indigo-400 dark:border-indigo-500/50 ring-1 ring-indigo-500/20'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            Sedang Ujian
          </span>
          <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1 block">
            {activeSessionCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => toggleQuickStatusFilter('stale')}
          className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
            statusFilter === 'stale'
              ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400 dark:border-amber-500/50 ring-1 ring-amber-500/20'
              : staleSessionCount > 0
                ? 'bg-amber-50/40 dark:bg-amber-500/5 border-amber-300/80 dark:border-amber-500/30 hover:bg-amber-50/70 dark:hover:bg-amber-500/10'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <AlertTriangle
              className={`w-3.5 h-3.5 ${staleSessionCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400 dark:text-slate-500'}`}
            />
            Macet Sinkron (≥2m)
          </span>
          <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1 block">
            {staleSessionCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => toggleQuickStatusFilter('flagged')}
          className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
            statusFilter === 'flagged'
              ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-400 dark:border-rose-500/50 ring-1 ring-rose-500/20'
              : flaggedSessionCount > 0
                ? 'bg-rose-50/40 dark:bg-rose-500/5 border-rose-300/80 dark:border-rose-500/30 hover:bg-rose-50/70 dark:hover:bg-rose-500/10'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <ShieldAlert
              className={`w-3.5 h-3.5 ${flaggedSessionCount > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-slate-500'}`}
            />
            Ada Pelanggaran
          </span>
          <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1 block">
            {flaggedSessionCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => toggleQuickStatusFilter('completed')}
          className={`text-left rounded-xl border p-3.5 transition-colors cursor-pointer ${
            statusFilter === 'completed'
              ? 'bg-emerald-50/80 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-500/50 ring-1 ring-emerald-500/20'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Selesai
          </span>
          <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1 block">
            {completedSessionCount}
          </span>
        </button>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5">
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            Belum Mulai
          </span>
          <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1 block">
            {metrics.notStarted}
          </span>
        </div>
      </div>

      {/* Active Per-Session Tokens Section (Sesi 1 & Sesi 2) */}
      <section
        aria-label="Token Ujian Aktif per Sesi"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3.5">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-300 shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Token Ujian Per Sesi Aktif (Sesi 1 &amp; Sesi 2)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Token berlaku serentak untuk seluruh mata pelajaran yang aktif pada sesi masing-masing.
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {EXAM_SESSIONS.map((sessionNum) => {
            const sessionExams = activeExams.filter(
              (ex) => normalizeExamSessionNumber(ex.session_number) === sessionNum
            );
            const tokenMeta = session_tokens?.[sessionNum];
            const fallbackExamToken = sessionExams.find((ex) => ex.exam_token)?.exam_token || '';
            const token = tokenMeta?.token || fallbackExamToken || '------';
            const isSessionActive = tokenMeta?.is_active ?? sessionExams.length > 0;
            const activeParticipantsInSession =
              tokenMeta?.active_participants_count ??
              sessions.filter((s) => {
                const ex = eMap.get(s.exam_id);
                return !s.is_completed && ex && normalizeExamSessionNumber(ex.session_number) === sessionNum;
              }).length;
            const isCopied = copiedSession === sessionNum;
            const isRotating = tokenBusySession === sessionNum;

            return (
              <div
                key={sessionNum}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-4 ${
                  isSessionActive
                    ? 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800'
                    : 'bg-slate-50/40 dark:bg-slate-950/30 border-slate-200/80 dark:border-slate-800/70'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={`font-bold ${
                          sessionNum === 2
                            ? 'text-amber-700 dark:text-amber-400'
                            : 'text-indigo-700 dark:text-indigo-400'
                        }`}
                      >
                        {formatExamSessionLabel(sessionNum)}
                      </span>
                      <span className="text-slate-300 dark:text-slate-700">·</span>
                      <span
                        className={`font-medium ${
                          isSessionActive
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {isSessionActive
                          ? `Aktif (${sessionExams.length} jadwal)`
                          : 'Belum ada jadwal aktif'}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {activeParticipantsInSession} peserta mengerjakan
                    </span>
                  </div>

                  {/* Token Display & Actions */}
                  <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                        Token Aktif {formatExamSessionLabel(sessionNum)}
                      </span>
                      <span
                        data-testid={`session-token-${sessionNum}`}
                        className={`text-2xl font-mono font-bold tracking-[0.2em] select-all ${
                          isSessionActive && token !== '------'
                            ? 'text-slate-900 dark:text-slate-50'
                            : 'text-slate-400 dark:text-slate-600'
                        }`}
                      >
                        {token}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={token === '------'}
                        onClick={() => void handleCopySessionToken(sessionNum, token)}
                        aria-label={`Salin token ${formatExamSessionLabel(sessionNum)}`}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-45 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        {isCopied ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{isCopied ? 'Tersalin' : 'Salin'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={isRotating}
                        onClick={() => void handleRegenerateSessionToken(sessionNum)}
                        aria-label={`Generate token baru ${formatExamSessionLabel(sessionNum)}`}
                        className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isRotating ? 'animate-spin' : ''}`} />
                        <span>{isRotating ? 'Membuat...' : 'Generate Baru'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                {/* Active Exams Included in This Session + Per-Exam Time Extension */}
                <div className="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                  <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block">
                    Jadwal Aktif pada {formatExamSessionLabel(sessionNum)}
                  </span>
                  {sessionExams.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Belum ada mata pelajaran aktif di {formatExamSessionLabel(sessionNum)}. Aktifkan jadwal pada menu Jadwal Ujian.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {sessionExams.map((ex) => {
                        const windowRange = formatExamWindowRange(ex.open_time, ex.close_time);
                        const activeCount = sessions.filter(
                          (session) => session.exam_id === ex.id && !session.is_completed
                        ).length;
                        const isExtendingExam = extendExamId === ex.id;
                        const examExtendBusy = busyKey === `extend-exam:${ex.id}`;
                        return (
                          <div
                            key={ex.id}
                            className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-2.5 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {ex.subject_name}{' '}
                                  <span className="font-normal text-indigo-600 dark:text-indigo-400">
                                    · {ex.class_name || 'Semua Kelas'}
                                  </span>
                                </p>
                                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {repairMojibake(ex.title)} · {ex.exam_date}
                                  {windowRange ? ` (${windowRange})` : ''} · {ex.duration_minutes}m
                                </p>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                  {activeCount} aktif
                                </span>
                                <button
                                  type="button"
                                  disabled={activeCount === 0 || examExtendBusy}
                                  onClick={() => {
                                    setExtendExamId(isExtendingExam ? null : ex.id);
                                    setExtendExamMinutes(15);
                                  }}
                                  title="Tambah waktu untuk seluruh peserta aktif pada jadwal ini"
                                  className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 dark:bg-sky-500/15 dark:hover:bg-sky-500/25 disabled:opacity-40 border border-sky-200 dark:border-sky-500/30 text-[11px] font-medium text-sky-700 dark:text-sky-300 inline-flex items-center gap-1 cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                                >
                                  <Timer className="w-3 h-3" />
                                  <span>{examExtendBusy ? 'Menambah...' : '+Waktu'}</span>
                                </button>
                              </div>
                            </div>

                            {isExtendingExam && (
                              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400 mr-1">
                                    Tambah ({activeCount} aktif):
                                  </span>
                                  {TIME_EXTENSION_PRESETS.map((mins) => (
                                    <button
                                      key={mins}
                                      type="button"
                                      onClick={() => setExtendExamMinutes(mins)}
                                      className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold cursor-pointer ${
                                        extendExamMinutes === mins
                                          ? 'bg-sky-600 border-sky-600 text-white'
                                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                      }`}
                                    >
                                      +{mins}m
                                    </button>
                                  ))}
                                  <input
                                    type="number"
                                    min={1}
                                    max={180}
                                    value={extendExamMinutes}
                                    onChange={(e) => setExtendExamMinutes(Number(e.target.value))}
                                    aria-label="Menit tambahan jadwal"
                                    className="w-14 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={examExtendBusy}
                                    onClick={() =>
                                      void handleExtendExam(ex.id, extendExamMinutes, ex.subject_name)
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
                                  >
                                    Terapkan
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setExtendExamId(null)}
                                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                                  >
                                    Batal
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {feedback && (
        <div className="px-4 py-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-xs font-medium text-emerald-800 dark:text-emerald-300">
          {feedback}
        </div>
      )}

      {/* Sessions Monitoring & Action Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Daftar Sesi Ujian Peserta
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {hasFilters ? `${filteredSessions.length} dari ${sessions.length}` : sessions.length} Sesi Tercatat
          </span>
        </div>

        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[minmax(200px,1.3fr)_minmax(120px,0.65fr)_minmax(160px,0.85fr)_minmax(160px,0.9fr)_minmax(130px,0.7fr)_auto] gap-3 items-center">
          <label className="relative block">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Cari nama atau nomor peserta"
              aria-label="Cari nama atau nomor peserta"
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </label>

          <select
            value={sessionFilter}
            onChange={(event) => setSessionFilter(event.target.value as '' | '1' | '2')}
            aria-label="Filter sesi ujian"
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">Semua Sesi</option>
            <option value="1">Sesi 1</option>
            <option value="2">Sesi 2</option>
          </select>

          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as SessionStatusFilter)}
            aria-label="Filter status sesi"
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">Semua Status</option>
            <option value="active">Sedang Ujian</option>
            <option value="stale">Macet Sinkron (≥2m)</option>
            <option value="flagged">Ada Pelanggaran</option>
            <option value="completed">Selesai</option>
          </select>

          <select
            value={subjectFilter}
            onChange={(event) => setSubjectFilter(event.target.value)}
            aria-label="Filter mata pelajaran"
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">Semua Mata Pelajaran</option>
            {subjectOptions.map((subject) => (
              <option key={subject} value={subject}>
                {subject}
              </option>
            ))}
          </select>

          <select
            value={classFilter}
            onChange={(event) => setClassFilter(event.target.value)}
            aria-label="Filter kelas"
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">Semua Kelas</option>
            {classOptions.map((className) => (
              <option key={className} value={className}>
                {className}
              </option>
            ))}
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setSessionFilter('');
                setStatusFilter('');
                setSubjectFilter('');
                setClassFilter('');
              }}
              className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
            >
              Bersihkan Filter
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50/80 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium">No. Peserta</th>
                <th className="py-3 px-4 font-medium">Nama Peserta</th>
                <th className="py-3 px-4 font-medium">Kelas</th>
                <th className="py-3 px-4 font-medium">Mata Pelajaran</th>
                <th className="py-3 px-4 font-medium">Progres &amp; Sinkron</th>
                <th className="py-3 px-4 font-medium">Status Sesi</th>
                <th className="py-3 px-4 font-medium text-right">Pelanggaran</th>
                <th className="py-3 px-4 font-medium text-right">Tindakan Proktor</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredSessions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    {sessions.length === 0
                      ? 'Belum ada sesi ujian yang aktif atau selesai.'
                      : 'Tidak ada sesi yang sesuai dengan pencarian atau filter.'}
                  </td>
                </tr>
              ) : (
                filteredSessions.map((s) => {
                  const p = pMap.get(s.participant_id);
                  const e = eMap.get(s.exam_id);
                  const resetKey = `reset:${s.participant_id}:${s.exam_id}`;
                  const forceKey = `force:${s.id}`;
                  const extendKey = `extend-session:${s.id}`;
                  const rowBusy =
                    busyKey === resetKey || busyKey === forceKey || busyKey === extendKey;
                  const label = `${p?.full_name || 'Peserta'} - ${e?.subject_name || 'Ujian'}`;
                  const answeredCount = Number(s.answered_count ?? 0);
                  const totalQuestions = Number(s.total_questions ?? e?.question_count ?? 0);
                  const progressPct =
                    totalQuestions > 0
                      ? Math.min(100, Math.round((answeredCount / totalQuestions) * 100))
                      : 0;
                  const syncInfo = formatRelativeSyncTime(s.last_synced_at, nowMs);
                  const staleActive = !s.is_completed && syncInfo.isStale;
                  const extraMinutes = Number(s.extra_minutes ?? 0);

                  return (
                    <tr
                      key={s.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors align-top"
                    >
                      <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {p?.exam_number || '-'}
                      </td>
                      <td className="py-3.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {p?.full_name || '-'}
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {p?.class_name || e?.class_name || '-'}
                      </td>
                      <td className="py-3.5 px-4 text-slate-800 dark:text-slate-200">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          {e && (
                            <span
                              className={`font-semibold ${
                                normalizeExamSessionNumber(e.session_number) === 2
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-indigo-600 dark:text-indigo-400'
                              }`}
                            >
                              {formatExamSessionLabel(e.session_number)}
                            </span>
                          )}
                          {e && <span className="text-slate-300 dark:text-slate-700">·</span>}
                          <span className="font-medium text-sm text-slate-900 dark:text-slate-100">
                            {e?.subject_name || '-'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs min-w-[200px]">
                        <div className="flex items-center justify-between gap-2 font-mono tabular-nums">
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {answeredCount}/{totalQuestions} terjawab
                          </span>
                          {!s.is_completed && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                              <Clock className="w-3 h-3" />
                              {formatTimeMMSS(s.remaining_seconds)}
                            </span>
                          )}
                        </div>
                        <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden mt-1.5">
                          <div
                            className="h-full bg-indigo-600 dark:bg-indigo-500 rounded-full transition-all"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                        <div className="flex flex-wrap items-center gap-2 mt-1.5">
                          <span
                            className={`text-[11px] ${
                              staleActive
                                ? 'text-amber-700 dark:text-amber-400 font-semibold'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            sinkron {syncInfo.label}
                          </span>
                          {extraMinutes > 0 && (
                            <span className="text-[11px] font-mono font-semibold text-sky-600 dark:text-sky-400">
                              +{extraMinutes}m
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium whitespace-nowrap">
                        {s.status === 'Dicurigai Curang' ? (
                          <span className="text-rose-600 dark:text-rose-400 inline-flex items-center gap-1.5 font-semibold">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            Dicurigai Curang
                          </span>
                        ) : s.is_completed ? (
                          <span className="text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1.5 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Selesai
                          </span>
                        ) : (
                          <span className="text-indigo-600 dark:text-indigo-400 inline-flex items-center gap-1.5 font-semibold">
                            <Clock className="w-3.5 h-3.5" />
                            Sedang Ujian
                          </span>
                        )}
                        <span className="block font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          Mulai{' '}
                          {new Date(s.start_time).toLocaleTimeString('id-ID', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </td>
                      <td
                        className={`py-3.5 px-4 text-right font-mono tabular-nums text-xs font-semibold whitespace-nowrap ${
                          s.violations_count > 0
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {s.violations_count} / 3
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        {confirmResetKey === resetKey ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="text-xs text-slate-600 dark:text-slate-400">Reset?</span>
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleReset(s.participant_id, s.exam_id, label)}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              Ya
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmResetKey(null)}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : confirmForceSubmitId === s.id ? (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <span className="text-xs text-slate-600 dark:text-slate-400">
                              Paksa selesai &amp; nilai?
                            </span>
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => void handleForceSubmit(s.id, label)}
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              Ya
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmForceSubmitId(null)}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : extendSessionId === s.id ? (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {TIME_EXTENSION_PRESETS.map((mins) => (
                              <button
                                key={mins}
                                type="button"
                                onClick={() => setExtendSessionMinutes(mins)}
                                className={`px-2 py-1 rounded border text-[11px] font-mono font-semibold cursor-pointer ${
                                  extendSessionMinutes === mins
                                    ? 'bg-sky-600 border-sky-600 text-white'
                                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                +{mins}m
                              </button>
                            ))}
                            <input
                              type="number"
                              min={1}
                              max={180}
                              value={extendSessionMinutes}
                              onChange={(event) => setExtendSessionMinutes(Number(event.target.value))}
                              aria-label="Menit tambahan peserta"
                              className="w-14 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono text-slate-900 dark:text-slate-100"
                            />
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() =>
                                void handleExtendSession(s.id, extendSessionMinutes, label)
                              }
                              className="px-2.5 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold cursor-pointer"
                            >
                              Simpan
                            </button>
                            <button
                              type="button"
                              onClick={() => setExtendSessionId(null)}
                              className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {!s.is_completed && (
                              <>
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => {
                                    setConfirmResetKey(null);
                                    setConfirmForceSubmitId(null);
                                    setExtendSessionId(s.id);
                                    setExtendSessionMinutes(10);
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 dark:bg-sky-500/15 dark:hover:bg-sky-500/25 border border-sky-200 dark:border-sky-500/30 text-sky-700 dark:text-sky-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                                >
                                  <Timer className="w-3.5 h-3.5" />
                                  <span>{busyKey === extendKey ? 'Menambah...' : '+Waktu'}</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={() => {
                                    setConfirmResetKey(null);
                                    setExtendSessionId(null);
                                    setConfirmForceSubmitId(s.id);
                                  }}
                                  className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>
                                    {busyKey === forceKey ? 'Menyelesaikan...' : 'Paksa Selesai'}
                                  </span>
                                </button>
                              </>
                            )}

                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => {
                                setConfirmForceSubmitId(null);
                                setExtendSessionId(null);
                                setConfirmResetKey(resetKey);
                              }}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 dark:bg-amber-500/15 dark:hover:bg-amber-500/25 border border-amber-300 dark:border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>{busyKey === resetKey ? 'Mereset...' : 'Reset'}</span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

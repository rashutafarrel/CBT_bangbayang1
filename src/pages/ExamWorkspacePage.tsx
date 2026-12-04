import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudOff,
  Eye,
  EyeOff,
  FileText,
  RefreshCw,
  Send,
  ShieldAlert,
  Square,
  ZoomIn,
} from 'lucide-react';
import {
  reportViolation,
  submitStudentExam,
  syncStudentBatch,
} from '../lib/api';
import {
  AutosaveEngine,
  DEFAULT_AUTOSAVE_INTERVAL_MS,
  type AutosaveEngineSnapshot,
} from '../lib/autosave-engine';
import {
  clearAllSessionPersistence,
  mergeSessionSnapshots,
  readLocalStorageSnapshot,
} from '../lib/autosave-store';
import { MathRenderer } from '../components/cbt/MathRenderer';
import { CountdownTimer } from '../components/cbt/CountdownTimer';
import { QuestionNavigator } from '../components/cbt/QuestionNavigator';
import { ImageZoomModal } from '../components/cbt/ImageZoomModal';
import { AntiCheatGuard } from '../components/cbt/AntiCheatGuard';
import { formatExamSessionLabel, isAnswerEntryFilled } from '../utils/cbt-logic';
import { useAntiCheat } from '../hooks/useAntiCheat';
import type {
  ActiveExamBootstrap,
  Exam,
  ExamResult,
  HiddenExamSubmissionReceipt,
  InstitutionSettings,
  OptionKey,
  Participant,
  QuestionFilterMode,
  StudentAnswerMap,
} from '../types/cbt';

interface ExamWorkspacePageProps {
  bootstrap: ActiveExamBootstrap;
  onExamSubmitted: (payload: {
    result: ExamResult | null;
    score_hidden?: boolean;
    submission_receipt?: HiddenExamSubmissionReceipt;
    exam: Exam;
    participant: Participant;
    institution: InstitutionSettings;
    kkm_score?: number;
  }) => void;
}

const OPTION_KEYS: OptionKey[] = ['A', 'B', 'C', 'D'];

export const ExamWorkspacePage: React.FC<ExamWorkspacePageProps> = ({
  bootstrap,
  onExamSubmitted,
}) => {
  const { institution, participant, exam, session, session_token, questions } = bootstrap;

  // Hydrate immediately from server + localStorage offline cache (higher client_revision / newer updated_at wins)
  const [answers, setAnswers] = useState<StudentAnswerMap>(() => {
    const cached = readLocalStorageSnapshot(session.id);
    return mergeSessionSnapshots(bootstrap.answers, cached, null).answers;
  });

  const [activeIndex, setActiveIndex] = useState(0);
  const [filterMode, setFilterMode] = useState<QuestionFilterMode>('all');
  const [zoomImage, setZoomImage] = useState<{ src: string; alt: string } | null>(null);
  const [textZoom, setTextZoom] = useState(100);
  const [essayMathPreview, setEssayMathPreview] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fullscreenDismissed, setFullscreenDismissed] = useState(false);
  const [serverRemainingSeconds, setServerRemainingSeconds] = useState<number | undefined>(
    undefined
  );

  const [syncState, setSyncState] = useState<AutosaveEngineSnapshot>(() => {
    const cached = readLocalStorageSnapshot(session.id);
    const merged = mergeSessionSnapshots(bootstrap.answers, cached, null);
    const online =
      typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean'
        ? navigator.onLine
        : true;
    return {
      status: !online ? 'offline' : merged.dirtyRevisions.size > 0 ? 'pending' : 'saved',
      pendingCount: merged.dirtyRevisions.size,
      lastSavedAt: null,
      retryAttempt: 0,
      nextRetryInMs: null,
      errorMessage: null,
    };
  });

  const engineRef = useRef<AutosaveEngine | null>(null);
  const submittingRef = useRef<boolean>(false);
  const remainingRef = useRef<number>(session.remaining_seconds);
  const bootstrapAnswersRef = useRef<StudentAnswerMap>(bootstrap.answers);
  const handleFinalizeSubmitRef = useRef<(forcedCheating?: boolean) => Promise<void>>(async () => {});

  const handleFinalizeSubmit = useCallback(
    async (forcedCheating = false) => {
      if (submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      setSubmitError(null);

      const engine = engineRef.current;
      try {
        const dirtyAnswers = engine ? await engine.prepareForSubmit() : [];
        const res = await submitStudentExam(
          {
            session_id: session.id,
            forced_cheating: forcedCheating,
            answers: dirtyAnswers,
          },
          session_token
        );

        // Clear localStorage + IndexedDB ONLY after server confirms submission
        if (engine) {
          await engine.confirmSubmittedAndClearCache();
        } else {
          await clearAllSessionPersistence(session.id);
        }

        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => undefined);
        }
        onExamSubmitted(res);
      } catch (err) {
        submittingRef.current = false;
        setSubmitting(false);
        engine?.unlockAfterFailedSubmit();
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Gagal mengirim jawaban ujian. Jawaban Anda tetap aman di perangkat.';
        setSubmitError(message);
      }
    },
    [onExamSubmitted, session.id, session_token]
  );

  useEffect(() => {
    handleFinalizeSubmitRef.current = handleFinalizeSubmit;
  }, [handleFinalizeSubmit]);

  useEffect(() => {
    const engine = new AutosaveEngine({
      sessionId: session.id,
      initialServerAnswers: bootstrapAnswersRef.current,
      intervalMs: DEFAULT_AUTOSAVE_INTERVAL_MS,
      getRemainingSeconds: () => remainingRef.current,
      transport: (payload) => syncStudentBatch(payload, session_token),
      onStateChange: (snapshot) => {
        setSyncState(snapshot);
      },
      onAnswersHydrated: (hydratedAnswers) => {
        setAnswers(hydratedAnswers);
      },
      onServerRemainingSeconds: (remaining) => {
        remainingRef.current = remaining;
        setServerRemainingSeconds(remaining);
      },
      onTimeUp: () => {
        void handleFinalizeSubmitRef.current(false);
      },
    });

    engineRef.current = engine;
    engine.start();

    const handleOnline = () => engine.handleOnline();
    const handleOffline = () => engine.handleOffline();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void engine.flush('visibility');
      }
    };
    const handlePageHide = () => {
      void engine.flush('visibility');
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      engine.dispose();
      if (engineRef.current === engine) {
        engineRef.current = null;
      }
    };
  }, [session.id, session_token]);

  const handleViolationRecorded = useCallback(
    async (newCount: number, forceSubmit: boolean) => {
      const dirtyAnswers = forceSubmit ? engineRef.current?.getDirtyPayload() || [] : undefined;
      try {
        const res = await reportViolation(
          {
            session_id: session.id,
            violations_count: newCount,
            force_submit: forceSubmit,
            answers: dirtyAnswers && dirtyAnswers.length > 0 ? dirtyAnswers : undefined,
          },
          session_token
        );
        if (forceSubmit || res.disqualified) {
          await handleFinalizeSubmit(true);
        }
      } catch {
        if (forceSubmit) {
          await handleFinalizeSubmit(true);
        }
      }
    },
    [handleFinalizeSubmit, session.id, session_token]
  );

  const antiCheat = useAntiCheat({
    enabled: !submitting,
    initialViolations: session.violations_count,
    maxViolations: 3,
    onViolationRecorded: handleViolationRecorded,
  });

  const persistAnswer = useCallback(
    (
      questionId: string,
      selectedOption: OptionKey | null,
      isDoubtful: boolean,
      answerText?: string
    ) => {
      if (submittingRef.current) return;
      const engine = engineRef.current;
      if (!engine) return;
      const nextMap = engine.recordChange(questionId, selectedOption, isDoubtful, answerText);
      setAnswers(nextMap);
    },
    []
  );

  const currentQuestion = questions[activeIndex];
  const currentAnswer = currentQuestion ? answers[currentQuestion.id] : undefined;
  const isEssayQuestion = currentQuestion?.question_type === 'essay';
  const currentEssayText = currentAnswer?.answer_text ?? '';
  const currentEssayWordCount = currentEssayText.trim()
    ? currentEssayText.trim().split(/\s+/).length
    : 0;
  const hasEssayQuestions = questions.some((q) => q.question_type === 'essay');

  const getOptionContent = (opt: OptionKey): { text: string; img: string } => {
    if (!currentQuestion) return { text: '', img: '' };
    switch (opt) {
      case 'A':
        return { text: currentQuestion.option_a, img: currentQuestion.option_a_image };
      case 'B':
        return { text: currentQuestion.option_b, img: currentQuestion.option_b_image };
      case 'C':
        return { text: currentQuestion.option_c, img: currentQuestion.option_c_image };
      case 'D':
        return { text: currentQuestion.option_d, img: currentQuestion.option_d_image };
    }
  };

  const answeredTotal = questions.filter((q) => isAnswerEntryFilled(answers[q.id])).length;

  return (
    <div
      className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col select-none"
      data-institution={institution.school_name}
    >
      {/* Top Header Bar */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#0D0930]/92 backdrop-blur-md border-b border-slate-200 dark:border-[#AEC6E5]/15 px-4 lg:px-6 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-base lg:text-lg font-bold tracking-tight text-slate-900 dark:text-slate-50 truncate">
              {exam.subject_name}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {formatExamSessionLabel(exam.session_number)} · {participant.full_name} ({participant.exam_number}) · {questions.length} Soal
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Sync / Network Status (5 explicit states) */}
            <div
              data-testid="sync-status"
              data-sync-state={syncState.status}
              role="status"
              aria-live="polite"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                syncState.status === 'offline'
                  ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40 text-amber-800 dark:text-amber-300'
                  : syncState.status === 'error'
                    ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300'
                    : syncState.status === 'pending'
                      ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-500/40 text-indigo-700 dark:text-indigo-300'
                      : syncState.status === 'syncing'
                        ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-200 dark:border-sky-500/40 text-sky-700 dark:text-sky-300'
                        : 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-500/35 text-emerald-800 dark:text-emerald-300'
              }`}
            >
              {syncState.status === 'saved' && (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>Tersimpan di server</span>
                </>
              )}
              {syncState.status === 'pending' && (
                <>
                  <Clock className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>
                    Menunggu sinkronisasi
                    {syncState.pendingCount > 0 ? ` (${syncState.pendingCount})` : ''}
                  </span>
                </>
              )}
              {syncState.status === 'syncing' && (
                <>
                  <RefreshCw className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 animate-spin" />
                  <span>Sedang mengirim jawaban</span>
                </>
              )}
              {syncState.status === 'offline' && (
                <>
                  <CloudOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    Koneksi terputus
                    {syncState.pendingCount > 0 ? ` (${syncState.pendingCount} lokal)` : ''}
                  </span>
                </>
              )}
              {syncState.status === 'error' && (
                <>
                  <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>Gagal menyimpan</span>
                  <button
                    type="button"
                    onClick={() => void engineRef.current?.flush('manual')}
                    className="ml-1 underline font-semibold text-rose-700 dark:text-rose-300 hover:text-rose-900 dark:hover:text-rose-100 cursor-pointer"
                  >
                    Coba lagi
                  </button>
                </>
              )}
            </div>

            {/* Violation Meter */}
            <div
              data-testid="violation-counter"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-mono tabular-nums whitespace-nowrap ${
                antiCheat.violationsCount > 0
                  ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 font-semibold'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
              }`}
              title="Batas toleransi pelanggaran anti-kecurangan"
            >
              <ShieldAlert
                className={`w-3.5 h-3.5 shrink-0 ${
                  antiCheat.violationsCount > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              />
              <span>Pelanggaran: {antiCheat.violationsCount}/3</span>
            </div>

            {/* Countdown Timer */}
            <CountdownTimer
              initialSeconds={session.remaining_seconds}
              serverRemainingSeconds={serverRemainingSeconds}
              onTick={(rem) => {
                remainingRef.current = rem;
              }}
              onTimeUp={() => void handleFinalizeSubmit(false)}
              paused={submitting}
            />

            {/* Text Zoom Control */}
            <div
              className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-0.5"
              aria-label="Ukuran teks soal"
            >
              <button
                type="button"
                onClick={() => setTextZoom((value) => Math.max(80, value - 10))}
                disabled={textZoom <= 80}
                className="px-2 py-1 rounded-md text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                aria-label="Perkecil teks soal"
              >
                A−
              </button>
              <span className="min-w-10 text-center text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-400 tabular-nums">
                {textZoom}%
              </span>
              <button
                type="button"
                onClick={() => setTextZoom((value) => Math.min(200, value + 10))}
                disabled={textZoom >= 200}
                className="px-2 py-1 rounded-md text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                aria-label="Perbesar teks soal"
              >
                A+
              </button>
            </div>

            {/* End Exam Button */}
            <button
              type="button"
              onClick={() => setConfirmSubmitOpen(true)}
              className="h-9 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer inline-flex items-center gap-1.5"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Akhiri Ujian</span>
            </button>
          </div>
        </div>
      </header>

      {/* Visible Retry Banner if Auto-Submit (Time-Up / Anti-Cheat) Fails */}
      {submitError && !confirmSubmitOpen && (
        <div
          role="alert"
          className="max-w-7xl w-full mx-auto px-4 lg:px-6 pt-4"
        >
          <div className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/15 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs sm:text-sm text-rose-800 dark:text-rose-200">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
              <span>{submitError}</span>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleFinalizeSubmit(antiCheat.violationsCount >= 3)}
              className="h-9 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
            >
              {submitting ? 'Mengirim...' : 'Kirim Ulang Jawaban'}
            </button>
          </div>
        </div>
      )}

      {/* Workspace Body: Left Navigator + Center Question Sheet */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 lg:px-6 py-6 flex flex-col lg:flex-row gap-6 items-start">
        <QuestionNavigator
          questions={questions}
          answers={answers}
          activeIndex={activeIndex}
          filter={filterMode}
          onFilterChange={setFilterMode}
          onSelectQuestion={(idx) => setActiveIndex(idx)}
        />

        {/* Question Sheet */}
        {currentQuestion && (
          <section
            aria-label={`Lembar Soal Nomor ${activeIndex + 1}`}
            className="flex-1 w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col"
          >
            {/* Question Header */}
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="font-mono tabular-nums text-sm font-bold text-slate-900 dark:text-slate-50">
                  Soal No. {activeIndex + 1}
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-xs font-medium text-indigo-700 dark:text-indigo-400">
                  {isEssayQuestion ? 'Essay / Uraian' : 'Pilihan Ganda'}
                </span>
                <span className="text-slate-300 dark:text-slate-700">·</span>
                <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  Bobot {currentQuestion.score_weight}
                </span>
              </div>

              <button
                type="button"
                onClick={() =>
                  persistAnswer(
                    currentQuestion.id,
                    currentAnswer?.selected_option ?? null,
                    !currentAnswer?.is_doubtful
                  )
                }
                aria-pressed={Boolean(currentAnswer?.is_doubtful)}
                className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  currentAnswer?.is_doubtful
                    ? 'bg-amber-50 dark:bg-amber-500/20 border-amber-400 dark:border-amber-500/60 text-amber-800 dark:text-amber-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {currentAnswer?.is_doubtful ? (
                  <CheckSquare className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                ) : (
                  <Square className="w-4 h-4 text-slate-400 dark:text-slate-500" />
                )}
                <span>Ragu-ragu</span>
              </button>
            </div>

            {/* Question Prose + Stimulus Image */}
            <div className="p-6 space-y-6 flex-1">
              <div
                className="text-[15px] lg:text-base text-slate-900 dark:text-slate-100 leading-relaxed max-w-3xl"
                style={{ fontSize: `${textZoom}%` }}
              >
                <MathRenderer text={currentQuestion.question_text} />
              </div>

              {currentQuestion.image_url && (
                <div className="max-w-xl">
                  <button
                    type="button"
                    onClick={() =>
                      setZoomImage({
                        src: currentQuestion.image_url,
                        alt: `Gambar Stimulus Soal ${activeIndex + 1}`,
                      })
                    }
                    className="group block w-full sm:w-auto rounded-xl overflow-hidden border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 cursor-zoom-in text-left"
                    aria-label="Perbesar gambar stimulus soal"
                  >
                    <div className="bg-white p-3 flex items-center justify-center">
                      <img
                        src={currentQuestion.image_url}
                        alt={`Gambar stimulus soal nomor ${activeIndex + 1}`}
                        referrerPolicy="no-referrer"
                        className="max-h-72 w-auto object-contain mx-auto"
                        style={{ maxHeight: `${18 * (textZoom / 100)}rem` }}
                      />
                    </div>
                    <div className="px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 text-xs text-slate-600 dark:text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                      <span>Gambar Stimulus Soal {activeIndex + 1}</span>
                      <span className="inline-flex items-center gap-1.5 font-medium">
                        <ZoomIn className="w-3.5 h-3.5" />
                        Perbesar
                      </span>
                    </div>
                  </button>
                </div>
              )}

              {/* Answer Input: Essay Textarea OR Radio Options A - D */}
              {isEssayQuestion ? (
                <div className="space-y-3 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={`essay-answer-${currentQuestion.id}`}
                      className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      <FileText className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <span>Jawaban Uraian / Essay</span>
                    </label>
                    <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      <span>{currentEssayWordCount} kata</span>
                      <span>·</span>
                      <span>{currentEssayText.length.toLocaleString('id-ID')} / 10.000 karakter</span>
                      {currentEssayText.includes('$') && (
                        <button
                          type="button"
                          onClick={() => setEssayMathPreview((prev) => !prev)}
                          className="inline-flex items-center gap-1 font-sans font-medium text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                        >
                          {essayMathPreview ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>Tutup Rumus</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              <span>Pratinjau Rumus</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>

                  <textarea
                    id={`essay-answer-${currentQuestion.id}`}
                    data-testid="essay-answer-textarea"
                    rows={9}
                    maxLength={10000}
                    spellCheck={false}
                    value={currentEssayText}
                    onChange={(e) =>
                      persistAnswer(
                        currentQuestion.id,
                        null,
                        Boolean(currentAnswer?.is_doubtful),
                        e.target.value
                      )
                    }
                    placeholder="Tuliskan jawaban uraian Anda secara lengkap, runtut, dan jelas di sini..."
                    style={{ fontSize: `${textZoom}%` }}
                    className="select-text w-full p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 leading-relaxed focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 resize-y min-h-[200px]"
                  />

                  {essayMathPreview && currentEssayText.trim() && (
                    <div className="rounded-xl border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/50 dark:bg-indigo-950/20 p-4 space-y-1.5">
                      <p className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                        Pratinjau Tampilan Rumus / Jawaban
                      </p>
                      <div className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                        <MathRenderer text={currentEssayText} />
                      </div>
                    </div>
                  )}

                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Jawaban uraian tersimpan otomatis di perangkat dan dikirim ke server secara berkala.
                  </p>
                </div>
              ) : (
                <div
                  className="space-y-3 pt-2"
                  role="radiogroup"
                  aria-label="Pilihan Jawaban"
                  style={{ fontSize: `${textZoom}%` }}
                >
                  {OPTION_KEYS.map((opt) => {
                    const { text, img } = getOptionContent(opt);
                    const isSelected = currentAnswer?.selected_option === opt;
                    return (
                      <label
                        key={opt}
                        className={`flex items-start gap-3.5 p-4 rounded-xl border transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-indigo-50/80 dark:bg-indigo-500/15 border-indigo-500 dark:border-indigo-400 text-slate-900 dark:text-slate-50'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`question-${currentQuestion.id}`}
                          value={opt}
                          checked={isSelected}
                          onChange={() =>
                            persistAnswer(
                              currentQuestion.id,
                              opt,
                              Boolean(currentAnswer?.is_doubtful)
                            )
                          }
                          className="sr-only"
                        />
                        <span
                          className={`w-7 h-7 rounded-lg border font-mono text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 transition-colors ${
                            isSelected
                              ? 'bg-indigo-600 border-indigo-600 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {opt}
                        </span>
                        <div
                          className="flex-1 space-y-2 text-sm lg:text-[15px] min-w-0"
                          style={{ fontSize: `${textZoom}%` }}
                        >
                          {text && <MathRenderer text={text} />}
                          {img && (
                            <div>
                              <img
                                src={img}
                                alt={`Gambar opsi ${opt}`}
                                referrerPolicy="no-referrer"
                                onClick={(e) => {
                                  e.preventDefault();
                                  setZoomImage({ src: img, alt: `Gambar Opsi ${opt}` });
                                }}
                                className="max-h-36 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1 object-contain cursor-zoom-in"
                                style={{ maxHeight: `${9 * (textZoom / 100)}rem` }}
                              />
                            </div>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Bottom Action Bar */}
            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <button
                type="button"
                disabled={activeIndex === 0}
                onClick={() => setActiveIndex((prev) => Math.max(0, prev - 1))}
                className="h-10 px-4 rounded-xl bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 disabled:opacity-40 disabled:cursor-not-allowed border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Sebelumnya</span>
              </button>

              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Soal {activeIndex + 1} dari {questions.length}
              </span>

              {activeIndex < questions.length - 1 ? (
                <button
                  type="button"
                  onClick={() => setActiveIndex((prev) => Math.min(questions.length - 1, prev + 1))}
                  className="h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-sm font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <span>Selanjutnya</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmSubmitOpen(true)}
                  className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-sm font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Send className="w-4 h-4" />
                  <span>Kirim Jawaban</span>
                </button>
              )}
            </div>
          </section>
        )}
      </main>

      {/* Submit Confirmation Modal */}
      {confirmSubmitOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-submit-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-6 space-y-5">
            <div className="space-y-2">
              <h3
                id="confirm-submit-title"
                className="text-lg font-semibold text-slate-900 dark:text-slate-50"
              >
                Kirim Jawaban?
              </h3>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Pastikan semua jawaban sudah diisi. Anda telah menjawab{' '}
                <strong className="text-slate-900 dark:text-slate-50 font-mono tabular-nums">
                  {answeredTotal} dari {questions.length}
                </strong>{' '}
                soal. Setelah dikirim, ujian tidak dapat diubah kembali.
              </p>
              {hasEssayQuestions && (
                <p className="text-xs text-indigo-800 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/10 border border-indigo-200 dark:border-indigo-500/30 rounded-lg px-3 py-2">
                  Ujian ini memuat soal essay/uraian. Nilai akhir akan diperbarui setelah guru memeriksa
                  jawaban uraian Anda.
                </p>
              )}
              {syncState.pendingCount > 0 && (
                <p className="text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-lg px-3 py-2">
                  Masih ada {syncState.pendingCount} perubahan jawaban yang akan ikut dikirim secara
                  atomik saat Anda menekan tombol Kirim Sekarang.
                </p>
              )}
              {submitError && (
                <p className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg px-3 py-2">
                  {submitError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmSubmitOpen(false)}
                className="h-10 px-4 rounded-xl bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleFinalizeSubmit(false)}
                className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-sm font-semibold text-white cursor-pointer"
              >
                {submitting ? 'Mengirim...' : 'Kirim Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Anti-Cheat Guard */}
      <AntiCheatGuard
        requiresFullscreenPrompt={!fullscreenDismissed && !antiCheat.isFullscreen}
        onEnterFullscreen={() => {
          setFullscreenDismissed(true);
          void antiCheat.enterFullscreen();
        }}
        warningModal={antiCheat.warningModal}
        onDismissWarning={antiCheat.dismissWarning}
        violationsCount={antiCheat.violationsCount}
        maxViolations={3}
      />

      {/* Image Zoom Lightbox */}
      <ImageZoomModal
        src={zoomImage?.src ?? null}
        alt={zoomImage?.alt}
        onClose={() => setZoomImage(null)}
      />
    </div>
  );
};

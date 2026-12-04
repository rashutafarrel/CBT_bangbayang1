import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  Save,
  X,
  XCircle,
} from 'lucide-react';
import { fetchSessionEssays, gradeSessionEssays } from '../../lib/api';
import { MathRenderer } from '../../components/cbt/MathRenderer';
import type { SessionEssayReviewData } from '../../types/cbt';

interface AdminEssayGradingModalProps {
  sessionId: string | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

interface DraftGrade {
  score: string;
  feedback: string;
}

export const AdminEssayGradingModal: React.FC<AdminEssayGradingModalProps> = ({
  sessionId,
  onClose,
  onSaved,
}) => {
  const [data, setData] = useState<SessionEssayReviewData | null>(null);
  const [drafts, setDrafts] = useState<Record<string, DraftGrade>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sessionId) {
      setData(null);
      setDrafts({});
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    void fetchSessionEssays(sessionId)
      .then((res) => {
        if (cancelled) return;
        setData(res);
        const initialDrafts: Record<string, DraftGrade> = {};
        for (const item of res.items) {
          initialDrafts[item.question_id] = {
            score: item.essay_score !== null ? String(item.essay_score) : '',
            feedback: item.essay_feedback || '',
          };
        }
        setDrafts(initialDrafts);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Gagal memuat data jawaban essay.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  const projectedSummary = useMemo(() => {
    if (!data) return null;
    let essayEarned = 0;
    let filledCount = 0;
    for (const item of data.items) {
      const raw = drafts[item.question_id]?.score ?? '';
      if (raw.trim() === '') continue;
      const num = Number(raw);
      if (Number.isFinite(num) && num >= 0) {
        filledCount += 1;
        essayEarned += Math.min(num, item.score_weight);
      }
    }
    const totalEarned = data.mc_earned_weight + essayEarned;
    const score =
      data.total_weight > 0 ? Math.round((totalEarned / data.total_weight) * 10000) / 100 : 0;
    return {
      score,
      filledCount,
      passed: score >= data.kkm_score,
    };
  }, [data, drafts]);

  if (!sessionId) return null;

  const updateDraft = (questionId: string, patch: Partial<DraftGrade>) => {
    setDrafts((prev) => ({
      ...prev,
      [questionId]: {
        score: prev[questionId]?.score ?? '',
        feedback: prev[questionId]?.feedback ?? '',
        ...patch,
      },
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || !sessionId) return;
    setError(null);

    const grades: { question_id: string; essay_score: number; essay_feedback: string }[] = [];
    for (const item of data.items) {
      const draft = drafts[item.question_id];
      const rawScore = (draft?.score ?? '').trim();
      if (rawScore === '') {
        setError(`Skor untuk Soal No. ${item.question_number} wajib diisi (minimal 0).`);
        return;
      }
      const numericScore = Number(rawScore);
      if (!Number.isFinite(numericScore) || numericScore < 0) {
        setError(`Skor untuk Soal No. ${item.question_number} tidak valid.`);
        return;
      }
      if (numericScore > item.score_weight) {
        setError(
          `Skor untuk Soal No. ${item.question_number} (${numericScore}) melebihi bobot maksimal (${item.score_weight}).`
        );
        return;
      }
      grades.push({
        question_id: item.question_id,
        essay_score: Math.round(numericScore * 100) / 100,
        essay_feedback: (draft?.feedback ?? '').trim(),
      });
    }

    setSaving(true);
    try {
      await gradeSessionEssays(sessionId, grades);
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan nilai koreksi essay.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="essay-grading-modal-title"
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ClipboardCheck className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <h2
                id="essay-grading-modal-title"
                className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-50 truncate"
              >
                Koreksi Jawaban Essay / Uraian
              </h2>
            </div>
            {data && (
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                {data.participant.full_name} ({data.participant.exam_number}) ·{' '}
                {data.participant.class_name} · {data.exam.subject_name}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela koreksi essay"
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center py-16 gap-3 text-sm text-slate-500 dark:text-slate-400">
            <Loader2 className="w-6 h-6 animate-spin text-indigo-600 dark:text-indigo-400" />
            <span>Memuat jawaban essay peserta...</span>
          </div>
        ) : error && !data ? (
          <div className="p-6">
            <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 p-4 flex items-start gap-3 text-sm text-rose-800 dark:text-rose-200">
              <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          </div>
        ) : data ? (
          <form onSubmit={handleSave} className="flex-1 flex flex-col min-h-0">
            {/* Live Score Projection Bar */}
            <div className="px-6 py-3 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs shrink-0">
              <div className="flex flex-wrap items-center gap-4 text-slate-600 dark:text-slate-400">
                <span>
                  Bobot PG Benar:{' '}
                  <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {data.mc_earned_weight}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  Total Bobot Ujian:{' '}
                  <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {data.total_weight}
                  </strong>
                </span>
                <span>·</span>
                <span>
                  KKM:{' '}
                  <strong className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {data.kkm_score}
                  </strong>
                </span>
              </div>

              {projectedSummary && (
                <div className="flex items-center gap-3">
                  <span className="text-slate-500 dark:text-slate-400">
                    Estimasi Nilai Akhir:
                  </span>
                  <span className="text-base font-bold font-mono tabular-nums text-indigo-700 dark:text-indigo-400">
                    {projectedSummary.score.toFixed(2)}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      projectedSummary.passed
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : 'text-rose-700 dark:text-rose-400'
                    }`}
                  >
                    {projectedSummary.passed ? (
                      <Award className="w-3.5 h-3.5" />
                    ) : (
                      <XCircle className="w-3.5 h-3.5" />
                    )}
                    {projectedSummary.passed ? 'Lulus' : 'Belum Lulus'}
                  </span>
                </div>
              )}
            </div>

            {/* Essay Items List */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {error && (
                <div className="rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 px-4 py-3 flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {data.items.length === 0 ? (
                <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                  Tidak ada soal bertipe essay pada ujian ini.
                </div>
              ) : (
                data.items.map((item) => {
                  const draft = drafts[item.question_id] || { score: '', feedback: '' };
                  const halfWeight = Math.round((item.score_weight / 2) * 100) / 100;
                  const hasAnswer = item.answer_text.trim().length > 0;
                  return (
                    <div
                      key={item.question_id}
                      className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <div className="px-4 py-3 bg-slate-50/90 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-slate-900 dark:text-slate-50">
                            Soal No. {item.question_number}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="font-mono tabular-nums text-indigo-700 dark:text-indigo-400 font-semibold">
                            Bobot Maks: {item.score_weight}
                          </span>
                        </div>
                        {item.graded_at && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Sudah pernah dikoreksi
                          </span>
                        )}
                      </div>

                      <div className="p-4 space-y-4">
                        {/* Question Text */}
                        <div className="space-y-2">
                          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            Pertanyaan
                          </p>
                          <div className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                            <MathRenderer text={item.question_text} />
                          </div>
                          {item.image_url && (
                            <img
                              src={item.image_url}
                              alt={`Gambar soal nomor ${item.question_number}`}
                              referrerPolicy="no-referrer"
                              className="max-h-44 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1.5 object-contain"
                            />
                          )}
                        </div>

                        {/* Rubric / Reference Answer */}
                        {item.essay_reference_answer && (
                          <div className="rounded-lg bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800/70 px-3.5 py-2.5 space-y-1">
                            <p className="text-[11px] font-semibold text-teal-800 dark:text-teal-300">
                              Rubrik / Acuan Jawaban Guru
                            </p>
                            <div className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                              <MathRenderer text={item.essay_reference_answer} />
                            </div>
                          </div>
                        )}

                        {/* Student Answer (Strictly plain text rendering — prevents XSS) */}
                        <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 px-3.5 py-3 space-y-1">
                          <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                            Jawaban Siswa
                          </p>
                          {hasAnswer ? (
                            <div className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap break-words">
                              {item.answer_text}
                            </div>
                          ) : (
                            <p className="text-xs italic text-slate-400 dark:text-slate-500">
                              Peserta tidak mengisi jawaban pada soal ini.
                            </p>
                          )}
                        </div>

                        {/* Grading Controls */}
                        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-1">
                          <div className="md:col-span-5 space-y-1.5">
                            <label
                              htmlFor={`essay-score-${item.question_id}`}
                              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                            >
                              Skor Diberikan (0 – {item.score_weight})
                            </label>
                            <div className="flex items-center gap-2">
                              <input
                                id={`essay-score-${item.question_id}`}
                                type="number"
                                min={0}
                                max={item.score_weight}
                                step="0.5"
                                required
                                value={draft.score}
                                onChange={(e) =>
                                  updateDraft(item.question_id, { score: e.target.value })
                                }
                                placeholder={`0 - ${item.score_weight}`}
                                className="w-28 h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                              />
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => updateDraft(item.question_id, { score: '0' })}
                                  className="px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                                >
                                  0
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft(item.question_id, { score: String(halfWeight) })
                                  }
                                  className="px-2 py-1.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 text-[11px] font-mono font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                                >
                                  50%
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    updateDraft(item.question_id, {
                                      score: String(item.score_weight),
                                    })
                                  }
                                  className="px-2 py-1.5 rounded-md border border-indigo-200 dark:border-indigo-500/40 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 text-[11px] font-mono font-semibold text-indigo-700 dark:text-indigo-300 cursor-pointer"
                                >
                                  Maks ({item.score_weight})
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="md:col-span-7 space-y-1.5">
                            <label
                              htmlFor={`essay-feedback-${item.question_id}`}
                              className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
                            >
                              Catatan Koreksi (Opsional)
                            </label>
                            <input
                              id={`essay-feedback-${item.question_id}`}
                              type="text"
                              maxLength={2000}
                              value={draft.feedback}
                              onChange={(e) =>
                                updateDraft(item.question_id, { feedback: e.target.value })
                              }
                              placeholder="Misal: Langkah penyelesaian sudah tepat, kesimpulan kurang lengkap..."
                              className="w-full h-9 px-3 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {projectedSummary?.filledCount ?? 0} dari {data.items.length} soal essay telah diberi
                skor
              </span>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={saving}
                  onClick={onClose}
                  className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving || data.items.length === 0}
                  className="h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>{saving ? 'Menyimpan...' : 'Simpan Nilai Essay'}</span>
                </button>
              </div>
            </div>
          </form>
        ) : null}
      </div>
    </div>
  );
};

import React from 'react';
import { filterQuestionIndices, isAnswerEntryFilled } from '../../utils/cbt-logic';
import type { QuestionFilterMode, StudentAnswerMap, StudentQuestion } from '../../types/cbt';

interface QuestionNavigatorProps {
  questions: StudentQuestion[];
  answers: StudentAnswerMap;
  activeIndex: number;
  filter: QuestionFilterMode;
  onFilterChange: (filter: QuestionFilterMode) => void;
  onSelectQuestion: (index: number) => void;
}

const FILTERS: { id: QuestionFilterMode; label: string }[] = [
  { id: 'all', label: 'Semua' },
  { id: 'answered', label: 'Sudah Dijawab' },
  { id: 'unanswered', label: 'Belum Dijawab' },
  { id: 'doubtful', label: 'Ragu-ragu' },
];

export const QuestionNavigator: React.FC<QuestionNavigatorProps> = ({
  questions,
  answers,
  activeIndex,
  filter,
  onFilterChange,
  onSelectQuestion,
}) => {
  const questionIds = questions.map((q) => q.id);
  const visibleIndices = filterQuestionIndices(questionIds, answers, filter);

  const answeredCount = questions.filter((q) => isAnswerEntryFilled(answers[q.id])).length;
  const doubtfulCount = questions.filter((q) => Boolean(answers[q.id]?.is_doubtful)).length;
  const unansweredCount = questions.length - answeredCount;

  return (
    <aside
      aria-label="Navigasi Nomor Soal"
      className="w-full lg:w-80 lg:sticky lg:top-20 shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col gap-4"
    >
      <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">Navigasi Soal</h2>
        <span className="text-xs font-mono tabular-nums font-medium text-slate-600 dark:text-slate-400">
          {answeredCount}/{questions.length} Terisi
        </span>
      </div>

      {/* Filter buttons */}
      <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Filter status soal">
        {FILTERS.map((f) => {
          const isSelected = filter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => onFilterChange(f.id)}
              className={`px-2.5 py-2 text-xs font-medium rounded-lg border text-left transition-colors whitespace-nowrap truncate cursor-pointer ${
                isSelected
                  ? 'bg-indigo-600 border-indigo-600 text-white'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {f.label}
            </button>
          );
        })}
      </div>

      {/* Number Grid */}
      {visibleIndices.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-lg">
          Tidak ada soal pada kategori filter ini.
        </div>
      ) : (
        <div className="grid grid-cols-5 gap-2" data-testid="question-grid">
          {visibleIndices.map((idx) => {
            const q = questions[idx];
            const entry = answers[q.id];
            const isEssay = q.question_type === 'essay';
            const isActive = idx === activeIndex;
            const isDoubtful = Boolean(entry?.is_doubtful);
            const isAnswered = isAnswerEntryFilled(entry);

            let styleClass =
              'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-600';
            let statusLabel = 'Belum dijawab';

            if (isActive) {
              styleClass =
                'bg-indigo-600 border-indigo-500 text-white ring-2 ring-indigo-500/25';
              statusLabel = 'Sedang aktif';
            } else if (isDoubtful) {
              styleClass =
                'bg-amber-50 dark:bg-amber-500/20 border-amber-400 dark:border-amber-500/60 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-500/30';
              statusLabel = 'Ragu-ragu';
            } else if (isAnswered) {
              styleClass =
                'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-500/50 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-500/25';
              statusLabel = isEssay ? 'Dijawab (Essay)' : `Dijawab ${entry?.selected_option}`;
            }

            return (
              <button
                key={q.id}
                type="button"
                onClick={() => onSelectQuestion(idx)}
                aria-label={`Soal nomor ${idx + 1} (${statusLabel})`}
                aria-current={isActive ? 'step' : undefined}
                className={`h-11 rounded-lg border font-mono tabular-nums text-sm font-semibold flex flex-col items-center justify-center transition-colors relative cursor-pointer ${styleClass}`}
              >
                <span>{idx + 1}</span>
                {entry?.selected_option ? (
                  <span className="text-[10px] leading-none opacity-85">
                    {entry.selected_option}
                  </span>
                ) : isEssay && isAnswered ? (
                  <span className="text-[9px] leading-none opacity-85">Teks</span>
                ) : isEssay ? (
                  <span className="text-[9px] leading-none opacity-60">Esai</span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}

      {/* Explicit Color + Text Legend */}
      <div className="border-t border-slate-200 dark:border-slate-800 pt-3 grid grid-cols-2 gap-y-2 gap-x-3 text-xs text-slate-600 dark:text-slate-400">
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded bg-indigo-600 border border-indigo-500 shrink-0" />
          <span>Aktif</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded bg-emerald-100 dark:bg-emerald-500/25 border border-emerald-400 dark:border-emerald-500/60 shrink-0" />
          <span className="tabular-nums">Dijawab ({answeredCount})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded bg-amber-100 dark:bg-amber-500/25 border border-amber-400 dark:border-amber-500/60 shrink-0" />
          <span className="tabular-nums">Ragu ({doubtfulCount})</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 shrink-0" />
          <span className="tabular-nums">Kosong ({unansweredCount})</span>
        </div>
      </div>
    </aside>
  );
};

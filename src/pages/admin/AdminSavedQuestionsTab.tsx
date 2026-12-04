import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Eye,
  EyeOff,
  FileDown,
  FileSpreadsheet,
  FolderArchive,
  Image as ImageIcon,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { deleteQuestion, fetchQuestionsBySubject } from '../../lib/api';
import type { AdminOverviewData } from '../../lib/api';
import { exportQuestionsToExcel, exportQuestionsToPDF } from '../../lib/export-utils';
import { MathRenderer } from '../../components/cbt/MathRenderer';
import { containsArabic } from '../../utils/text';
import type { OptionKey, Question, Subject, SubjectQuestionStats } from '../../types/cbt';

interface AdminSavedQuestionsTabProps {
  data: AdminOverviewData;
  subjects: Subject[];
  onRefresh: () => Promise<void>;
  onOpenQuestionBank: (subjectId: number) => void;
}

type SavedFilterStatus = '' | 'ready' | 'empty';

const OPTIONS: OptionKey[] = ['A', 'B', 'C', 'D'];

const EMPTY_STATS: SubjectQuestionStats = {
  question_count: 0,
  essay_question_count: 0,
  total_weight: 0,
  image_question_count: 0,
  answer_distribution: { A: 0, B: 0, C: 0, D: 0 },
};

function splitClasses(className: string): string[] {
  return (className || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

export const AdminSavedQuestionsTab: React.FC<AdminSavedQuestionsTabProps> = ({
  data,
  subjects,
  onRefresh,
  onOpenQuestionBank,
}) => {
  const statsMap = data.subject_question_stats || {};

  const [searchTerm, setSearchTerm] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<SavedFilterStatus>('');
  const [includeAnswerKeyInRowPdf, setIncludeAnswerKeyInRowPdf] = useState(false);

  const [questionsCache, setQuestionsCache] = useState<Record<number, Question[]>>({});
  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  // Detail modal state
  const [detailSubject, setDetailSubject] = useState<Subject | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailSearch, setDetailSearch] = useState('');
  const [detailKeyFilter, setDetailKeyFilter] = useState<'' | OptionKey | 'ESSAY'>('');
  const [showAnswerKeys, setShowAnswerKeys] = useState(true);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const getSubjectStats = (subject: Subject): SubjectQuestionStats => {
    const direct = statsMap[String(subject.id)];
    if (direct) return direct;
    const linkedExam = data.exams.find((ex) => Number(ex.mata_pelajaran_id) === subject.id);
    if (linkedExam && typeof linkedExam.question_count === 'number') {
      return { ...EMPTY_STATS, question_count: linkedExam.question_count };
    }
    return EMPTY_STATS;
  };

  const getLinkedExamInfo = (subjectId: number) => {
    const linked = data.exams.filter((ex) => Number(ex.mata_pelajaran_id) === subjectId);
    const activeCount = linked.filter((ex) => ex.is_active).length;
    return { total: linked.length, active: activeCount };
  };

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of subjects) {
      for (const cls of splitClasses(s.class_name)) {
        set.add(cls);
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'id'));
  }, [subjects]);

  const summary = useMemo(() => {
    let totalQuestions = 0;
    let readySubjects = 0;
    let emptySubjects = 0;
    let imageQuestions = 0;
    let essayQuestions = 0;
    for (const subject of subjects) {
      const stat = getSubjectStats(subject);
      totalQuestions += stat.question_count;
      imageQuestions += stat.image_question_count;
      essayQuestions += stat.essay_question_count || 0;
      if (stat.question_count > 0) readySubjects += 1;
      else emptySubjects += 1;
    }
    return {
      totalSubjects: subjects.length,
      readySubjects,
      emptySubjects,
      totalQuestions,
      imageQuestions,
      essayQuestions,
    };
  }, [subjects, statsMap, data.exams]);

  const filteredSubjects = useMemo(() => {
    const q = searchTerm.trim().toLocaleLowerCase('id');
    return subjects.filter((subject) => {
      const stat = getSubjectStats(subject);
      const searchable = `${subject.subject_name} ${subject.code} ${subject.teacher_name} ${subject.class_name}`
        .toLocaleLowerCase('id');
      const matchesSearch = !q || searchable.includes(q);
      const matchesClass = !classFilter || splitClasses(subject.class_name).includes(classFilter);
      const matchesStatus =
        !statusFilter ||
        (statusFilter === 'ready' && stat.question_count > 0) ||
        (statusFilter === 'empty' && stat.question_count === 0);
      return matchesSearch && matchesClass && matchesStatus;
    });
  }, [subjects, searchTerm, classFilter, statusFilter, statsMap, data.exams]);

  const hasFilters = Boolean(searchTerm || classFilter || statusFilter);

  const ensureSubjectQuestions = async (
    subject: Subject,
    forceReload = false
  ): Promise<Question[]> => {
    if (!forceReload && questionsCache[subject.id]) {
      return questionsCache[subject.id];
    }
    const list = await fetchQuestionsBySubject(subject.id);
    const ordered = [...list].sort((a, b) => a.question_number - b.question_number);
    setQuestionsCache((prev) => ({ ...prev, [subject.id]: ordered }));
    return ordered;
  };

  const handleManualRefresh = async () => {
    setRefreshing(true);
    setFeedback(null);
    try {
      await onRefresh();
      setQuestionsCache({});
      if (detailSubject) {
        await ensureSubjectQuestions(detailSubject, true);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleOpenDetail = async (subject: Subject) => {
    setDetailSubject(subject);
    setDetailSearch('');
    setDetailKeyFilter('');
    setConfirmDeleteId(null);
    setDetailLoading(true);
    setFeedback(null);
    try {
      await ensureSubjectQuestions(subject, true);
    } catch (err) {
      setFeedback({ type: 'error', message: (err as Error).message || 'Gagal memuat detail soal.' });
    } finally {
      setDetailLoading(false);
    }
  };

  const handleExportPdf = async (subject: Subject, includeAnswerKey: boolean) => {
    const key = `pdf:${subject.id}:${includeAnswerKey ? 'key' : 'plain'}`;
    setRowBusyKey(key);
    setFeedback(null);
    try {
      const list = await ensureSubjectQuestions(subject);
      if (list.length === 0) {
        setFeedback({
          type: 'error',
          message: `Belum ada soal tersimpan pada mata pelajaran "${subject.subject_name}".`,
        });
        return;
      }
      await exportQuestionsToPDF(list, subject, data.institution, { includeAnswerKey });
      setFeedback({
        type: 'success',
        message: `PDF ${includeAnswerKey ? 'naskah + kunci jawaban' : 'naskah soal'} "${subject.subject_name}" (${list.length} soal) berhasil diunduh.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Gagal mencetak PDF soal.',
      });
    } finally {
      setRowBusyKey(null);
    }
  };

  const handleExportExcel = async (subject: Subject) => {
    const key = `excel:${subject.id}`;
    setRowBusyKey(key);
    setFeedback(null);
    try {
      const list = await ensureSubjectQuestions(subject);
      if (list.length === 0) {
        setFeedback({
          type: 'error',
          message: `Belum ada soal tersimpan pada mata pelajaran "${subject.subject_name}".`,
        });
        return;
      }
      exportQuestionsToExcel(list, subject, data.institution);
      setFeedback({
        type: 'success',
        message: `File Excel "${subject.subject_name}" (${list.length} soal) berhasil diekspor.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: (err as Error).message || 'Gagal mengekspor Excel soal.',
      });
    } finally {
      setRowBusyKey(null);
    }
  };

  const handleDeleteDetailQuestion = async (questionId: string) => {
    if (!detailSubject) return;
    setDeletingId(questionId);
    setConfirmDeleteId(null);
    try {
      await deleteQuestion(questionId);
      await ensureSubjectQuestions(detailSubject, true);
      await onRefresh();
      setFeedback({ type: 'success', message: 'Butir soal berhasil dihapus.' });
    } catch (err) {
      setFeedback({ type: 'error', message: (err as Error).message || 'Gagal menghapus soal.' });
    } finally {
      setDeletingId(null);
    }
  };

  const detailQuestions = detailSubject ? questionsCache[detailSubject.id] || [] : [];
  const filteredDetailQuestions = useMemo(() => {
    const q = detailSearch.trim().toLocaleLowerCase('id');
    return detailQuestions.filter((item) => {
      const isEssay = item.question_type === 'essay';
      const matchesKey =
        !detailKeyFilter ||
        (detailKeyFilter === 'ESSAY'
          ? isEssay
          : !isEssay && item.correct_answer === detailKeyFilter);
      const matchesSearch =
        !q ||
        String(item.question_number).includes(q) ||
        (item.question_text || '').toLocaleLowerCase('id').includes(q) ||
        (item.essay_reference_answer || '').toLocaleLowerCase('id').includes(q) ||
        (item.option_a || '').toLocaleLowerCase('id').includes(q) ||
        (item.option_b || '').toLocaleLowerCase('id').includes(q) ||
        (item.option_c || '').toLocaleLowerCase('id').includes(q) ||
        (item.option_d || '').toLocaleLowerCase('id').includes(q);
      return matchesKey && matchesSearch;
    });
  }, [detailQuestions, detailSearch, detailKeyFilter]);

  const detailDistribution = useMemo(() => {
    const dist: Record<OptionKey, number> = { A: 0, B: 0, C: 0, D: 0 };
    let totalWeight = 0;
    let imageCount = 0;
    let essayCount = 0;
    for (const q of detailQuestions) {
      totalWeight += Number(q.score_weight || 1);
      if (
        q.image_url ||
        q.option_a_image ||
        q.option_b_image ||
        q.option_c_image ||
        q.option_d_image
      ) {
        imageCount += 1;
      }
      if (q.question_type === 'essay') {
        essayCount += 1;
      } else if (q.correct_answer && q.correct_answer in dist) {
        dist[q.correct_answer] += 1;
      }
    }
    return {
      dist,
      essayCount,
      totalWeight: Math.round(totalWeight * 100) / 100,
      imageCount,
    };
  }, [detailQuestions]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Data Soal Tersimpan
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Ringkasan bank soal per mata pelajaran, pratinjau butir soal, sebaran kunci jawaban, cetak PDF, dan ekspor Excel.
          </p>
        </div>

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

      {/* Interactive KPI Filter Tiles */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setStatusFilter('')}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            statusFilter === ''
              ? 'bg-indigo-50/70 dark:bg-indigo-500/10 border-indigo-400 dark:border-indigo-500/50 ring-1 ring-indigo-500/20'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <BookOpen className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
            Total Mata Pelajaran
          </span>
          <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1.5 block">
            {summary.totalSubjects}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'ready' ? '' : 'ready'))}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            statusFilter === 'ready'
              ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-400 dark:border-emerald-500/50 ring-1 ring-emerald-500/20'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            Mapel Sudah Ada Soal
          </span>
          <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1.5 block">
            {summary.readySubjects}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1">
              / {summary.totalSubjects}
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'empty' ? '' : 'empty'))}
          className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
            statusFilter === 'empty'
              ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-400 dark:border-amber-500/50 ring-1 ring-amber-500/20'
              : summary.emptySubjects > 0
                ? 'bg-amber-50/40 dark:bg-amber-500/5 border-amber-300/80 dark:border-amber-500/30 hover:bg-amber-50/70 dark:hover:bg-amber-500/10'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
          }`}
        >
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <FolderArchive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            Mapel Belum Ada Soal
          </span>
          <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1.5 block">
            {summary.emptySubjects}
          </span>
        </button>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
            Total Butir Soal
          </span>
          <span className="text-2xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-50 mt-1.5 block">
            {summary.totalQuestions}
          </span>
          <span className="text-[11px] text-slate-500 dark:text-slate-400 block mt-0.5 tabular-nums">
            {summary.imageQuestions} bergambar
            {summary.essayQuestions > 0 ? ` · ${summary.essayQuestions} essay` : ''}
          </span>
        </div>
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs font-medium ${
            feedback.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
              : 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
          }`}
        >
          {feedback.message}
        </div>
      )}

      {/* Main Table Card */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
              Daftar Mata Pelajaran &amp; Bank Soal
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Klik Detail Soal untuk meninjau butir soal &amp; sebaran kunci, atau cetak langsung ke PDF/Excel.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeAnswerKeyInRowPdf}
              onChange={(e) => setIncludeAnswerKeyInRowPdf(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600 accent-indigo-600"
            />
            <span>Sertakan Kunci Jawaban saat Cetak PDF</span>
          </label>
        </div>

        {/* Search & Filter Controls */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-[minmax(240px,1.5fr)_minmax(160px,0.8fr)_minmax(170px,0.85fr)_auto] gap-3 items-center">
          <label className="relative block">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Cari mata pelajaran, kode MP, atau guru..."
              aria-label="Cari mata pelajaran"
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </label>

          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            aria-label="Filter kelas"
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">Semua Kelas</option>
            {classOptions.map((cls) => (
              <option key={cls} value={cls}>
                {cls}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as SavedFilterStatus)}
            aria-label="Filter status ketersediaan soal"
            className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">Semua Status</option>
            <option value="ready">Sudah Ada Soal</option>
            <option value="empty">Belum Ada Soal</option>
          </select>

          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchTerm('');
                setClassFilter('');
                setStatusFilter('');
              }}
              className="h-10 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
            >
              Bersihkan Filter
            </button>
          )}
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50/80 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4 font-medium w-12">No</th>
                <th className="py-3 px-4 font-medium">Kode MP</th>
                <th className="py-3 px-4 font-medium">Mata Pelajaran &amp; Guru</th>
                <th className="py-3 px-4 font-medium">Kelas</th>
                <th className="py-3 px-4 font-medium">Jumlah Soal</th>
                <th className="py-3 px-4 font-medium">Jadwal Terkait</th>
                <th className="py-3 px-4 font-medium text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredSubjects.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                    {subjects.length === 0
                      ? 'Belum ada mata pelajaran terdaftar. Tambahkan terlebih dahulu di menu Mata Pelajaran.'
                      : 'Tidak ada mata pelajaran yang cocok dengan pencarian atau filter.'}
                  </td>
                </tr>
              ) : (
                filteredSubjects.map((subject, idx) => {
                  const stat = getSubjectStats(subject);
                  const linked = getLinkedExamInfo(subject.id);
                  const hasQuestions = stat.question_count > 0;
                  const pdfKey = `pdf:${subject.id}:${includeAnswerKeyInRowPdf ? 'key' : 'plain'}`;
                  const excelKey = `excel:${subject.id}`;
                  const isPdfBusy = rowBusyKey === pdfKey;
                  const isExcelBusy = rowBusyKey === excelKey;

                  return (
                    <tr
                      key={subject.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors align-middle"
                    >
                      <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                        {idx + 1}
                      </td>
                      <td className="py-3.5 px-4 font-mono font-semibold text-xs text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                        {subject.code}
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {subject.subject_name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Guru: {subject.teacher_name || '-'} · KKM {subject.kkm_score}
                        </p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {subject.class_name || 'Semua Kelas'}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold tabular-nums text-base text-slate-900 dark:text-slate-50">
                            {stat.question_count}
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              hasQuestions
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }`}
                          >
                            {hasQuestions ? 'Tersedia' : 'Kosong'}
                          </span>
                        </div>
                        {hasQuestions && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
                            {(stat.essay_question_count || 0) > 0
                              ? `${stat.question_count - (stat.essay_question_count || 0)} PG · ${stat.essay_question_count} Essay · `
                              : ''}
                            Bobot {stat.total_weight}
                            {stat.image_question_count > 0
                              ? ` · ${stat.image_question_count} bergambar`
                              : ''}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        {linked.total === 0 ? (
                          <span className="text-slate-400 dark:text-slate-500">Belum dijadwalkan</span>
                        ) : (
                          <span className="text-slate-800 dark:text-slate-200 font-medium">
                            {linked.total} jadwal{' '}
                            {linked.active > 0 && (
                              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                ({linked.active} aktif)
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleOpenDetail(subject)}
                            className="px-2.5 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-500/15 dark:hover:bg-indigo-500/25 border border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-300 text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Detail Soal</span>
                          </button>

                          <button
                            type="button"
                            disabled={!hasQuestions || isPdfBusy}
                            onClick={() =>
                              void handleExportPdf(subject, includeAnswerKeyInRowPdf)
                            }
                            title={
                              includeAnswerKeyInRowPdf
                                ? 'Cetak PDF naskah soal beserta kunci jawaban'
                                : 'Cetak PDF naskah soal'
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 dark:bg-slate-900 dark:hover:bg-rose-500/15 disabled:opacity-40 border border-slate-200 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-500/40 text-rose-700 dark:text-rose-300 text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                            <span>{isPdfBusy ? 'Mencetak...' : 'PDF'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={!hasQuestions || isExcelBusy}
                            onClick={() => void handleExportExcel(subject)}
                            title="Export seluruh butir soal mata pelajaran ini ke file Excel (.xlsx)"
                            className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-emerald-50 dark:bg-slate-900 dark:hover:bg-emerald-500/15 disabled:opacity-40 border border-slate-200 dark:border-slate-700 hover:border-emerald-300 dark:hover:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            <span>{isExcelBusy ? 'Mengekspor...' : 'Excel'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onOpenQuestionBank(subject.id)}
                            title="Buka dan edit soal di menu Bank Soal"
                            className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Kelola</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detail Soal Modal Overlay */}
      {detailSubject && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Detail Soal ${detailSubject.subject_name}`}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-start justify-between gap-4 bg-slate-50/70 dark:bg-slate-950/60">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-bold text-indigo-600 dark:text-indigo-400">
                    {detailSubject.code}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700">·</span>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-slate-50">
                    {detailSubject.subject_name}
                  </h2>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Guru: <strong className="text-slate-800 dark:text-slate-200">{detailSubject.teacher_name || '-'}</strong> · Kelas:{' '}
                  <strong className="text-slate-800 dark:text-slate-200">{detailSubject.class_name || 'Semua Kelas'}</strong> · KKM:{' '}
                  <strong className="text-slate-800 dark:text-slate-200">{detailSubject.kkm_score}</strong> · Total:{' '}
                  <strong className="text-slate-800 dark:text-slate-200 font-mono tabular-nums">{detailQuestions.length} Soal</strong> (Bobot{' '}
                  {detailDistribution.totalWeight}
                  {detailDistribution.essayCount > 0 ? `, ${detailDistribution.essayCount} essay` : ''}
                  , {detailDistribution.imageCount} bergambar)
                </p>
              </div>

              <button
                type="button"
                onClick={() => setDetailSubject(null)}
                aria-label="Tutup detail soal"
                className="p-2 rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Answer Key Distribution + Action Bar */}
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 space-y-3 bg-white dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-600 dark:text-slate-400">Sebaran Kunci:</span>
                  {OPTIONS.map((opt) => {
                    const count = detailDistribution.dist[opt];
                    const pct =
                      detailQuestions.length > 0
                        ? Math.round((count / detailQuestions.length) * 100)
                        : 0;
                    const active = detailKeyFilter === opt;
                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setDetailKeyFilter((prev) => (prev === opt ? '' : opt))}
                        className={`px-2.5 py-1 rounded-lg border font-mono tabular-nums text-xs cursor-pointer transition-colors ${
                          active
                            ? 'bg-indigo-600 border-indigo-600 text-white font-semibold'
                            : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {opt}: {count} ({pct}%)
                      </button>
                    );
                  })}
                  {detailDistribution.essayCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDetailKeyFilter((prev) => (prev === 'ESSAY' ? '' : 'ESSAY'))
                      }
                      className={`px-2.5 py-1 rounded-lg border font-mono tabular-nums text-xs cursor-pointer transition-colors ${
                        detailKeyFilter === 'ESSAY'
                          ? 'bg-indigo-600 border-indigo-600 text-white font-semibold'
                          : 'bg-indigo-50/70 dark:bg-indigo-500/10 border-indigo-200 dark:border-indigo-500/30 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-500/20'
                      }`}
                    >
                      Essay: {detailDistribution.essayCount}
                    </button>
                  )}
                </div>

                {/* Quick Export & Edit Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAnswerKeys((prev) => !prev)}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    {showAnswerKeys ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    <span>{showAnswerKeys ? 'Sembunyikan Kunci' : 'Tampilkan Kunci'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={detailQuestions.length === 0 || rowBusyKey !== null}
                    onClick={() => void handleExportPdf(detailSubject, false)}
                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-rose-50 dark:bg-slate-900 dark:hover:bg-rose-500/15 disabled:opacity-45 border border-slate-200 dark:border-slate-700 text-rose-700 dark:text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>PDF Naskah</span>
                  </button>

                  <button
                    type="button"
                    disabled={detailQuestions.length === 0 || rowBusyKey !== null}
                    onClick={() => void handleExportPdf(detailSubject, true)}
                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-amber-50 dark:bg-slate-900 dark:hover:bg-amber-500/15 disabled:opacity-45 border border-slate-200 dark:border-slate-700 text-amber-700 dark:text-amber-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>PDF + Kunci</span>
                  </button>

                  <button
                    type="button"
                    disabled={detailQuestions.length === 0 || rowBusyKey !== null}
                    onClick={() => void handleExportExcel(detailSubject)}
                    className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-emerald-50 dark:bg-slate-900 dark:hover:bg-emerald-500/15 disabled:opacity-45 border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Excel</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const sid = detailSubject.id;
                      setDetailSubject(null);
                      onOpenQuestionBank(sid);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Edit di Bank Soal</span>
                  </button>
                </div>
              </div>

              {/* Search within detail questions */}
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={detailSearch}
                    onChange={(e) => setDetailSearch(e.target.value)}
                    placeholder="Cari nomor soal, isi pertanyaan, atau opsi jawaban..."
                    className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 outline-none focus:bg-white dark:focus:bg-slate-900 focus:border-indigo-500"
                  />
                </label>
                {(detailSearch || detailKeyFilter) && (
                  <button
                    type="button"
                    onClick={() => {
                      setDetailSearch('');
                      setDetailKeyFilter('');
                    }}
                    className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap"
                  >
                    Reset Filter ({filteredDetailQuestions.length}/{detailQuestions.length})
                  </button>
                )}
              </div>
            </div>

            {/* Questions List Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-slate-50/70 dark:bg-slate-950/60">
              {detailLoading ? (
                <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
                  Memuat seluruh butir soal...
                </div>
              ) : filteredDetailQuestions.length === 0 ? (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    {detailQuestions.length === 0
                      ? 'Belum ada soal tersimpan untuk mata pelajaran ini.'
                      : 'Tidak ada butir soal yang sesuai dengan filter pencarian.'}
                  </p>
                  {detailQuestions.length === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const sid = detailSubject.id;
                        setDetailSubject(null);
                        onOpenQuestionBank(sid);
                      }}
                      className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      Tambah / Impor Soal di Bank Soal
                    </button>
                  )}
                </div>
              ) : (
                filteredDetailQuestions.map((q) => {
                  const isEssay = q.question_type === 'essay';
                  const isArabicQuestion = containsArabic(q.question_text);
                  const optionRows: { key: OptionKey; text: string; img: string }[] = [
                    { key: 'A', text: q.option_a, img: q.option_a_image },
                    { key: 'B', text: q.option_b, img: q.option_b_image },
                    { key: 'C', text: q.option_c, img: q.option_c_image },
                    { key: 'D', text: q.option_d, img: q.option_d_image },
                  ];

                  return (
                    <article
                      key={q.id}
                      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                          <span className="font-bold text-slate-900 dark:text-slate-50">
                            Soal #{q.question_number}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-slate-500 dark:text-slate-400">
                            Bobot {q.score_weight}
                          </span>
                          {isEssay ? (
                            <>
                              <span className="text-slate-300 dark:text-slate-700">·</span>
                              <span className="font-bold text-indigo-600 dark:text-indigo-400">
                                Essay / Uraian
                              </span>
                            </>
                          ) : (
                            showAnswerKeys &&
                            q.correct_answer && (
                              <>
                                <span className="text-slate-300 dark:text-slate-700">·</span>
                                <span className="font-bold text-emerald-600 dark:text-emerald-400">
                                  Kunci: {q.correct_answer}
                                </span>
                              </>
                            )
                          )}
                        </div>

                        {confirmDeleteId === q.id ? (
                          <div className="inline-flex items-center gap-1.5 text-xs">
                            <span className="text-slate-600 dark:text-slate-400">Hapus soal ini?</span>
                            <button
                              type="button"
                              disabled={deletingId === q.id}
                              onClick={() => void handleDeleteDetailQuestion(q.id)}
                              className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer"
                            >
                              Ya
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={deletingId === q.id}
                            onClick={() => setConfirmDeleteId(q.id)}
                            aria-label={`Hapus soal nomor ${q.question_number}`}
                            className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>

                      {/* Question Text & Image */}
                      <div
                        className={`text-sm text-slate-900 dark:text-slate-100 leading-relaxed ${
                          isArabicQuestion ? 'text-right font-arabic text-base' : ''
                        }`}
                        dir={isArabicQuestion ? 'rtl' : 'ltr'}
                      >
                        {q.question_text ? (
                          <MathRenderer text={q.question_text} />
                        ) : (
                          <span className="italic text-slate-400 dark:text-slate-500">(Soal berupa gambar)</span>
                        )}
                      </div>

                      {q.image_url && (
                        <div className="pt-1">
                          <img
                            src={q.image_url}
                            alt={`Gambar soal ${q.question_number}`}
                            className="max-h-56 rounded-lg border border-slate-200 dark:border-slate-700 object-contain bg-white p-1"
                          />
                        </div>
                      )}

                      {/* Options A-D or Essay Rubric */}
                      {isEssay ? (
                        <div className="rounded-lg border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/50 dark:bg-indigo-500/10 px-3.5 py-2.5 text-xs space-y-1">
                          {showAnswerKeys ? (
                            q.essay_reference_answer ? (
                              <>
                                <span className="block font-semibold text-indigo-700 dark:text-indigo-300">
                                  Rubrik / Acuan Jawaban Guru
                                </span>
                                <div className="text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                                  <MathRenderer text={q.essay_reference_answer} />
                                </div>
                              </>
                            ) : (
                              <span className="text-slate-600 dark:text-slate-400 italic">
                                Soal uraian — koreksi manual oleh guru (tanpa rubrik acuan).
                              </span>
                            )
                          ) : (
                            <span className="text-slate-600 dark:text-slate-400 italic">
                              Soal uraian — peserta mengisi jawaban bebas.
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                          {optionRows.map((opt) => {
                            const isCorrect = showAnswerKeys && q.correct_answer === opt.key;
                            const isArabicOpt = containsArabic(opt.text);
                            return (
                              <div
                                key={opt.key}
                                className={`rounded-lg border px-3 py-2 text-xs flex items-start gap-2.5 ${
                                  isCorrect
                                    ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-400 dark:border-emerald-500/50 text-slate-900 dark:text-slate-100'
                                    : 'bg-slate-50/80 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                                }`}
                              >
                                <span
                                  className={`w-5 h-5 rounded-md font-mono font-bold text-[11px] flex items-center justify-center shrink-0 mt-0.5 ${
                                    isCorrect
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                                  }`}
                                >
                                  {opt.key}
                                </span>
                                <div
                                  className={`flex-1 min-w-0 space-y-1.5 ${
                                    isArabicOpt ? 'text-right font-arabic text-sm' : ''
                                  }`}
                                  dir={isArabicOpt ? 'rtl' : 'ltr'}
                                >
                                  {opt.text && <MathRenderer text={opt.text} />}
                                  {opt.img && (
                                    <img
                                      src={opt.img}
                                      alt={`Gambar opsi ${opt.key}`}
                                      className="max-h-32 rounded border border-slate-200 dark:border-slate-700 object-contain bg-white p-0.5"
                                    />
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

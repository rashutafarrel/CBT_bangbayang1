import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Download,
  Eye,
  FileDown,
  FileSpreadsheet,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  bulkImportQuestions,
  createQuestion,
  deleteQuestion,
  fetchQuestionsBySubject,
  updateQuestion,
  uploadAdminImage,
} from '../../lib/api';
import {
  downloadQuestionTemplate,
  exportQuestionsToExcel,
  exportQuestionsToPDF,
} from '../../lib/export-utils';
import { MathRenderer } from '../../components/cbt/MathRenderer';
import { MATH_SNIPPETS } from '../../utils/katex-utils';
import { parseQuestionImportRows } from '../../utils/cbt-logic';
import { buildQuestionRowsWithImages } from '../../utils/xlsx-images';
import { containsArabic } from '../../utils/text';
import type { ParsedQuestionRow } from '../../utils/cbt-logic';
import type { AdminOverviewData } from '../../lib/api';
import type { OptionKey, Question, QuestionType, Subject } from '../../types/cbt';

interface AdminQuestionsTabProps {
  data: AdminOverviewData;
  subjects: Subject[];
  onRefresh: () => Promise<void>;
  initialSubjectId?: number | null;
}

const OPTIONS: OptionKey[] = ['A', 'B', 'C', 'D'];

function getNextQuestionNumber(list: Question[]): number {
  return list.reduce((max, item) => Math.max(max, item.question_number), 0) + 1;
}

export const AdminQuestionsTab: React.FC<AdminQuestionsTabProps> = ({
  data,
  subjects,
  onRefresh,
  initialSubjectId,
}) => {
  const [selectedSubjectId, setSelectedSubjectId] = useState(
    initialSubjectId ? String(initialSubjectId) : ''
  );
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [questionNumber, setQuestionNumber] = useState(1);
  const [questionType, setQuestionType] = useState<QuestionType>('multiple_choice');
  const [scoreWeight, setScoreWeight] = useState(2);
  const [questionText, setQuestionText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [optAImg, setOptAImg] = useState('');
  const [optBImg, setOptBImg] = useState('');
  const [optCImg, setOptCImg] = useState('');
  const [optDImg, setOptDImg] = useState('');
  const [correctAnswer, setCorrectAnswer] = useState<OptionKey>('A');
  const [essayReferenceAnswer, setEssayReferenceAnswer] = useState('');

  const [previewOpen, setPreviewOpen] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');

  const [importModal, setImportModal] = useState<{
    open: boolean;
    fileName: string;
    valid: ParsedQuestionRow[];
    errors: { rowNumber: number; reason: string }[];
    mode: 'append' | 'replace';
    importing: boolean;
    submitError: string;
  }>({
    open: false,
    fileName: '',
    valid: [],
    errors: [],
    mode: 'append',
    importing: false,
    submitError: '',
  });

  const loadQuestions = async (subjectId: number) => {
    if (!subjectId) return;
    setLoading(true);
    try {
      const list = await fetchQuestionsBySubject(subjectId);
      setQuestions(list);
      if (!editingId) {
        setQuestionNumber(getNextQuestionNumber(list));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialSubjectId) {
      setSelectedSubjectId(String(initialSubjectId));
    }
  }, [initialSubjectId]);

  useEffect(() => {
    if (!selectedSubjectId && subjects.length > 0) setSelectedSubjectId(String(subjects[0].id));
  }, [subjects, selectedSubjectId]);

  useEffect(() => {
    if (selectedSubjectId) void loadQuestions(Number(selectedSubjectId));
  }, [selectedSubjectId]);

  const resetForm = (nextNum: number) => {
    setEditingId(null);
    setQuestionNumber(nextNum);
    setQuestionType('multiple_choice');
    setScoreWeight(2);
    setQuestionText('');
    setImageUrl('');
    setOptA('');
    setOptB('');
    setOptC('');
    setOptD('');
    setOptAImg('');
    setOptBImg('');
    setOptCImg('');
    setOptDImg('');
    setCorrectAnswer('A');
    setEssayReferenceAnswer('');
  };

  const handleImageUpload = async (
    file: File | undefined,
    setter: (url: string) => void,
    label: string
  ) => {
    if (!file) return;
    setFeedback('');
    try {
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Gagal membaca gambar'));
        reader.readAsDataURL(file);
      });
      const url = await uploadAdminImage(label, dataUrl);
      setter(url);
    } catch (err) {
      setFeedback(`Gagal mengunggah gambar: ${(err as Error).message}`);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSubjectId) return;
    setSaving(true);
    setFeedback('');
    const isEssay = questionType === 'essay';
    const payload = {
      mata_pelajaran_id: Number(selectedSubjectId),
      question_number: Number(questionNumber),
      question_type: questionType,
      question_text: questionText.trim(),
      image_url: imageUrl.trim(),
      option_a: isEssay ? '' : optA.trim(),
      option_b: isEssay ? '' : optB.trim(),
      option_c: isEssay ? '' : optC.trim(),
      option_d: isEssay ? '' : optD.trim(),
      option_a_image: isEssay ? '' : optAImg.trim(),
      option_b_image: isEssay ? '' : optBImg.trim(),
      option_c_image: isEssay ? '' : optCImg.trim(),
      option_d_image: isEssay ? '' : optDImg.trim(),
      correct_answer: isEssay ? null : correctAnswer,
      essay_reference_answer: isEssay ? essayReferenceAnswer.trim() : '',
      score_weight: Number(scoreWeight),
    };

    try {
      if (editingId) {
        await updateQuestion(editingId, payload);
        setFeedback('Soal berhasil diperbarui.');
      } else {
        await createQuestion(payload);
        setFeedback('Soal baru berhasil ditambahkan ke bank soal.');
      }
      const list = await fetchQuestionsBySubject(Number(selectedSubjectId));
      setQuestions(list);
      await onRefresh();
      resetForm(getNextQuestionNumber(list));
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (q: Question) => {
    setEditingId(q.id);
    setQuestionNumber(q.question_number);
    setQuestionType(q.question_type === 'essay' ? 'essay' : 'multiple_choice');
    setScoreWeight(q.score_weight);
    setQuestionText(q.question_text);
    setImageUrl(q.image_url);
    setOptA(q.option_a);
    setOptB(q.option_b);
    setOptC(q.option_c);
    setOptD(q.option_d);
    setOptAImg(q.option_a_image);
    setOptBImg(q.option_b_image);
    setOptCImg(q.option_c_image);
    setOptDImg(q.option_d_image);
    setCorrectAnswer(q.correct_answer || 'A');
    setEssayReferenceAnswer(q.essay_reference_answer || '');
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteQuestion(id);
      setConfirmDeleteId(null);
      if (editingId === id) setEditingId(null);
      const list = await fetchQuestionsBySubject(Number(selectedSubjectId));
      setQuestions(list);
      if (!editingId || editingId === id) {
        resetForm(getNextQuestionNumber(list));
      }
      await onRefresh();
      setFeedback('Soal berhasil dihapus.');
    } catch (err) {
      setFeedback((err as Error).message);
    }
  };

  const optionBindings: {
    key: OptionKey;
    val: string;
    setVal: (v: string) => void;
    img: string;
    setImg: (v: string) => void;
  }[] = [
    { key: 'A', val: optA, setVal: setOptA, img: optAImg, setImg: setOptAImg },
    { key: 'B', val: optB, setVal: setOptB, img: optBImg, setImg: setOptBImg },
    { key: 'C', val: optC, setVal: setOptC, img: optCImg, setImg: setOptCImg },
    { key: 'D', val: optD, setVal: setOptD, img: optDImg, setImg: setOptDImg },
  ];

  const selectedMasterSubject = subjects.find((subject) => String(subject.id) === selectedSubjectId);

  const handleExportExcel = () => {
    if (!selectedMasterSubject || questions.length === 0) return;
    exportQuestionsToExcel(questions, selectedMasterSubject, data.institution);
    setFeedback('Bank soal berhasil diekspor ke Excel dengan format yang kompatibel dengan template impor.');
  };

  const handleExportPdf = async () => {
    if (!selectedMasterSubject || questions.length === 0) return;
    setExportingPdf(true);
    setFeedback('');
    try {
      await exportQuestionsToPDF(questions, selectedMasterSubject, data.institution);
      setFeedback('Bank soal berhasil diekspor ke PDF siap cetak.');
    } catch (err) {
      setFeedback(`Gagal mengekspor PDF: ${(err as Error).message}`);
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExcelFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback('');
    if (!selectedSubjectId) {
      setFeedback('Pilih mata pelajaran aktif terlebih dahulu sebelum mengunggah file Excel.');
      e.target.value = '';
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setFeedback('Ukuran file Excel maksimal 15 MB.');
      e.target.value = '';
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const rawRows = await buildQuestionRowsWithImages(buf);
      const { valid, errors } = parseQuestionImportRows(rawRows);
      setImportModal({
        open: true,
        fileName: file.name,
        valid,
        errors,
        mode: 'append',
        importing: false,
        submitError: '',
      });
    } catch (err) {
      setFeedback(`Gagal membaca file Excel: ${(err as Error).message}`);
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmExcelImport = async () => {
    if (!selectedSubjectId || importModal.valid.length === 0) return;
    setImportModal((prev) => ({ ...prev, importing: true, submitError: '' }));
    try {
      const res = await bulkImportQuestions({
        mata_pelajaran_id: Number(selectedSubjectId),
        mode: importModal.mode,
        questions: importModal.valid,
      });
      const list = await fetchQuestionsBySubject(Number(selectedSubjectId));
      setQuestions(list);
      await onRefresh();
      resetForm(getNextQuestionNumber(list));
      setImportModal((prev) => ({ ...prev, open: false, importing: false }));
      setFeedback(
        `Impor Excel berhasil: ${res.added} soal ditambahkan (Total ${res.totalForSubject} soal pada mata pelajaran ini).`
      );
    } catch (err) {
      setImportModal((prev) => ({
        ...prev,
        importing: false,
        submitError: (err as Error).message,
      }));
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Subject Toolbar */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
            Bank Soal &amp; KaTeX
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Susun soal satuan atau unggah massal melalui Excel dengan dukungan rumus KaTeX (
            <code className="font-mono text-indigo-600 dark:text-indigo-400">$...$</code> /{' '}
            <code className="font-mono text-indigo-600 dark:text-indigo-400">$$...$$</code>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={downloadQuestionTemplate}
            className="h-9 px-3 rounded-xl bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Template Excel</span>
          </button>

          <button
            type="button"
            onClick={handleExportExcel}
            disabled={!selectedMasterSubject || questions.length === 0}
            className="h-9 px-3 rounded-xl bg-white hover:bg-emerald-50 dark:bg-slate-900 dark:hover:bg-emerald-500/15 disabled:opacity-40 border border-slate-200 dark:border-slate-700 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Export Excel</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportPdf()}
            disabled={!selectedMasterSubject || questions.length === 0 || exportingPdf}
            className="h-9 px-3 rounded-xl bg-white hover:bg-indigo-50 dark:bg-slate-900 dark:hover:bg-indigo-500/15 disabled:opacity-40 border border-slate-200 dark:border-slate-700 text-indigo-700 dark:text-indigo-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>{exportingPdf ? 'Membuat PDF...' : 'Export PDF'}</span>
          </button>

          <label className="h-9 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap">
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span>Upload Excel</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => void handleExcelFileChange(e)}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      {/* Subject Context Selector Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-0">
          <label
            htmlFor="bank-subject-select"
            className="text-xs font-semibold text-slate-600 dark:text-slate-400 whitespace-nowrap"
          >
            Mata Pelajaran Aktif
          </label>
          <select
            id="bank-subject-select"
            aria-label="Pilih Mata Pelajaran dari master data"
            value={selectedSubjectId}
            onChange={(e) => {
              setSelectedSubjectId(e.target.value);
              resetForm(1);
            }}
            className="h-10 min-w-64 flex-1 max-w-md px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          >
            <option value="">Pilih mata pelajaran</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.subject_name} ({subject.code})
              </option>
            ))}
          </select>
        </div>

        {selectedMasterSubject && (
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>
              Kelas: <strong className="text-slate-900 dark:text-slate-100">{selectedMasterSubject.class_name || 'Semua Kelas'}</strong>
            </span>
            <span className="text-slate-300 dark:text-slate-700">·</span>
            <span className="font-mono tabular-nums">
              {loading ? 'Memuat...' : `${questions.length} butir soal`}
            </span>
          </div>
        )}
      </div>

      {/* Editor + Live Preview Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSave}
          className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3.5">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              {editingId ? `Edit Soal No. ${questionNumber}` : 'Tambah Soal Baru'}
            </h2>
            <div className="flex items-center gap-2">
              {editingId && (
                <button
                  type="button"
                  onClick={() => resetForm(getNextQuestionNumber(questions))}
                  className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  Batal Edit
                </button>
              )}
              <button
                type="button"
                onClick={() => setPreviewOpen((p) => !p)}
                className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-200 flex items-center gap-1 cursor-pointer xl:hidden"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Pratinjau</span>
              </button>
            </div>
          </div>

          {/* Tipe Soal Selector */}
          <div>
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Tipe Soal
            </span>
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setQuestionType('multiple_choice')}
                className={`h-9 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  questionType === 'multiple_choice'
                    ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-xs border border-slate-200 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Pilihan Ganda (A–D)
              </button>
              <button
                type="button"
                onClick={() => setQuestionType('essay')}
                className={`h-9 px-3 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  questionType === 'essay'
                    ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-300 shadow-xs border border-slate-200 dark:border-slate-700'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Essay / Uraian
              </button>
            </div>
          </div>

          <div className={`grid gap-4 ${questionType === 'essay' ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3'}`}>
            <div>
              <label htmlFor="q-num" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Nomor Urut
              </label>
              <input
                id="q-num"
                type="number"
                min={1}
                required
                value={questionNumber}
                onChange={(e) => setQuestionNumber(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <div>
              <label htmlFor="q-weight" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                {questionType === 'essay' ? 'Bobot Maksimal Essay' : 'Bobot Soal'}
              </label>
              <input
                id="q-weight"
                type="number"
                step="0.5"
                min={0.5}
                required
                value={scoreWeight}
                onChange={(e) => setScoreWeight(Number(e.target.value))}
                className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            {questionType === 'multiple_choice' && (
              <div>
                <label htmlFor="q-key" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Kunci Jawaban
                </label>
                <select
                  id="q-key"
                  value={correctAnswer}
                  onChange={(e) => setCorrectAnswer(e.target.value as OptionKey)}
                  className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
                >
                  {OPTIONS.map((k) => (
                    <option key={k} value={k}>
                      Opsi {k}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* KaTeX Snippets */}
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="q-text" className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Teks Wacana &amp; Pertanyaan (KaTeX)
              </label>
              <div className="flex flex-wrap gap-1">
                {MATH_SNIPPETS.map((s) => (
                  <button
                    key={s.label}
                    type="button"
                    onClick={() => setQuestionText((prev) => `${prev}${prev ? ' ' : ''}${s.latex}`)}
                    className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                  >
                    + {s.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              id="q-text"
              rows={4}
              required={!imageUrl}
              placeholder="Tulis pertanyaan di sini"
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              className={`w-full px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 ${containsArabic(questionText) ? 'font-arabic' : ''}`}
            />
          </div>

          {/* Stimulus Image Upload */}
          <div>
            <span className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Gambar Stimulus Soal (Opsional)
            </span>
            <div className="flex items-center gap-2.5">
              <label className="h-10 px-3 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0">
                <Upload className="w-3.5 h-3.5" />
                <span>Unggah Stimulus</span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleImageUpload(e.target.files?.[0], setImageUrl, 'stimulus')}
                  className="sr-only"
                />
              </label>
              <input
                type="text"
                aria-label="URL Gambar Stimulus"
                placeholder="Atau tempel URL gambar..."
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                className="flex-1 h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
              />
              {imageUrl && (
                <button
                  type="button"
                  onClick={() => setImageUrl('')}
                  aria-label="Hapus gambar stimulus"
                  className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Options A-D or Essay Rubric */}
          {questionType === 'essay' ? (
            <div className="space-y-1.5 pt-1">
              <label
                htmlFor="q-essay-rubric"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Rubrik / Kunci Jawaban Acuan (Opsional — hanya tampil untuk guru saat koreksi)
              </label>
              <textarea
                id="q-essay-rubric"
                rows={4}
                placeholder="Tulis poin-poin penilaian atau kunci jawaban acuan essay (mendukung rumus KaTeX $...$)..."
                value={essayReferenceAnswer}
                onChange={(e) => setEssayReferenceAnswer(e.target.value)}
                className={`w-full px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 ${containsArabic(essayReferenceAnswer) ? 'font-arabic' : ''}`}
              />
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Jawaban siswa pada soal essay akan dikoreksi secara manual oleh guru/proktor pada tab Nilai &amp; Analitik dengan skor antara 0 hingga {scoreWeight}.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Pilihan Jawaban A – D (Mendukung KaTeX &amp; Gambar Opsi)
              </span>
              {optionBindings.map((ob) => {
                const isKey = correctAnswer === ob.key;
                return (
                  <div key={ob.key} className="flex flex-col sm:flex-row gap-2 items-start sm:items-center">
                    <span
                      className={`w-7 h-7 rounded-lg border font-mono text-xs font-bold flex items-center justify-center shrink-0 ${
                        isKey
                          ? 'bg-emerald-600 border-emerald-600 text-white'
                          : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {ob.key}
                    </span>
                    <input
                      type="text"
                      required={!ob.img}
                      aria-label={`Teks opsi ${ob.key}`}
                      placeholder={`Isi opsi ${ob.key} atau unggah gambar`}
                      value={ob.val}
                      onChange={(e) => ob.setVal(e.target.value)}
                      className={`flex-1 w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 ${containsArabic(ob.val) ? 'font-arabic' : ''}`}
                    />
                    <label className="h-10 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center cursor-pointer shrink-0">
                      {ob.img ? 'Ganti Gbr' : '+ Gambar'}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) =>
                          void handleImageUpload(e.target.files?.[0], ob.setImg, `opsi-${ob.key}`)
                        }
                        className="sr-only"
                      />
                    </label>
                    {ob.img && (
                      <button
                        type="button"
                        onClick={() => ob.setImg('')}
                        aria-label={`Hapus gambar opsi ${ob.key}`}
                        className="p-2 rounded-lg text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/15 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {feedback && (
            <div
              className={`px-3.5 py-2.5 rounded-lg border text-xs font-medium ${
                feedback.startsWith('Gagal') ||
                feedback.startsWith('Ukuran') ||
                feedback.startsWith('Pilih')
                  ? 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-700 dark:text-rose-300'
                  : 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
              }`}
            >
              {feedback}
            </div>
          )}

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="h-10 px-5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : editingId ? 'Perbarui Soal' : 'Simpan ke Bank Soal'}</span>
            </button>
          </div>
        </form>

        {/* Live Question Card Preview */}
        {previewOpen && (
          <div className="xl:col-span-5 xl:sticky xl:top-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3.5">
              <span className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Pratinjau Kartu Soal
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {questionType === 'essay' ? (
                  <>
                    No. {questionNumber} ·{' '}
                    <strong className="text-indigo-600 dark:text-indigo-400">Essay / Uraian</strong> · Bobot {scoreWeight}
                  </>
                ) : (
                  <>
                    No. {questionNumber} · Kunci{' '}
                    <strong className="text-emerald-600 dark:text-emerald-400">{correctAnswer}</strong>
                  </>
                )}
              </span>
            </div>

            <div className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed min-h-16">
              {questionText ? (
                <MathRenderer text={questionText} />
              ) : (
                <span className="text-slate-400 dark:text-slate-500 italic">
                  Pratinjau teks soal dan rumus KaTeX akan muncul di sini...
                </span>
              )}
            </div>

            {imageUrl && (
              <img
                src={imageUrl}
                alt="Pratinjau stimulus"
                referrerPolicy="no-referrer"
                className="max-h-48 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-1 object-contain"
              />
            )}

            {questionType === 'essay' ? (
              <div className="space-y-3 pt-1">
                <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 p-3.5 text-xs text-slate-500 dark:text-slate-400">
                  Peserta akan mengetikkan jawaban uraian pada kolom teks bebas saat ujian berlangsung.
                </div>
                {essayReferenceAnswer.trim() && (
                  <div className="rounded-lg border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-500/10 p-3 space-y-1">
                    <span className="block text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                      Rubrik / Acuan Penilaian Guru
                    </span>
                    <div className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                      <MathRenderer text={essayReferenceAnswer} />
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2 pt-1">
                {optionBindings.map((ob) => {
                  const isCorrect = correctAnswer === ob.key;
                  return (
                    <div
                      key={ob.key}
                      className={`p-3 rounded-lg border text-xs flex items-start gap-2.5 ${
                        isCorrect
                          ? 'bg-emerald-50/80 dark:bg-emerald-500/10 border-emerald-400 dark:border-emerald-500/50 text-slate-900 dark:text-slate-100'
                          : 'bg-slate-50/70 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      <span
                        className={`font-mono font-bold shrink-0 ${
                          isCorrect
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {ob.key}.
                      </span>
                      <div className="flex-1 space-y-1.5 min-w-0">
                        {ob.val ? (
                          <MathRenderer text={ob.val} />
                        ) : (
                          <span className="text-slate-400 dark:text-slate-500">-</span>
                        )}
                        {ob.img && (
                          <img
                            src={ob.img}
                            alt={`Pratinjau opsi ${ob.key}`}
                            referrerPolicy="no-referrer"
                            className="max-h-24 rounded bg-white border border-slate-200 dark:border-slate-700 p-0.5"
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Existing Questions Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Daftar Soal Tersimpan
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {loading ? 'Memuat...' : `${questions.length} Soal`}
          </span>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {questions.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Belum ada soal untuk mata pelajaran ini.
            </div>
          ) : (
            questions.map((q) => {
              const isEssay = q.question_type === 'essay';
              return (
              <div
                key={q.id}
                className="p-4 lg:p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors"
              >
                <div className="space-y-2.5 flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                    <span className="font-bold text-slate-900 dark:text-slate-50">
                      No. {q.question_number}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    {isEssay ? (
                      <span className="font-semibold text-indigo-600 dark:text-indigo-400">
                        Essay / Uraian
                      </span>
                    ) : (
                      <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                        Kunci: {q.correct_answer}
                      </span>
                    )}
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <span className="text-slate-500 dark:text-slate-400">Bobot {q.score_weight}</span>
                  </div>
                  {q.question_text && (
                    <div className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                      <MathRenderer text={q.question_text} />
                    </div>
                  )}
                  {q.image_url && (
                    <img
                      src={q.image_url}
                      alt={`Stimulus soal ${q.question_number}`}
                      referrerPolicy="no-referrer"
                      className="max-h-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white p-0.5 object-contain"
                    />
                  )}
                  {isEssay && q.essay_reference_answer && (
                    <div className="px-3 py-2 rounded-lg bg-indigo-50/60 dark:bg-indigo-500/10 border border-indigo-200/80 dark:border-indigo-500/30 text-xs text-slate-700 dark:text-slate-300">
                      <span className="font-semibold text-indigo-700 dark:text-indigo-300 mr-1.5">
                        Rubrik:
                      </span>
                      <MathRenderer text={q.essay_reference_answer} />
                    </div>
                  )}
                  {!isEssay && (q.option_a_image ||
                    q.option_b_image ||
                    q.option_c_image ||
                    q.option_d_image) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {(
                        [
                          { k: 'A', img: q.option_a_image, text: q.option_a },
                          { k: 'B', img: q.option_b_image, text: q.option_b },
                          { k: 'C', img: q.option_c_image, text: q.option_c },
                          { k: 'D', img: q.option_d_image, text: q.option_d },
                        ] as const
                      )
                        .filter((o) => Boolean(o.img))
                        .map((o) => (
                          <div
                            key={o.k}
                            className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-700 dark:text-slate-300"
                          >
                            <span className="font-mono font-bold">{o.k}.</span>
                            <img
                              src={o.img}
                              alt={`Gambar opsi ${o.k} soal ${q.question_number}`}
                              referrerPolicy="no-referrer"
                              className="h-8 w-auto max-w-16 rounded bg-white border border-slate-200 dark:border-slate-700 object-contain"
                            />
                          </div>
                        ))}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {confirmDeleteId === q.id ? (
                    <div className="inline-flex items-center gap-1.5">
                      <span className="text-xs text-slate-600 dark:text-slate-400">Hapus?</span>
                      <button
                        type="button"
                        onClick={() => void handleDelete(q.id)}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                      >
                        Ya
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                      >
                        Batal
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => startEdit(q)}
                        aria-label={`Edit soal nomor ${q.question_number}`}
                        className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(q.id)}
                        aria-label={`Hapus soal nomor ${q.question_number}`}
                        className="p-2 rounded-lg bg-slate-100 hover:bg-rose-50 dark:bg-slate-800 dark:hover:bg-rose-500/15 border border-slate-200 dark:border-slate-700 hover:border-rose-300 dark:hover:border-rose-500/40 text-slate-600 dark:text-slate-300 hover:text-rose-600 dark:hover:text-rose-400 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              );
            })
          )}
        </div>
      </div>

      {/* Excel Bulk Question Preview & Import Modal */}
      {importModal.open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-soal-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="max-w-4xl w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col max-h-[90vh] overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-between gap-4">
              <div>
                <h2 id="import-soal-title" className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Pratinjau Impor Soal Excel
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  File: <span className="font-mono text-slate-900 dark:text-slate-200">{importModal.fileName}</span> ·{' '}
                  {importModal.valid.length} soal valid
                  {importModal.errors.length > 0 && ` · ${importModal.errors.length} baris dilewati`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setImportModal((prev) => ({ ...prev, open: false }))}
                aria-label="Tutup pratinjau impor Excel"
                className="p-1.5 rounded-lg text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              {/* Mode selector */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="import-mode"
                      checked={importModal.mode === 'append'}
                      onChange={() => setImportModal((prev) => ({ ...prev, mode: 'append' }))}
                      className="accent-indigo-600"
                    />
                    <span>Tambahkan ke bank soal yang ada</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="import-mode"
                      checked={importModal.mode === 'replace'}
                      onChange={() => setImportModal((prev) => ({ ...prev, mode: 'replace' }))}
                      className="accent-indigo-600"
                    />
                    <span>Ganti semua soal mata pelajaran ini</span>
                  </label>
                </div>
              </div>

              {/* Row-level validation warnings */}
              {importModal.errors.length > 0 && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 space-y-1 text-xs text-amber-900 dark:text-amber-300">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>Beberapa baris dilewati karena tidak valid:</span>
                  </div>
                  <ul className="list-disc pl-5 space-y-0.5">
                    {importModal.errors.slice(0, 5).map((err, i) => (
                      <li key={i}>
                        Baris {err.rowNumber}: {err.reason}
                      </li>
                    ))}
                    {importModal.errors.length > 5 && (
                      <li>...dan {importModal.errors.length - 5} baris lainnya.</li>
                    )}
                  </ul>
                </div>
              )}

              {/* Valid Questions Preview Table */}
              {importModal.valid.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
                  Tidak ada soal valid yang dapat diimpor. Silakan unduh dan ikuti format pada Template Soal Excel.
                </div>
              ) : (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2.5 px-3 font-medium w-14">No.</th>
                        <th className="py-2.5 px-3 font-medium">Pertanyaan (Pratinjau KaTeX)</th>
                        <th className="py-2.5 px-3 font-medium w-24 text-center">Tipe / Kunci</th>
                        <th className="py-2.5 px-3 font-medium w-20 text-right">Bobot</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {importModal.valid.map((q, idx) => {
                        const isEssay = q.question_type === 'essay';
                        const previewOpts = [
                          { k: 'A', text: q.option_a, img: q.option_a_image },
                          { k: 'B', text: q.option_b, img: q.option_b_image },
                          { k: 'C', text: q.option_c, img: q.option_c_image },
                          { k: 'D', text: q.option_d, img: q.option_d_image },
                        ];
                        return (
                          <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                            <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-slate-100 font-semibold align-top">
                              {q.question_number}
                            </td>
                            <td className="py-3 px-3 text-slate-800 dark:text-slate-200 space-y-2">
                              {q.question_text && (
                                <div>
                                  <MathRenderer text={q.question_text} />
                                </div>
                              )}
                              {q.image_url && (
                                <img
                                  src={q.image_url}
                                  alt={`Stimulus impor nomor ${q.question_number}`}
                                  referrerPolicy="no-referrer"
                                  className="max-h-20 rounded border border-slate-200 dark:border-slate-700 bg-white p-0.5 object-contain"
                                />
                              )}
                              {isEssay ? (
                                <div className="px-2.5 py-1.5 rounded-lg border border-indigo-200 dark:border-indigo-500/30 bg-indigo-50/60 dark:bg-indigo-500/10 text-[11px] text-slate-700 dark:text-slate-300">
                                  {q.essay_reference_answer ? (
                                    <>
                                      <span className="font-semibold text-indigo-700 dark:text-indigo-300 mr-1">
                                        Rubrik:
                                      </span>
                                      <MathRenderer text={q.essay_reference_answer} />
                                    </>
                                  ) : (
                                    <span className="italic text-slate-500 dark:text-slate-400">
                                      Soal uraian (koreksi manual oleh guru).
                                    </span>
                                  )}
                                </div>
                              ) : (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                                  {previewOpts.map((opt) => (
                                    <div
                                      key={opt.k}
                                      className={`px-2 py-1.5 rounded-lg border text-[11px] flex items-center gap-2 ${
                                        q.correct_answer === opt.k
                                          ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-400 dark:border-emerald-500/50 text-slate-900 dark:text-slate-100'
                                          : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                                      }`}
                                    >
                                      <span className="font-mono font-bold shrink-0">{opt.k}.</span>
                                      <div className="flex-1 min-w-0 flex items-center gap-2">
                                        {opt.img && (
                                          <img
                                            src={opt.img}
                                            alt={`Gambar opsi ${opt.k}`}
                                            referrerPolicy="no-referrer"
                                            className="h-9 w-auto max-w-16 rounded bg-white border border-slate-200 dark:border-slate-700 object-contain shrink-0"
                                          />
                                        )}
                                        {opt.text && (
                                          <span className="truncate">
                                            <MathRenderer text={opt.text} />
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center font-mono font-bold align-top">
                              {isEssay ? (
                                <span className="text-indigo-600 dark:text-indigo-400">Essay</span>
                              ) : (
                                <span className="text-emerald-600 dark:text-emerald-400">
                                  {q.correct_answer}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 align-top">
                              {q.score_weight}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {importModal.submitError && (
                <p className="text-xs font-medium text-rose-600 dark:text-rose-400">
                  {importModal.submitError}
                </p>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex items-center justify-end gap-3">
              <button
                type="button"
                disabled={importModal.importing}
                onClick={() => setImportModal((prev) => ({ ...prev, open: false }))}
                className="px-4 py-2 rounded-xl bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={importModal.importing || importModal.valid.length === 0}
                onClick={() => void handleConfirmExcelImport()}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-xs font-semibold text-white cursor-pointer"
              >
                {importModal.importing
                  ? 'Mengimpor...'
                  : `Impor ${importModal.valid.length} Soal`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

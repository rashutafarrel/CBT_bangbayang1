import React, { useMemo, useState } from 'react';
import { Calendar, Clock, Eye, EyeOff, Pencil, Plus, Save, Shuffle, Trash2, X } from 'lucide-react';
import { createExam, deleteExam, updateExam } from '../../lib/api';
import type { AdminOverviewData } from '../../lib/api';
import type { Exam, ExamSessionNumber, Subject } from '../../types/cbt';
import {
  evaluateExamScheduleWindow,
  filterExamsBySession,
  formatExamSessionLabel,
  formatExamWindowRange,
  normalizeExamSessionNumber,
  normalizeTimeHHMM,
  sortExamsBySession,
} from '../../utils/cbt-logic';
import { repairMojibake } from '../../utils/text';

interface AdminExamsTabProps {
  data: AdminOverviewData;
  subjects: Subject[];
  onRefresh: () => Promise<void>;
}

function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const AdminExamsTab: React.FC<AdminExamsTabProps> = ({ data, subjects, onRefresh }) => {
  const { exams } = data;

  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [subjectName, setSubjectName] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');
  const [className, setClassName] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [examDate, setExamDate] = useState(getTodayIsoDate);
  const [openTime, setOpenTime] = useState('');
  const [closeTime, setCloseTime] = useState('');
  const [showScoreToStudent, setShowScoreToStudent] = useState(true);
  const [sessionNumber, setSessionNumber] = useState<ExamSessionNumber>(1);
  const [sessionFilter, setSessionFilter] = useState<ExamSessionNumber | 'all'>('all');
  const [isActive, setIsActive] = useState(true);
  const [randomizeQuestions, setRandomizeQuestions] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string>('');

  const sortedExams = useMemo(() => sortExamsBySession(exams), [exams]);
  const session1Count = useMemo(() => filterExamsBySession(sortedExams, 1).length, [sortedExams]);
  const session2Count = useMemo(() => filterExamsBySession(sortedExams, 2).length, [sortedExams]);
  const visibleExams = useMemo(
    () => filterExamsBySession(sortedExams, sessionFilter),
    [sortedExams, sessionFilter]
  );

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setSubjectName('');
    setSelectedSubjectId('');
    setClassName('');
    setDurationMinutes(60);
    setExamDate(getTodayIsoDate());
    setOpenTime('');
    setCloseTime('');
    setShowScoreToStudent(true);
    setSessionNumber(1);
    setIsActive(true);
    setRandomizeQuestions(false);
  };

  const startEdit = (exam: Exam) => {
    const matchedSubject = exam.mata_pelajaran_id
      ? subjects.find((item) => item.id === Number(exam.mata_pelajaran_id))
      : subjects.find(
          (item) => item.subject_name.trim().toLowerCase() === exam.subject_name.trim().toLowerCase()
        );

    setEditingId(exam.id);
    setTitle(repairMojibake(exam.title));
    setSelectedSubjectId(matchedSubject ? String(matchedSubject.id) : '');
    setSubjectName(matchedSubject?.subject_name || exam.subject_name);
    setClassName(exam.class_name || '');
    setDurationMinutes(exam.duration_minutes);
    setExamDate(exam.exam_date || getTodayIsoDate());
    setOpenTime(normalizeTimeHHMM(exam.open_time));
    setCloseTime(normalizeTimeHHMM(exam.close_time));
    setShowScoreToStudent(exam.show_score_to_student !== false);
    setSessionNumber(normalizeExamSessionNumber(exam.session_number));
    setIsActive(exam.is_active);
    setRandomizeQuestions(exam.randomize_questions);
    setFeedback('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedSubject = subjects.find((item) => String(item.id) === selectedSubjectId);
    const resolvedSubjectName = (resolvedSubject?.subject_name || subjectName).trim();
    if (!title.trim() || !resolvedSubjectName) return;

    const cleanOpen = normalizeTimeHHMM(openTime);
    const cleanClose = normalizeTimeHHMM(closeTime);
    if (cleanOpen && cleanClose && cleanClose <= cleanOpen) {
      setFeedback('Jam tutup ujian harus lebih besar dari jam mulai.');
      return;
    }

    setSaving(true);
    setFeedback('');
    const browserTzOffset = -new Date().getTimezoneOffset();
    const payload = {
      mata_pelajaran_id: selectedSubjectId ? Number(selectedSubjectId) : null,
      title: title.trim(),
      subject_name: resolvedSubjectName,
      class_name: className.trim(),
      duration_minutes: Number(durationMinutes),
      exam_date: examDate,
      open_time: cleanOpen || null,
      close_time: cleanClose || null,
      tz_offset_minutes: browserTzOffset,
      show_score_to_student: showScoreToStudent,
      session_number: sessionNumber,
      is_active: isActive,
      randomize_questions: randomizeQuestions,
    };

    try {
      if (editingId) {
        await updateExam(editingId, payload);
        resetForm();
        await onRefresh();
        setFeedback('Jadwal ujian berhasil diperbarui.');
      } else {
        await createExam(payload);
        resetForm();
        await onRefresh();
        setFeedback('Jadwal ujian baru berhasil dibuat.');
      }
    } catch (err) {
      setFeedback((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const toggleField = async (
    exam: Exam,
    field: 'is_active' | 'randomize_questions' | 'show_score_to_student'
  ) => {
    try {
      const currentShowScore = exam.show_score_to_student !== false;
      await updateExam(exam.id, {
        mata_pelajaran_id: exam.mata_pelajaran_id ?? null,
        title: exam.title,
        subject_name: exam.subject_name,
        class_name: exam.class_name || '',
        duration_minutes: exam.duration_minutes,
        exam_date: exam.exam_date,
        open_time: normalizeTimeHHMM(exam.open_time) || null,
        close_time: normalizeTimeHHMM(exam.close_time) || null,
        tz_offset_minutes: exam.tz_offset_minutes ?? -new Date().getTimezoneOffset(),
        show_score_to_student:
          field === 'show_score_to_student' ? !currentShowScore : currentShowScore,
        session_number: normalizeExamSessionNumber(exam.session_number),
        is_active: field === 'is_active' ? !exam.is_active : exam.is_active,
        randomize_questions:
          field === 'randomize_questions' ? !exam.randomize_questions : exam.randomize_questions,
      });
      await onRefresh();
    } catch (err) {
      setFeedback((err as Error).message);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteExam(id);
      setConfirmDeleteId(null);
      if (editingId === id) resetForm();
      await onRefresh();
      setFeedback('Jadwal ujian berhasil dihapus.');
    } catch (err) {
      setFeedback((err as Error).message);
    }
  };

  const subjectClassOptions = (
    subjects.find((item) => String(item.id) === selectedSubjectId)?.class_name || ''
  )
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  if (className && !subjectClassOptions.includes(className)) {
    subjectClassOptions.unshift(className);
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
          Manajemen Jadwal Ujian
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Atur jadwal mata pelajaran, sesi 1 &amp; 2, durasi, jam buka-tutup, pengacakan soal, dan
          visibilitas nilai.
        </p>
      </div>

      {/* Create / Edit Exam Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            {editingId ? 'Edit Jadwal Ujian' : 'Buat Jadwal Ujian Baru'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Batal Edit</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-4">
            <label
              htmlFor="ex-subject"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Mata Pelajaran
            </label>
            <select
              id="ex-subject"
              required
              value={selectedSubjectId}
              onChange={(e) => {
                const subject = subjects.find((item) => String(item.id) === e.target.value);
                setSelectedSubjectId(e.target.value);
                setSubjectName(subject?.subject_name || '');
                setClassName(subject?.class_name.split(',')[0]?.trim() || '');
              }}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value="">Pilih mata pelajaran</option>
              {subjects.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.subject_name} ({subject.code})
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="ex-class"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Kelas
            </label>
            <select
              id="ex-class"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value="">Semua Kelas</option>
              {subjectClassOptions.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="ex-session"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Sesi Ujian
            </label>
            <select
              id="ex-session"
              value={sessionNumber}
              onChange={(e) => setSessionNumber(normalizeExamSessionNumber(e.target.value))}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value={1}>Sesi 1</option>
              <option value={2}>Sesi 2</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="ex-date"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Tanggal
            </label>
            <input
              id="ex-date"
              type="date"
              required
              value={examDate}
              onChange={(e) => setExamDate(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="md:col-span-6">
            <label
              htmlFor="ex-title"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Judul Ujian
            </label>
            <input
              id="ex-title"
              type="text"
              required
              placeholder="Contoh: Penilaian Tengah Semester Genap 2026/2027"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="ex-open-time"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Jam Mulai (Opsional)
            </label>
            <input
              id="ex-open-time"
              type="time"
              value={openTime}
              onChange={(e) => setOpenTime(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="ex-close-time"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Jam Tutup (Opsional)
            </label>
            <input
              id="ex-close-time"
              type="time"
              value={closeTime}
              onChange={(e) => setCloseTime(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="ex-dur"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Durasi (Menit)
            </label>
            <input
              id="ex-dur"
              type="number"
              min={1}
              max={300}
              required
              value={durationMinutes}
              onChange={(e) => setDurationMinutes(Number(e.target.value))}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Aktif di Halaman Login</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={randomizeQuestions}
                onChange={(e) => setRandomizeQuestions(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Acak Urutan Soal</span>
            </label>

            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={showScoreToStudent}
                onChange={(e) => setShowScoreToStudent(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-indigo-500"
              />
              <span>Tampilkan Nilai ke Siswa</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            {editingId ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>{saving ? 'Menyimpan...' : editingId ? 'Simpan Perubahan' : 'Simpan Jadwal'}</span>
          </button>
        </div>

        {feedback && (
          <p className="text-xs text-slate-600 dark:text-slate-300 pt-1">{feedback}</p>
        )}
      </form>

      {/* Exams List */}
      {exams.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
          Belum ada jadwal ujian. Tambahkan jadwal ujian baru melalui formulir di atas.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setSessionFilter('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  sessionFilter === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-50 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Semua Sesi ({sortedExams.length})
              </button>
              <button
                type="button"
                onClick={() => setSessionFilter(1)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  sessionFilter === 1
                    ? 'bg-white dark:bg-slate-800 text-indigo-700 dark:text-indigo-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Sesi 1 ({session1Count})
              </button>
              <button
                type="button"
                onClick={() => setSessionFilter(2)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  sessionFilter === 2
                    ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Sesi 2 ({session2Count})
              </button>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Kelola jadwal Sesi 1 dan Sesi 2 secara terpisah pada hari ujian yang sama.
            </p>
          </div>

          {visibleExams.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Belum ada jadwal ujian pada {formatExamSessionLabel(sessionFilter)}.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleExams.map((ex) => {
                const examSession = normalizeExamSessionNumber(ex.session_number);
                const windowEval = evaluateExamScheduleWindow(ex);
                const windowRange = formatExamWindowRange(ex.open_time, ex.close_time);
                const showScore = ex.show_score_to_student !== false;
                return (
                  <div
                    key={ex.id}
                    className={`bg-white dark:bg-slate-900 border rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors ${
                      editingId === ex.id
                        ? 'border-indigo-500 ring-2 ring-indigo-500/20'
                        : 'border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span
                            className={`font-semibold ${
                              examSession === 2
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-indigo-700 dark:text-indigo-400'
                            }`}
                          >
                            {formatExamSessionLabel(examSession)}
                          </span>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <span className="text-slate-600 dark:text-slate-400">
                            Kelas {ex.class_name || 'Semua Kelas'}
                          </span>
                          {ex.subject_code && (
                            <>
                              <span className="text-slate-300 dark:text-slate-700">·</span>
                              <span className="font-mono text-slate-500 dark:text-slate-400">
                                {ex.subject_code}
                              </span>
                            </>
                          )}
                          {windowEval.hasWindow && (
                            <>
                              <span className="text-slate-300 dark:text-slate-700">·</span>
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
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50 truncate">
                          {ex.subject_name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {repairMojibake(ex.title)}
                        </p>
                      </div>

                      {confirmDeleteId === ex.id ? (
                        <div className="inline-flex items-center gap-1.5 shrink-0">
                          <span className="text-xs text-slate-500 dark:text-slate-400">Hapus?</span>
                          <button
                            type="button"
                            onClick={() => void handleDelete(ex.id)}
                            className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            Ya
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                          >
                            Batal
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEdit(ex)}
                            aria-label={`Edit ujian ${ex.subject_name}`}
                            className="p-2 rounded-lg text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(ex.id)}
                            aria-label={`Hapus ujian ${ex.subject_name}`}
                            className="p-2 rounded-lg text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        {ex.duration_minutes} Menit
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        {ex.exam_date}
                        {windowRange ? ` · ${windowRange}` : ''}
                      </span>
                      <span>{ex.question_count ?? 0} Soal</span>
                    </div>

                    <div className="border-t border-slate-100 dark:border-slate-800 pt-3.5 flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void toggleField(ex, 'is_active')}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                          ex.is_active
                            ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                            : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {ex.is_active ? 'Aktif' : 'Nonaktif'}
                      </button>

                      <button
                        type="button"
                        onClick={() => void toggleField(ex, 'show_score_to_student')}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                          showScore
                            ? 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                            : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                        }`}
                      >
                        {showScore ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        <span>{showScore ? 'Nilai Tampil' : 'Nilai Disembunyikan'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void toggleField(ex, 'randomize_questions')}
                        className={`px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap ${
                          ex.randomize_questions
                            ? 'bg-indigo-600 border-indigo-600 text-white hover:bg-indigo-700'
                            : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        <Shuffle className="w-3.5 h-3.5" />
                        <span>{ex.randomize_questions ? 'Acak Soal' : 'Urut Nomor'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

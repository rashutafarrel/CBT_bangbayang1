import React, { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  Calendar,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  bulkImportParticipants,
  createParticipant,
  deleteParticipant,
  updateParticipant,
} from '../../lib/api';
import { downloadParticipantTemplate } from '../../lib/export-utils';
import {
  formatBirthInfo,
  normalizeBirthDateToDDMMYYYY,
  parseParticipantImportRows,
} from '../../utils/cbt-logic';
import type { AdminOverviewData } from '../../lib/api';
import type { Participant } from '../../types/cbt';

interface AdminParticipantsTabProps {
  data: AdminOverviewData;
  onRefresh: () => Promise<void>;
}

export const AdminParticipantsTab: React.FC<AdminParticipantsTabProps> = ({
  data,
  onRefresh,
}) => {
  const { participants, sessions, results } = data;
  const [search, setSearch] = useState('');
  const [selectedClass, setSelectedClass] = useState<string>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [examNumber, setExamNumber] = useState('');
  const [fullName, setFullName] = useState('');
  const [className, setClassName] = useState('IX-A');
  const [birthPlace, setBirthPlace] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [editingIsActive, setEditingIsActive] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
    details?: string[];
  } | null>(null);

  const classOptions = useMemo(
    () =>
      Array.from(new Set(participants.map((participant) => participant.class_name).filter(Boolean))).sort(
        (a, b) => a.localeCompare(b, 'id')
      ),
    [participants]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return participants.filter(
      (p) =>
        (selectedClass === 'all' || p.class_name === selectedClass) &&
        (!q ||
          p.exam_number.toLowerCase().includes(q) ||
          p.full_name.toLowerCase().includes(q) ||
          p.class_name.toLowerCase().includes(q) ||
          (p.birth_place || '').toLowerCase().includes(q) ||
          (p.birth_date || '').toLowerCase().includes(q))
    );
  }, [participants, search, selectedClass]);

  const getParticipantStatus = (participantId: string) => {
    const hasFlagged = results.some(
      (r) => r.participant_id === participantId && r.integrity_status === 'Dicurigai Curang'
    );
    if (hasFlagged) {
      return {
        label: 'Dicurigai Curang',
        cls: 'text-rose-700 dark:text-rose-400 font-semibold',
      };
    }
    const completedCount = results.filter((r) => r.participant_id === participantId).length;
    if (completedCount > 0) {
      return {
        label: `Selesai (${completedCount} mapel)`,
        cls: 'text-emerald-700 dark:text-emerald-400 font-medium',
      };
    }
    const activeSession = sessions.some((s) => s.participant_id === participantId && !s.is_completed);
    if (activeSession) {
      return {
        label: 'Sedang Ujian',
        cls: 'text-indigo-700 dark:text-indigo-400 font-medium',
      };
    }
    return {
      label: 'Belum Ujian',
      cls: 'text-slate-500 dark:text-slate-400',
    };
  };

  const resetForm = () => {
    setEditingId(null);
    setExamNumber('');
    setFullName('');
    setClassName('IX-A');
    setBirthPlace('');
    setBirthDate('');
    setEditingIsActive(true);
  };

  const startEdit = (p: Participant) => {
    setFeedback(null);
    setEditingId(p.id);
    setExamNumber(p.exam_number);
    setFullName(p.full_name);
    setClassName(p.class_name);
    setBirthPlace(p.birth_place || '');
    setBirthDate(p.birth_date || '');
    setEditingIsActive(Boolean(p.is_active));
  };

  const handleSaveSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!examNumber.trim() || !fullName.trim()) {
      setFeedback({ type: 'err', text: 'Nomor Peserta dan Nama Lengkap wajib diisi.' });
      return;
    }
    if (!birthPlace.trim()) {
      setFeedback({ type: 'err', text: 'Tempat Lahir wajib diisi.' });
      return;
    }
    const normalizedDate = normalizeBirthDateToDDMMYYYY(birthDate);
    if (!normalizedDate) {
      setFeedback({
        type: 'err',
        text: 'Format Tanggal Lahir tidak valid. Gunakan format dd/mm/yyyy (contoh: 14/05/2011).',
      });
      return;
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const payload = {
        exam_number: examNumber.trim(),
        full_name: fullName.trim(),
        class_name: className.trim() || 'Umum',
        birth_place: birthPlace.trim(),
        birth_date: normalizedDate,
        is_active: editingId ? editingIsActive : true,
      };

      if (editingId) {
        await updateParticipant(editingId, payload);
        resetForm();
        await onRefresh();
        setFeedback({ type: 'ok', text: 'Data peserta berhasil diperbarui.' });
      } else {
        await createParticipant(payload);
        resetForm();
        await onRefresh();
        setFeedback({ type: 'ok', text: 'Peserta baru berhasil ditambahkan.' });
      }
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setSubmitting(false);
    }
  };

  const handleBulkFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFeedback(null);
    if (file.size > 15 * 1024 * 1024) {
      setFeedback({ type: 'err', text: 'Ukuran file maksimal 15 MB.' });
      e.target.value = '';
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const workbook = XLSX.read(buf, { type: 'array' });
      const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, {
        defval: '',
      });
      const { valid, errors, skippedDuplicates } = parseParticipantImportRows(rawRows);
      if (valid.length === 0) {
        setFeedback({
          type: 'err',
          text:
            errors.length > 0
              ? `Semua baris gagal divalidasi (${errors.length} baris bermasalah).`
              : 'Tidak ditemukan baris peserta yang valid. Pastikan kolom "Nomor Peserta", "Nama Peserta", "Tempat Lahir", dan "Tanggal Lahir" (dd/mm/yyyy) tersedia.',
          details: errors.slice(0, 6).map((item) => `Baris ${item.rowNumber}: ${item.reason}`),
        });
        return;
      }

      const res = await bulkImportParticipants(valid);
      await onRefresh();
      const totalDuplicates = res.skipped + skippedDuplicates;
      const summaryText =
        errors.length > 0
          ? `Impor selesai: ${res.added} peserta ditambahkan, ${totalDuplicates} duplikat dilewati, ${errors.length} baris dilewati karena tidak valid.`
          : `Impor selesai: ${res.added} peserta ditambahkan, ${totalDuplicates} duplikat dilewati.`;

      setFeedback({
        type: 'ok',
        text: summaryText,
        details: errors.slice(0, 6).map((item) => `Baris ${item.rowNumber}: ${item.reason}`),
      });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      e.target.value = '';
    }
  };

  const handleDelete = async (id: string, name: string) => {
    setFeedback(null);
    try {
      await deleteParticipant(id);
      setConfirmDeleteId(null);
      if (editingId === id) resetForm();
      await onRefresh();
      setFeedback({ type: 'ok', text: `Peserta "${name}" berhasil dihapus.` });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
            Manajemen Peserta Ujian
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Kelola daftar peserta satuan atau impor massal Excel (.xlsx / .csv) dengan format tanggal
            lahir <code className="font-mono text-xs text-slate-800 dark:text-slate-200">dd/mm/yyyy</code>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={downloadParticipantTemplate}
            className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Unduh Template Excel</span>
          </button>

          <label className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Impor Excel / CSV</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleBulkFile}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      {/* Add / Edit Single Participant Form */}
      <form
        onSubmit={handleSaveSingle}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-2">
            <label
              htmlFor="p-number"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Nomor Peserta
            </label>
            <input
              id="p-number"
              type="text"
              placeholder="2026-001"
              value={examNumber}
              onChange={(e) => setExamNumber(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="p-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Nama Lengkap Peserta
            </label>
            <input
              id="p-name"
              type="text"
              placeholder="Nama lengkap siswa"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="p-class"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Kelas / Rombel
            </label>
            <input
              id="p-class"
              type="text"
              placeholder="IX-A"
              value={className}
              onChange={(e) => setClassName(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="p-birth-place"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Tempat Lahir
            </label>
            <input
              id="p-birth-place"
              type="text"
              placeholder="Kota lahir"
              value={birthPlace}
              onChange={(e) => setBirthPlace(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div className="md:col-span-3">
            <label
              htmlFor="p-birth-date"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Tanggal Lahir (dd/mm/yyyy)
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="p-birth-date"
                type="text"
                inputMode="numeric"
                maxLength={10}
                placeholder="14/05/2011"
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="w-full h-10 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {editingId
              ? 'Mode Edit: Perbarui identitas atau tempat & tanggal lahir peserta terpilih.'
              : 'Pastikan penulisan tanggal lahir sesuai format dd/mm/yyyy (contoh: 14/05/2011).'}
          </p>

          <div className="flex items-center gap-2">
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="py-2 px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Batal</span>
              </button>
            )}
            <button
              type="submit"
              disabled={submitting}
              className="py-2 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {editingId ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
              <span>{editingId ? 'Simpan Perubahan' : 'Tambah Peserta'}</span>
            </button>
          </div>
        </div>
      </form>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-xl border text-xs space-y-1.5 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-900 dark:text-rose-200'
          }`}
        >
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 shrink-0" />
            <span>{feedback.text}</span>
          </div>
          {feedback.details && feedback.details.length > 0 && (
            <ul className="pl-6 list-disc space-y-0.5 text-[11px] opacity-90">
              {feedback.details.map((d, i) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Search & Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Cari peserta berdasarkan nomor, nama, atau tempat lahir"
                placeholder="Cari nomor, nama, kelas, atau kota lahir..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full h-10 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <select
              aria-label="Filter kelas atau rombel"
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value="all">Semua Kelas / Rombel</option>
              {classOptions.map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Menampilkan {filtered.length} dari {participants.length} peserta
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/80 dark:bg-slate-800/40">
                <th className="py-3 px-4">No. Peserta</th>
                <th className="py-3 px-4">Nama Lengkap</th>
                <th className="py-3 px-4">Kelas / Rombel</th>
                <th className="py-3 px-4">Tempat &amp; Tanggal Lahir</th>
                <th className="py-3 px-4">Status Ujian</th>
                <th className="py-3 px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="py-12 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    Tidak ada peserta yang sesuai dengan pencarian.
                  </td>
                </tr>
              ) : (
                filtered.map((p) => {
                  const st = getParticipantStatus(p.id);
                  const isEditingThis = editingId === p.id;
                  return (
                    <tr
                      key={p.id}
                      className={`transition-colors ${
                        isEditingThis
                          ? 'bg-indigo-50/60 dark:bg-indigo-950/30'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {p.exam_number}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {p.full_name}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {p.class_name}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400 font-mono tabular-nums text-xs">
                        {formatBirthInfo(p.birth_place, p.birth_date)}
                      </td>
                      <td className={`py-3 px-4 text-xs whitespace-nowrap ${st.cls}`}>{st.label}</td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {confirmDeleteId === p.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <span className="text-xs text-slate-600 dark:text-slate-400 mr-1">
                              Hapus?
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDelete(p.id, p.full_name)}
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
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startEdit(p)}
                              aria-label={`Edit peserta ${p.full_name}`}
                              className="p-2 rounded-lg text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors cursor-pointer"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(p.id)}
                              aria-label={`Hapus peserta ${p.full_name}`}
                              className="p-2 rounded-lg text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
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

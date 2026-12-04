import React, { useState } from 'react';
import { Pencil, Plus, Save, Trash2, X } from 'lucide-react';
import { createSubject, deleteSubject, updateSubject } from '../../lib/api';
import type { Subject } from '../../types/cbt';

interface AdminSubjectsTabProps {
  subjects: Subject[];
  onRefresh: () => Promise<void>;
}

const emptyForm = { subject_name: '', teacher_name: '', code: '', kkm_score: 75, class_name: '' };

export const AdminSubjectsTab: React.FC<AdminSubjectsTabProps> = ({ subjects, onRefresh }) => {
  const [form, setForm] = useState(emptyForm);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const setField = (field: keyof typeof emptyForm, value: string | number) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const resetForm = () => {
    setForm(emptyForm);
    setEditingId(null);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const payload = { ...form, kkm_score: Number(form.kkm_score) };
      if (editingId) {
        await updateSubject(editingId, payload);
        setFeedback({ type: 'ok', text: 'Mata pelajaran berhasil diperbarui.' });
      } else {
        await createSubject(payload);
        setFeedback({ type: 'ok', text: 'Mata pelajaran berhasil ditambahkan.' });
      }
      resetForm();
      await onRefresh();
    } catch (error) {
      setFeedback({ type: 'err', text: (error as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (subject: Subject) => {
    setEditingId(subject.id);
    setForm({
      subject_name: subject.subject_name,
      teacher_name: subject.teacher_name,
      code: subject.code,
      kkm_score: subject.kkm_score,
      class_name: subject.class_name,
    });
    setFeedback(null);
  };

  const handleDelete = async (subject: Subject) => {
    try {
      await deleteSubject(subject.id);
      setConfirmDeleteId(null);
      if (editingId === subject.id) resetForm();
      await onRefresh();
      setFeedback({ type: 'ok', text: `Mata pelajaran "${subject.subject_name}" berhasil dihapus.` });
    } catch (error) {
      setFeedback({ type: 'err', text: (error as Error).message });
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
          Mata Pelajaran
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Kelola master mata pelajaran, guru pengampu, standar KKM, dan pembagian kelas.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            {editingId ? 'Edit Mata Pelajaran' : 'Tambah Mata Pelajaran'}
          </h2>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Batal</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
          <label className="md:col-span-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            Kode MP
            <input
              required
              value={form.code}
              onChange={(e) => setField('code', e.target.value.toUpperCase())}
              className="mt-1.5 w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              placeholder="MTK-7"
            />
          </label>
          <label className="md:col-span-3 text-xs font-medium text-slate-700 dark:text-slate-300">
            Mata Pelajaran
            <input
              required
              value={form.subject_name}
              onChange={(e) => setField('subject_name', e.target.value)}
              className="mt-1.5 w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              placeholder="Matematika"
            />
          </label>
          <label className="md:col-span-3 text-xs font-medium text-slate-700 dark:text-slate-300">
            Nama Guru
            <input
              required
              value={form.teacher_name}
              onChange={(e) => setField('teacher_name', e.target.value)}
              className="mt-1.5 w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              placeholder="Nama guru pengampu"
            />
          </label>
          <label className="md:col-span-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            KKM
            <input
              required
              type="number"
              min={0}
              max={100}
              step="0.01"
              value={form.kkm_score}
              onChange={(e) => setField('kkm_score', Number(e.target.value))}
              className="mt-1.5 w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </label>
          <label className="md:col-span-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            Kelas
            <input
              value={form.class_name}
              onChange={(e) => setField('class_name', e.target.value)}
              className="mt-1.5 w-full h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              placeholder="VII A, VII B"
            />
          </label>
        </div>

        {feedback && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-xs ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-900 dark:text-rose-200'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            {editingId ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>{saving ? 'Menyimpan...' : editingId ? 'Perbarui Data' : 'Tambah Data'}</span>
          </button>
        </div>
      </form>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Daftar Mata Pelajaran
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {subjects.length} mata pelajaran
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm border-collapse">
            <thead>
              <tr className="bg-slate-50/80 dark:bg-slate-800/40 border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="px-5 py-3">Kode</th>
                <th className="px-5 py-3">Mata Pelajaran</th>
                <th className="px-5 py-3">Nama Guru</th>
                <th className="px-5 py-3 text-right">KKM</th>
                <th className="px-5 py-3">Kelas</th>
                <th className="px-5 py-3 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {subjects.map((subject) => (
                <tr
                  key={subject.id}
                  className={`transition-colors ${
                    editingId === subject.id
                      ? 'bg-indigo-50/60 dark:bg-indigo-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <td className="px-5 py-3.5 font-mono text-xs font-semibold text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                    {subject.code}
                  </td>
                  <td className="px-5 py-3.5 font-semibold text-slate-900 dark:text-slate-100">
                    {subject.subject_name}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300">
                    {subject.teacher_name}
                  </td>
                  <td className="px-5 py-3.5 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                    {subject.kkm_score}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300">
                    {subject.class_name || 'Semua Kelas'}
                  </td>
                  <td className="px-5 py-3.5 text-right whitespace-nowrap">
                    {confirmDeleteId === subject.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <span className="text-xs text-slate-600 dark:text-slate-400 mr-1">
                          Hapus?
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDelete(subject)}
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
                          onClick={() => startEdit(subject)}
                          aria-label={`Edit mata pelajaran ${subject.subject_name}`}
                          className="p-2 rounded-lg text-slate-500 hover:text-indigo-600 dark:text-slate-400 dark:hover:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 transition-colors cursor-pointer"
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(subject.id)}
                          aria-label={`Hapus mata pelajaran ${subject.subject_name}`}
                          className="p-2 rounded-lg text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
              {subjects.length === 0 && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-5 py-12 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    Belum ada mata pelajaran. Tambahkan data pertama melalui formulir di atas.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

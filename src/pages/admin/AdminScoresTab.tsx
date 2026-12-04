import React, { useMemo, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileDown,
  FileSpreadsheet,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  buildScoreExportRows,
  exportScoresToExcel,
  exportScoresToPDF,
} from '../../lib/export-utils';
import { AdminEssayGradingModal } from './AdminEssayGradingModal';
import type { AdminOverviewData } from '../../lib/api';
import type { Subject } from '../../types/cbt';

interface AdminScoresTabProps {
  data: AdminOverviewData;
  subjects: Subject[];
  onRefresh?: () => Promise<void>;
}

export const AdminScoresTab: React.FC<AdminScoresTabProps> = ({ data, subjects, onRefresh }) => {
  const { results, participants, exams, institution, metrics } = data;
  const [selectedSubject, setSelectedSubject] = useState<string>('all');
  const [selectedClass, setSelectedClass] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<
    'all' | 'Lulus' | 'Belum Lulus' | 'pending_essay'
  >('all');
  const [search, setSearch] = useState('');
  const [gradingSessionId, setGradingSessionId] = useState<string | null>(null);

  const allRows = useMemo(
    () => buildScoreExportRows(results, participants, exams, subjects),
    [results, participants, exams, subjects]
  );

  const pendingEssayCount = useMemo(
    () => allRows.filter((row) => row.essay_grading_status === 'pending').length,
    [allRows]
  );

  const hasAnyEssays = useMemo(
    () => allRows.some((row) => row.essay_total > 0),
    [allRows]
  );

  const classOptions = useMemo(
    () =>
      Array.from(
        new Set(allRows.map((row) => row.kelas).filter((className) => className !== '-'))
      ).sort((a, b) => a.localeCompare(b, 'id')),
    [allRows]
  );

  const subjectOptions = useMemo(
    () =>
      Array.from(
        new Set(allRows.map((row) => row.mata_pelajaran).filter((subject) => subject !== '-'))
      ).sort((a, b) => a.localeCompare(b, 'id')),
    [allRows]
  );

  const rows = useMemo(() => {
    const built = allRows.filter((r) => {
      if (selectedClass !== 'all' && r.kelas !== selectedClass) return false;
      if (selectedSubject !== 'all' && r.mata_pelajaran !== selectedSubject) return false;
      if (selectedStatus === 'pending_essay') {
        if (r.essay_grading_status !== 'pending') return false;
      } else if (selectedStatus !== 'all' && r.status_lulus !== selectedStatus) {
        return false;
      }
      return true;
    });
    const q = search.trim().toLowerCase();
    if (!q) return built;
    return built.filter(
      (r) =>
        r.no_peserta.toLowerCase().includes(q) ||
        r.nama_peserta.toLowerCase().includes(q) ||
        r.kelas.toLowerCase().includes(q) ||
        r.mata_pelajaran.toLowerCase().includes(q) ||
        r.status_lulus.toLowerCase().includes(q) ||
        r.status_essay.toLowerCase().includes(q)
    );
  }, [allRows, selectedSubject, selectedClass, selectedStatus, search]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
            Rekapitulasi Nilai &amp; Koreksi Essay
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Matriks hasil ujian siswa per mata pelajaran, koreksi soal uraian/essay, dan status
            ketuntasan KKM.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={rows.length === 0}
            onClick={() => exportScoresToExcel(rows, institution)}
            className="px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:opacity-40 text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Export Excel</span>
          </button>

          <button
            type="button"
            disabled={rows.length === 0}
            onClick={() => exportScoresToPDF(rows, institution)}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-xs font-semibold text-white inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer disabled:cursor-not-allowed"
          >
            <FileDown className="w-4 h-4" />
            <span>Export PDF</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Total Siswa</span>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50 mt-1">
            {metrics.totalParticipants}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Selesai
          </span>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
            {metrics.totalCompleted}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            {hasAnyEssays ? 'Menunggu Koreksi Essay' : 'Belum Ujian'}
          </span>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              hasAnyEssays && pendingEssayCount > 0
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-slate-900 dark:text-slate-50'
            }`}
          >
            {hasAnyEssays ? pendingEssayCount : metrics.notStarted}
          </p>
        </div>
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Rata-rata Nilai
          </span>
          <p className="text-2xl font-bold font-mono tabular-nums text-indigo-700 dark:text-indigo-400 mt-1">
            {metrics.averageScore.toFixed(1)}
          </p>
        </div>
      </div>

      {pendingEssayCount > 0 && (
        <div className="rounded-xl bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs text-amber-900 dark:text-amber-200">
            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              Ada <strong className="font-mono">{pendingEssayCount}</strong> peserta yang jawaban
              essay-nya belum selesai dikoreksi.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              setSelectedStatus((prev) => (prev === 'pending_essay' ? 'all' : 'pending_essay'))
            }
            className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            {selectedStatus === 'pending_essay'
              ? 'Tampilkan Semua Nilai'
              : 'Filter Perlu Koreksi Essay'}
          </button>
        </div>
      )}

      {/* Filters & Score Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                aria-label="Cari peserta pada rekap nilai"
                placeholder="Cari nomor, nama, atau kelas..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full h-10 pl-9 pr-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>

            <select
              aria-label="Filter mata pelajaran"
              value={selectedSubject}
              onChange={(e) => setSelectedSubject(e.target.value)}
              className="h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value="all">Semua Mata Pelajaran</option>
              {subjectOptions.map((subject) => (
                <option key={subject} value={subject}>
                  {subject}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter kelas"
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value="all">Semua Kelas</option>
              {classOptions.map((className) => (
                <option key={className} value={className}>
                  {className}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter status kelulusan"
              value={selectedStatus}
              onChange={(e) =>
                setSelectedStatus(
                  e.target.value as 'all' | 'Lulus' | 'Belum Lulus' | 'pending_essay'
                )
              }
              className="h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            >
              <option value="all">Semua Status</option>
              <option value="Lulus">Lulus</option>
              <option value="Belum Lulus">Belum Lulus</option>
              <option value="pending_essay">Perlu Koreksi Essay</option>
            </select>
          </div>

          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {rows.length} rekap nilai
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-500 dark:text-slate-400 bg-slate-50/80 dark:bg-slate-800/40">
                <th className="py-3 px-4">No. Peserta</th>
                <th className="py-3 px-4">Nama Peserta</th>
                <th className="py-3 px-4">Kelas</th>
                <th className="py-3 px-4">Mata Pelajaran</th>
                <th className="py-3 px-4 text-right">KKM</th>
                <th className="py-3 px-4 text-right">B / S / K</th>
                <th className="py-3 px-4">Essay</th>
                <th className="py-3 px-4 text-right">Nilai</th>
                <th className="py-3 px-4">Kelulusan</th>
                <th className="py-3 px-4">Integritas</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={10}
                    className="py-12 text-center text-sm text-slate-500 dark:text-slate-400"
                  >
                    Belum ada data nilai yang tersedia.
                  </td>
                </tr>
              ) : (
                rows.map((r, i) => {
                  const passed = r.status_lulus === 'Lulus';
                  const flagged = r.integritas === 'Dicurigai Curang';
                  const essayPending = r.essay_grading_status === 'pending';
                  const hasEssay = r.essay_total > 0;
                  return (
                    <tr
                      key={`${r.session_id}-${i}`}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {r.no_peserta}
                      </td>
                      <td className="py-3 px-4 font-medium text-slate-900 dark:text-slate-100">
                        {r.nama_peserta}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {r.kelas}
                      </td>
                      <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                        {r.mata_pelajaran}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-500 dark:text-slate-400">
                        {r.kkm === null ? '-' : r.kkm}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {r.benar} / {r.salah} / {r.kosong}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {!hasEssay ? (
                          <span className="text-slate-400 dark:text-slate-500">-</span>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 font-medium tabular-nums ${
                                essayPending
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-emerald-700 dark:text-emerald-400'
                              }`}
                            >
                              {essayPending ? (
                                <Clock className="w-3.5 h-3.5" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              {r.essay_graded}/{r.essay_total}
                            </span>
                            <button
                              type="button"
                              onClick={() => setGradingSessionId(r.session_id)}
                              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
                                essayPending
                                  ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                  : 'bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              <ClipboardCheck className="w-3 h-3" />
                              <span>{essayPending ? 'Koreksi' : 'Edit'}</span>
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-slate-50">
                        {r.nilai_akhir.toFixed(1)}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold whitespace-nowrap">
                        {essayPending ? (
                          <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
                            <Clock className="w-3.5 h-3.5" />
                            Sementara
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 ${
                              passed
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-rose-700 dark:text-rose-400'
                            }`}
                          >
                            {passed ? (
                              <Award className="w-3.5 h-3.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5" />
                            )}
                            {r.status_lulus}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {flagged ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-rose-700 dark:text-rose-400">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            {r.integritas} ({r.pelanggaran})
                          </span>
                        ) : (
                          <span className="text-slate-600 dark:text-slate-400">
                            {r.integritas} ({r.pelanggaran})
                          </span>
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

      <AdminEssayGradingModal
        sessionId={gradingSessionId}
        onClose={() => setGradingSessionId(null)}
        onSaved={async () => {
          await onRefresh?.();
        }}
      />
    </div>
  );
};


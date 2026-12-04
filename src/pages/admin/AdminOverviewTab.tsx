import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BarChart3,
  BookOpenCheck,
  CalendarClock,
  Check,
  Monitor,
  Save,
  Upload,
} from 'lucide-react';
import { updateInstitutionSettings, uploadAdminImage } from '../../lib/api';
import type { AdminOverviewData } from '../../lib/api';
import type { AdminTabId } from '../AdminDashboardLayout';

interface AdminOverviewTabProps {
  data: AdminOverviewData;
  onRefresh: () => Promise<void>;
  onNavigateTab?: (tab: AdminTabId) => void;
}

export const AdminOverviewTab: React.FC<AdminOverviewTabProps> = ({
  data,
  onRefresh,
  onNavigateTab,
}) => {
  const { metrics, institution, exams } = data;

  const [schoolName, setSchoolName] = useState(institution.school_name);
  const [logoUrl, setLogoUrl] = useState(institution.logo_url);
  const [academicYear, setAcademicYear] = useState(institution.academic_year);
  const [examEventName, setExamEventName] = useState(institution.exam_event_name);
  const [newAdminPin, setNewAdminPin] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setSchoolName(institution.school_name);
    setLogoUrl(institution.logo_url);
    setAcademicYear(institution.academic_year);
    setExamEventName(institution.exam_event_name);
  }, [
    institution.school_name,
    institution.logo_url,
    institution.academic_year,
    institution.exam_event_name,
  ]);

  const activeExamCount = exams.filter((e) => e.is_active).length;

  const handleLogoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    setFeedback(null);
    try {
      const reader = new FileReader();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Gagal membaca file gambar'));
        reader.readAsDataURL(file);
      });
      const url = await uploadAdminImage('logo', dataUrl);
      setLogoUrl(url);
      setFeedback({
        type: 'ok',
        text: 'Logo berhasil diunggah. Klik Simpan Pengaturan untuk menerapkan.',
      });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setUploadingLogo(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      await updateInstitutionSettings({
        school_name: schoolName.trim(),
        logo_url: logoUrl.trim(),
        academic_year: academicYear.trim(),
        exam_event_name: examEventName.trim(),
        new_admin_pin: newAdminPin.trim() || undefined,
      });
      setNewAdminPin('');
      await onRefresh();
      setFeedback({ type: 'ok', text: 'Profil satuan pendidikan berhasil disimpan.' });
    } catch (err) {
      setFeedback({ type: 'err', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  };

  const quickActions: {
    tab: AdminTabId;
    title: string;
    description: string;
    meta: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    {
      tab: 'reset',
      title: 'Monitoring & Token',
      description: 'Pantau peserta aktif dan kelola token Sesi 1 & Sesi 2.',
      meta: `${metrics.inProgress} sedang ujian`,
      icon: Monitor,
    },
    {
      tab: 'ujian',
      title: 'Jadwal Ujian',
      description: 'Atur sesi, durasi, jam buka-tutup, dan visibilitas nilai.',
      meta: `${activeExamCount} jadwal aktif`,
      icon: CalendarClock,
    },
    {
      tab: 'soal',
      title: 'Bank Soal & KaTeX',
      description: 'Susun butir soal, rumus matematika, atau impor dari Excel.',
      meta: `${exams.length} total jadwal`,
      icon: BookOpenCheck,
    },
    {
      tab: 'nilai',
      title: 'Rekap Nilai',
      description: 'Tinjau ketuntasan KKM dan ekspor laporan ke Excel atau PDF.',
      meta: `${metrics.totalCompleted} selesai`,
      icon: BarChart3,
    },
  ];

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
          Dashboard &amp; Profil Lembaga
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Ringkasan pelaksanaan ujian berlangsung serta konfigurasi identitas satuan pendidikan.
        </p>
      </div>

      {/* 4-column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Peserta Terdaftar
          </p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
            {metrics.totalParticipants}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Siswa aktif terdaftar</p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Total Selesai Ujian
          </p>
          <p className="text-3xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
            {metrics.totalCompleted}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {metrics.flaggedCheating > 0 ? (
              <span className="text-rose-600 dark:text-rose-400 font-medium">
                {metrics.flaggedCheating} ditandai pelanggaran
              </span>
            ) : (
              '0 pelanggaran tercatat'
            )}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Belum Ujian</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
            {metrics.notStarted}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono tabular-nums font-medium text-indigo-600 dark:text-indigo-400">
              {metrics.inProgress}
            </span>{' '}
            sedang mengerjakan
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-1.5">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Rata-rata Nilai</p>
          <p className="text-3xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-50">
            {metrics.averageScore.toFixed(1)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Seluruh mata pelajaran</p>
        </div>
      </div>

      {/* Quick Shortcuts Row */}
      {onNavigateTab && (
        <section aria-label="Akses Cepat Proktor" className="space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Akses Cepat</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {quickActions.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.tab}
                  type="button"
                  onClick={() => onNavigateTab(item.tab)}
                  className="group text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-300 dark:hover:border-indigo-700 rounded-xl p-4 transition-colors flex flex-col justify-between gap-3 cursor-pointer"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <Icon className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-indigo-600 dark:group-hover:text-indigo-400 group-hover:translate-x-0.5 transition-all" />
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {item.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                      {item.description}
                    </p>
                  </div>
                  <p className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {item.meta}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Institution Settings Form */}
      <form
        onSubmit={handleSave}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6"
      >
        <div className="border-b border-slate-100 dark:border-slate-800 pb-4 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
              Pengaturan Profil Madrasah / Sekolah
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Identitas ini tampil pada halaman login peserta, kartu ujian, dan dokumen hasil ujian.
            </p>
          </div>
          {logoUrl && (
            <img
              src={logoUrl}
              alt="Logo Lembaga"
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 shrink-0"
            />
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label
              htmlFor="school_name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Nama Sekolah / Madrasah
            </label>
            <input
              id="school_name"
              type="text"
              required
              value={schoolName}
              onChange={(e) => setSchoolName(e.target.value)}
              className="w-full h-10 px-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div>
            <label
              htmlFor="exam_event_name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Nama Kegiatan Ujian
            </label>
            <input
              id="exam_event_name"
              type="text"
              required
              value={examEventName}
              onChange={(e) => setExamEventName(e.target.value)}
              className="w-full h-10 px-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div>
            <label
              htmlFor="academic_year"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Tahun Pelajaran
            </label>
            <input
              id="academic_year"
              type="text"
              required
              value={academicYear}
              onChange={(e) => setAcademicYear(e.target.value)}
              className="w-full h-10 px-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>

          <div>
            <label
              htmlFor="logo_upload"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Logo Institusi
            </label>
            <div className="flex items-center gap-2.5">
              <label
                htmlFor="logo_upload"
                className="h-10 px-3.5 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer inline-flex items-center gap-2 shrink-0 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{uploadingLogo ? 'Mengunggah...' : 'Pilih Gambar'}</span>
              </label>
              <input
                id="logo_upload"
                type="file"
                accept="image/*"
                onChange={handleLogoFile}
                className="sr-only"
              />
              <input
                type="text"
                aria-label="URL Logo Institusi"
                value={logoUrl}
                onChange={(e) => setLogoUrl(e.target.value)}
                placeholder="URL atau path gambar logo"
                className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 font-mono focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="new_admin_pin"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
            >
              Ganti PIN Administrator (Opsional)
            </label>
            <input
              id="new_admin_pin"
              type="password"
              placeholder="Kosongkan jika tidak ingin mengubah PIN"
              value={newAdminPin}
              onChange={(e) => setNewAdminPin(e.target.value)}
              className="w-full h-10 px-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
            />
          </div>
        </div>

        {feedback && (
          <div
            role="status"
            className={`px-4 py-3 rounded-xl border text-xs flex items-center gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/70 text-rose-900 dark:text-rose-200'
            }`}
          >
            {feedback.type === 'ok' ? (
              <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <div className="flex justify-end pt-1">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};

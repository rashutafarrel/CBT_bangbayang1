import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  BookOpenCheck,
  CalendarClock,
  FolderArchive,
  IdCard,
  LayoutDashboard,
  LogOut,
  Menu,
  Monitor,
  RefreshCw,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { clearAdminAuth, fetchAdminOverview, fetchSubjects } from '../lib/api';
import { NightSkyBackdrop } from '../components/NightSkyBackdrop';
import { GlobalFooter } from '../components/GlobalFooter';
import type { AdminOverviewData } from '../lib/api';
import type { Subject } from '../types/cbt';
import { AdminOverviewTab } from './admin/AdminOverviewTab';
import { AdminParticipantsTab } from './admin/AdminParticipantsTab';
import { AdminExamsTab } from './admin/AdminExamsTab';
import { AdminQuestionsTab } from './admin/AdminQuestionsTab';
import { AdminSavedQuestionsTab } from './admin/AdminSavedQuestionsTab';
import { AdminScoresTab } from './admin/AdminScoresTab';
import { AdminResetTab } from './admin/AdminResetTab';
import { AdminSubjectsTab } from './admin/AdminSubjectsTab';
import { AdminExamCardsTab } from './admin/AdminExamCardsTab';

export type AdminTabId =
  | 'dashboard'
  | 'peserta'
  | 'ujian'
  | 'soal'
  | 'data_soal'
  | 'nilai'
  | 'reset'
  | 'mata_pelajaran'
  | 'kartu';

interface AdminDashboardLayoutProps {
  onLogoutToStudent: () => void;
  onUnauthorized: () => void;
}

interface NavGroup {
  title: string;
  items: {
    id: AdminTabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    title: 'Utama',
    items: [{ id: 'dashboard', label: 'Dashboard & Profil', icon: LayoutDashboard }],
  },
  {
    title: 'Master & Bank Soal',
    items: [
      { id: 'mata_pelajaran', label: 'Mata Pelajaran', icon: BookOpen },
      { id: 'peserta', label: 'Manajemen Peserta', icon: Users },
      { id: 'soal', label: 'Bank Soal', icon: BookOpenCheck },
      { id: 'data_soal', label: 'Data Soal Tersimpan', icon: FolderArchive },
    ],
  },
  {
    title: 'Pelaksanaan & Laporan',
    items: [
      { id: 'ujian', label: 'Jadwal Ujian', icon: CalendarClock },
      { id: 'reset', label: 'Monitoring Ujian', icon: Monitor },
      { id: 'nilai', label: 'Rekap Nilai', icon: BarChart3 },
      { id: 'kartu', label: 'Cetak Kartu Ujian', icon: IdCard },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

export const AdminDashboardLayout: React.FC<AdminDashboardLayoutProps> = ({
  onLogoutToStudent,
  onUnauthorized,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTabId>('dashboard');
  const [selectedQuestionSubjectId, setSelectedQuestionSubjectId] = useState<number | null>(null);
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [subjects, setSubjects] = useState<Subject[]>([]);

  const loadOverview = useCallback(async () => {
    setLoadError(null);
    try {
      const [res, subjectList] = await Promise.all([fetchAdminOverview(), fetchSubjects()]);
      setOverview(res);
      setSubjects(subjectList);
    } catch (err) {
      const msg = (err as Error).message || 'Gagal memuat data dashboard proktor.';
      if (msg === 'UNAUTHORIZED') {
        onUnauthorized();
        return;
      }
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, [onUnauthorized]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await loadOverview();
    } finally {
      setRefreshing(false);
    }
  };

  const handleSelectTab = (tab: AdminTabId) => {
    setActiveTab(tab);
    setMobileMenuOpen(false);
    void loadOverview();
  };

  const handleLogout = () => {
    clearAdminAuth();
    onLogoutToStudent();
  };

  const activeLabel = ALL_NAV_ITEMS.find((n) => n.id === activeTab)?.label || 'Dashboard';

  const renderSidebarNav = () => (
    <nav aria-label="Menu Administrator CBT" className="px-3 py-4 space-y-5 flex-1 overflow-y-auto">
      {NAV_GROUPS.map((group) => (
        <div key={group.title} className="space-y-1">
          <p className="px-3 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
            {group.title}
          </p>
          <div className="space-y-0.5">
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  className={`w-full px-3 py-2.5 rounded-xl text-[13px] font-medium flex items-center gap-3 transition-colors whitespace-nowrap cursor-pointer text-left ${
                    active
                      ? 'nightsky-btn-primary'
                      : 'text-slate-700 dark:text-[#CBD8E8] hover:bg-slate-100 dark:hover:bg-[#1E0F75]/60 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-white' : 'text-slate-400 dark:text-[#8FA8CF]'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  return (
    <div className="relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      <NightSkyBackdrop variant="subtle" />

      {/* Desktop Sticky Sidebar (260px) */}
      <aside className="no-print relative z-20 hidden lg:flex w-64 shrink-0 bg-white/92 dark:bg-[#100C38]/92 backdrop-blur-md border-r border-slate-200 dark:border-[#AEC6E5]/15 flex-col sticky top-0 h-screen">
        <div className="px-5 h-16 border-b border-slate-200 dark:border-[#AEC6E5]/15 flex items-center gap-3 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-[#1E0F75]/80 border border-indigo-200 dark:border-[#3785D8]/45 flex items-center justify-center text-indigo-700 dark:text-[#C08CE2] shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <span className="text-sm font-bold text-slate-900 dark:text-slate-50 block truncate">
              {overview?.institution.school_name || 'Panel Proktor'}
            </span>
            <span className="text-xs text-slate-500 dark:text-[#AEC6E5] block truncate">
              {overview?.institution.academic_year || 'Administrator CBT'}
            </span>
          </div>
        </div>

        {renderSidebarNav()}

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 shrink-0 space-y-3">
          <button
            type="button"
            onClick={handleLogout}
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Keluar ke Portal Siswa</span>
          </button>
          <GlobalFooter variant="sidebar" />
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col h-full shadow-2xl">
            <div className="px-4 h-16 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="text-sm font-bold text-slate-900 dark:text-slate-50 block truncate">
                  {overview?.institution.school_name || 'Panel Proktor'}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400 block truncate">
                  Menu Navigasi Proktor
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Tutup menu"
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {renderSidebarNav()}
            <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Keluar ke Portal Siswa</span>
              </button>
              <GlobalFooter variant="sidebar" />
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        <header className="no-print sticky top-0 z-20 h-16 px-4 sm:px-6 lg:px-8 border-b border-slate-200 dark:border-[#AEC6E5]/15 bg-white/88 dark:bg-[#0D0930]/85 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden p-2 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 dark:text-slate-400 hidden sm:inline">
                Panel Proktor
              </span>
              <span className="text-slate-300 dark:text-slate-700 hidden sm:inline">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-50 truncate">
                {activeLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={refreshing}
              className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Segarkan</span>
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="lg:hidden px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
            >
              Keluar
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 lg:py-8 max-w-6xl w-full mx-auto">
          {loading && !overview ? (
            <div className="space-y-6">
              <div className="space-y-2">
                <div className="h-7 w-72 bg-slate-200/80 dark:bg-slate-800 rounded-lg animate-pulse" />
                <div className="h-4 w-96 max-w-full bg-slate-200/60 dark:bg-slate-800/70 rounded animate-pulse" />
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((n) => (
                  <div
                    key={n}
                    className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse"
                  />
                ))}
              </div>
              <div className="h-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl animate-pulse" />
            </div>
          ) : !overview ? (
            <div
              role="alert"
              className="max-w-lg mx-auto my-12 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-500/30 rounded-2xl p-6 text-center space-y-4"
            >
              <div className="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
                <AlertCircle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-50">
                  Gagal Memuat Dashboard Proktor
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
                  {loadError || 'Terjadi kendala saat mengambil data dari server.'}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setLoading(true);
                    void loadOverview();
                  }}
                  className="h-9 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Coba Muat Ulang</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="h-9 px-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium cursor-pointer"
                >
                  Keluar
                </button>
              </div>
            </div>
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <AdminOverviewTab
                  data={overview}
                  onRefresh={loadOverview}
                  onNavigateTab={handleSelectTab}
                />
              )}
              {activeTab === 'mata_pelajaran' && (
                <AdminSubjectsTab subjects={subjects} onRefresh={loadOverview} />
              )}
              {activeTab === 'peserta' && (
                <AdminParticipantsTab data={overview} onRefresh={loadOverview} />
              )}
              {activeTab === 'ujian' && (
                <AdminExamsTab data={overview} subjects={subjects} onRefresh={loadOverview} />
              )}
              {activeTab === 'soal' && (
                <AdminQuestionsTab
                  data={overview}
                  subjects={subjects}
                  onRefresh={loadOverview}
                  initialSubjectId={selectedQuestionSubjectId}
                />
              )}
              {activeTab === 'data_soal' && (
                <AdminSavedQuestionsTab
                  data={overview}
                  subjects={subjects}
                  onRefresh={loadOverview}
                  onOpenQuestionBank={(subjectId) => {
                    setSelectedQuestionSubjectId(subjectId);
                    setActiveTab('soal');
                  }}
                />
              )}
              {activeTab === 'nilai' && (
                <AdminScoresTab data={overview} subjects={subjects} onRefresh={loadOverview} />
              )}
              {activeTab === 'reset' && (
                <AdminResetTab data={overview} onRefresh={loadOverview} />
              )}
              {activeTab === 'kartu' && <AdminExamCardsTab data={overview} />}
            </>
          )}
        </main>
      </div>
    </div>
  );
};

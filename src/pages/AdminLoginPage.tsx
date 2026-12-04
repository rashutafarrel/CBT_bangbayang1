import React, { useState } from 'react';
import { AlertCircle, ArrowLeft, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';
import { adminLogin } from '../lib/api';
import loginBackdrop from '../assets/images/login_campus_backdrop_1795673991995.jpg';

interface AdminLoginPageProps {
  schoolName: string;
  onSuccess: () => void;
  onBackToStudent: () => void;
}

export const AdminLoginPage: React.FC<AdminLoginPageProps> = ({
  schoolName,
  onSuccess,
  onBackToStudent,
}) => {
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) {
      setError('Masukkan PIN Proktor / Administrator.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await adminLogin(pin.trim());
      onSuccess();
    } catch (err) {
      setError((err as Error).message || 'PIN Proktor salah.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Subtle Backdrop */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
        <img
          src={loginBackdrop}
          alt=""
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover opacity-20 dark:opacity-12"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-50/90 via-slate-50/95 to-slate-50 dark:from-slate-950/90 dark:via-slate-950/95 dark:to-slate-950" />
      </div>

      {/* Minimal Top Bar */}
      <header className="relative z-10 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md">
        <div className="max-w-5xl mx-auto px-6 h-16 flex items-center justify-between gap-4">
          <span className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-50 truncate">
            {schoolName}
          </span>
          <button
            type="button"
            onClick={onBackToStudent}
            className="px-3.5 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Portal Siswa</span>
          </button>
        </div>
      </header>

      {/* Split Panel Card */}
      <main className="relative z-10 flex-1 flex items-center justify-center p-6">
        <div className="max-w-3xl w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-hidden grid grid-cols-1 md:grid-cols-12">
          {/* Left Editorial Security Panel */}
          <div className="md:col-span-5 relative bg-slate-900 text-white p-7 flex flex-col justify-between overflow-hidden">
            <img
              src={loginBackdrop}
              alt=""
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-30"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/95 via-slate-900/80 to-slate-900/65" />

            <div className="relative z-10 space-y-4">
              <div className="w-11 h-11 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center text-indigo-300">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-indigo-300">Akses Terbatas</p>
                <h2 className="text-xl font-bold tracking-tight leading-snug text-balance">
                  Panel Proktor &amp; Administrator
                </h2>
              </div>
            </div>

            <div className="relative z-10 pt-8 space-y-2 text-xs text-slate-300 leading-relaxed">
              <p>
                Kelola peserta, jadwal ujian, bank soal KaTeX, token sesi aktif, pemantauan real-time,
                serta rekap nilai dalam satu dashboard terpadu.
              </p>
              <p className="text-slate-400 font-medium pt-2 border-t border-white/10">
                {schoolName}
              </p>
            </div>
          </div>

          {/* Right Form Panel */}
          <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center space-y-6">
            <div className="space-y-1.5">
              <h1 className="text-xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
                Verifikasi PIN Keamanan
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Masukkan PIN proktor untuk membuka panel kendali ujian.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-1.5">
                <label
                  htmlFor="admin-pin"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  PIN Administrator
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 dark:text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="admin-pin"
                    name="pin"
                    type={showPin ? 'text' : 'password'}
                    autoComplete="off"
                    autoFocus
                    placeholder="Masukkan PIN Proktor"
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    className="w-full h-11 pl-10 pr-11 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 font-mono text-sm focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((prev) => !prev)}
                    aria-label={showPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="px-3.5 py-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/70 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                {loading ? 'Memverifikasi...' : 'Masuk Panel Proktor'}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
};

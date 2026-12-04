import React from 'react';
import { AlertTriangle, Maximize2, ShieldAlert } from 'lucide-react';

interface AntiCheatGuardProps {
  requiresFullscreenPrompt: boolean;
  onEnterFullscreen: () => void;
  warningModal: {
    open: boolean;
    title: string;
    message: string;
    isFinalLockout: boolean;
  };
  onDismissWarning: () => void;
  violationsCount: number;
  maxViolations?: number;
}

export const AntiCheatGuard: React.FC<AntiCheatGuardProps> = ({
  requiresFullscreenPrompt,
  onEnterFullscreen,
  warningModal,
  onDismissWarning,
  violationsCount,
  maxViolations = 3,
}) => {
  return (
    <>
      {requiresFullscreenPrompt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Aktifkan Mode Layar Penuh"
          className="fixed inset-0 z-40 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-6 text-center flex flex-col items-center gap-4">
            <div className="w-12 h-12 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-center text-indigo-600 dark:text-indigo-300">
              <Maximize2 className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
                Mode Layar Penuh Diperlukan
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Sesuai protokol integritas CBT, pengerjaan ujian harus dilakukan dalam mode layar
                penuh (Fullscreen). Meninggalkan halaman ujian selama 5 detik atau lebih akan
                dicatat sebagai pelanggaran.
              </p>
            </div>
            <button
              type="button"
              onClick={onEnterFullscreen}
              className="w-full h-11 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Aktifkan Layar Penuh &amp; Lanjutkan Ujian
            </button>
          </div>
        </div>
      )}

      {warningModal.open && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="anticheat-title"
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-rose-300 dark:border-rose-500/40 rounded-2xl shadow-2xl p-6 flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-500/15 border border-rose-200 dark:border-rose-500/30 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
                {warningModal.isFinalLockout ? (
                  <ShieldAlert className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>
              <div>
                <h3
                  id="anticheat-title"
                  className="text-base font-semibold text-slate-900 dark:text-slate-50"
                >
                  {warningModal.title}
                </h3>
                <p className="text-xs font-mono text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums font-semibold">
                  Catatan Pelanggaran: {violationsCount} / {maxViolations}
                </p>
              </div>
            </div>

            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {warningModal.message}
            </p>

            {!warningModal.isFinalLockout && (
              <button
                type="button"
                onClick={() => {
                  onDismissWarning();
                  onEnterFullscreen();
                }}
                className="w-full h-11 px-4 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Saya Mengerti, Kembali ke Ujian
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
};

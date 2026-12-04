import React, { useEffect, useState } from 'react';
import { Monitor } from 'lucide-react';
import { APP_CONFIG } from '../config/app-config';

interface GlobalFooterProps {
  variant?: 'full' | 'sidebar';
}

export const GlobalFooter: React.FC<GlobalFooterProps> = ({ variant = 'full' }) => {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? Boolean(navigator.onLine) : false
  );

  useEffect(() => {
    if (variant === 'sidebar') return;
    const syncOnlineState = () => {
      setIsOnline(Boolean(navigator.onLine));
    };

    syncOnlineState();
    window.addEventListener('online', syncOnlineState);
    window.addEventListener('offline', syncOnlineState);

    return () => {
      window.removeEventListener('online', syncOnlineState);
      window.removeEventListener('offline', syncOnlineState);
    };
  }, [variant]);

  if (variant === 'sidebar') {
    return (
      <footer
        data-testid="sidebar-footer"
        className="no-print w-full rounded-xl bg-[#101D35] border border-[#38BDF8]/20 px-3 py-2.5 text-white transition-colors duration-200 hover:border-[#38BDF8]/40"
      >
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#38BDF8]/12 border border-[#38BDF8]/35 flex items-center justify-center text-[#38BDF8] shadow-[0_0_14px_rgba(56,189,248,0.25)] shrink-0">
            <Monitor className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-[13px] font-extrabold tracking-wide text-white drop-shadow-[0_0_12px_rgba(56,189,248,0.42)] leading-tight">
              RASHUTA <span className="text-[#38BDF8]">COMPUTER</span>
            </p>
            <p className="text-[10.5px] leading-snug tracking-wide text-[#94A3B8] mt-0.5">
              {APP_CONFIG.developerTagline}
            </p>
          </div>
        </div>
      </footer>
    );
  }

  const currentYear = new Date().getFullYear();

  return (
    <footer
      data-testid="global-footer"
      className="no-print relative z-10 mt-auto w-full bg-[#101D35]/95 backdrop-blur-md border-t border-[#38BDF8]/20 text-white"
    >
      <div className="max-w-7xl mx-auto px-5 sm:px-8 lg:pr-16 py-6 sm:py-7">
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y divide-[#38BDF8]/15 lg:divide-y-0 lg:divide-x lg:divide-[#38BDF8]/15 items-center">
          {/* Bagian 1: Identitas Branding Pengembang */}
          <div className="lg:col-span-4 pb-5 lg:pb-0 lg:pr-6 flex flex-col items-center lg:items-start text-center lg:text-left">
            <div className="group inline-flex items-center gap-3 transition-opacity duration-200 hover:opacity-95">
              <div className="w-10 h-10 rounded-xl bg-[#38BDF8]/12 border border-[#38BDF8]/35 flex items-center justify-center text-[#38BDF8] shadow-[0_0_16px_rgba(56,189,248,0.22)] transition-all duration-200 group-hover:border-[#38BDF8]/65 group-hover:shadow-[0_0_22px_rgba(56,189,248,0.4)] shrink-0">
                <Monitor className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <p className="text-base sm:text-lg font-extrabold tracking-wider text-white drop-shadow-[0_0_14px_rgba(56,189,248,0.42)] leading-tight">
                  RASHUTA <span className="text-[#38BDF8]">COMPUTER</span>
                </p>
                <p className="text-[11px] font-medium tracking-[0.14em] text-[#94A3B8] mt-0.5">
                  {APP_CONFIG.developerTagline}
                </p>
              </div>
            </div>
          </div>

          {/* Bagian 2: Identitas Aplikasi, Status Sistem, & Versi */}
          <div className="lg:col-span-4 py-5 lg:py-0 lg:px-6 flex flex-col items-center lg:items-start text-center lg:text-left gap-2.5">
            <div className="space-y-0.5">
              <p className="text-xs sm:text-[13px] font-semibold tracking-wide text-white">
                {APP_CONFIG.appName}
              </p>
              <p className="text-xs text-[#94A3B8]">
                {APP_CONFIG.subdistrict} · {APP_CONFIG.systemTitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-x-4 gap-y-1.5 text-xs">
              <span
                data-testid="footer-system-status"
                data-online={String(isOnline)}
                className="inline-flex items-center gap-2 text-[#94A3B8]"
              >
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    isOnline
                      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]'
                      : 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.6)]'
                  }`}
                />
                <span>Status Sistem:</span>
                <strong className={isOnline ? 'font-semibold text-emerald-300' : 'font-semibold text-rose-300'}>
                  {isOnline ? 'Online' : 'Offline'}
                </strong>
              </span>

              <span className="text-[#38BDF8]/35 hidden sm:inline" aria-hidden="true">
                |
              </span>

              <span
                data-testid="footer-app-version"
                className="font-mono tabular-nums text-[11px] text-[#38BDF8]"
              >
                Version {APP_CONFIG.version}
              </span>
            </div>
          </div>

          {/* Bagian 3: Copyright */}
          <div className="lg:col-span-4 pt-5 lg:pt-0 lg:pl-6 flex flex-col items-center lg:items-end text-center lg:text-right space-y-1">
            <p className="text-xs font-semibold text-white">
              &copy; {currentYear} {APP_CONFIG.appName}
            </p>
            <p className="text-[11px] text-[#94A3B8] tracking-wide">All Rights Reserved.</p>
            <p className="text-xs text-[#94A3B8]">
              <span className="text-[#38BDF8] font-semibold">Created by:</span>{' '}
              <span className="text-white font-semibold tracking-wide">
                {APP_CONFIG.developerName}
              </span>
            </p>
            <p className="text-[11px] italic text-[#94A3B8]/85">
              {APP_CONFIG.copyrightNote}
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
};

import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, GraduationCap, School, ShieldCheck } from 'lucide-react';
import { GlobalFooter } from '../components/GlobalFooter';
import type { InstitutionSettings } from '../types/cbt';

const WELCOME_BACKGROUND_URL =
  'https://ezijepmtcamjrjihxxwb.supabase.co/storage/v1/object/public/cbt-assets/images/background.webp';

interface WelcomePageProps {
  institution: InstitutionSettings;
  onSelectStudent: () => void;
  onSelectProctor: () => void;
}

export const WelcomePage: React.FC<WelcomePageProps> = ({
  institution,
  onSelectStudent,
  onSelectProctor,
}) => {
  const [logoFailed, setLogoFailed] = useState(false);

  useEffect(() => {
    setLogoFailed(false);
  }, [institution.logo_url]);

  return (
    <div className="relative min-h-screen w-full overflow-x-hidden flex flex-col justify-between bg-[#070B1E] text-white selection:bg-[#3785D8] selection:text-white">
      {/* Full-Screen Original Background Photo (preserved sharp, zero distortion) */}
      <div
        className="fixed inset-0 z-0 pointer-events-none select-none"
        aria-hidden="true"
        style={{
          backgroundImage: `url("${WELCOME_BACKGROUND_URL}")`,
          backgroundSize: 'cover',
          backgroundPosition: 'center center',
          backgroundRepeat: 'no-repeat',
        }}
      />

      {/* Transparent Black Bottom-to-Top Gradient Overlay + Soft Top Header Scrim for Contrast */}
      <div
        className="fixed inset-0 z-0 pointer-events-none select-none"
        aria-hidden="true"
        style={{
          background:
            'linear-gradient(to bottom, rgba(3, 6, 20, 0.52) 0%, transparent 18%), linear-gradient(to top, rgba(3, 6, 20, 0.92) 0%, rgba(5, 10, 30, 0.72) 45%, rgba(4, 8, 24, 0.52) 100%)',
        }}
      />

      {/* Subtle Left & Right Edge Vignette + Delicate Blue Atmospheric Glow */}
      <div
        className="fixed inset-0 z-0 pointer-events-none select-none"
        aria-hidden="true"
        style={{
          background:
            'linear-gradient(90deg, rgba(2, 5, 16, 0.74) 0%, rgba(2, 5, 16, 0.14) 26%, rgba(2, 5, 16, 0.14) 74%, rgba(2, 5, 16, 0.74) 100%), radial-gradient(60% 48% at 50% 42%, rgba(55, 133, 216, 0.18) 0%, transparent 72%)',
        }}
      />

      {/* Whisper-Soft Blue Starlight Particles */}
      <div
        className="fixed inset-0 z-0 pointer-events-none select-none nightsky-stars-far opacity-35"
        aria-hidden="true"
      />

      {/* Transparent Header */}
      <header className="relative z-10 w-full">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 pt-5 pb-3 sm:pt-7 sm:pb-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-12 h-12 sm:w-13 sm:h-13 rounded-full shrink-0 overflow-hidden border-2 border-[#AEC6E5]/55 bg-[#1C1DAB]/65 backdrop-blur-md shadow-[0_6px_20px_rgba(0,0,0,0.45)] flex items-center justify-center">
              {institution.logo_url && !logoFailed ? (
                <img
                  src={institution.logo_url}
                  alt="Logo SDN Bangbayang I"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="w-full h-full object-cover"
                />
              ) : (
                <School className="w-6 h-6 text-[#E8EFF8]" aria-hidden="true" />
              )}
            </div>

            <div className="min-w-0 drop-shadow-[0_1px_10px_rgba(0,0,0,0.75)]">
              <p className="text-sm sm:text-base font-bold tracking-wide text-white leading-tight truncate">
                UJIAN CBT SDN BANGBAYANG I
              </p>
              <p className="text-[11px] sm:text-xs font-medium tracking-[0.18em] text-[#CBD8E8] uppercase mt-0.5 truncate">
                KECAMATAN LEMAHSUGIH
              </p>
            </div>
          </div>

          <p className="hidden md:block text-xs font-medium tracking-wider text-white/85 whitespace-nowrap shrink-0 drop-shadow-[0_1px_8px_rgba(0,0,0,0.7)]">
            Sistem Computer Based Test (CBT)
          </p>
        </div>
      </header>

      {/* Centered Hero Section */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-5 sm:px-8 py-10 sm:py-14">
        <div className="max-w-3xl w-full mx-auto text-center space-y-6 sm:space-y-7">
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-4 sm:space-y-5"
          >
            {/* Editorial Welcome Kicker with Subtle Blue Accent Lines */}
            <div className="flex items-center justify-center gap-3 sm:gap-4">
              <span
                className="h-px w-8 sm:w-14 bg-gradient-to-r from-transparent to-[#7BB4F0]/80"
                aria-hidden="true"
              />
              <p className="text-xs sm:text-sm font-semibold tracking-[0.28em] text-[#7BB4F0] uppercase">
                SELAMAT DATANG
              </p>
              <span
                className="h-px w-8 sm:w-14 bg-gradient-to-l from-transparent to-[#7BB4F0]/80"
                aria-hidden="true"
              />
            </div>

            {/* Primary Title Hierarchy */}
            <div className="space-y-2">
              <h1 className="tracking-tight leading-[1.12] text-balance">
                <span className="block text-xl sm:text-3xl lg:text-4xl font-bold text-white/95 drop-shadow-[0_2px_16px_rgba(0,0,0,0.55)]">
                  UJIAN BERBASIS KOMPUTER
                </span>
                <span className="block mt-2 text-3xl sm:text-5xl lg:text-[3.5rem] font-extrabold text-white drop-shadow-[0_4px_24px_rgba(28,29,171,0.55)]">
                  SDN BANGBAYANG I
                </span>
              </h1>

              <p className="text-sm sm:text-base lg:text-lg font-semibold tracking-[0.24em] text-[#E8EFF8] uppercase pt-1 drop-shadow-[0_2px_12px_rgba(0,0,0,0.75)]">
                KECAMATAN LEMAHSUGIH
              </p>
            </div>

            {/* School Slogan */}
            <p className="text-sm sm:text-base font-medium italic text-[#CBD8E8] tracking-wide drop-shadow-[0_1px_10px_rgba(0,0,0,0.8)]">
              &ldquo;Belajar, Berprestasi, dan Berkarakter&rdquo;
            </p>

            {/* Concise Welcome Description */}
            <p className="max-w-xl mx-auto text-sm sm:text-base text-white/90 leading-relaxed drop-shadow-[0_1px_10px_rgba(0,0,0,0.75)]">
              Selamat datang di sistem ujian berbasis komputer SDN Bangbayang I. Silakan pilih
              akses masuk sesuai dengan peran Anda untuk memulai.
            </p>
          </motion.div>

          {/* Primary Role Access Buttons (Glassmorphism) */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
            className="pt-2 sm:pt-3 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-4 max-w-xl mx-auto w-full"
          >
            {/* Button 1: LOGIN PESERTA UJIAN */}
            <button
              type="button"
              onClick={onSelectStudent}
              className="group relative flex-1 min-h-[60px] px-6 py-4 rounded-2xl border border-[#7BB4F0]/60 bg-gradient-to-r from-[#1C1DAB]/75 via-[#2B59C8]/75 to-[#3785D8]/75 backdrop-blur-md text-white shadow-[0_12px_32px_-8px_rgba(28,29,171,0.7)] hover:border-[#CBD8E8]/90 hover:shadow-[0_0_34px_rgba(55,133,216,0.65)] hover:scale-[1.02] active:scale-[0.99] transition-all duration-200 cursor-pointer flex items-center justify-center gap-3"
            >
              <GraduationCap className="w-5 h-5 shrink-0 text-[#E8EFF8]" aria-hidden="true" />
              <span className="text-sm sm:text-[15px] font-bold tracking-wide uppercase whitespace-nowrap">
                LOGIN PESERTA UJIAN
              </span>
              <ArrowRight
                className="w-4 h-4 shrink-0 text-[#CBD8E8] transition-transform duration-200 group-hover:translate-x-1"
                aria-hidden="true"
              />
            </button>

            {/* Button 2: LOGIN PROKTOR */}
            <button
              type="button"
              onClick={onSelectProctor}
              className="group relative flex-1 min-h-[60px] px-6 py-4 rounded-2xl border border-white/40 bg-[#0A102E]/60 hover:bg-white/16 backdrop-blur-md text-white shadow-[0_12px_28px_-10px_rgba(0,0,0,0.65)] hover:border-white/80 hover:shadow-[0_0_28px_rgba(174,198,229,0.4)] hover:scale-[1.02] active:scale-[0.99] transition-all duration-200 cursor-pointer flex items-center justify-center gap-3"
            >
              <ShieldCheck className="w-5 h-5 shrink-0 text-[#AEC6E5]" aria-hidden="true" />
              <span className="text-sm sm:text-[15px] font-bold tracking-wide uppercase whitespace-nowrap">
                LOGIN PROKTOR
              </span>
              <ArrowRight
                className="w-4 h-4 shrink-0 text-white/80 transition-transform duration-200 group-hover:translate-x-1"
                aria-hidden="true"
              />
            </button>
          </motion.div>
        </div>
      </main>

      <GlobalFooter />
    </div>
  );
};

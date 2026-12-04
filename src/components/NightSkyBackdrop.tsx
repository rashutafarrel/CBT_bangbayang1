import React from 'react';

interface NightSkyBackdropProps {
  variant?: 'hero' | 'subtle';
}

/**
 * Atmospheric Night Sky backdrop inspired by the 8-color Night Sky palette:
 * #1E0F75, #1C1DAB, #3785D8, #AEC6E5, #C08CE2, #E793C6, #EBB2C3, #CBD8E8.
 * Renders a starry midnight cosmos with soft twilight aurora glows and a subtle
 * mountain-ridge horizon in dark mode, and a soft Starlight Mist dawn sky in light mode.
 */
export const NightSkyBackdrop: React.FC<NightSkyBackdropProps> = ({ variant = 'hero' }) => {
  const isHero = variant === 'hero';

  return (
    <div
      className="no-print fixed inset-0 pointer-events-none overflow-hidden select-none z-0"
      aria-hidden="true"
    >
      {/* Light Mode: Starlight Mist Dawn Horizon */}
      <div
        className="absolute inset-0 dark:hidden"
        style={{
          background: isHero
            ? 'radial-gradient(62% 48% at 14% 8%, rgba(174, 198, 229, 0.42) 0%, transparent 72%), radial-gradient(50% 42% at 88% 12%, rgba(192, 140, 226, 0.18) 0%, transparent 70%), radial-gradient(46% 36% at 76% 86%, rgba(235, 178, 195, 0.24) 0%, transparent 72%), linear-gradient(180deg, #F4F7FC 0%, #EDF2FA 56%, #E8EFF8 100%)'
            : 'radial-gradient(55% 40% at 12% 6%, rgba(174, 198, 229, 0.28) 0%, transparent 72%), radial-gradient(44% 36% at 88% 10%, rgba(192, 140, 226, 0.12) 0%, transparent 70%), linear-gradient(180deg, #F4F7FC 0%, #EFF4FB 100%)',
        }}
      />

      {/* Dark Mode: Deep Starry Night Sky with Twilight Aurora Washes */}
      <div
        className="hidden dark:block absolute inset-0"
        style={{
          background: isHero
            ? 'radial-gradient(68% 50% at 16% 10%, rgba(55, 133, 216, 0.20) 0%, transparent 72%), radial-gradient(56% 46% at 86% 16%, rgba(192, 140, 226, 0.16) 0%, transparent 70%), radial-gradient(48% 36% at 74% 86%, rgba(231, 147, 198, 0.14) 0%, transparent 72%), radial-gradient(42% 32% at 24% 88%, rgba(28, 29, 171, 0.28) 0%, transparent 72%), linear-gradient(180deg, #07051A 0%, #0D0930 48%, #160D52 84%, #1E0F75 100%)'
            : 'radial-gradient(60% 44% at 12% 6%, rgba(55, 133, 216, 0.14) 0%, transparent 72%), radial-gradient(50% 40% at 88% 12%, rgba(192, 140, 226, 0.11) 0%, transparent 70%), linear-gradient(180deg, #07051A 0%, #0B0829 60%, #120B42 100%)',
        }}
      />

      {/* Crisp Pinpoint Starfield (Dark Mode) */}
      <div
        className={`hidden dark:block absolute inset-0 nightsky-stars-far ${
          isHero ? 'opacity-80' : 'opacity-45'
        }`}
      />
      <div
        className={`hidden dark:block absolute inset-0 nightsky-stars-near ${
          isHero ? 'opacity-65' : 'opacity-30'
        }`}
      />

      {/* Horizon Mountain Ridge Silhouette (Hero Portals Only) */}
      {isHero && (
        <svg
          viewBox="0 0 1440 210"
          preserveAspectRatio="none"
          className="hidden sm:block absolute bottom-0 inset-x-0 w-full h-28 md:h-40"
        >
          {/* Distant twilight ridge */}
          <path
            d="M0 158 L95 126 L185 144 L295 106 L395 138 L520 96 L650 134 L775 102 L900 136 L1040 88 L1165 128 L1290 98 L1380 122 L1440 112 L1440 210 L0 210 Z"
            className="fill-[#CBD8E8]/55 dark:fill-[#1C1DAB]/30"
          />
          {/* Mid dusk ridge */}
          <path
            d="M0 176 L130 148 L245 166 L360 132 L480 162 L610 126 L735 158 L870 124 L995 156 L1120 120 L1255 152 L1360 134 L1440 148 L1440 210 L0 210 Z"
            className="fill-[#AEC6E5]/45 dark:fill-[#141046]/72"
          />
          {/* Foreground midnight silhouette */}
          <path
            d="M0 192 L110 172 L220 186 L340 160 L455 184 L585 156 L710 182 L845 154 L975 178 L1105 152 L1235 178 L1350 162 L1440 176 L1440 210 L0 210 Z"
            className="fill-[#CBD8E8]/35 dark:fill-[#07051A]/90"
          />
        </svg>
      )}
    </div>
  );
};

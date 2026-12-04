import React, { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

const THEME_STORAGE_KEY = 'cbt-theme';

function applyTheme(isDark: boolean): void {
  document.documentElement.classList.toggle('dark', isDark);
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light';
}

export const ThemeToggle: React.FC = () => {
  const [isDark, setIsDark] = useState(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(THEME_STORAGE_KEY) !== 'light';
  });

  useEffect(() => {
    applyTheme(isDark);
    window.localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
  }, [isDark]);

  return (
    <button
      type="button"
      onClick={() => setIsDark((current) => !current)}
      aria-label={isDark ? 'Gunakan mode Starlight terang' : 'Gunakan mode Night Sky gelap'}
      aria-pressed={isDark}
      title={isDark ? 'Mode Starlight (Terang)' : 'Mode Night Sky (Gelap)'}
      className="no-print fixed right-5 bottom-5 z-[120] w-11 h-11 rounded-xl border border-[#CBD8E8] dark:border-[#AEC6E5]/25 bg-white/95 dark:bg-[#141046]/90 backdrop-blur-md text-[#1E0F75] dark:text-[#EBB2C3] shadow-md hover:border-[#3785D8] dark:hover:border-[#C08CE2]/60 hover:bg-[#EEF4FC] dark:hover:bg-[#1E0F75] transition-colors flex items-center justify-center cursor-pointer"
    >
      {isDark ? (
        <Sun className="w-4 h-4 text-[#EBB2C3]" />
      ) : (
        <Moon className="w-4 h-4 text-[#1C1DAB]" />
      )}
    </button>
  );
};

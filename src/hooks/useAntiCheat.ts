import { useCallback, useEffect, useRef, useState } from 'react';
import { evaluateAntiCheatViolation } from '../utils/cbt-logic';

interface UseAntiCheatOptions {
  enabled: boolean;
  initialViolations: number;
  maxViolations?: number;
  onViolationRecorded: (newCount: number, forceSubmit: boolean) => void;
}

export function useAntiCheat({
  enabled,
  initialViolations,
  maxViolations = 3,
  onViolationRecorded,
}: UseAntiCheatOptions) {
  const [violationsCount, setViolationsCount] = useState(initialViolations);
  const [warningModal, setWarningModal] = useState<{
    open: boolean;
    title: string;
    message: string;
    isFinalLockout: boolean;
  }>({ open: false, title: '', message: '', isFinalLockout: false });

  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : true
  );

  const countRef = useRef(initialViolations);
  const awayStartedAtRef = useRef<number | null>(null);
  const awayTimerRef = useRef<number | null>(null);
  const hasEnteredFullscreenOnceRef = useRef(false);
  const callbackRef = useRef(onViolationRecorded);

  useEffect(() => {
    callbackRef.current = onViolationRecorded;
  }, [onViolationRecorded]);

  const registerStrike = useCallback(
    (awaySeconds: number, reason: 'tab_switch' | 'fullscreen_exit' | 'shortcut_blocked') => {
      if (!enabled) return;
      const evaluation = evaluateAntiCheatViolation(
        countRef.current,
        awaySeconds,
        reason,
        maxViolations
      );
      if (!evaluation.isViolation) return;

      countRef.current = evaluation.newCount;
      setViolationsCount(evaluation.newCount);

      const forceSubmit = evaluation.action === 'force_submit';
      setWarningModal({
        open: true,
        title: forceSubmit ? 'Ujian Diakhiri Otomatis' : 'Peringatan Integritas Ujian',
        message: evaluation.message,
        isFinalLockout: forceSubmit,
      });

      callbackRef.current(evaluation.newCount, forceSubmit);
    },
    [enabled, maxViolations]
  );

  const enterFullscreen = useCallback(async () => {
    try {
      if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      }
      hasEnteredFullscreenOnceRef.current = true;
      setIsFullscreen(true);
    } catch {
      // Headless or browser-blocked fullscreen fallback: allow proceeding while marking attempt
      hasEnteredFullscreenOnceRef.current = true;
      setIsFullscreen(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;

    const startAwayTimer = () => {
      if (!awayStartedAtRef.current) {
        awayStartedAtRef.current = Date.now();
      }
      if (awayTimerRef.current) window.clearTimeout(awayTimerRef.current);
      awayTimerRef.current = window.setTimeout(() => {
        if (awayStartedAtRef.current) {
          const elapsed = (Date.now() - awayStartedAtRef.current) / 1000;
          awayStartedAtRef.current = null;
          awayTimerRef.current = null;
          registerStrike(elapsed, 'tab_switch');
        }
      }, 5000);
    };

    const resolveAwayState = () => {
      if (awayTimerRef.current) {
        window.clearTimeout(awayTimerRef.current);
        awayTimerRef.current = null;
      }
      if (awayStartedAtRef.current) {
        const elapsed = (Date.now() - awayStartedAtRef.current) / 1000;
        awayStartedAtRef.current = null;
        if (elapsed >= 5) {
          registerStrike(elapsed, 'tab_switch');
        }
      }
    };

    const handleVisibilityOrBlur = () => {
      if (document.hidden) {
        startAwayTimer();
      } else {
        resolveAwayState();
      }
    };

    const handleWindowBlur = () => {
      startAwayTimer();
    };

    const handleWindowFocus = () => {
      resolveAwayState();
    };

    const handleFullscreenChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (!active && hasEnteredFullscreenOnceRef.current) {
        registerStrike(5, 'fullscreen_exit');
      }
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      const isCtrlOrMeta = e.ctrlKey || e.metaKey;
      const blocked =
        key === 'f12' ||
        key === 'printscreen' ||
        (isCtrlOrMeta && ['c', 'v', 'x', 'u', 's', 'p'].includes(key)) ||
        (isCtrlOrMeta && e.shiftKey && ['i', 'j', 'c'].includes(key));

      if (blocked) {
        e.preventDefault();
        e.stopPropagation();
        setWarningModal({
          open: true,
          title: 'Aksi Dibatasi Sistem',
          message:
            'Kombinasi tombol salin, tempel, cetak, atau inspeksi halaman dinonaktifkan selama ujian berlangsung.',
          isFinalLockout: false,
        });
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrBlur);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('contextmenu', handleContextMenu);
    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      if (awayTimerRef.current) window.clearTimeout(awayTimerRef.current);
      document.removeEventListener('visibilitychange', handleVisibilityOrBlur);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('contextmenu', handleContextMenu);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [enabled, registerStrike]);

  const dismissWarning = useCallback(() => {
    setWarningModal((prev) => ({ ...prev, open: false }));
  }, []);

  return {
    violationsCount,
    isFullscreen,
    enterFullscreen,
    warningModal,
    dismissWarning,
  };
}

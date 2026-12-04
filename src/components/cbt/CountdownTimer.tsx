import React, { useEffect, useRef, useState } from 'react';
import { Clock } from 'lucide-react';
import { formatTimeMMSS } from '../../utils/cbt-logic';

interface CountdownTimerProps {
  initialSeconds: number;
  serverRemainingSeconds?: number;
  onTick?: (remaining: number) => void;
  onTimeUp: () => void;
  paused?: boolean;
}

export const CountdownTimer: React.FC<CountdownTimerProps> = ({
  initialSeconds,
  serverRemainingSeconds,
  onTick,
  onTimeUp,
  paused = false,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(() => Math.max(0, Math.floor(initialSeconds)));
  const deadlineMsRef = useRef<number>(Date.now() + Math.max(0, initialSeconds) * 1000);
  const lastReportedRef = useRef<number>(Math.max(0, Math.floor(initialSeconds)));
  const firedRef = useRef(false);
  const onTimeUpRef = useRef(onTimeUp);
  const onTickRef = useRef(onTick);

  useEffect(() => {
    onTimeUpRef.current = onTimeUp;
    onTickRef.current = onTick;
  }, [onTimeUp, onTick]);

  // Recalibrate timer when authoritative server remaining_seconds arrives
  useEffect(() => {
    if (typeof serverRemainingSeconds !== 'number' || !Number.isFinite(serverRemainingSeconds)) {
      return;
    }
    const clampedServer = Math.max(0, Math.floor(serverRemainingSeconds));
    const currentEstimated = Math.max(0, Math.ceil((deadlineMsRef.current - Date.now()) / 1000));
    if (clampedServer < currentEstimated || Math.abs(clampedServer - currentEstimated) > 2) {
      deadlineMsRef.current = Date.now() + clampedServer * 1000;
      lastReportedRef.current = clampedServer;
      if (clampedServer > 0) {
        firedRef.current = false;
      }
      setSecondsLeft(clampedServer);
      onTickRef.current?.(clampedServer);
      if (clampedServer === 0 && !firedRef.current) {
        firedRef.current = true;
        setTimeout(() => onTimeUpRef.current(), 0);
      }
    }
  }, [serverRemainingSeconds]);

  useEffect(() => {
    if (paused) return;
    const syncRemaining = () => {
      const next = Math.max(0, Math.ceil((deadlineMsRef.current - Date.now()) / 1000));
      if (next !== lastReportedRef.current) {
        lastReportedRef.current = next;
        setSecondsLeft(next);
        onTickRef.current?.(next);
      }
      if (next === 0 && !firedRef.current) {
        firedRef.current = true;
        setTimeout(() => onTimeUpRef.current(), 0);
      }
    };

    syncRemaining();
    const interval = setInterval(syncRemaining, 500);
    return () => clearInterval(interval);
  }, [paused]);

  const isCritical = secondsLeft < 300; // < 5 minutes warning

  return (
    <div
      data-testid="countdown-timer"
      className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border font-mono tabular-nums text-sm font-semibold transition-colors whitespace-nowrap ${
        isCritical
          ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300'
          : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
      }`}
      aria-label={`Sisa waktu ujian ${formatTimeMMSS(secondsLeft)}`}
    >
      <Clock
        className={`w-4 h-4 shrink-0 ${
          isCritical ? 'text-rose-600 dark:text-rose-400' : 'text-indigo-600 dark:text-indigo-400'
        }`}
      />
      <span>{formatTimeMMSS(secondsLeft)}</span>
      {isCritical && (
        <span className="text-xs font-sans font-semibold text-rose-600 dark:text-rose-400 ml-0.5">
          (&lt; 5m)
        </span>
      )}
    </div>
  );
};

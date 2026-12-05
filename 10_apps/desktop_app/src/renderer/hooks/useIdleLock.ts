import { useCallback, useEffect, useRef, useState } from 'react';

export const DEFAULT_IDLE_TIMEOUT_SECONDS = 10 * 60; // 10 minutes

export interface UseIdleLockOptions {
  enabled: boolean;
  timeoutSeconds?: number;
  onTimeout: () => void;
}

export function useIdleLock({
  enabled,
  timeoutSeconds = DEFAULT_IDLE_TIMEOUT_SECONDS,
  onTimeout,
}: UseIdleLockOptions) {
  const [secondsRemaining, setSecondsRemaining] = useState<number>(timeoutSeconds);
  const lastActivityRef = useRef<number>(Date.now());
  const timedOutRef = useRef<boolean>(false);

  const resetTimer = useCallback(() => {
    lastActivityRef.current = Date.now();
    timedOutRef.current = false;
    setSecondsRemaining(timeoutSeconds);
  }, [timeoutSeconds]);

  useEffect(() => {
    if (!enabled) {
      setSecondsRemaining(timeoutSeconds);
      timedOutRef.current = false;
      return;
    }

    lastActivityRef.current = Date.now();
    timedOutRef.current = false;
    setSecondsRemaining(timeoutSeconds);

    const handleActivity = () => {
      if (timedOutRef.current) return;
      lastActivityRef.current = Date.now();
    };

    const events: Array<keyof WindowEventMap> = [
      'mousemove',
      'mousedown',
      'keydown',
      'scroll',
      'touchstart',
    ];
    for (const evt of events) {
      window.addEventListener(evt, handleActivity, { passive: true });
    }

    const interval = window.setInterval(() => {
      const elapsedSeconds = Math.floor((Date.now() - lastActivityRef.current) / 1000);
      const remaining = Math.max(0, timeoutSeconds - elapsedSeconds);
      setSecondsRemaining(remaining);
      if (remaining === 0 && !timedOutRef.current) {
        timedOutRef.current = true;
        onTimeout();
      }
    }, 1000);

    return () => {
      for (const evt of events) {
        window.removeEventListener(evt, handleActivity);
      }
      window.clearInterval(interval);
    };
  }, [enabled, timeoutSeconds, onTimeout]);

  return {
    secondsRemaining,
    resetTimer,
  };
}

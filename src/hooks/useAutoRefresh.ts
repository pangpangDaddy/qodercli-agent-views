import { useEffect, useRef, useState } from 'react';

export function useAutoRefresh(intervalMs: number = 3000): {
  trigger: number;
  refreshing: boolean;
  refresh: () => void;
} {
  const [trigger, setTrigger] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = () => {
    setRefreshing(true);
    setTrigger(t => t + 1);
    setTimeout(() => setRefreshing(false), 300);
  };

  useEffect(() => {
    timerRef.current = setInterval(refresh, intervalMs);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [intervalMs]);

  return { trigger, refreshing, refresh };
}

import { useCallback, useEffect, useRef, useState } from 'react';

interface Result<T> {
  /** The loader this result belongs to, so an old day's answer never shows on a new day. */
  load: unknown;
  data: T | undefined;
  error: unknown;
}

/**
 * Loads data and keeps the last good answer when a refresh fails.
 * `load` must be stable (useCallback): a new function means different data.
 * Nothing is loaded until `isWanted`.
 */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, isWanted = true) {
  const [result, setResult] = useState<Result<T> | null>(null);
  const running = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    running.current?.abort();
    const controller = new AbortController();
    running.current = controller;
    try {
      const data = await load(controller.signal);
      if (!controller.signal.aborted) setResult({ load, data, error: null });
    } catch (error) {
      if (controller.signal.aborted) return;
      setResult((before) => ({
        load,
        data: before?.load === load ? before.data : undefined,
        error,
      }));
    }
  }, [load]);

  useEffect(() => {
    if (isWanted) void refresh();
    return () => running.current?.abort();
  }, [refresh, isWanted]);

  /** Changes the loaded data. A refresh already on its way is dropped: it may be older. */
  const update = useCallback(
    (change: (data: T) => T) => {
      setResult((before) =>
        before?.load === load && before.data !== undefined
          ? { ...before, data: change(before.data) }
          : before,
      );
    },
    [load],
  );
  const cancelRefresh = useCallback(() => running.current?.abort(), []);

  const current = result?.load === load ? result : null;
  return {
    data: current?.data,
    error: current?.error ?? null,
    refresh,
    update,
    cancelRefresh,
  };
}

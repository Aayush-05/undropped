import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "./client";

export function useLive<T>(path: string | null, interval = 3000) {
  const [state, set] = useState<{
    path: string | null;
    data: T | null;
    error?: string;
    needsAuth?: boolean;
  }>({ path: null, data: null });
  const serial = useRef(0);
  const refresh = useCallback(async () => {
    if (!path) return;
    const request = ++serial.current;
    try {
      const data = await api.get<T>(path);
      if (request === serial.current) set({ path, data });
    } catch (err) {
      if (request !== serial.current) return;
      if (err instanceof ApiError && err.status === 401)
        set({ path, data: null, needsAuth: true });
      else
        set((s) => ({
          path,
          data: s.path === path ? s.data : null,
          error: err instanceof Error ? err.message : "Request failed.",
        }));
    }
  }, [path]);
  useEffect(() => {
    let done = false;
    let timer: number;
    const poll = async () => {
      await refresh();
      if (!done) timer = window.setTimeout(poll, interval);
    };
    const resume = () => {
      if (!document.hidden) void refresh();
    };
    if (path) {
      void poll();
      document.addEventListener("visibilitychange", resume);
    }
    return () => {
      done = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [path, interval, refresh]);
  const current =
    path === state.path
      ? state
      : { data: null, error: undefined, needsAuth: false };
  return {
    ...current,
    loading: !!path && !current.data && !current.error && !current.needsAuth,
    stale: !!current.data && !!current.error,
    refresh,
  };
}

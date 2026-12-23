import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "./client.js";

/**
 * Live data synchronization · deliberately boring, per the master prompt:
 * visibility-aware polling with no overlapping requests. Failed polls
 * keep the last known data and mark it stale rather than flashing an
 * error over a working screen; success clears the flag.
 *
 * Not real-time push: that would add infrastructure this product does
 * not need at demo scale. Polling every 3s keeps retry countdowns and
 * recovery progress current without hammering the API.
 */
export interface LiveState<T> {
  data: T | null;
  /** True only before the first successful load for the current path. */
  loading: boolean;
  error: string | null;
  /** Last known data, but a refresh just failed. */
  stale: boolean;
  /** The server requires the demo access code (production gate). */
  needsAuth: boolean;
  refresh: () => Promise<void>;
}

interface State<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  stale: boolean;
  needsAuth: boolean;
}

const IDLE: State<never> = {
  data: null,
  loading: false,
  error: null,
  stale: false,
  needsAuth: false,
};

export function useLive<T>(path: string | null, intervalMs = 3000): LiveState<T> {
  const [state, setState] = useState<State<T>>(
    path ? { data: null, loading: true, error: null, stale: false, needsAuth: false } : IDLE,
  );

  const inflight = useRef(false);
  const pathRef = useRef(path);
  pathRef.current = path;

  const refresh = useCallback(async () => {
    const p = pathRef.current;
    if (!p || inflight.current) return;
    inflight.current = true;
    try {
      const data = await api.get<T>(p);
      setState({ data, loading: false, error: null, stale: false, needsAuth: false });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setState({ data: null, loading: false, error: null, stale: false, needsAuth: true });
      } else {
        setState((s) => ({
          data: s.data,
          loading: false,
          error: "Could not reach the undropped server.",
          stale: s.data !== null,
          needsAuth: false,
        }));
      }
    } finally {
      inflight.current = false;
    }
  }, []);

  useEffect(() => {
    if (!path) {
      setState(IDLE);
      return;
    }
    setState((s) => ({
      ...s,
      loading: s.data === null,
      error: null,
      stale: false,
    }));
    void refresh();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [path, intervalMs, refresh]);

  return { ...state, refresh };
}

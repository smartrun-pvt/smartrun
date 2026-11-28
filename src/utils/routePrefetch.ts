/**
 * Lightweight, idempotent route chunk prefetcher for lazy-loaded pages.
 * - Deduplicates concurrent and repeated prefetch calls per route key
 * - Evicts failed loads so transient offline/network blips can retry cleanly
 * - Schedules idle prefetching after first paint while respecting Save-Data / 2G connections
 */

export type RouteChunkLoader = () => Promise<unknown>;

interface NetworkInformationLike {
  saveData?: boolean;
  effectiveType?: string;
}

const loaderRegistry = new Map<string, RouteChunkLoader>();
const inFlightOrDone = new Map<string, Promise<boolean>>();

/**
 * Register one or more lazy chunk loaders by route key.
 */
export function registerRoutePrefetchers(loaders: Record<string, RouteChunkLoader>): void {
  for (const [key, loader] of Object.entries(loaders)) {
    if (typeof loader === 'function') {
      loaderRegistry.set(key, loader);
    }
  }
}

/**
 * Returns true if the user's network connection signals Data Saver or very slow 2G,
 * in which case background idle prefetching should be skipped (explicit tap/hover
 * prefetching still works normally).
 */
export function shouldSkipIdlePrefetch(
  connection?: NetworkInformationLike | null
): boolean {
  const conn =
    connection !== undefined
      ? connection
      : typeof navigator !== 'undefined'
        ? ((navigator as Navigator & { connection?: NetworkInformationLike }).connection ?? null)
        : null;

  if (!conn) return false;
  if (conn.saveData) return true;
  const effectiveType = String(conn.effectiveType || '').toLowerCase();
  return effectiveType === 'slow-2g' || effectiveType === '2g';
}

/**
 * Idempotently prefetches a registered route chunk by key.
 * Returns true if the chunk loaded (or was already loaded), false if unregistered or failed.
 */
export function prefetchRouteChunk(key: string): Promise<boolean> {
  if (!key) return Promise.resolve(false);
  const existing = inFlightOrDone.get(key);
  if (existing) return existing;

  const loader = loaderRegistry.get(key);
  if (!loader) return Promise.resolve(false);

  const promise = Promise.resolve()
    .then(() => loader())
    .then(() => true)
    .catch(() => {
      // Allow subsequent taps/hovers to retry after transient network failure
      inFlightOrDone.delete(key);
      return false;
    });

  inFlightOrDone.set(key, promise);
  return promise;
}

/**
 * Prefetches a list of route keys sequentially during browser idle slices
 * so initial paint and first user interactions remain unblocked.
 * Returns a cancel function for useEffect cleanup.
 */
export function scheduleIdlePrefetch(
  keys: readonly string[],
  options?: {
    initialDelayMs?: number;
    stepDelayMs?: number;
    connection?: NetworkInformationLike | null;
  }
): () => void {
  if (!keys.length || shouldSkipIdlePrefetch(options?.connection)) {
    return () => {};
  }

  let cancelled = false;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const idleIds = new Set<number>();
  const initialDelayMs = options?.initialDelayMs ?? 1200;
  const stepDelayMs = options?.stepDelayMs ?? 250;

  const scheduleIdleStep = (fn: () => void) => {
    if (cancelled) return;
    if (typeof window !== 'undefined' && typeof (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback === 'function') {
      const id = (window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback(
        () => {
          idleIds.delete(id);
          if (!cancelled) fn();
        },
        { timeout: 2500 }
      );
      idleIds.add(id);
    } else {
      const t = setTimeout(() => {
        timers.delete(t);
        if (!cancelled) fn();
      }, stepDelayMs);
      timers.add(t);
    }
  };

  let index = 0;
  const runNext = () => {
    if (cancelled || index >= keys.length) return;
    const key = keys[index++];
    void prefetchRouteChunk(key).finally(() => {
      if (!cancelled && index < keys.length) {
        const t = setTimeout(() => {
          timers.delete(t);
          scheduleIdleStep(runNext);
        }, stepDelayMs);
        timers.add(t);
      }
    });
  };

  const startTimer = setTimeout(() => {
    timers.delete(startTimer);
    scheduleIdleStep(runNext);
  }, initialDelayMs);
  timers.add(startTimer);

  return () => {
    cancelled = true;
    for (const t of timers) clearTimeout(t);
    timers.clear();
    if (typeof window !== 'undefined' && typeof (window as Window & { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback === 'function') {
      for (const id of idleIds) {
        (window as Window & { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(id);
      }
    }
    idleIds.clear();
  };
}

/**
 * Test-only reset helper to clear registry and cache state between unit tests.
 */
export function resetRoutePrefetcherForTest(): void {
  loaderRegistry.clear();
  inFlightOrDone.clear();
}

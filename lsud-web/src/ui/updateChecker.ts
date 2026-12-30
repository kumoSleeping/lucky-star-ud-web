declare const __LSUD_APP_BUILD_ID__: string | undefined;

export interface BuildMetaPayload {
  version?: number;
  buildId: string;
  appBuildId?: string;
  contentHash?: string;
  builtAt?: string;
}

export interface UpdateCheckerOptions {
  metaUrl?: string;
  compiledAppBuildId?: string;
  pollIntervalMs?: number;
  fetchImpl?: typeof fetch;
  onUpdateAvailable: (meta: BuildMetaPayload) => void;
}

export interface UpdateCheckerController {
  checkNow(): Promise<{ updated: boolean; meta: BuildMetaPayload | null }>;
  getBaselineBuildId(): string | null;
  getLatestUpdate(): BuildMetaPayload | null;
  stop(): void;
}

export function getCompiledAppBuildId(): string {
  return typeof __LSUD_APP_BUILD_ID__ === 'string' ? __LSUD_APP_BUILD_ID__ : 'dev';
}

/**
 * Forces the browser's HTTP cache to revalidate `./` and `./index.html` from origin
 * and navigates to a cache-busted same-origin query (`?v=<shortBuildId>`) so even
 * `python3 -m http.server` / LAN static servers serve the new HTML/JS/CSS/l10n
 * while preserving 100% of IndexedDB saves and `localStorage` preferences.
 */
export async function applyUpdateReload(
  newBuildId: string,
  fetchImpl: typeof fetch = fetch,
  loc: Location = window.location,
): Promise<string> {
  try {
    await Promise.allSettled([
      fetchImpl('./', { cache: 'reload' }),
      fetchImpl('./index.html', { cache: 'reload' }),
    ]);
  } catch {
    // Ignore transient prefetch errors and proceed to cache-busted navigation
  }
  const nextUrl = new URL(loc.href);
  const token = (newBuildId || String(Date.now())).slice(-12);
  nextUrl.searchParams.set('v', token);
  const target = nextUrl.toString();
  loc.replace(target);
  return target;
}

/**
 * Polls `./build-meta.json` (`cache: 'no-store'`) across public web, localhost, and LAN
 * static servers so already-running tabs detect newly deployed packages without disrupting play.
 */
export function startUpdateChecker(options: UpdateCheckerOptions): UpdateCheckerController {
  const metaUrl = options.metaUrl ?? './build-meta.json';
  const compiledId = options.compiledAppBuildId ?? getCompiledAppBuildId();
  const pollMs = options.pollIntervalMs ?? 30_000;
  const fetchFn = options.fetchImpl ?? fetch;

  let baselineBuildId: string | null = null;
  let latestUpdate: BuildMetaPayload | null = null;
  let notifiedBuildId: string | null = null;
  let inflight: Promise<{ updated: boolean; meta: BuildMetaPayload | null }> | null = null;

  const checkNow = (): Promise<{ updated: boolean; meta: BuildMetaPayload | null }> => {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const sep = metaUrl.includes('?') ? '&' : '?';
        const res = await fetchFn(`${metaUrl}${sep}_ts=${Date.now()}`, {
          cache: 'no-store',
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (!res.ok) return { updated: false, meta: null };
        const raw = (await res.json()) as Partial<BuildMetaPayload> | null;
        if (!raw || typeof raw.buildId !== 'string' || !raw.buildId.trim()) {
          return { updated: false, meta: null };
        }
        const meta: BuildMetaPayload = {
          version: raw.version,
          buildId: raw.buildId.trim(),
          appBuildId: typeof raw.appBuildId === 'string' ? raw.appBuildId.trim() : undefined,
          contentHash: typeof raw.contentHash === 'string' ? raw.contentHash.trim() : undefined,
          builtAt: typeof raw.builtAt === 'string' ? raw.builtAt.trim() : undefined,
        };

        if (baselineBuildId === null) {
          // If the HTML/JS loaded from heuristic cache is older than `build-meta.json`, catch it immediately!
          if (
            compiledId &&
            compiledId !== 'dev' &&
            meta.appBuildId &&
            meta.appBuildId !== 'dev' &&
            meta.appBuildId !== compiledId
          ) {
            baselineBuildId = compiledId;
            latestUpdate = meta;
            if (notifiedBuildId !== meta.buildId) {
              notifiedBuildId = meta.buildId;
              options.onUpdateAvailable(meta);
            }
            return { updated: true, meta };
          }
          baselineBuildId = meta.buildId;
          return { updated: false, meta };
        }

        if (meta.buildId !== baselineBuildId) {
          latestUpdate = meta;
          if (notifiedBuildId !== meta.buildId) {
            notifiedBuildId = meta.buildId;
            options.onUpdateAvailable(meta);
          }
          return { updated: true, meta };
        }

        return { updated: false, meta };
      } catch {
        return { updated: false, meta: null };
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  };

  const onVisibleOrFocus = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    void checkNow();
  };

  let timer: ReturnType<typeof setInterval> | null = null;
  if (pollMs > 0) {
    timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void checkNow();
    }, pollMs);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibleOrFocus);
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('focus', onVisibleOrFocus);
    window.addEventListener('online', onVisibleOrFocus);
  }

  void checkNow();

  return {
    checkNow,
    getBaselineBuildId: () => baselineBuildId,
    getLatestUpdate: () => latestUpdate,
    stop(): void {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibleOrFocus);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onVisibleOrFocus);
        window.removeEventListener('online', onVisibleOrFocus);
      }
    },
  };
}

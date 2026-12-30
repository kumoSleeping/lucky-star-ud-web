import {
  AUTO_SLOT_CHECKPOINT_NUM,
  AUTO_SLOT_LATEST_NUM,
  type AutoSaveKind,
  type SaveSlotHeader,
  type SaveSlotRecord,
  type SaveStore,
} from './saveStore';

export const PREF_AUTOSAVE_KEY = 'lsud_pref_autosave';
export const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 450;

export type AutoSaveReason =
  | 'step'
  | 'transfer'
  | 'pre_battle'
  | 'event_end'
  | 'menu'
  | 'flush';

export interface AutoSaveEvent {
  kind: AutoSaveKind;
  reason: AutoSaveReason;
  header: SaveSlotHeader;
}

export interface AutoSaveTriggerOptions {
  reason: AutoSaveReason;
  /** Rotate safe pre-transition / pre-battle snapshot into `checkpoint` (`auto-prev`) */
  rotateCheckpoint?: boolean;
  /** Persist immediately instead of waiting on trailing step debounce */
  immediate?: boolean;
  /** True when `$game_system.save_disabled` is active (never overwrite `checkpoint`!) */
  saveDisabled?: boolean;
}

export interface AutoSaveControllerOptions {
  saveStore: SaveStore;
  debounceMs?: number;
  initialEnabled?: boolean;
  onSaved?: (event: AutoSaveEvent) => void;
  onSavesChanged?: () => void;
}

export function readStoredAutoSaveEnabled(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    return localStorage.getItem(PREF_AUTOSAVE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function writeStoredAutoSaveEnabled(enabled: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(PREF_AUTOSAVE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Ignore storage errors
  }
}

function isValidSnapshotRecord(rec: SaveSlotRecord | null | undefined): rec is SaveSlotRecord {
  if (!rec || typeof rec !== 'object' || !rec.header || rec.payload === undefined) {
    return false;
  }
  return Number.isInteger(rec.header.mapId) && rec.header.mapId > 0 && Array.isArray(rec.header.party) && rec.header.party.length > 0;
}

/**
 * Dual-slot modern step-by-step Auto-Save Controller (`latest` + `checkpoint`).
 *
 * - Never touches manual save slots `1..4`.
 * - Coalesces rapid tile walking with a trailing debounce so 60 FPS frame pacing never stutters.
 * - Synchronously flushes pending snapshots to `localStorage` on `visibilitychange` (`hidden`),
 *   `pagehide`, and right before hot-update reloads so sudden tab closes lose 0 steps.
 * - Never overwrites `checkpoint` (`auto-prev`) while `saveDisabled` is true, preventing softlocks.
 */
export class AutoSaveController {
  private readonly saveStore: SaveStore;
  private readonly debounceMs: number;
  private readonly onSaved?: (event: AutoSaveEvent) => void;
  private readonly onSavesChanged?: () => void;

  private enabled: boolean;
  private lastSafeSnapshot: SaveSlotRecord | null = null;
  private pendingLatest: { record: SaveSlotRecord; reason: AutoSaveReason } | null = null;
  private pendingCheckpoint: { record: SaveSlotRecord; reason: AutoSaveReason } | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();
  private lifecycleAttached = false;

  private readonly onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      this.flushSync();
    }
  };

  private readonly onPageHide = (): void => {
    this.flushSync();
  };

  constructor(options: AutoSaveControllerOptions) {
    this.saveStore = options.saveStore;
    this.debounceMs = options.debounceMs ?? DEFAULT_AUTOSAVE_DEBOUNCE_MS;
    this.enabled = options.initialEnabled ?? readStoredAutoSaveEnabled();
    this.onSaved = options.onSaved;
    this.onSavesChanged = options.onSavesChanged;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    if (this.enabled === next) return;
    if (!next) {
      // Flush any already-queued step before turning off
      this.flushSync();
    }
    this.enabled = next;
    writeStoredAutoSaveEnabled(next);
  }

  /**
   * Resets transient session tracking when starting a New Game or loading a different save,
   * while optionally seeding `lastSafeSnapshot` from the loaded clean field state.
   */
  public resetSessionState(seedSafeSnapshot: SaveSlotRecord | null = null): void {
    this.clearDebounceTimer();
    this.pendingLatest = null;
    this.pendingCheckpoint = null;
    this.lastSafeSnapshot = isValidSnapshotRecord(seedSafeSnapshot) ? seedSafeSnapshot : null;
  }

  public getLastSafeSnapshot(): SaveSlotRecord | null {
    return this.lastSafeSnapshot;
  }

  public attachLifecycleListeners(): void {
    if (this.lifecycleAttached) return;
    this.lifecycleAttached = true;
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', this.onPageHide);
    }
  }

  public detachLifecycleListeners(): void {
    if (!this.lifecycleAttached) return;
    this.lifecycleAttached = false;
    this.flushSync();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.onPageHide);
    }
  }

  /**
   * Records a verified clean field/menu snapshot.
   */
  public recordCleanSnapshot(
    rawSnapshot: SaveSlotRecord,
    opts: AutoSaveTriggerOptions,
  ): void {
    if (!isValidSnapshotRecord(rawSnapshot)) {
      return;
    }

    const prevSafe = this.lastSafeSnapshot;
    if (!opts.saveDisabled) {
      this.lastSafeSnapshot = rawSnapshot;
    }

    if (!this.enabled) {
      return;
    }

    const nowIso = rawSnapshot.header.savedAt || new Date().toISOString();
    const latestRecord: SaveSlotRecord = {
      header: {
        ...rawSnapshot.header,
        slot: AUTO_SLOT_LATEST_NUM,
        savedAt: nowIso,
      },
      payload: rawSnapshot.payload,
    };

    // Determine whether `checkpoint` (`auto-prev`) should rotate — NEVER when `saveDisabled` is true!
    if (!opts.saveDisabled) {
      if (opts.rotateCheckpoint) {
        // On map transfer, save the pre-transfer safe snapshot to `checkpoint` (or seed with current if first map);
        // on pre-battle, save the pre-battle clean field snapshot itself to `checkpoint`!
        const checkpointSource =
          opts.reason === 'transfer' && prevSafe ? prevSafe : rawSnapshot;
        this.pendingCheckpoint = {
          record: {
            header: {
              ...checkpointSource.header,
              slot: AUTO_SLOT_CHECKPOINT_NUM,
              savedAt: nowIso,
            },
            payload: checkpointSource.payload,
          },
          reason: opts.reason,
        };
      } else if (!prevSafe) {
        // First clean save of the session: ensure `checkpoint` is also seeded if empty in store
        void this.seedInitialCheckpointIfEmpty(rawSnapshot, nowIso, opts.reason);
      }
    }

    this.pendingLatest = {
      record: latestRecord,
      reason: opts.reason,
    };

    if (opts.immediate || this.debounceMs <= 0) {
      this.clearDebounceTimer();
      this.enqueueAsyncCommit();
    } else {
      this.clearDebounceTimer();
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        this.enqueueAsyncCommit();
      }, this.debounceMs);
    }
  }

  /**
   * Used right before an event-triggered battle (`command_301`) when the interpreter already started:
   * commits the cached pre-event clean field snapshot (`lastSafeSnapshot`) into `checkpoint` & `latest`
   * without capturing any mid-event closure state!
   */
  public commitCachedPreBattleCheckpoint(saveDisabled: boolean): void {
    if (!this.enabled || !this.lastSafeSnapshot) return;
    const snap = this.lastSafeSnapshot;
    const nowIso = new Date().toISOString();
    if (!saveDisabled) {
      this.pendingCheckpoint = {
        record: {
          header: {
            ...snap.header,
            slot: AUTO_SLOT_CHECKPOINT_NUM,
            savedAt: nowIso,
          },
          payload: snap.payload,
        },
        reason: 'pre_battle',
      };
    }
    this.pendingLatest = {
      record: {
        header: {
          ...snap.header,
          slot: AUTO_SLOT_LATEST_NUM,
          savedAt: nowIso,
        },
        payload: snap.payload,
      },
      reason: 'pre_battle',
    };
    this.clearDebounceTimer();
    this.enqueueAsyncCommit();
  }

  /**
   * Synchronously flushes any pending debounced snapshot to `localStorage` + memory
   * (guaranteed before tab unload / page reload) and schedules async IndexedDB sync.
   */
  public flushSync(): boolean {
    this.clearDebounceTimer();
    if (!this.pendingCheckpoint && !this.pendingLatest) {
      return false;
    }
    const cp = this.pendingCheckpoint;
    const lt = this.pendingLatest;
    this.pendingCheckpoint = null;
    this.pendingLatest = null;

    if (cp) {
      const savedCp = this.saveStore.saveAutoSlotSync('checkpoint', cp.record);
      this.onSaved?.({ kind: 'checkpoint', reason: cp.reason, header: savedCp.header });
      this.writeQueue = this.writeQueue
        .then(async () => {
          await this.saveStore.saveAutoSlot('checkpoint', savedCp);
        })
        .catch(() => {});
    }
    if (lt) {
      const savedLt = this.saveStore.saveAutoSlotSync('latest', lt.record);
      this.onSaved?.({ kind: 'latest', reason: lt.reason, header: savedLt.header });
      this.writeQueue = this.writeQueue
        .then(async () => {
          await this.saveStore.saveAutoSlot('latest', savedLt);
        })
        .catch(() => {});
    }
    this.onSavesChanged?.();
    return true;
  }

  public async waitForIdle(): Promise<void> {
    if (this.debounceTimer !== null) {
      this.enqueueAsyncCommit();
    }
    await this.writeQueue;
  }

  private async seedInitialCheckpointIfEmpty(
    snap: SaveSlotRecord,
    nowIso: string,
    reason: AutoSaveReason,
  ): Promise<void> {
    try {
      const existing = await this.saveStore.loadAutoSlot('checkpoint');
      if (!existing && this.enabled) {
        const saved = await this.saveStore.saveAutoSlot('checkpoint', {
          header: {
            ...snap.header,
            slot: AUTO_SLOT_CHECKPOINT_NUM,
            savedAt: nowIso,
          },
          payload: snap.payload,
        });
        this.onSaved?.({ kind: 'checkpoint', reason, header: saved.header });
        this.onSavesChanged?.();
      }
    } catch {
      // Ignore storage seed errors
    }
  }

  private clearDebounceTimer(): void {
    if (this.debounceTimer !== null) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private enqueueAsyncCommit(): void {
    this.clearDebounceTimer();
    const cp = this.pendingCheckpoint;
    const lt = this.pendingLatest;
    this.pendingCheckpoint = null;
    this.pendingLatest = null;
    if (!cp && !lt) return;

    // Write synchronous fallback immediately so a crash/reload 1ms later is already safe!
    const savedCp = cp ? this.saveStore.saveAutoSlotSync('checkpoint', cp.record) : null;
    const savedLt = lt ? this.saveStore.saveAutoSlotSync('latest', lt.record) : null;

    this.writeQueue = this.writeQueue
      .then(async () => {
        if (cp && savedCp) {
          await this.saveStore.saveAutoSlot('checkpoint', savedCp);
          this.onSaved?.({ kind: 'checkpoint', reason: cp.reason, header: savedCp.header });
        }
        if (lt && savedLt) {
          await this.saveStore.saveAutoSlot('latest', savedLt);
          this.onSaved?.({ kind: 'latest', reason: lt.reason, header: savedLt.header });
        }
        this.onSavesChanged?.();
      })
      .catch(() => {
        // Fallback already persisted synchronously; still notify listeners if fallback exists
        if (savedLt && lt) {
          this.onSaved?.({ kind: 'latest', reason: lt.reason, header: savedLt.header });
          this.onSavesChanged?.();
        }
      });
  }
}

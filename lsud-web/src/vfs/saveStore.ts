/**
 * IndexedDB Save Store for RPG Maker VX's 4 Manual Save Slots (`Save1..Save4`)
 * plus Dedicated Dual Modern Auto-Save Slots (`latest` & `checkpoint`),
 * with pure-JSON clone sanitization, synchronous `localStorage` + in-memory
 * dual-write fallback (surviving sudden `pagehide` / refresh), and JSON export/import.
 */

export const MAX_SAVE_SLOTS = 4;
export type AutoSaveKind = 'latest' | 'checkpoint';
export const AUTO_SLOT_LATEST_NUM = 0;
export const AUTO_SLOT_CHECKPOINT_NUM = -1;

const DB_NAME = 'lsud-web-saves';
const DB_VERSION = 1;
const STORE_NAME = 'slots';
const LS_FALLBACK_PREFIX = 'lsud_save_slot_v1_';
const LS_AUTO_FALLBACK_PREFIX = 'lsud_autosave_v1_';

const AUTO_IDB_KEYS: Record<AutoSaveKind, string> = {
  latest: 'auto_latest',
  checkpoint: 'auto_checkpoint',
};

export interface SavePartyMemberSummary {
  actorId: number;
  name: string;
  level: number;
  characterName: string;
  characterIndex: number;
  faceName?: string;
  faceIndex?: number;
}

export interface SaveSlotHeader {
  slot: number;
  savedAt: string;
  playtimeSec: number;
  mapId: number;
  mapName: string;
  gold: number;
  party: SavePartyMemberSummary[];
  version: number;
}

export interface SaveSlotRecord<TPayload = unknown> {
  header: SaveSlotHeader;
  payload: TPayload;
}

export interface AutoSaveHeaders {
  latest: SaveSlotHeader | null;
  checkpoint: SaveSlotHeader | null;
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function sanitizeForStorage<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

function parseSavedTimestamp(savedAt: string | undefined): number {
  const ts = Date.parse(savedAt || '');
  return Number.isFinite(ts) ? ts : 0;
}

function autoKindToSlotNum(kind: AutoSaveKind): number {
  return kind === 'latest' ? AUTO_SLOT_LATEST_NUM : AUTO_SLOT_CHECKPOINT_NUM;
}

export class SaveStore {
  private readonly dbName: string;
  private memoryStore = new Map<number, SaveSlotRecord>();
  private autoMemoryStore = new Map<AutoSaveKind, SaveSlotRecord>();
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = DB_NAME) {
    this.dbName = dbName;
  }

  private lsKey(slot: number): string {
    return `${this.dbName}:${LS_FALLBACK_PREFIX}${slot}`;
  }

  private autoLsKey(kind: AutoSaveKind): string {
    return `${this.dbName}:${LS_AUTO_FALLBACK_PREFIX}${kind}`;
  }

  private writeLocalFallback(slot: number, record: SaveSlotRecord): void {
    this.memoryStore.set(slot, record);
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.lsKey(slot), JSON.stringify(record));
    } catch {
      // Ignore localStorage quota limits when IndexedDB succeeded
    }
  }

  private readLocalFallback<TPayload = unknown>(slot: number): SaveSlotRecord<TPayload> | null {
    const mem = this.memoryStore.get(slot);
    if (mem) return mem as SaveSlotRecord<TPayload>;
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(this.lsKey(slot));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SaveSlotRecord<TPayload>;
      if (parsed && parsed.header && parsed.payload !== undefined) {
        this.memoryStore.set(slot, parsed);
        return parsed;
      }
    } catch {
      // Ignore malformed fallback data
    }
    return null;
  }

  private deleteLocalFallback(slot: number): void {
    this.memoryStore.delete(slot);
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.removeItem(this.lsKey(slot));
    } catch {
      // Ignore storage errors
    }
  }

  private writeAutoLocalFallback(kind: AutoSaveKind, record: SaveSlotRecord): void {
    this.autoMemoryStore.set(kind, record);
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(this.autoLsKey(kind), JSON.stringify(record));
    } catch {
      // Ignore localStorage quota limits when IndexedDB succeeded
    }
  }

  private readAutoLocalFallback<TPayload = unknown>(kind: AutoSaveKind): SaveSlotRecord<TPayload> | null {
    const mem = this.autoMemoryStore.get(kind);
    if (mem) return mem as SaveSlotRecord<TPayload>;
    if (typeof localStorage === 'undefined') return null;
    try {
      const raw = localStorage.getItem(this.autoLsKey(kind));
      if (!raw) return null;
      const parsed = JSON.parse(raw) as SaveSlotRecord<TPayload>;
      if (parsed && parsed.header && parsed.payload !== undefined) {
        this.autoMemoryStore.set(kind, parsed);
        return parsed;
      }
    } catch {
      // Ignore malformed fallback data
    }
    return null;
  }

  private deleteAutoLocalFallback(kind: AutoSaveKind): void {
    this.autoMemoryStore.delete(kind);
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.removeItem(this.autoLsKey(kind));
    } catch {
      // Ignore storage errors
    }
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    const p = new Promise<IDBDatabase>((resolve, reject) => {
      let req: IDBOpenDBRequest;
      try {
        req = indexedDB.open(this.dbName, DB_VERSION);
      } catch (err) {
        reject(err);
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          if (this.dbPromise === p) this.dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
      req.onblocked = () => reject(new Error('IndexedDB open blocked'));
    }).catch((err) => {
      if (this.dbPromise === p) {
        this.dbPromise = null;
      }
      throw err;
    });
    this.dbPromise = p;
    return p;
  }

  private assertSlot(slot: number): void {
    if (!Number.isInteger(slot) || slot < 1 || slot > MAX_SAVE_SLOTS) {
      throw new RangeError(`Save slot must be an integer in 1..${MAX_SAVE_SLOTS}, got ${slot}`);
    }
  }

  private assertAutoKind(kind: AutoSaveKind): void {
    if (kind !== 'latest' && kind !== 'checkpoint') {
      throw new RangeError(`Auto-save kind must be 'latest' or 'checkpoint', got ${String(kind)}`);
    }
  }

  public async saveSlot<TPayload>(slot: number, record: SaveSlotRecord<TPayload>): Promise<void> {
    this.assertSlot(slot);
    void this.requestPersistentStorage();
    const normalized = sanitizeForStorage<SaveSlotRecord<TPayload>>({
      header: { ...record.header, slot, savedAt: record.header.savedAt || new Date().toISOString() },
      payload: record.payload,
    });

    this.writeLocalFallback(slot, normalized);

    if (!isIndexedDbAvailable()) {
      return;
    }

    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(normalized, slot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write transaction error'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write transaction aborted'));
      });
    } catch (err) {
      this.dbPromise = null;
      // Verify fallback actually persisted before swallowing IndexedDB failure
      if (!this.readLocalFallback(slot)) {
        throw err;
      }
    }
  }

  /**
   * Synchronously sanitizes and writes an auto-save slot to memory + `localStorage`
   * so sudden `pagehide` / `visibilitychange` / reload flushes complete before unload.
   */
  public saveAutoSlotSync<TPayload>(
    kind: AutoSaveKind,
    record: SaveSlotRecord<TPayload>,
  ): SaveSlotRecord<TPayload> {
    this.assertAutoKind(kind);
    const slotNum = autoKindToSlotNum(kind);
    const normalized = sanitizeForStorage<SaveSlotRecord<TPayload>>({
      header: {
        ...record.header,
        slot: slotNum,
        savedAt: record.header.savedAt || new Date().toISOString(),
      },
      payload: record.payload,
    });
    this.writeAutoLocalFallback(kind, normalized);
    return normalized;
  }

  public async saveAutoSlot<TPayload>(
    kind: AutoSaveKind,
    record: SaveSlotRecord<TPayload>,
  ): Promise<SaveSlotRecord<TPayload>> {
    const normalized = this.saveAutoSlotSync(kind, record);
    if (!isIndexedDbAvailable()) {
      return normalized;
    }
    const idbKey = AUTO_IDB_KEYS[kind];
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(normalized, idbKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB auto-save write error'));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB auto-save write aborted'));
      });
    } catch (err) {
      this.dbPromise = null;
      if (!this.readAutoLocalFallback(kind)) {
        throw err;
      }
    }
    return normalized;
  }

  public async loadAutoSlot<TPayload = unknown>(
    kind: AutoSaveKind,
  ): Promise<SaveSlotRecord<TPayload> | null> {
    this.assertAutoKind(kind);
    const fromLs = this.readAutoLocalFallback<TPayload>(kind);
    if (!isIndexedDbAvailable()) {
      return fromLs;
    }

    const idbKey = AUTO_IDB_KEYS[kind];
    try {
      const db = await this.openDb();
      const fromIdb = await new Promise<SaveSlotRecord<TPayload> | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(idbKey);
        req.onsuccess = () => resolve((req.result as SaveSlotRecord<TPayload> | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB auto-save read failed'));
      });

      if (fromIdb && fromLs) {
        // If a synchronous `pagehide` flush wrote a newer snapshot to `localStorage` before IDB finished, prefer the newer one!
        if (parseSavedTimestamp(fromLs.header?.savedAt) > parseSavedTimestamp(fromIdb.header?.savedAt)) {
          this.autoMemoryStore.set(kind, fromLs);
          return fromLs;
        }
      }
      if (fromIdb) {
        this.autoMemoryStore.set(kind, fromIdb);
        return fromIdb;
      }
    } catch {
      this.dbPromise = null;
    }
    return fromLs;
  }

  public async deleteAutoSlot(kind: AutoSaveKind): Promise<void> {
    this.assertAutoKind(kind);
    this.deleteAutoLocalFallback(kind);
    if (!isIndexedDbAvailable()) {
      return;
    }
    const idbKey = AUTO_IDB_KEYS[kind];
    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(idbKey);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB auto-save delete failed'));
      });
    } catch {
      this.dbPromise = null;
    }
  }

  public async listAutoSlots(): Promise<AutoSaveHeaders> {
    const [latest, checkpoint] = await Promise.all([
      this.loadAutoSlot('latest'),
      this.loadAutoSlot('checkpoint'),
    ]);
    return {
      latest: latest?.header ?? null,
      checkpoint: checkpoint?.header ?? null,
    };
  }

  public async loadSlot<TPayload = unknown>(slot: number): Promise<SaveSlotRecord<TPayload> | null> {
    this.assertSlot(slot);
    if (!isIndexedDbAvailable()) {
      return this.readLocalFallback<TPayload>(slot);
    }

    try {
      const db = await this.openDb();
      const fromIdb = await new Promise<SaveSlotRecord<TPayload> | null>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(slot);
        req.onsuccess = () => resolve((req.result as SaveSlotRecord<TPayload> | undefined) ?? null);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
      });
      if (fromIdb) {
        this.memoryStore.set(slot, fromIdb);
        return fromIdb;
      }
    } catch {
      this.dbPromise = null;
    }
    return this.readLocalFallback<TPayload>(slot);
  }

  public async deleteSlot(slot: number): Promise<void> {
    this.assertSlot(slot);
    this.deleteLocalFallback(slot);
    if (!isIndexedDbAvailable()) {
      return;
    }

    try {
      const db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(slot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
      });
    } catch {
      this.dbPromise = null;
    }
  }

  public async listSlots(maxSlots = MAX_SAVE_SLOTS): Promise<(SaveSlotHeader | null)[]> {
    const count = Math.max(1, Math.min(MAX_SAVE_SLOTS, maxSlots | 0));
    const result: (SaveSlotHeader | null)[] = new Array(count).fill(null);

    if (isIndexedDbAvailable()) {
      try {
        const db = await this.openDb();
        const all = await new Promise<Array<{ key: number; val: SaveSlotRecord }>>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const store = tx.objectStore(STORE_NAME);
          const out: Array<{ key: number; val: SaveSlotRecord }> = [];
          const cursorReq = store.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (cursor) {
              out.push({ key: Number(cursor.key), val: cursor.value as SaveSlotRecord });
              cursor.continue();
            } else {
              resolve(out);
            }
          };
          cursorReq.onerror = () => reject(cursorReq.error ?? new Error('IndexedDB cursor failed'));
        });

        for (const item of all) {
          if (item.key >= 1 && item.key <= count && item.val?.header) {
            result[item.key - 1] = item.val.header;
            this.memoryStore.set(item.key, item.val);
          }
        }
      } catch {
        this.dbPromise = null;
      }
    }

    for (let i = 1; i <= count; i++) {
      if (!result[i - 1]) {
        result[i - 1] = this.readLocalFallback(i)?.header ?? null;
      }
    }
    return result;
  }

  public async hasAnySave(): Promise<boolean> {
    const [headers, autos] = await Promise.all([
      this.listSlots(MAX_SAVE_SLOTS),
      this.listAutoSlots(),
    ]);
    return headers.some((h) => h !== null) || autos.latest !== null || autos.checkpoint !== null;
  }

  public async exportSlotJson(slot: number): Promise<string | null> {
    const rec = await this.loadSlot(slot);
    if (!rec) return null;
    return JSON.stringify(
      {
        format: 'lsud-web-save',
        schemaVersion: 1,
        ...rec,
      },
      null,
      2,
    );
  }

  public async importSlotJson(slot: number, jsonText: string): Promise<SaveSlotRecord> {
    this.assertSlot(slot);
    const parsed = JSON.parse(jsonText) as Partial<SaveSlotRecord> & { format?: string };
    if (!parsed || typeof parsed !== 'object' || !parsed.header || parsed.payload === undefined) {
      throw new Error('Invalid LSUD save JSON payload');
    }
    const record: SaveSlotRecord = {
      header: {
        ...parsed.header,
        slot,
      },
      payload: parsed.payload,
    };
    await this.saveSlot(slot, record);
    return record;
  }

  public async requestPersistentStorage(): Promise<{ supported: boolean; persisted: boolean }> {
    if (typeof navigator === 'undefined' || !navigator.storage) {
      return { supported: false, persisted: false };
    }
    try {
      if (typeof navigator.storage.persisted === 'function') {
        const already = await navigator.storage.persisted();
        if (already) return { supported: true, persisted: true };
      }
      if (typeof navigator.storage.persist === 'function') {
        const granted = await navigator.storage.persist();
        return { supported: true, persisted: Boolean(granted) };
      }
      return { supported: false, persisted: false };
    } catch {
      return { supported: true, persisted: false };
    }
  }

  public async exportAllSlotsJson(): Promise<string> {
    const slots: Record<number, SaveSlotRecord> = {};
    for (let s = 1; s <= MAX_SAVE_SLOTS; s++) {
      const rec = await this.loadSlot(s);
      if (rec) slots[s] = rec;
    }
    const [latest, checkpoint] = await Promise.all([
      this.loadAutoSlot('latest'),
      this.loadAutoSlot('checkpoint'),
    ]);
    const autoSlots: Partial<Record<AutoSaveKind, SaveSlotRecord>> = {};
    if (latest) autoSlots.latest = latest;
    if (checkpoint) autoSlots.checkpoint = checkpoint;

    return JSON.stringify(
      {
        format: 'lsud-web-save-bundle',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        slots,
        ...(Object.keys(autoSlots).length > 0 ? { autoSlots } : {}),
      },
      null,
      2,
    );
  }

  public async importAllSlotsJson(jsonText: string): Promise<number> {
    const parsed = JSON.parse(jsonText) as {
      format?: string;
      slots?: Record<string, SaveSlotRecord>;
      autoSlots?: Partial<Record<AutoSaveKind, SaveSlotRecord>>;
      header?: SaveSlotHeader;
      payload?: unknown;
    };
    if (
      parsed &&
      parsed.format === 'lsud-web-save-bundle' &&
      ((parsed.slots && typeof parsed.slots === 'object') ||
        (parsed.autoSlots && typeof parsed.autoSlots === 'object'))
    ) {
      let count = 0;
      if (parsed.slots && typeof parsed.slots === 'object') {
        for (const [k, rec] of Object.entries(parsed.slots)) {
          const slot = Number(k);
          if (
            Number.isInteger(slot) &&
            slot >= 1 &&
            slot <= MAX_SAVE_SLOTS &&
            rec &&
            typeof rec === 'object' &&
            rec.header &&
            rec.payload !== undefined
          ) {
            await this.saveSlot(slot, rec);
            count++;
          }
        }
      }
      if (parsed.autoSlots && typeof parsed.autoSlots === 'object') {
        for (const kind of ['latest', 'checkpoint'] as const) {
          const rec = parsed.autoSlots[kind];
          if (rec && typeof rec === 'object' && rec.header && rec.payload !== undefined) {
            await this.saveAutoSlot(kind, rec);
            count++;
          }
        }
      }
      if (count === 0) {
        throw new Error('备份文件中没有有效的存档槽位');
      }
      return count;
    }
    if (parsed && parsed.header && parsed.payload !== undefined) {
      if (parsed.header.slot === AUTO_SLOT_LATEST_NUM) {
        await this.saveAutoSlot('latest', { header: parsed.header, payload: parsed.payload });
        return 1;
      }
      if (parsed.header.slot === AUTO_SLOT_CHECKPOINT_NUM) {
        await this.saveAutoSlot('checkpoint', { header: parsed.header, payload: parsed.payload });
        return 1;
      }
      const slot = parsed.header.slot >= 1 && parsed.header.slot <= MAX_SAVE_SLOTS ? parsed.header.slot : 1;
      await this.saveSlot(slot, { header: parsed.header, payload: parsed.payload });
      return 1;
    }
    throw new Error('Unrecognized LSUD save JSON format');
  }

  public async triggerAllSavesDownload(): Promise<void> {
    if (!(await this.hasAnySave())) {
      throw new Error(
        '当前自动存档与 1~4 号游戏存档槽均为空，尚未写入任何存档记录。请先开始游戏走动触发自动存档，或在地图菜单选择「存档」后再导出备份文件。',
      );
    }
    const json = await this.exportAllSlotsJson();
    if (typeof document === 'undefined') return;
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = `lsud-saves-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  public async triggerJsonDownload(slot: number): Promise<boolean> {
    const json = await this.exportSlotJson(slot);
    if (!json || typeof document === 'undefined') return false;
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = `lsud-save-slot-${String(slot).padStart(2, '0')}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return true;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

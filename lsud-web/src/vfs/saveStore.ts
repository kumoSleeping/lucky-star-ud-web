/**
 * IndexedDB Save Store for RPG Maker VX's 4 Save Slots (`Save1..Save4`)
 * with pure-JSON clone sanitization, automatic `localStorage` + in-memory
 * fallback if IndexedDB is blocked or fails, and JSON export/import helpers.
 */

export const MAX_SAVE_SLOTS = 4;
const DB_NAME = 'lsud-web-saves';
const DB_VERSION = 1;
const STORE_NAME = 'slots';
const LS_FALLBACK_PREFIX = 'lsud_save_slot_v1_';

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

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function sanitizeForStorage<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

export class SaveStore {
  private readonly dbName: string;
  private memoryStore = new Map<number, SaveSlotRecord>();
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = DB_NAME) {
    this.dbName = dbName;
  }

  private lsKey(slot: number): string {
    return `${this.dbName}:${LS_FALLBACK_PREFIX}${slot}`;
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
    const headers = await this.listSlots(MAX_SAVE_SLOTS);
    return headers.some((h) => h !== null);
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
    return JSON.stringify(
      {
        format: 'lsud-web-save-bundle',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        slots,
      },
      null,
      2,
    );
  }

  public async importAllSlotsJson(jsonText: string): Promise<number> {
    const parsed = JSON.parse(jsonText) as {
      format?: string;
      slots?: Record<string, SaveSlotRecord>;
      header?: SaveSlotHeader;
      payload?: unknown;
    };
    if (parsed && parsed.format === 'lsud-web-save-bundle' && parsed.slots && typeof parsed.slots === 'object') {
      let count = 0;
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
      if (count === 0) {
        throw new Error('备份文件中没有有效的存档槽位（1~4）');
      }
      return count;
    }
    if (parsed && parsed.header && parsed.payload !== undefined) {
      const slot = parsed.header.slot >= 1 && parsed.header.slot <= MAX_SAVE_SLOTS ? parsed.header.slot : 1;
      await this.saveSlot(slot, { header: parsed.header, payload: parsed.payload });
      return 1;
    }
    throw new Error('Unrecognized LSUD save JSON format');
  }

  public async triggerAllSavesDownload(): Promise<void> {
    const headers = await this.listSlots(MAX_SAVE_SLOTS);
    if (!headers.some((h) => h !== null)) {
      throw new Error(
        '当前 4 个游戏存档槽均为空，尚未写入任何存档。请先在地图画面打开菜单（X / Esc）选择「存档」保存到槽位 1~4（或点击上方「打开游戏内存档界面」），再导出备份文件。',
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

/**
 * IndexedDB Save Store for RPG Maker VX's 4 Save Slots (`Save1..Save4`)
 * with JSON export/import helpers and an automatic in-memory fallback when
 * running in headless environments without `indexedDB`.
 */

export const MAX_SAVE_SLOTS = 4;
const DB_NAME = 'lsud-web-saves';
const DB_VERSION = 1;
const STORE_NAME = 'slots';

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

export class SaveStore {
  private readonly dbName: string;
  private memoryStore = new Map<number, SaveSlotRecord>();
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(dbName = DB_NAME) {
    this.dbName = dbName;
  }

  private openDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(this.dbName, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.dbPromise;
  }

  private assertSlot(slot: number): void {
    if (!Number.isInteger(slot) || slot < 1 || slot > MAX_SAVE_SLOTS) {
      throw new RangeError(`Save slot must be an integer in 1..${MAX_SAVE_SLOTS}, got ${slot}`);
    }
  }

  public async saveSlot<TPayload>(slot: number, record: SaveSlotRecord<TPayload>): Promise<void> {
    this.assertSlot(slot);
    void this.requestPersistentStorage();
    const normalized: SaveSlotRecord<TPayload> = {
      header: { ...record.header, slot, savedAt: record.header.savedAt || new Date().toISOString() },
      payload: record.payload,
    };

    if (!isIndexedDbAvailable()) {
      this.memoryStore.set(slot, normalized);
      return;
    }

    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(normalized, slot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async loadSlot<TPayload = unknown>(slot: number): Promise<SaveSlotRecord<TPayload> | null> {
    this.assertSlot(slot);
    if (!isIndexedDbAvailable()) {
      return (this.memoryStore.get(slot) as SaveSlotRecord<TPayload> | undefined) ?? null;
    }

    const db = await this.openDb();
    return await new Promise<SaveSlotRecord<TPayload> | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(slot);
      req.onsuccess = () => resolve((req.result as SaveSlotRecord<TPayload> | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  public async deleteSlot(slot: number): Promise<void> {
    this.assertSlot(slot);
    if (!isIndexedDbAvailable()) {
      this.memoryStore.delete(slot);
      return;
    }

    const db = await this.openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(slot);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  public async listSlots(maxSlots = MAX_SAVE_SLOTS): Promise<(SaveSlotHeader | null)[]> {
    const count = Math.max(1, Math.min(MAX_SAVE_SLOTS, maxSlots | 0));
    const result: (SaveSlotHeader | null)[] = new Array(count).fill(null);

    if (!isIndexedDbAvailable()) {
      for (let i = 1; i <= count; i++) {
        result[i - 1] = this.memoryStore.get(i)?.header ?? null;
      }
      return result;
    }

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
      cursorReq.onerror = () => reject(cursorReq.error);
    });

    for (const item of all) {
      if (item.key >= 1 && item.key <= count) {
        result[item.key - 1] = item.val.header;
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

  /**
   * Requests durable storage (`navigator.storage.persist()`) to prevent browser
   * eviction (e.g. Safari ITP 7-day cap when supported).
   */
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

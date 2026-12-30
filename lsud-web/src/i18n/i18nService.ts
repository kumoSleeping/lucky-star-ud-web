import type {
  AnnotationDatabase,
  AnnotationEntry,
  AnnotationMode,
  I18nBridge,
  LocaleCode,
  TranslationPatchFile,
  TranslationPatchItem,
} from './types';

export interface I18nServiceOptions {
  baseUrl?: string; // e.g. './l10n' or '/__l10n'
  initialLocale?: LocaleCode;
  initialAnnotationMode?: AnnotationMode;
}

const PROGRESS_STORAGE_KEY = 'lsud_annotation_progress_v1';

interface MapManifestFile {
  version?: string;
  completed_maps?: string[];
}

/**
 * Extracts canonical lookup keys from an annotation `ref` or runtime context key
 * so that gameplay hooks (skills, items, weapons, armors, enemies, states, actors,
 * classes, map names, pictures, parallaxes, animations, and BGMs) seamlessly match
 * all 76 annotations and unlock their spoilers when encountered.
 */
export function extractRefLookupKeys(rawRef: string): string[] {
  const ref = rawRef.trim();
  if (!ref) return [];
  const keys = new Set<string>([ref]);

  // DB:<Table>:<ID>[:<field>]
  const dbMatch = /^(DB:(?:Skills|Items|Weapons|Armors|Enemies|States|Actors|Classes):\d+)(?::.+)?$/.exec(ref);
  if (dbMatch) {
    keys.add(dbMatch[1]!);
  }

  // MAPINFO:<ID>[:<field>]
  const mapInfoMatch = /^(MAPINFO:\d+)(?::.+)?$/.exec(ref);
  if (mapInfoMatch) {
    keys.add(mapInfoMatch[1]!);
  }

  // GRAPHIC:<Folder>/<Name>[.ext]
  const graphicMatch = /^GRAPHIC:(.+?)(?:\.(?:png|jpg|jpeg|webp))?$/i.exec(ref);
  if (graphicMatch) {
    const clean = graphicMatch[1]!.replace(/\\/g, '/').replace(/^Graphics\//i, '');
    keys.add(`GRAPHIC:${clean.toLowerCase()}`);
  }

  // AUDIO:<Folder>/<Name>[.ext]
  const audioMatch = /^AUDIO:(.+?)(?:\.(?:mp3|wav|ogg|opus|mid))?$/i.exec(ref);
  if (audioMatch) {
    const clean = audioMatch[1]!.replace(/\\/g, '/').replace(/^Audio\//i, '');
    keys.add(`AUDIO:${clean.toLowerCase()}`);
  }

  return Array.from(keys);
}

/**
 * Runtime Localization & 2008 Cultural Annotation Service.
 *
 * Consumes Shiori's deterministic ID-keyed patch files:
 * - `translations/db_zh.json` (`DB:<Table>:<ID>:<field>`, `SYS:term:<key>`, `SYS:element:<idx>`, `MAPINFO:<id>:name`)
 * - `translations/ce_tr_scripts_zh.json` (`CE<NNN>:C<CCCC>`, `TR<NNN>:P<p>:C<CCCC>`, `SCRIPT:<idx>:L<line>`)
 * - `translations/maps/Map<NNN>_zh.json` (`Map<NNN>:E<EEE>:P<p>:C<CCCC>`)
 * - `annotations/master_annotations.json` (`AN-XXXX` with `refs: [...]`)
 *
 * Never mutates raw `RPG::*` database `@note` fields or internal script tags!
 */
export class I18nService implements I18nBridge {
  private _locale: LocaleCode;
  private _annotationMode: AnnotationMode;
  private baseUrl: string;

  private patchEntries = new Map<string, TranslationPatchItem>();
  private loadedMaps = new Set<number>();
  private pendingMaps = new Map<number, Promise<void>>();
  private knownTranslatedMapFiles: Set<string> | null = null;

  private annotationsById = new Map<string, AnnotationEntry>();
  private annotationsByRef = new Map<string, AnnotationEntry[]>();
  private audioPrefixAnnotations: Array<{ prefix: string; entry: AnnotationEntry }> = [];
  private seenAnnotationIds = new Set<string>();
  private visitedMaps = new Set<number>();
  private encounteredKeys = new Set<string>();

  private activeContextKeys: string[] = [];
  private currentMapId = 0;
  private listeners = new Set<() => void>();

  constructor(options: I18nServiceOptions = {}) {
    this.baseUrl = (options.baseUrl ?? './l10n').replace(/\/+$/, '');
    this._locale = options.initialLocale ?? 'zh-CN';
    this._annotationMode = options.initialAnnotationMode ?? 'all';
    this.restorePersistedProgress();
  }

  private restorePersistedProgress(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        seen?: string[];
        maps?: number[];
        keys?: string[];
      };
      if (Array.isArray(parsed.seen)) {
        for (const id of parsed.seen) this.seenAnnotationIds.add(String(id));
      }
      if (Array.isArray(parsed.maps)) {
        for (const m of parsed.maps) {
          const n = Number(m);
          if (Number.isInteger(n) && n > 0) this.visitedMaps.add(n);
        }
      }
      if (Array.isArray(parsed.keys)) {
        for (const k of parsed.keys) this.encounteredKeys.add(String(k));
      }
    } catch {
      // Ignore storage read errors
    }
  }

  private persistProgress(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const payload = JSON.stringify({
        seen: Array.from(this.seenAnnotationIds),
        maps: Array.from(this.visitedMaps),
        keys: Array.from(this.encounteredKeys),
      });
      localStorage.setItem(PROGRESS_STORAGE_KEY, payload);
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  get locale(): LocaleCode {
    return this._locale;
  }

  get annotationMode(): AnnotationMode {
    return this._annotationMode;
  }

  public setLocale(locale: LocaleCode): void {
    if (this._locale === locale) return;
    this._locale = locale;
    this.emitChange();
  }

  public setAnnotationMode(mode: AnnotationMode): void {
    if (this._annotationMode === mode) return;
    this._annotationMode = mode;
    this.emitChange();
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emitChange(): void {
    for (const fn of this.listeners) {
      fn();
    }
  }

  private async fetchJsonOrNull<T>(relPath: string): Promise<T | null> {
    try {
      const res = await fetch(`${this.baseUrl}/${relPath}`, { cache: 'no-cache' });
      if (!res.ok) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  }

  public ingestPatchFile(patch: TranslationPatchFile | null): void {
    if (!patch || !patch.entries) return;
    for (const [key, item] of Object.entries(patch.entries)) {
      this.patchEntries.set(key, item);
    }
  }

  public ingestAnnotationDb(db: AnnotationDatabase | null): void {
    if (!db || !Array.isArray(db.entries)) return;
    this.annotationsById.clear();
    this.annotationsByRef.clear();
    this.audioPrefixAnnotations = [];

    for (const entry of db.entries) {
      this.annotationsById.set(entry.id, entry);
      for (const ref of entry.refs ?? []) {
        for (const lookupKey of extractRefLookupKeys(ref)) {
          const list = this.annotationsByRef.get(lookupKey) ?? [];
          if (!list.some((x) => x.id === entry.id)) {
            list.push(entry);
          }
          this.annotationsByRef.set(lookupKey, list);

          if (lookupKey.startsWith('AUDIO:')) {
            this.audioPrefixAnnotations.push({ prefix: lookupKey, entry });
          }
        }
      }
    }
  }

  /**
   * Loads core DB, CommonEvents/Troops/Scripts translations, map manifest, and Master Annotations.
   */
  public async init(): Promise<void> {
    const [dbZh, ceTrScriptsZh, masterAnn, mapManifest] = await Promise.all([
      this.fetchJsonOrNull<TranslationPatchFile>('translations/db_zh.json'),
      this.fetchJsonOrNull<TranslationPatchFile>('translations/ce_tr_scripts_zh.json'),
      this.fetchJsonOrNull<AnnotationDatabase>('annotations/master_annotations.json'),
      this.fetchJsonOrNull<MapManifestFile>('translations/maps/manifest.json'),
    ]);
    if (mapManifest && Array.isArray(mapManifest.completed_maps)) {
      this.knownTranslatedMapFiles = new Set(mapManifest.completed_maps);
    }
    this.ingestPatchFile(dbZh);
    this.ingestPatchFile(ceTrScriptsZh);
    this.ingestAnnotationDb(masterAnn);
    this.emitChange();
  }

  /**
   * Preloads a map's translation patch (`translations/maps/MapNNN_zh.json`) on map entry.
   * Uses `translations/maps/manifest.json` when available so untranslated maps never 404.
   */
  public async preloadMap(mapId: number): Promise<void> {
    if (mapId <= 0) return;
    this.visitedMaps.add(mapId);
    this.encounteredKeys.add(`MAPINFO:${mapId}`);
    if (this.loadedMaps.has(mapId)) {
      this.persistProgress();
      return;
    }
    const inflight = this.pendingMaps.get(mapId);
    if (inflight) return inflight;

    const padded = String(mapId).padStart(3, '0');
    const fileName = `Map${padded}_zh.json`;

    if (this.knownTranslatedMapFiles && !this.knownTranslatedMapFiles.has(fileName)) {
      this.loadedMaps.add(mapId);
      this.persistProgress();
      return;
    }

    const task = (async () => {
      const patch =
        (await this.fetchJsonOrNull<TranslationPatchFile>(`translations/maps/${fileName}`)) ??
        (this.knownTranslatedMapFiles
          ? null
          : await this.fetchJsonOrNull<TranslationPatchFile>(`translations/maps/Map${padded}.json`));
      this.ingestPatchFile(patch);
      this.loadedMaps.add(mapId);
      this.pendingMaps.delete(mapId);
      this.persistProgress();
      this.emitChange();
    })();

    this.pendingMaps.set(mapId, task);
    return task;
  }

  public translateField(key: string, fallbackJa: string): string {
    if (this._locale === 'ja') return fallbackJa;
    const item = this.patchEntries.get(key);
    if (!item) return fallbackJa;
    if (typeof item.zh === 'string') return item.zh;
    if (Array.isArray(item.zh)) return item.zh.join('\n');
    return fallbackJa;
  }

  public translateLines(key: string, fallbackJaLines: string[]): string[] {
    if (this._locale === 'ja') return fallbackJaLines;
    const item = this.patchEntries.get(key);
    if (!item) return fallbackJaLines;
    if (Array.isArray(item.zh)) return item.zh;
    if (typeof item.zh === 'string') return item.zh.split('\n');
    return fallbackJaLines;
  }

  public recordEncountered(keys: string[], currentMapId?: number): void {
    let changed = false;
    if (currentMapId !== undefined && currentMapId > 0) {
      this.currentMapId = currentMapId;
      if (!this.visitedMaps.has(currentMapId)) {
        this.visitedMaps.add(currentMapId);
        changed = true;
      }
      const mk = `MAPINFO:${currentMapId}`;
      if (!this.encounteredKeys.has(mk)) {
        this.encounteredKeys.add(mk);
        changed = true;
      }
    }
    for (const rawKey of keys) {
      for (const lk of extractRefLookupKeys(rawKey)) {
        if (!this.encounteredKeys.has(lk)) {
          this.encounteredKeys.add(lk);
          changed = true;
        }
      }
    }
    if (changed) {
      this.persistProgress();
    }
  }

  public notifyActiveContext(keys: string[], currentMapId?: number): void {
    this.recordEncountered(keys, currentMapId);
    this.activeContextKeys = keys;
    this.emitChange();
  }

  public getAnnotationsForKey(key: string): AnnotationEntry[] {
    const out: AnnotationEntry[] = [];
    const pushUnique = (entry: AnnotationEntry): void => {
      if (!out.some((e) => e.id === entry.id)) {
        out.push(entry);
      }
    };

    for (const lk of extractRefLookupKeys(key)) {
      for (const d of this.annotationsByRef.get(lk) ?? []) {
        pushUnique(d);
      }
      if (lk.startsWith('AUDIO:')) {
        for (const { prefix, entry } of this.audioPrefixAnnotations) {
          if (lk.startsWith(prefix)) {
            pushUnique(entry);
          }
        }
      }

    }

    return out;
  }

  /**
   * Returns annotations matching the current active dialogue / skill / item / enemy / map / graphic context,
   * filtered according to `annotationMode` (`off` | `first_seen` | `all`).
   */
  public getActiveContextSignature(): string {
    return `${this.currentMapId}::${this.activeContextKeys.join('|')}`;
  }

  public isAnnotationSeen(id: string): boolean {
    return this.seenAnnotationIds.has(id);
  }

  public getUnfilteredActiveAnnotations(): AnnotationEntry[] {
    const collected: AnnotationEntry[] = [];
    for (const key of this.activeContextKeys) {
      for (const ann of this.getAnnotationsForKey(key)) {
        if (!collected.some((c) => c.id === ann.id)) {
          collected.push(ann);
        }
      }
    }
    return collected;
  }

  public getActiveAnnotations(): AnnotationEntry[] {
    if (this._annotationMode === 'off') return [];
    const collected: AnnotationEntry[] = [];
    for (const key of this.activeContextKeys) {
      for (const ann of this.getAnnotationsForKey(key)) {
        if (!collected.some((c) => c.id === ann.id)) {
          if (this._annotationMode === 'first_seen' && this.seenAnnotationIds.has(ann.id)) {
            continue;
          }
          collected.push(ann);
        }
      }
    }
    return collected;
  }

  public markAnnotationSeen(id: string): void {
    if (!this.seenAnnotationIds.has(id)) {
      this.seenAnnotationIds.add(id);
      this.persistProgress();
    }
  }

  public getAllAnnotations(): AnnotationEntry[] {
    return Array.from(this.annotationsById.values());
  }

  /**
   * Unlocks spoiler annotations once ANY of their referenced maps, battles/enemies,
   * skills, items/equipment, troop events, parallaxes/pictures, or audio tracks
   * have been encountered by the player.
   */
  public isSpoilerUnlocked(entry: AnnotationEntry): boolean {
    if (!entry.spoiler) return true;
    if (this.seenAnnotationIds.has(entry.id)) return true;

    for (const ref of entry.refs ?? []) {
      const mapEventMatch = /^Map(\d{3}):/.exec(ref);
      if (mapEventMatch && this.visitedMaps.has(Number(mapEventMatch[1]))) {
        return true;
      }
      const mapInfoMatch = /^MAPINFO:(\d+)/.exec(ref);
      if (mapInfoMatch && this.visitedMaps.has(Number(mapInfoMatch[1]))) {
        return true;
      }
      for (const lk of extractRefLookupKeys(ref)) {
        if (this.encounteredKeys.has(lk)) {
          return true;
        }
        if (lk.startsWith('AUDIO:')) {
          for (const ek of this.encounteredKeys) {
            if (ek.startsWith(lk)) return true;
          }
        }
      }
    }
    return false;
  }

  public getStats(): { translatedCount: number; annotationCount: number; currentMapId: number } {
    return {
      translatedCount: this.patchEntries.size,
      annotationCount: this.annotationsById.size,
      currentMapId: this.currentMapId,
    };
  }
}

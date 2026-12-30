import type { LocaleCode } from '../i18n/types';
import {
  buildLocalizedBitmapCacheKey,
  composeLocalizedImage,
  type L10nGraphicAssetLoader,
  type LocalizedGraphicsManifest,
} from '../i18n/localizedImage';
import { Bitmap } from '../render/bitmap';

export type VfsMountMode = 'http' | 'local' | 'hybrid' | 'unmounted';

export interface AssetVfsOptions {
  /** Candidate HTTP base URLs for direct-hosted / dev auto-load (default: ['/__game', './game', '/game']) */
  gameBaseUrls?: string[];
  /** Candidate HTTP base URLs for localized graphic overlays (default: ['/__l10n/assets', './l10n/assets', '/l10n/assets']) */
  l10nAssetBaseUrls?: string[];
  /** Initial locale (default: 'ja') */
  locale?: LocaleCode;
  /** Optional custom fetch implementation (for tests) */
  fetchImpl?: typeof fetch;
}

export interface ResolvedAudioSource {
  url: string;
  /** True when the caller should NOT revoke this URL (owned/cached by VFS) */
  cachedUrl: boolean;
  /** Approximate byte size when known (used to choose streaming vs WebAudio buffer) */
  byteSize?: number;
  /** True when asset was missing and represents a silent RTP fallback */
  isFallbackSilent: boolean;
  /** Resolved relative path */
  resolvedPath: string;
}

export interface LocalFileEntry {
  relPath: string;
  file?: File;
  handle?: FileSystemFileHandle;
}

export const IMAGE_EXTENSIONS = ['.png', '.webp', '.jpg', '.jpeg', '.PNG', '.WEBP'] as const;
export const AUDIO_EXTENSIONS = ['.ogg', '.opus', '.mp3', '.wav', '.MP3', '.WAV', '.OGG', '.mid'] as const;

const KNOWN_CASE_ALIASES: Record<string, string[]> = {
  'graphics/system/iconset': ['Graphics/System/IconSet', 'Graphics/System/Iconset'],
  'graphics/system/window': ['Graphics/System/Window', 'Graphics/System/window'],
  'graphics/system/title': ['Graphics/System/Title', 'Graphics/System/title'],
  'graphics/system/tilee': ['Graphics/System/TileE', 'Graphics/System/tilee'],
};

function stripLeadingSlashes(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\/+/, '');
}

function stripTrailingSlashes(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '');
}

function stripKnownExtension(p: string, extensions: readonly string[]): string {
  const lower = p.toLowerCase();
  for (const ext of extensions) {
    const el = ext.toLowerCase();
    if (lower.endsWith(el)) {
      return p.slice(0, p.length - el.length);
    }
  }
  return p;
}

/**
 * Generates ordered candidate relative paths for case-insensitive, extension-agnostic
 * lookup, including the LSUD double-dot audio filename fix:
 *   `Audio/BGM` + `'cmmetalicaver.'`  -> matches `Audio/BGM/cmmetalicaver..WAV`
 *   `Audio/BGM` + `'cmmetalicaver'`   -> matches `Audio/BGM/cmmetalicaver..WAV`
 */
export function buildCandidatePaths(
  folder: string,
  name: string,
  extensions: readonly string[],
): string[] {
  const cleanFolder = stripTrailingSlashes(stripLeadingSlashes(folder));
  const cleanName = stripLeadingSlashes(name);
  if (!cleanName) return [];

  const baseRel = cleanFolder ? `${cleanFolder}/${cleanName}` : cleanName;
  const stem = stripKnownExtension(baseRel, extensions);
  const candidates: string[] = [];
  const seen = new Set<string>();

  const push = (p: string): void => {
    if (!seen.has(p)) {
      seen.add(p);
      candidates.push(p);
    }
  };

  if (stem !== baseRel) {
    push(baseRel);
  }

  const aliasList = KNOWN_CASE_ALIASES[stem.toLowerCase()];
  if (aliasList) {
    for (const alias of aliasList) {
      for (const ext of extensions) {
        push(`${alias}${ext}`);
      }
    }
  }

  for (const ext of extensions) {
    push(`${stem}${ext}`);
  }

  // LSUD double-dot audio filename fix (`cmmetalicaver..WAV`):
  if (stem.endsWith('.')) {
    const trimmed = stem.replace(/\.+$/, '');
    for (const ext of extensions) {
      push(`${trimmed}.${ext}`);
      push(`${trimmed}${ext}`);
    }
  } else {
    for (const ext of extensions) {
      push(`${stem}.${ext}`);
    }
  }

  return candidates;
}

export function resolveAudioPath(
  folder: string,
  name: string,
  knownFiles?: Iterable<string>,
): string | null {
  if (!name) return null;
  const candidates = buildCandidatePaths(folder, name, AUDIO_EXTENSIONS);
  if (!knownFiles) {
    return candidates[0] ?? null;
  }

  const lowerMap = new Map<string, string>();
  for (const f of knownFiles) {
    const norm = stripLeadingSlashes(f);
    lowerMap.set(norm.toLowerCase(), norm);
  }

  for (const cand of candidates) {
    const hit = lowerMap.get(cand.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

export function resolveImagePath(
  folder: string,
  name: string,
  knownFiles?: Iterable<string>,
): string | null {
  if (!name) return null;
  const candidates = buildCandidatePaths(folder, name, IMAGE_EXTENSIONS);
  if (!knownFiles) {
    return candidates[0] ?? null;
  }

  const lowerMap = new Map<string, string>();
  for (const f of knownFiles) {
    const norm = stripLeadingSlashes(f);
    lowerMap.set(norm.toLowerCase(), norm);
  }

  for (const cand of candidates) {
    const hit = lowerMap.get(cand.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

function encodePathSegments(relPath: string): string {
  return stripLeadingSlashes(relPath)
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function indexDirectoryHandle(
  root: FileSystemDirectoryHandle,
  prefix = '',
  out = new Map<string, LocalFileEntry>(),
): Promise<Map<string, LocalFileEntry>> {
  const iter = (root as unknown as {
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>;
  }).entries();

  for await (const [entryName, handle] of iter) {
    const relPath = prefix ? `${prefix}/${entryName}` : entryName;
    if (handle.kind === 'file') {
      out.set(relPath.toLowerCase(), {
        relPath,
        handle: handle as FileSystemFileHandle,
      });
    } else if (handle.kind === 'directory') {
      await indexDirectoryHandle(handle as FileSystemDirectoryHandle, relPath, out);
    }
  }
  return out;
}

function indexFileList(files: FileList | File[]): Map<string, LocalFileEntry> {
  const out = new Map<string, LocalFileEntry>();
  const list = Array.from(files);
  let stripPrefix = '';
  if (list.length > 0) {
    const firstPath = stripLeadingSlashes(
      (list[0] as File & { webkitRelativePath?: string }).webkitRelativePath || list[0]!.name,
    );
    const firstSlash = firstPath.indexOf('/');
    if (firstSlash > 0) {
      const top = firstPath.slice(0, firstSlash + 1);
      const allShareTop = list.every((f) => {
        const p = stripLeadingSlashes((f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name);
        return p.startsWith(top);
      });
      if (allShareTop) {
        stripPrefix = top;
      }
    }
  }

  for (const file of list) {
    let rel = stripLeadingSlashes((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name);
    if (stripPrefix && rel.startsWith(stripPrefix)) {
      rel = rel.slice(stripPrefix.length);
    }
    if (!rel) continue;
    out.set(rel.toLowerCase(), { relPath: rel, file });
  }
  return out;
}

async function readLocalEntryBytes(entry: LocalFileEntry): Promise<Uint8Array> {
  const file = entry.file ?? (entry.handle ? await entry.handle.getFile() : null);
  if (!file) return new Uint8Array(0);
  const buf = await file.arrayBuffer();
  return new Uint8Array(buf);
}

async function readLocalEntryBlob(entry: LocalFileEntry): Promise<Blob | null> {
  if (entry.file) return entry.file;
  if (entry.handle) return await entry.handle.getFile();
  return null;
}

async function decodeBlobToCanvas(blob: Blob): Promise<HTMLCanvasElement> {
  if (typeof createImageBitmap === 'function') {
    const imgBitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = imgBitmap.width;
      canvas.height = imgBitmap.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(imgBitmap, 0, 0);
      return canvas;
    } finally {
      imgBitmap.close();
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = (e) => reject(e);
      el.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth || img.width;
    canvas.height = img.naturalHeight || img.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export class AssetVFS {
  private readonly gameBaseUrls: string[];
  private readonly l10nAssetBaseUrls: string[];
  private readonly fetchFn: typeof fetch;

  private activeHttpGameBase: string | null = null;
  private activeHttpL10nBase: string | null = null;
  private httpIndexLower = new Map<string, string>();

  private localGameFiles = new Map<string, LocalFileEntry>();
  private localRtpFiles = new Map<string, LocalFileEntry>();

  private locale: LocaleCode;
  private localeListeners = new Set<(locale: LocaleCode) => void>();

  private bitmapCache = new Map<string, Bitmap>();
  private inflightBitmaps = new Map<string, Promise<Bitmap>>();
  private audioUrlCache = new Map<string, ResolvedAudioSource>();
  private missingProbeCache = new Set<string>();

  private manifestCache = new Map<LocaleCode, LocalizedGraphicsManifest | null>();
  private l10nTextCache = new Map<string, string | null>();
  private l10nImageCache = new Map<string, HTMLCanvasElement | null>();

  constructor(options: AssetVfsOptions = {}) {
    this.gameBaseUrls = options.gameBaseUrls ?? ['./game', '/__game', '/game'];
    this.l10nAssetBaseUrls = options.l10nAssetBaseUrls ?? ['./l10n/assets', '/__l10n/assets', '/l10n/assets'];
    this.locale = options.locale ?? 'ja';
    this.fetchFn = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  }

  /**
   * Builds a locale-pinned `L10nGraphicAssetLoader` so concurrent `setLocale()`
   * switches during an in-flight `loadBitmap()` never cross-contaminate locales!
   */
  private createL10nLoaderForLocale(reqLocale: LocaleCode): L10nGraphicAssetLoader {
    return {
      loadManifest: (loc) => this.loadL10nManifest(loc ?? reqLocale),
      readText: (rel) => this.readL10nTextForLocale(reqLocale, rel),
      loadImageSource: (rel) => this.loadL10nImageSourceForLocale(reqLocale, rel),
    };
  }

  public getLocale(): LocaleCode {
    return this.locale;
  }

  public setLocale(nextLocale: LocaleCode): void {
    if (this.locale === nextLocale) return;
    this.locale = nextLocale;
    for (const cb of this.localeListeners) {
      try {
        cb(nextLocale);
      } catch {
        // Keep other listeners running
      }
    }
  }

  public onLocaleChange(listener: (locale: LocaleCode) => void): () => void {
    this.localeListeners.add(listener);
    return () => {
      this.localeListeners.delete(listener);
    };
  }

  public getMountMode(): VfsMountMode {
    const hasLocal = this.localGameFiles.size > 0;
    const hasHttp = this.activeHttpGameBase !== null;
    if (hasLocal && hasHttp) return 'hybrid';
    if (hasLocal) return 'local';
    if (hasHttp) return 'http';
    return 'unmounted';
  }

  public hasRtpOverlay(): boolean {
    return this.localRtpFiles.size > 0;
  }

  public getActiveHttpGameBase(): string | null {
    return this.activeHttpGameBase;
  }

  public getKnownGameFiles(): string[] {
    const out = new Set<string>();
    for (const v of this.httpIndexLower.values()) out.add(v);
    for (const v of this.localGameFiles.values()) out.add(v.relPath);
    return Array.from(out);
  }

  /**
   * Mode 1: Direct Hosted / Dev Auto-Load probe.
   * Checks `Game.ini` or `Data/System.rvdata` under `gameBaseUrls` so hosted and
   * `npm run dev` builds boot straight to `Scene_Title` without manual mounting!
   */
  public async autoProbe(): Promise<boolean> {
    for (const base of this.gameBaseUrls) {
      const cleanBase = stripTrailingSlashes(base);
      const probeTargets = [`${cleanBase}/Game.ini`, `${cleanBase}/Data/System.rvdata`];
      for (const url of probeTargets) {
        try {
          const res = await this.fetchFn(url, { method: 'HEAD' });
          if (res.ok) {
            this.activeHttpGameBase = cleanBase;
            await this.tryLoadHttpIndex(cleanBase);
            await this.probeL10nBase();
            return true;
          }
          if (res.status === 405 && url.endsWith('Game.ini')) {
            const getRes = await this.fetchFn(url);
            if (getRes.ok) {
              this.activeHttpGameBase = cleanBase;
              await this.tryLoadHttpIndex(cleanBase);
              await this.probeL10nBase();
              return true;
            }
          }
        } catch {
          // Try next base URL
        }
      }
    }
    await this.probeL10nBase();
    return this.localGameFiles.size > 0;
  }

  private async tryLoadHttpIndex(cleanBase: string): Promise<void> {
    for (const idxName of ['asset-index.json', '__index.json', '__manifest.json']) {
      try {
        const res = await this.fetchFn(`${cleanBase}/${idxName}`);
        if (res.ok) {
          const contentType = res.headers.get('content-type') ?? '';
          if (contentType.includes('text/html')) continue;
          const json = (await res.json()) as string[] | { files?: string[]; assets?: string[] };
          const files = Array.isArray(json) ? json : (json.files ?? json.assets ?? []);
          this.httpIndexLower.clear();
          for (const f of files) {
            const norm = stripLeadingSlashes(f);
            this.httpIndexLower.set(norm.toLowerCase(), norm);
          }
          if (this.httpIndexLower.size > 0) return;
        }
      } catch {
        // Optional index file not present — direct probing still works
      }
    }
  }

  private async probeL10nBase(): Promise<void> {
    for (const base of this.l10nAssetBaseUrls) {
      const clean = stripTrailingSlashes(base);
      try {
        const res = await this.fetchFn(`${clean}/zh-CN/manifest.json`, { method: 'HEAD' });
        if (res.ok) {
          this.activeHttpL10nBase = clean;
          return;
        }
      } catch {
        // Ignore
      }
    }
    this.activeHttpL10nBase = stripTrailingSlashes(this.l10nAssetBaseUrls[0] ?? '/__l10n/assets');
  }

  public async mountLocalDirectory(dirHandle: FileSystemDirectoryHandle): Promise<number> {
    this.localGameFiles = await indexDirectoryHandle(dirHandle);
    this.clearDynamicCaches();
    return this.localGameFiles.size;
  }

  public mountLocalFileList(files: FileList | File[]): number {
    this.localGameFiles = indexFileList(files);
    this.clearDynamicCaches();
    return this.localGameFiles.size;
  }

  public async mountRtpDirectory(dirHandle: FileSystemDirectoryHandle): Promise<number> {
    this.localRtpFiles = await indexDirectoryHandle(dirHandle);
    this.clearDynamicCaches();
    return this.localRtpFiles.size;
  }

  public mountRtpFileList(files: FileList | File[]): number {
    this.localRtpFiles = indexFileList(files);
    this.clearDynamicCaches();
    return this.localRtpFiles.size;
  }

  public setHttpFileIndex(files: Iterable<string>, baseUrl?: string): void {
    if (baseUrl !== undefined) {
      this.activeHttpGameBase = stripTrailingSlashes(baseUrl);
    }
    this.httpIndexLower.clear();
    for (const f of files) {
      const norm = stripLeadingSlashes(f);
      this.httpIndexLower.set(norm.toLowerCase(), norm);
    }
  }

  public clearDynamicCaches(): void {
    this.missingProbeCache.clear();
    for (const bmp of this.bitmapCache.values()) {
      bmp.dispose();
    }
    this.bitmapCache.clear();
    this.inflightBitmaps.clear();
    for (const src of this.audioUrlCache.values()) {
      if (!src.isFallbackSilent && src.url.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(src.url);
        } catch {
          // Ignore
        }
      }
    }
    this.audioUrlCache.clear();
  }

  public async readBinary(relPath: string): Promise<Uint8Array | null> {
    const clean = stripLeadingSlashes(relPath);
    const lower = clean.toLowerCase();

    const localEntry = this.localGameFiles.get(lower);
    if (localEntry) {
      return await readLocalEntryBytes(localEntry);
    }

    if (this.activeHttpGameBase) {
      const indexed = this.httpIndexLower.get(lower) ?? clean;
      const url = `${this.activeHttpGameBase}/${encodePathSegments(indexed)}`;
      try {
        const res = await this.fetchFn(url);
        if (res.ok) {
          return new Uint8Array(await res.arrayBuffer());
        }
      } catch {
        // Fall through
      }
    }

    const rtpEntry = this.localRtpFiles.get(lower);
    if (rtpEntry) {
      return await readLocalEntryBytes(rtpEntry);
    }

    return null;
  }

  public async readText(relPath: string): Promise<string | null> {
    const bytes = await this.readBinary(relPath);
    if (!bytes) return null;
    return new TextDecoder('utf-8').decode(bytes);
  }

  /**
   * Resolves and decodes an RGSS2 Bitmap with:
   *  0. Synchronous `reqLocale = this.locale` capture so mid-flight `setLocale()` never races
   *  1. Post-decode, pre-cache `composeLocalizedImage` composition using `reqLocale`
   *  2. Cache key isolation: `${reqLocale}::${assetPath}::${hue}`
   *  3. RGSS2 `hue` rotation applied AFTER localized composition
   *  4. Deterministic VX RTP fallback generation if asset is absent everywhere
   */
  public async loadBitmap(folder: string, name: string, hue = 0): Promise<Bitmap> {
    const reqLocale = this.locale;
    if (!name) {
      return new Bitmap(32, 32);
    }

    const cleanFolder = stripTrailingSlashes(stripLeadingSlashes(folder));
    const cleanName = stripKnownExtension(stripLeadingSlashes(name), IMAGE_EXTENSIONS);
    const normAssetPath = cleanFolder ? `${cleanFolder}/${cleanName}` : cleanName;
    const h = ((hue | 0) % 360 + 360) % 360;
    const cacheKey = buildLocalizedBitmapCacheKey(reqLocale, normAssetPath, h);

    const cached = this.bitmapCache.get(cacheKey);
    if (cached && !cached.disposed) {
      return cached;
    }

    const inflight = this.inflightBitmaps.get(cacheKey);
    if (inflight) {
      return inflight;
    }

    const promise = this.loadBitmapUncached(reqLocale, cleanFolder, cleanName, normAssetPath, h, cacheKey);
    this.inflightBitmaps.set(cacheKey, promise);
    try {
      return await promise;
    } finally {
      this.inflightBitmaps.delete(cacheKey);
    }
  }

  private async loadBitmapUncached(
    reqLocale: LocaleCode,
    folder: string,
    name: string,
    normAssetPath: string,
    hue: number,
    cacheKey: string,
  ): Promise<Bitmap> {
    const baseKey = buildLocalizedBitmapCacheKey(reqLocale, normAssetPath, 0);
    let baseBitmap = this.bitmapCache.get(baseKey);

    if (!baseBitmap || baseBitmap.disposed) {
      const baseCanvas = await this.loadRawImageCanvas(folder, name, normAssetPath);
      const composedCanvas = await composeLocalizedImage({
        locale: reqLocale,
        assetPath: normAssetPath,
        baseCanvas,
        loader: this.createL10nLoaderForLocale(reqLocale),
      });
      baseBitmap = Bitmap.fromCanvas(composedCanvas);
      this.bitmapCache.set(baseKey, baseBitmap);
    }

    if (hue === 0) {
      return baseBitmap;
    }

    const hued = baseBitmap.clone();
    hued.hueChange(hue);
    this.bitmapCache.set(cacheKey, hued);
    return hued;
  }

  public getBitmapSync(folder: string, name: string, hue = 0): Bitmap {
    const reqLocale = this.locale;
    if (!name) {
      return new Bitmap(32, 32);
    }
    const cleanFolder = stripTrailingSlashes(stripLeadingSlashes(folder));
    const cleanName = stripKnownExtension(stripLeadingSlashes(name), IMAGE_EXTENSIONS);
    const normAssetPath = cleanFolder ? `${cleanFolder}/${cleanName}` : cleanName;
    const h = ((hue | 0) % 360 + 360) % 360;
    const cacheKey = buildLocalizedBitmapCacheKey(reqLocale, normAssetPath, h);

    const cached = this.bitmapCache.get(cacheKey);
    if (cached && !cached.disposed) {
      return cached;
    }

    void this.loadBitmap(folder, name, h);

    const placeholderKey = `__loading__::${normAssetPath}`;
    let placeholder = this.bitmapCache.get(placeholderKey);
    if (!placeholder || placeholder.disposed) {
      placeholder = new Bitmap(1, 1);
      placeholder.isPlaceholder = true;
      this.bitmapCache.set(placeholderKey, placeholder);
    }
    return placeholder;
  }

  private async loadRawImageCanvas(
    folder: string,
    name: string,
    normAssetPath: string,
  ): Promise<HTMLCanvasElement> {
    const candidates = buildCandidatePaths(folder, name, IMAGE_EXTENSIONS);

    // 1. Local mounted game/ overlay
    for (const cand of candidates) {
      const entry = this.localGameFiles.get(cand.toLowerCase());
      if (entry) {
        const blob = await readLocalEntryBlob(entry);
        if (blob) return await decodeBlobToCanvas(blob);
      }
    }

    // 2. Direct Hosted HTTP game base
    if (this.activeHttpGameBase) {
      const probeKey = `img:${normAssetPath.toLowerCase()}`;
      if (!this.missingProbeCache.has(probeKey)) {
        let orderedCandidates = candidates;
        if (this.httpIndexLower.size > 0) {
          const matched: string[] = [];
          for (const cand of candidates) {
            const hit = this.httpIndexLower.get(cand.toLowerCase());
            if (hit) matched.push(hit);
          }
          orderedCandidates = matched;
        }

        for (const cand of orderedCandidates) {
          const url = `${this.activeHttpGameBase}/${encodePathSegments(cand)}`;
          try {
            const res = await this.fetchFn(url);
            if (res.ok) {
              const contentType = res.headers.get('content-type') ?? '';
              if (!contentType.includes('text/html')) {
                const blob = await res.blob();
                return await decodeBlobToCanvas(blob);
              }
            }
          } catch {
            // Try next extension
          }
        }
        this.missingProbeCache.add(probeKey);
      }
    }

    // 3. Optional Local VX RTP overlay
    for (const cand of candidates) {
      const entry = this.localRtpFiles.get(cand.toLowerCase());
      if (entry) {
        const blob = await readLocalEntryBlob(entry);
        if (blob) return await decodeBlobToCanvas(blob);
      }
    }

    throw new Error(`Missing required graphic asset: ${normAssetPath}`);
  }

  public async resolveAudio(folder: string, name: string): Promise<ResolvedAudioSource> {
    if (!name) {
      return {
        url: '',
        cachedUrl: true,
        isFallbackSilent: true,
        resolvedPath: '',
      };
    }

    const cacheKey = `${stripTrailingSlashes(stripLeadingSlashes(folder)).toLowerCase()}/${stripLeadingSlashes(name).toLowerCase()}`;
    const cached = this.audioUrlCache.get(cacheKey);
    if (cached) return cached;

    const candidates = buildCandidatePaths(folder, name, AUDIO_EXTENSIONS);

    // 1. Local mounted game/ overlay
    for (const cand of candidates) {
      const entry = this.localGameFiles.get(cand.toLowerCase());
      if (entry) {
        const blob = await readLocalEntryBlob(entry);
        if (blob) {
          const url = URL.createObjectURL(blob);
          const resolved: ResolvedAudioSource = {
            url,
            cachedUrl: true,
            byteSize: blob.size,
            isFallbackSilent: false,
            resolvedPath: entry.relPath,
          };
          this.audioUrlCache.set(cacheKey, resolved);
          return resolved;
        }
      }
    }

    // 2. Direct Hosted HTTP game base
    if (this.activeHttpGameBase) {
      let orderedCandidates = candidates;
      if (this.httpIndexLower.size > 0) {
        const matched: string[] = [];
        for (const cand of candidates) {
          const hit = this.httpIndexLower.get(cand.toLowerCase());
          if (hit) matched.push(hit);
        }
        orderedCandidates = matched;
      }

      for (const cand of orderedCandidates) {
        const url = `${this.activeHttpGameBase}/${encodePathSegments(cand)}`;
        try {
          const res = await this.fetchFn(url, { method: 'HEAD' });
          if (res.ok) {
            const contentType = res.headers.get('content-type') ?? '';
            if (!contentType.includes('text/html')) {
              const lenHeader = res.headers.get('content-length');
              const resolved: ResolvedAudioSource = {
                url,
                cachedUrl: true,
                byteSize: lenHeader ? Number(lenHeader) : undefined,
                isFallbackSilent: false,
                resolvedPath: cand,
              };
              this.audioUrlCache.set(cacheKey, resolved);
              return resolved;
            }
          }
        } catch {
          // Try next candidate
        }
      }
    }

    // 3. Local mounted VX RTP overlay
    for (const cand of candidates) {
      const entry = this.localRtpFiles.get(cand.toLowerCase());
      if (entry) {
        const blob = await readLocalEntryBlob(entry);
        if (blob) {
          const url = URL.createObjectURL(blob);
          const resolved: ResolvedAudioSource = {
            url,
            cachedUrl: true,
            byteSize: blob.size,
            isFallbackSilent: false,
            resolvedPath: entry.relPath,
          };
          this.audioUrlCache.set(cacheKey, resolved);
          return resolved;
        }
      }
    }

    const fallback: ResolvedAudioSource = {
      url: '',
      cachedUrl: true,
      isFallbackSilent: true,
      resolvedPath: candidates[0] ?? `${folder}/${name}`,
    };
    this.audioUrlCache.set(cacheKey, fallback);
    return fallback;
  }

  private async loadL10nManifest(locale: LocaleCode): Promise<LocalizedGraphicsManifest | null> {
    if (this.manifestCache.has(locale)) {
      return this.manifestCache.get(locale) ?? null;
    }
    const base = this.activeHttpL10nBase ?? stripTrailingSlashes(this.l10nAssetBaseUrls[0] ?? '/__l10n/assets');
    try {
      const res = await this.fetchFn(`${base}/${encodeURIComponent(locale)}/manifest.json`);
      if (res.ok) {
        const contentType = res.headers.get('content-type') ?? '';
        if (!contentType.includes('text/html')) {
          const manifest = (await res.json()) as LocalizedGraphicsManifest;
          this.manifestCache.set(locale, manifest);
          return manifest;
        }
      }
    } catch {
      // Optional manifest not available
    }
    this.manifestCache.set(locale, null);
    return null;
  }

  private async readL10nTextForLocale(
    reqLocale: LocaleCode,
    relPathUnderLocaleDir: string,
  ): Promise<string | null> {
    const clean = stripLeadingSlashes(relPathUnderLocaleDir);
    const key = `${reqLocale}/${clean}`;
    if (this.l10nTextCache.has(key)) {
      return this.l10nTextCache.get(key) ?? null;
    }
    const base = this.activeHttpL10nBase ?? stripTrailingSlashes(this.l10nAssetBaseUrls[0] ?? '/__l10n/assets');
    try {
      const res = await this.fetchFn(`${base}/${encodeURIComponent(reqLocale)}/${encodePathSegments(clean)}`);
      if (res.ok) {
        const contentType = res.headers.get('content-type') ?? '';
        if (!contentType.includes('text/html')) {
          const text = await res.text();
          this.l10nTextCache.set(key, text);
          return text;
        }
      }
    } catch {
      // Missing localized asset
    }
    this.l10nTextCache.set(key, null);
    return null;
  }

  private async loadL10nImageSourceForLocale(
    reqLocale: LocaleCode,
    relPathUnderLocaleDir: string,
  ): Promise<CanvasImageSource | null> {
    const clean = stripLeadingSlashes(relPathUnderLocaleDir);
    const key = `${reqLocale}/${clean}`;
    if (this.l10nImageCache.has(key)) {
      return this.l10nImageCache.get(key) ?? null;
    }
    const base = this.activeHttpL10nBase ?? stripTrailingSlashes(this.l10nAssetBaseUrls[0] ?? '/__l10n/assets');
    try {
      const res = await this.fetchFn(`${base}/${encodeURIComponent(reqLocale)}/${encodePathSegments(clean)}`);
      if (res.ok) {
        const contentType = res.headers.get('content-type') ?? '';
        if (!contentType.includes('text/html')) {
          const blob = await res.blob();
          const canvas = await decodeBlobToCanvas(blob);
          this.l10nImageCache.set(key, canvas);
          return canvas;
        }
      }
    } catch {
      // Missing localized image
    }
    this.l10nImageCache.set(key, null);
    return null;
  }

  public animation(name: string, hue = 0): Promise<Bitmap> {
    return this.loadBitmap('Graphics/Animations', name, hue);
  }
  public battler(name: string, hue = 0): Promise<Bitmap> {
    return this.loadBitmap('Graphics/Battlers', name, hue);
  }
  public character(name: string): Promise<Bitmap> {
    return this.loadBitmap('Graphics/Characters', name, 0);
  }
  public face(name: string): Promise<Bitmap> {
    return this.loadBitmap('Graphics/Faces', name, 0);
  }
  public parallax(name: string): Promise<Bitmap> {
    return this.loadBitmap('Graphics/Parallaxes', name, 0);
  }
  public picture(name: string): Promise<Bitmap> {
    return this.loadBitmap('Graphics/Pictures', name, 0);
  }
  public system(name: string): Promise<Bitmap> {
    return this.loadBitmap('Graphics/System', name, 0);
  }
}

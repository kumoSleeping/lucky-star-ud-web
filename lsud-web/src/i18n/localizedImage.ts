import type { LocaleCode } from './types';

/**
 * Post-decode, pre-cache Localized Image / SVG Composition Hook (kumo #148, Botan #160, Shiori #163).
 *
 * Lifecycle in `AssetVFS` / `BitmapCache`:
 * 1. Decode base image from BYOG `game/Graphics/<Folder>/<Name>.png` (or RTP fallback).
 * 2. BEFORE caching and BEFORE applying RGSS2 `hue` rotation:
 *    Call `composeLocalizedImage({ locale, assetPath, baseCanvas, l10nLoader })`.
 * 3. Cache resulting `Bitmap` under key:
 *      `${locale}::${normalizedAssetPath}::${hue}`
 *    Example keys:
 *      - `ja::Graphics/Pictures/lsudopeningevent3a::0`
 *      - `zh-CN::Graphics/Pictures/lsudopeningevent3a::0`
 *      - `zh-CN::Graphics/Parallaxes/edroll::0`
 *      - `zh-CN::Graphics/System/TileE::0`
 *      - `zh-CN::Graphics/System/Title::0`
 * 4. When user switches language (`ja` <-> `zh-CN`), active Sprites/Planes/Tilemap re-fetch from
 *    `BitmapCache` with the new `locale` prefix so localized graphics update live!
 */

export type LocalizedGraphicMode = 'replace' | 'overlay';

export interface EraseRectSpec {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Optional fill CSS color after clearing; omit/transparent to erase to alpha 0, or set e.g. '#ffffff' for speech bubbles */
  fill?: string;
}

export interface LocalizedGraphicEntry {
  /** Relative RGSS2 path without extension, e.g. "Graphics/Pictures/lsudopeningevent3a" or "Graphics/Parallaxes/edroll" */
  assetPath: string;
  /**
   * - "replace": Clear entire canvas (`width x height`) and draw the localized SVG/PNG alone (e.g. `Parallaxes/edroll.svg`).
   * - "overlay": Draw base original PNG first, apply optional `eraseRects`, then draw localized SVG/PNG on top (e.g. speech bubble / TileE text cells).
   */
  mode: LocalizedGraphicMode;
  /** Relative path under `l10n/assets/<locale>/`, e.g. "Graphics/Pictures/lsudopeningevent3a.svg" */
  file: string;
  /** Optional pixel regions to clear or mask on the base image before drawing the overlay */
  eraseRects?: EraseRectSpec[];
}

export interface LocalizedGraphicsManifest {
  version: string;
  locale: LocaleCode;
  entries: Record<string, LocalizedGraphicEntry>;
}

/**
 * Loader interface supplied by `AssetVFS` to read localized SVG/PNG files from `l10n/assets/<locale>/...`
 */
export interface L10nGraphicAssetLoader {
  readText(relPathUnderLocaleDir: string): Promise<string | null>;
  loadImageSource(relPathUnderLocaleDir: string): Promise<CanvasImageSource | null>;
  loadManifest(locale: LocaleCode): Promise<LocalizedGraphicsManifest | null>;
}

export interface ComposeLocalizedImageParams {
  locale: LocaleCode;
  /** Normalized RGSS2 path without extension, e.g. `Graphics/Pictures/lsudopeningevent3a` */
  assetPath: string;
  /** Decoded base image drawn onto an HTMLCanvasElement of exact native RGSS2 `width x height` */
  baseCanvas: HTMLCanvasElement;
  loader?: L10nGraphicAssetLoader;
}

export type CustomImageComposerFn = (
  params: ComposeLocalizedImageParams,
) => Promise<HTMLCanvasElement | null>;

let registeredCustomComposer: CustomImageComposerFn | null = null;

/**
 * Optional programmatic hook if Botan wants to register custom per-image canvas/SVG composition logic directly.
 */
export function registerLocalizedImageComposer(fn: CustomImageComposerFn | null): void {
  registeredCustomComposer = fn;
}

export function buildLocalizedBitmapCacheKey(
  locale: LocaleCode,
  assetPath: string,
  hue = 0,
): string {
  const norm = assetPath.replace(/\\/g, '/').replace(/\.(png|webp|jpg|jpeg|svg)$/i, '');
  return `${locale}::${norm}::${hue | 0}`;
}

async function svgTextToImage(svgText: string, width: number, height: number): Promise<HTMLImageElement> {
  const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(width, height);
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = (err) => reject(err);
      img.src = url;
    });
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Main entry point invoked right after base image decode and BEFORE BitmapCache storage.
 * Safe no-op when `locale === 'ja'` or when no localized graphic exists for `assetPath`.
 */
export async function composeLocalizedImage(
  params: ComposeLocalizedImageParams,
): Promise<HTMLCanvasElement> {
  const { locale, assetPath, baseCanvas, loader } = params;
  if (locale === 'ja') {
    return baseCanvas;
  }

  if (registeredCustomComposer) {
    const custom = await registeredCustomComposer(params);
    if (custom) return custom;
  }

  if (!loader) {
    return baseCanvas;
  }

  const normPath = assetPath.replace(/\\/g, '/').replace(/\.(png|webp|jpg|jpeg|svg)$/i, '');
  const manifest = await loader.loadManifest(locale);
  let entry: LocalizedGraphicEntry | undefined = manifest?.entries?.[normPath];
  if (!entry && manifest?.entries) {
    const lowerTarget = normPath.toLowerCase();
    for (const [k, v] of Object.entries(manifest.entries)) {
      if (k.toLowerCase() === lowerTarget) {
        entry = v;
        break;
      }
    }
  }

  // Convention fallback even without manifest entry:
  // 1. `<normPath>.overlay.svg` -> mode: 'overlay'
  // 2. `<normPath>.svg` -> mode: 'replace'
  // 3. `<normPath>.png` -> mode: 'replace'
  let mode: LocalizedGraphicMode = entry?.mode ?? 'overlay';
  let overlaySource: CanvasImageSource | null = null;
  const w = baseCanvas.width;
  const h = baseCanvas.height;

  if (entry) {
    if (entry.file.toLowerCase().endsWith('.svg')) {
      const svg = await loader.readText(entry.file);
      if (svg) overlaySource = await svgTextToImage(svg, w, h);
    } else {
      overlaySource = await loader.loadImageSource(entry.file);
    }
  } else if (!manifest) {
    // Only probe conventional filenames when no manifest.json exists at all
    const overlaySvg = await loader.readText(`${normPath}.overlay.svg`);
    if (overlaySvg) {
      mode = 'overlay';
      overlaySource = await svgTextToImage(overlaySvg, w, h);
    } else {
      const replaceSvg = await loader.readText(`${normPath}.svg`);
      if (replaceSvg) {
        mode = 'replace';
        overlaySource = await svgTextToImage(replaceSvg, w, h);
      } else {
        const replacePng = await loader.loadImageSource(`${normPath}.png`);
        if (replacePng) {
          mode = 'replace';
          overlaySource = replacePng;
        }
      }
    }
  }

  if (!overlaySource) {
    return baseCanvas;
  }

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d')!;

  if (mode === 'overlay') {
    ctx.drawImage(baseCanvas, 0, 0);
    if (entry?.eraseRects) {
      for (const r of entry.eraseRects) {
        if (r.fill) {
          ctx.fillStyle = r.fill;
          ctx.fillRect(r.x, r.y, r.width, r.height);
        } else {
          ctx.clearRect(r.x, r.y, r.width, r.height);
        }
      }
    }
  }

  ctx.drawImage(overlaySource, 0, 0, w, h);
  return out;
}

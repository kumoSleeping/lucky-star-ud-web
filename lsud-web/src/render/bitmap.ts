import { Color, Rect, Tone } from '../rvdata/types';
import { clamp } from '../math/ruby18';

export const RGSS_WIDTH = 544;
export const RGSS_HEIGHT = 416;

/** Exact default font required by `[109] Main` (`Font.exist?("UmePlus Gothic")`) in `Scripts.rvdata`. */
export const RGSS_DEFAULT_FONT_NAME = 'UmePlus Gothic';
/** Exact RGSS2 / RPG Maker VX `Font.default_size` (`20`). */
export const RGSS_DEFAULT_FONT_SIZE = 20;

export const DEFAULT_FONT_STACK =
  '"UmePlus Gothic", "Noto Sans CJK JP", "Noto Sans SC", "Hiragino Kaku Gothic ProN", "Yu Gothic", "MS Gothic", monospace';

export const DEFAULT_GAME_FONT_CANDIDATE_URLS: readonly string[] = [
  './game/Fonts/umeplus-gothic.ttf',
  '/__game/Fonts/umeplus-gothic.ttf',
  '/game/Fonts/umeplus-gothic.ttf',
];

let gameFontLoaded = false;
let gameFontLoadPromise: Promise<boolean> | null = null;

function isGameFontAlreadyInDocument(): boolean {
  if (typeof document === 'undefined' || !document.fonts) return false;
  const fontsIterable = document.fonts as unknown as {
    [Symbol.iterator]?: () => Iterator<FontFace>;
  };
  if (typeof fontsIterable[Symbol.iterator] !== 'function') return false;
  for (const face of document.fonts as unknown as Iterable<FontFace>) {
    if (
      face &&
      typeof face.family === 'string' &&
      face.family.replace(/^['"]|['"]$/g, '') === RGSS_DEFAULT_FONT_NAME &&
      face.status === 'loaded'
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Registers the bundled original `'UmePlus Gothic'` (`Fonts/umeplus-gothic.ttf`) font
 * via the browser `FontFace` API into `document.fonts`.
 * Idempotent and a safe no-op (`false`) in headless Node tests.
 */
export async function ensureGameFontLoaded(candidateUrls?: string[]): Promise<boolean> {
  if (
    typeof document === 'undefined' ||
    !document.fonts ||
    typeof FontFace !== 'function'
  ) {
    return false;
  }

  if ((gameFontLoaded && !candidateUrls) || isGameFontAlreadyInDocument()) {
    gameFontLoaded = true;
    return true;
  }

  if (!candidateUrls && gameFontLoadPromise) {
    return gameFontLoadPromise;
  }

  const urls = candidateUrls ?? [...DEFAULT_GAME_FONT_CANDIDATE_URLS];

  const loadTask = (async (): Promise<boolean> => {
    for (const rawUrl of urls) {
      if (!rawUrl) continue;
      const trimmed = rawUrl.trim();
      if (!trimmed) continue;
      const source = trimmed.startsWith('url(') ? trimmed : `url("${trimmed}")`;
      try {
        const face = new FontFace(RGSS_DEFAULT_FONT_NAME, source, {
          style: 'normal',
          weight: 'normal',
        });
        const loaded = await face.load();
        (document.fonts as unknown as { add?: (f: FontFace) => void }).add?.(loaded);
        gameFontLoaded = true;
        return true;
      } catch {
        // Try next candidate URL
      }
    }
    return false;
  })();

  if (!candidateUrls) {
    gameFontLoadPromise = loadTask;
  }

  try {
    return await loadTask;
  } finally {
    if (!candidateUrls) {
      gameFontLoadPromise = null;
    }
  }
}

export interface RgssFont {
  name: string;
  size: number;
  bold: boolean;
  italic: boolean;
  color: Color;
  shadow: boolean;
}

export function createDefaultFont(): RgssFont {
  return {
    name: DEFAULT_FONT_STACK,
    size: RGSS_DEFAULT_FONT_SIZE,
    bold: false,
    italic: false,
    color: new Color(255, 255, 255, 255),
    shadow: true,
  };
}

export function colorToCss(c: Color): string {
  return `rgba(${c.red | 0}, ${c.green | 0}, ${c.blue | 0}, ${(c.alpha / 255).toFixed(4)})`;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hk = (((h % 360) + 360) % 360) / 360;
  const tc = (t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(tc(hk + 1 / 3) * 255),
    Math.round(tc(hk) * 255),
    Math.round(tc(hk - 1 / 3) * 255),
  ];
}

function applyRgssToneBuffer(
  data: Uint8ClampedArray,
  red: number,
  green: number,
  blue: number,
  gray: number,
): void {
  const rAdd = clamp(Math.round(red), -255, 255);
  const gAdd = clamp(Math.round(green), -255, 255);
  const bAdd = clamp(Math.round(blue), -255, 255);
  const grayAmt = clamp(Math.round(gray), 0, 255);
  if (rAdd === 0 && gAdd === 0 && bAdd === 0 && grayAmt === 0) return;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    let pr = data[i]!;
    let pg = data[i + 1]!;
    let pb = data[i + 2]!;
    if (grayAmt > 0) {
      // RGSS2 NTSC luma weights (~0.299 R + 0.587 G + 0.114 B)
      const lum = (pr * 38 + pg * 75 + pb * 15) >> 7;
      pr = pr + Math.trunc(((lum - pr) * grayAmt) / 255);
      pg = pg + Math.trunc(((lum - pg) * grayAmt) / 255);
      pb = pb + Math.trunc(((lum - pb) * grayAmt) / 255);
    }
    pr += rAdd;
    pg += gAdd;
    pb += bAdd;
    data[i] = pr < 0 ? 0 : pr > 255 ? 255 : pr;
    data[i + 1] = pg < 0 ? 0 : pg > 255 ? 255 : pg;
    data[i + 2] = pb < 0 ? 0 : pb > 255 ? 255 : pb;
  }
}

/**
 * RGSS2 Bitmap wrapping an HTMLCanvasElement (with safe headless fallback for Node tests).
 */
export class Bitmap {
  public readonly width: number;
  public readonly height: number;
  public readonly rect: Rect;
  public font: RgssFont;
  public disposed = false;
  public isPlaceholder = false;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private headlessPixels: Uint8ClampedArray | null = null;

  constructor(width: number, height: number) {
    this.width = Math.max(1, width | 0);
    this.height = Math.max(1, height | 0);
    this.rect = new Rect(0, 0, this.width, this.height);
    this.font = createDefaultFont();

    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const c = document.createElement('canvas');
      c.width = this.width;
      c.height = this.height;
      this.canvas = c;
      this.ctx = c.getContext('2d', { willReadFrequently: true });
    } else {
      this.headlessPixels = new Uint8ClampedArray(this.width * this.height * 4);
    }
  }

  public static fromCanvas(canvas: HTMLCanvasElement): Bitmap {
    const bmp = new Bitmap(canvas.width || 1, canvas.height || 1);
    bmp.canvas = canvas;
    bmp.ctx = canvas.getContext('2d', { willReadFrequently: true });
    bmp.headlessPixels = null;
    return bmp;
  }

  public getCanvas(): HTMLCanvasElement | null {
    return this.canvas;
  }

  public getContext(): CanvasRenderingContext2D | null {
    return this.ctx;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.canvas) {
      this.canvas.width = 0;
      this.canvas.height = 0;
      this.canvas = null;
      this.ctx = null;
    }
    this.headlessPixels = null;
  }

  public clone(): Bitmap {
    const copy = new Bitmap(this.width, this.height);
    copy.font = {
      ...this.font,
      color: this.font.color.clone(),
    };
    if (this.canvas && copy.ctx) {
      copy.ctx.drawImage(this.canvas, 0, 0);
    } else if (this.headlessPixels && copy.headlessPixels) {
      copy.headlessPixels.set(this.headlessPixels);
    }
    return copy;
  }

  public clear(): void {
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.width, this.height);
    } else if (this.headlessPixels) {
      this.headlessPixels.fill(0);
    }
  }

  public clearRect(x: number, y: number, w: number, h: number): void {
    if (w <= 0 || h <= 0) return;
    if (this.ctx) {
      this.ctx.clearRect(x, y, w, h);
    } else if (this.headlessPixels) {
      const x0 = Math.max(0, x | 0);
      const y0 = Math.max(0, y | 0);
      const x1 = Math.min(this.width, (x + w) | 0);
      const y1 = Math.min(this.height, (y + h) | 0);
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = (py * this.width + px) * 4;
          this.headlessPixels[idx] = 0;
          this.headlessPixels[idx + 1] = 0;
          this.headlessPixels[idx + 2] = 0;
          this.headlessPixels[idx + 3] = 0;
        }
      }
    }
  }

  public fillRect(x: number, y: number, w: number, h: number, color: Color): void {
    if (w <= 0 || h <= 0) return;
    if (this.ctx) {
      this.ctx.save();
      this.ctx.fillStyle = colorToCss(color);
      this.ctx.fillRect(x, y, w, h);
      this.ctx.restore();
    } else if (this.headlessPixels) {
      const x0 = Math.max(0, x | 0);
      const y0 = Math.max(0, y | 0);
      const x1 = Math.min(this.width, (x + w) | 0);
      const y1 = Math.min(this.height, (y + h) | 0);
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = (py * this.width + px) * 4;
          this.headlessPixels[idx] = color.red | 0;
          this.headlessPixels[idx + 1] = color.green | 0;
          this.headlessPixels[idx + 2] = color.blue | 0;
          this.headlessPixels[idx + 3] = color.alpha | 0;
        }
      }
    }
  }

  public gradientFillRect(
    x: number,
    y: number,
    w: number,
    h: number,
    color1: Color,
    color2: Color,
    vertical = false,
  ): void {
    if (w <= 0 || h <= 0) return;
    if (!this.ctx) {
      this.fillRect(x, y, w, h, color1);
      return;
    }
    this.ctx.save();
    const grad = vertical
      ? this.ctx.createLinearGradient(x, y, x, y + h)
      : this.ctx.createLinearGradient(x, y, x + w, y);
    grad.addColorStop(0, colorToCss(color1));
    grad.addColorStop(1, colorToCss(color2));
    this.ctx.fillStyle = grad;
    this.ctx.fillRect(x, y, w, h);
    this.ctx.restore();
  }

  public blt(x: number, y: number, src: Bitmap, srcRect: Rect, opacity = 255): void {
    if (srcRect.width <= 0 || srcRect.height <= 0 || opacity <= 0) {
      return;
    }
    if (this.ctx && src.canvas) {
      this.ctx.save();
      this.ctx.globalAlpha = clamp(opacity, 0, 255) / 255;
      this.ctx.drawImage(
        src.canvas,
        srcRect.x,
        srcRect.y,
        srcRect.width,
        srcRect.height,
        x,
        y,
        srcRect.width,
        srcRect.height,
      );
      this.ctx.restore();
      return;
    }
    if (this.headlessPixels && src.headlessPixels) {
      const alphaScale = clamp(opacity, 0, 255) / 255;
      const sx0 = srcRect.x | 0;
      const sy0 = srcRect.y | 0;
      const dx0 = x | 0;
      const dy0 = y | 0;
      const w = srcRect.width | 0;
      const h = srcRect.height | 0;
      for (let oy = 0; oy < h; oy++) {
        const sy = sy0 + oy;
        const dy = dy0 + oy;
        if (sy < 0 || sy >= src.height || dy < 0 || dy >= this.height) continue;
        for (let ox = 0; ox < w; ox++) {
          const sx = sx0 + ox;
          const dx = dx0 + ox;
          if (sx < 0 || sx >= src.width || dx < 0 || dx >= this.width) continue;
          const sIdx = (sy * src.width + sx) * 4;
          const sa = (src.headlessPixels[sIdx + 3] ?? 0) * alphaScale;
          if (sa <= 0) continue;
          const dIdx = (dy * this.width + dx) * 4;
          const da = this.headlessPixels[dIdx + 3] ?? 0;
          if (sa >= 255 || da === 0) {
            this.headlessPixels[dIdx] = src.headlessPixels[sIdx] ?? 0;
            this.headlessPixels[dIdx + 1] = src.headlessPixels[sIdx + 1] ?? 0;
            this.headlessPixels[dIdx + 2] = src.headlessPixels[sIdx + 2] ?? 0;
            this.headlessPixels[dIdx + 3] = Math.round(sa);
          } else {
            const sNorm = sa / 255;
            const dNorm = (da / 255) * (1 - sNorm);
            const outA = sNorm + dNorm;
            this.headlessPixels[dIdx] = Math.round(
              ((src.headlessPixels[sIdx] ?? 0) * sNorm + (this.headlessPixels[dIdx] ?? 0) * dNorm) / outA,
            );
            this.headlessPixels[dIdx + 1] = Math.round(
              ((src.headlessPixels[sIdx + 1] ?? 0) * sNorm + (this.headlessPixels[dIdx + 1] ?? 0) * dNorm) / outA,
            );
            this.headlessPixels[dIdx + 2] = Math.round(
              ((src.headlessPixels[sIdx + 2] ?? 0) * sNorm + (this.headlessPixels[dIdx + 2] ?? 0) * dNorm) / outA,
            );
            this.headlessPixels[dIdx + 3] = Math.round(outA * 255);
          }
        }
      }
    }
  }

  public stretchBlt(destRect: Rect, src: Bitmap, srcRect: Rect, opacity = 255): void {
    if (
      !this.ctx ||
      !src.canvas ||
      srcRect.width <= 0 ||
      srcRect.height <= 0 ||
      destRect.width <= 0 ||
      destRect.height <= 0 ||
      opacity <= 0
    ) {
      return;
    }
    this.ctx.save();
    this.ctx.globalAlpha = clamp(opacity, 0, 255) / 255;
    this.ctx.drawImage(
      src.canvas,
      srcRect.x,
      srcRect.y,
      srcRect.width,
      srcRect.height,
      destRect.x,
      destRect.y,
      destRect.width,
      destRect.height,
    );
    this.ctx.restore();
  }

  public getPixel(x: number, y: number): Color {
    const px = x | 0;
    const py = y | 0;
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) {
      return new Color(0, 0, 0, 0);
    }
    if (this.ctx) {
      const data = this.ctx.getImageData(px, py, 1, 1).data;
      return new Color(data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, data[3] ?? 255);
    }
    if (this.headlessPixels) {
      const idx = (py * this.width + px) * 4;
      return new Color(
        this.headlessPixels[idx] ?? 0,
        this.headlessPixels[idx + 1] ?? 0,
        this.headlessPixels[idx + 2] ?? 0,
        this.headlessPixels[idx + 3] ?? 0,
      );
    }
    return new Color(0, 0, 0, 0);
  }

  public setPixel(x: number, y: number, color: Color): void {
    this.fillRect(x | 0, y | 0, 1, 1, color);
  }

  private buildCssFont(): string {
    const style = this.font.italic ? 'italic ' : '';
    const weight = this.font.bold ? 'bold ' : '';
    const rawName = (this.font.name || '').trim();
    let family: string;
    if (!rawName || rawName === RGSS_DEFAULT_FONT_NAME) {
      family = DEFAULT_FONT_STACK;
    } else if (rawName.includes(',') || rawName.includes('"') || rawName.includes("'")) {
      family = rawName;
    } else {
      family = `"${rawName}", ${DEFAULT_FONT_STACK}`;
    }
    // Win32 GDI CreateFont(lfHeight = +20) scales cell height (ascent + descent = 20px),
    // corresponding to 18px CSS em-size so 28 fullwidth Japanese chars (504px) fit inside 512px Window_Message!
    const cssPx = Math.max(8, Math.round(this.font.size * 0.9));
    return `${style}${weight}${cssPx}px ${family}`;
  }

  public textSize(text: string): { width: number; height: number } {
    const str = String(text ?? '');
    if (str.length === 0) {
      return { width: 0, height: Math.max(this.font.size, RGSS_DEFAULT_FONT_SIZE) };
    }
    if (this.ctx) {
      this.ctx.save();
      this.ctx.font = this.buildCssFont();
      const metrics = this.ctx.measureText(str);
      this.ctx.restore();
      return {
        width: Math.round(metrics.width),
        height: Math.max(this.font.size, RGSS_DEFAULT_FONT_SIZE),
      };
    }
    // Exact UmePlus Gothic 1:2 fixed-width pixel metrics matching Win32 GDI cell-height scaling
    const fullWidth = Math.max(8, Math.round(this.font.size * 0.9));
    const halfWidth = Math.round(fullWidth * 0.5);
    let width = 0;
    for (const ch of str) {
      const cp = ch.codePointAt(0) ?? 0;
      const isHalfWidth = cp <= 0xff || (cp >= 0xff61 && cp <= 0xff9f);
      width += isHalfWidth ? halfWidth : fullWidth;
    }
    return { width, height: Math.max(this.font.size, RGSS_DEFAULT_FONT_SIZE) };
  }

  /**
   * RGSS2 `Bitmap#draw_text` using `UmePlus Gothic` with drop shadow and horizontal squeeze
   * when the string exceeds `width` (preserving Konata's ASCII art skill names cleanly!).
   */
  public drawText(
    x: number,
    y: number,
    width: number,
    height: number,
    text: string | number,
    align: 0 | 1 | 2 = 0,
  ): void {
    if (!this.ctx || width <= 0 || height <= 0) return;
    const str = String(text ?? '');
    if (str.length === 0) return;

    this.ctx.save();
    this.ctx.font = this.buildCssFont();
    this.ctx.textBaseline = 'middle';
    this.ctx.textAlign = align === 1 ? 'center' : align === 2 ? 'right' : 'left';

    const drawX = align === 1 ? x + width / 2 : align === 2 ? x + width : x;
    const drawY = y + height / 2 + 1;
    const measured = Math.round(this.ctx.measureText(str).width);
    const maxWidth = measured > width ? width : undefined;

    if (this.font.shadow) {
      this.ctx.fillStyle = `rgba(0, 0, 0, ${(0.68 * (this.font.color.alpha / 255)).toFixed(4)})`;
      this.ctx.fillText(str, drawX + 1, drawY + 1, maxWidth);
    }

    this.ctx.fillStyle = colorToCss(this.font.color);
    this.ctx.fillText(str, drawX, drawY, maxWidth);
    this.ctx.restore();
  }

  /**
   * Applies RGSS2 `Tone(red, green, blue, gray)` in-place while preserving pixel alpha.
   */
  public applyTone(tone: Tone): void {
    if (tone.red === 0 && tone.green === 0 && tone.blue === 0 && tone.gray === 0) return;
    if (this.ctx) {
      const imgData = this.ctx.getImageData(0, 0, this.width, this.height);
      applyRgssToneBuffer(imgData.data, tone.red, tone.green, tone.blue, tone.gray);
      this.ctx.putImageData(imgData, 0, 0);
    } else if (this.headlessPixels) {
      applyRgssToneBuffer(this.headlessPixels, tone.red, tone.green, tone.blue, tone.gray);
    }
  }

  /**
   * RGSS2 `Bitmap#hue_change(hue)` — rotates pixel hue by `hue` degrees.
   */
  public hueChange(hue: number): void {
    const shift = ((hue % 360) + 360) % 360;
    if (shift === 0) return;

    if (this.ctx) {
      const imgData = this.ctx.getImageData(0, 0, this.width, this.height);
      const data = imgData.data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        const [h, s, l] = rgbToHsl(data[i]!, data[i + 1]!, data[i + 2]!);
        const [nr, ng, nb] = hslToRgb(h + shift, s, l);
        data[i] = nr;
        data[i + 1] = ng;
        data[i + 2] = nb;
      }
      this.ctx.putImageData(imgData, 0, 0);
    } else if (this.headlessPixels) {
      const data = this.headlessPixels;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] === 0) continue;
        const [h, s, l] = rgbToHsl(data[i]!, data[i + 1]!, data[i + 2]!);
        const [nr, ng, nb] = hslToRgb(h + shift, s, l);
        data[i] = nr;
        data[i + 1] = ng;
        data[i + 2] = nb;
      }
    }
  }

  /**
   * RGSS2 `Bitmap#radial_blur(angle, division)` used by `Spriteset_Battle#create_battleback`.
   */
  public radialBlur(angle: number, division: number): void {
    if (!this.ctx || !this.canvas || division <= 1) return;
    const src = this.clone();
    const srcCanvas = src.getCanvas();
    if (!srcCanvas) {
      src.dispose();
      return;
    }
    const cx = this.width / 2;
    const cy = this.height / 2;
    const steps = clamp(division | 0, 2, 16);
    const radStep = ((angle * Math.PI) / 180) / steps;

    this.ctx.save();
    this.ctx.globalAlpha = 1 / steps;
    for (let i = 0; i < steps; i++) {
      const rot = (i - (steps - 1) / 2) * radStep;
      this.ctx.save();
      this.ctx.translate(cx, cy);
      this.ctx.rotate(rot);
      this.ctx.drawImage(srcCanvas, -cx, -cy);
      this.ctx.restore();
    }
    this.ctx.restore();
    src.dispose();
  }
}

export class Viewport {
  public rect: Rect;
  public ox = 0;
  public oy = 0;
  public z = 0;
  public visible = true;
  public color = new Color(0, 0, 0, 0);
  public tone = new Tone(0, 0, 0, 0);

  private flashColor: Color | null = null;
  private flashDuration = 0;
  private flashMaxDuration = 0;

  constructor(x = 0, y = 0, width = RGSS_WIDTH, height = RGSS_HEIGHT) {
    this.rect = new Rect(x, y, width, height);
  }

  public flash(color: Color | null, duration: number): void {
    this.flashColor = color ? color.clone() : null;
    this.flashDuration = Math.max(0, duration | 0);
    this.flashMaxDuration = this.flashDuration;
  }

  public update(): void {
    if (this.flashDuration > 0) {
      this.flashDuration -= 1;
      if (this.flashDuration === 0) {
        this.flashColor = null;
      }
    }
  }

  public getEffectiveFlashColor(): Color | null {
    if (!this.flashColor || this.flashDuration <= 0 || this.flashMaxDuration <= 0) {
      return null;
    }
    const ratio = this.flashDuration / this.flashMaxDuration;
    return new Color(
      this.flashColor.red,
      this.flashColor.green,
      this.flashColor.blue,
      this.flashColor.alpha * ratio,
    );
  }
}

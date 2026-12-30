import { Bitmap, DEFAULT_FONT_STACK } from '../render/bitmap';
import { drawVxCursorRect, drawVxWindowFrame, sampleWindowTextColor } from '../render/windowVx';

/**
 * Runtime RPG Maker VX `Window.png` skinning bridge for Web Shell overlays and buttons.
 * Delegates all 9-slice frame and cursor drawing directly to `drawVxWindowFrame` and
 * `drawVxCursorRect` in `render/windowVx.ts`.
 */
export class VxUiSkinManager {
  private skinBitmap: Bitmap | null = null;
  private trackedElements = new Map<
    HTMLElement,
    {
      canvas: HTMLCanvasElement | null;
      backOpacity: number;
      drawFrame: boolean;
      showCursor: boolean;
      cursorInset: number;
    }
  >();
  private resizeObserver: ResizeObserver | null = null;

  constructor() {
    if (typeof document !== 'undefined') {
      document.documentElement.style.setProperty('--vx-font', DEFAULT_FONT_STACK);
    }
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (this.trackedElements.has(el)) {
            this.paintElement(el);
          }
        }
      });
    }
    this.syncPaletteVars();
  }

  public setWindowSkin(bmp: Bitmap | null): void {
    if (!bmp || bmp.disposed || bmp.isPlaceholder || bmp.width < 128 || bmp.height < 128) {
      return;
    }
    this.skinBitmap = bmp;
    this.syncPaletteVars();
    this.repaintAll();
  }

  private syncPaletteVars(): void {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const c = (idx: number): string => {
      const col = sampleWindowTextColor(this.skinBitmap, idx);
      return `rgb(${col.red | 0}, ${col.green | 0}, ${col.blue | 0})`;
    };
    root.style.setProperty('--vx-normal', c(0));
    root.style.setProperty('--vx-system', c(16));
    root.style.setProperty('--vx-crisis', c(17));
    root.style.setProperty('--vx-knockout', c(18));
    root.style.setProperty('--vx-gauge-bg', c(19));
    root.style.setProperty('--vx-hp', c(10));
    root.style.setProperty('--vx-mp', c(23));
    root.style.setProperty('--vx-good', c(24));
  }

  private releaseCanvas(rec: { canvas: HTMLCanvasElement | null }): void {
    if (rec.canvas) {
      rec.canvas.width = 0;
      rec.canvas.height = 0;
      rec.canvas.remove();
      rec.canvas = null;
    }
  }

  public decorate(
    el: HTMLElement,
    options: { backOpacity?: number; drawFrame?: boolean; showCursor?: boolean; cursorInset?: number } = {},
  ): void {
    let rec = this.trackedElements.get(el);
    if (!rec) {
      rec = {
        canvas: null,
        backOpacity: options.backOpacity ?? 232,
        drawFrame: options.drawFrame ?? true,
        showCursor: options.showCursor ?? false,
        cursorInset: options.cursorInset ?? 4,
      };
      this.trackedElements.set(el, rec);
      this.resizeObserver?.observe(el);
    } else {
      if (options.backOpacity !== undefined) rec.backOpacity = options.backOpacity;
      if (options.drawFrame !== undefined) rec.drawFrame = options.drawFrame;
      if (options.showCursor !== undefined) rec.showCursor = options.showCursor;
      if (options.cursorInset !== undefined) rec.cursorInset = options.cursorInset;
    }
    this.paintElement(el);
  }

  public setCursorActive(el: HTMLElement, active: boolean): void {
    const rec = this.trackedElements.get(el);
    if (!rec) {
      this.decorate(el, { showCursor: active });
      return;
    }
    if (rec.showCursor !== active) {
      rec.showCursor = active;
      this.paintElement(el);
    }
  }

  public undecorateDestroyedInside(container: HTMLElement): void {
    for (const [el, rec] of this.trackedElements) {
      if (container.contains(el)) {
        this.resizeObserver?.unobserve(el);
        this.releaseCanvas(rec);
        this.trackedElements.delete(el);
      }
    }
  }

  public repaintAll(): void {
    for (const [el, rec] of this.trackedElements) {
      if (!el.isConnected) {
        this.resizeObserver?.unobserve(el);
        this.releaseCanvas(rec);
        this.trackedElements.delete(el);
        continue;
      }
      this.paintElement(el);
    }
  }

  public paintElement(el: HTMLElement): void {
    const rec = this.trackedElements.get(el);
    if (!rec) return;
    const { backOpacity, drawFrame, showCursor, cursorInset } = rec;
    if (!drawFrame && !showCursor) {
      this.releaseCanvas(rec);
      return;
    }
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    if (w < 8 || h < 8) return;

    let canvas = rec.canvas;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'vx-skin-layer';
      canvas.setAttribute('aria-hidden', 'true');
      el.prepend(canvas);
      rec.canvas = canvas;
    } else if (!canvas.isConnected) {
      el.prepend(canvas);
    }

    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;

    const skin = this.skinBitmap && !this.skinBitmap.disposed ? this.skinBitmap.getCanvas() : null;
    if (drawFrame) {
      drawVxWindowFrame(ctx, skin, 0, 0, w, h, 255, backOpacity);
    }
    if (showCursor) {
      drawVxCursorRect(ctx, skin, cursorInset, cursorInset, w - cursorInset * 2, h - cursorInset * 2, 0.92);
    }
  }
}

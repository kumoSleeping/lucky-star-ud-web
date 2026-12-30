import { Color, Rect } from '../rvdata/types';
import { clamp } from '../math/ruby18';
import { Bitmap, RGSS_WIDTH } from './bitmap';

const VX_DEFAULT_TEXT_COLORS: readonly string[] = [
  '#ffffff', '#20a0d6', '#ff784c', '#66cc40', '#99ccff', '#ccc0ff', '#ffffa0', '#808080',
  '#c0c0c0', '#2080cc', '#ff3810', '#00a010', '#3e9ade', '#a098ff', '#ffcc20', '#000000',
  '#84aaff', '#ffff40', '#ff2020', '#202040', '#e08040', '#f0c040', '#4080c0', '#40c0f0',
  '#80ff80', '#c08080', '#8080ff', '#ff80ff', '#00a040', '#00e060', '#a060e0', '#c080ff',
];

/**
 * Exact LSUD `042_Window_Base.rb` constants!
 * Author explicitly customized HP gauge colors to `text_color(10)` / `text_color(10)`
 * (instead of vanilla VX 20/21) and MP gauge colors to `text_color(23)` / `text_color(23)`
 * (instead of vanilla VX 22/23).
 */
export const WLH = 24;
export const WINDOW_PADDING = 16;

export const LSUD_HP_GAUGE_COLOR1_INDEX = 10;
export const LSUD_HP_GAUGE_COLOR2_INDEX = 10;
export const LSUD_MP_GAUGE_COLOR1_INDEX = 23;
export const LSUD_MP_GAUGE_COLOR2_INDEX = 23;

export interface WindowActorView {
  name: string;
  className?: string;
  level: number;
  hp: number;
  maxhp: number;
  mp: number;
  maxmp: number;
  atk: number;
  def: number;
  spi: number;
  agi: number;
  faceName: string;
  faceIndex: number;
  characterName: string;
  characterIndex: number;
  states: ReadonlyArray<{ id?: number; icon_index: number }>;
}

export interface WindowItemView {
  name: string;
  icon_index: number;
}

export interface WindowAssetProvider {
  getWindowSkin(): Bitmap | null;
  getIconSet(): Bitmap | null;
  getFace(faceName: string): Bitmap | null;
  getCharacter(characterName: string): Bitmap | null;
  getSystem(name: string): Bitmap | null;
}

function parseHexColor(hex: string): Color {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return new Color(r, g, b, 255);
}

/**
 * Shared authentic RPG Maker VX `Window.png` 9-slice window background + border painter.
 * Single source of truth used by both in-canvas `WindowBase` and DOM `VxUiSkinManager`.
 */
export function drawVxWindowFrame(
  ctx: CanvasRenderingContext2D,
  skin: HTMLCanvasElement | null,
  x: number,
  y: number,
  width: number,
  height: number,
  opacity = 255,
  backOpacity = 200,
): void {
  if (opacity <= 0 || width < 4 || height < 4) return;
  const bgAlpha = Math.max(0, Math.min(1, (opacity / 255) * (backOpacity / 255)));
  const frameAlpha = Math.max(0, Math.min(1, opacity / 255));

  if (skin && skin.width >= 128 && skin.height >= 128) {
    // 1) Stretched background (0,0,64,64) + tiled pattern (0,64,64,64) clipped to interior
    ctx.save();
    ctx.globalAlpha = bgAlpha;
    ctx.drawImage(skin, 0, 0, 64, 64, x + 2, y + 2, width - 4, height - 4);
    ctx.beginPath();
    ctx.rect(x + 2, y + 2, Math.max(0, width - 4), Math.max(0, height - 4));
    ctx.clip();
    for (let ty = y + 2; ty < y + height - 2; ty += 64) {
      for (let tx = x + 2; tx < x + width - 2; tx += 64) {
        ctx.drawImage(skin, 0, 64, 64, 64, tx, ty, 64, 64);
      }
    }
    ctx.restore();

    // 2) 9-slice frame (64,0,64,64) with 16px corners
    ctx.save();
    ctx.globalAlpha = frameAlpha;
    const m = Math.min(16, Math.floor(width / 2), Math.floor(height / 2));
    const innerW = Math.max(0, width - m * 2);
    const innerH = Math.max(0, height - m * 2);
    ctx.drawImage(skin, 64, 0, m, m, x, y, m, m);
    ctx.drawImage(skin, 128 - m, 0, m, m, x + width - m, y, m, m);
    ctx.drawImage(skin, 64, 64 - m, m, m, x, y + height - m, m, m);
    ctx.drawImage(skin, 128 - m, 64 - m, m, m, x + width - m, y + height - m, m, m);
    if (innerW > 0) {
      ctx.drawImage(skin, 80, 0, 32, m, x + m, y, innerW, m);
      ctx.drawImage(skin, 80, 64 - m, 32, m, x + m, y + height - m, innerW, m);
    }
    if (innerH > 0) {
      ctx.drawImage(skin, 64, 16, m, 32, x, y + m, m, innerH);
      ctx.drawImage(skin, 128 - m, 16, m, 32, x + width - m, y + m, m, innerH);
    }
    ctx.restore();
  } else {
    ctx.save();
    ctx.fillStyle = `rgba(20, 34, 72, ${bgAlpha.toFixed(3)})`;
    ctx.fillRect(x + 2, y + 2, width - 4, height - 4);
    ctx.strokeStyle = `rgba(240, 245, 255, ${frameAlpha.toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, width - 2, height - 2);
    ctx.restore();
  }
}

/**
 * Shared authentic RPG Maker VX `Window.png` 4px 9-slice cursor painter (`(64,64,32,32)`).
 */
export function drawVxCursorRect(
  ctx: CanvasRenderingContext2D,
  skin: HTMLCanvasElement | null,
  cx: number,
  cy: number,
  cw: number,
  ch: number,
  alpha = 0.92,
): void {
  if (cw <= 0 || ch <= 0 || alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
  if (skin && skin.width >= 128 && skin.height >= 128) {
    const b = Math.min(4, Math.floor(cw / 2), Math.floor(ch / 2));
    const iw = Math.max(0, cw - b * 2);
    const ih = Math.max(0, ch - b * 2);
    ctx.drawImage(skin, 64, 64, b, b, cx, cy, b, b);
    ctx.drawImage(skin, 96 - b, 64, b, b, cx + cw - b, cy, b, b);
    ctx.drawImage(skin, 64, 96 - b, b, b, cx, cy + ch - b, b, b);
    ctx.drawImage(skin, 96 - b, 96 - b, b, b, cx + cw - b, cy + ch - b, b, b);
    if (iw > 0) {
      ctx.drawImage(skin, 68, 64, 24, b, cx + b, cy, iw, b);
      ctx.drawImage(skin, 68, 96 - b, 24, b, cx + b, cy + ch - b, iw, b);
    }
    if (ih > 0) {
      ctx.drawImage(skin, 64, 68, b, 24, cx, cy + b, b, ih);
      ctx.drawImage(skin, 96 - b, 68, b, 24, cx + cw - b, cy + b, b, ih);
    }
    if (iw > 0 && ih > 0) {
      ctx.drawImage(skin, 68, 68, 24, 24, cx + b, cy + b, iw, ih);
    }
  } else {
    ctx.fillStyle = 'rgba(130, 190, 255, 0.35)';
    ctx.fillRect(cx, cy, cw, ch);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(cx + 0.5, cy + 0.5, Math.max(0, cw - 1), Math.max(0, ch - 1));
  }
  ctx.restore();
}

export function sampleWindowTextColor(windowskin: Bitmap | null, n: number): Color {
  const idx = clamp(n | 0, 0, 31);
  if (windowskin && !windowskin.disposed && windowskin.width >= 128 && windowskin.height >= 128) {
    const x = 64 + (idx % 8) * 8;
    const y = 96 + Math.floor(idx / 8) * 8;
    const c = windowskin.getPixel(x, y);
    if (c.alpha > 0) return c;
  }
  return parseHexColor(VX_DEFAULT_TEXT_COLORS[idx] ?? '#ffffff');
}

interface PendingAssetDraw {
  assetKey: string;
  drawKey: string;
  anchorX: number;
  anchorY: number;
  replay: () => void;
}

const HOOKED_CONTENTS = new WeakSet<Bitmap>();

/**
 * Authentic RPG Maker VX `Window_Base` rendered with `Window.png` 9-slice skin.
 */
export class WindowBase {
  public x: number;
  public y: number;
  public width: number;
  public height: number;
  public z = 100;
  public ox = 0;
  public oy = 0;
  public opacity = 255;
  public backOpacity = 200;
  public contentsOpacity = 255;
  public openness = 255;
  public visible = true;
  public active = true;
  public pause = false;
  public cursorRect = new Rect(0, 0, 0, 0);
  public onNeedRefresh?: () => void;

  private _contents!: Bitmap;
  private pendingAssetCheckers: Array<() => boolean> = [];
  private pendingAssetCheckerKeys = new Set<string>();
  private pendingAssetDraws: PendingAssetDraw[] = [];

  protected assets: WindowAssetProvider | null;
  protected opening = false;
  protected closing = false;
  protected animCount = 0;

  constructor(
    x: number,
    y: number,
    width: number,
    height: number,
    assets: WindowAssetProvider | null = null,
  ) {
    this.x = x | 0;
    this.y = y | 0;
    this.width = Math.max(32, width | 0);
    this.height = Math.max(32, height | 0);
    this.assets = assets;
    this.contents = new Bitmap(
      Math.max(1, this.width - WINDOW_PADDING * 2),
      Math.max(1, this.height - WINDOW_PADDING * 2),
    );
  }

  public get contents(): Bitmap {
    return this._contents;
  }

  public set contents(bmp: Bitmap) {
    this.clearPendingAssets();
    this._contents = bmp;
    this.hookContentsBitmap(bmp);
  }

  private hookContentsBitmap(bmp: Bitmap): void {
    if (!bmp || HOOKED_CONTENTS.has(bmp)) return;
    HOOKED_CONTENTS.add(bmp);
    const origClear = bmp.clear.bind(bmp);
    bmp.clear = (): void => {
      if (this._contents === bmp) {
        this.clearPendingAssets();
      }
      origClear();
    };
    const origClearRect = bmp.clearRect.bind(bmp);
    bmp.clearRect = (rx: number, ry: number, rw: number, rh: number): void => {
      if (this._contents === bmp && this.pendingAssetDraws.length > 0 && rw > 0 && rh > 0) {
        this.pendingAssetDraws = this.pendingAssetDraws.filter(
          (d) => d.anchorX < rx || d.anchorX >= rx + rw || d.anchorY < ry || d.anchorY >= ry + rh,
        );
      }
      origClearRect(rx, ry, rw, rh);
    };
  }

  protected clearPendingAssets(): void {
    this.pendingAssetCheckers = [];
    this.pendingAssetCheckerKeys.clear();
    this.pendingAssetDraws = [];
  }

  private registerPendingAsset(
    assetKey: string,
    checker: () => boolean,
    draw?: PendingAssetDraw,
  ): void {
    if (!this.pendingAssetCheckerKeys.has(assetKey)) {
      this.pendingAssetCheckerKeys.add(assetKey);
      this.pendingAssetCheckers.push(checker);
    }
    if (draw) {
      const existingIdx = this.pendingAssetDraws.findIndex((d) => d.drawKey === draw.drawKey);
      if (existingIdx >= 0) {
        this.pendingAssetDraws[existingIdx] = draw;
      } else {
        this.pendingAssetDraws.push(draw);
      }
    }
  }

  public setAssetProvider(assets: WindowAssetProvider | null): void {
    this.assets = assets;
  }

  public createContents(w = this.width - WINDOW_PADDING * 2, h = this.height - WINDOW_PADDING * 2): void {
    this._contents?.dispose();
    this.contents = new Bitmap(Math.max(1, w | 0), Math.max(1, h | 0));
  }

  public dispose(): void {
    this.clearPendingAssets();
    this._contents.dispose();
  }

  public open(): void {
    if (this.openness < 255) this.opening = true;
    this.closing = false;
  }

  public close(): void {
    if (this.openness > 0) this.closing = true;
    this.opening = false;
  }

  public isOpen(): boolean {
    return this.openness >= 255;
  }

  public isClosed(): boolean {
    return this.openness <= 0;
  }

  public update(): void {
    this.animCount = (this.animCount + 1) | 0;
    if (this.opening) {
      this.openness = Math.min(255, this.openness + 48);
      if (this.openness >= 255) this.opening = false;
    } else if (this.closing) {
      this.openness = Math.max(0, this.openness - 48);
      if (this.openness <= 0) this.closing = false;
    }

    if (this.pendingAssetCheckers.length > 0 && this.pendingAssetCheckers.some((check) => check())) {
      if (this.onNeedRefresh) {
        this.clearPendingAssets();
        this.onNeedRefresh();
      } else {
        const queuedDraws = [...this.pendingAssetDraws];
        this.clearPendingAssets();
        for (const entry of queuedDraws) {
          entry.replay();
        }
      }
    }
  }

  public textColor(n: number): Color {
    const skin = this.assets?.getWindowSkin() ?? null;
    if (this.assets && (!skin || skin.isPlaceholder)) {
      this.registerPendingAsset('windowskin', () => {
        const s = this.assets?.getWindowSkin();
        return Boolean(s && !s.isPlaceholder);
      });
    }
    return sampleWindowTextColor(skin, n);
  }

  public normalColor(): Color {
    return this.textColor(0);
  }
  public systemColor(): Color {
    return this.textColor(16);
  }
  public crisisColor(): Color {
    return this.textColor(17);
  }
  public knockoutColor(): Color {
    return this.textColor(18);
  }
  public gaugeBackColor(): Color {
    return this.textColor(19);
  }
  /** LSUD `042_Window_Base.rb:107` -> `text_color(10)` */
  public hpGaugeColor1(): Color {
    return this.textColor(LSUD_HP_GAUGE_COLOR1_INDEX);
  }
  /** LSUD `042_Window_Base.rb:113` -> `text_color(10)` */
  public hpGaugeColor2(): Color {
    return this.textColor(LSUD_HP_GAUGE_COLOR2_INDEX);
  }
  /** LSUD `042_Window_Base.rb:119` -> `text_color(23)` */
  public mpGaugeColor1(): Color {
    return this.textColor(LSUD_MP_GAUGE_COLOR1_INDEX);
  }
  /** LSUD `042_Window_Base.rb:125` -> `text_color(23)` */
  public mpGaugeColor2(): Color {
    return this.textColor(LSUD_MP_GAUGE_COLOR2_INDEX);
  }
  public powerUpColor(): Color {
    return this.textColor(24);
  }
  public powerDownColor(): Color {
    return this.textColor(25);
  }

  public hpColor(actor: Pick<WindowActorView, 'hp' | 'maxhp'>): Color {
    if (actor.hp === 0) return this.knockoutColor();
    if (actor.hp < Math.floor(actor.maxhp / 4)) return this.crisisColor();
    return this.normalColor();
  }

  public mpColor(actor: Pick<WindowActorView, 'mp' | 'maxmp'>): Color {
    if (actor.mp < Math.floor(actor.maxmp / 4)) return this.crisisColor();
    return this.normalColor();
  }

  public drawIcon(iconIndex: number, x: number, y: number, enabled = true): void {
    if (iconIndex <= 0 && !this.assets) return;
    const iconset = this.assets?.getIconSet() ?? null;
    if (!iconset || iconset.isPlaceholder) {
      if (this.assets) {
        this.registerPendingAsset(
          'iconset',
          () => {
            const b = this.assets?.getIconSet();
            return Boolean(b && !b.isPlaceholder);
          },
          {
            assetKey: 'iconset',
            drawKey: `icon:${x}:${y}`,
            anchorX: x,
            anchorY: y,
            replay: () => this.drawIcon(iconIndex, x, y, enabled),
          },
        );
      }
      return;
    }
    const rect = new Rect((iconIndex % 16) * 24, Math.floor(iconIndex / 16) * 24, 24, 24);
    this.contents.blt(x, y, iconset, rect, enabled ? 255 : 128);
  }

  public drawFace(faceName: string, faceIndex: number, x: number, y: number, size = 96): void {
    if (!faceName) return;
    const bmp = this.assets?.getFace(faceName) ?? null;
    if (!bmp || bmp.isPlaceholder) {
      if (this.assets) {
        const assetKey = `face:${faceName}`;
        this.registerPendingAsset(
          assetKey,
          () => {
            const b = this.assets?.getFace(faceName);
            return Boolean(b && !b.isPlaceholder);
          },
          {
            assetKey,
            drawKey: `face:${x}:${y}:${size}`,
            anchorX: x,
            anchorY: y,
            replay: () => this.drawFace(faceName, faceIndex, x, y, size),
          },
        );
      }
      return;
    }
    const sx = (faceIndex % 4) * 96 + Math.floor((96 - size) / 2);
    const sy = Math.floor(faceIndex / 4) * 96 + Math.floor((96 - size) / 2);
    this.contents.blt(x, y, bmp, new Rect(sx, sy, size, size));
  }

  public drawCharacter(characterName: string, characterIndex: number, x: number, y: number): void {
    if (!characterName) return;
    const bmp = this.assets?.getCharacter(characterName) ?? null;
    if (!bmp || bmp.isPlaceholder) {
      if (this.assets) {
        const assetKey = `char:${characterName}`;
        this.registerPendingAsset(
          assetKey,
          () => {
            const b = this.assets?.getCharacter(characterName);
            return Boolean(b && !b.isPlaceholder);
          },
          {
            assetKey,
            drawKey: `char:${x}:${y}`,
            anchorX: x,
            anchorY: y,
            replay: () => this.drawCharacter(characterName, characterIndex, x, y),
          },
        );
      }
      return;
    }
    const sign = /^([!$]{1,2})/.exec(characterName);
    const single = Boolean(sign && sign[1]!.includes('$'));
    const cw = Math.floor(bmp.width / (single ? 3 : 12));
    const ch = Math.floor(bmp.height / (single ? 4 : 8));
    const n = characterIndex | 0;
    const sx = ((n % 4) * 3 + 1) * cw;
    const sy = Math.floor(n / 4) * 4 * ch;
    this.contents.blt(x - Math.floor(cw / 2), y - ch, bmp, new Rect(sx, sy, cw, ch));
  }

  public drawActorName(actor: WindowActorView, x: number, y: number): void {
    this.contents.font.color = this.hpColor(actor);
    this.contents.drawText(x, y, 108, WLH, actor.name);
  }

  public drawActorClass(actor: WindowActorView, x: number, y: number): void {
    this.contents.font.color = this.normalColor();
    this.contents.drawText(x, y, 108, WLH, actor.className ?? '');
  }

  public drawActorLevel(actor: WindowActorView, x: number, y: number, levelLabel = 'Lv'): void {
    this.contents.font.color = this.systemColor();
    this.contents.drawText(x, y, 32, WLH, levelLabel);
    this.contents.font.color = this.normalColor();
    this.contents.drawText(x + 32, y, 24, WLH, actor.level, 2);
  }

  public drawActorState(actor: WindowActorView, x: number, y: number, width = 96): void {
    let count = 0;
    for (const state of actor.states) {
      this.drawIcon(state.icon_index, x + 24 * count, y);
      count += 1;
      if (24 * count > width - 24) break;
    }
  }

  public drawActorHpGauge(actor: Pick<WindowActorView, 'hp' | 'maxhp'>, x: number, y: number, width = 120): void {
    const gw = Math.floor((width * clamp(actor.hp, 0, Math.max(1, actor.maxhp))) / Math.max(1, actor.maxhp));
    this.contents.fillRect(x, y + WLH - 8, width, 6, this.gaugeBackColor());
    this.contents.gradientFillRect(x, y + WLH - 8, gw, 6, this.hpGaugeColor1(), this.hpGaugeColor2());
  }

  public drawActorHp(
    actor: Pick<WindowActorView, 'hp' | 'maxhp'>,
    x: number,
    y: number,
    width = 120,
    hpLabel = 'HP',
  ): void {
    this.drawActorHpGauge(actor, x, y, width);
    this.contents.font.color = this.systemColor();
    this.contents.drawText(x, y, 30, WLH, hpLabel);
    this.contents.font.color = this.hpColor(actor);
    const xr = x + width;
    if (width < 120) {
      this.contents.drawText(xr - 40, y, 40, WLH, actor.hp, 2);
    } else {
      this.contents.drawText(xr - 90, y, 40, WLH, actor.hp, 2);
      this.contents.font.color = this.normalColor();
      this.contents.drawText(xr - 50, y, 10, WLH, '/', 2);
      this.contents.drawText(xr - 40, y, 40, WLH, actor.maxhp, 2);
    }
  }

  public drawActorMpGauge(actor: Pick<WindowActorView, 'mp' | 'maxmp'>, x: number, y: number, width = 120): void {
    const denom = Math.max(actor.maxmp, 1);
    const gw = Math.floor((width * clamp(actor.mp, 0, denom)) / denom);
    this.contents.fillRect(x, y + WLH - 8, width, 6, this.gaugeBackColor());
    this.contents.gradientFillRect(x, y + WLH - 8, gw, 6, this.mpGaugeColor1(), this.mpGaugeColor2());
  }

  public drawActorMp(
    actor: Pick<WindowActorView, 'mp' | 'maxmp'>,
    x: number,
    y: number,
    width = 120,
    mpLabel = 'MP',
  ): void {
    this.drawActorMpGauge(actor, x, y, width);
    this.contents.font.color = this.systemColor();
    this.contents.drawText(x, y, 30, WLH, mpLabel);
    this.contents.font.color = this.mpColor(actor);
    const xr = x + width;
    if (width < 120) {
      this.contents.drawText(xr - 40, y, 40, WLH, actor.mp, 2);
    } else {
      this.contents.drawText(xr - 90, y, 40, WLH, actor.mp, 2);
      this.contents.font.color = this.normalColor();
      this.contents.drawText(xr - 50, y, 10, WLH, '/', 2);
      this.contents.drawText(xr - 40, y, 40, WLH, actor.maxmp, 2);
    }
  }

  public drawItemName(item: WindowItemView | null, x: number, y: number, enabled = true, maxWidth = 172): void {
    if (!item) return;
    this.drawIcon(item.icon_index, x, y, enabled);
    const col = this.normalColor();
    col.alpha = enabled ? 255 : 128;
    this.contents.font.color = col;
    this.contents.drawText(x + 24, y, maxWidth, WLH, item.name);
  }

  public drawCurrencyValue(value: number, x: number, y: number, width: number, unit = 'G'): void {
    const cx = this.contents.textSize(unit).width;
    this.contents.font.color = this.normalColor();
    this.contents.drawText(x, y, Math.max(0, width - cx - 2), WLH, value, 2);
    this.contents.font.color = this.systemColor();
    this.contents.drawText(x, y, width, WLH, unit, 2);
  }

  public containsPoint(px: number, py: number): boolean {
    if (!this.visible || this.openness <= 0) return false;
    return px >= this.x && py >= this.y && px < this.x + this.width && py < this.y + this.height;
  }

  public render(ctx: CanvasRenderingContext2D): void {
    if (!this.visible || this.openness <= 0) return;

    const scaleY = this.openness / 255;
    const renderH = Math.max(2, Math.round(this.height * scaleY));
    const renderY = Math.round(this.y + (this.height - renderH) / 2);
    const skin = this.assets?.getWindowSkin()?.getCanvas() ?? null;

    ctx.save();
    // 1. Window background + 9-slice border (shared helper)
    if (this.opacity > 0) {
      drawVxWindowFrame(ctx, skin, this.x, renderY, this.width, renderH, this.opacity, this.backOpacity);
    }

    // 2. Cursor & Contents (only drawn when fully open)
    if (this.openness >= 255) {
      const contentX = this.x + WINDOW_PADDING;
      const contentY = this.y + WINDOW_PADDING;
      const contentW = Math.max(0, this.width - WINDOW_PADDING * 2);
      const contentH = Math.max(0, this.height - WINDOW_PADDING * 2);

      ctx.save();
      ctx.beginPath();
      ctx.rect(contentX, contentY, contentW, contentH);
      ctx.clip();

      // Cursor rectangle
      if (this.cursorRect.width > 0 && this.cursorRect.height > 0) {
        const cx = contentX + this.cursorRect.x - this.ox;
        const cy = contentY + this.cursorRect.y - this.oy;
        const cw = this.cursorRect.width;
        const ch = this.cursorRect.height;
        const pulse = this.active
          ? 0.55 + 0.45 * Math.abs(Math.sin((this.animCount * Math.PI) / 30))
          : 0.45;
        drawVxCursorRect(ctx, skin, cx, cy, cw, ch, pulse);
      }

      // Window contents bitmap
      const cCanvas = this.contents.getCanvas();
      if (cCanvas && this.contentsOpacity > 0) {
        ctx.save();
        ctx.globalAlpha = this.contentsOpacity / 255;
        ctx.drawImage(cCanvas, contentX - this.ox, contentY - this.oy);
        ctx.restore();
      }

      ctx.restore();

      // Scroll arrows if contents overflow vertically
      if (skin && this.contents.height > contentH) {
        if (this.oy > 0) {
          ctx.drawImage(skin, 88, 8, 16, 8, this.x + Math.floor(this.width / 2) - 8, this.y + 4, 16, 8);
        }
        if (this.oy + contentH < this.contents.height) {
          ctx.drawImage(
            skin,
            88,
            48,
            16,
            8,
            this.x + Math.floor(this.width / 2) - 8,
            this.y + this.height - 12,
            16,
            8,
          );
        }
      }

      // Pause indicator (96,64,32,32 -> 4 frames of 16×16)
      if (this.pause) {
        const frame = Math.floor(this.animCount / 10) % 4;
        const px = this.x + Math.floor(this.width / 2) - 8;
        const py = this.y + this.height - 16;
        if (skin && skin.width >= 128 && skin.height >= 128) {
          ctx.drawImage(
            skin,
            96 + (frame % 2) * 16,
            64 + Math.floor(frame / 2) * 16,
            16,
            16,
            px,
            py,
            16,
            16,
          );
        } else {
          ctx.fillStyle = '#fff080';
          ctx.fillRect(px + 4, py + 4, 8, 6);
        }
      }
    }

    ctx.restore();
  }
}

export interface WindowInputSnapshot {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  pageUp: boolean;
  pageDown: boolean;
  confirm: boolean;
  cancel: boolean;
  pointerX: number;
  pointerY: number;
  pointerMoved: boolean;
  pointerClicked: boolean;
}

/**
 * RPG Maker VX `Window_Selectable` with keyboard + pointer/touch hover/click hit-testing.
 */
export class WindowSelectable extends WindowBase {
  public itemMax = 1;
  public columnMax = 1;
  public spacing = 32;
  public itemHeight = WLH;
  protected _index = -1;
  public helpWindow: WindowHelp | null = null;
  public onPlayCursor?: () => void;

  constructor(
    x: number,
    y: number,
    width: number,
    height: number,
    assets: WindowAssetProvider | null = null,
    spacing = 32,
  ) {
    super(x, y, width, height, assets);
    this.spacing = spacing;
  }

  get index(): number {
    return this._index;
  }

  set index(val: number) {
    const next = val | 0;
    if (this.itemMax <= 0 && next !== 99) {
      this._index = -1;
    } else {
      this._index = next;
    }
    this.updateCursor();
    this.callUpdateHelp();
  }

  public rowMax(): number {
    return Math.max(1, Math.floor((this.itemMax + this.columnMax - 1) / this.columnMax));
  }

  public topRow(): number {
    return Math.floor(this.oy / this.itemHeight);
  }

  public setTopRow(row: number): void {
    const maxTop = Math.max(0, this.rowMax() - this.pageRowMax());
    this.oy = clamp(row | 0, 0, maxTop) * this.itemHeight;
  }

  public pageRowMax(): number {
    return Math.max(1, Math.floor((this.height - WINDOW_PADDING * 2) / this.itemHeight));
  }

  public pageItemMax(): number {
    return this.pageRowMax() * this.columnMax;
  }

  public itemRect(index: number): Rect {
    const rect = new Rect();
    rect.width = Math.floor((this.contents.width + this.spacing) / this.columnMax) - this.spacing;
    rect.height = this.itemHeight;
    rect.x = (index % this.columnMax) * (rect.width + this.spacing);
    rect.y = Math.floor(index / this.columnMax) * this.itemHeight;
    return rect;
  }

  public updateCursor(): void {
    if (this._index < 0 || this.itemMax <= 0 || (this._index >= this.itemMax && this._index !== 99)) {
      this.cursorRect.empty();
      return;
    }
    const row = Math.floor(this._index / this.columnMax);
    if (row < this.topRow()) this.setTopRow(row);
    if (row > this.topRow() + this.pageRowMax() - 1) {
      this.setTopRow(row - this.pageRowMax() + 1);
    }
    const rect = this.itemRect(this._index);
    this.cursorRect.set(rect);
  }

  protected callUpdateHelp(): void {
    if (this.active && this.helpWindow) {
      this.updateHelp();
    }
  }

  public updateHelp(): void {
    // Subclasses override
  }

  /**
   * Maps a native `544×416` pointer coordinate to an item index if inside contents bounds.
   */
  public hitTestPointer(px: number, py: number): number {
    const cx = this.x + WINDOW_PADDING;
    const cy = this.y + WINDOW_PADDING;
    const cw = this.width - WINDOW_PADDING * 2;
    const ch = this.height - WINDOW_PADDING * 2;
    if (px < cx || py < cy || px >= cx + cw || py >= cy + ch) return -1;

    const relX = px - cx + this.ox;
    const relY = py - cy + this.oy;
    for (let i = 0; i < this.itemMax; i++) {
      const r = this.itemRect(i);
      if (relX >= r.x && relX < r.x + r.width && relY >= r.y && relY < r.y + r.height) {
        return i;
      }
    }
    return -1;
  }

  /**
   * Processes keyboard + pointer navigation. Returns `true` if pointer clicked on a valid item.
   */
  public processInput(input: WindowInputSnapshot): boolean {
    if (!this.active || !this.visible || this.itemMax <= 0) return false;
    const lastIndex = this._index;

    if (input.down) {
      if (this._index < this.itemMax - this.columnMax) {
        this._index = Math.min(this._index + this.columnMax, this.itemMax - 1);
      } else if (this.columnMax === 1) {
        this._index = 0;
      }
    }
    if (input.up) {
      if (this._index >= this.columnMax) {
        this._index -= this.columnMax;
      } else if (this.columnMax === 1) {
        this._index = this.itemMax - 1;
      }
    }
    if (input.right && this.columnMax >= 2 && this._index < this.itemMax - 1) {
      this._index += 1;
    }
    if (input.left && this.columnMax >= 2 && this._index > 0) {
      this._index -= 1;
    }
    if (input.pageDown && this.topRow() + this.pageRowMax() < this.rowMax()) {
      this.setTopRow(this.topRow() + this.pageRowMax());
      this._index = Math.min(this._index + this.pageItemMax(), this.itemMax - 1);
    }
    if (input.pageUp && this.topRow() > 0) {
      this.setTopRow(this.topRow() - this.pageRowMax());
      this._index = Math.max(this._index - this.pageItemMax(), 0);
    }

    let pointerTriggered = false;
    if (input.pointerMoved || input.pointerClicked) {
      const hit = this.hitTestPointer(input.pointerX, input.pointerY);
      if (hit >= 0) {
        this._index = hit;
        if (input.pointerClicked) pointerTriggered = true;
      }
    }

    if (this._index !== lastIndex) {
      this.onPlayCursor?.();
      this.updateCursor();
      this.callUpdateHelp();
    }
    return pointerTriggered;
  }
}

export class WindowCommand extends WindowSelectable {
  public commands: string[];
  public enabledFlags: boolean[];

  constructor(
    width: number,
    commands: string[],
    assets: WindowAssetProvider | null = null,
    columnMax = 1,
    rowMax = 0,
    spacing = 32,
  ) {
    const rows = rowMax > 0 ? rowMax : Math.max(1, Math.floor((commands.length + columnMax - 1) / columnMax));
    super(0, 0, width, rows * WLH + 32, assets, spacing);
    this.commands = [...commands];
    this.enabledFlags = commands.map(() => true);
    this.itemMax = commands.length;
    this.columnMax = columnMax;
    this.onNeedRefresh = () => this.refresh();
    this.refresh();
    this.index = commands.length > 0 ? 0 : -1;
  }

  public setEnabled(index: number, enabled: boolean): void {
    if (index < 0 || index >= this.enabledFlags.length) return;
    this.enabledFlags[index] = enabled;
    this.drawItem(index, enabled);
  }

  public isEnabled(index: number): boolean {
    return this.enabledFlags[index] ?? false;
  }

  public refresh(): void {
    this.contents.clear();
    for (let i = 0; i < this.commands.length; i++) {
      this.drawItem(i, this.enabledFlags[i] ?? true);
    }
  }

  public drawItem(index: number, enabled = true): void {
    const rect = this.itemRect(index);
    this.contents.clearRect(rect.x, rect.y, rect.width, rect.height);
    const col = this.normalColor();
    col.alpha = enabled ? 255 : 128;
    this.contents.font.color = col;
    this.contents.drawText(rect.x + 4, rect.y, rect.width - 8, rect.height, this.commands[index] ?? '');
  }
}

export class WindowHelp extends WindowBase {
  private text = '';
  private align: 0 | 1 | 2 = 0;

  constructor(assets: WindowAssetProvider | null = null) {
    super(0, 0, RGSS_WIDTH, WLH + 32, assets);
    this.onNeedRefresh = () => this.refresh();
  }

  public setText(text: string, align: 0 | 1 | 2 = 0): void {
    if (text === this.text && align === this.align) return;
    this.text = text;
    this.align = align;
    this.refresh();
  }

  public refresh(): void {
    this.contents.clear();
    this.contents.font.color = this.normalColor();
    this.contents.drawText(4, 0, this.contents.width - 8, WLH, this.text, this.align);
  }
}

export class WindowGold extends WindowBase {
  private value = 0;
  private unit = 'G';

  constructor(x: number, y: number, assets: WindowAssetProvider | null = null) {
    super(x, y, 160, WLH + 32, assets);
    this.onNeedRefresh = () => this.refresh(this.value, this.unit);
  }

  public refresh(gold: number, unit = 'G'): void {
    this.value = gold;
    this.unit = unit;
    this.contents.clear();
    this.drawCurrencyValue(this.value, 4, 0, this.contents.width - 8, this.unit);
  }
}

export interface MessageStateBridge {
  texts: string[];
  faceName: string;
  faceIndex: number;
  background: number;
  position: number;
  choiceStart: number;
  choiceMax: number;
  choiceCancelType: number;
  choiceProc: ((choiceIndex: number) => void) | null;
  numInputVariableId: number;
  numInputDigitsMax: number;
  visible: boolean;
  inBattle?: boolean;
  isJapaneseLocale?: boolean;
  getVariable(id: number): number;
  setVariable(id: number, value: number): void;
  getActorName(id: number): string;
  getGold(): number;
  getGoldUnit(): string;
  clear(): void;
}

/**
 * Pure RGSS2 control code pre-processor matching `063_Window_Message.rb:207-220`
 * (including double `\V[n]` pass and `\$` gold alias).
 */
export function convertMessageControlCodes(
  rawText: string,
  getVariable: (id: number) => number,
  getActorName: (id: number) => string,
): string {
  let text = rawText;
  text = text.replace(/\\V\[(\d+)\]/gi, (_, id) => String(getVariable(Number(id))));
  text = text.replace(/\\V\[(\d+)\]/gi, (_, id) => String(getVariable(Number(id))));
  text = text.replace(/\\N\[(\d+)\]/gi, (_, id) => getActorName(Number(id)));
  text = text.replace(/\\C\[(\d+)\]/gi, (_, id) => `\x01[${id}]`);
  text = text.replace(/\\[G$]/g, '\x02');
  text = text.replace(/\\\./g, '\x03');
  text = text.replace(/\\\|/g, '\x04');
  text = text.replace(/\\!/g, '\x05');
  text = text.replace(/\\>/g, '\x06');
  text = text.replace(/\\</g, '\x07');
  text = text.replace(/\\\^/g, '\x08');
  text = text.replace(/\\\\/g, '\\');
  return text;
}

/**
 * CJK & English safe word-wrap for localized dialogue lines that overflow the message box.
 * Only used for non-Japanese locales (`!msg.isJapaneseLocale`); original Japanese lines never auto-wrap.
 */
export function wrapLocalizedMessageLine(
  line: string,
  maxWidth: number,
  measureWidth: (s: string) => number,
): string[] {
  const plain = line.replace(/\x01\[\d+\]|[\x02-\x08]/g, '');
  if (measureWidth(plain) <= maxWidth) {
    return [line];
  }

  const out: string[] = [];
  let current = '';
  let currentWidth = 0;
  let i = 0;

  while (i < line.length) {
    const ch = line[i]!;
    // Keep control tokens intact with zero visual width
    if (ch === '\x01') {
      const m = /^\x01\[\d+\]/.exec(line.slice(i));
      if (m) {
        current += m[0];
        i += m[0].length;
        continue;
      }
    }
    if (ch >= '\x02' && ch <= '\x08') {
      current += ch;
      i += 1;
      continue;
    }

    const w = measureWidth(ch);
    if (currentWidth + w > maxWidth && current.length > 0) {
      // Avoid breaking inside an ASCII word if a recent space exists
      const lastSpace = current.lastIndexOf(' ');
      if (lastSpace > current.length - 16 && lastSpace > 0 && ch.charCodeAt(0) < 0x80) {
        out.push(current.slice(0, lastSpace));
        current = current.slice(lastSpace + 1) + ch;
        currentWidth = measureWidth(current.replace(/\x01\[\d+\]|[\x02-\x08]/g, ''));
      } else {
        out.push(current);
        current = ch;
        currentWidth = w;
      }
    } else {
      current += ch;
      currentWidth += w;
    }
    i += 1;
  }

  if (current.length > 0) {
    out.push(current);
  }
  return out;
}

/**
 * Authentic RPG Maker VX `Window_Message` with full control codes, face portrait,
 * choices, number input, gold window, and CJK word-wrap overflow safety (localized mode only).
 */
export class WindowMessage extends WindowSelectable {
  public static readonly MAX_LINE = 4;

  private remainingText: string | null = null;
  private contentsX = 0;
  private contentsY = 0;
  private lineCount = 0;
  private waitCount = 0;
  private background = 0;
  private position = 2;
  private showFast = false;
  private lineShowFast = false;
  private pauseSkip = false;
  private goldWindow: WindowGold;
  private numInputActive = false;
  private numInputDigits = 1;
  private numInputValue = 0;
  private numInputCursor = 0;
  private choiceRowStart = 0;
  private choiceLeft = 0;

  public onPlayDecision?: () => void;
  public onPlayCancel?: () => void;

  public override itemRect(index: number): Rect {
    return new Rect(
      this.choiceLeft,
      (this.choiceRowStart + index) * WLH,
      Math.max(1, this.contents.width - this.choiceLeft),
      WLH,
    );
  }

  constructor(assets: WindowAssetProvider | null = null) {
    super(0, 288, RGSS_WIDTH, 128, assets);
    this.z = 200;
    this.active = false;
    this._index = -1;
    this.openness = 0;
    this.goldWindow = new WindowGold(384, 0, assets);
    this.goldWindow.openness = 0;
  }

  public override setAssetProvider(assets: WindowAssetProvider | null): void {
    super.setAssetProvider(assets);
    this.goldWindow.setAssetProvider(assets);
  }

  public updateMessageState(
    msg: MessageStateBridge,
    input: WindowInputSnapshot & { confirmHeld: boolean },
  ): void {
    super.update();
    this.goldWindow.update();

    // Update showFast
    if (this.pause || this.openness < 255) {
      this.showFast = false;
    } else if ((input.confirm || input.pointerClicked) && this.waitCount < 2) {
      this.showFast = true;
    } else if (!input.confirmHeld) {
      this.showFast = false;
    }
    if (this.showFast && this.waitCount > 0) {
      this.waitCount -= 1;
    }

    if (this.opening || this.closing) return;

    if (this.waitCount > 0) {
      this.waitCount -= 1;
    } else if (this.pause) {
      if (input.confirm || input.cancel || input.pointerClicked) {
        this.pause = false;
        if (this.remainingText && this.remainingText.length > 0) {
          if (this.lineCount >= WindowMessage.MAX_LINE) {
            this.newPage(msg);
          }
        } else {
          this.terminateMessage(msg);
        }
      }
    } else if (this.active) {
      // Choice selection
      const clickedChoice = this.processInput(input);
      if (input.cancel && msg.choiceCancelType > 0) {
        this.onPlayCancel?.();
        msg.choiceProc?.(msg.choiceCancelType - 1);
        this.terminateMessage(msg);
      } else if (input.confirm || clickedChoice) {
        this.onPlayDecision?.();
        msg.choiceProc?.(Math.max(0, this.index));
        this.terminateMessage(msg);
      }
    } else if (this.numInputActive) {
      this.processNumberInput(msg, input);
    } else if (this.remainingText !== null) {
      this.advanceMessageChars(msg);
    } else if (this.shouldContinue(msg)) {
      this.startMessage(msg);
      this.open();
      msg.visible = true;
    } else {
      this.close();
      msg.visible = this.closing;
    }
  }

  private shouldContinue(msg: MessageStateBridge): boolean {
    if (msg.numInputVariableId > 0) return true;
    if (msg.texts.length === 0) return false;
    if (this.openness > 0 && !msg.inBattle) {
      if (this.background !== msg.background) return false;
      if (this.position !== msg.position) return false;
    }
    return true;
  }

  private startMessage(msg: MessageStateBridge): void {
    const leftMargin = msg.faceName ? 112 : 0;
    this.choiceLeft = leftMargin;
    const availW = this.contents.width - leftMargin;
    const preLines: string[] = [];
    const choiceLines: string[] = [];

    for (let i = 0; i < msg.texts.length; i++) {
      const isChoice = msg.choiceMax > 0 && i >= msg.choiceStart;
      const prefix = isChoice ? '　　' : '';
      const raw = prefix + (msg.texts[i] ?? '');
      const converted = convertMessageControlCodes(
        raw,
        (id) => msg.getVariable(id),
        (id) => msg.getActorName(id),
      );
      if (isChoice) {
        choiceLines.push(converted);
      } else if (msg.isJapaneseLocale === true) {
        preLines.push(converted);
      } else {
        const wrapped = wrapLocalizedMessageLine(converted, availW, (s) => this.contents.textSize(s).width);
        preLines.push(...wrapped);
      }
    }

    const lines: string[] = [...preLines];
    if (msg.choiceMax > 0 && choiceLines.length > 0) {
      const remOnPage = preLines.length % WindowMessage.MAX_LINE;
      if (preLines.length > 0 && remOnPage + choiceLines.length > WindowMessage.MAX_LINE) {
        // If localized wrapping expanded the question so choices wouldn't fit on the same 4-line page,
        // pad to the next 4-line page boundary so choices render together at row 0 of the next page!
        const pad = remOnPage === 0 ? 0 : WindowMessage.MAX_LINE - remOnPage;
        for (let p = 0; p < pad; p++) lines.push('');
        this.choiceRowStart = 0;
      } else {
        this.choiceRowStart = preLines.length === 0 ? 0 : remOnPage;
      }
      lines.push(...choiceLines);
    } else {
      this.choiceRowStart = 0;
    }

    this.remainingText = lines.join('\x00') + '\x00';
    this.itemMax = msg.choiceMax;
    this.resetWindow(msg);
    this.newPage(msg);
  }

  private resetWindow(msg: MessageStateBridge): void {
    this.background = msg.background;
    this.position = msg.position;
    this.opacity = this.background === 0 ? 255 : 0;
    if (this.position === 0) {
      this.y = 0;
      this.goldWindow.y = 360;
    } else if (this.position === 1) {
      this.y = 144;
      this.goldWindow.y = 0;
    } else {
      this.y = 288;
      this.goldWindow.y = 0;
    }
  }

  private newPage(msg: MessageStateBridge): void {
    this.contents.clear();
    if (msg.faceName) {
      this.drawFace(msg.faceName, msg.faceIndex, 0, 0);
      this.contentsX = 112;
    } else {
      this.contentsX = 0;
    }
    this.contentsY = 0;
    this.lineCount = 0;
    this.showFast = false;
    this.lineShowFast = false;
    this.pauseSkip = false;
    this.contents.font.color = this.textColor(0);
  }

  /**
   * Re-renders an already-open message box immediately when the player toggles locale mid-dialogue.
   */
  public refreshForLocaleChange(msg: MessageStateBridge): void {
    if (!msg.visible || msg.texts.length === 0) return;
    const prevChoiceIndex = this.active ? this.index : 0;
    this.pause = false;
    this.active = false;
    this.numInputActive = false;
    this.waitCount = 0;
    this.startMessage(msg);
    this.openness = 255;
    let guard = 0;
    while (this.remainingText !== null && !this.pause && !this.active && !this.numInputActive && guard < 32) {
      guard += 1;
      this.waitCount = 0;
      this.showFast = true;
      this.advanceMessageChars(msg);
    }
    this.waitCount = 0;
    if (this.active && this.itemMax > 0) {
      this.index = Math.max(0, Math.min(this.itemMax - 1, prevChoiceIndex));
      this.updateChoiceCursor(msg);
    }
  }

  private newLine(msg: MessageStateBridge): void {
    this.contentsX = msg.faceName ? 112 : 0;
    this.contentsY += WLH;
    this.lineCount += 1;
    this.lineShowFast = false;
  }

  private advanceMessageChars(msg: MessageStateBridge): void {
    while (this.remainingText !== null) {
      if (this.remainingText.length === 0) {
        this.finishMessage(msg);
        break;
      }
      const c = this.remainingText[0]!;
      this.remainingText = this.remainingText.slice(1);

      if (c === '\x00') {
        this.newLine(msg);
        if (this.lineCount >= WindowMessage.MAX_LINE && this.remainingText.length > 0) {
          this.pause = true;
          break;
        }
      } else if (c === '\x01') {
        const m = /^\[(\d+)\]/.exec(this.remainingText);
        if (m) {
          this.remainingText = this.remainingText.slice(m[0].length);
          this.contents.font.color = this.textColor(Number(m[1]));
        }
        continue;
      } else if (c === '\x02') {
        this.goldWindow.refresh(msg.getGold(), msg.getGoldUnit());
        this.goldWindow.open();
      } else if (c === '\x03') {
        this.waitCount = 15;
        break;
      } else if (c === '\x04') {
        this.waitCount = 60;
        break;
      } else if (c === '\x05') {
        this.pause = true;
        break;
      } else if (c === '\x06') {
        this.lineShowFast = true;
      } else if (c === '\x07') {
        this.lineShowFast = false;
      } else if (c === '\x08') {
        this.pauseSkip = true;
      } else {
        this.contents.drawText(this.contentsX, this.contentsY, 40, WLH, c);
        this.contentsX += this.contents.textSize(c).width;
      }

      if (!this.showFast && !this.lineShowFast) {
        break;
      }
    }
  }

  private finishMessage(msg: MessageStateBridge): void {
    if (msg.choiceMax > 0) {
      this.active = true;
      this.index = 0;
      this.updateChoiceCursor(msg);
    } else if (msg.numInputVariableId > 0) {
      this.numInputActive = true;
      this.numInputDigits = clamp(msg.numInputDigitsMax || 1, 1, 8);
      this.numInputValue = Math.max(0, msg.getVariable(msg.numInputVariableId) | 0);
      this.numInputCursor = 0;
      this.drawNumberInput(msg);
    } else if (this.pauseSkip) {
      this.terminateMessage(msg);
    } else {
      this.pause = true;
    }
    this.waitCount = 10;
    this.remainingText = null;
  }

  private updateChoiceCursor(msg: MessageStateBridge): void {
    this.choiceLeft = msg.faceName ? 112 : 0;
    this.updateCursor();
  }

  private drawNumberInput(msg: MessageStateBridge): void {
    const left = msg.faceName ? 112 : 0;
    const str = String(this.numInputValue).padStart(this.numInputDigits, '0').slice(-this.numInputDigits);
    this.contents.clearRect(left, this.contentsY, this.numInputDigits * 24 + 16, WLH);
    this.contents.font.color = this.normalColor();
    for (let i = 0; i < this.numInputDigits; i++) {
      this.contents.drawText(left + i * 24, this.contentsY, 24, WLH, str[i] ?? '0', 1);
    }
    this.cursorRect.set(left + this.numInputCursor * 24, this.contentsY, 24, WLH);
  }

  private processNumberInput(msg: MessageStateBridge, input: WindowInputSnapshot): void {
    const place = Math.pow(10, this.numInputDigits - 1 - this.numInputCursor);
    const digit = Math.floor(this.numInputValue / place) % 10;
    let changed = false;
    if (input.up) {
      const next = (digit + 1) % 10;
      this.numInputValue += (next - digit) * place;
      changed = true;
    } else if (input.down) {
      const next = (digit + 9) % 10;
      this.numInputValue += (next - digit) * place;
      changed = true;
    } else if (input.right) {
      this.numInputCursor = (this.numInputCursor + 1) % this.numInputDigits;
      changed = true;
    } else if (input.left) {
      this.numInputCursor = (this.numInputCursor + this.numInputDigits - 1) % this.numInputDigits;
      changed = true;
    }
    if (changed) {
      this.onPlayCursor?.();
      this.drawNumberInput(msg);
    }
    if (input.confirm) {
      this.onPlayDecision?.();
      msg.setVariable(msg.numInputVariableId, this.numInputValue);
      this.numInputActive = false;
      this.terminateMessage(msg);
    }
  }

  public terminateMessage(msg: MessageStateBridge): void {
    this.active = false;
    this.pause = false;
    this._index = -1;
    this.cursorRect.empty();
    this.numInputActive = false;
    this.goldWindow.close();
    msg.clear();
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    if (this.visible && this.openness > 0 && this.background === 1) {
      // Dimmed message backdrop
      const back = this.assets?.getSystem('MessageBack')?.getCanvas();
      ctx.save();
      ctx.globalAlpha = this.openness / 255;
      if (back) {
        ctx.drawImage(back, 0, this.y - 16, RGSS_WIDTH, 160);
      } else {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
        ctx.fillRect(0, this.y, RGSS_WIDTH, this.height);
      }
      ctx.restore();
    }
    super.render(ctx);
    this.goldWindow.render(ctx);
  }
}

/**
 * `064_Window_BattleMessage.rb` instant battle narration log supporting
 * `clear()`, `addInstantText(line)`, `replaceInstantText(line)`, `lastInstantText()`,
 * `backOne()`, `backTo(lineNum)`, `lineCount` / `lineNumber()`, and target-by-target
 * scrolling over the 4-line viewport.
 */
export class WindowBattleMessage extends WindowBase {
  public static readonly MAX_LINE = 4;
  public static readonly MAX_LINES = 4;

  private lines: string[] = [];

  constructor(assets: WindowAssetProvider | null = null) {
    super(0, 288, RGSS_WIDTH, 128, assets);
    this.z = 200;
    this.openness = 255;
    this.onNeedRefresh = () => this.refresh();
  }

  /** `064_Window_BattleMessage.rb:26-34` — open/close are no-ops; battle window stays open. */
  public override open(): void {
    this.openness = 255;
    this.opening = false;
    this.closing = false;
  }

  public override close(): void {
    // Disabled per `064_Window_BattleMessage.rb:31-32`
  }

  public get lineCount(): number {
    return this.lines.length;
  }

  public lineNumber(): number {
    return this.lines.length;
  }

  public getLines(): readonly string[] {
    return this.lines;
  }

  public clear(): void {
    this.lines = [];
    this.refresh();
  }

  public backOne(): void {
    if (this.lines.length > 0) {
      this.lines.pop();
      this.refresh();
    }
  }

  public backTo(lineNumber: number): void {
    const target = Math.max(0, lineNumber | 0);
    if (this.lines.length <= target) return;
    this.lines.length = target;
    this.refresh();
  }

  public addInstantText(text: string): void {
    if (text.includes('\n')) {
      for (const part of text.split(/\r?\n/)) {
        this.lines.push(part);
      }
    } else {
      this.lines.push(text);
    }
    this.refresh();
  }

  public replaceInstantText(text: string): void {
    if (this.lines.length > 0) {
      this.lines.pop();
    }
    this.lines.push(text);
    this.refresh();
  }

  public lastInstantText(): string {
    return this.lines[this.lines.length - 1] ?? '';
  }

  private drawLine(rowIndex: number, text: string): void {
    const y = rowIndex * WLH;
    const w = Math.max(0, this.contents.width - 8);
    this.contents.clearRect(4, y, w, WLH);
    this.contents.font.color = this.normalColor();
    this.contents.drawText(4, y, w, WLH, text);
  }

  public refresh(): void {
    this.contents.clear();
    const start = Math.max(0, this.lines.length - WindowBattleMessage.MAX_LINES);
    const visibleLines = this.lines.slice(start);
    for (let i = 0; i < visibleLines.length; i++) {
      this.drawLine(i, visibleLines[i]!);
    }
  }
}

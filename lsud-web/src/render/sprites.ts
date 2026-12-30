import { Color, Rect, Tone, type RPGAnimation, type RPGAnimationTiming } from '../rvdata/types';
import { clamp } from '../math/ruby18';
import { Bitmap, RGSS_HEIGHT, RGSS_WIDTH, colorToCss } from './bitmap';

export interface SpriteAssetLoader {
  getAnimation(name: string, hue: number): Bitmap | null;
  getBattler(name: string, hue: number): Bitmap | null;
  getCharacter(name: string): Bitmap | null;
  getPicture(name: string): Bitmap | null;
  getSystem(name: string): Bitmap | null;
  playSe?(se: { name: string; volume: number; pitch: number }): void;
}

export class Sprite {
  public bitmap: Bitmap | null = null;
  public srcRect = new Rect(0, 0, 0, 0);
  public x = 0;
  public y = 0;
  public z = 0;
  public ox = 0;
  public oy = 0;
  public zoomX = 1;
  public zoomY = 1;
  public angle = 0;
  public mirror = false;
  public opacity = 255;
  public blendType: 0 | 1 | 2 = 0;
  public bushDepth = 0;
  public visible = true;
  public color = new Color(0, 0, 0, 0);
  public tone = new Tone(0, 0, 0, 0);

  private flashColor: Color | null = null;
  private flashDuration = 0;
  private flashMaxDuration = 0;

  public setBitmap(bitmap: Bitmap | null): void {
    this.bitmap = bitmap;
    if (bitmap) {
      this.srcRect.set(0, 0, bitmap.width, bitmap.height);
    } else {
      this.srcRect.empty();
    }
  }

  public get width(): number {
    return this.srcRect.width;
  }

  public get height(): number {
    return this.srcRect.height;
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

  public render(ctx: CanvasRenderingContext2D, offsetX = 0, offsetY = 0): void {
    if (!this.visible || this.opacity <= 0 || !this.bitmap || this.bitmap.disposed) return;
    if (this.flashDuration > 0 && this.flashColor === null) return; // Flash scope 3 hides sprite
    const canvas = this.bitmap.getCanvas();
    if (!canvas || this.srcRect.width <= 0 || this.srcRect.height <= 0) return;

    ctx.save();
    ctx.globalAlpha = clamp(this.opacity, 0, 255) / 255;
    if (this.blendType === 1) {
      ctx.globalCompositeOperation = 'lighter';
    } else if (this.blendType === 2) {
      ctx.globalCompositeOperation = 'difference';
    }

    ctx.translate(Math.round(this.x + offsetX), Math.round(this.y + offsetY));
    if (this.angle !== 0) {
      ctx.rotate((-this.angle * Math.PI) / 180);
    }
    const sx = this.mirror ? -this.zoomX : this.zoomX;
    if (sx !== 1 || this.zoomY !== 1) {
      ctx.scale(sx, this.zoomY);
    }

    const dx = -this.ox;
    const dy = -this.oy;
    const sw = this.srcRect.width;
    const sh = this.srcRect.height;

    if (this.bushDepth > 0 && this.bushDepth < sh) {
      const upperH = sh - this.bushDepth;
      ctx.drawImage(canvas, this.srcRect.x, this.srcRect.y, sw, upperH, dx, dy, sw, upperH);
      ctx.save();
      ctx.globalAlpha *= 0.5;
      ctx.drawImage(
        canvas,
        this.srcRect.x,
        this.srcRect.y + upperH,
        sw,
        this.bushDepth,
        dx,
        dy + upperH,
        sw,
        this.bushDepth,
      );
      ctx.restore();
    } else {
      ctx.drawImage(canvas, this.srcRect.x, this.srcRect.y, sw, sh, dx, dy, sw, sh);
    }

    // Color blend / flash overlay
    const overlayColor =
      this.flashDuration > 0 && this.flashColor
        ? new Color(
            this.flashColor.red,
            this.flashColor.green,
            this.flashColor.blue,
            this.flashColor.alpha * (this.flashDuration / Math.max(1, this.flashMaxDuration)),
          )
        : this.color.alpha > 0
          ? this.color
          : null;

    if (overlayColor && overlayColor.alpha > 0) {
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = colorToCss(overlayColor);
      ctx.fillRect(dx, dy, sw, sh);
    }

    ctx.restore();
  }
}

export interface AnimationCellTransform {
  pattern: number;
  useSheet2: boolean;
  srcX: number;
  srcY: number;
  x: number;
  y: number;
  z: number;
  zoom: number;
  angle: number;
  mirror: boolean;
  opacity: number;
  blendType: 0 | 1 | 2;
}

/**
 * Pure RGSS2 + `[090] VX_SP1` animation cell transform helper:
 * - Mirror Y fix (`090_VX_SP1.rb:42-44`): `y = oy + cellY` (NOT `oy - cellY`!)
 * - Z priority fix (`090_VX_SP1.rb:45`): `z = baseZ + 300 + cellIndex`!
 */
export function computeAnimationCellTransform(
  cellIndex: number,
  pattern: number,
  cellX: number,
  cellY: number,
  scalePct: number,
  angle: number,
  mirrorFlag: number,
  cellOpacity: number,
  blendType: number,
  originX: number,
  originY: number,
  baseZ: number,
  baseOpacity: number,
  animationMirror: boolean,
): AnimationCellTransform {
  const useSheet2 = pattern >= 100;
  const localPattern = pattern % 100;
  const srcX = (localPattern % 5) * 192;
  const srcY = Math.floor(localPattern / 5) * 192;

  return {
    pattern,
    useSheet2,
    srcX,
    srcY,
    x: animationMirror ? originX - cellX : originX + cellX,
    // [090] VX_SP1 fix: Y is ALWAYS originY + cellY even when animationMirror is true!
    y: originY + cellY,
    // [090] VX_SP1 fix: strictly monotonic Z priority per cell index
    z: baseZ + 300 + cellIndex,
    zoom: scalePct / 100,
    angle: animationMirror ? (360 - angle) % 360 : angle,
    mirror: animationMirror ? mirrorFlag === 0 : mirrorFlag === 1,
    opacity: (cellOpacity * baseOpacity) / 255,
    blendType: (blendType === 1 || blendType === 2 ? blendType : 0) as 0 | 1 | 2,
  };
}

/**
 * `032_Sprite_Base.rb` + `090_VX_SP1.rb` animation player.
 */
export class SpriteBase extends Sprite {
  public useSprite = true;
  protected assets: SpriteAssetLoader | null;
  protected animation: RPGAnimation | null = null;
  protected animationMirror = false;
  protected animationDuration = 0;
  protected animationOx = 0;
  protected animationOy = 0;
  protected animationBitmap1: Bitmap | null = null;
  protected animationBitmap2: Bitmap | null = null;
  protected animationSprites: Sprite[] = [];
  protected screenFlashColor: Color | null = null;
  protected screenFlashDuration = 0;
  protected screenFlashMaxDuration = 0;
  public onScreenFlash?: (color: Color, duration: number) => void;

  constructor(assets: SpriteAssetLoader | null = null) {
    super();
    this.assets = assets;
  }

  public isAnimating(): boolean {
    return this.animation !== null;
  }

  public get activeAnimationId(): number {
    return this.animation?.id ?? 0;
  }

  public get isRenderingCells(): boolean {
    return this.animation !== null && this.animationSprites.length > 0;
  }

  public startAnimation(animation: RPGAnimation | null, mirror = false): void {
    this.disposeAnimation();
    this.animation = animation;
    if (!animation) return;

    this.animationMirror = mirror;
    this.animationDuration = animation.frame_max * 4 + 1;
    this.animationBitmap1 = animation.animation1_name
      ? (this.assets?.getAnimation(animation.animation1_name, animation.animation1_hue) ?? null)
      : null;
    this.animationBitmap2 = animation.animation2_name
      ? (this.assets?.getAnimation(animation.animation2_name, animation.animation2_hue) ?? null)
      : null;

    this.animationSprites = [];
    if (this.useSprite) {
      for (let i = 0; i < 16; i++) {
        const s = new Sprite();
        s.visible = false;
        this.animationSprites.push(s);
      }
    }

    if (animation.position === 3) {
      this.animationOx = RGSS_WIDTH / 2;
      this.animationOy = RGSS_HEIGHT / 2;
    } else {
      this.animationOx = this.x - this.ox + this.width / 2;
      this.animationOy = this.y - this.oy + this.height / 2;
      if (animation.position === 0) {
        this.animationOy -= this.height / 2;
      } else if (animation.position === 2) {
        this.animationOy += this.height / 2;
      }
    }
  }

  public disposeAnimation(): void {
    this.animationBitmap1 = null;
    this.animationBitmap2 = null;
    this.animationSprites = [];
    this.animation = null;
    this.animationDuration = 0;
  }

  public override update(): void {
    super.update();
    if (this.screenFlashDuration > 0) {
      this.screenFlashDuration -= 1;
      if (this.screenFlashDuration === 0) {
        this.screenFlashColor = null;
      }
    }
    if (this.animation) {
      this.animationDuration -= 1;
      if (this.animationDuration % 4 === 0) {
        this.updateAnimation();
      }
    }
  }

  private updateAnimation(): void {
    if (!this.animation) return;
    if (this.animation.animation1_name) {
      const next1 = this.assets?.getAnimation(this.animation.animation1_name, this.animation.animation1_hue) ?? null;
      if (next1 && !next1.isPlaceholder && next1 !== this.animationBitmap1) {
        this.animationBitmap1 = next1;
      }
    }
    if (this.animation.animation2_name) {
      const next2 = this.assets?.getAnimation(this.animation.animation2_name, this.animation.animation2_hue) ?? null;
      if (next2 && !next2.isPlaceholder && next2 !== this.animationBitmap2) {
        this.animationBitmap2 = next2;
      }
    }
    if (this.animationDuration > 0) {
      const frameIndex = this.animation.frame_max - Math.floor((this.animationDuration + 3) / 4);
      const frame = this.animation.frames[frameIndex];
      if (frame) {
        this.applyAnimationFrame(frame.cell_data);
      }
      for (const timing of this.animation.timings) {
        if (timing.frame === frameIndex) {
          this.processAnimationTiming(timing);
        }
      }
    } else {
      this.disposeAnimation();
    }
  }

  private applyAnimationFrame(cellData: RPGAnimation['frames'][number]['cell_data']): void {
    for (let i = 0; i < 16; i++) {
      const sprite = this.animationSprites[i];
      if (!sprite) continue;
      const pattern = cellData.get(i, 0);
      if (pattern < 0) {
        sprite.visible = false;
        continue;
      }
      const tr = computeAnimationCellTransform(
        i,
        pattern,
        cellData.get(i, 1),
        cellData.get(i, 2),
        cellData.get(i, 3),
        cellData.get(i, 4),
        cellData.get(i, 5),
        cellData.get(i, 6),
        cellData.get(i, 7),
        this.animationOx,
        this.animationOy,
        this.z,
        this.opacity,
        this.animationMirror,
      );

      sprite.bitmap = tr.useSheet2 ? this.animationBitmap2 : this.animationBitmap1;
      sprite.visible = sprite.bitmap !== null;
      sprite.srcRect.set(tr.srcX, tr.srcY, 192, 192);
      sprite.x = tr.x;
      sprite.y = tr.y;
      sprite.z = tr.z;
      sprite.ox = 96;
      sprite.oy = 96;
      sprite.zoomX = tr.zoom;
      sprite.zoomY = tr.zoom;
      sprite.angle = tr.angle;
      sprite.mirror = tr.mirror;
      sprite.opacity = tr.opacity;
      sprite.blendType = tr.blendType;
    }
  }

  protected processAnimationTiming(timing: RPGAnimationTiming): void {
    if (timing.se && timing.se.name) {
      this.assets?.playSe?.(timing.se);
    }
    const durationFrames = Math.max(0, (timing.flash_duration | 0) * 4);
    if (timing.flash_scope === 1) {
      this.flash(timing.flash_color, durationFrames);
    } else if (timing.flash_scope === 2) {
      if (this.onScreenFlash) {
        this.onScreenFlash(timing.flash_color, durationFrames);
      } else if (timing.flash_color && durationFrames > 0) {
        this.screenFlashColor = timing.flash_color.clone();
        this.screenFlashDuration = durationFrames;
        this.screenFlashMaxDuration = durationFrames;
      }
    } else if (timing.flash_scope === 3) {
      this.flash(null, durationFrames);
    }
  }

  public renderAnimationOverlay(ctx: CanvasRenderingContext2D, offsetX = 0, offsetY = 0): void {
    if (this.animation) {
      // Cells are already ordered 0..15 matching VX_SP1 z = self.z + 300 + i
      for (const s of this.animationSprites) {
        if (s.visible) {
          s.render(ctx, offsetX, offsetY);
        }
      }
    }

    if (
      !this.onScreenFlash &&
      this.screenFlashDuration > 0 &&
      this.screenFlashColor &&
      this.screenFlashColor.alpha > 0
    ) {
      const ratio = this.screenFlashDuration / Math.max(1, this.screenFlashMaxDuration);
      const eff = new Color(
        this.screenFlashColor.red,
        this.screenFlashColor.green,
        this.screenFlashColor.blue,
        this.screenFlashColor.alpha * ratio,
      );
      if (eff.alpha > 0) {
        ctx.save();
        ctx.fillStyle = colorToCss(eff);
        ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
        ctx.restore();
      }
    }
  }
}

export interface CharacterSpriteView {
  tileId: number;
  characterName: string;
  characterIndex: number;
  direction: number;
  pattern: number;
  screenX: number;
  screenY: number;
  screenZ: number;
  opacity: number;
  blendType: 0 | 1 | 2;
  bushDepth: number;
  transparent: boolean;
  animationId: number;
  balloonId: number;
}

/**
 * `033_Sprite_Character.rb` with bush depth, tile events, and balloon icons.
 */
export class SpriteCharacter extends SpriteBase {
  public static readonly BALLOON_WAIT = 12;

  public character: CharacterSpriteView;
  private lastTileId = -1;
  private lastCharName = '';
  private lastCharIndex = -1;
  private cw = 32;
  private ch = 32;
  private balloonId = 0;
  private balloonDuration = 0;
  private balloonSprite: Sprite | null = null;
  private getAnimationById?: (id: number) => RPGAnimation | null;

  constructor(
    character: CharacterSpriteView,
    assets: SpriteAssetLoader | null = null,
    getAnimationById?: (id: number) => RPGAnimation | null,
  ) {
    super(assets);
    this.character = character;
    this.getAnimationById = getAnimationById;
    this.syncGraphic();
  }

  public syncGraphic(): void {
    const ch = this.character;
    const changedKey =
      ch.tileId !== this.lastTileId ||
      ch.characterName !== this.lastCharName ||
      ch.characterIndex !== this.lastCharIndex;

    if (ch.tileId > 0) {
      const setNumber = Math.floor(ch.tileId / 256);
      const sheetName =
        setNumber === 0 ? 'TileB' : setNumber === 1 ? 'TileC' : setNumber === 2 ? 'TileD' : 'TileE';
      const nextBmp = this.assets?.getSystem(sheetName) ?? null;
      if (changedKey || (nextBmp && !nextBmp.isPlaceholder && nextBmp !== this.bitmap)) {
        this.lastTileId = ch.tileId;
        this.lastCharName = ch.characterName;
        this.lastCharIndex = ch.characterIndex;
        this.bitmap = nextBmp;
        const sx = (Math.floor(ch.tileId / 128) % 2 * 8 + (ch.tileId % 8)) * 32;
        const sy = (Math.floor((ch.tileId % 256) / 8) % 16) * 32;
        this.srcRect.set(sx, sy, 32, 32);
        this.ox = 16;
        this.oy = 32;
      }
    } else if (ch.characterName) {
      const nextBmp = this.assets?.getCharacter(ch.characterName) ?? null;
      if (changedKey || (nextBmp && !nextBmp.isPlaceholder && nextBmp !== this.bitmap)) {
        this.lastTileId = ch.tileId;
        this.lastCharName = ch.characterName;
        this.lastCharIndex = ch.characterIndex;
        this.bitmap = nextBmp;
        const sign = /^([!$]{1,2})/.exec(ch.characterName);
        const single = Boolean(sign && sign[1]!.includes('$'));
        const bw = this.bitmap && !this.bitmap.isPlaceholder ? this.bitmap.width : single ? 96 : 384;
        const bh = this.bitmap && !this.bitmap.isPlaceholder ? this.bitmap.height : single ? 128 : 256;
        this.cw = Math.max(1, Math.floor(bw / (single ? 3 : 12)));
        this.ch = Math.max(1, Math.floor(bh / (single ? 4 : 8)));
        this.ox = Math.floor(this.cw / 2);
        this.oy = this.ch;
      }
    } else if (changedKey) {
      this.lastTileId = ch.tileId;
      this.lastCharName = ch.characterName;
      this.lastCharIndex = ch.characterIndex;
      this.bitmap = null;
      this.srcRect.empty();
    }
  }

  public override update(): void {
    super.update();
    this.syncGraphic();
    const ch = this.character;
    this.visible = !ch.transparent;

    if (ch.tileId === 0 && this.bitmap) {
      const idx = ch.characterIndex;
      const pat = ch.pattern < 3 ? ch.pattern : 1;
      const sx = ((idx % 4) * 3 + pat) * this.cw;
      const sy = (Math.floor(idx / 4) * 4 + Math.floor((ch.direction - 2) / 2)) * this.ch;
      this.srcRect.set(sx, sy, this.cw, this.ch);
    }

    this.x = ch.screenX;
    this.y = ch.screenY;
    this.z = ch.screenZ;
    this.opacity = ch.opacity;
    this.blendType = ch.blendType;
    this.bushDepth = ch.bushDepth;

    if (ch.animationId !== 0) {
      const anim = this.getAnimationById?.(ch.animationId) ?? null;
      this.startAnimation(anim, false);
      ch.animationId = 0;
    }

    if (ch.balloonId !== 0) {
      this.balloonId = ch.balloonId;
      this.balloonDuration = 8 * 8 + SpriteCharacter.BALLOON_WAIT;
      this.balloonSprite = new Sprite();
      this.balloonSprite.bitmap = this.assets?.getSystem('Balloon') ?? null;
      this.balloonSprite.ox = 16;
      this.balloonSprite.oy = 32;
      ch.balloonId = 0;
    }

    if (this.balloonDuration > 0 && this.balloonSprite) {
      this.balloonDuration -= 1;
      if (this.balloonDuration === 0) {
        this.balloonSprite = null;
      } else {
        this.balloonSprite.x = this.x;
        this.balloonSprite.y = this.y - this.height;
        this.balloonSprite.z = this.z + 200;
        const sx =
          this.balloonDuration < SpriteCharacter.BALLOON_WAIT
            ? 7 * 32
            : (7 - Math.floor((this.balloonDuration - SpriteCharacter.BALLOON_WAIT) / 8)) * 32;
        const sy = Math.max(0, this.balloonId - 1) * 32;
        this.balloonSprite.srcRect.set(sx, sy, 32, 32);
      }
    }
  }

  public override render(ctx: CanvasRenderingContext2D, offsetX = 0, offsetY = 0): void {
    super.render(ctx, offsetX, offsetY);
    if (this.balloonSprite) {
      this.balloonSprite.render(ctx, offsetX, offsetY);
    }
    this.renderAnimationOverlay(ctx, offsetX, offsetY);
  }
}

export interface BattlerSpriteView {
  battlerName: string;
  battlerHue: number;
  screenX: number;
  screenY: number;
  screenZ: number;
  useSprite: boolean;
  dead: boolean;
  hidden: boolean;
  exist: boolean;
  whiteFlash: boolean;
  blink: boolean;
  collapse: boolean;
  animationId: number;
  animationMirror: boolean;
}

/**
 * `034_Sprite_Battler.rb` + `103_バトルウェイト調整.rb` (`visible = true` reset on new effect).
 */
export class SpriteBattler extends SpriteBase {
  public static readonly WHITEN = 1;
  public static readonly BLINK = 2;
  public static readonly APPEAR = 3;
  public static readonly DISAPPEAR = 4;
  public static readonly COLLAPSE = 5;

  public battler: BattlerSpriteView | null;
  private battlerVisible = false;
  private effectType = 0;
  private effectDuration = 0;
  private lastName = '';
  private lastHue = -1;
  private getAnimationById?: (id: number) => RPGAnimation | null;

  constructor(
    battler: BattlerSpriteView | null,
    assets: SpriteAssetLoader | null = null,
    getAnimationById?: (id: number) => RPGAnimation | null,
  ) {
    super(assets);
    this.battler = battler;
    this.getAnimationById = getAnimationById;
  }

  public isEffectActive(): boolean {
    return this.effectDuration > 0;
  }

  public override update(): void {
    super.update();
    if (!this.battler) {
      this.bitmap = null;
      return;
    }

    if (this.battler.useSprite) {
      this.x = this.battler.screenX;
      this.y = this.battler.screenY;
      this.z = this.battler.screenZ;
      const changed =
        this.battler.battlerName !== this.lastName || this.battler.battlerHue !== this.lastHue;
      const nextBmp = this.battler.battlerName
        ? (this.assets?.getBattler(this.battler.battlerName, this.battler.battlerHue) ?? null)
        : null;
      if (changed || (nextBmp && !nextBmp.isPlaceholder && nextBmp !== this.bitmap)) {
        this.lastName = this.battler.battlerName;
        this.lastHue = this.battler.battlerHue;
        if (changed || (nextBmp && !nextBmp.isPlaceholder)) {
          this.setBitmap(nextBmp);
          this.ox = Math.floor(this.width / 2);
          this.oy = this.height;
        }
        if (changed && (this.battler.dead || this.battler.hidden)) {
          this.opacity = 0;
        }
      }
    }

    this.setupNewEffect();
    this.updateEffect();
  }

  private setupNewEffect(): void {
    if (!this.battler) return;
    // [103] KGC_AdjustBattleWait: ensure sprite visibility resets before new effects (never resurrect an already collapsed dead enemy!)
    const canShow = this.battlerVisible || this.battler.exist || this.battler.collapse;
    if (
      canShow &&
      (this.battler.whiteFlash ||
        this.battler.blink ||
        this.battler.collapse ||
        (!this.battlerVisible && this.battler.exist))
    ) {
      this.visible = true;
    }

    if (this.battler.whiteFlash) {
      this.battler.whiteFlash = false;
      if (this.battlerVisible || this.battler.exist) {
        this.effectType = SpriteBattler.WHITEN;
        this.effectDuration = 16;
      }
    }
    if (this.battler.blink) {
      this.battler.blink = false;
      if (this.battlerVisible || this.battler.exist) {
        this.effectType = SpriteBattler.BLINK;
        this.effectDuration = 20;
      }
    }
    if (!this.battlerVisible && this.battler.exist) {
      this.effectType = SpriteBattler.APPEAR;
      this.effectDuration = 16;
      this.battlerVisible = true;
    }
    if (this.battlerVisible && this.battler.hidden) {
      this.effectType = SpriteBattler.DISAPPEAR;
      this.effectDuration = 32;
      this.battlerVisible = false;
    }
    if (this.battler.collapse) {
      this.effectType = SpriteBattler.COLLAPSE;
      this.effectDuration = 48;
      this.battler.collapse = false;
      this.battlerVisible = false;
    }
    if (this.battler.animationId !== 0) {
      const anim = this.getAnimationById?.(this.battler.animationId) ?? null;
      this.startAnimation(anim, this.battler.animationMirror);
      this.battler.animationId = 0;
    }
  }

  private updateEffect(): void {
    if (this.effectDuration <= 0) return;
    this.effectDuration -= 1;
    switch (this.effectType) {
      case SpriteBattler.WHITEN:
        this.blendType = 0;
        this.opacity = 255;
        this.color.set(255, 255, 255, Math.max(0, 128 - (16 - this.effectDuration) * 10));
        break;
      case SpriteBattler.BLINK:
        this.blendType = 0;
        this.color.set(0, 0, 0, 0);
        this.opacity = 255;
        this.visible = this.effectDuration % 10 < 5;
        if (this.effectDuration === 0) this.visible = true;
        break;
      case SpriteBattler.APPEAR:
        this.blendType = 0;
        this.color.set(0, 0, 0, 0);
        this.opacity = Math.min(255, (16 - this.effectDuration) * 16);
        break;
      case SpriteBattler.DISAPPEAR:
        this.blendType = 0;
        this.color.set(0, 0, 0, 0);
        this.opacity = Math.max(0, 256 - (32 - this.effectDuration) * 10);
        break;
      case SpriteBattler.COLLAPSE:
        this.blendType = 1;
        this.color.set(255, 128, 128, 128);
        this.opacity = Math.max(0, 256 - (48 - this.effectDuration) * 6);
        break;
    }
  }
}

export interface PictureSpriteView {
  number: number;
  name: string;
  origin: 0 | 1;
  x: number;
  y: number;
  zoomX: number;
  zoomY: number;
  opacity: number;
  blendType: 0 | 1 | 2;
  tone: Tone;
  angle: number;
}

/**
 * `035_Sprite_Picture.rb` — pictures 1..20 with zoom, angle, blendType 0/1/2,
 * cached RGSS2 `Tone` (`command234`), and opacity.
 */
export class SpritePicture extends Sprite {
  public picture: PictureSpriteView;
  private assets: SpriteAssetLoader | null;
  private lastName = '';

  private tonedBitmap: Bitmap | null = null;
  private cachedSourceBitmap: Bitmap | null = null;
  private cachedToneR = 0;
  private cachedToneG = 0;
  private cachedToneB = 0;
  private cachedToneGray = 0;

  constructor(picture: PictureSpriteView, assets: SpriteAssetLoader | null = null) {
    super();
    this.picture = picture;
    this.assets = assets;
  }

  public dispose(): void {
    this.tonedBitmap?.dispose();
    this.tonedBitmap = null;
    this.cachedSourceBitmap = null;
  }

  public override update(): void {
    super.update();
    const pic = this.picture;
    const nextBmp = pic.name ? (this.assets?.getPicture(pic.name) ?? null) : null;
    if (pic.name !== this.lastName) {
      this.lastName = pic.name;
      this.setBitmap(nextBmp);
    } else if (nextBmp && !nextBmp.isPlaceholder && nextBmp !== this.bitmap) {
      this.setBitmap(nextBmp);
    }
    if (!pic.name || !this.bitmap || this.bitmap.isPlaceholder) {
      this.visible = false;
      return;
    }
    this.visible = true;
    if (pic.origin === 0) {
      this.ox = 0;
      this.oy = 0;
    } else {
      this.ox = Math.floor(this.width / 2);
      this.oy = Math.floor(this.height / 2);
    }
    this.x = pic.x;
    this.y = pic.y;
    this.z = pic.number;
    this.zoomX = pic.zoomX / 100;
    this.zoomY = pic.zoomY / 100;
    this.opacity = pic.opacity;
    this.blendType = pic.blendType;
    this.angle = pic.angle;
    this.tone.set(pic.tone);
  }

  private getOrBuildTonedBitmap(
    src: Bitmap,
    r: number,
    g: number,
    b: number,
    gray: number,
  ): Bitmap {
    if (
      this.tonedBitmap &&
      !this.tonedBitmap.disposed &&
      this.cachedSourceBitmap === src &&
      this.cachedToneR === r &&
      this.cachedToneG === g &&
      this.cachedToneB === b &&
      this.cachedToneGray === gray
    ) {
      return this.tonedBitmap;
    }

    if (
      !this.tonedBitmap ||
      this.tonedBitmap.disposed ||
      this.tonedBitmap.width !== src.width ||
      this.tonedBitmap.height !== src.height
    ) {
      this.tonedBitmap?.dispose();
      this.tonedBitmap = new Bitmap(src.width, src.height);
    } else {
      this.tonedBitmap.clear();
    }

    this.tonedBitmap.blt(0, 0, src, new Rect(0, 0, src.width, src.height), 255);
    this.tonedBitmap.applyTone(new Tone(r, g, b, gray));

    this.cachedSourceBitmap = src;
    this.cachedToneR = r;
    this.cachedToneG = g;
    this.cachedToneB = b;
    this.cachedToneGray = gray;
    return this.tonedBitmap;
  }

  public override render(ctx: CanvasRenderingContext2D, offsetX = 0, offsetY = 0): void {
    if (!this.visible || this.opacity <= 0 || !this.bitmap || this.bitmap.disposed) return;

    const r = clamp(Math.round(this.tone.red), -255, 255);
    const g = clamp(Math.round(this.tone.green), -255, 255);
    const b = clamp(Math.round(this.tone.blue), -255, 255);
    const gray = clamp(Math.round(this.tone.gray), 0, 255);

    if (r === 0 && g === 0 && b === 0 && gray === 0) {
      super.render(ctx, offsetX, offsetY);
      return;
    }

    const orig = this.bitmap;
    this.bitmap = this.getOrBuildTonedBitmap(orig, r, g, b, gray);
    try {
      super.render(ctx, offsetX, offsetY);
    } finally {
      this.bitmap = orig;
    }
  }
}

/**
 * `036_Sprite_Timer.rb` — countdown timer HUD positioned at top-right `(RGSS_WIDTH - 88, 0)`,
 * size `88×48`, `z = 200`, rendering `MM:SS` in crisp 32px white font with dark outline/shadow.
 */
export class SpriteTimer extends Sprite {
  public static readonly WIDTH = 88;
  public static readonly HEIGHT = 48;

  private working = false;
  private totalFrames = 0;
  private totalSec = -1;
  private formatted = '00:00';

  constructor() {
    super();
    const bmp = new Bitmap(SpriteTimer.WIDTH, SpriteTimer.HEIGHT);
    bmp.font.name = '"Arial", "UmePlus Gothic", sans-serif';
    bmp.font.size = 32;
    bmp.font.color = new Color(255, 255, 255, 255);
    bmp.font.shadow = true;
    this.setBitmap(bmp);
    this.x = RGSS_WIDTH - SpriteTimer.WIDTH;
    this.y = 0;
    this.z = 200;
    this.visible = false;
  }

  public dispose(): void {
    this.bitmap?.dispose();
    this.bitmap = null;
  }

  public getTotalSeconds(): number {
    return Math.max(0, this.totalSec);
  }

  public getFormattedText(): string {
    return this.formatted;
  }

  public override update(working = this.working, totalFrames = this.totalFrames): void {
    super.update();
    this.working = working;
    this.totalFrames = totalFrames;
    this.visible = working;

    const nextSec = Math.max(0, Math.floor(totalFrames / 60));
    if (nextSec !== this.totalSec) {
      this.totalSec = nextSec;
      const min = Math.floor(nextSec / 60);
      const sec = nextSec % 60;
      this.formatted = `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
      if (this.bitmap && !this.bitmap.disposed) {
        this.bitmap.clear();
        this.bitmap.font.color.set(255, 255, 255, 255);
        this.bitmap.drawText(0, 0, SpriteTimer.WIDTH, SpriteTimer.HEIGHT, this.formatted, 1);
      }
    }
  }

  public override render(ctx: CanvasRenderingContext2D, offsetX = 0, offsetY = 0): void {
    if (!this.visible || !this.working || this.opacity <= 0) return;

    const drawX = Math.round(this.x + offsetX + SpriteTimer.WIDTH / 2);
    const drawY = Math.round(this.y + offsetY + SpriteTimer.HEIGHT / 2 + 1);

    ctx.save();
    ctx.globalAlpha = clamp(this.opacity, 0, 255) / 255;
    ctx.font = '32px "Arial", "UmePlus Gothic", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (typeof ctx.strokeText === 'function') {
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.strokeText(this.formatted, drawX, drawY, SpriteTimer.WIDTH - 4);
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillText(this.formatted, drawX + 1, drawY + 1, SpriteTimer.WIDTH - 4);

    ctx.fillStyle = '#ffffff';
    ctx.fillText(this.formatted, drawX, drawY, SpriteTimer.WIDTH - 4);
    ctx.restore();
  }
}

interface WeatherDrop {
  x: number;
  y: number;
  opacity: number;
}

/**
 * `037_Spriteset_Weather.rb` — Rain (1), Storm (2), Snow (3).
 */
export class SpritesetWeather {
  public type: 0 | 1 | 2 | 3 = 0;
  public power = 0;
  public ox = 0;
  public oy = 0;

  private drops: WeatherDrop[] = [];

  constructor() {
    for (let i = 0; i < 40; i++) {
      this.drops.push({
        x: Math.random() * (RGSS_WIDTH + 100) - 50,
        y: Math.random() * (RGSS_HEIGHT + 200) - 100,
        opacity: 255,
      });
    }
  }

  public update(): void {
    if (this.type === 0 || this.power <= 0) return;
    const count = Math.min(40, Math.floor(this.power * 4));
    for (let i = 0; i < count; i++) {
      const d = this.drops[i]!;
      if (this.type === 1) {
        d.x -= 2;
        d.y += 16;
        d.opacity -= 8;
      } else if (this.type === 2) {
        d.x -= 8;
        d.y += 16;
        d.opacity -= 12;
      } else if (this.type === 3) {
        d.x -= 2;
        d.y += 8;
        d.opacity -= 8;
      }
      if (d.opacity < 64 || d.y > RGSS_HEIGHT + 40) {
        d.x = Math.random() * (RGSS_WIDTH + 120) - 60 + this.ox;
        d.y = Math.random() * RGSS_HEIGHT - 160 + this.oy;
        d.opacity = 255;
      }
    }
  }

  public render(ctx: CanvasRenderingContext2D): void {
    if (this.type === 0 || this.power <= 0) return;
    const count = Math.min(40, Math.floor(this.power * 4));

    ctx.save();
    // Subtle storm/rain dimming
    if (this.power > 0) {
      ctx.fillStyle = `rgba(180, 195, 220, ${(this.power * 0.015).toFixed(3)})`;
      ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    }

    for (let i = 0; i < count; i++) {
      const d = this.drops[i]!;
      const sx = d.x - this.ox;
      const sy = d.y - this.oy;
      const alpha = clamp(d.opacity, 0, 255) / 255;
      if (this.type === 1) {
        ctx.strokeStyle = `rgba(210, 230, 255, ${(alpha * 0.7).toFixed(3)})`;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - 6, sy + 36);
        ctx.stroke();
      } else if (this.type === 2) {
        ctx.strokeStyle = `rgba(225, 240, 255, ${(alpha * 0.85).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx - 20, sy + 44);
        ctx.stroke();
      } else if (this.type === 3) {
        ctx.fillStyle = `rgba(255, 255, 255, ${(alpha * 0.85).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, 3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

export interface ScreenEffectState {
  tone: Tone;
  flashColor: Color;
  shake: number;
  brightness: number;
}

/**
 * Renders RGSS2 Viewport 1 tone (`038_Spriteset_Map.rb:254`): applies ONLY `screen.tone`
 * (gray desaturation + RGB additive/subtractive tint) BEFORE pictures are drawn.
 */
export function renderViewport1Tone(
  ctx: CanvasRenderingContext2D,
  screen: Pick<ScreenEffectState, 'tone'>,
): void {
  const { tone } = screen;

  if (tone.gray > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'saturation';
    ctx.fillStyle = `rgba(128, 128, 128, ${(clamp(tone.gray, 0, 255) / 255).toFixed(3)})`;
    ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    ctx.restore();
  }

  if (tone.red !== 0 || tone.green !== 0 || tone.blue !== 0) {
    const posR = Math.max(0, tone.red);
    const posG = Math.max(0, tone.green);
    const posB = Math.max(0, tone.blue);
    if (posR > 0 || posG > 0 || posB > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = `rgb(${posR | 0}, ${posG | 0}, ${posB | 0})`;
      ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
      ctx.restore();
    }
    const negR = Math.max(0, -tone.red);
    const negG = Math.max(0, -tone.green);
    const negB = Math.max(0, -tone.blue);
    if (negR > 0 || negG > 0 || negB > 0) {
      const avg = Math.min(255, Math.max(negR, negG, negB));
      ctx.save();
      ctx.fillStyle = `rgba(${Math.max(0, 255 - negR) | 0}, ${Math.max(0, 255 - negG) | 0}, ${Math.max(0, 255 - negB) | 0}, ${((avg / 255) * 0.65).toFixed(3)})`;
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
      ctx.restore();
      const minDark = Math.min(negR, negG, negB);
      if (minDark > 0) {
        ctx.save();
        ctx.fillStyle = `rgba(0, 0, 0, ${(minDark / 255).toFixed(3)})`;
        ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
        ctx.restore();
      }
    }
  }
}

/**
 * Renders RGSS2 Viewport 2 & Viewport 3 post-picture effects (`038_Spriteset_Map.rb:256-257`):
 * applies `screen.flashColor` and `screen.brightness` blackout fade AFTER pictures are drawn.
 */
export function renderViewport2Effects(
  ctx: CanvasRenderingContext2D,
  screen: Pick<ScreenEffectState, 'flashColor' | 'brightness'>,
): void {
  const { flashColor, brightness } = screen;

  // Screen flash (Viewport 2)
  if (flashColor.alpha > 0) {
    ctx.save();
    ctx.fillStyle = colorToCss(flashColor);
    ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    ctx.restore();
  }

  // Screen brightness / fadeout (Viewport 3)
  if (brightness < 255) {
    const fadeAlpha = clamp(255 - brightness, 0, 255) / 255;
    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${fadeAlpha.toFixed(4)})`;
    ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    ctx.restore();
  }
}

/**
 * Renders combined RGSS2 screen tone, flash overlay, and brightness fade (`Viewport` 1..3).
 * Kept for backward compatibility alongside `renderViewport1Tone` and `renderViewport2Effects`.
 */
export function renderScreenEffects(ctx: CanvasRenderingContext2D, screen: ScreenEffectState): void {
  renderViewport1Tone(ctx, screen);
  renderViewport2Effects(ctx, screen);
}

/**
 * Parallax renderer (`Plane` in `Spriteset_Map` + `023_Game_Map.rb:133-146`).
 * When `loopX` is `false`, draws a single horizontal span at `-ox`;
 * when `loopY` is `false`, draws a single vertical span at `-oy` (e.g. `Parallaxes/edroll.png`).
 */
export function renderParallaxPlane(
  ctx: CanvasRenderingContext2D,
  bitmap: Bitmap | null,
  ox: number,
  oy: number,
  viewWidth = RGSS_WIDTH,
  viewHeight = RGSS_HEIGHT,
  loopX = true,
  loopY = true,
): void {
  const canvas = bitmap?.getCanvas();
  if (!canvas || canvas.width <= 0 || canvas.height <= 0) return;
  const bw = canvas.width;
  const bh = canvas.height;

  const xSpans: number[] = [];
  if (loopX) {
    const startX = -(((ox % bw) + bw) % bw);
    for (let x = startX; x < viewWidth; x += bw) {
      xSpans.push(x);
    }
  } else {
    xSpans.push(-ox);
  }

  const ySpans: number[] = [];
  if (loopY) {
    const startY = -(((oy % bh) + bh) % bh);
    for (let y = startY; y < viewHeight; y += bh) {
      ySpans.push(y);
    }
  } else {
    ySpans.push(-oy);
  }

  for (const y of ySpans) {
    if (y + bh <= 0 || y >= viewHeight) continue;
    for (const x of xSpans) {
      if (x + bw <= 0 || x >= viewWidth) continue;
      ctx.drawImage(canvas, Math.round(x) || 0, Math.round(y) || 0);
    }
  }
}

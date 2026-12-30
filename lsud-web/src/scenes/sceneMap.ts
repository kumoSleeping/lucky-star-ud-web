import type { LocaleCode } from '../i18n/types';
import { audioFilesEqual } from '../audio/audioEngine';
import { Color, Tone } from '../rvdata/types';
import { Bitmap, DEFAULT_FONT_STACK, RGSS_HEIGHT, RGSS_WIDTH } from '../render/bitmap';
import {
  renderParallaxPlane,
  renderScreenEffects,
  SpriteCharacter,
  SpritePicture,
  SpritesetWeather,
  type ScreenEffectState,
} from '../render/sprites';
import { TILE_SIZE, TilemapVX } from '../render/tilemapVx';
import { WindowMessage } from '../render/windowVx';
import { SceneBase } from './sceneManager';
import { SceneBattle } from './sceneBattle';
import { SceneFile } from './sceneFile';
import { SceneMenu } from './sceneMenu';
import { SceneGameover, SceneName, SceneShop } from './sceneShop';

const TILE_SHEET_NAMES = [
  'TileA1',
  'TileA2',
  'TileA3',
  'TileA4',
  'TileA5',
  'TileB',
  'TileC',
  'TileD',
  'TileE',
] as const;

const ZERO_COLOR = new Color(0, 0, 0, 0);
const ZERO_TONE = new Tone(0, 0, 0, 0);

/**
 * Renders the top-right RGSS2 countdown timer (`036_Sprite_Timer.rb`: `MM:SS` at `(544 - 88, 0)`).
 */
export function renderTimerOverlay(
  ctx: CanvasRenderingContext2D,
  timerState?: { working: boolean; totalFrames: number },
): void {
  if (!timerState || !timerState.working) return;
  const totalSec = Math.max(0, Math.floor(timerState.totalFrames / 60));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  const text = `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;

  ctx.save();
  ctx.font = `bold 24px ${DEFAULT_FONT_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const x = RGSS_WIDTH - 44;
  const y = 24;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
  ctx.fillText(text, x + 2, y + 2);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, x, y);
  ctx.restore();
}

/**
 * `075_Scene_Map.rb` + `038_Spriteset_Map.rb` + `[092] KGC_ContinueBGM` + `[093] KGC_MapLightening`.
 */
export class SceneMap extends SceneBase {
  private tilemap!: TilemapVX;
  private weather!: SpritesetWeather;
  private messageWindow!: WindowMessage;
  private characterSprites: SpriteCharacter[] = [];
  private pictureSprites: SpritePicture[] = [];
  private loadedMapId = -1;

  // [C5 & 075_Scene_Map.rb:102] Black fade transfer state (`30f` fadeout + `15f` hold + `30f` fadein regardless of event screen fadeout!)
  private transferPhase: 'none' | 'fadeout' | 'loading' | 'hold' | 'fadein' = 'none';
  private transferFadeTimer = 0;
  private transferHoldTimer = 0;
  private static readonly TRANSFER_FADE_FRAMES = 30;
  private static readonly TRANSFER_HOLD_FRAMES = 15;

  private lastAmbientSig = '';
  private wasMessageVisible = false;

  // Step-by-step modern auto-save state tracking (#1674, #1676, #1677)
  private lastSavedMapId = -1;
  private lastSavedTileX = -1;
  private lastSavedTileY = -1;
  private wasFieldBusy = false;
  private pendingPostSceneAutoSave = false;

  public override async start(): Promise<void> {
    this.tilemap = new TilemapVX();
    this.weather = new SpritesetWeather();
    this.messageWindow = new WindowMessage(this.manager.windowAssets);
    this.messageWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.messageWindow.onPlayDecision = () => this.manager.sound.playDecision();
    this.messageWindow.onPlayCancel = () => this.manager.sound.playCancel();

    await this.reloadTilesetBitmaps();
    this.syncMapSprites();
  }

  public override onResume(): void {
    // [C6] Immediately restore current map ambient context when returning from menu/shop/battle
    this.lastAmbientSig = '';
    this.pendingPostSceneAutoSave = true;
    this.syncAmbientAnnotations();
  }

  private async reloadTilesetBitmaps(): Promise<void> {
    const sheets = await Promise.all(
      TILE_SHEET_NAMES.map((name) => this.manager.vfs.system(name)),
    );
    for (let i = 0; i < sheets.length; i++) {
      this.tilemap.bitmaps[i] = sheets[i] ?? null;
    }
  }

  private syncMapSprites(): void {
    const map = this.manager.runtime.map;
    this.loadedMapId = map.mapId;
    this.tilemap.mapData = map.data;
    this.tilemap.passages = map.passages;
    this.tilemap.loopHorizontal = map.loopHorizontal;
    this.tilemap.loopVertical = map.loopVertical;

    this.characterSprites = map.characters.map(
      (ch) =>
        new SpriteCharacter(ch, this.manager.spriteAssets, (id) =>
          this.manager.runtime.getAnimation(id),
        ),
    );
    this.pictureSprites = map.pictures.map(
      (pic) => new SpritePicture(pic, this.manager.spriteAssets),
    );
    this.lastAmbientSig = '';
    this.syncAmbientAnnotations();
  }

  private collectAmbientContextKeys(): string[] {
    const map = this.manager.runtime.map;
    const keys: string[] = [];
    if (map.mapId > 0) {
      keys.push(`MAPINFO:${map.mapId}`);
    }
    if (map.parallaxName) {
      keys.push(`GRAPHIC:Parallaxes/${map.parallaxName}`);
    }
    for (const pic of map.pictures) {
      if (pic.name) {
        keys.push(`GRAPHIC:Pictures/${pic.name}`);
      }
    }
    const bgm = this.manager.audio.getLastBgm();
    if (bgm?.name) {
      keys.push(`AUDIO:BGM/${bgm.name}`);
    }
    return keys;
  }

  private syncAmbientAnnotations(): void {
    const rt = this.manager.runtime;
    const map = rt.map;
    const keys = this.collectAmbientContextKeys();
    const sig = keys.join('|');
    const msgVis = rt.message.visible;

    if (!msgVis) {
      if (sig !== this.lastAmbientSig || this.wasMessageVisible) {
        this.lastAmbientSig = sig;
        rt.i18n?.notifyActiveContext(keys, map.mapId);
      }
    } else if (sig !== this.lastAmbientSig) {
      this.lastAmbientSig = sig;
      rt.i18n?.recordEncountered?.(keys, map.mapId);
    }
    this.wasMessageVisible = msgVis;
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    void this.reloadTilesetBitmaps();
    const rt = this.manager.runtime;
    const map = rt.map;
    if (map.parallaxName) {
      void this.manager.vfs.parallax(map.parallaxName);
    }
    for (const pic of map.pictures) {
      if (pic.name) void this.manager.vfs.picture(pic.name);
    }
    rt.retranslateMessage?.();
    const msgWin = this.messageWindow as unknown as {
      refreshForLocaleChange?(m: typeof rt.message): void;
    };
    msgWin?.refreshForLocaleChange?.(rt.message);
  }

  public isIdleOnField(): boolean {
    const rt = this.manager.runtime;
    return (
      this.transferPhase === 'none' &&
      !rt.map.transferring &&
      !rt.message.visible &&
      rt.message.texts.length === 0 &&
      !rt.isInterpreterRunning?.()
    );
  }

  public override update(): void {
    const rt = this.manager.runtime;
    const map = rt.map;
    const input = this.manager.input;
    const winInput = input.toWindowSnapshot();

    // [C5] Handle 30f black fadeout -> async transfer -> 15f black hold -> 30f black fadein (`075_Scene_Map.rb:208-235`)
    if (this.transferPhase !== 'none') {
      this.wasFieldBusy = true;
      if (this.transferPhase === 'fadeout') {
        this.transferFadeTimer += 1;
        if (this.transferFadeTimer >= SceneMap.TRANSFER_FADE_FRAMES) {
          this.transferPhase = 'loading';
          void Promise.resolve(map.performTransfer()).then(() => {
            this.syncMapSprites();
            this.transferPhase = 'hold';
            this.transferHoldTimer = SceneMap.TRANSFER_HOLD_FRAMES;
          });
        }
      } else if (this.transferPhase === 'hold') {
        this.transferHoldTimer -= 1;
        if (this.transferHoldTimer <= 0) {
          this.transferPhase = 'fadein';
          this.transferFadeTimer = SceneMap.TRANSFER_FADE_FRAMES;
        }
      } else if (this.transferPhase === 'fadein') {
        this.transferFadeTimer -= 1;
        if (this.transferFadeTimer <= 0) {
          this.transferPhase = 'none';
          this.transferFadeTimer = 0;
        }
      }
      return;
    }

    if (map.mapId !== this.loadedMapId || map.characters.length !== this.characterSprites.length) {
      this.syncMapSprites();
    }

    // Update message window first
    this.messageWindow.updateMessageState(rt.message, winInput);

    // Click-to-walk on map tiles when no message is open
    if (!rt.message.visible && winInput.pointerClicked && map.movePlayerTowardTile) {
      const worldPx = winInput.pointerX + map.displayX;
      const worldPy = winInput.pointerY + map.displayY;
      const tx = Math.floor(worldPx / TILE_SIZE);
      const ty = Math.floor(worldPy / TILE_SIZE);
      map.movePlayerTowardTile(tx, ty);
    }

    // Advance map & player simulation
    const dir4 = rt.message.visible ? 0 : input.dir4();
    const dashing = input.press('A');
    const confirm = !rt.message.visible && input.trigger('C');
    map.update(dir4, dashing, confirm);

    // Update tilemap, characters, weather, pictures
    this.tilemap.ox = map.displayX;
    this.tilemap.oy = map.displayY;
    this.tilemap.update();

    for (const sp of this.characterSprites) {
      sp.update();
    }
    this.weather.type = map.weatherType;
    this.weather.power = map.weatherPower;
    this.weather.ox = this.tilemap.ox;
    this.weather.oy = this.tilemap.oy;
    this.weather.update();

    for (const ps of this.pictureSprites) {
      ps.update();
    }
    this.syncAmbientAnnotations();

    if (rt.message.visible) {
      this.wasFieldBusy = true;
      return;
    }

    // 1. Player transfer (`075_Scene_Map.rb:102`: event command_221 modifies map.screen.brightness, NOT Graphics.brightness, so transfer always runs 30+15+30!)
    if (map.transferring) {
      this.transferPhase = 'fadeout';
      this.transferFadeTimer = 0;
      this.wasFieldBusy = true;
      return;
    }

    // 2. Random encounter ([B2] passes `isRandomEncounter = true`)
    const enc = map.checkEncounter();
    if (enc) {
      // Save pre-battle checkpoint on the clean idle field right before random battle starts (#1677)
      this.lastSavedMapId = map.mapId;
      this.lastSavedTileX = map.playerX;
      this.lastSavedTileY = map.playerY;
      this.pendingPostSceneAutoSave = true;
      this.manager.triggerCleanAutoSave?.({
        reason: 'pre_battle',
        rotateCheckpoint: true,
        immediate: true,
      });
      this.callBattle(enc.troopId, enc.canEscape, enc.canLose, true);
      return;
    }

    // 3. Menu call (B / Right-click) — [A4] blocked while event interpreter is running!
    if (
      (input.trigger('B') || input.pointerRightClicked) &&
      !rt.isMenuDisabled() &&
      !rt.isInterpreterRunning?.()
    ) {
      this.manager.sound.playDecision();
      void this.manager.call(new SceneMenu(), 10);
      return;
    }

    // 4. Interpreter-requested scene transitions
    const next = rt.consumeNextScene();
    if (next.scene === 'battle' && next.troopId) {
      // Commit cached clean pre-event snapshot right before Boss/event battle without mid-event closures (#1677)
      this.pendingPostSceneAutoSave = true;
      this.manager.autoSave?.commitCachedPreBattleCheckpoint(rt.isSaveDisabled());
      this.callBattle(next.troopId, Boolean(next.canEscape), Boolean(next.canLose), false);
      return;
    } else if (next.scene === 'shop' && next.shopGoods) {
      this.pendingPostSceneAutoSave = true;
      void this.manager.call(
        new SceneShop(next.shopGoods, Boolean(next.shopPurchaseOnly)),
        12,
      );
      return;
    } else if (next.scene === 'name' && next.nameActorId) {
      this.pendingPostSceneAutoSave = true;
      void this.manager.call(new SceneName(next.nameActorId, next.nameMaxChar ?? 8), 12);
      return;
    } else if (next.scene === 'menu') {
      this.pendingPostSceneAutoSave = true;
      void this.manager.call(new SceneMenu(), 10);
      return;
    } else if (next.scene === 'save') {
      void this.manager.call(new SceneFile(true, false, true), 12);
      return;
    } else if (next.scene === 'gameover') {
      void this.manager.goto(new SceneGameover(), 20);
      return;
    } else if (next.scene === 'title') {
      void this.manager.softReset();
      return;
    }

    // 5. Step-by-step Modern Auto-Save on clean idle field boundaries (#1674, #1676, #1677)
    if (rt.isInterpreterRunning?.()) {
      this.wasFieldBusy = true;
      return;
    }

    if (!map.playerMoving && map.mapId > 0 && rt.getPartyMembers().length > 0) {
      if (map.mapId !== this.lastSavedMapId) {
        const hadPrevMap = this.lastSavedMapId > 0;
        this.lastSavedMapId = map.mapId;
        this.lastSavedTileX = map.playerX;
        this.lastSavedTileY = map.playerY;
        this.wasFieldBusy = false;
        this.pendingPostSceneAutoSave = false;
        this.manager.triggerCleanAutoSave?.({
          reason: 'transfer',
          rotateCheckpoint: hadPrevMap,
          immediate: true,
        });
      } else if (this.wasFieldBusy || this.pendingPostSceneAutoSave) {
        this.lastSavedTileX = map.playerX;
        this.lastSavedTileY = map.playerY;
        this.wasFieldBusy = false;
        this.pendingPostSceneAutoSave = false;
        this.manager.triggerCleanAutoSave?.({
          reason: 'event_end',
          immediate: true,
        });
      } else if (map.playerX !== this.lastSavedTileX || map.playerY !== this.lastSavedTileY) {
        this.lastSavedTileX = map.playerX;
        this.lastSavedTileY = map.playerY;
        this.manager.triggerCleanAutoSave?.({
          reason: 'step',
          immediate: false,
        });
      }
    }
  }

  private captureCleanMapSnapshot(): Bitmap {
    const bmp = new Bitmap(RGSS_WIDTH, RGSS_HEIGHT);
    const c = bmp.getCanvas();
    const bctx = c?.getContext('2d');
    if (bctx) {
      bctx.fillStyle = '#000000';
      bctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
      this.renderMapFieldLayer(bctx);
    }
    return bmp;
  }

  /**
   * `[092] KGC_ContinueBGM`:
   * Only stop map BGM/BGS when `map_bgm !== battle_bgm` so matching battle tracks
   * continue seamlessly without restarting!
   */
  private callBattle(
    troopId: number,
    canEscape: boolean,
    canLose: boolean,
    isRandomEncounter: boolean,
  ): void {
    const rt = this.manager.runtime;
    const mapBgm = this.manager.audio.getLastBgm();
    const mapBgs = this.manager.audio.getLastBgs();
    rt.setSavedMapAudio(mapBgm, mapBgs);

    const battleBgm = rt.getBattleBgm();
    if (!audioFilesEqual(mapBgm, battleBgm)) {
      this.manager.audio.stopBgm();
      this.manager.audio.stopBgs();
    }
    this.manager.sound.playBattleStart();
    void this.manager.audio.playBgm(battleBgm);

    const bgSnap = this.captureCleanMapSnapshot();
    void this.manager.call(
      new SceneBattle(troopId, canEscape, canLose, bgSnap, isRandomEncounter),
      20,
    );
  }

  private renderMapFieldLayer(ctx: CanvasRenderingContext2D): void {
    const rt = this.manager.runtime;
    const map = rt.map;
    const shakeX = Math.round(map.screen.shake);

    ctx.save();
    ctx.translate(shakeX, 0);

    // 1. Parallax plane (`023_Game_Map.rb:133-163` — full non-looping scroll for edroll.png 544×2700!)
    if (map.parallaxName) {
      const pBmp = this.manager.vfs.getBitmapSync('Graphics/Parallaxes', map.parallaxName);
      const pCanvas = pBmp.getCanvas();
      if (pCanvas && pCanvas.width > 0 && pCanvas.height > 0) {
        const pox = map.calcParallaxX ? map.calcParallaxX(pCanvas.width) : map.parallaxOx;
        const poy = map.calcParallaxY ? map.calcParallaxY(pCanvas.height) : map.parallaxOy;
        const loopX = Boolean(map.parallaxLoopX);
        const loopY = Boolean(map.parallaxLoopY);
        if (!loopX && !loopY) {
          ctx.drawImage(pCanvas, -Math.round(pox), -Math.round(poy));
        } else {
          renderParallaxPlane(ctx, pBmp, pox, poy, RGSS_WIDTH, RGSS_HEIGHT);
        }
      }
    }

    // 2. Tilemap lower layer
    this.tilemap.renderLowerLayer(ctx, RGSS_WIDTH, RGSS_HEIGHT);

    // 3. Characters sorted by (z, y)
    const sortedChars = [...this.characterSprites].sort((a, b) =>
      a.z !== b.z ? a.z - b.z : a.y - b.y,
    );
    for (const sp of sortedChars) {
      sp.render(ctx);
    }

    // 4. Tilemap upper star layer
    this.tilemap.renderUpperLayer(ctx, RGSS_WIDTH, RGSS_HEIGHT);

    ctx.restore();

    // 5. [C5] Viewport 1 Tone ONLY (applied BEFORE Viewport 2 Weather & Pictures so neither weather nor CGs are tinted!)
    const toneOnly: ScreenEffectState = {
      tone: map.screen.tone,
      flashColor: ZERO_COLOR,
      shake: 0,
      brightness: 255,
    };
    renderScreenEffects(ctx, toneOnly);

    // 6. Weather (`038_Spriteset_Map.rb:86`: `@weather = Spriteset_Weather.new(@viewport2)`)
    this.weather.render(ctx);
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    const rt = this.manager.runtime;
    const map = rt.map;
    this.renderMapFieldLayer(ctx);

    // 7. Pictures (Viewport 2: unaffected by map shake or Viewport 1 tone)
    const sortedPics = [...this.pictureSprites].sort((a, b) => a.z - b.z);
    for (const ps of sortedPics) {
      ps.render(ctx);
    }

    // 8. [C5] Viewport 2 Flash + Viewport 3 Brightness Fade (AFTER Pictures)
    const flashAndFade: ScreenEffectState = {
      tone: ZERO_TONE,
      flashColor: map.screen.flashColor,
      shake: 0,
      brightness: map.screen.brightness,
    };
    renderScreenEffects(ctx, flashAndFade);

    // 9. [B8] Timer HUD (`036_Sprite_Timer.rb`)
    renderTimerOverlay(ctx, rt.getTimerState?.());

    // 10. Message window on top
    this.messageWindow.render(ctx);

    // 11. [C5] Black fade overlay during map transfers
    if (this.transferPhase !== 'none') {
      const alpha =
        this.transferPhase === 'loading' || this.transferPhase === 'hold'
          ? 1
          : Math.min(1, Math.max(0, this.transferFadeTimer / SceneMap.TRANSFER_FADE_FRAMES));
      if (alpha > 0) {
        ctx.save();
        ctx.fillStyle = `rgba(0, 0, 0, ${alpha.toFixed(4)})`;
        ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
        ctx.restore();
      }
    }
  }

  public override terminate(): void {
    this.messageWindow?.dispose();
  }
}

import type { LocaleCode } from '../i18n/types';
import { AudioEngine, SoundPlayer, type AudioCallbacksLike } from './audioBridge';
import { Bitmap, RGSS_HEIGHT, RGSS_WIDTH } from '../render/bitmap';
import type { SpriteAssetLoader } from '../render/sprites';
import type { WindowAssetProvider } from '../render/windowVx';
import type { AssetVFS } from '../vfs/assetVfs';
import {
  AutoSaveController,
  type AutoSaveEvent,
  type AutoSaveTriggerOptions,
} from '../vfs/autoSave';
import { SaveStore } from '../vfs/saveStore';
import { InputManager } from './input';
import type { SceneRuntimeAdapter } from './runtimeBridge';

export abstract class SceneBase {
  protected manager!: SceneManager;

  public bindManager(manager: SceneManager): void {
    this.manager = manager;
  }

  public start(): void | Promise<void> {}
  public onResume(): void {}
  public onSavesChanged(): void {}
  public update(): void {}
  public render(_ctx: CanvasRenderingContext2D): void {}
  public onLocaleChanged(_locale: LocaleCode): void {}
  public terminate(): void {}
}

export interface SceneManagerOptions {
  canvas: HTMLCanvasElement;
  vfs: AssetVFS;
  audio: AudioEngine;
  saveStore?: SaveStore;
  autoSave?: AutoSaveController;
  runtime: SceneRuntimeAdapter;
  createTitleScene: () => SceneBase;
  onStatusText?: (text: string) => void;
  onAutoSaved?: (event: AutoSaveEvent) => void;
}

/**
 * Fixed 60 FPS RGSS2 Scene loop, snapshot transitions, blurred menu backdrop (`073_Scene_Base`),
 * input dispatch (`Input.press?` bridge), localized image hot-reload, and clean Soft-Reset.
 */
export class SceneManager {
  public readonly canvas: HTMLCanvasElement;
  public readonly ctx: CanvasRenderingContext2D;
  public readonly vfs: AssetVFS;
  public readonly audio: AudioEngine;
  public readonly sound: SoundPlayer;
  public readonly saveStore: SaveStore;
  public readonly autoSave: AutoSaveController;
  public readonly input: InputManager;
  public runtime: SceneRuntimeAdapter;

  public readonly windowAssets: WindowAssetProvider;
  public readonly spriteAssets: SpriteAssetLoader;

  private readonly createTitleScene: () => SceneBase;
  private readonly onStatusText?: (text: string) => void;
  private readonly onAutoSaved?: (event: AutoSaveEvent) => void;

  private currentScene: SceneBase | null = null;
  private sceneStack: SceneBase[] = [];
  private sceneStarting = false;
  private transitionToken = 0;
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private accumulator = 0;
  private running = false;
  private overlayPaused = false;
  private transitionDuration = 0;
  private transitionMax = 0;
  private transitionSnapshot: HTMLCanvasElement | null = null;
  private menuBackgroundCanvas: HTMLCanvasElement | null = null;
  private unsubLocale: (() => void) | null = null;

  public static readonly FIXED_STEP_MS = 1000 / 60;

  constructor(options: SceneManagerOptions) {
    this.canvas = options.canvas;
    this.canvas.width = RGSS_WIDTH;
    this.canvas.height = RGSS_HEIGHT;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D canvas context');
    this.ctx = ctx;

    this.vfs = options.vfs;
    this.audio = options.audio;
    this.saveStore = options.saveStore ?? new SaveStore();
    this.onAutoSaved = options.onAutoSaved;
    this.autoSave =
      options.autoSave ??
      new AutoSaveController({
        saveStore: this.saveStore,
        onSaved: (ev) => this.onAutoSaved?.(ev),
        onSavesChanged: () => this.notifySavesChanged(),
      });
    this.runtime = options.runtime;
    this.createTitleScene = options.createTitleScene;
    this.onStatusText = options.onStatusText;

    this.sound = new SoundPlayer(this.audio, () => this.runtime.db.system.sounds ?? []);
    this.input = new InputManager();
    this.input.onSoftResetShortcut = () => {
      void this.softReset();
    };
    this.input.isBlocked = () => this.overlayPaused;

    // [A2] Wire RGSS2 `Input.press?(code)` provider into GameRuntime
    this.runtime.setButtonPressedProvider?.((code) => this.input.pressRgssCode(code));

    this.windowAssets = {
      getWindowSkin: () => this.vfs.getBitmapSync('Graphics/System', 'Window'),
      getIconSet: () => this.vfs.getBitmapSync('Graphics/System', 'IconSet'),
      getFace: (name) => this.vfs.getBitmapSync('Graphics/Faces', name),
      getCharacter: (name) => this.vfs.getBitmapSync('Graphics/Characters', name),
      getSystem: (name) => this.vfs.getBitmapSync('Graphics/System', name),
    };

    this.spriteAssets = {
      getAnimation: (name, hue) => this.vfs.getBitmapSync('Graphics/Animations', name, hue),
      getBattler: (name, hue) => this.vfs.getBitmapSync('Graphics/Battlers', name, hue),
      getCharacter: (name) => this.vfs.getBitmapSync('Graphics/Characters', name),
      getPicture: (name) => this.vfs.getBitmapSync('Graphics/Pictures', name),
      getSystem: (name) => this.vfs.getBitmapSync('Graphics/System', name),
      playSe: (se) => {
        void this.audio.playSe(se);
      },
    };

    this.unsubLocale = this.vfs.onLocaleChange((loc) => {
      for (const stacked of this.sceneStack) {
        stacked.onLocaleChanged(loc);
      }
      this.currentScene?.onLocaleChanged(loc);
    });
  }

  public createGameAudioCallbacks(): AudioCallbacksLike {
    return {
      playBgm: (bgm) => {
        void this.audio.playBgm(bgm);
      },
      fadeBgm: (ms) => this.audio.fadeoutBgm(ms),
      stopBgm: () => this.audio.stopBgm(),
      lastBgm: () => this.audio.getLastBgm(),
      playBgs: (bgs) => {
        void this.audio.playBgs(bgs);
      },
      fadeBgs: (ms) => this.audio.fadeoutBgs(ms),
      stopBgs: () => this.audio.stopBgs(),
      lastBgs: () => this.audio.getLastBgs(),
      playMe: (me) => {
        void this.audio.playMe(me);
      },
      playSe: (se) => {
        void this.audio.playSe(se);
      },
      stopSe: () => this.audio.stopSe(),
      playSystemSound: (idx) => {
        const s = this.runtime.db.system.sounds[idx];
        if (s) void this.audio.playSe(s);
      },
    };
  }

  public reportStatus(text: string): void {
    this.onStatusText?.(text);
  }

  public getCurrentScene(): SceneBase | null {
    return this.currentScene;
  }

  public hasStackedScene(): boolean {
    return this.sceneStack.length > 0;
  }

  public notifySavesChanged(): void {
    for (const stacked of this.sceneStack) {
      stacked.onSavesChanged();
    }
    this.currentScene?.onSavesChanged();
  }

  public triggerCleanAutoSave(opts: AutoSaveTriggerOptions): void {
    const rt = this.runtime;
    if (rt.map.mapId <= 0 || rt.getPartyMembers().length === 0) {
      return;
    }
    if (
      rt.message.visible ||
      rt.message.texts.length > 0 ||
      rt.isInterpreterRunning?.() ||
      rt.map.transferring
    ) {
      return;
    }
    const snap = rt.buildSaveSnapshot(0);
    this.autoSave.recordCleanSnapshot(snap, {
      ...opts,
      saveDisabled: rt.isSaveDisabled(),
    });
  }

  public captureSnapshotBitmap(): Bitmap {
    const snap = document.createElement('canvas');
    snap.width = RGSS_WIDTH;
    snap.height = RGSS_HEIGHT;
    const sctx = snap.getContext('2d');
    if (sctx) {
      sctx.drawImage(this.canvas, 0, 0);
    }
    return Bitmap.fromCanvas(snap);
  }

  /**
   * Captures a blurred & dimmed snapshot of the current canvas (`073_Scene_Base#create_menu_background`).
   */
  public captureMenuBackground(): void {
    if (typeof document === 'undefined') return;
    const snap = document.createElement('canvas');
    snap.width = RGSS_WIDTH;
    snap.height = RGSS_HEIGHT;
    const sctx = snap.getContext('2d');
    if (sctx) {
      sctx.save();
      try {
        sctx.filter = 'blur(2px)';
      } catch {
        // Older engines without canvas filter support
      }
      sctx.drawImage(this.canvas, 0, 0);
      sctx.restore();
      sctx.fillStyle = 'rgba(16, 16, 16, 0.5)';
      sctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    }
    this.menuBackgroundCanvas = snap;
  }

  public clearMenuBackground(): void {
    this.menuBackgroundCanvas = null;
  }

  /**
   * Renders the dimmed/blurred map snapshot background for menu/shop/file scenes (`073_Scene_Base`).
   */
  public renderMenuBackground(ctx: CanvasRenderingContext2D): void {
    if (this.menuBackgroundCanvas) {
      ctx.drawImage(this.menuBackgroundCanvas, 0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    } else {
      ctx.fillStyle = '#0c1226';
      ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    }
  }

  public startTransition(frames = 20): void {
    if (frames <= 0) return;
    const snap = document.createElement('canvas');
    snap.width = RGSS_WIDTH;
    snap.height = RGSS_HEIGHT;
    const sctx = snap.getContext('2d');
    if (sctx) {
      sctx.drawImage(this.canvas, 0, 0);
    }
    this.transitionSnapshot = snap;
    this.transitionDuration = frames;
    this.transitionMax = frames;
  }

  public async goto(scene: SceneBase, transitionFrames = 15): Promise<void> {
    const token = ++this.transitionToken;
    if (this.currentScene) {
      this.startTransition(transitionFrames);
      this.currentScene.terminate();
    }
    for (const stacked of this.sceneStack) {
      stacked.terminate();
    }
    this.sceneStack = [];
    this.clearMenuBackground();
    this.currentScene = null;
    this.sceneStarting = true;
    scene.bindManager(this);
    await scene.start();
    if (token !== this.transitionToken) {
      scene.terminate();
      return;
    }
    this.currentScene = scene;
    this.sceneStarting = false;
  }

  public async call(scene: SceneBase, transitionFrames = 10): Promise<void> {
    const token = ++this.transitionToken;
    if (this.currentScene) {
      if (this.sceneStack.length === 0) {
        this.captureMenuBackground();
      }
      this.startTransition(transitionFrames);
      this.sceneStack.push(this.currentScene);
    }
    this.currentScene = null;
    this.sceneStarting = true;
    scene.bindManager(this);
    await scene.start();
    if (token !== this.transitionToken) {
      scene.terminate();
      return;
    }
    this.currentScene = scene;
    this.sceneStarting = false;
  }

  public returnScene(transitionFrames = 10): void {
    ++this.transitionToken;
    this.sceneStarting = false;
    if (this.currentScene) {
      this.startTransition(transitionFrames);
      this.currentScene.terminate();
    }
    const prev = this.sceneStack.pop() ?? null;
    if (this.sceneStack.length === 0) {
      this.clearMenuBackground();
    }
    this.currentScene = prev;
    if (!prev) {
      void this.goto(this.createTitleScene(), transitionFrames);
    } else {
      prev.onResume();
    }
  }

  /**
   * Clean Soft-Reset (replaces RPG Maker VX's broken F12 reload!).
   */
  public async softReset(): Promise<void> {
    this.audio.stopAll();
    this.input.clearAll();
    this.onStatusText?.('Soft reset -> Scene_Title');
    await this.goto(this.createTitleScene(), 20);
  }

  public setLocale(locale: LocaleCode): void {
    this.vfs.setLocale(locale);
  }

  public async preloadCoreSystemAssets(): Promise<void> {
    await Promise.all([
      this.vfs.system('Window'),
      this.vfs.system('IconSet'),
      this.vfs.system('Balloon'),
      this.vfs.system('Shadow'),
      this.vfs.system('BattleFloor'),
    ]);
  }

  public startLoop(): void {
    if (this.running) return;
    this.running = true;
    this.input.attach(this.canvas);
    this.autoSave.attachLifecycleListeners();
    this.lastTimestamp = performance.now();
    this.accumulator = 0;

    const tick = (now: number): void => {
      if (!this.running) return;
      const elapsed = Math.min(now - this.lastTimestamp, SceneManager.FIXED_STEP_MS * 4);
      this.lastTimestamp = now;
      this.accumulator += elapsed;

      while (this.accumulator >= SceneManager.FIXED_STEP_MS) {
        this.stepFrame();
        this.accumulator -= SceneManager.FIXED_STEP_MS;
      }

      this.renderFrame();
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public stopLoop(): void {
    this.running = false;
    this.autoSave.flushSync();
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.input.detach();
  }

  public setOverlayPaused(paused: boolean): void {
    if (this.overlayPaused === paused) return;
    this.overlayPaused = paused;
    if (paused) {
      this.input.clearAll();
    } else {
      this.accumulator = 0;
      this.lastTimestamp = typeof performance !== 'undefined' ? performance.now() : 0;
    }
  }

  public isOverlayPaused(): boolean {
    return this.overlayPaused;
  }

  public stepFrame(): void {
    if (this.overlayPaused) {
      return;
    }
    this.input.update();
    if (this.sceneStarting) {
      return;
    }
    this.runtime.tickFrameCount?.();
    if (this.transitionDuration > 0) {
      this.transitionDuration -= 1;
      if (this.transitionDuration === 0) {
        this.transitionSnapshot = null;
      }
    }
    this.currentScene?.update();
  }

  public renderFrame(): void {
    this.ctx.clearRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    this.ctx.fillStyle = '#000000';
    this.ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);

    if (this.sceneStarting && this.transitionSnapshot) {
      this.ctx.drawImage(this.transitionSnapshot, 0, 0);
      return;
    }

    this.currentScene?.render(this.ctx);

    if (this.transitionDuration > 0 && this.transitionSnapshot && this.transitionMax > 0) {
      this.ctx.save();
      this.ctx.globalAlpha = this.transitionDuration / this.transitionMax;
      this.ctx.drawImage(this.transitionSnapshot, 0, 0);
      this.ctx.restore();
    }
  }

  public dispose(): void {
    this.autoSave.detachLifecycleListeners();
    this.stopLoop();
    this.unsubLocale?.();
    this.currentScene?.terminate();
    for (const stacked of this.sceneStack) {
      stacked.terminate();
    }
    this.currentScene = null;
    this.sceneStack = [];
    this.clearMenuBackground();
    this.audio.dispose();
  }
}

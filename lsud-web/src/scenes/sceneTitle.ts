import type { LocaleCode } from '../i18n/types';
import { Bitmap, RGSS_HEIGHT, RGSS_WIDTH } from '../render/bitmap';
import { WindowCommand } from '../render/windowVx';
import { SceneBase } from './sceneManager';
import { SceneMap } from './sceneMap';
import { SceneFile } from './sceneFile';
import { SceneShutdown } from './sceneShop';

/**
 * `074_Scene_Title.rb` — Displays localized `Graphics/System/Title`, plays `title_bgm`,
 * and offers New Game / Continue (enabled when SaveStore has saves) / Shutdown.
 */
export class SceneTitle extends SceneBase {
  private titleBitmap: Bitmap | null = null;
  private commandWindow!: WindowCommand;
  private continueEnabled = false;
  private busy = false;

  public override async start(): Promise<void> {
    this.busy = false;
    // [C6] Clear any stale in-game annotation context on Title screen
    this.manager.runtime.i18n?.notifyActiveContext([], 0);
    await this.manager.preloadCoreSystemAssets();
    this.titleBitmap = await this.manager.vfs.system('Title');
    this.continueEnabled = await this.manager.saveStore.hasAnySave();

    this.buildCommandWindow();
    const titleBgm = this.manager.runtime.db.system.title_bgm;
    if (titleBgm && titleBgm.name) {
      void this.manager.audio.playBgm(titleBgm);
    }
    this.manager.audio.stopBgs();
    this.manager.audio.stopMe();
  }

  private buildCommandWindow(): void {
    const terms = this.manager.runtime.db.system.terms;
    const rt = this.manager.runtime;
    const s1 = rt.tTerm('terms.new_game', terms.new_game || 'ニューゲーム');
    const s2 = rt.tTerm('terms.continue', terms.continue || 'コンティニュー');
    const s3 = rt.tTerm('terms.shutdown', terms.shutdown || 'シャットダウン');

    const prevIndex = this.commandWindow ? this.commandWindow.index : this.continueEnabled ? 1 : 0;
    this.commandWindow?.dispose();
    this.commandWindow = new WindowCommand(172, [s1, s2, s3], this.manager.windowAssets);
    this.commandWindow.x = Math.floor((RGSS_WIDTH - this.commandWindow.width) / 2);
    this.commandWindow.y = 288;
    this.commandWindow.setEnabled(1, this.continueEnabled);
    this.commandWindow.index = Math.max(0, Math.min(2, prevIndex));
    this.commandWindow.openness = 0;
    this.commandWindow.open();
    this.commandWindow.onPlayCursor = () => this.manager.sound.playCursor();
  }

  public override onResume(): void {
    this.busy = false;
    this.manager.runtime.i18n?.notifyActiveContext([], 0);
    void this.refreshSaveAvailability();
  }

  public override onSavesChanged(): void {
    void this.refreshSaveAvailability();
  }

  public async refreshSaveAvailability(): Promise<void> {
    const prevEnabled = this.continueEnabled;
    this.continueEnabled = await this.manager.saveStore.hasAnySave();
    if (!this.commandWindow) return;
    this.commandWindow.setEnabled(1, this.continueEnabled);
    if (!prevEnabled && this.continueEnabled) {
      this.commandWindow.index = 1;
    }
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    void this.manager.vfs.system('Title').then((bmp) => {
      this.titleBitmap = bmp;
    });
    this.buildCommandWindow();
    this.commandWindow.openness = 255;
  }

  public override update(): void {
    if (!this.commandWindow) return;
    this.commandWindow.update();
    if (this.busy || !this.commandWindow.isOpen()) return;

    const snap = this.manager.input.toWindowSnapshot();
    const clicked = this.commandWindow.processInput(snap);

    if (snap.confirm || clicked) {
      switch (this.commandWindow.index) {
        case 0:
          void this.commandNewGame();
          break;
        case 1:
          void this.commandContinue();
          break;
        case 2:
          void this.commandShutdown();
          break;
      }
    }
  }

  private async commandNewGame(): Promise<void> {
    this.busy = true;
    this.manager.sound.playDecision();
    this.manager.audio.fadeoutBgm(500);
    this.manager.autoSave?.resetSessionState(null);
    await this.manager.runtime.setupNewGame();
    await this.manager.goto(new SceneMap(), 20);
  }

  private async commandContinue(): Promise<void> {
    if (!this.continueEnabled) {
      this.manager.sound.playBuzzer();
      return;
    }
    this.busy = true;
    this.manager.sound.playDecision();
    await this.manager.call(new SceneFile(false, true, false), 15);
  }

  private async commandShutdown(): Promise<void> {
    this.busy = true;
    this.manager.sound.playDecision();
    this.manager.audio.fadeoutBgm(600);
    this.manager.audio.fadeoutBgs(600);
    await this.manager.goto(new SceneShutdown(), 20);
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    const titleCanvas = this.titleBitmap?.getCanvas();
    if (titleCanvas) {
      ctx.drawImage(titleCanvas, 0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    } else {
      ctx.fillStyle = '#121c38';
      ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    }
    this.commandWindow?.render(ctx);
  }

  public override terminate(): void {
    this.commandWindow?.dispose();
  }
}

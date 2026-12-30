import type { LocaleCode } from '../i18n/types';
import { RGSS_HEIGHT, RGSS_WIDTH } from '../render/bitmap';
import { WindowHelp, WindowSelectable, WLH } from '../render/windowVx';
import { MAX_SAVE_SLOTS, type SaveSlotHeader } from '../vfs/saveStore';
import { SceneBase } from './sceneManager';
import { SceneMap } from './sceneMap';

function formatPlaytime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

/**
 * `081_Scene_File.rb` + `055_Window_SaveFile.rb`:
 * Authentic 4-slot VX Save/Load screen (`ファイル 1..4`) showing only slot label,
 * party walking sprites, and `HH:MM:SS` playtime, picking the latest save on Continue,
 * remembering `lastFileIndex`, and returning cleanly on save.
 */
export class SceneFile extends SceneBase {
  private readonly saving: boolean;
  private readonly fromTitle: boolean;
  private readonly fromEvent: boolean;

  private helpWindow!: WindowHelp;
  private slotListWindow!: WindowSelectable;
  private headers: (SaveSlotHeader | null)[] = new Array(MAX_SAVE_SLOTS).fill(null);
  private busy = false;

  constructor(saving: boolean, fromTitle = false, fromEvent = false) {
    super();
    this.saving = saving;
    this.fromTitle = fromTitle;
    this.fromEvent = fromEvent;
  }

  public override async start(): Promise<void> {
    const rt = this.manager.runtime;
    // [C6] Clear stale annotations upon entering Save/Load scene
    rt.i18n?.notifyActiveContext([], rt.map.mapId);
    this.helpWindow = new WindowHelp(this.manager.windowAssets);
    this.helpWindow.setText(
      this.saving
        ? rt.tTerm('vocab.save_message', 'どのファイルにセーブしますか？')
        : rt.tTerm('vocab.load_message', 'どのファイルをロードしますか？'),
    );

    this.slotListWindow = new WindowSelectable(0, 56, RGSS_WIDTH, RGSS_HEIGHT - 56, this.manager.windowAssets);
    this.slotListWindow.itemMax = MAX_SAVE_SLOTS;
    this.slotListWindow.itemHeight = Math.floor((RGSS_HEIGHT - 56 - 32) / MAX_SAVE_SLOTS);
    this.slotListWindow.onPlayCursor = () => this.manager.sound.playCursor();

    await this.reloadHeaders();

    // [B19] On Continue from Title select latest saved slot; otherwise restore lastFileIndex
    let initialIdx = Math.min(MAX_SAVE_SLOTS - 1, Math.max(0, rt.getLastFileIndex?.() ?? 0));
    if (this.fromTitle) {
      let latestTime = -1;
      for (let i = 0; i < this.headers.length; i++) {
        const h = this.headers[i];
        if (!h) continue;
        const ts = Date.parse(h.savedAt || '');
        const score = Number.isFinite(ts) ? ts : 0;
        if (score >= latestTime) {
          latestTime = score;
          initialIdx = i;
        }
      }
    }
    this.slotListWindow.index = initialIdx;
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    const rt = this.manager.runtime;
    this.helpWindow?.setText(
      this.saving
        ? rt.tTerm('vocab.save_message', 'どのファイルにセーブしますか？')
        : rt.tTerm('vocab.load_message', 'どのファイルをロードしますか？'),
    );
    void this.reloadHeaders();
  }

  public override onSavesChanged(): void {
    void this.reloadHeaders();
  }

  private async reloadHeaders(): Promise<void> {
    this.headers = await this.manager.saveStore.listSlots(MAX_SAVE_SLOTS);
    const rowH = this.slotListWindow.itemHeight;
    this.slotListWindow.createContents(
      this.slotListWindow.width - 32,
      Math.max(this.slotListWindow.height - 32, MAX_SAVE_SLOTS * rowH),
    );
    this.slotListWindow.contents.clear();
    const rt = this.manager.runtime;
    const fileWord = rt.tTerm('vocab.file', 'ファイル');

    for (let i = 0; i < MAX_SAVE_SLOTS; i++) {
      const y = i * rowH;
      const header = this.headers[i];
      // [B19] Match `055_Window_SaveFile.rb`: slot title + walking sprites + playtime ONLY!
      this.slotListWindow.contents.font.color = this.slotListWindow.normalColor();
      this.slotListWindow.contents.drawText(4, y + 2, 160, WLH, `${fileWord} ${i + 1}`);

      if (header) {
        for (let m = 0; m < Math.min(4, header.party.length); m++) {
          const pm = header.party[m]!;
          this.slotListWindow.drawCharacter(pm.characterName, pm.characterIndex, 40 + m * 48, y + rowH - 8);
        }
        this.slotListWindow.contents.font.color = this.slotListWindow.normalColor();
        this.slotListWindow.contents.drawText(
          0,
          y + rowH - WLH - 4,
          this.slotListWindow.contents.width - 8,
          WLH,
          formatPlaytime(header.playtimeSec),
          2,
        );
      }
    }
  }

  public override update(): void {
    if (!this.slotListWindow) return;
    this.helpWindow.update();
    this.slotListWindow.update();
    if (this.busy) return;

    const snap = this.manager.input.toWindowSnapshot();
    const clicked = this.slotListWindow.processInput(snap);
    const clickedTopBack =
      snap.pointerClicked && !this.slotListWindow.containsPoint(snap.pointerX, snap.pointerY);

    if (snap.cancel || clickedTopBack) {
      this.manager.sound.playCancel();
      if (this.fromTitle && !this.manager.hasStackedScene()) {
        void this.manager.softReset();
      } else {
        this.manager.returnScene(10);
      }
      return;
    }

    if (snap.confirm || clicked) {
      const slot = this.slotListWindow.index + 1;
      if (this.saving) {
        void this.doSave(slot);
      } else {
        void this.doLoad(slot);
      }
    }
  }

  private async doSave(slot: number): Promise<void> {
    this.busy = true;
    try {
      const rt = this.manager.runtime;
      rt.setLastFileIndex?.(slot - 1);
      const snapshot = rt.buildSaveSnapshot(slot);
      await this.manager.saveStore.saveSlot(slot, snapshot);
      this.manager.sound.playSave();
      rt.map.onSaveComplete?.();
      this.manager.notifySavesChanged?.();
      await this.reloadHeaders();
      // [B19] Always return to calling scene on save (`081_Scene_File.rb:88`)
      this.manager.returnScene(10);
    } catch (err) {
      this.manager.sound.playBuzzer();
      const msg = `存档写入失败: ${err instanceof Error ? err.message : String(err)}`;
      this.helpWindow.setText(msg);
      this.manager.reportStatus?.(msg);
    } finally {
      this.busy = false;
    }
  }

  private async doLoad(slot: number): Promise<void> {
    let rec: Awaited<ReturnType<typeof this.manager.saveStore.loadSlot>> = null;
    try {
      rec = await this.manager.saveStore.loadSlot(slot);
    } catch (err) {
      this.manager.sound.playBuzzer();
      const msg = `读取存档槽失败: ${err instanceof Error ? err.message : String(err)}`;
      this.helpWindow.setText(msg);
      this.manager.reportStatus?.(msg);
      return;
    }
    if (!rec) {
      this.manager.sound.playBuzzer();
      return;
    }
    this.busy = true;
    try {
      this.manager.runtime.setLastFileIndex?.(slot - 1);
      this.manager.sound.playLoad();
      this.manager.audio.fadeoutBgm(400);
      await this.manager.runtime.restoreFromSave(rec.payload);
      this.manager.runtime.setLastFileIndex?.(slot - 1);
      await this.manager.goto(new SceneMap(), 20);
    } catch (err) {
      this.manager.sound.playBuzzer();
      const msg = `存档恢复失败: ${err instanceof Error ? err.message : String(err)}`;
      this.helpWindow.setText(msg);
      this.manager.reportStatus?.(msg);
    } finally {
      this.busy = false;
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    this.manager.renderMenuBackground(ctx);
    this.helpWindow?.render(ctx);
    this.slotListWindow?.render(ctx);
  }

  public override terminate(): void {
    this.helpWindow?.dispose();
    this.slotListWindow?.dispose();
  }
}

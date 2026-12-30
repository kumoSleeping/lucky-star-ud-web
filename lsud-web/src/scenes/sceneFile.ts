import type { LocaleCode } from '../i18n/types';
import { RGSS_HEIGHT, RGSS_WIDTH } from '../render/bitmap';
import { WindowHelp, WindowSelectable, WLH } from '../render/windowVx';
import {
  type AutoSaveKind,
  MAX_SAVE_SLOTS,
  type SaveSlotHeader,
  type SaveSlotRecord,
} from '../vfs/saveStore';
import { SceneBase } from './sceneManager';
import { SceneMap } from './sceneMap';

function formatPlaytime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

type FileRowEntry =
  | { kind: 'auto'; autoKind: AutoSaveKind; header: SaveSlotHeader }
  | { kind: 'manual'; slot: number; header: SaveSlotHeader | null };

/**
 * `081_Scene_File.rb` + `055_Window_SaveFile.rb` + Modern Dual Auto-Save (`#1674`, `#1676`, `#1677`):
 * - When `saving === true`: preserves authentic 4-slot manual save (`ファイル 1..4`) and `lastFileIndex` (`0..3`).
 * - When `saving === false`: prepends non-empty `[自动] 最新进度` & `[自动] 切图/战前备份` above manual slots `1..4`,
 *   auto-selecting the newest save on Continue without clobbering `lastFileIndex`.
 */
export class SceneFile extends SceneBase {
  private readonly saving: boolean;
  private readonly fromTitle: boolean;
  private readonly fromEvent: boolean;

  private helpWindow!: WindowHelp;
  private slotListWindow!: WindowSelectable;
  private entries: FileRowEntry[] = [];
  private rowHeight = 82;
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

    this.rowHeight = Math.floor((RGSS_HEIGHT - 56 - 32) / MAX_SAVE_SLOTS);
    this.slotListWindow = new WindowSelectable(0, 56, RGSS_WIDTH, RGSS_HEIGHT - 56, this.manager.windowAssets);
    this.slotListWindow.itemHeight = this.rowHeight;
    this.slotListWindow.onPlayCursor = () => this.manager.sound.playCursor();

    await this.reloadHeaders();

    // [B19] On Continue from Title select latest saved entry; on manual Save restore `lastFileIndex` (`0..3`)
    const manualLastIdx = Math.min(MAX_SAVE_SLOTS - 1, Math.max(0, rt.getLastFileIndex?.() ?? 0));
    let initialIdx = 0;

    if (this.saving) {
      initialIdx = manualLastIdx;
    } else if (this.fromTitle) {
      let latestTime = -1;
      for (let i = 0; i < this.entries.length; i++) {
        const h = this.entries[i]?.header;
        if (!h) continue;
        const ts = Date.parse(h.savedAt || '');
        const score = Number.isFinite(ts) ? ts : 0;
        const entryKind = this.entries[i]!.kind;
        // Let `latest` auto-save win exact-millisecond ties over `checkpoint`, while manual slots keep `>=` tie-break
        if (score > latestTime || (score === latestTime && entryKind === 'manual')) {
          latestTime = score;
          initialIdx = i;
        }
      }
    } else {
      const autoOffset = this.entries.filter((e) => e.kind === 'auto').length;
      initialIdx = autoOffset > 0 ? 0 : Math.min(this.entries.length - 1, manualLastIdx);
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

  private formatAutoLabel(autoKind: AutoSaveKind, isJa: boolean): string {
    if (isJa) {
      return autoKind === 'latest' ? 'オートセーブ（最新）' : 'オートセーブ（直前バックアップ）';
    }
    return autoKind === 'latest' ? '自动存档（最新每步进度）' : '自动存档（切图/战前备份）';
  }

  private async reloadHeaders(): Promise<void> {
    const manualHeaders = await this.manager.saveStore.listSlots(MAX_SAVE_SLOTS);
    const nextEntries: FileRowEntry[] = [];

    if (!this.saving && typeof this.manager.saveStore.listAutoSlots === 'function') {
      const autoHeaders = await this.manager.saveStore.listAutoSlots();
      if (autoHeaders.latest) {
        nextEntries.push({ kind: 'auto', autoKind: 'latest', header: autoHeaders.latest });
      }
      if (autoHeaders.checkpoint) {
        nextEntries.push({ kind: 'auto', autoKind: 'checkpoint', header: autoHeaders.checkpoint });
      }
    }

    for (let s = 1; s <= MAX_SAVE_SLOTS; s++) {
      nextEntries.push({ kind: 'manual', slot: s, header: manualHeaders[s - 1] ?? null });
    }

    this.entries = nextEntries;
    const rowH = this.rowHeight;
    this.slotListWindow.itemMax = this.entries.length;
    if (this.slotListWindow.index >= this.entries.length) {
      this.slotListWindow.index = Math.max(0, this.entries.length - 1);
    }

    this.slotListWindow.createContents(
      this.slotListWindow.width - 32,
      Math.max(this.slotListWindow.height - 32, this.entries.length * rowH),
    );
    this.slotListWindow.contents.clear();
    const rt = this.manager.runtime;
    const isJa = rt.i18n?.locale === 'ja';
    const fileWord = rt.tTerm('vocab.file', 'ファイル');

    for (let i = 0; i < this.entries.length; i++) {
      const y = i * rowH;
      const entry = this.entries[i]!;
      const header = entry.header;

      if (entry.kind === 'auto') {
        this.slotListWindow.contents.font.color = this.slotListWindow.systemColor();
        this.slotListWindow.contents.drawText(
          4,
          y + 2,
          280,
          WLH,
          this.formatAutoLabel(entry.autoKind, isJa),
        );
        if (entry.header.mapName) {
          this.slotListWindow.contents.font.color = this.slotListWindow.normalColor();
          this.slotListWindow.contents.drawText(
            284,
            y + 2,
            this.slotListWindow.contents.width - 292,
            WLH,
            entry.header.mapName,
            2,
          );
        }
      } else {
        // [B19] Match `055_Window_SaveFile.rb`: slot title + walking sprites + playtime ONLY!
        this.slotListWindow.contents.font.color = this.slotListWindow.normalColor();
        this.slotListWindow.contents.drawText(4, y + 2, 160, WLH, `${fileWord} ${entry.slot}`);
      }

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
    this.slotListWindow.updateCursor();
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
      const entry = this.entries[this.slotListWindow.index];
      if (!entry) return;
      if (this.saving) {
        if (entry.kind === 'manual') {
          void this.doSave(entry.slot);
        }
      } else {
        void this.doLoadEntry(entry);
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

  private async doLoadEntry(entry: FileRowEntry): Promise<void> {
    let rec: SaveSlotRecord | null = null;
    try {
      if (entry.kind === 'auto') {
        rec = await this.manager.saveStore.loadAutoSlot(entry.autoKind);
      } else {
        rec = await this.manager.saveStore.loadSlot(entry.slot);
      }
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
      const rt = this.manager.runtime;
      if (entry.kind === 'manual') {
        rt.setLastFileIndex?.(entry.slot - 1);
      }
      this.manager.sound.playLoad();
      this.manager.audio.fadeoutBgm(400);
      await rt.restoreFromSave(rec.payload);
      if (entry.kind === 'manual') {
        rt.setLastFileIndex?.(entry.slot - 1);
      }
      this.manager.autoSave?.resetSessionState(
        rt.isSaveDisabled() ? null : rt.buildSaveSnapshot(0),
      );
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

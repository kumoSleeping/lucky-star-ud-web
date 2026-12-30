import { AudioEngine } from './audio/audioEngine';
import { GameRuntime } from './game/GameRuntime';
import { createSceneRuntimeAdapter } from './game/sceneAdapter';
import { I18nService } from './i18n/i18nService';
import * as bitmapModule from './render/bitmap';
import { loadGameDatabase } from './rvdata/loader';
import { SceneFile } from './scenes/sceneFile';
import { SceneManager } from './scenes/sceneManager';
import { SceneMap } from './scenes/sceneMap';
import { SceneMenu } from './scenes/sceneMenu';
import { SceneTitle } from './scenes/sceneTitle';
import { initWebShell, readStoredPreferences } from './ui/shell';
import { AssetVFS } from './vfs/assetVfs';
import { SaveStore } from './vfs/saveStore';

async function loadBundledGameFont(): Promise<void> {
  const fnKey = "ensureGameFontLoaded";
  const helper = (bitmapModule as Record<string, unknown>)[fnKey] as (() => Promise<void>) | undefined;
  if (typeof helper === 'function') {
    await helper();
    return;
  }
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;
  for (const url of ['./game/Fonts/umeplus-gothic.ttf', '/__game/Fonts/umeplus-gothic.ttf']) {
    try {
      const face = new FontFace('UmePlus Gothic', `url(${url})`);
      const loaded = await face.load();
      document.fonts.add(loaded);
      return;
    } catch {
      // Try next candidate or gracefully fall back to system CJK Gothic font
    }
  }
}

async function boot(): Promise<void> {
  const prefs = readStoredPreferences();
  const i18n = new I18nService({
    baseUrl: './l10n',
    initialLocale: prefs.locale,
    initialAnnotationMode: prefs.annotationMode,
  });

  const saveStore = new SaveStore();
  let sceneManager: SceneManager | null = null;

  const vfs = new AssetVFS({
    gameBaseUrls: ['./game', '/__game'],
    l10nAssetBaseUrls: ['./l10n/assets', '/__l10n/assets'],
    locale: prefs.locale,
  });

  const shell = initWebShell(i18n, {
    onLocaleChange(nextLocale) {
      sceneManager?.setLocale(nextLocale);
    },
    onKeymapPresetChange(nextPreset) {
      sceneManager?.input.setKeymapPreset(nextPreset);
    },
    onAutoSaveEnabledChange(enabled) {
      sceneManager?.autoSave.setEnabled(enabled);
    },
    onFlushAutoSave() {
      sceneManager?.autoSave.flushSync();
    },
    onClearInputs() {
      sceneManager?.input.clearAll();
    },
    async onGetSaveHeaders() {
      return saveStore.listSlots();
    },
    async onGetAutoSaveHeaders() {
      sceneManager?.autoSave.flushSync();
      return saveStore.listAutoSlots();
    },
    async onLoadAutoSave(kind) {
      if (!sceneManager) {
        return { loaded: false, reason: '游戏尚在加载中，请稍候。' };
      }
      sceneManager.autoSave.flushSync();
      const rec = await saveStore.loadAutoSlot(kind);
      if (!rec) {
        return {
          loaded: false,
          reason:
            kind === 'latest'
              ? '当前尚无自动存档记录；请先进入可行动地图触发自动存档。'
              : '当前尚无切图或战前备份节点；在地图行动或切换场景后将自动生成。',
        };
      }
      sceneManager.sound.playLoad();
      sceneManager.audio.fadeoutBgm(400);
      await sceneManager.runtime.restoreFromSave(rec.payload);
      sceneManager.autoSave.resetSessionState(
        sceneManager.runtime.isSaveDisabled() ? null : sceneManager.runtime.buildSaveSnapshot(0),
      );
      await sceneManager.goto(new SceneMap(), 20);
      return { loaded: true };
    },
    async onOpenInGameSave() {
      if (!sceneManager) {
        return { opened: false, reason: '游戏尚在加载中，请稍候。' };
      }
      const cur = sceneManager.getCurrentScene();
      const rt = sceneManager.runtime;
      if (cur instanceof SceneFile) {
        return { opened: true };
      }
      if (cur instanceof SceneMenu) {
        if (rt.isSaveDisabled()) {
          return { opened: false, reason: '当前区域被剧情设为禁止存档，请前往可存档区域。' };
        }
        await sceneManager.call(new SceneFile(true, false, false), 10);
        return { opened: true };
      }
      if (cur instanceof SceneMap && cur.isIdleOnField()) {
        if (rt.isSaveDisabled()) {
          return { opened: false, reason: '当前区域被剧情设为禁止存档，请前往可存档区域。' };
        }
        await sceneManager.call(new SceneFile(true, false, false), 10);
        return { opened: true };
      }
      if (cur instanceof SceneTitle) {
        if (await saveStore.hasAnySave()) {
          await sceneManager.call(new SceneFile(false, true, false), 15);
          return { opened: true };
        }
        return { opened: false, reason: '当前标题画面尚无已保存存档；请先开始新游戏并在地图上存档。' };
      }
      return {
        opened: false,
        reason: '当前正处于战斗或剧情演出中，无法立即存档；请待回到可自由行动的地图后再打开存档。',
      };
    },
    async onExportSaves() {
      await saveStore.triggerAllSavesDownload();
    },
    // [C8] Validate JSON, confirm before overwriting existing saves, and surface errors visibly!
    async onImportSaves(file) {
      let text = '';
      try {
        text = await file.text();
        // Pre-validate JSON structure before asking user to overwrite existing saves
        const parsed = JSON.parse(text) as {
          format?: string;
          slots?: unknown;
          autoSlots?: unknown;
          header?: unknown;
          payload?: unknown;
        };
        const looksValid =
          Boolean(
            parsed &&
              parsed.format === 'lsud-web-save-bundle' &&
              ((parsed.slots && typeof parsed.slots === 'object') ||
                (parsed.autoSlots && typeof parsed.autoSlots === 'object')),
          ) || Boolean(parsed && parsed.header && parsed.payload !== undefined);
        if (!looksValid) {
          throw new Error('文件不是有效的 LSUD 存档备份 JSON 格式');
        }
      } catch (err) {
        const msg = `存档导入失败（格式无效）: ${err instanceof Error ? err.message : String(err)}`;
        shell.setStatus(msg);
        window.alert(msg);
        return;
      }

      if (await saveStore.hasAnySave()) {
        const ok = window.confirm('当前已有本地存档，导入备份将覆盖对应槽位，确定继续吗？');
        if (!ok) {
          shell.setStatus('已取消存档导入');
          return;
        }
      }

      try {
        const importedCount = await saveStore.importAllSlotsJson(text);
        sceneManager?.notifySavesChanged();
        shell.setStatus(`已恢复 ${importedCount} 个存档槽位`);
      } catch (err) {
        const msg = `存档导入失败: ${err instanceof Error ? err.message : String(err)}`;
        shell.setStatus(msg);
        window.alert(msg);
      }
    },
    onSoftReset() {
      void sceneManager?.softReset();
    },
    onVirtualKey(key, pressed) {
      sceneManager?.input.setVirtualKey(key, pressed);
    },
    onOverlayPauseChange(paused) {
      sceneManager?.setOverlayPaused(paused);
    },
  });

  // Request durable storage (`navigator.storage.persist()`) so browsers resist auto-eviction
  void saveStore.requestPersistentStorage().then((res) => {
    if (!res.supported) {
      shell.setPersistStatus('当前浏览器不支持长期保留申请；无痕窗口关闭后会清空存档，请定期导出备份文件。');
    } else if (res.persisted) {
      shell.setPersistStatus('长期保留状态：浏览器已批准（无痕窗口关闭时仍会清空，跨设备游玩请导出备份文件）。');
    } else {
      shell.setPersistStatus('长期保留状态：使用浏览器默认规则（无痕窗口关闭即清空；Safari 等连续 7 天未打开也可能清理，请定期导出备份文件）。');
    }
  });

  shell.setStatus('正在加载字体、多语言考据库与游戏数据...');
  const [probed] = await Promise.all([vfs.autoProbe(), i18n.init(), loadBundledGameFont()]);
  if (!probed) {
    shell.setStatus('未检测到 ./game 资源目录，请先运行 npm run build:bundle 生成完整静态包');
    return;
  }

  // Slice the player's own runtime `Graphics/System/Window.png` directly into the Web Shell (#184, #186, #1385)
  void vfs.system('Window').then((winBmp) => {
    shell.setWindowSkin(winBmp);
  });

  const db = await loadGameDatabase(async (dataFileName) => {
    const bytes = await vfs.readBinary(`Data/${dataFileName}`);
    if (!bytes) {
      throw new Error(`Failed to load Data/${dataFileName}`);
    }
    return bytes;
  });

  const canvas = document.getElementById('rgss-canvas') as HTMLCanvasElement;
  const audio = new AudioEngine(vfs);

  let currentRuntime: GameRuntime | null = null;
  let audioCallbacks: ReturnType<SceneManager['createGameAudioCallbacks']> | undefined;

  const recreateRuntime = (): GameRuntime => {
    currentRuntime = new GameRuntime(db, {
      i18n,
      audio: audioCallbacks,
    });
    if (sceneManager) {
      currentRuntime.isButtonPressed = (code) => sceneManager!.input.pressRgssCode(code);
    }
    return currentRuntime;
  };

  const getRuntime = (): GameRuntime => {
    if (!currentRuntime) return recreateRuntime();
    return currentRuntime;
  };

  const runtimeAdapter = createSceneRuntimeAdapter(getRuntime, recreateRuntime, i18n);

  sceneManager = new SceneManager({
    canvas,
    vfs,
    audio,
    saveStore,
    runtime: runtimeAdapter,
    createTitleScene: () => new SceneTitle(),
    onStatusText: (txt) => shell.setStatus(txt),
    onAutoSaved: (ev) => shell.notifyAutoSaved(ev),
  });
  sceneManager.input.setKeymapPreset(prefs.keymapPreset);
  sceneManager.autoSave.setEnabled(prefs.autoSaveEnabled);

  // Sync initial overlay pause state (e.g. when first-visit disclaimer modal is open at boot!)
  sceneManager.setOverlayPaused(Boolean(document.querySelector('dialog[open]')));
  audioCallbacks = sceneManager.createGameAudioCallbacks();
  recreateRuntime();

  await sceneManager.goto(new SceneTitle(), 0);
  sceneManager.startLoop();
  canvas.focus();

  const stats = i18n.getStats();
  shell.setStatus(`运行中 · 60 FPS · 已载入 ${stats.annotationCount} 条考据批注`);
}

boot().catch((err) => {
  console.error('[lsud-web] Boot failure:', err);
  const statusEl = document.getElementById('runtime-status');
  if (statusEl) {
    statusEl.textContent = `启动异常: ${err instanceof Error ? err.message : String(err)}`;
  }
});

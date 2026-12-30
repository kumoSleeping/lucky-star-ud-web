import type { I18nService } from '../i18n/i18nService';
import type { AnnotationCategory, AnnotationEntry, AnnotationMode, LocaleCode } from '../i18n/types';
import type { Bitmap } from '../render/bitmap';
import { type KeymapPreset, resolveRgssButtonForKey } from '../scenes/input';
import {
  type AutoSaveEvent,
  readStoredAutoSaveEnabled,
  writeStoredAutoSaveEnabled,
} from '../vfs/autoSave';
import type { AutoSaveHeaders, AutoSaveKind, SaveSlotHeader } from '../vfs/saveStore';
import { TouchPadController, type TouchDirMode } from './touchPad';
import { applyUpdateReload, type BuildMetaPayload, startUpdateChecker } from './updateChecker';
import { VxUiSkinManager } from './vxSkin';

export interface ShellCallbacks {
  onLocaleChange(locale: LocaleCode): void;
  onKeymapPresetChange?(preset: KeymapPreset): void;
  onAutoSaveEnabledChange?(enabled: boolean): void;
  onFlushAutoSave?(): void;
  onClearInputs?(): void;
  onGetSaveHeaders?(): Promise<(SaveSlotHeader | null)[]>;
  onGetAutoSaveHeaders?(): Promise<AutoSaveHeaders>;
  onLoadAutoSave?(kind: AutoSaveKind): Promise<{ loaded: boolean; reason?: string }>;
  onOpenInGameSave?(): Promise<{ opened: boolean; reason?: string }>;
  onExportSaves(): Promise<void>;
  onImportSaves(file: File): Promise<void>;
  onSoftReset(): void;
  onVirtualKey(key: string, pressed: boolean): void;
  onOverlayPauseChange?(paused: boolean): void;
}

const PREF_LOCALE_KEY = 'lsud_pref_locale';
const PREF_ANN_MODE_KEY = 'lsud_pref_ann_mode';
const PREF_KEYMAP_KEY = 'lsud_pref_keymap';
const PREF_TOUCH_DIR_KEY = 'lsud_pref_touch_dir';
const PREF_DISCLAIMER_ACK_KEY = 'lsud_disclaimer_ack_v1';

// Single canonical category name table used identically across desktop sidebar, compact rail, entry tags, and note detail header
const ORDERED_CATEGORIES: ReadonlyArray<{ key: 'all' | AnnotationCategory; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'anime_game_parody', label: '跨界动漫与游戏' },
  { key: 'meme_2ch', label: '2ch 揭示板梗' },
  { key: 'niconico', label: 'Niconico 动画' },
  { key: 'cameo', label: '客串角色' },
  { key: 'lucky_star', label: '幸运星本篇' },
  { key: 'gundam_seed', label: '高达 SEED' },
  { key: 'net_slang_2008', label: '2008 网络流行语' },
  { key: 'mechanics_note', label: '系统与机制注记' },
  { key: 'language_pun', label: '双关与谐音' },
  { key: 'original_typo', label: '原作笔误考证' },
];

const CATEGORY_LABELS: Record<string, string> = Object.fromEntries(
  ORDERED_CATEGORIES.map((c) => [c.key, c.label]),
);

const ANN_MODE_CYCLE: readonly AnnotationMode[] = ['all', 'first_seen', 'off'];
const ANN_MODE_LABELS: Record<AnnotationMode, string> = {
  all: '全批注',
  first_seen: '仅首见',
  off: '关批注',
};

const KEYMAP_LABELS: Record<KeymapPreset, string> = {
  classic: '原版 VX（方向键 + Z/Enter）',
  modern: '现代 WASD（WASD + F 确定 + Q/E）',
};

const TOUCH_DIR_LABELS: Record<TouchDirMode, string> = {
  joystick: '4 向摇杆',
  dpad: '滑动十字键',
};

export function readStoredPreferences(): {
  locale: LocaleCode;
  annotationMode: AnnotationMode;
  keymapPreset: KeymapPreset;
  touchDirMode: TouchDirMode;
  autoSaveEnabled: boolean;
} {
  let locale: LocaleCode = 'zh-CN';
  let annotationMode: AnnotationMode = 'all';
  let keymapPreset: KeymapPreset = 'classic';
  let touchDirMode: TouchDirMode = 'joystick';
  const autoSaveEnabled = readStoredAutoSaveEnabled();
  try {
    const l = localStorage.getItem(PREF_LOCALE_KEY);
    if (l === 'ja' || l === 'zh-CN') locale = l;
    const m = localStorage.getItem(PREF_ANN_MODE_KEY);
    if (m === 'off' || m === 'first_seen' || m === 'all') annotationMode = m;
    const km = localStorage.getItem(PREF_KEYMAP_KEY);
    if (km === 'classic' || km === 'modern') keymapPreset = km;
    const td = localStorage.getItem(PREF_TOUCH_DIR_KEY);
    if (td === 'joystick' || td === 'dpad') touchDirMode = td;
  } catch {
    // Ignore storage errors
  }
  return { locale, annotationMode, keymapPreset, touchDirMode, autoSaveEnabled };
}

export function initWebShell(i18n: I18nService, callbacks: ShellCallbacks) {
  const skin = new VxUiSkinManager();
  const initialPrefs = readStoredPreferences();
  let currentKeymapPreset: KeymapPreset = initialPrefs.keymapPreset;
  let currentAutoSaveEnabled: boolean = initialPrefs.autoSaveEnabled;

  const statusEl = document.getElementById('runtime-status')!;
  const autosavePillEl = document.getElementById('autosave-pill')!;
  const activeAnnBar = document.getElementById('active-annotation-bar')!;
  const stripListEl = document.getElementById('annotation-strip-list')!;
  const moreTagEl = document.getElementById('annotation-more-tag')!;
  const noteOpenBtn = document.getElementById('note-open-btn') as HTMLButtonElement;
  const noteOpenLabel = document.getElementById('note-open-label')!;
  const desktopNoteBtn = document.getElementById('desktop-note-btn') as HTMLButtonElement;
  const persistStatusEl = document.getElementById('storage-persist-status')!;
  const saveSlotsSummaryEl = document.getElementById('save-slots-summary')!;
  const loadAutoLatestBtn = document.getElementById('load-auto-latest-btn') as HTMLButtonElement;
  const loadAutoCheckpointBtn = document.getElementById('load-auto-checkpoint-btn') as HTMLButtonElement;
  const openInGameSaveBtn = document.getElementById('open-ingame-save-btn') as HTMLButtonElement;
  const checkUpdateBtn = document.getElementById('check-update-btn') as HTMLButtonElement;
  const checkUpdateLabel = document.getElementById('check-update-label')!;
  const updateBannerEl = document.getElementById('update-banner')!;
  const updateBannerTextEl = document.getElementById('update-banner-text')!;
  const updateApplyBtn = document.getElementById('update-apply-btn') as HTMLButtonElement;
  const updateDismissBtn = document.getElementById('update-dismiss-btn') as HTMLButtonElement;
  const updateLiveRegionEl = document.getElementById('update-live-region')!;
  const keymapSettingHintEl = document.getElementById('keymap-setting-hint')!;
  const keymapActiveDescEl = document.getElementById('keymap-active-desc')!;

  const noteDialog = document.getElementById('note-dialog') as HTMLDialogElement;
  const codexDialog = document.getElementById('codex-drawer') as HTMLDialogElement;
  const mountDialog = document.getElementById('mount-dialog') as HTMLDialogElement;
  const disclaimerDialog = document.getElementById('disclaimer-dialog') as HTMLDialogElement;
  const disclaimerScrollEl = disclaimerDialog.querySelector<HTMLElement>('.disclaimer-scroll')!;

  const allModalDialogs = [noteDialog, codexDialog, mountDialog, disclaimerDialog];

  // Active uninterrupted first-seen IDs for the current on-screen scene/dialogue
  const activeFirstSeenIds = new Set<string>();
  let displayedAnnotations: AnnotationEntry[] = [];

  // Detect touch capability by input hardware rather than viewport width
  const syncInputCapability = (forceTouch = false): void => {
    const hasTouch =
      forceTouch ||
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse), (any-pointer: coarse)').matches) ||
      (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);
    document.documentElement.dataset.input = hasTouch ? 'touch' : 'keyboard';
  };
  syncInputCapability();
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(pointer: coarse), (any-pointer: coarse)');
    mq.addEventListener?.('change', () => {
      syncInputCapability();
      refreshActiveBar();
    });
  }
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (e.pointerType === 'touch') {
        syncInputCapability(true);
        refreshActiveBar();
      }
    },
    { passive: true },
  );

  // Decorate static VX windows and buttons with authentic runtime Window.png 9-slice skin
  const decorateStaticTree = (root: ParentNode = document): void => {
    for (const winEl of root.querySelectorAll<HTMLElement>('.vx-win')) {
      skin.decorate(winEl, { backOpacity: winEl.classList.contains('annotation-strip') ? 226 : 244 });
    }
    for (const btnEl of root.querySelectorAll<HTMLElement>('.vx-btn')) {
      skin.decorate(btnEl, { backOpacity: 230, cursorInset: 3 });
    }
  };
  decorateStaticTree();

  // Initialize Touch 4-Way Joystick + Upgraded Sliding D-Pad + Multi-Touch Action Buttons
  const joystickRoot = document.getElementById('touch-joystick')!;
  const dpadRoot = document.getElementById('touch-dpad')!;
  const nonDpadActionButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('button[data-key]'),
  ).filter((b) => !dpadRoot.contains(b));

  const touchPad = new TouchPadController({
    joystickRoot,
    dpadRoot,
    actionButtons: nonDpadActionButtons,
    skin,
    onVirtualKey: (key, pressed) => callbacks.onVirtualKey(key, pressed),
    initialMode: initialPrefs.touchDirMode,
  });

  window.addEventListener('blur', () => {
    touchPad.releaseAll();
  });

  const refocusCanvas = (): void => {
    const c = document.getElementById('rgss-canvas') as HTMLElement | null;
    c?.focus({ preventScroll: true });
  };

  let pendingUpdateMeta: BuildMetaPayload | null = null;
  let dismissedUpdateBuildId = '';

  const syncUpdateBannerVisibility = (): void => {
    const anyModalOpen = allModalDialogs.some((d) => d.open);
    const shouldShowBanner =
      pendingUpdateMeta !== null &&
      pendingUpdateMeta.buildId !== dismissedUpdateBuildId &&
      !anyModalOpen;
    const wasHidden = updateBannerEl.hidden;
    updateBannerEl.hidden = !shouldShowBanner;
    if (pendingUpdateMeta) {
      checkUpdateLabel.textContent = '发现新版本更新包 · 点击立即刷新应用（存档保留）';
      skin.setCursorActive(checkUpdateBtn, true);
    } else {
      checkUpdateLabel.textContent = '检查新版本更新包';
      skin.setCursorActive(checkUpdateBtn, false);
    }
    if (shouldShowBanner && wasHidden) {
      updateLiveRegionEl.textContent = `${updateBannerTextEl.textContent ?? ''} 可执行更新操作`;
      requestAnimationFrame(() => skin.repaintAll());
    }
  };

  let autosavePillTimer: ReturnType<typeof setTimeout> | null = null;
  let autosaveHideTimer: ReturnType<typeof setTimeout> | null = null;

  const hideAutosavePillImmediate = (): void => {
    if (autosavePillTimer) {
      clearTimeout(autosavePillTimer);
      autosavePillTimer = null;
    }
    if (autosaveHideTimer) {
      clearTimeout(autosaveHideTimer);
      autosaveHideTimer = null;
    }
    autosavePillEl.classList.remove('is-visible');
    autosavePillEl.hidden = true;
  };

  const flashAutosavePill = (ev: AutoSaveEvent): void => {
    if (mountDialog.open) {
      void refreshSaveSlotsSummary();
    }
    // Suppress background overlay pill while any modal dialog is open (`persistent-toast-notifications`)
    if (allModalDialogs.some((d) => d.open)) {
      hideAutosavePillImmediate();
      return;
    }
    if (autosavePillTimer) clearTimeout(autosavePillTimer);
    if (autosaveHideTimer) clearTimeout(autosaveHideTimer);
    const isJa = i18n.locale === 'ja';
    autosavePillEl.textContent = isJa
      ? 'オートセーブ'
      : ev.reason === 'transfer' || ev.reason === 'pre_battle'
        ? '已存安全节点'
        : '已自动存档';
    autosavePillEl.hidden = false;
    requestAnimationFrame(() => {
      autosavePillEl.classList.add('is-visible');
    });
    autosavePillTimer = setTimeout(() => {
      autosavePillEl.classList.remove('is-visible');
      autosaveHideTimer = setTimeout(() => {
        autosavePillEl.hidden = true;
      }, 180);
    }, 900);
  };

  // Pause game frames, countdown timer & release touch inputs whenever ANY modal overlay is open
  const syncOverlayPauseState = (): void => {
    const anyOpen = allModalDialogs.some((d) => d.open);
    if (anyOpen) {
      touchPad.releaseAll();
      hideAutosavePillImmediate();
      callbacks.onFlushAutoSave?.();
    }
    callbacks.onOverlayPauseChange?.(anyOpen);
    syncUpdateBannerVisibility();
    if (!anyOpen) {
      setTimeout(refocusCanvas, 0);
    }
  };

  let statusHideTimer: ReturnType<typeof setTimeout> | null = null;
  const showStatusToast = (text: string, autoHideMs = 1800): void => {
    if (statusHideTimer) {
      clearTimeout(statusHideTimer);
      statusHideTimer = null;
    }
    if (!text || text.startsWith('运行中') || text.startsWith('Soft reset')) {
      statusEl.textContent = text;
      statusEl.hidden = true;
      return;
    }
    statusEl.textContent = text;
    statusEl.hidden = false;
    if (autoHideMs > 0 && !/异常|失败|未检测到/.test(text)) {
      statusHideTimer = setTimeout(() => {
        statusEl.hidden = true;
      }, autoHideMs);
    }
  };

  // Preferences & Mode Toggles
  const applyLocale = (next: LocaleCode): void => {
    try {
      localStorage.setItem(PREF_LOCALE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    i18n.setLocale(next);
    callbacks.onLocaleChange(next);
    syncPreferenceLabels();
  };

  const toggleLocale = (): void => {
    applyLocale(i18n.locale === 'zh-CN' ? 'ja' : 'zh-CN');
  };

  const applyAnnotationMode = (next: AnnotationMode): void => {
    try {
      localStorage.setItem(PREF_ANN_MODE_KEY, next);
    } catch {
      // Ignore storage errors
    }
    i18n.setAnnotationMode(next);
    syncPreferenceLabels();
  };

  const cycleAnnotationMode = (): void => {
    const idx = ANN_MODE_CYCLE.indexOf(i18n.annotationMode);
    const next = ANN_MODE_CYCLE[(idx + 1) % ANN_MODE_CYCLE.length]!;
    applyAnnotationMode(next);
  };

  const applyKeymapPreset = (next: KeymapPreset): void => {
    currentKeymapPreset = next;
    try {
      localStorage.setItem(PREF_KEYMAP_KEY, next);
    } catch {
      // Ignore storage errors
    }
    touchPad.releaseAll();
    callbacks.onClearInputs?.();
    callbacks.onKeymapPresetChange?.(next);
    syncPreferenceLabels();
  };

  const toggleKeymapPreset = (): void => {
    const next: KeymapPreset = currentKeymapPreset === 'classic' ? 'modern' : 'classic';
    applyKeymapPreset(next);
  };

  const applyTouchDirMode = (next: TouchDirMode): void => {
    try {
      localStorage.setItem(PREF_TOUCH_DIR_KEY, next);
    } catch {
      // Ignore storage errors
    }
    touchPad.setMode(next);
    callbacks.onClearInputs?.();
    syncPreferenceLabels();
  };

  const toggleTouchDirMode = (): void => {
    const next: TouchDirMode = touchPad.getMode() === 'joystick' ? 'dpad' : 'joystick';
    applyTouchDirMode(next);
  };

  const applyAutoSaveEnabled = (next: boolean): void => {
    currentAutoSaveEnabled = next;
    writeStoredAutoSaveEnabled(next);
    callbacks.onAutoSaveEnabledChange?.(next);
    syncPreferenceLabels();
  };

  const toggleAutoSaveEnabled = (): void => {
    applyAutoSaveEnabled(!currentAutoSaveEnabled);
  };

  const syncPreferenceLabels = (): void => {
    const isZh = i18n.locale === 'zh-CN';
    const isDesktopKeyboard = document.documentElement.dataset.input === 'keyboard';
    const isModern = currentKeymapPreset === 'modern';
    const touchMode = touchPad.getMode();
    const annTotal = i18n.getStats().annotationCount;

    for (const el of document.querySelectorAll<HTMLElement>('.js-locale-short')) {
      el.textContent = isZh ? '简/日' : '日/简';
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-locale-full')) {
      el.textContent = isZh ? '简体中文' : '日本語';
    }
    const modeLabel = ANN_MODE_LABELS[i18n.annotationMode];
    for (const el of document.querySelectorAll<HTMLElement>('.js-ann-mode-label')) {
      el.textContent = modeLabel;
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-keymap-label')) {
      el.textContent = KEYMAP_LABELS[currentKeymapPreset];
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-touch-dir-label')) {
      el.textContent = TOUCH_DIR_LABELS[touchMode];
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-autosave-label')) {
      el.textContent = currentAutoSaveEnabled ? '开启（每步自动保存）' : '已关闭（仅手动存档）';
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-codex-open-label')) {
      el.textContent = isDesktopKeyboard ? `图鉴 (${annTotal}) [G]` : '图鉴';
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-sys-open-label')) {
      el.textContent = isDesktopKeyboard ? '设置/存档 [F9]' : '系统';
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-shoulder-r')) {
      el.textContent = isModern ? 'R/E' : 'R/W';
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-act-confirm')) {
      el.textContent = isModern ? '确定 (F/Z)' : '确定 (Z)';
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-scroll-hint')) {
      el.textContent = isModern ? 'W/S 或 ↑↓ 滚动正文' : '↑↓ 滚动正文';
    }
    for (const el of document.querySelectorAll<HTMLElement>('.js-codex-keybar-text')) {
      el.textContent = isModern
        ? 'WASD/↑↓ 选条 · Tab 切分类 · / 检索 · F/Z/Enter 详情 · M 注记模式 · L 简/日 · X/Esc 返回'
        : '↑↓ 选条 · Tab 切分类 · / 检索 · Z/Enter 详情 · M 注记模式 · L 简/日 · X/Esc 返回';
    }

    if (isModern) {
      keymapSettingHintEl.textContent =
        '当前为现代 WASD 键位：WASD 与方向键均可移动，F / Z / Enter / Space 确定，X / Esc / 0 取消与换人，Q 左翻页，E / PageDown 右翻页与会战小地图（替代教程中的【W】）。';
      keymapActiveDescEl.innerHTML =
        '<strong>当前游戏操作（现代 WASD）</strong>：<strong>WASD</strong> / 方向键移动 · <strong>F / Z / Enter / Space</strong> 确定 · <strong>X / Esc / 0</strong> 取消、菜单与会战换人 · <strong>Shift</strong> 加速跑 · <strong>Q</strong> 左翻页/司回血 · <strong>E / PageDown</strong> 右翻页与会战小地图（替代教程中的【W】）。';
    } else {
      keymapSettingHintEl.textContent =
        '当前为原版 VX 键位：方向键移动，Z / Enter / Space 确定，X / Esc / 0 取消与换人，Q / W（或 E / PageUp / PageDown）左右翻页与会战小地图。';
      keymapActiveDescEl.innerHTML =
        '<strong>当前游戏操作（原版 VX）</strong>：方向键移动 · <strong>Z / Enter / Space</strong> 确定 · <strong>X / Esc / 0</strong> 取消、菜单与会战换人 · <strong>Shift</strong> 加速跑 · <strong>Q / W（E / PageUp / PageDown）</strong> 左右翻页与会战小地图。';
    }
  };

  // ---------------------------------------------------------------------------
  // Note Detail VX Window ([N])
  // ---------------------------------------------------------------------------
  const noteKindLabel = document.getElementById('note-kind-label')!;
  const noteMultiNav = document.getElementById('note-multi-nav')!;
  const noteMultiIndex = document.getElementById('note-multi-index')!;
  const notePrevBtn = document.getElementById('note-prev-btn')!;
  const noteNextBtn = document.getElementById('note-next-btn')!;
  const noteEraCat = document.getElementById('note-era-cat')!;
  const noteScrollBody = document.getElementById('note-scroll-body')!;
  const noteHeading = document.getElementById('note-dialog-heading')!;
  const noteTermJp = document.getElementById('note-term-jp')!;
  const noteOrigin = document.getElementById('note-origin')!;
  const noteDetailText = document.getElementById('note-detail-text')!;
  const noteExtraBlock = document.getElementById('note-extra-block')!;
  const noteCloseBtn = document.getElementById('note-close-btn') as HTMLButtonElement;
  const noteToCodexBtn = document.getElementById('note-to-codex-btn') as HTMLButtonElement;
  const noteLocaleBtn = document.getElementById('note-locale-btn') as HTMLButtonElement;

  let noteListContext: AnnotationEntry[] = [];
  let noteListIndex = 0;
  let returnToCodexOnNoteClose = false;
  const manualUnlockedSpoilers = new Set<string>();

  const isEntryUnlocked = (entry: AnnotationEntry): boolean =>
    i18n.isSpoilerUnlocked(entry) || manualUnlockedSpoilers.has(entry.id);

  function renderNoteDetail(): void {
    const entry = noteListContext[noteListIndex];
    if (!entry) return;
    i18n.markAnnotationSeen(entry.id);

    const unlocked = isEntryUnlocked(entry);
    noteKindLabel.textContent = entry.spoiler && unlocked ? '考据注记（剧透已展开）' : '考据注记';
    const catName = CATEGORY_LABELS[entry.category] ?? entry.category;
    noteEraCat.textContent = [entry.era_year, catName].filter(Boolean).join(' · ');

    if (noteListContext.length > 1) {
      noteMultiNav.hidden = false;
      noteMultiIndex.textContent = `${noteListIndex + 1} / ${noteListContext.length}`;
    } else {
      noteMultiNav.hidden = true;
    }

    noteHeading.textContent = entry.term_zh;
    noteTermJp.textContent =
      entry.term_jp && entry.term_jp !== entry.term_zh ? entry.term_jp : '';
    noteTermJp.hidden = !noteTermJp.textContent;

    noteOrigin.textContent = entry.origin_work ? `出处作品：${entry.origin_work}` : '';
    noteOrigin.hidden = !noteOrigin.textContent;

    noteDetailText.textContent = entry.detail;
    noteExtraBlock.replaceChildren();

    if (entry.translation_note) {
      const rule = document.createElement('hr');
      rule.className = 'vx-rule';
      const tn = document.createElement('p');
      tn.className = 'note-tnote';
      tn.textContent = `【译注】${entry.translation_note}`;
      noteExtraBlock.append(rule, tn);
    }

    const validSources = (entry.sources ?? []).filter((s) => Boolean(s.url));
    if (validSources.length > 0) {
      const rule = document.createElement('hr');
      rule.className = 'vx-rule';
      const label = document.createElement('p');
      label.className = 'vx-sys-text note-src-heading';
      label.textContent = '【参考出处】';
      const ul = document.createElement('ul');
      ul.className = 'codex-sources';
      for (const s of validSources) {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = s.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = `▸ ${s.title || s.url}`;
        li.appendChild(a);
        ul.appendChild(li);
      }
      noteExtraBlock.append(rule, label, ul);
    }

    noteScrollBody.scrollTop = 0;
    skin.setCursorActive(noteCloseBtn, true);
    skin.repaintAll();
  }

  function openNoteModal(entries: AnnotationEntry[], startIndex = 0, fromCodex = false): void {
    if (entries.length === 0) return;
    returnToCodexOnNoteClose = fromCodex;
    if (codexDialog.open) codexDialog.close();
    if (mountDialog.open) mountDialog.close();
    if (disclaimerDialog.open) disclaimerDialog.close();

    noteListContext = entries;
    noteListIndex = Math.max(0, Math.min(startIndex, entries.length - 1));
    if (!noteDialog.open) {
      noteDialog.showModal();
    }
    syncOverlayPauseState();
    renderNoteDetail();
    noteCloseBtn.focus({ preventScroll: true });
  }

  notePrevBtn.addEventListener('click', () => {
    if (noteListContext.length > 1) {
      noteListIndex = (noteListIndex - 1 + noteListContext.length) % noteListContext.length;
      renderNoteDetail();
    }
  });
  noteNextBtn.addEventListener('click', () => {
    if (noteListContext.length > 1) {
      noteListIndex = (noteListIndex + 1) % noteListContext.length;
      renderNoteDetail();
    }
  });
  noteCloseBtn.addEventListener('click', () => {
    noteDialog.close();
  });
  noteToCodexBtn.addEventListener('click', () => {
    returnToCodexOnNoteClose = false;
    const currentId = noteListContext[noteListIndex]?.id;
    noteDialog.close();
    openCodexModal(currentId);
  });
  noteLocaleBtn.addEventListener('click', () => {
    toggleLocale();
  });
  noteDialog.addEventListener('close', () => {
    noteDialog.returnValue = '';
    if (returnToCodexOnNoteClose) {
      const currentId = noteListContext[noteListIndex]?.id;
      returnToCodexOnNoteClose = false;
      openCodexModal(currentId);
      return;
    }
    syncOverlayPauseState();
  });

  // ---------------------------------------------------------------------------
  // RPG Maker VX Menu-Style Codex ([G]) — Single unified category name table
  // ---------------------------------------------------------------------------
  const codexCloseBtn = document.getElementById('codex-close') as HTMLButtonElement;
  const codexHelpBrief = document.getElementById('codex-help-brief')!;
  const codexCatList = document.getElementById('codex-cat-list')!;
  const codexCatRail = document.getElementById('codex-cat-rail')!;
  const codexSearch = document.getElementById('codex-search') as HTMLInputElement;
  const codexFilteredCount = document.getElementById('codex-filtered-count')!;
  const codexListEl = document.getElementById('codex-list')!;

  let activeCategory: 'all' | AnnotationCategory = 'all';
  let activeCodexPane: 'entries' | 'categories' = 'entries';
  let selectedCategoryIndex = 0;
  let selectedEntryIndex = 0;
  let filteredEntries: AnnotationEntry[] = [];
  let categoryRowEls: HTMLElement[] = [];
  let categoryRailBtnEls: HTMLButtonElement[] = [];
  let entryRowEls: HTMLElement[] = [];

  function getCategoryCounts(): Map<string, number> {
    const counts = new Map<string, number>();
    const all = i18n.getAllAnnotations();
    counts.set('all', all.length);
    for (const e of all) {
      counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
    }
    return counts;
  }

  function selectCodexCategory(catKey: 'all' | AnnotationCategory, idx: number): void {
    activeCategory = catKey;
    selectedCategoryIndex = idx;
    selectedEntryIndex = 0;
    activeCodexPane = 'entries';
    renderCodexCategories();
    renderCodexEntries();
  }

  function renderCodexCategories(): void {
    skin.undecorateDestroyedInside(codexCatList);
    skin.undecorateDestroyedInside(codexCatRail);
    codexCatList.replaceChildren();
    codexCatRail.replaceChildren();
    categoryRowEls = [];
    categoryRailBtnEls = [];
    const counts = getCategoryCounts();

    ORDERED_CATEGORIES.forEach((cat, idx) => {
      const cnt = counts.get(cat.key) ?? 0;
      const isSel = cat.key === activeCategory;
      if (isSel) selectedCategoryIndex = idx;

      // Desktop left sidebar row (hidden on compact container)
      const li = document.createElement('li');
      li.className = 'vx-row codex-cat-row';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', isSel ? 'true' : 'false');
      li.tabIndex = isSel ? 0 : -1;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'cat-name';
      nameSpan.textContent = cat.label;

      const cntSpan = document.createElement('span');
      cntSpan.className = 'vx-muted-text tabular';
      cntSpan.textContent = String(cnt);

      li.append(nameSpan, cntSpan);
      skin.decorate(li, {
        backOpacity: 0,
        drawFrame: false,
        showCursor: isSel,
        cursorInset: 0,
      });
      li.addEventListener('click', () => selectCodexCategory(cat.key, idx));
      codexCatList.appendChild(li);
      categoryRowEls.push(li);

      // Compact/mobile category button rail (hidden on wide desktop container — never shown simultaneously with sidebar!)
      const tabBtn = document.createElement('button');
      tabBtn.type = 'button';
      tabBtn.className = 'vx-btn codex-rail-tab';
      tabBtn.setAttribute('role', 'tab');
      tabBtn.setAttribute('aria-selected', isSel ? 'true' : 'false');
      tabBtn.dataset.cat = cat.key;
      tabBtn.textContent = `${cat.label} (${cnt})`;
      skin.decorate(tabBtn, { backOpacity: 224, showCursor: isSel, cursorInset: 2 });
      tabBtn.addEventListener('click', () => selectCodexCategory(cat.key, idx));
      codexCatRail.appendChild(tabBtn);
      categoryRailBtnEls.push(tabBtn);
    });
  }

  function updateCodexHelpWindow(): void {
    const entry = filteredEntries[selectedEntryIndex];
    if (!entry) {
      codexHelpBrief.textContent = '暂无匹配的考据词条，请按 / 修改检索词或按 Tab 切换其他分类。';
      return;
    }
    if (!isEntryUnlocked(entry)) {
      codexHelpBrief.textContent = '包含后续章节剧透。按确认键或点击可解除遮罩并阅读完整考据。';
    } else {
      codexHelpBrief.textContent = entry.brief;
    }
  }

  function updateCodexRowCursors(): void {
    entryRowEls.forEach((row, idx) => {
      const sel = idx === selectedEntryIndex;
      row.classList.toggle('is-selected', sel);
      row.setAttribute('aria-selected', sel ? 'true' : 'false');
      row.tabIndex = sel ? 0 : -1;
      skin.setCursorActive(row, sel && activeCodexPane === 'entries');
      if (sel) {
        row.scrollIntoView({ block: 'nearest' });
      }
    });
    categoryRowEls.forEach((row, idx) => {
      const sel = idx === selectedCategoryIndex;
      row.classList.toggle('is-selected', sel);
      skin.setCursorActive(row, sel);
      if (sel) {
        row.scrollIntoView({ block: 'nearest' });
      }
    });
    categoryRailBtnEls.forEach((btn, idx) => {
      const sel = idx === selectedCategoryIndex;
      btn.setAttribute('aria-selected', sel ? 'true' : 'false');
      skin.setCursorActive(btn, sel);
      if (sel) {
        btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    });
    updateCodexHelpWindow();
  }

  function activateEntryAt(idx: number): void {
    const entry = filteredEntries[idx];
    if (!entry) return;
    if (!isEntryUnlocked(entry)) {
      manualUnlockedSpoilers.add(entry.id);
      renderCodexEntries();
      return;
    }
    openNoteModal([entry], 0, true);
  }

  function renderCodexEntries(focusAnnotationId?: string): void {
    const q = codexSearch.value.trim().toLowerCase();
    filteredEntries = i18n.getAllAnnotations().filter((e) => {
      if (activeCategory !== 'all' && e.category !== activeCategory) return false;
      if (!q) return true;
      return (
        e.term_zh.toLowerCase().includes(q) ||
        e.term_jp.toLowerCase().includes(q) ||
        e.brief.toLowerCase().includes(q) ||
        e.detail.toLowerCase().includes(q) ||
        (e.origin_work ?? '').toLowerCase().includes(q)
      );
    });

    codexFilteredCount.textContent = `共 ${filteredEntries.length} 条`;
    skin.undecorateDestroyedInside(codexListEl);
    codexListEl.replaceChildren();
    entryRowEls = [];

    if (filteredEntries.length === 0) {
      selectedEntryIndex = 0;
      const empty = document.createElement('p');
      empty.className = 'vx-muted-text codex-empty';
      empty.textContent = '暂无匹配的考据条目。';
      codexListEl.appendChild(empty);
      updateCodexHelpWindow();
      return;
    }

    if (focusAnnotationId) {
      const foundIdx = filteredEntries.findIndex((e) => e.id === focusAnnotationId);
      if (foundIdx >= 0) selectedEntryIndex = foundIdx;
    }
    selectedEntryIndex = Math.max(0, Math.min(selectedEntryIndex, filteredEntries.length - 1));

    filteredEntries.forEach((entry, idx) => {
      const unlocked = isEntryUnlocked(entry);
      const row = document.createElement('div');
      row.className = `vx-row codex-entry-row${unlocked ? '' : ' is-locked'}`;
      row.id = `ann-card-${entry.id}`;
      row.setAttribute('role', 'option');

      const titleSpan = document.createElement('span');
      titleSpan.className = 'entry-row-title';
      if (unlocked) {
        titleSpan.textContent =
          entry.term_jp && entry.term_jp !== entry.term_zh
            ? `${entry.term_zh}（${entry.term_jp}）`
            : entry.term_zh;
      } else {
        titleSpan.textContent = '■ ■ ■ ■ ■ ■（未解锁剧透词条）';
      }

      const rightMeta = document.createElement('span');
      rightMeta.className = 'vx-muted-text entry-row-tag';
      rightMeta.textContent = unlocked
        ? CATEGORY_LABELS[entry.category] ?? entry.category
        : '点击展开剧透';

      row.append(titleSpan, rightMeta);
      skin.decorate(row, {
        backOpacity: 0,
        drawFrame: false,
        showCursor: idx === selectedEntryIndex && activeCodexPane === 'entries',
        cursorInset: 0,
      });

      row.addEventListener('pointerenter', () => {
        if (selectedEntryIndex !== idx) {
          selectedEntryIndex = idx;
          updateCodexRowCursors();
        }
      });
      row.addEventListener('click', () => {
        selectedEntryIndex = idx;
        activeCodexPane = 'entries';
        updateCodexRowCursors();
        activateEntryAt(idx);
      });

      codexListEl.appendChild(row);
      entryRowEls.push(row);
    });

    updateCodexRowCursors();
  }

  function openCodexModal(focusAnnotationId?: string): void {
    if (noteDialog.open) {
      returnToCodexOnNoteClose = false;
      noteDialog.close();
    }
    if (mountDialog.open) mountDialog.close();
    if (disclaimerDialog.open) disclaimerDialog.close();

    if (focusAnnotationId) {
      activeCategory = 'all';
      codexSearch.value = '';
    }
    activeCodexPane = 'entries';
    if (!codexDialog.open) {
      codexDialog.showModal();
    }
    syncOverlayPauseState();
    renderCodexCategories();
    renderCodexEntries(focusAnnotationId);
    skin.repaintAll();
    const targetRow = entryRowEls[selectedEntryIndex] ?? codexCloseBtn;
    targetRow.focus({ preventScroll: true });
  }

  codexCloseBtn.addEventListener('click', () => {
    codexDialog.close();
  });
  codexDialog.addEventListener('close', () => {
    codexDialog.returnValue = '';
    syncOverlayPauseState();
  });

  codexSearch.addEventListener('input', () => {
    selectedEntryIndex = 0;
    renderCodexEntries();
  });

  // ---------------------------------------------------------------------------
  // System Settings & Save Backup ([F9]) & First-Visit Disclaimer / Keymap ([F1]) Modals
  // ---------------------------------------------------------------------------
  const formatSlotDuration = (sec: number): string => {
    const s = Math.max(0, Math.floor(sec));
    const h = String(Math.floor(s / 3600)).padStart(2, '0');
    const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
    const r = String(s % 60).padStart(2, '0');
    return `${h}:${m}:${r}`;
  };

  const formatSingleHeaderTag = (label: string, h: SaveSlotHeader | null): string => {
    if (!h) return `${label} [空]`;
    const lv = h.party?.[0]?.level ? `Lv.${h.party[0].level} ` : '';
    const mapPart = h.mapName ? `${h.mapName} ` : '';
    return `${label} [${mapPart}${lv}${formatSlotDuration(h.playtimeSec)}]`;
  };

  async function refreshSaveSlotsSummary(): Promise<void> {
    if (!callbacks.onGetSaveHeaders) {
      saveSlotsSummaryEl.textContent = '';
      return;
    }
    try {
      const [headers, autos] = await Promise.all([
        callbacks.onGetSaveHeaders(),
        callbacks.onGetAutoSaveHeaders ? callbacks.onGetAutoSaveHeaders() : Promise.resolve(null),
      ]);
      const hasAnyManual = headers.some((h) => h !== null);
      const hasAnyAuto = Boolean(autos?.latest || autos?.checkpoint);
      if (!hasAnyManual && !hasAnyAuto) {
        saveSlotsSummaryEl.textContent =
          '当前本地存档：自动槽与 1~4 号手动槽均为空（开始游戏走动后将自动保存）。';
        return;
      }
      const autoParts: string[] = [];
      if (autos) {
        autoParts.push(formatSingleHeaderTag('自动最新', autos.latest));
        autoParts.push(formatSingleHeaderTag('切图/战前备份', autos.checkpoint));
      }
      const manualParts = headers.map((h, idx) => {
        if (!h) return `槽${idx + 1} [空]`;
        const lv = h.party?.[0]?.level ? `Lv.${h.party[0].level} ` : '';
        return `槽${idx + 1} [${lv}${formatSlotDuration(h.playtimeSec)}]`;
      });
      saveSlotsSummaryEl.textContent =
        autoParts.length > 0
          ? `${autoParts.join(' · ')} ｜ 手动：${manualParts.join(' · ')}`
          : `当前本地存档槽：${manualParts.join(' · ')}`;
    } catch {
      saveSlotsSummaryEl.textContent = '读取存档槽状态失败，请稍后重试。';
    }
  }

  function openMountModal(): void {
    if (noteDialog.open) {
      returnToCodexOnNoteClose = false;
      noteDialog.close();
    }
    if (codexDialog.open) codexDialog.close();
    if (disclaimerDialog.open) disclaimerDialog.close();
    if (!mountDialog.open) {
      mountDialog.showModal();
    }
    syncOverlayPauseState();
    syncPreferenceLabels();
    void refreshSaveSlotsSummary();
    skin.repaintAll();
  }

  mountDialog.addEventListener('close', () => {
    mountDialog.returnValue = '';
    syncOverlayPauseState();
  });

  const markDisclaimerRead = (): void => {
    try {
      localStorage.setItem(PREF_DISCLAIMER_ACK_KEY, '1');
    } catch {
      // Ignore storage errors
    }
  };

  function openDisclaimerModal(): void {
    if (noteDialog.open) {
      returnToCodexOnNoteClose = false;
      noteDialog.close();
    }
    if (codexDialog.open) codexDialog.close();
    if (mountDialog.open) mountDialog.close();
    if (!disclaimerDialog.open) {
      disclaimerDialog.showModal();
      disclaimerDialog.scrollTop = 0;
    }
    syncOverlayPauseState();
    syncPreferenceLabels();
    skin.repaintAll();
  }

  disclaimerDialog.addEventListener('close', () => {
    markDisclaimerRead();
    disclaimerDialog.returnValue = '';
    syncOverlayPauseState();
  });

  // First-visit auto-popup
  {
    let alreadyAck = false;
    try {
      alreadyAck = localStorage.getItem(PREF_DISCLAIMER_ACK_KEY) === '1';
    } catch {
      alreadyAck = false;
    }
    if (!alreadyAck) {
      openDisclaimerModal();
    }
  }

  // Light-dismiss fallback for browsers without native `<dialog closedby="any">`
  if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e: PointerEvent, dlg: HTMLDialogElement): boolean => {
      const box = (dlg.firstElementChild as HTMLElement | null) ?? dlg;
      const r = box.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    for (const dlg of document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]')) {
      let pressedOutside = false;
      dlg.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, dlg);
      });
      dlg.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, dlg)) {
          dlg.close();
        }
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Save Export / Import & Declarative `[data-action]` Buttons
  // ---------------------------------------------------------------------------
  const exportBtn = document.getElementById('export-saves-btn')!;
  const importInput = document.getElementById('import-saves-input') as HTMLInputElement;

  const handleQuickLoadAuto = (kind: AutoSaveKind): void => {
    if (!callbacks.onLoadAutoSave) return;
    void (async () => {
      const res = await callbacks.onLoadAutoSave!(kind);
      if (res.loaded) {
        if (mountDialog.open) mountDialog.close();
        showStatusToast(
          kind === 'latest' ? '已读取最新自动存档' : '已回退至切图/战前安全备份',
          1800,
        );
      } else if (res.reason) {
        showStatusToast(res.reason, 3200);
        window.alert(res.reason);
      }
    })();
  };

  loadAutoLatestBtn.addEventListener('click', () => {
    handleQuickLoadAuto('latest');
  });

  loadAutoCheckpointBtn.addEventListener('click', () => {
    handleQuickLoadAuto('checkpoint');
  });

  openInGameSaveBtn.addEventListener('click', () => {
    if (!callbacks.onOpenInGameSave) return;
    void (async () => {
      const prevOpen = mountDialog.open;
      if (prevOpen) mountDialog.close();
      const res = await callbacks.onOpenInGameSave!();
      if (!res.opened && res.reason) {
        showStatusToast(res.reason, 3200);
        window.alert(res.reason);
      }
    })();
  });

  exportBtn.addEventListener('click', () => {
    void callbacks.onExportSaves().catch((err) => {
      const msg = `存档导出提示: ${err instanceof Error ? err.message : String(err)}`;
      showStatusToast(msg, 3200);
      window.alert(msg);
    });
  });

  importInput.addEventListener('change', () => {
    const f = importInput.files?.[0];
    if (f) {
      void callbacks
        .onImportSaves(f)
        .then(() => refreshSaveSlotsSummary())
        .catch((err) => {
          const msg = `存档导入失败: ${err instanceof Error ? err.message : String(err)}`;
          showStatusToast(msg, 0);
          window.alert(msg);
        });
      importInput.value = '';
    }
  });

  // Live Update Package Checker (#1654 — works across public web, localhost, and LAN static servers)
  const updateChecker = startUpdateChecker({
    onUpdateAvailable(meta) {
      pendingUpdateMeta = meta;
      syncUpdateBannerVisibility();
    },
  });

  updateApplyBtn.addEventListener('click', () => {
    callbacks.onFlushAutoSave?.();
    const targetId = pendingUpdateMeta?.buildId ?? String(Date.now());
    void applyUpdateReload(targetId);
  });

  updateDismissBtn.addEventListener('click', () => {
    if (pendingUpdateMeta) {
      dismissedUpdateBuildId = pendingUpdateMeta.buildId;
    }
    syncUpdateBannerVisibility();
    refocusCanvas();
  });

  checkUpdateBtn.addEventListener('click', () => {
    if (pendingUpdateMeta) {
      callbacks.onFlushAutoSave?.();
      void applyUpdateReload(pendingUpdateMeta.buildId);
      return;
    }
    checkUpdateLabel.textContent = '正在检查服务器更新包...';
    void updateChecker.checkNow().then(({ updated, meta }) => {
      if (updated && meta) {
        pendingUpdateMeta = meta;
        dismissedUpdateBuildId = '';
        syncUpdateBannerVisibility();
      } else if (meta) {
        checkUpdateLabel.textContent = '当前已是最新版本（点击可再次检查）';
      } else {
        checkUpdateLabel.textContent = '未检测到远端版本清单（本地开发模式）';
      }
    });
  });

  const openDisplayedNotesOrFallback = (fallbackToCodex: boolean): void => {
    if (displayedAnnotations.length > 0) {
      openNoteModal(displayedAnnotations, 0, false);
    } else if (fallbackToCodex) {
      openCodexModal();
    } else {
      showStatusToast('当前画面暂无触发的考据注记，按 G 可查阅总图鉴', 1800);
    }
  };

  for (const actionBtn of document.querySelectorAll<HTMLButtonElement>('button[data-action]')) {
    actionBtn.addEventListener('click', () => {
      const act = actionBtn.dataset.action;
      if (act === 'toggle-locale') {
        toggleLocale();
      } else if (act === 'cycle-ann-mode') {
        cycleAnnotationMode();
      } else if (act === 'toggle-keymap') {
        toggleKeymapPreset();
      } else if (act === 'toggle-touch-dir') {
        toggleTouchDirMode();
      } else if (act === 'toggle-autosave') {
        toggleAutoSaveEnabled();
      } else if (act === 'open-codex') {
        openCodexModal();
      } else if (act === 'open-note') {
        openDisplayedNotesOrFallback(true);
      } else if (act === 'open-mount') {
        openMountModal();
      } else if (act === 'open-disclaimer') {
        openDisclaimerModal();
      } else if (act === 'soft-reset') {
        for (const d of allModalDialogs) {
          if (d.open) d.close();
        }
        callbacks.onSoftReset();
      }
      if (!allModalDialogs.some((d) => d.open)) {
        refocusCanvas();
      }
    });
  }

  noteOpenBtn.addEventListener('click', () => {
    openDisplayedNotesOrFallback(false);
  });

  // ---------------------------------------------------------------------------
  // Global & Modal Keyboard Shortcuts (shares `resolveRgssButtonForKey` with `InputManager`!)
  // ---------------------------------------------------------------------------
  window.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.ctrlKey || e.metaKey) return;

    if (e.altKey) {
      if (e.code === 'KeyR' && !e.shiftKey) {
        e.preventDefault();
        for (const d of allModalDialogs) {
          if (d.open) d.close();
        }
        callbacks.onSoftReset();
      }
      return;
    }

    if (e.code === 'F12') {
      e.preventDefault();
      for (const d of allModalDialogs) {
        if (d.open) d.close();
      }
      callbacks.onSoftReset();
      return;
    }

    const mappedBtn = resolveRgssButtonForKey(e.code, currentKeymapPreset);

    if (noteDialog.open) {
      if (mappedBtn === 'B' || e.code === 'KeyN') {
        e.preventDefault();
        noteDialog.close();
      } else if (mappedBtn === 'DOWN') {
        e.preventDefault();
        noteScrollBody.scrollBy({ top: 44, behavior: 'auto' });
      } else if (mappedBtn === 'UP') {
        e.preventDefault();
        noteScrollBody.scrollBy({ top: -44, behavior: 'auto' });
      } else if (mappedBtn === 'R') {
        e.preventDefault();
        noteScrollBody.scrollBy({ top: 200, behavior: 'auto' });
      } else if (mappedBtn === 'L') {
        e.preventDefault();
        noteScrollBody.scrollBy({ top: -200, behavior: 'auto' });
      } else if (mappedBtn === 'LEFT' && noteListContext.length > 1) {
        e.preventDefault();
        noteListIndex = (noteListIndex - 1 + noteListContext.length) % noteListContext.length;
        renderNoteDetail();
      } else if (mappedBtn === 'RIGHT' && noteListContext.length > 1) {
        e.preventDefault();
        noteListIndex = (noteListIndex + 1) % noteListContext.length;
        renderNoteDetail();
      } else if (e.code === 'KeyG') {
        e.preventDefault();
        returnToCodexOnNoteClose = false;
        const currentId = noteListContext[noteListIndex]?.id;
        noteDialog.close();
        openCodexModal(currentId);
      } else if (e.code === 'KeyL') {
        e.preventDefault();
        toggleLocale();
      }
      return;
    }

    if (codexDialog.open) {
      const inSearch = document.activeElement === codexSearch;
      if (inSearch) {
        if (e.code === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          codexSearch.blur();
          (entryRowEls[selectedEntryIndex] ?? codexCloseBtn).focus({ preventScroll: true });
        } else if (e.code === 'ArrowDown' || e.code === 'Enter' || e.code === 'NumpadEnter') {
          e.preventDefault();
          codexSearch.blur();
          activeCodexPane = 'entries';
          updateCodexRowCursors();
          (entryRowEls[selectedEntryIndex] ?? codexCloseBtn).focus({ preventScroll: true });
        }
        return;
      }

      const targetTag = (e.target as HTMLElement | null)?.tagName;
      const isNativeActivateOnButton =
        targetTag === 'BUTTON' &&
        (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space');

      if (mappedBtn === 'B' || e.code === 'KeyG') {
        e.preventDefault();
        codexDialog.close();
      } else if (e.key === '/' || e.code === 'Slash') {
        e.preventDefault();
        codexSearch.focus();
        codexSearch.select();
      } else if (e.code === 'Tab' || mappedBtn === 'LEFT' || mappedBtn === 'RIGHT') {
        e.preventDefault();
        activeCodexPane = activeCodexPane === 'entries' ? 'categories' : 'entries';
        updateCodexRowCursors();
      } else if (mappedBtn === 'DOWN') {
        e.preventDefault();
        if (activeCodexPane === 'categories') {
          const nextIdx = (selectedCategoryIndex + 1) % ORDERED_CATEGORIES.length;
          selectCodexCategory(ORDERED_CATEGORIES[nextIdx]!.key, nextIdx);
          activeCodexPane = 'categories';
          updateCodexRowCursors();
        } else if (filteredEntries.length > 0) {
          selectedEntryIndex = (selectedEntryIndex + 1) % filteredEntries.length;
          updateCodexRowCursors();
        }
      } else if (mappedBtn === 'UP') {
        e.preventDefault();
        if (activeCodexPane === 'categories') {
          const nextIdx =
            (selectedCategoryIndex - 1 + ORDERED_CATEGORIES.length) % ORDERED_CATEGORIES.length;
          selectCodexCategory(ORDERED_CATEGORIES[nextIdx]!.key, nextIdx);
          activeCodexPane = 'categories';
          updateCodexRowCursors();
        } else if (filteredEntries.length > 0) {
          selectedEntryIndex = (selectedEntryIndex - 1 + filteredEntries.length) % filteredEntries.length;
          updateCodexRowCursors();
        }
      } else if (mappedBtn === 'R' && filteredEntries.length > 0) {
        e.preventDefault();
        selectedEntryIndex = Math.min(filteredEntries.length - 1, selectedEntryIndex + 6);
        updateCodexRowCursors();
      } else if (mappedBtn === 'L' && filteredEntries.length > 0) {
        e.preventDefault();
        selectedEntryIndex = Math.max(0, selectedEntryIndex - 6);
        updateCodexRowCursors();
      } else if (mappedBtn === 'C' && !isNativeActivateOnButton) {
        e.preventDefault();
        if (activeCodexPane === 'categories') {
          activeCodexPane = 'entries';
          updateCodexRowCursors();
        } else {
          activateEntryAt(selectedEntryIndex);
        }
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        cycleAnnotationMode();
      } else if (e.code === 'KeyL') {
        e.preventDefault();
        toggleLocale();
      } else if (e.code === 'F9') {
        e.preventDefault();
        openMountModal();
      } else if (e.code === 'F1') {
        e.preventDefault();
        openDisclaimerModal();
      }
      return;
    }

    if (mountDialog.open) {
      const focusables = Array.from(
        mountDialog.querySelectorAll<HTMLElement>('button:not([disabled]), label.file-picker'),
      ).filter((el) => el.offsetParent !== null);
      const curIdx = focusables.indexOf(document.activeElement as HTMLElement);
      if (e.code === 'F9' || mappedBtn === 'B') {
        e.preventDefault();
        mountDialog.close();
      } else if ((mappedBtn === 'DOWN' || mappedBtn === 'RIGHT') && focusables.length > 0) {
        e.preventDefault();
        const next = focusables[(curIdx + 1) % focusables.length]!;
        next.focus({ preventScroll: false });
      } else if ((mappedBtn === 'UP' || mappedBtn === 'LEFT') && focusables.length > 0) {
        e.preventDefault();
        const prev = focusables[(curIdx - 1 + focusables.length) % focusables.length]!;
        prev.focus({ preventScroll: false });
      } else if (
        document.activeElement instanceof HTMLElement &&
        mountDialog.contains(document.activeElement) &&
        (e.code === 'KeyZ' || (currentKeymapPreset === 'modern' && e.code === 'KeyF'))
      ) {
        e.preventDefault();
        document.activeElement.click();
      }
      return;
    }

    if (disclaimerDialog.open) {
      const targetTag = (e.target as HTMLElement | null)?.tagName;
      const isNativeButtonKey =
        targetTag === 'BUTTON' &&
        (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space');
      if (e.code === 'F1' || mappedBtn === 'B') {
        e.preventDefault();
        disclaimerDialog.close();
      } else if (mappedBtn === 'DOWN') {
        e.preventDefault();
        disclaimerScrollEl?.scrollBy({ top: 48, behavior: 'auto' });
      } else if (mappedBtn === 'UP') {
        e.preventDefault();
        disclaimerScrollEl?.scrollBy({ top: -48, behavior: 'auto' });
      } else if (mappedBtn === 'C' && !isNativeButtonKey) {
        e.preventDefault();
        disclaimerDialog.close();
      }
      return;
    }

    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.code === 'KeyN') {
      e.preventDefault();
      openDisplayedNotesOrFallback(false);
    } else if (e.code === 'KeyG') {
      e.preventDefault();
      openCodexModal();
    } else if (e.code === 'KeyM') {
      e.preventDefault();
      cycleAnnotationMode();
      showStatusToast(`批注模式：${ANN_MODE_LABELS[i18n.annotationMode]}`, 1600);
    } else if (e.code === 'KeyL') {
      e.preventDefault();
      toggleLocale();
      showStatusToast(`语言：${i18n.locale === 'zh-CN' ? '简体中文' : '日本語'}`, 1600);
    } else if (e.code === 'F9') {
      e.preventDefault();
      openMountModal();
    } else if (e.code === 'F1') {
      e.preventDefault();
      openDisclaimerModal();
    }
  });

  // ---------------------------------------------------------------------------
  // Active Annotation Strip & Badge — whole-line fitting without mid-glyph cuts
  // ---------------------------------------------------------------------------
  function fitWholeStripRows(): void {
    if (activeAnnBar.hidden || activeAnnBar.classList.contains('is-idle-empty')) return;
    const rows = Array.from(stripListEl.querySelectorAll<HTMLElement>('.strip-hit-row'));
    if (rows.length === 0) {
      moreTagEl.hidden = true;
      return;
    }
    stripListEl.style.justifyContent = 'flex-start';
    const availH = stripListEl.clientHeight;
    if (availH <= 0) {
      stripListEl.style.justifyContent = '';
      return;
    }
    const tightSingleLine = availH < 35;
    for (const r of rows) {
      r.hidden = false;
      r.style.webkitLineClamp = tightSingleLine ? '1' : '';
    }

    const listTop = stripListEl.getBoundingClientRect().top;
    let visibleCount = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!;
      const bottom = r.getBoundingClientRect().bottom - listTop;
      if (i > 0 && bottom > availH + 0.5) {
        for (let j = i; j < rows.length; j++) {
          rows[j]!.hidden = true;
        }
        break;
      }
      visibleCount += 1;
    }
    stripListEl.style.justifyContent = '';
    const hiddenCount = rows.length - visibleCount;
    if (hiddenCount > 0) {
      moreTagEl.hidden = false;
      moreTagEl.textContent = `还有 +${hiddenCount} 条`;
    } else {
      moreTagEl.hidden = true;
    }
  }

  function refreshActiveBar(): void {
    const stats = i18n.getStats();
    syncPreferenceLabels();

    if (codexDialog.open) {
      renderCodexCategories();
      renderCodexEntries();
    }

    const rawMatches = i18n.getUnfilteredActiveAnnotations();
    const rawIdSet = new Set(rawMatches.map((a) => a.id));
    for (const oldId of Array.from(activeFirstSeenIds)) {
      if (!rawIdSet.has(oldId)) {
        activeFirstSeenIds.delete(oldId);
      }
    }

    if (i18n.annotationMode === 'off') {
      displayedAnnotations = [];
    } else if (i18n.annotationMode === 'first_seen') {
      for (const a of rawMatches) {
        if (!i18n.isAnnotationSeen(a.id)) {
          activeFirstSeenIds.add(a.id);
          i18n.markAnnotationSeen(a.id);
        }
      }
      displayedAnnotations = rawMatches.filter((a) => activeFirstSeenIds.has(a.id));
    } else {
      for (const a of rawMatches) {
        if (!i18n.isAnnotationSeen(a.id)) {
          activeFirstSeenIds.add(a.id);
        }
        i18n.markAnnotationSeen(a.id);
      }
      displayedAnnotations = rawMatches;
    }

    const count = displayedAnnotations.length;
    const isDesktopKeyboard = document.documentElement.dataset.input === 'keyboard';
    const isPortrait =
      typeof window.matchMedia === 'function' && window.matchMedia('(orientation: portrait)').matches;
    const isTouchPortrait = !isDesktopKeyboard && isPortrait;

    for (const badgeText of document.querySelectorAll<HTMLElement>('.js-note-badge-text')) {
      badgeText.textContent = isDesktopKeyboard ? `注 ${count} [N]` : `注 ${count}`;
    }
    skin.setCursorActive(desktopNoteBtn, count > 0);

    stripListEl.replaceChildren();
    moreTagEl.hidden = true;
    activeAnnBar.hidden = false;

    if (count === 0) {
      noteOpenBtn.hidden = true;
      if (!isTouchPortrait) {
        activeAnnBar.classList.add('is-idle-empty');
        requestAnimationFrame(() => skin.repaintAll());
        return;
      }
      activeAnnBar.classList.remove('is-idle-empty');
      const idle = document.createElement('p');
      idle.className = 'vx-muted-text strip-idle';
      idle.textContent =
        i18n.annotationMode === 'off'
          ? '注记提示已关闭 · 可在下方模式键或按 M 恢复显示'
          : `当前画面无触发注记 · 点「图鉴」可查阅全部 ${stats.annotationCount} 条考据`;
      stripListEl.appendChild(idle);
      requestAnimationFrame(() => skin.repaintAll());
      return;
    }

    activeAnnBar.classList.remove('is-idle-empty');
    noteOpenBtn.hidden = false;
    if (isDesktopKeyboard) {
      noteOpenLabel.textContent = count > 1 ? `详情 ${count}条 [N]` : '详情 [N]';
    } else {
      noteOpenLabel.textContent = count > 1 ? `详情 ${count}条` : '详情';
    }

    displayedAnnotations.forEach((ann, idx) => {
      const itemBtn = document.createElement('button');
      itemBtn.type = 'button';
      itemBtn.className = 'strip-hit-row';
      const titleEl = document.createElement('strong');
      titleEl.className = 'vx-sys-text';
      titleEl.textContent = count > 1 ? `[${idx + 1}] ${ann.term_zh}：` : `${ann.term_zh}：`;
      const briefEl = document.createElement('span');
      briefEl.textContent = ann.brief;
      itemBtn.append(titleEl, briefEl);
      itemBtn.addEventListener('click', () => {
        openNoteModal(displayedAnnotations, idx, false);
      });
      stripListEl.appendChild(itemBtn);
    });

    requestAnimationFrame(() => {
      fitWholeStripRows();
      skin.repaintAll();
      touchPad.paintJoystick();
    });
  }

  window.addEventListener('resize', () => {
    refreshActiveBar();
    skin.repaintAll();
    touchPad.paintJoystick();
  });

  i18n.subscribe(refreshActiveBar);
  refreshActiveBar();

  return {
    setStatus(text: string) {
      showStatusToast(text);
    },
    setPersistStatus(text: string) {
      persistStatusEl.textContent = text;
    },
    setWindowSkin(bmp: Bitmap | null) {
      skin.setWindowSkin(bmp);
      touchPad.setWindowSkin(bmp);
    },
    notifyAutoSaved(event: AutoSaveEvent) {
      flashAutosavePill(event);
    },
  };
}

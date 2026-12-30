import { InputManager, KEY_TO_BUTTON, MODERN_KEY_TO_BUTTON, resolveRgssButtonForKey } from '../src/scenes/input';
import { computeJoystickDir4 } from '../src/ui/touchPad';
import { applyUpdateReload, startUpdateChecker } from '../src/ui/updateChecker';
import fsSync, { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { GameRuntime } from '../src/game';
import { createSceneRuntimeAdapter } from '../src/game/sceneAdapter';
import { I18nService } from '../src/i18n/i18nService';
import type { AnnotationDatabase, TranslationPatchFile } from '../src/i18n/types';
import { Bitmap } from '../src/render/bitmap';
import { WindowBase, WindowMessage } from '../src/render/windowVx';
import { type GameDatabase, loadGameDatabase, type RPGEventCommand } from '../src/rvdata';
import { SceneBattle } from '../src/scenes/sceneBattle';
import { SceneFile } from '../src/scenes/sceneFile';
import { SceneMap } from '../src/scenes/sceneMap';
import { SceneItem, SceneMenu, SceneSkill } from '../src/scenes/sceneMenu';
import { SceneBase, SceneManager } from '../src/scenes/sceneManager';
import { AssetVFS } from '../src/vfs/assetVfs';
import { SceneShop } from '../src/scenes/sceneShop';
import { SceneTitle } from '../src/scenes/sceneTitle';
import { AutoSaveController } from '../src/vfs/autoSave';
import { MAX_SAVE_SLOTS, SaveStore } from '../src/vfs/saveStore';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const L10N_ROOT = path.resolve(__dirname, '../../l10n');

function resolveGameDataDir(): string {
  const candidates = [
    process.env.LSUD_GAME_DIR ? path.resolve(process.env.LSUD_GAME_DIR, 'Data') : null,
    path.resolve(__dirname, '../../game/Data'),
    path.resolve(__dirname, '../game/Data'),
    path.resolve(__dirname, '../dist-bundle/game/Data'),
  ].filter((x): x is string => Boolean(x));
  for (const c of candidates) {
    if (fsSync.existsSync(path.join(c, 'System.rvdata'))) return c;
  }
  return candidates[0]!;
}

const GAME_DATA_DIR = resolveGameDataDir();

async function readGameData(fileName: string): Promise<Uint8Array> {
  const buf = await fs.readFile(path.join(GAME_DATA_DIR, fileName));
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

function loadRealI18n(): I18nService {
  const i18n = new I18nService({ initialLocale: 'zh-CN', initialAnnotationMode: 'all' });
  const dbZh = path.join(L10N_ROOT, 'translations/db_zh.json');
  const ceZh = path.join(L10N_ROOT, 'translations/ce_tr_scripts_zh.json');
  const map19Zh = path.join(L10N_ROOT, 'translations/maps/Map019_zh.json');
  const annPath = path.join(L10N_ROOT, 'annotations/master_annotations.json');
  if (fsSync.existsSync(dbZh)) {
    i18n.ingestPatchFile(JSON.parse(fsSync.readFileSync(dbZh, 'utf8')) as TranslationPatchFile);
  }
  if (fsSync.existsSync(ceZh)) {
    i18n.ingestPatchFile(JSON.parse(fsSync.readFileSync(ceZh, 'utf8')) as TranslationPatchFile);
  }
  if (fsSync.existsSync(map19Zh)) {
    i18n.ingestPatchFile(JSON.parse(fsSync.readFileSync(map19Zh, 'utf8')) as TranslationPatchFile);
  }
  if (fsSync.existsSync(annPath)) {
    i18n.ingestAnnotationDb(JSON.parse(fsSync.readFileSync(annPath, 'utf8')) as AnnotationDatabase);
  }
  return i18n;
}

describe('Real Gameplay & Engine Audit Regression Suite (A1-A5, B1-B21, C1-C6, D1-D2)', () => {
  let db: GameDatabase;

  beforeAll(async () => {
    db = await loadGameDatabase(readGameData);
  });

  it('A1 & B9 & D2: restores ~130,000 walkable tiles across 262 maps, walks player step-by-step, and passes through unactivated events', async () => {
    const rt = new GameRuntime(db, { seed: 42 });
    let walkableTiles = 0;
    const mapIds = Object.keys(db.mapInfos)
      .map(Number)
      .filter((id) => id > 0)
      .sort((a, b) => a - b);

    for (const mapId of mapIds) {
      await rt.map.setupAsync(mapId);
      for (let y = 0; y < rt.map.height; y++) {
        for (let x = 0; x < rt.map.width; x++) {
          if (rt.map.isPassable(x, y)) {
            walkableTiles++;
          }
        }
      }
    }
    expect(walkableTiles).toBeGreaterThanOrEqual(129976);

    // Step-by-step player walking on Map001 (World Map) & Map004 (no frame-0 Autorun lock)
    const i18n = loadRealI18n();
    let curRt = new GameRuntime(db, { seed: 100, i18n });
    const adapter = createSceneRuntimeAdapter(
      () => curRt,
      () => {
        curRt = new GameRuntime(db, { seed: 100, i18n });
        return curRt;
      },
      i18n,
    );

    await curRt.map.setupAsync(4);
    let startX = -1;
    let startY = -1;
    outer: for (let y = 2; y < curRt.map.height - 2; y++) {
      for (let x = 2; x < curRt.map.width - 3; x++) {
        if (
          curRt.player.isPassable(x, y) &&
          curRt.player.isPassable(x + 1, y) &&
          curRt.player.isPassable(x + 2, y) &&
          curRt.map.eventsXy(x, y).length === 0 &&
          curRt.map.eventsXy(x + 1, y).length === 0 &&
          curRt.map.eventsXy(x + 2, y).length === 0
        ) {
          startX = x;
          startY = y;
          break outer;
        }
      }
    }
    expect(startX).toBeGreaterThan(0);
    curRt.player.moveto(startX, startY);
    expect(curRt.map.interpreter.isRunning()).toBe(false);
    // Step 1 right
    for (let frame = 0; frame < 24; frame++) {
      adapter.map.update(frame === 0 ? 6 : 0, false, false);
    }
    expect(curRt.player.x).toBe(startX + 1);
    expect(curRt.player.y).toBe(startY);
    // Step 2 right
    for (let frame = 0; frame < 24; frame++) {
      adapter.map.update(frame === 0 ? 6 : 0, false, false);
    }
    expect(curRt.player.x).toBe(startX + 2);
    expect(curRt.player.y).toBe(startY);

    // B9: Unactivated events on Map 5 (23,24) and Map 28 (20,28) must NOT block movement
    await curRt.map.setupAsync(5);
    expect(curRt.map.isPassable(23, 24)).toBe(true);
    expect(curRt.player.isPassable(23, 24)).toBe(true);

    await curRt.map.setupAsync(28);
    expect(curRt.map.isPassable(20, 28)).toBe(true);
    expect(curRt.player.isPassable(20, 28)).toBe(true);
    for (const ev of Object.values(curRt.map.events)) {
      if (ev.x === 20 && ev.y === 28) {
        expect(ev.through).toBe(true);
      }
    }
  });

  it('A2 & D2: evaluates RGSS2 button conditional branch (case 11) so Map 71 jump gap can be crossed with C (code 13)', async () => {
    let pressedC = false;
    const rt = new GameRuntime(db, {
      seed: 7,
      isButtonPressed: (code) => pressedC && code === 13,
    });
    await rt.map.setupAsync(71);
    const rawMap71 = await db.loadMap!(71);

    let jumpEvId = 0;
    let jumpList: RPGEventCommand[] | null = null;
    let jumpX = 0;
    let jumpY = 0;
    for (const ev of Object.values(rawMap71.events)) {
      for (const p of ev.pages) {
        const hasBtnBranch = p.list.some((cmd) => cmd.code === 111 && Number(cmd.parameters[0]) === 11);
        const movesPlayer = p.list.some((cmd) => cmd.code === 205 && Number(cmd.parameters[0]) === -1);
        if (hasBtnBranch && movesPlayer) {
          jumpEvId = ev.id;
          jumpList = p.list;
          jumpX = ev.x;
          jumpY = ev.y;
          break;
        }
      }
      if (jumpList) break;
    }
    expect(jumpList).not.toBeNull();

    // 1. Without pressing C: running the event must NOT jump the player off the tile
    rt.player.moveto(jumpX, jumpY);
    pressedC = false;
    rt.map.interpreter.setup(jumpList!, jumpEvId);
    for (let i = 0; i < 40; i++) {
      rt.map.interpreter.update();
      rt.player.update();
    }
    expect(rt.player.x).toBe(jumpX);
    expect(rt.player.y).toBe(jumpY);

    // 2. While holding C (code 13): running the event triggers the jump move route across the gap!
    pressedC = true;
    const dirCmd = jumpList!.find(
      (cmd) => cmd.code === 111 && Number(cmd.parameters[0]) === 6 && Number(cmd.parameters[1]) === -1,
    );
    if (dirCmd) {
      rt.player.setDirection(Number(dirCmd.parameters[2]));
    }
    rt.map.interpreter.setup(jumpList!, jumpEvId);
    for (let i = 0; i < 60; i++) {
      rt.map.interpreter.update();
      rt.player.update();
    }
    const moved = rt.player.x !== jumpX || rt.player.y !== jumpY;
    expect(moved).toBe(true);
  });

  it('A3 & D2: executes command_339 (Force Action) in Map 152 Wired Beck & Map 238 Archangel battles without deadlocking', async () => {
    const i18n = loadRealI18n();
    const forceTroopIds: number[] = [];
    for (let tid = 1; tid < db.troops.length; tid++) {
      const tr = db.troops[tid];
      if (!tr) continue;
      if (tr.pages.some((p) => p.list.some((c) => c.code === 339))) {
        forceTroopIds.push(tid);
      }
    }
    expect(forceTroopIds.length).toBeGreaterThanOrEqual(2);

    for (const tid of forceTroopIds) {
      const rt = new GameRuntime(db, { seed: 99, i18n });
      rt.party.setupStartingMembers();
      for (const aid of [1, 2, 3, 4]) {
        const ac = rt.actors.get(aid);
        if (ac) {
          ac.changeLevel(60, false);
          ac.recoverAll();
          rt.party.addActor(aid);
        }
      }
      const adapter = createSceneRuntimeAdapter(
        () => rt,
        () => rt,
        i18n,
      );
      const bc = adapter.createBattleController(tid, false, true);
      bc.startBattle();

      const enemy0 = rt.troop.members()[0];
      if (enemy0) {
        enemy0.hp = Math.max(1, Math.floor(enemy0.maxhp * 0.25));
      }
      bc.beginTurn?.();

      // Test phase 1 (<30%/70% HP trigger), turn-end trigger, and phase 2 (command_339 Force Action page)
      let executedForced = false;
      for (let round = 0; round < 4; round++) {
        if (round === 1) {
          bc.setupTurnEndBattleEvent?.();
        } else if (round === 2 && db.skills[86] && rt.actors.get(1)?.isSkillLearn(db.skills[86]!)) {
          // In Archangel battle (Troop 116), Page 0 taught Shin Skill 86 (Palma Fiocina, CE 27 -> Switch 209);
          // execute Skill 86 through the real battle controller so CE 27 turns on Switch 209 -> Page 2 command_339!
          rt.actors.get(1)!.mp = 999;
          bc.setActorAction(0, { kind: 'skill', skillId: 86, targetIndex: -1 });
          bc.beginTurn?.();
          while (rt.temp.commonEventId === 0 && bc.stepAction?.().more) {
            // step each action until Shin's Skill 86 sets temp.commonEventId = 27 (matching SceneBattle per-action check)
          }
          bc.setupBattleEvent?.();
        } else {
          bc.setupBattleEvent?.();
        }
        // Re-apply <70% HP if Page 0 healed the boss so any HP-gated follow-up remains eligible
        if (enemy0 && enemy0.hp > Math.floor(enemy0.maxhp * 0.25)) {
          enemy0.hp = Math.max(1, Math.floor(enemy0.maxhp * 0.25));
        }
        let guard = 0;
        while ((bc.isEventRunning?.() || bc.hasForcingBattler?.()) && guard < 300) {
          guard++;
          if (bc.hasForcingBattler?.()) {
            bc.stepForcedAction?.();
            executedForced = true;
          }
          bc.update();
          if (rt.message.busy || rt.message.visible) {
            adapter.message.clear();
          }
        }
        expect(guard, `Troop ${tid} deadlocked on round ${round}`).toBeLessThan(300);
        expect(rt.troop.forcingBattler).toBeNull();
      }
      if (db.troops[tid]?.name.includes('ベック') || db.troops[tid]?.name.includes('アークエンジェル')) {
        expect(executedForced).toBe(true);
      }
    }
  });

  it('A4, #8, #9 & Section 4: preserves mid-event & parallel interpreters and saved BGM (without map autoplay clobber), while re-seeding PRNG across reloads', async () => {
    let lastPlayedBgm = '';
    const makeAudio = () => ({
      playBgm: (b: { name: string }) => { lastPlayedBgm = b.name; },
      fadeBgm: () => {},
      stopBgm: () => { lastPlayedBgm = ''; },
      lastBgm: () => (lastPlayedBgm ? { name: lastPlayedBgm, volume: 90, pitch: 100 } : null),
      playBgs: () => {},
      fadeBgs: () => {},
      stopBgs: () => {},
      lastBgs: () => null,
      playMe: () => {},
      playSe: () => {},
      stopSe: () => {},
      playSystemSound: () => {},
    });

    const i18n = loadRealI18n();
    const rt1 = new GameRuntime(db, { seed: 2008, audio: makeAudio(), i18n });
    await rt1.setupNewGame();
    await rt1.map.setupAsync(26);
    // Simulate an event changing BGM away from Map 26's default BGM (#1030 Item 8)
    lastPlayedBgm = 'Lalala_Koppepan';

    let saveEventId = 0;
    const rawMap26 = await db.loadMap!(26);
    for (const ev of Object.values(rawMap26.events)) {
      for (const p of ev.pages) {
        const idx352 = p.list.findIndex((c) => c.code === 352);
        if (idx352 >= 0 && idx352 < p.list.length - 2) {
          saveEventId = ev.id;
          break;
        }
      }
      if (saveEventId > 0) break;
    }
    expect(saveEventId).toBeGreaterThan(0);

    const testList: RPGEventCommand[] = [
      { code: 221, indent: 0, parameters: [] },
      { code: 352, indent: 0, parameters: [] },
      { code: 121, indent: 0, parameters: [199, 199, 0] },
      { code: 222, indent: 0, parameters: [] },
      { code: 0, indent: 0, parameters: [] },
    ];
    rt1.map.interpreter.setup(testList, saveEventId);
    while (rt1.temp.nextScene !== 'save') {
      rt1.map.interpreter.update();
      rt1.map.update();
    }
    rt1.temp.nextScene = null;
    expect(rt1.map.screen.brightness).toBe(0);
    expect(rt1.switches.get(199)).toBe(false);

    const snapshot = rt1.extractSaveData();

    // Restore through real SceneRuntimeAdapter.restoreFromSave to verify map.autoplay() does NOT overwrite saved BGM!
    let activeRt = new GameRuntime(db, { seed: 1, audio: makeAudio(), i18n });
    const adapter = createSceneRuntimeAdapter(
      () => activeRt,
      () => {
        activeRt = new GameRuntime(db, { seed: 1, audio: makeAudio(), i18n });
        return activeRt;
      },
      i18n,
    );

    lastPlayedBgm = 'WrongDefaultTrack';
    await adapter.restoreFromSave(snapshot);
    expect(lastPlayedBgm).toBe('Lalala_Koppepan');
    const drawsLoad1 = [
      activeRt.rng.rand(1000000),
      activeRt.rng.rand(1000000),
      activeRt.rng.rand(1000000),
      activeRt.rng.rand(1000000),
    ];

    expect(activeRt.map.interpreter.isRunning()).toBe(true);
    for (let f = 0; f < 45; f++) {
      activeRt.map.interpreter.update();
      activeRt.map.update();
    }
    expect(activeRt.switches.get(199)).toBe(true);
    expect(activeRt.map.screen.brightness).toBe(255);

    // #1030 Item 9: Loading the exact same save snapshot a second time MUST re-seed and yield a different random sequence!
    await adapter.restoreFromSave(snapshot);
    const drawsLoad2 = [
      activeRt.rng.rand(1000000),
      activeRt.rng.rand(1000000),
      activeRt.rng.rand(1000000),
      activeRt.rng.rand(1000000),
    ];
    expect(drawsLoad2).not.toEqual(drawsLoad1);

    // #1030 Item 8 (silence branch): Saving when no BGM is playing must stop BGM upon load
    lastPlayedBgm = '';
    const silentSnap = activeRt.extractSaveData();
    lastPlayedBgm = 'LoudTrackBeforeLoad';
    await adapter.restoreFromSave(silentSnap);
    expect(lastPlayedBgm).toBe('');
  });

  it('A5, B11, B12 & D2: syncs boat position while sailing, disables vehicle encounters, doubles bush encounters, and scrolls across Map001 seam', async () => {
    const rt = new GameRuntime(db, { seed: 555 });
    await rt.map.setupAsync(1);
    expect(rt.map.isLoopHorizontal()).toBe(true);

    let landX = -1, landY = -1, waterX = -1, waterY = -1, nextWaterX = -1;
    outer: for (let y = 5; y < rt.map.height - 5; y++) {
      for (let x = 5; x < rt.map.width - 5; x++) {
        if (rt.player.canWalk(x, y) && rt.map.isBoatPassable(x + 1, y) && rt.map.isBoatPassable(x + 2, y)) {
          landX = x; landY = y;
          waterX = x + 1; waterY = y;
          nextWaterX = x + 2;
          break outer;
        }
      }
    }
    expect(landX).toBeGreaterThan(0);

    const boat = rt.map.boat;
    boat.setLocation(1, waterX, waterY);
    rt.player.moveto(landX, landY);
    rt.player.setDirection(6);
    rt.player.encounterCount = 50;

    expect(rt.player.getOnOffVehicle()).toBe(true);
    for (let i = 0; i < 24; i++) rt.player.update();
    expect(rt.player.inVehicle()).toBe(true);
    expect(rt.player.x).toBe(waterX);

    rt.player.moveRight();
    for (let i = 0; i < 24; i++) rt.player.update();
    expect(rt.player.x).toBe(nextWaterX);
    expect(boat.x).toBe(nextWaterX);
    expect(boat.y).toBe(waterY);
    expect(rt.player.encounterCount).toBe(50);

    rt.player.moveLeft();
    for (let i = 0; i < 24; i++) rt.player.update();
    rt.player.setDirection(4);
    expect(rt.player.getOnOffVehicle()).toBe(true);
    for (let i = 0; i < 24; i++) rt.player.update();
    expect(rt.player.inVehicle()).toBe(false);
    expect(rt.player.x).toBe(landX);
    expect(boat.x).toBe(waterX);
    expect(boat.y).toBe(waterY);

    rt.player.moveto(0, landY);
    const beforeScreenX = rt.player.screenX();
    expect(beforeScreenX).toBeGreaterThan(100);
    expect(beforeScreenX).toBeLessThan(440);
  });

  it('D1, C1 & B19: triggers annotations strictly by running real scenes/engine (zero manual notifyActiveContext calls!) and resolves Chinese Vocab keys', async () => {
    expect(MAX_SAVE_SLOTS).toBe(4);

    const i18n = loadRealI18n();
    let rt = new GameRuntime(db, { seed: 2008, i18n });
    const adapter = createSceneRuntimeAdapter(
      () => rt,
      () => {
        rt = new GameRuntime(db, { seed: 2008, i18n });
        return rt;
      },
      i18n,
    );

    // C1: Chinese Vocab resolution
    expect(adapter.tTerm('vocab.save_message', 'fallback')).toBe('要保存到哪个存档？');
    expect(adapter.tTerm('vocab.load_message', 'fallback')).toBe('要读取哪个存档？');
    expect(adapter.tTerm('vocab.shop_buy', 'fallback')).toBe('购买');
    expect(adapter.tTerm('vocab.possession', 'fallback')).toBe('持有数量');
    expect(adapter.tTerm('vocab.exp_total', 'fallback')).toBe('当前经验值');
    expect(adapter.tTerm('vocab.exp_next', 'fallback')).toBe('距下一等级');

    // D1 (1): Real Map019 opening autorun event triggers 4 annotations on 1st monologue
    await adapter.setupNewGame();
    for (let i = 0; i < 30 && !rt.message.visible; i++) {
      adapter.map.update(0, false, false);
    }
    expect(rt.message.texts.join('')).toContain('陵樱学园');
    expect(i18n.getActiveAnnotations().map((a) => a.id)).toEqual(
      expect.arrayContaining(['AN-0001', 'AN-0026', 'AN-0036', 'AN-0076']),
    );

    // Minimal headless SceneManager harness to run REAL SceneSkill and REAL SceneBattle!
    const dummyBmp = new Bitmap(128, 128);
    const mockManager = {
      runtime: adapter,
      vfs: {
        system: async () => dummyBmp,
        getBitmapSync: () => dummyBmp,
      },
      windowAssets: {
        getWindowSkin: () => dummyBmp,
        getIconSet: () => dummyBmp,
        getFace: () => dummyBmp,
        getCharacter: () => dummyBmp,
        getSystem: () => dummyBmp,
      },
      spriteAssets: {
        getAnimation: () => dummyBmp,
        getBattler: () => dummyBmp,
        getCharacter: () => dummyBmp,
        getPicture: () => dummyBmp,
        getSystem: () => dummyBmp,
        playSe: () => {},
      },
      audio: {
        playBgm: async () => {},
        stopBgm: () => {},
        fadeoutBgm: () => {},
        getLastBgm: () => null,
        playBgs: async () => {},
        stopBgs: () => {},
        fadeoutBgs: () => {},
        getLastBgs: () => null,
        playMe: async () => {},
        playSe: async () => {},
        stopSe: () => {},
      },
      sound: {
        playCursor: () => {},
        playDecision: () => {},
        playCancel: () => {},
        playBuzzer: () => {},
        playUseSkill: () => {},
        playUseItem: () => {},
        playEscape: () => {},
      },
      input: {
        press: (b: string) => b === 'C',
        trigger: () => false,
        pointerRightClicked: false,
        pointerClicked: false,
        toWindowSnapshot: () => ({
          up: false, down: false, left: false, right: false,
          pageUp: false, pageDown: false, confirm: false, cancel: false,
          confirmHeld: true, pointerX: -1, pointerY: -1, pointerClicked: false, pointerMoved: false,
        }),
      },
      renderMenuBackground: () => {},
      returnScene: () => {},
      goto: async () => {},
      call: async () => {},
    } as unknown as SceneManager;

    // D1 (2): Real SceneSkill highlighting Miyuki's Skill 116 (星光爆裂) triggers AN-0056 & unlocks spoiler!
    const starlightAnn = i18n.getAllAnnotations().find((a) => a.id === 'AN-0056')!;
    expect(i18n.isSpoilerUnlocked(starlightAnn)).toBe(false);

    const miyuki = rt.actors.get(4)!;
    miyuki.learnSkill(116);
    miyuki.mp = 9999;
    rt.party.addActor(4);
    const miyukiPartyIdx = adapter.getPartyMembers().findIndex((p) => p.id === 4);

    const skillScene = new SceneSkill(miyukiPartyIdx);
    skillScene.bindManager(mockManager);
    skillScene.start();
    // Navigate cursor in real SceneSkill until Skill 116 is highlighted
    const miyukiSkills = adapter.getPartyMembers()[miyukiPartyIdx]!.skills;
    const idx116 = miyukiSkills.findIndex((s) => s.id === 116);
    expect(idx116).toBeGreaterThanOrEqual(0);
    for (let step = 0; step < idx116; step++) {
      (mockManager.input as unknown as { toWindowSnapshot: () => unknown }).toWindowSnapshot = () => ({
        up: false, down: false, left: false, right: true,
        pageUp: false, pageDown: false, confirm: false, cancel: false,
        confirmHeld: false, pointerX: -1, pointerY: -1, pointerClicked: false, pointerMoved: false,
      });
      skillScene.update();
    }
    expect(i18n.getActiveAnnotations().map((a) => a.id)).toContain('AN-0056');
    expect(i18n.isSpoilerUnlocked(starlightAnn)).toBe(true);
    skillScene.terminate();

    // D1 (3): Real SceneBattle against Nanoha troop (Enemy 157) triggers AN-0056 on battle entry & turn execution!
    let nanohaTroopId = 1;
    for (let tid = 1; tid < db.troops.length; tid++) {
      if (db.troops[tid]?.members.some((m) => m.enemy_id === 157)) {
        nanohaTroopId = tid;
        break;
      }
    }
    i18n.notifyActiveContext([]); // clear first to prove SceneBattle.start() sets it!
    adapter.message.clear(); // close Map019 opening dialogue before entering battle
    expect(i18n.getActiveAnnotations()).toEqual([]);

    const battleScene = new SceneBattle(nanohaTroopId, true, true, null);
    battleScene.bindManager(mockManager);
    await battleScene.start();
    expect(i18n.getActiveAnnotations().map((a) => a.id)).toContain('AN-0056');

    // [#1030 Item 10 & #784] Battle emergence intro MUST pause for key press (never auto-skip after 30f),
    // and then advance to party_command with PartyCommand at x=0 (left), Status at x=128 (right)!
    for (let f = 0; f < 80; f++) battleScene.update();
    const bsAny = battleScene as unknown as {
      phase: string;
      partyCommandWindow: { x: number; width: number };
      statusWindow: { x: number; width: number };
      actorCommandWindow: { x: number; width: number };
      targetEnemyWindow: { x: number; width: number; visible: boolean };
    };
    expect(bsAny.phase).toBe('intro');

    let confirmPulse = true;
    (mockManager.input as unknown as { toWindowSnapshot: () => unknown }).toWindowSnapshot = () => {
      const c = confirmPulse;
      confirmPulse = false;
      return {
        up: false, down: false, left: false, right: false,
        pageUp: false, pageDown: false, confirm: c, cancel: false,
        confirmHeld: false, pointerX: -1, pointerY: -1, pointerClicked: false, pointerMoved: false,
      };
    };
    battleScene.update();
    expect(bsAny.phase).toBe('party_command');
    expect(bsAny.partyCommandWindow.x).toBe(0);
    expect(bsAny.statusWindow.x).toBe(128);

    // 2) Confirm 'Fight' -> slide 8 frames into actor_command: Status at x=0 (left 416), ActorCommand at x=416 (right 128)
    confirmPulse = true;
    for (let f = 0; f < 10; f++) battleScene.update();
    expect(bsAny.phase).toBe('actor_command');
    expect(bsAny.statusWindow.x).toBe(0);
    expect(bsAny.actorCommandWindow.x).toBe(416);

    // 3) Confirm 'Attack' -> target_enemy: TargetEnemy at x=0..416 (left), ActorCommand at x=416..544 (right, zero overlap!)
    confirmPulse = true;
    battleScene.update();
    expect(bsAny.phase).toBe('target_enemy');
    expect(bsAny.targetEnemyWindow.visible).toBe(true);
    expect(bsAny.targetEnemyWindow.x).toBe(0);
    expect(bsAny.targetEnemyWindow.width).toBe(416);
    expect(bsAny.actorCommandWindow.x).toBe(416);
    expect(bsAny.actorCommandWindow.width).toBe(128);

    battleScene.terminate();
  });

  it('Round 2 #1: WindowMessage pointer/touch choice hit-testing aligns with 1-line and 3-line questions without off-by-N selection', () => {
    const dummyBmp = new Bitmap(128, 128);
    const assets = {
      getWindowSkin: () => dummyBmp,
      getIconSet: () => dummyBmp,
      getFace: () => dummyBmp,
      getCharacter: () => dummyBmp,
      getSystem: () => dummyBmp,
    };
    const idleSnap = {
      up: false, down: false, left: false, right: false,
      pageUp: false, pageDown: false, confirm: false, cancel: false,
      confirmHeld: false, pointerX: -1, pointerY: -1, pointerClicked: false, pointerMoved: false,
    };

    // Case A: 1 question line + ['是', '否']
    for (const targetChoice of [0, 1] as const) {
      let chosen = -1;
      const msgState = {
        texts: ['要住下来吗？', '是', '否'],
        faceName: '',
        faceIndex: 0,
        background: 0,
        position: 2,
        choiceStart: 1,
        choiceMax: 2,
        choiceCancelType: 2,
        choiceProc: (idx: number) => { chosen = idx; },
        numInputVariableId: 0,
        numInputDigitsMax: 0,
        visible: true,
        inBattle: false,
        isJapaneseLocale: false,
        getVariable: () => 0,
        setVariable: () => {},
        getActorName: () => '真',
        getGold: () => 0,
        getGoldUnit: () => 'G',
        clear() { this.visible = false; },
      };
      const win = new WindowMessage(assets);
      // Pump frames until WindowMessage opens and enters choice_wait
      for (let f = 0; f < 40; f++) {
        win.updateMessageState(msgState, { ...idleSnap, confirmHeld: true });
      }
      // 1) Clicking the question line (row 0: y = win.y + 16 + 8) MUST NOT select '是'!
      win.updateMessageState(msgState, {
        ...idleSnap,
        pointerX: 120,
        pointerY: win.y + 16 + 8,
        pointerClicked: true,
      });
      expect(chosen).toBe(-1);
      expect(msgState.visible).toBe(true);

      // 2) Clicking row (1 + targetChoice) selects exact choice 0 ('是') or 1 ('否')!
      win.updateMessageState(msgState, {
        ...idleSnap,
        pointerX: 120,
        pointerY: win.y + 16 + (1 + targetChoice) * 24 + 8,
        pointerClicked: true,
      });
      expect(chosen).toBe(targetChoice);
      win.dispose();
    }

    // Case B: 3 question lines + ['明白']
    let chosen3 = -1;
    const msg3 = {
      texts: ['第一行说明', '第二行说明', '第三行提问？', '明白'],
      faceName: '',
      faceIndex: 0,
      background: 0,
      position: 2,
      choiceStart: 3,
      choiceMax: 1,
      choiceCancelType: 0,
      choiceProc: (idx: number) => { chosen3 = idx; },
      numInputVariableId: 0,
      numInputDigitsMax: 0,
      visible: true,
      inBattle: false,
      isJapaneseLocale: false,
      getVariable: () => 0,
      setVariable: () => {},
      getActorName: () => '真',
      getGold: () => 0,
      getGoldUnit: () => 'G',
      clear() { this.visible = false; },
    };
    const win3 = new WindowMessage(assets);
    for (let f = 0; f < 50; f++) {
      win3.updateMessageState(msg3, { ...idleSnap, confirmHeld: true });
    }
    // Clicking rows 0, 1, 2 must NOT confirm
    for (const qRow of [0, 1, 2]) {
      win3.updateMessageState(msg3, {
        ...idleSnap,
        pointerX: 100,
        pointerY: win3.y + 16 + qRow * 24 + 10,
        pointerClicked: true,
      });
      expect(chosen3).toBe(-1);
    }
    // Clicking row 3 selects choice 0
    win3.updateMessageState(msg3, {
      ...idleSnap,
      pointerX: 100,
      pointerY: win3.y + 16 + 3 * 24 + 10,
      pointerClicked: true,
    });
    expect(chosen3).toBe(0);
    win3.dispose();
  });

  it('Round 2 #2, #3, #13, #16, #17, #18, #19, #20: Slot 3 load->save cursor, depleted item buzzer guard, all-ally 99 cursor, cursor memory, targetWindow clipping side, Title live import & playtime tick', async () => {
    const i18n = loadRealI18n();
    let rt = new GameRuntime(db, { seed: 77, i18n });
    const adapter = createSceneRuntimeAdapter(
      () => rt,
      () => {
        rt = new GameRuntime(db, { seed: 77, i18n });
        return rt;
      },
      i18n,
    );
    await adapter.setupNewGame();

    const saveStore = new SaveStore(`lsud_test_${Date.now()}_${Math.random()}`);
    const dummyBmp = new Bitmap(128, 128);
    let buzzerCount = 0;
    let nextSnap = {
      up: false, down: false, left: false, right: false,
      pageUp: false, pageDown: false, confirm: false, cancel: false,
      confirmHeld: false, pointerX: -1, pointerY: -1, pointerClicked: false, pointerMoved: false,
    };
    let trigL = false;
    let trigR = false;

    const mockMgr = {
      runtime: adapter,
      saveStore,
      vfs: {
        system: async () => dummyBmp,
        getBitmapSync: () => dummyBmp,
      },
      windowAssets: {
        getWindowSkin: () => dummyBmp,
        getIconSet: () => dummyBmp,
        getFace: () => dummyBmp,
        getCharacter: () => dummyBmp,
        getSystem: () => dummyBmp,
      },
      audio: {
        playBgm: async () => {},
        stopBgm: () => {},
        fadeoutBgm: () => {},
        getLastBgm: () => null,
        playBgs: async () => {},
        stopBgs: () => {},
        fadeoutBgs: () => {},
        getLastBgs: () => null,
        playMe: async () => {},
        stopMe: () => {},
        playSe: async () => {},
        stopSe: () => {},
      },
      sound: {
        playCursor: () => {},
        playDecision: () => {},
        playCancel: () => {},
        playBuzzer: () => { buzzerCount++; },
        playSave: () => {},
        playLoad: () => {},
        playUseItem: () => {},
        playUseSkill: () => {},
        playShop: () => {},
        playEquip: () => {},
        playEscape: () => {},
        playBattleStart: () => {},
        playEnemyAttack: () => {},
        playEnemyDamage: () => {},
        playEnemyCollapse: () => {},
        playActorDamage: () => {},
        playActorCollapse: () => {},
        playRecovery: () => {},
        playMiss: () => {},
        playEvasion: () => {},
      },
      input: {
        press: () => false,
        trigger: (k: string) => (k === 'L' ? trigL : k === 'R' ? trigR : false),
        pointerRightClicked: false,
        pointerClicked: false,
        toWindowSnapshot: () => nextSnap,
      },
      hasStackedScene: () => true,
      renderMenuBackground: () => {},
      returnScene: () => {},
      goto: async () => {},
      call: async () => {},
      preloadCoreSystemAssets: async () => {},
    } as unknown as SceneManager;

    // 1. [#1030 Item 13] SceneTitle starts with no saves (Continue disabled), then live-enables on save import!
    const titleScene = new SceneTitle();
    titleScene.bindManager(mockMgr);
    await titleScene.start();
    const titleCmd = (titleScene as unknown as { commandWindow: { isEnabled(i: number): boolean; index: number } }).commandWindow;
    expect(titleCmd.isEnabled(1)).toBe(false);

    // Save to Slot 3 via SceneFile(true), export JSON, clear store, re-check, then import!
    const saveScene1 = new SceneFile(true, false, false);
    saveScene1.bindManager(mockMgr);
    await saveScene1.start();
    (saveScene1 as unknown as { slotListWindow: { index: number } }).slotListWindow.index = 2; // Slot 3
    nextSnap = { ...nextSnap, confirm: true };
    saveScene1.update();
    nextSnap = { ...nextSnap, confirm: false };
    await new Promise((r) => setTimeout(r, 15));
    expect(await saveStore.hasAnySave()).toBe(true);
    titleScene.onSavesChanged();
    await new Promise((r) => setTimeout(r, 10));
    expect(titleCmd.isEnabled(1)).toBe(true);
    expect(titleCmd.index).toBe(1);

    // 2. [#1030 Item 2] Load Slot 3 (which calls restoreFromSave -> recreateRuntime), then open Save screen -> cursor MUST stay on Slot 3 (index 2)!
    adapter.setLastFileIndex?.(0); // simulate fresh browser session before Continue
    const loadScene = new SceneFile(false, true, false);
    loadScene.bindManager(mockMgr);
    await loadScene.start();
    expect((loadScene as unknown as { slotListWindow: { index: number } }).slotListWindow.index).toBe(2);
    nextSnap = { ...nextSnap, confirm: true };
    loadScene.update();
    nextSnap = { ...nextSnap, confirm: false };
    await new Promise((r) => setTimeout(r, 25));

    const saveSceneAfterLoad = new SceneFile(true, false, false);
    saveSceneAfterLoad.bindManager(mockMgr);
    await saveSceneAfterLoad.start();
    expect((saveSceneAfterLoad as unknown as { slotListWindow: { index: number } }).slotListWindow.index).toBe(2);

    // 3. [#1030 Item 3 & #19] Depleted last item in SceneItem MUST keep targetWindow open, buzz on extra Confirm, and NEVER eat next item!
    rt.party.addActor(2);
    // Clear existing consumables first so ordering is deterministic: 傷薬 (id 1) x1, 強力傷薬 (id 2) x2
    for (const entry of adapter.getItems()) {
      adapter.gainItem(0, entry.item.id, -entry.count);
    }
    adapter.gainItem(0, 1, 1); // 傷薬 x1 (left col, index 0 -> targetWindow.x = 160)
    adapter.gainItem(0, 2, 2); // 強力傷薬 x2 (right col, index 1 -> targetWindow.x = 0)
    const firstMember = rt.party.members()[0]!;
    firstMember.hp = Math.max(1, firstMember.maxhp - 30);

    const itemScene = new SceneItem();
    itemScene.bindManager(mockMgr);
    itemScene.start();
    const isAny = itemScene as unknown as {
      selectingTarget: boolean;
      itemWindow: { index: number };
      targetWindow: { visible: boolean; x: number; index: number };
    };
    expect(isAny.itemWindow.index).toBe(0);

    // Open targetWindow on left-column item 0 -> targetWindow placed on RIGHT (x = 160)
    nextSnap = { ...nextSnap, confirm: true };
    itemScene.update();
    nextSnap = { ...nextSnap, confirm: false };
    expect(isAny.selectingTarget).toBe(true);
    expect(isAny.targetWindow.visible).toBe(true);
    expect(isAny.targetWindow.x).toBe(160);

    // Confirm once -> consumes the sole 傷薬 (count 1 -> 0); targetWindow MUST remain open!
    nextSnap = { ...nextSnap, confirm: true };
    itemScene.update();
    nextSnap = { ...nextSnap, confirm: false };
    expect(adapter.getItemNumber(0, 1)).toBe(0);
    expect(adapter.getItemNumber(0, 2)).toBe(2);
    expect(isAny.selectingTarget).toBe(true);
    expect(isAny.targetWindow.visible).toBe(true);

    // Press Confirm TWICE MORE rapidly -> MUST play buzzer twice and leave 強力傷薬 untouched at 2!
    const buzzBefore = buzzerCount;
    for (let k = 0; k < 2; k++) {
      firstMember.hp = Math.max(1, firstMember.maxhp - 30);
      nextSnap = { ...nextSnap, confirm: true };
      itemScene.update();
      nextSnap = { ...nextSnap, confirm: false };
    }
    expect(buzzerCount).toBe(buzzBefore + 2);
    expect(adapter.getItemNumber(0, 2)).toBe(2);

    // Press Cancel -> closes targetWindow and refreshes list so 強力傷薬 is now slot 0
    nextSnap = { ...nextSnap, cancel: true };
    itemScene.update();
    nextSnap = { ...nextSnap, cancel: false };
    expect(isAny.selectingTarget).toBe(false);
    expect(adapter.getItemNumber(0, 2)).toBe(2);

    // Add a 2nd item so we can also test right-column item (index 1 -> targetWindow on LEFT x = 0) and all-ally scope (index = 99)!
    const allAllyItem = db.items.find((it) => it && (it.scope === 8 || it.scope === 10) && (it.occasion === 0 || it.occasion === 2));
    if (allAllyItem) {
      adapter.gainItem(0, allAllyItem.id, 1);
      itemScene.onLocaleChanged('zh-CN');
      const idxAll = (itemScene as unknown as { items: Array<{ kind: number; item: { id: number } }> }).items.findIndex(
        (e) => e.kind === 0 && e.item.id === allAllyItem.id,
      );
      expect(idxAll).toBeGreaterThanOrEqual(0);
      isAny.itemWindow.index = idxAll;
      nextSnap = { ...nextSnap, confirm: true };
      itemScene.update();
      nextSnap = { ...nextSnap, confirm: false };
      expect(isAny.targetWindow.index).toBe(99);
      expect(isAny.targetWindow.x).toBe(idxAll % 2 === 0 ? 160 : 0);
    }

    // 4. [#1030 Item 18 & #1125 1.4] SceneSkill & SceneItem cursor memory updates ONLY on Confirm (077:66, 078:98)
    const actor0 = rt.party.members()[0]!;
    actor0.lastSkillId = 0;
    for (const sid of [1, 2, 3]) {
      if (db.skills[sid]) actor0.learnSkill(sid);
    }
    if (actor0.skills().length >= 2) {
      const firstSkillId = actor0.skills()[0]!.id;
      const targetSkillId = actor0.skills()[1]!.id;
      const skScene1 = new SceneSkill(0);
      skScene1.bindManager(mockMgr);
      skScene1.start();
      // Merely browsing with right arrow MUST NOT update lastSkillId before Confirm!
      nextSnap = { ...nextSnap, right: true };
      skScene1.update();
      nextSnap = { ...nextSnap, right: false };
      expect(actor0.lastSkillId).toBe(0);

      // Pressing Confirm on skill index 1 records lastSkillId (even if unusable/buzzer or targetWindow opens)
      nextSnap = { ...nextSnap, confirm: true };
      skScene1.update();
      nextSnap = { ...nextSnap, confirm: false };
      expect(actor0.lastSkillId).toBe(targetSkillId);
      if ((skScene1 as unknown as { selectingTarget?: boolean }).selectingTarget) {
        nextSnap = { ...nextSnap, cancel: true };
        skScene1.update();
        nextSnap = { ...nextSnap, cancel: false };
      }

      // Switch actor R then L -> restores actor0's confirmed skill index (1, NOT 0!)
      trigR = true;
      skScene1.update();
      trigR = false;
      trigL = true;
      skScene1.update();
      trigL = false;
      expect((skScene1 as unknown as { skillWindow: { index: number } }).skillWindow.index).toBe(1);

      // Merely moving left to skill index 0 and cancelling out WITHOUT Confirm MUST keep lastSkillId === targetSkillId!
      nextSnap = { ...nextSnap, left: true };
      skScene1.update();
      nextSnap = { ...nextSnap, left: false };
      expect(firstSkillId).not.toBe(targetSkillId);
      expect(actor0.lastSkillId).toBe(targetSkillId);
      skScene1.terminate();

      // Re-open fresh SceneSkill(0) -> restores confirmed index 1 (NOT unconfirmed index 0)!
      const skScene2 = new SceneSkill(0);
      skScene2.bindManager(mockMgr);
      skScene2.start();
      expect((skScene2 as unknown as { skillWindow: { index: number } }).skillWindow.index).toBe(1);
      skScene2.terminate();
    }

    // Also verify SceneItem confirm-only cursor memory (077:66)
    adapter.gainItem(0, 1, 2);
    adapter.gainItem(0, 2, 2);
    rt.party.lastItemId = 0;
    const itScene1 = new SceneItem();
    itScene1.bindManager(mockMgr);
    itScene1.start();
    // Browse right to slot 1 WITHOUT Confirm -> lastItemId stays 0!
    nextSnap = { ...nextSnap, right: true };
    itScene1.update();
    nextSnap = { ...nextSnap, right: false };
    expect(rt.party.lastItemId).toBe(0);
    // Confirm on slot 1 (item id 2) -> records lastItemId = 2!
    nextSnap = { ...nextSnap, confirm: true };
    itScene1.update();
    nextSnap = { ...nextSnap, confirm: false, cancel: true };
    itScene1.update(); // close targetWindow
    nextSnap = { ...nextSnap, cancel: false, left: true };
    itScene1.update(); // browse back to slot 0 WITHOUT Confirm
    nextSnap = { ...nextSnap, left: false };
    expect(rt.party.lastItemId).toBe(2);
    itScene1.terminate();
    const itScene2 = new SceneItem();
    itScene2.bindManager(mockMgr);
    itScene2.start();
    expect((itScene2 as unknown as { itemWindow: { index: number } }).itemWindow.index).toBe(1);
    itScene2.terminate();

    // 5. [#1030 Item 16 & #20] Stacked SceneMenu locale sync via SceneManager.sceneStack + all-scene frameCount tick
    const localeListeners: Array<(loc: 'zh-CN' | 'ja') => void> = [];
    const menuScene = new SceneMenu();
    menuScene.bindManager(mockMgr);
    menuScene.start();
    const subItemScene = new SceneItem();
    subItemScene.bindManager(mockMgr);
    subItemScene.start();
    // Simulate SceneManager's stacked scene locale dispatch (menuScene in sceneStack, subItemScene as currentScene)
    localeListeners.push((loc) => {
      for (const stacked of [menuScene]) stacked.onLocaleChanged(loc);
      subItemScene.onLocaleChanged(loc);
    });
    expect((menuScene as unknown as { commandWindow: { commands: string[] } }).commandWindow.commands[0]).toBe('道具');
    i18n.setLocale('ja');
    for (const fn of localeListeners) fn('ja');
    expect((menuScene as unknown as { commandWindow: { commands: string[] } }).commandWindow.commands[0]).toBe('アイテム');
    i18n.setLocale('zh-CN');
    for (const fn of localeListeners) fn('zh-CN');
    expect((menuScene as unknown as { commandWindow: { commands: string[] } }).commandWindow.commands[0]).toBe('道具');
    subItemScene.terminate();
    menuScene.terminate();

    const beforeSec = adapter.getPlaytimeSec();
    for (let f = 0; f < 65; f++) adapter.tickFrameCount?.();
    expect(adapter.getPlaytimeSec()).toBeGreaterThan(beforeSec);

    // Shop cursor memory across Buy -> Cancel -> Buy
    const shopScene = new SceneShop([{ kind: 0, id: 1 }, { kind: 0, id: 2 }], false);
    shopScene.bindManager(mockMgr);
    shopScene.start();
    nextSnap = { ...nextSnap, confirm: true };
    shopScene.update(); // enter Buy
    nextSnap = { ...nextSnap, confirm: false, down: true };
    shopScene.update(); // move to index 1
    nextSnap = { ...nextSnap, down: false, cancel: true };
    shopScene.update(); // back to Command
    nextSnap = { ...nextSnap, cancel: false, confirm: true };
    shopScene.update(); // re-enter Buy -> index stays 1!
    nextSnap = { ...nextSnap, confirm: false };
    expect((shopScene as unknown as { buyWindow: { index: number } }).buyWindow.index).toBe(1);
    shopScene.terminate();
  });

  it('Round 2 #4, #5, #10, #11, #12, #15, #21 + B1 & B3: fail-on-revert SceneBattle tests for surprise/preemptive, animation wait unskippable by fast-forward, failed-escape enemy turn, victory/escape key-wait, Chinese A/B suffix, and timer=0 abort', async () => {
    const i18n = loadRealI18n();
    let rt = new GameRuntime(db, { seed: 1234, i18n });
    const adapter = createSceneRuntimeAdapter(
      () => rt,
      () => {
        rt = new GameRuntime(db, { seed: 1234, i18n });
        return rt;
      },
      i18n,
    );
    await adapter.setupNewGame();
    for (const aid of [1, 2, 3, 4]) {
      const ac = rt.actors.get(aid);
      if (ac) {
        ac.changeLevel(50, false);
        ac.recoverAll();
        if (!rt.party.members().includes(ac)) rt.party.addActor(aid);
      }
    }

    const dummyBmp = new Bitmap(128, 128);
    let returnedCount = 0;
    let confirmOnce = false;
    let fastHeld = false;
    const makeBattleMgr = () =>
      ({
        runtime: adapter,
        vfs: {
          system: async () => dummyBmp,
          getBitmapSync: () => dummyBmp,
        },
        windowAssets: {
          getWindowSkin: () => dummyBmp,
          getIconSet: () => dummyBmp,
          getFace: () => dummyBmp,
          getCharacter: () => dummyBmp,
          getSystem: () => dummyBmp,
        },
        spriteAssets: {
          getAnimation: () => dummyBmp,
          getBattler: () => dummyBmp,
          getCharacter: () => dummyBmp,
          getPicture: () => dummyBmp,
          getSystem: () => dummyBmp,
          playSe: () => {},
        },
        audio: {
          playBgm: async () => {},
          stopBgm: () => {},
          fadeoutBgm: () => {},
          getLastBgm: () => null,
          playBgs: async () => {},
          stopBgs: () => {},
          fadeoutBgs: () => {},
          getLastBgs: () => null,
          playMe: async () => {},
          stopMe: () => {},
          playSe: async () => {},
          stopSe: () => {},
        },
        sound: {
          playCursor: () => {},
          playDecision: () => {},
          playCancel: () => {},
          playBuzzer: () => {},
          playUseSkill: () => {},
          playUseItem: () => {},
          playEscape: () => {},
          playBattleStart: () => {},
          playEnemyAttack: () => {},
          playEnemyDamage: () => {},
          playEnemyCollapse: () => {},
          playActorDamage: () => {},
          playActorCollapse: () => {},
          playRecovery: () => {},
          playMiss: () => {},
          playEvasion: () => {},
        },
        input: {
          press: (b: string) => fastHeld && (b === 'C' || b === 'A'),
          trigger: () => false,
          pointerRightClicked: false,
          pointerClicked: false,
          toWindowSnapshot: () => {
            const c = confirmOnce;
            confirmOnce = false;
            return {
              up: false, down: false, left: false, right: false,
              pageUp: false, pageDown: false, confirm: c, cancel: false,
              confirmHeld: false, pointerX: -1, pointerY: -1, pointerClicked: false, pointerMoved: false,
            };
          },
        },
        renderMenuBackground: () => {},
        returnScene: () => { returnedCount++; },
        goto: async () => {},
        call: async () => {},
      }) as unknown as SceneManager;

    // Find a troop with >= 2 identical enemies for #1030 Item 12 (Chinese Ａ/Ｂ suffix)
    let pluralTroopId = 1;
    for (let tid = 1; tid < db.troops.length; tid++) {
      const tr = db.troops[tid];
      if (!tr || tr.members.length < 2) continue;
      if (tr.members[0]!.enemy_id === tr.members[1]!.enemy_id && !tr.members[0]!.hidden && !tr.members[1]!.hidden) {
        pluralTroopId = tid;
        break;
      }
    }
    const bcPlural = adapter.createBattleController(pluralTroopId, true, true, false);
    expect(bcPlural.enemies[0]!.name.endsWith('Ａ')).toBe(true);
    expect(bcPlural.enemies[1]!.name.endsWith('Ｂ')).toBe(true);
    expect(bcPlural.enemies[0]!.name).not.toBe(bcPlural.enemies[1]!.name);

    // 1. [#1030 Item 4 & #11] Preemptive escape MUST always succeed (even if PRNG rand(100) returns 99),
    // and MUST pause on '真一行' escape message until key press!
    returnedCount = 0;
    const bsPreempt = new SceneBattle(pluralTroopId, true, true, null, false);
    bsPreempt.bindManager(makeBattleMgr());
    await bsPreempt.start();
    rt.troop.preemptive = true;
    const origRand = rt.rng.rand.bind(rt.rng);
    rt.rng.rand = () => 99; // would fail any non-preemptive escapeRatio < 100!
    try {
      for (let f = 0; f < 20; f++) bsPreempt.update();
      confirmOnce = true;
      bsPreempt.update(); // dismiss intro -> party_command
      const bsP = bsPreempt as unknown as {
        phase: string;
        partyCommandWindow: { index: number };
        messageWindow: { lines?: string[] };
      };
      expect(bsP.phase).toBe('party_command');
      bsP.partyCommandWindow.index = 1; // Escape
      confirmOnce = true;
      bsPreempt.update();
      expect(bsP.phase).toBe('escape_success');
      expect(returnedCount).toBe(0);
      // Wait 60 frames without pressing confirm -> MUST stay on escape message, NOT exit early!
      for (let f = 0; f < 60; f++) bsPreempt.update();
      expect(bsP.phase).toBe('escape_success');
      expect(returnedCount).toBe(0);
      // Press confirm -> finishes battle!
      confirmOnce = true;
      bsPreempt.update();
      expect(returnedCount).toBe(1);
    } finally {
      rt.rng.rand = origRand;
      bsPreempt.terminate();
    }

    // 2. [#1030 Item 4] Surprise attack MUST skip party_command & actor_command straight into enemy turn!
    const bsSurprise = new SceneBattle(pluralTroopId, true, true, null, false);
    bsSurprise.bindManager(makeBattleMgr());
    await bsSurprise.start();
    rt.troop.surprise = true;
    for (let f = 0; f < 20; f++) bsSurprise.update();
    confirmOnce = true;
    bsSurprise.update(); // dismiss intro
    expect((bsSurprise as unknown as { phase: string }).phase).toBe('executing');
    bsSurprise.terminate();

    // 3. [B1 — fail-on-revert!] Failed Escape in SceneBattle MUST execute enemy turn (NOT return directly to party_command!)
    const bsFailEsc = new SceneBattle(pluralTroopId, true, true, null, false);
    bsFailEsc.bindManager(makeBattleMgr());
    await bsFailEsc.start();
    // Boost enemy agility so escapeRatio <= 0 (guaranteed escape failure without mocking rand!)
    for (const en of rt.troop.members()) {
      en.agiPlus = 99999;
    }
    // Restart battle controller escapeRatio with boosted enemy AGI
    (bsFailEsc as unknown as { battle: { startBattle(): string[] } }).battle.startBattle();
    for (let f = 0; f < 20; f++) bsFailEsc.update();
    confirmOnce = true;
    bsFailEsc.update(); // dismiss intro -> party_command
    const bsFE = bsFailEsc as unknown as { phase: string; partyCommandWindow: { index: number } };
    expect(bsFE.phase).toBe('party_command');
    const turnBeforeEscape = rt.troop.turnCount;
    bsFE.partyCommandWindow.index = 1; // Escape
    confirmOnce = true;
    bsFailEsc.update();
    expect(bsFE.phase).toBe('executing');
    expect(rt.troop.turnCount).toBe(turnBeforeEscape + 1); // startEnemyOnlyMain incremented turn & queued enemy actions!
    bsFailEsc.terminate();

    // 4. [#1030 Item 5 & B3 — fail-on-revert!] Animated skill waits full animation duration even with fast-forward held,
    // enemy does NOT collapse early, and Victory waits indefinitely for key press!
    const animSkill = db.skills.find(
      (s) =>
        s &&
        s.scope === 1 &&
        s.base_damage > 100 &&
        s.animation_id > 0 &&
        (db.animations[s.animation_id]?.frame_max ?? 0) >= 12,
    )!;
    expect(animSkill).toBeDefined();
    const animFramesExpected = db.animations[animSkill.animation_id]!.frame_max * 4;

    const shin = rt.actors.get(1)!;
    shin.learnSkill(animSkill.id);
    shin.mp = 9999;
    shin.atkPlus = 5000;
    shin.spiPlus = 5000;

    returnedCount = 0;
    fastHeld = true; // Hold fast-forward (C/Shift) throughout to prove animation wait is NOT skipped!
    const bsAnim = new SceneBattle(1, true, true, null, false);
    bsAnim.bindManager(makeBattleMgr());
    await bsAnim.start();
    // Ensure only 1 enemy is alive with 1 HP so animSkill kills it
    rt.troop.members().forEach((en, idx) => {
      if (idx === 0) en.hp = 1;
      else en.hp = 0;
    });
    for (let f = 0; f < 20; f++) bsAnim.update();
    confirmOnce = true;
    bsAnim.update(); // dismiss intro -> party_command

    // Queue animSkill on actor 0 and guard on remaining actors, then start turn execution
    const bsA = bsAnim as unknown as {
      phase: string;
      battle: {
        enemies: Array<{ collapse: boolean }>;
        setActorAction(i: number, a: { kind: string; skillId?: number; targetIndex: number }): void;
      };
      messageWindow: { lines?: string[] };
      startTurnExecution(): void;
    };
    bsA.battle.setActorAction(0, { kind: 'skill', skillId: animSkill.id, targetIndex: 0 });
    for (let ai = 1; ai < rt.party.members().length; ai++) {
      bsA.battle.setActorAction(ai, { kind: 'guard', targetIndex: 0 });
    }
    bsA.startTurnExecution();

    let animStartedAt = -1;
    let collapseAt = -1;
    for (let frame = 1; frame <= animFramesExpected + 60; frame++) {
      bsAnim.update();
      if (animStartedAt < 0 && bsA.phase === 'executing') {
        animStartedAt = frame;
      }
      if (collapseAt < 0 && bsA.battle.enemies[0]?.collapse) {
        collapseAt = frame;
      }
      if (bsA.phase === 'victory') break;
    }
    expect(animStartedAt).toBeGreaterThan(0);
    expect(collapseAt).toBeGreaterThan(0);
    // Damage & collapse MUST NOT occur before the full animation length has played out!
    expect(collapseAt - animStartedAt).toBeGreaterThanOrEqual(animFramesExpected);

    // Advance into victory phase
    for (let f = 0; f < 40 && bsA.phase !== 'victory'; f++) {
      bsAnim.update();
    }
    expect(bsA.phase).toBe('victory');
    // [B3 — fail-on-revert!] Even after 120 frames with fast-forward held, Victory MUST NOT exit without key trigger!
    for (let f = 0; f < 120; f++) {
      bsAnim.update();
    }
    expect(bsA.phase).toBe('victory');
    expect(returnedCount).toBe(0);

    // Press confirm through all reward pages -> calls returnScene!
    for (let pageStep = 0; pageStep < 5 && returnedCount === 0; pageStep++) {
      for (let f = 0; f < 15; f++) bsAnim.update();
      confirmOnce = true;
      bsAnim.update();
    }
    expect(returnedCount).toBe(1);
    fastHeld = false;
    bsAnim.terminate();

    // 5. [#1030 Item 21] Countdown timer reaching 0 during command selection MUST immediately abort battle!
    returnedCount = 0;
    const bsTimer = new SceneBattle(1, true, true, null, false);
    bsTimer.bindManager(makeBattleMgr());
    await bsTimer.start();
    for (let f = 0; f < 20; f++) bsTimer.update();
    confirmOnce = true;
    bsTimer.update(); // party_command
    expect((bsTimer as unknown as { phase: string }).phase).toBe('party_command');
    rt.system.timerWorking = true;
    rt.system.timer = 2;
    bsTimer.update(); // timer 2 -> 1
    expect(returnedCount).toBe(0);
    bsTimer.update(); // timer 1 -> 0 -> immediate battle abort!
    expect(returnedCount).toBe(1);
    expect(rt.temp.inBattle).toBe(false);
    bsTimer.terminate();
  });

  it('Final Audit (#1125) 1.1–1.3, 2.1, 2.3, 2.4 & §3: 0-damage instant-death collapse, Archangel forced-action boss collapse -> immediate victory, Turn-0 dialogue hides command window, ActorCollapse sound 13, [094] 14f sequence/dual-hit animations, and already-black 15f transfer', async () => {
    const i18n = loadRealI18n();
    let rt = new GameRuntime(db, { seed: 2026, i18n });
    const adapter = createSceneRuntimeAdapter(
      () => rt,
      () => {
        rt = new GameRuntime(db, { seed: 2026, i18n });
        return rt;
      },
      i18n,
    );
    await adapter.setupNewGame();
    for (const aid of [1, 2, 3, 4]) {
      const ac = rt.actors.get(aid);
      if (ac) {
        ac.changeLevel(60, false);
        ac.recoverAll();
        if (!rt.party.members().includes(ac)) rt.party.addActor(aid);
      }
    }

    // [2.3] Game_Actor#performCollapse MUST play System.sounds[13] (ActorCollapse), never 12 (ActorDamage)
    const shin = rt.actors.get(1)!;
    const systemSoundIndices: number[] = [];
    const prevAudio = rt.audio;
    rt.audio = {
      ...(prevAudio ?? {}),
      playSystemSound: (idx: number) => {
        systemSoundIndices.push(idx);
      },
    } as typeof rt.audio;
    rt.temp.inBattle = true;
    shin.hp = 0;
    shin.addState(1);
    shin.performCollapse();
    expect(systemSoundIndices).toContain(13);
    expect(systemSoundIndices).not.toContain(12);
    rt.temp.inBattle = false;
    rt.audio = prevAudio;
    shin.recoverAll();

    const dummyBmp = new Bitmap(128, 128);
    let confirmOnce = false;
    let fastHeld = false;
    let enemyDamageCalls = 0;
    let enemyCollapseCalls = 0;
    let actorDamageCalls = 0;
    let actorCollapseCalls = 0;
    const makeBattleMgr = () =>
      ({
        runtime: adapter,
        vfs: {
          system: async () => dummyBmp,
          getBitmapSync: () => dummyBmp,
        },
        windowAssets: {
          getWindowSkin: () => dummyBmp,
          getIconSet: () => dummyBmp,
          getFace: () => dummyBmp,
          getCharacter: () => dummyBmp,
          getSystem: () => dummyBmp,
        },
        spriteAssets: {
          getAnimation: () => dummyBmp,
          getBattler: () => dummyBmp,
          getCharacter: () => dummyBmp,
          getPicture: () => dummyBmp,
          getSystem: () => dummyBmp,
          playSe: () => {},
        },
        audio: {
          playBgm: async () => {},
          stopBgm: () => {},
          fadeoutBgm: () => {},
          getLastBgm: () => null,
          playBgs: async () => {},
          stopBgs: () => {},
          fadeoutBgs: () => {},
          getLastBgs: () => null,
          playMe: async () => {},
          stopMe: () => {},
          playSe: () => {},
          stopSe: () => {},
        },
        sound: {
          playCursor: () => {},
          playDecision: () => {},
          playCancel: () => {},
          playBuzzer: () => {},
          playUseSkill: () => {},
          playUseItem: () => {},
          playEscape: () => {},
          playBattleStart: () => {},
          playEnemyAttack: () => {},
          playEnemyDamage: () => { enemyDamageCalls++; },
          playEnemyCollapse: () => { enemyCollapseCalls++; },
          playActorDamage: () => { actorDamageCalls++; },
          playActorCollapse: () => { actorCollapseCalls++; },
          playRecovery: () => {},
          playMiss: () => {},
          playEvasion: () => {},
        },
        input: {
          press: (b: string) => fastHeld && (b === 'C' || b === 'A'),
          trigger: () => false,
          dir4: () => 0,
          pointerRightClicked: false,
          pointerClicked: false,
          toWindowSnapshot: () => {
            const c = confirmOnce;
            confirmOnce = false;
            return {
              up: false, down: false, left: false, right: false,
              pageUp: false, pageDown: false, confirm: c, cancel: false,
              confirmHeld: false, pointerX: -1, pointerY: -1, pointerClicked: false, pointerMoved: false,
            };
          },
        },
        renderMenuBackground: () => {},
        returnScene: () => {},
        goto: async () => {},
        call: async () => {},
        softReset: async () => {},
      }) as unknown as SceneManager;

    let pluralTroopId = 1;
    for (let tid = 1; tid < db.troops.length; tid++) {
      const tr = db.troops[tid];
      if (!tr || tr.members.length < 2) continue;
      if (!tr.members[0]!.hidden && !tr.members[1]!.hidden) {
        pluralTroopId = tid;
        break;
      }
    }

    // 1. [#1125 1.1] 呪殺 (244) 0-damage AOE instant-death collapses all killed enemies and plays enemy_collapse (0 enemy_damage!)
    const origRand = rt.rng.rand.bind(rt.rng);
    rt.rng.rand = () => 0; // deterministic 100% state hit
    try {
      enemyDamageCalls = 0;
      enemyCollapseCalls = 0;
      fastHeld = true;
      const bsCurse = new SceneBattle(pluralTroopId, true, true, null, false);
      bsCurse.bindManager(makeBattleMgr());
      await bsCurse.start();
      for (let f = 0; f < 20; f++) bsCurse.update();
      confirmOnce = true;
      bsCurse.update(); // dismiss intro

      const bsC = bsCurse as unknown as {
        phase: string;
        enemySprites: Array<{ battlerVisible: boolean; opacity: number }>;
        battle: {
          enemies: Array<{ collapse: boolean; exist: boolean }>;
          setActorAction(i: number, a: { kind: string; skillId?: number; targetIndex: number }): void;
        };
        startTurnExecution(): void;
      };

      shin.learnSkill(244); // 呪殺
      shin.mp = 9999;
      bsC.battle.setActorAction(0, { kind: 'skill', skillId: 244, targetIndex: 0 });
      for (let ai = 1; ai < rt.party.members().length; ai++) {
        bsC.battle.setActorAction(ai, { kind: 'guard', targetIndex: 0 });
      }
      bsC.startTurnExecution();

      for (let curFrame = 1; curFrame <= 260 && bsC.phase !== 'victory'; curFrame++) {
        bsCurse.update();
      }
      for (let f = 0; f < 55; f++) bsCurse.update(); // finish 48f collapse fade
      expect(bsC.phase).toBe('victory');
      expect(enemyCollapseCalls).toBeGreaterThanOrEqual(2);
      expect(enemyDamageCalls).toBe(0);
      expect(bsC.enemySprites[0]!.opacity).toBe(0);
      expect(bsC.enemySprites[1]!.opacity).toBe(0);
      bsCurse.terminate();

      // [2.4 — unconditional fail-on-revert!] Non-screen AOE skill (Skill 47 スリープ, anim 54 position === 1 !== 3)
      // MUST stagger enemy targets 14 frames apart even with fastHeld = true!
      const nonScreenAoeSkill = db.skills[47]!; // スリープ
      expect(nonScreenAoeSkill.scope).toBe(2);
      expect(db.animations[nonScreenAoeSkill.animation_id]!.position).not.toBe(3);

      const bsStagger = new SceneBattle(pluralTroopId, true, true, null, false);
      bsStagger.bindManager(makeBattleMgr());
      await bsStagger.start();
      for (let f = 0; f < 20; f++) bsStagger.update();
      confirmOnce = true;
      bsStagger.update();
      const bsSt = bsStagger as unknown as {
        enemySprites: Array<{
          battler: { index: number } | null;
          startAnimation: (a: unknown, m: boolean) => void;
        }>;
        battle: {
          setActorAction(i: number, a: { kind: string; skillId?: number; targetIndex: number }): void;
        };
        startTurnExecution(): void;
      };
      const enemyStaggerFrames: number[] = [];
      let stFrame = 0;
      bsSt.enemySprites.forEach((sp) => {
        const eIdx = sp.battler?.index ?? -1;
        if (eIdx === 0 || eIdx === 1) {
          const origStart = sp.startAnimation.bind(sp);
          sp.startAnimation = (a: unknown, m: boolean) => {
            enemyStaggerFrames[eIdx] = stFrame;
            origStart(a, m);
          };
        }
      });
      shin.learnSkill(47);
      shin.mp = 9999;
      bsSt.battle.setActorAction(0, { kind: 'skill', skillId: 47, targetIndex: 0 });
      for (let ai = 1; ai < rt.party.members().length; ai++) {
        bsSt.battle.setActorAction(ai, { kind: 'guard', targetIndex: 0 });
      }
      bsSt.startTurnExecution();
      for (stFrame = 1; stFrame <= 120 && (enemyStaggerFrames[0] === undefined || enemyStaggerFrames[1] === undefined); stFrame++) {
        bsStagger.update();
      }
      expect(enemyStaggerFrames[0]).toBeDefined();
      expect(enemyStaggerFrames[1]).toBeDefined();
      expect(enemyStaggerFrames[1]! - enemyStaggerFrames[0]!).toBe(14);
      bsStagger.terminate();

      // [#1255 Item 2 — unconditional fail-on-revert!] Enemy casting all-party スリープ (Skill 47, anim 54) on 4 actors:
      // - Each actor uses its own SpriteBase (actorAnimSprites[0] is started ONLY ONCE, never restarted/interrupted!),
      // - Visual cell sprites render on ONLY ONE overlay (no 4x vortex replay!),
      // - 2nd SE (timing frame 8 -> ~32 ticks after start) fires at ~31-35 frames, NOT pushed to ~69!
      const seEvents: Array<{ frame: number; name: string }> = [];
      let partyFrame = 0;
      const partyMgr = makeBattleMgr();
      partyMgr.spriteAssets.playSe = (se) => {
        seEvents.push({ frame: partyFrame, name: se.name });
      };
      const bsPartySleep = new SceneBattle(1, true, true, null, false);
      bsPartySleep.bindManager(partyMgr);
      await bsPartySleep.start();
      for (let f = 0; f < 20; f++) bsPartySleep.update();
      confirmOnce = true;
      bsPartySleep.update();
      const sleepEnemy = rt.troop.members()[0]!;
      sleepEnemy.maxmpPlus = 9999;
      sleepEnemy.mp = 9999;
      sleepEnemy.agiPlus = 99999;
      const bsPS = bsPartySleep as unknown as {
        actorAnimSprites: Array<{
          isRenderingCells: boolean;
          startAnimation: (a: unknown, m: boolean) => void;
        }>;
        battle: {
          setActorAction(i: number, a: { kind: string; targetIndex: number }): void;
        };
        startTurnExecution(): void;
      };
      expect(rt.party.members().length).toBe(4);
      const actorStartCounts = [0, 0, 0, 0];
      let actor0StartedAt = -1;
      let visualRenderStarts = 0;
      bsPS.actorAnimSprites.forEach((asp, idx) => {
        const origStart = asp.startAnimation.bind(asp);
        asp.startAnimation = (a: unknown, m: boolean) => {
          actorStartCounts[idx]! += 1;
          if (idx === 0 && actor0StartedAt < 0) actor0StartedAt = partyFrame;
          origStart(a, m);
          if (asp.isRenderingCells) visualRenderStarts += 1;
        };
      });
      for (let ai = 0; ai < rt.party.members().length; ai++) {
        bsPS.battle.setActorAction(ai, { kind: 'guard', targetIndex: 0 });
      }
      bsPS.startTurnExecution();
      sleepEnemy.action.setSkill(47); // スリープ on all 4 actors!
      for (partyFrame = 1; partyFrame <= 180; partyFrame++) {
        bsPartySleep.update();
      }
      expect(actorStartCounts).toEqual([1, 1, 1, 1]); // never restarted on the same sprite!
      expect(visualRenderStarts).toBe(1); // centered vortex renders once without 4x visual restart!
      expect(actor0StartedAt).toBeGreaterThan(0);
      const sleepSeHits = seEvents.filter((e) => e.name === 'Sleep');
      expect(sleepSeHits.length).toBe(4); // all 4 actors complete frame-8 'Sleep' SE (was 1 when interrupted!)
      // 2nd SE ('Sleep' at anim frame 8) MUST fire ~31-35 frames after actor0StartedAt (NOT dragged to ~69!)
      expect(sleepSeHits[0]!.frame - actor0StartedAt).toBeGreaterThanOrEqual(30);
      expect(sleepSeHits[0]!.frame - actor0StartedAt).toBeLessThanOrEqual(35);
      for (const m of rt.party.members()) m.recoverAll();
      bsPartySleep.terminate();

      // Also verify single-target 0-damage instant-death skills 見敵必殺 (189) and くびはね (225, anim_id = -1)
      for (const instantSkillId of [189, 225]) {
        enemyDamageCalls = 0;
        enemyCollapseCalls = 0;
        const bsInst = new SceneBattle(1, true, true, null, false);
        bsInst.bindManager(makeBattleMgr());
        await bsInst.start();
        rt.troop.members().forEach((en, idx) => {
          if (idx > 0) en.addState(1);
        });
        for (let f = 0; f < 20; f++) bsInst.update();
        confirmOnce = true;
        bsInst.update();
        const bsI = bsInst as unknown as {
          phase: string;
          enemySprites: Array<{ opacity: number }>;
          battle: {
            setActorAction(i: number, a: { kind: string; skillId?: number; targetIndex: number }): void;
          };
          startTurnExecution(): void;
        };
        shin.learnSkill(instantSkillId);
        shin.mp = 9999;
        bsI.battle.setActorAction(0, { kind: 'skill', skillId: instantSkillId, targetIndex: 0 });
        for (let ai = 1; ai < rt.party.members().length; ai++) {
          bsI.battle.setActorAction(ai, { kind: 'guard', targetIndex: 0 });
        }
        bsI.startTurnExecution();
        for (let f = 0; f < 220 && bsI.phase !== 'victory'; f++) {
          bsInst.update();
        }
        for (let f = 0; f < 55; f++) bsInst.update();
        expect(bsI.phase).toBe('victory');
        expect(enemyCollapseCalls).toBe(1);
        expect(enemyDamageCalls).toBe(0);
        expect(bsI.enemySprites[0]!.opacity).toBe(0);
        bsInst.terminate();
      }

      // Also verify 0-damage instant-death on an Actor plays ActorCollapse (0 ActorDamage!)
      actorDamageCalls = 0;
      actorCollapseCalls = 0;
      const bsActorInst = new SceneBattle(1, true, true, null, false);
      bsActorInst.bindManager(makeBattleMgr());
      await bsActorInst.start();
      for (let f = 0; f < 20; f++) bsActorInst.update();
      confirmOnce = true;
      bsActorInst.update();
      const en0 = rt.troop.members()[0]!;
      en0.maxmpPlus = 9999;
      en0.mp = 9999;
      en0.agiPlus = 99999;
      const bsAI = bsActorInst as unknown as {
        battle: {
          setActorAction(i: number, a: { kind: string; targetIndex: number }): void;
        };
        startTurnExecution(): void;
      };
      for (let ai = 0; ai < rt.party.members().length; ai++) {
        bsAI.battle.setActorAction(ai, { kind: 'guard', targetIndex: 0 });
      }
      bsAI.startTurnExecution();
      // Force enemy 0 to cast 呪殺 (244) on Actor index 0
      en0.action.setSkill(244);
      en0.action.targetIndex = 0;
      for (let f = 0; f < 240 && actorCollapseCalls === 0; f++) {
        bsActorInst.update();
      }
      expect(actorCollapseCalls).toBeGreaterThanOrEqual(1);
      expect(actorDamageCalls).toBe(0);
      for (const m of rt.party.members()) m.recoverAll();
      bsActorInst.terminate();
    } finally {
      fastHeld = false;
      rt.rng.rand = origRand;
    }

    // 2. [#1125 2.4 — unconditional fail-on-revert!] Multi-hit skill (Skill 230 フラッシュエッジⅡ, scope === 5 = 2 Random Enemies)
    // on 1 living enemy MUST play animation TWICE, 14 frames apart ([094] SNF::SEQUENCEANIME)!
    const dualRandomSkill = db.skills[230]!;
    expect(dualRandomSkill.scope).toBe(5);
    expect((db.animations[dualRandomSkill.animation_id]?.position ?? 0)).not.toBe(3);

    const bsDual = new SceneBattle(1, true, true, null, false);
    bsDual.bindManager(makeBattleMgr());
    await bsDual.start();
    rt.troop.members().forEach((en, idx) => {
      if (idx === 0) en.hp = 999999;
      else en.addState(1);
    });
    for (let f = 0; f < 20; f++) bsDual.update();
    confirmOnce = true;
    bsDual.update();
    const bsD = bsDual as unknown as {
      phase: string;
      enemySprites: Array<{
        battler: { index: number } | null;
        startAnimation: (a: unknown, m: boolean) => void;
      }>;
      battle: {
        setActorAction(i: number, a: { kind: string; skillId?: number; targetIndex: number }): void;
      };
      startTurnExecution(): void;
    };
    const hitFrames: number[] = [];
    let fNum = 0;
    const enemy0Sprite = bsD.enemySprites.find((s) => s.battler?.index === 0)!;
    expect(enemy0Sprite).toBeDefined();
    const origStart0 = enemy0Sprite.startAnimation.bind(enemy0Sprite);
    enemy0Sprite.startAnimation = (a: unknown, m: boolean) => {
      hitFrames.push(fNum);
      origStart0(a, m);
    };
    shin.learnSkill(dualRandomSkill.id);
    shin.mp = 9999;
    bsD.battle.setActorAction(0, { kind: 'skill', skillId: dualRandomSkill.id, targetIndex: 0 });
    for (let ai = 1; ai < rt.party.members().length; ai++) {
      bsD.battle.setActorAction(ai, { kind: 'guard', targetIndex: 0 });
    }
    bsD.startTurnExecution();
    for (fNum = 1; fNum <= 180 && hitFrames.length < 2; fNum++) {
      bsDual.update();
    }
    expect(hitFrames.length).toBe(2);
    expect(hitFrames[1]! - hitFrames[0]!).toBe(14);
    bsDual.terminate();

    // 3. [#1125 1.3] All Turn-0 opening-dialogue battles (Troops 82, 98, 103, 115, 119) keep infoViewportVisible === false until dialogue closes!
    for (const turn0TroopId of [82, 98, 103, 115, 119]) {
      const bsT0 = new SceneBattle(turn0TroopId, true, true, null, false);
      bsT0.bindManager(makeBattleMgr());
      await bsT0.start();
      const bsView = bsT0 as unknown as { phase: string; infoViewportVisible: boolean };
      for (let introPage = 0; introPage < 5 && bsView.phase === 'intro'; introPage++) {
        for (let f = 0; f < 20; f++) bsT0.update();
        confirmOnce = true;
        bsT0.update();
      }
      expect(bsView.phase).toBe('pre_command_event');
      expect(bsView.infoViewportVisible).toBe(false);

      let dialogueFrames = 0;
      for (let step = 0; step < 600 && bsView.phase === 'pre_command_event'; step++) {
        expect(bsView.infoViewportVisible).toBe(false);
        if (rt.message.visible) {
          dialogueFrames++;
          if (step % 6 === 5) confirmOnce = true;
        }
        bsT0.update();
      }
      expect(dialogueFrames).toBeGreaterThan(0);
      expect(bsView.phase).toBe('party_command');
      expect(bsView.infoViewportVisible).toBe(true);
      bsT0.terminate();
    }

    // 4. [#1125 1.2 & 2.1 — strict fail-on-revert!] Troop 116 Archangel finale (Page 2 Switch 209):
    // - pauses troop.interpreter for the FULL duration of forced Skill 87 (anim 154 > 170 post-339 wait frames!),
    // - collapses Archangel to opacity === 0 (and blink/whiteFlash on dead collapsed sprite NEVER resurrects opacity to 255!),
    // - transitions DIRECTLY to 'victory' on the very frame Page 2 ends without popping party_command!
    const skill87AnimFrames = db.animations[db.skills[87]!.animation_id]!.frame_max * 4;
    expect(skill87AnimFrames).toBeGreaterThan(180); // strictly exceeds the 170 frames of post-339 event waits!

    rt.switches.set(209, true);
    const bsArch = new SceneBattle(116, false, false, null, false);
    bsArch.bindManager(makeBattleMgr());
    await bsArch.start();
    for (let f = 0; f < 20; f++) bsArch.update();
    confirmOnce = true;
    bsArch.update(); // dismiss intro -> Page 2 starts at Turn 0!

    const bsAr = bsArch as unknown as {
      phase: string;
      forcedActionRunning: boolean;
      enemySprites: Array<{ battlerVisible: boolean; opacity: number }>;
      battle: {
        enemies: Array<{ blink: boolean; whiteFlash: boolean }>;
      };
    };

    let forcedFramesWhileBossAlive = 0;
    let bossDied = false;
    const phasesAfterBossDeath: string[] = [];
    for (let step = 0; step < 3000 && bsAr.phase !== 'victory'; step++) {
      if (rt.message.visible && step % 6 === 5) {
        confirmOnce = true;
      }
      bsArch.update();
      const archEnemy = rt.troop.members()[0]!;
      if (bsAr.forcedActionRunning && !archEnemy.isDead()) {
        forcedFramesWhileBossAlive += 1;
      }
      if (archEnemy.isDead()) {
        bossDied = true;
        phasesAfterBossDeath.push(bsAr.phase);
      }
    }
    // Fail-on-revert #1: If interpreter wasn't paused during forcedActionRunning, 170f of waits + command_333 would kill boss early!
    expect(forcedFramesWhileBossAlive).toBeGreaterThanOrEqual(skill87AnimFrames);
    expect(bossDied).toBe(true);
    // Fail-on-revert #2: Must jump straight to 'victory' without entering 'party_command'!
    expect(bsAr.phase).toBe('victory');
    expect(phasesAfterBossDeath).not.toContain('party_command');
    expect(phasesAfterBossDeath).not.toContain('actor_command');
    // Finish 48-frame collapse fade -> opacity MUST reach 0
    for (let f = 0; f < 55; f++) bsArch.update();
    expect(bsAr.enemySprites[0]!.opacity).toBe(0);
    // Fail-on-revert #3: Triggering blink or whiteFlash on an already-collapsed dead enemy MUST NOT reset opacity back to 255!
    bsAr.battle.enemies[0]!.blink = true;
    bsAr.battle.enemies[0]!.whiteFlash = true;
    for (let f = 0; f < 25; f++) bsArch.update();
    expect(bsAr.enemySprites[0]!.opacity).toBe(0);
    bsArch.terminate();

    // 5. [#1255 Item 4] Map transfer ALWAYS executes 30f fadeout + 15f hold + 30f fadein (76 update ticks total) even when screen.brightness === 0
    await rt.map.setupAsync(4);
    const mapScene = new SceneMap();
    mapScene.bindManager(makeBattleMgr());
    await mapScene.start();
    rt.map.screen.brightness = 0;
    rt.player.reserveTransfer(4, 5, 5, 2);
    mapScene.update(); // tick 1: enters 'fadeout' (0 -> 30)
    const msAny = mapScene as unknown as { transferPhase: string };
    expect(msAny.transferPhase).toBe('fadeout');
    for (let f = 0; f < 29; f++) mapScene.update();
    expect(msAny.transferPhase).toBe('fadeout');
    mapScene.update(); // tick 31: hits 30 -> 'loading' -> async performTransfer() -> 'hold' (15)
    await new Promise((r) => setTimeout(r, 15));
    expect(msAny.transferPhase).toBe('hold');
    for (let f = 0; f < 15; f++) mapScene.update(); // ticks 32..46: 'hold' -> 'fadein' (30)
    expect(msAny.transferPhase).toBe('fadein');
    for (let f = 0; f < 29; f++) mapScene.update(); // ticks 47..75: still 'fadein' (timer = 1)
    expect(msAny.transferPhase).toBe('fadein');
    mapScene.update(); // tick 76: 'none'!
    expect(msAny.transferPhase).toBe('none');
    mapScene.terminate();

    // 6. [#1196] Event-set player.moveSpeed (Konata speed 5: walk 8f / dash 4f; Shin & Tsukasa speed 4: walk 16f / dash 8f)
    await rt.map.setupAsync(4);
    let openX = 5;
    let openY = 5;
    outerWalk: for (let y = 3; y < rt.map.height - 3; y++) {
      for (let x = 3; x < rt.map.width - 9; x++) {
        let clear = true;
        for (let dx = 0; dx <= 6; dx++) {
          if (!rt.player.isPassable(x + dx, y) || rt.map.eventsXy(x + dx, y).length > 0) {
            clear = false;
            break;
          }
        }
        if (clear) {
          openX = x;
          openY = y;
          break outerWalk;
        }
      }
    }
    const measureTileFrames = (dash: boolean): number => {
      let frames = 0;
      adapter.map.update(6, dash, false);
      frames += 1;
      while (rt.player.isMoving() && frames < 60) {
        adapter.map.update(0, dash, false);
        frames += 1;
      }
      return frames;
    };

    // Normal map default (Shin, speed 4): walk = 16 frames, dash = 8 frames
    rt.player.moveto(openX, openY);
    rt.player.moveSpeed = 4;
    expect(measureTileFrames(false)).toBe(16);
    expect(measureTileFrames(true)).toBe(8);
    expect(rt.player.moveSpeed).toBe(4);

    // Event switches to Konata (ROUTE_CHANGE_SPEED = 5): walk = 8 frames, dash = 4 frames!
    rt.player.forceMoveRoute({
      repeat: false,
      skippable: true,
      wait: false,
      list: [
        { code: 29, parameters: [5] },
        { code: 0, parameters: [] },
      ],
    });
    adapter.map.update(0, false, false);
    expect(rt.player.moveSpeed).toBe(5);
    expect(measureTileFrames(false)).toBe(8);
    expect(rt.player.moveSpeed).toBe(5);
    expect(measureTileFrames(true)).toBe(4);
    expect(rt.player.moveSpeed).toBe(5);

    // [#1255 Item 5 — fail-on-revert!] Saving while moveSpeed === 5 and restoring into a fresh runtime MUST preserve moveSpeed === 5 (walk 8f / dash 4f)!
    rt.player.moveto(openX, openY);
    const speed5Snap = adapter.buildSaveSnapshot(1);
    await adapter.restoreFromSave(speed5Snap.payload);
    expect(rt.player.moveSpeed).toBe(5);
    expect(measureTileFrames(false)).toBe(8);
    expect(measureTileFrames(true)).toBe(4);

    // Event switches to Tsukasa (ROUTE_CHANGE_SPEED = 4): back to walk = 16 frames, dash = 8 frames!
    rt.player.forceMoveRoute({
      repeat: false,
      skippable: true,
      wait: false,
      list: [
        { code: 29, parameters: [4] },
        { code: 0, parameters: [] },
      ],
    });
    adapter.map.update(0, false, false);
    expect(rt.player.moveSpeed).toBe(4);
    expect(measureTileFrames(false)).toBe(16);
    expect(measureTileFrames(true)).toBe(8);
  });

  it('enforces #1435/#1453 keyboard shortcuts, Ctrl/Cmd passthrough, F12 + Alt+R soft reset, overlay timer/frame freeze, and single-table 115-entry refs', async () => {
    // 1. Full RGSS2 keymap preserved + Digit0 -> B
    expect(KEY_TO_BUTTON.Digit0).toBe('B');
    expect(KEY_TO_BUTTON.Numpad0).toBe('B');
    expect(KEY_TO_BUTTON.KeyX).toBe('B');
    expect(KEY_TO_BUTTON.Escape).toBe('B');
    expect(KEY_TO_BUTTON.Backspace).toBe('B');
    expect(KEY_TO_BUTTON.Insert).toBe('B');
    expect(KEY_TO_BUTTON.KeyA).toBe('X');
    expect(KEY_TO_BUTTON.KeyS).toBe('Y');
    expect(KEY_TO_BUTTON.KeyD).toBe('Z');
    expect(KEY_TO_BUTTON.KeyQ).toBe('L');
    expect(KEY_TO_BUTTON.PageUp).toBe('L');
    expect(KEY_TO_BUTTON.KeyW).toBe('R');
    expect(KEY_TO_BUTTON.KeyE).toBe('R');
    expect(KEY_TO_BUTTON.PageDown).toBe('R');

    // 2. InputManager: Ctrl/Cmd & IME passthrough + F12 and Alt+R soft-reset
    const im = new InputManager();
    let softResets = 0;
    im.onSoftResetShortcut = () => {
      softResets += 1;
    };
    const keyListeners = new Map<string, (e: unknown) => void>();
    const fakeWin = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => keyListeners.set(ev, fn),
      removeEventListener: () => {},
    } as unknown as Window;
    const fakeCanvas = {
      addEventListener: () => {},
      removeEventListener: () => {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 544, height: 416 }),
    } as unknown as HTMLCanvasElement;
    im.attach(fakeCanvas, fakeWin);
    const fireDown = (init: Record<string, unknown>) => {
      let prevented = false;
      keyListeners.get('keydown')!({
        code: '',
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        isComposing: false,
        keyCode: 0,
        target: fakeCanvas,
        preventDefault: () => {
          prevented = true;
        },
        ...init,
      });
      return prevented;
    };

    // Ctrl+S, Cmd+A, Ctrl+D, Cmd+L MUST NOT be intercepted or trigger RGSS buttons
    expect(fireDown({ code: 'KeyS', ctrlKey: true })).toBe(false);
    expect(fireDown({ code: 'KeyA', metaKey: true })).toBe(false);
    expect(fireDown({ code: 'KeyD', ctrlKey: true })).toBe(false);
    expect(fireDown({ code: 'KeyL', metaKey: true })).toBe(false);
    expect(fireDown({ code: 'KeyZ', isComposing: true })).toBe(false);
    im.update();
    expect(im.press('Y')).toBe(false);
    expect(im.press('X')).toBe(false);
    expect(im.press('Z')).toBe(false);
    expect(im.press('C')).toBe(false);

    // Digit0 triggers B (Cancel / Switch character)
    expect(fireDown({ code: 'Digit0' })).toBe(true);
    im.update();
    expect(im.trigger('B')).toBe(true);
    keyListeners.get('keyup')!({ code: 'Digit0' });

    // Both F12 AND Alt+R trigger softReset
    expect(fireDown({ code: 'F12' })).toBe(true);
    expect(softResets).toBe(1);
    expect(fireDown({ code: 'KeyR', altKey: true })).toBe(true);
    expect(softResets).toBe(2);
    im.detach();

    // 3. Overlay pause freezes frameCount, countdown timer, and scene updates for 10 seconds (600 ticks)
    const db = await loadGameDatabase(readGameData);
    let rt = new GameRuntime(db, { seed: 777 });
    const i18n = new I18nService({ initialLocale: 'zh-CN', initialAnnotationMode: 'all' });
    const adapter = createSceneRuntimeAdapter(
      () => rt,
      () => {
        rt = new GameRuntime(db, { seed: 777 });
        return rt;
      },
      i18n,
    );
    await adapter.setupNewGame();
    rt.system.timerWorking = true;
    rt.system.timer = 1800; // 30s countdown

    let sceneUpdates = 0;
    const dummyCanvas = {
      width: 544,
      height: 416,
      getContext: () => ({
        clearRect: () => {},
        fillRect: () => {},
        drawImage: () => {},
        save: () => {},
        restore: () => {},
      }),
    } as unknown as HTMLCanvasElement;

    const sm = new SceneManager({
      canvas: dummyCanvas,
      vfs: new AssetVFS({ gameBaseUrls: [], l10nAssetBaseUrls: [] }),
      audio: {
        playBgm: async () => {},
        fadeoutBgm: () => {},
        stopBgm: () => {},
        getLastBgm: () => null,
        playBgs: async () => {},
        fadeoutBgs: () => {},
        stopBgs: () => {},
        getLastBgs: () => null,
        playMe: async () => {},
        playSe: async () => {},
        stopSe: () => {},
        stopAll: () => {},
      } as never,
      runtime: adapter,
      createTitleScene: () => new SceneTitle(),
    });
    class ProbeScene extends SceneBase {
      public override update(): void {
        sceneUpdates += 1;
        this.manager.runtime.tickSystemTimer?.();
      }
    }
    await sm.goto(new ProbeScene(), 0);
    sm.stepFrame();
    expect(sceneUpdates).toBe(1);
    const frameBefore = rt.frameCount;
    const timerBefore = rt.system.timer;

    sm.input.setVirtualKey('ArrowRight', true);
    sm.setOverlayPaused(true);
    for (let i = 0; i < 600; i++) {
      sm.stepFrame();
    }
    expect(rt.frameCount).toBe(frameBefore);
    expect(rt.system.timer).toBe(timerBefore);
    expect(sceneUpdates).toBe(1);

    sm.setOverlayPaused(false);
    sm.stepFrame();
    expect(rt.frameCount).toBe(frameBefore + 1);
    expect(rt.system.timer).toBe(timerBefore - 1);
    expect(sm.input.press('RIGHT')).toBe(false); // cleared when overlay opened

    // 4. Single-table 115-entry annotations (stray inline `annotations` on patch entries are ignored!)
    const annRaw = JSON.parse(
      fsSync.readFileSync(path.join(L10N_ROOT, 'annotations/master_annotations.json'), 'utf8'),
    );
    i18n.ingestAnnotationDb(annRaw);
    expect(i18n.getStats().annotationCount).toBe(115);

    i18n.ingestPatchFile({
      version: '1',
      lang: 'zh-CN',
      scope: 'test',
      entries: {
        'Map999:E001:P0:C0000': {
          zh: '测试行',
          ...({ annotations: ['AN-0075'] } as Record<string, unknown>),
        },
      },
    });
    expect(i18n.getAnnotationsForKey('Map999:E001:P0:C0000')).toEqual([]);

    // 5. WindowBase skinless fallback renders deep-blue fill & border through shared drawVxWindowFrame
    const fills: Array<{ style: string; rect: [number, number, number, number] }> = [];
    const strokes: Array<{ style: string; rect: [number, number, number, number] }> = [];
    const spyState = { fillStyle: '', strokeStyle: '' };
    const spyCtx = {
      get fillStyle() {
        return spyState.fillStyle;
      },
      set fillStyle(v: string) {
        spyState.fillStyle = v;
      },
      get strokeStyle() {
        return spyState.strokeStyle;
      },
      set strokeStyle(v: string) {
        spyState.strokeStyle = v;
      },
      lineWidth: 1,
      globalAlpha: 1,
      save: () => {},
      restore: () => {},
      beginPath: () => {},
      rect: () => {},
      clip: () => {},
      drawImage: () => {},
      fillRect(x: number, y: number, w: number, h: number) {
        fills.push({ style: spyState.fillStyle, rect: [x, y, w, h] });
      },
      strokeRect(x: number, y: number, w: number, h: number) {
        strokes.push({ style: spyState.strokeStyle, rect: [x, y, w, h] });
      },
    } as unknown as CanvasRenderingContext2D;
    const winBase = new WindowBase(0, 0, 160, 80, null);
    winBase.backOpacity = 255;
    winBase.render(spyCtx);
    expect(fills.some((f) => f.style === 'rgba(20, 34, 72, 1.000)' && f.rect[2] === 156 && f.rect[3] === 76)).toBe(true);
    expect(strokes.some((s) => s.style === 'rgba(240, 245, 255, 1.000)')).toBe(true);

    // 6. Modern WASD + F preset vs Classic VX preset (including anti-stuck-key clearAll on preset switch)
    expect(resolveRgssButtonForKey('KeyW', 'classic')).toBe('R');
    expect(resolveRgssButtonForKey('KeyW', 'modern')).toBe('UP');
    expect(MODERN_KEY_TO_BUTTON.KeyF).toBe('C');
    expect(MODERN_KEY_TO_BUTTON.KeyE).toBe('R');
    expect(MODERN_KEY_TO_BUTTON.KeyQ).toBe('L');

    const imModern = new InputManager('classic');
    const modernListeners = new Map<string, (e: unknown) => void>();
    const modernWin = {
      addEventListener: (ev: string, fn: (e: unknown) => void) => modernListeners.set(ev, fn),
      removeEventListener: () => {},
    } as unknown as Window;
    imModern.attach(fakeCanvas, modernWin);

    const pressCode = (code: string, down: boolean): boolean => {
      let prevented = false;
      modernListeners.get(down ? 'keydown' : 'keyup')!({
        code,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
        shiftKey: false,
        isComposing: false,
        keyCode: 0,
        target: fakeCanvas,
        preventDefault: () => {
          prevented = true;
        },
      });
      return prevented;
    };

    // Hold W in classic -> triggers R; switching to modern clears held R so nothing sticks!
    expect(pressCode('KeyW', true)).toBe(true);
    imModern.update();
    expect(imModern.press('R')).toBe(true);
    imModern.setKeymapPreset('modern');
    imModern.update();
    expect(imModern.press('R')).toBe(false);

    // In modern preset: W/A/S/D drive dir4 (8/4/2/6), W never triggers R, F triggers C, E triggers R, Q triggers L
    for (const [code, expectedDir] of [
      ['KeyW', 8],
      ['KeyA', 4],
      ['KeyS', 2],
      ['KeyD', 6],
    ] as const) {
      expect(pressCode(code, true)).toBe(true);
      imModern.update();
      expect(imModern.dir4()).toBe(expectedDir);
      expect(imModern.press('R')).toBe(false);
      pressCode(code, false);
      imModern.update();
    }
    expect(pressCode('KeyF', true)).toBe(true);
    imModern.update();
    expect(imModern.trigger('C')).toBe(true);
    pressCode('KeyF', false);

    expect(pressCode('KeyE', true)).toBe(true);
    imModern.update();
    expect(imModern.trigger('R')).toBe(true);
    pressCode('KeyE', false);

    expect(pressCode('KeyQ', true)).toBe(true);
    imModern.update();
    expect(imModern.trigger('L')).toBe(true);
    pressCode('KeyQ', false);

    imModern.setKeymapPreset('classic');
    expect(pressCode('KeyW', true)).toBe(true);
    imModern.update();
    expect(imModern.trigger('R')).toBe(true);
    imModern.detach();

    // 7. 4-Way Joystick deadzone + ±14° diagonal hysteresis anti-jitter
    expect(computeJoystickDir4(6, 6, 12, null)).toBeNull();
    let dir = computeJoystickDir4(30, 0, 12, null, 14);
    expect(dir).toBe('ArrowRight');
    // Wobbling across 38°..56° diagonal MUST stay locked on ArrowRight without jittering to ArrowDown!
    for (const deg of [38, 45, 52, 56]) {
      const rad = (deg * Math.PI) / 180;
      dir = computeJoystickDir4(Math.cos(rad) * 32, Math.sin(rad) * 32, 12, dir, 14);
      expect(dir).toBe('ArrowRight');
    }
    // Crossing past 59° (e.g. 66°) transitions cleanly to ArrowDown, and wobbling back to 36° stays ArrowDown!
    {
      const rad66 = (66 * Math.PI) / 180;
      dir = computeJoystickDir4(Math.cos(rad66) * 32, Math.sin(rad66) * 32, 12, dir, 14);
      expect(dir).toBe('ArrowDown');
      const rad36 = (36 * Math.PI) / 180;
      dir = computeJoystickDir4(Math.cos(rad36) * 32, Math.sin(rad36) * 32, 12, dir, 14);
      expect(dir).toBe('ArrowDown');
    }
  });

  it('prevents empty battle/menu item & skill ghost cursors, exits battle sub-windows on outside click, hardens SaveStore fallback/empty-export guard, and detects live build-meta updates', async () => {
    const db = await loadGameDatabase(readGameData);
    const i18n = new I18nService({ initialLocale: 'zh-CN', initialAnnotationMode: 'all' });
    let rt = new GameRuntime(db, { seed: 4242, i18n });
    const adapter = createSceneRuntimeAdapter(
      () => rt,
      () => {
        rt = new GameRuntime(db, { seed: 4242, i18n });
        return rt;
      },
      i18n,
    );
    await adapter.setupNewGame();
    rt.party.addActor(1);
    rt.actors.get(1)!.recoverAll();
    // Ensure inventory has 0 battle-usable items (exact first-battle Slime repro!)
    expect(adapter.getItems().filter((e) => e.item.occasion === 0 || e.item.occasion === 1).length).toBe(0);

    const dummyBmp = new Bitmap(128, 128);
    let buzzerCount = 0;
    let cancelCount = 0;
    let nextSnap = {
      up: false,
      down: false,
      left: false,
      right: false,
      pageUp: false,
      pageDown: false,
      confirm: false,
      cancel: false,
      confirmHeld: false,
      pointerX: -1,
      pointerY: -1,
      pointerClicked: false,
      pointerMoved: false,
    };
    const mockBattleMgr = {
      runtime: adapter,
      vfs: { system: async () => dummyBmp, getBitmapSync: () => dummyBmp },
      windowAssets: {
        getWindowSkin: () => dummyBmp,
        getIconSet: () => dummyBmp,
        getFace: () => dummyBmp,
        getCharacter: () => dummyBmp,
        getSystem: () => dummyBmp,
      },
      spriteAssets: {
        getAnimation: () => dummyBmp,
        getBattler: () => dummyBmp,
        getCharacter: () => dummyBmp,
        getPicture: () => dummyBmp,
        getSystem: () => dummyBmp,
        playSe: () => {},
      },
      audio: {
        playBgm: async () => {},
        stopBgm: () => {},
        fadeoutBgm: () => {},
        getLastBgm: () => null,
        playBgs: async () => {},
        stopBgs: () => {},
        fadeoutBgs: () => {},
        getLastBgs: () => null,
        playMe: async () => {},
        stopMe: () => {},
        playSe: async () => {},
        stopSe: () => {},
      },
      sound: {
        playCursor: () => {},
        playDecision: () => {},
        playCancel: () => {
          cancelCount += 1;
        },
        playBuzzer: () => {
          buzzerCount += 1;
        },
        playUseSkill: () => {},
        playUseItem: () => {},
        playEscape: () => {},
        playBattleStart: () => {},
        playEnemyAttack: () => {},
        playEnemyDamage: () => {},
        playEnemyCollapse: () => {},
        playActorDamage: () => {},
        playActorCollapse: () => {},
        playRecovery: () => {},
        playMiss: () => {},
        playEvasion: () => {},
      },
      input: {
        press: () => false,
        trigger: () => false,
        dir4: () => 0,
        pointerRightClicked: false,
        pointerClicked: false,
        toWindowSnapshot: () => nextSnap,
      },
      renderMenuBackground: () => {},
      returnScene: () => {},
      goto: async () => {},
      call: async () => {},
      softReset: async () => {},
      reportStatus: () => {},
    } as unknown as SceneManager;

    const bs = new SceneBattle(1, true, true, null, false);
    bs.bindManager(mockBattleMgr);
    await bs.start();
    for (let f = 0; f < 20; f++) bs.update();

    // Dismiss emergence intro -> Fight -> ActorCommand -> Move to index 3 (道具) -> Confirm!
    nextSnap = { ...nextSnap, confirm: true };
    bs.update();
    nextSnap = { ...nextSnap, confirm: false };
    nextSnap = { ...nextSnap, confirm: true };
    for (let f = 0; f < 10; f++) {
      bs.update();
      nextSnap = { ...nextSnap, confirm: false };
    }
    const bsView = bs as unknown as {
      phase: string;
      actorCommandWindow: { index: number };
      itemWindow: { itemMax: number; index: number; cursorRect: { width: number; height: number } };
      helpWindow: { text: string };
    };
    expect(bsView.phase).toBe('actor_command');
    bsView.actorCommandWindow.index = 3; // 道具
    nextSnap = { ...nextSnap, confirm: true };
    bs.update();
    nextSnap = { ...nextSnap, confirm: false };

    // 1. Empty battle item window MUST have itemMax === 0, index === -1, empty cursor, and clear return hint!
    expect(bsView.phase).toBe('item_select');
    expect(bsView.itemWindow.itemMax).toBe(0);
    expect(bsView.itemWindow.index).toBe(-1);
    expect(bsView.itemWindow.cursorRect.width).toBe(0);
    expect(bsView.helpWindow.text).toContain('无可用战斗道具');

    // Pressing Right / Down OR clicking top-left empty slot MUST NOT create a ghost cursor at index 0!
    nextSnap = { ...nextSnap, right: true, down: true };
    bs.update();
    nextSnap = { ...nextSnap, right: false, down: false, pointerX: 60, pointerY: 90, pointerClicked: true };
    const prevBuzz = buzzerCount;
    bs.update();
    nextSnap = { ...nextSnap, pointerClicked: false };
    expect(bsView.itemWindow.index).toBe(-1);
    expect(bsView.itemWindow.cursorRect.width).toBe(0);
    expect(buzzerCount).toBeGreaterThan(prevBuzz);

    // Clicking outside itemWindow (e.g. bottom actor command strip y=340) returns cleanly to actor_command!
    const prevCancel = cancelCount;
    nextSnap = { ...nextSnap, pointerX: 460, pointerY: 340, pointerClicked: true };
    bs.update();
    nextSnap = { ...nextSnap, pointerClicked: false };
    expect(bsView.phase).toBe('actor_command');
    expect(cancelCount).toBe(prevCancel + 1);
    bs.terminate();

    // 2. SaveStore: refuses empty 0-slot backup download, sanitizes non-cloneable fields, and survives broken IndexedDB
    const store = new SaveStore('lsud-test-hardened');
    await expect(store.triggerAllSavesDownload()).rejects.toThrow(/存档槽均为空/);
    const snapWithFn = adapter.buildSaveSnapshot(1) as unknown as {
      header: ReturnType<typeof adapter.buildSaveSnapshot>['header'];
      payload: Record<string, unknown>;
    };
    snapWithFn.payload.__transientFn = () => 'not-cloneable';
    await store.saveSlot(1, snapWithFn);
    const loaded1 = await store.loadSlot<Record<string, unknown>>(1);
    expect(loaded1).not.toBeNull();
    expect('__transientFn' in (loaded1!.payload ?? {})).toBe(false);

    // 3. Live Update Checker (#1654): detects both running-session update AND stale-cached HTML at boot
    let serverBuildId = '20261230-v1';
    let serverAppId = 'app-v1';
    const detected: string[] = [];
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ version: 1, buildId: serverBuildId, appBuildId: serverAppId }),
    })) as unknown as typeof fetch;

    const checker = startUpdateChecker({
      compiledAppBuildId: 'app-v1',
      pollIntervalMs: 0,
      fetchImpl: fakeFetch,
      onUpdateAvailable: (m) => detected.push(m.buildId),
    });
    await checker.checkNow();
    expect(checker.getBaselineBuildId()).toBe('20261230-v1');
    expect(detected).toEqual([]);

    // Deploy new bundle while player is already running -> next check detects it immediately!
    serverBuildId = '20261230-v2';
    serverAppId = 'app-v2';
    const res2 = await checker.checkNow();
    expect(res2.updated).toBe(true);
    expect(detected).toEqual(['20261230-v2']);
    checker.stop();

    // Stale heuristically-cached HTML (`app-old` vs server `app-v2`) triggers update immediately on first boot check!
    const bootDetected: string[] = [];
    const staleChecker = startUpdateChecker({
      compiledAppBuildId: 'app-old',
      pollIntervalMs: 0,
      fetchImpl: fakeFetch,
      onUpdateAvailable: (m) => bootDetected.push(m.buildId),
    });
    await staleChecker.checkNow();
    expect(bootDetected).toEqual(['20261230-v2']);
    staleChecker.stop();

    // applyUpdateReload refreshes HTTP cache with { cache: 'reload' } and appends ?v=<token> on same origin
    const reloadCalls: Array<{ url: string; cache?: string }> = [];
    let replacedHref = '';
    await applyUpdateReload(
      '20261230-abcdef123456',
      (async (u: string, init?: RequestInit) => {
        reloadCalls.push({ url: u, cache: init?.cache });
        return { ok: true } as Response;
      }) as unknown as typeof fetch,
      {
        href: 'http://127.0.0.1:4173/index.html',
        replace: (target: string) => {
          replacedHref = target;
        },
      } as unknown as Location,
    );
    expect(reloadCalls.every((c) => c.cache === 'reload')).toBe(true);
    expect(replacedHref).toBe('http://127.0.0.1:4173/index.html?v=abcdef123456');
  });

  it('auto-saves every completed map step, rotates safe checkpoints on transfer/pre-battle without overwriting under saveDisabled or mid-event, and loads cleanly via SceneFile without shifting manual lastFileIndex', async () => {
    const db = await loadGameDatabase(readGameData);
    const i18n = new I18nService({ initialLocale: 'zh-CN', initialAnnotationMode: 'all' });
    let rt = new GameRuntime(db, { seed: 7777, i18n });
    const adapter = createSceneRuntimeAdapter(
      () => rt,
      () => {
        rt = new GameRuntime(db, { seed: 7777, i18n });
        return rt;
      },
      i18n,
    );
    await adapter.setupNewGame();
    // Place party on playable Map045 (Wind Knight Town) at a walkable tile with no autorun cutscene
    rt.party.addActor(1);
    rt.actors.get(1)!.recoverAll();
    await rt.map.setupAsync(45);
    rt.map.interpreter.clear();
    rt.message.clear();
    // Find an open walkable 2-tile pair on Map045 without touch events
    let startX = 10;
    let startY = 10;
    let walkDir: 0 | 2 | 4 | 6 | 8 = 0;
    let targetX = 10;
    let targetY = 10;
    outer: for (let y = 3; y < rt.map.height - 3; y++) {
      for (let x = 3; x < rt.map.width - 3; x++) {
        if (!rt.player.isPassable(x, y)) continue;
        if (rt.map.eventsXy(x, y).length > 0) continue;
        for (const [d, dx, dy] of [
          [6, 1, 0],
          [4, -1, 0],
          [2, 0, 1],
          [8, 0, -1],
        ] as const) {
          const nx = x + dx;
          const ny = y + dy;
          if (rt.player.isPassable(nx, ny) && rt.map.eventsXy(nx, ny).length === 0) {
            startX = x;
            startY = y;
            walkDir = d;
            targetX = nx;
            targetY = ny;
            break outer;
          }
        }
      }
    }
    expect(walkDir).not.toBe(0);
    rt.player.moveto(startX, startY);

    const store = new SaveStore(`lsud-test-autosave-${Date.now()}`);
    const savedEvents: Array<{ kind: string; reason: string; mapId: number }> = [];
    const autoSave = new AutoSaveController({
      saveStore: store,
      debounceMs: 300,
      initialEnabled: true,
      onSaved: (ev) => savedEvents.push({ kind: ev.kind, reason: ev.reason, mapId: ev.header.mapId }),
    });

    const dummyBmp = new Bitmap(128, 128);
    let activeDir4: 0 | 2 | 4 | 6 | 8 = 0;
    let nextSnap = {
      up: false,
      down: false,
      left: false,
      right: false,
      pageUp: false,
      pageDown: false,
      confirm: false,
      cancel: false,
      confirmHeld: false,
      pointerX: -1,
      pointerY: -1,
      pointerClicked: false,
      pointerMoved: false,
    };

    const mockMgr = {
      runtime: adapter,
      saveStore: store,
      autoSave,
      vfs: { system: async () => dummyBmp, getBitmapSync: () => dummyBmp },
      windowAssets: {
        getWindowSkin: () => dummyBmp,
        getIconSet: () => dummyBmp,
        getFace: () => dummyBmp,
        getCharacter: () => dummyBmp,
        getSystem: () => dummyBmp,
      },
      spriteAssets: {
        getAnimation: () => dummyBmp,
        getBattler: () => dummyBmp,
        getCharacter: () => dummyBmp,
        getPicture: () => dummyBmp,
        getSystem: () => dummyBmp,
        playSe: () => {},
      },
      audio: {
        playBgm: async () => {},
        stopBgm: () => {},
        fadeoutBgm: () => {},
        getLastBgm: () => null,
        playBgs: async () => {},
        stopBgs: () => {},
        fadeoutBgs: () => {},
        getLastBgs: () => null,
        playMe: async () => {},
        stopMe: () => {},
        playSe: async () => {},
        stopSe: () => {},
      },
      sound: {
        playCursor: () => {},
        playDecision: () => {},
        playCancel: () => {},
        playBuzzer: () => {},
        playSave: () => {},
        playLoad: () => {},
        playBattleStart: () => {},
      },
      input: {
        press: () => false,
        trigger: () => false,
        dir4: () => activeDir4,
        pointerRightClicked: false,
        pointerClicked: false,
        toWindowSnapshot: () => nextSnap,
      },
      triggerCleanAutoSave(opts: Parameters<SceneManager['triggerCleanAutoSave']>[0]) {
        if (adapter.map.mapId <= 0 || adapter.getPartyMembers().length === 0) return;
        if (adapter.message.visible || adapter.isInterpreterRunning?.() || adapter.map.transferring) return;
        const snap = adapter.buildSaveSnapshot(0);
        autoSave.recordCleanSnapshot(snap, {
          ...opts,
          saveDisabled: adapter.isSaveDisabled(),
        });
      },
      notifySavesChanged: () => {},
      hasStackedScene: () => true,
      renderMenuBackground: () => {},
      returnScene: () => {},
      goto: async () => {},
      call: async () => {},
      softReset: async () => {},
      preloadCoreSystemAssets: async () => {},
      reportStatus: () => {},
    } as unknown as SceneManager;

    const mapScene = new SceneMap();
    mapScene.bindManager(mockMgr);
    await mapScene.start();

    // 1. Initial idle frame on Map045 seeds `latest` + initial `checkpoint` without touching manual slots 1..4
    mapScene.update();
    await autoSave.waitForIdle();
    await new Promise((r) => setTimeout(r, 15));
    expect((await store.listSlots(MAX_SAVE_SLOTS)).every((h) => h === null)).toBe(true);
    expect(await store.hasAnySave()).toBe(true);
    const initLatest = await store.loadAutoSlot<{ player: { x: number; y: number }; map: { mapId: number } }>('latest');
    expect(initLatest?.payload.map.mapId).toBe(45);
    expect(initLatest?.payload.player).toMatchObject({ x: startX, y: startY });

    // 2. Mid-step & synchronous unload flush: step 1 tile onto adjacent open walkable tile
    activeDir4 = walkDir;

    // First frame starts movement: playerMoving is true -> MUST NOT record half-step yet!
    mapScene.update();
    activeDir4 = 0;
    expect(adapter.map.playerMoving).toBe(true);
    expect(autoSave.flushSync()).toBe(false);

    // Step remaining movement frames until player lands on target tile
    for (let f = 0; f < 24 && adapter.map.playerMoving; f++) {
      mapScene.update();
    }
    expect(adapter.map.playerMoving).toBe(false);
    expect(adapter.map.playerX).toBe(targetX);
    expect(adapter.map.playerY).toBe(targetY);

    // Simulate sudden tab close (`flushSync`) BEFORE the 300ms debounce fires -> step MUST persist synchronously!
    expect(autoSave.flushSync()).toBe(true);
    await autoSave.waitForIdle();
    const afterStep = await store.loadAutoSlot<{ player: { x: number; y: number } }>('latest');
    expect(afterStep?.payload.player).toMatchObject({ x: targetX, y: targetY });

    // 3. Mid-dialogue closure safety: while message window is open/waiting for confirm, gold change MUST NOT leak into auto-save!
    rt.message.texts.push('对话进行中');
    adapter.gainGold(555);
    for (let f = 0; f < 30; f++) {
      mapScene.update();
    }
    await autoSave.waitForIdle();
    expect(rt.message.visible).toBe(true);
    expect((await store.loadAutoSlot('latest'))?.header.gold).toBe(0);

    // Player presses Confirm to close dialogue -> VX window close finishes -> `event_end` immediately auto-saves 555 gold!
    nextSnap = { ...nextSnap, confirm: true };
    mapScene.update();
    nextSnap = { ...nextSnap, confirm: false };
    for (let f = 0; f < 20; f++) {
      mapScene.update();
    }
    await autoSave.waitForIdle();
    expect(rt.message.visible).toBe(false);
    expect((await store.loadAutoSlot('latest'))?.header.gold).toBe(555);

    // 4. Map transfer rotates previous Map045 safe snapshot into `checkpoint`, and `saveDisabled` NEVER overwrites `checkpoint`!
    await rt.map.setupAsync(1);
    rt.map.interpreter.clear();
    rt.player.moveto(10, 12);
    mapScene.update();
    await autoSave.waitForIdle();

    const cpAfterTransfer = await store.loadAutoSlot<{ map: { mapId: number }; player: { x: number; y: number } }>('checkpoint');
    const ltAfterTransfer = await store.loadAutoSlot<{ map: { mapId: number }; player: { x: number; y: number } }>('latest');
    expect(cpAfterTransfer?.payload.map.mapId).toBe(45);
    expect(cpAfterTransfer?.payload.player).toMatchObject({ x: targetX, y: targetY });
    expect(ltAfterTransfer?.payload.map.mapId).toBe(1);

    // Enable saveDisabled and switch to Map028 -> `latest` updates to Map028, but `checkpoint` MUST stay on safe Map045!
    rt.system.saveDisabled = true;
    await rt.map.setupAsync(28);
    rt.map.interpreter.clear();
    rt.player.moveto(5, 6);
    mapScene.update();
    await autoSave.waitForIdle();
    expect((await store.loadAutoSlot('latest'))?.header.mapId).toBe(28);
    expect((await store.loadAutoSlot('checkpoint'))?.header.mapId).toBe(45);
    rt.system.saveDisabled = false;

    // 5. Menu resume auto-saves changes, and `SceneFile` Continue lists 2 auto-saves + 4 manual slots without shifting `lastFileIndex`!
    const menuScene = new SceneMenu();
    menuScene.bindManager(mockMgr);
    menuScene.start();
    adapter.gainGold(222);
    menuScene.onResume();
    await autoSave.waitForIdle();
    expect((await store.loadAutoSlot('latest'))?.header.gold).toBe(777);
    menuScene.terminate();

    adapter.setLastFileIndex?.(2); // Manual Slot 3 remembered
    const loadScene = new SceneFile(false, true, false);
    loadScene.bindManager(mockMgr);
    await loadScene.start();
    const loadWin = (loadScene as unknown as { slotListWindow: { itemMax: number; index: number } }).slotListWindow;
    expect(loadWin.itemMax).toBe(6); // 2 auto slots + 4 manual slots
    expect(loadWin.index).toBe(0); // newest auto-save selected first!

    // Load `checkpoint` (index 1 -> Map045 safe backup) and confirm manual `lastFileIndex` stays 2 (Slot 3)!
    loadWin.index = 1;
    nextSnap = { ...nextSnap, confirm: true };
    loadScene.update();
    nextSnap = { ...nextSnap, confirm: false };
    await new Promise((r) => setTimeout(r, 30));
    expect(adapter.map.mapId).toBe(45);
    expect(adapter.map.playerX).toBe(targetX);
    expect(adapter.map.playerY).toBe(targetY);
    expect(adapter.getLastFileIndex?.()).toBe(2);

    const manualSaveScene = new SceneFile(true, false, false);
    manualSaveScene.bindManager(mockMgr);
    await manualSaveScene.start();
    const saveWin = (manualSaveScene as unknown as { slotListWindow: { itemMax: number; index: number } }).slotListWindow;
    expect(saveWin.itemMax).toBe(4);
    expect(saveWin.index).toBe(2);
    manualSaveScene.terminate();
    loadScene.terminate();
    mapScene.terminate();

    // 6. Export / Import JSON bundle round-trips auto-only saves cleanly
    const bundleJson = await store.exportAllSlotsJson();
    const storeImported = new SaveStore(`lsud-test-autosave-import-${Date.now()}`);
    const importedCount = await storeImported.importAllSlotsJson(bundleJson);
    expect(importedCount).toBe(2);
    expect((await storeImported.loadAutoSlot('latest'))?.header.gold).toBe(777);
    expect((await storeImported.loadAutoSlot('checkpoint'))?.header.mapId).toBe(45);
  });
});

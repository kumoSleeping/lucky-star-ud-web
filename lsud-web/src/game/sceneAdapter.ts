import type { I18nService } from '../i18n/i18nService';
import { rdiv } from '../math/ruby18';
import { getBaseItemMeta } from '../plugins/noteParser';
import type {
  RPGArmor,
  RPGAudioFile,
  RPGItem,
  RPGSkill,
  RPGWeapon,
} from '../rvdata/types';
import type {
  CharacterSpriteView,
  PictureSpriteView,
} from '../render/sprites';
import type { MessageStateBridge } from '../render/windowVx';
import type {
  BattleActionDescriptor,
  BattleControllerAdapter,
  BattleStepSfxKind,
  BattleTurnStepResult,
  MapRuntimeAdapter,
  RuntimeActorAdapter,
  RuntimeEnemyAdapter,
  SceneRuntimeAdapter,
  ShopGoodSpec,
} from '../scenes/runtimeBridge';
import type { SaveSlotHeader } from '../vfs/saveStore';
import type { BattleLogEntry } from './BattleEngine';
import type { Game_Actor } from './GameActor';
import type { Game_Battler } from './GameBattler';
import type { Game_Enemy } from './GameEnemy';
import type { Game_Character } from './GameMap';
import type { Game_Picture } from './GameScreen';
import { GameRuntime } from './GameRuntime';
import type { SaveDataSnapshot } from './SaveData';
import { sprintf } from './Vocab';
import { isRPGArmor, isRPGItem, isRPGWeapon, menuOk } from './usableItemHelpers';

function localizeSkillView(skill: RPGSkill, i18n?: I18nService): RPGSkill {
  if (!i18n || i18n.locale === 'ja') return skill;
  return {
    ...skill,
    name: i18n.translateField(`DB:Skills:${skill.id}:name`, skill.name),
    description: i18n.translateField(`DB:Skills:${skill.id}:description`, skill.description),
    message1: i18n.translateField(`DB:Skills:${skill.id}:message1`, skill.message1),
    message2: i18n.translateField(`DB:Skills:${skill.id}:message2`, skill.message2),
  };
}

function localizeItemView(item: RPGItem, i18n?: I18nService): RPGItem {
  if (!i18n || i18n.locale === 'ja') return item;
  return {
    ...item,
    name: i18n.translateField(`DB:Items:${item.id}:name`, item.name),
    description: i18n.translateField(`DB:Items:${item.id}:description`, item.description),
  };
}

function localizeWeaponView(w: RPGWeapon, i18n?: I18nService): RPGWeapon {
  if (!i18n || i18n.locale === 'ja') return w;
  return {
    ...w,
    name: i18n.translateField(`DB:Weapons:${w.id}:name`, w.name),
    description: i18n.translateField(`DB:Weapons:${w.id}:description`, w.description),
  };
}

function localizeArmorView(a: RPGArmor, i18n?: I18nService): RPGArmor {
  if (!i18n || i18n.locale === 'ja') return a;
  return {
    ...a,
    name: i18n.translateField(`DB:Armors:${a.id}:name`, a.name),
    description: i18n.translateField(`DB:Armors:${a.id}:description`, a.description),
  };
}

function wrapCharacterView(ch: Game_Character): CharacterSpriteView {
  return {
    get tileId() { return ch.tileId; },
    get characterName() { return ch.characterName; },
    get characterIndex() { return ch.characterIndex; },
    get direction() { return ch.direction; },
    get pattern() { return ch.pattern; },
    get screenX() { return ch.screenX(); },
    get screenY() { return ch.screenY(); },
    get screenZ() { return ch.screenZ(); },
    get opacity() { return ch.opacity; },
    get blendType() { return (ch.blendType === 1 || ch.blendType === 2 ? ch.blendType : 0) as 0 | 1 | 2; },
    get bushDepth() { return ch.bushDepth; },
    get transparent() { return ch.transparent; },
    get animationId() { return ch.animationId; },
    set animationId(v: number) { ch.animationId = v; },
    get balloonId() { return ch.balloonId; },
    set balloonId(v: number) { ch.balloonId = v; },
  };
}

function wrapPictureView(pic: Game_Picture): PictureSpriteView {
  return {
    get number() { return pic.number; },
    get name() { return pic.name; },
    get origin() { return (pic.origin === 1 ? 1 : 0) as 0 | 1; },
    get x() { return pic.x; },
    get y() { return pic.y; },
    get zoomX() { return pic.zoomX; },
    get zoomY() { return pic.zoomY; },
    get opacity() { return pic.opacity; },
    get blendType() { return (pic.blendType === 1 || pic.blendType === 2 ? pic.blendType : 0) as 0 | 1 | 2; },
    get tone() { return pic.tone; },
    get angle() { return pic.angle; },
  };
}

function wrapActorAdapter(rt: GameRuntime, actor: Game_Actor, i18n?: I18nService): RuntimeActorAdapter {
  const defaultActorName = rt.db.actors[actor.id]?.name ?? actor.name;
  return {
    get id() { return actor.id; },
    get name() {
      if (actor.name === defaultActorName && i18n) {
        return i18n.translateField(`DB:Actors:${actor.id}:name`, actor.name);
      }
      return actor.name;
    },
    get classId() { return actor.classId; },
    get className() {
      const cls = actor.rpgClass;
      return i18n ? i18n.translateField(`DB:Classes:${cls.id}:name`, cls.name) : cls.name;
    },
    get level() { return actor.level; },
    get exp() { return actor.exp; },
    get nextRestExp() {
      const s = actor.nextRestExpS();
      return typeof s === 'number' ? s : 0;
    },
    get hp() { return actor.hp; },
    get maxhp() { return actor.maxhp; },
    get mp() { return actor.mp; },
    get maxmp() { return actor.maxmp; },
    get atk() { return actor.atk; },
    get def() { return actor.def; },
    get spi() { return actor.spi; },
    get agi() { return actor.agi; },
    get weaponId() { return actor.weaponId; },
    get armor1Id() { return actor.armor1Id; },
    get armor2Id() { return actor.armor2Id; },
    get armor3Id() { return actor.armor3Id; },
    get armor4Id() { return actor.armor4Id; },
    get twoSwordsStyle() { return actor.twoSwordsStyle; },
    get fixEquipment() { return actor.fixEquipment; },
    get faceName() { return actor.faceName; },
    get faceIndex() { return actor.faceIndex; },
    get characterName() { return actor.characterName; },
    get characterIndex() { return actor.characterIndex; },
    get dead() { return actor.isDead(); },
    get exist() { return actor.isExist(); },
    get movable() { return actor.isMovable(); },
    get inputable() { return actor.isInputable(); },
    get lastSkillId() { return actor.lastSkillId; },
    set lastSkillId(v: number) { actor.lastSkillId = Math.max(0, (v ?? 0) | 0); },
    get states() { return actor.states(); },
    get skills() {
      return actor.skills().map((s) => localizeSkillView(s, i18n));
    },
    get equips() {
      return actor.equips().map((eq) => {
        if (!eq) return null;
        return isRPGWeapon(eq) ? localizeWeaponView(eq, i18n) : localizeArmorView(eq, i18n);
      });
    },
    get skillCommandName() {
      const cls = actor.rpgClass;
      if (cls.skill_name_valid && cls.skill_name) {
        return i18n
          ? i18n.translateField(`DB:Classes:${cls.id}:skill_name`, cls.skill_name)
          : cls.skill_name;
      }
      return undefined;
    },
    canUseSkill(skill: RPGSkill): boolean {
      const raw = rt.db.skills[skill.id] ?? skill;
      return actor.skillCanUse(raw);
    },
    calcMpCost(skill: RPGSkill): number {
      const raw = rt.db.skills[skill.id] ?? skill;
      return actor.calcMpCost(raw);
    },
    isCooperationSkill(skill: RPGSkill): boolean {
      return rt.cooperationSkills.some((c) => c.skillId === skill.id);
    },
    isStealSkill(skill: RPGSkill): boolean {
      const raw = rt.db.skills[skill.id] ?? skill;
      return getBaseItemMeta(raw).isSteal;
    },
    canEquip(item: RPGWeapon | RPGArmor): boolean {
      const raw = isRPGWeapon(item)
        ? (rt.db.weapons[item.id] ?? item)
        : (rt.db.armors[item.id] ?? item);
      return actor.isEquippable(raw);
    },
    changeEquip(equipType: number, item: RPGWeapon | RPGArmor | null): void {
      if (!item) {
        actor.changeEquip(equipType, null);
        return;
      }
      const raw = isRPGWeapon(item)
        ? (rt.db.weapons[item.id] ?? item)
        : (rt.db.armors[item.id] ?? item);
      actor.changeEquip(equipType, raw);
    },
    previewEquipStats(equipType: number, item: RPGWeapon | RPGArmor | null) {
      const saved = [actor.weaponId, actor.armor1Id, actor.armor2Id, actor.armor3Id, actor.armor4Id];
      const raw = !item
        ? null
        : isRPGWeapon(item)
          ? (rt.db.weapons[item.id] ?? item)
          : (rt.db.armors[item.id] ?? item);
      actor.changeEquip(equipType, raw, true);
      const preview = { atk: actor.atk, def: actor.def, spi: actor.spi, agi: actor.agi };
      [actor.weaponId, actor.armor1Id, actor.armor2Id, actor.armor3Id, actor.armor4Id] = [
        saved[0]!,
        saved[1]!,
        saved[2]!,
        saved[3]!,
        saved[4]!,
      ];
      return preview;
    },
  };
}

function computeUnitAverageAgi(members: readonly { agi: number }[]): number {
  if (members.length === 0) return 1;
  let total = 0;
  for (const m of members) total += m.agi;
  return total / members.length;
}

export function createSceneRuntimeAdapter(
  getRuntimeRaw: () => GameRuntime,
  recreateRuntimeRaw: () => GameRuntime,
  i18n: I18nService,
): SceneRuntimeAdapter {
  let buttonPressedProvider: ((rgssButtonCode: number) => boolean) | undefined;
  let transferLoading = false;

  const bindRuntimeHooks = (rt: GameRuntime): GameRuntime => {
    if (buttonPressedProvider && rt.isButtonPressed !== buttonPressedProvider) {
      rt.isButtonPressed = buttonPressedProvider;
    }
    return rt;
  };

  const getRuntime = (): GameRuntime => bindRuntimeHooks(getRuntimeRaw());
  const recreateRuntime = (): GameRuntime => bindRuntimeHooks(recreateRuntimeRaw());

  const mapAdapter: MapRuntimeAdapter = {
    get mapId() { return getRuntime().map.mapId; },
    get mapName() {
      const rt = getRuntime();
      const id = rt.map.mapId;
      const raw = rt.db.mapInfos[id]?.name ?? '';
      return i18n.translateField(`MAPINFO:${id}:name`, raw);
    },
    get width() { return getRuntime().map.width; },
    get height() { return getRuntime().map.height; },
    get data() { return getRuntime().map.data; },
    get passages() { return getRuntime().map.passages; },
    get displayX() { return rdiv(getRuntime().map.displayX, 8); },
    get displayY() { return rdiv(getRuntime().map.displayY, 8); },
    get loopHorizontal() { return getRuntime().map.isLoopHorizontal(); },
    get loopVertical() { return getRuntime().map.isLoopVertical(); },
    get parallaxName() { return getRuntime().map.parallaxName; },
    get parallaxLoopX() { return getRuntime().map.parallaxLoopX; },
    get parallaxLoopY() { return getRuntime().map.parallaxLoopY; },
    get parallaxOx() { return rdiv(getRuntime().map.parallaxX, 16); },
    get parallaxOy() { return rdiv(getRuntime().map.parallaxY, 16); },
    calcParallaxX(bmpWidth: number): number {
      const map = getRuntime().map as unknown as {
        parallaxLoopX: boolean;
        parallaxX: number;
        width: number;
        isLoopHorizontal(): boolean;
        calcParallaxX?(w: number): number;
      };
      if (typeof map.calcParallaxX === 'function') {
        return map.calcParallaxX(bmpWidth);
      }
      if (bmpWidth <= 0) return 0;
      if (map.parallaxLoopX) return rdiv(map.parallaxX, 16);
      if (map.isLoopHorizontal()) return 0;
      const w1 = bmpWidth - 544;
      const w2 = map.width * 32 - 544;
      if (w1 <= 0 || w2 <= 0) return 0;
      return rdiv(rdiv(map.parallaxX * w1, w2), 8);
    },
    calcParallaxY(bmpHeight: number): number {
      const map = getRuntime().map as unknown as {
        parallaxLoopY: boolean;
        parallaxY: number;
        height: number;
        isLoopVertical(): boolean;
        calcParallaxY?(h: number): number;
      };
      if (typeof map.calcParallaxY === 'function') {
        return map.calcParallaxY(bmpHeight);
      }
      if (bmpHeight <= 0) return 0;
      if (map.parallaxLoopY) return rdiv(map.parallaxY, 16);
      if (map.isLoopVertical()) return 0;
      const h1 = bmpHeight - 416;
      const h2 = map.height * 32 - 416;
      if (h1 <= 0 || h2 <= 0) return 0;
      return rdiv(rdiv(map.parallaxY * h1, h2), 8);
    },
    get screen() { return getRuntime().map.screen; },
    get weatherType() {
      const wt = getRuntime().map.screen.weatherType;
      return (wt >= 1 && wt <= 3 ? wt : 0) as 0 | 1 | 2 | 3;
    },
    get weatherPower() { return rdiv(Math.trunc(getRuntime().map.screen.weatherMax), 4); },
    get pictures() {
      return getRuntime().map.screen.pictures.filter(Boolean).map(wrapPictureView);
    },
    get characters() {
      const rt = getRuntime();
      const list: CharacterSpriteView[] = [];
      for (const ev of Object.values(rt.map.events)) {
        list.push(wrapCharacterView(ev));
      }
      for (const v of rt.map.vehicles) {
        if (v.mapId === rt.map.mapId) list.push(wrapCharacterView(v));
      }
      list.push(wrapCharacterView(rt.player));
      return list;
    },
    get playerX() { return getRuntime().player.x; },
    get playerY() { return getRuntime().player.y; },
    get playerMoving() { return getRuntime().player.isMoving(); },
    get transferring() { return getRuntime().player.isTransfer(); },
    update(dir4: 0 | 2 | 4 | 6 | 8, dashing: boolean, confirm: boolean): void {
      // [B10] Never advance interpreter/map while an async transfer is loading the next map!
      if (transferLoading) return;
      const rt = getRuntime();
      rt.system.update();
      rt.map.interpreter.update();
      rt.map.update();

      const player = rt.player;
      const wasMoving = player.isMoving();

      player.dashingInput = dashing;
      if (player.isMovable() && !rt.map.interpreter.isRunning()) {
        switch (dir4) {
          case 2: player.moveDown(); break;
          case 4: player.moveLeft(); break;
          case 6: player.moveRight(); break;
          case 8: player.moveUp(); break;
        }
      }

      player.update();

      if (!player.isMoving()) {
        if (wasMoving && !player.checkEventTriggerHere([1, 2])) {
          if (!rt.system.encounterDisabled && player.encounterCount > 0) {
            player.updateEncounter();
          }
        }
        if (confirm && player.isMovable() && !rt.map.interpreter.isRunning()) {
          if (!player.getOnOffVehicle()) {
            if (!player.checkEventTriggerHere([0])) {
              player.checkEventTriggerThere([0, 1, 2]);
            }
          }
        }
      }
    },
    async performTransfer(): Promise<void> {
      transferLoading = true;
      try {
        const rt = getRuntime();
        const targetMapId = rt.player.newMapId;
        await i18n.preloadMap(targetMapId);
        await rt.player.performTransferAsync();
        rt.map.autoplay();
      } finally {
        transferLoading = false;
      }
    },
    movePlayerTowardTile(tileX: number, tileY: number): void {
      if (transferLoading) return;
      const rt = getRuntime();
      const p = rt.player;
      if (!p.isMovable() || rt.map.interpreter.isRunning()) return;
      const dx = tileX - p.x;
      const dy = tileY - p.y;
      if (dx === 0 && dy === 0) {
        p.checkEventTriggerHere([0]);
        return;
      }
      if (Math.abs(dx) >= Math.abs(dy)) {
        if (dx > 0) p.moveRight();
        else p.moveLeft();
      } else {
        if (dy > 0) p.moveDown();
        else p.moveUp();
      }
    },
    checkEncounter() {
      if (transferLoading) return null;
      const rt = getRuntime();
      if (rt.map.interpreter.isRunning() || rt.system.encounterDisabled) return null;
      if (rt.player.encounterCount <= 0 && !rt.player.inAirship()) {
        const troopId = rt.player.makeEncounterTroopId();
        if (troopId > 0 && rt.db.troops[troopId]) {
          rt.player.makeEncounterCount();
          return { troopId, canEscape: true, canLose: false };
        }
      }
      return null;
    },
    onSaveComplete(): void {
      getRuntime().system.saveCount += 1;
    },
  };

  const messageAdapter: MessageStateBridge & { readonly isJapaneseLocale: boolean } = {
    get texts() { return getRuntime().message.texts; },
    get faceName() { return getRuntime().message.faceName; },
    get faceIndex() { return getRuntime().message.faceIndex; },
    get background() { return getRuntime().message.background; },
    get position() { return getRuntime().message.position; },
    get choiceStart() { return getRuntime().message.choiceStart; },
    get choiceMax() { return getRuntime().message.choiceMax; },
    get choiceCancelType() { return getRuntime().message.choiceCancelType; },
    get choiceProc() { return getRuntime().message.choiceProc; },
    get numInputVariableId() { return getRuntime().message.numInputVariableId; },
    get numInputDigitsMax() { return getRuntime().message.numInputDigitsMax; },
    get visible() { return getRuntime().message.visible; },
    set visible(v: boolean) { getRuntime().message.visible = v; },
    get inBattle() { return getRuntime().temp.inBattle; },
    get isJapaneseLocale() { return i18n.locale === 'ja'; },
    getVariable(id: number): number { return getRuntime().variables.get(id); },
    setVariable(id: number, value: number): void { getRuntime().variables.set(id, value); },
    getActorName(id: number): string {
      const rt = getRuntime();
      const actor = rt.actors.get(id);
      if (!actor) return '';
      const rawDefault = rt.db.actors[id]?.name ?? actor.name;
      return actor.name === rawDefault
        ? i18n.translateField(`DB:Actors:${id}:name`, actor.name)
        : actor.name;
    },
    getGold(): number { return getRuntime().party.gold; },
    getGoldUnit(): string { return getRuntime().vocab.gold; },
    clear(): void {
      const msg = getRuntime().message;
      const doneProc = msg.mainProc;
      msg.clear();
      doneProc?.();
    },
  };

  return {
    get db() { return getRuntime().db; },
    get i18n() { return i18n; },
    setButtonPressedProvider(fn: (rgssButtonCode: number) => boolean): void {
      buttonPressedProvider = fn;
      getRuntime().isButtonPressed = fn;
    },
    isInterpreterRunning(): boolean {
      return getRuntime().map.interpreter.isRunning();
    },
    tickFrameCount(): void {
      getRuntime().frameCount += 1;
    },
    tickSystemTimer(): void {
      getRuntime().system.update();
    },
    getTimerState(): { working: boolean; totalFrames: number } {
      const sys = getRuntime().system;
      return { working: sys.timerWorking, totalFrames: sys.timer };
    },
    getLastActorIndex(): number {
      return getRuntime().party.lastActorIndex;
    },
    setLastActorIndex(idx: number): void {
      getRuntime().party.lastActorIndex = Math.max(0, idx | 0);
    },
    getLastItemId(): number {
      return getRuntime().party.lastItemId;
    },
    setLastItemId(id: number): void {
      getRuntime().party.lastItemId = Math.max(0, id | 0);
    },
    getLastTargetIndex(): number {
      return getRuntime().party.lastTargetIndex;
    },
    setLastTargetIndex(idx: number): void {
      getRuntime().party.lastTargetIndex = Math.max(0, idx | 0);
    },
    getLastFileIndex(): number {
      return getRuntime().temp.lastFileIndex;
    },
    setLastFileIndex(idx: number): void {
      getRuntime().temp.lastFileIndex = Math.max(0, idx | 0);
    },
    async setupNewGame(): Promise<void> {
      const rt = recreateRuntime();
      await i18n.preloadMap(rt.db.system.start_map_id);
      await rt.setupNewGame();
    },
    getPlaytimeSec(): number {
      const rt = getRuntime();
      return Math.floor(rt.frameCount / Math.max(1, rt.frameRate));
    },
    getGold(): number { return getRuntime().party.gold; },
    gainGold(amount: number): void { getRuntime().party.gainGold(amount); },
    getPartyMembers(): RuntimeActorAdapter[] {
      const rt = getRuntime();
      return rt.party.members().map((a) => wrapActorAdapter(rt, a, i18n));
    },
    getActor(actorId: number): RuntimeActorAdapter | null {
      const rt = getRuntime();
      const a = rt.actors.get(actorId);
      return a ? wrapActorAdapter(rt, a, i18n) : null;
    },
    getItems() {
      const rt = getRuntime();
      return rt.party
        .items()
        .filter(isRPGItem)
        .map((it) => ({
          item: localizeItemView(it, i18n),
          count: rt.party.itemNumber(it),
        }));
    },
    getAllInventoryEquipAndItems() {
      const rt = getRuntime();
      return rt.party.items().map((it) => {
        if (isRPGItem(it)) {
          return { kind: 0 as const, item: localizeItemView(it, i18n), count: rt.party.itemNumber(it) };
        }
        if (isRPGWeapon(it)) {
          return { kind: 1 as const, item: localizeWeaponView(it, i18n), count: rt.party.itemNumber(it) };
        }
        return { kind: 2 as const, item: localizeArmorView(it, i18n), count: rt.party.itemNumber(it) };
      });
    },
    getEquippableItems(actorView: RuntimeActorAdapter, equipType: number) {
      const rt = getRuntime();
      const actor = rt.actors.get(actorView.id);
      if (!actor) return [];
      const wantWeapons = equipType === 0 || (equipType === 1 && actor.twoSwordsStyle);
      const out: Array<{ item: RPGWeapon | RPGArmor; count: number }> = [];
      for (const it of rt.party.items()) {
        if (wantWeapons && isRPGWeapon(it) && actor.isEquippable(it)) {
          out.push({ item: localizeWeaponView(it, i18n), count: rt.party.itemNumber(it) });
        } else if (
          !wantWeapons &&
          isRPGArmor(it) &&
          it.kind === equipType - 1 &&
          actor.isEquippable(it)
        ) {
          out.push({ item: localizeArmorView(it, i18n), count: rt.party.itemNumber(it) });
        }
      }
      return out;
    },
    getItemNumber(kind: 0 | 1 | 2, id: number): number {
      const rt = getRuntime();
      const obj = kind === 0 ? rt.db.items[id] : kind === 1 ? rt.db.weapons[id] : rt.db.armors[id];
      return rt.party.itemNumber(obj);
    },
    gainItem(kind: 0 | 1 | 2, id: number, delta: number): void {
      const rt = getRuntime();
      const obj = kind === 0 ? rt.db.items[id] : kind === 1 ? rt.db.weapons[id] : rt.db.armors[id];
      rt.party.gainItem(obj, delta);
    },
    canUseItemOnMap(item: RPGItem): boolean {
      const raw = getRuntime().db.items[item.id] ?? item;
      return menuOk(raw) && getRuntime().party.itemCanUse(raw);
    },
    useItemOnMenu(item: RPGItem, targetActorIndex: number): boolean {
      const rt = getRuntime();
      const raw = rt.db.items[item.id] ?? item;
      if (!rt.party.itemCanUse(raw)) return false;
      const members = rt.party.members();
      const targets =
        raw.scope === 0
          ? []
          : raw.scope === 8 || raw.scope === 10
            ? members
            : members[targetActorIndex]
              ? [members[targetActorIndex]!]
              : [];
      let effective = false;
      for (const t of targets) {
        t.itemEffect(t, raw);
        if (!t.skipped) effective = true;
      }
      if (raw.common_event_id > 0) {
        rt.temp.commonEventId = raw.common_event_id;
        effective = true;
      }
      if (effective && raw.consumable) {
        rt.party.consumeItem(raw);
      }
      return effective;
    },
    useSkillOnMenu(userActorIndex: number, skill: RPGSkill, targetActorIndex: number): boolean {
      const rt = getRuntime();
      const raw = rt.db.skills[skill.id] ?? skill;
      const members = rt.party.members();
      const user = members[userActorIndex];
      if (!user || !user.skillCanUse(raw)) return false;
      const targets =
        raw.scope === 0
          ? []
          : raw.scope === 11
            ? [user]
            : raw.scope === 8 || raw.scope === 10
              ? members
              : members[targetActorIndex]
                ? [members[targetActorIndex]!]
                : [];
      let effective = false;
      for (const t of targets) {
        t.skillEffect(user, raw);
        if (!t.skipped) effective = true;
      }
      if (raw.common_event_id > 0) {
        rt.temp.commonEventId = raw.common_event_id;
        effective = true;
      }
      if (effective) {
        user.mp = user.mp - user.calcMpCost(raw);
      }
      return effective;
    },
    isSaveDisabled(): boolean { return getRuntime().system.saveDisabled; },
    isMenuDisabled(): boolean { return getRuntime().system.menuDisabled; },
    getBattleWait(): number { return getRuntime().system.battleWait; },
    getBattleBgm(): RPGAudioFile { return getRuntime().system.battleBgm; },
    getBattleEndMe(): RPGAudioFile { return getRuntime().system.battleEndMe; },
    getMapBgm(): RPGAudioFile {
      return getRuntime().temp.mapBgm ?? { name: '', volume: 100, pitch: 100 };
    },
    getMapBgs(): RPGAudioFile {
      return getRuntime().temp.mapBgs ?? { name: '', volume: 100, pitch: 100 };
    },
    setSavedMapAudio(bgm: RPGAudioFile, bgs: RPGAudioFile): void {
      const rt = getRuntime();
      rt.temp.mapBgm = bgm;
      rt.temp.mapBgs = bgs;
    },
    consumeNextScene() {
      const rt = getRuntime();
      const next = rt.temp.nextScene;
      if (!next) return { scene: null };
      rt.temp.nextScene = null;
      if (next === 'battle') {
        return {
          scene: 'battle',
          troopId: rt.troop.troopId || 1,
          canEscape: rt.troop.canEscape,
          canLose: rt.troop.canLose,
        };
      }
      if (next === 'shop') {
        const goods: ShopGoodSpec[] = (rt.temp.shopGoods ?? []).map((row) => ({
          kind: (Number(row[0] ?? 0) as 0 | 1 | 2),
          id: Number(row[1] ?? 1),
          price: Number(row[2] ?? 0) === 1 ? Number(row[3] ?? 0) : undefined,
        }));
        return {
          scene: 'shop',
          shopGoods: goods,
          shopPurchaseOnly: rt.temp.shopPurchaseOnly,
        };
      }
      if (next === 'name') {
        return {
          scene: 'name',
          nameActorId: rt.temp.nameActorId,
          nameMaxChar: rt.temp.nameMaxChar,
        };
      }
      if (next === 'menu' || next === 'save' || next === 'gameover' || next === 'title') {
        return { scene: next };
      }
      return { scene: null };
    },
    setActorName(actorId: number, name: string): void {
      const actor = getRuntime().actors.get(actorId);
      if (actor) actor.name = name;
    },
    map: mapAdapter,
    message: messageAdapter,
    createBattleController(
      troopId: number,
      canEscape: boolean,
      canLose: boolean,
      isRandomEncounter = false,
    ): BattleControllerAdapter {
      const rt = getRuntime();
      rt.battle.deferCollapseVisuals = true;
      rt.battle.start(troopId, canEscape, canLose);

      // [B2] Preemptive & Surprise rolls on random encounters only (`075_Scene_Map.rb:131-146`)
      if (isRandomEncounter) {
        const partyWithAgi = rt.party as unknown as { agi?(): number };
        const troopWithAgi = rt.troop as unknown as { agi?(): number };
        const actorsAgi =
          typeof partyWithAgi.agi === 'function'
            ? partyWithAgi.agi()
            : computeUnitAverageAgi(rt.party.members());
        const enemiesAgi =
          typeof troopWithAgi.agi === 'function'
            ? troopWithAgi.agi()
            : computeUnitAverageAgi(rt.troop.members());
        const preemptRate = actorsAgi >= enemiesAgi ? 5 : 3;
        const surpriseRate = actorsAgi >= enemiesAgi ? 3 : 5;
        if (rt.rng.rand(100) < preemptRate) {
          rt.troop.preemptive = true;
          rt.troop.surprise = false;
        } else if (rt.rng.rand(100) < surpriseRate) {
          rt.troop.preemptive = false;
          rt.troop.surprise = true;
        }
      }

      const localizedEnemyName = (en: Game_Enemy): string => {
        const base = i18n.translateField(`DB:Enemies:${en.enemyId}:name`, en.originalName);
        return en.plural ? base + en.letter : base;
      };

      const wrapEnemy = (idx: number): RuntimeEnemyAdapter => {
        const e = rt.troop.members()[idx]!;
        return {
          index: idx,
          get enemyId() { return e.enemyId; },
          get name() {
            return localizedEnemyName(e);
          },
          get hp() { return e.hp; },
          get maxhp() { return e.maxhp; },
          get mp() { return e.mp; },
          get maxmp() { return e.maxmp; },
          get exp() { return e.exp; },
          get gold() { return e.gold; },
          get battlerName() { return e.battlerName; },
          get battlerHue() { return e.battlerHue; },
          get screenX() { return e.screenX; },
          get screenY() { return e.screenY; },
          get screenZ() { return 100; },
          get useSprite() { return true; },
          get dead() { return e.isDead(); },
          get hidden() { return e.hidden; },
          get exist() { return e.isExist(); },
          get whiteFlash() { return e.whiteFlash; },
          set whiteFlash(v: boolean) { e.whiteFlash = v; },
          get blink() { return e.blink; },
          set blink(v: boolean) { e.blink = v; },
          get collapse() { return e.collapse; },
          set collapse(v: boolean) { e.collapse = v; },
          get animationId() { return e.animationId; },
          set animationId(v: number) { e.animationId = v; },
          get animationMirror() { return e.animationMirror; },
          set animationMirror(v: boolean) { e.animationMirror = v; },
        };
      };

      let escapeRatio = rt.battle.makeEscapeRatio();

      const findEnemyIndexByName = (targetName?: string): number => {
        if (!targetName) return -1;
        const enemies = rt.troop.members();
        for (let i = 0; i < enemies.length; i++) {
          const en = enemies[i]!;
          const locName = localizedEnemyName(en);
          const rawName = en.plural ? en.originalName + en.letter : en.originalName;
          if (en.name === targetName || locName === targetName || rawName === targetName) return i;
        }
        return -1;
      };

      const isActorName = (targetName?: string): boolean => {
        if (!targetName) return false;
        for (const a of rt.party.members()) {
          const loc = wrapActorAdapter(rt, a, i18n).name;
          if (a.name === targetName || loc === targetName) return true;
        }
        return false;
      };

      /**
       * Converts a single battler action's `BattleLogEntry[]` into 1+ ordered UI steps:
       * - [B4] Clears message box at action start & splits multi-target logs into per-target pages
       * - [B5] Attaches authentic SFX (`attack`, `skill`, `item`, `enemy_damage`, `actor_damage`,
       *        `miss`, `evasion`, `recovery`, `enemy_collapse`, `actor_collapse`), enemy blink/collapse,
       *        and screen shake on actor damage
       * - [B6] Targets exact enemy indices for enemy-targeted animations and `'actor'` / `'screen'`
       *        for party heals/buffs/screen effects (never attaching party heals to `enemies[0]`)
       */
      const buildActionSteps = (
        entries: BattleLogEntry[],
        active: Game_Battler | null,
        deadEnemiesBefore: Set<number>,
        deadActorsBefore: Set<number>,
      ): BattleTurnStepResult[] => {
        if (entries.length === 0) return [];

        let animId = 0;
        let animId2 = 0;
        let isHealingAction = false;
        let targetsAlliesOfActor = false;
        let isAoe = false;
        const actionSfx: BattleStepSfxKind[] = [];

        const resolveAttackAnim = () => {
          if (active?.isActor()) {
            animId = (active as Game_Actor).atkAnimationId();
            animId2 = (active as Game_Actor).atkAnimationId2();
          } else {
            actionSfx.push('attack');
          }
        };

        if (active?.action.isSkill() && active.action.skill) {
          const sk = active.action.skill;
          actionSfx.push('skill');
          if (sk.animation_id < 0) {
            resolveAttackAnim();
          } else {
            animId = sk.animation_id;
          }
          isHealingAction = sk.base_damage < 0;
          targetsAlliesOfActor = active.isActor() ? sk.scope >= 7 : sk.scope <= 6;
          isAoe = sk.scope === 2 || sk.scope === 5 || sk.scope === 6 || sk.scope === 8 || sk.scope === 10;
        } else if (active?.action.isItem() && active.action.item) {
          const it = active.action.item;
          actionSfx.push('item');
          if (it.animation_id < 0) {
            resolveAttackAnim();
          } else {
            animId = it.animation_id;
          }
          isHealingAction = it.base_damage < 0 || it.hp_recovery > 0 || it.hp_recovery_rate > 0 || it.mp_recovery > 0 || it.mp_recovery_rate > 0;
          targetsAlliesOfActor = active.isActor() ? it.scope >= 7 : it.scope <= 6;
          isAoe = it.scope === 2 || it.scope === 5 || it.scope === 6 || it.scope === 8 || it.scope === 10;
        } else if (active?.action.isAttack()) {
          resolveAttackAnim();
          targetsAlliesOfActor = !active.isActor();
        }

        const contextKeys = [...rt.battle.lastStepContextKeys];
        const animObj = animId > 0 ? rt.db.animations[animId] : null;
        if (animObj?.animation1_name) {
          contextKeys.push(`GRAPHIC:Animations/${animObj.animation1_name}`);
        }
        if (animObj?.animation2_name) {
          contextKeys.push(`GRAPHIC:Animations/${animObj.animation2_name}`);
        }

        // Collect newly collapsed enemies/actors
        const newlyDeadEnemies: number[] = [];
        rt.troop.members().forEach((e: Game_Enemy, idx: number) => {
          if (e.isDead() && !deadEnemiesBefore.has(idx)) newlyDeadEnemies.push(idx);
        });
        const newlyDeadActors: number[] = [];
        rt.party.members().forEach((a: Game_Actor, idx: number) => {
          if (a.isDead() && !deadActorsBefore.has(idx)) newlyDeadActors.push(idx);
        });

        // Separate leading action narration lines from target result entries
        const headerLines: string[] = [];
        const outcomeEntries: BattleLogEntry[] = [];
        let seenOutcome = false;
        for (const entry of entries) {
          if (!seenOutcome && (entry.kind === 'action' || entry.kind === 'system')) {
            headerLines.push(entry.text);
          } else {
            seenOutcome = true;
            outcomeEntries.push(entry);
          }
        }

        // Determine exact ordered target indices (preserving duplicates for [094] SNF::SEQUENCEANIME!)
        const exactEnemyTargets = rt.battle.lastStepAnimTargets
          .filter((t) => !t.isActor)
          .map((t) => t.index);
        const exactActorTargets = rt.battle.lastStepAnimTargets
          .filter((t) => t.isActor)
          .map((t) => t.index);
        const matchedEnemyIndices: number[] = [];
        for (const entry of outcomeEntries) {
          const eIdx = findEnemyIndexByName(entry.targetName);
          if (eIdx >= 0 && !matchedEnemyIndices.includes(eIdx)) {
            matchedEnemyIndices.push(eIdx);
          }
        }
        let animTargetType: 'enemy' | 'actor' | 'screen' =
          animObj?.position === 3
            ? 'screen'
            : targetsAlliesOfActor
              ? 'actor'
              : 'enemy';
        let animTargetIndices: number[] = [];
        if (animTargetType === 'enemy') {
          if (exactEnemyTargets.length > 0) {
            animTargetIndices = exactEnemyTargets;
          } else if (matchedEnemyIndices.length > 0) {
            animTargetIndices = matchedEnemyIndices;
          } else if (isAoe) {
            rt.troop.members().forEach((e, i) => {
              if (!e.hidden && (!e.isDead() || newlyDeadEnemies.includes(i))) {
                animTargetIndices.push(i);
              }
            });
          } else if (active?.action.targetIndex !== undefined && active.action.targetIndex >= 0) {
            animTargetIndices = [active.action.targetIndex];
          }
        } else if (animTargetType === 'actor') {
          animTargetIndices = exactActorTargets.length > 0 ? exactActorTargets : [0];
        }

        // Group outcome entries by targetName (and max 3 lines per page so header + 3 lines <= 4!)
        const groups: BattleLogEntry[][] = [];
        if (outcomeEntries.length > 0) {
          let current: BattleLogEntry[] = [];
          let currentTarget: string | undefined = outcomeEntries[0]?.targetName;
          const maxOutcomesPerPage = Math.max(1, 4 - Math.min(1, headerLines.length));
          for (const entry of outcomeEntries) {
            const targetSwitched =
              current.length > 0 &&
              entry.targetName !== undefined &&
              currentTarget !== undefined &&
              entry.targetName !== currentTarget;
            if (targetSwitched || current.length >= maxOutcomesPerPage) {
              groups.push(current);
              current = [];
              currentTarget = entry.targetName;
            }
            if (entry.targetName !== undefined) currentTarget = entry.targetName;
            current.push(entry);
          }
          if (current.length > 0) groups.push(current);
        }

        const buildSfxAndVisuals = (
          group: BattleLogEntry[],
          includeActionSfx: boolean,
        ): {
          sfx: BattleStepSfxKind[];
          shakeScreen: boolean;
          blinkEnemyIndices: number[];
          collapseEnemyIndices: number[];
        } => {
          const sfx: BattleStepSfxKind[] = includeActionSfx ? [...actionSfx] : [];
          let shakeScreen = false;
          const blinkEnemyIndices: number[] = [];
          const collapseEnemyIndices: number[] = [];

          const pushSfx = (k: BattleStepSfxKind) => {
            if (!sfx.includes(k)) sfx.push(k);
          };

          for (const entry of group) {
            const eIdx = findEnemyIndexByName(entry.targetName);
            const targetIsActor = eIdx < 0 && isActorName(entry.targetName);
            const looksLikeRecovery =
              isHealingAction || /回復|恢复|回复/.test(entry.text);

            if (entry.kind === 'miss') {
              pushSfx('miss');
            } else if (entry.kind === 'evade') {
              pushSfx('evasion');
            } else if (entry.kind === 'damage') {
              if (looksLikeRecovery) {
                pushSfx('recovery');
              } else if (eIdx >= 0) {
                pushSfx('enemy_damage');
                if (!blinkEnemyIndices.includes(eIdx)) blinkEnemyIndices.push(eIdx);
              } else if (targetIsActor || targetsAlliesOfActor) {
                pushSfx('actor_damage');
                shakeScreen = true;
              }
            } else if (entry.kind === 'state' && entry.stateId === 1) {
              // [086_Scene_Battle.rb:1127-1137] Unified collapse trigger on newly added Knockout state (HP=0 or 0-damage instant death)!
              if (eIdx >= 0) {
                if (!collapseEnemyIndices.includes(eIdx)) collapseEnemyIndices.push(eIdx);
                pushSfx('enemy_collapse');
              } else if (targetIsActor || targetsAlliesOfActor) {
                pushSfx('actor_collapse');
              }
            }
          }
          return { sfx, shakeScreen, blinkEnemyIndices, collapseEnemyIndices };
        };

        // Action with no outcome entries (e.g. Guard / Wait)
        if (groups.length === 0) {
          return [
            {
              messages: headerLines.slice(0, 4),
              clearBefore: true,
              contextKeys,
              animationId: animId > 0 ? animId : undefined,
              secondaryAnimationId: animId2 > 0 ? animId2 : undefined,
              animationTargetType: animTargetType,
              animationTargetIndices: animTargetIndices,
              sfx: actionSfx,
              waitFrames: animId > 0 ? 20 : 24,
              waitForAnimation: animId > 0,
            },
          ];
        }

        const steps: BattleTurnStepResult[] = [];
        const hasLeadAnimation = animId > 0;
        if (hasLeadAnimation) {
          // [086_Scene_Battle.rb:917-925] Display cast narration & play full animation BEFORE showing damage/outcomes!
          steps.push({
            messages: headerLines.slice(0, 4),
            clearBefore: true,
            contextKeys,
            animationId: animId,
            secondaryAnimationId: animId2 > 0 ? animId2 : undefined,
            animationTargetType: animTargetType,
            animationTargetIndices: animTargetIndices,
            sfx: actionSfx,
            waitFrames: 20,
            waitForAnimation: true,
          });
        }

        for (let gi = 0; gi < groups.length; gi++) {
          const group = groups[gi]!;
          const groupLines = group.map((e) => e.text).filter((t) => t.length > 0);
          const isFirst = gi === 0;
          const { sfx, shakeScreen, blinkEnemyIndices, collapseEnemyIndices } = buildSfxAndVisuals(
            group,
            isFirst && !hasLeadAnimation,
          );
          if (isFirst && hasLeadAnimation) {
            const shownHeaderCount = Math.min(4, headerLines.length);
            const canAppendUnderHeader = shownHeaderCount + groupLines.length <= 4;
            const messages = canAppendUnderHeader
              ? groupLines
              : [...(headerLines.length > 0 ? [headerLines[0]!] : []), ...groupLines].slice(
                  0,
                  4,
                );
            steps.push({
              messages,
              clearBefore: !canAppendUnderHeader,
              sfx,
              shakeScreen,
              blinkEnemyIndices,
              collapseEnemyIndices,
              waitFrames: 24,
            });
            continue;
          }
          const prefix = isFirst
            ? headerLines.slice(0, Math.max(1, 4 - groupLines.length))
            : headerLines.length > 0
              ? [headerLines[0]!]
              : [];
          steps.push({
            messages: [...prefix, ...groupLines].slice(0, 4),
            clearBefore: true,
            contextKeys: isFirst ? contextKeys : undefined,
            sfx,
            shakeScreen,
            blinkEnemyIndices,
            collapseEnemyIndices,
            waitFrames: isFirst ? 24 : 22,
          });
        }
        return steps;
      };

      const snapshotDeadSets = () => {
        const deadEnemies = new Set<number>();
        rt.troop.members().forEach((e, i) => {
          if (e.isDead()) deadEnemies.add(i);
        });
        const deadActors = new Set<number>();
        rt.party.members().forEach((a, i) => {
          if (a.isDead()) deadActors.add(i);
        });
        return { deadEnemies, deadActors };
      };

      return {
        troopId,
        canEscape,
        canLose,
        get turnCount() { return rt.troop.turnCount; },
        get enemies() { return rt.troop.members().map((_, i) => wrapEnemy(i)); },
        get screen() { return rt.troop.screen; },
        get pictures() { return rt.troop.screen.pictures.filter(Boolean).map(wrapPictureView); },
        isSurprise(): boolean {
          return rt.troop.surprise;
        },
        isPartyInputable(): boolean {
          return rt.party.isInputable();
        },
        startBattle(): string[] {
          const lines = rt.troop.enemyNames().map((n) => sprintf(rt.vocab.get('Emerge'), n));
          if (rt.troop.preemptive) lines.push(sprintf(rt.vocab.get('Preemptive'), rt.party.name()));
          else if (rt.troop.surprise) lines.push(sprintf(rt.vocab.get('Surprise'), rt.party.name()));
          escapeRatio = rt.battle.makeEscapeRatio();
          return lines;
        },
        setupBattleEvent(): void {
          rt.troop.setupBattleEvent();
        },
        setupTurnEndBattleEvent(): void {
          rt.troop.turnEnding = true;
          rt.troop.setupBattleEvent();
          rt.troop.turnEnding = false;
        },
        isEventRunning(): boolean {
          return rt.troop.interpreter.isRunning() || rt.message.busy || rt.message.visible;
        },
        // [A3] Command 339 Force Action support so battle events never deadlock!
        hasForcingBattler(): boolean {
          return rt.troop.forcingBattler !== null;
        },
        stepForcedAction(): BattleTurnStepResult[] {
          const forced = rt.troop.forcingBattler;
          if (!forced) return [];
          const { deadEnemies, deadActors } = snapshotDeadSets();
          const beforeIdx = rt.battle.logs.length;
          const battleExt = rt.battle as unknown as { executeForcedAction?(): boolean };
          if (typeof battleExt.executeForcedAction === 'function') {
            battleExt.executeForcedAction();
          } else {
            rt.battle.activeBattler = forced;
            const idx = rt.battle.actionBattlers.indexOf(forced);
            if (idx >= 0) rt.battle.actionBattlers.splice(idx, 1);
            rt.troop.forcingBattler = null;
            forced.action.prepare();
            if (forced.action.isValid()) {
              rt.battle.executeAction();
            }
          }
          const newEntries = rt.battle.logs.slice(beforeIdx);
          return buildActionSteps(newEntries, forced, deadEnemies, deadActors);
        },
        startScreenShake(power: number, speed: number, duration: number): void {
          rt.troop.screen.startShake(power, speed, duration);
        },
        setActorAction(actorIndex: number, action: BattleActionDescriptor): void {
          const actor = rt.party.members()[actorIndex];
          if (!actor) return;
          actor.action.clear();
          if (action.kind === 'attack') {
            actor.action.setAttack();
          } else if (action.kind === 'guard') {
            actor.action.setGuard();
          } else if (action.kind === 'skill' && action.skillId) {
            actor.action.setSkill(action.skillId);
            actor.lastSkillId = action.skillId;
          } else if (action.kind === 'item' && action.itemId) {
            actor.action.setItem(action.itemId);
            rt.party.lastItemId = action.itemId;
          }
          actor.action.targetIndex = action.targetIndex;
        },
        attemptEscape() {
          const lines = [sprintf(rt.vocab.get('EscapeStart'), rt.party.name())];
          const success = rt.troop.preemptive ? true : rt.rng.rand(100) < escapeRatio;
          if (success) {
            return { escaped: true, messages: lines };
          }
          escapeRatio += 10;
          lines.push(rt.vocab.get('EscapeFailure'));
          return { escaped: false, messages: lines };
        },
        beginTurn(): void {
          rt.battle.logs = [];
          rt.battle.startMain(true);
        },
        // [B1] Failed Escape -> enemies still take their turn (`086_Scene_Battle#process_escape`)
        beginEnemyOnlyTurn(): void {
          const battleExt = rt.battle as unknown as { startEnemyOnlyMain?(): void };
          rt.battle.logs = [];
          if (typeof battleExt.startEnemyOnlyMain === 'function') {
            battleExt.startEnemyOnlyMain();
          } else {
            rt.party.clearActions();
            rt.battle.startMain(true);
          }
        },
        // [B7] Immobilized party member state messages (`message3`, `086_Scene_Battle:826-835`)
        getImmobilizedPartyMessages(): string[] {
          const battleExt = rt.battle as unknown as { collectImmobilizedPartyMessages?(): string[] };
          if (typeof battleExt.collectImmobilizedPartyMessages === 'function') {
            return battleExt.collectImmobilizedPartyMessages();
          }
          const lines: string[] = [];
          for (const actor of rt.party.members()) {
            if (actor.isDead() || actor.isMovable()) continue;
            const aName = wrapActorAdapter(rt, actor, i18n).name;
            for (const st of actor.states()) {
              if (st.message3) {
                const msg3 = i18n.translateField(`DB:States:${st.id}:message3`, st.message3);
                lines.push(`${aName}${msg3}`);
                break;
              }
            }
          }
          return lines;
        },
        stepAction(): { step: BattleTurnStepResult | null; steps?: BattleTurnStepResult[]; more: boolean } {
          const { deadEnemies, deadActors } = snapshotDeadSets();
          const beforeIdx = rt.battle.logs.length;
          const cont = rt.battle.processAction();
          const newEntries = rt.battle.logs.slice(beforeIdx);
          if (newEntries.length > 0) {
            const steps = buildActionSteps(newEntries, rt.battle.activeBattler, deadEnemies, deadActors);
            return { step: steps[0] ?? null, steps, more: cont };
          }
          return { step: null, steps: [], more: cont };
        },
        executeTurn(): BattleTurnStepResult[] {
          rt.battle.logs = [];
          rt.battle.startMain(true);
          const steps: BattleTurnStepResult[] = [];
          let safety = 0;
          while (safety < 200) {
            safety++;
            const { deadEnemies, deadActors } = snapshotDeadSets();
            const beforeIdx = rt.battle.logs.length;
            const cont = rt.battle.processAction();
            const newEntries = rt.battle.logs.slice(beforeIdx);
            if (newEntries.length > 0) {
              steps.push(...buildActionSteps(newEntries, rt.battle.activeBattler, deadEnemies, deadActors));
            }
            if (!cont) break;
          }
          return steps;
        },
        checkOutcome() {
          if (rt.party.isAllDead()) return 'defeat';
          if (rt.troop.isAllDead()) return 'victory';
          if (rt.temp.nextScene === 'map') return 'abort';
          return 'ongoing';
        },
        processVictoryRewards(): string[] {
          const lines: string[] = [];
          const exp = rt.troop.expTotal();
          const gold = rt.troop.goldTotal();
          rt.party.gainGold(gold);
          lines.push(sprintf(rt.vocab.get('Victory'), rt.party.name()));
          if (exp > 0) lines.push(sprintf(rt.vocab.get('ObtainExp'), exp));
          if (gold > 0) lines.push(sprintf(rt.vocab.get('ObtainGold'), gold, rt.vocab.gold));
          for (const drop of rt.troop.makeDropItems()) {
            rt.party.gainItem(drop, 1);
            const dropKey = isRPGItem(drop)
              ? `DB:Items:${drop.id}`
              : isRPGWeapon(drop)
                ? `DB:Weapons:${drop.id}`
                : `DB:Armors:${drop.id}`;
            i18n.recordEncountered([dropKey], rt.map.mapId);
            const dropName = isRPGItem(drop)
              ? localizeItemView(drop, i18n).name
              : isRPGWeapon(drop)
                ? localizeWeaponView(drop, i18n).name
                : localizeArmorView(drop, i18n).name;
            lines.push(sprintf(rt.vocab.get('ObtainItem'), dropName));
          }
          for (const actor of rt.party.members()) {
            if (actor.isDead()) continue;
            const prevLv = actor.level;
            const prevSkills = actor.skills().map((s) => s.id);
            const gain = actor.doubleExpGain ? exp * 2 : exp;
            actor.changeExp(actor.exp + gain, false);
            if (actor.level > prevLv) {
              const aName = wrapActorAdapter(rt, actor, i18n).name;
              lines.push(sprintf(rt.vocab.get('LevelUp'), aName, rt.vocab.level, actor.level));
              for (const sk of actor.skills()) {
                if (!prevSkills.includes(sk.id)) {
                  i18n.recordEncountered([`DB:Skills:${sk.id}`], rt.map.mapId);
                  lines.push(
                    sprintf(rt.vocab.get('ObtainSkill'), localizeSkillView(sk, i18n).name),
                  );
                }
              }
            }
          }
          return lines;
        },
        update(advanceInterpreter = true): void {
          rt.troop.screen.update();
          if (advanceInterpreter) {
            rt.troop.interpreter.update();
          }
        },
        endBattle(result: 0 | 1 | 2): void {
          const proc = rt.temp.battleProc;
          rt.temp.battleProc = null;
          rt.party.clearActions();
          rt.party.removeStatesBattle();
          rt.troop.clear();
          rt.temp.inBattle = false;
          for (const actor of rt.party.members()) {
            actor.rxChgAtk = 0;
            actor.rxChgDef = 0;
            actor.rxChgAgi = 0;
            actor.rxChgSpi = 0;
            actor.rxChgParams = [0, 0, 0, 0];
          }
          proc?.(result);
        },
      };
    },
    getAnimation(id: number) {
      return getRuntime().db.animations[id] ?? null;
    },
    buildSaveSnapshot(slot: number): { header: SaveSlotHeader; payload: SaveDataSnapshot } {
      const rt = getRuntime();
      const payload = rt.extractSaveData();
      const rawMapName = rt.db.mapInfos[rt.map.mapId]?.name ?? '';
      const header: SaveSlotHeader = {
        slot,
        savedAt: new Date().toISOString(),
        playtimeSec: Math.floor(rt.frameCount / Math.max(1, rt.frameRate)),
        mapId: rt.map.mapId,
        mapName: i18n.translateField(`MAPINFO:${rt.map.mapId}:name`, rawMapName),
        gold: rt.party.gold,
        party: rt.party.members().map((a) => ({
          actorId: a.id,
          name: wrapActorAdapter(rt, a, i18n).name,
          level: a.level,
          characterName: a.characterName,
          characterIndex: a.characterIndex,
          faceName: a.faceName,
          faceIndex: a.faceIndex,
        })),
        version: rt.db.system.version_id,
      };
      return { header, payload };
    },
    async restoreFromSave(payload: unknown): Promise<void> {
      const snap = payload as SaveDataSnapshot;
      const prevLastFileIndex = getRuntime().temp.lastFileIndex;
      const rt = recreateRuntime();
      rt.temp.lastFileIndex = prevLastFileIndex;
      if (snap?.map?.mapId) {
        await i18n.preloadMap(snap.map.mapId);
      }
      await rt.restoreSaveData(snap);
    },
    // [C1] Full localized Vocab & System Term lookup
    tTerm(key: string, fallback: string): string {
      const rt = getRuntime();
      if (key.startsWith('vocab.')) {
        switch (key) {
          case 'vocab.shop_buy':
            return rt.vocab.get('ShopBuy');
          case 'vocab.shop_sell':
            return rt.vocab.get('ShopSell');
          case 'vocab.shop_cancel':
            return rt.vocab.get('ShopCancel');
          case 'vocab.possession':
            return rt.vocab.get('Possession');
          case 'vocab.exp_total':
            return rt.vocab.get('ExpTotal');
          case 'vocab.exp_next':
            return sprintf(rt.vocab.get('ExpNext'), rt.vocab.level);
          case 'vocab.save_message':
            return rt.vocab.get('SaveMessage');
          case 'vocab.load_message':
            return rt.vocab.get('LoadMessage');
          case 'vocab.file':
            return rt.vocab.get('File');
          case 'vocab.defeat':
            return sprintf(rt.vocab.get('Defeat'), rt.party.name());
          default:
            break;
        }
      }
      if (key.startsWith('terms.')) {
        const termField = key.slice(6);
        return i18n.translateField(`SYS:term:${termField}`, fallback);
      }
      if (key.startsWith('SYS:') || key.startsWith('DB:') || key.startsWith('SCRIPT:')) {
        return i18n.translateField(key, fallback);
      }
      return i18n.translateField(`SYS:term:${key}`, fallback);
    },
    retranslateMessage(): void {
      getRuntime().message.retranslate((k, fb) => i18n.translateLines(k, fb));
    },
  };
}

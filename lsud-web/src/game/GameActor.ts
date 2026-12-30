import { clamp, rdiv, rto_i } from '../math/ruby18';
import {
  type CounterActionData,
  getBaseItemMeta,
  getStateMeta,
  rxGetArrayOfSystemWord,
} from '../plugins/noteParser';
import type {
  RPGActor,
  RPGArmor,
  RPGClass,
  RPGSkill,
  RPGWeapon,
} from '../rvdata/types';
import { Game_BattleAction, Game_Battler } from './GameBattler';
import type { RuntimeContext } from './RuntimeContext';
import { sprintf } from './Vocab';
import { type AnyEquippable, isRPGArmor, isRPGWeapon } from './usableItemHelpers';

const ELEMENT_RANK_TABLE = [0, 200, 150, 100, 50, 0, -100] as const;
const STATE_RANK_TABLE = [0, 100, 80, 60, 40, 20, 0] as const;

export interface ActorSnapshot {
  actorId: number;
  name: string;
  characterName: string;
  characterIndex: number;
  faceName: string;
  faceIndex: number;
  classId: number;
  weaponId: number;
  armor1Id: number;
  armor2Id: number;
  armor3Id: number;
  armor4Id: number;
  level: number;
  exp: number;
  skills: number[];
  hp: number;
  mp: number;
  states: number[];
  stateTurns: Record<number, number>;
  maxhpPlus: number;
  maxmpPlus: number;
  atkPlus: number;
  defPlus: number;
  spiPlus: number;
  agiPlus: number;
  lastSkillId: number;
}

/**
 * Exact port of `.work-scripts/017_Game_Actor.rb` + `[095]`, `[096]`, `[099]`, `[105]`.
 */
export class Game_Actor extends Game_Battler {
  private _actorId = 0;
  private _name = '';
  public characterName = '';
  public characterIndex = 0;
  public faceName = '';
  public faceIndex = 0;
  private _classId = 0;
  public weaponId = 0;
  public armor1Id = 0;
  public armor2Id = 0;
  public armor3Id = 0;
  public armor4Id = 0;
  private _level = 1;
  private _exp = 0;
  private expList: number[] = new Array<number>(101).fill(0);
  private _skills: number[] = [];
  public lastSkillId = 0;

  constructor(rt: RuntimeContext, actorId: number) {
    super(rt);
    this.setup(actorId);
    this.lastSkillId = 0;
  }

  public setup(actorId: number): void {
    const actor = this.rt.db.actors[actorId];
    if (!actor) throw new Error(`Actor ${actorId} not found in database`);
    this._actorId = actorId;
    this._name = actor.name;
    this.characterName = actor.character_name;
    this.characterIndex = actor.character_index;
    this.faceName = actor.face_name;
    this.faceIndex = actor.face_index;
    this._classId = actor.class_id;
    this.weaponId = actor.weapon_id;
    this.armor1Id = actor.armor1_id;
    this.armor2Id = actor.armor2_id;
    this.armor3Id = actor.armor3_id;
    this.armor4Id = actor.armor4_id;
    this._level = actor.initial_level;
    this.expList = new Array<number>(101).fill(0);
    this.makeExpList();
    this._exp = this.expList[this._level] ?? 0;
    this._skills = [];
    for (const learning of this.rpgClass.learnings) {
      if (learning.level <= this._level) {
        this.learnSkill(learning.skill_id);
      }
    }
    this.clearExtraValues();
    this.recoverAll();
  }

  public override isActor(): boolean {
    return true;
  }

  public get id(): number {
    return this._actorId;
  }

  public override get index(): number | null {
    const idx = this.rt.party.members().indexOf(this);
    return idx >= 0 ? idx : null;
  }

  public override get name(): string {
    const rawDefault = this.rt.db.actors[this._actorId]?.name;
    if (rawDefault && this._name === rawDefault && this.rt.i18n) {
      return this.rt.i18n.translateField(`DB:Actors:${this._actorId}:name`, this._name);
    }
    return this._name;
  }

  public set name(val: string) {
    this._name = val;
  }

  public get classId(): number {
    return this._classId;
  }

  public set classId(val: number) {
    this._classId = val;
    for (let i = 0; i <= 4; i++) {
      const eq = this.equips()[i] ?? null;
      if (eq && !this.isEquippable(eq)) {
        this.changeEquip(i, null);
      }
    }
  }

  public override get level(): number {
    return this._level;
  }

  public get exp(): number {
    return this._exp;
  }

  public get actor(): RPGActor {
    return this.rt.db.actors[this._actorId]!;
  }

  public get rpgClass(): RPGClass {
    return this.rt.db.classes[this._classId]!;
  }

  public skills(): RPGSkill[] {
    return this._skills
      .map((id) => this.rt.db.skills[id])
      .filter((s): s is RPGSkill => s !== null && s !== undefined);
  }

  public weapons(): (RPGWeapon | null)[] {
    const result: (RPGWeapon | null)[] = [this.rt.db.weapons[this.weaponId] ?? null];
    if (this.twoSwordsStyle) {
      result.push(this.rt.db.weapons[this.armor1Id] ?? null);
    }
    return result;
  }

  public armors(): (RPGArmor | null)[] {
    const result: (RPGArmor | null)[] = [];
    if (!this.twoSwordsStyle) {
      result.push(this.rt.db.armors[this.armor1Id] ?? null);
    }
    result.push(this.rt.db.armors[this.armor2Id] ?? null);
    result.push(this.rt.db.armors[this.armor3Id] ?? null);
    result.push(this.rt.db.armors[this.armor4Id] ?? null);
    return result;
  }

  public equips(): (AnyEquippable | null)[] {
    return [...this.weapons(), ...this.armors()];
  }

  private makeExpList(): void {
    this.expList[1] = 0;
    this.expList[100] = 0;
    let m = this.actor.exp_basis;
    let n = 0.75 + this.actor.exp_inflation / 200.0;
    for (let i = 2; i <= 99; i++) {
      this.expList[i] = this.expList[i - 1]! + rto_i(m);
      m *= 1 + n;
      n *= 0.9;
    }
  }

  /** `017` + `[099] 弱点属性設定` `element_rate` */
  public override elementRate(elementId: number): number {
    const rank = this.rpgClass.element_ranks.get(elementId);
    let result: number = ELEMENT_RANK_TABLE[rank] ?? 100;
    for (const armor of this.armors()) {
      if (!armor) continue;
      if (armor.element_set.includes(elementId)) {
        result = rdiv(result, 2);
      }
      const weak = rxGetArrayOfSystemWord(getBaseItemMeta(armor).rxSysStr, '弱属性');
      if (weak.includes(elementId)) {
        result *= 2;
      }
    }
    for (const state of this.states()) {
      if (state.element_set.includes(elementId)) {
        result = rdiv(result, 2);
      }
      if (getStateMeta(state).weakElements.includes(elementId)) {
        result *= 2;
      }
    }
    return result;
  }

  public override stateProbability(stateId: number): number {
    const st = this.rt.db.states[stateId];
    if (!st) return 0;
    if (st.nonresistance) return 100;
    const rank = this.rpgClass.state_ranks.get(stateId);
    return STATE_RANK_TABLE[rank] ?? 0;
  }

  public override isStateResist(stateId: number): boolean {
    for (const armor of this.armors()) {
      if (armor && armor.state_set.includes(stateId)) return true;
    }
    return false;
  }

  public override elementSet(): number[] {
    const compactWeapons = this.weapons().filter((w): w is RPGWeapon => w !== null);
    if (compactWeapons.length === 0) {
      return [1]; // Bare-handed: Fighting (格闘)
    }
    const result: number[] = [];
    for (const w of compactWeapons) {
      for (const e of w.element_set) {
        if (!result.includes(e)) result.push(e);
      }
    }
    return result;
  }

  public override plusStateSet(): number[] {
    const result: number[] = [];
    for (const w of this.weapons()) {
      if (!w) continue;
      for (const s of w.state_set) {
        if (!result.includes(s)) result.push(s);
      }
    }
    return result;
  }

  /** `[096]` `Game_Actor#rx_sys_str` */
  public override rxSysStr(): string {
    let sysStr = '';
    if (this.weaponId > 0) {
      sysStr += getBaseItemMeta(this.rt.db.weapons[this.weaponId]).rxSysStr;
    }
    if (this.twoSwordsStyle) {
      if (this.armor1Id > 0) {
        sysStr += getBaseItemMeta(this.rt.db.weapons[this.armor1Id]).rxSysStr;
      }
    } else if (this.armor1Id > 0) {
      sysStr += getBaseItemMeta(this.rt.db.armors[this.armor1Id]).rxSysStr;
    }
    if (this.armor2Id > 0) sysStr += getBaseItemMeta(this.rt.db.armors[this.armor2Id]).rxSysStr;
    if (this.armor3Id > 0) sysStr += getBaseItemMeta(this.rt.db.armors[this.armor3Id]).rxSysStr;
    if (this.armor4Id > 0) sysStr += getBaseItemMeta(this.rt.db.armors[this.armor4Id]).rxSysStr;
    return sysStr;
  }

  /** `[105]` `Game_Actor#counter_actions` */
  public override counterActions(): CounterActionData[] {
    const result = super.counterActions();
    for (const eq of this.equips()) {
      if (eq) result.push(...getBaseItemMeta(eq).counterActions);
    }
    return result;
  }

  public override get maxhpLimit(): number {
    return 9999;
  }

  public override baseMaxhp(): number {
    return this.actor.parameters.get(0, this._level);
  }

  public override baseMaxmp(): number {
    return this.actor.parameters.get(1, this._level);
  }

  public override baseAtk(): number {
    let n = this.actor.parameters.get(2, this._level);
    for (const item of this.equips()) {
      if (item) n += item.atk;
    }
    return n;
  }

  public override baseDef(): number {
    let n = this.actor.parameters.get(3, this._level);
    for (const item of this.equips()) {
      if (item) n += item.def;
    }
    return n;
  }

  public override baseSpi(): number {
    let n = this.actor.parameters.get(4, this._level);
    for (const item of this.equips()) {
      if (item) n += item.spi;
    }
    return n;
  }

  public override baseAgi(): number {
    let n = this.actor.parameters.get(5, this._level);
    for (const item of this.equips()) {
      if (item) n += item.agi;
    }
    return n;
  }

  public override get hit(): number {
    const ws = this.weapons();
    if (this.twoSwordsStyle) {
      const n1 = ws[0] ? ws[0].hit : 95;
      const n2 = ws[1] ? ws[1].hit : 95;
      return Math.min(n1, n2);
    }
    return ws[0] ? ws[0].hit : 95;
  }

  public override get eva(): number {
    let n = 5;
    for (const item of this.armors()) {
      if (item) n += item.eva;
    }
    return n;
  }

  public override get cri(): number {
    let n = 4;
    if (this.actor.critical_bonus) n += 4;
    for (const w of this.weapons()) {
      if (w && w.critical_bonus) n += 4;
    }
    return n;
  }

  public override get odds(): number {
    return 4 - this.rpgClass.position;
  }

  public get twoSwordsStyle(): boolean { return this.actor.two_swords_style; }
  public get fixEquipment(): boolean { return this.actor.fix_equipment; }
  public get autoBattle(): boolean { return this.actor.auto_battle; }
  public override get superGuard(): boolean { return this.actor.super_guard; }
  public override get pharmacology(): boolean { return this.actor.pharmacology; }

  public override get fastAttack(): boolean {
    return this.weapons().some((w) => w !== null && w.fast_attack);
  }

  public override get dualAttack(): boolean {
    return this.weapons().some((w) => w !== null && w.dual_attack);
  }

  public override get preventCritical(): boolean {
    return this.armors().some((a) => a !== null && a.prevent_critical);
  }

  public override get halfMpCost(): boolean {
    return this.armors().some((a) => a !== null && a.half_mp_cost);
  }

  public get doubleExpGain(): boolean {
    return this.armors().some((a) => a !== null && a.double_exp_gain);
  }

  public get autoHpRecover(): boolean {
    return this.armors().some((a) => a !== null && a.auto_hp_recover);
  }

  public atkAnimationId(): number {
    const ws = this.weapons();
    if (this.twoSwordsStyle) {
      if (ws[0]) return ws[0].animation_id;
      return ws[1] === null ? 1 : 0;
    }
    return ws[0] === null ? 1 : ws[0]!.animation_id;
  }

  public atkAnimationId2(): number {
    if (this.twoSwordsStyle) {
      const ws = this.weapons();
      return ws[1] ? ws[1].animation_id : 0;
    }
    return 0;
  }

  public expS(): number | string {
    return (this.expList[this._level + 1] ?? 0) > 0 ? this._exp : '-------';
  }

  public nextExpS(): number | string {
    const next = this.expList[this._level + 1] ?? 0;
    return next > 0 ? next : '-------';
  }

  public nextRestExpS(): number | string {
    const next = this.expList[this._level + 1] ?? 0;
    return next > 0 ? next - this._exp : '-------';
  }

  public changeEquipById(equipType: number, itemId: number, test = false): void {
    if (equipType === 0 || (equipType === 1 && this.twoSwordsStyle)) {
      this.changeEquip(equipType, this.rt.db.weapons[itemId] ?? null, test);
    } else {
      this.changeEquip(equipType, this.rt.db.armors[itemId] ?? null, test);
    }
  }

  public changeEquip(equipType: number, item: AnyEquippable | null, test = false): void {
    const lastItem = this.equips()[equipType] ?? null;
    if (!test) {
      if (item !== null && this.rt.party.itemNumber(item) === 0) return;
      if (lastItem) this.rt.party.gainItem(lastItem, 1);
      if (item) this.rt.party.loseItem(item, 1);
    }
    const itemId = item === null ? 0 : item.id;
    switch (equipType) {
      case 0:
        this.weaponId = itemId;
        if (!this.isTwoHandsLegal()) this.changeEquip(1, null, test);
        break;
      case 1:
        this.armor1Id = itemId;
        if (!this.isTwoHandsLegal()) this.changeEquip(0, null, test);
        break;
      case 2:
        this.armor2Id = itemId;
        break;
      case 3:
        this.armor3Id = itemId;
        break;
      case 4:
        this.armor4Id = itemId;
        break;
    }
  }

  public discardEquip(item: AnyEquippable): void {
    if (isRPGWeapon(item)) {
      if (this.weaponId === item.id) {
        this.weaponId = 0;
      } else if (this.twoSwordsStyle && this.armor1Id === item.id) {
        this.armor1Id = 0;
      }
    } else if (isRPGArmor(item)) {
      if (!this.twoSwordsStyle && this.armor1Id === item.id) {
        this.armor1Id = 0;
      } else if (this.armor2Id === item.id) {
        this.armor2Id = 0;
      } else if (this.armor3Id === item.id) {
        this.armor3Id = 0;
      } else if (this.armor4Id === item.id) {
        this.armor4Id = 0;
      }
    }
  }

  public isTwoHandsLegal(): boolean {
    const ws = this.weapons();
    if (ws[0] && ws[0].two_handed && this.armor1Id !== 0) return false;
    if (ws[1] && ws[1].two_handed && this.weaponId !== 0) return false;
    return true;
  }

  public isEquippable(item: AnyEquippable | null | undefined): boolean {
    if (!item) return false;
    if (isRPGWeapon(item)) {
      return this.rpgClass.weapon_set.includes(item.id);
    }
    if (isRPGArmor(item)) {
      if (this.twoSwordsStyle && item.kind === 0) return false;
      return this.rpgClass.armor_set.includes(item.id);
    }
    return false;
  }

  public changeExp(exp: number, show: boolean): void {
    const lastLevel = this._level;
    const lastSkills = this.skills();
    this._exp = clamp(Math.trunc(exp), 0, 9999999);
    while (
      this._level < 99 &&
      (this.expList[this._level + 1] ?? 0) > 0 &&
      this._exp >= this.expList[this._level + 1]!
    ) {
      this.levelUp();
    }
    while (this._level > 1 && this._exp < (this.expList[this._level] ?? 0)) {
      this.levelDown();
    }
    this._hp = Math.min(this._hp, this.maxhp);
    this._mp = Math.min(this._mp, this.maxmp);
    if (show && this._level > lastLevel) {
      const lastIds = new Set(lastSkills.map((s) => s.id));
      const newSkills = this.skills().filter((s) => !lastIds.has(s.id));
      this.displayLevelUp(newSkills);
    }
  }

  public levelUp(): void {
    this._level += 1;
    for (const learning of this.rpgClass.learnings) {
      if (learning.level === this._level) {
        this.learnSkill(learning.skill_id);
      }
    }
  }

  public levelDown(): void {
    this._level -= 1;
  }

  public displayLevelUp(newSkills: RPGSkill[]): void {
    this.rt.message.newPage();
    this.rt.message.texts.push(
      sprintf(this.rt.vocab.get('LevelUp'), this._name, this.rt.vocab.level, this._level),
    );
    for (const sk of newSkills) {
      this.rt.message.texts.push(sprintf(this.rt.vocab.get('ObtainSkill'), sk.name));
    }
  }

  public gainExp(exp: number, show: boolean): void {
    this.changeExp(this._exp + (this.doubleExpGain ? exp * 2 : exp), show);
  }

  public changeLevel(level: number, show: boolean): void {
    const lv = clamp(Math.trunc(level), 1, 99);
    this.changeExp(this.expList[lv] ?? 0, show);
  }

  public learnSkill(skillId: number): void {
    if (!this._skills.includes(skillId)) {
      this._skills.push(skillId);
      this._skills.sort((a, b) => a - b);
    }
  }

  public forgetSkill(skillId: number): void {
    const idx = this._skills.indexOf(skillId);
    if (idx >= 0) this._skills.splice(idx, 1);
  }

  public isSkillLearn(skill: RPGSkill | null | undefined): boolean {
    if (!skill) return false;
    return this._skills.includes(skill.id);
  }

  /**
   * CRITICAL: `[095] 連係スキル.rb` overrides `Game_Actor#skill_can_use?` to
   * call `super` directly (allowing cooperation skills that are NOT in `@skills`
   * to pass `skill_can_use?` when checking usability)!
   */
  public override skillCanUse(skill: RPGSkill | null | undefined): boolean {
    return super.skillCanUse(skill);
  }

  public setGraphic(
    characterName: string,
    characterIndex: number,
    faceName: string,
    faceIndex: number,
  ): void {
    this.characterName = characterName;
    this.characterIndex = characterIndex;
    this.faceName = faceName;
    this.faceIndex = faceIndex;
  }

  public override performCollapse(): void {
    if (this.rt.temp.inBattle && this.isDead()) {
      this.collapse = true;
      // [017_Game_Actor.rb:658 & 003_Sound.rb:77] Sound.play_actor_collapse is sounds[13] (NOT 12 actor_damage!)
      this.rt.audio?.playSystemSound?.(13);
    }
  }

  public doAutoRecovery(): void {
    if (this.autoHpRecover && !this.isDead()) {
      this.hp = this.hp + rdiv(this.maxhp, 20);
    }
  }

  public makeAction(): void {
    this.action.clear();
    if (!this.isMovable()) return;
    const actionList: Game_BattleAction[] = [];
    const atkAct = new Game_BattleAction(this.rt, this);
    atkAct.setAttack();
    atkAct.evaluate();
    actionList.push(atkAct);
    for (const sk of this.skills()) {
      const skAct = new Game_BattleAction(this.rt, this);
      skAct.setSkill(sk.id);
      skAct.evaluate();
      actionList.push(skAct);
    }
    let maxValue = 0;
    for (const act of actionList) {
      if (act.value > maxValue) {
        this.action = act;
        maxValue = act.value;
      }
    }
  }

  public toJSON(): ActorSnapshot {
    return {
      actorId: this._actorId,
      name: this._name,
      characterName: this.characterName,
      characterIndex: this.characterIndex,
      faceName: this.faceName,
      faceIndex: this.faceIndex,
      classId: this._classId,
      weaponId: this.weaponId,
      armor1Id: this.armor1Id,
      armor2Id: this.armor2Id,
      armor3Id: this.armor3Id,
      armor4Id: this.armor4Id,
      level: this._level,
      exp: this._exp,
      skills: [...this._skills],
      hp: this._hp,
      mp: this._mp,
      states: [...this._states],
      stateTurns: { ...this._stateTurns },
      maxhpPlus: this.maxhpPlus,
      maxmpPlus: this.maxmpPlus,
      atkPlus: this.atkPlus,
      defPlus: this.defPlus,
      spiPlus: this.spiPlus,
      agiPlus: this.agiPlus,
      lastSkillId: this.lastSkillId,
    };
  }

  public loadJSON(s: ActorSnapshot): void {
    this._actorId = s.actorId;
    this._name = s.name;
    this.characterName = s.characterName;
    this.characterIndex = s.characterIndex;
    this.faceName = s.faceName;
    this.faceIndex = s.faceIndex;
    this._classId = s.classId;
    this.weaponId = s.weaponId;
    this.armor1Id = s.armor1Id;
    this.armor2Id = s.armor2Id;
    this.armor3Id = s.armor3Id;
    this.armor4Id = s.armor4Id;
    this._level = s.level;
    this.makeExpList();
    this._exp = s.exp;
    this._skills = [...s.skills];
    this.maxhpPlus = s.maxhpPlus;
    this.maxmpPlus = s.maxmpPlus;
    this.atkPlus = s.atkPlus;
    this.defPlus = s.defPlus;
    this.spiPlus = s.spiPlus;
    this.agiPlus = s.agiPlus;
    this._states = [...s.states];
    this._stateTurns = { ...s.stateTurns };
    this._hp = s.hp;
    this._mp = s.mp;
    this.lastSkillId = s.lastSkillId;
    this.rxRefrex = this.states().some((st) => getStateMeta(st).hasMagicReflect);
  }
}

/**
 * `019_Game_Actors.rb`
 */
export class Game_Actors {
  private data: Record<number, Game_Actor> = {};

  constructor(private readonly rt: RuntimeContext) {}

  public get(actorId: number): Game_Actor | null {
    if (!this.data[actorId] && this.rt.db.actors[actorId]) {
      this.data[actorId] = new Game_Actor(this.rt, actorId);
    }
    return this.data[actorId] ?? null;
  }

  public toJSON(): Record<number, ActorSnapshot> {
    const out: Record<number, ActorSnapshot> = {};
    for (const [id, actor] of Object.entries(this.data)) {
      out[Number(id)] = actor.toJSON();
    }
    return out;
  }

  public loadJSON(raw: Record<number, ActorSnapshot>): void {
    this.data = {};
    for (const [id, snap] of Object.entries(raw)) {
      const actor = new Game_Actor(this.rt, snap.actorId);
      actor.loadJSON(snap);
      this.data[Number(id)] = actor;
    }
  }
}

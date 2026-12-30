import { clamp, rdiv, rto_i } from '../math/ruby18';
import {
  type CounterActionData,
  type StealObjectData,
  getBaseItemMeta,
  getStateMeta,
  rxCheckSystemWord,
} from '../plugins/noteParser';
import type {
  RPGItem,
  RPGSkill,
  RPGState,
  RPGUsableItem,
} from '../rvdata/types';
import type { RuntimeContext } from './RuntimeContext';
import type { Game_Unit } from './GameUnits';
import {
  battleOk,
  forAll,
  forDeadFriend,
  forFriend,
  forOne,
  forOpponent,
  forRandom,
  forTwo,
  forUser,
  isDual,
  isRPGSkill,
  menuOk,
} from './usableItemHelpers';

/**
 * Exact port of `.work-scripts/016_Game_BattleAction.rb` + `[096]` `rx_magic_use?`.
 */
export class Game_BattleAction {
  public battler: Game_Battler;
  public speed = 0;
  public kind = 0;
  public basic = -1;
  public skillId = 0;
  public itemId = 0;
  public targetIndex = -1;
  public forcing = false;
  public value = 0;

  constructor(
    protected readonly rt: RuntimeContext,
    battler: Game_Battler,
  ) {
    this.battler = battler;
    this.clear();
  }

  public clear(): void {
    this.speed = 0;
    this.kind = 0;
    this.basic = -1;
    this.skillId = 0;
    this.itemId = 0;
    this.targetIndex = -1;
    this.forcing = false;
    this.value = 0;
  }

  public clone(): Game_BattleAction {
    const copy = new Game_BattleAction(this.rt, this.battler);
    copy.speed = this.speed;
    copy.kind = this.kind;
    copy.basic = this.basic;
    copy.skillId = this.skillId;
    copy.itemId = this.itemId;
    copy.targetIndex = this.targetIndex;
    copy.forcing = this.forcing;
    copy.value = this.value;
    return copy;
  }

  public friendsUnit(): Game_Unit {
    return this.battler.isActor() ? this.rt.party : this.rt.troop;
  }

  public opponentsUnit(): Game_Unit {
    return this.battler.isActor() ? this.rt.troop : this.rt.party;
  }

  public setAttack(): void {
    this.kind = 0;
    this.basic = 0;
  }

  public setGuard(): void {
    this.kind = 0;
    this.basic = 1;
  }

  public setSkill(skillId: number): void {
    this.kind = 1;
    this.skillId = skillId;
  }

  public setItem(itemId: number): void {
    this.kind = 2;
    this.itemId = itemId;
  }

  public isAttack(): boolean {
    return this.kind === 0 && this.basic === 0;
  }

  public isGuard(): boolean {
    return this.kind === 0 && this.basic === 1;
  }

  public isNothing(): boolean {
    return this.kind === 0 && this.basic < 0;
  }

  public isSkill(): boolean {
    return this.kind === 1;
  }

  public get skill(): RPGSkill | null {
    return this.isSkill() ? (this.rt.db.skills[this.skillId] ?? null) : null;
  }

  public isItem(): boolean {
    return this.kind === 2;
  }

  public get item(): RPGItem | null {
    return this.isItem() ? (this.rt.db.items[this.itemId] ?? null) : null;
  }

  /** `[096]` `Game_BattleAction#rx_magic_use?` */
  public rxMagicUse(): boolean {
    if (!this.isSkill()) return false;
    const sk = this.rt.db.skills[this.skillId];
    return sk !== null && sk !== undefined && sk.spi_f >= 1;
  }

  public forFriend(): boolean {
    if (this.isSkill() && this.skill && forFriend(this.skill)) return true;
    if (this.isItem() && this.item && forFriend(this.item)) return true;
    return false;
  }

  public forDeadFriend(): boolean {
    if (this.isSkill() && this.skill && forDeadFriend(this.skill)) return true;
    if (this.isItem() && this.item && forDeadFriend(this.item)) return true;
    return false;
  }

  public decideRandomTarget(): void {
    let target: Game_Battler | null;
    if (this.forFriend()) {
      target = this.friendsUnit().randomTarget();
    } else if (this.forDeadFriend()) {
      target = this.friendsUnit().randomDeadTarget();
    } else {
      target = this.opponentsUnit().randomTarget();
    }
    if (!target) {
      this.clear();
    } else {
      this.targetIndex = target.index ?? -1;
    }
  }

  public decideLastTarget(): void {
    let target: Game_Battler | null = null;
    if (this.targetIndex !== -1) {
      if (this.forFriend()) {
        target = this.friendsUnit().members()[this.targetIndex] ?? null;
      } else {
        target = this.opponentsUnit().members()[this.targetIndex] ?? null;
      }
    }
    if (!target || !target.isExist()) {
      this.clear();
    }
  }

  public prepare(): void {
    if (this.battler.isBerserker() || this.battler.isConfusion()) {
      this.setAttack();
    }
  }

  public isValid(): boolean {
    if (this.isNothing()) return false;
    if (this.forcing) return true;
    if (!this.battler.isMovable()) return false;
    if (this.isSkill()) {
      if (!this.battler.skillCanUse(this.skill)) return false;
    } else if (this.isItem()) {
      if (!this.rt.party.itemCanUse(this.item)) return false;
    }
    return true;
  }

  public makeSpeed(): void {
    const agi = this.battler.agi;
    this.speed = agi + this.rt.rng.rand(5 + rdiv(agi, 4));
    if (this.isSkill() && this.skill) this.speed += this.skill.speed;
    if (this.isItem() && this.item) this.speed += this.item.speed;
    if (this.isGuard()) this.speed += 2000;
    if (this.isAttack() && this.battler.fastAttack) this.speed += 1000;
  }

  public makeTargets(): Game_Battler[] {
    if (this.isAttack()) {
      return this.makeAttackTargets();
    } else if (this.isSkill() && this.skill) {
      return this.makeObjTargets(this.skill);
    } else if (this.isItem() && this.item) {
      return this.makeObjTargets(this.item);
    }
    return [];
  }

  public makeAttackTargets(): Game_Battler[] {
    const targets: (Game_Battler | null)[] = [];
    if (this.battler.isConfusion()) {
      targets.push(this.friendsUnit().randomTarget());
    } else if (this.battler.isBerserker()) {
      targets.push(this.opponentsUnit().randomTarget());
    } else {
      targets.push(this.opponentsUnit().smoothTarget(this.targetIndex));
    }
    if (this.battler.dualAttack) {
      targets.push(...targets);
    }
    return targets.filter((t): t is Game_Battler => t !== null);
  }

  public makeObjTargets(obj: RPGUsableItem): Game_Battler[] {
    const targets: (Game_Battler | null)[] = [];
    if (forOpponent(obj)) {
      if (forRandom(obj)) {
        const count = forOne(obj) ? 1 : forTwo(obj) ? 2 : 3;
        for (let i = 0; i < count; i++) {
          targets.push(this.opponentsUnit().randomTarget());
        }
      } else if (isDual(obj)) {
        const t = this.opponentsUnit().smoothTarget(this.targetIndex);
        targets.push(t, t);
      } else if (forOne(obj)) {
        targets.push(this.opponentsUnit().smoothTarget(this.targetIndex));
      } else {
        targets.push(...this.opponentsUnit().existingMembers());
      }
    } else if (forUser(obj)) {
      targets.push(this.battler);
    } else if (forDeadFriend(obj)) {
      if (forOne(obj)) {
        targets.push(this.friendsUnit().smoothDeadTarget(this.targetIndex));
      } else {
        targets.push(...this.friendsUnit().deadMembers());
      }
    } else if (forFriend(obj)) {
      if (forOne(obj)) {
        targets.push(this.friendsUnit().smoothTarget(this.targetIndex));
      } else {
        targets.push(...this.friendsUnit().existingMembers());
      }
    }
    return targets.filter((t): t is Game_Battler => t !== null);
  }

  public evaluate(): void {
    if (this.isAttack()) {
      this.evaluateAttack();
    } else if (this.isSkill()) {
      this.evaluateSkill();
    } else {
      this.value = 0;
    }
    if (this.value > 0) {
      // Exact RGSS2 line: `@value + rand(nil)` (discards result, still advances PRNG!)
      this.rt.rng.rand(null);
    }
  }

  private evaluateAttack(): void {
    this.value = 0;
    for (const target of this.opponentsUnit().existingMembers()) {
      const val = this.evaluateAttackWithTarget(target);
      if (val > this.value) {
        this.value = val;
        this.targetIndex = target.index ?? -1;
      }
    }
  }

  private evaluateAttackWithTarget(target: Game_Battler): number {
    target.clearActionResults();
    target.makeAttackDamageValue(this.battler);
    return target.hpDamage / Math.max(target.hp, 1);
  }

  private evaluateSkill(): void {
    this.value = 0;
    const sk = this.skill;
    if (!sk || !this.battler.skillCanUse(sk)) return;

    let targets: Game_Battler[];
    if (forOpponent(sk)) {
      targets = this.opponentsUnit().existingMembers();
    } else if (forUser(sk)) {
      targets = [this.battler];
    } else if (forDeadFriend(sk)) {
      targets = this.friendsUnit().deadMembers();
    } else {
      targets = this.friendsUnit().existingMembers();
    }

    for (const target of targets) {
      const val = this.evaluateSkillWithTarget(target, sk);
      if (forAll(sk)) {
        this.value += val;
      } else if (val > this.value) {
        this.value = val;
        this.targetIndex = target.index ?? -1;
      }
    }
  }

  private evaluateSkillWithTarget(target: Game_Battler, sk: RPGSkill): number {
    target.clearActionResults();
    target.makeObjDamageValue(this.battler, sk);
    if (forOpponent(sk)) {
      return target.hpDamage / Math.max(target.hp, 1);
    } else {
      const recovery = Math.min(-target.hpDamage, target.maxhp - target.hp);
      return recovery / target.maxhp;
    }
  }
}

export type StolenResult = StealObjectData | 'no_item' | null;

/**
 * Exact port of `.work-scripts/015_Game_Battler.rb` (including LSUD's custom
 * **2x critical hit** at line 645!) + extensions `[096]`, `[097]`, `[098]`,
 * `[100]`, `[104]`, `[105]`, `[106]`.
 */
export class Game_Battler {
  public battlerName = '';
  public battlerHue = 0;
  protected _hp = 0;
  protected _mp = 0;
  public action: Game_BattleAction;
  protected _states: number[] = [];
  protected _stateTurns: Record<number, number> = {};
  public hidden = false;
  public immortal = false;

  public maxhpPlus = 0;
  public maxmpPlus = 0;
  public atkPlus = 0;
  public defPlus = 0;
  public spiPlus = 0;
  public agiPlus = 0;

  // Sprite communication flags
  public animationId = 0;
  public animationMirror = false;
  public whiteFlash = false;
  public blink = false;
  public collapse = false;

  // Action results
  public skipped = false;
  public missed = false;
  public evaded = false;
  public critical = false;
  public absorbed = false;
  public hpDamage = 0;
  public mpDamage = 0;
  protected _addedStates: number[] = [];
  protected _removedStates: number[] = [];
  protected _remainedStates: number[] = [];

  // [096] / [097] / [104] TYPE74RX-T fields
  public rxMagicUse = false;
  protected rxAttackElementFlag = false;
  protected rxAttackElementMix = false;
  protected rxMixElementSet: number[] = [];
  protected rxNormalDamage = false;
  protected rxDamage2 = 0;
  protected rxHpmpDamage: boolean | null = null;

  // [098] Temporary stat changes (additive integer modifiers, clamped -999..999)
  private _rxChgAtk = 0;
  private _rxChgDef = 0;
  private _rxChgSpi = 0;
  private _rxChgAgi = 0;
  public rxChgParams: [number, number, number, number] = [0, 0, 0, 0];

  // [100] Magic reflection
  public rxRefrex = false;
  public rxRefrect = false;

  // [106] KGC_Steal
  public stealObjects: StealObjectData[] = [];
  public stolenObject: StolenResult = null;

  constructor(protected readonly rt: RuntimeContext) {
    this.action = new Game_BattleAction(rt, this);
    this.clearExtraValues();
    this.clearSpriteEffects();
    this.clearActionResults();
  }

  public isActor(): boolean {
    return false;
  }

  public get index(): number | null {
    return null;
  }

  public get name(): string {
    return '';
  }

  public get level(): number {
    return 1;
  }

  public clearExtraValues(): void {
    this.maxhpPlus = 0;
    this.maxmpPlus = 0;
    this.atkPlus = 0;
    this.defPlus = 0;
    this.spiPlus = 0;
    this.agiPlus = 0;
  }

  public clearSpriteEffects(): void {
    this.animationId = 0;
    this.animationMirror = false;
    this.whiteFlash = false;
    this.blink = false;
    this.collapse = false;
  }

  public clearActionResults(): void {
    this.skipped = false;
    this.missed = false;
    this.evaded = false;
    this.critical = false;
    this.absorbed = false;
    this.hpDamage = 0;
    this.mpDamage = 0;
    this._addedStates = [];
    this._removedStates = [];
    this._remainedStates = [];
  }

  public get stateIds(): number[] {
    return this._states;
  }

  public states(): RPGState[] {
    const result: RPGState[] = [];
    for (const id of this._states) {
      const st = this.rt.db.states[id];
      if (st) result.push(st);
    }
    return result;
  }

  public addedStates(): RPGState[] {
    return this._addedStates
      .map((id) => this.rt.db.states[id])
      .filter((s): s is RPGState => s !== null && s !== undefined);
  }

  public removedStates(): RPGState[] {
    return this._removedStates
      .map((id) => this.rt.db.states[id])
      .filter((s): s is RPGState => s !== null && s !== undefined);
  }

  public remainedStates(): RPGState[] {
    return this._remainedStates
      .map((id) => this.rt.db.states[id])
      .filter((s): s is RPGState => s !== null && s !== undefined);
  }

  public isStatesActive(): boolean {
    return (
      this._addedStates.length > 0 ||
      this._removedStates.length > 0 ||
      this._remainedStates.length > 0
    );
  }

  // [098] Temporary parameter change accessors
  get rxChgAtk(): number { return this._rxChgAtk; }
  set rxChgAtk(n: number) { this._rxChgAtk = clamp(rto_i(n), -999, 999); }

  get rxChgDef(): number { return this._rxChgDef; }
  set rxChgDef(n: number) { this._rxChgDef = clamp(rto_i(n), -999, 999); }

  get rxChgSpi(): number { return this._rxChgSpi; }
  set rxChgSpi(n: number) { this._rxChgSpi = clamp(rto_i(n), -999, 999); }

  get rxChgAgi(): number { return this._rxChgAgi; }
  set rxChgAgi(n: number) { this._rxChgAgi = clamp(rto_i(n), -999, 999); }

  public resetTempStatChanges(): void {
    this._rxChgAtk = 0;
    this._rxChgDef = 0;
    this._rxChgSpi = 0;
    this._rxChgAgi = 0;
    this.rxChgParams = [0, 0, 0, 0];
  }

  // Base parameter hooks (overridden by Game_Actor / Game_Enemy)
  public baseMaxhp(): number { return 1; }
  public baseMaxmp(): number { return 0; }
  public baseAtk(): number { return 1; }
  public baseDef(): number { return 1; }
  public baseSpi(): number { return 1; }
  public baseAgi(): number { return 1; }

  public get maxhpLimit(): number {
    return 999999;
  }

  public get maxhp(): number {
    return clamp(this.baseMaxhp() + this.maxhpPlus, 1, this.maxhpLimit);
  }

  public set maxhp(newMaxhp: number) {
    this.maxhpPlus += newMaxhp - this.maxhp;
    this.maxhpPlus = clamp(this.maxhpPlus, -9999, 9999);
    this._hp = Math.min(this._hp, this.maxhp);
  }

  public get maxmp(): number {
    return clamp(this.baseMaxmp() + this.maxmpPlus, 0, 9999);
  }

  public set maxmp(newMaxmp: number) {
    this.maxmpPlus += newMaxmp - this.maxmp;
    this.maxmpPlus = clamp(this.maxmpPlus, -9999, 9999);
    this._mp = Math.min(this._mp, this.maxmp);
  }

  /** `015` + `[098]` redefined `atk` */
  public get atk(): number {
    let n: number = clamp(this.baseAtk() + this.atkPlus, 1, 999);
    for (const state of this.states()) {
      n *= state.atk_rate / 100.0;
    }
    n += this._rxChgAtk;
    return clamp(rto_i(n), 1, 999);
  }

  public set atk(newAtk: number) {
    this.atkPlus += newAtk - this.atk;
    this.atkPlus = clamp(this.atkPlus, -999, 999);
  }

  /** `015` + `[098]` redefined `def` */
  public get def(): number {
    let n: number = clamp(this.baseDef() + this.defPlus, 1, 999);
    for (const state of this.states()) {
      n *= state.def_rate / 100.0;
    }
    n += this._rxChgDef;
    return clamp(rto_i(n), 1, 999);
  }

  public set def(newDef: number) {
    this.defPlus += newDef - this.def;
    this.defPlus = clamp(this.defPlus, -999, 999);
  }

  /** `015` + `[098]` redefined `spi` */
  public get spi(): number {
    let n: number = clamp(this.baseSpi() + this.spiPlus, 1, 999);
    for (const state of this.states()) {
      n *= state.spi_rate / 100.0;
    }
    n += this._rxChgSpi;
    return clamp(rto_i(n), 1, 999);
  }

  public set spi(newSpi: number) {
    this.spiPlus += newSpi - this.spi;
    this.spiPlus = clamp(this.spiPlus, -999, 999);
  }

  /** `015` + `[098]` redefined `agi` */
  public get agi(): number {
    let n: number = clamp(this.baseAgi() + this.agiPlus, 1, 999);
    for (const state of this.states()) {
      n *= state.agi_rate / 100.0;
    }
    n += this._rxChgAgi;
    return clamp(rto_i(n), 1, 999);
  }

  public set agi(newAgi: number) {
    this.agiPlus += newAgi - this.agi;
    this.agiPlus = clamp(this.agiPlus, -999, 999);
  }

  public get hit(): number { return 95; }
  public get eva(): number { return 5; }
  public get cri(): number { return 4; }
  public get odds(): number { return 1; }

  public get superGuard(): boolean { return false; }
  public get pharmacology(): boolean { return false; }
  public get fastAttack(): boolean { return false; }
  public get dualAttack(): boolean { return false; }
  public get preventCritical(): boolean { return false; }
  public get halfMpCost(): boolean { return false; }

  public get hp(): number {
    return this._hp;
  }

  public set hp(val: number) {
    this._hp = clamp(Math.trunc(val), 0, this.maxhp);
    if (this._hp === 0 && !this.hasState(1) && !this.immortal) {
      this.addState(1);
      this._addedStates.push(1);
    } else if (this._hp > 0 && this.hasState(1)) {
      this.removeState(1);
      this._removedStates.push(1);
    }
  }

  public get mp(): number {
    return this._mp;
  }

  public set mp(val: number) {
    this._mp = clamp(Math.trunc(val), 0, this.maxmp);
  }

  public recoverAll(): void {
    this._hp = this.maxhp;
    this._mp = this.maxmp;
    for (const id of [...this._states]) {
      this.removeState(id);
    }
  }

  public isDead(): boolean {
    return !this.hidden && this._hp === 0 && !this.immortal;
  }

  public isExist(): boolean {
    return !this.hidden && !this.isDead();
  }

  public isInputable(): boolean {
    return !this.hidden && this.restriction() <= 1;
  }

  public isMovable(): boolean {
    return !this.hidden && this.restriction() < 4;
  }

  public isParriable(): boolean {
    return !this.hidden && this.restriction() < 5;
  }

  public isSilent(): boolean {
    return !this.hidden && this.restriction() === 1;
  }

  public isBerserker(): boolean {
    return !this.hidden && this.restriction() === 2;
  }

  public isConfusion(): boolean {
    return !this.hidden && this.restriction() === 3;
  }

  public isGuarding(): boolean {
    return this.action.isGuard();
  }

  public elementRate(_elementId: number): number {
    return 100;
  }

  public stateProbability(_stateId: number): number {
    return 0;
  }

  public isStateResist(_stateId: number): boolean {
    return false;
  }

  public elementSet(): number[] {
    return [];
  }

  public plusStateSet(): number[] {
    return [];
  }

  public minusStateSet(): number[] {
    return [];
  }

  /** `[096]` `Game_Battler#rx_sys_str` */
  public rxSysStr(): string {
    return '';
  }

  /** `[105]` `Game_Battler#counter_actions` */
  public counterActions(): CounterActionData[] {
    const result: CounterActionData[] = [];
    for (const st of this.states()) {
      result.push(...getStateMeta(st).counterActions);
    }
    return result;
  }

  public hasState(stateId: number): boolean {
    return this._states.includes(stateId);
  }

  public isStateFull(stateId: number): boolean {
    if (!this.hasState(stateId)) return false;
    const st = this.rt.db.states[stateId];
    return st !== null && st !== undefined && this._stateTurns[stateId] === st.hold_turn;
  }

  public isStateIgnore(stateId: number): boolean {
    const targetState = this.rt.db.states[stateId];
    if (!targetState) return true;
    for (const st of this.states()) {
      if (st.state_set.includes(stateId) && !targetState.state_set.includes(st.id)) {
        return true;
      }
    }
    return false;
  }

  public isStateOffset(stateId: number): boolean {
    const st = this.rt.db.states[stateId];
    if (!st || !st.offset_by_opposite) return false;
    for (const i of this._states) {
      if (st.state_set.includes(i)) return true;
    }
    return false;
  }

  public sortStates(): void {
    this._states.sort((a, b) => {
      const sa = this.rt.db.states[a];
      const sb = this.rt.db.states[b];
      const pa = sa?.priority ?? 0;
      const pb = sb?.priority ?? 0;
      if (pa !== pb) return pb - pa;
      return a - b;
    });
  }

  /** `015` + `[100]` `add_state` */
  public addState(stateId: number): void {
    const state = this.rt.db.states[stateId];
    if (!state) return;
    if (this.isStateIgnore(stateId)) return;
    if (!this.hasState(stateId)) {
      if (!this.isStateOffset(stateId)) {
        this._states.push(stateId);
      }
      if (stateId === 1) {
        this._hp = 0;
      }
      if (!this.isInputable()) {
        this.action.clear();
      }
      for (const i of state.state_set) {
        this.removeState(i);
        const idx = this._removedStates.indexOf(i);
        if (idx >= 0) this._removedStates.splice(idx, 1);
      }
      this.sortStates();
    }
    this._stateTurns[stateId] = state.hold_turn;

    // [100] Magic reflection flag
    if (getStateMeta(state).hasMagicReflect) {
      this.rxRefrex = true;
    }
  }

  /** `015` + `[100]` `remove_state` */
  public removeState(stateId: number): void {
    if (this.hasState(stateId)) {
      if (stateId === 1 && this._hp === 0) {
        this._hp = 1;
      }
      const idx = this._states.indexOf(stateId);
      if (idx >= 0) this._states.splice(idx, 1);
      delete this._stateTurns[stateId];
    }
    // [100] Note: Ruby alias runs AFTER `remove_state` even if not present!
    const st = this.rt.db.states[stateId];
    if (st && getStateMeta(st).hasMagicReflect) {
      this.rxRefrex = false;
    }
  }

  public restriction(): number {
    let max = 0;
    for (const state of this.states()) {
      if (state.restriction >= max) {
        max = state.restriction;
      }
    }
    return max;
  }

  public isSlipDamage(): boolean {
    return this.states().some((s) => s.slip_damage);
  }

  public isReduceHitRatio(): boolean {
    return this.states().some((s) => s.reduce_hit_ratio);
  }

  public mostImportantStateText(): string {
    for (const state of this.states()) {
      if (state.message3.length > 0) return state.message3;
    }
    return '';
  }

  public removeStatesBattle(): void {
    for (const state of this.states()) {
      if (state.battle_only) {
        this.removeState(state.id);
      }
    }
  }

  public removeStatesAuto(): void {
    this.clearActionResults();
    for (const key of Object.keys(this._stateTurns)) {
      const i = Number(key);
      if ((this._stateTurns[i] ?? 0) > 0) {
        this._stateTurns[i] = this._stateTurns[i]! - 1;
      } else {
        const st = this.rt.db.states[i];
        if (st && this.rt.rng.rand(100) < st.auto_release_prob) {
          this.removeState(i);
          this._removedStates.push(i);
        }
      }
    }
  }

  public removeStatesShock(): void {
    for (const state of this.states()) {
      if (state.release_by_damage) {
        this.removeState(state.id);
        this._removedStates.push(state.id);
      }
    }
  }

  public calcMpCost(skill: RPGSkill): number {
    if (this.halfMpCost) {
      return rdiv(skill.mp_cost, 2);
    }
    return skill.mp_cost;
  }

  public skillCanUse(skill: RPGSkill | null | undefined): boolean {
    if (!skill || !isRPGSkill(skill)) return false;
    if (!this.isMovable()) return false;
    if (this.isSilent() && skill.spi_f > 0) return false;
    if (this.calcMpCost(skill) > this.mp) return false;
    if (this.rt.temp.inBattle) {
      return battleOk(skill);
    }
    return menuOk(skill);
  }

  public calcHit(user: Game_Battler, obj: RPGUsableItem | null = null): number {
    let hit: number;
    let physical: boolean;
    if (obj === null) {
      hit = user.hit;
      physical = true;
    } else if (isRPGSkill(obj)) {
      hit = obj.hit;
      physical = obj.physical_attack;
    } else {
      hit = 100;
      physical = obj.physical_attack;
    }
    if (physical && user.isReduceHitRatio()) {
      hit = rdiv(hit, 4);
    }
    return hit;
  }

  public calcEva(_user: Game_Battler, obj: RPGUsableItem | null = null): number {
    let eva = this.eva;
    if (obj !== null && !obj.physical_attack) {
      eva = 0;
    }
    if (!this.isParriable()) {
      eva = 0;
    }
    return eva;
  }

  // -------------------------------------------------------------------------
  // [097] & [104] Special Damage Hooks
  // -------------------------------------------------------------------------

  protected rxSetSystemFlag(obj: RPGUsableItem): void {
    const sysStr = getBaseItemMeta(obj).rxSysStr;
    this.rxAttackElementFlag = rxCheckSystemWord(sysStr, '武器属性依存');
    this.rxAttackElementMix = rxCheckSystemWord(sysStr, '武器属性含有');
    this.rxDamage2 = 0;
  }

  protected rxSetEquipSysFlag(_sysStr: string): void {
    this.rxDamage2 = 0;
  }

  protected rxWeaponDamageCalculation(attacker: Game_Battler): number {
    return attacker.atk * 4 - this.def * 2;
  }

  protected rxDamageCalculation(user: Game_Battler, obj: RPGUsableItem): number {
    this.rxNormalDamage = true;
    let damage = obj.base_damage;
    if (damage > 0) {
      damage += rdiv(user.atk * 4 * obj.atk_f, 100);
      damage += rdiv(user.spi * 2 * obj.spi_f, 100);
      if (!obj.ignore_defense) {
        damage -= rdiv(this.def * 2 * obj.atk_f, 100);
        damage -= rdiv(this.spi * 1 * obj.spi_f, 100);
      }
      if (damage < 0) damage = 0;
    } else if (damage < 0) {
      damage -= rdiv(user.atk * 4 * obj.atk_f, 100);
      damage -= rdiv(user.spi * 2 * obj.spi_f, 100);
    }
    return damage;
  }

  protected rxSpecialDamage(user: Game_Battler, obj: RPGUsableItem): void {
    this.rxAttackElementFlag = false;
    this.rxAttackElementMix = false;
    this.rxMixElementSet = [];
    this.rxNormalDamage = false;
    if (user.isActor()) {
      for (const e of user.elementSet()) {
        if (!this.rxMixElementSet.includes(e)) this.rxMixElementSet.push(e);
      }
    }
    for (const e of obj.element_set) {
      if (!this.rxMixElementSet.includes(e)) this.rxMixElementSet.push(e);
    }
    this.rxSetSystemFlag(obj);
    let damage = this.rxDamageCalculation(user, obj);
    if (damage > 0 && !this.rxNormalDamage) {
      if (!obj.ignore_defense) {
        damage -= rdiv(this.def * 2 * obj.atk_f, 100);
        damage -= rdiv(this.spi * 1 * obj.spi_f, 100);
      }
      if (damage < 0) damage = 0;
    }
    if (this.rxAttackElementFlag && user.isActor()) {
      damage *= this.elementsMaxRate(user.elementSet());
    } else if (this.rxAttackElementMix && user.isActor()) {
      damage *= this.elementsMaxRate(this.rxMixElementSet);
    } else {
      damage *= this.elementsMaxRate(obj.element_set);
    }
    damage = rdiv(damage, 100);
    damage = this.applyVariance(damage, obj.variance);
    damage = this.applyGuard(damage);
    if (obj.damage_to_mp) {
      this.mpDamage = damage;
    } else {
      this.hpDamage = damage;
    }
    if (this.rxHpmpDamage) {
      this.hpDamage = damage;
      this.mpDamage = this.rxDamage2 !== 0 ? this.rxDamage2 : damage;
    }
  }

  protected rxSpecialDamageWeapon(attacker: Game_Battler): void {
    const sysStr = attacker.rxSysStr();
    this.rxSetEquipSysFlag(sysStr);
    let damage = this.rxWeaponDamageCalculation(attacker);
    if (damage < 0) damage = 0;
    damage *= this.elementsMaxRate(attacker.elementSet());
    damage = rdiv(damage, 100);
    if (damage === 0) {
      damage = this.rt.rng.rand(2);
    } else if (damage > 0) {
      this.critical = this.rt.rng.rand(100) < attacker.cri;
      if (this.preventCritical) this.critical = false;
      if (this.critical) damage *= 3; // [097] line 149 uses 3x when RX-SYS is on equip
    }
    damage = this.applyVariance(damage, 20);
    damage = this.applyGuard(damage);
    this.hpDamage = damage;
    if (attacker.isActor() && rxCheckSystemWord(sysStr, 'ＭＰダメージ')) {
      this.mpDamage = this.hpDamage;
    }
  }

  // -------------------------------------------------------------------------
  // Core RGSS2 Damage Calculation (`015_Game_Battler.rb`)
  // -------------------------------------------------------------------------

  public makeAttackDamageValue(attacker: Game_Battler): void {
    // [097] RX-SYS override on actor equips
    if (attacker.isActor() && rxCheckSystemWord(attacker.rxSysStr(), 'RX-SYS')) {
      this.rxSpecialDamageWeapon(attacker);
      return;
    }
    let damage = attacker.atk * 4 - this.def * 2;
    if (damage < 0) damage = 0;
    damage *= this.elementsMaxRate(attacker.elementSet());
    damage = rdiv(damage, 100);
    if (damage === 0) {
      damage = this.rt.rng.rand(2);
    } else if (damage > 0) {
      this.critical = this.rt.rng.rand(100) < attacker.cri;
      if (this.preventCritical) this.critical = false;
      // CRITICAL LSUD MOD (`015_Game_Battler.rb:645`): 2x instead of vanilla 3x!
      if (this.critical) damage *= 2;
    }
    damage = this.applyVariance(damage, 20);
    damage = this.applyGuard(damage);
    this.hpDamage = damage;
  }

  public makeObjDamageValue(user: Game_Battler, obj: RPGUsableItem): void {
    // [097] RX-SYS check (note Ruby `and` precedence: `rx_sys_equip = check(...) and user.actor?`)
    const rxSysEquip = rxCheckSystemWord(user.rxSysStr(), 'RX-SYS') && user.isActor();
    const objSysStr = getBaseItemMeta(obj).rxSysStr;
    if (rxCheckSystemWord(objSysStr, 'RX-SYS') || rxSysEquip) {
      this.rxSpecialDamage(user, obj);
      return;
    }

    let damage = obj.base_damage;
    if (damage > 0) {
      damage += rdiv(user.atk * 4 * obj.atk_f, 100);
      damage += rdiv(user.spi * 2 * obj.spi_f, 100);
      if (!obj.ignore_defense) {
        damage -= rdiv(this.def * 2 * obj.atk_f, 100);
        damage -= rdiv(this.spi * 1 * obj.spi_f, 100);
      }
      if (damage < 0) damage = 0;
    } else if (damage < 0) {
      damage -= rdiv(user.atk * 4 * obj.atk_f, 100);
      damage -= rdiv(user.spi * 2 * obj.spi_f, 100);
    }
    damage *= this.elementsMaxRate(obj.element_set);
    damage = rdiv(damage, 100);
    damage = this.applyVariance(damage, obj.variance);
    damage = this.applyGuard(damage);
    if (obj.damage_to_mp) {
      this.mpDamage = damage;
    } else {
      this.hpDamage = damage;
    }
  }

  public makeObjAbsorbEffect(_user: Game_Battler, obj: RPGUsableItem): void {
    if (obj.absorb_damage) {
      this.hpDamage = Math.min(this.hp, this.hpDamage);
      this.mpDamage = Math.min(this.mp, this.mpDamage);
      if (this.hpDamage > 0 || this.mpDamage > 0) {
        this.absorbed = true;
      }
    }
  }

  public calcHpRecovery(user: Game_Battler, item: RPGItem): number {
    let result = rdiv(this.maxhp * item.hp_recovery_rate, 100) + item.hp_recovery;
    if (user.pharmacology) result *= 2;
    return result;
  }

  public calcMpRecovery(user: Game_Battler, item: RPGItem): number {
    let result = rdiv(this.maxmp * item.mp_recovery_rate, 100) + item.mp_recovery;
    if (user.pharmacology) result *= 2;
    return result;
  }

  public elementsMaxRate(elementSet: number[]): number {
    if (elementSet.length === 0) return 100;
    let max = -Infinity;
    for (const id of elementSet) {
      const rate = this.elementRate(id);
      if (rate > max) max = rate;
    }
    return max;
  }

  public applyVariance(damage: number, variance: number): number {
    if (damage !== 0) {
      const amp = Math.max(rdiv(Math.abs(damage) * variance, 100), 0);
      damage += this.rt.rng.rand(amp + 1) + this.rt.rng.rand(amp + 1) - amp;
    }
    return damage;
  }

  public applyGuard(damage: number): number {
    if (damage > 0 && this.isGuarding()) {
      damage = rdiv(damage, this.superGuard ? 4 : 2);
    }
    return damage;
  }

  public executeDamage(user: Game_Battler): void {
    if (this.hpDamage > 0) {
      this.removeStatesShock();
    }
    this.hp = this.hp - this.hpDamage;
    this.mp = this.mp - this.mpDamage;
    if (this.absorbed) {
      user.hp = user.hp + this.hpDamage;
      user.mp = user.mp + this.mpDamage;
    }
  }

  public applyStateChanges(obj: {
    plus_state_set?: number[];
    minus_state_set?: number[];
    plusStateSet?: () => number[];
    minusStateSet?: () => number[];
  }): void {
    const plus = obj.plusStateSet ? obj.plusStateSet() : (obj.plus_state_set ?? []);
    const minus = obj.minusStateSet ? obj.minusStateSet() : (obj.minus_state_set ?? []);

    for (const i of plus) {
      if (this.isStateResist(i)) continue;
      if (this.isDead()) continue;
      if (i === 1 && this.immortal) continue;
      if (this.hasState(i)) {
        this._remainedStates.push(i);
        continue;
      }
      if (this.rt.rng.rand(100) < this.stateProbability(i)) {
        this.addState(i);
        this._addedStates.push(i);
      }
    }
    for (const i of minus) {
      if (!this.hasState(i)) continue;
      this.removeState(i);
      this._removedStates.push(i);
    }
    const overlap = this._addedStates.filter((id) => this._removedStates.includes(id));
    for (const id of overlap) {
      this._addedStates = this._addedStates.filter((x) => x !== id);
      this._removedStates = this._removedStates.filter((x) => x !== id);
    }
  }

  public isAttackEffective(_attacker: Game_Battler): boolean {
    return !this.isDead();
  }

  public attackEffect(attacker: Game_Battler): void {
    this.clearActionResults();
    if (!this.isAttackEffective(attacker)) {
      this.skipped = true;
      return;
    }
    if (this.rt.rng.rand(100) >= this.calcHit(attacker)) {
      this.missed = true;
      return;
    }
    if (this.rt.rng.rand(100) < this.calcEva(attacker)) {
      this.evaded = true;
      return;
    }
    this.makeAttackDamageValue(attacker);
    this.executeDamage(attacker);
    if (this.hpDamage === 0) {
      return;
    }
    this.applyStateChanges(attacker);
  }

  public isSkillEffective(user: Game_Battler, skill: RPGSkill): boolean {
    if (forDeadFriend(skill) !== this.isDead()) {
      return false;
    }
    if (!this.rt.temp.inBattle && forFriend(skill)) {
      return this.skillTest(user, skill);
    }
    return true;
  }

  public skillTest(user: Game_Battler, skill: RPGSkill): boolean {
    const saved = this.snapshotForTest();
    this.clearActionResults();
    this.makeObjDamageValue(user, skill);
    this.applyStateChanges(skill);
    let ok = false;
    if (this.hpDamage < 0 && this.hp < this.maxhp) ok = true;
    if (this.mpDamage < 0 && this.mp < this.maxmp) ok = true;
    if (this._addedStates.length > 0 || this._removedStates.length > 0) ok = true;
    this.restoreFromTest(saved);
    return ok;
  }

  /**
   * `015` + `[100] 魔法反射` + `[106] 盗む` `skill_effect`.
   */
  public skillEffect(user: Game_Battler, skill: RPGSkill): void {
    const skillMeta = getBaseItemMeta(skill);
    const ignoreReflect = rxCheckSystemWord(skillMeta.rxSysStr, '魔反射無視');
    const isMagic = user.action.rxMagicUse() || user.rxMagicUse;

    if (
      isMagic &&
      (this.rxRefrex || rxCheckSystemWord(this.rxSysStr(), '魔法反射')) &&
      !ignoreReflect
    ) {
      user.rxMagicUse = true;
      user.rxRefrect = true;
      user.rxRefrectSkillEffect(this, skill);
      // [106] alias still runs after [100] returns
      this.makeObjStealResult(user, skill);
      return;
    }

    user.rxMagicUse = false;
    user.rxRefrect = false;
    this.baseSkillEffect(user, skill);

    // [106] KGC_Steal
    this.makeObjStealResult(user, skill);
  }

  private baseSkillEffect(user: Game_Battler, skill: RPGSkill): void {
    this.clearActionResults();
    if (!this.isSkillEffective(user, skill)) {
      this.skipped = true;
      return;
    }
    if (this.rt.rng.rand(100) >= this.calcHit(user, skill)) {
      this.missed = true;
      return;
    }
    if (this.rt.rng.rand(100) < this.calcEva(user, skill)) {
      this.evaded = true;
      return;
    }
    this.makeObjDamageValue(user, skill);
    this.makeObjAbsorbEffect(user, skill);
    this.executeDamage(user);
    if (skill.physical_attack && this.hpDamage === 0) {
      return;
    }
    this.applyStateChanges(skill);
  }

  /** `[100]` `rx_refrect_skill_effect` */
  public rxRefrectSkillEffect(user: Game_Battler, skill: RPGSkill): void {
    this.baseSkillEffect(user, skill);
  }

  /** `[106]` `make_obj_steal_result` */
  public makeObjStealResult(_user: Game_Battler, obj: RPGUsableItem): void {
    if (!getBaseItemMeta(obj).isSteal) return;
    if (this.skipped || this.missed || this.evaded) return;

    if (this.stealObjects.length === 0) {
      this.stolenObject = 'no_item';
      return;
    }

    this.stolenObject = null;
    for (const sobj of this.stealObjects) {
      if (sobj.successProb > 0) {
        // Exact KGC_Steal condition: `next if sobj.success_prob < rand(100)`
        if (sobj.successProb < this.rt.rng.rand(100)) {
          continue;
        }
      } else {
        if (this.rt.rng.rand(sobj.denominator) !== 0) {
          continue;
        }
      }
      this.stolenObject = sobj;
      break;
    }
    if (this.stolenObject !== null) {
      const idx = this.stealObjects.indexOf(this.stolenObject);
      if (idx >= 0) this.stealObjects.splice(idx, 1);
    }
  }

  public isItemEffective(user: Game_Battler, item: RPGItem): boolean {
    if (forDeadFriend(item) !== this.isDead()) {
      return false;
    }
    if (!this.rt.temp.inBattle && forFriend(item)) {
      return this.itemTest(user, item);
    }
    return true;
  }

  public itemTest(user: Game_Battler, item: RPGItem): boolean {
    const saved = this.snapshotForTest();
    this.clearActionResults();
    this.makeObjDamageValue(user, item);
    this.applyStateChanges(item);
    let ok = false;
    if ((this.hpDamage < 0 || this.calcHpRecovery(user, item) > 0) && this.hp < this.maxhp) {
      ok = true;
    }
    if ((this.mpDamage < 0 || this.calcMpRecovery(user, item) > 0) && this.mp < this.maxmp) {
      ok = true;
    }
    if (this._addedStates.length > 0 || this._removedStates.length > 0) ok = true;
    if (item.parameter_type > 0) ok = true;
    this.restoreFromTest(saved);
    return ok;
  }

  public itemEffect(user: Game_Battler, item: RPGItem): void {
    this.clearActionResults();
    if (!this.isItemEffective(user, item)) {
      this.skipped = true;
      return;
    }
    if (this.rt.rng.rand(100) >= this.calcHit(user, item)) {
      this.missed = true;
      return;
    }
    if (this.rt.rng.rand(100) < this.calcEva(user, item)) {
      this.evaded = true;
      return;
    }
    const hpRecovery = this.calcHpRecovery(user, item);
    const mpRecovery = this.calcMpRecovery(user, item);
    this.makeObjDamageValue(user, item);
    this.hpDamage -= hpRecovery;
    this.mpDamage -= mpRecovery;
    this.makeObjAbsorbEffect(user, item);
    this.executeDamage(user);
    this.itemGrowthEffect(user, item);
    if (item.physical_attack && this.hpDamage === 0) {
      return;
    }
    this.applyStateChanges(item);
  }

  public itemGrowthEffect(_user: Game_Battler, item: RPGItem): void {
    if (item.parameter_type > 0 && item.parameter_points !== 0) {
      switch (item.parameter_type) {
        case 1: this.maxhpPlus += item.parameter_points; break;
        case 2: this.maxmpPlus += item.parameter_points; break;
        case 3: this.atkPlus += item.parameter_points; break;
        case 4: this.defPlus += item.parameter_points; break;
        case 5: this.spiPlus += item.parameter_points; break;
        case 6: this.agiPlus += item.parameter_points; break;
      }
    }
  }

  public slipDamageEffect(): void {
    if (this.isSlipDamage() && this._hp > 0) {
      this.hpDamage = this.applyVariance(rdiv(this.maxhp, 10), 10);
      if (this.hpDamage >= this._hp) {
        this.hpDamage = this._hp - 1;
      }
      this.hp = this.hp - this.hpDamage;
    }
  }

  public performCollapse(): void {
    // Overridden by subclasses
  }

  private snapshotForTest() {
    return {
      hp: this._hp,
      mp: this._mp,
      states: [...this._states],
      stateTurns: { ...this._stateTurns },
      rxRefrex: this.rxRefrex,
      skipped: this.skipped,
      missed: this.missed,
      evaded: this.evaded,
      critical: this.critical,
      absorbed: this.absorbed,
      hpDamage: this.hpDamage,
      mpDamage: this.mpDamage,
      addedStates: [...this._addedStates],
      removedStates: [...this._removedStates],
      remainedStates: [...this._remainedStates],
    };
  }

  private restoreFromTest(s: ReturnType<Game_Battler['snapshotForTest']>): void {
    this._hp = s.hp;
    this._mp = s.mp;
    this._states = s.states;
    this._stateTurns = s.stateTurns;
    this.rxRefrex = s.rxRefrex;
    this.skipped = s.skipped;
    this.missed = s.missed;
    this.evaded = s.evaded;
    this.critical = s.critical;
    this.absorbed = s.absorbed;
    this.hpDamage = s.hpDamage;
    this.mpDamage = s.mpDamage;
    this._addedStates = s.addedStates;
    this._removedStates = s.removedStates;
    this._remainedStates = s.remainedStates;
  }
}

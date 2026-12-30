import { rdiv, rmod } from '../math/ruby18';
import {
  type CounterActionData,
  getEnemyMeta,
  getStateMeta,
} from '../plugins/noteParser';
import type { RPGEnemy, RPGEnemyAction, RPGEnemyDropItem } from '../rvdata/types';
import { Game_Battler } from './GameBattler';
import type { RuntimeContext } from './RuntimeContext';

const ELEMENT_RANK_TABLE = [0, 200, 150, 100, 50, 0, -100] as const;
const STATE_RANK_TABLE = [0, 100, 80, 60, 40, 20, 0] as const;

/**
 * Exact port of `.work-scripts/018_Game_Enemy.rb` + `[096]`, `[099]`, `[105]`, `[106]`.
 */
export class Game_Enemy extends Game_Battler {
  private _index: number;
  public enemyId: number;
  public originalName: string;
  public letter = '';
  public plural = false;
  public screenX = 0;
  public screenY = 0;

  constructor(rt: RuntimeContext, index: number, enemyId: number) {
    super(rt);
    this._index = index;
    this.enemyId = enemyId;
    const enemy = this.rt.db.enemies[enemyId];
    if (!enemy) throw new Error(`Enemy ${enemyId} not found in database`);
    this.originalName = enemy.name;
    this.battlerName = enemy.battler_name;
    this.battlerHue = enemy.battler_hue;
    this._hp = this.maxhp;
    this._mp = this.maxmp;
    // [106] KGC_Steal: clone steal_objects list from enemy note
    this.stealObjects = getEnemyMeta(enemy).stealObjects.map((o) => ({ ...o }));
  }

  public override isActor(): boolean {
    return false;
  }

  public override get index(): number {
    return this._index;
  }

  public get enemy(): RPGEnemy {
    return this.rt.db.enemies[this.enemyId]!;
  }

  public get localizedBaseName(): string {
    return this.rt.i18n
      ? this.rt.i18n.translateField(`DB:Enemies:${this.enemyId}:name`, this.originalName)
      : this.originalName;
  }

  public override get name(): string {
    const base = this.localizedBaseName;
    return this.plural ? base + this.letter : base;
  }

  public override baseMaxhp(): number { return this.enemy.maxhp; }
  public override baseMaxmp(): number { return this.enemy.maxmp; }
  public override baseAtk(): number { return this.enemy.atk; }
  public override baseDef(): number { return this.enemy.def; }
  public override baseSpi(): number { return this.enemy.spi; }
  public override baseAgi(): number { return this.enemy.agi; }

  public override get hit(): number { return this.enemy.hit; }
  public override get eva(): number { return this.enemy.eva; }
  public override get cri(): number { return this.enemy.has_critical ? 10 : 0; }
  public override get odds(): number { return 1; }

  /** `018` + `[099] 弱点属性設定` `element_rate` */
  public override elementRate(elementId: number): number {
    const rank = this.enemy.element_ranks.get(elementId);
    let result: number = ELEMENT_RANK_TABLE[rank] ?? 100;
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
    const rank = this.enemy.state_ranks.get(stateId);
    return STATE_RANK_TABLE[rank] ?? 0;
  }

  /** `[105]` `Game_Enemy#counter_actions` */
  public override counterActions(): CounterActionData[] {
    return [...super.counterActions(), ...getEnemyMeta(this.enemy).counterActions];
  }

  /** `[102]` Enemy multi-action count from `行動回数` */
  public get actionCount(): number {
    return getEnemyMeta(this.enemy).actionCount;
  }

  public get exp(): number { return this.enemy.exp; }
  public get gold(): number { return this.enemy.gold; }
  public get dropItem1(): RPGEnemyDropItem { return this.enemy.drop_item1; }
  public get dropItem2(): RPGEnemyDropItem { return this.enemy.drop_item2; }
  public get screenZ(): number { return 100; }

  public override performCollapse(): void {
    if (this.rt.temp.inBattle && this.isDead()) {
      this.collapse = true;
      this.rt.audio?.playSystemSound?.(11);
    }
  }

  public escape(): void {
    this.hidden = true;
    this.action.clear();
  }

  public transform(enemyId: number): void {
    this.enemyId = enemyId;
    if (this.enemy.name !== this.originalName) {
      this.originalName = this.enemy.name;
      this.letter = '';
      this.plural = false;
    }
    this.battlerName = this.enemy.battler_name;
    this.battlerHue = this.enemy.battler_hue;
    this.makeAction();
  }

  public isConditionsMet(action: RPGEnemyAction): boolean {
    switch (action.condition_type) {
      case 1: {
        const n = this.rt.troop.turnCount;
        const a = action.condition_param1;
        const b = action.condition_param2;
        if (b === 0 && n !== a) return false;
        if (b > 0 && (n < 1 || n < a || rmod(n, b) !== rmod(a, b))) return false;
        break;
      }
      case 2: {
        const hpRate = (this.hp * 100.0) / this.maxhp;
        if (hpRate < action.condition_param1 || hpRate > action.condition_param2) return false;
        break;
      }
      case 3: {
        const mpRate = (this.mp * 100.0) / this.maxmp;
        if (mpRate < action.condition_param1 || mpRate > action.condition_param2) return false;
        break;
      }
      case 4:
        if (!this.hasState(action.condition_param1)) return false;
        break;
      case 5:
        if (this.rt.party.maxLevel() < action.condition_param1) return false;
        break;
      case 6:
        if (!this.rt.switches.get(action.condition_param1)) return false;
        break;
    }
    return true;
  }

  public makeAction(): void {
    this.action.clear();
    if (!this.isMovable()) return;
    const available: RPGEnemyAction[] = [];
    let ratingMax = 0;
    for (const act of this.enemy.actions) {
      if (!this.isConditionsMet(act)) continue;
      if (act.kind === 1) {
        if (!this.skillCanUse(this.rt.db.skills[act.skill_id])) continue;
      }
      available.push(act);
      if (act.rating > ratingMax) ratingMax = act.rating;
    }
    let ratingsTotal = 0;
    const ratingZero = ratingMax - 3;
    for (const act of available) {
      if (act.rating <= ratingZero) continue;
      ratingsTotal += act.rating - ratingZero;
    }
    if (ratingsTotal === 0) return;
    let value = this.rt.rng.rand(ratingsTotal);
    for (const act of available) {
      if (act.rating <= ratingZero) continue;
      const weight = act.rating - ratingZero;
      if (value < weight) {
        this.action.kind = act.kind;
        this.action.basic = act.basic;
        this.action.skillId = act.skill_id;
        this.action.decideRandomTarget();
        return;
      }
      value -= weight;
    }
  }
}

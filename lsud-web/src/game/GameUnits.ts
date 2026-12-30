import { clamp, rdiv, rmod } from '../math/ruby18';
import { Color, type RPGTroop, type RPGTroopPage } from '../rvdata/types';
import type { Game_Actor } from './GameActor';
import type { Game_Battler } from './GameBattler';
import { Game_Enemy } from './GameEnemy';
import { Game_Interpreter } from './GameInterpreter';
import { Game_Screen } from './GameScreen';
import type { RuntimeContext } from './RuntimeContext';
import { sprintf } from './Vocab';
import {
  type AnyInventoryItem,
  battleOk,
  isRPGArmor,
  isRPGItem,
  isRPGWeapon,
  menuOk,
} from './usableItemHelpers';

/**
 * Exact port of `.work-scripts/020_Game_Unit.rb`.
 */
export abstract class Game_Unit {
  constructor(protected readonly rt: RuntimeContext) {}

  public abstract members(): Game_Battler[];

  public existingMembers(): Game_Battler[] {
    return this.members().filter((b) => b.isExist());
  }

  public deadMembers(): Game_Battler[] {
    return this.members().filter((b) => b.isDead());
  }

  public clearActions(): void {
    for (const b of this.members()) {
      b.action.clear();
    }
  }

  public randomTarget(): Game_Battler | null {
    const roulette: Game_Battler[] = [];
    for (const member of this.existingMembers()) {
      for (let i = 0; i < member.odds; i++) {
        roulette.push(member);
      }
    }
    return roulette.length > 0 ? roulette[this.rt.rng.rand(roulette.length)]! : null;
  }

  public randomDeadTarget(): Game_Battler | null {
    const roulette = this.deadMembers();
    return roulette.length > 0 ? roulette[this.rt.rng.rand(roulette.length)]! : null;
  }

  public smoothTarget(index: number): Game_Battler | null {
    const member = this.members()[index];
    if (member && member.isExist()) return member;
    return this.existingMembers()[0] ?? null;
  }

  public smoothDeadTarget(index: number): Game_Battler | null {
    const member = this.members()[index];
    if (member && member.isDead()) return member;
    return this.deadMembers()[0] ?? null;
  }

  public averageAgi(): number {
    let result = 0;
    let n = 0;
    for (const m of this.members()) {
      result += m.agi;
      n += 1;
    }
    if (n > 0) result = rdiv(result, n);
    if (result === 0) result = 1;
    return result;
  }

  public slipDamageEffect(): void {
    for (const m of this.members()) {
      m.slipDamageEffect();
    }
  }
}

export interface PartySnapshot {
  gold: number;
  steps: number;
  lastItemId: number;
  lastActorIndex: number;
  lastTargetIndex: number;
  actors: number[];
  items: Record<number, number>;
  weapons: Record<number, number>;
  armors: Record<number, number>;
}

/**
 * Exact port of `.work-scripts/021_Game_Party.rb`.
 */
export class Game_Party extends Game_Unit {
  public static readonly MAX_MEMBERS = 4;

  public gold = 0;
  public steps = 0;
  public lastItemId = 0;
  public lastActorIndex = 0;
  public lastTargetIndex = 0;
  private actorIds: number[] = [];
  private _items: Record<number, number> = {};
  private _weapons: Record<number, number> = {};
  private _armors: Record<number, number> = {};

  public override members(): Game_Actor[] {
    const result: Game_Actor[] = [];
    for (const id of this.actorIds) {
      const actor = this.rt.actors.get(id);
      if (actor) result.push(actor);
    }
    return result;
  }

  public getActorIds(): number[] {
    return [...this.actorIds];
  }

  public items(): AnyInventoryItem[] {
    const result: AnyInventoryItem[] = [];
    for (const id of Object.keys(this._items).map(Number).sort((a, b) => a - b)) {
      if ((this._items[id] ?? 0) > 0 && this.rt.db.items[id]) {
        result.push(this.rt.db.items[id]!);
      }
    }
    for (const id of Object.keys(this._weapons).map(Number).sort((a, b) => a - b)) {
      if ((this._weapons[id] ?? 0) > 0 && this.rt.db.weapons[id]) {
        result.push(this.rt.db.weapons[id]!);
      }
    }
    for (const id of Object.keys(this._armors).map(Number).sort((a, b) => a - b)) {
      if ((this._armors[id] ?? 0) > 0 && this.rt.db.armors[id]) {
        result.push(this.rt.db.armors[id]!);
      }
    }
    return result;
  }

  public setupStartingMembers(): void {
    this.actorIds = [...this.rt.db.system.party_members];
  }

  public name(): string {
    const m = this.members();
    if (m.length === 0) return '';
    if (m.length === 1) return m[0]!.name;
    return sprintf(this.rt.vocab.get('PartyName'), m[0]!.name);
  }

  public maxLevel(): number {
    let lv = 0;
    for (const actor of this.members()) {
      if (actor.level > lv) lv = actor.level;
    }
    return lv;
  }

  public addActor(actorId: number): void {
    if (
      this.actorIds.length < Game_Party.MAX_MEMBERS &&
      !this.actorIds.includes(actorId)
    ) {
      this.actorIds.push(actorId);
      this.rt.player.refresh();
    }
  }

  public removeActor(actorId: number): void {
    const idx = this.actorIds.indexOf(actorId);
    if (idx >= 0) {
      this.actorIds.splice(idx, 1);
      this.rt.player.refresh();
    }
  }

  public gainGold(n: number): void {
    this.gold = clamp(this.gold + Math.trunc(n), 0, 9999999);
  }

  public loseGold(n: number): void {
    this.gainGold(-n);
  }

  public increaseSteps(): void {
    this.steps += 1;
  }

  public itemNumber(item: AnyInventoryItem | null | undefined): number {
    if (!item) return 0;
    if (isRPGItem(item)) return this._items[item.id] ?? 0;
    if (isRPGWeapon(item)) return this._weapons[item.id] ?? 0;
    if (isRPGArmor(item)) return this._armors[item.id] ?? 0;
    return 0;
  }

  public hasItem(item: AnyInventoryItem | null | undefined, includeEquip = false): boolean {
    if (!item) return false;
    if (this.itemNumber(item) > 0) return true;
    if (includeEquip) {
      for (const actor of this.members()) {
        if (actor.equips().includes(item as never)) return true;
      }
    }
    return false;
  }

  public gainItem(
    item: AnyInventoryItem | null | undefined,
    n: number,
    includeEquip = false,
  ): void {
    if (!item) return;
    const number = this.itemNumber(item);
    const next = clamp(number + Math.trunc(n), 0, 99);
    if (isRPGItem(item)) this._items[item.id] = next;
    else if (isRPGWeapon(item)) this._weapons[item.id] = next;
    else if (isRPGArmor(item)) this._armors[item.id] = next;

    let rem = Math.trunc(n) + number;
    if (includeEquip && rem < 0 && (isRPGWeapon(item) || isRPGArmor(item))) {
      for (const actor of this.members()) {
        while (rem < 0 && actor.equips().includes(item)) {
          actor.discardEquip(item);
          rem += 1;
        }
      }
    }
  }

  public loseItem(
    item: AnyInventoryItem | null | undefined,
    n: number,
    includeEquip = false,
  ): void {
    this.gainItem(item, -n, includeEquip);
  }

  public consumeItem(item: AnyInventoryItem | null | undefined): void {
    if (item && isRPGItem(item) && item.consumable) {
      this.loseItem(item, 1);
    }
  }

  public itemCanUse(item: AnyInventoryItem | null | undefined): boolean {
    if (!item || !isRPGItem(item)) return false;
    if (this.itemNumber(item) === 0) return false;
    return this.rt.temp.inBattle ? battleOk(item) : menuOk(item);
  }

  public isInputable(): boolean {
    return this.members().some((a) => a.isInputable());
  }

  public isAllDead(): boolean {
    if (this.actorIds.length === 0 && !this.rt.temp.inBattle) return false;
    return this.existingMembers().length === 0;
  }

  public onPlayerWalk(): void {
    for (const actor of this.members()) {
      if (actor.isSlipDamage()) {
        if (actor.hp > 1) actor.hp = actor.hp - 1;
        this.rt.map.screen.startFlash(new Color(255, 0, 0, 64), 4);
      }
      if (actor.autoHpRecover && actor.hp > 0) {
        actor.hp = actor.hp + 1;
      }
    }
  }

  public doAutoRecovery(): void {
    for (const actor of this.members()) {
      actor.doAutoRecovery();
    }
  }

  public removeStatesBattle(): void {
    for (const actor of this.members()) {
      actor.removeStatesBattle();
    }
  }

  public toJSON(): PartySnapshot {
    return {
      gold: this.gold,
      steps: this.steps,
      lastItemId: this.lastItemId,
      lastActorIndex: this.lastActorIndex,
      lastTargetIndex: this.lastTargetIndex,
      actors: [...this.actorIds],
      items: { ...this._items },
      weapons: { ...this._weapons },
      armors: { ...this._armors },
    };
  }

  public loadJSON(s: PartySnapshot): void {
    this.gold = s.gold;
    this.steps = s.steps;
    this.lastItemId = s.lastItemId;
    this.lastActorIndex = s.lastActorIndex;
    this.lastTargetIndex = s.lastTargetIndex;
    this.actorIds = [...s.actors];
    this._items = { ...s.items };
    this._weapons = { ...s.weapons };
    this._armors = { ...s.armors };
  }
}

const LETTER_TABLE = [
  'Ａ','Ｂ','Ｃ','Ｄ','Ｅ','Ｆ','Ｇ','Ｈ','Ｉ','Ｊ',
  'Ｋ','Ｌ','Ｍ','Ｎ','Ｏ','Ｐ','Ｑ','Ｒ','Ｓ','Ｔ',
  'Ｕ','Ｖ','Ｗ','Ｘ','Ｙ','Ｚ',
] as const;

/**
 * Exact port of `.work-scripts/022_Game_Troop.rb`.
 */
export class Game_Troop extends Game_Unit {
  public readonly screen = new Game_Screen();
  public readonly interpreter: Game_Interpreter;
  public eventFlags = new Map<number, boolean>();
  public turnCount = 0;
  private namesCount: Record<string, number> = {};
  public canEscape = false;
  public canLose = false;
  public preemptive = false;
  public surprise = false;
  public turnEnding = false;
  public forcingBattler: Game_Battler | null = null;
  public troopId = 0;
  private enemies: Game_Enemy[] = [];

  constructor(rt: RuntimeContext) {
    super(rt);
    this.interpreter = new Game_Interpreter(rt);
    this.clear();
  }

  public override members(): Game_Enemy[] {
    return this.enemies;
  }

  public clear(): void {
    this.screen.clear();
    this.interpreter.clear();
    this.eventFlags.clear();
    this.enemies = [];
    this.turnCount = 0;
    this.namesCount = {};
    this.canEscape = false;
    this.canLose = false;
    this.preemptive = false;
    this.surprise = false;
    this.turnEnding = false;
    this.forcingBattler = null;
  }

  public get troop(): RPGTroop | null {
    return this.rt.db.troops[this.troopId] ?? null;
  }

  public getTroopId(): number {
    return this.troopId;
  }

  public setup(troopId: number): void {
    this.clear();
    this.troopId = troopId;
    this.enemies = [];
    const t = this.troop;
    if (!t) return;
    for (const member of t.members) {
      if (!this.rt.db.enemies[member.enemy_id]) continue;
      const enemy = new Game_Enemy(this.rt, this.enemies.length, member.enemy_id);
      enemy.hidden = member.hidden;
      enemy.immortal = member.immortal;
      enemy.screenX = member.x;
      enemy.screenY = member.y;
      this.enemies.push(enemy);
    }
    this.makeUniqueNames();
  }

  public makeUniqueNames(): void {
    for (const enemy of this.enemies) {
      if (!enemy.isExist()) continue;
      if (enemy.letter.length > 0) continue;
      const n = this.namesCount[enemy.originalName] ?? 0;
      enemy.letter = LETTER_TABLE[n % LETTER_TABLE.length]!;
      this.namesCount[enemy.originalName] = n + 1;
    }
    for (const enemy of this.enemies) {
      const n = this.namesCount[enemy.originalName] ?? 0;
      if (n >= 2) enemy.plural = true;
    }
  }

  public update(): void {
    this.screen.update();
  }

  public enemyNames(): string[] {
    const names: string[] = [];
    for (const enemy of this.enemies) {
      if (!enemy.isExist()) continue;
      const base = enemy.localizedBaseName;
      if (!names.includes(base)) {
        names.push(base);
      }
    }
    return names;
  }

  public isConditionsMet(page: RPGTroopPage, pageIndex: number): boolean {
    const c = page.condition;
    if (
      !c.turn_ending &&
      !c.turn_valid &&
      !c.enemy_valid &&
      !c.actor_valid &&
      !c.switch_valid
    ) {
      return false;
    }
    if (this.eventFlags.get(pageIndex)) return false;
    if (c.turn_ending && !this.turnEnding) return false;
    if (c.turn_valid) {
      const n = this.turnCount;
      const a = c.turn_a;
      const b = c.turn_b;
      if (b === 0 && n !== a) return false;
      if (b > 0 && (n < 1 || n < a || rmod(n, b) !== rmod(a, b))) return false;
    }
    if (c.enemy_valid) {
      const enemy = this.enemies[c.enemy_index];
      if (!enemy) return false;
      if ((enemy.hp * 100.0) / enemy.maxhp > c.enemy_hp) return false;
    }
    if (c.actor_valid) {
      const actor = this.rt.actors.get(c.actor_id);
      if (!actor) return false;
      if ((actor.hp * 100.0) / actor.maxhp > c.actor_hp) return false;
    }
    if (c.switch_valid && !this.rt.switches.get(c.switch_id)) return false;
    return true;
  }

  public setupBattleEvent(): void {
    if (this.interpreter.isRunning()) return;
    if (this.rt.temp.commonEventId > 0) {
      const ceId = this.rt.temp.commonEventId;
      const ce = this.rt.db.commonEvents[ceId];
      this.rt.temp.commonEventId = 0;
      if (ce) {
        this.interpreter.setup(ce.list, 0, { kind: 'common', commonEventId: ceId });
      }
      return;
    }
    const t = this.troop;
    if (!t) return;
    for (let pageIdx = 0; pageIdx < t.pages.length; pageIdx++) {
      const page = t.pages[pageIdx]!;
      if (!this.isConditionsMet(page, pageIdx)) continue;
      this.interpreter.setup(page.list, 0, {
        kind: 'troop',
        troopId: this.troopId,
        pageIndex: pageIdx,
      });
      if (page.span <= 1) {
        this.eventFlags.set(pageIdx, true);
      }
      return;
    }
  }

  public increaseTurn(): void {
    const t = this.troop;
    if (t) {
      for (let pageIdx = 0; pageIdx < t.pages.length; pageIdx++) {
        if (t.pages[pageIdx]!.span === 1) {
          this.eventFlags.set(pageIdx, false);
        }
      }
    }
    this.turnCount += 1;
  }

  public makeActions(): void {
    if (this.preemptive) {
      this.clearActions();
    } else {
      for (const enemy of this.enemies) {
        enemy.makeAction();
      }
    }
  }

  public isAllDead(): boolean {
    return this.existingMembers().length === 0;
  }

  public expTotal(): number {
    let exp = 0;
    for (const enemy of this.deadMembers() as Game_Enemy[]) {
      if (!enemy.hidden) exp += enemy.exp;
    }
    return exp;
  }

  public goldTotal(): number {
    let gold = 0;
    for (const enemy of this.deadMembers() as Game_Enemy[]) {
      if (!enemy.hidden) gold += enemy.gold;
    }
    return gold;
  }

  public makeDropItems(): AnyInventoryItem[] {
    const drops: AnyInventoryItem[] = [];
    for (const enemy of this.deadMembers() as Game_Enemy[]) {
      for (const di of [enemy.dropItem1, enemy.dropItem2]) {
        if (di.kind === 0) continue;
        if (this.rt.rng.rand(di.denominator) !== 0) continue;
        if (di.kind === 1 && this.rt.db.items[di.item_id]) {
          drops.push(this.rt.db.items[di.item_id]!);
        } else if (di.kind === 2 && this.rt.db.weapons[di.weapon_id]) {
          drops.push(this.rt.db.weapons[di.weapon_id]!);
        } else if (di.kind === 3 && this.rt.db.armors[di.armor_id]) {
          drops.push(this.rt.db.armors[di.armor_id]!);
        }
      }
    }
    return drops;
  }
}

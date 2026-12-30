import { rdiv } from '../math/ruby18';
import { KGC_COOPERATION_CONFIG } from '../plugins/noteParser';
import { Game_Battler } from './GameBattler';
import type { RuntimeContext } from './RuntimeContext';

/**
 * Exact port of `Game_CooperationSkillUser` from `.work-scripts/095_連係スキル.rb`.
 */
export class Game_CooperationSkillUser {
  public readonly index: number;
  public readonly skillId: number;
  public readonly targetBattlers: number[];

  constructor(battler: Game_Battler) {
    this.index = battler.index ?? 0;
    this.skillId = battler.action.skillId;
    this.targetBattlers = battler.action
      .makeTargets()
      .map((t) => t.index ?? 0);
  }

  public equals(other: Game_CooperationSkillUser): boolean {
    if (this.index !== other.index) return false;
    if (this.skillId !== other.skillId) return false;
    if (this.targetBattlers.length !== other.targetBattlers.length) return false;
    for (let i = 0; i < this.targetBattlers.length; i++) {
      if (this.targetBattlers[i] !== other.targetBattlers[i]) return false;
    }
    return true;
  }
}

/**
 * Exact port of `Game_CooperationBattler` from `.work-scripts/095_連係スキル.rb`.
 */
export class Game_CooperationBattler extends Game_Battler {
  public battlerType: 'actor' | 'enemy' = 'actor';
  public execBattlers: Game_Battler[] = [];

  constructor(rt: RuntimeContext) {
    super(rt);
  }

  public override isActor(): boolean {
    return this.battlerType === 'actor';
  }

  public override get index(): number {
    return 0;
  }

  public override get name(): string {
    const members = (this.isActor() ? this.rt.party : this.rt.troop).members();
    return this.execBattlers
      .map((b) => members[b.index ?? 0]?.name ?? b.name)
      .join(KGC_COOPERATION_CONFIG.NAME_SEPARATOR);
  }

  public override get level(): number {
    return Math.max(...this.execBattlers.map((b) => b.level));
  }

  public get levelMax(): number {
    return this.level;
  }

  public get levelAvg(): number {
    if (this.execBattlers.length === 0) return 0;
    const sum = this.execBattlers.reduce((acc, b) => acc + b.level, 0);
    return rdiv(sum, this.execBattlers.length);
  }

  public override get maxhp(): number {
    return Math.max(...this.execBattlers.map((b) => b.maxhp));
  }

  public override get maxmp(): number {
    return Math.max(...this.execBattlers.map((b) => b.maxmp));
  }

  public override get hp(): number {
    return Math.min(...this.execBattlers.map((b) => b.hp));
  }

  public override get mp(): number {
    return Math.min(...this.execBattlers.map((b) => b.mp));
  }

  public override set mp(newMp: number) {
    const diff = this.mp - newMp;
    for (const b of this.execBattlers) {
      b.mp = b.mp - diff;
    }
  }

  public override get atk(): number {
    return Math.max(...this.execBattlers.map((b) => b.atk));
  }

  public override get def(): number {
    return Math.max(...this.execBattlers.map((b) => b.def));
  }

  public override get spi(): number {
    return Math.max(...this.execBattlers.map((b) => b.spi));
  }

  public override get agi(): number {
    return Math.max(...this.execBattlers.map((b) => b.agi));
  }

  public override get hit(): number {
    return Math.max(...this.execBattlers.map((b) => b.hit), 100);
  }

  public override get eva(): number {
    return 0;
  }

  public override get cri(): number {
    return Math.max(...this.execBattlers.map((b) => b.cri));
  }

  public override recoverAll(): void {
    // Intentionally empty in KGC_CooperationSkill
  }

  public override isDead(): boolean {
    return this.execBattlers.some((b) => b.isDead());
  }

  public override isExist(): boolean {
    return this.execBattlers.every((b) => b.isExist());
  }

  public override isInputable(): boolean {
    return this.execBattlers.every((b) => b.isInputable());
  }

  public override isMovable(): boolean {
    return this.execBattlers.every((b) => b.isMovable());
  }

  public override isSilent(): boolean {
    return this.execBattlers.some((b) => b.isSilent());
  }

  public override isBerserker(): boolean { return false; }
  public override isConfusion(): boolean { return false; }
  public override isGuarding(): boolean { return false; }
  public override isSlipDamage(): boolean { return false; }
  public override isReduceHitRatio(): boolean { return false; }

  public override elementSet(): number[] {
    const result: number[] = [];
    for (const b of this.execBattlers) {
      for (const e of b.elementSet()) {
        if (!result.includes(e)) result.push(e);
      }
    }
    return result;
  }

  public override plusStateSet(): number[] {
    const result: number[] = [];
    for (const b of this.execBattlers) {
      for (const s of b.plusStateSet()) {
        if (!result.includes(s)) result.push(s);
      }
    }
    return result;
  }

  public override minusStateSet(): number[] {
    const result: number[] = [];
    for (const b of this.execBattlers) {
      for (const s of b.minusStateSet()) {
        if (!result.includes(s)) result.push(s);
      }
    }
    return result;
  }
}

import { rdiv } from '../math/ruby18';
import {
  type CooperationSkillData,
  type CounterActionData,
  KGC_COOPERATION_CONFIG,
  KGC_COUNTER,
  STEAL_KIND,
  getBaseItemMeta,
  rxCheckSystemWord,
  rxGetNumericOfSystemWord,
} from '../plugins/noteParser';
import type { RPGItem, RPGSkill, RPGUsableItem } from '../rvdata/types';
import { Game_Actor } from './GameActor';
import { Game_BattleAction, Game_Battler } from './GameBattler';
import { Game_CooperationBattler, Game_CooperationSkillUser } from './GameCooperation';
import { Game_Enemy } from './GameEnemy';
import type { RuntimeContext } from './RuntimeContext';
import { sprintf } from './Vocab';

export interface CounterInfo {
  battler: Game_Battler;
  action: CounterActionData;
  targetIndex: number;
}

export interface BattleLogEntry {
  kind:
    | 'action'
    | 'critical'
    | 'damage'
    | 'miss'
    | 'evade'
    | 'state'
    | 'param_change'
    | 'reflect'
    | 'steal'
    | 'counter'
    | 'failure'
    | 'system';
  text: string;
  battlerName?: string;
  targetName?: string;
  stateId?: number;
}

/**
 * Exact headless battle simulation engine mirroring `.work-scripts/086_Scene_Battle.rb`
 * plus the complete alias chains of:
 * - `[095]` KGC_CooperationSkill
 * - `[098]` Temporary Stat Changes
 * - `[100]` Magic Reflection
 * - `[101]` Mimic Skill
 * - `[102]` Enemy Multi-Action
 * - `[105]` KGC_Counter
 * - `[106]` KGC_Steal
 */
export class BattleEngine {
  public actionBattlers: Game_Battler[] = [];
  public activeBattler: Game_Battler | null = null;
  public logs: BattleLogEntry[] = [];
  public battleResult: number | null = null; // 0=win, 1=escape, 2=lose
  public lastStepContextKeys: string[] = [];
  public lastStepAnimTargets: Array<{ isActor: boolean; index: number }> = [];
  public deferCollapseVisuals = false;

  // [095] KGC_CooperationSkill state
  private cooperationSkillJudged = false;
  private cooperationSkillExec = false;
  private cooperationSkillId = 0;
  private cooperationSkillUser: 'actor' | 'enemy' = 'actor';
  private cooperateActors: Game_CooperationSkillUser[] = [];
  private cooperateEnemies: Game_CooperationSkillUser[] = [];
  private execBattlers: Game_CooperationSkillUser[] = [];
  private currentCooperateUser: Game_CooperationSkillUser | null = null;

  // [101] Mimic state
  private rxActiveBattlerImitation: Game_Battler | null = null;

  // [102] Multi-action state
  private rxAttackTimes: number | null = null;

  // [105] KGC_Counter state
  private counterAdded = false;
  private counterInfos: CounterInfo[] = [];
  private counterExec = false;
  private counterExecuting = false;
  private formerAction: Game_BattleAction | null = null;

  constructor(private readonly rt: RuntimeContext) {}

  public start(troopId: number, canEscape = true, canLose = false): void {
    this.rt.temp.inBattle = true;
    this.rt.troop.setup(troopId);
    this.rt.troop.canEscape = canEscape;
    this.rt.troop.canLose = canLose;
    this.battleResult = null;
    this.logs = [];
    this.actionBattlers = [];
    this.activeBattler = null;
    this.rxActiveBattlerImitation = null;
    this.rxAttackTimes = null;
    this.counterAdded = false;
    this.counterInfos = [];
    this.counterExec = false;
    this.counterExecuting = false;
    this.formerAction = null;
    this.initCooperationSkill();
  }

  public initCooperationSkill(): void {
    this.cooperationSkillJudged = false;
    this.cooperationSkillExec = false;
    this.cooperationSkillId = 0;
    this.cooperateActors = [];
    this.cooperateEnemies = [];
    this.execBattlers = [];
    this.currentCooperateUser = null;
  }

  public startPartyCommandSelection(): void {
    if (this.rt.temp.inBattle) {
      this.initCooperationSkill();
    }
    this.rt.party.clearActions();
  }

  /**
   * Starts the main turn execution phase (`086_Scene_Battle.rb#start_main` + `[095]`).
   * Assumes actor actions have already been set on `party.members()`.
   */
  public startMain(makeEnemyActions = true): void {
    this.rt.troop.increaseTurn();
    this.activeBattler = null;
    if (makeEnemyActions) {
      this.rt.troop.makeActions();
    }
    this.makeActionOrders();
    if (!KGC_COOPERATION_CONFIG.EXECUTE_ORIGIN_SKILL) {
      this.initCooperateBattlerList();
    }
  }

  public makeActionOrders(): void {
    this.actionBattlers = [];
    if (!this.rt.troop.surprise) {
      this.actionBattlers.push(...this.rt.party.members());
    }
    if (!this.rt.troop.preemptive) {
      this.actionBattlers.push(...this.rt.troop.members());
    }
    for (const battler of this.actionBattlers) {
      battler.action.makeSpeed();
    }
    this.actionBattlers.sort((a, b) => b.action.speed - a.action.speed);
  }

  /**
   * Runs one full battle turn (`startMain` + all `processAction` steps until `turnEnd`).
   */
  public executeFullTurn(makeEnemyActions = true): void {
    this.startMain(makeEnemyActions);
    let safety = 0;
    while (safety < 200) {
      safety++;
      const more = this.processAction();
      if (!more) break;
    }
  }

  private pushStepContextKey(key: string): void {
    if (!this.lastStepContextKeys.includes(key)) {
      this.lastStepContextKeys.push(key);
    }
  }

  private tField(key: string, fallback: string): string {
    return this.rt.i18n ? this.rt.i18n.translateField(key, fallback) : fallback;
  }

  /**
   * Executes one action slot (`086` + `[105]` `process_action`).
   * Returns `true` if more actions remain in the turn, `false` if turn/battle ended.
   */
  public processAction(): boolean {
    this.lastStepContextKeys = [];
    this.lastStepAnimTargets = [];
    if (this.judgeWinLoss()) return false;
    if (this.rt.temp.nextScene !== null) return false;

    this.setNextActiveBattler();
    if (this.activeBattler === null) {
      this.turnEnd();
      return false;
    }
    if (this.activeBattler instanceof Game_Enemy) {
      this.pushStepContextKey(`DB:Enemies:${this.activeBattler.enemyId}`);
    }
    if (!this.activeBattler.isDead()) {
      this.activeBattler.whiteFlash = true;
      if (!this.activeBattler.action.forcing) {
        this.activeBattler.action.prepare();
      }
      if (this.activeBattler.action.isValid()) {
        this.executeAction();
      }
      if (!this.activeBattler.action.forcing) {
        this.removeStatesAuto();
      }
      this.activeBattler.whiteFlash = false;
    }

    // [105] process_action_KGC_Counter tail
    this.executeIgnoreTargetCounterAction();
    this.unsetCounterAction();
    return true;
  }

  /**
   * Executes ONE forced action queued by troop battle event command 339
   * (`086_Scene_Battle.rb:168` `process_action if $game_troop.forcing_battler != nil`).
   */
  public executeForcedAction(): boolean {
    const battler = this.rt.troop.forcingBattler;
    if (!battler) return false;

    const idx = this.actionBattlers.indexOf(battler);
    if (idx >= 0) this.actionBattlers.splice(idx, 1);

    this.activeBattler = battler;
    this.rt.troop.forcingBattler = null;
    this.lastStepContextKeys = [];
    this.lastStepAnimTargets = [];

    if (battler instanceof Game_Enemy) {
      this.pushStepContextKey(`DB:Enemies:${battler.enemyId}`);
    }

    if (!battler.isDead()) {
      battler.whiteFlash = true;
      // Do NOT call action.prepare() or removeStatesAuto() when forcing!
      if (battler.action.isValid()) {
        this.executeAction();
      }
      battler.action.forcing = false;
      battler.whiteFlash = false;
    }

    // [105] process_action_KGC_Counter tail
    this.executeIgnoreTargetCounterAction();
    this.unsetCounterAction();
    return true;
  }

  /**
   * Starts an enemy-only turn after a failed party escape (`086_Scene_Battle.rb:576`).
   */
  public startEnemyOnlyMain(): void {
    this.rt.party.clearActions();
    this.startMain(true);
  }

  /**
   * Collects localized `state.message3` lines for living party members who cannot
   * input commands (e.g. paralysis, sleep) matching `086_Scene_Battle.rb:826-835`.
   */
  public collectImmobilizedPartyMessages(): string[] {
    const messages: string[] = [];
    for (const actor of this.rt.party.members()) {
      if (actor.isDead() || actor.isInputable()) continue;
      for (const st of actor.states()) {
        if (st.message3.length > 0) {
          const actorName =
            actor.name === actor.actor.name
              ? this.tField(`DB:Actors:${actor.id}:name`, actor.name)
              : actor.name;
          const stateText = this.tField(`DB:States:${st.id}:message3`, st.message3);
          messages.push(actorName + stateText);
          break;
        }
      }
    }
    return messages;
  }

  public judgeWinLoss(): boolean {
    if (this.rt.temp.inBattle) {
      if (this.rt.party.isAllDead()) {
        this.battleEnd(2);
        return true;
      }
      if (this.rt.troop.isAllDead()) {
        this.battleEnd(0);
        return true;
      }
    }
    return false;
  }

  /** `086` + `[098]` `battle_end` */
  public battleEnd(result: number): void {
    this.battleResult = result;
    this.rt.party.clearActions();
    this.rt.party.removeStatesBattle();
    this.rt.troop.clear();
    if (this.rt.temp.battleProc) {
      const proc = this.rt.temp.battleProc;
      this.rt.temp.battleProc = null;
      proc(result);
    }
    this.rt.temp.inBattle = false;

    // [098] Reset temporary stat changes on all party members
    for (const actor of this.rt.party.members()) {
      actor.resetTempStatChanges();
    }
  }

  public turnEnd(): void {
    this.rt.troop.turnEnding = true;
    this.rt.party.slipDamageEffect();
    this.rt.troop.slipDamageEffect();
    this.rt.party.doAutoRecovery();
    this.rt.troop.preemptive = false;
    this.rt.troop.surprise = false;
    this.rt.troop.turnEnding = false;
    this.startPartyCommandSelection();
  }

  // -------------------------------------------------------------------------
  // Active battler selection (`086` + `[105]`)
  // -------------------------------------------------------------------------

  private setNextActiveBattler(): void {
    this.setCounterAction();
    if (this.activeBattler !== null) return;

    while (true) {
      if (this.rt.troop.forcingBattler !== null) {
        this.activeBattler = this.rt.troop.forcingBattler;
        const idx = this.actionBattlers.indexOf(this.activeBattler);
        if (idx >= 0) this.actionBattlers.splice(idx, 1);
        this.rt.troop.forcingBattler = null;
      } else {
        this.activeBattler = this.actionBattlers.shift() ?? null;
      }
      if (this.activeBattler === null) return;
      if (this.activeBattler.index !== null) return;
    }
  }

  private removeStatesAuto(): void {
    if (!this.activeBattler) return;
    const before = this.activeBattler.stateIds.slice();
    this.activeBattler.removeStatesAuto();
    const after = this.activeBattler.stateIds;
    const changed =
      before.length !== after.length || before.some((v, i) => v !== after[i]);
    if (changed) {
      this.displayStateChanges(this.activeBattler);
    }
  }

  // -------------------------------------------------------------------------
  // `execute_action` alias chain: [102] -> [101] -> [100] -> [095] -> [086]
  // -------------------------------------------------------------------------

  public executeAction(): void {
    const active = this.activeBattler;
    if (!active) return;

    // [102] 敵キャラの複数回行動
    if (this.rxAttackTimes === null) {
      this.rxAttackTimes = 0;
    }

    this.executeActionAfter102();

    this.rxAttackTimes += 1;
    if (active.isExist() && !active.isActor() && active instanceof Game_Enemy) {
      if (this.rxAttackTimes < active.actionCount) {
        active.makeAction();
        active.action.prepare();
        this.executeAction();
      }
    }
    this.rxAttackTimes = null;
  }

  private executeActionAfter102(): void {
    const active = this.activeBattler;
    if (!active) return;

    // [101] ものまねスキル
    const isMimicSkill =
      active.action.kind === 1 &&
      rxCheckSystemWord(
        getBaseItemMeta(this.rt.db.skills[active.action.skillId]).rxSysStr,
        'ものまね',
      );

    if (this.rxActiveBattlerImitation === null && isMimicSkill) {
      this.rxActiveBattlerImitation = active;
      active.action.kind = 0;
      active.action.basic = 3; // Wait (様子を見る)
    } else if (this.rxActiveBattlerImitation !== null && isMimicSkill) {
      const prev = this.rxActiveBattlerImitation.action;
      active.action.kind = prev.kind;
      active.action.basic = prev.basic;
      active.action.skillId = prev.skillId;
      active.action.targetIndex = prev.targetIndex;
      if (active.action.kind === 2) {
        if (active.isActor()) {
          active.action.itemId = prev.itemId;
        } else {
          active.action.kind = 0;
          active.action.basic = 0;
        }
      }
    }
    this.rxActiveBattlerImitation = active;

    // [100] 魔法反射: clear reflection flags
    active.rxRefrect = false;
    active.rxMagicUse = false;

    // [095] 連係スキル
    this.cooperationSkillJudged = false;
    if (KGC_COOPERATION_CONFIG.EXECUTE_ORIGIN_SKILL) {
      this.executeActionBase();
      this.judgeCooperationSkill(active);
    } else {
      this.judgeCooperationSkill(active);
      if (!(this.cooperationSkillJudged && this.cooperationSkillExec)) {
        this.executeActionBase();
      }
    }

    if (this.cooperationSkillExec) {
      if (this.cooperationSkillJudged) {
        this.executeCooperationSkill();
      } else {
        this.finishCooperationSkill();
      }
    }
  }

  private executeActionBase(): void {
    const active = this.activeBattler;
    if (!active) return;

    switch (active.action.kind) {
      case 0:
        switch (active.action.basic) {
          case 0: this.executeActionAttack(); break;
          case 1: this.executeActionGuard(); break;
          case 2: this.executeActionEscape(); break;
          case 3: this.executeActionWait(); break;
        }
        break;
      case 1:
        this.executeActionSkill();
        break;
      case 2:
        this.executeActionItem();
        break;
    }
  }

  private recordAnimTargets(targets: readonly Game_Battler[]): void {
    for (const t of targets) {
      if (t instanceof Game_Enemy) {
        this.lastStepAnimTargets.push({ isActor: false, index: t.index });
      } else if (t instanceof Game_Actor) {
        this.lastStepAnimTargets.push({ isActor: true, index: t.index ?? 0 });
      }
    }
  }

  private executeActionAttack(): void {
    const active = this.activeBattler;
    if (!active) return;
    const fmt = this.counterExecuting
      ? this.rt.vocab.get('CounterAttack')
      : this.rt.vocab.get('DoAttack');
    this.logs.push({
      kind: this.counterExecuting ? 'counter' : 'action',
      text: sprintf(fmt, active.name),
      battlerName: active.name,
    });
    const targets = active.action.makeTargets();
    this.recordAnimTargets(targets);
    for (const target of targets) {
      target.attackEffect(active);
      this.displayActionEffects(target, null);
    }
    if (this.counterExecuting) {
      this.counterExecuting = false;
    }
  }

  private executeActionGuard(): void {
    const active = this.activeBattler;
    if (!active) return;
    this.logs.push({
      kind: 'action',
      text: sprintf(this.rt.vocab.get('DoGuard'), active.name),
      battlerName: active.name,
    });
  }

  private executeActionEscape(): void {
    const active = this.activeBattler;
    if (!active) return;
    this.logs.push({
      kind: 'action',
      text: sprintf(this.rt.vocab.get('DoEscape'), active.name),
      battlerName: active.name,
    });
    if (active instanceof Game_Enemy) {
      active.escape();
    }
  }

  private executeActionWait(): void {
    const active = this.activeBattler;
    if (!active) return;
    this.logs.push({
      kind: 'action',
      text: sprintf(this.rt.vocab.get('DoWait'), active.name),
      battlerName: active.name,
    });
  }

  private executeActionSkill(): void {
    const active = this.activeBattler;
    if (!active) return;
    const skill = active.action.skill;
    if (!skill) return;

    this.pushStepContextKey(`DB:Skills:${skill.id}`);
    for (const elId of skill.element_set ?? []) {
      this.pushStepContextKey(`SYS:element:${elId}`);
    }

    // [106] KGC_Steal
    if (getBaseItemMeta(skill).isSteal) {
      this.executeActionSteal(active, skill);
      return;
    }

    const msg1 = this.tField(`DB:Skills:${skill.id}:message1`, skill.message1);
    const msg2 = this.tField(`DB:Skills:${skill.id}:message2`, skill.message2);
    this.logs.push({
      kind: 'action',
      text: active.name + msg1,
      battlerName: active.name,
    });
    if (msg2.length > 0) {
      this.logs.push({ kind: 'action', text: msg2, battlerName: active.name });
    }
    const targets = active.action.makeTargets();
    this.recordAnimTargets(targets);
    active.mp = active.mp - active.calcMpCost(skill);
    this.rt.temp.commonEventId = skill.common_event_id;
    for (const target of targets) {
      target.skillEffect(active, skill);
      this.displayActionEffects(target, skill);
    }
  }

  private executeActionSteal(active: Game_Battler, skill: RPGSkill): void {
    const msg1 = this.tField(`DB:Skills:${skill.id}:message1`, skill.message1);
    const msg2 = this.tField(`DB:Skills:${skill.id}:message2`, skill.message2);
    this.logs.push({
      kind: 'action',
      text: active.name + msg1,
      battlerName: active.name,
    });
    if (msg2.length > 0) {
      this.logs.push({ kind: 'action', text: msg2, battlerName: active.name });
    }
    const targets = active.action.makeTargets();
    this.recordAnimTargets(targets);
    active.mp = active.mp - active.calcMpCost(skill);
    this.rt.temp.commonEventId = skill.common_event_id;
    for (const target of targets) {
      target.skillEffect(active, skill);
      this.displayStealEffects(target, skill);
    }
  }

  private executeActionItem(): void {
    const active = this.activeBattler;
    if (!active) return;
    const item = active.action.item;
    if (!item) return;

    this.pushStepContextKey(`DB:Items:${item.id}`);
    const itemName = this.tField(`DB:Items:${item.id}:name`, item.name);
    this.logs.push({
      kind: 'action',
      text: sprintf(this.rt.vocab.get('UseItem'), active.name, itemName),
      battlerName: active.name,
    });
    const targets = active.action.makeTargets();
    this.recordAnimTargets(targets);
    this.rt.party.consumeItem(item);
    this.rt.temp.commonEventId = item.common_event_id;
    for (const target of targets) {
      target.itemEffect(active, item);
      this.displayActionEffects(target, item);
    }
  }

  // -------------------------------------------------------------------------
  // Display effects (`086` + `[098]` + `[100]` + `[105]` + `[106]`)
  // -------------------------------------------------------------------------

  private displayActionEffects(
    target: Game_Battler,
    obj: RPGUsableItem | null = null,
  ): void {
    const active = this.activeBattler;
    if (!active) return;

    // [100] Magic Reflection
    if (active.rxRefrect) {
      const reflectedTarget = active;
      if (!reflectedTarget.skipped) {
        const beforeCount = this.logs.length;
        this.logs.push({
          kind: 'reflect',
          text: this.rt.vocab.get('MagicReflect'),
          targetName: reflectedTarget.name,
        });
        this.displayCritical(reflectedTarget, obj);
        this.displayDamage(reflectedTarget, obj);
        this.displayStateChanges(reflectedTarget, obj);
        if (beforeCount + 1 === this.logs.length && !reflectedTarget.isStatesActive()) {
          this.displayFailure(reflectedTarget);
        }
      }
      // [105] counter still checks original target unless skipped
      if (!target.skipped) {
        this.executeCounterAction(target);
      }
      return;
    }

    if (!target.skipped) {
      const beforeCount = this.logs.length;
      this.displayCritical(target, obj);
      this.displayDamage(target, obj);
      this.displayStateChanges(target, obj);
      if (beforeCount === this.logs.length && !target.isStatesActive()) {
        this.displayFailure(target);
      }
      // [105] KGC_Counter
      this.executeCounterAction(target);
    }
  }

  private displayStealEffects(target: Game_Battler, obj: RPGUsableItem): void {
    if (target.skipped) return;
    const beforeCount = this.logs.length;
    if (target.hpDamage !== 0 || target.mpDamage !== 0) {
      this.displayCritical(target, obj);
      this.displayDamage(target, obj);
    }
    this.displayStoleObject(target);
    this.displayStateChanges(target, obj);
    if (beforeCount === this.logs.length && !target.isStatesActive()) {
      this.displayFailure(target);
    }
  }

  private displayStoleObject(target: Game_Battler): void {
    if (target.missed || target.evaded) {
      this.logs.push({
        kind: 'steal',
        text: this.rt.vocab.get('StealFailure'),
        targetName: target.name,
      });
      return;
    }
    const sobj = target.stolenObject;
    if (sobj === null) {
      this.logs.push({
        kind: 'steal',
        text: this.rt.vocab.get('StealFailure'),
        targetName: target.name,
      });
      return;
    }
    if (sobj === 'no_item') {
      this.logs.push({
        kind: 'steal',
        text: sprintf(this.rt.vocab.get('StealNoItem'), target.name),
        targetName: target.name,
      });
      return;
    }

    if (sobj.kind === STEAL_KIND.GOLD) {
      this.rt.party.gainGold(sobj.gold);
      this.logs.push({
        kind: 'steal',
        text: sprintf(
          this.rt.vocab.get('StealGold'),
          target.name,
          sobj.gold,
          this.rt.vocab.gold,
        ),
        targetName: target.name,
      });
    } else {
      const item =
        sobj.kind === STEAL_KIND.ITEM
          ? this.rt.db.items[sobj.itemId]
          : sobj.kind === STEAL_KIND.WEAPON
            ? this.rt.db.weapons[sobj.weaponId]
            : this.rt.db.armors[sobj.armorId];
      if (item) {
        this.rt.party.gainItem(item, 1);
        const keyPrefix =
          sobj.kind === STEAL_KIND.ITEM
            ? `DB:Items:${item.id}`
            : sobj.kind === STEAL_KIND.WEAPON
              ? `DB:Weapons:${item.id}`
              : `DB:Armors:${item.id}`;
        this.pushStepContextKey(keyPrefix);
        const locName = this.tField(`${keyPrefix}:name`, item.name);
        this.logs.push({
          kind: 'steal',
          text: sprintf(this.rt.vocab.get('StealItem'), target.name, locName),
          targetName: target.name,
        });
      }
    }
    target.stolenObject = null;
  }

  private displayCritical(target: Game_Battler, _obj: RPGUsableItem | null): void {
    if (target.critical) {
      const text = target.isActor()
        ? this.rt.vocab.get('CriticalToActor')
        : this.rt.vocab.get('CriticalToEnemy');
      this.logs.push({ kind: 'critical', text, targetName: target.name });
    }
  }

  /** `086` + `[098]` temporary stat change application */
  private displayDamage(target: Game_Battler, obj: RPGUsableItem | null): void {
    if (target.missed) {
      this.displayMiss(target, obj);
    } else if (target.evaded) {
      this.displayEvasion(target, obj);
    } else {
      this.displayHpDamage(target, obj);
      this.displayMpDamage(target, obj);
    }

    // [098] 一時的に能力値が上下するスキル
    const sysStr = obj ? getBaseItemMeta(obj).rxSysStr : '';
    target.rxChgParams[0] = rxGetNumericOfSystemWord(sysStr, '攻撃力変化');
    target.rxChgParams[1] = rxGetNumericOfSystemWord(sysStr, '防御力変化');
    target.rxChgParams[2] = rxGetNumericOfSystemWord(sysStr, '敏捷性変化');
    target.rxChgParams[3] = rxGetNumericOfSystemWord(sysStr, '精神力変化');

    let rxCheck = 0;
    if (target.isStatesActive()) rxCheck += 1;
    if (target.mpDamage !== 0) rxCheck += 1;
    if (target.hpDamage !== 0) rxCheck += 1;
    if (!(target.missed && target.evaded)) rxCheck += 1;

    const vocabs = [
      this.rt.vocab.atk,
      this.rt.vocab.def,
      this.rt.vocab.agi,
      this.rt.vocab.spi,
    ];
    if (rxCheck > 0) {
      for (let i = 0; i <= 3; i++) {
        const pts = target.rxChgParams[i]!;
        if (pts !== 0) {
          this.rxDisplayParamChange(target, vocabs[i]!, pts, i);
        }
      }
    }
  }

  private rxDisplayParamChange(
    target: Game_Battler,
    paramName: string,
    pts: number,
    chgParam: number,
  ): void {
    const fmt =
      pts > 0
        ? this.rt.vocab.get('GainP')
        : target.isActor()
          ? this.rt.vocab.get('ActorLossP')
          : this.rt.vocab.get('EnemyLossP');
    const absPts = pts < 0 ? -pts : pts;
    this.logs.push({
      kind: 'param_change',
      text: sprintf(fmt, target.name, paramName, absPts),
      targetName: target.name,
    });
    switch (chgParam) {
      case 0: target.rxChgAtk = target.rxChgAtk + pts; break;
      case 1: target.rxChgDef = target.rxChgDef + pts; break;
      case 2: target.rxChgAgi = target.rxChgAgi + pts; break;
      case 3: target.rxChgSpi = target.rxChgSpi + pts; break;
    }
  }

  private displayMiss(target: Game_Battler, obj: RPGUsableItem | null): void {
    let fmt: string;
    if (obj === null || obj.physical_attack) {
      fmt = target.isActor()
        ? this.rt.vocab.get('ActorNoHit')
        : this.rt.vocab.get('EnemyNoHit');
    } else {
      fmt = this.rt.vocab.get('ActionFailure');
    }
    this.logs.push({ kind: 'miss', text: sprintf(fmt, target.name), targetName: target.name });
  }

  private displayEvasion(target: Game_Battler, _obj: RPGUsableItem | null): void {
    const fmt = target.isActor()
      ? this.rt.vocab.get('ActorEvasion')
      : this.rt.vocab.get('EnemyEvasion');
    this.logs.push({ kind: 'evade', text: sprintf(fmt, target.name), targetName: target.name });
  }

  private displayHpDamage(target: Game_Battler, obj: RPGUsableItem | null): void {
    if (target.hpDamage === 0 && obj !== null && !obj.physical_attack) return;
    let text: string;
    if (target.absorbed) {
      const fmt = target.isActor()
        ? this.rt.vocab.get('ActorDrain')
        : this.rt.vocab.get('EnemyDrain');
      text = sprintf(fmt, target.name, this.rt.vocab.hp, target.hpDamage);
    } else if (target.hpDamage > 0) {
      const fmt = target.isActor()
        ? this.rt.vocab.get('ActorDamage')
        : this.rt.vocab.get('EnemyDamage');
      text = sprintf(fmt, target.name, target.hpDamage);
    } else if (target.hpDamage < 0) {
      const fmt = target.isActor()
        ? this.rt.vocab.get('ActorRecovery')
        : this.rt.vocab.get('EnemyRecovery');
      text = sprintf(fmt, target.name, this.rt.vocab.hp, -target.hpDamage);
    } else {
      const fmt = target.isActor()
        ? this.rt.vocab.get('ActorNoDamage')
        : this.rt.vocab.get('EnemyNoDamage');
      text = sprintf(fmt, target.name);
    }
    this.logs.push({ kind: 'damage', text, targetName: target.name });
  }

  private displayMpDamage(target: Game_Battler, _obj: RPGUsableItem | null): void {
    if (target.isDead() || target.mpDamage === 0) return;
    let text: string;
    if (target.absorbed) {
      const fmt = target.isActor()
        ? this.rt.vocab.get('ActorDrain')
        : this.rt.vocab.get('EnemyDrain');
      text = sprintf(fmt, target.name, this.rt.vocab.mp, target.mpDamage);
    } else if (target.mpDamage > 0) {
      const fmt = target.isActor()
        ? this.rt.vocab.get('ActorLoss')
        : this.rt.vocab.get('EnemyLoss');
      text = sprintf(fmt, target.name, this.rt.vocab.mp, target.mpDamage);
    } else {
      const fmt = target.isActor()
        ? this.rt.vocab.get('ActorRecovery')
        : this.rt.vocab.get('EnemyRecovery');
      text = sprintf(fmt, target.name, this.rt.vocab.mp, -target.mpDamage);
    }
    this.logs.push({ kind: 'damage', text, targetName: target.name });
  }

  private displayStateChanges(target: Game_Battler, _obj: RPGUsableItem | null = null): void {
    if (target.missed || target.evaded || !target.isStatesActive()) return;
    for (const st of target.addedStates()) {
      this.pushStepContextKey(`DB:States:${st.id}`);
      const msg = target.isActor()
        ? this.tField(`DB:States:${st.id}:message1`, st.message1)
        : this.tField(`DB:States:${st.id}:message2`, st.message2);
      if (st.id === 1 && !this.deferCollapseVisuals) target.performCollapse();
      if (msg.length > 0 || st.id === 1) {
        this.logs.push({
          kind: 'state',
          text: msg.length > 0 ? target.name + msg : '',
          targetName: target.name,
          stateId: st.id,
        });
      }
    }
    for (const st of target.removedStates()) {
      const msg4 = this.tField(`DB:States:${st.id}:message4`, st.message4);
      if (msg4.length > 0) {
        this.logs.push({ kind: 'state', text: target.name + msg4, targetName: target.name });
      }
    }
    for (const st of target.remainedStates()) {
      this.pushStepContextKey(`DB:States:${st.id}`);
      const msg3 = this.tField(`DB:States:${st.id}:message3`, st.message3);
      if (msg3.length > 0) {
        this.logs.push({ kind: 'state', text: target.name + msg3, targetName: target.name });
      }
    }
  }

  private displayFailure(target: Game_Battler): void {
    this.logs.push({
      kind: 'failure',
      text: sprintf(this.rt.vocab.get('ActionFailure'), target.name),
      targetName: target.name,
    });
  }

  // -------------------------------------------------------------------------
  // [095] KGC_CooperationSkill
  // -------------------------------------------------------------------------

  private initCooperateBattlerList(): void {
    for (const actor of this.rt.party.members()) {
      if (actor.action.isSkill()) {
        this.cooperateActors.push(new Game_CooperationSkillUser(actor));
      }
    }
    for (const enemy of this.rt.troop.members()) {
      if (enemy.action.isSkill()) {
        this.cooperateEnemies.push(new Game_CooperationSkillUser(enemy));
      }
    }
  }

  private judgeCooperationSkill(battler: Game_Battler): boolean {
    if (this.cooperationSkillJudged || this.cooperationSkillExec) return false;
    this.cooperationSkillJudged = true;

    const isActor = battler instanceof Game_Actor;
    const isEnemy = battler instanceof Game_Enemy;
    const oppUnit = isActor ? this.rt.troop : this.rt.party;

    if (battler.action.kind === 1) {
      if (!oppUnit.isAllDead()) {
        return this.judgeCooperationSkillSecond(battler);
      }
    } else {
      if (isActor) this.removeCooperateBattler('actor', battler);
      else if (isEnemy) this.removeCooperateBattler('enemy', battler);
    }
    return false;
  }

  private removeCooperateBattler(type: 'actor' | 'enemy', battler: Game_Battler): void {
    const list = type === 'actor' ? this.cooperateActors : this.cooperateEnemies;
    const idx = battler.index;
    const filtered = list.filter((u) => u.index !== idx);
    if (type === 'actor') this.cooperateActors = filtered;
    else this.cooperateEnemies = filtered;
  }

  private judgeCooperationSkillSecond(battler: Game_Battler): boolean {
    this.currentCooperateUser = new Game_CooperationSkillUser(battler);
    const isActor = battler instanceof Game_Actor;
    const isEnemy = battler instanceof Game_Enemy;

    if (isActor) {
      this.removeCooperateBattler('actor', battler);
      if (!this.cooperateActors.some((u) => u.equals(this.currentCooperateUser!))) {
        this.cooperateActors.push(this.currentCooperateUser);
      }
    } else if (isEnemy) {
      this.removeCooperateBattler('enemy', battler);
      if (!this.cooperateEnemies.some((u) => u.equals(this.currentCooperateUser!))) {
        this.cooperateEnemies.push(this.currentCooperateUser);
      }
    }

    for (const cs of this.rt.cooperationSkills) {
      if (isActor) {
        this.judgeCooperationSkillThird('actor', cs);
      } else if (isEnemy) {
        this.judgeCooperationSkillThird('enemy', cs);
      }
      if (this.cooperationSkillExec) break;
    }
    return this.cooperationSkillExec;
  }

  private judgeCooperationSkillThird(
    type: 'actor' | 'enemy',
    csData: CooperationSkillData,
  ): void {
    if (type === 'enemy' && !KGC_COOPERATION_CONFIG.PERMIT_ENEMY) return;
    this.cooperationSkillExec = false;

    const cooperateBattlers =
      type === 'actor' ? this.cooperateActors : this.cooperateEnemies;
    const members: Game_Battler[] =
      type === 'actor' ? this.rt.party.members() : this.rt.troop.members();

    this.execBattlers = this.createCooperationExecBattlers(csData, cooperateBattlers);
    if (this.execBattlers.length === 0) return;

    if (!this.sameTargetInclude()) return;

    this.rt.temp.judgingCooperationSkill = true;
    this.prepareCooperationExec(type, csData, cooperateBattlers, members);
    this.rt.temp.judgingCooperationSkill = false;
  }

  private createCooperationExecBattlers(
    csData: CooperationSkillData,
    cooperateBattlers: Game_CooperationSkillUser[],
  ): Game_CooperationSkillUser[] {
    const current = this.currentCooperateUser;
    if (!current) return [];

    let battlers: Game_CooperationSkillUser[] = [];
    for (const ns of csData.needSkills) {
      battlers = [];
      if (!ns.includes(current.skillId)) continue;

      let remaining = [...ns];
      for (const skillId of ns) {
        const user = cooperateBattlers.find(
          (cb) => cb.skillId === skillId && !battlers.some((b) => b.equals(cb)),
        );
        if (!user) {
          battlers = [];
          remaining = [0];
          break;
        }
        battlers.push(user);
        remaining = remaining.filter((id) => id !== skillId);
      }
      if (remaining.length === 0) break;
    }
    return battlers;
  }

  private sameTargetInclude(): boolean {
    if (!KGC_COOPERATION_CONFIG.SAME_TARGET_ONLY) return true;
    let dup = Array.from({ length: 100 }, (_, i) => i);
    for (const eb of this.execBattlers) {
      dup = dup.filter((idx) => eb.targetBattlers.includes(idx));
    }
    return dup.length > 0;
  }

  private prepareCooperationExec(
    type: 'actor' | 'enemy',
    csData: CooperationSkillData,
    cooperateBattlers: Game_CooperationSkillUser[],
    members: Game_Battler[],
  ): void {
    const skill = this.rt.db.skills[csData.skillId];
    if (!skill) return;

    for (const eb of this.execBattlers) {
      const battler = members[eb.index];
      if (!battler || !battler.isExist() || !battler.skillCanUse(skill)) {
        return;
      }
    }

    this.cooperationSkillExec = true;
    this.cooperationSkillId = csData.skillId;
    this.cooperationSkillUser = type;

    const kept: Game_CooperationSkillUser[] = [];
    for (const cb of cooperateBattlers) {
      if (this.execBattlers.some((eb) => eb.equals(cb))) {
        const member = members[cb.index];
        if (member) {
          this.actionBattlers = this.actionBattlers.filter((b) => b !== member);
        }
      } else {
        kept.push(cb);
      }
    }
    if (type === 'actor') this.cooperateActors = kept;
    else this.cooperateEnemies = kept;
  }

  private executeCooperationSkill(): void {
    this.actionBattlers.unshift(this.createCooperationSkillBattler());
  }

  private createCooperationSkillBattler(): Game_CooperationBattler {
    const battler = new Game_CooperationBattler(this.rt);
    battler.battlerType = this.cooperationSkillUser;
    battler.action.setSkill(this.cooperationSkillId);

    const members: Game_Battler[] =
      this.cooperationSkillUser === 'actor'
        ? this.rt.party.members()
        : this.rt.troop.members();
    let target = Array.from({ length: 100 }, (_, i) => i);
    for (const eb of this.execBattlers) {
      const m = members[eb.index];
      if (m) battler.execBattlers.push(m);
      target = target.filter((idx) => eb.targetBattlers.includes(idx));
    }
    if (target.length === 0 && this.currentCooperateUser) {
      target = [...this.currentCooperateUser.targetBattlers];
    }
    if (target.length > 0) {
      battler.action.targetIndex = target[this.rt.rng.rand(target.length)]!;
    }
    return battler;
  }

  private finishCooperationSkill(): void {
    this.cooperationSkillExec = false;
    this.cooperationSkillId = 0;
    this.execBattlers = [];
  }

  // -------------------------------------------------------------------------
  // [105] KGC_Counter
  // -------------------------------------------------------------------------

  private unsetCounterAction(): void {
    if (!this.counterExec || !this.activeBattler || !this.formerAction) return;
    const act = this.activeBattler.action;
    act.forcing = this.formerAction.forcing;
    act.kind = this.formerAction.kind;
    act.basic = this.formerAction.basic;
    act.skillId = this.formerAction.skillId;
    act.itemId = this.formerAction.itemId;
    act.targetIndex = this.formerAction.targetIndex;
    this.formerAction = null;
    this.counterExec = false;
  }

  private setCounterAction(): void {
    this.activeBattler = null;
    this.formerAction = null;
    this.counterExec = false;
    this.counterAdded = false;
    const counter = this.counterInfos.shift();
    if (!counter) return;

    this.activeBattler = counter.battler;
    this.formerAction = this.activeBattler.action.clone();
    this.counterExec = true;

    const act = this.activeBattler.action;
    act.kind = counter.action.kind;
    act.basic = counter.action.basic;
    act.skillId = counter.action.skillId;
    act.itemId = counter.action.itemId;

    let targetIndex = counter.targetIndex;
    if (act.forFriend()) {
      targetIndex = this.activeBattler.index ?? 0;
    }
    act.targetIndex = targetIndex;

    if (!act.isValid()) {
      this.unsetCounterAction();
      this.activeBattler = null;
    } else {
      act.forcing = true;
      this.counterExecuting = true;
    }
  }

  private executeCounterAction(target: Game_Battler): void {
    if (this.counterExec) return;
    if (!target.isMovable()) return;
    if (!this.activeBattler) return;

    for (const counter of target.counterActions()) {
      if (KGC_COUNTER.RESTRICT_COUNTER && this.counterAdded) break;
      if (counter.condition.ignoreTarget) break;
      this.judgeCounterAction(this.activeBattler, target, counter);
    }
  }

  private executeIgnoreTargetCounterAction(): void {
    const active = this.activeBattler;
    if (!active) return;
    let unit: Game_Battler[];
    if (active instanceof Game_Actor) {
      unit = this.rt.troop.members();
    } else if (active instanceof Game_Enemy) {
      unit = this.rt.party.members();
    } else {
      return;
    }
    for (const battler of unit) {
      for (const counter of battler.counterActions()) {
        if (KGC_COUNTER.RESTRICT_COUNTER && this.counterAdded) break;
        if (!counter.condition.ignoreTarget) break;
        this.judgeCounterAction(active, battler, counter);
      }
    }
  }

  private judgeCounterAction(
    attacker: Game_Battler,
    target: Game_Battler,
    counter: CounterActionData,
  ): void {
    if (
      this.isCounterValid(attacker, target, counter) &&
      counter.executeProb > this.rt.rng.rand(100)
    ) {
      this.counterInfos.push({
        battler: target,
        action: counter,
        targetIndex: attacker.index ?? 0,
      });
      this.counterAdded = true;
    }
  }

  private isCounterValid(
    attacker: Game_Battler,
    defender: Game_Battler,
    counter: CounterActionData,
  ): boolean {
    if (attacker.isActor() === defender.isActor()) return false;
    const cond = counter.condition;
    const obj: RPGUsableItem | null = attacker.action.isSkill()
      ? attacker.action.skill
      : attacker.action.isItem()
        ? attacker.action.item
        : null;

    // Kind check
    if (cond.kind !== KGC_COUNTER.KIND_ALL) {
      if (cond.kind !== attacker.action.kind) return false;
      if (cond.kind === KGC_COUNTER.KIND_BASIC) {
        if (cond.basic !== attacker.action.basic) return false;
      } else if (cond.kind === KGC_COUNTER.KIND_SKILL) {
        if (cond.skillIds.length > 0 && !cond.skillIds.includes(attacker.action.skillId)) {
          return false;
        }
      } else if (cond.kind === KGC_COUNTER.KIND_ITEM) {
        if (cond.itemIds.length > 0 && !cond.itemIds.includes(attacker.action.itemId)) {
          return false;
        }
      } else {
        return false;
      }
    }

    // Attack type check
    if (cond.type !== KGC_COUNTER.TYPE_ALL) {
      if (obj === null) {
        if (cond.type !== KGC_COUNTER.TYPE_PHYSICAL) return false;
      } else {
        const objType = obj.physical_attack
          ? KGC_COUNTER.TYPE_PHYSICAL
          : KGC_COUNTER.TYPE_MAGICAL;
        if (cond.type !== objType) return false;
      }
    }

    // Element check
    if (cond.elementSet.length > 0) {
      const elements = attacker.action.isAttack()
        ? attacker.elementSet()
        : obj
          ? obj.element_set
          : [];
      if (!cond.elementSet.some((e) => elements.includes(e))) return false;
    }

    // atk_f check
    if (cond.atkF !== 0) {
      const n = attacker.action.isAttack() ? 100 : obj ? obj.atk_f : 0;
      if (cond.atkF > n) return false;
    }

    // spi_f check
    if (cond.spiF !== 0) {
      const n = attacker.action.isAttack() ? 0 : obj ? obj.spi_f : 0;
      if (cond.spiF > n) return false;
    }

    return true;
  }

  /** Helper to compute escape ratio (`086_Scene_Battle.rb#make_escape_ratio`) */
  public makeEscapeRatio(): number {
    return (
      150 -
      rdiv(100 * this.rt.troop.averageAgi(), this.rt.party.averageAgi())
    );
  }
}

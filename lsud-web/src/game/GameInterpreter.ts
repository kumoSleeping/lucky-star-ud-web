import { clamp, rdiv } from '../math/ruby18';
import {
  Color,
  Tone,
  type RPGAudioFile,
  type RPGEventCommand,
  type RPGMoveRoute,
} from '../rvdata/types';
import type { Game_Actor } from './GameActor';
import type { Game_Enemy } from './GameEnemy';
import type { Game_Character } from './GameMap';
import type { Game_Screen } from './GameScreen';
import type { RuntimeContext } from './RuntimeContext';

export interface InterpreterSnapshot {
  depth: number;
  main: boolean;
  mapId: number;
  originalEventId: number;
  eventId: number;
  list: RPGEventCommand[] | null;
  index: number;
  messageWaiting: boolean;
  movingCharacterId: number | null;
  waitCount: number;
  branch: Record<number, unknown>;
  source: InterpreterSource | null;
  childInterpreter: InterpreterSnapshot | null;
}

export type InterpreterSource =
  | { kind: 'map'; mapId: number; eventId: number; pageIndex: number }
  | { kind: 'common'; commonEventId: number }
  | { kind: 'troop'; troopId: number; pageIndex: number };

function pad3(n: number): string {
  return String(n).padStart(3, '0');
}

function pad4(n: number): string {
  return String(n).padStart(4, '0');
}

export function formatCommandContextId(
  source: InterpreterSource | null,
  cmdIdx: number,
): string | null {
  if (!source) return null;
  if (source.kind === 'map') {
    return `Map${pad3(source.mapId)}:E${pad3(source.eventId)}:P${source.pageIndex}:C${pad4(cmdIdx)}`;
  }
  if (source.kind === 'common') {
    return `CE${pad3(source.commonEventId)}:C${pad4(cmdIdx)}`;
  }
  return `TR${pad3(source.troopId)}:P${source.pageIndex}:C${pad4(cmdIdx)}`;
}

/**
 * Exact port of `.work-scripts/029_Game_Interpreter.rb` covering all RGSS2
 * event commands + deterministic L10n/Annotation command ID tracking matching
 * `l10n/ANNOTATION_SYSTEM.md` §2.
 */
export class Game_Interpreter {
  private depth: number;
  private main: boolean;
  private mapId = 0;
  private originalEventId = 0;
  private eventId = 0;
  private list: RPGEventCommand[] | null = null;
  private index = 0;
  private messageWaiting = false;
  private movingCharacter: Game_Character | null = null;
  private waitCount = 0;
  private childInterpreter: Game_Interpreter | null = null;
  private branch: Record<number, unknown> = {};
  private indent = 0;
  private params: unknown[] = [];
  private source: InterpreterSource | null = null;

  constructor(
    private readonly rt: RuntimeContext,
    depth = 0,
    main = false,
  ) {
    this.depth = depth;
    this.main = main;
    if (this.depth > 100) {
      throw new Error('Common event call has exceeded maximum limit.');
    }
    this.clear();
  }

  public clear(): void {
    this.mapId = 0;
    this.originalEventId = 0;
    this.eventId = 0;
    this.list = null;
    this.index = 0;
    this.messageWaiting = false;
    this.movingCharacter = null;
    this.waitCount = 0;
    this.childInterpreter = null;
    this.branch = {};
    this.source = null;
  }

  public setup(
    list: RPGEventCommand[],
    eventId = 0,
    source: InterpreterSource | null = null,
  ): void {
    this.clear();
    this.mapId = this.rt.map.mapId;
    this.originalEventId = eventId;
    this.eventId = eventId;
    this.list = list;
    this.index = 0;
    this.source = source;
    this.cancelMenuCall();
  }

  private cancelMenuCall(): void {
    if (this.main && this.rt.temp.nextScene === 'menu') {
      this.rt.temp.nextScene = null;
    }
  }

  public isRunning(): boolean {
    return this.list !== null;
  }

  public toJSON(): InterpreterSnapshot {
    let movingCharacterId: number | null = null;
    if (this.movingCharacter === this.rt.player) {
      movingCharacterId = -1;
    } else if (this.movingCharacter && this.movingCharacter.id > 0) {
      movingCharacterId = this.movingCharacter.id;
    }
    return {
      depth: this.depth,
      main: this.main,
      mapId: this.mapId,
      originalEventId: this.originalEventId,
      eventId: this.eventId,
      list: this.list ? this.list.map((c) => ({ ...c, parameters: [...c.parameters] })) : null,
      index: this.index,
      messageWaiting: this.messageWaiting,
      movingCharacterId,
      waitCount: this.waitCount,
      branch: { ...this.branch },
      source: this.source ? { ...this.source } : null,
      childInterpreter: this.childInterpreter ? this.childInterpreter.toJSON() : null,
    };
  }

  public loadJSON(s: InterpreterSnapshot | null | undefined): void {
    if (!s) {
      this.clear();
      return;
    }
    this.depth = s.depth;
    this.main = s.main;
    this.mapId = s.mapId;
    this.originalEventId = s.originalEventId;
    this.eventId = s.eventId;
    this.list = s.list ? s.list.map((c) => ({ ...c, parameters: [...c.parameters] })) : null;
    this.index = s.index;
    this.messageWaiting = s.messageWaiting && this.rt.message.busy;
    if (s.movingCharacterId === -1) {
      this.movingCharacter = this.rt.player;
    } else if (typeof s.movingCharacterId === 'number' && s.movingCharacterId > 0) {
      this.movingCharacter = this.rt.map.events[s.movingCharacterId] ?? null;
    } else {
      this.movingCharacter = null;
    }
    this.waitCount = s.waitCount;
    this.branch = { ...(s.branch ?? {}) };
    this.source = s.source ? { ...s.source } : null;
    if (s.childInterpreter) {
      this.childInterpreter = new Game_Interpreter(this.rt, s.childInterpreter.depth, s.childInterpreter.main);
      this.childInterpreter.loadJSON(s.childInterpreter);
    } else {
      this.childInterpreter = null;
    }
  }

  public setupStartingEvent(): void {
    if (this.rt.map.needRefresh) {
      this.rt.map.refresh();
    }
    if (this.rt.temp.commonEventId > 0) {
      const ceId = this.rt.temp.commonEventId;
      const ce = this.rt.db.commonEvents[ceId];
      this.rt.temp.commonEventId = 0;
      if (ce) {
        this.setup(ce.list, 0, { kind: 'common', commonEventId: ceId });
      }
      return;
    }
    for (const ev of Object.values(this.rt.map.events)) {
      if (ev.starting && ev.page) {
        ev.clearStarting();
        ev.lock();
        this.setup(ev.page.list, ev.id, {
          kind: 'map',
          mapId: ev.mapId,
          eventId: ev.id,
          pageIndex: ev.pageIndex,
        });
        return;
      }
    }
    for (let i = 1; i < this.rt.db.commonEvents.length; i++) {
      const ce = this.rt.db.commonEvents[i];
      if (ce && ce.trigger === 1 && this.rt.switches.get(ce.switch_id)) {
        this.setup(ce.list, 0, { kind: 'common', commonEventId: i });
        return;
      }
    }
  }

  public update(): void {
    let loopCount = 0;
    while (true) {
      loopCount++;
      if (loopCount > 10000) break;

      if (this.rt.map.mapId !== this.mapId) {
        this.eventId = 0;
      }
      if (this.childInterpreter !== null) {
        this.childInterpreter.update();
        if (this.childInterpreter.isRunning()) return;
        this.childInterpreter = null;
      }
      if (this.messageWaiting) return;
      if (this.movingCharacter !== null) {
        if (this.movingCharacter.moveRouteForcing) return;
        this.movingCharacter = null;
      }
      if (this.waitCount > 0) {
        this.waitCount -= 1;
        return;
      }
      if (this.rt.troop.forcingBattler !== null) return;
      if (this.rt.temp.nextScene !== null) return;

      if (this.list === null) {
        if (this.main) this.setupStartingEvent();
        if (this.list === null) return;
      }
      if (!this.executeCommand()) {
        return;
      }
      this.index += 1;
    }
  }

  private operateValue(
    operation: number,
    operandType: number,
    operand: number,
  ): number {
    const value = operandType === 0 ? operand : this.rt.variables.get(operand);
    return operation === 0 ? value : -value;
  }

  private iterateActorId(param: number, fn: (actor: Game_Actor) => void): void {
    if (param === 0) {
      for (const actor of this.rt.party.members()) fn(actor);
    } else {
      const actor = this.rt.actors.get(param);
      if (actor) fn(actor);
    }
  }

  private iterateEnemyIndex(param: number, fn: (enemy: Game_Enemy) => void): void {
    if (param < 0) {
      for (const enemy of this.rt.troop.members()) fn(enemy);
    } else {
      const enemy = this.rt.troop.members()[param];
      if (enemy) fn(enemy);
    }
  }

  private iterateBattler(
    param1: number,
    param2: number,
    fn: (battler: Game_Actor | Game_Enemy) => void,
  ): void {
    if (!this.rt.temp.inBattle) return;
    if (param1 === 0) {
      this.iterateEnemyIndex(param2, fn);
    } else {
      if (param2 === -1) {
        for (const actor of this.rt.party.members()) fn(actor);
      } else {
        const actor = this.rt.party.members()[param2];
        if (actor) fn(actor);
      }
    }
  }

  private getScreen(): Game_Screen {
    return this.rt.temp.inBattle ? this.rt.troop.screen : this.rt.map.screen;
  }

  private getCharacter(param: number): Game_Character | null {
    if (param < 0) return this.rt.player;
    const evId = param > 0 ? param : this.eventId;
    return this.rt.map.events[evId] ?? null;
  }

  private executeCommand(): boolean {
    if (!this.list) return true;
    if (this.index >= this.list.length - 1) {
      this.commandEnd();
      return true;
    }
    const cmd = this.list[this.index]!;
    this.params = cmd.parameters;
    this.indent = cmd.indent;

    switch (cmd.code) {
      case 101: return this.command101();
      case 102: return this.command102();
      case 402: return this.command402();
      case 403: return this.command403();
      case 103: return this.command103();
      case 108: return true; // Comment
      case 111: return this.command111();
      case 411: return this.command411();
      case 112: return true; // Loop
      case 413: return this.command413();
      case 113: return this.command113();
      case 115: return this.command115();
      case 117: return this.command117();
      case 118: return true; // Label
      case 119: return this.command119();
      case 121: return this.command121();
      case 122: return this.command122();
      case 123: return this.command123();
      case 124: return this.command124();
      case 125: return this.command125();
      case 126: return this.command126();
      case 127: return this.command127();
      case 128: return this.command128();
      case 129: return this.command129();
      case 132: return this.command132();
      case 133: return this.command133();
      case 134: return this.command134();
      case 135: return this.command135();
      case 136: return this.command136();
      case 201: return this.command201();
      case 202: return this.command202();
      case 203: return this.command203();
      case 204: return this.command204();
      case 205: return this.command205();
      case 206: return this.command206();
      case 211: return this.command211();
      case 212: return this.command212();
      case 213: return this.command213();
      case 214: return this.command214();
      case 221: return this.command221();
      case 222: return this.command222();
      case 223: return this.command223();
      case 224: return this.command224();
      case 225: return this.command225();
      case 230: return this.command230();
      case 231: return this.command231();
      case 232: return this.command232();
      case 233: return this.command233();
      case 234: return this.command234();
      case 235: return this.command235();
      case 236: return this.command236();
      case 241: return this.command241();
      case 242: return this.command242();
      case 245: return this.command245();
      case 246: return this.command246();
      case 249: return this.command249();
      case 250: return this.command250();
      case 251: return this.command251();
      case 301: return this.command301();
      case 601: return this.command601();
      case 602: return this.command602();
      case 603: return this.command603();
      case 302: return this.command302();
      case 303: return this.command303();
      case 311: return this.command311();
      case 312: return this.command312();
      case 313: return this.command313();
      case 314: return this.command314();
      case 315: return this.command315();
      case 316: return this.command316();
      case 317: return this.command317();
      case 318: return this.command318();
      case 319: return this.command319();
      case 320: return this.command320();
      case 321: return this.command321();
      case 322: return this.command322();
      case 331: return this.command331();
      case 332: return this.command332();
      case 333: return this.command333();
      case 334: return this.command334();
      case 335: return this.command335();
      case 336: return this.command336();
      case 337: return this.command337();
      case 339: return this.command339();
      case 340: return this.command340();
      case 351: return this.command351();
      case 352: return this.command352();
      case 353: return this.command353();
      case 354: return this.command354();
      case 355: return this.command355();
      default: return true;
    }
  }

  private commandEnd(): void {
    this.list = null;
    if (this.main && this.eventId > 0) {
      this.rt.map.events[this.eventId]?.unlock();
    }
  }

  private commandSkip(): boolean {
    if (!this.list) return true;
    while (this.list[this.index + 1] && this.list[this.index + 1]!.indent > this.indent) {
      this.index += 1;
    }
    return true;
  }

  private setMessageWaiting(): void {
    this.messageWaiting = true;
    this.rt.message.mainProc = () => {
      this.messageWaiting = false;
    };
  }

  // 101: Show Text
  private command101(): boolean {
    if (!this.rt.message.busy && this.list) {
      const startCmdIdx = this.index;
      const contextId = formatCommandContextId(this.source, startCmdIdx);
      this.rt.message.faceName = String(this.params[0] ?? '');
      this.rt.message.faceIndex = Number(this.params[1] ?? 0);
      this.rt.message.background = Number(this.params[2] ?? 0);
      this.rt.message.position = Number(this.params[3] ?? 2);
      this.rt.message.activeContextId = contextId;

      const jaLines: string[] = [];
      this.index += 1;
      while (this.list[this.index]?.code === 401) {
        jaLines.push(String(this.list[this.index]!.parameters[0] ?? ''));
        this.index += 1;
      }

      this.rt.message.rawJaLines = [...jaLines];
      const lines =
        contextId && this.rt.i18n
          ? this.rt.i18n.translateLines(contextId, jaLines)
          : jaLines;
      for (const line of lines) {
        this.rt.message.texts.push(line);
      }

      const activeKeys: string[] = [];
      if (contextId) activeKeys.push(contextId);
      for (const pic of this.getScreen().pictures) {
        if (pic?.name) activeKeys.push(`GRAPHIC:Pictures/${pic.name}`);
      }

      const nextCmd = this.list[this.index];
      if (nextCmd?.code === 102) {
        const choiceId = formatCommandContextId(this.source, this.index);
        this.setupChoices(nextCmd.parameters, choiceId);
        if (choiceId) activeKeys.push(choiceId);
      } else if (nextCmd?.code === 103) {
        this.setupNumInput(nextCmd.parameters);
      }

      if (activeKeys.length > 0 && this.rt.i18n) {
        this.rt.i18n.notifyActiveContext(activeKeys, this.rt.map.mapId);
      }
      this.setMessageWaiting();
    }
    return false;
  }

  // 102: Show Choices
  private command102(): boolean {
    if (!this.rt.message.busy) {
      const choiceId = formatCommandContextId(this.source, this.index);
      this.setupChoices(this.params, choiceId);
      const activeKeys: string[] = [];
      if (choiceId) activeKeys.push(choiceId);
      for (const pic of this.getScreen().pictures) {
        if (pic?.name) activeKeys.push(`GRAPHIC:Pictures/${pic.name}`);
      }
      if (activeKeys.length > 0 && this.rt.i18n) {
        this.rt.i18n.notifyActiveContext(activeKeys, this.rt.map.mapId);
      }
      this.setMessageWaiting();
    }
    return false;
  }

  private setupChoices(params: unknown[], choiceContextId: string | null): void {
    const rawChoices = (params[0] as string[]) ?? [];
    if (this.rt.message.texts.length <= 4 - rawChoices.length) {
      this.rt.message.choiceStart = this.rt.message.texts.length;
      this.rt.message.choiceMax = rawChoices.length;
      this.rt.message.activeChoiceContextId = choiceContextId;
      this.rt.message.rawJaChoices = [...rawChoices];
      const localizedChoices =
        choiceContextId && this.rt.i18n
          ? this.rt.i18n.translateLines(choiceContextId, rawChoices)
          : rawChoices;
      for (const s of localizedChoices) {
        this.rt.message.texts.push(s);
      }
      this.rt.message.choiceCancelType = Number(params[1] ?? 0);
      const curIndent = this.indent;
      this.rt.message.choiceProc = (n: number) => {
        this.branch[curIndent] = n;
      };
      this.index += 1;
    }
  }

  // 402: When [**]
  private command402(): boolean {
    if (this.branch[this.indent] === this.params[0]) {
      delete this.branch[this.indent];
      return true;
    }
    return this.commandSkip();
  }

  // 403: When Cancel
  private command403(): boolean {
    if (this.branch[this.indent] === 4) {
      delete this.branch[this.indent];
      return true;
    }
    return this.commandSkip();
  }

  // 103: Input Number
  private command103(): boolean {
    if (!this.rt.message.busy) {
      this.setupNumInput(this.params);
      this.setMessageWaiting();
    }
    return false;
  }

  private setupNumInput(params: unknown[]): void {
    if (this.rt.message.texts.length < 4) {
      this.rt.message.numInputVariableId = Number(params[0] ?? 0);
      this.rt.message.numInputDigitsMax = Number(params[1] ?? 1);
      this.index += 1;
    }
  }

  // 111: Conditional Branch
  private command111(): boolean {
    let result = false;
    switch (Number(this.params[0])) {
      case 0: // Switch
        result = this.rt.switches.get(Number(this.params[1])) === (Number(this.params[2]) === 0);
        break;
      case 1: { // Variable
        const val1 = this.rt.variables.get(Number(this.params[1]));
        const val2 =
          Number(this.params[2]) === 0
            ? Number(this.params[3])
            : this.rt.variables.get(Number(this.params[3]));
        switch (Number(this.params[4])) {
          case 0: result = val1 === val2; break;
          case 1: result = val1 >= val2; break;
          case 2: result = val1 <= val2; break;
          case 3: result = val1 > val2; break;
          case 4: result = val1 < val2; break;
          case 5: result = val1 !== val2; break;
        }
        break;
      }
      case 2: // Self Switch
        if (this.originalEventId > 0) {
          result =
            this.rt.selfSwitches.get(
              this.mapId,
              this.originalEventId,
              String(this.params[1]),
            ) === (Number(this.params[2]) === 0);
        }
        break;
      case 3: // Timer
        if (this.rt.system.timerWorking) {
          const sec = rdiv(this.rt.system.timer, this.rt.frameRate);
          result =
            Number(this.params[2]) === 0
              ? sec >= Number(this.params[1])
              : sec <= Number(this.params[1]);
        }
        break;
      case 4: { // Actor
        const actor = this.rt.actors.get(Number(this.params[1]));
        if (actor) {
          switch (Number(this.params[2])) {
            case 0: result = this.rt.party.members().includes(actor); break;
            case 1: result = actor.name === String(this.params[3]); break;
            case 2: result = actor.isSkillLearn(this.rt.db.skills[Number(this.params[3])]); break;
            case 3: result = actor.weapons().includes(this.rt.db.weapons[Number(this.params[3])] ?? null); break;
            case 4: result = actor.armors().includes(this.rt.db.armors[Number(this.params[3])] ?? null); break;
            case 5: result = actor.hasState(Number(this.params[3])); break;
          }
        }
        break;
      }
      case 5: { // Enemy
        const enemy = this.rt.troop.members()[Number(this.params[1])];
        if (enemy) {
          if (Number(this.params[2]) === 0) result = enemy.isExist();
          else result = enemy.hasState(Number(this.params[3]));
        }
        break;
      }
      case 6: { // Character direction
        const ch = this.getCharacter(Number(this.params[1]));
        if (ch) result = ch.direction === Number(this.params[2]);
        break;
      }
      case 7: // Gold
        result =
          Number(this.params[2]) === 0
            ? this.rt.party.gold >= Number(this.params[1])
            : this.rt.party.gold <= Number(this.params[1]);
        break;
      case 8: // Item
        result = this.rt.party.hasItem(this.rt.db.items[Number(this.params[1])]);
        break;
      case 9: // Weapon
        result = this.rt.party.hasItem(
          this.rt.db.weapons[Number(this.params[1])],
          Boolean(this.params[2]),
        );
        break;
      case 10: // Armor
        result = this.rt.party.hasItem(
          this.rt.db.armors[Number(this.params[1])],
          Boolean(this.params[2]),
        );
        break;
      case 11: // Button (029_Game_Interpreter.rb:634)
        result = Boolean(this.rt.isButtonPressed?.(Number(this.params[1])));
        break;
      case 12: // Script
        result = false;
        break;
      case 13: // Vehicle
        result = this.rt.player.vehicleType === Number(this.params[1]);
        break;
    }
    this.branch[this.indent] = result;
    if (result) {
      delete this.branch[this.indent];
      return true;
    }
    return this.commandSkip();
  }

  // 411: Else
  private command411(): boolean {
    if (this.branch[this.indent] === false) {
      delete this.branch[this.indent];
      return true;
    }
    return this.commandSkip();
  }

  // 413: Repeat Above
  private command413(): boolean {
    if (!this.list) return true;
    while (this.index > 0) {
      this.index -= 1;
      if (this.list[this.index]!.indent === this.indent) break;
    }
    return true;
  }

  // 113: Break Loop
  private command113(): boolean {
    if (!this.list) return true;
    while (this.index < this.list.length - 1) {
      this.index += 1;
      const cmd = this.list[this.index]!;
      if (cmd.code === 413 && cmd.indent < this.indent) break;
    }
    return true;
  }

  // 115: Exit Event Processing
  private command115(): boolean {
    this.commandEnd();
    return true;
  }

  // 117: Common Event
  private command117(): boolean {
    const ceId = Number(this.params[0]);
    const ce = this.rt.db.commonEvents[ceId];
    if (ce) {
      this.childInterpreter = new Game_Interpreter(this.rt, this.depth + 1);
      this.childInterpreter.setup(ce.list, this.eventId, {
        kind: 'common',
        commonEventId: ceId,
      });
    }
    return true;
  }

  // 119: Jump to Label
  private command119(): boolean {
    if (!this.list) return true;
    const labelName = String(this.params[0]);
    for (let i = 0; i < this.list.length; i++) {
      const cmd = this.list[i]!;
      if (cmd.code === 118 && String(cmd.parameters[0]) === labelName) {
        this.index = i;
        return true;
      }
    }
    return true;
  }

  // 121: Control Switches
  private command121(): boolean {
    const from = Number(this.params[0]);
    const to = Number(this.params[1]);
    const val = Number(this.params[2]) === 0;
    for (let i = from; i <= to; i++) {
      this.rt.switches.set(i, val);
    }
    this.rt.map.needRefresh = true;
    return true;
  }

  // 122: Control Variables (exact rdiv/rmod & clamp -99999999..99999999)
  private command122(): boolean {
    let value = 0;
    const p3 = Number(this.params[3]);
    const p4 = Number(this.params[4]);
    const p5 = Number(this.params[5]);

    switch (p3) {
      case 0: value = p4; break;
      case 1: value = this.rt.variables.get(p4); break;
      case 2: value = p4 + this.rt.rng.rand(p5 - p4 + 1); break;
      case 3: value = this.rt.party.itemNumber(this.rt.db.items[p4]); break;
      case 4: {
        const actor = this.rt.actors.get(p4);
        if (actor) {
          switch (p5) {
            case 0: value = actor.level; break;
            case 1: value = actor.exp; break;
            case 2: value = actor.hp; break;
            case 3: value = actor.mp; break;
            case 4: value = actor.maxhp; break;
            case 5: value = actor.maxmp; break;
            case 6: value = actor.atk; break;
            case 7: value = actor.def; break;
            case 8: value = actor.spi; break;
            case 9: value = actor.agi; break;
          }
        }
        break;
      }
      case 5: {
        const enemy = this.rt.troop.members()[p4];
        if (enemy) {
          switch (p5) {
            case 0: value = enemy.hp; break;
            case 1: value = enemy.mp; break;
            case 2: value = enemy.maxhp; break;
            case 3: value = enemy.maxmp; break;
            case 4: value = enemy.atk; break;
            case 5: value = enemy.def; break;
            case 6: value = enemy.spi; break;
            case 7: value = enemy.agi; break;
          }
        }
        break;
      }
      case 6: {
        const ch = this.getCharacter(p4);
        if (ch) {
          switch (p5) {
            case 0: value = ch.x; break;
            case 1: value = ch.y; break;
            case 2: value = ch.direction; break;
            case 3: value = ch.screenX(); break;
            case 4: value = ch.screenY(); break;
          }
        }
        break;
      }
      case 7: {
        switch (p4) {
          case 0: value = this.rt.map.mapId; break;
          case 1: value = this.rt.party.members().length; break;
          case 2: value = this.rt.party.gold; break;
          case 3: value = this.rt.party.steps; break;
          case 4: value = rdiv(this.rt.frameCount, this.rt.frameRate); break;
          case 5: value = rdiv(this.rt.system.timer, this.rt.frameRate); break;
          case 6: value = this.rt.system.saveCount; break;
        }
        break;
      }
    }

    const from = Number(this.params[0]);
    const to = Number(this.params[1]);
    const op = Number(this.params[2]);
    for (let i = from; i <= to; i++) {
      this.rt.variables.operate(i, op, value);
    }
    this.rt.map.needRefresh = true;
    return true;
  }

  // 123: Control Self Switch
  private command123(): boolean {
    if (this.originalEventId > 0) {
      this.rt.selfSwitches.set(
        this.mapId,
        this.originalEventId,
        String(this.params[0]),
        Number(this.params[1]) === 0,
      );
    }
    this.rt.map.needRefresh = true;
    return true;
  }

  // 124: Control Timer
  private command124(): boolean {
    if (Number(this.params[0]) === 0) {
      this.rt.system.timer = Number(this.params[1]) * this.rt.frameRate;
      this.rt.system.timerWorking = true;
    } else {
      this.rt.system.timerWorking = false;
    }
    return true;
  }

  // 125: Change Gold
  private command125(): boolean {
    const val = this.operateValue(
      Number(this.params[0]),
      Number(this.params[1]),
      Number(this.params[2]),
    );
    this.rt.party.gainGold(val);
    return true;
  }

  // 126: Change Items
  private command126(): boolean {
    const itemId = Number(this.params[0]);
    const val = this.operateValue(
      Number(this.params[1]),
      Number(this.params[2]),
      Number(this.params[3]),
    );
    this.rt.party.gainItem(this.rt.db.items[itemId], val);
    if (val > 0) this.rt.i18n?.recordEncountered?.([`DB:Items:${itemId}`], this.rt.map.mapId);
    this.rt.map.needRefresh = true;
    return true;
  }

  // 127: Change Weapons
  private command127(): boolean {
    const weaponId = Number(this.params[0]);
    const val = this.operateValue(
      Number(this.params[1]),
      Number(this.params[2]),
      Number(this.params[3]),
    );
    this.rt.party.gainItem(
      this.rt.db.weapons[weaponId],
      val,
      Boolean(this.params[4]),
    );
    if (val > 0) this.rt.i18n?.recordEncountered?.([`DB:Weapons:${weaponId}`], this.rt.map.mapId);
    return true;
  }

  // 128: Change Armors
  private command128(): boolean {
    const armorId = Number(this.params[0]);
    const val = this.operateValue(
      Number(this.params[1]),
      Number(this.params[2]),
      Number(this.params[3]),
    );
    this.rt.party.gainItem(
      this.rt.db.armors[armorId],
      val,
      Boolean(this.params[4]),
    );
    if (val > 0) this.rt.i18n?.recordEncountered?.([`DB:Armors:${armorId}`], this.rt.map.mapId);
    return true;
  }

  // 129: Change Party Member
  private command129(): boolean {
    const actorId = Number(this.params[0]);
    const actor = this.rt.actors.get(actorId);
    if (actor) {
      if (Number(this.params[1]) === 0) {
        if (Number(this.params[2]) === 1) actor.setup(actorId);
        this.rt.party.addActor(actorId);
      } else {
        this.rt.party.removeActor(actorId);
      }
    }
    this.rt.map.needRefresh = true;
    return true;
  }

  // 132: Change Battle BGM
  private command132(): boolean {
    this.rt.system.battleBgm = this.params[0] as RPGAudioFile;
    return true;
  }

  // 133: Change Battle End ME
  private command133(): boolean {
    this.rt.system.battleEndMe = this.params[0] as RPGAudioFile;
    return true;
  }

  // 134: Change Save Access
  private command134(): boolean {
    this.rt.system.saveDisabled = Number(this.params[0]) === 0;
    return true;
  }

  // 135: Change Menu Access
  private command135(): boolean {
    this.rt.system.menuDisabled = Number(this.params[0]) === 0;
    return true;
  }

  // 136: Change Encounter
  private command136(): boolean {
    this.rt.system.encounterDisabled = Number(this.params[0]) === 0;
    return true;
  }

  // 201: Transfer Player
  private command201(): boolean {
    if (this.rt.temp.inBattle) return true;
    if (this.rt.player.isTransfer() || this.rt.message.visible) return false;
    let mapId: number, x: number, y: number;
    if (Number(this.params[0]) === 0) {
      mapId = Number(this.params[1]);
      x = Number(this.params[2]);
      y = Number(this.params[3]);
    } else {
      mapId = this.rt.variables.get(Number(this.params[1]));
      x = this.rt.variables.get(Number(this.params[2]));
      y = this.rt.variables.get(Number(this.params[3]));
    }
    this.rt.player.reserveTransfer(mapId, x, y, Number(this.params[4]));
    this.index += 1;
    return false;
  }

  // 202: Set Vehicle Location
  private command202(): boolean {
    let mapId: number, x: number, y: number;
    if (Number(this.params[1]) === 0) {
      mapId = Number(this.params[2]);
      x = Number(this.params[3]);
      y = Number(this.params[4]);
    } else {
      mapId = this.rt.variables.get(Number(this.params[2]));
      x = this.rt.variables.get(Number(this.params[3]));
      y = this.rt.variables.get(Number(this.params[4]));
    }
    this.rt.map.vehicles[Number(this.params[0])]?.setLocation(mapId, x, y);
    return true;
  }

  // 203: Set Event Location
  private command203(): boolean {
    const ch = this.getCharacter(Number(this.params[0]));
    if (!ch) return true;
    const mode = Number(this.params[1]);
    if (mode === 0) {
      ch.moveto(Number(this.params[2]), Number(this.params[3]));
    } else if (mode === 1) {
      ch.moveto(
        this.rt.variables.get(Number(this.params[2])),
        this.rt.variables.get(Number(this.params[3])),
      );
    } else {
      const ch2 = this.getCharacter(Number(this.params[2]));
      if (ch2) {
        const oldX = ch.x;
        const oldY = ch.y;
        ch.moveto(ch2.x, ch2.y);
        ch2.moveto(oldX, oldY);
      }
    }
    const dir = Number(this.params[4] ?? 0);
    if (dir > 0) ch.setDirection(dir);
    return true;
  }

  // 204: Scroll Map
  private command204(): boolean {
    if (this.rt.temp.inBattle) return true;
    if (this.rt.map.isScrolling()) return false;
    this.rt.map.startScroll(
      Number(this.params[0]),
      Number(this.params[1]),
      Number(this.params[2]),
    );
    return true;
  }

  // 205: Set Move Route
  private command205(): boolean {
    if (this.rt.map.needRefresh) this.rt.map.refresh();
    const ch = this.getCharacter(Number(this.params[0]));
    const route = this.params[1] as RPGMoveRoute;
    if (ch && route) {
      ch.forceMoveRoute(route);
      if (route.wait) this.movingCharacter = ch;
    }
    return true;
  }

  // 206: Get on/off Vehicle
  private command206(): boolean {
    this.rt.player.getOnOffVehicle();
    return true;
  }

  // 211: Change Transparency
  private command211(): boolean {
    this.rt.player.transparent = Number(this.params[0]) === 0;
    return true;
  }

  // 212: Show Animation
  private command212(): boolean {
    const ch = this.getCharacter(Number(this.params[0]));
    if (ch) ch.animationId = Number(this.params[1]);
    return true;
  }

  // 213: Show Balloon Icon
  private command213(): boolean {
    const ch = this.getCharacter(Number(this.params[0]));
    if (ch) ch.balloonId = Number(this.params[1]);
    return true;
  }

  // 214: Erase Event
  private command214(): boolean {
    if (this.eventId > 0) {
      this.rt.map.events[this.eventId]?.erase();
    }
    this.index += 1;
    return false;
  }

  // 221: Fadeout Screen
  private command221(): boolean {
    if (this.rt.message.visible) return false;
    this.getScreen().startFadeout(30);
    this.waitCount = 30;
    return true;
  }

  // 222: Fadein Screen
  private command222(): boolean {
    if (this.rt.message.visible) return false;
    this.getScreen().startFadein(30);
    this.waitCount = 30;
    return true;
  }

  // 223: Tint Screen
  private command223(): boolean {
    const tone = this.params[0] as Tone;
    const duration = Number(this.params[1]);
    this.getScreen().startToneChange(tone, duration);
    if (this.params[2]) this.waitCount = duration;
    return true;
  }

  // 224: Flash Screen
  private command224(): boolean {
    const color = this.params[0] as Color;
    const duration = Number(this.params[1]);
    this.getScreen().startFlash(color, duration);
    if (this.params[2]) this.waitCount = duration;
    return true;
  }

  // 225: Shake Screen
  private command225(): boolean {
    const duration = Number(this.params[2]);
    this.getScreen().startShake(Number(this.params[0]), Number(this.params[1]), duration);
    if (this.params[3]) this.waitCount = duration;
    return true;
  }

  // 230: Wait
  private command230(): boolean {
    this.waitCount = Number(this.params[0]);
    return true;
  }

  // 231: Show Picture
  private command231(): boolean {
    let x: number, y: number;
    if (Number(this.params[3]) === 0) {
      x = Number(this.params[4]);
      y = Number(this.params[5]);
    } else {
      x = this.rt.variables.get(Number(this.params[4]));
      y = this.rt.variables.get(Number(this.params[5]));
    }
    const picName = String(this.params[1]);
    this.getScreen().pictures[Number(this.params[0])]?.show(
      picName,
      Number(this.params[2]),
      x,
      y,
      Number(this.params[6]),
      Number(this.params[7]),
      Number(this.params[8]),
      Number(this.params[9]),
    );
    if (picName) {
      this.rt.i18n?.recordEncountered?.([`GRAPHIC:Pictures/${picName}`], this.rt.map.mapId);
    }
    return true;
  }

  // 232: Move Picture
  private command232(): boolean {
    let x: number, y: number;
    if (Number(this.params[3]) === 0) {
      x = Number(this.params[4]);
      y = Number(this.params[5]);
    } else {
      x = this.rt.variables.get(Number(this.params[4]));
      y = this.rt.variables.get(Number(this.params[5]));
    }
    const duration = Number(this.params[10]);
    this.getScreen().pictures[Number(this.params[0])]?.move(
      Number(this.params[2]),
      x,
      y,
      Number(this.params[6]),
      Number(this.params[7]),
      Number(this.params[8]),
      Number(this.params[9]),
      duration,
    );
    if (this.params[11]) this.waitCount = duration;
    return true;
  }

  // 233: Rotate Picture
  private command233(): boolean {
    this.getScreen().pictures[Number(this.params[0])]?.rotate(Number(this.params[1]));
    return true;
  }

  // 234: Tint Picture
  private command234(): boolean {
    const duration = Number(this.params[2]);
    this.getScreen().pictures[Number(this.params[0])]?.startToneChange(
      this.params[1] as Tone,
      duration,
    );
    if (this.params[3]) this.waitCount = duration;
    return true;
  }

  // 235: Erase Picture
  private command235(): boolean {
    this.getScreen().pictures[Number(this.params[0])]?.erase();
    return true;
  }

  // 236: Set Weather Effects
  private command236(): boolean {
    if (this.rt.temp.inBattle) return true;
    const duration = Number(this.params[2]);
    this.getScreen().weather(Number(this.params[0]), Number(this.params[1]), duration);
    if (this.params[3]) this.waitCount = duration;
    return true;
  }

  // 241..251: Audio
  private command241(): boolean { this.rt.audio?.playBgm?.(this.params[0] as RPGAudioFile); return true; }
  private command242(): boolean { this.rt.audio?.fadeBgm?.(Number(this.params[0]) * 1000); return true; }
  private command245(): boolean { this.rt.audio?.playBgs?.(this.params[0] as RPGAudioFile); return true; }
  private command246(): boolean { this.rt.audio?.fadeBgs?.(Number(this.params[0]) * 1000); return true; }
  private command249(): boolean { this.rt.audio?.playMe?.(this.params[0] as RPGAudioFile); return true; }
  private command250(): boolean { this.rt.audio?.playSe?.(this.params[0] as RPGAudioFile); return true; }
  private command251(): boolean { this.rt.audio?.stopSe?.(); return true; }

  // 301: Battle Processing
  private command301(): boolean {
    if (this.rt.temp.inBattle) return true;
    const troopId =
      Number(this.params[0]) === 0
        ? Number(this.params[1])
        : this.rt.variables.get(Number(this.params[1]));
    if (this.rt.db.troops[troopId]) {
      this.rt.troop.setup(troopId);
      this.rt.troop.canEscape = Boolean(this.params[2]);
      this.rt.troop.canLose = Boolean(this.params[3]);
      const curIndent = this.indent;
      this.rt.temp.battleProc = (n: number) => {
        this.branch[curIndent] = n;
      };
      this.rt.temp.nextScene = 'battle';
    }
    this.index += 1;
    return false;
  }

  private command601(): boolean {
    if (this.branch[this.indent] === 0) {
      delete this.branch[this.indent];
      return true;
    }
    return this.commandSkip();
  }

  private command602(): boolean {
    if (this.branch[this.indent] === 1) {
      delete this.branch[this.indent];
      return true;
    }
    return this.commandSkip();
  }

  private command603(): boolean {
    if (this.branch[this.indent] === 2) {
      delete this.branch[this.indent];
      return true;
    }
    return this.commandSkip();
  }

  // 302: Shop Processing
  private command302(): boolean {
    if (this.rt.temp.inBattle) return true;
    const goods: unknown[][] = [this.params];
    if (this.list) {
      while (this.list[this.index + 1]?.code === 605) {
        this.index += 1;
        goods.push(this.list[this.index]!.parameters);
      }
    }
    this.rt.temp.shopGoods = goods;
    this.rt.temp.shopPurchaseOnly = Boolean(this.params[2]);
    this.rt.temp.nextScene = 'shop';
    this.index += 1;
    return false;
  }

  // 303: Name Input Processing
  private command303(): boolean {
    if (this.rt.temp.inBattle) return true;
    if (this.rt.db.actors[Number(this.params[0])]) {
      this.rt.temp.nameActorId = Number(this.params[0]);
      this.rt.temp.nameMaxChar = Number(this.params[1]);
      this.rt.temp.nextScene = 'name';
    }
    this.index += 1;
    return false;
  }

  // 311..322: Actor Commands
  private command311(): boolean {
    const val = this.operateValue(Number(this.params[1]), Number(this.params[2]), Number(this.params[3]));
    this.iterateActorId(Number(this.params[0]), (actor) => {
      if (actor.hp > 0) {
        if (!this.params[4] && actor.hp + val <= 0) actor.hp = 1;
        else actor.hp = actor.hp + val;
        actor.performCollapse();
      }
    });
    if (this.rt.party.isAllDead()) this.rt.temp.nextScene = 'gameover';
    return true;
  }

  private command312(): boolean {
    const val = this.operateValue(Number(this.params[1]), Number(this.params[2]), Number(this.params[3]));
    this.iterateActorId(Number(this.params[0]), (actor) => {
      actor.mp = actor.mp + val;
    });
    return true;
  }

  private command313(): boolean {
    const stateId = Number(this.params[2]);
    this.iterateActorId(Number(this.params[0]), (actor) => {
      if (Number(this.params[1]) === 0) {
        actor.addState(stateId);
        actor.performCollapse();
        this.rt.i18n?.recordEncountered?.([`DB:States:${stateId}`], this.rt.map.mapId);
      } else {
        actor.removeState(stateId);
      }
    });
    return true;
  }

  private command314(): boolean {
    this.iterateActorId(Number(this.params[0]), (actor) => actor.recoverAll());
    return true;
  }

  private command315(): boolean {
    const val = this.operateValue(Number(this.params[1]), Number(this.params[2]), Number(this.params[3]));
    this.iterateActorId(Number(this.params[0]), (actor) => actor.changeExp(actor.exp + val, Boolean(this.params[4])));
    return true;
  }

  private command316(): boolean {
    const val = this.operateValue(Number(this.params[1]), Number(this.params[2]), Number(this.params[3]));
    this.iterateActorId(Number(this.params[0]), (actor) => actor.changeLevel(actor.level + val, Boolean(this.params[4])));
    return true;
  }

  private command317(): boolean {
    const val = this.operateValue(Number(this.params[2]), Number(this.params[3]), Number(this.params[4]));
    const actor = this.rt.actors.get(Number(this.params[0]));
    if (actor) {
      switch (Number(this.params[1])) {
        case 0: actor.maxhp = actor.maxhp + val; break;
        case 1: actor.maxmp = actor.maxmp + val; break;
        case 2: actor.atk = actor.atk + val; break;
        case 3: actor.def = actor.def + val; break;
        case 4: actor.spi = actor.spi + val; break;
        case 5: actor.agi = actor.agi + val; break;
      }
    }
    return true;
  }

  private command318(): boolean {
    const actor = this.rt.actors.get(Number(this.params[0]));
    const skillId = Number(this.params[2]);
    if (actor) {
      if (Number(this.params[1]) === 0) {
        actor.learnSkill(skillId);
        this.rt.i18n?.recordEncountered?.([`DB:Skills:${skillId}`], this.rt.map.mapId);
      } else {
        actor.forgetSkill(skillId);
      }
    }
    return true;
  }

  private command319(): boolean {
    const actor = this.rt.actors.get(Number(this.params[0]));
    if (actor) actor.changeEquipById(Number(this.params[1]), Number(this.params[2]));
    return true;
  }

  private command320(): boolean {
    const actor = this.rt.actors.get(Number(this.params[0]));
    if (actor) actor.name = String(this.params[1]);
    return true;
  }

  private command321(): boolean {
    const actor = this.rt.actors.get(Number(this.params[0]));
    if (actor && this.rt.db.classes[Number(this.params[1])]) {
      actor.classId = Number(this.params[1]);
    }
    return true;
  }

  private command322(): boolean {
    const actor = this.rt.actors.get(Number(this.params[0]));
    if (actor) {
      actor.setGraphic(
        String(this.params[1]),
        Number(this.params[2]),
        String(this.params[3]),
        Number(this.params[4]),
      );
      this.rt.player.refresh();
    }
    return true;
  }

  // 331..340: Battle Enemy & Force Action Commands
  private command331(): boolean {
    const val = this.operateValue(Number(this.params[1]), Number(this.params[2]), Number(this.params[3]));
    this.iterateEnemyIndex(Number(this.params[0]), (enemy) => {
      if (enemy.hp > 0) {
        if (!this.params[4] && enemy.hp + val <= 0) enemy.hp = 1;
        else enemy.hp = enemy.hp + val;
        enemy.performCollapse();
      }
    });
    return true;
  }

  private command332(): boolean {
    const val = this.operateValue(Number(this.params[1]), Number(this.params[2]), Number(this.params[3]));
    this.iterateEnemyIndex(Number(this.params[0]), (enemy) => {
      enemy.mp = enemy.mp + val;
    });
    return true;
  }

  private command333(): boolean {
    this.iterateEnemyIndex(Number(this.params[0]), (enemy) => {
      if (Number(this.params[2]) === 1) enemy.immortal = false;
      if (Number(this.params[1]) === 0) {
        enemy.addState(Number(this.params[2]));
        enemy.performCollapse();
      } else {
        enemy.removeState(Number(this.params[2]));
      }
    });
    return true;
  }

  private command334(): boolean {
    this.iterateEnemyIndex(Number(this.params[0]), (enemy) => enemy.recoverAll());
    return true;
  }

  private command335(): boolean {
    const enemy = this.rt.troop.members()[Number(this.params[0])];
    if (enemy) {
      enemy.hidden = false;
      this.rt.troop.makeUniqueNames();
    }
    return true;
  }

  private command336(): boolean {
    const enemy = this.rt.troop.members()[Number(this.params[0])];
    if (enemy) {
      enemy.transform(Number(this.params[1]));
      this.rt.troop.makeUniqueNames();
    }
    return true;
  }

  private command337(): boolean {
    this.iterateEnemyIndex(Number(this.params[0]), (enemy) => {
      if (enemy.isExist()) enemy.animationId = Number(this.params[1]);
    });
    return true;
  }

  private command339(): boolean {
    this.iterateBattler(Number(this.params[0]), Number(this.params[1]), (battler) => {
      if (!battler.isExist()) return;
      battler.action.kind = Number(this.params[2]);
      if (battler.action.kind === 0) {
        battler.action.basic = Number(this.params[3]);
      } else {
        battler.action.skillId = Number(this.params[3]);
      }
      const targetIdx = Number(this.params[4]);
      if (targetIdx === -2) battler.action.decideLastTarget();
      else if (targetIdx === -1) battler.action.decideRandomTarget();
      else battler.action.targetIndex = targetIdx;
      battler.action.forcing = true;
      this.rt.troop.forcingBattler = battler;
    });
    this.index += 1;
    return false;
  }

  private command340(): boolean {
    this.rt.temp.nextScene = 'map';
    this.index += 1;
    return false;
  }

  // 351..355: Scene & Script Commands
  private command351(): boolean {
    if (this.rt.temp.inBattle) return true;
    this.rt.temp.nextScene = 'menu';
    this.rt.temp.menuBeep = false;
    this.index += 1;
    return false;
  }

  private command352(): boolean {
    if (this.rt.temp.inBattle) return true;
    this.rt.temp.nextScene = 'save';
    this.index += 1;
    return false;
  }

  private command353(): boolean {
    this.rt.temp.nextScene = 'gameover';
    return false;
  }

  private command354(): boolean {
    this.rt.temp.nextScene = 'title';
    return false;
  }

  private command355(): boolean {
    let script = String(this.params[0] ?? '') + '\n';
    if (this.list) {
      while (this.list[this.index + 1]?.code === 655) {
        this.index += 1;
        script += String(this.list[this.index]!.parameters[0] ?? '') + '\n';
      }
    }
    // Support KGC_AdjustBattleWait `set_battle_wait(n)` if called via script
    const m = /set_battle_wait\s*\(\s*(\d+)\s*\)/.exec(script);
    if (m) {
      this.rt.system.battleWait = clamp(Number(m[1]), 0, 1000);
    }
    return true;
  }
}

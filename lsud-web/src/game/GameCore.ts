import { clamp, rdiv, rmod } from '../math/ruby18';
import { KGC_INITIAL_BATTLE_WAIT } from '../plugins/noteParser';
import type { GameDatabase, RPGAudioFile } from '../rvdata/types';

/**
 * `007_Game_Temp.rb` + `[095] KGC_CooperationSkill` extension.
 */
export class Game_Temp {
  public nextScene: string | null = null;
  public mapBgm: RPGAudioFile | null = null;
  public mapBgs: RPGAudioFile | null = null;
  public commonEventId = 0;
  public inBattle = false;
  public battleProc: ((result: number) => void) | null = null;
  public shopGoods: unknown[][] | null = null;
  public shopPurchaseOnly = false;
  public nameActorId = 0;
  public nameMaxChar = 0;
  public menuBeep = false;
  public lastFileIndex = 0;
  public debugTopRow = 0;
  public debugIndex = 0;
  /** `[095] 連係スキル`: flag set while judging cooperation skill usability */
  public judgingCooperationSkill = false;
}

/**
 * `008_Game_System.rb` + `[103] KGC_AdjustBattleWait`.
 */
export class Game_System {
  public timer = 0;
  public timerWorking = false;
  public saveDisabled = false;
  public menuDisabled = false;
  public encounterDisabled = false;
  public saveCount = 0;
  public versionId = 0;
  private _battleBgm: RPGAudioFile | null = null;
  private _battleEndMe: RPGAudioFile | null = null;
  private _battleWait: number | null = null;

  constructor(
    private readonly db: GameDatabase,
    private readonly temp: Game_Temp,
  ) {}

  get battleBgm(): RPGAudioFile {
    return this._battleBgm ?? this.db.system.battle_bgm;
  }

  set battleBgm(bgm: RPGAudioFile | null) {
    this._battleBgm = bgm;
  }

  get battleEndMe(): RPGAudioFile {
    return this._battleEndMe ?? this.db.system.battle_end_me;
  }

  set battleEndMe(me: RPGAudioFile | null) {
    this._battleEndMe = me;
  }

  /** `[103] KGC_AdjustBattleWait` */
  get battleWait(): number {
    return this._battleWait !== null ? this._battleWait : KGC_INITIAL_BATTLE_WAIT;
  }

  set battleWait(wait: number) {
    this._battleWait = Math.max(Math.trunc(wait), 0);
  }

  public getRawBattleBgm(): RPGAudioFile | null {
    return this._battleBgm;
  }

  public getRawBattleEndMe(): RPGAudioFile | null {
    return this._battleEndMe;
  }

  public getRawBattleWait(): number | null {
    return this._battleWait;
  }

  public setRawBattleWait(wait: number | null): void {
    this._battleWait = wait;
  }

  public update(): void {
    if (this.timerWorking && this.timer > 0) {
      this.timer -= 1;
      if (this.timer === 0 && this.temp.inBattle) {
        this.temp.nextScene = 'map';
      }
    }
  }
}

/**
 * `009_Game_Message.rb` + deterministic L10n/Annotation context tracking.
 */
export class Game_Message {
  public static readonly MAX_LINE = 4;

  public texts: string[] = [];
  public faceName = '';
  public faceIndex = 0;
  public background = 0;
  public position = 2;
  public mainProc: (() => void) | null = null;
  public choiceProc: ((choiceIndex: number) => void) | null = null;
  public choiceStart = 99;
  public choiceMax = 0;
  public choiceCancelType = 0;
  public numInputVariableId = 0;
  public numInputDigitsMax = 0;
  public visible = false;

  /**
   * Deterministic command ID(s) for L10n & 2008 Cultural Annotations,
   * e.g. `Map019:E001:P0:C0000`, `CE003:C0002`, `TR029:P0:C0000`.
   */
  public activeContextId: string | null = null;
  public activeChoiceContextId: string | null = null;
  public rawJaLines: string[] = [];
  public rawJaChoices: string[] = [];

  public retranslate(
    translateLines: (key: string, fallbackJaLines: string[]) => string[],
  ): void {
    if (!this.busy) return;
    if (this.rawJaLines.length === 0 && this.rawJaChoices.length === 0) return;
    const body =
      this.activeContextId && this.rawJaLines.length > 0
        ? translateLines(this.activeContextId, this.rawJaLines)
        : [...this.rawJaLines];
    const choices =
      this.activeChoiceContextId && this.rawJaChoices.length > 0
        ? translateLines(this.activeChoiceContextId, this.rawJaChoices)
        : [...this.rawJaChoices];
    this.texts = [...body];
    if (choices.length > 0) {
      this.choiceStart = this.texts.length;
      this.choiceMax = choices.length;
      this.texts.push(...choices);
    }
  }

  public clear(): void {
    this.texts = [];
    this.faceName = '';
    this.faceIndex = 0;
    this.background = 0;
    this.position = 2;
    this.mainProc = null;
    this.choiceStart = 99;
    this.choiceMax = 0;
    this.choiceCancelType = 0;
    this.choiceProc = null;
    this.numInputVariableId = 0;
    this.numInputDigitsMax = 0;
    this.activeContextId = null;
    this.activeChoiceContextId = null;
    this.rawJaLines = [];
    this.rawJaChoices = [];
  }

  get busy(): boolean {
    return this.texts.length > 0;
  }

  public newPage(): void {
    while (this.texts.length % Game_Message.MAX_LINE > 0) {
      this.texts.push('');
    }
  }
}

/**
 * `010_Game_Switches.rb`
 */
export class Game_Switches {
  private data: Record<number, boolean> = {};

  public get(switchId: number): boolean {
    return this.data[switchId] === true;
  }

  public set(switchId: number, value: boolean): void {
    if (switchId <= 5000) {
      this.data[switchId] = Boolean(value);
    }
  }

  public toJSON(): Record<number, boolean> {
    return { ...this.data };
  }

  public loadJSON(raw: Record<number, boolean>): void {
    this.data = { ...raw };
  }
}

/**
 * `011_Game_Variables.rb` + RGSS2 arithmetic clamping (`-99999999..99999999`)
 * using exact Ruby 1.8 `rdiv` / `rmod`.
 */
export class Game_Variables {
  public static readonly MIN = -99999999;
  public static readonly MAX = 99999999;

  private data: Record<number, number> = {};

  public get(variableId: number): number {
    const v = this.data[variableId];
    return v === undefined ? 0 : v;
  }

  public set(variableId: number, value: number): void {
    if (variableId <= 5000) {
      this.data[variableId] = Math.trunc(value);
    }
  }

  public operate(variableId: number, op: number, value: number): void {
    let cur = this.get(variableId);
    const val = Math.trunc(value);
    switch (op) {
      case 0: // =
        cur = val;
        break;
      case 1: // +=
        cur = cur + val;
        break;
      case 2: // -=
        cur = cur - val;
        break;
      case 3: // *=
        cur = cur * val;
        break;
      case 4: // /=
        if (val !== 0) cur = rdiv(cur, val);
        break;
      case 5: // %=
        if (val !== 0) cur = rmod(cur, val);
        break;
    }
    this.set(variableId, clamp(cur, Game_Variables.MIN, Game_Variables.MAX));
  }

  public toJSON(): Record<number, number> {
    return { ...this.data };
  }

  public loadJSON(raw: Record<number, number>): void {
    this.data = { ...raw };
  }
}

export type SelfSwitchKey = `${number}:${number}:${string}`;

/**
 * `012_Game_SelfSwitches.rb`
 */
export class Game_SelfSwitches {
  private data: Record<string, boolean> = {};

  public static makeKey(mapId: number, eventId: number, ch: string): SelfSwitchKey {
    return `${mapId}:${eventId}:${ch}`;
  }

  public get(mapId: number, eventId: number, ch: string): boolean {
    return this.data[Game_SelfSwitches.makeKey(mapId, eventId, ch)] === true;
  }

  public set(mapId: number, eventId: number, ch: string, value: boolean): void {
    this.data[Game_SelfSwitches.makeKey(mapId, eventId, ch)] = Boolean(value);
  }

  public toJSON(): Record<string, boolean> {
    return { ...this.data };
  }

  public loadJSON(raw: Record<string, boolean>): void {
    this.data = { ...raw };
  }
}

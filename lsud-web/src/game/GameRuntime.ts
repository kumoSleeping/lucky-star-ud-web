import type { I18nBridge } from '../i18n/types';
import { Ruby18PRNG } from '../math/ruby18';
import {
  type CooperationSkillData,
  extractAllCooperationSkills,
} from '../plugins/noteParser';
import type { GameDatabase } from '../rvdata/types';
import type { AudioCallbacks } from './AudioHooks';
import { BattleEngine } from './BattleEngine';
import { Game_Actors } from './GameActor';
import {
  Game_Message,
  Game_SelfSwitches,
  Game_Switches,
  Game_System,
  Game_Temp,
  Game_Variables,
} from './GameCore';
import { Game_Map, Game_Player } from './GameMap';
import { Game_Party, Game_Troop } from './GameUnits';
import type { RuntimeContext } from './RuntimeContext';
import {
  type SaveDataSnapshot,
  extractSaveData,
  restoreSaveData,
} from './SaveData';
import { Vocab } from './Vocab';

export interface GameRuntimeOptions {
  seed?: number;
  i18n?: I18nBridge;
  audio?: AudioCallbacks;
  isButtonPressed?: (rgssButtonCode: number) => boolean;
  frameRate?: number;
}

/**
 * Isolated, cleanly resettable RGSS2 runtime container for LSUD.
 *
 * Fixes the original RGSS2 F12 soft-reset bug where re-evaluating global
 * `alias` declarations broke skills: resetting simply constructs a brand-new
 * `GameRuntime(db, options)` with zero leaked global state!
 */
export class GameRuntime implements RuntimeContext {
  public readonly db: GameDatabase;
  public readonly rng: Ruby18PRNG;
  public readonly vocab: Vocab;
  public readonly cooperationSkills: CooperationSkillData[];
  public i18n?: I18nBridge;
  public audio?: AudioCallbacks;
  public isButtonPressed?: (rgssButtonCode: number) => boolean;
  public frameCount = 0;
  public frameRate: number;

  public readonly temp: Game_Temp;
  public readonly system: Game_System;
  public readonly message: Game_Message;
  public readonly switches: Game_Switches;
  public readonly variables: Game_Variables;
  public readonly selfSwitches: Game_SelfSwitches;
  public readonly actors: Game_Actors;
  public readonly party: Game_Party;
  public readonly troop: Game_Troop;
  public readonly map: Game_Map;
  public readonly player: Game_Player;
  public readonly battle: BattleEngine;

  constructor(db: GameDatabase, options?: GameRuntimeOptions) {
    this.db = db;
    this.rng = new Ruby18PRNG(options?.seed);
    this.i18n = options?.i18n;
    this.audio = options?.audio;
    this.isButtonPressed = options?.isButtonPressed;
    this.frameRate = options?.frameRate ?? 60;
    this.vocab = new Vocab(db, this.i18n);
    this.cooperationSkills = extractAllCooperationSkills(db.skills);

    this.temp = new Game_Temp();
    this.system = new Game_System(db, this.temp);
    this.message = new Game_Message();
    this.switches = new Game_Switches();
    this.variables = new Game_Variables();
    this.selfSwitches = new Game_SelfSwitches();
    this.actors = new Game_Actors(this);
    this.party = new Game_Party(this);
    this.troop = new Game_Troop(this);
    this.map = new Game_Map(this);
    this.player = new Game_Player(this);
    this.battle = new BattleEngine(this);
  }

  public setI18n(i18n?: I18nBridge): void {
    this.i18n = i18n;
    this.vocab.setI18n(i18n);
  }

  public async setupNewGame(): Promise<void> {
    this.frameCount = 0;
    this.party.setupStartingMembers();
    const sys = this.db.system;
    await this.map.setupAsync(sys.start_map_id);
    this.player.moveto(sys.start_x, sys.start_y);
    this.player.refresh();
    this.map.autoplay();
  }

  public extractSaveData(): SaveDataSnapshot {
    return extractSaveData(this);
  }

  public async restoreSaveData(data: SaveDataSnapshot): Promise<void> {
    await restoreSaveData(this, data);
  }
}

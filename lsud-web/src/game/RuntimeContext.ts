import type { I18nBridge } from '../i18n/types';
import type { Ruby18PRNG } from '../math/ruby18';
import type { CooperationSkillData } from '../plugins/noteParser';
import type { GameDatabase } from '../rvdata/types';
import type { AudioCallbacks } from './AudioHooks';
import type {
  Game_Message,
  Game_SelfSwitches,
  Game_Switches,
  Game_System,
  Game_Temp,
  Game_Variables,
} from './GameCore';
import type { Game_Actors } from './GameActor';
import type { Game_Party, Game_Troop } from './GameUnits';
import type { Game_Map, Game_Player } from './GameMap';
import type { Vocab } from './Vocab';

/**
 * Shared interface passed to all Game_* instances owned by a single `GameRuntime`.
 * Completely eliminates global singletons (`$game_*`) so resetting is 100% clean.
 */
export interface RuntimeContext {
  readonly db: GameDatabase;
  readonly rng: Ruby18PRNG;
  readonly vocab: Vocab;
  readonly cooperationSkills: CooperationSkillData[];
  i18n?: I18nBridge;
  audio?: AudioCallbacks;
  isButtonPressed?: (rgssButtonCode: number) => boolean;
  frameCount: number;
  frameRate: number;

  readonly temp: Game_Temp;
  readonly system: Game_System;
  readonly message: Game_Message;
  readonly switches: Game_Switches;
  readonly variables: Game_Variables;
  readonly selfSwitches: Game_SelfSwitches;
  readonly actors: Game_Actors;
  readonly party: Game_Party;
  readonly troop: Game_Troop;
  readonly map: Game_Map;
  readonly player: Game_Player;
}

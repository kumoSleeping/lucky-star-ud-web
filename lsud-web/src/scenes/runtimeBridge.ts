import type {
  GameDatabase,
  RPGAnimation,
  RPGArmor,
  RPGAudioFile,
  RPGItem,
  RPGSkill,
  RPGWeapon,
  Table,
} from '../rvdata/types';
import type { I18nBridge } from '../i18n/types';
import type { SaveSlotHeader } from '../vfs/saveStore';
import type {
  BattlerSpriteView,
  CharacterSpriteView,
  PictureSpriteView,
  ScreenEffectState,
} from '../render/sprites';
import type { MessageStateBridge, WindowActorView } from '../render/windowVx';

/**
 * Structural adapter contract between `src/scenes/` and `GameRuntime` (`src/game/`).
 */

export interface RuntimeActorAdapter extends WindowActorView {
  id: number;
  classId: number;
  exp: number;
  nextRestExp: number;
  weaponId: number;
  armor1Id: number;
  armor2Id: number;
  armor3Id: number;
  armor4Id: number;
  twoSwordsStyle: boolean;
  fixEquipment: boolean;
  dead: boolean;
  exist: boolean;
  movable: boolean;
  inputable: boolean;
  lastSkillId?: number;
  skills: RPGSkill[];
  equips: (RPGWeapon | RPGArmor | null)[];
  skillCommandName?: string;
  canUseSkill(skill: RPGSkill): boolean;
  calcMpCost(skill: RPGSkill): number;
  isCooperationSkill?(skill: RPGSkill): boolean;
  isStealSkill?(skill: RPGSkill): boolean;
  canEquip(item: RPGWeapon | RPGArmor): boolean;
  changeEquip(equipType: number, item: RPGWeapon | RPGArmor | null): void;
  previewEquipStats?(
    equipType: number,
    item: RPGWeapon | RPGArmor | null,
  ): { atk: number; def: number; spi: number; agi: number };
}

export interface RuntimeEnemyAdapter extends BattlerSpriteView {
  index: number;
  enemyId: number;
  name: string;
  hp: number;
  maxhp: number;
  mp: number;
  maxmp: number;
  exp: number;
  gold: number;
}

export interface BattleActionDescriptor {
  kind: 'attack' | 'guard' | 'skill' | 'item' | 'escape';
  skillId?: number;
  itemId?: number;
  targetIndex: number;
  targetIsActor?: boolean;
}

export type BattleStepSfxKind =
  | 'attack'
  | 'enemy_damage'
  | 'actor_damage'
  | 'enemy_collapse'
  | 'actor_collapse'
  | 'miss'
  | 'evasion'
  | 'recovery'
  | 'skill'
  | 'item';

export interface BattleTurnStepResult {
  messages: string[];
  clearBefore?: boolean;
  contextKeys?: string[];
  animationId?: number;
  secondaryAnimationId?: number;
  animationMirror?: boolean;
  animationTargetType?: 'enemy' | 'actor' | 'screen';
  animationTargetIndices?: number[];
  soundIndex?: number;
  sfx?: BattleStepSfxKind[];
  shakeScreen?: boolean;
  blinkEnemyIndices?: number[];
  collapseEnemyIndices?: number[];
  waitFrames?: number;
  waitForAnimation?: boolean;
}

export interface BattleControllerAdapter {
  troopId: number;
  canEscape: boolean;
  canLose: boolean;
  turnCount: number;
  enemies: RuntimeEnemyAdapter[];
  screen: ScreenEffectState;
  pictures: PictureSpriteView[];
  isSurprise?(): boolean;
  isPartyInputable?(): boolean;
  /** Called when battle starts; returns intro lines (e.g. enemy emerge, preemptive/surprise) */
  startBattle(): string[];
  /** Checks and starts any matching troop event page or skill/item common event */
  setupBattleEvent?(): void;
  /** Checks end-of-turn troop event pages */
  setupTurnEndBattleEvent?(): void;
  /** True while a battle troop event interpreter or message is active */
  isEventRunning?(): boolean;
  /** True when command_339 (Force Action) set `$game_troop.forcing_battler` */
  hasForcingBattler?(): boolean;
  /** Executes the forced battler action immediately during a battle event and clears forcingBattler */
  stepForcedAction?(): BattleTurnStepResult[] | BattleTurnStepResult | null;
  /** Trigger battle screen shake (e.g., on actor damage) */
  startScreenShake?(power: number, speed: number, duration: number): void;
  /** Set an actor's chosen command for this turn */
  setActorAction(actorIndex: number, action: BattleActionDescriptor): void;
  /** Attempt party escape; returns `{ escaped, messages }` */
  attemptEscape(): { escaped: boolean; messages: string[] };
  /** Begins turn execution so actions can be stepped one-by-one alongside troop events */
  beginTurn?(): void;
  /** Begins an enemy-only turn after a failed party escape (`086_Scene_Battle#process_escape`) */
  beginEnemyOnlyTurn?(): void;
  /** Executes the next battler action in the turn, returning steps and whether more remain */
  stepAction?(): { step: BattleTurnStepResult | null; steps?: BattleTurnStepResult[]; more: boolean };
  /** Returns immobilized state messages (e.g. sleep/paralysis `message3`) for un-inputable party members at turn start */
  getImmobilizedPartyMessages?(): string[];
  /** Execute one complete combat turn and yield ordered narration/animation steps */
  executeTurn(): BattleTurnStepResult[];
  /** Check outcome after a step or turn */
  checkOutcome(): 'ongoing' | 'victory' | 'defeat' | 'abort';
  /** Compute rewards (EXP, gold, drops, level-ups) and return victory log lines */
  processVictoryRewards(): string[];
  /** Advance per-frame battle screen effects (and troop event interpreter when not paused by forced action) */
  update(advanceInterpreter?: boolean): void;
  /** Terminate battle and invoke battleProc callback */
  endBattle(result: 0 | 1 | 2): void;
}

export interface ShopGoodSpec {
  kind: 0 | 1 | 2; // 0=item, 1=weapon, 2=armor
  id: number;
  price?: number;
}

export interface MapRuntimeAdapter {
  mapId: number;
  mapName: string;
  width: number;
  height: number;
  data: Table | null;
  passages: Table | null;
  displayX: number;
  displayY: number;
  loopHorizontal: boolean;
  loopVertical: boolean;
  parallaxName: string;
  parallaxLoopX?: boolean;
  parallaxLoopY?: boolean;
  parallaxOx: number;
  parallaxOy: number;
  calcParallaxX?(bmpWidth: number): number;
  calcParallaxY?(bmpHeight: number): number;
  screen: ScreenEffectState;
  weatherType: 0 | 1 | 2 | 3;
  weatherPower: number;
  pictures: PictureSpriteView[];
  characters: CharacterSpriteView[];
  playerX: number;
  playerY: number;
  playerMoving?: boolean;
  transferring: boolean;
  update(dir4: 0 | 2 | 4 | 6 | 8, dashing: boolean, confirm: boolean): void;
  performTransfer(): Promise<void> | void;
  movePlayerTowardTile?(tileX: number, tileY: number): void;
  checkEncounter(): { troopId: number; canEscape: boolean; canLose: boolean } | null;
  onSaveComplete?(): void;
}

export interface SceneRuntimeAdapter {
  readonly db: GameDatabase;
  readonly i18n?: I18nBridge;

  // Game lifecycle
  setupNewGame(): Promise<void> | void;
  getPlaytimeSec(): number;
  getGold(): number;
  gainGold(amount: number): void;
  getPartyMembers(): RuntimeActorAdapter[];
  getActor(actorId: number): RuntimeActorAdapter | null;
  getItems(): Array<{ item: RPGItem; count: number }>;
  getAllInventoryEquipAndItems(): Array<{
    kind: 0 | 1 | 2;
    item: RPGItem | RPGWeapon | RPGArmor;
    count: number;
  }>;
  getEquippableItems(actor: RuntimeActorAdapter, equipType: number): Array<{
    item: RPGWeapon | RPGArmor;
    count: number;
  }>;
  getItemNumber(kind: 0 | 1 | 2, id: number): number;
  gainItem(kind: 0 | 1 | 2, id: number, delta: number): void;
  canUseItemOnMap(item: RPGItem): boolean;
  useItemOnMenu(item: RPGItem, targetActorIndex: number): boolean;
  useSkillOnMenu(userActorIndex: number, skill: RPGSkill, targetActorIndex: number): boolean;

  // System flags, Timer, Input bridge & BGM
  setButtonPressedProvider?(fn: (rgssButtonCode: number) => boolean): void;
  isInterpreterRunning?(): boolean;
  tickFrameCount?(): void;
  tickSystemTimer?(): void;
  getTimerState?(): { working: boolean; totalFrames: number };
  getLastActorIndex?(): number;
  setLastActorIndex?(idx: number): void;
  getLastItemId?(): number;
  setLastItemId?(id: number): void;
  getLastTargetIndex?(): number;
  setLastTargetIndex?(idx: number): void;
  getLastFileIndex?(): number;
  setLastFileIndex?(idx: number): void;
  isSaveDisabled(): boolean;
  isMenuDisabled(): boolean;
  getBattleWait(): number;
  getBattleBgm(): RPGAudioFile;
  getBattleEndMe(): RPGAudioFile;
  getMapBgm(): RPGAudioFile;
  getMapBgs(): RPGAudioFile;
  setSavedMapAudio(bgm: RPGAudioFile, bgs: RPGAudioFile): void;

  // Pending scene triggers from Game_Temp / Game_Interpreter
  consumeNextScene(): {
    scene: 'battle' | 'shop' | 'name' | 'menu' | 'save' | 'gameover' | 'title' | null;
    troopId?: number;
    canEscape?: boolean;
    canLose?: boolean;
    shopGoods?: ShopGoodSpec[];
    shopPurchaseOnly?: boolean;
    nameActorId?: number;
    nameMaxChar?: number;
  };
  setActorName?(actorId: number, name: string): void;

  // Map, Message, Battle, Save
  readonly map: MapRuntimeAdapter;
  readonly message: MessageStateBridge;
  createBattleController(
    troopId: number,
    canEscape: boolean,
    canLose: boolean,
    isRandomEncounter?: boolean,
  ): BattleControllerAdapter;
  getAnimation(id: number): RPGAnimation | null;
  buildSaveSnapshot(slot: number): { header: SaveSlotHeader; payload: unknown };
  restoreFromSave(payload: unknown): Promise<void> | void;

  // Localized term helper
  tTerm(key: string, fallback: string): string;
  retranslateMessage?(): void;
}

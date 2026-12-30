import type { LocaleCode } from '../i18n/types';
import { Color, Tone, type RPGItem, type RPGSkill } from '../rvdata/types';
import { audioFilesEqual, playBattleStepSfx } from './audioBridge';
import { Bitmap, RGSS_HEIGHT, RGSS_WIDTH } from '../render/bitmap';
import {
  renderScreenEffects,
  SpriteBase,
  SpriteBattler,
  SpritePicture,
  type ScreenEffectState,
} from '../render/sprites';
import {
  WindowBattleMessage,
  WindowCommand,
  WindowHelp,
  WindowMessage,
  WindowSelectable,
  WLH,
} from '../render/windowVx';
import type {
  BattleControllerAdapter,
  BattleTurnStepResult,
  RuntimeActorAdapter,
  RuntimeEnemyAdapter,
} from './runtimeBridge';
import { SceneBase } from './sceneManager';
import { renderTimerOverlay } from './sceneMap';
import { SceneGameover } from './sceneShop';

/** `[094] 戦闘アニメ表示設定` constants */
export const SNF_LIGHTANIME = true;
export const SNF_SEQUENCEANIME = true;
export const SNF_ANIMATION_WAIT = 20;

const ZERO_COLOR = new Color(0, 0, 0, 0);
const ZERO_TONE = new Tone(0, 0, 0, 0);

type BattlePhase =
  | 'intro'
  | 'pre_command_event'
  | 'party_command'
  | 'immobilized_intro'
  | 'actor_command'
  | 'skill_select'
  | 'item_select'
  | 'target_enemy'
  | 'target_actor'
  | 'executing'
  | 'escape_success'
  | 'victory'
  | 'defeat'
  | 'ending';

/**
 * `086_Scene_Battle.rb` + `039_Spriteset_Battle.rb` + `[092]` + `[094]` + `[095]` + `[103]` + `[106]`.
 */
export class SceneBattle extends SceneBase {
  private readonly troopId: number;
  private readonly canEscape: boolean;
  private readonly canLose: boolean;
  private readonly isRandomEncounter: boolean;
  private backgroundSnapshot: Bitmap | null;

  private battle!: BattleControllerAdapter;
  private battleback: Bitmap | null = null;
  private enemySprites: SpriteBattler[] = [];
  private partyAnimSprite!: SpriteBase;
  private actorAnimSprites: SpriteBase[] = [];
  private pictureSprites: SpritePicture[] = [];

  private messageWindow!: WindowBattleMessage;
  private eventMessageWindow!: WindowMessage;
  private statusWindow!: WindowSelectable;
  private partyCommandWindow!: WindowCommand;
  private actorCommandWindow!: WindowCommand;
  private targetEnemyWindow!: WindowSelectable;
  private targetActorWindow!: WindowSelectable;
  private skillWindow!: WindowSelectable;
  private itemWindow!: WindowSelectable;
  private helpWindow!: WindowHelp;

  private phase: BattlePhase = 'intro';
  private activeActorIndex = 0;
  private pendingKind: 'attack' | 'skill' | 'item' = 'attack';
  private pendingSkill: RPGSkill | null = null;
  private pendingItem: RPGItem | null = null;
  private actorSkills: RPGSkill[] = [];
  private partyItems: Array<{ item: RPGItem; count: number }> = [];

  private stepQueue: BattleTurnStepResult[] = [];
  private turnStepping = false;
  private turnEndPending = false;
  private forcedActionRunning = false;
  private infoViewportVisible = false;
  private infoViewportOx = 0;
  private waitingForKey = false;
  private waitingForAnimation = false;
  private pendingAnimQueue: Array<{
    targetType: 'enemy' | 'actor' | 'screen';
    targetIndex: number;
    animationId: number;
    mirror: boolean;
    gapFrames: number;
  }> = [];
  private animGapTimer = 0;
  private endPages: string[][] = [];
  private waitFrames = 0;
  private waveTick = 0;

  constructor(
    troopId: number,
    canEscape = true,
    canLose = false,
    backgroundSnapshot: Bitmap | null = null,
    isRandomEncounter = false,
  ) {
    super();
    this.troopId = troopId;
    this.canEscape = canEscape;
    this.canLose = canLose;
    this.backgroundSnapshot = backgroundSnapshot;
    this.isRandomEncounter = isRandomEncounter;
  }

  public override async start(): Promise<void> {
    const rt = this.manager.runtime;
    this.battle = rt.createBattleController(
      this.troopId,
      this.canEscape,
      this.canLose,
      this.isRandomEncounter,
    );

    if (this.backgroundSnapshot) {
      const bb = new Bitmap(RGSS_WIDTH, RGSS_HEIGHT);
      bb.stretchBlt(bb.rect, this.backgroundSnapshot, this.backgroundSnapshot.rect);
      bb.radialBlur(60, 8);
      this.battleback = bb;
    }

    await this.manager.vfs.system('BattleFloor');
    this.enemySprites = this.battle.enemies
      .slice()
      .reverse()
      .map(
        (enemy) =>
          new SpriteBattler(enemy, this.manager.spriteAssets, (id) => rt.getAnimation(id)),
      );
    // [B6 & 039_Spriteset_Battle.rb:75-81] Screen overlay + 4 independent per-actor animation sprites so party members never interrupt each other!
    this.partyAnimSprite = new SpriteBase(this.manager.spriteAssets);
    this.partyAnimSprite.x = Math.floor(RGSS_WIDTH / 2);
    this.partyAnimSprite.y = 320;
    this.partyAnimSprite.z = 180;
    this.actorAnimSprites = [0, 1, 2, 3].map((idx) => {
      const sp = new SpriteBase(this.manager.spriteAssets);
      sp.x = Math.floor(RGSS_WIDTH / 2);
      sp.y = 320;
      sp.z = 180 + idx;
      return sp;
    });

    this.pictureSprites = this.battle.pictures.map(
      (pic) => new SpritePicture(pic, this.manager.spriteAssets),
    );

    this.messageWindow = new WindowBattleMessage(this.manager.windowAssets);
    this.eventMessageWindow = new WindowMessage(this.manager.windowAssets);
    this.eventMessageWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.eventMessageWindow.onPlayDecision = () => this.manager.sound.playDecision();
    this.eventMessageWindow.onPlayCancel = () => this.manager.sound.playCancel();

    // [B7] WindowSelectable status window so the active actor row is clearly highlighted!
    this.statusWindow = new WindowSelectable(128, 288, 416, 128, this.manager.windowAssets);
    this.statusWindow.itemHeight = WLH;
    this.statusWindow.active = false;
    this.statusWindow.index = -1;

    this.helpWindow = new WindowHelp(this.manager.windowAssets);
    this.helpWindow.visible = false;

    const terms = rt.db.system.terms;
    this.partyCommandWindow = new WindowCommand(
      128,
      [
        rt.tTerm('terms.fight', terms.fight || '戦う'),
        rt.tTerm('terms.escape', terms.escape || '逃げる'),
      ],
      this.manager.windowAssets,
      1,
      4,
    );
    this.partyCommandWindow.x = 0;
    this.partyCommandWindow.y = 288;
    this.partyCommandWindow.setEnabled(1, this.battle.canEscape);
    this.partyCommandWindow.onPlayCursor = () => this.manager.sound.playCursor();

    this.actorCommandWindow = new WindowCommand(
      128,
      [
        rt.tTerm('terms.attack', terms.attack || '攻撃'),
        rt.tTerm('terms.skill', terms.skill || 'スキル'),
        rt.tTerm('terms.guard', terms.guard || '防御'),
        rt.tTerm('terms.item', terms.item || 'アイテム'),
      ],
      this.manager.windowAssets,
      1,
      4,
    );
    this.actorCommandWindow.x = 544;
    this.actorCommandWindow.y = 288;
    this.actorCommandWindow.visible = true;
    this.actorCommandWindow.active = false;
    this.actorCommandWindow.onPlayCursor = () => this.manager.sound.playCursor();

    this.targetEnemyWindow = new WindowSelectable(0, 288, 416, 128, this.manager.windowAssets);
    this.targetEnemyWindow.columnMax = 2;
    this.targetEnemyWindow.visible = false;
    this.targetEnemyWindow.active = false;
    this.targetEnemyWindow.onPlayCursor = () => this.manager.sound.playCursor();

    this.targetActorWindow = new WindowSelectable(0, 288, 416, 128, this.manager.windowAssets);
    this.targetActorWindow.itemHeight = WLH;
    this.targetActorWindow.visible = false;
    this.targetActorWindow.active = false;
    this.targetActorWindow.onPlayCursor = () => this.manager.sound.playCursor();

    this.skillWindow = new WindowSelectable(0, 56, RGSS_WIDTH, 232, this.manager.windowAssets);
    this.skillWindow.columnMax = 2;
    this.skillWindow.visible = false;
    this.skillWindow.active = false;
    this.skillWindow.helpWindow = this.helpWindow;
    this.skillWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.skillWindow.updateHelp = () => {
      const sk = this.actorSkills[this.skillWindow.index];
      if (this.actorSkills.length === 0) {
        const isJa = this.manager.runtime.i18n?.locale === 'ja';
        this.helpWindow.setText(
          isJa
            ? '使用できるスキルがありません（X / Esc / 右クリックで戻る）'
            : '无可用技能（按 X / Esc / 0、右键或点击外侧返回）',
        );
      } else {
        this.helpWindow.setText(sk ? sk.description : '');
      }
      if (sk) {
        const keys = [`DB:Skills:${sk.id}`];
        for (const elId of sk.element_set ?? []) keys.push(`SYS:element:${elId}`);
        for (const stId of sk.plus_state_set ?? []) keys.push(`DB:States:${stId}`);
        this.notifyBattleContext(keys);
      }
    };

    this.itemWindow = new WindowSelectable(0, 56, RGSS_WIDTH, 232, this.manager.windowAssets);
    this.itemWindow.columnMax = 2;
    this.itemWindow.visible = false;
    this.itemWindow.active = false;
    this.itemWindow.helpWindow = this.helpWindow;
    this.itemWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.itemWindow.updateHelp = () => {
      const entry = this.partyItems[this.itemWindow.index];
      if (this.partyItems.length === 0) {
        const isJa = this.manager.runtime.i18n?.locale === 'ja';
        this.helpWindow.setText(
          isJa
            ? '使用できるアイテムがありません（X / Esc / 右クリックで戻る）'
            : '无可用战斗道具（按 X / Esc / 0、右键或点击外侧返回）',
        );
      } else {
        this.helpWindow.setText(entry ? entry.item.description : '');
      }
      if (entry) {
        this.notifyBattleContext([`DB:Items:${entry.item.id}`]);
      }
    };

    const introLines = this.battle.startBattle();
    this.notifyBattleContext();
    this.refreshBattleStatus();
    if (introLines.length > 0) {
      this.phase = 'intro';
      this.infoViewportVisible = false;
      this.infoViewportOx = 0;
      this.syncInfoViewportPositions();
      this.messageWindow.visible = true;
      this.partyCommandWindow.active = false;
      this.actorCommandWindow.active = false;
      this.endPages = this.paginateLines(introLines);
      this.showNextEndPage();
    } else {
      this.enterPartyCommand();
    }
  }

  /** `[086] Scene_Battle#update_info_viewport`: slides bottom 544x128 strip between ox=0 and ox=128 */
  private syncInfoViewportPositions(): void {
    this.partyCommandWindow.x = 0 - this.infoViewportOx;
    this.statusWindow.x = 128 - this.infoViewportOx;
    this.actorCommandWindow.x = 544 - this.infoViewportOx;
  }

  private updateInfoViewport(): void {
    if (this.partyCommandWindow.active && this.infoViewportOx > 0) {
      this.infoViewportOx = Math.max(0, this.infoViewportOx - 16);
    } else if (this.actorCommandWindow.active && this.infoViewportOx < 128) {
      this.infoViewportOx = Math.min(128, this.infoViewportOx + 16);
    }
    this.syncInfoViewportPositions();
  }

  /** `[103] KGC_AdjustBattleWait`: `duration = max(floor(duration * battleWait / 100), 1)` */
  private scaledWait(baseFrames: number): number {
    const pct = Math.max(0, this.manager.runtime.getBattleWait());
    return Math.max(Math.floor((baseFrames * pct) / 100), 1);
  }

  private drawBattleStatusRows(w: WindowSelectable): void {
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    const members = rt.getPartyMembers();
    w.itemMax = Math.max(1, Math.min(4, members.length));
    w.contents.clear();
    for (let i = 0; i < Math.min(4, members.length); i++) {
      const actor = members[i]!;
      const y = i * WLH;
      w.drawActorName(actor, 4, y);
      w.drawActorState(actor, 114, y, 48);
      // [062_Window_BattleStatus.rb:45-46] HP x=174 width=120 (renders cur/max!), MP x=310 width=70
      w.drawActorHp(actor, 174, y, 120, rt.tTerm('terms.hp_a', terms.hp_a || 'HP'));
      w.drawActorMp(actor, 310, y, 70, rt.tTerm('terms.mp_a', terms.mp_a || 'MP'));
    }
  }

  private refreshBattleStatus(): void {
    this.drawBattleStatusRows(this.statusWindow);
  }

  private notifyBattleContext(priorityKeys: string[] = []): void {
    const rt = this.manager.runtime;
    const keys = [...priorityKeys];
    for (const enemy of this.battle.enemies) {
      if (enemy.exist && !enemy.hidden) {
        keys.push(`DB:Enemies:${enemy.enemyId}`);
      }
    }
    for (const actor of rt.getPartyMembers()) {
      for (const st of actor.states ?? []) {
        if ('id' in st && typeof st.id === 'number') keys.push(`DB:States:${st.id}`);
      }
    }
    for (const pic of this.battle.pictures) {
      if (pic.name) keys.push(`GRAPHIC:Pictures/${pic.name}`);
    }
    const bgm = this.manager.audio.getLastBgm();
    if (bgm?.name) keys.push(`AUDIO:BGM/${bgm.name}`);
    rt.i18n?.notifyActiveContext(keys, rt.map.mapId);
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    this.partyCommandWindow.commands[0] = rt.tTerm('terms.fight', terms.fight || '戦う');
    this.partyCommandWindow.commands[1] = rt.tTerm('terms.escape', terms.escape || '逃げる');
    this.partyCommandWindow.refresh();

    const activeActor = rt.getPartyMembers()[this.activeActorIndex];
    this.actorCommandWindow.commands[0] = rt.tTerm('terms.attack', terms.attack || '攻撃');
    this.actorCommandWindow.commands[1] =
      activeActor?.skillCommandName || rt.tTerm('terms.skill', terms.skill || 'スキル');
    this.actorCommandWindow.commands[2] = rt.tTerm('terms.guard', terms.guard || '防御');
    this.actorCommandWindow.commands[3] = rt.tTerm('terms.item', terms.item || 'アイテム');
    this.actorCommandWindow.refresh();

    this.refreshBattleStatus();
    if (this.phase === 'skill_select' && activeActor) this.openSkillSelect(activeActor);
    else if (this.phase === 'item_select') this.openItemSelect();
    else if (this.phase === 'target_enemy') this.openEnemyTarget();
    else if (this.phase === 'target_actor') this.openActorTarget();

    for (const pic of this.battle.pictures) {
      if (pic.name) void this.manager.vfs.picture(pic.name);
    }
    rt.retranslateMessage?.();
    const evWin = this.eventMessageWindow as unknown as {
      refreshForLocaleChange?(m: typeof rt.message): void;
    };
    evWin?.refreshForLocaleChange?.(rt.message);
  }

  private enterPartyCommand(): void {
    this.battle.setupBattleEvent?.();
    this.notifyBattleContext();
    this.refreshBattleStatus();
    // [086_Scene_Battle.rb:544-545 & 94-97] Wait for Turn-0 / pre-command battle event to finish BEFORE opening command/status windows!
    if (this.battle.isEventRunning?.() || this.battle.hasForcingBattler?.()) {
      this.phase = 'pre_command_event';
      this.infoViewportVisible = false;
      this.messageWindow.visible = false;
      this.messageWindow.pause = false;
      this.partyCommandWindow.active = false;
      this.actorCommandWindow.active = false;
      return;
    }
    // [086_Scene_Battle.rb:265] Skip command selection on surprise attack or when no party member is inputable!
    if (this.battle.isSurprise?.()) {
      this.startTurnExecution();
      return;
    }
    if (this.battle.isPartyInputable && !this.battle.isPartyInputable()) {
      this.beginActorSelectionOrImmobilized();
      return;
    }
    this.phase = 'party_command';
    this.infoViewportVisible = true;
    this.messageWindow.visible = false;
    this.messageWindow.pause = false;
    this.statusWindow.visible = true;
    this.statusWindow.index = -1;
    this.partyCommandWindow.visible = true;
    this.partyCommandWindow.active = true;
    this.partyCommandWindow.index = 0;
    this.actorCommandWindow.visible = true;
    this.actorCommandWindow.active = false;
    this.targetEnemyWindow.visible = false;
    this.targetEnemyWindow.active = false;
    this.targetActorWindow.visible = false;
    this.targetActorWindow.active = false;
    this.skillWindow.visible = false;
    this.skillWindow.active = false;
    this.itemWindow.visible = false;
    this.itemWindow.active = false;
    this.helpWindow.visible = false;
    this.syncInfoViewportPositions();
    this.refreshBattleStatus();
  }

  private beginActorSelectionOrImmobilized(): void {
    const immobMsgs = this.battle.getImmobilizedPartyMessages?.() ?? [];
    if (immobMsgs.length > 0) {
      this.phase = 'immobilized_intro';
      this.infoViewportVisible = false;
      this.partyCommandWindow.active = false;
      this.actorCommandWindow.active = false;
      this.statusWindow.index = -1;
      this.messageWindow.visible = true;
      this.messageWindow.clear();
      this.stepQueue = immobMsgs.map((line, i) => ({
        messages: [line],
        clearBefore: i % 4 === 0,
        waitFrames: 26,
      }));
      return;
    }
    this.enterActorCommand(0);
  }

  private enterActorCommand(actorIdx: number): void {
    const members = this.manager.runtime.getPartyMembers();
    let idx = actorIdx;
    while (idx < members.length && !members[idx]!.inputable) {
      idx += 1;
    }
    if (idx >= members.length) {
      this.startTurnExecution();
      return;
    }

    this.activeActorIndex = idx;
    const actor = members[idx]!;
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    const skillLabel = actor.skillCommandName || rt.tTerm('terms.skill', terms.skill || 'スキル');
    this.actorCommandWindow.commands[1] = skillLabel;
    this.actorCommandWindow.refresh();

    this.phase = 'actor_command';
    this.infoViewportVisible = true;
    this.messageWindow.visible = false;
    this.statusWindow.visible = true;
    // [B7] Highlight currently commanded actor row in status window!
    this.statusWindow.index = this.activeActorIndex;
    this.partyCommandWindow.visible = true;
    this.partyCommandWindow.active = false;
    this.actorCommandWindow.visible = true;
    this.actorCommandWindow.active = true;
    this.actorCommandWindow.index = 0;
    this.skillWindow.visible = false;
    this.skillWindow.active = false;
    this.itemWindow.visible = false;
    this.itemWindow.active = false;
    this.helpWindow.visible = false;
    this.targetEnemyWindow.visible = false;
    this.targetEnemyWindow.active = false;
    this.targetActorWindow.visible = false;
    this.targetActorWindow.active = false;
    this.syncInfoViewportPositions();
  }

  private priorActorCommand(): void {
    const members = this.manager.runtime.getPartyMembers();
    for (let i = this.activeActorIndex - 1; i >= 0; i--) {
      if (members[i]?.inputable) {
        this.enterActorCommand(i);
        return;
      }
    }
    this.enterPartyCommand();
  }

  private openSkillSelect(actor: RuntimeActorAdapter): void {
    this.actorSkills = actor.skills;
    this.skillWindow.itemMax = this.actorSkills.length;
    const rows = Math.max(1, Math.ceil(this.actorSkills.length / 2));
    this.skillWindow.createContents(
      this.skillWindow.width - 32,
      Math.max(this.skillWindow.height - 32, rows * WLH),
    );
    this.skillWindow.contents.clear();
    for (let i = 0; i < this.actorSkills.length; i++) {
      const sk = this.actorSkills[i]!;
      const rect = this.skillWindow.itemRect(i);
      const usable = actor.canUseSkill(sk);
      const isCoop = actor.isCooperationSkill?.(sk) ?? false;
      const isSteal = actor.isStealSkill?.(sk) ?? false;
      const prefix = isCoop ? '★' : isSteal ? '◆' : '';
      this.skillWindow.drawItemName(
        { name: `${prefix}${sk.name}`, icon_index: sk.icon_index },
        rect.x,
        rect.y,
        usable,
        rect.width - 42,
      );
      const col = this.skillWindow.textColor(23);
      col.alpha = usable ? 255 : 128;
      this.skillWindow.contents.font.color = col;
      this.skillWindow.contents.drawText(rect.x, rect.y, rect.width - 4, WLH, actor.calcMpCost(sk), 2);
    }
    this.phase = 'skill_select';
    this.actorCommandWindow.active = false;
    this.skillWindow.visible = true;
    this.skillWindow.active = true;
    const savedSkillId = actor.lastSkillId ?? 0;
    const foundSkillIdx =
      savedSkillId > 0 ? this.actorSkills.findIndex((s) => s.id === savedSkillId) : -1;
    this.skillWindow.index =
      this.actorSkills.length > 0 ? (foundSkillIdx >= 0 ? foundSkillIdx : 0) : -1;
    this.helpWindow.visible = true;
    this.skillWindow.updateHelp();
  }

  private openItemSelect(): void {
    // [B13] Battle item list stays filtered to battle-usable RPGItems (`048_Window_Item.rb:24`)
    this.partyItems = this.manager.runtime
      .getItems()
      .filter((e) => e.item.occasion === 0 || e.item.occasion === 1);
    this.itemWindow.itemMax = this.partyItems.length;
    const rows = Math.max(1, Math.ceil(this.partyItems.length / 2));
    this.itemWindow.createContents(
      this.itemWindow.width - 32,
      Math.max(this.itemWindow.height - 32, rows * WLH),
    );
    this.itemWindow.contents.clear();
    for (let i = 0; i < this.partyItems.length; i++) {
      const { item, count } = this.partyItems[i]!;
      const rect = this.itemWindow.itemRect(i);
      this.itemWindow.drawItemName(item, rect.x, rect.y, true, rect.width - 40);
      this.itemWindow.contents.font.color = this.itemWindow.normalColor();
      this.itemWindow.contents.drawText(rect.x, rect.y, rect.width - 4, WLH, `:${count}`, 2);
    }
    this.phase = 'item_select';
    this.actorCommandWindow.active = false;
    this.itemWindow.visible = true;
    this.itemWindow.active = true;
    const savedItemId = this.manager.runtime.getLastItemId?.() ?? 0;
    const foundItemIdx =
      savedItemId > 0 ? this.partyItems.findIndex((e) => e.item.id === savedItemId) : -1;
    this.itemWindow.index =
      this.partyItems.length > 0 ? (foundItemIdx >= 0 ? foundItemIdx : 0) : -1;
    this.helpWindow.visible = true;
    this.itemWindow.updateHelp();
  }

  private aliveEnemies(): RuntimeEnemyAdapter[] {
    return this.battle.enemies.filter((e) => e.exist && !e.dead && !e.hidden);
  }

  private openEnemyTarget(): void {
    const alive = this.aliveEnemies();
    this.targetEnemyWindow.itemMax = Math.max(1, alive.length);
    this.targetEnemyWindow.contents.clear();
    this.targetEnemyWindow.contents.font.color = this.targetEnemyWindow.normalColor();
    for (let i = 0; i < alive.length; i++) {
      const r = this.targetEnemyWindow.itemRect(i);
      this.targetEnemyWindow.contents.drawText(r.x + 4, r.y, r.width - 8, WLH, alive[i]!.name);
    }
    // [086_Scene_Battle.rb:328-334] TargetEnemy occupies left 0..416; ActorCommand stays visible on right 416..544
    this.infoViewportOx = 128;
    this.syncInfoViewportPositions();
    this.phase = 'target_enemy';
    this.actorCommandWindow.active = false;
    this.skillWindow.active = false;
    this.itemWindow.active = false;
    this.targetActorWindow.visible = false;
    this.targetActorWindow.active = false;
    this.targetEnemyWindow.visible = true;
    this.targetEnemyWindow.active = true;
    this.targetEnemyWindow.index = 0;
  }

  private openActorTarget(): void {
    this.drawBattleStatusRows(this.targetActorWindow);
    // [086_Scene_Battle.rb:367-375] TargetActor (Window_BattleStatus) occupies left 0..416; ActorCommand stays on right 416..544
    this.infoViewportOx = 128;
    this.syncInfoViewportPositions();
    this.phase = 'target_actor';
    this.actorCommandWindow.active = false;
    this.skillWindow.active = false;
    this.itemWindow.active = false;
    this.targetEnemyWindow.visible = false;
    this.targetEnemyWindow.active = false;
    this.targetActorWindow.visible = true;
    this.targetActorWindow.active = true;
    this.targetActorWindow.index = 0;
  }

  private cancelTargetSelection(): void {
    this.targetEnemyWindow.visible = false;
    this.targetEnemyWindow.active = false;
    this.targetActorWindow.visible = false;
    this.targetActorWindow.active = false;
    if (this.pendingKind === 'skill' && this.skillWindow.visible) {
      this.phase = 'skill_select';
      this.skillWindow.active = true;
      this.helpWindow.visible = true;
      this.skillWindow.updateHelp();
    } else if (this.pendingKind === 'item' && this.itemWindow.visible) {
      this.phase = 'item_select';
      this.itemWindow.active = true;
      this.helpWindow.visible = true;
      this.itemWindow.updateHelp();
    } else {
      this.phase = 'actor_command';
      this.actorCommandWindow.active = true;
    }
  }

  private startTurnExecution(): void {
    this.phase = 'executing';
    this.infoViewportVisible = false;
    this.infoViewportOx = 0;
    this.syncInfoViewportPositions();
    this.partyCommandWindow.active = false;
    this.actorCommandWindow.active = false;
    this.targetEnemyWindow.visible = false;
    this.targetEnemyWindow.active = false;
    this.targetActorWindow.visible = false;
    this.targetActorWindow.active = false;
    this.skillWindow.visible = false;
    this.skillWindow.active = false;
    this.itemWindow.visible = false;
    this.itemWindow.active = false;
    this.helpWindow.visible = false;
    this.statusWindow.index = -1;
    this.messageWindow.visible = true;
    this.messageWindow.pause = false;
    this.messageWindow.clear();
    if (this.battle.beginTurn && this.battle.stepAction) {
      this.battle.beginTurn();
      this.stepQueue = [];
      this.turnStepping = true;
      this.turnEndPending = false;
    } else {
      this.stepQueue = this.battle.executeTurn();
      this.turnStepping = false;
      this.turnEndPending = false;
    }
    this.waitFrames = 0;
  }

  private paginateLines(lines: string[]): string[][] {
    const pages: string[][] = [];
    for (let i = 0; i < lines.length; i += 4) {
      pages.push(lines.slice(i, i + 4));
    }
    return pages.length > 0 ? pages : [['']];
  }

  private showNextEndPage(): void {
    const page = this.endPages.shift();
    if (!page) {
      this.waitingForKey = false;
      this.messageWindow.pause = false;
      if (this.phase === 'intro') {
        this.messageWindow.clear();
        this.enterPartyCommand();
      } else if (this.phase === 'escape_success') {
        this.finishBattle(1);
      } else if (this.phase === 'victory') {
        this.finishBattle(0);
      } else if (this.phase === 'defeat') {
        this.finishBattle(2);
      }
      return;
    }
    this.messageWindow.clear();
    for (const line of page) {
      if (line) this.messageWindow.addInstantText(line);
    }
    this.waitingForKey = true;
    this.messageWindow.pause = true;
    this.waitFrames = 12;
  }

  private triggerVictory(): void {
    this.phase = 'victory';
    this.infoViewportVisible = false;
    this.infoViewportOx = 0;
    this.syncInfoViewportPositions();
    this.statusWindow.index = -1;
    this.messageWindow.visible = true;
    this.messageWindow.clear();

    // [092] KGC_ContinueBGM victory audio rules (`092_ＢＧＭ継続.rb:77-87`)
    const rt = this.manager.runtime;
    const battleEndMe = rt.getBattleEndMe();
    if (battleEndMe && battleEndMe.name) {
      this.manager.audio.stopBgm();
      void this.manager.audio.playMe(battleEndMe);
    }
    const mapBgm = rt.getMapBgm();
    const mapBgs = rt.getMapBgs();
    if (mapBgm.name && !audioFilesEqual(this.manager.audio.getLastBgm(), mapBgm)) {
      void this.manager.audio.playBgm(mapBgm);
    }
    if (mapBgs.name) {
      void this.manager.audio.playBgs(mapBgs);
    }

    // [B3] Paginate victory reward lines (4 per page) and wait for confirm/cancel/click!
    const lines = this.battle.processVictoryRewards();
    this.endPages = this.paginateLines(lines);
    this.showNextEndPage();
  }

  private triggerDefeat(): void {
    this.phase = 'defeat';
    this.infoViewportVisible = false;
    this.infoViewportOx = 0;
    this.syncInfoViewportPositions();
    this.statusWindow.index = -1;
    this.messageWindow.visible = true;
    const rt = this.manager.runtime;
    this.endPages = this.paginateLines([rt.tTerm('vocab.defeat', 'パーティは戦いに敗れた。')]);
    this.showNextEndPage();
  }

  private finishBattle(result: 0 | 1 | 2): void {
    this.phase = 'ending';
    this.waitingForKey = false;
    this.messageWindow.pause = false;
    this.battle.endBattle(result);
    if (result === 2 && !this.canLose) {
      void this.manager.goto(new SceneGameover(), 20);
      return;
    }
    const rt = this.manager.runtime;
    const mapBgm = rt.getMapBgm();
    const mapBgs = rt.getMapBgs();
    if (mapBgm.name) void this.manager.audio.playBgm(mapBgm);
    if (mapBgs.name) void this.manager.audio.playBgs(mapBgs);
    this.manager.returnScene(20);
  }

  private applyStepPresentation(next: BattleTurnStepResult): void {
    if (next.contextKeys && next.contextKeys.length > 0) {
      this.notifyBattleContext(next.contextKeys);
    }
    // [B4] Clear BattleMessage at action start / per-target page so lines never overflow!
    if (next.clearBefore) {
      this.messageWindow.clear();
    }
    for (const line of next.messages) {
      this.messageWindow.addInstantText(line);
    }
    if (next.soundIndex !== undefined) {
      const s = this.manager.runtime.db.system.sounds[next.soundIndex];
      if (s) void this.manager.audio.playSe(s);
    }
    // [B5] Play semantic battle SFX, enemy blink/collapse, and actor-damage screen shake!
    if (next.sfx) {
      for (const kind of next.sfx) {
        playBattleStepSfx(this.manager.sound, kind);
      }
    }
    if (next.blinkEnemyIndices) {
      for (const idx of next.blinkEnemyIndices) {
        const enemy = this.battle.enemies[idx];
        if (enemy) enemy.blink = true;
      }
    }
    if (next.collapseEnemyIndices) {
      for (const idx of next.collapseEnemyIndices) {
        const enemy = this.battle.enemies[idx];
        if (enemy) enemy.collapse = true;
      }
    }
    if (next.shakeScreen) {
      this.battle.startScreenShake?.(5, 5, 10);
    }

    // [B6 & 094 SNF] Staggered target animation playback (14f gap on AOE & multi-hit same target, never fast-forwarded!)
    if (next.animationId && next.animationId > 0) {
      this.pendingAnimQueue = [];
      this.animGapTimer = 0;
      const gap = this.scaledWait(SNF_ANIMATION_WAIT);
      const enqueuePass = (aid: number, mirror: boolean) => {
        const anim = this.manager.runtime.getAnimation(aid);
        if (!anim) return;
        const isScreen = anim.position === 3 || next.animationTargetType === 'screen';
        if (isScreen && SNF_LIGHTANIME) {
          this.pendingAnimQueue.push({
            targetType: 'screen',
            targetIndex: 0,
            animationId: aid,
            mirror,
            gapFrames: gap,
          });
          return;
        }
        const rawIndices =
          next.animationTargetIndices && next.animationTargetIndices.length > 0
            ? next.animationTargetIndices
            : [0];
        const targetList = SNF_SEQUENCEANIME ? rawIndices : Array.from(new Set(rawIndices));
        const tType = isScreen
          ? 'screen'
          : next.animationTargetType === 'actor'
            ? 'actor'
            : 'enemy';
        for (const idx of targetList) {
          this.pendingAnimQueue.push({
            targetType: tType,
            targetIndex: idx,
            animationId: aid,
            mirror,
            gapFrames: gap,
          });
        }
      };

      enqueuePass(next.animationId, Boolean(next.animationMirror));
      if (next.secondaryAnimationId && next.secondaryAnimationId > 0) {
        enqueuePass(next.secondaryAnimationId, true);
      }

      const first = this.pendingAnimQueue.shift();
      if (first) {
        this.triggerSingleQueuedAnimation(first);
        this.animGapTimer = first.gapFrames;
      }
      this.waitingForAnimation = Boolean(next.waitForAnimation);
      this.waitFrames = next.waitForAnimation
        ? this.scaledWait(SNF_ANIMATION_WAIT)
        : this.scaledWait(next.waitFrames ?? SNF_ANIMATION_WAIT);
    } else {
      this.pendingAnimQueue = [];
      this.animGapTimer = 0;
      this.waitingForAnimation = Boolean(next.waitForAnimation);
      this.waitFrames = this.scaledWait(next.waitFrames ?? 24);
    }
    if (!next.waitForAnimation) {
      this.refreshBattleStatus();
    }
  }

  private triggerSingleQueuedAnimation(item: {
    targetType: 'enemy' | 'actor' | 'screen';
    targetIndex: number;
    animationId: number;
    mirror: boolean;
  }): void {
    const anim = this.manager.runtime.getAnimation(item.animationId);
    if (!anim) return;
    if (item.targetType === 'screen' || anim.position === 3) {
      this.partyAnimSprite.useSprite = true;
      this.partyAnimSprite.startAnimation(anim, item.mirror);
    } else if (item.targetType === 'actor') {
      // [039_Spriteset_Battle.rb:75-81 & 033_Sprite_Base.rb:60] Each actor has an independent SpriteBase so
      // staggered AOE never restarts/cuts off earlier actors' SE timings; suppress duplicate overlapping cell visuals!
      const slot = this.actorAnimSprites[item.targetIndex] ?? this.actorAnimSprites[0]!;
      const alreadyShowingVisual = this.actorAnimSprites.some(
        (s) => s !== slot && s.activeAnimationId === anim.id && s.isRenderingCells,
      );
      slot.useSprite = !alreadyShowingVisual;
      slot.startAnimation(anim, item.mirror);
    } else {
      const enemy = this.battle.enemies[item.targetIndex];
      if (enemy) {
        enemy.animationId = item.animationId;
        enemy.animationMirror = item.mirror;
      }
    }
  }

  private isAnyBattleAnimationPlaying(): boolean {
    if (this.partyAnimSprite?.isAnimating()) return true;
    if (this.actorAnimSprites.some((sp) => sp.isAnimating())) return true;
    if (this.enemySprites.some((sp) => sp.isAnimating())) return true;
    if (this.battle.enemies.some((e) => (e.animationId ?? 0) > 0)) return true;
    return false;
  }

  private advanceQueuedSteps(forcedOnly = false): void {
    const fast = this.manager.input.press('C') || this.manager.input.press('A');
    if (this.waitingForAnimation) {
      // [086_Scene_Battle.rb:917-925 & 094 SNF] Staggered target triggers + full animation wait (never fast-forwarded)!
      if (this.pendingAnimQueue.length > 0) {
        if (this.animGapTimer > 0) {
          this.animGapTimer -= 1;
        }
        if (this.animGapTimer <= 0) {
          const nextAnim = this.pendingAnimQueue.shift()!;
          this.triggerSingleQueuedAnimation(nextAnim);
          this.animGapTimer = nextAnim.gapFrames;
        }
        return;
      }
      if (this.animGapTimer > 0) {
        this.animGapTimer -= 1;
        return;
      }
      if (this.waitFrames > 0) {
        this.waitFrames -= 1;
      }
      if (this.waitFrames > 0 || this.isAnyBattleAnimationPlaying()) {
        return;
      }
      this.waitingForAnimation = false;
    } else if (this.waitFrames > 0) {
      this.waitFrames -= fast ? 3 : 1;
      return;
    }

    if (forcedOnly) {
      const next = this.stepQueue.shift();
      if (!next) {
        this.forcedActionRunning = false;
        return;
      }
      this.applyStepPresentation(next);
      return;
    }

    while (
      this.stepQueue.length === 0 &&
      this.phase === 'executing' &&
      this.turnStepping &&
      this.battle.stepAction
    ) {
      this.battle.setupBattleEvent?.();
      if (this.battle.isEventRunning?.()) {
        return;
      }
      const midOutcome = this.battle.checkOutcome();
      if (midOutcome !== 'ongoing') {
        this.turnStepping = false;
        this.turnEndPending = false;
        break;
      }
      const res = this.battle.stepAction();
      if (!res.more) {
        this.turnStepping = false;
        this.turnEndPending = true;
      }
      const produced = res.steps && res.steps.length > 0 ? res.steps : res.step ? [res.step] : [];
      if (produced.length > 0) {
        this.stepQueue.push(...produced);
        break;
      }
      if (!res.more && this.battle.isEventRunning?.()) {
        return;
      }
    }

    const next = this.stepQueue.shift();
    if (!next) {
      this.battle.setupBattleEvent?.();
      if (this.battle.isEventRunning?.()) {
        return;
      }
      if (this.phase === 'executing' && !this.turnStepping && this.turnEndPending) {
        this.turnEndPending = false;
        if (this.battle.checkOutcome() === 'ongoing') {
          this.battle.setupTurnEndBattleEvent?.();
          if (this.battle.isEventRunning?.()) {
            return;
          }
        }
      }
      if (this.phase === 'intro') {
        this.enterPartyCommand();
      } else if (this.phase === 'immobilized_intro') {
        this.enterActorCommand(0);
      } else if (this.phase === 'executing') {
        const outcome = this.battle.checkOutcome();
        if (outcome === 'victory') {
          this.triggerVictory();
        } else if (outcome === 'defeat') {
          this.triggerDefeat();
        } else if (outcome === 'abort') {
          this.finishBattle(1);
        } else {
          this.enterPartyCommand();
        }
      }
      return;
    }

    this.applyStepPresentation(next);
  }

  public override update(): void {
    this.waveTick = (this.waveTick + 1) | 0;
    // [B8] Tick system timer during battle (`086_Scene_Battle.rb:124`)
    this.manager.runtime.tickSystemTimer?.();

    // [086_Scene_Battle.rb:161-173] Pause troop event interpreter while a command_339 forced action is still playing out!
    this.battle.update(!this.forcedActionRunning);
    for (const sp of this.enemySprites) sp.update();
    this.partyAnimSprite.update();
    for (const asp of this.actorAnimSprites) asp.update();
    for (const ps of this.pictureSprites) ps.update();

    this.messageWindow.update();
    this.updateInfoViewport();
    this.statusWindow.update();
    this.partyCommandWindow.update();
    this.actorCommandWindow.update();
    this.targetEnemyWindow.update();
    this.targetActorWindow.update();
    this.skillWindow.update();
    this.itemWindow.update();
    this.helpWindow.update();

    const snap = this.manager.input.toWindowSnapshot();
    this.eventMessageWindow.updateMessageState(this.manager.runtime.message, snap);

    // [A3] Execute command_339 (Force Action) BEFORE blocking on `isEventRunning()` so troop events never deadlock!
    if (this.forcedActionRunning) {
      this.advanceQueuedSteps(true);
      if (!this.forcedActionRunning) {
        this.messageWindow.clear();
        if (this.battle.isEventRunning?.() || this.manager.runtime.message.visible) {
          this.messageWindow.visible = false;
        }
      }
      return;
    }
    if (
      this.battle.hasForcingBattler?.() &&
      this.stepQueue.length === 0 &&
      this.waitFrames <= 0 &&
      !this.manager.runtime.message.visible &&
      this.eventMessageWindow.openness === 0
    ) {
      const forced = this.battle.stepForcedAction?.();
      const forcedSteps = Array.isArray(forced) ? forced : forced ? [forced] : [];
      if (forcedSteps.length > 0) {
        this.messageWindow.visible = true;
        this.stepQueue.push(...forcedSteps);
        this.forcedActionRunning = true;
        this.advanceQueuedSteps(true);
        return;
      }
    }

    if (this.battle.isEventRunning?.() || this.eventMessageWindow.openness > 0) {
      return;
    }

    // [008_Game_System.rb:71 & 086_Scene_Battle.rb:99-100] Check abort AND win/loss immediately after events / forced actions!
    if (this.phase !== 'ending' && this.battle.checkOutcome() === 'abort') {
      this.manager.runtime.consumeNextScene();
      this.finishBattle(1);
      return;
    }
    if (
      this.phase !== 'intro' &&
      this.phase !== 'escape_success' &&
      this.phase !== 'victory' &&
      this.phase !== 'defeat' &&
      this.phase !== 'ending' &&
      this.stepQueue.length === 0 &&
      !this.waitingForAnimation &&
      this.waitFrames <= 0
    ) {
      const immediateOutcome = this.battle.checkOutcome();
      if (immediateOutcome === 'victory') {
        this.triggerVictory();
        return;
      }
      if (immediateOutcome === 'defeat') {
        this.triggerDefeat();
        return;
      }
    }

    if (this.phase === 'pre_command_event') {
      this.enterPartyCommand();
      return;
    }

    // [B3 & #1030 10/11] Intro / EscapeSuccess / Victory / Defeat key-press pagination wait
    if (
      this.phase === 'intro' ||
      this.phase === 'escape_success' ||
      this.phase === 'victory' ||
      this.phase === 'defeat'
    ) {
      if (this.waitFrames > 0) {
        this.waitFrames -= 1;
        return;
      }
      if (this.waitingForKey && (snap.confirm || snap.cancel || snap.pointerClicked)) {
        if (this.phase !== 'intro' && this.phase !== 'escape_success') {
          this.manager.sound.playDecision();
        }
        this.showNextEndPage();
      }
      return;
    }

    if (this.phase === 'immobilized_intro' || this.phase === 'executing') {
      this.advanceQueuedSteps(false);
      return;
    }

    if (this.phase === 'party_command') {
      const clicked = this.partyCommandWindow.processInput(snap);
      if (snap.confirm || clicked) {
        if (this.partyCommandWindow.index === 0) {
          this.manager.sound.playDecision();
          this.beginActorSelectionOrImmobilized();
        } else {
          if (!this.battle.canEscape) {
            this.manager.sound.playBuzzer();
            return;
          }
          this.manager.sound.playDecision();
          const res = this.battle.attemptEscape();
          this.infoViewportVisible = false;
          this.infoViewportOx = 0;
          this.syncInfoViewportPositions();
          this.partyCommandWindow.active = false;
          this.statusWindow.index = -1;
          this.messageWindow.visible = true;
          this.messageWindow.clear();
          this.manager.sound.playEscape();
          if (res.escaped) {
            this.phase = 'escape_success';
            this.endPages = this.paginateLines(res.messages);
            this.showNextEndPage();
          } else {
            // [B1] Failed Escape -> enemies immediately execute their turn!
            this.stepQueue = res.messages.map((m, idx) => ({
              messages: [m],
              clearBefore: idx === 0,
              waitFrames: 26,
            }));
            this.battle.beginEnemyOnlyTurn?.();
            this.turnStepping = true;
            this.turnEndPending = false;
            this.phase = 'executing';
          }
        }
      }
      return;
    }

    if (this.phase === 'actor_command') {
      const clicked = this.actorCommandWindow.processInput(snap);
      const members = this.manager.runtime.getPartyMembers();
      const actor = members[this.activeActorIndex];
      if (!actor) {
        this.startTurnExecution();
        return;
      }
      if (snap.cancel) {
        this.manager.sound.playCancel();
        // [B7] Scan backwards skipping non-inputable actors (`086_Scene_Battle#prior_actor`)
        this.priorActorCommand();
      } else if (snap.confirm || clicked) {
        const idx = this.actorCommandWindow.index;
        this.manager.sound.playDecision();
        if (idx === 0) {
          this.pendingKind = 'attack';
          this.openEnemyTarget();
        } else if (idx === 1) {
          this.openSkillSelect(actor);
        } else if (idx === 2) {
          this.battle.setActorAction(this.activeActorIndex, { kind: 'guard', targetIndex: 0 });
          this.enterActorCommand(this.activeActorIndex + 1);
        } else if (idx === 3) {
          this.openItemSelect();
        }
      }
      return;
    }

    if (this.phase === 'skill_select') {
      const clicked = this.skillWindow.processInput(snap);
      const clickedOutside =
        snap.pointerClicked &&
        !this.skillWindow.containsPoint(snap.pointerX, snap.pointerY);
      const actor = this.manager.runtime.getPartyMembers()[this.activeActorIndex];
      if (snap.cancel || clickedOutside) {
        this.manager.sound.playCancel();
        this.enterActorCommand(this.activeActorIndex);
      } else if (snap.pointerClicked && this.actorSkills.length === 0) {
        this.manager.sound.playBuzzer();
      } else if ((snap.confirm || clicked) && actor) {
        const sk = this.actorSkills[this.skillWindow.index];
        if (!sk || !actor.canUseSkill(sk)) {
          this.manager.sound.playBuzzer();
          return;
        }
        this.manager.sound.playDecision();
        this.pendingKind = 'skill';
        this.pendingSkill = sk;
        if (sk.scope === 1 || sk.scope === 3 || sk.scope === 4) {
          this.openEnemyTarget();
        } else if (sk.scope === 7 || sk.scope === 9) {
          this.openActorTarget();
        } else {
          this.battle.setActorAction(this.activeActorIndex, {
            kind: 'skill',
            skillId: sk.id,
            targetIndex: 0,
            targetIsActor: sk.scope >= 7,
          });
          this.enterActorCommand(this.activeActorIndex + 1);
        }
      }
      return;
    }

    if (this.phase === 'item_select') {
      const clicked = this.itemWindow.processInput(snap);
      const clickedOutside =
        snap.pointerClicked &&
        !this.itemWindow.containsPoint(snap.pointerX, snap.pointerY);
      if (snap.cancel || clickedOutside) {
        this.manager.sound.playCancel();
        this.enterActorCommand(this.activeActorIndex);
      } else if (snap.pointerClicked && this.partyItems.length === 0) {
        this.manager.sound.playBuzzer();
      } else if (snap.confirm || clicked) {
        const entry = this.partyItems[this.itemWindow.index];
        if (!entry) {
          this.manager.sound.playBuzzer();
          return;
        }
        this.manager.sound.playDecision();
        this.pendingKind = 'item';
        this.pendingItem = entry.item;
        if (entry.item.scope === 1 || entry.item.scope === 3 || entry.item.scope === 4) {
          this.openEnemyTarget();
        } else if (entry.item.scope === 7 || entry.item.scope === 9) {
          this.openActorTarget();
        } else {
          this.battle.setActorAction(this.activeActorIndex, {
            kind: 'item',
            itemId: entry.item.id,
            targetIndex: 0,
            targetIsActor: entry.item.scope >= 7,
          });
          this.enterActorCommand(this.activeActorIndex + 1);
        }
      }
      return;
    }

    if (this.phase === 'target_enemy') {
      const clicked = this.targetEnemyWindow.processInput(snap);
      const clickedOutside =
        snap.pointerClicked &&
        !this.targetEnemyWindow.containsPoint(snap.pointerX, snap.pointerY);
      const alive = this.aliveEnemies();
      if (snap.cancel || clickedOutside) {
        this.manager.sound.playCancel();
        this.cancelTargetSelection();
      } else if (snap.confirm || clicked) {
        const chosen = alive[this.targetEnemyWindow.index] ?? alive[0];
        if (!chosen) return;
        this.manager.sound.playDecision();
        this.battle.setActorAction(this.activeActorIndex, {
          kind: this.pendingKind,
          skillId: this.pendingSkill?.id,
          itemId: this.pendingItem?.id,
          targetIndex: chosen.index,
          targetIsActor: false,
        });
        this.enterActorCommand(this.activeActorIndex + 1);
      }
      return;
    }

    if (this.phase === 'target_actor') {
      const clicked = this.targetActorWindow.processInput(snap);
      const clickedOutside =
        snap.pointerClicked &&
        !this.targetActorWindow.containsPoint(snap.pointerX, snap.pointerY);
      if (snap.cancel || clickedOutside) {
        this.manager.sound.playCancel();
        this.cancelTargetSelection();
      } else if (snap.confirm || clicked) {
        this.manager.sound.playDecision();
        this.battle.setActorAction(this.activeActorIndex, {
          kind: this.pendingKind,
          skillId: this.pendingSkill?.id,
          itemId: this.pendingItem?.id,
          targetIndex: Math.max(0, this.targetActorWindow.index),
          targetIsActor: true,
        });
        this.enterActorCommand(this.activeActorIndex + 1);
      }
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    const shakeX = Math.round(this.battle.screen.shake);
    ctx.save();
    ctx.translate(shakeX, 0);

    // 1. Battleback
    const bbCanvas = this.battleback?.getCanvas();
    if (bbCanvas) {
      const sway = Math.sin(this.waveTick * 0.04) * 4;
      ctx.drawImage(bbCanvas, sway - 4, 0, RGSS_WIDTH + 8, RGSS_HEIGHT);
    } else {
      const grad = ctx.createLinearGradient(0, 0, 0, RGSS_HEIGHT);
      grad.addColorStop(0, '#101830');
      grad.addColorStop(1, '#261a38');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    }

    // 2. BattleFloor
    const floorCanvas = this.manager.vfs.getBitmapSync('Graphics/System', 'BattleFloor').getCanvas();
    if (floorCanvas) {
      ctx.save();
      ctx.globalAlpha = 0.5;
      ctx.drawImage(floorCanvas, 0, 192, RGSS_WIDTH, 224);
      ctx.restore();
    }

    // 3. Enemy battlers + VX_SP1 animations
    for (const sp of this.enemySprites) {
      sp.render(ctx);
      sp.renderAnimationOverlay(ctx);
    }

    // 4. [B6 & 039_Spriteset_Battle.rb] Party / Screen animation overlays
    this.partyAnimSprite.renderAnimationOverlay(ctx);
    for (const asp of this.actorAnimSprites) asp.renderAnimationOverlay(ctx);

    ctx.restore();

    // 5. [039_Spriteset_Battle.rb:88] Viewport 1 Tone BEFORE Viewport 2 Pictures; Flash & Brightness AFTER Pictures!
    const toneOnly: ScreenEffectState = {
      tone: this.battle.screen.tone,
      flashColor: ZERO_COLOR,
      shake: 0,
      brightness: 255,
    };
    renderScreenEffects(ctx, toneOnly);
    for (const ps of this.pictureSprites) ps.render(ctx);
    const flashAndFade: ScreenEffectState = {
      tone: ZERO_TONE,
      flashColor: this.battle.screen.flashColor,
      shake: 0,
      brightness: this.battle.screen.brightness,
    };
    renderScreenEffects(ctx, flashAndFade);

    // 6. [B8] Timer HUD
    renderTimerOverlay(ctx, this.manager.runtime.getTimerState?.());

    // 7. Battle UI windows (`086_Scene_Battle.rb` @info_viewport clipping + non-overlapping target selection)
    this.helpWindow.render(ctx);
    this.skillWindow.render(ctx);
    this.itemWindow.render(ctx);
    if (
      this.infoViewportVisible &&
      !this.manager.runtime.message.visible &&
      this.eventMessageWindow.openness === 0
    ) {
      const clipLeft = this.targetEnemyWindow.visible || this.targetActorWindow.visible ? 416 : 0;
      ctx.save();
      ctx.beginPath();
      ctx.rect(clipLeft, 288, RGSS_WIDTH - clipLeft, 128);
      ctx.clip();
      this.statusWindow.render(ctx);
      this.partyCommandWindow.render(ctx);
      this.actorCommandWindow.render(ctx);
      ctx.restore();
    }
    this.targetEnemyWindow.render(ctx);
    this.targetActorWindow.render(ctx);
    this.messageWindow.render(ctx);
    this.eventMessageWindow.render(ctx);
  }

  public override terminate(): void {
    this.battleback?.dispose();
    this.backgroundSnapshot?.dispose();
    this.messageWindow?.dispose();
    this.eventMessageWindow?.dispose();
    this.statusWindow?.dispose();
    this.partyCommandWindow?.dispose();
    this.actorCommandWindow?.dispose();
    this.targetEnemyWindow?.dispose();
    this.targetActorWindow?.dispose();
    this.skillWindow?.dispose();
    this.itemWindow?.dispose();
    this.helpWindow?.dispose();
  }
}

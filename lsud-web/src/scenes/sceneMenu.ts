import type { LocaleCode } from '../i18n/types';
import { Rect, type RPGArmor, type RPGItem, type RPGSkill, type RPGWeapon } from '../rvdata/types';
import { RGSS_HEIGHT, RGSS_WIDTH } from '../render/bitmap';
import {
  WindowBase,
  WindowCommand,
  WindowGold,
  WindowHelp,
  type WindowInputSnapshot,
  WindowSelectable,
  WLH,
} from '../render/windowVx';
import type { RuntimeActorAdapter } from './runtimeBridge';
import { SceneBase } from './sceneManager';
import { SceneFile } from './sceneFile';
import { SceneMap } from './sceneMap';
import { SceneShutdown } from './sceneShop';

class WindowMenuStatus extends WindowSelectable {
  private actors: RuntimeActorAdapter[] = [];

  constructor(x: number, y: number, assets: WindowBase['assets']) {
    super(x, y, 384, RGSS_HEIGHT, assets);
    this.itemHeight = 96;
    this.active = false;
    this.index = -1;
  }

  public refresh(
    actors: RuntimeActorAdapter[],
    labels: { lv: string; hp: string; mp: string },
  ): void {
    this.actors = actors;
    this.itemMax = actors.length;
    this.createContents(this.width - 32, Math.max(this.height - 32, this.itemMax * 96));
    this.contents.clear();
    for (let i = 0; i < actors.length; i++) {
      const actor = actors[i]!;
      const baseY = i * 96;
      const x = 104;
      const y = baseY + Math.floor(WLH / 2);
      this.drawFace(actor.faceName, actor.faceIndex, 2, baseY + 2, 92);
      this.drawActorName(actor, x, y);
      this.drawActorClass(actor, x + 120, y);
      this.drawActorLevel(actor, x, y + WLH, labels.lv);
      this.drawActorState(actor, x, y + WLH * 2);
      // [047_Window_MenuStatus.rb:27-35] Both HP & MP at x=224, width=120 so cur/max renders cleanly!
      this.drawActorHp(actor, x + 120, y + WLH, 120, labels.hp);
      this.drawActorMp(actor, x + 120, y + WLH * 2, 120, labels.mp);
    }
  }

  public getSelectedActor(): RuntimeActorAdapter | null {
    return this.actors[this.index] ?? null;
  }

  /** `047_Window_MenuStatus.rb:45-49`: `index >= 100` frames self row; `99` (`itemMax..99`) frames all party members! */
  public override updateCursor(): void {
    if (this._index < 0 || this.itemMax <= 0) {
      this.cursorRect.empty();
    } else if (this._index < this.itemMax) {
      this.cursorRect.set(new Rect(0, this._index * 96, this.contents.width, 96));
    } else if (this._index >= 100) {
      this.cursorRect.set(new Rect(0, (this._index - 100) * 96, this.contents.width, 96));
    } else {
      this.setTopRow(0);
      this.cursorRect.set(new Rect(0, 0, this.contents.width, this.itemMax * 96));
    }
  }

  public override processInput(input: WindowInputSnapshot): boolean {
    if (!this.active || !this.visible || this.itemMax <= 0) return false;
    if (this._index >= this.itemMax) {
      return input.pointerClicked && this.hitTestPointer(input.pointerX, input.pointerY) >= 0;
    }
    return super.processInput(input);
  }
}

/**
 * `076_Scene_Menu.rb`
 */
export class SceneMenu extends SceneBase {
  private commandWindow!: WindowCommand;
  private goldWindow!: WindowGold;
  private statusWindow!: WindowMenuStatus;
  private selectingActorFor: 'skill' | 'equip' | 'status' | null = null;

  public override start(): void {
    const rt = this.manager.runtime;
    // [C6] Clear stale item/skill/equip annotations upon entering Menu
    rt.i18n?.notifyActiveContext([], rt.map.mapId);
    const terms = rt.db.system.terms;
    const cmds = [
      rt.tTerm('terms.item', terms.item || 'アイテム'),
      rt.tTerm('terms.skill', terms.skill || 'スキル'),
      rt.tTerm('terms.equip', terms.equip || '装備'),
      rt.tTerm('terms.status', terms.status || 'ステータス'),
      rt.tTerm('terms.save', terms.save || 'セーブ'),
      rt.tTerm('terms.game_end', terms.game_end || 'ゲーム終了'),
    ];
    this.commandWindow = new WindowCommand(160, cmds, this.manager.windowAssets);
    this.commandWindow.onPlayCursor = () => this.manager.sound.playCursor();

    this.goldWindow = new WindowGold(0, 360, this.manager.windowAssets);
    this.statusWindow = new WindowMenuStatus(160, 0, this.manager.windowAssets);
    this.statusWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.refreshAll();
  }

  // [B14] Refresh party HP/MP, gold, command enabled states, and clear stale annotations on return!
  public override onResume(): void {
    const rt = this.manager.runtime;
    rt.i18n?.notifyActiveContext([], rt.map.mapId);
    this.refreshAll();
    // Auto-save any item, skill, or equipment changes immediately on return to menu (#1674, #1676)
    this.manager.triggerCleanAutoSave?.({ reason: 'menu', immediate: true });
  }

  private refreshAll(): void {
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    const hasParty = rt.getPartyMembers().length > 0;
    this.commandWindow.setEnabled(0, hasParty);
    this.commandWindow.setEnabled(1, hasParty);
    this.commandWindow.setEnabled(2, hasParty);
    this.commandWindow.setEnabled(3, hasParty);
    this.commandWindow.setEnabled(4, !rt.isSaveDisabled());

    this.goldWindow.refresh(rt.getGold(), rt.tTerm('terms.gold', terms.gold || 'G'));
    this.statusWindow.refresh(rt.getPartyMembers(), {
      lv: rt.tTerm('terms.level_a', terms.level_a || 'Lv'),
      hp: rt.tTerm('terms.hp_a', terms.hp_a || 'HP'),
      mp: rt.tTerm('terms.mp_a', terms.mp_a || 'MP'),
    });
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    this.commandWindow.commands = [
      rt.tTerm('terms.item', terms.item || 'アイテム'),
      rt.tTerm('terms.skill', terms.skill || 'スキル'),
      rt.tTerm('terms.equip', terms.equip || '装備'),
      rt.tTerm('terms.status', terms.status || 'ステータス'),
      rt.tTerm('terms.save', terms.save || 'セーブ'),
      rt.tTerm('terms.game_end', terms.game_end || 'ゲーム終了'),
    ];
    this.commandWindow.refresh();
    this.refreshAll();
  }

  public override update(): void {
    this.commandWindow.update();
    this.goldWindow.update();
    this.statusWindow.update();

    const snap = this.manager.input.toWindowSnapshot();

    if (this.selectingActorFor) {
      const clicked = this.statusWindow.processInput(snap);
      if (snap.cancel) {
        this.manager.sound.playCancel();
        this.selectingActorFor = null;
        this.statusWindow.active = false;
        this.statusWindow.index = -1;
        this.commandWindow.active = true;
      } else if (snap.confirm || clicked) {
        const actorIdx = Math.max(0, this.statusWindow.index);
        this.manager.runtime.setLastActorIndex?.(actorIdx);
        const mode = this.selectingActorFor;
        this.selectingActorFor = null;
        this.statusWindow.active = false;
        this.statusWindow.index = -1;
        this.commandWindow.active = true;
        this.manager.sound.playDecision();
        if (mode === 'skill') void this.manager.call(new SceneSkill(actorIdx), 10);
        else if (mode === 'equip') void this.manager.call(new SceneEquip(actorIdx), 10);
        else if (mode === 'status') void this.manager.call(new SceneStatus(actorIdx), 10);
      }
      return;
    }

    const clicked = this.commandWindow.processInput(snap);
    if (snap.cancel) {
      this.manager.sound.playCancel();
      this.manager.returnScene(10);
    } else if (snap.confirm || clicked) {
      const idx = this.commandWindow.index;
      if (!this.commandWindow.isEnabled(idx)) {
        this.manager.sound.playBuzzer();
        return;
      }
      this.manager.sound.playDecision();
      if (idx === 0) {
        void this.manager.call(new SceneItem(), 10);
      } else if (idx === 1 || idx === 2 || idx === 3) {
        this.selectingActorFor = idx === 1 ? 'skill' : idx === 2 ? 'equip' : 'status';
        this.commandWindow.active = false;
        this.statusWindow.active = true;
        const maxActorIdx = Math.max(0, this.manager.runtime.getPartyMembers().length - 1);
        this.statusWindow.index = Math.min(this.manager.runtime.getLastActorIndex?.() ?? 0, maxActorIdx);
      } else if (idx === 4) {
        void this.manager.call(new SceneFile(true, false, false), 10);
      } else if (idx === 5) {
        void this.manager.call(new SceneEnd(), 10);
      }
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    // [C3] Blurred & dimmed map snapshot background (`073_Scene_Base`)
    this.manager.renderMenuBackground(ctx);
    this.commandWindow.render(ctx);
    this.goldWindow.render(ctx);
    this.statusWindow.render(ctx);
  }

  public override terminate(): void {
    this.commandWindow.dispose();
    this.goldWindow.dispose();
    this.statusWindow.dispose();
  }
}

/**
 * `077_Scene_Item.rb` + `048_Window_Item.rb`:
 * Lists ALL inventory (Items, Weapons, and Armors — Weapons/Armors shown disabled on map menu),
 * remembers `lastTargetIndex`, executes `scope === 0/11` immediately, and unwinds to `SceneMap`
 * whenever an item triggers a `common_event_id > 0`!
 */
export class SceneItem extends SceneBase {
  private helpWindow!: WindowHelp;
  private itemWindow!: WindowSelectable;
  private targetWindow!: WindowMenuStatus;
  private items: Array<{ kind: 0 | 1 | 2; item: RPGItem | RPGWeapon | RPGArmor; count: number }> = [];
  private selectingTarget = false;
  private activeItem: RPGItem | null = null;

  public override start(): void {
    this.helpWindow = new WindowHelp(this.manager.windowAssets);
    this.itemWindow = new WindowSelectable(0, 56, RGSS_WIDTH, RGSS_HEIGHT - 56, this.manager.windowAssets);
    this.itemWindow.columnMax = 2;
    this.itemWindow.helpWindow = this.helpWindow;
    this.itemWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.itemWindow.updateHelp = () => {
      const entry = this.items[this.itemWindow.index];
      this.helpWindow.setText(entry ? entry.item.description : '');
      const rt = this.manager.runtime;
      if (entry) {
        const tbl = entry.kind === 0 ? 'Items' : entry.kind === 1 ? 'Weapons' : 'Armors';
        rt.i18n?.notifyActiveContext([`DB:${tbl}:${entry.item.id}`], rt.map.mapId);
      } else {
        rt.i18n?.notifyActiveContext([], rt.map.mapId);
      }
    };

    this.targetWindow = new WindowMenuStatus(160, 0, this.manager.windowAssets);
    this.targetWindow.visible = false;
    this.targetWindow.active = false;
    this.targetWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.refreshItems(true);
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    this.refreshItems(false);
    if (this.selectingTarget) this.refreshTargetWindow();
  }

  private drawItemSlot(i: number): void {
    const entry = this.items[i];
    if (!entry) return;
    const rt = this.manager.runtime;
    const liveCount = rt.getItemNumber(entry.kind, entry.item.id);
    entry.count = liveCount;
    const rect = this.itemWindow.itemRect(i);
    this.itemWindow.contents.clearRect(rect.x, rect.y, rect.width, rect.height);
    const enabled = entry.kind === 0 && liveCount > 0 && rt.canUseItemOnMap(entry.item as RPGItem);
    this.itemWindow.drawItemName(entry.item, rect.x, rect.y, enabled, rect.width - 44);
    this.itemWindow.contents.font.color = this.itemWindow.normalColor();
    this.itemWindow.contents.font.color.alpha = enabled ? 255 : 128;
    this.itemWindow.contents.drawText(rect.x, rect.y, rect.width - 4, WLH, `:${liveCount}`, 2);
  }

  private refreshItems(restoreSavedCursor = false): void {
    const rt = this.manager.runtime;
    const savedItemId = restoreSavedCursor ? (rt.getLastItemId?.() ?? 0) : 0;
    // [B13] Show all party inventory (Items, Weapons, Armors) matching `048_Window_Item.rb:31-37`
    this.items = rt.getAllInventoryEquipAndItems();
    this.itemWindow.itemMax = this.items.length;
    const rows = Math.max(1, Math.ceil(this.items.length / 2));
    this.itemWindow.createContents(this.itemWindow.width - 32, Math.max(this.itemWindow.height - 32, rows * WLH));
    this.itemWindow.contents.clear();
    for (let i = 0; i < this.items.length; i++) {
      this.drawItemSlot(i);
    }
    if (this.items.length === 0) {
      this.itemWindow.index = -1;
    } else if (restoreSavedCursor && savedItemId > 0) {
      const found = this.items.findIndex((e) => e.kind === 0 && e.item.id === savedItemId);
      this.itemWindow.index = found >= 0 ? found : 0;
    } else {
      this.itemWindow.index = Math.min(Math.max(0, this.itemWindow.index), this.items.length - 1);
    }
    this.itemWindow.updateHelp();
  }

  private showTargetWindow(placeRight: boolean, item: RPGItem): void {
    const rt = this.manager.runtime;
    this.selectingTarget = true;
    this.activeItem = item;
    this.itemWindow.active = false;
    this.targetWindow.x = placeRight ? RGSS_WIDTH - this.targetWindow.width : 0;
    this.targetWindow.visible = true;
    this.targetWindow.active = true;
    this.refreshTargetWindow();
    if (item.scope === 8 || item.scope === 10) {
      this.targetWindow.index = 99;
    } else {
      const maxIdx = Math.max(0, rt.getPartyMembers().length - 1);
      this.targetWindow.index = Math.min(rt.getLastTargetIndex?.() ?? 0, maxIdx);
    }
  }

  private hideTargetWindow(): void {
    this.selectingTarget = false;
    this.activeItem = null;
    this.targetWindow.visible = false;
    this.targetWindow.active = false;
    this.itemWindow.active = true;
  }

  private executeItemUse(item: RPGItem, targetIdx: number): void {
    const rt = this.manager.runtime;
    if (rt.useItemOnMenu(item, targetIdx)) {
      this.manager.sound.playUseItem();
      // [B17] Common event items unwind directly back to `Scene_Map` (`077_Scene_Item.rb:109`)!
      if (item.common_event_id > 0) {
        void this.manager.goto(new SceneMap(), 10);
        return;
      }
      // [077_Scene_Item.rb:169-171] Redraw ONLY the active slot (:0 when depleted) and keep targetWindow open!
      this.drawItemSlot(this.itemWindow.index);
      if (this.selectingTarget) {
        this.refreshTargetWindow();
      }
    } else {
      this.manager.sound.playBuzzer();
    }
  }

  public override update(): void {
    this.helpWindow.update();
    this.itemWindow.update();
    this.targetWindow.update();
    const snap = this.manager.input.toWindowSnapshot();
    const rt = this.manager.runtime;

    if (this.selectingTarget) {
      const clicked = this.targetWindow.processInput(snap);
      if (snap.cancel) {
        this.manager.sound.playCancel();
        if (!this.activeItem || rt.getItemNumber(0, this.activeItem.id) === 0) {
          this.refreshItems(false);
        }
        this.hideTargetWindow();
      } else if (snap.confirm || clicked) {
        if (
          !this.activeItem ||
          rt.getItemNumber(0, this.activeItem.id) <= 0 ||
          !rt.canUseItemOnMap(this.activeItem)
        ) {
          this.manager.sound.playBuzzer();
          return;
        }
        const isAll = this.activeItem.scope === 8 || this.activeItem.scope === 10;
        const targetIdx = isAll ? 0 : Math.max(0, this.targetWindow.index % 100);
        if (!isAll && this.targetWindow.index >= 0 && this.targetWindow.index < 99) {
          rt.setLastTargetIndex?.(this.targetWindow.index);
        }
        this.executeItemUse(this.activeItem, targetIdx);
      }
      return;
    }

    const clicked = this.itemWindow.processInput(snap);
    if (snap.cancel) {
      this.manager.sound.playCancel();
      this.manager.returnScene(10);
    } else if (snap.confirm || clicked) {
      const entry = this.items[this.itemWindow.index];
      // [077_Scene_Item.rb:65-67] Only record `last_item_id` on Confirm (never on mere cursor browsing)!
      if (entry && entry.kind === 0) {
        rt.setLastItemId?.(entry.item.id);
      }
      if (
        !entry ||
        entry.kind !== 0 ||
        rt.getItemNumber(0, entry.item.id) <= 0 ||
        !rt.canUseItemOnMap(entry.item as RPGItem)
      ) {
        this.manager.sound.playBuzzer();
        return;
      }
      const item = entry.item as RPGItem;
      // [B17] Items with scope 0 (none/common event) or 11 (user) execute immediately!
      if (item.scope === 0 || item.scope === 11) {
        this.executeItemUse(item, 0);
        return;
      }
      this.manager.sound.playDecision();
      this.showTargetWindow(this.itemWindow.index % 2 === 0, item);
    }
  }

  private refreshTargetWindow(): void {
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    this.targetWindow.refresh(rt.getPartyMembers(), {
      lv: rt.tTerm('terms.level_a', terms.level_a || 'Lv'),
      hp: rt.tTerm('terms.hp_a', terms.hp_a || 'HP'),
      mp: rt.tTerm('terms.mp_a', terms.mp_a || 'MP'),
    });
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    this.manager.renderMenuBackground(ctx);
    ctx.save();
    if (this.selectingTarget && this.targetWindow.visible) {
      const widthRemain = RGSS_WIDTH - this.targetWindow.width;
      const clipX = this.targetWindow.x === 0 ? this.targetWindow.width : 0;
      ctx.beginPath();
      ctx.rect(clipX, 0, widthRemain, RGSS_HEIGHT);
      ctx.clip();
    }
    this.helpWindow.render(ctx);
    this.itemWindow.render(ctx);
    ctx.restore();
    this.targetWindow.render(ctx);
  }

  public override terminate(): void {
    this.helpWindow.dispose();
    this.itemWindow.dispose();
    this.targetWindow.dispose();
  }
}

/**
 * `078_Scene_Skill.rb` — Preserves cursor position on refresh ([B16]), remembers
 * `lastTargetIndex` ([B21]), executes `scope === 0/11` immediately, and unwinds to
 * `SceneMap` on `common_event_id > 0` ([B17]).
 */
export class SceneSkill extends SceneBase {
  private actorIndex: number;
  private helpWindow!: WindowHelp;
  private statusWindow!: WindowBase;
  private skillWindow!: WindowSelectable;
  private targetWindow!: WindowMenuStatus;
  private skills: RPGSkill[] = [];
  private selectingTarget = false;

  constructor(actorIndex = 0) {
    super();
    this.actorIndex = actorIndex;
  }

  public override start(): void {
    this.helpWindow = new WindowHelp(this.manager.windowAssets);
    this.statusWindow = new WindowBase(0, 56, RGSS_WIDTH, 56, this.manager.windowAssets);
    this.skillWindow = new WindowSelectable(0, 112, RGSS_WIDTH, RGSS_HEIGHT - 112, this.manager.windowAssets);
    this.skillWindow.columnMax = 2;
    this.skillWindow.helpWindow = this.helpWindow;
    this.skillWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.skillWindow.updateHelp = () => {
      const sk = this.skills[this.skillWindow.index];
      this.helpWindow.setText(sk ? sk.description : '');
      const rt = this.manager.runtime;
      if (sk) {
        const keys = [`DB:Skills:${sk.id}`];
        for (const elId of sk.element_set ?? []) keys.push(`SYS:element:${elId}`);
        for (const stId of sk.plus_state_set ?? []) keys.push(`DB:States:${stId}`);
        rt.i18n?.notifyActiveContext(keys, rt.map.mapId);
      } else {
        rt.i18n?.notifyActiveContext([], rt.map.mapId);
      }
    };
    this.targetWindow = new WindowMenuStatus(160, 0, this.manager.windowAssets);
    this.targetWindow.visible = false;
    this.targetWindow.active = false;
    this.targetWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.refreshAll(true);
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    this.refreshAll(false);
    if (this.selectingTarget) this.refreshTargetWindow();
  }

  private currentActor(): RuntimeActorAdapter | null {
    const members = this.manager.runtime.getPartyMembers();
    if (members.length === 0) return null;
    this.actorIndex = ((this.actorIndex % members.length) + members.length) % members.length;
    return members[this.actorIndex] ?? null;
  }

  private refreshAll(restoreSavedCursor = false): void {
    const actor = this.currentActor();
    if (!actor) return;
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;

    // [049_Window_Skill.rb] Restore `actor.lastSkillId` on entry / L-R actor switch, or preserve index across refreshes
    const savedSkillId = actor.lastSkillId ?? 0;
    const prevIdx = this.skillWindow.index;

    this.statusWindow.contents.clear();
    this.statusWindow.drawActorName(actor, 4, 0);
    this.statusWindow.drawActorLevel(actor, 128, 0, rt.tTerm('terms.level_a', terms.level_a || 'Lv'));
    this.statusWindow.drawActorHp(actor, 224, 0, 130, rt.tTerm('terms.hp_a', terms.hp_a || 'HP'));
    this.statusWindow.drawActorMp(actor, 370, 0, 130, rt.tTerm('terms.mp_a', terms.mp_a || 'MP'));

    this.skills = actor.skills;
    this.skillWindow.itemMax = this.skills.length;
    const rows = Math.max(1, Math.ceil(this.skills.length / 2));
    this.skillWindow.createContents(this.skillWindow.width - 32, Math.max(this.skillWindow.height - 32, rows * WLH));
    this.skillWindow.contents.clear();
    for (let i = 0; i < this.skills.length; i++) {
      const sk = this.skills[i]!;
      const rect = this.skillWindow.itemRect(i);
      const usable = actor.canUseSkill(sk) && (sk.occasion === 0 || sk.occasion === 2);
      const mpCost = actor.calcMpCost(sk);
      this.skillWindow.drawItemName(sk, rect.x, rect.y, usable, rect.width - 42);
      const col = this.skillWindow.textColor(23);
      col.alpha = usable ? 255 : 128;
      this.skillWindow.contents.font.color = col;
      this.skillWindow.contents.drawText(rect.x, rect.y, rect.width - 4, WLH, mpCost, 2);
    }
    if (this.skills.length === 0) {
      this.skillWindow.index = -1;
    } else if (restoreSavedCursor) {
      const found = savedSkillId > 0 ? this.skills.findIndex((s) => s.id === savedSkillId) : -1;
      this.skillWindow.index = found >= 0 ? found : 0;
    } else {
      this.skillWindow.index = Math.min(Math.max(0, prevIdx), this.skills.length - 1);
    }
    this.skillWindow.updateHelp();
  }

  private refreshTargetWindow(): void {
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    this.targetWindow.refresh(rt.getPartyMembers(), {
      lv: rt.tTerm('terms.level_a', terms.level_a || 'Lv'),
      hp: rt.tTerm('terms.hp_a', terms.hp_a || 'HP'),
      mp: rt.tTerm('terms.mp_a', terms.mp_a || 'MP'),
    });
  }

  private executeSkillUse(sk: RPGSkill, targetIdx: number): void {
    const rt = this.manager.runtime;
    if (rt.useSkillOnMenu(this.actorIndex, sk, targetIdx)) {
      this.manager.sound.playUseSkill();
      // [B17] Common event skills unwind directly back to `Scene_Map` (`078_Scene_Skill.rb:111`)!
      if (sk.common_event_id > 0) {
        void this.manager.goto(new SceneMap(), 10);
        return;
      }
      this.refreshAll(false);
      if (this.selectingTarget) {
        this.refreshTargetWindow();
      }
    } else {
      this.manager.sound.playBuzzer();
    }
  }

  public override update(): void {
    this.helpWindow.update();
    this.statusWindow.update();
    this.skillWindow.update();
    this.targetWindow.update();
    const snap = this.manager.input.toWindowSnapshot();
    const actor = this.currentActor();

    if (this.selectingTarget && actor) {
      const clicked = this.targetWindow.processInput(snap);
      if (snap.cancel) {
        this.manager.sound.playCancel();
        this.selectingTarget = false;
        this.targetWindow.visible = false;
        this.targetWindow.active = false;
        this.skillWindow.active = true;
      } else if (snap.confirm || clicked) {
        const sk = this.skills[this.skillWindow.index];
        if (sk && actor.canUseSkill(sk) && (sk.occasion === 0 || sk.occasion === 2)) {
          const isAll = sk.scope === 8 || sk.scope === 10;
          const isSelf = sk.scope === 11;
          const targetIdx = isAll
            ? 0
            : isSelf
              ? this.actorIndex
              : Math.max(0, this.targetWindow.index % 100);
          if (!isAll && !isSelf && this.targetWindow.index >= 0 && this.targetWindow.index < 99) {
            this.manager.runtime.setLastTargetIndex?.(this.targetWindow.index);
          }
          this.executeSkillUse(sk, targetIdx);
        } else {
          this.manager.sound.playBuzzer();
        }
      }
      return;
    }

    if (this.manager.input.trigger('R')) {
      this.manager.sound.playCursor();
      this.actorIndex += 1;
      this.currentActor();
      this.manager.runtime.setLastActorIndex?.(this.actorIndex);
      this.refreshAll(true);
      return;
    }
    if (this.manager.input.trigger('L')) {
      this.manager.sound.playCursor();
      this.actorIndex -= 1;
      this.currentActor();
      this.manager.runtime.setLastActorIndex?.(this.actorIndex);
      this.refreshAll(true);
      return;
    }

    const clicked = this.skillWindow.processInput(snap);
    if (snap.cancel) {
      this.manager.sound.playCancel();
      this.manager.returnScene(10);
    } else if ((snap.confirm || clicked) && actor) {
      const sk = this.skills[this.skillWindow.index];
      // [078_Scene_Skill.rb:97-99] Only record `last_skill_id` on Confirm (never on mere cursor browsing)!
      if (sk) {
        actor.lastSkillId = sk.id;
      }
      if (!sk || !actor.canUseSkill(sk) || (sk.occasion !== 0 && sk.occasion !== 2)) {
        this.manager.sound.playBuzzer();
        return;
      }
      // [078_Scene_Skill.rb:113-128] Scope 0 executes immediately; friend scopes (7..11) open targetWindow (99 for_all, 100+actor for_user)!
      if (sk.scope === 0) {
        this.executeSkillUse(sk, this.actorIndex);
        return;
      }
      this.manager.sound.playDecision();
      this.selectingTarget = true;
      this.skillWindow.active = false;
      const placeRight = this.skillWindow.index % 2 === 0;
      this.targetWindow.x = placeRight ? RGSS_WIDTH - this.targetWindow.width : 0;
      this.targetWindow.visible = true;
      this.targetWindow.active = true;
      this.refreshTargetWindow();
      if (sk.scope === 8 || sk.scope === 10) {
        this.targetWindow.index = 99;
      } else if (sk.scope === 11) {
        this.targetWindow.index = 100 + this.actorIndex;
      } else {
        const rt = this.manager.runtime;
        const maxIdx = Math.max(0, rt.getPartyMembers().length - 1);
        this.targetWindow.index = Math.min(rt.getLastTargetIndex?.() ?? 0, maxIdx);
      }
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    this.manager.renderMenuBackground(ctx);
    ctx.save();
    if (this.selectingTarget && this.targetWindow.visible) {
      const widthRemain = RGSS_WIDTH - this.targetWindow.width;
      const clipX = this.targetWindow.x === 0 ? this.targetWindow.width : 0;
      ctx.beginPath();
      ctx.rect(clipX, 0, widthRemain, RGSS_HEIGHT);
      ctx.clip();
    }
    this.helpWindow.render(ctx);
    this.statusWindow.render(ctx);
    this.skillWindow.render(ctx);
    ctx.restore();
    this.targetWindow.render(ctx);
  }

  public override terminate(): void {
    this.helpWindow.dispose();
    this.statusWindow.dispose();
    this.skillWindow.dispose();
    this.targetWindow.dispose();
  }
}

/**
 * `079_Scene_Equip.rb` — 5 equip slots + power-up/power-down stat preview (colors 24/25).
 */
export class SceneEquip extends SceneBase {
  private actorIndex: number;
  private helpWindow!: WindowHelp;
  private statusWindow!: WindowBase;
  private slotWindow!: WindowSelectable;
  private itemWindow!: WindowSelectable;
  private equipCandidates: Array<{ item: RPGWeapon | RPGArmor | null; count: number }> = [];
  private selectingItem = false;

  constructor(actorIndex = 0) {
    super();
    this.actorIndex = actorIndex;
  }

  public override start(): void {
    this.helpWindow = new WindowHelp(this.manager.windowAssets);
    this.statusWindow = new WindowBase(0, 56, 208, 152, this.manager.windowAssets);
    this.slotWindow = new WindowSelectable(208, 56, 336, 152, this.manager.windowAssets);
    this.slotWindow.itemMax = 5;
    this.slotWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.slotWindow.helpWindow = this.helpWindow;
    this.slotWindow.updateHelp = () => {
      const actor = this.currentActor();
      const eq = actor?.equips[this.slotWindow.index] ?? null;
      this.helpWindow.setText(eq ? eq.description : '');
      const rt = this.manager.runtime;
      if (eq) {
        const isWep = 'atk' in eq && 'hit' in eq && !('kind' in eq);
        rt.i18n?.notifyActiveContext([`DB:${isWep ? 'Weapons' : 'Armors'}:${eq.id}`], rt.map.mapId);
      }
      this.refreshCandidates();
      this.refreshStatusPreview();
    };

    this.itemWindow = new WindowSelectable(0, 208, RGSS_WIDTH, 208, this.manager.windowAssets);
    this.itemWindow.columnMax = 2;
    this.itemWindow.active = false;
    this.itemWindow.index = -1;
    this.itemWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.itemWindow.helpWindow = this.helpWindow;
    this.itemWindow.updateHelp = () => {
      const cand = this.equipCandidates[this.itemWindow.index];
      this.helpWindow.setText(cand?.item ? cand.item.description : '');
      const rt = this.manager.runtime;
      if (cand?.item) {
        const isWep = 'atk' in cand.item && 'hit' in cand.item && !('kind' in cand.item);
        rt.i18n?.notifyActiveContext(
          [`DB:${isWep ? 'Weapons' : 'Armors'}:${cand.item.id}`],
          rt.map.mapId,
        );
      }
      this.refreshStatusPreview();
    };

    this.refreshSlots();
    this.slotWindow.index = 0;
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    this.refreshSlots();
    if (this.selectingItem) this.itemWindow.updateHelp?.();
    else this.slotWindow.updateHelp?.();
  }

  private currentActor(): RuntimeActorAdapter | null {
    const members = this.manager.runtime.getPartyMembers();
    if (members.length === 0) return null;
    this.actorIndex = ((this.actorIndex % members.length) + members.length) % members.length;
    return members[this.actorIndex] ?? null;
  }

  private refreshSlots(): void {
    const actor = this.currentActor();
    if (!actor) return;
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    const slotLabels = [
      actor.twoSwordsStyle
        ? rt.tTerm('terms.weapon1', terms.weapon1 || '武器1')
        : rt.tTerm('terms.weapon', terms.weapon || '武器'),
      actor.twoSwordsStyle
        ? rt.tTerm('terms.weapon2', terms.weapon2 || '武器2')
        : rt.tTerm('terms.armor1', terms.armor1 || '盾'),
      rt.tTerm('terms.armor2', terms.armor2 || '頭'),
      rt.tTerm('terms.armor3', terms.armor3 || '身体'),
      rt.tTerm('terms.armor4', terms.armor4 || '装飾品'),
    ];
    this.slotWindow.contents.clear();
    for (let i = 0; i < 5; i++) {
      const y = i * WLH;
      this.slotWindow.contents.font.color = this.slotWindow.systemColor();
      this.slotWindow.contents.drawText(4, y, 88, WLH, slotLabels[i]!);
      this.slotWindow.drawItemName(actor.equips[i] ?? null, 92, y, !actor.fixEquipment, 200);
    }
    this.refreshCandidates();
    this.refreshStatusPreview();
  }

  private refreshCandidates(): void {
    const actor = this.currentActor();
    if (!actor) return;
    const slotIdx = Math.max(0, this.slotWindow.index);
    const list = this.manager.runtime.getEquippableItems(actor, slotIdx);
    this.equipCandidates = [...list.map((e) => ({ item: e.item, count: e.count })), { item: null, count: 0 }];
    this.itemWindow.itemMax = this.equipCandidates.length;
    const rows = Math.max(1, Math.ceil(this.equipCandidates.length / 2));
    this.itemWindow.createContents(this.itemWindow.width - 32, Math.max(this.itemWindow.height - 32, rows * WLH));
    this.itemWindow.contents.clear();
    for (let i = 0; i < this.equipCandidates.length; i++) {
      const cand = this.equipCandidates[i]!;
      const rect = this.itemWindow.itemRect(i);
      if (cand.item) {
        this.itemWindow.drawItemName(cand.item, rect.x, rect.y, true, rect.width - 36);
        this.itemWindow.contents.font.color = this.itemWindow.normalColor();
        this.itemWindow.contents.drawText(rect.x, rect.y, rect.width - 4, WLH, `:${cand.count}`, 2);
      } else {
        this.itemWindow.contents.font.color = this.itemWindow.systemColor();
        this.itemWindow.contents.drawText(rect.x + 24, rect.y, rect.width - 24, WLH, '---');
      }
    }
  }

  private refreshStatusPreview(): void {
    const actor = this.currentActor();
    if (!actor) return;
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    const preview =
      this.selectingItem && actor.previewEquipStats
        ? actor.previewEquipStats(
            Math.max(0, this.slotWindow.index),
            this.equipCandidates[this.itemWindow.index]?.item ?? null,
          )
        : null;

    this.statusWindow.contents.clear();
    this.statusWindow.drawActorName(actor, 4, 0);
    const stats: Array<[string, number, number | undefined]> = [
      [rt.tTerm('terms.atk', terms.atk || '攻撃力'), actor.atk, preview?.atk],
      [rt.tTerm('terms.def', terms.def || '防御力'), actor.def, preview?.def],
      [rt.tTerm('terms.spi', terms.spi || '精神力'), actor.spi, preview?.spi],
      [rt.tTerm('terms.agi', terms.agi || '敏捷性'), actor.agi, preview?.agi],
    ];
    for (let i = 0; i < stats.length; i++) {
      const [label, cur, next] = stats[i]!;
      const y = (i + 1) * WLH;
      this.statusWindow.contents.font.color = this.statusWindow.systemColor();
      this.statusWindow.contents.drawText(4, y, 76, WLH, label);
      this.statusWindow.contents.font.color = this.statusWindow.normalColor();
      this.statusWindow.contents.drawText(80, y, 36, WLH, cur, 2);
      if (next !== undefined) {
        this.statusWindow.contents.drawText(118, y, 16, WLH, '→', 1);
        this.statusWindow.contents.font.color =
          next > cur
            ? this.statusWindow.powerUpColor()
            : next < cur
              ? this.statusWindow.powerDownColor()
              : this.statusWindow.normalColor();
        this.statusWindow.contents.drawText(134, y, 40, WLH, next, 2);
      }
    }
  }

  public override update(): void {
    this.helpWindow.update();
    this.statusWindow.update();
    this.slotWindow.update();
    this.itemWindow.update();
    const snap = this.manager.input.toWindowSnapshot();
    const actor = this.currentActor();

    if (this.selectingItem && actor) {
      const clicked = this.itemWindow.processInput(snap);
      if (snap.cancel) {
        this.manager.sound.playCancel();
        this.selectingItem = false;
        this.itemWindow.active = false;
        this.itemWindow.index = -1;
        this.slotWindow.active = true;
        this.refreshStatusPreview();
      } else if (snap.confirm || clicked) {
        const cand = this.equipCandidates[this.itemWindow.index];
        actor.changeEquip(this.slotWindow.index, cand?.item ?? null);
        this.manager.sound.playEquip();
        this.selectingItem = false;
        this.itemWindow.active = false;
        this.itemWindow.index = -1;
        this.slotWindow.active = true;
        this.refreshSlots();
      }
      return;
    }

    if (this.manager.input.trigger('R')) {
      this.manager.sound.playCursor();
      this.actorIndex += 1;
      this.currentActor();
      this.manager.runtime.setLastActorIndex?.(this.actorIndex);
      this.refreshSlots();
      return;
    }
    if (this.manager.input.trigger('L')) {
      this.manager.sound.playCursor();
      this.actorIndex -= 1;
      this.currentActor();
      this.manager.runtime.setLastActorIndex?.(this.actorIndex);
      this.refreshSlots();
      return;
    }

    const clicked = this.slotWindow.processInput(snap);
    if (snap.cancel) {
      this.manager.sound.playCancel();
      this.manager.returnScene(10);
    } else if ((snap.confirm || clicked) && actor) {
      if (actor.fixEquipment) {
        this.manager.sound.playBuzzer();
        return;
      }
      this.manager.sound.playDecision();
      this.selectingItem = true;
      this.slotWindow.active = false;
      this.itemWindow.active = true;
      this.itemWindow.index = 0;
      this.refreshStatusPreview();
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    this.manager.renderMenuBackground(ctx);
    this.helpWindow.render(ctx);
    this.statusWindow.render(ctx);
    this.slotWindow.render(ctx);
    this.itemWindow.render(ctx);
  }

  public override terminate(): void {
    this.helpWindow.dispose();
    this.statusWindow.dispose();
    this.slotWindow.dispose();
    this.itemWindow.dispose();
  }
}

/**
 * `080_Scene_Status.rb`
 */
export class SceneStatus extends SceneBase {
  private actorIndex: number;
  private statusWindow!: WindowBase;

  constructor(actorIndex = 0) {
    super();
    this.actorIndex = actorIndex;
  }

  public override start(): void {
    this.statusWindow = new WindowBase(0, 0, RGSS_WIDTH, RGSS_HEIGHT, this.manager.windowAssets);
    this.refresh();
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    this.refresh();
  }

  private refresh(): void {
    const members = this.manager.runtime.getPartyMembers();
    if (members.length === 0) return;
    this.actorIndex = ((this.actorIndex % members.length) + members.length) % members.length;
    const actor = members[this.actorIndex]!;
    const rt = this.manager.runtime;
    const statusKeys = [`DB:Actors:${actor.id}`, `DB:Classes:${actor.classId}`];
    for (const st of actor.states ?? []) {
      if ('id' in st && typeof st.id === 'number') statusKeys.push(`DB:States:${st.id}`);
    }
    for (const eq of actor.equips) {
      if (!eq) continue;
      const isWep = 'atk' in eq && 'hit' in eq && !('kind' in eq);
      statusKeys.push(`DB:${isWep ? 'Weapons' : 'Armors'}:${eq.id}`);
    }
    rt.i18n?.notifyActiveContext(statusKeys, rt.map.mapId);
    const terms = rt.db.system.terms;
    const w = this.statusWindow;

    w.contents.clear();
    w.drawActorName(actor, 4, 0);
    w.drawActorClass(actor, 128, 0);
    w.drawFace(actor.faceName, actor.faceIndex, 8, 32);
    w.drawActorLevel(actor, 128, 32, rt.tTerm('terms.level_a', terms.level_a || 'Lv'));
    w.drawActorState(actor, 200, 32);
    w.drawActorHp(actor, 128, 64, 160, rt.tTerm('terms.hp_a', terms.hp_a || 'HP'));
    w.drawActorMp(actor, 128, 92, 160, rt.tTerm('terms.mp_a', terms.mp_a || 'MP'));

    // EXP info
    w.contents.font.color = w.systemColor();
    w.contents.drawText(312, 32, 180, WLH, rt.tTerm('vocab.exp_total', '現在の経験値'));
    w.contents.font.color = w.normalColor();
    w.contents.drawText(312, 56, 180, WLH, actor.exp, 2);
    w.contents.font.color = w.systemColor();
    w.contents.drawText(312, 80, 180, WLH, rt.tTerm('vocab.exp_next', '次のレベルまで'));
    w.contents.font.color = w.normalColor();
    w.contents.drawText(312, 104, 180, WLH, actor.nextRestExp, 2);

    // Parameters
    const params: Array<[string, number]> = [
      [rt.tTerm('terms.atk', terms.atk || '攻撃力'), actor.atk],
      [rt.tTerm('terms.def', terms.def || '防御力'), actor.def],
      [rt.tTerm('terms.spi', terms.spi || '精神力'), actor.spi],
      [rt.tTerm('terms.agi', terms.agi || '敏捷性'), actor.agi],
    ];
    for (let i = 0; i < params.length; i++) {
      const y = 160 + i * WLH;
      w.contents.font.color = w.systemColor();
      w.contents.drawText(16, y, 110, WLH, params[i]![0]);
      w.contents.font.color = w.normalColor();
      w.contents.drawText(128, y, 60, WLH, params[i]![1], 2);
    }

    // Equips
    w.contents.font.color = w.systemColor();
    w.contents.drawText(240, 160, 200, WLH, rt.tTerm('terms.equip', terms.equip || '装備'));
    for (let i = 0; i < 5; i++) {
      w.drawItemName(actor.equips[i] ?? null, 240, 188 + i * WLH, true, 240);
    }
  }

  public override update(): void {
    this.statusWindow.update();
    const input = this.manager.input;
    if (input.trigger('B') || input.pointerRightClicked) {
      this.manager.sound.playCancel();
      this.manager.returnScene(10);
    } else if (input.trigger('R')) {
      this.manager.sound.playCursor();
      this.actorIndex += 1;
      this.refresh();
      this.manager.runtime.setLastActorIndex?.(this.actorIndex);
    } else if (input.trigger('L')) {
      this.manager.sound.playCursor();
      this.actorIndex -= 1;
      this.refresh();
      this.manager.runtime.setLastActorIndex?.(this.actorIndex);
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    this.manager.renderMenuBackground(ctx);
    this.statusWindow.render(ctx);
  }

  public override terminate(): void {
    this.statusWindow.dispose();
  }
}

/**
 * `082_Scene_End.rb` — All 3 commands: `[to_title, shutdown, cancel]`.
 */
export class SceneEnd extends SceneBase {
  private commandWindow!: WindowCommand;

  public override start(): void {
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    this.commandWindow = new WindowCommand(
      172,
      [
        rt.tTerm('terms.to_title', terms.to_title || 'タイトルへ'),
        rt.tTerm('terms.shutdown', terms.shutdown || 'シャットダウン'),
        rt.tTerm('terms.cancel', terms.cancel || 'やめる'),
      ],
      this.manager.windowAssets,
    );
    this.commandWindow.x = Math.floor((RGSS_WIDTH - this.commandWindow.width) / 2);
    this.commandWindow.y = Math.floor((RGSS_HEIGHT - this.commandWindow.height) / 2);
    this.commandWindow.onPlayCursor = () => this.manager.sound.playCursor();
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    const rt = this.manager.runtime;
    const terms = rt.db.system.terms;
    this.commandWindow.commands = [
      rt.tTerm('terms.to_title', terms.to_title || 'タイトルへ'),
      rt.tTerm('terms.shutdown', terms.shutdown || 'シャットダウン'),
      rt.tTerm('terms.cancel', terms.cancel || 'やめる'),
    ];
    this.commandWindow.refresh();
  }

  public override update(): void {
    this.commandWindow.update();
    const snap = this.manager.input.toWindowSnapshot();
    const clicked = this.commandWindow.processInput(snap);
    if (snap.cancel) {
      this.manager.sound.playCancel();
      this.manager.returnScene(10);
    } else if (snap.confirm || clicked) {
      if (this.commandWindow.index === 0) {
        this.manager.sound.playDecision();
        void this.manager.softReset();
      } else if (this.commandWindow.index === 1) {
        this.manager.sound.playDecision();
        this.manager.audio.fadeoutBgm(600);
        this.manager.audio.fadeoutBgs(600);
        void this.manager.goto(new SceneShutdown(), 20);
      } else {
        this.manager.sound.playCancel();
        this.manager.returnScene(10);
      }
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    this.manager.renderMenuBackground(ctx);
    this.commandWindow.render(ctx);
  }

  public override terminate(): void {
    this.commandWindow.dispose();
  }
}

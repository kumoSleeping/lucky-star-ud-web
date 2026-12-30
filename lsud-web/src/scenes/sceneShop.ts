import type { LocaleCode } from '../i18n/types';
import type { RPGArmor, RPGItem, RPGWeapon } from '../rvdata/types';
import { Bitmap, DEFAULT_FONT_STACK, RGSS_HEIGHT, RGSS_WIDTH } from '../render/bitmap';
import {
  WindowBase,
  WindowCommand,
  WindowGold,
  WindowHelp,
  WindowSelectable,
  WLH,
} from '../render/windowVx';
import type { RuntimeActorAdapter, ShopGoodSpec } from './runtimeBridge';
import { SceneBase } from './sceneManager';

type AnyShopItem = RPGItem | RPGWeapon | RPGArmor;

function isWeaponObj(item: AnyShopItem | null): item is RPGWeapon {
  return Boolean(item && 'atk' in item && 'hit' in item && !('kind' in item));
}

function getWeakerWeapon(actor: RuntimeActorAdapter): RPGWeapon | null {
  const w1 = isWeaponObj(actor.equips[0] ?? null) ? (actor.equips[0] as RPGWeapon) : null;
  if (actor.twoSwordsStyle) {
    const w2 = isWeaponObj(actor.equips[1] ?? null) ? (actor.equips[1] as RPGWeapon) : null;
    if (!w1 || !w2) return null;
    return w1.atk < w2.atk ? w1 : w2;
  }
  return w1;
}

/**
 * `083_Scene_Shop.rb` + `059_Window_ShopStatus.rb` — Buy / Sell / Cancel shop scene
 * with per-actor equip stat delta comparison!
 */
export class SceneShop extends SceneBase {
  private readonly goods: ShopGoodSpec[];
  private readonly purchaseOnly: boolean;

  private helpWindow!: WindowHelp;
  private commandWindow!: WindowCommand;
  private goldWindow!: WindowGold;
  private buyWindow!: WindowSelectable;
  private sellWindow!: WindowSelectable;
  private statusWindow!: WindowBase;
  private numberWindow!: WindowBase;

  private resolvedGoods: Array<{ kind: 0 | 1 | 2; item: AnyShopItem; price: number }> = [];
  private sellItems: Array<{ kind: 0 | 1 | 2; item: AnyShopItem; count: number }> = [];
  private mode: 'command' | 'buy' | 'sell' | 'number' = 'command';
  private numberMode: 'buy' | 'sell' = 'buy';
  private numberMax = 1;
  private numberCount = 1;
  private activeGood: { kind: 0 | 1 | 2; item: AnyShopItem; price: number } | null = null;

  constructor(goods: ShopGoodSpec[], purchaseOnly = false) {
    super();
    this.goods = goods;
    this.purchaseOnly = purchaseOnly;
  }

  public override start(): void {
    const rt = this.manager.runtime;
    const db = rt.db;
    this.resolvedGoods = [];
    for (const g of this.goods) {
      const obj =
        g.kind === 0
          ? db.items[g.id]
          : g.kind === 1
            ? db.weapons[g.id]
            : db.armors[g.id];
      if (obj) {
        const tbl = g.kind === 0 ? 'Items' : g.kind === 1 ? 'Weapons' : 'Armors';
        const locObj = {
          ...obj,
          name: rt.i18n ? rt.i18n.translateField(`DB:${tbl}:${obj.id}:name`, obj.name) : obj.name,
          description: rt.i18n
            ? rt.i18n.translateField(`DB:${tbl}:${obj.id}:description`, obj.description)
            : obj.description,
        };
        this.resolvedGoods.push({
          kind: g.kind,
          item: locObj,
          price: g.price !== undefined && g.price > 0 ? g.price : obj.price,
        });
      }
    }

    this.helpWindow = new WindowHelp(this.manager.windowAssets);
    this.commandWindow = new WindowCommand(
      384,
      [
        rt.tTerm('vocab.shop_buy', '購入する'),
        rt.tTerm('vocab.shop_sell', '売却する'),
        rt.tTerm('vocab.shop_cancel', 'やめる'),
      ],
      this.manager.windowAssets,
      3,
      1,
    );
    this.commandWindow.y = 56;
    if (this.purchaseOnly) this.commandWindow.setEnabled(1, false);
    this.commandWindow.onPlayCursor = () => this.manager.sound.playCursor();

    this.goldWindow = new WindowGold(384, 56, this.manager.windowAssets);
    this.refreshGold();

    this.buyWindow = new WindowSelectable(0, 112, 304, 304, this.manager.windowAssets);
    this.buyWindow.index = 0;
    this.buyWindow.active = false;
    this.buyWindow.visible = false;
    this.buyWindow.helpWindow = this.helpWindow;
    this.buyWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.buyWindow.updateHelp = () => {
      const g = this.resolvedGoods[this.buyWindow.index];
      this.helpWindow.setText(g ? g.item.description : '');
      this.refreshStatus(g?.kind ?? 0, g?.item ?? null);
      if (g) {
        const tbl = g.kind === 0 ? 'Items' : g.kind === 1 ? 'Weapons' : 'Armors';
        this.manager.runtime.i18n?.notifyActiveContext(
          [`DB:${tbl}:${g.item.id}`],
          this.manager.runtime.map.mapId,
        );
      }
    };

    this.sellWindow = new WindowSelectable(0, 112, RGSS_WIDTH, 304, this.manager.windowAssets);
    this.sellWindow.index = 0;
    this.sellWindow.columnMax = 2;
    this.sellWindow.active = false;
    this.sellWindow.visible = false;
    this.sellWindow.helpWindow = this.helpWindow;
    this.sellWindow.onPlayCursor = () => this.manager.sound.playCursor();
    this.sellWindow.updateHelp = () => {
      const s = this.sellItems[this.sellWindow.index];
      this.helpWindow.setText(s ? s.item.description : '');
      if (s) {
        const tbl = s.kind === 0 ? 'Items' : s.kind === 1 ? 'Weapons' : 'Armors';
        this.manager.runtime.i18n?.notifyActiveContext(
          [`DB:${tbl}:${s.item.id}`],
          this.manager.runtime.map.mapId,
        );
      }
    };

    this.statusWindow = new WindowBase(304, 112, 240, 304, this.manager.windowAssets);
    this.statusWindow.visible = false;

    this.numberWindow = new WindowBase(0, 112, 304, 304, this.manager.windowAssets);
    this.numberWindow.visible = false;
  }

  public override onLocaleChanged(_locale: LocaleCode): void {
    const rt = this.manager.runtime;
    const db = rt.db;
    for (const g of this.resolvedGoods) {
      const raw =
        g.kind === 0 ? db.items[g.item.id] : g.kind === 1 ? db.weapons[g.item.id] : db.armors[g.item.id];
      if (!raw) continue;
      const tbl = g.kind === 0 ? 'Items' : g.kind === 1 ? 'Weapons' : 'Armors';
      g.item = {
        ...raw,
        name: rt.i18n ? rt.i18n.translateField(`DB:${tbl}:${raw.id}:name`, raw.name) : raw.name,
        description: rt.i18n
          ? rt.i18n.translateField(`DB:${tbl}:${raw.id}:description`, raw.description)
          : raw.description,
      };
    }
    this.commandWindow.commands = [
      rt.tTerm('vocab.shop_buy', '購入する'),
      rt.tTerm('vocab.shop_sell', '売却する'),
      rt.tTerm('vocab.shop_cancel', 'やめる'),
    ];
    this.commandWindow.refresh();
    this.refreshGold();
    if (this.mode === 'buy') {
      this.refreshBuyWindow();
      this.buyWindow.updateHelp();
    } else if (this.mode === 'sell') {
      this.refreshSellWindow();
      this.sellWindow.updateHelp();
    } else if (this.mode === 'number' && this.activeGood) {
      this.refreshStatus(this.activeGood.kind, this.activeGood.item);
      this.refreshNumberWindow();
    }
  }

  private refreshGold(): void {
    const rt = this.manager.runtime;
    this.goldWindow.refresh(rt.getGold(), rt.tTerm('terms.gold', rt.db.system.terms.gold || 'G'));
  }

  private refreshBuyWindow(): void {
    const gold = this.manager.runtime.getGold();
    this.buyWindow.itemMax = Math.max(1, this.resolvedGoods.length);
    this.buyWindow.createContents(
      this.buyWindow.width - 32,
      Math.max(this.buyWindow.height - 32, this.resolvedGoods.length * WLH),
    );
    this.buyWindow.contents.clear();
    for (let i = 0; i < this.resolvedGoods.length; i++) {
      const g = this.resolvedGoods[i]!;
      const rect = this.buyWindow.itemRect(i);
      const canAfford = g.price <= gold && this.manager.runtime.getItemNumber(g.kind, g.item.id) < 99;
      this.buyWindow.drawItemName(g.item, rect.x, rect.y, canAfford, rect.width - 64);
      const col = this.buyWindow.normalColor();
      col.alpha = canAfford ? 255 : 128;
      this.buyWindow.contents.font.color = col;
      this.buyWindow.contents.drawText(rect.x, rect.y, rect.width - 4, WLH, g.price, 2);
    }
  }

  private refreshSellWindow(): void {
    this.sellItems = this.manager.runtime.getAllInventoryEquipAndItems();
    this.sellWindow.itemMax = Math.max(1, this.sellItems.length);
    const rows = Math.max(1, Math.ceil(this.sellItems.length / 2));
    this.sellWindow.createContents(
      this.sellWindow.width - 32,
      Math.max(this.sellWindow.height - 32, rows * WLH),
    );
    this.sellWindow.contents.clear();
    for (let i = 0; i < this.sellItems.length; i++) {
      const s = this.sellItems[i]!;
      const rect = this.sellWindow.itemRect(i);
      const sellable = s.item.price > 0;
      this.sellWindow.drawItemName(s.item, rect.x, rect.y, sellable, rect.width - 40);
      this.sellWindow.contents.font.color = this.sellWindow.normalColor();
      this.sellWindow.contents.font.color.alpha = sellable ? 255 : 128;
      this.sellWindow.contents.drawText(rect.x, rect.y, rect.width - 4, WLH, `:${s.count}`, 2);
    }
  }

  /**
   * [B18] `059_Window_ShopStatus.rb`: shows possession count PLUS per-actor equip stat delta!
   */
  private refreshStatus(kind: 0 | 1 | 2, item: AnyShopItem | null): void {
    const w = this.statusWindow;
    w.contents.clear();
    if (!item) return;
    const rt = this.manager.runtime;
    const num = rt.getItemNumber(kind, item.id);
    w.contents.font.color = w.systemColor();
    w.contents.drawText(4, 0, 140, WLH, rt.tTerm('vocab.possession', '持っている数'));
    w.contents.font.color = w.normalColor();
    w.contents.drawText(140, 0, 60, WLH, num, 2);

    if (kind === 0) return;

    const eqItem = item as RPGWeapon | RPGArmor;
    const members = rt.getPartyMembers();
    for (let i = 0; i < Math.min(4, members.length); i++) {
      const actor = members[i]!;
      const y = WLH * (2 + i * 2);
      const enabled = actor.canEquip(eqItem);
      const nameCol = w.normalColor();
      nameCol.alpha = enabled ? 255 : 128;
      w.contents.font.color = nameCol;
      w.contents.drawText(4, y, 140, WLH, actor.name);

      let currentEquip: RPGWeapon | RPGArmor | null = null;
      if (kind === 1) {
        currentEquip = getWeakerWeapon(actor);
      } else {
        const armor = eqItem as RPGArmor;
        if (actor.twoSwordsStyle && armor.kind === 0) {
          currentEquip = null;
        } else {
          currentEquip = actor.equips[1 + armor.kind] ?? null;
        }
      }

      if (enabled) {
        const alreadyEquipped = Boolean(currentEquip && currentEquip.id === eqItem.id);
        if (alreadyEquipped) {
          w.contents.font.color = w.systemColor();
          w.contents.drawText(140, y, 60, WLH, 'E', 2);
        } else {
          const change =
            kind === 1
              ? (eqItem as RPGWeapon).atk - (currentEquip ? (currentEquip as RPGWeapon).atk : 0)
              : (eqItem as RPGArmor).def - (currentEquip ? (currentEquip as RPGArmor).def : 0);
          w.contents.font.color =
            change > 0
              ? w.powerUpColor()
              : change < 0
                ? w.powerDownColor()
                : w.normalColor();
          const diffStr = change >= 0 ? `+${change}` : String(change);
          w.contents.drawText(140, y, 60, WLH, diffStr, 2);
        }
      }
      w.drawItemName(currentEquip, 4, y + WLH, enabled, 196);
    }
  }

  private refreshNumberWindow(): void {
    const w = this.numberWindow;
    w.contents.clear();
    if (!this.activeGood) return;
    const rt = this.manager.runtime;
    const unit = rt.tTerm('terms.gold', rt.db.system.terms.gold || 'G');
    w.drawItemName(this.activeGood.item, 4, 64, true, 190);
    w.contents.font.color = w.normalColor();
    w.contents.drawText(196, 64, 24, WLH, '×', 1);
    w.contents.drawText(220, 64, 44, WLH, this.numberCount, 2);
    w.drawCurrencyValue(this.activeGood.price * this.numberCount, 4, 120, 260, unit);
  }

  public override update(): void {
    this.helpWindow.update();
    this.commandWindow.update();
    this.goldWindow.update();
    this.buyWindow.update();
    this.sellWindow.update();
    this.statusWindow.update();
    this.numberWindow.update();

    const snap = this.manager.input.toWindowSnapshot();

    if (this.mode === 'command') {
      const clicked = this.commandWindow.processInput(snap);
      if (snap.cancel) {
        this.manager.sound.playCancel();
        this.manager.returnScene(10);
      } else if (snap.confirm || clicked) {
        const idx = this.commandWindow.index;
        if (idx === 0) {
          this.manager.sound.playDecision();
          this.mode = 'buy';
          this.commandWindow.active = false;
          this.buyWindow.visible = true;
          this.buyWindow.active = true;
          this.statusWindow.visible = true;
          this.refreshBuyWindow();
          this.buyWindow.index =
            this.resolvedGoods.length > 0
              ? Math.min(Math.max(0, this.buyWindow.index), this.resolvedGoods.length - 1)
              : 0;
          this.buyWindow.updateHelp();
        } else if (idx === 1) {
          if (this.purchaseOnly) {
            this.manager.sound.playBuzzer();
            return;
          }
          this.manager.sound.playDecision();
          this.mode = 'sell';
          this.commandWindow.active = false;
          this.sellWindow.visible = true;
          this.sellWindow.active = true;
          this.refreshSellWindow();
          this.sellWindow.index =
            this.sellItems.length > 0
              ? Math.min(Math.max(0, this.sellWindow.index), this.sellItems.length - 1)
              : 0;
          this.sellWindow.updateHelp();
        } else {
          this.manager.sound.playCancel();
          this.manager.returnScene(10);
        }
      }
      return;
    }

    if (this.mode === 'buy') {
      const clicked = this.buyWindow.processInput(snap);
      if (snap.cancel) {
        this.manager.sound.playCancel();
        this.mode = 'command';
        this.buyWindow.visible = false;
        this.buyWindow.active = false;
        this.statusWindow.visible = false;
        this.commandWindow.active = true;
      } else if (snap.confirm || clicked) {
        const g = this.resolvedGoods[this.buyWindow.index];
        const rt = this.manager.runtime;
        const owned = g ? rt.getItemNumber(g.kind, g.item.id) : 99;
        if (!g || g.price > rt.getGold() || owned >= 99) {
          this.manager.sound.playBuzzer();
          return;
        }
        this.manager.sound.playDecision();
        this.activeGood = g;
        this.numberMode = 'buy';
        const maxByGold = g.price === 0 ? 99 : Math.floor(rt.getGold() / g.price);
        this.numberMax = Math.max(1, Math.min(99 - owned, maxByGold));
        this.numberCount = 1;
        this.mode = 'number';
        this.buyWindow.visible = false;
        this.buyWindow.active = false;
        this.numberWindow.visible = true;
        this.refreshNumberWindow();
      }
      return;
    }

    if (this.mode === 'sell') {
      const clicked = this.sellWindow.processInput(snap);
      if (snap.cancel) {
        this.manager.sound.playCancel();
        this.mode = 'command';
        this.sellWindow.visible = false;
        this.sellWindow.active = false;
        this.commandWindow.active = true;
      } else if (snap.confirm || clicked) {
        const s = this.sellItems[this.sellWindow.index];
        if (!s || s.item.price <= 0) {
          this.manager.sound.playBuzzer();
          return;
        }
        this.manager.sound.playDecision();
        this.activeGood = { kind: s.kind, item: s.item, price: Math.floor(s.item.price / 2) };
        this.numberMode = 'sell';
        this.numberMax = Math.max(1, s.count);
        this.numberCount = 1;
        this.mode = 'number';
        this.sellWindow.visible = false;
        this.sellWindow.active = false;
        this.numberWindow.visible = true;
        this.statusWindow.visible = true;
        this.refreshStatus(s.kind, s.item);
        this.refreshNumberWindow();
      }
      return;
    }

    if (this.mode === 'number' && this.activeGood) {
      let changed = false;
      if (snap.right) {
        this.numberCount = Math.min(this.numberMax, this.numberCount + 1);
        changed = true;
      } else if (snap.left) {
        this.numberCount = Math.max(1, this.numberCount - 1);
        changed = true;
      } else if (snap.up) {
        this.numberCount = Math.min(this.numberMax, this.numberCount + 10);
        changed = true;
      } else if (snap.down) {
        this.numberCount = Math.max(1, this.numberCount - 10);
        changed = true;
      }
      if (changed) {
        this.manager.sound.playCursor();
        this.refreshNumberWindow();
      }
      if (snap.cancel) {
        this.manager.sound.playCancel();
        this.numberWindow.visible = false;
        this.mode = this.numberMode;
        if (this.numberMode === 'buy') {
          this.buyWindow.visible = true;
          this.buyWindow.active = true;
        } else {
          this.statusWindow.visible = false;
          this.sellWindow.visible = true;
          this.sellWindow.active = true;
        }
      } else if (snap.confirm) {
        const rt = this.manager.runtime;
        this.manager.sound.playShop();
        if (this.numberMode === 'buy') {
          rt.gainGold(-this.activeGood.price * this.numberCount);
          rt.gainItem(this.activeGood.kind, this.activeGood.item.id, this.numberCount);
          this.refreshGold();
          this.refreshBuyWindow();
          this.refreshStatus(this.activeGood.kind, this.activeGood.item);
          this.numberWindow.visible = false;
          this.mode = 'buy';
          this.buyWindow.visible = true;
          this.buyWindow.active = true;
        } else {
          rt.gainGold(this.activeGood.price * this.numberCount);
          rt.gainItem(this.activeGood.kind, this.activeGood.item.id, -this.numberCount);
          this.refreshGold();
          this.refreshSellWindow();
          this.sellWindow.index =
            this.sellItems.length > 0
              ? Math.min(Math.max(0, this.sellWindow.index), this.sellItems.length - 1)
              : 0;
          this.sellWindow.updateHelp();
          this.numberWindow.visible = false;
          this.statusWindow.visible = false;
          this.mode = 'sell';
          this.sellWindow.visible = true;
          this.sellWindow.active = true;
        }
      }
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    this.manager.renderMenuBackground(ctx);
    this.helpWindow.render(ctx);
    this.commandWindow.render(ctx);
    this.goldWindow.render(ctx);
    this.buyWindow.render(ctx);
    this.sellWindow.render(ctx);
    this.statusWindow.render(ctx);
    this.numberWindow.render(ctx);
  }

  public override terminate(): void {
    this.helpWindow.dispose();
    this.commandWindow.dispose();
    this.goldWindow.dispose();
    this.buyWindow.dispose();
    this.sellWindow.dispose();
    this.statusWindow.dispose();
    this.numberWindow.dispose();
  }
}

/**
 * `084_Scene_Name.rb` — Simple actor name input screen.
 */
export class SceneName extends SceneBase {
  private readonly actorId: number;
  private readonly maxChar: number;
  private nameWindow!: WindowBase;
  private nameValue = '';

  constructor(actorId: number, maxChar = 8) {
    super();
    this.actorId = actorId;
    this.maxChar = maxChar;
  }

  public override start(): void {
    const actor = this.manager.runtime.getActor(this.actorId);
    this.nameValue = actor?.name ?? '';
    this.nameWindow = new WindowBase(96, 128, 352, 144, this.manager.windowAssets);
    this.refresh();
  }

  private refresh(): void {
    const actor = this.manager.runtime.getActor(this.actorId);
    this.nameWindow.contents.clear();
    if (actor) {
      this.nameWindow.drawFace(actor.faceName, actor.faceIndex, 4, 8);
    }
    this.nameWindow.contents.font.color = this.nameWindow.normalColor();
    this.nameWindow.contents.drawText(112, 32, 200, WLH, this.nameValue.slice(0, this.maxChar));
    this.nameWindow.contents.font.color = this.nameWindow.systemColor();
    this.nameWindow.contents.drawText(112, 76, 200, WLH, 'Enter / Z: OK');
  }

  public override update(): void {
    this.nameWindow.update();
    const input = this.manager.input;
    if (input.trigger('C') || input.trigger('B')) {
      this.manager.sound.playDecision();
      this.manager.runtime.setActorName?.(this.actorId, this.nameValue);
      this.manager.returnScene(10);
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    this.manager.renderMenuBackground(ctx);
    this.nameWindow.render(ctx);
  }

  public override terminate(): void {
    this.nameWindow.dispose();
  }
}

/**
 * [B20] Clean web-safe Shutdown scene used by BOTH `SceneTitle` and `SceneEnd`:
 * Fades audio to silence and shows a quiet dark screen; pressing any key or clicking
 * powers the game cleanly back on to `SceneTitle`.
 */
export class SceneShutdown extends SceneBase {
  private elapsed = 0;

  public override start(): void {
    this.elapsed = 0;
    this.manager.audio.fadeoutBgm(600);
    this.manager.audio.fadeoutBgs(600);
    this.manager.audio.stopMe();
    this.manager.runtime.i18n?.notifyActiveContext([], 0);
  }

  public override update(): void {
    this.elapsed += 1;
    if (this.elapsed > 30 && this.manager.input.anyTriggered()) {
      void this.manager.softReset();
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = '#05060a';
    ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);

    const alpha = Math.min(1, this.elapsed / 30);
    const isJa = this.manager.vfs.getLocale() === 'ja';
    const title = isJa ? 'ゲームを終了しました' : '游戏已关闭';
    const hint = isJa
      ? '任意のキーまたはクリックでタイトルへ戻ります'
      : '按任意键或点击画面重新启动至标题画面';

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold 20px ${DEFAULT_FONT_STACK}`;
    ctx.fillStyle = '#d8e0f0';
    ctx.fillText(title, RGSS_WIDTH / 2, RGSS_HEIGHT / 2 - 18);

    ctx.font = `14px ${DEFAULT_FONT_STACK}`;
    ctx.fillStyle = '#8b96b0';
    ctx.fillText(hint, RGSS_WIDTH / 2, RGSS_HEIGHT / 2 + 18);
    ctx.restore();
  }
}

/**
 * `087_Scene_Gameover.rb` — Displays `Graphics/System/GameOver` and plays `gameover_me`.
 */
export class SceneGameover extends SceneBase {
  private gameoverBitmap: Bitmap | null = null;
  private elapsed = 0;

  public override async start(): Promise<void> {
    this.manager.audio.stopBgm();
    this.manager.audio.stopBgs();
    this.manager.runtime.i18n?.notifyActiveContext([], 0);
    const me = this.manager.runtime.db.system.gameover_me;
    if (me && me.name) {
      void this.manager.audio.playMe(me);
    }
    this.gameoverBitmap = await this.manager.vfs.system('GameOver');
    this.elapsed = 0;
  }

  public override update(): void {
    this.elapsed += 1;
    const input = this.manager.input;
    if (this.elapsed > 30 && (input.trigger('C') || input.trigger('B') || input.pointerClicked)) {
      void this.manager.softReset();
    }
  }

  public override render(ctx: CanvasRenderingContext2D): void {
    const canvas = this.gameoverBitmap?.getCanvas();
    if (canvas) {
      ctx.drawImage(canvas, 0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    } else {
      ctx.fillStyle = '#14050a';
      ctx.fillRect(0, 0, RGSS_WIDTH, RGSS_HEIGHT);
    }
  }
}

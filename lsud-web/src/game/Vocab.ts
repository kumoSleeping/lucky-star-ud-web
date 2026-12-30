import type { I18nBridge } from '../i18n/types';
import type { GameDatabase, RPGSystemTerms } from '../rvdata/types';

/**
 * Simple Ruby-compatible `%s` / `%d` sprintf helper.
 */
export function sprintf(fmt: string, ...args: (string | number)[]): string {
  let idx = 0;
  return fmt.replace(/%([%sd])/g, (_m, spec: string) => {
    if (spec === '%') return '%';
    const val = args[idx++];
    if (val === undefined) return '';
    return String(val);
  });
}

/**
 * Exact constants from `.work-scripts/002_Vocab.rb` + the 9 player-visible
 * custom script strings from `[098]`, `[100]`, `[105]`, `[106]`, mapped to
 * deterministic L10n keys (`SCRIPT:<idx>:L<line>` and `SYS:term:<key>`).
 */
export const VOCAB_DEFAULTS = {
  // 002_Vocab.rb
  ShopBuy: { key: 'SCRIPT:2:L11', ja: '購入する' },
  ShopSell: { key: 'SCRIPT:2:L12', ja: '売却する' },
  ShopCancel: { key: 'SCRIPT:2:L13', ja: 'やめる' },
  Possession: { key: 'SCRIPT:2:L14', ja: '持っている数' },

  ExpTotal: { key: 'SCRIPT:2:L17', ja: '現在の経験値' },
  ExpNext: { key: 'SCRIPT:2:L18', ja: '次の%sまで' },

  SaveMessage: { key: 'SCRIPT:2:L21', ja: 'どのファイルにセーブしますか？' },
  LoadMessage: { key: 'SCRIPT:2:L22', ja: 'どのファイルをロードしますか？' },
  File: { key: 'SCRIPT:2:L23', ja: 'ファイル' },

  PartyName: { key: 'SCRIPT:2:L26', ja: '%sたち' },

  Emerge: { key: 'SCRIPT:2:L29', ja: '%sが出現！' },
  Preemptive: { key: 'SCRIPT:2:L30', ja: '%sは先手を取った！' },
  Surprise: { key: 'SCRIPT:2:L31', ja: '%sは不意をつかれた！' },
  EscapeStart: { key: 'SCRIPT:2:L32', ja: '%sは逃げ出した！' },
  EscapeFailure: { key: 'SCRIPT:2:L33', ja: 'しかし逃げることはできなかった！' },

  Victory: { key: 'SCRIPT:2:L36', ja: '%sの勝利！' },
  Defeat: { key: 'SCRIPT:2:L37', ja: '%sは戦いに敗れた。' },
  ObtainExp: { key: 'SCRIPT:2:L38', ja: '%s の経験値を獲得！' },
  ObtainGold: { key: 'SCRIPT:2:L39', ja: 'お金を %s%s 手に入れた！' },
  ObtainItem: { key: 'SCRIPT:2:L40', ja: '%sを手に入れた！' },
  LevelUp: { key: 'SCRIPT:2:L41', ja: '%sは%s %s に上がった！' },
  ObtainSkill: { key: 'SCRIPT:2:L42', ja: '%sを覚えた！' },

  DoAttack: { key: 'SCRIPT:2:L45', ja: '%sの攻撃！' },
  DoGuard: { key: 'SCRIPT:2:L46', ja: '%sは身を守っている。' },
  DoEscape: { key: 'SCRIPT:2:L47', ja: '%sは逃げてしまった。' },
  DoWait: { key: 'SCRIPT:2:L48', ja: '%sは様子を見ている。' },
  UseItem: { key: 'SCRIPT:2:L49', ja: '%sは%sを使った！' },

  CriticalToEnemy: { key: 'SCRIPT:2:L52', ja: '会心の一撃！！' },
  CriticalToActor: { key: 'SCRIPT:2:L53', ja: '痛恨の一撃！！' },

  ActorDamage: { key: 'SCRIPT:2:L56', ja: '%sは %s のダメージを受けた！' },
  ActorLoss: { key: 'SCRIPT:2:L57', ja: '%sの%sが %s 減った！' },
  ActorDrain: { key: 'SCRIPT:2:L58', ja: '%sは%sを %s 奪われた！' },
  ActorNoDamage: { key: 'SCRIPT:2:L59', ja: '%sはダメージを受けていない！' },
  ActorNoHit: { key: 'SCRIPT:2:L60', ja: 'ミス！　%sはダメージを受けていない！' },
  ActorEvasion: { key: 'SCRIPT:2:L61', ja: '%sは攻撃をかわした！' },
  ActorRecovery: { key: 'SCRIPT:2:L62', ja: '%sの%sが %s 回復した！' },

  EnemyDamage: { key: 'SCRIPT:2:L65', ja: '%sに %s のダメージを与えた！' },
  EnemyLoss: { key: 'SCRIPT:2:L66', ja: '%sの%sが %s 減った！' },
  EnemyDrain: { key: 'SCRIPT:2:L67', ja: '%sの%sを %s 奪った！' },
  EnemyNoDamage: { key: 'SCRIPT:2:L68', ja: '%sにダメージを与えられない！' },
  EnemyNoHit: { key: 'SCRIPT:2:L69', ja: 'ミス！　%sにダメージを与えられない！' },
  EnemyEvasion: { key: 'SCRIPT:2:L70', ja: '%sは攻撃をかわした！' },
  EnemyRecovery: { key: 'SCRIPT:2:L71', ja: '%sの%sが %s 回復した！' },

  ActionFailure: { key: 'SCRIPT:2:L74', ja: '%sには効かなかった！' },

  // [098] 一時的に能力値が上下するスキル
  GainP: { key: 'SCRIPT:98:L15', ja: '%sの%sが %s 上がった！' },
  ActorLossP: { key: 'SCRIPT:98:L16', ja: '%sの%sが %s 下がった！' },
  EnemyLossP: { key: 'SCRIPT:98:L17', ja: '%sの%sを %s 下げた！' },

  // [100] 魔法反射ステート＆装備
  MagicReflect: { key: 'SCRIPT:100:L15', ja: '魔法障壁が魔法を跳ね返した！' },

  // [105] カウンター
  CounterAttack: { key: 'SCRIPT:105:L21', ja: '%sの反撃！' },

  // [106] 盗む
  StealNoItem: { key: 'SCRIPT:106:L16', ja: '%sは何も持っていない！' },
  StealFailure: { key: 'SCRIPT:106:L18', ja: '盗めなかった！' },
  StealItem: { key: 'SCRIPT:106:L22', ja: '%sから%sを盗んだ！' },
  StealGold: { key: 'SCRIPT:106:L27', ja: '%sから %s%s 盗んだ！' },
} as const;

export type VocabKey = keyof typeof VOCAB_DEFAULTS;

export class Vocab {
  constructor(
    private readonly db: GameDatabase,
    private i18n?: I18nBridge,
  ) {}

  public setI18n(i18n?: I18nBridge): void {
    this.i18n = i18n;
  }

  public get(name: VocabKey): string {
    const entry = VOCAB_DEFAULTS[name];
    return this.i18n ? this.i18n.translateField(entry.key, entry.ja) : entry.ja;
  }

  public term<K extends keyof RPGSystemTerms>(key: K): string {
    const ja = this.db.system.terms[key] ?? '';
    return this.i18n ? this.i18n.translateField(`SYS:term:${String(key)}`, ja) : ja;
  }

  get level(): string { return this.term('level'); }
  get levelA(): string { return this.term('level_a'); }
  get hp(): string { return this.term('hp'); }
  get hpA(): string { return this.term('hp_a'); }
  get mp(): string { return this.term('mp'); }
  get mpA(): string { return this.term('mp_a'); }
  get atk(): string { return this.term('atk'); }
  get def(): string { return this.term('def'); }
  get spi(): string { return this.term('spi'); }
  get agi(): string { return this.term('agi'); }
  get weapon(): string { return this.term('weapon'); }
  get armor1(): string { return this.term('armor1'); }
  get armor2(): string { return this.term('armor2'); }
  get armor3(): string { return this.term('armor3'); }
  get armor4(): string { return this.term('armor4'); }
  get weapon1(): string { return this.term('weapon1'); }
  get weapon2(): string { return this.term('weapon2'); }
  get attack(): string { return this.term('attack'); }
  get skill(): string { return this.term('skill'); }
  get guard(): string { return this.term('guard'); }
  get item(): string { return this.term('item'); }
  get equip(): string { return this.term('equip'); }
  get status(): string { return this.term('status'); }
  get save(): string { return this.term('save'); }
  get gameEnd(): string { return this.term('game_end'); }
  get fight(): string { return this.term('fight'); }
  get escape(): string { return this.term('escape'); }
  get newGame(): string { return this.term('new_game'); }
  get continueLabel(): string { return this.term('continue'); }
  get shutdown(): string { return this.term('shutdown'); }
  get toTitle(): string { return this.term('to_title'); }
  get cancel(): string { return this.term('cancel'); }
  get gold(): string { return this.term('gold'); }
}

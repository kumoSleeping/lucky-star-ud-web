import { rdiv } from '../math/ruby18';
import type {
  RPGBaseItem,
  RPGEnemy,
  RPGSkill,
  RPGState,
} from '../rvdata/types';

/**
 * Exact parser for all raw Japanese `@note` tags used by LSUD's 15 extension scripts:
 * - [095] KGC_CooperationSkill (連係スキル)
 * - [096] TYPE74RX-T Base Special Effects (特殊効果判定用ベーススクリプト Ver1.1)
 * - [097] TYPE74RX-T Plugin Special Damage (プラグイン式ダメージ特殊効果用 Ver1.05)
 * - [098] TYPE74RX-T Temporary Stat Changes (一時的に能力値が上下するスキル)
 * - [099] TYPE74RX-T Custom Weakness Elements (弱点属性設定)
 * - [100] TYPE74RX-T Magic Reflection State & Equip (魔法反射ステート＆装備)
 * - [101] TYPE74RX-T Mimic Skill (ものまねスキル)
 * - [102] TYPE74RX-T Enemy Multi-Action (敵キャラの複数回行動)
 * - [103] KGC_AdjustBattleWait (バトルウェイト調整)
 * - [104] TYPE74RX-T Weapon-Element Dependent Damage (武器属性依存ダメージ)
 * - [105] KGC_Counter (カウンター)
 * - [106] KGC_Steal (盗む)
 *
 * CRITICAL: Always operates on raw, untranslated Japanese `note` strings and
 * NEVER mutates the underlying `RPG::*` database objects so i18n translations
 * and repeated runtime resets remain 100% pure and deterministic.
 */

// ---------------------------------------------------------------------------
// Ruby 1.8 String#to_i helper
// ---------------------------------------------------------------------------

export function rubyToI(str: string | undefined | null): number {
  if (!str) return 0;
  const match = /^\s*([+-]?\d+)/.exec(str);
  if (!match) return 0;
  const n = Number.parseInt(match[1]!, 10);
  return Number.isNaN(n) ? 0 : n;
}

// ---------------------------------------------------------------------------
// [096] TYPE74RX-T RX_T module helpers
// ---------------------------------------------------------------------------

/**
 * Exact port of `RX_T.get_system_word_in_note(note, string, option = false)`
 * from `.work-scripts/096_特殊効果判定用ベーススクリプトVer1.1.rb`.
 */
export function rxGetSystemWordInNote(
  note: string,
  word: string,
  option = false,
): string {
  if (!note.includes(word)) {
    return '';
  }
  const wordsLoc = note.lastIndexOf(word);
  const scanTarget = wordsLoc > 0 ? note.slice(wordsLoc) : note;
  const param = scanTarget.match(/[-0-9]+/g) ?? [];
  if (param.length > 0 && option) {
    return word + param[0]!;
  }
  return word;
}

/**
 * Exact port of `RX_T.get_system_word_in_note2(note, string)`
 * from `.work-scripts/096_特殊効果判定用ベーススクリプトVer1.1.rb`.
 */
export function rxGetSystemWordInNote2(note: string, word: string): string {
  if (!note.includes(word)) {
    return '';
  }
  const wordsLoc = note.lastIndexOf(word) + word.length;
  const newWords = note.slice(wordsLoc);
  const param = newWords.split(/\s*,\s*/);
  let str = '';
  for (let i = 0; i < param.length; i++) {
    const numeric = rubyToI(param[i]);
    if (numeric > 0) {
      str += param[i]! + ',';
    } else {
      break;
    }
  }
  return word + str;
}

/**
 * Exact port of `RX_T.check_system_word_in_sys_str` / `_in_equip`.
 */
export function rxCheckSystemWord(sysStr: string, word: string): boolean {
  return sysStr.includes(word);
}

/**
 * Exact port of `RX_T.get_numeric_of_system_word_in_sys_str` / `_in_equip`.
 */
export function rxGetNumericOfSystemWord(sysStr: string, word: string): number {
  if (!sysStr.includes(word)) {
    return 0;
  }
  const wordsLoc = sysStr.lastIndexOf(word);
  const scanTarget = wordsLoc > 0 ? sysStr.slice(wordsLoc) : sysStr;
  const param = scanTarget.match(/[-0-9]+/g) ?? [];
  return param.length > 0 ? rubyToI(param[0]) : 0;
}

/**
 * Exact port of `RX_T.get_array_of_system_word_in_sys_str` / `_in_equip`.
 */
export function rxGetArrayOfSystemWord(sysStr: string, word: string): number[] {
  const elements: number[] = [];
  if (!sysStr.includes(word)) {
    return elements;
  }
  const wordsLoc = sysStr.lastIndexOf(word) + word.length;
  const newWords = sysStr.slice(wordsLoc);
  const param = newWords.split(/\s*,\s*/);
  for (let i = 0; i < param.length; i++) {
    const numeric = rubyToI(param[i]);
    if (numeric > 0) {
      elements.push(numeric);
    } else {
      break;
    }
  }
  return elements;
}

export type RxNoteOwnerKind = 'baseItem' | 'enemy' | 'state';

/**
 * Pure simulation of the exact `alias` chain for `rx_extract_sys_str_from_note`
 * across scripts [096], [098], [099], [100], [101], [102], [104].
 * Never mutates the source database object's `note`.
 */
export function extractRxNote(
  kind: RxNoteOwnerKind,
  rawNote: string,
): { rxSysStr: string; cleanedNote: string } {
  let note = rawNote ?? '';
  let copyStr = '';

  const stripOnce = (target: string): void => {
    const idx = note.indexOf(target);
    if (idx >= 0) {
      note = note.slice(0, idx) + note.slice(idx + target.length);
    }
  };

  if (kind === 'baseItem') {
    // [104] 武器属性依存ダメージ: RX-SYS, 武器属性依存, 武器属性含有
    for (const w of ['RX-SYS', '武器属性依存', '武器属性含有']) {
      const got = rxGetSystemWordInNote(note, w);
      if (got !== '') {
        copyStr += got;
        stripOnce(got);
        stripOnce('\r\n');
      }
    }
    // [101] ものまねスキル: ものまね
    {
      const got = rxGetSystemWordInNote(note, 'ものまね');
      copyStr += got;
      if (got !== '') stripOnce(got);
      stripOnce('\r\n');
    }
    // [100] 魔法反射ステート＆装備: 魔法反射, 魔反射無視
    for (const w of ['魔法反射', '魔反射無視']) {
      const got = rxGetSystemWordInNote(note, w);
      copyStr += got;
      if (got !== '') stripOnce(got);
      stripOnce('\r\n');
    }
    // [099] 弱点属性設定: 弱属性 (note2)
    {
      const got = rxGetSystemWordInNote2(note, '弱属性');
      if (got !== '') {
        copyStr += got;
        stripOnce(got);
        stripOnce('\r\n');
      }
    }
    // [098] 一時的に能力値が上下するスキル: 攻撃力変化, 防御力変化, 敏捷性変化, 精神力変化
    for (const w of ['攻撃力変化', '防御力変化', '敏捷性変化', '精神力変化']) {
      const got = rxGetSystemWordInNote(note, w, true);
      copyStr += got;
      if (got !== '') stripOnce(got);
      stripOnce('\r\n');
    }
    return { rxSysStr: copyStr, cleanedNote: note };
  }

  if (kind === 'state') {
    // [100] 魔法反射
    {
      const got = rxGetSystemWordInNote(note, '魔法反射');
      copyStr += got;
      if (got !== '') stripOnce(got);
      stripOnce('\r\n');
    }
    // [099] 弱属性 (note2)
    {
      const got = rxGetSystemWordInNote2(note, '弱属性');
      if (got !== '') {
        copyStr += got;
        stripOnce(got);
        stripOnce('\r\n');
      }
    }
    return { rxSysStr: copyStr, cleanedNote: note };
  }

  // kind === 'enemy'
  // [102] 敵キャラの複数回行動: 行動回数 (`@note = @note.sub(rx_get_sys, ""); @note = @note.sub("\r\n", "")` runs inside `RPG::Enemy#note` before KGC_Counter / KGC_Steal)
  {
    const got = rxGetSystemWordInNote(note, '行動回数', true);
    copyStr += got;
    if (got !== '') stripOnce(got);
    stripOnce('\r\n');
  }
  return { rxSysStr: copyStr, cleanedNote: note };
}

export function extractRxSysStr(kind: RxNoteOwnerKind, rawNote: string): string {
  return extractRxNote(kind, rawNote).rxSysStr;
}

// ---------------------------------------------------------------------------
// [095] KGC_CooperationSkill (連係スキル)
// ---------------------------------------------------------------------------

export const KGC_COOPERATION_CONFIG = {
  NAME_SEPARATOR: '、',
  EXECUTE_ORIGIN_SKILL: false,
  SAME_TARGET_ONLY: false,
  PERMIT_ENEMY: true,
} as const;

const COOP_PARAMS_MAP: Record<'levelAvg' | 'levelMax', RegExp> = {
  levelAvg: /(?:AVG_LEVEL|平均レベル)/i,
  levelMax: /(?:(?:MAX_)?LEVEL|(?:最[大高])?レベル)/i,
};

const COOP_ARRAYS_MAP: Record<'attackElement' | 'state', RegExp> = {
  attackElement: /(?:ATTACK_ELEMENT|攻撃属性)/i,
  state: /(?:STATE|ステート)/i,
};

const REG_BEGIN_COOPERATE = /<(?:COOPERATION_SKILL|連[係繋]スキル)>/i;
const REG_END_COOPERATE = /<\/(?:COOPERATION_SKILL|連[係繋]スキル)>/i;
const REG_NEED_SKILLS = /^\s*(?:NEED_SKILLS?|必要スキル)\s*(\d+(?:\s*,\s*\d+)*)\s*/i;
const REG_COOPERATE_PARAMS = /^\s*([^:+\-\d\s]+)\s*(\d+)\s*(OVER|UNDER|以上|以下)?\s*$/i;
const REG_COOPERATE_ARRAYS = /^\s*([^:+\-\d\s]+)\s*(\d+(?:\s*,\s*-?\d+)*)\s*$/i;

export interface CooperationSkillData {
  skillId: number;
  needSkills: number[][];
  params: Partial<Record<'levelAvg' | 'levelMax', number>>;
  paramsOver: Partial<Record<'levelAvg' | 'levelMax', boolean>>;
  needArrays: Partial<Record<'attackElement' | 'state', number[]>>;
  disuseArrays: Partial<Record<'attackElement' | 'state', number[]>>;
}

export function isCooperationSkillNote(note: string | undefined | null): boolean {
  if (!note) return false;
  for (const rawLine of note.split('\n')) {
    if (REG_BEGIN_COOPERATE.test(rawLine)) {
      return true;
    }
  }
  return false;
}

export function parseCooperationSkillNote(
  skillId: number,
  note: string,
): CooperationSkillData {
  const data: CooperationSkillData = {
    skillId,
    needSkills: [],
    params: {},
    paramsOver: {},
    needArrays: {},
    disuseArrays: {},
  };

  let coopFlag = false;
  for (const rawLine of note.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    if (REG_BEGIN_COOPERATE.test(line)) {
      coopFlag = true;
      continue;
    }
    if (REG_END_COOPERATE.test(line)) {
      coopFlag = false;
      continue;
    }
    if (!coopFlag) continue;

    let m = REG_NEED_SKILLS.exec(line);
    if (m) {
      const nums = m[1]!.match(/-?\d+/g) ?? [];
      const uniq: number[] = [];
      for (const s of nums) {
        const n = rubyToI(s);
        if (!uniq.includes(n)) uniq.push(n);
      }
      data.needSkills.push(uniq);
      continue;
    }

    m = REG_COOPERATE_PARAMS.exec(line);
    if (m) {
      const paramName = m[1]!;
      const value = rubyToI(m[2]);
      const cond = m[3] ?? '';
      for (const k of ['levelAvg', 'levelMax'] as const) {
        if (COOP_PARAMS_MAP[k].test(paramName)) {
          data.params[k] = value;
          data.paramsOver[k] = !/UNDER|以下/i.test(cond);
          break;
        }
      }
      continue;
    }

    m = REG_COOPERATE_ARRAYS.exec(line);
    if (m) {
      const paramName = m[1]!;
      const nums = m[2]!.match(/-?\d+/g) ?? [];
      for (const k of ['attackElement', 'state'] as const) {
        if (COOP_ARRAYS_MAP[k].test(paramName)) {
          if (!data.needArrays[k]) {
            data.needArrays[k] = [];
            data.disuseArrays[k] = [];
          }
          for (const s of nums) {
            const n = rubyToI(s);
            if (n > 0) {
              if (!data.needArrays[k]!.includes(n)) data.needArrays[k]!.push(n);
            } else {
              const abs = Math.abs(n);
              if (!data.disuseArrays[k]!.includes(abs)) {
                data.disuseArrays[k]!.push(abs);
              }
            }
          }
          break;
        }
      }
    }
  }

  return data;
}

export function extractAllCooperationSkills(
  skills: (RPGSkill | null)[],
): CooperationSkillData[] {
  const list: CooperationSkillData[] = [];
  for (const skill of skills) {
    if (!skill) continue;
    if (!isCooperationSkillNote(skill.note)) continue;
    list.push(parseCooperationSkillNote(skill.id, skill.note));
  }
  return list;
}

// ---------------------------------------------------------------------------
// [103] KGC_AdjustBattleWait (バトルウェイト調整)
// ---------------------------------------------------------------------------

export const KGC_INITIAL_BATTLE_WAIT = 70;

export function calcAdjustedBattleWait(
  duration: number,
  battleWait: number,
): number {
  return Math.max(rdiv(duration * battleWait, 100), 1);
}

// ---------------------------------------------------------------------------
// [105] KGC_Counter (カウンター)
// ---------------------------------------------------------------------------

export const KGC_COUNTER = {
  RESTRICT_COUNTER: true,
  KIND_ALL: -1,
  KIND_BASIC: 0,
  KIND_SKILL: 1,
  KIND_ITEM: 2,
  BASIC_ATTACK: 0,
  BASIC_GUARD: 1,
  TYPE_ALL: -1,
  TYPE_PHYSICAL: 0,
  TYPE_MAGICAL: 1,
} as const;

export interface CounterConditionData {
  kind: number;
  basic: number;
  skillIds: number[];
  itemIds: number[];
  type: number;
  elementSet: number[];
  atkF: number;
  spiF: number;
  ignoreTarget: boolean;
}

export interface CounterActionData {
  kind: number;
  basic: number;
  skillId: number;
  itemId: number;
  executeProb: number;
  condition: CounterConditionData;
}

const REG_BEGIN_COUNTER =
  /<(?:COUNTER|カウンター)\s*([ASI])(\s*:\s*\d+)?(\s+\d+[%％])?(\s*\/)?>/i;
const REG_END_COUNTER = /<\/(?:COUNTER|カウンター)>/i;
const REG_COUNTER_KIND =
  /^\s*(?:KIND|種別)\s*([AGSI])(\s*:\s*\d+(?:\s*,\s*\d+)*)?/i;
const REG_COUNTER_ATTACK_TYPE =
  /^\s*(PHYSICAL|MAGICAL|物理|魔法)(?:_ATTACK|攻撃)/i;
const REG_COUNTER_ELEMENT = /^\s*(?:ELEMENT|属性)\s*(\d+(?:\s*,\s*\d+)*)/i;
const REG_COUNTER_ATK_F = /^\s*(?:ATK_F|打撃関係度)\s*(\d+)(?:\s*以上)?/i;
const REG_COUNTER_SPI_F = /^\s*(?:SPI_F|精神関係度)\s*(\d+)(?:\s*以上)?/i;
const REG_COUNTER_IGNORE_TARGET = /^\s*(?:IGNORE_TARGET|ターゲット無視)/i;

const COUNTER_KIND_MAP: Record<string, number> = {
  A: KGC_COUNTER.KIND_BASIC,
  G: KGC_COUNTER.KIND_BASIC,
  S: KGC_COUNTER.KIND_SKILL,
  I: KGC_COUNTER.KIND_ITEM,
};

const COUNTER_BASIC_MAP: Record<string, number> = {
  A: KGC_COUNTER.BASIC_ATTACK,
  G: KGC_COUNTER.BASIC_GUARD,
};

const COUNTER_TYPE_MAP: Record<string, number> = {
  PHYSICAL: KGC_COUNTER.TYPE_PHYSICAL,
  物理: KGC_COUNTER.TYPE_PHYSICAL,
  MAGICAL: KGC_COUNTER.TYPE_MAGICAL,
  魔法: KGC_COUNTER.TYPE_MAGICAL,
};

function createEmptyCounterAction(): CounterActionData {
  return {
    kind: KGC_COUNTER.KIND_BASIC,
    basic: 0,
    skillId: 0,
    itemId: 0,
    executeProb: 100,
    condition: {
      kind: KGC_COUNTER.KIND_ALL,
      basic: KGC_COUNTER.BASIC_ATTACK,
      skillIds: [],
      itemIds: [],
      type: KGC_COUNTER.TYPE_ALL,
      elementSet: [],
      atkF: 0,
      spiF: 0,
      ignoreTarget: false,
    },
  };
}

export function parseCounterActions(note: string | undefined | null): CounterActionData[] {
  if (!note) return [];
  const result: CounterActionData[] = [];
  let counterFlag = false;
  let action: CounterActionData | null = null;

  for (const line of note.split(/[\r\n]+/)) {
    const beginMatch = REG_BEGIN_COUNTER.exec(line);
    if (beginMatch) {
      action = createEmptyCounterAction();
      if (beginMatch[1]) {
        action.kind = COUNTER_KIND_MAP[beginMatch[1].toUpperCase()] ?? KGC_COUNTER.KIND_BASIC;
      }
      if (action.kind === KGC_COUNTER.KIND_SKILL) {
        if (!beginMatch[2]) continue;
        const d = /\d+/.exec(beginMatch[2]);
        action.skillId = d ? rubyToI(d[0]) : 0;
      } else if (action.kind === KGC_COUNTER.KIND_ITEM) {
        if (!beginMatch[2]) continue;
        const d = /\d+/.exec(beginMatch[2]);
        action.itemId = d ? rubyToI(d[0]) : 0;
      }
      if (beginMatch[3]) {
        const d = /\d+/.exec(beginMatch[3]);
        if (d) action.executeProb = rubyToI(d[0]);
      }
      counterFlag = true;
      if (beginMatch[4]) {
        result.push(action);
        counterFlag = false;
      }
      continue;
    }

    if (!counterFlag || !action) continue;

    if (REG_END_COUNTER.test(line)) {
      result.push(action);
      counterFlag = false;
      continue;
    }

    let m = REG_COUNTER_KIND.exec(line);
    if (m) {
      const kChar = m[1]!.toUpperCase();
      action.condition.kind = COUNTER_KIND_MAP[kChar] ?? KGC_COUNTER.KIND_ALL;
      if (action.condition.kind === KGC_COUNTER.KIND_BASIC) {
        action.condition.basic = COUNTER_BASIC_MAP[kChar] ?? KGC_COUNTER.BASIC_ATTACK;
      }
      if (m[2]) {
        const ids = (m[2].match(/\d+/g) ?? []).map((s) => rubyToI(s));
        if (action.condition.kind === KGC_COUNTER.KIND_SKILL) {
          action.condition.skillIds = ids;
        } else if (action.condition.kind === KGC_COUNTER.KIND_ITEM) {
          action.condition.itemIds = ids;
        }
      }
      continue;
    }

    m = REG_COUNTER_ATTACK_TYPE.exec(line);
    if (m) {
      const t = m[1]!.toUpperCase();
      action.condition.type = COUNTER_TYPE_MAP[t] ?? COUNTER_TYPE_MAP[m[1]!] ?? KGC_COUNTER.TYPE_ALL;
      continue;
    }

    m = REG_COUNTER_ELEMENT.exec(line);
    if (m) {
      for (const s of m[1]!.match(/\d+/g) ?? []) {
        const n = rubyToI(s);
        if (!action.condition.elementSet.includes(n)) {
          action.condition.elementSet.push(n);
        }
      }
      continue;
    }

    m = REG_COUNTER_ATK_F.exec(line);
    if (m) {
      action.condition.atkF = rubyToI(m[1]);
      continue;
    }

    m = REG_COUNTER_SPI_F.exec(line);
    if (m) {
      action.condition.spiF = rubyToI(m[1]);
      continue;
    }

    if (REG_COUNTER_IGNORE_TARGET.test(line)) {
      action.condition.ignoreTarget = true;
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// [106] KGC_Steal (盗む)
// ---------------------------------------------------------------------------

export const STEAL_KIND = {
  ITEM: 1,
  WEAPON: 2,
  ARMOR: 3,
  GOLD: 4,
} as const;

export interface StealObjectData {
  kind: 1 | 2 | 3 | 4;
  itemId: number;
  weaponId: number;
  armorId: number;
  gold: number;
  successProb: number;
  denominator: number;
}

const REG_SKILL_STEAL = /<(?:STEAL|盗む)>/i;
const REG_ENEMY_STEAL_OBJECT = /<(?:STEAL|盗む)\s*([IWAG]):(\d+)\s+(\d+)([%％])?>/i;

export function isStealSkillNote(note: string | undefined | null): boolean {
  if (!note) return false;
  for (const line of note.split(/[\r\n]+/)) {
    if (REG_SKILL_STEAL.test(line)) {
      return true;
    }
  }
  return false;
}

export function parseStealObjects(note: string | undefined | null): StealObjectData[] {
  if (!note) return [];
  const list: StealObjectData[] = [];
  for (const line of note.split(/[\r\n]+/)) {
    const m = REG_ENEMY_STEAL_OBJECT.exec(line);
    if (!m) continue;
    const code = m[1]!.toUpperCase();
    const idOrGold = rubyToI(m[2]);
    const rate = rubyToI(m[3]);
    const isPercent = m[4] !== undefined;

    const obj: StealObjectData = {
      kind: STEAL_KIND.ITEM,
      itemId: 0,
      weaponId: 0,
      armorId: 0,
      gold: 0,
      successProb: isPercent ? rate : 0,
      denominator: isPercent ? 1 : rate,
    };

    if (code === 'I') {
      obj.kind = STEAL_KIND.ITEM;
      obj.itemId = idOrGold;
    } else if (code === 'W') {
      obj.kind = STEAL_KIND.WEAPON;
      obj.weaponId = idOrGold;
    } else if (code === 'A') {
      obj.kind = STEAL_KIND.ARMOR;
      obj.armorId = idOrGold;
    } else if (code === 'G') {
      obj.kind = STEAL_KIND.GOLD;
      obj.gold = idOrGold;
    } else {
      continue;
    }
    list.push(obj);
  }
  return list;
}

// ---------------------------------------------------------------------------
// Pure per-object metadata cache (WeakMap, never mutates DB objects)
// ---------------------------------------------------------------------------

export interface ParsedBaseItemMeta {
  rxSysStr: string;
  counterActions: CounterActionData[];
  isSteal: boolean;
  isCooperation: boolean;
  cooperation: CooperationSkillData | null;
}

export interface ParsedEnemyMeta {
  rxSysStr: string;
  actionCount: number;
  counterActions: CounterActionData[];
  stealObjects: StealObjectData[];
}

export interface ParsedStateMeta {
  rxSysStr: string;
  hasMagicReflect: boolean;
  weakElements: number[];
  counterActions: CounterActionData[];
}

const baseItemMetaCache = new WeakMap<RPGBaseItem, ParsedBaseItemMeta>();
const enemyMetaCache = new WeakMap<RPGEnemy, ParsedEnemyMeta>();
const stateMetaCache = new WeakMap<RPGState, ParsedStateMeta>();

export function getBaseItemMeta(item: RPGBaseItem | null | undefined): ParsedBaseItemMeta {
  if (!item) {
    return {
      rxSysStr: '',
      counterActions: [],
      isSteal: false,
      isCooperation: false,
      cooperation: null,
    };
  }
  const cached = baseItemMetaCache.get(item);
  if (cached) return cached;

  const rawNote = item.note ?? '';
  const { rxSysStr, cleanedNote } = extractRxNote('baseItem', rawNote);
  const isCoop = isCooperationSkillNote(cleanedNote);
  const meta: ParsedBaseItemMeta = {
    rxSysStr,
    counterActions: parseCounterActions(cleanedNote),
    isSteal: isStealSkillNote(cleanedNote),
    isCooperation: isCoop,
    cooperation: isCoop ? parseCooperationSkillNote(item.id, cleanedNote) : null,
  };
  baseItemMetaCache.set(item, meta);
  return meta;
}

export function getEnemyMeta(enemy: RPGEnemy | null | undefined): ParsedEnemyMeta {
  if (!enemy) {
    return {
      rxSysStr: '',
      actionCount: 0,
      counterActions: [],
      stealObjects: [],
    };
  }
  const cached = enemyMetaCache.get(enemy);
  if (cached) return cached;

  const rawNote = enemy.note ?? '';
  const { rxSysStr, cleanedNote } = extractRxNote('enemy', rawNote);
  const meta: ParsedEnemyMeta = {
    rxSysStr,
    actionCount: rxGetNumericOfSystemWord(rxSysStr, '行動回数'),
    counterActions: parseCounterActions(cleanedNote),
    stealObjects: parseStealObjects(cleanedNote),
  };
  enemyMetaCache.set(enemy, meta);
  return meta;
}

export function getStateMeta(state: RPGState | null | undefined): ParsedStateMeta {
  if (!state) {
    return {
      rxSysStr: '',
      hasMagicReflect: false,
      weakElements: [],
      counterActions: [],
    };
  }
  const cached = stateMetaCache.get(state);
  if (cached) return cached;

  const rawNote = state.note ?? '';
  const { rxSysStr, cleanedNote } = extractRxNote('state', rawNote);
  const meta: ParsedStateMeta = {
    rxSysStr,
    hasMagicReflect: rxCheckSystemWord(rxSysStr, '魔法反射'),
    weakElements: rxGetArrayOfSystemWord(rxSysStr, '弱属性'),
    counterActions: parseCounterActions(cleanedNote),
  };
  stateMetaCache.set(state, meta);
  return meta;
}

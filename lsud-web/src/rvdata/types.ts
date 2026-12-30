import { clamp } from '../math/ruby18';

/**
 * Core RGSS2 built-in value types (`Table`, `Color`, `Tone`, `Rect`)
 * with exact IEEE-754 float64 / Int16Array semantics matching RGSS200J.dll.
 */

export class Table {
  public dims: 1 | 2 | 3;
  public xsize: number;
  public ysize: number;
  public zsize: number;
  public data: Int16Array;

  constructor(xsize: number, ysize?: number, zsize?: number) {
    if (zsize !== undefined) {
      this.dims = 3;
      this.xsize = Math.max(0, xsize | 0);
      this.ysize = Math.max(0, ysize! | 0);
      this.zsize = Math.max(0, zsize | 0);
    } else if (ysize !== undefined) {
      this.dims = 2;
      this.xsize = Math.max(0, xsize | 0);
      this.ysize = Math.max(0, ysize | 0);
      this.zsize = 1;
    } else {
      this.dims = 1;
      this.xsize = Math.max(0, xsize | 0);
      this.ysize = 1;
      this.zsize = 1;
    }
    this.data = new Int16Array(this.xsize * this.ysize * this.zsize);
  }

  public get(x: number, y = 0, z = 0): number {
    if (x < 0 || x >= this.xsize || y < 0 || y >= this.ysize || z < 0 || z >= this.zsize) {
      return 0;
    }
    return this.data[x + y * this.xsize + z * this.xsize * this.ysize]!;
  }

  public set(x: number, y: number, z: number, val: number): void;
  public set(x: number, y: number, val: number): void;
  public set(x: number, val: number): void;
  public set(x: number, a: number, b?: number, c?: number): void {
    let y = 0;
    let z = 0;
    let val = 0;
    if (c !== undefined) {
      y = a;
      z = b!;
      val = c;
    } else if (b !== undefined) {
      y = a;
      val = b;
    } else {
      val = a;
    }
    if (x < 0 || x >= this.xsize || y < 0 || y >= this.ysize || z < 0 || z >= this.zsize) {
      return;
    }
    this.data[x + y * this.xsize + z * this.xsize * this.ysize] = val;
  }

  public resize(xsize: number, ysize?: number, zsize?: number): void {
    const nx = Math.max(0, xsize | 0);
    const ny = ysize !== undefined ? Math.max(0, ysize | 0) : 1;
    const nz = zsize !== undefined ? Math.max(0, zsize | 0) : 1;
    const next = new Int16Array(nx * ny * nz);
    const cx = Math.min(this.xsize, nx);
    const cy = Math.min(this.ysize, ny);
    const cz = Math.min(this.zsize, nz);
    for (let z = 0; z < cz; z++) {
      for (let y = 0; y < cy; y++) {
        for (let x = 0; x < cx; x++) {
          next[x + y * nx + z * nx * ny] = this.data[x + y * this.xsize + z * this.xsize * this.ysize]!;
        }
      }
    }
    this.dims = zsize !== undefined ? 3 : ysize !== undefined ? 2 : 1;
    this.xsize = nx;
    this.ysize = ny;
    this.zsize = nz;
    this.data = next;
  }

  public clone(): Table {
    const t = new Table(
      this.xsize,
      this.dims >= 2 ? this.ysize : undefined,
      this.dims === 3 ? this.zsize : undefined,
    );
    t.data.set(this.data);
    return t;
  }
}

export class Color {
  private _red = 0;
  private _green = 0;
  private _blue = 0;
  private _alpha = 255;

  constructor(red = 0, green = 0, blue = 0, alpha = 255) {
    this.set(red, green, blue, alpha);
  }

  get red(): number { return this._red; }
  set red(v: number) { this._red = clamp(Number(v), 0, 255); }
  get green(): number { return this._green; }
  set green(v: number) { this._green = clamp(Number(v), 0, 255); }
  get blue(): number { return this._blue; }
  set blue(v: number) { this._blue = clamp(Number(v), 0, 255); }
  get alpha(): number { return this._alpha; }
  set alpha(v: number) { this._alpha = clamp(Number(v), 0, 255); }

  public set(redOrColor: number | Color, green = 0, blue = 0, alpha = 255): this {
    if (redOrColor instanceof Color) {
      this._red = redOrColor._red;
      this._green = redOrColor._green;
      this._blue = redOrColor._blue;
      this._alpha = redOrColor._alpha;
    } else {
      this.red = redOrColor;
      this.green = green;
      this.blue = blue;
      this.alpha = alpha;
    }
    return this;
  }

  public clone(): Color {
    return new Color(this._red, this._green, this._blue, this._alpha);
  }
}

export class Tone {
  private _red = 0;
  private _green = 0;
  private _blue = 0;
  private _gray = 0;

  constructor(red = 0, green = 0, blue = 0, gray = 0) {
    this.set(red, green, blue, gray);
  }

  get red(): number { return this._red; }
  set red(v: number) { this._red = clamp(Number(v), -255, 255); }
  get green(): number { return this._green; }
  set green(v: number) { this._green = clamp(Number(v), -255, 255); }
  get blue(): number { return this._blue; }
  set blue(v: number) { this._blue = clamp(Number(v), -255, 255); }
  get gray(): number { return this._gray; }
  set gray(v: number) { this._gray = clamp(Number(v), 0, 255); }

  public set(redOrTone: number | Tone, green = 0, blue = 0, gray = 0): this {
    if (redOrTone instanceof Tone) {
      this._red = redOrTone._red;
      this._green = redOrTone._green;
      this._blue = redOrTone._blue;
      this._gray = redOrTone._gray;
    } else {
      this.red = redOrTone;
      this.green = green;
      this.blue = blue;
      this.gray = gray;
    }
    return this;
  }

  public clone(): Tone {
    return new Tone(this._red, this._green, this._blue, this._gray);
  }
}

export class Rect {
  public x: number;
  public y: number;
  public width: number;
  public height: number;

  constructor(x = 0, y = 0, width = 0, height = 0) {
    this.x = x | 0;
    this.y = y | 0;
    this.width = width | 0;
    this.height = height | 0;
  }

  public set(xOrRect: number | Rect, y = 0, width = 0, height = 0): this {
    if (xOrRect instanceof Rect) {
      this.x = xOrRect.x;
      this.y = xOrRect.y;
      this.width = xOrRect.width;
      this.height = xOrRect.height;
    } else {
      this.x = xOrRect | 0;
      this.y = y | 0;
      this.width = width | 0;
      this.height = height | 0;
    }
    return this;
  }

  public empty(): this {
    this.x = 0;
    this.y = 0;
    this.width = 0;
    this.height = 0;
    return this;
  }

  public clone(): Rect {
    return new Rect(this.x, this.y, this.width, this.height);
  }
}

export interface RPGAudioFile {
  __class?: string;
  name: string;
  volume: number;
  pitch: number;
}

export interface RPGActor {
  id: number;
  name: string;
  class_id: number;
  initial_level: number;
  exp_basis: number;
  exp_inflation: number;
  character_name: string;
  character_index: number;
  face_name: string;
  face_index: number;
  parameters: Table;
  weapon_id: number;
  armor1_id: number;
  armor2_id: number;
  armor3_id: number;
  armor4_id: number;
  two_swords_style: boolean;
  fix_equipment: boolean;
  auto_battle: boolean;
  super_guard: boolean;
  pharmacology: boolean;
  critical_bonus: boolean;
}

export interface RPGClassLearning {
  level: number;
  skill_id: number;
}

export interface RPGClass {
  id: number;
  name: string;
  position: number;
  weapon_set: number[];
  armor_set: number[];
  element_ranks: Table;
  state_ranks: Table;
  learnings: RPGClassLearning[];
  skill_name_valid: boolean;
  skill_name: string;
}

export interface RPGBaseItem {
  id: number;
  name: string;
  icon_index: number;
  description: string;
  note: string;
}

export interface RPGUsableItem extends RPGBaseItem {
  scope: number;
  occasion: number;
  speed: number;
  animation_id: number;
  common_event_id: number;
  base_damage: number;
  variance: number;
  atk_f: number;
  spi_f: number;
  physical_attack: boolean;
  damage_to_mp: boolean;
  absorb_damage: boolean;
  ignore_defense: boolean;
  element_set: number[];
  plus_state_set: number[];
  minus_state_set: number[];
}

export interface RPGSkill extends RPGUsableItem {
  mp_cost: number;
  hit: number;
  message1: string;
  message2: string;
}

export interface RPGItem extends RPGUsableItem {
  price: number;
  consumable: boolean;
  hp_recovery_rate: number;
  hp_recovery: number;
  mp_recovery_rate: number;
  mp_recovery: number;
  parameter_type: number;
  parameter_points: number;
}

export interface RPGWeapon extends RPGBaseItem {
  animation_id: number;
  price: number;
  hit: number;
  atk: number;
  def: number;
  spi: number;
  agi: number;
  two_handed: boolean;
  fast_attack: boolean;
  dual_attack: boolean;
  critical_bonus: boolean;
  element_set: number[];
  state_set: number[];
}

export interface RPGArmor extends RPGBaseItem {
  kind: number;
  price: number;
  eva: number;
  atk: number;
  def: number;
  spi: number;
  agi: number;
  prevent_critical: boolean;
  half_mp_cost: boolean;
  double_exp_gain: boolean;
  auto_hp_recover: boolean;
  element_set: number[];
  state_set: number[];
}

export interface RPGEnemyDropItem {
  kind: number;
  item_id: number;
  weapon_id: number;
  armor_id: number;
  denominator: number;
}

export interface RPGEnemyAction {
  kind: number;
  basic: number;
  skill_id: number;
  condition_type: number;
  condition_param1: number;
  condition_param2: number;
  rating: number;
}

export interface RPGEnemy {
  id: number;
  name: string;
  battler_name: string;
  battler_hue: number;
  maxhp: number;
  maxmp: number;
  atk: number;
  def: number;
  spi: number;
  agi: number;
  hit: number;
  eva: number;
  exp: number;
  gold: number;
  drop_item1: RPGEnemyDropItem;
  drop_item2: RPGEnemyDropItem;
  levitate: boolean;
  has_critical: boolean;
  element_ranks: Table;
  state_ranks: Table;
  actions: RPGEnemyAction[];
  note: string;
}

export interface RPGState {
  id: number;
  name: string;
  icon_index: number;
  restriction: number;
  priority: number;
  atk_rate: number;
  def_rate: number;
  spi_rate: number;
  agi_rate: number;
  nonresistance: boolean;
  offset_by_opposite: boolean;
  slip_damage: boolean;
  reduce_hit_ratio: boolean;
  battle_only: boolean;
  release_by_damage: boolean;
  hold_turn: number;
  auto_release_prob: number;
  message1: string;
  message2: string;
  message3: string;
  message4: string;
  element_set: number[];
  state_set: number[];
  note: string;
}

export interface RPGEventCommand {
  code: number;
  indent: number;
  parameters: unknown[];
}

export interface RPGMoveCommand {
  code: number;
  parameters: unknown[];
}

export interface RPGMoveRoute {
  repeat: boolean;
  skippable: boolean;
  wait: boolean;
  list: RPGMoveCommand[];
}

export interface RPGTroopMember {
  enemy_id: number;
  x: number;
  y: number;
  hidden: boolean;
  immortal: boolean;
}

export interface RPGTroopPageCondition {
  turn_ending: boolean;
  turn_valid: boolean;
  enemy_valid: boolean;
  actor_valid: boolean;
  switch_valid: boolean;
  turn_a: number;
  turn_b: number;
  enemy_index: number;
  enemy_hp: number;
  actor_id: number;
  actor_hp: number;
  switch_id: number;
}

export interface RPGTroopPage {
  condition: RPGTroopPageCondition;
  span: number;
  list: RPGEventCommand[];
}

export interface RPGTroop {
  id: number;
  name: string;
  members: RPGTroopMember[];
  pages: RPGTroopPage[];
}

export interface RPGAnimationFrame {
  cell_max: number;
  cell_data: Table;
}

export interface RPGAnimationTiming {
  frame: number;
  se: RPGAudioFile;
  flash_scope: number;
  flash_color: Color;
  flash_duration: number;
}

export interface RPGAnimation {
  id: number;
  name: string;
  animation1_name: string;
  animation1_hue: number;
  animation2_name: string;
  animation2_hue: number;
  position: number;
  frame_max: number;
  frames: RPGAnimationFrame[];
  timings: RPGAnimationTiming[];
}

export interface RPGCommonEvent {
  id: number;
  name: string;
  trigger: number;
  switch_id: number;
  list: RPGEventCommand[];
}

export interface RPGSystemVehicle {
  character_name: string;
  character_index: number;
  bgm: RPGAudioFile;
  start_map_id: number;
  start_x: number;
  start_y: number;
}

export interface RPGSystemTerms {
  level: string;
  level_a: string;
  hp: string;
  hp_a: string;
  mp: string;
  mp_a: string;
  atk: string;
  def: string;
  spi: string;
  agi: string;
  weapon: string;
  armor1: string;
  armor2: string;
  armor3: string;
  armor4: string;
  weapon1: string;
  weapon2: string;
  attack: string;
  skill: string;
  guard: string;
  item: string;
  equip: string;
  status: string;
  save: string;
  game_end: string;
  fight: string;
  escape: string;
  new_game: string;
  continue: string;
  shutdown: string;
  to_title: string;
  cancel: string;
  gold: string;
}

export interface RPGSystem {
  game_title: string;
  version_id: number;
  party_members: number[];
  elements: (string | null)[];
  switches: (string | null)[];
  variables: (string | null)[];
  passages: Table;
  boat: RPGSystemVehicle;
  ship: RPGSystemVehicle;
  airship: RPGSystemVehicle;
  title_bgm: RPGAudioFile;
  battle_bgm: RPGAudioFile;
  battle_end_me: RPGAudioFile;
  gameover_me: RPGAudioFile;
  sounds: RPGAudioFile[];
  test_battlers: unknown[];
  test_troop_id: number;
  start_map_id: number;
  start_x: number;
  start_y: number;
  terms: RPGSystemTerms;
  battler_name: string;
  battler_hue: number;
  edit_map_id: number;
}

export interface RPGArea {
  id: number;
  name: string;
  map_id: number;
  rect: Rect;
  encounter_list: number[];
  order: number;
}

export interface RPGMapInfo {
  name: string;
  parent_id: number;
  order: number;
  expanded: boolean;
  scroll_x: number;
  scroll_y: number;
}

export interface RPGEventPageCondition {
  switch1_valid: boolean;
  switch2_valid: boolean;
  variable_valid: boolean;
  self_switch_valid: boolean;
  item_valid: boolean;
  actor_valid: boolean;
  switch1_id: number;
  switch2_id: number;
  variable_id: number;
  variable_value: number;
  self_switch_ch: string;
  item_id: number;
  actor_id: number;
}

export interface RPGEventPageGraphic {
  tile_id: number;
  character_name: string;
  character_index: number;
  direction: number;
  pattern: number;
}

export interface RPGEventPage {
  condition: RPGEventPageCondition;
  graphic: RPGEventPageGraphic;
  move_type: number;
  move_speed: number;
  move_frequency: number;
  move_route: RPGMoveRoute;
  walk_anime: boolean;
  step_anime: boolean;
  direction_fix: boolean;
  through: boolean;
  priority_type: number;
  trigger: number;
  list: RPGEventCommand[];
}

export interface RPGEvent {
  id: number;
  name: string;
  x: number;
  y: number;
  pages: RPGEventPage[];
}

export interface RPGMap {
  width: number;
  height: number;
  scroll_type: number;
  autoplay_bgm: boolean;
  bgm: RPGAudioFile;
  autoplay_bgs: boolean;
  bgs: RPGAudioFile;
  disable_dashing: boolean;
  encounter_list: number[];
  encounter_step: number;
  parallax_name: string;
  parallax_loop_x: boolean;
  parallax_loop_y: boolean;
  parallax_sx: number;
  parallax_sy: number;
  parallax_show: boolean;
  data: Table;
  events: Record<number, RPGEvent>;
}

export interface ScriptEntry {
  index: number;
  id: number;
  title: string;
  source: string;
}

export interface GameDatabase {
  actors: (RPGActor | null)[];
  classes: (RPGClass | null)[];
  skills: (RPGSkill | null)[];
  items: (RPGItem | null)[];
  weapons: (RPGWeapon | null)[];
  armors: (RPGArmor | null)[];
  enemies: (RPGEnemy | null)[];
  troops: (RPGTroop | null)[];
  states: (RPGState | null)[];
  animations: (RPGAnimation | null)[];
  commonEvents: (RPGCommonEvent | null)[];
  system: RPGSystem;
  areas: Record<number, RPGArea>;
  mapInfos: Record<number, RPGMapInfo>;
  scripts?: ScriptEntry[];
  loadMap?: (mapId: number) => Promise<RPGMap> | RPGMap;
}

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DefaultRubyVM } from '@ruby/wasm-wasi/dist/node';
import { beforeAll, describe, expect, it } from 'vitest';
import { GameRuntime } from '../../src/game/GameRuntime';
import { Game_Picture, Game_Screen } from '../../src/game/GameScreen';
import type { I18nBridge } from '../../src/i18n/types';
import { Ruby18PRNG, rdiv, rmod } from '../../src/math/ruby18';
import { getEnemyMeta } from '../../src/plugins/noteParser';
import { loadGameDatabase, parseScriptsRvdata } from '../../src/rvdata/loader';
import { Color, Tone, type GameDatabase, type RPGSkill, type RPGWeapon } from '../../src/rvdata/types';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function resolveDataDir(): string {
  const candidates = [
    process.env.LSUD_GAME_DIR ? path.resolve(process.env.LSUD_GAME_DIR, 'Data') : null,
    path.resolve(__dirname, '../../../game/Data'),
    path.resolve(__dirname, '../../game/Data'),
    path.resolve(__dirname, '../../dist-bundle/game/Data'),
  ].filter((x): x is string => Boolean(x));
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'Scripts.rvdata'))) return c;
  }
  throw new Error(
    `Game Data directory (Scripts.rvdata) not found. Set LSUD_GAME_DIR or unpack game/ at repo root.`,
  );
}

const DATA_DIR = resolveDataDir();
const RUBY_WASM_PATH = path.resolve(
  __dirname,
  '../../node_modules/@ruby/3.3-wasm-wasi/dist/ruby+stdlib.wasm',
);

const RUBY_SCRIPT_INDICES_TO_LOAD = [
  2, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 86,
  95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106,
];

const RUBY_HARNESS_PREAMBLE = `
require "base64"
require "json"

# Exact Ruby 1.8.1 Float#round (round half away from zero)
class Float
  def round
    self >= 0 ? (self + 0.5).floor : -((-self + 0.5).floor)
  end
end

# Exact Ruby 1.8.1 (v1_8_1/random.c) MT19937 PRNG
module Ruby18MT
  N = 624
  M = 397
  MATRIX_A = 0x9908b0df
  UPPER_MASK = 0x80000000
  LOWER_MASK = 0x7fffffff
  INV_2_POW_32 = 1.0 / 4294967296.0

  @state = Array.new(N, 0)
  @left = 1
  @initf = false
  @next_idx = 0
  @saved_seed = 0

  def self.init_genrand(s)
    u = s.to_i & 0xffffffff
    @state[0] = u
    j = 1
    while j < N
      prev = @state[j - 1]
      x = prev ^ (prev >> 30)
      @state[j] = ((1812433253 * x + j) & 0xffffffff)
      j += 1
    end
    @left = 1
    @initf = true
    @next_idx = 0
  end

  def self.next_state
    init_genrand(5489) unless @initf
    @left = N
    @next_idx = 0
    p_idx = 0
    while p_idx < N - M
      u = @state[p_idx]
      v = @state[p_idx + 1]
      mix = (u & UPPER_MASK) | (v & LOWER_MASK)
      twist = (mix >> 1) ^ ((v & 1) != 0 ? MATRIX_A : 0)
      @state[p_idx] = (@state[p_idx + M] ^ twist) & 0xffffffff
      p_idx += 1
    end
    while p_idx < N - 1
      u = @state[p_idx]
      v = @state[p_idx + 1]
      mix = (u & UPPER_MASK) | (v & LOWER_MASK)
      twist = (mix >> 1) ^ ((v & 1) != 0 ? MATRIX_A : 0)
      @state[p_idx] = (@state[p_idx + (M - N)] ^ twist) & 0xffffffff
      p_idx += 1
    end
    u = @state[N - 1]
    v = @state[0]
    mix = (u & UPPER_MASK) | (v & LOWER_MASK)
    twist = (mix >> 1) ^ ((v & 1) != 0 ? MATRIX_A : 0)
    @state[N - 1] = (@state[M - 1] ^ twist) & 0xffffffff
  end

  def self.srand(seed = 0)
    old = @saved_seed
    @saved_seed = seed.to_i & 0xffffffff
    init_genrand(@saved_seed)
    old
  end

  def self.genrand_int32
    @left -= 1
    next_state if @left == 0
    y = @state[@next_idx]
    @next_idx += 1
    y ^= (y >> 11)
    y ^= ((y << 7) & 0x9d2c5680)
    y ^= ((y << 15) & 0xefc60000)
    y ^= (y >> 18)
    y & 0xffffffff
  end

  def self.genrand_real
    genrand_int32 * INV_2_POW_32
  end

  def self.rand(max = nil)
    return genrand_real if max.nil?
    m = max.to_i
    return genrand_real if m == 0
    m = -m if m < 0
    (m * genrand_real).to_i
  end
end

module Kernel
  def srand(seed = 0)
    Ruby18MT.srand(seed)
  end
  def rand(max = nil)
    Ruby18MT.rand(max)
  end
end

# RGSS2 C built-in classes
class Table
  attr_reader :xsize, :ysize, :zsize
  def initialize(x = 1, y = 1, z = 1)
    @xsize = x; @ysize = y; @zsize = z
    @data = Array.new(x * y * z, 0)
  end
  def [](x, y = 0, z = 0)
    return 0 if x < 0 || x >= @xsize || y < 0 || y >= @ysize || z < 0 || z >= @zsize
    @data[x + y * @xsize + z * @xsize * @ysize] || 0
  end
  def []=(*args)
    val = args.pop
    x = args[0]; y = args[1] || 0; z = args[2] || 0
    return if x < 0 || x >= @xsize || y < 0 || y >= @ysize || z < 0 || z >= @zsize
    @data[x + y * @xsize + z * @xsize * @ysize] = val
  end
  def self._load(s)
    _dims, x, y, z, sz = s.unpack("VVVVV")
    t = new(x, y, z)
    t.instance_variable_set(:@data, s[20, sz * 2].unpack("s*"))
    t
  end
end

class Color
  attr_reader :red, :green, :blue, :alpha
  def initialize(r = 0.0, g = 0.0, b = 0.0, a = 255.0)
    set(r, g, b, a)
  end
  def set(r, g = 0.0, b = 0.0, a = 255.0)
    if r.is_a?(Color)
      @red = r.red; @green = r.green; @blue = r.blue; @alpha = r.alpha
    else
      self.red = r; self.green = g; self.blue = b; self.alpha = a
    end
  end
  def red=(v); @red = v.to_f.clamp(0.0, 255.0); end
  def green=(v); @green = v.to_f.clamp(0.0, 255.0); end
  def blue=(v); @blue = v.to_f.clamp(0.0, 255.0); end
  def alpha=(v); @alpha = v.to_f.clamp(0.0, 255.0); end
  def self._load(s); new(*s.unpack("EEEE")); end
end

class Tone
  attr_reader :red, :green, :blue, :gray
  def initialize(r = 0.0, g = 0.0, b = 0.0, gr = 0.0)
    set(r, g, b, gr)
  end
  def set(r, g = 0.0, b = 0.0, gr = 0.0)
    if r.is_a?(Tone)
      @red = r.red; @green = r.green; @blue = r.blue; @gray = r.gray
    else
      self.red = r; self.green = g; self.blue = b; self.gray = gr
    end
  end
  def red=(v); @red = v.to_f.clamp(-255.0, 255.0); end
  def green=(v); @green = v.to_f.clamp(-255.0, 255.0); end
  def blue=(v); @blue = v.to_f.clamp(-255.0, 255.0); end
  def gray=(v); @gray = v.to_f.clamp(0.0, 255.0); end
  def self._load(s); new(*s.unpack("EEEE")); end
end

class Rect
  attr_accessor :x, :y, :width, :height
  def initialize(x = 0, y = 0, w = 0, h = 0)
    @x = x; @y = y; @width = w; @height = h
  end
  def self._load(s); new(*s.unpack("l4")); end
end

class Bitmap; def initialize(*); end; def dispose; end; end
class Sprite; attr_accessor :visible; end
class Sprite_Base < Sprite; def setup_new_effect; end; end
class Sprite_Battler < Sprite_Base; end
class Scene_Base; def start; end; def terminate; end; end
class Game_Interpreter
  def initialize(*); end
  def clear; end
  def running?; false; end
  def update; end
end
class Game_Player
  def refresh; end
end
module Sound; def self.method_missing(*); end; end
module Audio; def self.method_missing(*); end; end
module Graphics; def self.update; end; end

module RPG
  class AudioFile; attr_accessor :name, :volume, :pitch; def play; end; end
  class BGM < AudioFile; def self.stop; end; def self.last; new; end; end
  class BGS < AudioFile; def self.stop; end; def self.last; new; end; end
  class ME < AudioFile; end
  class SE < AudioFile; end
  class BaseItem
    attr_accessor :id, :name, :icon_index, :description, :note
    def initialize; @note = ""; end
  end
  class UsableItem < BaseItem
    attr_accessor :scope, :occasion, :speed, :animation_id, :common_event_id,
                  :base_damage, :variance, :atk_f, :spi_f, :physical_attack,
                  :damage_to_mp, :absorb_damage, :ignore_defense,
                  :element_set, :plus_state_set, :minus_state_set
    def for_opponent?; [1,2,3,4,5,6].include?(@scope); end
    def for_friend?; [7,8,9,10,11].include?(@scope); end
    def for_dead_friend?; [9,10].include?(@scope); end
    def for_user?; @scope == 11; end
    def for_one?; [1,3,4,7,9,11].include?(@scope); end
    def for_two?; @scope == 5; end
    def for_three?; @scope == 6; end
    def for_random?; [4,5,6].include?(@scope); end
    def for_all?; [2,8,10].include?(@scope); end
    def dual?; @scope == 3; end
    def battle_ok?; [0,1].include?(@occasion); end
    def menu_ok?; [0,2].include?(@occasion); end
  end
  class Skill < UsableItem
    attr_accessor :mp_cost, :hit, :message1, :message2
  end
  class Item < UsableItem
    attr_accessor :price, :consumable, :hp_recovery_rate, :hp_recovery,
                  :mp_recovery_rate, :mp_recovery, :parameter_type, :parameter_points
  end
  class Weapon < BaseItem
    attr_accessor :animation_id, :price, :hit, :atk, :def, :spi, :agi,
                  :two_handed, :fast_attack, :dual_attack, :critical_bonus,
                  :element_set, :state_set
  end
  class Armor < BaseItem
    attr_accessor :kind, :price, :eva, :atk, :def, :spi, :agi,
                  :prevent_critical, :half_mp_cost, :double_exp_gain,
                  :auto_hp_recover, :element_set, :state_set
  end
  class Actor
    attr_accessor :id, :name, :class_id, :initial_level, :exp_basis, :exp_inflation,
                  :character_name, :character_index, :face_name, :face_index,
                  :parameters, :weapon_id, :armor1_id, :armor2_id, :armor3_id, :armor4_id,
                  :two_swords_style, :fix_equipment, :auto_battle, :super_guard,
                  :pharmacology, :critical_bonus
  end
  class Class
    attr_accessor :id, :name, :position, :weapon_set, :armor_set,
                  :element_ranks, :state_ranks, :learnings, :skill_name_valid, :skill_name
    class Learning; attr_accessor :level, :skill_id; end
  end
  class Enemy
    attr_accessor :id, :name, :battler_name, :battler_hue, :maxhp, :maxmp,
                  :atk, :def, :spi, :agi, :hit, :eva, :exp, :gold,
                  :drop_item1, :drop_item2, :levitate, :has_critical,
                  :element_ranks, :state_ranks, :actions, :note
    class DropItem; attr_accessor :kind, :item_id, :weapon_id, :armor_id, :denominator; end
    class Action; attr_accessor :kind, :basic, :skill_id, :condition_type, :condition_param1, :condition_param2, :rating; end
  end
  class State
    attr_accessor :id, :name, :icon_index, :restriction, :priority,
                  :atk_rate, :def_rate, :spi_rate, :agi_rate,
                  :nonresistance, :offset_by_opposite, :slip_damage, :reduce_hit_ratio,
                  :battle_only, :release_by_damage, :hold_turn, :auto_release_prob,
                  :message1, :message2, :message3, :message4, :element_set, :state_set, :note
  end
  class Troop
    attr_accessor :id, :name, :members, :pages
    class Member; attr_accessor :enemy_id, :x, :y, :hidden, :immortal; end
    class Page
      attr_accessor :condition, :span, :list
      class Condition
        attr_accessor :turn_ending, :turn_valid, :enemy_valid, :actor_valid, :switch_valid,
                      :turn_a, :turn_b, :enemy_index, :enemy_hp, :actor_id, :actor_hp, :switch_id
      end
    end
  end
  class EventCommand; attr_accessor :code, :indent, :parameters; end
  class MoveRoute; end
  class MoveCommand; end
  class System
    attr_accessor :game_title, :version_id, :party_members, :elements, :switches, :variables,
                  :passages, :boat, :ship, :airship, :title_bgm, :battle_bgm, :battle_end_me,
                  :gameover_me, :sounds, :test_battlers, :test_troop_id, :start_map_id,
                  :start_x, :start_y, :terms, :battler_name, :battler_hue, :edit_map_id
    class Terms
      attr_accessor :level, :level_a, :hp, :hp_a, :mp, :mp_a, :atk, :def, :spi, :agi,
                    :weapon, :armor1, :armor2, :armor3, :armor4, :weapon1, :weapon2,
                    :attack, :skill, :guard, :item, :equip, :status, :save, :game_end,
                    :fight, :escape, :new_game, :continue, :shutdown, :to_title, :cancel, :gold
    end
    class Vehicle; end
    class TestBattler; end
  end
end

$__data_b64 = {}
def fix_utf8(obj, seen = {})
  return obj if obj.nil? || obj == true || obj == false || obj.is_a?(Numeric) || obj.is_a?(Symbol)
  return obj if seen[obj.object_id]
  seen[obj.object_id] = true
  if obj.is_a?(String)
    obj.force_encoding("UTF-8")
  elsif obj.is_a?(Array)
    obj.each { |e| fix_utf8(e, seen) }
  elsif obj.is_a?(Hash)
    obj.each { |k, v| fix_utf8(k, seen); fix_utf8(v, seen) }
  else
    obj.instance_variables.each { |iv| fix_utf8(obj.instance_variable_get(iv), seen) }
  end
  obj
end

def load_data(path)
  b64 = $__data_b64[path]
  raise "Missing #{path}" unless b64
  fix_utf8(Marshal.load(Base64.decode64(b64)))
end
`;

const RUBY_HEADLESS_BATTLE_SHIM = `
class HeadlessMessageWindow
  attr_accessor :visible, :lines
  def initialize; @visible = true; @lines = []; @log = []; end
  def clear; @lines = []; end
  def line_number; @lines.size; end
  def add_instant_text(text); @lines.push(text); @log.push(text); end
  def replace_instant_text(text)
    if @lines.empty?
      @lines.push(text)
    else
      @lines[-1] = text
    end
    @log.push(text)
  end
  def last_instant_text; @lines.last || ""; end
  def back_one; @lines.pop; end
  def back_to(n); @lines = @lines[0, n] || []; end
  def all_logs; @log; end
end

class HeadlessStubWindow
  attr_accessor :active, :visible, :index, :ox
  def initialize; @active = false; @visible = false; @index = -1; @ox = 0; end
  def refresh; end
end

class Scene_Battle
  attr_reader :action_battlers, :active_battler, :message_window
  def headless_init
    @message_window = HeadlessMessageWindow.new
    @status_window = HeadlessStubWindow.new
    @party_command_window = HeadlessStubWindow.new
    @actor_command_window = HeadlessStubWindow.new
    @info_viewport = HeadlessStubWindow.new
    @active_battler = nil
    @action_battlers = []
    @counter_added = false
    @counter_infos = []
    @counter_exec = false
    @counter_executing = false
    @former_action = nil
    @rx_active_battler_imitation = nil
    @rx_attack_times = nil
    init_cooperation_skill
  end
  def wait(duration, no_fast = false); end
  def display_animation(targets, animation_id); end
  def display_attack_animation(targets); end
  def process_battle_event; end
  def start_party_command_selection
    init_cooperation_skill if $game_temp.in_battle
    $game_party.clear_actions
  end
  def judge_win_loss
    if $game_temp.in_battle
      if $game_party.all_dead?
        battle_end(2)
        return true
      elsif $game_troop.all_dead?
        battle_end(0)
        return true
      end
    end
    false
  end
  def battle_end(result)
    $game_party.clear_actions
    $game_party.remove_states_battle
    $game_troop.clear
    $game_temp.in_battle = false
    for actor in $game_party.members
      actor.rx_chg_atk = 0
      actor.rx_chg_def = 0
      actor.rx_chg_agi = 0
      actor.rx_chg_spi = 0
      actor.rx_chg_params = [0, 0, 0, 0]
    end
  end
  def headless_run_turn(make_enemy_actions = true)
    $game_troop.increase_turn
    @active_battler = nil
    @message_window.clear
    $game_troop.make_actions if make_enemy_actions
    make_action_orders
    init_cooperate_battler_list
    safety = 0
    while safety < 200
      safety += 1
      break if judge_win_loss
      break if $game_temp.next_scene != nil
      process_action
      break if @active_battler == nil
    end
  end
end

def reset_ruby_runtime(seed)
  Ruby18MT.srand(seed)
  $game_temp = Game_Temp.new
  $game_system = Game_System.new
  $game_message = Game_Message.new
  $game_switches = Game_Switches.new
  $game_variables = Game_Variables.new
  $game_self_switches = Game_SelfSwitches.new
  $game_actors = Game_Actors.new
  $game_party = Game_Party.new
  $game_troop = Game_Troop.new
  $game_player = Game_Player.new
  $scene = Scene_Battle.new
  $scene.headless_init
end
`;

let vm: Awaited<ReturnType<typeof DefaultRubyVM>>['vm'];
let db: GameDatabase;

describe('RGSS2 Differential Oracle (Ruby 3.3 WASM + Real LSUD Scripts vs TypeScript GameRuntime)', () => {
  beforeAll(async () => {
    const wasmBytes = fs.readFileSync(RUBY_WASM_PATH);
    const mod = await WebAssembly.compile(wasmBytes);
    const res = await DefaultRubyVM(mod);
    vm = res.vm;

    vm.eval(RUBY_HARNESS_PREAMBLE);

    for (const name of [
      'Actors',
      'Classes',
      'Skills',
      'Items',
      'Weapons',
      'Armors',
      'Enemies',
      'Troops',
      'States',
      'System',
    ]) {
      const b64 = fs.readFileSync(path.join(DATA_DIR, `${name}.rvdata`)).toString('base64');
      vm.eval(`$__data_b64["Data/${name}.rvdata"] = "${b64}"`);
      vm.eval(`$data_${name.toLowerCase()} = load_data("Data/${name}.rvdata")`);
    }

    const parsedScripts = parseScriptsRvdata(
      new Uint8Array(fs.readFileSync(path.join(DATA_DIR, 'Scripts.rvdata'))),
    );
    for (const idx of RUBY_SCRIPT_INDICES_TO_LOAD) {
      const entry = parsedScripts[idx];
      if (!entry) throw new Error(`Missing script index ${idx} in Scripts.rvdata`);
      vm.eval(entry.source);
    }

    vm.eval(RUBY_HEADLESS_BATTLE_SHIM);

    db = await loadGameDatabase(async (name) => {
      return new Uint8Array(fs.readFileSync(path.join(DATA_DIR, name)));
    });
  }, 30_000);

  // -------------------------------------------------------------------------
  // 0. PRNG bit-exact sync check
  // -------------------------------------------------------------------------
  it('syncs Ruby 1.8.1 MT19937 PRNG bit-for-bit between Ruby WASM and TS Ruby18PRNG', () => {
    const seed = 20081115;
    vm.eval(`Ruby18MT.srand(${seed})`);
    const tsRng = new Ruby18PRNG(seed);

    const rubyOut = JSON.parse(
      vm
        .eval(
          `Array.new(100) { [rand, rand(100), rand(2), rand(999)] }.to_json`,
        )
        .toString(),
    ) as [number, number, number, number][];

    for (let i = 0; i < 100; i++) {
      const [rReal, r100, r2, r999] = rubyOut[i]!;
      expect(Object.is(tsRng.rand(), rReal)).toBe(true);
      expect(tsRng.rand(100)).toBe(r100);
      expect(tsRng.rand(2)).toBe(r2);
      expect(tsRng.rand(999)).toBe(r999);
    }
  });

  // -------------------------------------------------------------------------
  // 1. Normal physical attacks & 2x critical hits (015_Game_Battler.rb:645)
  // -------------------------------------------------------------------------
  it('matches normal physical attacks and proves 2x critical hit damage (NOT 3x) across 200 seeds', () => {
    let critCount = 0;
    for (let seed = 1; seed <= 200; seed++) {
      vm.eval(`
        reset_ruby_runtime(${seed})
        $game_temp.in_battle = true
        $game_party.add_actor(1)
        $game_actors[1].change_level(20, false)
        $game_actors[1].recover_all
        $game_troop.setup(1)
        actor = $game_party.members[0]
        enemy = $game_troop.members[0]
        enemy.attack_effect(actor)
      `);
      const ruby = JSON.parse(
        vm
          .eval(`
            e = $game_troop.members[0]
            a = $game_party.members[0]
            {
              atk: a.atk, def: e.def, cri: a.cri,
              missed: e.missed, evaded: e.evaded, critical: e.critical,
              hp_damage: e.hp_damage, hp: e.hp, states: e.states.map(&:id)
            }.to_json
          `)
          .toString(),
      );

      const rt = new GameRuntime(db, { seed });
      rt.temp.inBattle = true;
      rt.party.addActor(1);
      const actor = rt.actors.get(1)!;
      actor.changeLevel(20, false);
      actor.recoverAll();
      rt.troop.setup(1);
      const enemy = rt.troop.members()[0]!;
      enemy.attackEffect(actor);

      expect(actor.atk).toBe(ruby.atk);
      expect(enemy.def).toBe(ruby.def);
      expect(actor.cri).toBe(ruby.cri);
      expect(enemy.missed).toBe(ruby.missed);
      expect(enemy.evaded).toBe(ruby.evaded);
      expect(enemy.critical).toBe(ruby.critical);
      expect(enemy.hpDamage).toBe(ruby.hp_damage);
      expect(enemy.hp).toBe(ruby.hp);
      expect(enemy.stateIds).toEqual(ruby.states);

      if (enemy.critical) {
        critCount++;
        // Prove 2x critical hit: base = atk*4 - def*2; 2x with ±20% variance is strictly below 3x * 0.8
        const base = Math.max(actor.atk * 4 - enemy.def * 2, 0);
        const rated = rdiv(base * enemy.elementsMaxRate(actor.elementSet()), 100);
        const twoXMax = Math.floor(rated * 2 * 1.2) + 2;
        const threeXMin = Math.floor(rated * 3 * 0.8) - 2;
        expect(enemy.hpDamage).toBeLessThanOrEqual(twoXMax);
        expect(enemy.hpDamage).toBeLessThan(threeXMin);
      }
    }
    expect(critCount).toBeGreaterThanOrEqual(5);
  });

  // -------------------------------------------------------------------------
  // 2. Magic & 20 elements (ビーム, Ｔ５, 波紋, 男), [099] weakness, [104] weapon-element
  // -------------------------------------------------------------------------
  it('matches LSUD 20 elements (ビーム, Ｔ５, 波紋, 男), [099] custom weakness states, and [104] weapon-element skills', () => {
    // Verify LSUD's iconic elements 17..20 exist
    expect(db.system.elements[17]).toBe('ビーム');
    expect(db.system.elements[18]).toBe('Ｔ５');
    expect(db.system.elements[19]).toBe('波紋');
    expect(db.system.elements[20]).toBe('男');

    // Test [099] custom weakness states: 20 (Ｔ５ -> weak 18), 27 (ガソリン -> weak 9), 34 (感電 -> weak 11)
    const weakCases = [
      { stateId: 20, elemId: 18 },
      { stateId: 27, elemId: 9 },
      { stateId: 34, elemId: 11 },
    ];
    for (const { stateId, elemId } of weakCases) {
      vm.eval(`
        reset_ruby_runtime(100)
        $game_troop.setup(1)
        e = $game_troop.members[0]
        $before_rate = e.element_rate(${elemId})
        e.add_state(${stateId})
        $after_rate = e.element_rate(${elemId})
      `);
      const rubyRates = JSON.parse(
        vm.eval(`[$before_rate, $after_rate].to_json`).toString(),
      ) as [number, number];

      const rt = new GameRuntime(db, { seed: 100 });
      rt.troop.setup(1);
      const e = rt.troop.members()[0]!;
      const beforeRate = e.elementRate(elemId);
      e.addState(stateId);
      const afterRate = e.elementRate(elemId);

      expect(beforeRate).toBe(rubyRates[0]);
      expect(afterRate).toBe(rubyRates[1]);
      expect(afterRate).toBe(beforeRate * 2);
    }

    // Test magic & elemental skills across all 20 elements including real skills:
    // 82 山吹色の波紋疾走 (波紋), 188 感電 (雷), 1 連続攻撃 (武器属性依存), 83 リミットブレイク
    const skillIds = [1, 2, 82, 83, 86, 125, 188];
    for (const skillId of skillIds) {
      const seed = 700 + skillId;
      vm.eval(`
        reset_ruby_runtime(${seed})
        $game_temp.in_battle = true
        $game_party.add_actor(1)
        a = $game_actors[1]
        a.change_level(50, false)
        a.recover_all
        $game_troop.setup(1)
        e = $game_troop.members[0]
        e.add_state(20)
        e.add_state(34)
        e.skill_effect(a, $data_skills[${skillId}])
      `);
      const ruby = JSON.parse(
        vm
          .eval(`
            e = $game_troop.members[0]
            { missed: e.missed, evaded: e.evaded, hp_damage: e.hp_damage, mp_damage: e.mp_damage, hp: e.hp, states: e.states.map(&:id) }.to_json
          `)
          .toString(),
      );

      const rt = new GameRuntime(db, { seed });
      rt.temp.inBattle = true;
      rt.party.addActor(1);
      const a = rt.actors.get(1)!;
      a.changeLevel(50, false);
      a.recoverAll();
      rt.troop.setup(1);
      const e = rt.troop.members()[0]!;
      e.addState(20);
      e.addState(34);
      e.skillEffect(a, db.skills[skillId]!);

      expect(e.missed).toBe(ruby.missed);
      expect(e.evaded).toBe(ruby.evaded);
      expect(e.hpDamage).toBe(ruby.hp_damage);
      expect(e.mpDamage).toBe(ruby.mp_damage);
      expect(e.hp).toBe(ruby.hp);
      expect(e.stateIds).toEqual(ruby.states);
    }

    // Test [104] 武器属性依存 WITH RX-SYS active (proving weapon element inheritance works!)
    const seed = 4242;
    const customSkill: RPGSkill = {
      ...db.skills[1]!,
      id: 999,
      element_set: [], // no skill element, inherits weapon's element_set!
      note: 'RX-SYS\r\n武器属性依存',
    };
    const fireWeapon: RPGWeapon = {
      ...db.weapons[1]!,
      id: 999,
      element_set: [9], // 炎
    };
    vm.eval(`
      reset_ruby_runtime(${seed})
      $game_temp.in_battle = true
      w = $data_weapons[1].clone
      w.id = 999; w.element_set = [9]
      $data_weapons[999] = w
      sk = $data_skills[1].clone
      sk.id = 999; sk.element_set = []; sk.note = "RX-SYS\\r\\n武器属性依存"
      sk.instance_variable_set(:@rx_sys_str, "")
      $data_skills[999] = sk
      $game_party.add_actor(1)
      a = $game_actors[1]
      a.change_level(30, false)
      a.change_equip_by_id(0, 999, true)
      a.recover_all
      $game_troop.setup(1)
      e = $game_troop.members[0]
      e.add_state(27) # ガソリン -> 弱属性 9 (炎 2x!)
      e.skill_effect(a, sk)
    `);
    const rubyDep = JSON.parse(
      vm
        .eval(`e = $game_troop.members[0]; { hp_damage: e.hp_damage, rate9: e.element_rate(9) }.to_json`)
        .toString(),
    );

    const dbClone: GameDatabase = {
      ...db,
      weapons: [...db.weapons],
      skills: [...db.skills],
    };
    dbClone.weapons[999] = fireWeapon;
    dbClone.skills[999] = customSkill;

    const rtDep = new GameRuntime(dbClone, { seed });
    rtDep.temp.inBattle = true;
    rtDep.party.addActor(1);
    const aDep = rtDep.actors.get(1)!;
    aDep.changeLevel(30, false);
    aDep.changeEquipById(0, 999, true);
    aDep.recoverAll();
    rtDep.troop.setup(1);
    const eDep = rtDep.troop.members()[0]!;
    eDep.addState(27);
    eDep.skillEffect(aDep, customSkill);

    expect(eDep.elementRate(9)).toBe(rubyDep.rate9);
    expect(eDep.hpDamage).toBe(rubyDep.hp_damage);
    expect(eDep.hpDamage).toBeGreaterThan(0);
  });

  // -------------------------------------------------------------------------
  // 3. All 5 [095] Cooperation Skills (連係スキル) usability & execution
  // -------------------------------------------------------------------------
  it('parses and executes ALL 5 LSUD Cooperation Skills bit-for-bit against Ruby VM', () => {
    const rtCheck = new GameRuntime(db, { seed: 1 });
    const expectedCombos = [
      { id: 234, name: 'ツンデレバスター', needSkills: [85, 97] },
      { id: 235, name: 'ジェットストリームアタックアタック', needSkills: [83, 125, 165] },
      { id: 238, name: '超時空アタック', needSkills: [87, 116] },
      { id: 247, name: 'しすたー・うぉーず', needSkills: [182, 99] },
      { id: 266, name: 'ラッキースター', needSkills: [268, 269, 270, 271] },
    ];

    expect(rtCheck.cooperationSkills.map((c) => c.skillId)).toEqual(
      expectedCombos.map((c) => c.id),
    );
    for (let i = 0; i < expectedCombos.length; i++) {
      expect(db.skills[expectedCombos[i]!.id]!.name).toBe(expectedCombos[i]!.name);
      expect(rtCheck.cooperationSkills[i]!.needSkills).toEqual([
        expectedCombos[i]!.needSkills,
      ]);
    }

    // Execute every single one of the 5 cooperation skills in a real battle turn!
    for (const combo of expectedCombos) {
      const seed = 5000 + combo.id;
      const actorIds = combo.needSkills.map((_, idx) => idx + 1);

      // Ruby execution
      const rubySetupActors = actorIds
        .map(
          (aid, i) => `
            $game_party.add_actor(${aid})
            a = $game_actors[${aid}]
            a.change_level(60, false)
            a.learn_skill(${combo.needSkills[i]})
            a.recover_all
            a.action.set_skill(${combo.needSkills[i]})
            a.action.target_index = 0
          `,
        )
        .join('\n');

      vm.eval(`
        reset_ruby_runtime(${seed})
        $game_temp.in_battle = true
        $game_troop.setup(29) # Maou high HP boss so combo hits cleanly
        $boss = $game_troop.members[0]
        $boss.immortal = true
        ${rubySetupActors}
        $scene.headless_run_turn(false)
      `);

      const rubyRes = JSON.parse(
        vm
          .eval(`
            {
              actor_mps: $game_party.members.map(&:mp),
              enemy_hp: $boss.hp,
              enemy_hp_damage: $boss.hp_damage,
              logs: $scene.message_window.all_logs
            }.to_json
          `)
          .toString(),
      );

      // TypeScript execution
      const rt = new GameRuntime(db, { seed });
      rt.battle.start(29);
      rt.troop.members()[0]!.immortal = true;
      for (let i = 0; i < actorIds.length; i++) {
        const aid = actorIds[i]!;
        rt.party.addActor(aid);
        const a = rt.actors.get(aid)!;
        a.changeLevel(60, false);
        a.learnSkill(combo.needSkills[i]!);
        a.recoverAll();
        a.action.setSkill(combo.needSkills[i]!);
        a.action.targetIndex = 0;
      }
      rt.battle.executeFullTurn(false);

      const comboSkill = db.skills[combo.id]!;
      // Confirm the cooperation skill message actually fired in both Ruby and TS!
      const rubyFired = (rubyRes.logs as string[]).some((l) =>
        l.includes(comboSkill.message1),
      );
      const tsFired = rt.battle.logs.some((l) =>
        l.text.includes(comboSkill.message1),
      );
      expect(rubyFired).toBe(true);
      expect(tsFired).toBe(true);

      // Confirm exact MP deduction on ALL participating actors & exact enemy HP!
      expect(rt.party.members().map((a) => a.mp)).toEqual(rubyRes.actor_mps);
      expect(rt.troop.members()[0]!.hp).toBe(rubyRes.enemy_hp);
      expect(rt.troop.members()[0]!.hpDamage).toBe(rubyRes.enemy_hp_damage);
    }
  });

  // -------------------------------------------------------------------------
  // 4. [097] MP Damage / Absorb, [098] Temp Stat Changes, [100] Magic Reflect
  // -------------------------------------------------------------------------
  it('matches [097] MP damage & absorb, [098] temp stat changes + battle_end reset, and [100] magic reflection', () => {
    // 4a. MP Damage + Absorb skill
    const seedAbsorb = 31337;
    const drainSkill: RPGSkill = {
      ...db.skills[82]!,
      id: 998,
      damage_to_mp: true,
      absorb_damage: true,
      base_damage: 40,
      atk_f: 0,
      spi_f: 100,
      variance: 15,
      note: '',
    };
    vm.eval(`
      reset_ruby_runtime(${seedAbsorb})
      $game_temp.in_battle = true
      sk = $data_skills[82].clone
      sk.id = 998; sk.damage_to_mp = true; sk.absorb_damage = true
      sk.base_damage = 40; sk.atk_f = 0; sk.spi_f = 100; sk.variance = 15; sk.note = ""
      sk.instance_variable_set(:@rx_sys_str, "")
      $data_skills[998] = sk
      $game_party.add_actor(1)
      a = $game_actors[1]; a.change_level(25, false); a.recover_all; a.mp = 10
      $game_troop.setup(29)
      e = $game_troop.members[0]
      e.skill_effect(a, sk)
    `);
    const rubyAbsorb = JSON.parse(
      vm
        .eval(`
          e = $game_troop.members[0]; a = $game_actors[1]
          { absorbed: e.absorbed, mp_damage: e.mp_damage, e_mp: e.mp, a_mp: a.mp }.to_json
        `)
        .toString(),
    );

    const dbDrain: GameDatabase = { ...db, skills: [...db.skills] };
    dbDrain.skills[998] = drainSkill;
    const rtAbsorb = new GameRuntime(dbDrain, { seed: seedAbsorb });
    rtAbsorb.temp.inBattle = true;
    rtAbsorb.party.addActor(1);
    const aAbs = rtAbsorb.actors.get(1)!;
    aAbs.changeLevel(25, false);
    aAbs.recoverAll();
    aAbs.mp = 10;
    rtAbsorb.troop.setup(29);
    const eAbs = rtAbsorb.troop.members()[0]!;
    eAbs.skillEffect(aAbs, drainSkill);

    expect(eAbs.absorbed).toBe(true);
    expect(eAbs.absorbed).toBe(rubyAbsorb.absorbed);
    expect(eAbs.mpDamage).toBe(rubyAbsorb.mp_damage);
    expect(eAbs.mp).toBe(rubyAbsorb.e_mp);
    expect(aAbs.mp).toBe(rubyAbsorb.a_mp);

    // 4b. [098] Temporary Stat Changes (Skills 79 人間賛歌 +30 ATK, 80 ソリドゥスフルゴール +30 DEF, 187 ブレス・オブ・ゴッド +50 AGI)
    const seedBuff = 9898;
    vm.eval(`
      reset_ruby_runtime(${seedBuff})
      $game_temp.in_battle = true
      $game_troop.setup(29)
      $game_party.add_actor(1)
      a = $game_actors[1]; a.change_level(25, false); a.recover_all
      $atk0 = a.atk; $def0 = a.def; $agi0 = a.agi
      a.action.set_skill(79); a.action.target_index = 0
      $scene.headless_run_turn(false)
      $atk1 = a.atk
      a.action.set_skill(80); a.action.target_index = 0
      $scene.headless_run_turn(false)
      $def1 = a.def
      a.action.set_skill(187); a.action.target_index = 0
      $scene.headless_run_turn(false)
      $agi1 = a.agi
      $scene.battle_end(0)
      $atk_end = a.atk; $def_end = a.def; $agi_end = a.agi
    `);
    const rubyBuff = JSON.parse(
      vm
        .eval(`[$atk0, $atk1, $atk_end, $def0, $def1, $def_end, $agi0, $agi1, $agi_end].to_json`)
        .toString(),
    ) as number[];

    const rtBuff = new GameRuntime(db, { seed: seedBuff });
    rtBuff.battle.start(29);
    rtBuff.party.addActor(1);
    const aBuff = rtBuff.actors.get(1)!;
    aBuff.changeLevel(25, false);
    aBuff.recoverAll();
    const atk0 = aBuff.atk;
    const def0 = aBuff.def;
    const agi0 = aBuff.agi;
    aBuff.action.setSkill(79);
    aBuff.action.targetIndex = 0;
    rtBuff.battle.executeFullTurn(false);
    const atk1 = aBuff.atk;
    aBuff.action.setSkill(80);
    aBuff.action.targetIndex = 0;
    rtBuff.battle.executeFullTurn(false);
    const def1 = aBuff.def;
    aBuff.action.setSkill(187);
    aBuff.action.targetIndex = 0;
    rtBuff.battle.executeFullTurn(false);
    const agi1 = aBuff.agi;
    rtBuff.battle.battleEnd(0);

    expect([atk0, atk1, aBuff.atk, def0, def1, aBuff.def, agi0, agi1, aBuff.agi]).toEqual(
      rubyBuff,
    );
    expect(atk1).toBe(atk0 + 30);
    expect(def1).toBe(def0 + 30);
    expect(agi1).toBe(agi0 + 50);
    expect(aBuff.atk).toBe(atk0);
    expect(aBuff.def).toBe(def0);
    expect(aBuff.agi).toBe(agi0);

    // 4c. [100] Magic Reflection (State 28 反射 & Armor 75 ヤタノカガミ) + Pierce (Skill 82 魔反射無視)
    // Find a magic skill (spi_f >= 1) WITHOUT 魔反射無視
    const reflectableMagic = db.skills.find(
      (s) => s && s.spi_f >= 1 && s.base_damage > 0 && !s.note.includes('魔反射無視') && s.scope === 1,
    )!;
    expect(reflectableMagic).toBeDefined();

    const seedRef = 10001;
    vm.eval(`
      reset_ruby_runtime(${seedRef})
      $game_temp.in_battle = true
      $game_troop.setup(29)
      $game_party.add_actor(1)
      a = $game_actors[1]; a.change_level(40, false); a.recover_all
      e = $game_troop.members[0]
      e.add_state(28) # 反射 (魔法反射)
      a.action.set_skill(${reflectableMagic.id}); a.action.target_index = 0
      $scene.headless_run_turn(false)
      $ref_a_hp = a.hp; $ref_e_hp = e.hp; $ref_flag = a.rx_refrect
      # Now cast Skill 82 (魔反射無視) — should NOT reflect!
      a.action.set_skill(82); a.action.target_index = 0
      $scene.headless_run_turn(false)
      $pierce_a_hp = a.hp; $pierce_e_hp = e.hp; $pierce_flag = a.rx_refrect
    `);
    const rubyRef = JSON.parse(
      vm
        .eval(
          `{ ref_a_hp: $ref_a_hp, ref_e_hp: $ref_e_hp, ref_flag: $ref_flag, pierce_a_hp: $pierce_a_hp, pierce_e_hp: $pierce_e_hp, pierce_flag: $pierce_flag }.to_json`,
        )
        .toString(),
    );

    const rtRef = new GameRuntime(db, { seed: seedRef });
    rtRef.battle.start(29);
    rtRef.party.addActor(1);
    const aRef = rtRef.actors.get(1)!;
    aRef.changeLevel(40, false);
    aRef.recoverAll();
    const eRef = rtRef.troop.members()[0]!;
    eRef.addState(28);
    aRef.action.setSkill(reflectableMagic.id);
    aRef.action.targetIndex = 0;
    rtRef.battle.executeFullTurn(false);
    expect(aRef.rxRefrect).toBe(true);
    expect(aRef.hp).toBe(rubyRef.ref_a_hp);
    expect(eRef.hp).toBe(rubyRef.ref_e_hp);
    expect(eRef.hp).toBe(eRef.maxhp); // Enemy untouched due to reflection!
    expect(aRef.hp).toBeLessThan(aRef.maxhp); // Caster damaged by reflected spell!

    aRef.action.setSkill(82);
    aRef.action.targetIndex = 0;
    rtRef.battle.executeFullTurn(false);
    expect(aRef.rxRefrect).toBe(false);
    expect(aRef.hp).toBe(rubyRef.pierce_a_hp);
    expect(eRef.hp).toBe(rubyRef.pierce_e_hp);
    expect(eRef.hp).toBeLessThan(eRef.maxhp); // Pierced reflection!

    // Also verify Armor 75 (ヤタノカガミ) equips reflection on Actor
    const rtMirror = new GameRuntime(db, { seed: 10002 });
    rtMirror.battle.start(29);
    rtMirror.party.addActor(1);
    const aMir = rtMirror.actors.get(1)!;
    aMir.changeEquipById(4, 75, true);
    const eMir = rtMirror.troop.members()[0]!;
    eMir.action.setSkill(reflectableMagic.id);
    eMir.action.targetIndex = 0;
    aMir.skillEffect(eMir, reflectableMagic);
    expect(eMir.rxRefrect).toBe(true);
  });

  // -------------------------------------------------------------------------
  // 5. [101] Mimic, [102] Enemy Multi-Action, [105] Counter, [106] Konata Steal
  // -------------------------------------------------------------------------
  it('matches [101] Mimic, [102] Enemy Multi-Action, [105] Counter-Attack, and [106] Konata Steal', () => {
    // 5a. [101] Mimic skill (Skill 127 モノマネ)
    const seedMimic = 10101;
    vm.eval(`
      reset_ruby_runtime(${seedMimic})
      $game_temp.in_battle = true
      $game_troop.setup(29)
      $boss_m = $game_troop.members[0]; $boss_m.immortal = true
      $game_party.add_actor(1); $game_party.add_actor(2)
      a1 = $game_actors[1]; a2 = $game_actors[2]
      a1.change_level(40, false); a2.change_level(40, false)
      a1.agi = 500; a2.agi = 100
      a1.recover_all; a2.recover_all
      a1.action.set_skill(82); a1.action.target_index = 0
      a2.action.set_skill(127); a2.action.target_index = 0
      $scene.headless_run_turn(false)
    `);
    const rubyMimic = JSON.parse(
      vm
        .eval(`{ e_hp: $boss_m.hp, a2_mp: $game_actors[2].mp, logs: $scene.message_window.all_logs }.to_json`)
        .toString(),
    );

    const rtMimic = new GameRuntime(db, { seed: seedMimic });
    rtMimic.battle.start(29);
    rtMimic.troop.members()[0]!.immortal = true;
    rtMimic.party.addActor(1);
    rtMimic.party.addActor(2);
    const a1 = rtMimic.actors.get(1)!;
    const a2 = rtMimic.actors.get(2)!;
    a1.changeLevel(40, false);
    a2.changeLevel(40, false);
    a1.agi = 500;
    a2.agi = 100;
    a1.recoverAll();
    a2.recoverAll();
    a1.action.setSkill(82);
    a1.action.targetIndex = 0;
    a2.action.setSkill(127);
    a2.action.targetIndex = 0;
    rtMimic.battle.executeFullTurn(false);

    const sk82Msg = db.skills[82]!.message1;
    expect(rtMimic.battle.logs.filter((l) => l.text.includes(sk82Msg)).length).toBe(2);
    expect((rubyMimic.logs as string[]).filter((l) => l.includes(sk82Msg)).length).toBe(2);
    expect(a2.mp).toBe(rubyMimic.a2_mp);
    expect(rtMimic.troop.members()[0]!.hp).toBe(rubyMimic.e_hp);

    // 5b. [102] Enemy Multi-Action (Enemy 32 魔王 has 行動回数2 in Troop 29!)
    expect(getEnemyMeta(db.enemies[32]).actionCount).toBe(2);
    expect(getEnemyMeta(db.enemies[111]).actionCount).toBe(3);
    expect(getEnemyMeta(db.enemies[172]).actionCount).toBe(3);

    const seedMulti = 10202;
    vm.eval(`
      reset_ruby_runtime(${seedMulti})
      $game_temp.in_battle = true
      $game_troop.setup(29) # Enemy 32 魔王 (行動回数2)
      $game_party.add_actor(1)
      a = $game_actors[1]; a.change_level(90, false); a.recover_all
      a.action.set_guard
      $scene.headless_run_turn(true)
    `);
    const rubyMulti = JSON.parse(
      vm
        .eval(`{ a_hp: $game_actors[1].hp, e_mp: $game_troop.members[0].mp, log_count: $scene.message_window.all_logs.size }.to_json`)
        .toString(),
    );

    const rtMulti = new GameRuntime(db, { seed: seedMulti });
    rtMulti.battle.start(29);
    rtMulti.party.addActor(1);
    const aMul = rtMulti.actors.get(1)!;
    aMul.changeLevel(90, false);
    aMul.recoverAll();
    aMul.action.setGuard();
    rtMulti.battle.executeFullTurn(true);

    expect(aMul.hp).toBe(rubyMulti.a_hp);
    expect(rtMulti.troop.members()[0]!.mp).toBe(rubyMulti.e_mp);
    expect(rtMulti.battle.logs.length).toBe(rubyMulti.log_count);

    // 5c. [105] Counter-Attack (Enemy 103 マユ has <カウンター A>物理攻撃</カウンター>)
    const mayuTroopId = db.troops.findIndex(
      (t) => t && t.members.some((m) => m.enemy_id === 103),
    );
    expect(mayuTroopId).toBeGreaterThan(0);

    const seedCounter = 10505;
    vm.eval(`
      reset_ruby_runtime(${seedCounter})
      $game_temp.in_battle = true
      $game_troop.setup(${mayuTroopId})
      $game_party.add_actor(1)
      a = $game_actors[1]; a.change_level(50, false); a.recover_all
      a.action.set_attack
      a.action.target_index = $game_troop.members.index { |e| e.enemy_id == 103 }
      $scene.headless_run_turn(false)
    `);
    const rubyCounter = JSON.parse(
      vm
        .eval(`
          mayu = $game_troop.members.find { |e| e.enemy_id == 103 }
          { a_hp: $game_actors[1].hp, mayu_hp: mayu.hp, logs: $scene.message_window.all_logs }.to_json
        `)
        .toString(),
    );

    const rtCounter = new GameRuntime(db, { seed: seedCounter });
    rtCounter.battle.start(mayuTroopId);
    rtCounter.party.addActor(1);
    const aCnt = rtCounter.actors.get(1)!;
    aCnt.changeLevel(50, false);
    aCnt.recoverAll();
    const mayuIdx = rtCounter.troop.members().findIndex((e) => e.enemyId === 103);
    aCnt.action.setAttack();
    aCnt.action.targetIndex = mayuIdx;
    rtCounter.battle.executeFullTurn(false);

    expect(rtCounter.battle.logs.some((l) => l.kind === 'counter')).toBe(true);
    expect(aCnt.hp).toBe(rubyCounter.a_hp);
    expect(rtCounter.troop.members()[mayuIdx]!.hp).toBe(rubyCounter.mayu_hp);

    // 5d. [106] Konata's Steal Skill (Skill 128 □⊂(＝ω ＝．)ｹﾞﾄｰ) across 30 seeds + depletion (:no_item)
    let successes = 0;
    let failures = 0;
    for (let seed = 1; seed <= 30; seed++) {
      vm.eval(`
        reset_ruby_runtime(${seed})
        $game_temp.in_battle = true
        $game_troop.setup(1) # Enemy 1 スライム (<盗む I:1 80%>)
        $game_party.add_actor(2) # Konata
        k = $game_actors[2]; k.change_level(30, false); k.recover_all
        k.action.set_skill(128); k.action.target_index = 0
        $scene.headless_run_turn(false)
        $after1_count = $game_party.item_number($data_items[1])
        $after1_left = $game_troop.members[0].steal_objects.size
        # Steal a second time: if first succeeded, enemy now has :no_item!
        k.action.set_skill(128); k.action.target_index = 0
        $scene.headless_run_turn(false)
        $after2_count = $game_party.item_number($data_items[1])
        $after2_logs = $scene.message_window.all_logs
      `);
      const rubySteal = JSON.parse(
        vm
          .eval(
            `{ c1: $after1_count, left1: $after1_left, c2: $after2_count, logs: $after2_logs }.to_json`,
          )
          .toString(),
      );

      const rtSteal = new GameRuntime(db, { seed });
      rtSteal.battle.start(1);
      rtSteal.party.addActor(2);
      const konata = rtSteal.actors.get(2)!;
      konata.changeLevel(30, false);
      konata.recoverAll();
      konata.action.setSkill(128);
      konata.action.targetIndex = 0;
      rtSteal.battle.executeFullTurn(false);

      const c1 = rtSteal.party.itemNumber(db.items[1]);
      const left1 = rtSteal.troop.members()[0]!.stealObjects.length;
      expect(c1).toBe(rubySteal.c1);
      expect(left1).toBe(rubySteal.left1);

      if (c1 === 1) successes++;
      else failures++;

      konata.action.setSkill(128);
      konata.action.targetIndex = 0;
      rtSteal.battle.executeFullTurn(false);

      expect(rtSteal.party.itemNumber(db.items[1])).toBe(rubySteal.c2);
      if (c1 === 1) {
        expect(rtSteal.battle.logs.some((l) => l.text.includes('何も持っていない'))).toBe(true);
      }
    }
    expect(successes).toBeGreaterThan(0);
    expect(failures).toBeGreaterThan(0);
  });

  // -------------------------------------------------------------------------
  // 6. Game_Picture & Game_Screen IEEE-754 float64 bit-exact interpolation
  // -------------------------------------------------------------------------
  it('matches Game_Picture & Game_Screen 60-frame interpolation with Object.is bit-exact float64 equality', () => {
    vm.eval(`
      $pic = Game_Picture.new(1)
      $pic.show("opening1", 1, 13, 29, 75, 133, 41, 0)
      $pic.move(1, 511, 389, 147, 83, 249, 0, 57)
      $pic.rotate(7)
      $pic.start_tone_change(Tone.new(-73, 41, 127, 93), 43)

      $scr = Game_Screen.new
      $scr.start_fadeout(37)
      $scr.start_tone_change(Tone.new(-111, 53, -29, 77), 53)
      $scr.start_flash(Color.new(255, 128, 64, 211), 29)
      $scr.start_shake(7, 6, 41)
      $scr.weather(1, 7, 47)

      $frames = []
      60.times do
        $pic.update
        $scr.update
        $frames << {
          px: $pic.x, py: $pic.y, pzx: $pic.zoom_x, pzy: $pic.zoom_y,
          pop: $pic.opacity, pang: $pic.angle,
          ptr: $pic.tone.red, ptg: $pic.tone.green, ptb: $pic.tone.blue, ptgr: $pic.tone.gray,
          sb: $scr.brightness,
          str: $scr.tone.red, stg: $scr.tone.green, stb: $scr.tone.blue, stgr: $scr.tone.gray,
          sfa: $scr.flash_color.alpha,
          ssh: $scr.shake,
          swm: $scr.weather_max, swt: $scr.weather_type
        }
      end
    `);

    // Compare exact IEEE-754 bit patterns via hex strings to avoid JSON decimal rounding ambiguity!
    const rubyBits = JSON.parse(
      vm
        .eval(`
          $frames.map do |f|
            f.each_with_object({}) do |(k, v), h|
              h[k] = (k == :sb || k == :swt) ? v : [v.to_f].pack("G").unpack1("H*")
            end
          end.to_json
        `)
        .toString(),
    ) as Record<string, string | number>[];

    const f64Hex = (n: number): string => {
      const buf = new ArrayBuffer(8);
      new DataView(buf).setFloat64(0, n, false);
      return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
    };

    const pic = new Game_Picture(1);
    pic.show('opening1', 1, 13, 29, 75, 133, 41, 0);
    pic.move(1, 511, 389, 147, 83, 249, 0, 57);
    pic.rotate(7);
    pic.startToneChange(new Tone(-73, 41, 127, 93), 43);

    const scr = new Game_Screen();
    scr.startFadeout(37);
    scr.startToneChange(new Tone(-111, 53, -29, 77), 53);
    scr.startFlash(new Color(255, 128, 64, 211), 29);
    scr.startShake(7, 6, 41);
    scr.weather(1, 7, 47);

    for (let frame = 0; frame < 60; frame++) {
      pic.update();
      scr.update();
      const rb = rubyBits[frame]!;
      expect(f64Hex(pic.x)).toBe(rb.px);
      expect(f64Hex(pic.y)).toBe(rb.py);
      expect(f64Hex(pic.zoomX)).toBe(rb.pzx);
      expect(f64Hex(pic.zoomY)).toBe(rb.pzy);
      expect(f64Hex(pic.opacity)).toBe(rb.pop);
      expect(f64Hex(pic.angle)).toBe(rb.pang);
      expect(f64Hex(pic.tone.red)).toBe(rb.ptr);
      expect(f64Hex(pic.tone.green)).toBe(rb.ptg);
      expect(f64Hex(pic.tone.blue)).toBe(rb.ptb);
      expect(f64Hex(pic.tone.gray)).toBe(rb.ptgr);
      expect(Object.is(scr.brightness, rb.sb)).toBe(true);
      expect(f64Hex(scr.tone.red)).toBe(rb.str);
      expect(f64Hex(scr.tone.green)).toBe(rb.stg);
      expect(f64Hex(scr.tone.blue)).toBe(rb.stb);
      expect(f64Hex(scr.tone.gray)).toBe(rb.stgr);
      expect(f64Hex(scr.flashColor.alpha)).toBe(rb.sfa);
      expect(f64Hex(scr.shake)).toBe(rb.ssh);
      expect(f64Hex(scr.weatherMax)).toBe(rb.swm);
      expect(scr.weatherType).toBe(rb.swt);
    }
  });

  // -------------------------------------------------------------------------
  // 7. Isolated GameRuntime reset, Interpreter context IDs, Variables rdiv/rmod, Save/Load
  // -------------------------------------------------------------------------
  it('supports isolated GameRuntime reset, deterministic Interpreter L10n context IDs, rdiv/rmod variables, and save/load', async () => {
    const notified: string[][] = [];
    const mockI18n: I18nBridge = {
      locale: 'zh-CN',
      annotationMode: 'all',
      translateField: (key, fallbackJa) =>
        key === 'SCRIPT:106:L18' ? '没偷到！' : fallbackJa,
      translateLines: (key, fallbackJaLines) =>
        key === 'Map019:E001:P0:C0000' ? ['[ZH] 译文行1'] : fallbackJaLines,
      notifyActiveContext: (keys) => notified.push(keys),
      getAnnotationsForKey: () => [],
    };

    const rt1 = new GameRuntime(db, { seed: 42, i18n: mockI18n });
    expect(rt1.vocab.get('StealFailure')).toBe('没偷到！');

    // Variable rdiv/rmod & clamping (-99999999..99999999)
    rt1.variables.set(1, -7);
    rt1.variables.operate(1, 4, 2); // Ruby floor division: -7 / 2 == -4
    expect(rt1.variables.get(1)).toBe(rdiv(-7, 2));
    expect(rt1.variables.get(1)).toBe(-4);

    rt1.variables.set(2, -7);
    rt1.variables.operate(2, 5, 3); // Ruby floor mod: -7 % 3 == 2
    expect(rt1.variables.get(2)).toBe(rmod(-7, 3));
    expect(rt1.variables.get(2)).toBe(2);

    rt1.variables.set(3, 99999990);
    rt1.variables.operate(3, 1, 500);
    expect(rt1.variables.get(3)).toBe(99999999);

    // Deterministic context ID on Map019:E001:P0:C0000
    rt1.map.interpreter.setup(
      [
        { code: 101, indent: 0, parameters: ['', 0, 0, 2] },
        { code: 401, indent: 0, parameters: ['原作台词'] },
        { code: 0, indent: 0, parameters: [] },
      ],
      1,
      { kind: 'map', mapId: 19, eventId: 1, pageIndex: 0 },
    );
    rt1.map.interpreter.update();
    expect(rt1.message.activeContextId).toBe('Map019:E001:P0:C0000');
    expect(rt1.message.texts).toEqual(['[ZH] 译文行1']);
    expect(notified).toContainEqual(['Map019:E001:P0:C0000']);

    // Save/Load roundtrip into a brand-new isolated GameRuntime (proving F12 reset safety)
    rt1.party.setupStartingMembers();
    rt1.party.gainGold(12345);
    rt1.switches.set(10, true);
    const snap = rt1.extractSaveData();

    const rt2 = new GameRuntime(db, { seed: 999 });
    expect(rt2.party.gold).toBe(0);
    expect(rt2.switches.get(10)).toBe(false);

    await rt2.restoreSaveData(snap);
    expect(rt2.party.gold).toBe(12345);
    expect(rt2.switches.get(10)).toBe(true);
    expect(rt2.variables.get(1)).toBe(-4);
    expect(rt2.variables.get(2)).toBe(2);
  });

  // -------------------------------------------------------------------------
  // 8. [097] RX-SYS weapon 3x critical + MP damage & [103] Battle Wait
  // -------------------------------------------------------------------------
  it('matches [097] RX-SYS weapon 3x critical + MP damage and [103] KGC_AdjustBattleWait', () => {
    const rxWeapon: RPGWeapon = {
      ...db.weapons[1]!,
      id: 997,
      atk: 80,
      critical_bonus: true,
      note: 'RX-SYS\r\nＭＰダメージ',
    };
    const dbRx: GameDatabase = { ...db, weapons: [...db.weapons] };
    dbRx.weapons[997] = rxWeapon;

    let sawCrit = false;
    for (let seed = 1; seed <= 80; seed++) {
      vm.eval(`
        reset_ruby_runtime(${seed})
        $game_temp.in_battle = true
        w = $data_weapons[1].clone
        w.id = 997; w.atk = 80; w.critical_bonus = true; w.note = "RX-SYS\\r\\nＭＰダメージ"
        w.instance_variable_set(:@rx_sys_str, "")
        $data_weapons[997] = w
        $game_party.add_actor(1)
        a = $game_actors[1]; a.change_level(20, false); a.change_equip_by_id(0, 997, true); a.recover_all
        $game_troop.setup(29)
        e = $game_troop.members[0]
        e.attack_effect(a)
      `);
      const ruby = JSON.parse(
        vm.eval(`e = $game_troop.members[0]; { critical: e.critical, hp_damage: e.hp_damage, mp_damage: e.mp_damage, mp: e.mp }.to_json`).toString(),
      );

      const rt = new GameRuntime(dbRx, { seed });
      rt.temp.inBattle = true;
      rt.party.addActor(1);
      const a = rt.actors.get(1)!;
      a.changeLevel(20, false);
      a.changeEquipById(0, 997, true);
      a.recoverAll();
      rt.troop.setup(29);
      const e = rt.troop.members()[0]!;
      e.attackEffect(a);

      expect(e.critical).toBe(ruby.critical);
      expect(e.hpDamage).toBe(ruby.hp_damage);
      expect(e.mpDamage).toBe(ruby.mp_damage);
      expect(e.mp).toBe(ruby.mp);
      if (e.critical) {
        sawCrit = true;
        // Under [097] RX-SYS weapon override, critical is 3x (strictly above 2x * 1.2)
        const base = Math.max(a.atk * 4 - e.def * 2, 0);
        const rated = rdiv(base * e.elementsMaxRate(a.elementSet()), 100);
        expect(e.hpDamage).toBeGreaterThan(Math.floor(rated * 2 * 1.2));
      }
    }
    expect(sawCrit).toBe(true);

    // [103] KGC_AdjustBattleWait default INITIAL_WAIT == 70 & set_battle_wait via script cmd 355
    const rtW = new GameRuntime(db, { seed: 1 });
    expect(rtW.system.battleWait).toBe(70);
    rtW.map.interpreter.setup([
      { code: 355, indent: 0, parameters: ['set_battle_wait(50)'] },
      { code: 0, indent: 0, parameters: [] },
    ]);
    rtW.map.interpreter.update();
    expect(rtW.system.battleWait).toBe(50);
  });
});

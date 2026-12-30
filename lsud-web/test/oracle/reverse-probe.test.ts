import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DefaultRubyVM } from '@ruby/wasm-wasi/dist/node';
type RubyVM = Awaited<ReturnType<typeof DefaultRubyVM>>['vm'];
import { beforeAll, describe, expect, it } from 'vitest';
import { GameRuntime } from '../../src/game/GameRuntime';
import { loadGameDatabase, parseScriptsRvdata } from '../../src/rvdata/loader';
import type { GameDatabase } from '../../src/rvdata/types';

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
  throw new Error('Game Data directory (Scripts.rvdata) not found.');
}

const DATA_DIR = resolveDataDir();
const RUBY_WASM_PATH = path.resolve(
  __dirname,
  '../../node_modules/@ruby/3.3-wasm-wasi/dist/ruby+stdlib.wasm',
);

const PREAMBLE = `
require "base64"
require "json"

class Float
  def round
    self >= 0 ? (self + 0.5).floor : -((-self + 0.5).floor)
  end
end

module Ruby18MT
  N = 624; M = 397; MATRIX_A = 0x9908b0df; UPPER_MASK = 0x80000000; LOWER_MASK = 0x7fffffff
  INV_2_POW_32 = 1.0 / 4294967296.0
  @state = Array.new(N, 0); @left = 1; @initf = false; @next_idx = 0; @saved_seed = 0
  def self.init_genrand(s)
    u = s.to_i & 0xffffffff; @state[0] = u; j = 1
    while j < N
      prev = @state[j - 1]; x = prev ^ (prev >> 30)
      @state[j] = ((1812433253 * x + j) & 0xffffffff); j += 1
    end
    @left = 1; @initf = true; @next_idx = 0
  end
  def self.next_state
    init_genrand(5489) unless @initf
    @left = N; @next_idx = 0; p_idx = 0
    while p_idx < N - M
      u = @state[p_idx]; v = @state[p_idx + 1]; mix = (u & UPPER_MASK) | (v & LOWER_MASK)
      twist = (mix >> 1) ^ ((v & 1) != 0 ? MATRIX_A : 0)
      @state[p_idx] = (@state[p_idx + M] ^ twist) & 0xffffffff; p_idx += 1
    end
    while p_idx < N - 1
      u = @state[p_idx]; v = @state[p_idx + 1]; mix = (u & UPPER_MASK) | (v & LOWER_MASK)
      twist = (mix >> 1) ^ ((v & 1) != 0 ? MATRIX_A : 0)
      @state[p_idx] = (@state[p_idx + (M - N)] ^ twist) & 0xffffffff; p_idx += 1
    end
    u = @state[N - 1]; v = @state[0]; mix = (u & UPPER_MASK) | (v & LOWER_MASK)
    twist = (mix >> 1) ^ ((v & 1) != 0 ? MATRIX_A : 0)
    @state[N - 1] = (@state[M - 1] ^ twist) & 0xffffffff
  end
  def self.srand(seed = 0); old = @saved_seed; @saved_seed = seed.to_i & 0xffffffff; init_genrand(@saved_seed); old; end
  def self.genrand_int32
    @left -= 1; next_state if @left == 0
    y = @state[@next_idx]; @next_idx += 1
    y ^= (y >> 11); y ^= ((y << 7) & 0x9d2c5680); y ^= ((y << 15) & 0xefc60000); y ^= (y >> 18)
    y & 0xffffffff
  end
  def self.genrand_real; genrand_int32 * INV_2_POW_32; end
  def self.rand(max = nil)
    return genrand_real if max.nil?
    m = max.to_i; return genrand_real if m == 0
    m = -m if m < 0; (m * genrand_real).to_i
  end
end

module Kernel
  def srand(seed = 0); Ruby18MT.srand(seed); end
  def rand(max = nil); Ruby18MT.rand(max); end
end

class Table
  attr_reader :xsize, :ysize, :zsize
  def initialize(x = 1, y = 1, z = 1); @xsize = x; @ysize = y; @zsize = z; @data = Array.new(x * y * z, 0); end
  def [](x, y = 0, z = 0)
    return 0 if x < 0 || x >= @xsize || y < 0 || y >= @ysize || z < 0 || z >= @zsize
    @data[x + y * @xsize + z * @xsize * @ysize] || 0
  end
  def []=(*args)
    val = args.pop; x = args[0]; y = args[1] || 0; z = args[2] || 0
    return if x < 0 || x >= @xsize || y < 0 || y >= @ysize || z < 0 || z >= @zsize
    @data[x + y * @xsize + z * @xsize * @ysize] = val
  end
  def self._load(s)
    _dims, x, y, z, sz = s.unpack("VVVVV")
    t = new(x, y, z); t.instance_variable_set(:@data, s[20, sz * 2].unpack("s*")); t
  end
end

class Color
  attr_reader :red, :green, :blue, :alpha
  def initialize(r = 0.0, g = 0.0, b = 0.0, a = 255.0); set(r, g, b, a); end
  def set(r, g = 0.0, b = 0.0, a = 255.0)
    if r.is_a?(Color); @red = r.red; @green = r.green; @blue = r.blue; @alpha = r.alpha
    else; self.red = r; self.green = g; self.blue = b; self.alpha = a; end
  end
  def red=(v); @red = v.to_f.clamp(0.0, 255.0); end
  def green=(v); @green = v.to_f.clamp(0.0, 255.0); end
  def blue=(v); @blue = v.to_f.clamp(0.0, 255.0); end
  def alpha=(v); @alpha = v.to_f.clamp(0.0, 255.0); end
  def self._load(s); new(*s.unpack("EEEE")); end
end

class Tone
  attr_reader :red, :green, :blue, :gray
  def initialize(r = 0.0, g = 0.0, b = 0.0, gr = 0.0); set(r, g, b, gr); end
  def set(r, g = 0.0, b = 0.0, gr = 0.0)
    if r.is_a?(Tone); @red = r.red; @green = r.green; @blue = r.blue; @gray = r.gray
    else; self.red = r; self.green = g; self.blue = b; self.gray = gr; end
  end
  def red=(v); @red = v.to_f.clamp(-255.0, 255.0); end
  def green=(v); @green = v.to_f.clamp(-255.0, 255.0); end
  def blue=(v); @blue = v.to_f.clamp(-255.0, 255.0); end
  def gray=(v); @gray = v.to_f.clamp(0.0, 255.0); end
  def self._load(s); new(*s.unpack("EEEE")); end
end

class Rect
  attr_accessor :x, :y, :width, :height
  def initialize(x = 0, y = 0, w = 0, h = 0); @x = x; @y = y; @width = w; @height = h; end
  def self._load(s); new(*s.unpack("l4")); end
end

class Bitmap; def initialize(*); end; def dispose; end; end
class Sprite; attr_accessor :visible; end
class Sprite_Base < Sprite; def setup_new_effect; end; end
class Sprite_Battler < Sprite_Base; end
class Scene_Base; def start; end; def terminate; end; end
module Sound; def self.method_missing(*); end; end
module Audio; def self.method_missing(*); end; end
module Graphics; @brightness=255; def self.update; end; def self.wait(*); end; def self.fadeout(*); @brightness=0; end; def self.fadein(*); @brightness=255; end; def self.brightness; @brightness; end; def self.brightness=(v); @brightness=v; end; def self.resize_screen(*); end; def self.width; 544; end; def self.height; 416; end; def self.frame_rate; 60; end; def self.frame_count; $frame_count || 0; end; def self.snap_to_bitmap; Bitmap.new; end; end
class Tilemap; attr_accessor :bitmaps, :map_data, :flash_data, :passages, :visible, :ox, :oy; def initialize(*); @bitmaps=[]; end; def dispose; end; def update; end; end
class Viewport; attr_accessor :rect, :visible, :z, :ox, :oy, :color, :tone; def initialize(*); @rect=Rect.new(0,0,544,416); @color=Color.new; @tone=Tone.new; end; def dispose; end; def update; end; def flash(*); end; end
module Input; DOWN=2; LEFT=4; RIGHT=6; UP=8; A=11; B=12; C=13; X=14; Y=15; Z=16; L=17; R=18; def self.press?(*); false; end; end

module RPG
  class AudioFile; attr_accessor :name, :volume, :pitch; def initialize(n="",v=100,p=100); @name=n;@volume=v;@pitch=p; end; def play; end; end
  class BGM < AudioFile; def self.stop; end; def self.fade(*); end; def self.last; new; end; end
  class BGS < AudioFile; def self.stop; end; def self.fade(*); end; def self.last; new; end; end
  class ME < AudioFile; def self.stop; end; def self.fade(*); end; end
  class SE < AudioFile; def self.stop; end; end
  class Map; attr_accessor :width, :height, :scroll_type, :autoplay_bgm, :bgm, :autoplay_bgs, :bgs, :disable_dashing, :encounter_list, :encounter_step, :parallax_name, :parallax_loop_x, :parallax_loop_y, :parallax_sx, :parallax_sy, :parallax_show, :data, :events; end
  class MapInfo; attr_accessor :name, :parent_id, :order, :expanded, :scroll_x, :scroll_y; end
  class Area; attr_accessor :id, :name, :map_id, :rect, :encounter_list, :order; end
  class Event; attr_accessor :id, :name, :x, :y, :pages
    class Page; attr_accessor :condition, :graphic, :move_type, :move_speed, :move_frequency, :move_route, :walk_anime, :step_anime, :direction_fix, :through, :priority_type, :trigger, :list
      class Condition; attr_accessor :switch1_valid, :switch2_valid, :variable_valid, :self_switch_valid, :item_valid, :actor_valid, :switch1_id, :switch2_id, :variable_id, :variable_value, :self_switch_ch, :item_id, :actor_id; end
      class Graphic; attr_accessor :tile_id, :character_name, :character_index, :direction, :pattern; end
    end
  end
  class EventCommand; attr_accessor :code, :indent, :parameters; end
  class MoveRoute; attr_accessor :repeat, :skippable, :wait, :list; end
  class MoveCommand; attr_accessor :code, :parameters; end
  class CommonEvent; attr_accessor :id, :name, :trigger, :switch_id, :list; end
  class BaseItem; attr_accessor :id, :name, :icon_index, :description, :note; def initialize; @note = ""; end; end
  class UsableItem < BaseItem
    attr_accessor :scope, :occasion, :speed, :animation_id, :common_event_id, :base_damage, :variance, :atk_f, :spi_f, :physical_attack, :damage_to_mp, :absorb_damage, :ignore_defense, :element_set, :plus_state_set, :minus_state_set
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
  class Skill < UsableItem; attr_accessor :mp_cost, :hit, :message1, :message2; end
  class Item < UsableItem; attr_accessor :price, :consumable, :hp_recovery_rate, :hp_recovery, :mp_recovery_rate, :mp_recovery, :parameter_type, :parameter_points; end
  class Weapon < BaseItem; attr_accessor :animation_id, :price, :hit, :atk, :def, :spi, :agi, :two_handed, :fast_attack, :dual_attack, :critical_bonus, :element_set, :state_set; end
  class Armor < BaseItem; attr_accessor :kind, :price, :eva, :atk, :def, :spi, :agi, :prevent_critical, :half_mp_cost, :double_exp_gain, :auto_hp_recover, :element_set, :state_set; end
  class Actor; attr_accessor :id, :name, :class_id, :initial_level, :exp_basis, :exp_inflation, :character_name, :character_index, :face_name, :face_index, :parameters, :weapon_id, :armor1_id, :armor2_id, :armor3_id, :armor4_id, :two_swords_style, :fix_equipment, :auto_battle, :super_guard, :pharmacology, :critical_bonus; end
  class Class; attr_accessor :id, :name, :position, :weapon_set, :armor_set, :element_ranks, :state_ranks, :learnings, :skill_name_valid, :skill_name
    class Learning; attr_accessor :level, :skill_id; end
  end
  class Enemy; attr_accessor :id, :name, :battler_name, :battler_hue, :maxhp, :maxmp, :atk, :def, :spi, :agi, :hit, :eva, :exp, :gold, :drop_item1, :drop_item2, :levitate, :has_critical, :element_ranks, :state_ranks, :actions, :note
    class DropItem; attr_accessor :kind, :item_id, :weapon_id, :armor_id, :denominator; end
    class Action; attr_accessor :kind, :basic, :skill_id, :condition_type, :condition_param1, :condition_param2, :rating; end
  end
  class State; attr_accessor :id, :name, :icon_index, :restriction, :priority, :atk_rate, :def_rate, :spi_rate, :agi_rate, :nonresistance, :offset_by_opposite, :slip_damage, :reduce_hit_ratio, :battle_only, :release_by_damage, :hold_turn, :auto_release_prob, :message1, :message2, :message3, :message4, :element_set, :state_set, :note; end
  class Troop; attr_accessor :id, :name, :members, :pages
    class Member; attr_accessor :enemy_id, :x, :y, :hidden, :immortal; end
    class Page; attr_accessor :condition, :span, :list
      class Condition; attr_accessor :turn_ending, :turn_valid, :enemy_valid, :actor_valid, :switch_valid, :turn_a, :turn_b, :enemy_index, :enemy_hp, :actor_id, :actor_hp, :switch_id; end
    end
  end
  class System; attr_accessor :game_title, :version_id, :party_members, :elements, :switches, :variables, :passages, :boat, :ship, :airship, :title_bgm, :battle_bgm, :battle_end_me, :gameover_me, :sounds, :test_battlers, :test_troop_id, :start_map_id, :start_x, :start_y, :terms, :battler_name, :battler_hue, :edit_map_id
    class Terms; attr_accessor :level, :level_a, :hp, :hp_a, :mp, :mp_a, :atk, :def, :spi, :agi, :weapon, :armor1, :armor2, :armor3, :armor4, :weapon1, :weapon2, :attack, :skill, :guard, :item, :equip, :status, :save, :game_end, :fight, :escape, :new_game, :continue, :shutdown, :to_title, :cancel, :gold; end
    class Vehicle; attr_accessor :character_name, :character_index, :bgm, :start_map_id, :start_x, :start_y; end
    class TestBattler; attr_accessor :actor_id, :level, :weapon_id, :armor1_id, :armor2_id, :armor3_id, :armor4_id; end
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

describe('Exhaustive Reverse Numerical & Deep Mechanism Probe', () => {
  let vm: RubyVM;
  let db: GameDatabase;

  beforeAll(async () => {
    const wasmBytes = fs.readFileSync(RUBY_WASM_PATH);
    const mod = await WebAssembly.compile(wasmBytes);
    const created = await DefaultRubyVM(mod);
    vm = created.vm;
    vm.eval(PREAMBLE);

    for (const [name, varName] of [
      ['Actors', '$data_actors'],
      ['Classes', '$data_classes'],
      ['Skills', '$data_skills'],
      ['Items', '$data_items'],
      ['Weapons', '$data_weapons'],
      ['Armors', '$data_armors'],
      ['Enemies', '$data_enemies'],
      ['Troops', '$data_troops'],
      ['States', '$data_states'],
      ['CommonEvents', '$data_common_events'],
      ['System', '$data_system'],
      ['Areas', '$data_areas'],
      ['MapInfos', '$data_mapinfos'],
    ] as const) {
      const b64 = fs.readFileSync(path.join(DATA_DIR, `${name}.rvdata`)).toString('base64');
      vm.eval(`$__data_b64["Data/${name}.rvdata"] = "${b64}"`);
      vm.eval(`${varName} = load_data("Data/${name}.rvdata")`);
    }

    const parsedScripts = parseScriptsRvdata(
      new Uint8Array(fs.readFileSync(path.join(DATA_DIR, 'Scripts.rvdata'))),
    );
    const indices = [
      2, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29,
      75, 86, 92, 93, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106,
    ];
    for (const idx of indices) {
      const entry = parsedScripts[idx];
      if (entry && entry.source.trim()) vm.eval(entry.source);
    }

    vm.eval(`
      def reset_rt(seed)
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
        $game_map = Game_Map.new
        $game_player = Game_Player.new
      end
    `);

    db = await loadGameDatabase(async (name) =>
      new Uint8Array(fs.readFileSync(path.join(DATA_DIR, name))),
    );
  }, 30000);

  it('matches LV1-99 parameters, next_exp_s, learned skills, and all weapons & armors equippable/stats across every actor', () => {
    const bad: string[] = [];
    for (let id = 1; id < db.actors.length; id++) {
      if (!db.actors[id]) continue;
      const r = JSON.parse(
        vm
          .eval(`
            reset_rt(${7000 + id}); a = $game_actors[${id}]
            (1..99).map { |lv| a.change_level(lv, false); [a.level, a.maxhp, a.maxmp, a.atk, a.def, a.spi, a.agi, a.next_exp_s.to_s, a.skills.map { |s| s.id }] }.to_json
          `)
          .toString(),
      );
      const rt = new GameRuntime(db, { seed: 7000 + id });
      const a = rt.actors.get(id)!;
      for (let lv = 1; lv <= 99; lv++) {
        a.changeLevel(lv, false);
        const g = [a.level, a.maxhp, a.maxmp, a.atk, a.def, a.spi, a.agi, String(a.nextExpS()), a.skills().map((s) => s.id)];
        if (JSON.stringify(g) !== JSON.stringify(r[lv - 1])) {
          bad.push(`actor ${id} lv ${lv}`);
        }
      }

      // All weapons & armors equippable + stat results
      const rEq = JSON.parse(
        vm
          .eval(`
            reset_rt(${2000 + id}); a = $game_actors[${id}]
            $data_weapons.each { |w| $game_party.gain_item(w, 5) if w }
            $data_armors.each { |ar| $game_party.gain_item(ar, 5) if ar }
            w = (1...$data_weapons.size).map { |wid|
              obj = $data_weapons[wid]; next nil unless obj
              eq = a.equippable?(obj)
              eq ? (a.change_equip_by_id(0, wid); [true, a.weapon_id, a.armor1_id, a.atk, a.def, a.spi, a.agi, a.hit, a.cri]) : [false]
            }
            ar = (1...$data_armors.size).map { |arid|
              obj = $data_armors[arid]; next nil unless obj
              eq = a.equippable?(obj)
              eq ? (a.change_equip_by_id(obj.kind + 1, arid); [true, a.atk, a.def, a.spi, a.agi, a.eva, a.half_mp_cost]) : [false]
            }
            [w, ar].to_json
          `)
          .toString(),
      );
      const rtEq = new GameRuntime(db, { seed: 2000 + id });
      const aEq = rtEq.actors.get(id)!;
      for (const w of db.weapons) if (w) rtEq.party.gainItem(w, 5);
      for (const ar of db.armors) if (ar) rtEq.party.gainItem(ar, 5);
      const gotW = db.weapons.slice(1).map((w) => {
        if (!w) return null;
        if (!aEq.isEquippable(w)) return [false];
        aEq.changeEquipById(0, w.id);
        return [true, aEq.weaponId, aEq.armor1Id, aEq.atk, aEq.def, aEq.spi, aEq.agi, aEq.hit, aEq.cri];
      });
      const gotAr = db.armors.slice(1).map((ar) => {
        if (!ar) return null;
        if (!aEq.isEquippable(ar)) return [false];
        aEq.changeEquipById(ar.kind + 1, ar.id);
        return [true, aEq.atk, aEq.def, aEq.spi, aEq.agi, aEq.eva, aEq.halfMpCost];
      });
      expect([gotW, gotAr]).toEqual(rEq);
    }
    expect(bad).toEqual([]);
  });

  it('matches all 256 skills, all 49 items (pharmacology/recovery/growth), all 170 enemies (multi-action/counter/AI), and all 40 states', () => {
    // 1. All 256 Skills
    for (let sid = 1; sid < db.skills.length; sid++) {
      const sk = db.skills[sid];
      if (!sk?.name) continue;
      const seed = 5000 + sid;
      const rSk = JSON.parse(
        vm
          .eval(`
            reset_rt(${seed}); $game_temp.in_battle = true
            [1, 2, 3, 4].each { |id| $game_party.add_actor(id); ac = $game_actors[id]; ac.change_level(55, false); ac.recover_all; ac.hp = ac.maxhp / 2; ac.mp = ac.maxmp / 2 }
            $game_troop.setup(1); u = $game_party.members[0]; u.learn_skill(${sid}); sk = $data_skills[${sid}]
            t = sk.for_friend? ? $game_party.members[0] : $game_troop.members[0]
            if sk.for_dead_friend?; t = $game_party.members[1]; t.hp = 0; else; t.hp = [t.maxhp / 2, 1].max; end
            c = [u.calc_mp_cost(sk), u.skill_can_use?(sk)]; t.skill_effect(u, sk)
            [c, t.skipped, t.missed, t.evaded, t.hp_damage, t.mp_damage, t.absorbed, t.hp, t.mp, t.states.map(&:id), [t.rx_chg_atk, t.rx_chg_def, t.rx_chg_spi, t.rx_chg_agi]].to_json
          `)
          .toString(),
      );
      const rt = new GameRuntime(db, { seed });
      rt.temp.inBattle = true;
      for (const id of [1, 2, 3, 4]) {
        rt.party.addActor(id);
        const ac = rt.actors.get(id)!;
        ac.changeLevel(55, false);
        ac.recoverAll();
        ac.hp = Math.floor(ac.maxhp / 2);
        ac.mp = Math.floor(ac.maxmp / 2);
      }
      rt.troop.setup(1);
      const u = rt.party.members()[0]!;
      u.learnSkill(sid);
      let t = [7, 8, 9, 10, 11].includes(sk.scope) ? rt.party.members()[0]! : rt.troop.members()[0]!;
      if ([9, 10].includes(sk.scope)) {
        t = rt.party.members()[1]!;
        t.hp = 0;
      } else {
        t.hp = Math.max(Math.floor(t.maxhp / 2), 1);
      }
      const c = [u.calcMpCost(sk), u.skillCanUse(sk)];
      t.skillEffect(u, sk);
      expect([c, t.skipped, t.missed, t.evaded, t.hpDamage, t.mpDamage, t.absorbed, t.hp, t.mp, [...t.stateIds], [t.rxChgAtk, t.rxChgDef, t.rxChgSpi, t.rxChgAgi]]).toEqual(rSk);
    }

    // 2. All 49 Items
    for (let iid = 1; iid < db.items.length; iid++) {
      const it = db.items[iid];
      if (!it?.name) continue;
      const seed = 9000 + iid;
      const rIt = JSON.parse(
        vm
          .eval(`
            reset_rt(${seed}); $game_temp.in_battle = true
            [1, 2, 3, 4].each { |id| $game_party.add_actor(id); ac = $game_actors[id]; ac.change_level(40, false); ac.recover_all; ac.hp = ac.maxhp / 3; ac.mp = ac.maxmp / 3 }
            $game_troop.setup(1); it = $data_items[${iid}]; $game_party.gain_item(it, 3); u = $game_actors[4]
            t = it.for_friend? ? u : $game_troop.members[0]
            if it.for_dead_friend?; t = $game_party.members[1]; t.hp = 0; else; t.hp = [t.maxhp / 3, 1].max; end
            can = $game_party.item_can_use?(it); t.item_effect(u, it)
            [can, t.skipped, t.missed, t.hp_damage, t.mp_damage, t.hp, t.mp, [t.maxhp, t.maxmp, t.atk, t.def, t.spi, t.agi], t.states.map(&:id)].to_json
          `)
          .toString(),
      );
      const rt = new GameRuntime(db, { seed });
      rt.temp.inBattle = true;
      for (const id of [1, 2, 3, 4]) {
        rt.party.addActor(id);
        const ac = rt.actors.get(id)!;
        ac.changeLevel(40, false);
        ac.recoverAll();
        ac.hp = Math.floor(ac.maxhp / 3);
        ac.mp = Math.floor(ac.maxmp / 3);
      }
      rt.troop.setup(1);
      rt.party.gainItem(it, 3);
      const u = rt.actors.get(4)!;
      let t = [7, 8, 9, 10, 11].includes(it.scope) ? u : rt.troop.members()[0]!;
      if ([9, 10].includes(it.scope)) {
        t = rt.party.members()[1]!;
        t.hp = 0;
      } else {
        t.hp = Math.max(Math.floor(t.maxhp / 3), 1);
      }
      const can = rt.party.itemCanUse(it);
      t.itemEffect(u, it);
      expect([can, t.skipped, t.missed, t.hpDamage, t.mpDamage, t.hp, t.mp, [t.maxhp, t.maxmp, t.atk, t.def, t.spi, t.agi], [...t.stateIds]]).toEqual(rIt);
    }

    // 3. All 170 Enemies (multi-action, counterattack metadata incl. Enemy 64/103 self.note, stats, elements, AI)
    for (let eid = 1; eid < db.enemies.length; eid++) {
      const en = db.enemies[eid];
      if (!en?.name) continue;
      const seed = 41000 + eid;
      const rMeta = JSON.parse(
        vm
          .eval(`
            reset_rt(${seed}); $game_temp.in_battle = true; $game_party.add_actor(1); $game_actors[1].change_level(45, false); $game_troop.setup(1)
            e = Game_Enemy.new(0, ${eid}); $game_troop.members[0] = e; e.make_action
            act_cnt = RX_T.get_numeric_of_system_word_in_sys_str($data_enemies[${eid}], "行動回数"); act_cnt = 1 if act_cnt < 1
            cnts = e.counter_actions.map { |c| [c.kind, c.basic, c.skill_id, c.item_id, c.execute_prob, c.condition.kind, c.condition.type, c.condition.element_set, c.condition.atk_f, c.condition.spi_f, c.condition.ignore_target] }
            [act_cnt, cnts, [e.action.kind, e.action.basic, e.action.skill_id, e.action.target_index], (1..20).map { |el| e.element_rate(el) }].to_json
          `)
          .toString(),
      );
      const rt = new GameRuntime(db, { seed });
      rt.temp.inBattle = true;
      rt.party.addActor(1);
      rt.actors.get(1)!.changeLevel(45, false);
      rt.troop.setup(1);
      const Cls = rt.troop.members()[0]!.constructor as new (rt: GameRuntime, idx: number, eid: number) => ReturnType<typeof rt.troop.members>[number];
      const e = new Cls(rt, 0, eid);
      rt.troop.members()[0] = e;
      e.makeAction();
      const got = [
        Math.max(1, e.actionCount),
        e.counterActions().map((c) => [c.kind, c.basic, c.skillId, c.itemId, c.executeProb, c.condition.kind, c.condition.type, c.condition.elementSet, c.condition.atkF, c.condition.spiF, c.condition.ignoreTarget]),
        [e.action.kind, e.action.basic, e.action.skillId, e.action.targetIndex],
        Array.from({ length: 20 }, (_, i) => e.elementRate(i + 1)),
      ];
      expect(got).toEqual(rMeta);
    }

    // 4. All 40 States (stat rates, restriction, slip damage, auto/shock/battle-end release)
    for (let stId = 1; stId < db.states.length; stId++) {
      const st = db.states[stId];
      if (!st?.name) continue;
      const seed = 16000 + stId;
      const rSt = JSON.parse(
        vm
          .eval(`
            reset_rt(${seed}); $game_temp.in_battle = true; $game_party.add_actor(1); a = $game_actors[1]; a.change_level(50, false); a.recover_all
            a.add_state(${stId})
            after_add = [a.states.map(&:id), a.atk, a.def, a.spi, a.agi, a.hit, a.eva, a.restriction, a.slip_damage?]
            a.slip_damage_effect if a.slip_damage?; after_slip = [a.hp, a.hp_damage]
            5.times { a.remove_states_auto }; after_auto = a.states.map(&:id)
            a.add_state(${stId}); a.remove_states_shock; after_shock = a.states.map(&:id)
            a.add_state(${stId}); a.remove_states_battle; after_end = a.states.map(&:id)
            [after_add, after_slip, after_auto, after_shock, after_end].to_json
          `)
          .toString(),
      );
      const rt = new GameRuntime(db, { seed });
      rt.temp.inBattle = true;
      rt.party.addActor(1);
      const a = rt.actors.get(1)!;
      a.changeLevel(50, false);
      a.recoverAll();
      a.addState(stId);
      const afterAdd = [[...a.stateIds], a.atk, a.def, a.spi, a.agi, a.hit, a.eva, a.restriction(), a.isSlipDamage()];
      if (a.isSlipDamage()) a.slipDamageEffect();
      const afterSlip = [a.hp, a.hpDamage];
      for (let t = 0; t < 5; t++) a.removeStatesAuto();
      const afterAuto = [...a.stateIds];
      a.addState(stId);
      a.removeStatesShock();
      const afterShock = [...a.stateIds];
      a.addState(stId);
      a.removeStatesBattle();
      const afterEnd = [...a.stateIds];
      expect([afterAdd, afterSlip, afterAuto, afterShock, afterEnd]).toEqual(rSt);
    }
  });

  it('matches all 5 [095] cooperation skills, all 81 [106] steal enemies x3 rolls, all troops EXP/Gold/drops, and 028_Game_Player encounter RNG/reset', async () => {
    // 1. [095] Cooperation skills
    for (let sid = 1; sid < db.skills.length; sid++) {
      const sk = db.skills[sid];
      if (!sk?.note || (!sk.note.includes('連係') && !sk.note.includes('協力'))) continue;
      for (const mode of ['full_ready', 'partner_dead', 'partner_low_mp'] as const) {
        const seed = 21000 + sid * 5 + (mode === 'full_ready' ? 0 : mode === 'partner_dead' ? 1 : 2);
        const rCoop = JSON.parse(
          vm
            .eval(`
              reset_rt(${seed}); $game_temp.in_battle = true
              (1..8).each { |id| next unless $data_actors[id]; $game_party.add_actor(id) if $game_party.members.size < 5; ac = $game_actors[id]; ac.change_level(70, false); (1...$data_skills.size).each { |k| ac.learn_skill(k) if $data_skills[k] }; ac.recover_all }
              if "${mode}" == "partner_dead"; $game_party.members[1].hp = 0; elsif "${mode}" == "partner_low_mp"; $game_party.members.each_with_index { |m, idx| m.mp = 0 if idx > 0 }; end
              $game_party.members.map { |m| [m.id, m.skill_can_use?($data_skills[${sid}])] }.to_json
            `)
            .toString(),
        );
        const rt = new GameRuntime(db, { seed });
        rt.temp.inBattle = true;
        for (let id = 1; id <= 8; id++) {
          if (!db.actors[id]) continue;
          if (rt.party.members().length < 5) rt.party.addActor(id);
          const ac = rt.actors.get(id)!;
          ac.changeLevel(70, false);
          for (let k = 1; k < db.skills.length; k++) if (db.skills[k]) ac.learnSkill(k);
          ac.recoverAll();
        }
        if (mode === 'partner_dead') rt.party.members()[1]!.hp = 0;
        else if (mode === 'partner_low_mp') rt.party.members().forEach((m, idx) => { if (idx > 0) m.mp = 0; });
        expect(rt.party.members().map((m) => [m.id, m.skillCanUse(sk)])).toEqual(rCoop);
      }
    }

    // 2. [106] KGC_Steal across all 81 steal-tagged enemies x 3 consecutive steal rolls
    const stealSkill = db.skills.find((s) => s?.note?.includes('盗む'))!;
    expect(stealSkill).toBeDefined();
    let stealEnemyCount = 0;
    for (let eid = 1; eid < db.enemies.length; eid++) {
      const en = db.enemies[eid];
      if (!en?.note?.includes('盗む')) continue;
      stealEnemyCount += 1;
      const seed = 25000 + eid * 10 + stealSkill.id;
      const rSteal = JSON.parse(
        vm
          .eval(`
            reset_rt(${seed}); $game_temp.in_battle = true; $game_party.add_actor(3); u = $game_actors[3]; u.change_level(60, false); u.recover_all
            $game_troop.setup(1); e = Game_Enemy.new(0, ${eid}); $game_troop.members[0] = e; sk = $data_skills[${stealSkill.id}]
            (1..3).map { e.skill_effect(u, sk); so = e.stolen_object; [e.missed, e.evaded, so == nil ? "nil" : so == :no_item ? "no_item" : [so.kind, so.item_id || 0, so.weapon_id || 0, so.armor_id || 0, so.gold || 0]] }.to_json
          `)
          .toString(),
      );
      const rt = new GameRuntime(db, { seed });
      rt.temp.inBattle = true;
      rt.party.addActor(3);
      const u = rt.actors.get(3)!;
      u.changeLevel(60, false);
      u.recoverAll();
      rt.troop.setup(1);
      const Cls = rt.troop.members()[0]!.constructor as new (rt: GameRuntime, idx: number, eid: number) => ReturnType<typeof rt.troop.members>[number];
      const e = new Cls(rt, 0, eid);
      rt.troop.members()[0] = e;
      const got = [0, 1, 2].map(() => {
        e.skillEffect(u, stealSkill);
        const so = e.stolenObject;
        return [e.missed, e.evaded, so === null ? 'nil' : so === 'no_item' ? 'no_item' : [so.kind, so.itemId, so.weaponId, so.armorId, so.gold]];
      });
      expect(got).toEqual(rSteal);
    }
    expect(stealEnemyCount).toBe(81);

    // 3. All Troops EXP, Gold & Drop item rolls
    for (let tid = 1; tid < db.troops.length; tid++) {
      const tr = db.troops[tid];
      if (!tr?.members?.length) continue;
      const seed = 31000 + tid;
      const rTr = JSON.parse(
        vm
          .eval(`
            reset_rt(${seed}); $game_troop.setup(${tid}); $game_troop.members.each { |e| e.hp = 0 }
            [$game_troop.exp_total, $game_troop.gold_total, $game_troop.make_drop_items.map { |d| [d.class.name, d.id] }].to_json
          `)
          .toString(),
      );
      const rt = new GameRuntime(db, { seed });
      rt.troop.setup(tid);
      for (const e of rt.troop.members()) e.hp = 0;
      const drops = rt.troop.makeDropItems().map((d) => ['mp_recovery' in d ? 'RPG::Item' : 'two_handed' in d ? 'RPG::Weapon' : 'RPG::Armor', d.id]);
      expect([rt.troop.expTotal(), rt.troop.goldTotal(), drops]).toEqual(rTr);
    }

    // 4. [028_Game_Player.rb:190, 214] mapId==0 non-consumption & empty encounter_list step reset
    const map4B64 = fs.readFileSync(path.join(DATA_DIR, 'Map004.rvdata')).toString('base64');
    const rEnc = JSON.parse(
      vm
        .eval(`
          $__data_b64["Data/Map004.rvdata"] = "${map4B64}"
          reset_rt(40123); $game_player.make_encounter_count; r0 = rand(100000)
          $game_map.setup(4); $game_map.instance_variable_get(:@map).encounter_list = []; $game_map.instance_variable_get(:@map).encounter_step = 25
          tid = $game_player.make_encounter_troop_id; $__data_b64.delete("Data/Map004.rvdata")
          [r0, tid, $game_player.encounter_count, rand(100000)].to_json
        `)
        .toString(),
    );
    const rt = new GameRuntime(db, { seed: 40123 });
    rt.player.makeEncounterCount();
    const r0 = rt.rng.rand(100000);
    await rt.map.setupAsync(4);
    if (rt.map.mapData) {
      rt.map.mapData.encounter_list = [];
      rt.map.mapData.encounter_step = 25;
    }
    const tid = rt.player.makeEncounterTroopId();
    expect([r0, tid, rt.player.encounterCount, rt.rng.rand(100000)]).toEqual(rEnc);
  });

  it('matches passability, boat, ship, airship, bush, and counter flags on every tile of all 262 maps', async () => {
    const files = fs.readdirSync(DATA_DIR).filter((f) => /^Map\d{3}\.rvdata$/.test(f)).sort();
    expect(files.length).toBe(262);
    const bad: string[] = [];
    for (const f of files) {
      const id = Number(f.slice(3, 6));
      vm.eval(`$__data_b64["Data/${f}"] = "${fs.readFileSync(path.join(DATA_DIR, f)).toString('base64')}"`);
      const r = vm
        .eval(`
          reset_rt(1); $game_map.setup(${id})
          s = (0...$game_map.height).map { |y|
            (0...$game_map.width).map { |x|
              (($game_map.passable?(x, y) ? 1 : 0) |
               ($game_map.boat_passable?(x, y) ? 2 : 0) |
               ($game_map.ship_passable?(x, y) ? 4 : 0) |
               ($game_map.airship_land_ok?(x, y) ? 8 : 0) |
               ($game_map.bush?(x, y) ? 16 : 0) |
               ($game_map.counter?(x, y) ? 32 : 0)).to_s(36)
            }.join
          }.join(",")
          $__data_b64.delete("Data/${f}")
          s
        `)
        .toString();
      const rt = new GameRuntime(db, { seed: 1 });
      await rt.map.setupAsync(id);
      const rows: string[] = [];
      for (let y = 0; y < rt.map.height; y++) {
        let row = '';
        for (let x = 0; x < rt.map.width; x++) {
          const mask =
            (rt.map.isPassable(x, y) ? 1 : 0) |
            (rt.map.isBoatPassable(x, y) ? 2 : 0) |
            (rt.map.isShipPassable(x, y) ? 4 : 0) |
            (rt.map.isAirshipLandOk(x, y) ? 8 : 0) |
            (rt.map.isBush(x, y) ? 16 : 0) |
            (rt.map.isCounter(x, y) ? 32 : 0);
          row += mask.toString(36);
        }
        rows.push(row);
      }
      if (rows.join(',') !== r) bad.push(f);
    }
    expect(bad).toEqual([]);
  }, 120000);
});

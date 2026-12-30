import fsSync, { promises as fs } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  Color,
  Rect,
  Table,
  Tone,
  loadGameDatabase,
  marshalDump,
  marshalLoad,
  parseScriptsRvdata,
} from '../src/rvdata';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function resolveGameDataDir(): string {
  const candidates = [
    process.env.LSUD_GAME_DIR ? path.resolve(process.env.LSUD_GAME_DIR, 'Data') : null,
    path.resolve(__dirname, '../../game/Data'),
    path.resolve(__dirname, '../game/Data'),
    path.resolve(__dirname, '../dist-bundle/game/Data'),
  ].filter((x): x is string => Boolean(x));
  for (const c of candidates) {
    if (fsSync.existsSync(path.join(c, 'System.rvdata'))) return c;
  }
  return candidates[0]!;
}
const GAME_DATA_DIR = resolveGameDataDir();

async function readGameData(fileName: string): Promise<Uint8Array> {
  const buf = await fs.readFile(path.join(GAME_DATA_DIR, fileName));
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

describe('Ruby Marshal v4.8 codec (Browser/Node pure TS)', () => {
  it('round-trips primitives, Fixnums across byte boundaries, Bignums, and Floats', () => {
    const fixnums = [
      -0x40000000, -0x1000000, -65536, -65535, -256, -255, -124, -123, -1, 0,
      1, 122, 123, 255, 256, 65535, 65536, 0x1000000, 0x3fffffff,
    ];
    for (const n of fixnums) {
      expect(marshalLoad(marshalDump(n))).toBe(n);
    }

    const bignums = [0x40000000n, 123456789012345678901234567890n, -987654321098765432109876543210n];
    for (const b of bignums) {
      expect(marshalLoad(marshalDump(b))).toBe(b);
    }

    const floats = [0.5, -3.141592653589793, 1.2345678901234567e-100, Infinity, -Infinity, -0];
    for (const f of floats) {
      expect(Object.is(marshalLoad(marshalDump(f)), f)).toBe(true);
    }
    expect(Number.isNaN(marshalLoad(marshalDump(NaN)))).toBe(true);

    expect(marshalLoad(marshalDump(null))).toBeNull();
    expect(marshalLoad(marshalDump(true))).toBe(true);
    expect(marshalLoad(marshalDump(false))).toBe(false);
    expect(marshalLoad(marshalDump('らき☆すた'))).toBe('らき☆すた');
  });

  it('decodes Ruby 1.8 float strings with trailing NUL mantissa bytes', () => {
    // 0x04 0x08 'f' len(7) "1.5\0\x01\x02\x03"
    const payload = new Uint8Array([
      0x04, 0x08, 0x66, 7 + 5, 0x31, 0x2e, 0x35, 0x00, 0x01, 0x02, 0x03,
    ]);
    expect(marshalLoad(payload)).toBe(1.5);
  });

  it('preserves Color, Tone, Rect, and Table bit-exactness across marshalDump -> marshalLoad', () => {
    const color = new Color(12.345678901234567, 0.1 + 0.2, 255, 199.99999999999997);
    const colorRT = marshalLoad(marshalDump(color)) as Color;
    expect(colorRT).toBeInstanceOf(Color);
    expect(Object.is(colorRT.red, color.red)).toBe(true);
    expect(Object.is(colorRT.green, color.green)).toBe(true);
    expect(Object.is(colorRT.blue, color.blue)).toBe(true);
    expect(Object.is(colorRT.alpha, color.alpha)).toBe(true);

    const tone = new Tone(-254.75, 0.30000000000000004, 128.5, 42.125);
    const toneRT = marshalLoad(marshalDump(tone)) as Tone;
    expect(toneRT).toBeInstanceOf(Tone);
    expect(Object.is(toneRT.red, tone.red)).toBe(true);
    expect(Object.is(toneRT.green, tone.green)).toBe(true);
    expect(Object.is(toneRT.blue, tone.blue)).toBe(true);
    expect(Object.is(toneRT.gray, tone.gray)).toBe(true);

    const rect = new Rect(-16, 32, 544, 416);
    const rectRT = marshalLoad(marshalDump(rect)) as Rect;
    expect(rectRT).toBeInstanceOf(Rect);
    expect(rectRT.x).toBe(-16);
    expect(rectRT.y).toBe(32);
    expect(rectRT.width).toBe(544);
    expect(rectRT.height).toBe(416);

    const table1d = new Table(5);
    table1d.data.set([-32768, -1, 0, 1, 32767]);
    const table1dRT = marshalLoad(marshalDump(table1d)) as Table;
    expect(table1dRT).toBeInstanceOf(Table);
    expect(table1dRT.dims).toBe(1);
    expect(table1dRT.xsize).toBe(5);
    expect(table1dRT.ysize).toBe(1);
    expect(table1dRT.zsize).toBe(1);
    expect(Array.from(table1dRT.data)).toEqual(Array.from(table1d.data));

    const table3d = new Table(4, 3, 2);
    for (let i = 0; i < table3d.data.length; i++) {
      table3d.data[i] = (i - 12) * 1000;
    }
    const table3dRT = marshalLoad(marshalDump(table3d)) as Table;
    expect(table3dRT).toBeInstanceOf(Table);
    expect(table3dRT.dims).toBe(3);
    expect(table3dRT.xsize).toBe(4);
    expect(table3dRT.ysize).toBe(3);
    expect(table3dRT.zsize).toBe(2);
    expect(Array.from(table3dRT.data)).toEqual(Array.from(table3d.data));
  });

  it('handles shared and self-referential cyclic object links (@)', () => {
    const shared = { __class: 'RPG::AudioFile', name: 'Test', volume: 80, pitch: 100 };
    const arr: unknown[] = [shared, shared];
    arr.push(arr);
    const decoded = marshalLoad(marshalDump(arr)) as unknown[];
    expect(decoded[0]).toBe(decoded[1]);
    expect(decoded[2]).toBe(decoded);
    expect((decoded[0] as { __class: string }).__class).toBe('RPG::AudioFile');
    expect((decoded[0] as { name: string }).name).toBe('Test');

    const map: Record<number, unknown> = {};
    map[15] = { id: 15, self: map };
    const mapRT = marshalLoad(marshalDump(map)) as Record<number, { id: number; self: unknown }>;
    expect(mapRT[15]!.id).toBe(15);
    expect(mapRT[15]!.self).toBe(mapRT);
  });

  it('handles rawStrings option, IVAR wrappers, and Hash with default value', () => {
    const binary = new Uint8Array([0x78, 0x9c, 0xff, 0xfe, 0x00, 0x80]);
    const rtRaw = marshalLoad(marshalDump(binary), { rawStrings: true });
    expect(rtRaw).toBeInstanceOf(Uint8Array);
    expect(Array.from(rtRaw as Uint8Array)).toEqual(Array.from(binary));

    // IVAR-wrapped string: 'I' '"' len(2) "hi" count(1) ':' 'E' 'T'
    const ivarStr = new Uint8Array([
      0x04, 0x08, 0x49, 0x22, 0x07, 0x68, 0x69, 0x06, 0x3a, 0x06, 0x45, 0x54,
    ]);
    expect(marshalLoad(ivarStr)).toBe('hi');

    // Hash with default value '}': len(1) key(1) val("a") default(99)
    const hashDefault = new Uint8Array([
      0x04, 0x08, 0x7d, 0x06, 0x69, 0x01 + 5, 0x22, 0x06, 0x61, 0x69, 99 + 5,
    ]);
    const parsed = marshalLoad(hashDefault) as Record<number, string> & { __default: number };
    expect(parsed[1]).toBe('a');
    expect(parsed.__default).toBe(99);
    // Verify round-trip of Hash with default value
    const rt = marshalLoad(marshalDump(parsed)) as Record<number, string> & { __default: number };
    expect(rt[1]).toBe('a');
    expect(rt.__default).toBe(99);
  });
});

describe('Real Lucky☆Star UD game data (all 277 .rvdata files)', () => {
  it('loads all database files and matches exact verified counts', async () => {
    const db = await loadGameDatabase(readGameData, { includeScripts: true });

    expect(db.troops.length - 1).toBe(200);
    expect(db.commonEvents.length - 1).toBe(40);
    expect(db.system.switches.length - 1).toBe(300);
    expect(db.system.variables.length - 1).toBe(200);
    // Raw @elements array in System.rvdata has length 25 (0:"", 1..20 named elements, 21..24 trailing "")
    expect(db.system.elements.length).toBe(25);
    expect(db.system.elements.filter((e) => Boolean(e)).length).toBe(20);
    expect(db.system.elements[20]).toBe('男');
    expect(db.system.elements).toContain('ビーム');
    expect(db.system.elements).toContain('Ｔ５');
    expect(db.system.elements).toContain('波紋');
    expect(db.system.elements).toContain('男');

    expect(db.system.passages).toBeInstanceOf(Table);
    expect(Object.keys(db.mapInfos).length).toBeGreaterThanOrEqual(262);
    expect(db.areas).toBeTypeOf('object');
    expect(db.loadMap).toBeTypeOf('function');

    // Verify Rect on areas if any exist
    for (const area of Object.values(db.areas)) {
      expect(area.rect).toBeInstanceOf(Rect);
    }

    // Verify scripts
    expect(db.scripts).toBeDefined();
    expect(db.scripts!.length).toBe(111);
    const script015 = db.scripts![15]!;
    expect(script015.title).toContain('Game_Battler');
    expect(script015.source).toContain('damage *= 2');
    const script042 = db.scripts![42]!;
    expect(script042.title).toContain('Window_Base');
    expect(script042.source).toMatch(/text_color\(\s*10\s*\)/);
    expect(script042.source).toMatch(/text_color\(\s*23\s*\)/);
  });

  it('parses Scripts.rvdata directly with parseScriptsRvdata', async () => {
    const scripts = parseScriptsRvdata(await readGameData('Scripts.rvdata'));
    expect(scripts.length).toBe(111);
  });

  it('parses all 262 maps (Map001..Map262) and counts exactly 5324 event pages', async () => {
    const db = await loadGameDatabase(readGameData);
    let totalEventPages = 0;

    for (let mapId = 1; mapId <= 262; mapId++) {
      const map = await db.loadMap!(mapId);
      expect(map.data).toBeInstanceOf(Table);
      expect(map.data.dims).toBe(3);
      expect(map.width).toBe(map.data.xsize);
      expect(map.height).toBe(map.data.ysize);
      expect(map.events).toBeTypeOf('object');

      for (const ev of Object.values(map.events)) {
        expect(Array.isArray(ev.pages)).toBe(true);
        totalEventPages += ev.pages.length;
      }
    }

    expect(totalEventPages).toBe(5324);
  });
});

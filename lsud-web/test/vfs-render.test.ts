import { describe, expect, it } from 'vitest';
import { Color, Table } from '../src/rvdata/types';
import { buildLocalizedBitmapCacheKey } from '../src/i18n/localizedImage';
import {
  AssetVFS,
  resolveAudioPath,
  resolveImagePath,
  SaveStore,
} from '../src/vfs';
import {
  Bitmap,
  computeAnimationCellTransform,
  convertMessageControlCodes,
  decodeAutotile,
  decodeNormalTile,
  FLOOR_AUTOTILE_TABLE,
  isUpperLayerTile,
  LSUD_HP_GAUGE_COLOR1_INDEX,
  LSUD_HP_GAUGE_COLOR2_INDEX,
  LSUD_MP_GAUGE_COLOR1_INDEX,
  LSUD_MP_GAUGE_COLOR2_INDEX,
  TILE_ID_A1,
  TILE_ID_A2,
  TILE_ID_A3,
  TILE_ID_A4,
  TILE_ID_A5,
  WALL_AUTOTILE_TABLE,
  WATERFALL_AUTOTILE_TABLE,
  WindowBase,
  wrapLocalizedMessageLine,
} from '../src/render';
import { audioFilesEqual } from '../src/audio';

describe('VFS filename resolution & double-dot LSUD audio fix', () => {
  const lsudFiles = [
    'Audio/BGM/cmmetalicaver..WAV',
    'Audio/BGM/勇壮なる戦い2.WAV',
    'Audio/SE/haruhi.wav',
    'Graphics/System/IconSet.png',
    'Graphics/System/TileE.png',
    'Graphics/System/Window.png',
  ];

  it('resolves double-dot cmmetalicaver. and cmmetalicaver to Audio/BGM/cmmetalicaver..WAV', () => {
    expect(resolveAudioPath('Audio/BGM', 'cmmetalicaver.', lsudFiles)).toBe(
      'Audio/BGM/cmmetalicaver..WAV',
    );
    expect(resolveAudioPath('Audio/BGM', 'cmmetalicaver', lsudFiles)).toBe(
      'Audio/BGM/cmmetalicaver..WAV',
    );
    expect(resolveAudioPath('Audio/BGM', '勇壮なる戦い2', lsudFiles)).toBe(
      'Audio/BGM/勇壮なる戦い2.WAV',
    );
  });

  it('resolves case-insensitive image paths like Iconset -> IconSet.png', () => {
    expect(resolveImagePath('Graphics/System', 'Iconset', lsudFiles)).toBe(
      'Graphics/System/IconSet.png',
    );
    expect(resolveImagePath('Graphics/System', 'tilee', lsudFiles)).toBe(
      'Graphics/System/TileE.png',
    );
  });

  it('autoProbes /__game + asset-index.json and resolves double-dot BGM without 404 probes', async () => {
    const requested: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requested.push(`${init?.method ?? 'GET'} ${url}`);
      if (url === '/__game/Game.ini') {
        return new Response('[Game]\nRTP=RPGVX\n', { status: 200 });
      }
      if (url === '/__game/asset-index.json') {
        return new Response(JSON.stringify(lsudFiles), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url === '/__game/Audio/BGM/cmmetalicaver..WAV') {
        return new Response(null, {
          status: 200,
          headers: { 'content-type': 'audio/wav', 'content-length': '123456' },
        });
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const vfs = new AssetVFS({ fetchImpl: mockFetch });
    const ok = await vfs.autoProbe();
    expect(ok).toBe(true);
    expect(vfs.getMountMode()).toBe('http');

    const resolved = await vfs.resolveAudio('Audio/BGM', 'cmmetalicaver.');
    expect(resolved.isFallbackSilent).toBe(false);
    expect(resolved.resolvedPath).toBe('Audio/BGM/cmmetalicaver..WAV');
    expect(resolved.url).toBe('/__game/Audio/BGM/cmmetalicaver..WAV');
    expect(requested.some((r) => r.includes('cmmetalicaver..WAV'))).toBe(true);
  });
});

describe('SaveStore persistent storage request & full bundle export/import', () => {
  it('handles requestPersistentStorage gracefully and round-trips exportAllSlotsJson', async () => {
    const store = new SaveStore('test-persist-saves');
    const persistRes = await store.requestPersistentStorage();
    expect(typeof persistRes.persisted).toBe('boolean');

    await store.saveSlot(1, {
      header: {
        slot: 1,
        savedAt: '2026-12-29T00:00:00Z',
        playtimeSec: 120,
        mapId: 19,
        mapName: '泉家',
        gold: 100,
        party: [],
        version: 1,
      },
      payload: { test: 42 },
    });
    const exported = await store.exportAllSlotsJson();
    const store2 = new SaveStore('test-persist-saves-2');
    const count = await store2.importAllSlotsJson(exported);
    expect(count).toBe(1);
    const loaded = await store2.loadSlot<{ test: number }>(1);
    expect(loaded?.payload.test).toBe(42);
  });
});

describe('Localized bitmap cache-key isolation', () => {
  it('isolates ja vs zh-CN and hue values cleanly', () => {
    const kJa0 = buildLocalizedBitmapCacheKey('ja', 'Graphics/Pictures/lsudopeningevent3a.png', 0);
    const kZh0 = buildLocalizedBitmapCacheKey('zh-CN', 'Graphics/Pictures/lsudopeningevent3a.png', 0);
    const kZh90 = buildLocalizedBitmapCacheKey('zh-CN', 'Graphics\\Pictures\\lsudopeningevent3a', 90);

    expect(kJa0).toBe('ja::Graphics/Pictures/lsudopeningevent3a::0');
    expect(kZh0).toBe('zh-CN::Graphics/Pictures/lsudopeningevent3a::0');
    expect(kZh90).toBe('zh-CN::Graphics/Pictures/lsudopeningevent3a::90');
    expect(kJa0).not.toBe(kZh0);
    expect(kZh0).not.toBe(kZh90);
  });
});

describe('RGSS2 VX Tilemap autotile math & priority', () => {
  it('has exact 48 floor, 16 wall, and 4 waterfall autotile table sizes', () => {
    expect(FLOOR_AUTOTILE_TABLE).toHaveLength(48);
    expect(WALL_AUTOTILE_TABLE).toHaveLength(16);
    expect(WATERFALL_AUTOTILE_TABLE).toHaveLength(4);
  });

  it('cycles TileA1 ocean animation frames [0, 1, 2, 1] and scrolls waterfalls vertically', () => {
    const f0 = decodeAutotile(TILE_ID_A1, 0)!;
    const f1 = decodeAutotile(TILE_ID_A1, 1)!;
    const f2 = decodeAutotile(TILE_ID_A1, 2)!;
    const f3 = decodeAutotile(TILE_ID_A1, 3)!;
    expect(f0.sheetIndex).toBe(0);
    expect(f1.quarters[0][0] - f0.quarters[0][0]).toBe(64);
    expect(f2.quarters[0][0] - f0.quarters[0][0]).toBe(128);
    expect(f3.quarters[0][0]).toBe(f1.quarters[0][0]);

    // Kind 5 is waterfall 1 in TileA1
    const wf0 = decodeAutotile(TILE_ID_A1 + 5 * 48, 0)!;
    const wf1 = decodeAutotile(TILE_ID_A1 + 5 * 48, 1)!;
    expect(wf0.isWaterfall).toBe(true);
    expect(wf1.quarters[0][1] - wf0.quarters[0][1]).toBe(32);
  });

  it('decodes TileA2 ground, TileA3 walls, TileA4 alternating top/side, and TileA5/B..E', () => {
    const a2 = decodeAutotile(TILE_ID_A2 + 48 * 2 + 16)!;
    expect(a2.sheetIndex).toBe(1);
    expect(a2.isWall).toBe(false);
    expect(a2.shape).toBe(16);

    const a3 = decodeAutotile(TILE_ID_A3 + 15)!;
    expect(a3.sheetIndex).toBe(2);
    expect(a3.isWall).toBe(true);

    // TileA4 row 0 (kind offset 0) is wall top (floor table); row 1 (kind offset 8) is wall side (wall table)
    const a4Top = decodeAutotile(TILE_ID_A4)!;
    const a4Side = decodeAutotile(TILE_ID_A4 + 8 * 48)!;
    expect(a4Top.sheetIndex).toBe(3);
    expect(a4Top.isWall).toBe(false);
    expect(a4Side.sheetIndex).toBe(3);
    expect(a4Side.isWall).toBe(true);

    const a5 = decodeNormalTile(TILE_ID_A5 + 9)!;
    expect(a5).toEqual({ sheetIndex: 4, sx: 32, sy: 32 });

    const tileE = decodeNormalTile(768 + 1)!;
    expect(tileE).toEqual({ sheetIndex: 8, sx: 32, sy: 0 });
  });

  it('detects star upper-layer tiles from passages table bit 0x10', () => {
    const passages = new Table(8192);
    passages.set(100, 0x10);
    passages.set(101, 0x01);
    expect(isUpperLayerTile(100, passages)).toBe(true);
    expect(isUpperLayerTile(101, passages)).toBe(false);
  });
});

describe('LSUD 042_Window_Base HP/MP gauge colors & Window_Message control codes', () => {
  it('uses author-customized HP gauge colors 10/10 and MP gauge colors 23/23', () => {
    expect(LSUD_HP_GAUGE_COLOR1_INDEX).toBe(10);
    expect(LSUD_HP_GAUGE_COLOR2_INDEX).toBe(10);
    expect(LSUD_MP_GAUGE_COLOR1_INDEX).toBe(23);
    expect(LSUD_MP_GAUGE_COLOR2_INDEX).toBe(23);

    // Construct a synthetic 128x128 Window.png with distinct sentinel RGB per swatch
    const skin = new Bitmap(128, 128);
    for (let n = 0; n < 32; n++) {
      const sx = 64 + (n % 8) * 8;
      const sy = 96 + Math.floor(n / 8) * 8;
      skin.fillRect(sx, sy, 8, 8, new Color(n * 7 + 10, 255 - n * 5, n * 3 + 40, 255));
    }

    const win = new WindowBase(0, 0, 200, 100, {
      getWindowSkin: () => skin,
      getIconSet: () => null,
      getFace: () => null,
      getCharacter: () => null,
      getSystem: () => null,
    });

    const c10 = win.textColor(10);
    const c20 = win.textColor(20);
    const c23 = win.textColor(23);
    const c22 = win.textColor(22);

    expect(win.hpGaugeColor1().red).toBe(c10.red);
    expect(win.hpGaugeColor2().red).toBe(c10.red);
    expect(win.hpGaugeColor1().red).not.toBe(c20.red);

    expect(win.mpGaugeColor1().red).toBe(c23.red);
    expect(win.mpGaugeColor2().red).toBe(c23.red);
    expect(win.mpGaugeColor1().red).not.toBe(c22.red);
  });

  it('converts RGSS2 Window_Message control codes and wraps overflowing CJK lines safely', () => {
    const converted = convertMessageControlCodes(
      '\\C[10]\\N[1]\\C[0] has \\V[5] G \\G\\.\\|\\!\\>fast\\<\\^',
      (id) => (id === 5 ? 999 : 0),
      (id) => (id === 1 ? '泉こなた' : ''),
    );
    expect(converted).toBe('\x01[10]泉こなた\x01[0] has 999 G \x02\x03\x04\x05\x06fast\x07\x08');

    const wrapped = wrapLocalizedMessageLine('这是一段超出消息窗口宽度的中文台词测试', 100, (s) => s.length * 18);
    expect(wrapped.length).toBeGreaterThan(1);
    expect(wrapped.join('')).toBe('这是一段超出消息窗口宽度的中文台词测试');
  });
});

describe('[090] VX_SP1 animation fix, [092] KGC_ContinueBGM & SaveStore', () => {
  it('applies VX_SP1 mirror Y fix (oy + cellY) and monotonic Z priority (baseZ + 300 + i)', () => {
    const t0 = computeAnimationCellTransform(0, 5, 20, -30, 100, 45, 0, 255, 0, 272, 208, 50, 255, true);
    const t3 = computeAnimationCellTransform(3, 105, 20, -30, 100, 45, 1, 255, 1, 272, 208, 50, 255, true);

    // Mirrored X flips, but mirrored Y stays originY + cellY per 090_VX_SP1.rb!
    expect(t0.x).toBe(252);
    expect(t0.y).toBe(178);
    expect(t0.z).toBe(350);
    expect(t3.z).toBe(353);
    expect(t3.useSheet2).toBe(true);
    expect(t0.mirror).toBe(true);
    expect(t3.mirror).toBe(false);
  });

  it('matches RPG::AudioFile equality per 092_ＢＧＭ継続.rb', () => {
    expect(
      audioFilesEqual(
        { name: '勇壮なる戦い2', volume: 80, pitch: 100 },
        { name: '勇壮なる戦い2', volume: 80, pitch: 100 },
      ),
    ).toBe(true);
    expect(
      audioFilesEqual(
        { name: '勇壮なる戦い2', volume: 80, pitch: 100 },
        { name: '勇壮なる戦い2', volume: 80, pitch: 110 },
      ),
    ).toBe(false);
  });

  it('persists, lists, exports, and imports authentic 4-slot SaveStore (slots 1..4) cleanly', async () => {
    const store = new SaveStore('test-lsud-saves');
    await store.saveSlot(4, {
      header: {
        slot: 4,
        savedAt: '2026-12-29T00:00:00Z',
        playtimeSec: 3661,
        mapId: 19,
        mapName: 'オープニング',
        gold: 500,
        party: [
          {
            actorId: 1,
            name: 'こなた',
            level: 5,
            characterName: 'Actor1',
            characterIndex: 0,
          },
        ],
        version: 1,
      },
      payload: { switches: [true, false], mapId: 19 },
    });

    await expect(store.saveSlot(5, {
      header: {
        slot: 5,
        savedAt: '2026-12-29T00:00:00Z',
        playtimeSec: 1,
        mapId: 1,
        mapName: '',
        gold: 0,
        party: [],
        version: 1,
      },
      payload: {},
    })).rejects.toThrow(RangeError);

    expect(await store.hasAnySave()).toBe(true);
    const exported = await store.exportSlotJson(4);
    expect(exported).toBeTruthy();

    await store.importSlotJson(2, exported!);
    const loaded = await store.loadSlot<{ mapId: number }>(2);
    expect(loaded?.header.slot).toBe(2);
    expect(loaded?.payload.mapId).toBe(19);
  });
});

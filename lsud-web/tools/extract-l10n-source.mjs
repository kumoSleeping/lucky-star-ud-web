/**
 * Deterministic Japanese Source Corpus Extractor for Lucky☆Star Universe Destiny.
 *
 * Reproduces `l10n/source/{db.json, common_events.json, troops.json, scripts_strings.json, maps/MapXXX.json}`
 * from an unpacked `game/` directory using exact deterministic IDs matching `ANNOTATION_SYSTEM.md`:
 *   - `Map<NNN>:E<EEE>:P<p>:C<CCCC>` (`dialogue` 101+401, `choices` 102, `scroll_text` 105+405)
 *   - `CE<NNN>:C<CCCC>`
 *   - `TR<NNN>:P<p>:C<CCCC>`
 *
 * Usage:
 *   node tools/extract-l10n-source.mjs --game-dir ../game --out ../l10n/source
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export function readMarshal(buf, { rawStrings = false } = {}) {
  let pos = 2;
  const symbols = [];
  const objects = [];

  function readFixnum() {
    const c = buf.readInt8(pos++);
    if (c === 0) return 0;
    if (c > 0) {
      if (c > 4 && c < 128) return c - 5;
      let v = 0;
      for (let i = 0; i < c; i++) v |= buf[pos++] << (8 * i);
      return v >>> 0;
    } else {
      if (c > -129 && c < -4) return c + 5;
      const n = -c;
      let v = -1;
      for (let i = 0; i < n; i++) {
        v &= ~(0xff << (8 * i));
        v |= buf[pos++] << (8 * i);
      }
      return v;
    }
  }

  function readObj() {
    const tag = String.fromCharCode(buf[pos++]);
    if (tag === '0') return null;
    if (tag === 'T') return true;
    if (tag === 'F') return false;
    if (tag === 'i') return readFixnum();
    if (tag === ':') {
      const len = readFixnum();
      const s = buf.subarray(pos, pos + len).toString('utf8');
      pos += len;
      symbols.push(s);
      return s;
    }
    if (tag === ';') return symbols[readFixnum()];
    if (tag === '@') return objects[readFixnum()];
    if (tag === '"') {
      const idx = objects.length;
      objects.push(null);
      const len = readFixnum();
      const slice = buf.subarray(pos, pos + len);
      pos += len;
      const val = rawStrings ? Buffer.from(slice) : slice.toString('utf8');
      objects[idx] = val;
      return val;
    }
    if (tag === 'I') {
      const inner = readObj();
      const ivCount = readFixnum();
      for (let i = 0; i < ivCount; i++) {
        readObj();
        readObj();
      }
      return inner;
    }
    if (tag === '[') {
      const idx = objects.length;
      const arr = [];
      objects.push(arr);
      const len = readFixnum();
      for (let i = 0; i < len; i++) arr.push(readObj());
      return arr;
    }
    if (tag === '{' || tag === '}') {
      const idx = objects.length;
      const obj = {};
      objects.push(obj);
      const len = readFixnum();
      for (let i = 0; i < len; i++) {
        const k = readObj();
        const v = readObj();
        obj[k] = v;
      }
      if (tag === '}') readObj();
      return obj;
    }
    if (tag === 'o') {
      const idx = objects.length;
      const obj = {};
      objects.push(obj);
      Object.defineProperty(obj, '__class', {
        value: readObj(),
        enumerable: false,
        configurable: true,
      });
      const len = readFixnum();
      for (let i = 0; i < len; i++) {
        const k = String(readObj()).replace(/^@/, '');
        obj[k] = readObj();
      }
      return obj;
    }
    if (tag === 'u') {
      const idx = objects.length;
      objects.push(null);
      const cls = readObj();
      const len = readFixnum();
      const raw = buf.subarray(pos, pos + len);
      pos += len;
      const val = { __userClass: cls, length: len, raw: Buffer.from(raw) };
      objects[idx] = val;
      return val;
    }
    throw new Error(`Unsupported Marshal tag '${tag}' at offset ${pos - 1}`);
  }

  return readObj();
}

export function extractCommandEntries(list, prefix) {
  const entries = [];
  for (let i = 0; i < list.length; i++) {
    const cmd = list[i];
    if (!cmd) continue;
    if (cmd.code === 101) {
      const cmdIdx = i;
      const [face = '', faceIndex = 0, bg = 0, pos = 2] = cmd.parameters ?? [];
      const lines = [];
      while (i + 1 < list.length && list[i + 1]?.code === 401) {
        i++;
        lines.push(String(list[i].parameters?.[0] ?? ''));
      }
      if (lines.length > 0) {
        entries.push({
          id: `${prefix}:C${String(cmdIdx).padStart(4, '0')}`,
          type: 'dialogue',
          cmd_idx: cmdIdx,
          face,
          face_index: faceIndex,
          bg,
          pos,
          lines,
        });
      }
    } else if (cmd.code === 102) {
      const [choices = [], cancelType = 0] = cmd.parameters ?? [];
      entries.push({
        id: `${prefix}:C${String(i).padStart(4, '0')}`,
        type: 'choices',
        cmd_idx: i,
        choices: choices.map(String),
        cancel_type: cancelType,
      });
    } else if (cmd.code === 105) {
      const cmdIdx = i;
      const lines = [];
      while (i + 1 < list.length && list[i + 1]?.code === 405) {
        i++;
        lines.push(String(list[i].parameters?.[0] ?? ''));
      }
      if (lines.length > 0) {
        entries.push({
          id: `${prefix}:C${String(cmdIdx).padStart(4, '0')}`,
          type: 'scroll_text',
          cmd_idx: cmdIdx,
          lines,
        });
      }
    }
  }
  return entries;
}

export function extractAllSource(gameDir, outDir) {
  const dataDir = path.join(gameDir, 'Data');
  fs.mkdirSync(path.join(outDir, 'maps'), { recursive: true });

  const load = (name, opts) => readMarshal(fs.readFileSync(path.join(dataDir, name)), opts);

  const mapInfosRaw = load('MapInfos.rvdata');
  const mapInfos = {};
  for (const k of Object.keys(mapInfosRaw).sort((a, b) => Number(a) - Number(b))) {
    const m = mapInfosRaw[k];
    mapInfos[k] = { id: Number(k), name: m.name, parent_id: m.parent_id, order: m.order };
  }

  const pickRows = (arr, fields) =>
    arr
      .filter(Boolean)
      .map((row) => {
        const out = { id: row.id };
        for (const f of fields) out[f] = row[f] ?? '';
        return out;
      });

  const sys = load('System.rvdata');
  const dbOut = {
    map_infos: mapInfos,
    actors: pickRows(load('Actors.rvdata'), ['name']),
    classes: pickRows(load('Classes.rvdata'), ['name', 'skill_name']),
    skills: pickRows(load('Skills.rvdata'), ['name', 'description', 'message1', 'message2']),
    items: pickRows(load('Items.rvdata'), ['name', 'description']),
    weapons: pickRows(load('Weapons.rvdata'), ['name', 'description']),
    armors: pickRows(load('Armors.rvdata'), ['name', 'description']),
    enemies: pickRows(load('Enemies.rvdata'), ['name']),
    states: pickRows(load('States.rvdata'), ['name', 'message1', 'message2', 'message3', 'message4']),
    system: {
      game_title: sys.game_title,
      elements: sys.elements,
      terms: sys.terms,
    },
  };
  fs.writeFileSync(path.join(outDir, 'db.json'), JSON.stringify(dbOut, null, 2));

  const ceRaw = load('CommonEvents.rvdata');
  const ceOut = [];
  for (const ce of ceRaw) {
    if (!ce) continue;
    const entries = extractCommandEntries(ce.list ?? [], `CE${String(ce.id).padStart(3, '0')}`);
    if (entries.length > 0) ceOut.push({ id: ce.id, name: ce.name, entries });
  }
  fs.writeFileSync(path.join(outDir, 'common_events.json'), JSON.stringify(ceOut, null, 2));

  const trRaw = load('Troops.rvdata');
  const trOut = [];
  for (const tr of trRaw) {
    if (!tr) continue;
    const pages = [];
    (tr.pages ?? []).forEach((pg, pIdx) => {
      const entries = extractCommandEntries(
        pg.list ?? [],
        `TR${String(tr.id).padStart(3, '0')}:P${pIdx}`,
      );
      if (entries.length > 0) pages.push({ page: pIdx, entries });
    });
    if (pages.length > 0) trOut.push({ id: tr.id, name: tr.name, pages });
  }
  fs.writeFileSync(path.join(outDir, 'troops.json'), JSON.stringify(trOut, null, 2));

  let dialogueMaps = 0;
  for (let mapId = 1; mapId <= 999; mapId++) {
    const pad = String(mapId).padStart(3, '0');
    const f = path.join(dataDir, `Map${pad}.rvdata`);
    if (!fs.existsSync(f)) continue;
    const map = readMarshal(fs.readFileSync(f));
    const events = [];
    const evIds = Object.keys(map.events ?? {}).map(Number).sort((a, b) => a - b);
    for (const eid of evIds) {
      const ev = map.events[eid];
      const pages = [];
      (ev.pages ?? []).forEach((pg, pIdx) => {
        const entries = extractCommandEntries(
          pg.list ?? [],
          `Map${pad}:E${String(eid).padStart(3, '0')}:P${pIdx}`,
        );
        if (entries.length > 0) pages.push({ page: pIdx, entries });
      });
      if (pages.length > 0) {
        events.push({ id: eid, name: ev.name, x: ev.x, y: ev.y, pages });
      }
    }
    if (events.length > 0) {
      dialogueMaps++;
      fs.writeFileSync(
        path.join(outDir, 'maps', `Map${pad}.json`),
        JSON.stringify(
          { map_id: mapId, map_name: mapInfos[String(mapId)]?.name ?? '', events },
          null,
          2,
        ),
      );
    }
  }

  const scriptsRaw = load('Scripts.rvdata', { rawStrings: true });
  const jpRe = /["'][^"']*[\u3040-\u30ff\u4e00-\u9fff]+[^"']*["']/g;
  const scriptOut = [];
  scriptsRaw.forEach((row, idx) => {
    const title = Buffer.isBuffer(row[1]) ? row[1].toString('utf8') : String(row[1]);
    const src = zlib.inflateSync(row[2]).toString('utf8');
    const hits = [];
    src.split(/\r?\n/).forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('#')) return;
      const matches = trimmed.match(jpRe);
      if (matches) {
        for (const lit of matches) {
          hits.push({ line: i + 1, literal: lit, context: trimmed });
        }
      }
    });
    if (hits.length > 0) {
      scriptOut.push({ script_idx: idx, script_name: title, hits });
    }
  });
  fs.writeFileSync(path.join(outDir, 'scripts_strings.json'), JSON.stringify(scriptOut, null, 2));

  return { dialogueMaps, commonEvents: ceOut.length, troops: trOut.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let gameDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../game');
  let outDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../l10n/source-extracted');
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--game-dir') gameDir = path.resolve(args[++i]);
    else if (args[i] === '--out') outDir = path.resolve(args[++i]);
  }
  const summary = extractAllSource(gameDir, outDir);
  console.log(`[extract-l10n] Extracted:`, summary, `-> ${outDir}`);
}

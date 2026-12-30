import type { Ruby18PRNGState } from '../math/ruby18';
import type { RPGAudioFile } from '../rvdata/types';
import type { ActorSnapshot } from './GameActor';
import type { InterpreterSnapshot } from './GameInterpreter';
import type { EventRuntimeSnapshot } from './GameMap';
import type { GameRuntime } from './GameRuntime';
import type { ScreenSnapshot } from './GameScreen';
import type { PartySnapshot } from './GameUnits';

export interface SaveDataHeader {
  version: number;
  savedAt: string;
  playtimeSec: number;
  mapId: number;
  mapName: string;
  characters: { name: string; index: number }[];
  gold: number;
}

export interface SaveDataSnapshot {
  header: SaveDataHeader;
  frameCount: number;
  rngSeed: number;
  rngState?: Ruby18PRNGState;
  playingBgm?: RPGAudioFile | null;
  playingBgs?: RPGAudioFile | null;
  system: {
    timer: number;
    timerWorking: boolean;
    saveDisabled: boolean;
    menuDisabled: boolean;
    encounterDisabled: boolean;
    saveCount: number;
    versionId: number;
    battleBgm: RPGAudioFile | null;
    battleEndMe: RPGAudioFile | null;
    battleWait: number | null;
  };
  switches: Record<number, boolean>;
  variables: Record<number, number>;
  selfSwitches: Record<string, boolean>;
  actors: Record<number, ActorSnapshot>;
  party: PartySnapshot;
  map: {
    mapId: number;
    displayX: number;
    displayY: number;
    parallaxX?: number;
    parallaxY?: number;
    screen: ScreenSnapshot;
    vehicles: {
      mapId: number;
      x: number;
      y: number;
      direction: number;
      driving: boolean;
      altitude?: number;
    }[];
    events?: EventRuntimeSnapshot[];
    interpreter?: InterpreterSnapshot;
  };
  player: {
    x: number;
    y: number;
    direction: number;
    transparent: boolean;
    vehicleType: number;
    encounterCount: number;
    moveSpeed?: number;
    moveFrequency?: number;
    through?: boolean;
    walkingBgm?: RPGAudioFile | null;
  };
}

export function extractSaveData(rt: GameRuntime): SaveDataSnapshot {
  const mapInfo = rt.db.mapInfos[rt.map.mapId];
  const partyMembers = rt.party.members();

  return {
    header: {
      version: 2,
      savedAt: new Date().toISOString(),
      playtimeSec: Math.floor(rt.frameCount / rt.frameRate),
      mapId: rt.map.mapId,
      mapName: mapInfo?.name ?? '',
      characters: partyMembers.map((a) => ({
        name: a.characterName,
        index: a.characterIndex,
      })),
      gold: rt.party.gold,
    },
    frameCount: rt.frameCount,
    rngSeed: rt.rng.getSeed(),
    rngState: rt.rng.exportState(),
    playingBgm: rt.audio?.lastBgm?.() ?? null,
    playingBgs: rt.audio?.lastBgs?.() ?? null,
    system: {
      timer: rt.system.timer,
      timerWorking: rt.system.timerWorking,
      saveDisabled: rt.system.saveDisabled,
      menuDisabled: rt.system.menuDisabled,
      encounterDisabled: rt.system.encounterDisabled,
      saveCount: rt.system.saveCount,
      versionId: rt.system.versionId,
      battleBgm: rt.system.getRawBattleBgm(),
      battleEndMe: rt.system.getRawBattleEndMe(),
      battleWait: rt.system.getRawBattleWait(),
    },
    switches: rt.switches.toJSON(),
    variables: rt.variables.toJSON(),
    selfSwitches: rt.selfSwitches.toJSON(),
    actors: rt.actors.toJSON(),
    party: rt.party.toJSON(),
    map: {
      mapId: rt.map.mapId,
      displayX: rt.map.displayX,
      displayY: rt.map.displayY,
      parallaxX: rt.map.parallaxX,
      parallaxY: rt.map.parallaxY,
      screen: rt.map.screen.toJSON(),
      vehicles: rt.map.vehicles.map((v) => ({
        mapId: v.mapId,
        x: v.x,
        y: v.y,
        direction: v.direction,
        driving: v.driving,
        altitude: v.altitude,
      })),
      events: Object.values(rt.map.events).map((ev) => ev.toRuntimeJSON()),
      interpreter: rt.map.interpreter.toJSON(),
    },
    player: {
      x: rt.player.x,
      y: rt.player.y,
      direction: rt.player.direction,
      transparent: rt.player.transparent,
      vehicleType: rt.player.vehicleType,
      encounterCount: rt.player.encounterCount,
      moveSpeed: rt.player.moveSpeed,
      moveFrequency: rt.player.moveFrequency,
      through: rt.player.through,
      walkingBgm: rt.player.walkingBgm,
    },
  };
}

let loadReseedCounter = 0;

export async function restoreSaveData(
  rt: GameRuntime,
  data: SaveDataSnapshot,
): Promise<void> {
  rt.frameCount = data.frameCount;

  rt.system.timer = data.system.timer;
  rt.system.timerWorking = data.system.timerWorking;
  rt.system.saveDisabled = data.system.saveDisabled;
  rt.system.menuDisabled = data.system.menuDisabled;
  rt.system.encounterDisabled = data.system.encounterDisabled;
  rt.system.saveCount = data.system.saveCount;
  rt.system.versionId = data.system.versionId;
  rt.system.battleBgm = data.system.battleBgm;
  rt.system.battleEndMe = data.system.battleEndMe;
  rt.system.setRawBattleWait(data.system.battleWait);

  rt.switches.loadJSON(data.switches);
  rt.variables.loadJSON(data.variables);
  rt.selfSwitches.loadJSON(data.selfSwitches);
  rt.actors.loadJSON(data.actors);
  rt.party.loadJSON(data.party);

  if (data.map.mapId > 0) {
    await rt.map.setupAsync(data.map.mapId);
  }

  // Restore player position first, then restore saved camera/parallax so moveto() doesn't clobber displayX/Y
  rt.player.vehicleType = data.player.vehicleType;
  rt.player.walkingBgm = data.player.walkingBgm ?? null;
  rt.player.moveto(data.player.x, data.player.y);
  rt.player.setDirection(data.player.direction);
  rt.player.transparent = data.player.transparent;
  rt.player.encounterCount = data.player.encounterCount;
  if (typeof data.player.moveSpeed === 'number') rt.player.moveSpeed = data.player.moveSpeed;
  if (typeof data.player.moveFrequency === 'number') rt.player.moveFrequency = data.player.moveFrequency;
  if (typeof data.player.through === 'boolean') rt.player.through = data.player.through;
  rt.player.refresh();

  rt.map.displayX = data.map.displayX;
  rt.map.displayY = data.map.displayY;
  if (typeof data.map.parallaxX === 'number') rt.map.parallaxX = data.map.parallaxX;
  if (typeof data.map.parallaxY === 'number') rt.map.parallaxY = data.map.parallaxY;
  rt.map.screen.loadJSON(data.map.screen);

  for (let i = 0; i < rt.map.vehicles.length; i++) {
    const vs = data.map.vehicles[i];
    const v = rt.map.vehicles[i];
    if (vs && v) {
      v.mapId = vs.mapId;
      v.x = vs.x;
      v.y = vs.y;
      v.direction = vs.direction;
      v.driving = vs.driving;
      if (typeof vs.altitude === 'number') v.altitude = vs.altitude;
      v.refresh();
    }
  }

  // Restore per-event runtime state when on the saved map
  if (Array.isArray(data.map.events)) {
    for (const es of data.map.events) {
      const ev = rt.map.events[es.id];
      if (ev) ev.loadRuntimeJSON(es);
    }
  }

  // Restore active map interpreter so mid-event saves (command_352) resume cleanly!
  if (data.map.interpreter && data.map.interpreter.mapId === data.map.mapId) {
    rt.map.interpreter.loadJSON(data.map.interpreter);
  } else {
    rt.map.interpreter.clear();
  }

  // Original VX Save*.rvdata does not persist PRNG state; re-seed on every load so reloading the same slot yields fresh random outcomes.
  const freshSeed =
    ((Date.now() ^
      Math.floor(Math.random() * 0x100000000) ^
      ((++loadReseedCounter * 2246822519) >>> 0)) >>>
      0) ||
    1;
  rt.rng.srand(freshSeed);

  // Replay saved BGM/BGS (`081_Scene_File.rb:194-195`), or silence if nothing was playing at save time.
  if (data.playingBgm && data.playingBgm.name) {
    rt.audio?.playBgm?.(data.playingBgm);
  } else {
    rt.audio?.stopBgm?.();
  }
  if (data.playingBgs && data.playingBgs.name) {
    rt.audio?.playBgs?.(data.playingBgs);
  } else {
    rt.audio?.stopBgs?.();
  }
}

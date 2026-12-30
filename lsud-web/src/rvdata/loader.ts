import { unzlibSync } from 'fflate';
import { marshalLoad } from './marshal';
import type {
  GameDatabase,
  RPGActor,
  RPGAnimation,
  RPGArea,
  RPGArmor,
  RPGClass,
  RPGCommonEvent,
  RPGEnemy,
  RPGItem,
  RPGMap,
  RPGMapInfo,
  RPGSkill,
  RPGState,
  RPGSystem,
  RPGTroop,
  RPGWeapon,
  ScriptEntry,
} from './types';

const utf8Decoder = new TextDecoder('utf-8');

export interface LoadGameDatabaseOptions {
  includeScripts?: boolean;
}

export function parseScriptsRvdata(bytes: Uint8Array): ScriptEntry[] {
  const rows = marshalLoad(bytes, { rawStrings: true });
  if (!Array.isArray(rows)) {
    throw new Error('Scripts.rvdata did not decode to an Array');
  }
  return rows.map((row, index) => {
    if (!Array.isArray(row) || row.length < 3) {
      throw new Error(`Invalid Scripts.rvdata entry at index ${index}`);
    }
    const id = Number(row[0]);
    const rawTitle = row[1];
    const rawCompressed = row[2];
    const title =
      rawTitle instanceof Uint8Array
        ? utf8Decoder.decode(rawTitle)
        : String(rawTitle ?? '');
    let source = '';
    if (rawCompressed instanceof Uint8Array && rawCompressed.byteLength > 0) {
      const decompressed = unzlibSync(rawCompressed);
      source = utf8Decoder.decode(decompressed);
    }
    return { index, id, title, source };
  });
}

export function parseMapRvdata(bytes: Uint8Array): RPGMap {
  return marshalLoad(bytes) as RPGMap;
}

export async function loadGameDatabase(
  readBinary: (dataFileName: string) => Promise<Uint8Array>,
  options?: LoadGameDatabaseOptions,
): Promise<GameDatabase> {
  const [
    actorsBytes,
    classesBytes,
    skillsBytes,
    itemsBytes,
    weaponsBytes,
    armorsBytes,
    enemiesBytes,
    troopsBytes,
    statesBytes,
    animationsBytes,
    commonEventsBytes,
    systemBytes,
    areasBytes,
    mapInfosBytes,
    scriptsBytes,
  ] = await Promise.all([
    readBinary('Actors.rvdata'),
    readBinary('Classes.rvdata'),
    readBinary('Skills.rvdata'),
    readBinary('Items.rvdata'),
    readBinary('Weapons.rvdata'),
    readBinary('Armors.rvdata'),
    readBinary('Enemies.rvdata'),
    readBinary('Troops.rvdata'),
    readBinary('States.rvdata'),
    readBinary('Animations.rvdata'),
    readBinary('CommonEvents.rvdata'),
    readBinary('System.rvdata'),
    readBinary('Areas.rvdata'),
    readBinary('MapInfos.rvdata'),
    options?.includeScripts ? readBinary('Scripts.rvdata') : Promise.resolve(undefined),
  ]);

  const db: GameDatabase = {
    actors: marshalLoad(actorsBytes) as (RPGActor | null)[],
    classes: marshalLoad(classesBytes) as (RPGClass | null)[],
    skills: marshalLoad(skillsBytes) as (RPGSkill | null)[],
    items: marshalLoad(itemsBytes) as (RPGItem | null)[],
    weapons: marshalLoad(weaponsBytes) as (RPGWeapon | null)[],
    armors: marshalLoad(armorsBytes) as (RPGArmor | null)[],
    enemies: marshalLoad(enemiesBytes) as (RPGEnemy | null)[],
    troops: marshalLoad(troopsBytes) as (RPGTroop | null)[],
    states: marshalLoad(statesBytes) as (RPGState | null)[],
    animations: marshalLoad(animationsBytes) as (RPGAnimation | null)[],
    commonEvents: marshalLoad(commonEventsBytes) as (RPGCommonEvent | null)[],
    system: marshalLoad(systemBytes) as RPGSystem,
    areas: marshalLoad(areasBytes) as Record<number, RPGArea>,
    mapInfos: marshalLoad(mapInfosBytes) as Record<number, RPGMapInfo>,
    loadMap: async (mapId: number) =>
      parseMapRvdata(await readBinary(`Map${String(mapId).padStart(3, '0')}.rvdata`)),
  };

  if (scriptsBytes !== undefined) {
    db.scripts = parseScriptsRvdata(scriptsBytes);
  }

  return db;
}

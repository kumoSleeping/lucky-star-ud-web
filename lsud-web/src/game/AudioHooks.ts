import type { RPGAudioFile } from '../rvdata/types';

/**
 * [092] KGC_ContinueBGM (`RPG::AudioFile#equal?` / `==`)
 */
export function audioFileEquals(
  a: RPGAudioFile | null | undefined,
  b: RPGAudioFile | null | undefined,
): boolean {
  if (!a || !b) return a === b;
  return a.name === b.name && a.volume === b.volume && a.pitch === b.pitch;
}

export interface AudioCallbacks {
  playBgm?(bgm: RPGAudioFile): void;
  fadeBgm?(ms: number): void;
  stopBgm?(): void;
  lastBgm?(): RPGAudioFile | null;

  playBgs?(bgs: RPGAudioFile): void;
  fadeBgs?(ms: number): void;
  stopBgs?(): void;
  lastBgs?(): RPGAudioFile | null;

  playMe?(me: RPGAudioFile): void;
  playSe?(se: RPGAudioFile): void;
  stopSe?(): void;

  /** Plays `$data_system.sounds[index]` (`003_Sound.rb`). */
  playSystemSound?(index: number): void;
}

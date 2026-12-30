export { AudioEngine, SoundPlayer, audioFilesEqual } from '../audio/audioEngine';
import type { SoundPlayer } from '../audio/audioEngine';
import type { RPGAudioFile } from '../rvdata/types';
import type { BattleStepSfxKind } from './runtimeBridge';

export interface AudioCallbacksLike {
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
  playSystemSound?(index: number): void;
}

/**
 * Plays a battle step SFX matching `003_Sound.rb` (`$data_system.sounds[0..19]`).
 */
export function playBattleStepSfx(sound: SoundPlayer, kind: BattleStepSfxKind): void {
  switch (kind) {
    case 'attack':
      sound.playEnemyAttack();
      break;
    case 'enemy_damage':
      sound.playEnemyDamage();
      break;
    case 'actor_damage':
      sound.playActorDamage();
      break;
    case 'enemy_collapse':
      sound.playEnemyCollapse();
      break;
    case 'actor_collapse':
      sound.playActorCollapse();
      break;
    case 'miss':
      sound.playMiss();
      break;
    case 'evasion':
      sound.playEvasion();
      break;
    case 'recovery':
      sound.playRecovery();
      break;
    case 'skill':
      sound.playUseSkill();
      break;
    case 'item':
      sound.playUseItem();
      break;
  }
}

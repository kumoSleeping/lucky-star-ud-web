import type { RPGAudioFile } from '../rvdata/types';
import { clamp } from '../math/ruby18';
import type { AssetVFS } from '../vfs/assetVfs';
import { MidiWebAudioPlayer, parseStandardMidi, type ParsedMidiSequence } from './midiSynth';

const STREAMING_THRESHOLD_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * `[092] KGC_ContinueBGM` exact equality check (`092_ＢＧＭ継続.rb:23-35`).
 * When two `RPG::AudioFile` objects match on `name`, `volume`, and `pitch`,
 * BGM transitions between map and battle continue seamlessly without restarting!
 */
export function audioFilesEqual(
  a: RPGAudioFile | null | undefined,
  b: RPGAudioFile | null | undefined,
): boolean {
  if (!a || !b) return false;
  return a.name === b.name && a.volume === b.volume && a.pitch === b.pitch;
}

export function normalizeAudioFile(file?: Partial<RPGAudioFile> | null): RPGAudioFile {
  return {
    name: file?.name ?? '',
    volume: file?.volume ?? 100,
    pitch: file?.pitch ?? 100,
  };
}

function setPreservesPitch(el: HTMLAudioElement, preserves: boolean): void {
  const anyEl = el as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ('preservesPitch' in anyEl) anyEl.preservesPitch = preserves;
  if ('mozPreservesPitch' in anyEl) anyEl.mozPreservesPitch = preserves;
  if ('webkitPreservesPitch' in anyEl) anyEl.webkitPreservesPitch = preserves;
}

/**
 * Hybrid WebAudio + Streaming `<audio>` engine for RGSS2 (BGM, BGS, ME, SE):
 * - Streams large BGM/BGS tracks (e.g. 16.9 MB `勇壮なる戦い2.WAV`) via `<audio>`
 *   so decoding never blocks the main thread.
 * - Supports RGSS2 `volume` (0..100) and `pitch` (50..150 -> `playbackRate = pitch / 100`).
 * - Implements `[092] KGC_ContinueBGM` seamless BGM continuation on identical tracks.
 * - Pauses BGM while an ME plays and resumes BGM cleanly once ME finishes.
 * - Handles browser autoplay unlock on first pointer/keyboard gesture.
 * - Silently completes missing VX RTP tracks with accurate callback timing.
 */
export class AudioEngine {
  private readonly vfs: AssetVFS;
  private ctx: AudioContext | null = null;
  private masterVolume = 1.0;
  private muted = false;
  private unlocked = false;

  private currentBgm: RPGAudioFile | null = null;
  private bgmElement: HTMLAudioElement | null = null;
  private bgmMidiPlayer: MidiWebAudioPlayer | null = null;
  private bgmFadeTimer: ReturnType<typeof setInterval> | null = null;
  private bgmPausedForMe = false;
  private bgmPlayGen = 0;

  private currentBgs: RPGAudioFile | null = null;
  private bgsElement: HTMLAudioElement | null = null;
  private bgsFadeTimer: ReturnType<typeof setInterval> | null = null;
  private bgsPlayGen = 0;

  private meElement: HTMLAudioElement | null = null;
  private meMidiPlayer: MidiWebAudioPlayer | null = null;
  private meSilentTimer: ReturnType<typeof setTimeout> | null = null;
  private mePlayGen = 0;
  private midiSeqCache = new Map<string, ParsedMidiSequence>();

  private seBufferCache = new Map<string, AudioBuffer | null>();
  private activeSeNodes = new Set<AudioBufferSourceNode>();
  private activeSeElements = new Set<HTMLAudioElement>();
  private unlockCleanup: (() => void) | null = null;

  constructor(vfs: AssetVFS) {
    this.vfs = vfs;
    this.installAutoplayUnlock();
  }

  private installAutoplayUnlock(): void {
    if (typeof window === 'undefined') {
      this.unlocked = true;
      return;
    }
    const unlock = (): void => {
      this.unlocked = true;
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      if (this.bgmElement && this.bgmElement.paused && !this.bgmPausedForMe && this.currentBgm?.name) {
        void this.bgmElement.play().catch(() => undefined);
      }
      if (this.bgsElement && this.bgsElement.paused && this.currentBgs?.name) {
        void this.bgsElement.play().catch(() => undefined);
      }
      this.removeAutoplayListeners();
    };

    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    for (const ev of events) {
      window.addEventListener(ev, unlock, { passive: true });
    }
    this.unlockCleanup = () => {
      for (const ev of events) {
        window.removeEventListener(ev, unlock);
      }
    };
  }

  private removeAutoplayListeners(): void {
    this.unlockCleanup?.();
    this.unlockCleanup = null;
  }

  private ensureAudioContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  public getMasterVolume(): number {
    return this.masterVolume;
  }

  public setMasterVolume(vol: number): void {
    this.masterVolume = clamp(vol, 0, 1);
    this.syncElementVolumes();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.syncElementVolumes();
  }

  private effectiveVolume(rgssVolume: number): number {
    if (this.muted) return 0;
    return clamp(rgssVolume / 100, 0, 1) * this.masterVolume;
  }

  private effectivePitchRate(rgssPitch: number): number {
    return clamp(rgssPitch / 100, 0.25, 4.0);
  }

  private syncElementVolumes(): void {
    if (this.bgmElement && this.currentBgm) {
      this.bgmElement.volume = this.effectiveVolume(this.currentBgm.volume);
    }
    if (this.bgmMidiPlayer && this.currentBgm) {
      this.bgmMidiPlayer.setVolumeAndPitch(
        this.effectiveVolume(this.currentBgm.volume),
        this.effectivePitchRate(this.currentBgm.pitch),
      );
    }
    if (this.bgsElement && this.currentBgs) {
      this.bgsElement.volume = this.effectiveVolume(this.currentBgs.volume);
    }
  }

  private async loadMidiSequence(url: string): Promise<ParsedMidiSequence | null> {
    const cached = this.midiSeqCache.get(url);
    if (cached) return cached;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      const seq = parseStandardMidi(bytes);
      this.midiSeqCache.set(url, seq);
      return seq;
    } catch {
      return null;
    }
  }

  public getLastBgm(): RPGAudioFile {
    return this.currentBgm ? { ...this.currentBgm } : { name: '', volume: 100, pitch: 100 };
  }

  public getLastBgs(): RPGAudioFile {
    return this.currentBgs ? { ...this.currentBgs } : { name: '', volume: 100, pitch: 100 };
  }

  /**
   * Plays a looping BGM via streaming `<audio>`.
   * Honors `[092] KGC_ContinueBGM`: if `{name, volume, pitch}` matches the currently
   * playing BGM, continues seamlessly without restarting!
   */
  public async playBgm(file?: RPGAudioFile | null): Promise<void> {
    const bgm = normalizeAudioFile(file);
    if (!bgm.name) {
      this.stopBgm();
      return;
    }

    // [092] KGC_ContinueBGM: seamless continuation if identical track is already playing
    if (audioFilesEqual(this.currentBgm, bgm) && this.bgmElement && !this.bgmFadeTimer) {
      if (this.bgmElement.paused && !this.bgmPausedForMe) {
        void this.bgmElement.play().catch(() => undefined);
      }
      return;
    }

    this.clearBgmFade();
    const gen = ++this.bgmPlayGen;

    // Update volume/pitch smoothly if same track name is already playing
    if (this.currentBgm && this.currentBgm.name === bgm.name && this.bgmElement) {
      this.currentBgm = { ...bgm };
      this.bgmElement.volume = this.effectiveVolume(bgm.volume);
      this.bgmElement.playbackRate = this.effectivePitchRate(bgm.pitch);
      if (this.bgmElement.paused && !this.bgmPausedForMe) {
        void this.bgmElement.play().catch(() => undefined);
      }
      return;
    }

    this.stopBgmElementOnly();
    this.currentBgm = { ...bgm };

    const resolved = await this.vfs.resolveAudio('Audio/BGM', bgm.name);
    if (gen !== this.bgmPlayGen) return;
    if (resolved.isFallbackSilent || !resolved.url) {
      return;
    }

    if (resolved.resolvedPath.toLowerCase().endsWith('.mid')) {
      const ctx = this.ensureAudioContext();
      const seq = ctx ? await this.loadMidiSequence(resolved.url) : null;
      if (gen !== this.bgmPlayGen || !ctx || !seq) return;
      const player = new MidiWebAudioPlayer(ctx, seq, true);
      this.bgmMidiPlayer = player;
      player.start(this.effectiveVolume(bgm.volume), this.effectivePitchRate(bgm.pitch));
      if (this.bgmPausedForMe) player.pause();
      return;
    }

    if (typeof Audio === 'undefined') return;

    const el = new Audio(resolved.url);
    el.loop = true;
    el.preload = 'auto';
    el.volume = this.effectiveVolume(bgm.volume);
    setPreservesPitch(el, false);
    el.playbackRate = this.effectivePitchRate(bgm.pitch);
    this.bgmElement = el;

    if (!this.bgmPausedForMe) {
      void el.play().catch(() => {
        // Will resume on first gesture via installAutoplayUnlock
      });
    }
  }

  public stopBgm(): void {
    this.bgmPlayGen += 1;
    this.clearBgmFade();
    this.stopBgmElementOnly();
    this.currentBgm = null;
    this.bgmPausedForMe = false;
  }

  private stopBgmElementOnly(): void {
    if (this.bgmMidiPlayer) {
      this.bgmMidiPlayer.stop();
      this.bgmMidiPlayer = null;
    }
    if (this.bgmElement) {
      try {
        this.bgmElement.pause();
        this.bgmElement.currentTime = 0;
        this.bgmElement.src = '';
      } catch {
        // Ignore
      }
      this.bgmElement = null;
    }
  }

  private clearBgmFade(): void {
    if (this.bgmFadeTimer) {
      clearInterval(this.bgmFadeTimer);
      this.bgmFadeTimer = null;
    }
  }

  public fadeoutBgm(durationMs: number): void {
    this.clearBgmFade();
    if (!this.bgmElement || durationMs <= 0) {
      this.stopBgm();
      return;
    }
    const el = this.bgmElement;
    const startVol = el.volume;
    const steps = Math.max(1, Math.round(durationMs / 30));
    let step = 0;
    this.bgmFadeTimer = setInterval(() => {
      step += 1;
      const ratio = Math.max(0, 1 - step / steps);
      el.volume = startVol * ratio;
      if (step >= steps) {
        this.stopBgm();
      }
    }, 30);
  }

  public async playBgs(file?: RPGAudioFile | null): Promise<void> {
    const bgs = normalizeAudioFile(file);
    if (!bgs.name) {
      this.stopBgs();
      return;
    }
    if (audioFilesEqual(this.currentBgs, bgs) && this.bgsElement && !this.bgsFadeTimer) {
      return;
    }

    this.clearBgsFade();
    const gen = ++this.bgsPlayGen;
    this.stopBgsElementOnly();
    this.currentBgs = { ...bgs };

    const resolved = await this.vfs.resolveAudio('Audio/BGS', bgs.name);
    if (gen !== this.bgsPlayGen) return;
    if (resolved.isFallbackSilent || !resolved.url || typeof Audio === 'undefined') {
      return;
    }

    const el = new Audio(resolved.url);
    el.loop = true;
    el.preload = 'auto';
    el.volume = this.effectiveVolume(bgs.volume);
    setPreservesPitch(el, false);
    el.playbackRate = this.effectivePitchRate(bgs.pitch);
    this.bgsElement = el;
    void el.play().catch(() => undefined);
  }

  public stopBgs(): void {
    this.bgsPlayGen += 1;
    this.clearBgsFade();
    this.stopBgsElementOnly();
    this.currentBgs = null;
  }

  private stopBgsElementOnly(): void {
    if (this.bgsElement) {
      try {
        this.bgsElement.pause();
        this.bgsElement.currentTime = 0;
        this.bgsElement.src = '';
      } catch {
        // Ignore
      }
      this.bgsElement = null;
    }
  }

  private clearBgsFade(): void {
    if (this.bgsFadeTimer) {
      clearInterval(this.bgsFadeTimer);
      this.bgsFadeTimer = null;
    }
  }

  public fadeoutBgs(durationMs: number): void {
    this.clearBgsFade();
    if (!this.bgsElement || durationMs <= 0) {
      this.stopBgs();
      return;
    }
    const el = this.bgsElement;
    const startVol = el.volume;
    const steps = Math.max(1, Math.round(durationMs / 30));
    let step = 0;
    this.bgsFadeTimer = setInterval(() => {
      step += 1;
      el.volume = startVol * Math.max(0, 1 - step / steps);
      if (step >= steps) {
        this.stopBgs();
      }
    }, 30);
  }

  /**
   * Plays an ME (Music Effect): pauses current BGM, plays ME, and resumes BGM
   * when ME finishes (or after a short silent duration for missing RTP MEs).
   */
  public async playMe(file?: RPGAudioFile | null, onEnded?: () => void): Promise<void> {
    const me = normalizeAudioFile(file);
    this.stopMe();
    if (!me.name) {
      onEnded?.();
      return;
    }

    const gen = ++this.mePlayGen;
    if (this.bgmElement && !this.bgmElement.paused) {
      this.bgmPausedForMe = true;
      this.bgmElement.pause();
    } else if (this.bgmMidiPlayer && !this.bgmMidiPlayer.isPaused()) {
      this.bgmPausedForMe = true;
      this.bgmMidiPlayer.pause();
    }

    const resumeBgmAfterMe = (): void => {
      if (gen !== this.mePlayGen) return;
      if (this.bgmPausedForMe) {
        this.bgmPausedForMe = false;
        if (this.bgmElement && this.currentBgm) {
          void this.bgmElement.play().catch(() => undefined);
        } else if (this.bgmMidiPlayer && this.currentBgm) {
          this.bgmMidiPlayer.resume();
        }
      }
      onEnded?.();
    };

    const resolved = await this.vfs.resolveAudio('Audio/ME', me.name);
    if (gen !== this.mePlayGen) return;

    if (resolved.isFallbackSilent || !resolved.url) {
      this.meSilentTimer = setTimeout(() => {
        this.meSilentTimer = null;
        resumeBgmAfterMe();
      }, 250);
      return;
    }

    if (resolved.resolvedPath.toLowerCase().endsWith('.mid')) {
      const ctx = this.ensureAudioContext();
      const seq = ctx ? await this.loadMidiSequence(resolved.url) : null;
      if (gen !== this.mePlayGen || !ctx || !seq) {
        resumeBgmAfterMe();
        return;
      }
      const player = new MidiWebAudioPlayer(ctx, seq, false, () => {
        if (this.meMidiPlayer === player) this.meMidiPlayer = null;
        resumeBgmAfterMe();
      });
      this.meMidiPlayer = player;
      player.start(this.effectiveVolume(me.volume), this.effectivePitchRate(me.pitch));
      return;
    }

    if (typeof Audio === 'undefined') {
      resumeBgmAfterMe();
      return;
    }

    const el = new Audio(resolved.url);
    el.loop = false;
    el.volume = this.effectiveVolume(me.volume);
    setPreservesPitch(el, false);
    el.playbackRate = this.effectivePitchRate(me.pitch);
    el.onended = () => {
      if (this.meElement === el) this.meElement = null;
      resumeBgmAfterMe();
    };
    el.onerror = () => {
      if (this.meElement === el) this.meElement = null;
      resumeBgmAfterMe();
    };
    this.meElement = el;
    void el.play().catch(() => {
      resumeBgmAfterMe();
    });
  }

  public stopMe(): void {
    this.mePlayGen += 1;
    if (this.meSilentTimer) {
      clearTimeout(this.meSilentTimer);
      this.meSilentTimer = null;
    }
    if (this.meMidiPlayer) {
      this.meMidiPlayer.stop();
      this.meMidiPlayer = null;
    }
    if (this.meElement) {
      try {
        this.meElement.pause();
        this.meElement.src = '';
      } catch {
        // Ignore
      }
      this.meElement = null;
    }
    if (this.bgmPausedForMe) {
      this.bgmPausedForMe = false;
      if (this.bgmElement && this.currentBgm) {
        void this.bgmElement.play().catch(() => undefined);
      } else if (this.bgmMidiPlayer && this.currentBgm) {
        this.bgmMidiPlayer.resume();
      }
    }
  }

  /**
   * Plays a Sound Effect (SE) via WebAudio decoded buffer (fast polyphony + exact pitch)
   * with streaming `<audio>` fallback for oversized SE files.
   */
  public async playSe(file?: RPGAudioFile | null): Promise<void> {
    const se = normalizeAudioFile(file);
    if (!se.name) return;

    const resolved = await this.vfs.resolveAudio('Audio/SE', se.name);
    if (resolved.isFallbackSilent || !resolved.url) return;

    const vol = this.effectiveVolume(se.volume);
    const rate = this.effectivePitchRate(se.pitch);

    const ctx = this.ensureAudioContext();
    const useStreaming =
      !ctx || (resolved.byteSize !== undefined && resolved.byteSize > STREAMING_THRESHOLD_BYTES);

    if (useStreaming) {
      if (typeof Audio === 'undefined') return;
      const el = new Audio(resolved.url);
      el.volume = vol;
      setPreservesPitch(el, false);
      el.playbackRate = rate;
      this.activeSeElements.add(el);
      const cleanup = (): void => {
        this.activeSeElements.delete(el);
      };
      el.onended = cleanup;
      el.onerror = cleanup;
      void el.play().catch(cleanup);
      return;
    }

    if (ctx.state === 'suspended' && this.unlocked) {
      void ctx.resume();
    }

    let buffer = this.seBufferCache.get(resolved.url);
    if (buffer === undefined) {
      try {
        const res = await fetch(resolved.url);
        if (!res.ok) {
          this.seBufferCache.set(resolved.url, null);
          return;
        }
        const arr = await res.arrayBuffer();
        buffer = await ctx.decodeAudioData(arr);
        this.seBufferCache.set(resolved.url, buffer);
      } catch {
        this.seBufferCache.set(resolved.url, null);
        return;
      }
    }
    if (!buffer) return;

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.value = vol;
    src.connect(gain);
    gain.connect(ctx.destination);
    this.activeSeNodes.add(src);
    src.onended = () => {
      this.activeSeNodes.delete(src);
      src.disconnect();
      gain.disconnect();
    };
    src.start(0);
  }

  public stopSe(): void {
    for (const node of this.activeSeNodes) {
      try {
        node.stop();
      } catch {
        // Ignore
      }
    }
    this.activeSeNodes.clear();
    for (const el of this.activeSeElements) {
      try {
        el.pause();
        el.src = '';
      } catch {
        // Ignore
      }
    }
    this.activeSeElements.clear();
  }

  public stopAll(): void {
    this.stopBgm();
    this.stopBgs();
    this.stopMe();
    this.stopSe();
  }

  public dispose(): void {
    this.stopAll();
    this.removeAutoplayListeners();
    this.seBufferCache.clear();
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}

/**
 * `003_Sound.rb` helper bound to `system.sounds[0..19]`.
 */
export class SoundPlayer {
  constructor(
    private readonly audio: AudioEngine,
    private readonly getSounds: () => readonly RPGAudioFile[],
  ) {}

  private playIndex(idx: number): void {
    const s = this.getSounds()[idx];
    if (s && s.name) {
      void this.audio.playSe(s);
    }
  }

  public playCursor(): void { this.playIndex(0); }
  public playDecision(): void { this.playIndex(1); }
  public playCancel(): void { this.playIndex(2); }
  public playBuzzer(): void { this.playIndex(3); }
  public playEquip(): void { this.playIndex(4); }
  public playSave(): void { this.playIndex(5); }
  public playLoad(): void { this.playIndex(6); }
  public playBattleStart(): void { this.playIndex(7); }
  public playEscape(): void { this.playIndex(8); }
  public playEnemyAttack(): void { this.playIndex(9); }
  public playEnemyDamage(): void { this.playIndex(10); }
  public playEnemyCollapse(): void { this.playIndex(11); }
  public playActorDamage(): void { this.playIndex(12); }
  public playActorCollapse(): void { this.playIndex(13); }
  public playRecovery(): void { this.playIndex(14); }
  public playMiss(): void { this.playIndex(15); }
  public playEvasion(): void { this.playIndex(16); }
  public playShop(): void { this.playIndex(17); }
  public playUseItem(): void { this.playIndex(18); }
  public playUseSkill(): void { this.playIndex(19); }
}

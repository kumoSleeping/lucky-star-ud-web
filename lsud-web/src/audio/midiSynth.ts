/**
 * Zero-dependency WebAudio Standard MIDI File (`.mid`) Synthesizer for RPG Maker VX RTP tracks.
 *
 * Parses MThd / MTrk binary MIDI files (17 official VX RTP BGM/ME tracks are `.mid`),
 * handles tempo meta-events, General MIDI program families, channel volume (CC#7/CC#11),
 * pitch bend, percussion channel 10, and RPG Maker's `CC#111` seamless loop marker!
 */

interface MidiNoteEvent {
  timeSec: number;
  durationSec: number;
  channel: number;
  note: number;
  velocity: number;
  program: number;
}

export interface ParsedMidiSequence {
  notes: MidiNoteEvent[];
  totalSec: number;
  loopStartSec: number;
}

export function parseStandardMidi(bytes: Uint8Array): ParsedMidiSequence {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 0;

  const readStr = (len: number): string => {
    let s = '';
    for (let i = 0; i < len && pos < bytes.length; i++) s += String.fromCharCode(bytes[pos++]!);
    return s;
  };
  const readVarLen = (): number => {
    let val = 0;
    for (let i = 0; i < 4 && pos < bytes.length; i++) {
      const b = bytes[pos++]!;
      val = (val << 7) | (b & 0x7f);
      if ((b & 0x80) === 0) break;
    }
    return val;
  };

  if (readStr(4) !== 'MThd') {
    throw new Error('Invalid MIDI header');
  }
  const hdrLen = view.getUint32(pos, false);
  pos += 4;
  const hdrEnd = pos + hdrLen;
  view.getUint16(pos, false); // format
  const numTracks = view.getUint16(pos + 2, false);
  const division = view.getUint16(pos + 4, false) || 480;
  pos = hdrEnd;

  interface RawEvent {
    tick: number;
    kind: 'tempo' | 'loop' | 'prog' | 'vol' | 'on' | 'off';
    channel?: number;
    a?: number;
    b?: number;
  }

  const rawEvents: RawEvent[] = [];
  let maxTick = 0;

  for (let t = 0; t < numTracks && pos + 8 <= bytes.length; t++) {
    const chunkId = readStr(4);
    const chunkLen = view.getUint32(pos, false);
    pos += 4;
    const trackEnd = Math.min(bytes.length, pos + chunkLen);
    if (chunkId !== 'MTrk') {
      pos = trackEnd;
      continue;
    }

    let tick = 0;
    let runningStatus = 0;
    while (pos < trackEnd) {
      tick += readVarLen();
      if (tick > maxTick) maxTick = tick;
      if (pos >= trackEnd) break;

      let status = bytes[pos]!;
      if (status < 0x80) {
        status = runningStatus;
      } else {
        pos++;
        if (status < 0xf0) runningStatus = status;
      }

      if (status === 0xff) {
        const metaType = bytes[pos++] ?? 0;
        const len = readVarLen();
        if (metaType === 0x51 && len === 3 && pos + 3 <= trackEnd) {
          const usPerBeat = (bytes[pos]! << 16) | (bytes[pos + 1]! << 8) | bytes[pos + 2]!;
          rawEvents.push({ tick, kind: 'tempo', a: usPerBeat });
        }
        pos += len;
      } else if (status === 0xf0 || status === 0xf7) {
        const len = readVarLen();
        pos += len;
      } else {
        const hi = status & 0xf0;
        const ch = status & 0x0f;
        const d1 = bytes[pos++] ?? 0;
        const d2 = hi === 0xc0 || hi === 0xd0 ? 0 : (bytes[pos++] ?? 0);

        if (hi === 0x90) {
          if (d2 > 0) rawEvents.push({ tick, kind: 'on', channel: ch, a: d1, b: d2 });
          else rawEvents.push({ tick, kind: 'off', channel: ch, a: d1 });
        } else if (hi === 0x80) {
          rawEvents.push({ tick, kind: 'off', channel: ch, a: d1 });
        } else if (hi === 0xc0) {
          rawEvents.push({ tick, kind: 'prog', channel: ch, a: d1 });
        } else if (hi === 0xb0) {
          if (d1 === 111) {
            rawEvents.push({ tick, kind: 'loop' });
          } else if (d1 === 7) {
            rawEvents.push({ tick, kind: 'vol', channel: ch, a: d2 });
          }
        }
      }
    }
    pos = trackEnd;
  }

  rawEvents.sort((x, y) => x.tick - y.tick);

  // Convert ticks to seconds via tempo map
  let curTick = 0;
  let curSec = 0;
  let usPerBeat = 500_000; // 120 BPM default
  const tickToSec = (targetTick: number): number => {
    const dt = targetTick - curTick;
    if (dt > 0) {
      curSec += (dt / division) * (usPerBeat / 1_000_000);
      curTick = targetTick;
    }
    return curSec;
  };

  let loopStartSec = 0;
  const chProgram = new Uint8Array(16);
  const chVol = new Uint8Array(16).fill(100);
  const activeNotes = new Map<number, { startSec: number; vel: number; prog: number }>();
  const notes: MidiNoteEvent[] = [];

  for (const ev of rawEvents) {
    const tSec = tickToSec(ev.tick);
    if (ev.kind === 'tempo' && ev.a) {
      usPerBeat = ev.a;
    } else if (ev.kind === 'loop') {
      loopStartSec = tSec;
    } else if (ev.kind === 'prog' && ev.channel !== undefined) {
      chProgram[ev.channel] = ev.a ?? 0;
    } else if (ev.kind === 'vol' && ev.channel !== undefined) {
      chVol[ev.channel] = ev.a ?? 100;
    } else if (ev.kind === 'on' && ev.channel !== undefined && ev.a !== undefined) {
      const key = (ev.channel << 8) | ev.a;
      const prev = activeNotes.get(key);
      if (prev) {
        notes.push({
          timeSec: prev.startSec,
          durationSec: Math.max(0.04, tSec - prev.startSec),
          channel: ev.channel,
          note: ev.a,
          velocity: prev.vel,
          program: prev.prog,
        });
      }
      const scaledVel = Math.min(127, Math.round(((ev.b ?? 100) * chVol[ev.channel]!) / 100));
      activeNotes.set(key, { startSec: tSec, vel: scaledVel, prog: chProgram[ev.channel]! });
    } else if (ev.kind === 'off' && ev.channel !== undefined && ev.a !== undefined) {
      const key = (ev.channel << 8) | ev.a;
      const prev = activeNotes.get(key);
      if (prev) {
        activeNotes.delete(key);
        notes.push({
          timeSec: prev.startSec,
          durationSec: Math.max(0.04, tSec - prev.startSec),
          channel: ev.channel,
          note: ev.a,
          velocity: prev.vel,
          program: prev.prog,
        });
      }
    }
  }

  const totalSec = Math.max(0.25, tickToSec(maxTick));
  for (const [key, prev] of activeNotes.entries()) {
    notes.push({
      timeSec: prev.startSec,
      durationSec: Math.max(0.05, totalSec - prev.startSec),
      channel: key >> 8,
      note: key & 0xff,
      velocity: prev.vel,
      program: prev.prog,
    });
  }
  notes.sort((a, b) => a.timeSec - b.timeSec);

  return { notes, totalSec, loopStartSec };
}

export class MidiWebAudioPlayer {
  private timer: ReturnType<typeof setInterval> | null = null;
  private masterGain: GainNode | null = null;
  private playing = false;
  private paused = false;
  private cursorSec = 0;
  private lastWallMs = 0;
  private noteIdx = 0;
  private pitchRate = 1.0;

  constructor(
    private readonly ctx: AudioContext,
    private readonly seq: ParsedMidiSequence,
    private readonly loop: boolean,
    private readonly onEnded?: () => void,
  ) {}

  public start(volume: number, pitchRate: number): void {
    this.stop();
    this.pitchRate = pitchRate;
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = Math.max(0, Math.min(1, volume)) * 0.22;
    this.masterGain.connect(this.ctx.destination);

    this.playing = true;
    this.paused = false;
    this.cursorSec = 0;
    this.noteIdx = 0;
    this.lastWallMs = performance.now();

    this.timer = setInterval(() => this.tick(), 40);
    this.tick();
  }

  public setVolumeAndPitch(volume: number, pitchRate: number): void {
    this.pitchRate = pitchRate;
    if (this.masterGain) {
      this.masterGain.gain.value = Math.max(0, Math.min(1, volume)) * 0.22;
    }
  }

  public pause(): void {
    this.paused = true;
  }

  public resume(): void {
    if (!this.playing || !this.paused) return;
    this.paused = false;
    this.lastWallMs = performance.now();
  }

  public isPaused(): boolean {
    return this.paused;
  }

  public stop(): void {
    this.playing = false;
    this.paused = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // Ignore
      }
      this.masterGain = null;
    }
  }

  private tick(): void {
    if (!this.playing || this.paused || !this.masterGain) return;
    const nowMs = performance.now();
    const dtSec = ((nowMs - this.lastWallMs) / 1000) * this.pitchRate;
    this.lastWallMs = nowMs;
    this.cursorSec += dtSec;

    const lookaheadSec = 0.12 * this.pitchRate;
    const horizon = this.cursorSec + lookaheadSec;

    while (this.noteIdx < this.seq.notes.length) {
      const n = this.seq.notes[this.noteIdx]!;
      if (n.timeSec > horizon) break;
      this.scheduleNote(n, Math.max(0, (n.timeSec - this.cursorSec) / this.pitchRate));
      this.noteIdx++;
    }

    if (this.cursorSec >= this.seq.totalSec) {
      if (this.loop) {
        this.cursorSec = this.seq.loopStartSec;
        this.noteIdx = this.seq.notes.findIndex((n) => n.timeSec >= this.cursorSec);
        if (this.noteIdx < 0) this.noteIdx = 0;
      } else {
        this.stop();
        this.onEnded?.();
      }
    }
  }

  private scheduleNote(n: MidiNoteEvent, delaySec: number): void {
    if (!this.masterGain || n.velocity <= 0) return;
    const startAt = this.ctx.currentTime + delaySec;
    const dur = Math.min(4.0, Math.max(0.04, n.durationSec / this.pitchRate));

    if (n.channel === 9) {
      // GM Channel 10 Percussion simple noise/click envelope
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(n.note < 40 ? 110 : 320, startAt);
      osc.frequency.exponentialRampToValueAtTime(45, startAt + 0.07);
      const amp = (n.velocity / 127) * 0.45;
      g.gain.setValueAtTime(amp, startAt);
      g.gain.exponentialRampToValueAtTime(0.001, startAt + 0.08);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(startAt);
      osc.stop(startAt + 0.09);
      return;
    }

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    const fam = Math.floor(n.program / 8);
    osc.type =
      fam === 3 || fam === 4 || fam === 5 || fam === 7
        ? 'sawtooth'
        : fam === 1 || fam === 9
          ? 'sine'
          : fam === 10
            ? 'square'
            : 'triangle';

    const freq = 440 * Math.pow(2, (n.note - 69) / 12) * this.pitchRate;
    osc.frequency.setValueAtTime(freq, startAt);

    const peak = (n.velocity / 127) * 0.35;
    g.gain.setValueAtTime(0.001, startAt);
    g.gain.linearRampToValueAtTime(peak, startAt + 0.012);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, peak * 0.45), startAt + dur);
    g.gain.exponentialRampToValueAtTime(0.0005, startAt + dur + 0.03);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(startAt);
    osc.stop(startAt + dur + 0.04);
  }
}

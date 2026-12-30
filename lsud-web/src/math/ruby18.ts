/**
 * Ruby 1.8.1 arithmetic and Mersenne Twister PRNG (`ruby/ruby` tag `v1_8_1`, `random.c:77-246`).
 *
 * Evidence note:
 * - Community RGSS2 documentation (Wikipedia "RGSS", Chaos-Project RGSS1/2/3 guide) records
 *   RPG Maker VX (RGSS2) as reporting `RUBY_VERSION == "1.8.1"` (`2003-12-25`).
 * - The LSUD `.7z` archive does not include `RGSS200J.dll` (`Game.ini` names `Library=RGSS200J.dll`),
 *   and `RGSS200J.dll` inside official `vx_rtp202.zip` is packed and was not executed/unpacked here,
 *   so binary-level inspection of `RGSS200J.dll` itself remains unverified.
 */

export function normalizeZero(n: number): number {
  return Object.is(n, -0) ? 0 : n;
}

export function rdiv(a: number, b: number): number {
  const ai = Math.trunc(a);
  const bi = Math.trunc(b);
  if (bi === 0) {
    throw new RangeError('ZeroDivisionError: divided by 0');
  }
  return normalizeZero(Math.floor(ai / bi));
}

export function rmod(a: number, b: number): number {
  const ai = Math.trunc(a);
  const bi = Math.trunc(b);
  if (bi === 0) {
    throw new RangeError('ZeroDivisionError: divided by 0');
  }
  const q = Math.floor(ai / bi);
  return normalizeZero(ai - q * bi);
}

export function rround(x: number): number {
  if (!Number.isFinite(x)) {
    throw new RangeError(`FloatDomainError: ${x}`);
  }
  if (x >= 0) {
    return normalizeZero(Math.floor(x + 0.5));
  }
  return normalizeZero(-Math.floor(-x + 0.5));
}

export function rto_i(x: number): number {
  if (!Number.isFinite(x)) {
    throw new RangeError(`FloatDomainError: ${x}`);
  }
  return normalizeZero(Math.trunc(x));
}

export function clamp(val: number, min: number, max: number): number {
  return val < min ? min : val > max ? max : val;
}

const N = 624;
const M = 397;
const MATRIX_A = 0x9908b0df >>> 0;
const UPPER_MASK = 0x80000000 >>> 0;
const LOWER_MASK = 0x7fffffff >>> 0;
const INV_2_POW_32 = 1.0 / 4294967296.0;

export interface Ruby18PRNGState {
  seed: number;
  mti: number;
  mt: number[];
}

export class Ruby18PRNG {
  private state = new Uint32Array(N);
  private left = 1;
  private initf = false;
  private nextIdx = 0;
  private savedSeed = 0;

  constructor(seed?: number) {
    if (seed !== undefined) {
      this.srand(seed);
    } else {
      this.srand(Date.now() >>> 0);
    }
  }

  public getSeed(): number {
    return this.savedSeed;
  }

  /**
   * `v1_8_1/random.c:77-92` `init_genrand(unsigned long s)`
   */
  public initGenrand(s: number): void {
    const u = s >>> 0;
    this.state[0] = u;
    for (let j = 1; j < N; j++) {
      const prev = this.state[j - 1]!;
      const x = prev ^ (prev >>> 30);
      this.state[j] = (Math.imul(1812433253, x) + j) >>> 0;
    }
    this.left = 1;
    this.initf = true;
    this.nextIdx = 0;
  }

  /**
   * `v1_8_1/random.c:94-115` `next_state()`
   */
  private nextState(): void {
    if (!this.initf) {
      this.initGenrand(5489);
    }
    this.left = N;
    this.nextIdx = 0;

    for (let p = 0; p < N - M; p++) {
      const u = this.state[p]!;
      const v = this.state[p + 1]!;
      const mix = ((u & UPPER_MASK) | (v & LOWER_MASK)) >>> 0;
      const twist = ((mix >>> 1) ^ (v & 1 ? MATRIX_A : 0)) >>> 0;
      this.state[p] = (this.state[p + M]! ^ twist) >>> 0;
    }
    for (let p = N - M; p < N - 1; p++) {
      const u = this.state[p]!;
      const v = this.state[p + 1]!;
      const mix = ((u & UPPER_MASK) | (v & LOWER_MASK)) >>> 0;
      const twist = ((mix >>> 1) ^ (v & 1 ? MATRIX_A : 0)) >>> 0;
      this.state[p] = (this.state[p + (M - N)]! ^ twist) >>> 0;
    }
    {
      const u = this.state[N - 1]!;
      const v = this.state[0]!;
      const mix = ((u & UPPER_MASK) | (v & LOWER_MASK)) >>> 0;
      const twist = ((mix >>> 1) ^ (v & 1 ? MATRIX_A : 0)) >>> 0;
      this.state[N - 1] = (this.state[M - 1]! ^ twist) >>> 0;
    }
  }

  /**
   * `v1_8_1/random.c:176-194` `rb_f_srand`
   */
  public srand(seed: number): number {
    const u = Math.trunc(seed) >>> 0;
    const old = this.savedSeed;
    this.savedSeed = u;
    this.initGenrand(u);
    return old;
  }

  /**
   * Raw tempered 32-bit MT19937 output (`v1_8_1/random.c:121-131`).
   */
  public genrandInt32(): number {
    this.left -= 1;
    if (this.left === 0) {
      this.nextState();
    }
    let y = this.state[this.nextIdx++]!;
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    y ^= y >>> 18;
    return y >>> 0;
  }

  /**
   * `v1_8_1/random.c:119-134` `genrand_real()`:
   * Single 32-bit draw multiplied by `1.0 / 4294967296.0`.
   */
  public genrandReal(): number {
    return this.genrandInt32() * INV_2_POW_32;
  }

  /**
   * `v1_8_1/random.c:197-246` `rb_f_rand(max)`
   */
  public rand(max?: number | null): number {
    if (max === undefined || max === null) {
      return this.genrandReal();
    }
    let m = Math.trunc(max);
    if (m === 0) {
      return this.genrandReal();
    }
    if (m < 0) {
      m = -m;
    }
    return Math.trunc(m * this.genrandReal());
  }

  /**
   * Export full 624-word MT19937 state for deterministic save/load serialization.
   */
  public exportState(): Ruby18PRNGState {
    if (!this.initf) {
      this.initGenrand(5489);
    }
    const mti = this.left === 1 && this.nextIdx === 0 ? N : this.nextIdx;
    return {
      seed: this.savedSeed,
      mti,
      mt: Array.from(this.state),
    };
  }

  /**
   * Restore MT19937 state from a saved snapshot (backward-compatible with seed-only saves).
   */
  public importState(st: Partial<Ruby18PRNGState>): void {
    if (Array.isArray(st.mt) && st.mt.length === N && typeof st.mti === 'number') {
      for (let i = 0; i < N; i++) {
        this.state[i] = (st.mt[i]! >>> 0);
      }
      this.savedSeed = (st.seed ?? 0) >>> 0;
      this.initf = true;
      const mti = Math.trunc(st.mti);
      if (mti >= N) {
        this.left = 1;
        this.nextIdx = 0;
      } else if (mti <= 0) {
        this.left = N + 1;
        this.nextIdx = 0;
      } else {
        this.nextIdx = mti;
        this.left = N + 1 - mti;
      }
    } else if (typeof st.seed === 'number') {
      this.srand(st.seed);
    }
  }

  public clone(): Ruby18PRNG {
    const copy = new Ruby18PRNG(0);
    copy.state.set(this.state);
    copy.left = this.left;
    copy.initf = this.initf;
    copy.nextIdx = this.nextIdx;
    copy.savedSeed = this.savedSeed;
    return copy;
  }
}

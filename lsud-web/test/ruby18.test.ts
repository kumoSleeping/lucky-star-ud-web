import { describe, expect, it } from 'vitest';
import { Ruby18PRNG, rdiv, rmod, rround, rto_i } from '../src/math/ruby18';

describe('Ruby 1.8.1 (RGSS200J.dll) Exact Arithmetic & v1_8_1/random.c PRNG', () => {
  it('implements Ruby floor integer division and modulo for negative operands', () => {
    expect(rdiv(7, 2)).toBe(3);
    expect(rdiv(-7, 2)).toBe(-4);
    expect(rdiv(7, -2)).toBe(-4);
    expect(rdiv(-7, -2)).toBe(3);
    expect(Object.is(rdiv(0, -5), 0)).toBe(true);

    expect(rmod(7, 3)).toBe(1);
    expect(rmod(-7, 3)).toBe(2);
    expect(rmod(7, -3)).toBe(-2);
    expect(rmod(-7, -3)).toBe(-1);

    for (const a of [-103, -2, -1, 0, 1, 2, 99]) {
      for (const b of [-17, -3, -1, 1, 3, 17]) {
        expect(rdiv(a, b) * b + rmod(a, b)).toBe(a);
      }
    }
    expect(() => rdiv(1, 0)).toThrow(RangeError);
    expect(() => rmod(1, 0)).toThrow(RangeError);
  });

  it('implements Ruby 1.8 Float#round (half away from zero) and Float#to_i', () => {
    expect(rround(2.5)).toBe(3);
    expect(rround(-2.5)).toBe(-3);
    expect(rround(2.4999999999999996)).toBe(2);
    expect(rround(-0.5)).toBe(-1);
    expect(Object.is(rround(-0.2), 0)).toBe(true);
    expect(rto_i(-3.9)).toBe(-3);
    expect(rto_i(3.9)).toBe(3);
  });

  it('matches MT19937 default seed 5489 32-bit sequence (v1_8_1/random.c:80-131)', () => {
    const rng = new Ruby18PRNG(5489);
    expect([
      rng.genrandInt32(),
      rng.genrandInt32(),
      rng.genrandInt32(),
      rng.genrandInt32(),
      rng.genrandInt32(),
    ]).toEqual([3499211612, 581869302, 3890346734, 3586334585, 545404204]);
  });

  it('matches official Ruby 1.8.1 ground-truth vectors for srand(1234) and srand(12345)', () => {
    // 1. Official Ruby 1.8.1 RDoc vector (srand 1234):
    const rng = new Ruby18PRNG(1234);
    const r1 = rng.rand();
    const r2 = rng.rand();
    expect(Object.is(r1, 822569775 * (1.0 / 4294967296.0))).toBe(true);
    expect(Object.is(r2, 2137449171 * (1.0 / 4294967296.0))).toBe(true);
    expect(r1).toBe(0.19151945016346872);
    expect(r2).toBe(0.49766366626136005);
    expect([rng.rand(10), rng.rand(1000), rng.rand(100)]).toEqual([6, 817, 43]);

    // 2. Ruby 1.8.1 ground-truth vector for srand(12345) rand(100) x 4 -> [92, 89, 31, 13]:
    const rng2 = new Ruby18PRNG(12345);
    expect([rng2.rand(100), rng2.rand(100), rng2.rand(100), rng2.rand(100)]).toEqual([92, 89, 31, 13]);
  });
});

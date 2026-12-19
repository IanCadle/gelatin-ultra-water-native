import test from 'node:test';
import assert from 'node:assert/strict';
import { f32ToF16Array } from '../src/engine/mipgen.js';

const half = value => f32ToF16Array([value])[0];

test('half-float rounding carries into the exponent', () => {
  // Cover binades with both odd and even exponent fields.
  for (const [value, bits] of [[.49999, 0x3800], [.99999, 0x3c00], [1.9999, 0x4000],
    [-1.9999, 0xc000], [3.9999, 0x4400], [7.9999, 0x4800], [31.999, 0x5000]]) {
    assert.equal(half(value), bits, String(value));
  }
});

test('half-float conversion clamps to the largest finite value', () => {
  for (const value of [65504, 65519, 65530, 65536, 1e9]) {
    assert.equal(half(value), 0x7bff, String(value));
    assert.equal(half(-value), 0xfbff, String(-value));
  }
});

test('every finite half-float survives a round trip', () => {
  for (let bits = 0; bits < 0x7c00; bits++) {
    const exp = bits >> 10, mant = bits & 1023;
    const value = exp ? (1 + mant / 1024) * 2 ** (exp - 15) : mant * 2 ** -24;
    assert.equal(half(value), bits);
    assert.equal(half(-value), bits | 0x8000);
  }
});

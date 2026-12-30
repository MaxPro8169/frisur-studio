import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { toSrgb } from '../src/core/math';
import { enc, FH, FW, HH, HW, LIN, STUDIO_RIM, studio } from '../src/photo/base';
import { boxBlur, dilate } from '../src/photo/filters';
import { findBox, gainFor } from '../src/photo/frame';

const W = 37, H = 29, noise = Float32Array.from({ length: W * H }, (_, i) => ((i * 7919) % 101) / 100);
const cl = (v: number, m: number) => Math.min(m, Math.max(0, v));

test('Weiten und Weichzeichnen stimmen mit der einfachen Rechnung überein', () => {
  for (const r of [1, 3, 6, 20]) {
    const d = dilate(noise, W, H, r), b = boxBlur(noise, W, H, r);
    for (let y = 0; y < H; y += 3) for (let x = 0; x < W; x += 2) {
      let m = 0, s = 0;
      for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) { const v = noise[cl(y + j, H - 1) * W + cl(x + i, W - 1)]; m = Math.max(m, v); s += v; }
      assert.equal(d[y * W + x], m, `größter Wert r=${r} bei ${x},${y}`);
      assert.ok(Math.abs(b[y * W + x] - s / (2 * r + 1) ** 2) < 1e-4, `Mittel r=${r} bei ${x},${y}`);
    }
  }
});

test('Studio-Hintergrund endet am Rand in der Farbe der Bühne', () => {
  const s = studio(), n = HW * HH, css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').match(/--studio: #(..)(..)(..)/)!;
  STUDIO_RIM.forEach((v, k) => {
    assert.equal(parseInt(css[k + 1], 16), v);
    for (const y of [0, HH >> 1, HH - 1]) for (const x of [0, HW - 1]) assert.ok(Math.abs(toSrgb(s[k * n + y * HW + x]) * 255 - v) < 1.5);
  });
});

test('Farbumrechnung hin und zurück bleibt gleich', () => { for (let i = 0; i < 256; i++) assert.ok(Math.abs(enc(LIN[i]) - i) < 0.35, String(i)); });

test('Ausgleich bringt dunkle Aufnahmen auf den gemeinsamen Hautton, aber begrenzt', () => {
  const goal = [0.5, 0.32, 0.24], g = gainFor(goal.map((v) => v * 0.8), goal, 5000);
  g.forEach((v) => assert.ok(Math.abs(v - 1.25) < 0.02, String(v)));
  assert.ok(gainFor(goal.map((v) => v * 0.1), goal, 5000).every((v) => v < 1.5));
  assert.ok(gainFor(goal.map((v) => v * 0.8), goal, 60)[1] < 1.12, 'wenig Haut zählt weniger');
});

test('Fortgesetzte Bildkanten alter Scans werden erkannt', () => {
  const d = new Uint8ClampedArray(FW * FH * 4), top = 160, right = 700;
  for (let y = 0; y < FH; y++) for (let x = 0; x < FW; x++) { const yy = Math.max(y, top), xx = Math.min(x, right), v = (xx * 13 + yy * 29 + ((xx * yy) % 17) * 5) % 256; d.fill(v, (y * FW + x) * 4, (y * FW + x) * 4 + 4); }
  const [x0, y0, x1, y1] = findBox(d);
  assert.deepEqual([x0, y1], [0, FH]);
  assert.ok(Math.abs(y0 - top) <= 12, String(y0));
  assert.ok(Math.abs(x1 - right) <= 12, String(x1));
});

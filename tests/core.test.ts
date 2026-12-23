import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FRONT, initPose, pitchOf, project, yawOf } from '../src/core/camera';
import { fitHead, parseTemplate, skullPoint, skullRadius } from '../src/core/head';
import { expRot, logRot, mul3, V3 } from '../src/core/math';
import { pushPull } from '../src/photo/filters';
import { fitTurnAxis, Shot, solveFaces, turnOf } from '../src/scan/reconstruct';

const raw = readFileSync(new URL('../public/head.bin', import.meta.url));
const tp = parseTemplate(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer), head = fitHead(tp, null, 1);

/** Kamera vor einem um `yaw` Grad gedrehten Kopf */
const cam = (yaw: number, pitch = 0, z = 70) => ({ f: 1700, cx: 540, cy: 720, R: mul3(mul3(expRot([(pitch * Math.PI) / 180, 0, 0]), FRONT), expRot([0, (yaw * Math.PI) / 180, 0])), t: [1, 2, z] as V3 });
const uvOf = (c: ReturnType<typeof cam>) => { const uv = new Float32Array(956); for (let i = 0; i < 478; i++) { const q = project(c, [head.lm[i * 3], head.lm[i * 3 + 1], head.lm[i * 3 + 2]]); uv[i * 2] = q[0]; uv[i * 2 + 1] = q[1]; } return uv; };

test('Drehungen: exp und log passen zusammen', () => {
  const v: V3 = [0.3, -0.7, 0.2];
  logRot(expRot(v)).forEach((x, i) => assert.ok(Math.abs(x - v[i]) < 1e-6));
});

test('Kopfvorlage: vollständig, Schädel überall sinnvoll dick', () => {
  assert.equal(head.lm.length, 478 * 3);
  assert.ok(head.V.every(Number.isFinite));
  for (let az = -180; az < 180; az += 15) for (let el = -20; el <= 85; el += 15) {
    const { p, n } = skullPoint(head.R, az, el), r = Math.hypot(...p);
    assert.ok(r > 5.5 && r < 14, `Radius ${r} bei ${az}/${el}`);
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-3);
    assert.ok(Math.abs(skullRadius(head.R, ...p) - r) < 0.3);
  }
});

test('Pose: bekannter Blickwinkel wird aus den Gesichtspunkten wiedergefunden', () => {
  const w = new Float32Array(478).fill(1);
  for (const yaw of [-55, -20, 0, 35, 60]) {
    const c = cam(yaw, 8), r = initPose(head.lm, uvOf(c), w, c.f, c.cx, c.cy);
    assert.ok(Math.abs(yawOf(r.cam.R) - yawOf(c.R)) < 1, `Drehung ${yawOf(r.cam.R)} statt ${yawOf(c.R)}`);
    assert.ok(Math.abs(pitchOf(r.cam.R) - pitchOf(c.R)) < 1);
    assert.ok(Math.abs(r.cam.t[2] - 70) < 1.5);
  }
});

test('Scan: Kopfgröße und Drehachse aus mehreren Fotos', () => {
  const shots = [-50, -25, 0, 25, 50].map((y): Shot => {
    const c = cam(y), uv = uvOf(c), lm = new Float32Array(478 * 3);
    for (let i = 0; i < 478; i++) { lm[i * 3] = uv[i * 2] / 1080; lm[i * 3 + 1] = uv[i * 2 + 1] / 1440; }
    return { canvas: null as never, w: 1080, h: 1440, lm, turn: y, role: 'turn', f: c.f, cx: c.cx, cy: c.cy };
  });
  const r = solveFaces(shots, tp);
  assert.ok(r.scale > 0.9 && r.scale < 1.1, `Maßstab ${r.scale}`);
  shots.forEach((s) => assert.ok(s.err! < 3, `Fehler ${s.err}`));
  const ax = fitTurnAxis(shots);
  assert.ok(ax);
  const t = shots.map((s) => turnOf(ax, s.cam!.R));
  assert.ok(Math.abs(Math.abs(t[4] - t[0]) - 100) < 5, `Drehung ${t}`);
});

test('Lücken füllen: bekannte Farbe setzt sich fort', () => {
  const w = 32, h = 32, c = new Float32Array(w * h), k = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < 8) { c[y * w + x] = 0.6; k[y * w + x] = 1; }
  pushPull(c, k, w, h, 1).forEach((v) => assert.ok(Math.abs(v - 0.6) < 0.02));
});

test('Scan: Arme am Kopf werden erkannt, Gesicht und Schultern nicht', async () => {
  const { armArea } = await import('../src/scan/build');
  const n = 256, cam = { f: 1000, cx: 500, cy: 500, R: FRONT, t: [0, 0, 60] } as Parameters<typeof armArea>[1], k = 1000 / 60, s = 34 * k;
  const mask = (on: (x: number, y: number) => boolean) => {
    const skin = new Uint8Array(n * n), m = { x: 500 - s / 2, y: 500 - s / 2, s, hair: skin.slice(), body: skin.slice(), skin };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (on(((i + 0.5) / n - 0.5) * 34, -((j + 0.5) / n - 0.5) * 34)) skin[j * n + i] = 255;
    return m;
  };
  const face = (x: number, y: number) => (x / 7.5) ** 2 + ((y + 3) / 10) ** 2 < 1 || y < -14;
  assert.equal(armArea(mask(face), cam), 0);
  assert.ok(armArea(mask((x, y) => face(x, y) || (Math.abs(x) > 9 && Math.abs(y - 3) < 3)), cam) > 14);
});

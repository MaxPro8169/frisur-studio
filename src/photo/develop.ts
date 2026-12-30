import { Cam, project, yawOf } from '../core/camera';
import { Head, skullRadius } from '../core/head';
import { clamp, lerp, quantile, smooth } from '../core/math';
import { raster } from '../core/raster';
import { cleanSkin, enc, FH, FW, HH, HW, Light, LIN, Masks, SEG, shadeOf, studio } from './base';
import { boxBlur, dilate, guided, pushPull } from './filters';

/** Entwickeln einer Ansicht: Person freistellen, vor den Studio-Hintergrund setzen, alte Haare entfernen. Läuft im Hintergrund-Kern. */
export interface Job {
  /** Foto im festen Format, sRGB */
  rgba: Uint8ClampedArray;
  /** Bereich, in dem das Foto wirklich Bild hat (x0, y0, x1, y1) */
  box: number[];
  cam: Cam;
  /** Lage im Ausgangsfoto: x' = x·k + ox */
  k: number;
  ox: number;
  oy: number;
  mask: Masks;
  low?: Masks;
  /** Belichtungs- und Farbausgleich je Kanal (linear) */
  gain: number[];
  light: Light;
  plate: boolean;
}
export interface Done {
  photo: Uint8ClampedArray;
  plate: Uint8ClampedArray | null;
  hair: Uint8Array;
  skin: Uint8Array;
  body: Uint8Array;
}
const N = HW * HH;

function upMask(m: Masks, a: Uint8Array, k: number, ox: number, oy: number): Float32Array {
  const o = new Float32Array(N), I = new Int32Array(HW), F = new Float32Array(HW);
  for (let x = 0; x < HW; x++) { const u = clamp((((x * 2 + 1 - ox) / k - m.x) / m.s) * SEG - 0.5, 0, SEG - 1.001); I[x] = u | 0; F[x] = u - I[x]; }
  for (let y = 0; y < HH; y++) {
    const v = clamp((((y * 2 + 1 - oy) / k - m.y) / m.s) * SEG - 0.5, 0, SEG - 1.001), j = v | 0, fv = v - j;
    for (let x = 0; x < HW; x++) {
      const fu = F[x], q = j * SEG + I[x];
      o[y * HW + x] = ((a[q] * (1 - fu) + a[q + 1] * fu) * (1 - fv) + (a[q + SEG] * (1 - fu) + a[q + SEG + 1] * fu) * fv) / 255;
    }
  }
  return o;
}

/** Nur was mit dem Kopf zusammenhängt, ohne Löcher */
function connected(a: Float32Array, cam: Cam): Float32Array {
  const m = new Uint8Array(N), st = new Int32Array(N * 2);
  const fill = (seeds: number[], ok: (i: number) => boolean, v: number) => {
    let n = 0;
    for (const s of seeds) if (!m[s] && ok(s)) { m[s] = v; st[n++] = s; }
    while (n) {
      const i = st[--n], x = i % HW;
      if (x > 0 && !m[i - 1] && ok(i - 1)) { m[i - 1] = v; st[n++] = i - 1; }
      if (x < HW - 1 && !m[i + 1] && ok(i + 1)) { m[i + 1] = v; st[n++] = i + 1; }
      if (i >= HW && !m[i - HW] && ok(i - HW)) { m[i - HW] = v; st[n++] = i - HW; }
      if (i < N - HW && !m[i + HW] && ok(i + HW)) { m[i + HW] = v; st[n++] = i + HW; }
    }
  };
  const s: number[] = [];
  for (const p of [[0, 0, 0], [0, -4, 6], [0, 4, 0], [0, -8, 2], [3, 0, 0], [-3, 0, 0]]) { const q = project(cam, p), x = (q[0] / 2) | 0, y = (q[1] / 2) | 0; if (x >= 0 && y >= 0 && x < HW && y < HH) s.push(y * HW + x); }
  fill(s, (i) => a[i] > 0.5, 1);
  const rim: number[] = [];
  for (let x = 0; x < HW; x++) rim.push(x, N - HW + x);
  for (let y = 0; y < HH; y++) rim.push(y * HW, y * HW + HW - 1);
  fill(rim, (i) => m[i] !== 1, 2);
  const o = new Float32Array(N);
  for (let i = 0; i < N; i++) o[i] = m[i] === 2 ? 0 : 1;
  const g = dilate(o, HW, HH, 5);
  // Löcher schließen, Fremdes ausblenden, weiche Kante behalten
  for (let i = 0; i < N; i++) a[i] = m[i] === 0 ? 1 : a[i] * g[i];
  return g;
}

/**
 * Oberkörper ergänzen: Von hinten erkennt das Modell Kleidung oft nur teilweise.
 * Deshalb zusätzlich nach Farbe entscheiden (Kleidung unter dem Hals gegen Hintergrund neben dem Kopf)
 * und unter einer sicheren Schulter bis zum Bildrand auffüllen.
 */
function torso(L: Float32Array, rh: Float32Array, rs: Float32Array, rb: Float32Array, cam: Cam) {
  // Von vorn und halb von der Seite ist das Modell zuverlässig
  if (Math.abs(yawOf(cam.R)) < 68) return;
  const at = (y: number) => { const p = project(cam, [0, y, -2]); return [p[0] / 2, clamp((p[1] / 2) | 0, 0, HH - 1)]; };
  const [cx, yb] = at(-10.5), y1 = at(-17.5)[1], y2 = at(-24)[1], px = cam.f / cam.t[2] / 2, half = px * 4.4, B = 14, C = B + 2;
  const bin = (i: number) => { const q = (v: number) => 1 + Math.min(B - 1, (Math.sqrt(v) * B) | 0); return (q(L[i * 3]) * C + q(L[i * 3 + 1])) * C + q(L[i * 3 + 2]); };
  const F = new Float32Array(C ** 3), G = new Float32Array(C ** 3);
  let nf = 0, ng = 0;
  for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
    const i = y * HW + x;
    if (y > yb && rh[i] < 0.2 && rs[i] < 0.3) {
      const under = y > y1 && y < y2 && Math.abs(x - cx) < half, w = (rb[i] > 0.85 ? 1 : 0) + (under ? 1 : 0);
      if (w) { F[bin(i)] += w; nf += w; }
    }
    // im Bild neben dem Kopf und dort, wo das Modell sicher nichts sieht
    if (y < yb && y % 2 === 0 && rb[i] + rs[i] + rh[i] < 0.06) { G[bin(i)]++; ng++; }
  }
  if (nf > 500 && ng > 500) {
    // Nachbarfächer mitzählen: Licht und Rauschen streuen die Farben
    const P = new Float32Array(C ** 3), sum3 = (A: Float32Array, q: number) => { let v = A[q] * 2; for (const d of [1, C, C * C]) v += A[q - d] + A[q + d]; return v; };
    for (let r = 1; r <= B; r++) for (let g = 1; g <= B; g++) for (let b = 1; b <= B; b++) { const q = (r * C + g) * C + b, f = sum3(F, q) / nf, h = sum3(G, q) / ng; P[q] = f / (f + h + 0.004); }
    const p = new Float32Array(N);
    for (let i = yb * HW; i < N; i++) p[i] = P[bin(i)];
    const sm = boxBlur(p, HW, HH, 3);
    // nur unterhalb einer üblichen Schulterlinie, sonst zählt ein dunkler Stuhl oder eine Jacke an der Wand mit
    const yn = at(-12.5)[1];
    for (let y = yb; y < HH; y++) for (let x = 0; x < HW; x++) {
      const i = y * HW + x, line = yn + Math.max(0, Math.abs(x - cx) - 5.5 * px) * 0.4, t = smooth(0.62, 0.86, sm[i]) * smooth(-px, px, y - line) * Math.max(0, 1 - rh[i] - rs[i]);
      if (t > rb[i]) rb[i] = t;
    }
  }
  const core = boxBlur(rb, HW, HH, 2);
  for (let x = 0; x < HW; x++) for (let y = yb, run = 0, deep = 0; y < HH; y++) {
    const i = y * HW + x;
    // erst nach 1,5 cm sicherer Kleidung am Stück gilt die Spalte als Schulter
    deep = core[i] > 0.6 ? deep + 1 : 0;
    if (deep > 15) run = 1;
    if (run) { const t = Math.max(0, 1 - rh[i] - rs[i]); if (t > rb[i]) rb[i] = t; }
  }
}

export function develop(j: Job, head: Head): Done {
  const d = j.rgba, { cam, box, k: ks, ox, oy } = j;
  // Belichtung angleichen
  if (j.gain.some((g) => Math.abs(g - 1) > 0.004)) {
    const T = j.gain.map((g) => Uint8ClampedArray.from({ length: 256 }, (_, i) => { const v = LIN[i] * g; return enc(v > 0.8 ? 1 - 0.2 * Math.exp((0.8 - v) / 0.2) : v); }));
    for (let i = 0; i < d.length; i += 4) { d[i] = T[0][d[i]]; d[i + 1] = T[1][d[i + 1]]; d[i + 2] = T[2][d[i + 2]]; }
  }
  const L = new Float32Array(N * 3), I = new Float32Array(N);
  for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
    const a = (y * 2 * FW + x * 2) * 4, b = a + 4, c = a + FW * 4, e = c + 4, o = y * HW + x;
    for (let k = 0; k < 3; k++) L[o * 3 + k] = (LIN[d[a + k]] + LIN[d[b + k]] + LIN[d[c + k]] + LIN[d[e + k]]) / 4;
    I[o] = ((d[a] + d[b] + d[c] + d[e]) * 0.3 + (d[a + 1] + d[b + 1] + d[c + 1] + d[e + 1]) * 0.59 + (d[a + 2] + d[b + 2] + d[c + 2] + d[e + 2]) * 0.11) / 1020;
  }

  // ---- Masken auf Bildkanten ziehen
  const up = (ch: 'hair' | 'skin' | 'body') => {
    const a = upMask(j.mask, j.mask[ch], ks, ox, oy);
    if (!j.low) return a;
    // Schultern und Ränder liegen außerhalb des Kopfausschnitts: dort gilt die zweite, weitere Maske
    const b = upMask(j.low, j.low[ch], ks, ox, oy), { x: mx, y: my, s: ms } = j.mask, px = (v: number) => (v * ks + ox) / 2, py = (v: number) => (v * ks + oy) / 2;
    const y0 = py(my + ms * 0.86), y1 = py(my + ms * 0.97), l0 = px(mx + ms * 0.02), l1 = px(mx + ms * 0.08), r0 = px(mx + ms * 0.92), r1 = px(mx + ms * 0.98), t0 = py(j.low.y), t1 = py(j.low.y + ms * 0.1);
    for (let y = 0; y < HH; y++) for (let x = 0, v = smooth(y0, y1, y), t = smooth(t0, t1, y); x < HW; x++) {
      const e = 1 - smooth(l0, l1, x) * (1 - smooth(r0, r1, x)), i = y * HW + x;
      a[i] = lerp(a[i] * (1 - e * (1 - t)), b[i], Math.max(v, e * t));
    }
    return a;
  };
  const rh = up('hair'), rs = up('skin'), rb = up('body'), sum = new Float32Array(N);
  torso(L, rh, rs, rb, cam);
  for (let i = 0; i < N; i++) sum[i] = Math.min(1, rh[i] + rs[i] + rb[i]);
  const hair = guided(I, rh, HW, HH, 7, 4e-4), skin = guided(I, rs, HW, HH, 5, 1e-3), body = guided(I, rb, HW, HH, 6, 1e-3), al = guided(I, sum, HW, HH, 5, 5e-4);
  for (let i = 0; i < N; i++) {
    hair[i] = smooth(0.06, 0.9, hair[i]) * smooth(0, 0.04, rh[i] + 0.02);
    al[i] = Math.max(smooth(0.2, 0.86, al[i]), smooth(0.1, 0.9, hair[i]));
  }
  const own = connected(al, cam);
  for (let i = 0; i < N; i++) hair[i] *= own[i];
  // Wo das Foto zu Ende ist, läuft die Person weich in den Hintergrund aus
  const fx = new Float32Array(HW).fill(1), fy = new Float32Array(HH).fill(1), fade = new Float32Array(N);
  for (let x = 0; x < HW; x++) { if (box[0] > 2) fx[x] *= smooth(0, 44, x * 2 - box[0] - 2); if (box[2] < FW - 2) fx[x] *= smooth(0, 44, box[2] - 3 - x * 2); }
  for (let y = 0; y < HH; y++) { if (box[1] > 2) fy[y] *= smooth(0, 12, y * 2 - box[1] - 2); if (box[3] < FH - 2) fy[y] *= smooth(0, 110, box[3] - 4 - y * 2); }
  for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
    // Büste läuft unten oval aus, wie bei einem Studioporträt
    const i = y * HW + x, v = 1 - smooth(0.82, 1, Math.hypot((x / HW - 0.5) * 1.96, Math.max(0, y / HH - 0.62) / 0.375));
    fade[i] = fx[x] * fy[y] * v; al[i] *= fade[i];
  }

  // ---- Farbe der Kante vom alten Hintergrund befreien (Germer/Forte: weiche Vorder- und Hintergrundschätzung)
  const D = new Float32Array(N * 3), wa = boxBlur(al, HW, HH, 9);
  for (let k = 0; k < 3; k++) {
    const f = new Float32Array(N), b = new Float32Array(N);
    for (let i = 0; i < N; i++) { const v = L[i * 3 + k]; f[i] = v * al[i]; b[i] = v * (1 - al[i]); }
    const mf = boxBlur(f, HW, HH, 9), mb = boxBlur(b, HW, HH, 9);
    for (let i = 0; i < N; i++) {
      const a = al[i];
      if (a < 0.005 || a > 0.985) continue;
      const F = mf[i] / Math.max(wa[i], 1e-4), B = mb[i] / Math.max(1 - wa[i], 1e-4), v = L[i * 3 + k];
      D[i * 3 + k] = clamp(F + a * (v - a * F - (1 - a) * B), 0, 1) - v;
    }
  }
  const S = studio();
  compose(d, al, D, S);
  const q8 = (a: Float32Array) => { const o = new Uint8Array(N); for (let i = 0; i < N; i++) o[i] = clamp(a[i]) * 255; return o; };
  const plate = j.plate ? shave(d, L, hair, skin, body, fade, S, cam, head, j.light) : null;
  return { photo: d, plate, hair: q8(hair), skin: q8(skin), body: q8(body) };
}

/** Bilinear von halber auf volle Auflösung: Stützstelle und Gewicht je Bildspalte/-zeile */
const grid = (n: number, half: number) => { const i = new Int32Array(n), f = new Float32Array(n); for (let x = 0; x < n; x++) { const u = clamp(x / 2 - 0.25, 0, half - 1.001); i[x] = u | 0; f[x] = u - i[x]; } return { i, f }; };
const GX = grid(FW, HW), GY = grid(FH, HH);

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);

/** Person mit Deckung `al` und Kantenfarbe L+D vor den Hintergrund setzen */
function compose(d: Uint8ClampedArray, al: Float32Array, D: Float32Array, S: Float32Array) {
  for (let y = 0; y < FH; y++) {
    const j = GY.i[y] * HW, fv = GY.f[y];
    for (let x = 0; x < FW; x++) {
      const q = j + GX.i[x], fu = GX.f[x], a00 = (1 - fu) * (1 - fv), a10 = fu * (1 - fv), a01 = (1 - fu) * fv, a11 = fu * fv;
      const a = al[q] * a00 + al[q + 1] * a10 + al[q + HW] * a01 + al[q + HW + 1] * a11;
      if (a > 0.992) continue;
      const i = (y * FW + x) * 4, nz = rnd() * 1.4;
      for (let k = 0; k < 3; k++) {
        const s = S[k * N + q];
        let v = s;
        if (a > 0.004) v = clamp(LIN[d[i + k]] + (D[q * 3 + k] * a00 + D[(q + 1) * 3 + k] * a10 + D[(q + HW) * 3 + k] * a01 + D[(q + HW + 1) * 3 + k] * a11)) * a + s * (1 - a);
        d[i + k] = enc(v) + nz;
      }
    }
  }
}

const BROW = [46, 53, 52, 65, 55, 70, 63, 105, 66, 107, 276, 283, 282, 295, 285, 300, 293, 334, 296, 336];

/** Alte Haare entfernen: Kopfhaut aus Stirnfarbe + Raumlicht, dahinter Studio oder Kleidung */
function shave(photo: Uint8ClampedArray, L: Float32Array, hair: Float32Array, skin: Float32Array, body: Float32Array, fade: Float32Array, S: Float32Array, cam: Cam, head: Head, light: Light): Uint8ClampedArray {
  const n = N, b = raster(head, cam, HW, HH, 0.5), f = { hair, skin, body };
  const cover = new Float32Array(n);
  for (let i = 0; i < n; i++) cover[i] = b.Z[i] ? 1 : 0;
  const er = dilate(f.hair, HW, HH, 5), tight = dilate(f.hair, HW, HH, 1), far = dilate(f.hair, HW, HH, 13);
  // Außerhalb des Kopfes großzügiger löschen: feine abstehende Spitzen
  for (let i = 0; i < n; i++) if (!cover[i] && f.skin[i] < 0.3 && f.body[i] < 0.3 && ((i / HW) | 0) < HH * 0.45) er[i] = Math.max(er[i], far[i]);
  const browDist = (x: number, y: number, z: number) => {
    let m = 9;
    for (const q of BROW) m = Math.min(m, Math.hypot(head.lm[q * 3] - x, head.lm[q * 3 + 1] - y, head.lm[q * 3 + 2] - z));
    return m;
  };
  // Stirn und Schläfen: feine Strähnen neben der Maske mit entfernen
  const wide = dilate(f.hair, HW, HH, 11);
  for (let i = 0; i < n; i++) if (cover[i] && b.P[i * 3 + 2] > 0) {
    const x = Math.abs(b.P[i * 3]), y = b.P[i * 3 + 1];
    if (y > 1.6 || (y > -3.5 && x > 4.6 && browDist(b.P[i * 3], y, b.P[i * 3 + 2]) > 0.95 && !(x < 6.3 && y < -0.9))) er[i] = Math.max(er[i], wide[i]);
  }
  // Ohren schützen: dort nur löschen, was wirklich Haar ist
  for (let i = 0; i < n; i++) if (cover[i] && Math.abs(b.P[i * 3]) > 6.4 && b.P[i * 3 + 1] < 1.2 && b.P[i * 3 + 1] > -8 && f.skin[i] > 0.4) er[i] = tight[i];
  for (let i = 0; i < n; i++) if (cover[i] && b.P[i * 3 + 1] < -5 && f.skin[i] > 0.6) er[i] = tight[i];
  // Nacken: die Vorlage kann breiter sein als der echte Hals; Umriss aus der Umgebung fortsetzen
  const kn = new Float32Array(n), sk = new Float32Array(n);
  for (let i = 0; i < n; i++) { kn[i] = er[i] < 0.05 ? 1 : 0; sk[i] = f.skin[i]; }
  const nk = pushPull(sk, kn, HW, HH, 1);
  // Hals nur dort ergänzen, wo er sein kann; Schultern gehören zu Kleidung oder Foto
  const room = new Float32Array(n);
  for (let i = 0; i < n; i++) if (b.Z[i]) { const x = b.P[i * 3], y = b.P[i * 3 + 1], z = b.P[i * 3 + 2]; room[i] = y > -12 || (y > -19 && Math.hypot(x, z + 2) < 5.4) ? 1 : 0; if (y < -7 && Math.hypot(x, z + 2) > lerp(8.2, 5.4, smooth(-7, -11, y))) room[i] = 0; if (!room[i]) cover[i] = 0; }
  // Ohren der Vorlage: wo das Foto das echte Ohr zeigt, dort kein zweites aus Haut dazumalen
  const lobe = new Float32Array(n).fill(1);
  let lobes = false;
  for (const sd of [-1, 1]) {
    const ear: number[] = [];
    let real = 0;
    for (let i = 0; i < n; i++) if (b.Z[i]) {
      const x = b.P[i * 3], y = b.P[i * 3 + 1], z = b.P[i * 3 + 2];
      if (x * sd < 6 || y > 1.5 || y < -7.5 || z < -2.5 || Math.hypot(x, y, z) < skullRadius(head.R, x, y, z) + 0.35) continue;
      ear.push(i);
      if (f.skin[i] > 0.6) real++;
    }
    if (real > ear.length * 0.35) for (const i of ear) if (f.skin[i] < 0.75) { lobe[i] = 0; lobes = true; }
  }
  // Kopfumriss und Schattierung hinter dem Ohr aus der Umgebung fortsetzen
  if (lobes) { const c = pushPull(cover, lobe, HW, HH, 1); for (let i = 0; i < n; i++) if (!lobe[i]) cover[i] = smooth(0.4, 0.6, c[i]); }
  const near = dilate(room, HW, HH, 3);
  const y0 = project(cam, [0, -4.5, -2])[1] / 2, y1 = project(cam, [0, -7, -2])[1] / 2;
  for (let y = Math.max(0, y0 | 0); y < HH; y++) for (let x = 0; x < HW; x++) {
    const i = y * HW + x, t = smooth(y0, y1, y), k = smooth(0.3, 0.6, nk[i]) * near[i];
    if (cover[i] || nk[i] > 0.3) cover[i] = lerp(cover[i], k, b.P[i * 3 + 2] > 3 && b.Z[i] ? 0 : t);
  }
  const erase = boxBlur(er, HW, HH, 3);
  napeLine(cover, f, erase, cam);
  // 1) Haut: Verhältnis Foto/Schattierung an bekannten Stellen, auf den Haarbereich ausgedehnt
  const shade = new Float32Array(n).fill(0.72), ratio = new Float32Array(n * 3), wk = new Float32Array(n), er2 = dilate(er, HW, HH, 4);
  let known = 0;
  for (let i = 0; i < n; i++) {
    if (!b.Z[i]) continue;
    const l = Math.hypot(b.N[i * 3], b.N[i * 3 + 1], b.N[i * 3 + 2]) || 1;
    shade[i] = shadeOf(light, b.N[i * 3] / l, b.N[i * 3 + 1] / l, b.N[i * 3 + 2] / l);
    const front = -b.N[i * 3 + 2] / l;
    if (f.skin[i] > 0.8 && er2[i] < 0.06 && front > 0.2 && cleanSkin(b.P[i * 3 + 1], b.P[i * 3 + 2])) {
      wk[i] = 0.2 + front;
      known++;
      for (let k = 0; k < 3; k++) ratio[i * 3 + k] = L[i * 3 + k] / shade[i];
    }
  }
  { const c = pushPull(shade, Float32Array.from(b.Z, (v) => (v ? 1 : 0)), HW, HH, 1); for (let i = 0; i < n; i++) if (!b.Z[i]) shade[i] = c[i]; }
  if (lobes) { const w = lobe.map((v, i) => (b.Z[i] ? v : 0)), c = pushPull(shade, w, HW, HH, 1); for (let i = 0; i < n; i++) if (!lobe[i]) { shade[i] = c[i]; wk[i] = 0; } }
  const lum = (r: ArrayLike<number>, i = 0) => 0.25 * r[i] + 0.65 * r[i + 1] + 0.1 * r[i + 2];
  // Ausreißer (Schatten unter Haaren, Glanz) dämpfen
  const ls: number[] = [];
  for (let i = 0; i < n; i += 7) if (wk[i]) ls.push(lum(ratio, i * 3));
  const mid = known > 300 ? quantile(ls, 0.55) : lum(light.skin), lo = mid * 0.62, hi = mid * 1.4;
  for (let i = 0; i < n; i++) {
    if (!wk[i]) continue;
    const v = lum(ratio, i * 3), t = clamp(v, lo, hi) / v;
    if (v < lo * 0.8 || v > hi * 1.3) { wk[i] = 0; continue; }
    for (let k = 0; k < 3; k++) ratio[i * 3 + k] *= t;
  }
  const mean = light.skin.map((v) => (v / lum(light.skin)) * mid);
  // schwacher Halt an der mittleren Hautfarbe, damit große Flächen nicht wegdriften
  for (let y = 4; y < HH; y += 24) for (let x = 4; x < HW; x += 24) {
    const i = y * HW + x;
    if (!wk[i]) { wk[i] = 0.06; for (let k = 0; k < 3; k++) ratio[i * 3 + k] = mean[k]; }
  }
  for (let i = 0; i < n; i++) wk[i] = Math.min(1, wk[i]);
  const rf = pushPull(ratio, wk, HW, HH, 3);
  // Kopfhaut hat den Ton der Stirn, nicht den geröteter Wangen
  const fh = [0, 0, 0];
  let nf = 0;
  for (let i = 0; i < n; i++) if (wk[i] > 0.1 && b.Z[i] && b.P[i * 3 + 1] > 0.9 && b.P[i * 3 + 2] > 3) { nf++; for (let k = 0; k < 3; k++) fh[k] += ratio[i * 3 + k]; }
  const tone = nf > 150 ? fh.map((v) => v / lum(fh)) : null;
  for (let i = 0; i < n; i++) { const l = lum(rf, i * 3); for (let k = 0; k < 3; k++) rf[i * 3 + k] = lerp(tone ? lerp(rf[i * 3 + k], l * tone[k], 0.75) : rf[i * 3 + k], l, 0.13); }
  const soft = [0, 1, 2].map((k) => { const c = new Float32Array(n); for (let i = 0; i < n; i++) c[i] = rf[i * 3 + k]; return boxBlur(boxBlur(c, HW, HH, 6), HW, HH, 6); });
  // Naht: Am Rand zur echten Haut muss die ergänzte Haut genau passen; der Rest-Unterschied läuft nach innen aus
  const gap = new Float32Array(n * 3), gw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!b.Z[i] || erase[i] > 0.015 || f.skin[i] < 0.85 || -b.N[i * 3 + 2] < 0.12 * Math.hypot(b.N[i * 3], b.N[i * 3 + 1], b.N[i * 3 + 2])) continue;
    gw[i] = 1;
    for (let k = 0; k < 3; k++) { const q = soft[k][i] * shade[i]; gap[i * 3 + k] = clamp(L[i * 3 + k] - q, -0.4 * q, 0.35 * q); }
  }
  const run = pushPull(gap, gw, HW, HH, 3), by = boxBlur(boxBlur(gw, HW, HH, 13), HW, HH, 13);
  // 2) Hinter den Haaren: Studio; nur wo lange Haare auf den Schultern lagen, die Kleidung fortsetzen
  const out = [0, 1, 2].map((k) => { const c = new Float32Array(n), q = k * n; for (let i = 0; i < n; i++) c[i] = S[q + i]; return c; });
  const yn = project(cam, [0, -10.5, -2])[1] / 2;
  let low = 0;
  for (let i = Math.max(0, yn | 0) * HW; i < n; i++) if (f.hair[i] > 0.5) low++;
  if (low > 250) {
    const bw = new Float32Array(n), cw = new Float32Array(n), er3 = dilate(er, HW, HH, 6), cov2 = dilate(cover, HW, HH, 3);
    let nc = 0;
    for (let i = 0; i < n; i++) { bw[i] = er3[i] < 0.04 && !cov2[i] && f.skin[i] < 0.15 ? 1 : 0; if (bw[i] && f.body[i] > 0.75) { cw[i] = 1; nc++; } }
    if (nc > 400) {
      const cl = pushPull(L, cw, HW, HH, 3), which = boxBlur(pushPull(f.body, bw, HW, HH, 1), HW, HH, 2), sl = shoulders(f, er, cam);
      for (let i = 0; i < n; i++) { const t = Math.max(smooth(0.42, 0.62, which[i]), smooth(-3, 3, ((i / HW) | 0) - sl[i % HW])) * fade[i]; if (t) for (let k = 0; k < 3; k++) out[k][i] = lerp(out[k][i], cl[i * 3 + k], t); }
    }
  }
  const cs = boxBlur(cover, HW, HH, 1);
  // 3) In voller Auflösung zusammensetzen, Bildrauschen des Fotos nachahmen
  const d = photo.slice(), amp = noiseLevel(d, skin);
  for (let k = 0; k < 3; k++) { const o = out[k], c = soft[k]; for (let i = 0; i < n; i++) { const t = cs[i] * fade[i]; o[i] = o[i] * (1 - t) + Math.max(0, c[i] * shade[i] + run[i * 3 + k] * smooth(0, 0.3, by[i])) * t; } }
  const [O0, O1, O2] = out;
  for (let y = 0; y < FH; y++) {
    const j = GY.i[y] * HW, fv = GY.f[y];
    for (let x = 0; x < FW; x++) {
      const q = j + GX.i[x], fu = GX.f[x], a00 = (1 - fu) * (1 - fv), a10 = fu * (1 - fv), a01 = (1 - fu) * fv, a11 = fu * fv;
      const e = smooth(0.02, 0.4, erase[q] * a00 + erase[q + 1] * a10 + erase[q + HW] * a01 + erase[q + HW + 1] * a11);
      if (e <= 0) continue;
      const i = (y * FW + x) * 4, nz = rnd() * amp * (cs[q] > 0.5 ? 1 : 0.2);
      d[i] = d[i] * (1 - e) + (enc(O0[q] * a00 + O0[q + 1] * a10 + O0[q + HW] * a01 + O0[q + HW + 1] * a11) + nz) * e;
      d[i + 1] = d[i + 1] * (1 - e) + (enc(O1[q] * a00 + O1[q + 1] * a10 + O1[q + HW] * a01 + O1[q + HW + 1] * a11) + nz) * e;
      d[i + 2] = d[i + 2] * (1 - e) + (enc(O2[q] * a00 + O2[q + 1] * a10 + O2[q + HW] * a01 + O2[q + HW + 1] * a11) + nz) * e;
    }
  }
  return d;
}

/**
 * Unter den Haaren endet die Kopfvorlage oft schmaler, als der echte Hals darunter weitergeht.
 * Statt einer Stufe läuft der Umriss vom Hals schräg nach oben in den Hinterkopf ein.
 */
function napeLine(cover: Float32Array, f: { skin: Float32Array; body: Float32Array }, erase: Float32Array, cam: Cam) {
  const px = cam.f / cam.t[2] / 2, at = (x: number, y: number, z: number) => { const p = project(cam, [x, y, z]); return [p[0] / 2, p[1] / 2]; };
  const c = at(0, -9, -1), back = at(0, -9, -8), dx = (back[0] - c[0]) / px, rear = Math.cos((yawOf(cam.R) * Math.PI) / 180) < -0.35;
  const top = Math.max(2, at(0, -2.5, -8)[1] | 0), end = Math.min(HH - 2, at(0, -13, -4)[1] | 0);
  const up = at(0, -4, -1);
  for (const sd of [-1, 1]) {
    if (!rear && dx * sd < 3.5) continue;
    const R = new Float32Array(HH), mid = (y: number) => Math.round(lerp(c[0], up[0], clamp((c[1] - y) / (5 * px))));
    let reach = 0;
    for (let y = end; y > top; y--) {
      const x0 = mid(y), on = (x: number) => { const i = y * HW + x; return Math.max(cover[i], (1 - erase[i]) * Math.min(1, f.skin[i] + f.body[i])) > 0.5; };
      let e = 0;
      while (x0 + sd * e > 1 && x0 + sd * e < HW - 2 && e < 13 * px && on(x0 + sd * e)) e++;
      // Schulter: hier beginnt der Hals noch nicht
      if (e > 8.6 * px && !reach) continue;
      reach = Math.max(e, Math.min(reach - (rear ? 0.1 : 0.3), e + (rear ? 4 : 2.6) * px));
      R[y] = reach;
    }
    // auch der Hinterkopf läuft nach unten höchstens schräg ein, ohne Zacken
    for (let y = top + 2; y <= end; y++) if (R[y]) R[y] = Math.max(R[y], R[y - 1] - 1.2);
    // bis zu dieser Linie ist überall Haut, auch wo die Vorlage lückenhaft oder halb durchsichtig ist
    for (let y = top + 1; y <= end; y++) for (let q = 0, x0 = mid(y); q < R[y]; q++) { const i = y * HW + x0 + sd * q; cover[i] = Math.max(cover[i], clamp(R[y] - q)); }
  }
}

/** Schulterlinie je Bildspalte: sichtbar gemessen, hinter langen Haaren vom Halsansatz aus ergänzt */
function shoulders(f: { hair: Float32Array; body: Float32Array }, er: Float32Array, cam: Cam): Float32Array {
  const o = new Float32Array(HW).fill(HH), k = cam.f / cam.t[2] / 2, q = project(cam, [0, -15, -2]), nx = q[0] / 2, ny = q[1] / 2;
  for (const sd of [-1, 1]) {
    const x0 = Math.round(nx + sd * 5.5 * k);
    let kx = -1, ky = 0;
    for (let x = x0; x >= 2 && x < HW - 2 && kx < 0; x += sd) for (let y = Math.max(8, Math.round(ny - 3 * k)); y < HH; y++) {
      const i = y * HW + x;
      if (f.hair[i] > 0.3 || er[i] > 0.05) break;
      if (f.body[i] > 0.6) { if (f.hair[i - 6 * HW] < 0.1) { kx = x; ky = y; } break; }
    }
    if (kx < 0) { kx = x0 + sd * 16 * k; ky = ny + 6 * k; }
    for (let x = Math.round(nx); x >= 0 && x < HW && (kx - x) * sd >= 0; x += sd) { const t = clamp(((x - x0) * sd) / Math.max(1, Math.abs(kx - x0))); o[x] = lerp(ny, ky, t); }
    if (sd < 0 ? kx < 0 : kx > HW) continue;
    for (let x = Math.round(kx); x >= 0 && x < HW; x += sd) if (o[x] === HH) o[x] = ky + 40;
  }
  return o;
}

function noiseLevel(d: Uint8ClampedArray, skin: Float32Array): number {
  const a: number[] = [];
  for (let y = 9; y < HH; y += 7) for (let x = 5; x < HW - 2; x += 7) if (skin[y * HW + x] > 0.9) { const i = (y * 2 * FW + x * 2) * 4; a.push(Math.abs(d[i + 1] - d[i + 5])); }
  return a.length > 30 ? clamp(quantile(a, 0.5) * 2.2, 0.8, 9) : 2;
}

import { expRot, M3, mul3, mv3, solve, V3 } from './math';

/**
 * Lochkamera. Kopfkoordinaten: cm, x = linke Kopfseite der Person (im Bild rechts), y oben, z Blickrichtung.
 * Kamerakoordinaten: x rechts, y unten, z vom Betrachter weg.
 */
export interface Cam {
  f: number;
  cx: number;
  cy: number;
  R: M3;
  t: V3;
}

export const FRONT: M3 = [1, 0, 0, 0, -1, 0, 0, 0, -1];

/** Typische Brennweite von Handy-/Webcams in Pixeln */
export const focal = (w: number, h: number) => 0.92 * Math.max(w, h);

export function project(c: Cam, p: ArrayLike<number>): V3 {
  const q = mv3(c.R, p), z = Math.max(1, q[2] + c.t[2]);
  return [(c.f * (q[0] + c.t[0])) / z + c.cx, (c.f * (q[1] + c.t[1])) / z + c.cy, z];
}

/** Richtung vom Kopf zur Kamera in Kopfkoordinaten (Kameraposition) */
export function camPos(c: Cam): V3 {
  const { R, t } = c;
  return [-(R[0] * t[0] + R[3] * t[1] + R[6] * t[2]), -(R[1] * t[0] + R[4] * t[1] + R[7] * t[2]), -(R[2] * t[0] + R[5] * t[1] + R[8] * t[2])];
}

/** Drehwinkel des Kopfes gegenüber der Kamera in Grad: 0 = frontal, + = Blick nach Bild rechts */
export const yawOf = (R: M3) => (Math.atan2(R[2], -R[8]) * 180) / Math.PI;
export const pitchOf = (R: M3) => (Math.asin(Math.max(-1, Math.min(1, R[5]))) * 180) / Math.PI;

/**
 * Pose aus 2D–3D-Punkten: gedämpftes Gauß-Newton mit robuster Gewichtung.
 * uv: Pixel (x,y je Punkt), w: Gewicht je Punkt.
 */
export function pnp(P: Float32Array, uv: Float32Array, w: ArrayLike<number>, c0: Cam, iters = 12, huber = 3): { cam: Cam; err: number } {
  let R = c0.R, t: V3 = [...c0.t];
  const n = P.length / 3, { f, cx, cy } = c0;
  let err = 0, lam = 1e-3, last = Infinity;
  for (let it = 0; it < iters; it++) {
    const H = new Float64Array(36), g = new Float64Array(6);
    let e2 = 0, ws = 0;
    for (let i = 0; i < n; i++) {
      if (!(w[i] > 0)) continue;
      const q = mv3(R, [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]]);
      const X = q[0] + t[0], Y = q[1] + t[1], Z = Math.max(1, q[2] + t[2]), iz = 1 / Z;
      const ru = f * X * iz + cx - uv[i * 2], rv = f * Y * iz + cy - uv[i * 2 + 1];
      const r = Math.hypot(ru, rv), k = w[i] * (r > huber ? huber / r : 1);
      e2 += k * r * r;
      ws += k;
      // d(u)/d(X,Y,Z) und d(XYZ)/d(rot) = -[q]x
      const a = [f * iz, 0, -f * X * iz * iz], b = [0, f * iz, -f * Y * iz * iz];
      const ju = [a[1] * -q[2] + a[2] * q[1], a[0] * q[2] - a[2] * q[0], -a[0] * q[1] + a[1] * q[0], ...a];
      const jv = [b[1] * -q[2] + b[2] * q[1], b[0] * q[2] - b[2] * q[0], -b[0] * q[1] + b[1] * q[0], ...b];
      for (let r1 = 0; r1 < 6; r1++) {
        g[r1] -= k * (ju[r1] * ru + jv[r1] * rv);
        for (let c = 0; c < 6; c++) H[r1 * 6 + c] += k * (ju[r1] * ju[c] + jv[r1] * jv[c]);
      }
    }
    err = Math.sqrt(e2 / Math.max(ws, 1e-6));
    if (Math.abs(last - err) < 1e-5) break;
    last = err;
    for (let i = 0; i < 6; i++) H[i * 7] *= 1 + lam;
    const d = solve(H, g, 6);
    R = mul3(expRot(d), R);
    t = [t[0] + d[3], t[1] + d[4], t[2] + d[5]];
    lam *= 0.5;
  }
  return { cam: { f, cx, cy, R, t }, err };
}

/** Grobe Startpose aus Punktwolke + Bildpunkten (skalierte Orthografie über mehrere Startdrehungen) */
export function initPose(P: Float32Array, uv: Float32Array, w: ArrayLike<number>, f: number, cx: number, cy: number, yaws = [0, 40, -40, 70, -70]): { cam: Cam; err: number } {
  const n = P.length / 3;
  let mu = 0, mv = 0, W = 0, spread = 0, sp3 = 0;
  const m: V3 = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    W += w[i];
    mu += w[i] * uv[i * 2];
    mv += w[i] * uv[i * 2 + 1];
    for (let k = 0; k < 3; k++) m[k] += w[i] * P[i * 3 + k];
  }
  mu /= W; mv /= W;
  for (let k = 0; k < 3; k++) m[k] /= W;
  for (let i = 0; i < n; i++) {
    spread += w[i] * (uv[i * 2 + 1] - mv) ** 2;
    sp3 += w[i] * (P[i * 3 + 1] - m[1]) ** 2;
  }
  const s = Math.sqrt(spread / Math.max(sp3, 1e-6)), Z = f / Math.max(s, 1e-3);
  let best: { cam: Cam; err: number } | null = null;
  for (const y of yaws) {
    const R = mul3(FRONT, expRot([0, (y * Math.PI) / 180, 0]));
    const q = mv3(R, m);
    const t: V3 = [((mu - cx) * Z) / f - q[0], ((mv - cy) * Z) / f - q[1], Z - q[2]];
    const r = pnp(P, uv, w, { f, cx, cy, R, t }, 25, 8);
    if (!best || r.err < best.err) best = r;
  }
  return best!;
}

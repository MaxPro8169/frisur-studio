import { Cam, project } from './camera';
import { Head } from './head';

/** Kopfposition und Kamera-Normale je Bildpunkt (für Hautschattierung und Zuordnung Foto ↔ Kopf) */
export interface GBuf {
  w: number;
  h: number;
  /** Kopfkoordinaten xyz */
  P: Float32Array;
  /** Normale in Kamerakoordinaten */
  N: Float32Array;
  /** Tiefe, 0 = kein Kopf */
  Z: Float32Array;
}

export function raster(head: Head, cam: Cam, w: number, h: number, scale: number): GBuf {
  const n = head.V.length / 3, S = new Float32Array(n * 3), NC = new Float32Array(n * 3), R = cam.R;
  for (let i = 0; i < n; i++) {
    const a = i * 3, p = project(cam, [head.V[a], head.V[a + 1], head.V[a + 2]]);
    S[a] = p[0] * scale; S[a + 1] = p[1] * scale; S[a + 2] = 1 / p[2];
    for (let k = 0; k < 3; k++) NC[a + k] = R[k * 3] * head.N[a] + R[k * 3 + 1] * head.N[a + 1] + R[k * 3 + 2] * head.N[a + 2];
  }
  const P = new Float32Array(w * h * 3), N = new Float32Array(w * h * 3), Z = new Float32Array(w * h), F = head.F, V = head.V;
  for (let t = 0; t < F.length; t += 3) {
    const a = F[t] * 3, b = F[t + 1] * 3, c = F[t + 2] * 3;
    const x0 = S[a], y0 = S[a + 1], x1 = S[b], y1 = S[b + 1], x2 = S[c], y2 = S[c + 1];
    const ar = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
    if (ar >= 0) continue; // Rückseite (y zeigt nach unten)
    const l = Math.max(0, Math.ceil(Math.min(x0, x1, x2) - 0.5)), r = Math.min(w - 1, Math.floor(Math.max(x0, x1, x2) - 0.5));
    const o = Math.max(0, Math.ceil(Math.min(y0, y1, y2) - 0.5)), u = Math.min(h - 1, Math.floor(Math.max(y0, y1, y2) - 0.5));
    for (let y = o; y <= u; y++) for (let x = l; x <= r; x++) {
      const px = x + 0.5, py = y + 0.5;
      const wb = ((px - x0) * (y2 - y0) - (x2 - x0) * (py - y0)) / ar, wc = ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0)) / ar, wa = 1 - wb - wc;
      if (wa < -1e-4 || wb < -1e-4 || wc < -1e-4) continue;
      const iz = wa * S[a + 2] + wb * S[b + 2] + wc * S[c + 2], k = y * w + x;
      if (Z[k] && 1 / iz >= Z[k]) continue;
      Z[k] = 1 / iz;
      for (let q = 0; q < 3; q++) {
        P[k * 3 + q] = wa * V[a + q] + wb * V[b + q] + wc * V[c + q];
        N[k * 3 + q] = wa * NC[a + q] + wb * NC[b + q] + wc * NC[c + q];
      }
    }
  }
  return { w, h, P, N, Z };
}

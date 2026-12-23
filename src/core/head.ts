import { clamp, dot, smooth, V3 } from './math';

/** Kopfvorlage (Schädel, Gesicht, Ohren, Hals) aus einem echten 3D-Kopfscan, Einheit cm, Ursprung = Schädelmitte */
export interface Template {
  V: Float32Array;
  F: Uint16Array;
  /** Position der 478 Gesichtslandmarken auf der Vorlage */
  A: Float32Array;
}

export function parseTemplate(buf: ArrayBuffer): Template {
  const [nv, nf, na] = new Uint32Array(buf, 0, 3);
  const q = new Int16Array(buf, 12, (nv + na) * 3);
  const V = new Float32Array(nv * 3), A = new Float32Array(na * 3);
  for (let i = 0; i < V.length; i++) V[i] = q[i] / 2000;
  for (let i = 0; i < A.length; i++) A[i] = q[V.length + i] / 2000;
  return { V, A, F: new Uint16Array(buf.slice(12 + q.byteLength), 0, nf * 3) };
}

export interface SkullParams {
  /** Breite, Höhe, Tiefe hinten — Faktoren relativ zur Vorlage */
  w: number;
  h: number;
  d: number;
}

export const MAP_W = 128;
export const MAP_H = 64;

export interface Head {
  V: Float32Array;
  N: Float32Array;
  F: Uint16Array;
  lm: Float32Array;
  skull: SkullParams;
  /** Abstand Schädelmitte → Haut (ohne Ohren) über Azimut × Polarwinkel */
  R: Float32Array;
  /** Fixpunkte für den Haaransatz */
  ear: { top: number; bottom: number; front: number; back: number; x: number };
}

export function normals(V: Float32Array, F: ArrayLike<number>): Float32Array {
  const N = new Float32Array(V.length);
  for (let i = 0; i < F.length; i += 3) {
    const a = F[i] * 3, b = F[i + 1] * 3, c = F[i + 2] * 3;
    const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2];
    const vx = V[c] - V[a], vy = V[c + 1] - V[a + 1], vz = V[c + 2] - V[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) N[p + k] += n[k];
  }
  for (let i = 0; i < N.length; i += 3) {
    const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
    N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
  }
  return N;
}

/** Schädelform anpassen: wirkt nur oberhalb/hinter dem Gesicht, damit das Gesicht unverändert bleibt */
export function skullWarp(x: number, y: number, z: number, s: SkullParams): V3 {
  const up = smooth(-3, 4, y), back = smooth(5, -4, z);
  const k = Math.max(up * 0.6, back) * smooth(-14, -4, y);
  return [x * (1 + (s.w - 1) * Math.max(k, up)), y > 0 ? y * (1 + (s.h - 1) * smooth(0, 5, y)) : y, z < 3 ? 3 + (z - 3) * (1 + (s.d - 1) * smooth(3, -4, z) * smooth(-16, -6, y)) : z];
}

/** Vorlage auf die gemessenen Landmarken ziehen (weiche radiale Basisfunktionen, zwei Stufen) */
export function fitHead(tp: Template, U: Float32Array | null, scale: number, skull: SkullParams = { w: 1, h: 1, d: 1 }): Head {
  const nv = tp.V.length / 3, V = new Float32Array(tp.V.length), na = tp.A.length / 3;
  const A = new Float32Array(tp.A.length);
  for (let i = 0; i < V.length; i++) V[i] = tp.V[i] * scale;
  for (let i = 0; i < A.length; i++) A[i] = tp.A[i] * scale;
  if (U) {
    for (const [sig, eps, step] of [[4.5, 0.6, 5], [1.5, 0.35, 1]] as const) {
      const idx: number[] = [], D: number[] = [];
      for (let i = 0; i < na; i += step) {
        idx.push(i);
        D.push(U[i * 3] - A[i * 3], U[i * 3 + 1] - A[i * 3 + 1], U[i * 3 + 2] - A[i * 3 + 2]);
      }
      const P0 = Float32Array.from(idx.flatMap((i) => [A[i * 3], A[i * 3 + 1], A[i * 3 + 2]]));
      const g = 1 / (2 * sig * sig), cut = (3 * sig) ** 2;
      const move = (X: Float32Array, n: number) => {
        for (let v = 0; v < n; v++) {
          let w = eps, dx = 0, dy = 0, dz = 0;
          const x = X[v * 3], y = X[v * 3 + 1], z = X[v * 3 + 2];
          for (let j = 0; j < idx.length; j++) {
            const a = x - P0[j * 3], b = y - P0[j * 3 + 1], c = z - P0[j * 3 + 2], r2 = a * a + b * b + c * c;
            if (r2 > cut) continue;
            const k = Math.exp(-r2 * g);
            w += k; dx += k * D[j * 3]; dy += k * D[j * 3 + 1]; dz += k * D[j * 3 + 2];
          }
          X[v * 3] += dx / w; X[v * 3 + 1] += dy / w; X[v * 3 + 2] += dz / w;
        }
      };
      move(V, nv);
      move(A, na);
    }
  }
  for (let i = 0; i < V.length; i += 3) [V[i], V[i + 1], V[i + 2]] = skullWarp(V[i], V[i + 1], V[i + 2], skull);
  const N = normals(V, tp.F);
  let top = -99, bottom = 99, front = -99, back = 99, ex = 0;
  for (let i = 0; i < V.length; i += 3) {
    // Ohrmuschel: seitlich weiter außen als der Schädel in dieser Höhe
    if (Math.abs(V[i]) > 8.05 * scale * skull.w && V[i + 1] < 1.5 * scale && V[i + 1] > -8 * scale) {
      top = Math.max(top, V[i + 1]); bottom = Math.min(bottom, V[i + 1]);
      front = Math.max(front, V[i + 2]); back = Math.min(back, V[i + 2]);
      ex = Math.max(ex, Math.abs(V[i]));
    }
  }
  return { V, N, F: tp.F, lm: A, skull, R: radialMap(V, tp.F), ear: { top, bottom, front, back, x: ex } };
}

/** Radiale Karte: erster Treffer von innen = Schädelhaut unter der Ohrmuschel */
function radialMap(V: Float32Array, F: Uint16Array): Float32Array {
  const R = new Float32Array(MAP_W * MAP_H).fill(1e3);
  for (let i = 0; i < F.length; i += 3) {
    const a = F[i] * 3, b = F[i + 1] * 3, c = F[i + 2] * 3;
    const e1: V3 = [V[b] - V[a], V[b + 1] - V[a + 1], V[b + 2] - V[a + 2]], e2: V3 = [V[c] - V[a], V[c + 1] - V[a + 1], V[c + 2] - V[a + 2]];
    const n: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const d0 = V[a] * n[0] + V[a + 1] * n[1] + V[a + 2] * n[2];
    if (d0 <= 0) continue; // Rückseiten (Ohrinnenseite)
    // Winkelbereich des Dreiecks
    let pa = 0, p0 = 9, p1 = -9, t0 = 9, t1 = -9;
    [a, b, c].forEach((q, k) => {
      const l = Math.hypot(V[q], V[q + 1], V[q + 2]), th = Math.acos(clamp(V[q + 1] / l, -1, 1));
      let ph = Math.atan2(V[q], V[q + 2]);
      if (k === 0) pa = ph;
      else if (ph - pa > Math.PI) ph -= 2 * Math.PI;
      else if (pa - ph > Math.PI) ph += 2 * Math.PI;
      p0 = Math.min(p0, ph); p1 = Math.max(p1, ph); t0 = Math.min(t0, th); t1 = Math.max(t1, th);
    });
    if (t0 < 0.12) { p0 = -Math.PI; p1 = Math.PI; t0 = 0; }
    for (let j = Math.max(0, Math.floor((t0 / Math.PI) * MAP_H - 0.5)); j <= Math.min(MAP_H - 1, Math.ceil((t1 / Math.PI) * MAP_H - 0.5)); j++)
      for (let q = Math.floor((p0 / (2 * Math.PI)) * MAP_W); q <= Math.ceil((p1 / (2 * Math.PI)) * MAP_W); q++) {
        const th = ((j + 0.5) / MAP_H) * Math.PI, ph = (q / MAP_W) * 2 * Math.PI;
        const d: V3 = [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];
        const dn = dot(d, n);
        if (dn < 1e-9) continue;
        const r = d0 / dn, x = d[0] * r - V[a], y = d[1] * r - V[a + 1], z = d[2] * r - V[a + 2];
        const d11 = dot(e1, e1), d12 = dot(e1, e2), d22 = dot(e2, e2), dp1 = x * e1[0] + y * e1[1] + z * e1[2], dp2 = x * e2[0] + y * e2[1] + z * e2[2];
        const D = d11 * d22 - d12 * d12 || 1e-9, u = (d22 * dp1 - d12 * dp2) / D, v = (d11 * dp2 - d12 * dp1) / D;
        if (u < -0.02 || v < -0.02 || u + v > 1.02) continue;
        const k = j * MAP_W + ((q % MAP_W) + MAP_W) % MAP_W;
        if (r < R[k]) R[k] = r;
      }
  }
  // Lücken füllen, dann leicht glätten (Gehörgang o. Ä. ausbügeln)
  for (let pass = 0; pass < 40; pass++) {
    let open = 0;
    for (let k = 0; k < R.length; k++) {
      if (R[k] < 1e3) continue;
      const j = (k / MAP_W) | 0, i = k % MAP_W;
      let s = 0, n = 0;
      for (const [q, w] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
        if (w < 0 || w >= MAP_H) continue;
        const r = R[w * MAP_W + ((q + MAP_W) % MAP_W)];
        if (r < 1e3) { s += r; n++; }
      }
      if (n) R[k] = s / n; else open++;
    }
    if (!open) break;
  }
  const S = R.slice();
  for (let j = 0; j < MAP_H; j++) for (let i = 0; i < MAP_W; i++) {
    const win: number[] = [];
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) win.push(R[clamp(j + b, 0, MAP_H - 1) * MAP_W + ((i + a + MAP_W) % MAP_W)]);
    S[j * MAP_W + i] = win.sort((x, y) => x - y)[4];
  }
  return S;
}

/** Schädelradius in Richtung (x,y,z) — bilinear aus der Karte */
export function skullRadius(R: Float32Array, x: number, y: number, z: number): number {
  const l = Math.sqrt(x * x + y * y + z * z) || 1;
  const u = (Math.atan2(x, z) / (2 * Math.PI) + 1) * MAP_W, v = clamp((Math.acos(clamp(y / l, -1, 1)) / Math.PI) * MAP_H - 0.5, 0, MAP_H - 1.001);
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, i0 = i % MAP_W, i1 = (i + 1) % MAP_W;
  const a = j * MAP_W, b = a + MAP_W;
  return (R[a + i0] * (1 - fu) + R[a + i1] * fu) * (1 - fv) + (R[b + i0] * (1 - fu) + R[b + i1] * fu) * fv;
}

/** Punkt + Normale auf dem Schädel für Azimut (Grad, 0 = vorn, + = linke Kopfseite) und Höhenwinkel (Grad) */
export function skullPoint(R: Float32Array, az: number, el: number): { p: V3; n: V3 } {
  const at = (a: number, e: number): V3 => {
    const ra = (a * Math.PI) / 180, re = (e * Math.PI) / 180, d: V3 = [Math.cos(re) * Math.sin(ra), Math.sin(re), Math.cos(re) * Math.cos(ra)], r = skullRadius(R, ...d);
    return [d[0] * r, d[1] * r, d[2] * r];
  };
  const p = at(az, el), h = 3;
  const d: V3 = [p[0], p[1], p[2]];
  // Tangenten über eine robuste lokale Basis (auch am Scheitelpunkt stabil)
  const l = Math.hypot(...d), e: V3 = [d[0] / l, d[1] / l, d[2] / l];
  const ref: V3 = Math.abs(e[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const tx: V3 = [ref[1] * e[2] - ref[2] * e[1], ref[2] * e[0] - ref[0] * e[2], ref[0] * e[1] - ref[1] * e[0]], tl = Math.hypot(...tx);
  const a: V3 = [tx[0] / tl, tx[1] / tl, tx[2] / tl], b: V3 = [e[1] * a[2] - e[2] * a[1], e[2] * a[0] - e[0] * a[2], e[0] * a[1] - e[1] * a[0]];
  const s = Math.tan((h * Math.PI) / 180);
  const pt = (q: V3, k: number): V3 => {
    const v: V3 = [e[0] + q[0] * k, e[1] + q[1] * k, e[2] + q[2] * k], m = Math.hypot(...v), r = skullRadius(R, ...v);
    return [(v[0] / m) * r, (v[1] / m) * r, (v[2] / m) * r];
  };
  const p1 = pt(a, s), p2 = pt(a, -s), p3 = pt(b, s), p4 = pt(b, -s);
  const u: V3 = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]], v: V3 = [p3[0] - p4[0], p3[1] - p4[1], p3[2] - p4[2]];
  let n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const nl = Math.hypot(...n) || 1, sg = dot(n, e) < 0 ? -1 : 1;
  n = [(n[0] / nl) * sg, (n[1] / nl) * sg, (n[2] / nl) * sg];
  return { p, n };
}

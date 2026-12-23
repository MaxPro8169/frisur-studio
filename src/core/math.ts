/** Kleine Vektor-/Matrix-Werkzeuge. Matrizen 3×3 zeilenweise als number[9]. */
export type V3 = [number, number, number];
export type M3 = number[];

export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a || 1e-9));
  return t * t * (3 - 2 * t);
};
export const RAD = Math.PI / 180;

export const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: ArrayLike<number>, b: ArrayLike<number>): V3 => [
  a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: ArrayLike<number>): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const mul3 = (A: M3, B: M3): M3 => {
  const o = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j];
  return o;
};
export const T3 = (A: M3): M3 => [A[0], A[3], A[6], A[1], A[4], A[7], A[2], A[5], A[8]];
export const mv3 = (A: M3, x: ArrayLike<number>): V3 => [
  A[0] * x[0] + A[1] * x[1] + A[2] * x[2], A[3] * x[0] + A[4] * x[1] + A[5] * x[2], A[6] * x[0] + A[7] * x[1] + A[8] * x[2],
];

/** Drehung um Achse a (normiert) mit Winkel t (Rodrigues) */
export function rotAxis(a: ArrayLike<number>, t: number): M3 {
  const c = Math.cos(t), s = Math.sin(t), k = 1 - c, [x, y, z] = [a[0], a[1], a[2]];
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
}
/** Drehvektor (Achse·Winkel) einer Rotationsmatrix */
export function logRot(R: M3): V3 {
  const c = clamp((R[0] + R[4] + R[8] - 1) / 2, -1, 1), t = Math.acos(c);
  if (t < 1e-6) return [0, 0, 0];
  if (Math.PI - t < 1e-3) {
    const d = [R[0], R[4], R[8]], i = d.indexOf(Math.max(...d)), a: V3 = [0, 0, 0];
    a[i] = Math.sqrt(Math.max(0, (d[i] + 1) / 2));
    for (let j = 0; j < 3; j++) if (j !== i) a[j] = (R[i * 3 + j] + R[j * 3 + i]) / (4 * a[i]);
    return [a[0] * t, a[1] * t, a[2] * t];
  }
  const k = t / (2 * Math.sin(t));
  return [(R[7] - R[5]) * k, (R[2] - R[6]) * k, (R[3] - R[1]) * k];
}
export const expRot = (w: ArrayLike<number>): M3 => {
  const t = Math.hypot(w[0], w[1], w[2]);
  return t < 1e-9 ? [1, 0, 0, 0, 1, 0, 0, 0, 1] : rotAxis([w[0] / t, w[1] / t, w[2] / t], t);
};

/** Lineares Gleichungssystem A x = b (Gauß mit Pivot), A zeilenweise n×n, wird überschrieben */
export function solve(A: number[] | Float64Array, b: number[] | Float64Array, n: number): number[] {
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r * n + i]) > Math.abs(A[p * n + i])) p = r;
    if (p !== i) {
      for (let c = 0; c < n; c++) [A[i * n + c], A[p * n + c]] = [A[p * n + c], A[i * n + c]];
      [b[i], b[p]] = [b[p], b[i]];
    }
    const d = A[i * n + i] || 1e-12;
    for (let r = i + 1; r < n; r++) {
      const f = A[r * n + i] / d;
      if (!f) continue;
      for (let c = i; c < n; c++) A[r * n + c] -= f * A[i * n + c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i * n + c] * x[c];
    x[i] = s / (A[i * n + i] || 1e-12);
  }
  return x;
}

/** Reproduzierbarer Zufall */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const median = (a: number[]) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const quantile = (a: number[], q: number) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[clamp(Math.round(q * (s.length - 1)), 0, s.length - 1)];
};

export const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
export const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.max(c, 0) ** (1 / 2.4) - 0.055);

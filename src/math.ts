// Kleine Vektor- und Ausrichtungs-Mathematik (alles in cm, y oben, z zum Betrachter)

export type V3 = [number, number, number];

export const v3 = (x = 0, y = 0, z = 0): V3 => [x, y, z];
export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
export const mix3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export const getP = (arr: ArrayLike<number>, i: number): V3 => [arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]];
export const distIdx = (arr: ArrayLike<number>, i: number, j: number) => len(sub(getP(arr, i), getP(arr, j)));

/** 3x3 Matrix zeilenweise */
export type M3 = number[];
export const mulM3V = (m: M3, v: V3): V3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
export const mulM3TV = (m: M3, v: V3): V3 => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
];

/** Jacobi-Eigenzerlegung einer symmetrischen n×n Matrix. Liefert Eigenwerte und Eigenvektoren (Spalten). */
function jacobiEigen(A: number[][]): { values: number[]; vectors: number[][] } {
  const n = A.length;
  const a = A.map((r) => r.slice());
  const v: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] * a[p][q];
    if (off < 1e-18) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-20) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p], akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k], aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k][p], vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq;
          v[k][q] = s * vkp + c * vkq;
        }
      }
  }
  return { values: a.map((r, i) => r[i]), vectors: v };
}

export interface Similarity {
  s: number;
  R: M3; // rotation (zeilenweise), bildet Quelle -> Ziel
  t: V3;
}

/**
 * Gewichtete Ähnlichkeitstransformation (Horn, Quaternionen): findet s,R,t mit  s·R·src + t ≈ dst
 */
export function procrustes(src: ArrayLike<number>, dst: ArrayLike<number>, n: number, w?: ArrayLike<number>): Similarity {
  let W = 0;
  const cs: V3 = [0, 0, 0], cd: V3 = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const wi = w ? w[i] : 1;
    W += wi;
    for (let k = 0; k < 3; k++) {
      cs[k] += wi * src[i * 3 + k];
      cd[k] += wi * dst[i * 3 + k];
    }
  }
  for (let k = 0; k < 3; k++) {
    cs[k] /= W;
    cd[k] /= W;
  }
  const S = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let ss = 0;
  for (let i = 0; i < n; i++) {
    const wi = w ? w[i] : 1;
    const a = [src[i * 3] - cs[0], src[i * 3 + 1] - cs[1], src[i * 3 + 2] - cs[2]];
    const b = [dst[i * 3] - cd[0], dst[i * 3 + 1] - cd[1], dst[i * 3 + 2] - cd[2]];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) S[r * 3 + c] += wi * a[r] * b[c];
    ss += wi * (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]);
  }
  const [Sxx, Sxy, Sxz, Syx, Syy, Syz, Szx, Szy, Szz] = S;
  const N = [
    [Sxx + Syy + Szz, Syz - Szy, Szx - Sxz, Sxy - Syx],
    [Syz - Szy, Sxx - Syy - Szz, Sxy + Syx, Szx + Sxz],
    [Szx - Sxz, Sxy + Syx, -Sxx + Syy - Szz, Syz + Szy],
    [Sxy - Syx, Szx + Sxz, Syz + Szy, -Sxx - Syy + Szz],
  ];
  const { values, vectors } = jacobiEigen(N);
  let bi = 0;
  for (let i = 1; i < 4; i++) if (values[i] > values[bi]) bi = i;
  const q0 = vectors[0][bi], qx = vectors[1][bi], qy = vectors[2][bi], qz = vectors[3][bi];
  const R: M3 = [
    q0 * q0 + qx * qx - qy * qy - qz * qz, 2 * (qx * qy - q0 * qz), 2 * (qx * qz + q0 * qy),
    2 * (qy * qx + q0 * qz), q0 * q0 - qx * qx + qy * qy - qz * qz, 2 * (qy * qz - q0 * qx),
    2 * (qz * qx - q0 * qy), 2 * (qz * qy + q0 * qx), q0 * q0 - qx * qx - qy * qy + qz * qz,
  ];
  // Skalierung: s = Σ w b·(R a) / Σ w |a|²
  let num = 0;
  for (let i = 0; i < n; i++) {
    const wi = w ? w[i] : 1;
    const a: V3 = [src[i * 3] - cs[0], src[i * 3 + 1] - cs[1], src[i * 3 + 2] - cs[2]];
    const ra = mulM3V(R, a);
    num += wi * (ra[0] * (dst[i * 3] - cd[0]) + ra[1] * (dst[i * 3 + 1] - cd[1]) + ra[2] * (dst[i * 3 + 2] - cd[2]));
  }
  const s = num / (ss || 1);
  const rc = mulM3V(R, cs);
  const t: V3 = [cd[0] - s * rc[0], cd[1] - s * rc[1], cd[2] - s * rc[2]];
  return { s, R, t };
}

export const applySim = (T: Similarity, p: V3): V3 => add(mul(mulM3V(T.R, p), T.s), T.t);
export const invSim = (T: Similarity, q: V3): V3 => mul(mulM3TV(T.R, sub(q, T.t)), 1 / T.s);

/** deterministischer Zufall */
export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
export function hash3(x: number, y: number, z: number) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(z | 0, 2147483647)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
/** glattes Wertrauschen 3D, -1..1 */
export function noise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  let r = 0;
  for (let dz = 0; dz < 2; dz++)
    for (let dy = 0; dy < 2; dy++)
      for (let dx = 0; dx < 2; dx++) {
        const h = hash3(xi + dx, yi + dy, zi + dz);
        r += h * (dx ? u : 1 - u) * (dy ? v : 1 - v) * (dz ? w : 1 - w);
      }
  return r * 2 - 1;
}

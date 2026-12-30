/** Bildfilter auf Float-Feldern (w×h, ein Kanal) */
export function boxBlur(a: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(a.length), o = new Float32Array(a.length), k = 1 / (2 * r + 1), w1 = w - 1, sum = new Float64Array(w);
  for (let y = 0; y < h; y++) {
    const q = y * w;
    let s = a[q] * (r + 1);
    for (let x = 1; x <= r; x++) s += a[q + (x > w1 ? w1 : x)];
    for (let x = 0; x < w; x++) {
      t[q + x] = s * k;
      s += a[q + (x + r + 1 > w1 ? w1 : x + r + 1)] - a[q + (x - r < 0 ? 0 : x - r)];
    }
  }
  // senkrecht zeilenweise, damit der Speicher der Reihe nach gelesen wird
  for (let x = 0; x < w; x++) sum[x] = t[x] * (r + 1);
  for (let y = 1; y <= r; y++) { const q = Math.min(h - 1, y) * w; for (let x = 0; x < w; x++) sum[x] += t[q + x]; }
  for (let y = 0; y < h; y++) {
    const q = y * w, i = Math.min(h - 1, y + r + 1) * w, j = Math.max(0, y - r) * w;
    for (let x = 0; x < w; x++) { o[q + x] = sum[x] * k; sum[x] += t[i + x] - t[j + x]; }
  }
  return o;
}

/** Maske an den Bildkanten ausrichten (Guided Filter) */
export function guided(I: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const n = I.length, ip = new Float32Array(n), ii = new Float32Array(n);
  for (let i = 0; i < n; i++) { ip[i] = I[i] * p[i]; ii[i] = I[i] * I[i]; }
  const mI = boxBlur(I, w, h, r), mp = boxBlur(p, w, h, r), cIp = boxBlur(ip, w, h, r), cII = boxBlur(ii, w, h, r), a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    a[i] = (cIp[i] - mI[i] * mp[i]) / (cII[i] - mI[i] * mI[i] + eps);
    b[i] = mp[i] - a[i] * mI[i];
  }
  const ma = boxBlur(a, w, h, r), mb = boxBlur(b, w, h, r);
  for (let i = 0; i < n; i++) { const v = ma[i] * I[i] + mb[i]; a[i] = v < 0 ? 0 : v > 1 ? 1 : v; }
  return a;
}

/** Größter Wert in quadratischer Umgebung */
export function dilate(a: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  // van Herk: Aufwand unabhängig vom Radius
  const run = (src: Float32Array, dst: Float32Array, off: number, step: number, n: number) => {
    const k = 2 * r + 1, f = F, g = B;
    for (let i = 0; i < n; i++) { const v = src[off + i * step]; f[i] = i % k && f[i - 1] > v ? f[i - 1] : v; }
    for (let i = n - 1; i >= 0; i--) { const v = src[off + i * step]; g[i] = (i + 1) % k && i < n - 1 && g[i + 1] > v ? g[i + 1] : v; }
    for (let i = 0; i < n; i++) {
      const p = i - r, q = i + r > n - 1 ? n - 1 : i + r;
      // am Rand liegt das Fenster in nur einem Block
      dst[off + i * step] = p < 0 ? f[q] : ((p / k) | 0) === ((q / k) | 0) ? g[p] : g[p] > f[q] ? g[p] : f[q];
    }
  };
  const F = new Float32Array(Math.max(w, h)), B = new Float32Array(Math.max(w, h));
  for (let y = 0; y < h; y++) run(a, t, y * w, 1, w);
  for (let x = 0; x < w; x++) run(t, o, x, w, h);
  return o;
}

/**
 * Fehlende Bereiche weich auffüllen (Push-Pull-Pyramide).
 * C: Farbkanäle verschränkt, W: Gewicht 0..1 (1 = bekannt). Bekannte Punkte bleiben unverändert.
 */
export function pushPull(C: Float32Array, W: Float32Array, w: number, h: number, ch: number): Float32Array {
  const lv: { c: Float32Array; a: Float32Array; w: number; h: number }[] = [];
  const c0 = new Float32Array(C.length);
  for (let i = 0; i < W.length; i++) for (let k = 0; k < ch; k++) c0[i * ch + k] = C[i * ch + k] * W[i];
  lv.push({ c: c0, a: W.slice(), w, h });
  while (lv[lv.length - 1].w > 2 || lv[lv.length - 1].h > 2) {
    const s = lv[lv.length - 1], W2 = Math.max(1, (s.w + 1) >> 1), H2 = Math.max(1, (s.h + 1) >> 1);
    const c = new Float32Array(W2 * H2 * ch), a = new Float32Array(W2 * H2);
    const K = [1, 3, 3, 1];
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) {
      const o = y * W2 + x;
      let sa = 0;
      for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
        const sx = Math.min(s.w - 1, Math.max(0, x * 2 - 1 + i)), sy = Math.min(s.h - 1, Math.max(0, y * 2 - 1 + j)), q = sy * s.w + sx, k = K[i] * K[j];
        sa += k * s.a[q];
        for (let m = 0; m < ch; m++) c[o * ch + m] += k * s.c[q * ch + m];
      }
      sa /= 64;
      const cl = Math.min(1, sa * 2.5), g = sa > 1e-6 ? cl / (sa * 64) : 0;
      a[o] = cl;
      for (let m = 0; m < ch; m++) c[o * ch + m] *= g;
    }
    lv.push({ c, a, w: W2, h: H2 });
  }
  for (let l = lv.length - 2; l >= 0; l--) {
    const f = lv[l], s = lv[l + 1];
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
      const o = y * f.w + x, r = 1 - f.a[o];
      if (r <= 0) continue;
      const u = Math.min(s.w - 1.001, Math.max(0, x / 2 - 0.25)), v = Math.min(s.h - 1.001, Math.max(0, y / 2 - 0.25));
      const i = Math.floor(Math.max(0, u)), j = Math.floor(Math.max(0, v)), fu = Math.max(0, u - i), fv = Math.max(0, v - j), i1 = Math.min(s.w - 1, i + 1), j1 = Math.min(s.h - 1, j + 1);
      const A = s.a, q = [j * s.w + i, j * s.w + i1, j1 * s.w + i, j1 * s.w + i1], k = [(1 - fu) * (1 - fv), fu * (1 - fv), (1 - fu) * fv, fu * fv];
      let al = 0;
      for (let b = 0; b < 4; b++) al += k[b] * A[q[b]];
      for (let m = 0; m < ch; m++) { let t = 0; for (let b = 0; b < 4; b++) t += k[b] * s.c[q[b] * ch + m]; f.c[o * ch + m] += r * t; }
      f.a[o] += r * al;
    }
  }
  const out = lv[0].c, A = lv[0].a;
  for (let i = 0; i < W.length; i++) { const g = 1 / Math.max(A[i], 1e-6); for (let k = 0; k < ch; k++) out[i * ch + k] *= g; }
  return out;
}

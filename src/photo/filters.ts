/** Bildfilter auf Float-Feldern (w×h, ein Kanal) */
export function boxBlur(a: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let y = 0; y < h; y++) {
    let s = 0;
    const q = y * w;
    for (let x = -r; x <= r; x++) s += a[q + (x < 0 ? 0 : x >= w ? w - 1 : x)];
    for (let x = 0; x < w; x++) {
      t[q + x] = s / (2 * r + 1);
      s += a[q + Math.min(w - 1, x + r + 1)] - a[q + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += t[(y < 0 ? 0 : y >= h ? h - 1 : y) * w + x];
    for (let y = 0; y < h; y++) {
      o[y * w + x] = s / (2 * r + 1);
      s += t[Math.min(h - 1, y + r + 1) * w + x] - t[Math.max(0, y - r) * w + x];
    }
  }
  return o;
}

/** Maske an den Bildkanten ausrichten (Guided Filter) */
export function guided(I: Float32Array, p: Float32Array, w: number, h: number, r: number, eps: number): Float32Array {
  const mul = (a: Float32Array, b: Float32Array) => { const o = new Float32Array(a.length); for (let i = 0; i < o.length; i++) o[i] = a[i] * b[i]; return o; };
  const mI = boxBlur(I, w, h, r), mp = boxBlur(p, w, h, r), cIp = boxBlur(mul(I, p), w, h, r), cII = boxBlur(mul(I, I), w, h, r);
  const a = new Float32Array(I.length), b = new Float32Array(I.length);
  for (let i = 0; i < a.length; i++) {
    a[i] = (cIp[i] - mI[i] * mp[i]) / (cII[i] - mI[i] * mI[i] + eps);
    b[i] = mp[i] - a[i] * mI[i];
  }
  const ma = boxBlur(a, w, h, r), mb = boxBlur(b, w, h, r);
  for (let i = 0; i < a.length; i++) { const v = ma[i] * I[i] + mb[i]; a[i] = v < 0 ? 0 : v > 1 ? 1 : v; }
  return a;
}

/** Größter Wert in quadratischer Umgebung */
export function dilate(a: Float32Array, w: number, h: number, r: number): Float32Array {
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0;
    for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) if (a[y * w + k] > m) m = a[y * w + k];
    t[y * w + x] = m;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0;
    for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) if (t[k * w + x] > m) m = t[k * w + x];
    o[y * w + x] = m;
  }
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

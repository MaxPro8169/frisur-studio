import * as THREE from 'three';
import { HeadModel, neckShape, onSkull, skullAt, skullF, skullNormal } from '../head/head';
import { LIGHT } from '../render/lights';
import { add, clamp, cross, dot, hash3, len, lerp, mul, norm, rng, smooth, sub, V3 } from '../math';

export type Fade = 'none' | 'taper' | 'low' | 'mid' | 'high' | 'burst' | 'drop' | 'undercut';
export type Flow = 'natural' | 'forward' | 'back' | 'up' | 'part' | 'sweep' | 'spiky' | 'down' | 'curtain';
export type Part = 'none' | 'left' | 'right' | 'center';
export type CurlType = 'wave' | 'curl' | 'coil';

export interface HairParams {
  top: number; // cm
  front: number; // cm
  sides: number; // cm
  back: number; // cm
  fade: Fade;
  fadeBottom: number; // cm (0 = Haut)
  blend: number; // 0..1 Höhe der Kante Seite/Oberkopf
  flow: Flow;
  part: Part;
  lift: number; // 0..1 Ansatz-Volumen oben
  frontLift: number; // 0..1 Tolle vorne
  curl: number; // 0..1
  curlSize: number; // cm Wellenlänge
  curlType: CurlType;
  messy: number; // 0..1
  volume: number; // 0..1
  density: number; // 0.4..1.4
  hold: number; // 0..1 (Halt: Gel/Wachs)
  color: V3; // sRGB 0..255
  tip: number; // 0..1 hellere Spitzen
}

export interface Hairline {
  centerY: number; // Höhe Haaransatz Mitte (cm, Kopfraum)
  recession: number; // cm Geheimratsecken (Schläfen höher als Mitte)
  sideburnY: number; // unteres Ende Koteletten
  napeY: number; // Nacken-Haaransatz
  /** gemessene Haargrenze (y) je Azimut 0°, 10°, …, 180° aus dem 3D-Scan (NaN = unbekannt) */
  profile?: number[];
}

export const defaultHairline = (hm: HeadModel): Hairline => ({
  centerY: hm.browY + 5.6,
  recession: 0.6,
  sideburnY: hm.eyeY - 2.4,
  napeY: hm.eyeY - 7.9,
});

/* ------------------------------------------------------------------ Felder */

const deg = (r: number) => (r * 180) / Math.PI;

interface Ctx {
  hm: HeadModel;
  hp: HairParams;
  hl: Hairline;
  earTop: number;
  ridgeY: number;
  crown: V3;
  partX: number;
}

function azimuth(ctx: Ctx, p: V3) {
  return Math.abs(deg(Math.atan2(p[0], p[2] - ctx.hm.skull.c[2])));
}

/** untere Haargrenze (y) abhängig vom Winkel A (0 = vorne, 180 = hinten) */
export function boundaryY(hl: Hairline, A: number) {
  const base = boundaryModel(hl, A);
  const pr = hl.profile;
  if (!pr || A < 50) return base;
  const f = Math.min(17.999, A / 10), i = Math.floor(f), t = f - i;
  const a = pr[i], b = pr[i + 1];
  const m = isFinite(a) && isFinite(b) ? lerp(a, b, t) : isFinite(a) ? a : isFinite(b) ? b : NaN;
  if (!isFinite(m)) return base;
  // Messung nur in plausiblen Grenzen übernehmen, vorne weich einblenden
  const v = clamp(m, base - 2.5, base + 2.5);
  return lerp(base, v, smooth(50, 72, A));
}

function boundaryModel(hl: Hairline, A: number) {
  const C = hl.centerY, r = hl.recession, SB = hl.sideburnY, N = hl.napeY;
  const k: [number, number][] = [
    [0, C],
    [20, C + 0.15 + 0.5 * r],
    [38, C + 0.1 + r],
    [52, C - 0.8 + 0.6 * r],
    [62, C - 2.7 + 0.2 * r],
    [71, SB + 2.2],
    [79, SB],
    [98, SB + 0.4],
    [122, N + 2.6],
    [150, N + 0.7],
    [180, N],
  ];
  for (let i = 1; i < k.length; i++)
    if (A <= k[i][0]) {
      const t = (A - k[i - 1][0]) / (k[i][0] - k[i - 1][0]);
      const s = t * t * (3 - 2 * t);
      return lerp(k[i - 1][1], k[i][1], s);
    }
  return N;
}

/** Wuchsdichte 0..1 an einem Punkt der Kopfhaut */
export function hairMask(ctx: Ctx, p: V3) {
  const A = azimuth(ctx, p);
  const B = boundaryY(ctx.hl, A);
  let m = smooth(B - 0.25, B + 0.45, p[1]);
  for (const e of ctx.hm.ears) {
    if (Math.sign(p[0]) !== e.side) continue;
    const dy = (p[1] - e.c[1]) / (e.h / 2 + 0.55), dz = (p[2] - e.c[2]) / (e.w / 2 + 0.75);
    m *= smooth(1.0, 1.25, Math.hypot(dy, dz));
  }
  return m;
}

export function zones(ctx: Ctx, p: V3) {
  const A = azimuth(ctx, p);
  const sk = ctx.hm.skull;
  const sharp = ctx.hp.fade === 'undercut' ? 0.15 : 0.9;
  const side = smooth(35, 60, A) * (1 - smooth(ctx.ridgeY - sharp, ctx.ridgeY + sharp, p[1]));
  const top = 1 - side;
  const front = smooth(0.2, 0.62, (p[2] - sk.c[2]) / sk.rzF) * top;
  const back = smooth(105, 150, A);
  return { A, side, top, front, back };
}

/** Haarlänge in cm am Punkt p */
export function lengthAt(ctx: Ctx, p: V3) {
  const { hp, hl } = ctx;
  const z = zones(ctx, p);
  const topL = lerp(hp.top, hp.front, z.front);
  let sideL = lerp(hp.sides, hp.back, z.back);
  const yb = boundaryY(hl, z.A);
  const y = p[1];
  let f = 1;
  const earTop = ctx.earTop;
  const fadeTop = (yf: number) => {
    let top = yf;
    if (hp.fade === 'drop') top = lerp(yf, hl.napeY + 2.4, smooth(95, 150, z.A));
    else top = lerp(yf, Math.max(hl.napeY + 4, yf - 2.2), smooth(110, 170, z.A));
    return top;
  };
  switch (hp.fade) {
    case 'low':
      f = smooth(yb, Math.max(yb + 0.6, fadeTop(earTop + 0.7)), y);
      break;
    case 'mid':
    case 'drop':
      f = smooth(yb, Math.max(yb + 0.6, fadeTop(earTop + 2.6)), y);
      break;
    case 'high':
      f = smooth(yb, Math.max(yb + 0.6, fadeTop(Math.max(earTop + 3.6, ctx.ridgeY - 0.4))), y);
      break;
    case 'taper':
      f = z.A > 62 ? smooth(yb, yb + 2.3, y) : 1;
      break;
    case 'burst': {
      const e = p[0] > 0 ? ctx.hm.ears[1] : ctx.hm.ears[0];
      const d = Math.hypot(p[1] - e.c[1], (p[2] - e.c[2]) * 0.9);
      f = z.A > 150 ? 1 : smooth(3.4, 6.6, d) + smooth(140, 155, z.A);
      f = clamp(f);
      break;
    }
    case 'undercut':
      sideL = hp.fadeBottom;
      f = 1;
      break;
  }
  if (hp.fade !== 'none' && hp.fade !== 'undercut') {
    f = Math.pow(f, 0.85);
    sideL = lerp(hp.fadeBottom, sideL, f);
  }
  return Math.max(0, lerp(sideL, topL, z.top));
}

/** Kämmrichtung (Tangente) am Punkt p mit Normale n */
function flowDir(ctx: Ctx, p: V3, n: V3, z: ReturnType<typeof zones>, sgnPart: number): V3 {
  const { hp } = ctx;
  let top: V3;
  const side: V3 = hp.flow === 'forward' ? [0, -1, 0.35] : hp.flow === 'natural' || hp.flow === 'spiky' ? sub(p, ctx.crown) : [0, -1, -0.3];
  switch (hp.flow) {
    case 'forward':
      top = [p[0] * 0.04, -0.2, 1];
      break;
    case 'back':
      top = [p[0] * 0.03, 0.12, -1];
      break;
    case 'up':
      top = z.front > 0.3 ? [0, 0.45, -1] : [0, 0.1, -1];
      break;
    case 'part':
      top = [sgnPart, -0.1, 0.12 + 0.25 * z.front];
      if (ctx.partX !== 0 && sgnPart < 0 === ctx.partX > 0) top = [sgnPart, -0.05, 0.05 - 0.4 * (1 - z.front)];
      break;
    case 'curtain':
      top = [sgnPart, -0.45 - 0.3 * z.front, 0.15 + 0.4 * z.front];
      break;
    case 'sweep':
      top = [ctx.partX >= 0 ? -1 : 1, -0.1, 0.6];
      break;
    case 'spiky':
      top = n;
      break;
    case 'down':
      top = [sgnPart * 0.9, -0.7, -0.25];
      break;
    default:
      top = sub(p, ctx.crown);
  }
  const v = add(mul(norm(top), z.top), mul(norm(side), 1 - z.top));
  const t = sub(v, mul(n, dot(v, n)));
  return len(t) < 1e-4 ? norm(cross(n, [1, 0, 0])) : norm(t);
}

/* ------------------------------------------------------------------ Kollision */

function collide(hm: HeadModel, p: V3, off: number): V3 {
  const sk = hm.skull;
  if (skullF(sk, p) < 1.25) {
    const s = onSkull(sk, p, 0);
    const n = skullNormal(sk, s);
    const dIn = dot(sub(p, s), n);
    if (dIn < off) p = add(p, mul(n, off - dIn));
  }
  // Gesicht (Stirn, Wangen)
  const fz = hm.face.at(p[0], p[1]);
  if (fz === fz && p[2] < fz + off && p[2] > fz - 3) p = [p[0], p[1], fz + off];
  // Ohren
  for (const e of hm.ears) {
    const c: V3 = [e.c[0] + e.side * 0.5, e.c[1], e.c[2]];
    const r: V3 = [1.15 + off * 0.5, e.h / 2 + off * 0.5, e.w / 2 + off * 0.5];
    const d = sub(p, c);
    const q = Math.hypot(d[0] / r[0], d[1] / r[1], d[2] / r[2]);
    if (q < 1) p = add(c, mul(d, 1 / Math.max(q, 0.05)));
  }
  // Hals und Schultern
  if (p[1] < sk.c[1] - 5) {
    const ns = neckShape(hm, p[1]);
    const dx = p[0] / (ns.W + off), dz = (p[2] - ns.cz) / (ns.D + off);
    const q = Math.hypot(dx, dz);
    if (q < 1) p = [p[0] / Math.max(q, 0.05), p[1], ns.cz + (p[2] - ns.cz) / Math.max(q, 0.05)];
  }
  return p;
}

/* ------------------------------------------------------------------ Generierung */

export interface HairBuild {
  group: THREE.Group;
  strands: number;
  dispose(): void;
}

export function makeCtx(hm: HeadModel, hp: HairParams, hl: Hairline): Ctx {
  const sk = hm.skull;
  const earTop = hm.ears[0].c[1] + hm.ears[0].h / 2;
  return {
    hm,
    hp,
    hl,
    earTop,
    ridgeY: sk.c[1] + sk.ryU * (0.22 + 0.5 * hp.blend),
    crown: skullAt(sk, norm([0, 0.78, -0.62])),
    partX: hp.part === 'left' ? 2.7 : hp.part === 'right' ? -2.7 : 0,
  };
}

const STRAND_MIN = 1.3; // ab dieser Länge echte Strähnen

function fibonacciDirs(n: number) {
  const out: V3[] = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    out.push([Math.cos(ga * i) * r, y, Math.sin(ga * i) * r]);
  }
  return out;
}

interface StrandSet {
  pos: number[];
  tan: number[];
  side: number[];
  tt: number[];
  seed: number[];
  idx: number[];
  count: number;
}

export function genStrands(ctx: Ctx, quality: number): StrandSet {
  const { hm, hp } = ctx;
  const sk = hm.skull;
  const out: StrandSet = { pos: [], tan: [], side: [], tt: [], seed: [], idx: [], count: 0 };
  const rand = rng(1337);
  const M = Math.round(quality * 2.2 * hp.density);
  const dirs = fibonacciDirs(M);
  const amp = hp.curl * (hp.curlType === 'coil' ? 0.9 : hp.curlType === 'curl' ? 0.75 : 0.55) * (hp.curlSize / 2.5);
  for (const d of dirs) {
    if (d[1] < -0.55) continue;
    const root0 = skullAt(sk, d);
    const nrm = skullNormal(sk, root0);
    const m = hairMask(ctx, root0);
    if (m < 0.02 || rand() > m) continue;
    let L = lengthAt(ctx, root0);
    if (L < STRAND_MIN) continue;
    const z = zones(ctx, root0);
    // Scheitel freilassen
    if ((hp.part !== 'none' || hp.flow === 'curtain') && z.top > 0.6 && root0[2] > sk.c[2] - 1.5) {
      const px = hp.flow === 'curtain' && hp.part === 'none' ? 0 : ctx.partX;
      if (Math.abs(root0[0] - px) < 0.16) continue;
    }
    // Wurzel ggf. vor das Gesicht (tiefer Haaransatz)
    let root = root0;
    const fz = hm.face.at(root[0], root[1]);
    if (fz === fz && root[2] < fz && root[2] > fz - 3) root = [root[0], root[1], fz + 0.02];

    const cell: V3 = [Math.floor(root[0] / 0.9), Math.floor(root[1] / 0.9), Math.floor(root[2] / 0.9)];
    const cr = hash3(cell[0], cell[1], cell[2]);
    const cr2 = hash3(cell[0] + 17, cell[1] - 5, cell[2] + 3);
    L *= 1 + (rand() - 0.5) * 0.14 + hp.messy * (cr - 0.5) * 0.35;
    const sgnPart = hp.flow === 'curtain' && hp.part === 'none' ? Math.sign(root[0]) || 1 : Math.sign(root[0] - ctx.partX) || 1;

    const S = Math.max(4, Math.min(34, Math.round(L / Math.min(0.75, hp.curl > 0.05 ? hp.curlSize / 7 : 0.75))));
    const seg = L / S;
    const tan0 = flowDir(ctx, root, nrm, z, sgnPart);
    const lift = clamp(lerp(0.06, hp.lift, z.top) + hp.frontLift * z.front * 0.7, 0, 0.9);
    let dir = norm(add(mul(nrm, lift), mul(tan0, 1 - lift)));
    // Unordnung: Richtungsrauschen pro Büschel
    const jitter: V3 = [(cr - 0.5) * hp.messy * 0.9, (cr2 - 0.5) * hp.messy * 0.6, (hash3(cell[2], cell[0], 9) - 0.5) * hp.messy * 0.9];
    dir = norm(add(dir, jitter));
    const layer = rand();
    const volOff = 0.1 + hp.volume * (0.25 + layer * 0.75) * Math.min(L, 9) * 0.11;
    const stiff = 1.5 + hp.hold * 7;
    const pts: V3[] = [root];
    let p = root;
    let s = 0;
    for (let i = 1; i <= S; i++) {
      p = add(p, mul(dir, seg));
      s += seg;
      // Schwerkraft nach Steifigkeitslänge
      const g = (1 - hp.hold * 0.85) * smooth(stiff * 0.5, stiff + 2.5, s) * (0.55 + 0.45 * (1 - lift));
      // Anziehung zur Kämmrichtung an der aktuellen Stelle (Haare legen sich an)
      const sp = onSkull(sk, p, 0);
      const sn = skullNormal(sk, sp);
      const zz = zones(ctx, sp);
      const fd = flowDir(ctx, sp, sn, zz, sgnPart);
      const far = 1 - smooth(1.2, 3.5, len(sub(p, sp)));
      const follow = (0.05 + 0.35 * (1 - lift) * (1 - hp.hold * 0.4)) * Math.min(1, seg / 0.75) * far;
      dir = norm(add(add(mul(dir, 1 - follow), mul(fd, follow)), [0, -g * seg * 0.32, 0]));
      const off = 0.08 + (volOff - 0.08) * smooth(0, 2.2, s);
      const q = collide(hm, p, off);
      if (q !== p) {
        const pushN = norm(sub(q, p));
        const dn = dot(dir, pushN);
        if (dn < 0) dir = norm(sub(dir, mul(pushN, dn)));
        p = q;
      }
      pts.push(p);
    }
    // Wellen/Locken: Versatz quer zur Strähne
    if (hp.curl > 0.02) {
      const phase = cr * Math.PI * 2 + rand() * 0.6;
      const lam = hp.curlSize * (0.85 + cr2 * 0.3);
      let ref: V3 = nrm;
      for (let i = 1; i < pts.length; i++) {
        const tg = norm(sub(pts[i], pts[i - 1]));
        let b = cross(tg, ref);
        if (len(b) < 1e-3) b = cross(tg, [0, 1, 0]);
        b = norm(b);
        const nn = norm(cross(b, tg));
        ref = nn;
        const si = (i / (pts.length - 1)) * L;
        const ramp = smooth(0, hp.curlType === 'coil' ? 0.4 : 1.0, si);
        const a = (2 * Math.PI * si) / lam + phase;
        const A = amp * ramp;
        const disp = hp.curlType === 'wave' ? mul(b, Math.sin(a) * A) : add(mul(b, Math.sin(a) * A), mul(nn, Math.cos(a) * A * 0.8));
        pts[i] = collide(hm, add(pts[i], disp), 0.1);
      }
    }
    // als Band ablegen
    const base = out.pos.length / 3;
    const seed = rand();
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const tg = norm(sub(b, a));
      for (const sd of [-1, 1]) {
        out.pos.push(...pts[i]);
        out.tan.push(...tg);
        out.side.push(sd);
        out.tt.push(i / (pts.length - 1));
        out.seed.push(seed + layer * 0.001);
      }
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const a = base + i * 2;
      out.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    out.count++;
  }
  return out;
}

/* ------------------------------------------------------------------ Shader */

const strandVert = /* glsl */ `
attribute vec3 tangent3; attribute float side; attribute float tt; attribute float seed;
uniform float width;
varying vec3 vT; varying float vt; varying float vSeed; varying vec3 vPos; varying float vSide;
void main(){
  vec4 wp = modelMatrix*vec4(position,1.0);
  vec3 T = normalize(mat3(modelMatrix)*tangent3);
  vec3 V = normalize(cameraPosition - wp.xyz);
  vec3 B = normalize(cross(T, V));
  float w = width*(1.0 - 0.75*tt*tt)*(0.75+0.5*fract(seed*91.7));
  wp.xyz += B*side*w*0.5;
  vT = T; vt = tt; vSeed = seed; vPos = wp.xyz; vSide = side;
  gl_Position = projectionMatrix*viewMatrix*wp;
}`;

const strandFrag = /* glsl */ `
precision highp float;
uniform vec3 color; uniform vec3 tipColor; uniform vec3 keyDir; uniform vec3 fillDir;
varying vec3 vT; varying float vt; varying float vSeed; varying vec3 vPos; varying float vSide;
float kk(vec3 T, vec3 H, float e){ float th = dot(T,H); return pow(sqrt(max(0.0,1.0-th*th)), e); }
void main(){
  vec3 T = normalize(vT);
  vec3 V = normalize(cameraPosition - vPos);
  vec3 L1 = normalize(keyDir), L2 = normalize(fillDir);
  float j = fract(vSeed*137.31);
  vec3 base = mix(color, tipColor, smoothstep(0.35,1.0,vt));
  base *= 0.82 + 0.36*j;
  float dif = 0.35 + 0.65*kk(T,L1,1.0);
  float dif2 = 0.25*kk(T,L2,1.0);
  vec3 H = normalize(L1+V);
  float sh = 0.08*(j-0.5);
  float spec1 = kk(normalize(T + sh*V), H, 110.0)*0.16;
  float spec2 = kk(normalize(T - 0.12*V), H, 26.0)*0.18;
  float ao = mix(0.38, 1.0, smoothstep(0.0, 0.55, vt)) * (0.7 + 0.3*fract(vSeed*1000.0));
  vec3 specTint = mix(vec3(1.0), base*2.2, 0.55);
  vec3 col = base*(dif + dif2)*ao + specTint*spec1*ao + base*spec2*ao;
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}`;

const shellVert = /* glsl */ `
attribute float hlen; attribute float hmask; attribute vec3 hflow;
uniform float layer;
varying vec3 vRoot; varying float vLen; varying float vMask; varying float vLayer; varying vec3 vN;
void main(){
  float up = mix(0.75, 0.3, smoothstep(0.2, 1.0, hlen));
  vec3 dir = normalize(normal*up + hflow*(1.0-up));
  vec3 p = position + dir*hlen*layer;
  vRoot = position; vLen = hlen; vMask = hmask; vLayer = layer;
  vN = normalize(mat3(modelMatrix)*normal);
  gl_Position = projectionMatrix*viewMatrix*modelMatrix*vec4(p,1.0);
}`;

const shellFrag = /* glsl */ `
precision highp float;
uniform vec3 color; uniform vec3 skin; uniform vec3 keyDir; uniform float density;
varying vec3 vRoot; varying float vLen; varying float vMask; varying float vLayer; varying vec3 vN;
float h3(vec3 p){ p = fract(p*0.3183099 + vec3(0.71,0.113,0.419)); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
void main(){
  vec3 cell = floor(vRoot*15.0);
  float r = h3(cell);
  float lit = 0.55 + 0.45*max(dot(normalize(vN), normalize(keyDir)),0.0);
  if (vLayer < 0.001) {
    float cov = vMask*smoothstep(0.0, 0.45, vLen)*min(1.0, density);
    float stub = vMask*smoothstep(0.0, 0.05, vLen)*0.35;
    vec3 c = mix(skin, color*0.6, clamp(cov*0.9 + stub, 0.0, 0.95));
    gl_FragColor = vec4(c*lit, 1.0);
  } else {
    if (vLen < 0.015) discard;
    float keep = vMask*density*(1.0 - 0.78*pow(vLayer, 1.4));
    if (r > keep) discard;
    vec3 c = color*(0.5 + 0.55*vLayer)*(0.85 + 0.3*h3(cell+7.0));
    gl_FragColor = vec4(c*lit, 1.0);
  }
  #include <colorspace_fragment>
}`;

const lin = (c: V3) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

/** Kopfhaut-Netz mit Länge/Maske/Kämmrichtung je Vertex */
function buildScalp(ctx: Ctx) {
  const sk = ctx.hm.skull;
  const NU = 140, NV = 84;
  const pos: number[] = [], nrm: number[] = [], hl: number[] = [], hm: number[] = [], hf: number[] = [];
  const keep: number[] = [];
  for (let j = 0; j <= NV; j++)
    for (let i = 0; i < NU; i++) {
      const th = (j / NV) * Math.PI * 0.78, ph = (i / NU) * Math.PI * 2;
      const d: V3 = [Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)];
      let p = skullAt(sk, d);
      const n = skullNormal(sk, p);
      const fz = ctx.hm.face.at(p[0], p[1]);
      if (fz === fz && p[2] < fz + 0.03 && p[2] > fz - 3) p = [p[0], p[1], fz + 0.03];
      p = add(p, mul(n, 0.04));
      const m = hairMask(ctx, p);
      const L = lengthAt(ctx, p);
      const z = zones(ctx, p);
      const sgn = Math.sign(p[0] - ctx.partX) || 1;
      const f = flowDir(ctx, p, n, z, sgn);
      const shellL = L >= STRAND_MIN ? 0.55 : L;
      pos.push(...p);
      nrm.push(...n);
      hl.push(shellL);
      hm.push(m);
      hf.push(...f);
      keep.push(m > 0.003 ? 1 : 0);
    }
  const idx: number[] = [];
  for (let j = 0; j < NV; j++)
    for (let i = 0; i < NU; i++) {
      const a = j * NU + i, b = j * NU + ((i + 1) % NU), c = a + NU, d = b + NU;
      if (keep[a] || keep[b] || keep[c] || keep[d]) idx.push(a, b, c, b, d, c);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  geo.setAttribute('hlen', new THREE.Float32BufferAttribute(hl, 1));
  geo.setAttribute('hmask', new THREE.Float32BufferAttribute(hm, 1));
  geo.setAttribute('hflow', new THREE.Float32BufferAttribute(hf, 3));
  geo.setIndex(idx);
  // Dreiecksorientierung: nach außen
  return geo;
}

export function buildHair(hm: HeadModel, hp: HairParams, hl: Hairline, skin: V3, quality = 10000): HairBuild {
  const ctx = makeCtx(hm, hp, hl);
  const group = new THREE.Group();
  const color = lin(hp.color);
  const tipRGB: V3 = [
    lerp(hp.color[0], Math.min(255, hp.color[0] * 1.35 + 40), hp.tip),
    lerp(hp.color[1], Math.min(255, hp.color[1] * 1.35 + 32), hp.tip),
    lerp(hp.color[2], Math.min(255, hp.color[2] * 1.3 + 18), hp.tip),
  ];
  const keyDir = LIGHT.key;
  const fillDir = LIGHT.fill;
  const disposables: { dispose(): void }[] = [];

  // Schalen (kurze Haare, Fade, Ansatz)
  const scalp = buildScalp(ctx);
  disposables.push(scalp);
  const K = 16;
  for (let k = 0; k <= K; k++) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        layer: { value: k / K },
        color: { value: color },
        skin: { value: lin(skin) },
        keyDir: { value: keyDir },
        density: { value: hp.density },
      },
      vertexShader: shellVert,
      fragmentShader: shellFrag,
      side: THREE.DoubleSide,
    });
    disposables.push(mat);
    const mesh = new THREE.Mesh(scalp, mat);
    mesh.renderOrder = 1 + k;
    group.add(mesh);
  }

  // Strähnen
  const st = genStrands(ctx, quality);
  if (st.count) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(st.pos, 3));
    geo.setAttribute('tangent3', new THREE.Float32BufferAttribute(st.tan, 3));
    geo.setAttribute('side', new THREE.Float32BufferAttribute(st.side, 1));
    geo.setAttribute('tt', new THREE.Float32BufferAttribute(st.tt, 1));
    geo.setAttribute('seed', new THREE.Float32BufferAttribute(st.seed, 1));
    geo.setIndex(st.idx.length > 65535 * 3 ? new THREE.Uint32BufferAttribute(st.idx, 1) : st.idx);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        color: { value: color },
        tipColor: { value: lin(tipRGB) },
        keyDir: { value: keyDir },
        fillDir: { value: fillDir },
        width: { value: hp.curlType === 'coil' && hp.curl > 0.3 ? 0.16 : 0.12 },
      },
      vertexShader: strandVert,
      fragmentShader: strandFrag,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(geo, mat);
  }
  return {
    group,
    strands: st.count,
    dispose() {
      disposables.forEach((d) => d.dispose());
    },
  };
}

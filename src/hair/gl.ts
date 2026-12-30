import type { Cam } from '../core/camera';
import { Head } from '../core/head';
import type { V3 } from '../core/math';
import type { Pic } from '../core/pic';
import { FH, Frame, FW, HH, HW, Light } from '../photo/frame';
import { G, Hair, RH, RW } from './grow';

export interface Look {
  /** lineare Grundfarbe */
  color: V3;
  /** Farbe der Spitzen (Strähnen/Ombré), Anteil 0..1 */
  tip: V3;
  tipMix: number;
  /** Anteil heller Strähnen */
  streak: number;
  /** Glanz 0..2 */
  gloss: number;
  /** Tiefe zwischen den Strähnen 0..1 */
  lock?: number;
  /** Farbe stammt aus den eigenen Fotos (schon im richtigen Licht) */
  own?: boolean;
}

const MARCH = `
uniform highp sampler3D uGrid;
const vec3 G0 = vec3(${G.x.toFixed(1)}, ${G.y.toFixed(1)}, ${G.z.toFixed(1)}), GS = vec3(${(G.nx * G.s).toFixed(3)}, ${(G.ny * G.s).toFixed(3)}, ${(G.nz * G.s).toFixed(3)});
float dens(vec3 p) { return textureLod(uGrid, (p - G0) / GS, 0.).r * 7.97; }
float march(vec3 p, vec3 d, float s) {
  float t = 0., st = s, x = s * .6;
  for (int i = 0; i < 6; i++) { t += dens(p + d * x) * st; st *= 1.35; x += st; }
  return t;
}`;
const CAM = `
uniform mat3 uR; uniform vec3 uT; uniform vec4 uK; uniform vec2 uJit;
vec4 proj(vec3 p, out vec3 c) {
  c = uR * p + uT;
  vec2 n = vec2((uK.x * c.x / c.z + uK.y) / ${FW}. * 2. - 1., 1. - (uK.x * c.y / c.z + uK.z) / ${FH}. * 2.) + uJit;
  return vec4(n * c.z, (c.z * 1.02 - 20.) , c.z);
}`;

const HAIR_V = `#version 300 es
precision highp float; precision highp sampler3D;
layout(location=0) in vec4 aPrev; layout(location=1) in vec4 aCur; layout(location=2) in vec4 aNext; layout(location=3) in vec4 aAtt;
${CAM}${MARCH}
uniform vec4 uSH; uniform vec3 uL; uniform float uKey; uniform vec3 uCol, uTip; uniform vec4 uMix; uniform float uExp;
out vec3 vC; out float vZ; out vec3 vR;
/** Liegt der Hals zwischen Haar und Kamera? (Zylinder, unabhängig von der Fotomaske) */
float behindNeck(vec3 p) {
  if (p.y > -8.5) return 0.;
  vec2 a = vec2(0., -2.) - p.xz, d = normalize((-(uT * uR) - p).xz);
  float s = dot(a, d);
  return s > 0. && length(a - d * s) < 4.6 ? 1. : 0.;
}
void main() {
  vec3 p = aCur.xyz, a = aPrev.w > aCur.w ? p : aPrev.xyz, b = aNext.w < aCur.w ? p : aNext.xyz, c;
  gl_Position = proj(p, c);
  vec3 T = normalize(uR * (b - a) + 1e-5), V = normalize(-c);
  vec3 e = normalize(p), N = normalize(uR * e);
  vec3 Lh = uL * uR; // Licht in Kopfkoordinaten (R^T · L)
  float tau = march(p, Lh, .32), ao = march(p, normalize(e + vec3(0., .25, 0.)), .3);
  float sh = max(.42, uSH.x + dot(uSH.yzw, normalize(N + .35 * (V - T * dot(V, T)))));
  float lock = mix(1., .35 + .65 * aAtt.w, uMix.w * smoothstep(.05, .5, aAtt.z));
  float open = (.22 + .78 * exp(-ao * .62)) * lock, lit = exp(-tau * .7) * lock;
  float tl = dot(T, uL), sTL = sqrt(max(0., 1. - tl * tl)), wrap = clamp(dot(N, uL) * .6 + .5, 0., 1.);
  float amb = sh * (.2 + .8 * open), key = lit * sTL * wrap;
  float rs = aAtt.x, rl = aAtt.y, t = aAtt.z;
  // Farbe: Haar für Haar leicht verschieden, Strähnen als Ganzes auch
  float streak = smoothstep(1. - uMix.y, 1.02 - uMix.y * .6, fract(rl * 7.31 + rs * .35)) * step(.001, uMix.y);
  vec3 alb = mix(uCol, uTip, clamp(uMix.x * smoothstep(.15, .95, t + (rl - .5) * .35) + streak * .75, 0., 1.));
  alb *= (.62 + .7 * rs) * (.78 + .44 * rl);
  // Tiefer im Haar streut Licht mehrfach: satter und dunkler
  vec3 deep = pow(max(alb, 1e-4), vec3(1. + .24 * (1. - open)));
  vec3 H = normalize(uL + V);
  vec3 T1 = normalize(T + N * (-.09 + (rs - .5) * .12)), T2 = normalize(T + N * (.13 + (rs - .5) * .2));
  float h1 = dot(T1, H), h2 = dot(T2, H);
  float s1 = pow(max(0., 1. - h1 * h1), 60.), s2 = pow(max(0., 1. - h2 * h2), 11.);
  float fres = .35 + .65 * pow(1. - abs(dot(V, normalize(N))), 2.);
  vec3 col = deep * (amb * mix(1.12, .8, uKey) + key * uKey * 2.4);
  float sp = uMix.z * lit * wrap * (.35 + uKey);
  col += sp * (s1 * .15 * fres * (.3 + 1.2 * rs) + s2 * (alb * 1.6 + .012) * .8);
  // Gegenlicht an dünnen Randhaaren
  col += alb * .25 * exp(-ao * 1.6) * pow(1. - abs(dot(V, N)), 3.);
  vC = col * uExp; vZ = c.z; vR = vec3(t, fract(rs * 91.7), behindNeck(p));
}`;
const HAIR_F = `#version 300 es
precision highp float;
in vec3 vC; in float vZ; in vec3 vR; out vec4 o;
uniform sampler2D uMask; uniform float uBodyZ; uniform float uSeed;
void main() {
  if (vR.z > .5) discard;
  if (vR.x > .8 && fract(vR.y + uSeed) < (vR.x - .8) * 3.5) discard;
  if (vZ > uBodyZ && texture(uMask, gl_FragCoord.xy / vec2(${FW}., ${FH}.)).r > .5) discard;
  o = vec4(vC, 1.);
}`;
const HEAD_V = `#version 300 es
precision highp float;
layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
${CAM}
uniform float uIn; out vec3 vP; out vec3 vN;
// Beim Verdecken: der Halsansatz der Vorlage ist breiter als die Haarschicht und würde Nackenhaar abschneiden
void main() { vec3 c; gl_Position = proj(aP - aN * (uIn + (uIn > 0. ? 2.4 * smoothstep(-9., -13., aP.y) * max(smoothstep(3., 0., aP.z), smoothstep(-12.5, -14., aP.y)) : 0.)), c); vP = aP; vN = aN; }`;
const HEAD_F = `#version 300 es
precision highp float; precision highp sampler3D;
in vec3 vP; in vec3 vN; out vec4 o; uniform vec3 uL; uniform mat3 uR; uniform float uKey; uniform sampler2D uRoot;
${MARCH}
void main() {
  vec3 n = normalize(vN), L = uL * uR;
  float tau = march(vP + n * .15, normalize(L + n * .4), .3), ao = march(vP + n * .1, n, .25);
  float s = mix(1., exp(-tau * .75), .2 + .5 * uKey) * (.56 + .44 * exp(-ao * .5));
  // Stoppelschatten der Haarwurzeln, nicht auf der Ohrmuschel
  float l = length(vP);
  vec2 r = textureLod(uRoot, vec2(atan(vP.x, vP.z) / 6.2831853 + .5, asin(vP.y / l) / 3.14159265 + .5), 0.).rg;
  o = vec4(s, r.r * (1. - smoothstep(.2, .6, l - r.g * 15.94)), s, 1.);
}`;
const QUAD_V = `#version 300 es
in vec2 aP; out vec2 vU; void main() { vU = aP * .5 + .5; gl_Position = vec4(aP, 0., 1.); }`;
const COPY_F = `#version 300 es
precision highp float; in vec2 vU; out vec4 o; uniform sampler2D uTex; void main() { o = texture(uTex, vU); }`;
const FINAL_F = `#version 300 es
precision highp float; in vec2 vU; out vec4 o;
uniform sampler2D uAcc, uPlate, uShade; uniform float uN, uBlur, uSplit, uTime; uniform sampler2D uPhoto; uniform vec3 uTint;
vec3 lin(vec3 c) { return mix(c / 12.92, pow((c + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
vec3 srgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 px = 1. / vec2(${FW}., ${FH}.), f = vec2(vU.x, 1. - vU.y);
  vec4 h = texture(uAcc, vU) * 4.;
  float b = uBlur;
  h += (texture(uAcc, vU + px * vec2(b, 0.)) + texture(uAcc, vU - px * vec2(b, 0.)) + texture(uAcc, vU + px * vec2(0., b)) + texture(uAcc, vU - px * vec2(0., b))) * 2.;
  h += texture(uAcc, vU + px * b) + texture(uAcc, vU - px * b) + texture(uAcc, vU + px * vec2(b, -b)) + texture(uAcc, vU + px * vec2(-b, b));
  h /= 16. * uN;
  float s = 0.; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) s += texture(uShade, vU + px * vec2(i, j) * 4.).r;
  // Schatten auf Haut ist warm, nicht grau
  vec3 pl = lin(texture(uPlate, f).rgb) * pow(vec3(s / 9.), vec3(.82, 1.05, 1.14));
  float st = (texture(uShade, vU).g * 2. + texture(uShade, vU + px * vec2(1.5, 0.)).g + texture(uShade, vU - px * vec2(1.5, 0.)).g + texture(uShade, vU + px * vec2(0., 1.5)).g + texture(uShade, vU - px * vec2(0., 1.5)).g) / 6.;
  pl *= mix(vec3(1.), uTint, st);
  vec3 c = srgb(pl * (1. - h.a) + h.rgb);
  c += (hash(gl_FragCoord.xy) - .5) * .012 * h.a;
  o = vec4(vU.x < uSplit ? texture(uPhoto, f).rgb : c, 1.);
}`;

type Prog = { p: WebGLProgram; u: (n: string) => WebGLUniformLocation | null };

export interface DrawOpts {
  passes: number;
  /** Bildanteil links, der das Original zeigt (0..1) */
  split?: number;
  /** Farbverstärkung passend zur Belichtung */
  exposure?: number;
}

/** Zeichnet Haare in die echten Fotos. Ein Kontext für alles. */
export class Stage {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private hairP: Prog; private headP: Prog; private depthP: Prog; private copyP: Prog; private finP: Prog;
  private quad: WebGLVertexArrayObject;
  private headVao: WebGLVertexArrayObject | null = null; private headN = 0;
  /** Haare liegen in Teilen vor; jeder Teil ist eine gleichmäßige Stichprobe */
  private hair: { vao: WebGLVertexArrayObject; bufs: WebGLBuffer[]; first: Uint32Array; strands: number }[] = [];
  private parts = 1;
  private headBufs: WebGLBuffer[] = [];
  private grid: WebGLTexture; private root: WebGLTexture;
  private tint: V3 = [1, 1, 1];
  private tmp: { f: WebGLFramebuffer; t: WebGLTexture }; private acc: { f: WebGLFramebuffer; t: WebGLTexture }; private shade: { f: WebGLFramebuffer; t: WebGLTexture };
  private tex = new Map<object, WebGLTexture>(); private masks = new Map<object, WebGLTexture>();
  private n = 0;
  private sig = '';
  private shift = 0;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    canvas.width = FW;
    canvas.height = FH;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 fehlt');
    this.gl = gl;
    const half = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    gl.getExtension('OES_texture_float_linear');
    this.hairP = this.prog(HAIR_V, HAIR_F);
    this.headP = this.prog(HEAD_V, HEAD_F);
    this.depthP = this.prog(HEAD_V, '#version 300 es\nprecision highp float; in vec3 vP; out vec4 o; void main() { if (vP.y < -14.) discard; o = vec4(0.); }');
    this.copyP = this.prog(QUAD_V, COPY_F);
    this.finP = this.prog(QUAD_V, FINAL_F);
    this.quad = gl.createVertexArray()!;
    gl.bindVertexArray(this.quad);
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.tmp = this.target(half, true);
    this.acc = this.target(half, false);
    this.shade = this.target(false, true);
    this.root = gl.createTexture()!;
    this.grid = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_3D, this.grid);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_3D, k, v);
  }

  private prog(v: string, f: string): Prog {
    const gl = this.gl, p = gl.createProgram()!;
    for (const [t, s] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, f]] as const) {
      const sh = gl.createShader(t)!;
      gl.shaderSource(sh, s);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('Shader: ' + gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('Link: ' + gl.getProgramInfoLog(p));
    const m = new Map<string, WebGLUniformLocation | null>();
    return { p, u: (n) => { if (!m.has(n)) m.set(n, gl.getUniformLocation(p, n)); return m.get(n)!; } };
  }
  private target(half: boolean, depth: boolean) {
    const gl = this.gl, t = gl.createTexture()!, f = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, half ? gl.RGBA16F : gl.RGBA8, FW, FH);
    this.params(gl.LINEAR);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    if (depth) {
      const r = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, FW, FH);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, r);
    }
    return { f, t };
  }
  private params(filter: number) {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  setHead(h: Head) {
    const gl = this.gl;
    this.headBufs.forEach((b) => gl.deleteBuffer(b));
    if (this.headVao) gl.deleteVertexArray(this.headVao);
    this.headVao = gl.createVertexArray();
    gl.bindVertexArray(this.headVao);
    const mk = (d: Float32Array, loc: number) => {
      const b = gl.createBuffer()!;
      gl.bindBuffer(gl.ARRAY_BUFFER, b);
      gl.bufferData(gl.ARRAY_BUFFER, d, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      return b;
    };
    const i = gl.createBuffer()!;
    this.headBufs = [mk(h.V, 0), mk(h.N, 1), i];
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i);
    // Schultern der Vorlage weglassen: dort zählt das Foto
    const F: number[] = [];
    for (let k = 0; k < h.F.length; k += 3) if ([0, 1, 2].every((q) => { const v = h.F[k + q] * 3; return h.V[v + 1] > -14 || (h.V[v + 1] > -19 && Math.hypot(h.V[v], h.V[v + 2] + 2) < 8); })) F.push(h.F[k], h.F[k + 1], h.F[k + 2]);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(F), gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.headN = F.length;
    this.sig = '';
  }

  /** Neue Frisur: `list` sind die schon fertigen Teile von insgesamt `parts` */
  setHair(list: Hair[], parts = list.length) {
    const gl = this.gl;
    for (const c of this.hair) { c.bufs.forEach((b) => gl.deleteBuffer(b)); gl.deleteVertexArray(c.vao); }
    this.hair = [];
    this.parts = parts;
    for (const h of list) this.addHair(h);
    const h = list.find((q) => q.grid && q.root)!;
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.activeTexture(gl.TEXTURE7);
    gl.bindTexture(gl.TEXTURE_3D, this.grid);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, G.nx, G.ny, G.nz, 0, gl.RED, gl.UNSIGNED_BYTE, h.grid);
    gl.bindTexture(gl.TEXTURE_2D, this.root);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG8, RW, RH, 0, gl.RG, gl.UNSIGNED_BYTE, h.root);
    this.params(gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    this.sig = '';
  }
  /** Weiterer Teil derselben Frisur: das laufende Bild wird einfach dichter und feiner */
  addHair(h: Hair) {
    const gl = this.gl, vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    // Ein Punkt Polster vorn und hinten, damit Vorgänger/Nachfolger als Attribute lesbar sind
    const b = gl.createBuffer()!, a = gl.createBuffer()!, i = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, h.pos.byteLength + 32, gl.STATIC_DRAW);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([0, 0, 0, 1e6]));
    gl.bufferSubData(gl.ARRAY_BUFFER, 16, h.pos);
    gl.bufferSubData(gl.ARRAY_BUFFER, 16 + h.pos.byteLength, new Float32Array([0, 0, 0, -1]));
    for (let k = 0; k < 3; k++) { gl.enableVertexAttribArray(k); gl.vertexAttribPointer(k, 4, gl.FLOAT, false, 16, k * 16); }
    gl.bindBuffer(gl.ARRAY_BUFFER, a);
    gl.bufferData(gl.ARRAY_BUFFER, h.att, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.UNSIGNED_BYTE, true, 4, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, h.idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.hair.push({ vao, bufs: [b, a, i], first: h.first, strands: h.strands });
  }

  private image(store: Map<object, WebGLTexture>, max: number, key: object, make: () => void): WebGLTexture {
    let t = store.get(key);
    const gl = this.gl;
    if (t) { store.delete(key); store.set(key, t); return t; }
    if (store.size >= max) { const [k, v] = store.entries().next().value!; gl.deleteTexture(v); store.delete(k); }
    t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    make();
    this.params(gl.LINEAR);
    store.set(key, t);
    return t;
  }
  private picTex(p: Pic): WebGLTexture | null {
    if (!this.tex.has(p) && !p.now) return null;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE7);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    return this.image(this.tex, 10, p, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, p.now!));
  }
  /** Kleine Fassung eines Fotos: liegt dauerhaft im Grafikspeicher, damit das Drehen nie auf ein Bild wartet */
  private small = new Map<Pic, WebGLTexture>();
  hasSmall(p: Pic) { return this.small.has(p); }
  async preload(p: Pic) {
    if (this.small.has(p)) return;
    const b = await p.small(HW, HH), gl = this.gl;
    if (this.small.has(p) || gl.isContextLost()) { b.close(); return; }
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE7);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, b);
    this.params(gl.LINEAR);
    b.close();
    this.small.set(p, t);
  }
  dropSmall() { for (const t of this.small.values()) this.gl.deleteTexture(t); this.small.clear(); }
  /** Bild liegt bereit (scharf oder klein) */
  has(f: Frame, split: number) { return (split >= 1 || this.any(f.plate)) && (split <= 0 || this.any(f.photo)); }
  sharp(f: Frame, split: number) { return (split >= 1 || this.tex.has(f.plate) || !!f.plate.now) && (split <= 0 || this.tex.has(f.photo) || !!f.photo.now); }
  private any(p: Pic) { return this.tex.has(p) || !!p.now || this.small.has(p); }
  private maskTex(f: Frame) {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE7);
    return this.image(this.masks, 60, f.body, () => {
      const d = new Uint8Array(HW * HH);
      for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) d[(HH - 1 - y) * HW + x] = Math.min(255, f.body[y * HW + x] + (y > HH * 0.62 ? f.skin[y * HW + x] : 0));
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, HW, HH, 0, gl.RED, gl.UNSIGNED_BYTE, d);
    });
  }
  private bind(unit: number, t: WebGLTexture, kind: number = this.gl.TEXTURE_2D) {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(kind, t);
  }
  private cam(p: Prog, c: Cam, L: V3, jx = 0, jy = 0) {
    const gl = this.gl, R = c.R;
    gl.uniformMatrix3fv(p.u('uR'), false, [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]]);
    gl.uniform3fv(p.u('uT'), c.t);
    gl.uniform4f(p.u('uK'), c.f, c.cx, c.cy, 0);
    gl.uniform2f(p.u('uJit'), jx, jy);
    gl.uniform3fv(p.u('uL'), L);
    gl.uniform1i(p.u('uGrid'), 1);
    this.bind(1, this.grid, gl.TEXTURE_3D);
  }

  /** Bilder einer Ansicht vorab entpacken */
  async load(f: Frame, split = 0.5) { await Promise.all([split > 0 ? f.photo.get() : null, split < 1 ? f.plate.get() : null]); }
  /** Zeichnet (oder verfeinert) eine Ansicht; gibt die Zahl der bisher gemittelten Durchgänge zurück */
  draw(f: Frame, light: Light, look: Look, o: DrawOpts): number {
    const gl = this.gl;
    if (!this.hair.length || !this.headVao || gl.isContextLost()) return 0;
    const sig = JSON.stringify([f.yaw, f.role, look, light.key, o.exposure]);
    const L = light.dir, ex = look.own ? 1 : Math.min(1.35, Math.max(0.6, light.skin[1] / 0.38));
    // Haarfarbe im Verhältnis zur Haut: so dunkeln Wurzeln die Kopfhaut ab
    this.tint = look.color.map((v, k) => Math.min(1, (v * ex * 1.1) / Math.max(0.05, light.skin[k]))) as V3;
    if (sig !== this.sig || !this.last || this.last !== f) {
      this.sig = sig;
      this.last = f;
      this.n = 0;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc.f);
      gl.viewport(0, 0, FW, FH);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      // Schatten der Haare auf der Haut
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shade.f);
      gl.clearColor(1, 0, 1, 1);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.headP.p);
      this.cam(this.headP, f.cam, L);
      gl.uniform1f(this.headP.u('uKey'), light.key);
      gl.uniform1f(this.headP.u('uIn'), 0);
      this.bind(5, this.root);
      gl.uniform1i(this.headP.u('uRoot'), 5);
      gl.bindVertexArray(this.headVao);
      gl.drawElements(gl.TRIANGLES, this.headN, gl.UNSIGNED_SHORT, 0);
    }
    const mask = this.maskTex(f), z0 = f.cam.t[2], pxcm = f.cam.f / z0, N = this.hair.reduce((n, c) => n + c.strands, 0);
    // Jeder Durchgang zeichnet genau so viele Haare, wie bei echter Haardicke sichtbar wären
    const share = Math.min(1, (Math.max(0.02, 0.0145 * pxcm) * this.parts) / this.hair.length), cnt = Math.max(1, Math.round(N * share));
    for (let k = 0; k < o.passes; k++) {
      const i = this.n;
      const jx = ((((i + 1) * 0.7548776662) % 1) - 0.5) * (2.2 / FW), jy = ((((i + 1) * 0.569840291) % 1) - 0.5) * (2.2 / FH);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.tmp.f);
      gl.viewport(0, 0, FW, FH);
      gl.clearColor(0, 0, 0, 0);
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.depthP.p);
      this.cam(this.depthP, f.cam, L, jx, jy);
      gl.uniform1f(this.depthP.u('uIn'), 0.06);
      gl.bindVertexArray(this.headVao);
      gl.drawElements(gl.TRIANGLES, this.headN, gl.UNSIGNED_SHORT, 0);
      const h = this.hairP;
      gl.useProgram(h.p);
      this.cam(h, f.cam, L, jx, jy);
      gl.uniform4fv(h.u('uSH'), light.sh);
      gl.uniform1f(h.u('uKey'), light.key);
      gl.uniform3fv(h.u('uCol'), look.color);
      gl.uniform3fv(h.u('uTip'), look.tip);
      gl.uniform4f(h.u('uMix'), look.tipMix, look.streak, look.gloss, look.lock ?? 0.6);
      gl.uniform1f(h.u('uExp'), o.exposure ?? 1);
      gl.uniform1f(h.u('uBodyZ'), z0 + 3.5);
      gl.uniform1f(h.u('uSeed'), (i * 0.618034) % 1);
      this.bind(2, mask);
      gl.uniform1i(h.u('uMask'), 2);
      // fortlaufendes Fenster über alle Teile
      let at = this.shift % N, rest = cnt, c = 0;
      while (at >= this.hair[c].strands) at -= this.hair[c++].strands;
      while (rest > 0) {
        const q = this.hair[c], n = Math.min(rest, q.strands - at), s = q.first[at], e = q.first[at + n];
        gl.bindVertexArray(q.vao);
        if (e > s) gl.drawElements(gl.LINES, e - s, gl.UNSIGNED_INT, s * 4);
        rest -= n; at = 0; c = (c + 1) % this.hair.length;
      }
      this.shift = (this.shift + cnt) % N;
      // aufsummieren
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc.f);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(this.copyP.p);
      this.bind(0, this.tmp.t);
      gl.uniform1i(this.copyP.u('uTex'), 0);
      gl.bindVertexArray(this.quad);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.n++;
    }
    this.finish(f, o.split ?? 0);
    return this.n;
  }
  private last: Frame | null = null;

  private finish(f: Frame, split: number) {
    const gl = this.gl, p = this.finP;
    const get = (q: Pic) => this.picTex(q) ?? this.small.get(q) ?? null;
    let plate = split < 1 ? get(f.plate) : null, photo = split > 0 ? get(f.photo) : null;
    plate ??= photo; photo ??= plate;
    if (!plate || !photo) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, FW, FH);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.useProgram(p.p);
    this.bind(0, this.acc.t); this.bind(2, plate); this.bind(3, this.shade.t); this.bind(4, photo);
    gl.uniform1i(p.u('uAcc'), 0); gl.uniform1i(p.u('uPlate'), 2); gl.uniform1i(p.u('uShade'), 3); gl.uniform1i(p.u('uPhoto'), 4);
    gl.uniform3fv(p.u('uTint'), this.tint);
    gl.uniform1f(p.u('uN'), Math.max(1, this.n));
    gl.uniform1f(p.u('uSplit'), split);
    gl.uniform1f(p.u('uBlur'), Math.min(1.7, Math.max(0.45, 21.5 / f.detail - 0.6)));
    gl.bindVertexArray(this.quad);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }
  /** Nur die Vorher/Nachher-Grenze verschieben, ohne neu zu rechnen */
  resplit(f: Frame, split: number) { if (this.last === f) this.finish(f, split); }
  /** Nur das echte Foto zeigen */
  photo(f: Frame) { this.last = null; this.finish(f, 1.01); }
  /** Mittlere Farbe der gezeichneten Haare (linear) dort, wo `on` zutrifft; dazu die Deckung */
  measure(on?: (x: number, y: number) => boolean): { mean: V3; alpha: Uint8Array } {
    const gl = this.gl, half = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float'), px = half ? new Float32Array(FW * FH * 4) : new Uint8Array(FW * FH * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.acc.f);
    gl.readPixels(0, 0, FW, FH, gl.RGBA, half ? gl.FLOAT : gl.UNSIGNED_BYTE, px);
    const alpha = new Uint8Array(HW * HH), k = 1 / (Math.max(1, this.n) * (half ? 1 : 255)), m: V3 = [0, 0, 0];
    let n = 0;
    for (let y = 0; y < HH; y++) for (let x = 0; x < HW; x++) {
      const i = ((FH - 1 - y * 2) * FW + x * 2) * 4, a = px[i + 3] * k;
      alpha[y * HW + x] = Math.min(255, a * 255);
      if (a < 0.9 || (on && !on(x, y))) continue;
      for (let c = 0; c < 3; c++) m[c] += px[i + c] * k;
      n++;
    }
    return { mean: n > 60 ? (m.map((v) => v / n) as V3) : [0, 0, 0], alpha };
  }
  get ready() { return this.hair.length > 0; }
  invalidate() { this.sig = ''; }
  /** Grafikspeicher zurückgeben */
  free() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

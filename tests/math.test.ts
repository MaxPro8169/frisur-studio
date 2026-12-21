import { CANON_V } from '../src/data/canonical';
import { poseOf, fuse, NV } from '../src/scan/reconstruct';
import { procrustes } from '../src/math';

// Kopf um Y drehen (Grad), um X neigen, dann in "Pixelraum" abbilden (x*20+640, y*20, z*20)
function synth(yawDeg: number, pitchDeg: number, scale = 21, noise = 0) {
  const a = (yawDeg * Math.PI) / 180, b = (pitchDeg * Math.PI) / 180;
  const out = new Float32Array(478 * 3);
  for (let i = 0; i < NV; i++) {
    let x = CANON_V[i * 3], y = CANON_V[i * 3 + 1], z = CANON_V[i * 3 + 2];
    // Kopf dreht sich nach links (eigene Sicht) = Nase nach +x  => Rotation um +y
    [x, z] = [x * Math.cos(a) + z * Math.sin(a), -x * Math.sin(a) + z * Math.cos(a)];
    // Kinn senken = Nase nach unten => Rotation um +x
    [y, z] = [y * Math.cos(b) - z * Math.sin(b), y * Math.sin(b) + z * Math.cos(b)];
    out[i * 3] = x * scale + 640 + (Math.random() - 0.5) * noise;
    out[i * 3 + 1] = y * scale - 480 + (Math.random() - 0.5) * noise;
    out[i * 3 + 2] = z * scale + (Math.random() - 0.5) * noise;
  }
  return out;
}

let fails = 0;
const check = (name: string, ok: boolean, info = '') => {
  console.log((ok ? 'OK   ' : 'FAIL ') + name + ' ' + info);
  if (!ok) fails++;
};

const f = poseOf(synth(0, 0));
check('frontal yaw≈0', Math.abs(f.yaw) < 0.5 && Math.abs(f.pitch) < 0.5, `yaw=${f.yaw.toFixed(2)} pitch=${f.pitch.toFixed(2)}`);
check('scale recovered', Math.abs(f.T.s - 1 / 21) < 1e-3, `s=${f.T.s}`);
const l = poseOf(synth(30, 0));
check('Kopf nach links gedreht => yaw −30 (rechte Seite sichtbar)', Math.abs(l.yaw + 30) < 0.5, `yaw=${l.yaw.toFixed(2)}`);
const r = poseOf(synth(-30, 0));
check('Kopf nach rechts gedreht => yaw +30', Math.abs(r.yaw - 30) < 0.5, `yaw=${r.yaw.toFixed(2)}`);
const d = poseOf(synth(0, 25));
check('Kinn gesenkt => pitch +25 (Oberkopf sichtbar)', Math.abs(d.pitch - 25) < 0.8, `pitch=${d.pitch.toFixed(2)}`);

// Fusion mit Rauschen: verformtes Gesicht (breiterer Kiefer) aus 3 Ansichten
const frames = [0, 30, -30, 15, -15].map((y) => {
  const pix = synth(y, 0, 21, 6);
  const p = poseOf(pix);
  return { pix, T: p.T, camDir: p.camDir, q: 1 };
});
const fused = fuse(frames);
let err = 0;
for (let i = 0; i < NV; i++) err += Math.hypot(fused[i * 3] - CANON_V[i * 3], fused[i * 3 + 1] - CANON_V[i * 3 + 1], fused[i * 3 + 2] - CANON_V[i * 3 + 2]);
err /= NV;
const single = poseOf(synth(0, 0, 21, 6));
let err1 = 0;
const src = synth(0, 0, 21, 6);
const T = procrustes(src, CANON_V, NV);
for (let i = 0; i < NV; i++) {
  const p = [src[i * 3], src[i * 3 + 1], src[i * 3 + 2]];
  const R = T.R;
  const q = [0, 1, 2].map((k) => T.s * (R[k * 3] * p[0] + R[k * 3 + 1] * p[1] + R[k * 3 + 2] * p[2]) + T.t[k]);
  err1 += Math.hypot(q[0] - CANON_V[i * 3], q[1] - CANON_V[i * 3 + 1], q[2] - CANON_V[i * 3 + 2]);
}
err1 /= NV;
void single;
check('Fusion genauer als Einzelbild', err < err1, `fusion=${err.toFixed(3)} cm, einzel=${err1.toFixed(3)} cm`);
check('Fusionsfehler < 1 mm', err < 0.1, `${(err * 10).toFixed(2)} mm`);
process.exit(fails ? 1 : 0);

import { makeHeadModel } from '../head/head';
import { clamp } from '../math';
import { bakeHull, carveHull, fitAxis, refineCams, dirOf, fitSkullToHull, HullData, makeCams, NPHI, NTH, skullR, smoothGrid, viewsFrom } from './hull';
import { fuse, poseOf, Scan } from './reconstruct';
import type { Capture } from './turntable';

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Aus den Aufnahmen eines (Rundum-)Scans den 3D-Kopf berechnen */
export async function scanFromCapture(cap: Capture, onProgress: (t: string, f: number) => void): Promise<Scan> {
  const faceKeys = cap.keys.filter((k) => k.pix && k.role !== 'hairline');
  if (!faceKeys.length) throw new Error('Kein Gesicht gefunden. Schau zu Beginn gerade in die Kamera.');
  onProgress('Gesichtsform wird berechnet …', 0.05);
  await tick();
  const maxSharp = Math.max(1, ...faceKeys.map((k) => k.sharp));
  const posed = faceKeys.map((k) => ({ pix: k.pix!, ...poseOf(k.pix!), q: 0.4 + 0.6 * (k.sharp / maxSharp) }));
  const pts0 = fuse(posed);
  const pts = new Float32Array(pts0.length);
  for (let i = 0; i < pts.length; i++) pts[i] = pts0[i] * cap.scale;
  const hm0 = makeHeadModel(pts);

  onProgress('Kameraposen werden bestimmt …', 0.15);
  await tick();
  const cams = makeCams(cap, pts);
  if (import.meta.env.DEV) Object.assign(window, { __cams: cams, __hullMod: await import('./hull'), __hm0: hm0 });
  const views = viewsFrom(cams, pts);
  const turnViews = cams.filter((c) => c.key.role === 'turn' || c.key.role === 'top');
  const scan: Scan = {
    pts,
    views,
    frames: cap.track.length,
    createdAt: Date.now(),
    info: { mode: cap.mode, scale: cap.scale, closed: cap.closed, hairUp: cap.hairUp, hairNat: cap.hairNat, keyCount: cap.keys.length },
  };
  if (turnViews.length < 5) return scan; // zu wenige Ansichten für eine Hülle

  onProgress('3D-Hülle (Kopf + Haare) wird berechnet …', 0.3);
  await tick();
  const c = hm0.skull.c;
  onProgress('Drehachse wird bestimmt …', 0.22);
  await tick();
  const axis = fitAxis(cams, c);
  if (import.meta.env.DEV) console.info('Drehachse', axis);
  const prior = (d: [number, number, number]) => skullR(hm0.skull, c, d) + 1.2;
  let carved = carveHull(cams, c, prior);
  let r = smoothGrid(carved.r, 1);
  // Hinterkopf-Kameras an den Silhouetten nachjustieren und neu schnitzen
  for (let pass = 0; pass < 2; pass++) {
    onProgress('Kameraposen werden verfeinert …', 0.4 + pass * 0.07);
    await tick();
    refineCams(cams, c, r);
    carved = carveHull(cams, c, prior);
    r = smoothGrid(carved.r, 1);
  }
  onProgress('Fotos werden auf den Kopf projiziert …', 0.55);
  await tick();
  // Für die Haar-/Hautkarte und Textur
  let baked = bakeHull(cams, c, r);
  let hull: HullData = { c, r, hairP: baked.hairP, seen: carved.seen, tex: baked.tex };

  onProgress('Schädel unter den Haaren wird geschätzt …', 0.8);
  await tick();
  const skull = fitSkullToHull(hm0.skull, hull, hm0);

  // Nicht gesehene Bereiche (z. B. Hinterkopf beim Schnell-Scan): Schädel + typische Haardicke
  const tSeen: number[] = [];
  for (let j = 2; j < NTH * 0.6; j++)
    for (let i = 0; i < NPHI; i++) {
      const k = j * NPHI + i;
      if (carved.seen[k] > 0.6 && hull.hairP[k] > 0.6) tSeen.push(r[k] - skullR(skull, c, dirOf(i, j)));
    }
  tSeen.sort((a, b) => a - b);
  const tFill = tSeen.length ? clamp(tSeen[tSeen.length >> 1], 0.2, 6) : 1;
  let filled = false;
  const r2 = new Float32Array(r);
  for (let j = 0; j <= NTH; j++)
    for (let i = 0; i < NPHI; i++) {
      const k = j * NPHI + i;
      const w = carved.seen[k];
      if (w >= 0.99) continue;
      const fill = skullR(skull, c, dirOf(i, j)) + tFill;
      r2[k] = r[k] * w + fill * (1 - w);
      filled = true;
    }
  if (filled) {
    r = smoothGrid(r2, 2);
    baked = bakeHull(cams, c, r);
    hull = { c, r, hairP: baked.hairP, seen: carved.seen, tex: baked.tex };
  }
  scan.hull = hull;
  scan.skull = skull;
  onProgress('Fertig', 1);
  return scan;
}

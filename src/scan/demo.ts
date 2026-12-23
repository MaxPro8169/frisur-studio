import type { Cam } from '../core/camera';
import type { Template } from '../core/head';
import { Pic } from '../core/pic';
import { Frame, HH, HW, Light } from '../photo/frame';
import type { Scan } from './build';

/** Beispielkopf (echter 3D-Kopfscan, rundum fotografiert) */
export async function loadDemo(tp: Template): Promise<Scan> {
  const u = import.meta.env.BASE_URL + 'demo/', meta = (await (await fetch(u + 'demo.json')).json()) as { cams: (Cam & { yaw: number })[]; light: Light };
  const frames = await Promise.all(meta.cams.map(async (m, i): Promise<Frame> => {
    const n = String(i).padStart(2, '0'), [a, b] = await Promise.all([fetch(`${u}${n}.webp`), fetch(`${u}m${n}.webp`)].map(async (r) => (await r).blob()));
    const photo = new Pic(a), im = await createImageBitmap(b), c = document.createElement('canvas');
    c.width = HW; c.height = HH;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(im, 0, 0, HW, HH);
    im.close();
    const d = g.getImageData(0, 0, HW, HH).data, body = new Uint8Array(HW * HH), zero = new Uint8Array(HW * HH);
    for (let k = 0; k < body.length; k++) body[k] = d[k * 4];
    return { photo, plate: photo, cam: { f: m.f, cx: m.cx, cy: m.cy, R: m.R, t: m.t }, hair: zero, skin: zero, body, yaw: m.yaw, role: 'turn', detail: 21.4 };
  }));
  frames.sort((x, y) => x.yaw - y.yaw);
  return { id: 'demo', made: 0, frames, light: meta.light, U: tp.A.slice(), scale: 1, iris: true, skull: { w: 1, h: 1, d: 1 }, full: true, demo: true };
}

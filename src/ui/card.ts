import { Fade, fadeMin, HairParams } from '../hair/params';
import { $, cm, h } from './dom';
import type { Viewer } from './viewer';

export const FADE: Record<Fade, string> = { none: 'kein Fade', 'taper-low': 'Low Taper Fade', 'taper-mid': 'Mid Taper Fade', 'taper-high': 'High Taper Fade', low: 'Low Fade', mid: 'Mid Fade', high: 'High Fade', drop: 'Drop Fade', burst: 'Burst Fade' }, PART = { none: 'kein Scheitel', left: 'Scheitel links', center: 'Mittelscheitel', right: 'Scheitel rechts' };

/** Friseurkarte: mehrere Ansichten, Längen und Ansage als ein Bild */
export async function openCard(o: { viewer: Viewer; name: string; ask: string; p: HairParams; real: boolean; changed: boolean; split: number }) {
  const dlg = $<HTMLDialogElement>('sheet'), v = o.viewer, body = h('div', { class: 'dbody' }, h('p', {}, 'Ansichten werden gezeichnet …'));
  const close = () => dlg.close();
  dlg.replaceChildren(h('div', { class: 'dhead' }, h('h2', {}, 'Friseurkarte'), h('button', { class: 'txt', onclick: close }, 'Schließen')), body);
  dlg.showModal();
  const want = v.full ? [0, 40, 90, 180] : [0, 35, -35].filter((a) => a >= v.min - 6 && a <= v.max + 6), fs = [...new Set(want.map((a) => v.nearest(a)))], pics: HTMLCanvasElement[] = [];
  for (const f of fs) { pics.push(await v.still(f, { split: o.split, passes: 20 })); if (!dlg.open) return; }
  await document.fonts.load('700 60px "Sofia Sans Extra Condensed Variable"').catch(() => undefined);
  const W = 1200, n = pics.length, cols = n > 1 ? 2 : 1, pw = (W - 48 * 2 - 24 * (cols - 1)) / cols, ph = pw * 1.12, rows = Math.ceil(n / cols), top = 150, y1 = top + rows * (ph + 24);
  const c = h('canvas', { width: W, height: 10 }), g = c.getContext('2d')!, F = (s: number, w = 500) => `${w} ${s}px "Sofia Sans Variable", sans-serif`;
  const wrap = (t: string, w: number) => { const out: string[] = []; let l = ''; for (const x of t.split(' ')) { if (g.measureText(l + ' ' + x).width > w && l) { out.push(l); l = x; } else l = l ? l + ' ' + x : x; } return [...out, l]; };
  g.font = F(36);
  const ask = o.changed ? [] : wrap(o.ask, W - 96), p = o.p;
  const info = o.real ? [] : [[['Vorn', cm(p.front)], ['Oben', cm(p.top)], ['Wirbel', cm(p.crown)], ['Seiten', cm(p.side)], ['Nacken', cm(p.back)]]][0];
  const cuts = o.real ? '' : [p.fade === 'none' ? '' : `${FADE[p.fade]} ${p.skin > 0.9 ? 'auf Haut' : `auf ${(fadeMin(p) * 10).toFixed(1).replace('.', ',')} mm`}`, PART[p.part], p.cut > 0.5 ? 'harte Kante zum Deckhaar' : ''].filter(Boolean).join(', ');
  c.height = Math.round(y1 + 30 + ask.length * 48 + (info.length ? 210 : 0) + 40);
  g.fillStyle = '#f3f5f6'; g.fillRect(0, 0, W, c.height);
  g.fillStyle = '#15191c'; g.font = '750 92px "Sofia Sans Extra Condensed Variable", sans-serif';
  g.fillText(o.name, 48, 108, W - 96);
  pics.forEach((q, i) => { const x = 48 + (i % cols) * (pw + 24), y = top + ((i / cols) | 0) * (ph + 24), sw = 760, sh = sw * 1.12; g.save(); g.beginPath(); g.roundRect(x, y, pw, ph, 14); g.clip(); g.drawImage(q, 60, 130, sw, sh, x, y, pw, ph); g.restore(); });
  g.fillStyle = '#15191c'; g.font = F(36);
  let y = y1 + 44;
  for (const l of ask) { g.fillText(l, 48, y); y += 48; }
  if (info.length) {
    y += 14;
    info.forEach(([a, b], i) => { const x = 48 + (i * (W - 96)) / info.length; g.fillStyle = '#4c565c'; g.font = F(28); g.fillText(a, x, y); g.fillStyle = '#15191c'; g.font = F(42, 750); g.fillText(b, x, y + 48); });
    g.fillStyle = '#15191c'; g.font = F(32); g.fillText(cuts, 48, y + 112, W - 96);
  }
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.92));
  if (!blob || !dlg.open) return;
  const file = new File([blob], `${o.name.replace(/[^\wäöüÄÖÜß-]+/g, '-')}.jpg`, { type: 'image/jpeg' }), url = URL.createObjectURL(blob);
  dlg.onclose = () => { URL.revokeObjectURL(url); dlg.replaceChildren(); };
  const can = !!navigator.canShare?.({ files: [file] });
  body.replaceChildren(h('img', { src: url, alt: `Friseurkarte ${o.name}`, class: 'kimg' }), h('div', { class: 'row' },
    can ? h('button', { class: 'btn pri', onclick: () => void navigator.share({ files: [file], title: o.name }).catch(() => undefined) }, 'Teilen oder sichern') : null,
    h('a', { class: 'btn' + (can ? '' : ' pri'), href: url, download: file.name }, 'Bild speichern')));
}

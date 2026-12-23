import type { FaceFacts, HairFacts, Verdict } from '../analysis/analyse';
import type { LineResult } from '../analysis/hairline';
import { project } from '../core/camera';
import { Head, skullPoint } from '../core/head';
import { Fade, fadeMin, HairParams, lineAt, Part } from '../hair/params';
import { COLORS, Style } from '../hair/styles';
import type { Frame } from '../photo/frame';
import { cm, h } from './dom';

export interface Tune { line: number; density: number }
export interface Paint { id: string; custom: string; gloss: number }

export interface Row { id: string; name: string; v: Verdict | null; thumb: string | null; group: Style['group'] | 'own'; tag?: 'fade'; tag2?: Style['tag'] }
export const FILTERS = ['Passt zu dir', 'Alle', 'Fades', 'Buzz Cut', 'Mullet & Wolf', 'Kurz', 'Mittel', 'Lang', 'Gemerkt'] as const;
export type Filter = (typeof FILTERS)[number];

export function stylesPanel(o: { rows: Row[]; filter: Filter; favs: string[]; cur: string; onFilter: (f: Filter) => void; onPick: (id: string) => void; watch: (el: HTMLElement, id: string) => void }): Node[] {
  const list = o.rows.filter((r) => {
    if (r.id === 'own') return o.filter !== 'Gemerkt';
    if (o.filter === 'Alle') return true;
    if (o.filter === 'Passt zu dir') return r.v!.label === 'passt';
    if (o.filter === 'Gemerkt') return o.favs.includes(r.id);
    if (o.filter === 'Fades') return r.tag === 'fade';
    if (o.filter === 'Buzz Cut') return r.tag2 === 'buzz';
    if (o.filter === 'Mullet & Wolf') return r.tag2 === 'mullet';
    return r.group === o.filter.toLowerCase();
  });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Filter' }, ...FILTERS.map((f) => h('button', { 'aria-pressed': String(f === o.filter), onclick: () => o.onFilter(f) }, f)));
  const grid = h('div', { class: 'grid' }, ...list.map((r) => {
    const box = h('span', { class: 'th' }), label = r.v ? r.v.label : 'jetzt';
    if (r.thumb) box.append(h('img', { src: r.thumb, alt: '', loading: 'lazy' }));
    const b = h('button', { class: 'st', 'aria-pressed': String(r.id === o.cur), 'data-id': r.id, onclick: () => o.onPick(r.id) }, box, h('strong', {}, r.name), h('span', { class: 'vd ' + (r.v ? label.replace(' ', '-') : 'own') }, r.v ? `${label} · ${r.v.score}` : 'So siehst du heute aus'));
    if (!r.thumb) o.watch(box, r.id);
    return b;
  }));
  const none = list.length ? null : h('p', { class: 'empty' }, o.filter === 'Gemerkt' ? 'Noch nichts gemerkt. Tippe unter dem Bild auf das Lesezeichen.' : 'Keine Treffer.');
  return [chips, none ?? grid];
}

const FADES: [Fade, string][] = [['none', 'Ohne'], ['taper-low', 'Low Taper'], ['taper-mid', 'Mid Taper'], ['taper-high', 'High Taper'], ['low', 'Low Fade'], ['mid', 'Mid Fade'], ['high', 'High Fade'], ['drop', 'Drop Fade'], ['burst', 'Burst Fade']];
/** Aufsätze der Haarschneidemaschine in mm */
const GUARDS = [0.5, 1.5, 3, 4.5, 6, 9, 12, 15, 18, 21, 25];
const PARTS: [Part, string][] = [['none', 'Ohne'], ['left', 'Links'], ['center', 'Mitte'], ['right', 'Rechts']];
const pct = (v: number) => `${Math.round(v * 100)} %`;

export function adjustPanel(p: HairParams, t: Tune, set: (live: boolean) => void, reset: () => void, o: { buzz: boolean; again: () => void; side: () => void }, changed: boolean): Node[] {
  // Längen: feine Schritte unten, grobe oben
  const lenTo = (v: number) => 0.1 + 49.9 * (v / 100) ** 2.4, lenOf = (l: number) => 100 * (Math.max(0, l - 0.1) / 49.9) ** (1 / 2.4);
  const slide = (name: string, v: number, show: (x: number) => string, put: (x: number) => void, min = 0, max = 100, to = (x: number) => x, of = (x: number) => x) => {
    const out = h('output', {}, show(v)), i = h('input', { type: 'range', min: String(min), max: String(max), step: 'any', value: String(of(v)), 'aria-label': name });
    const fill = () => i.style.setProperty('--f', `${((+i.value - min) / (max - min)) * 100}%`);
    fill();
    i.addEventListener('input', () => { const x = to(+i.value); put(x); out.textContent = show(x); i.setAttribute('aria-valuetext', show(x)); fill(); set(true); });
    i.addEventListener('change', () => set(false));
    return h('label', { class: 'sl' }, h('span', {}, name), out, i);
  };
  const len = (name: string, k: 'front' | 'top' | 'crown' | 'side' | 'back') => slide(name, p[k], cm, (x) => (p[k] = x), 0, 100, lenTo, lenOf);
  const unit = (name: string, k: 'skin' | 'curl' | 'messy' | 'lift' | 'hold' | 'cut' | 'clump', show = pct) => slide(name, p[k], show, (x) => (p[k] = x), 0, 100, (x) => x / 100, (x) => x * 100);
  const seg = <T extends string>(name: string, list: [T, string][], cur: T, put: (v: T) => void) => {
    const g = h('div', { class: list.length > 5 ? 'pick many' : 'pick', role: 'group', 'aria-label': name }, ...list.map(([v, l]) => h('button', { 'aria-pressed': String(v === cur), onclick: (e: Event) => { put(v); g.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget))); set(false); } }, l)));
    return h('div', { class: 'sg' }, h('span', {}, name), g);
  };
  const curlName = (v: number) => (v < 0.08 ? 'glatt' : v < 0.24 ? 'leicht wellig' : v < 0.5 ? 'wellig' : v < 0.85 ? 'lockig' : 'kraus');
  const box = (t: string, ...k: Node[]) => h('fieldset', {}, h('legend', {}, t), ...k);
  const mm = (v: number) => `${String(v).replace('.', ',')} mm`, all = [p.front, p.top, p.crown, p.side, p.back], same = GUARDS.find((g) => all.every((v) => Math.abs(v * 10 - g) < 0.3));
  const up = (v: number) => (Math.abs(v) < 0.1 ? 'wie üblich' : `${Math.abs(v).toFixed(1).replace('.', ',')} cm ${v > 0 ? 'höher' : 'tiefer'}`);
  return [
    h('div', { class: 'adj' },
      ...(o.buzz ? [box('Aufsatz', seg('Rundum gleich', GUARDS.map((g) => [String(g), mm(g)] as [string, string]), String(same ?? ''), (v) => { const l = +v / 10; p.front = p.top = p.crown = p.side = p.back = l; p.vol = 0.1 + l / 4; p.volSide = 0.1 + l / 10; queueMicrotask(o.again); }))] : []),
      box('Fade', seg('Art', FADES, p.fade, (v) => { p.fade = v; o.side(); }),
        slide('Höhe', p.fadeUp, up, (v) => (p.fadeUp = v), -2, 2.5), slide('Verlauf', p.fadeLen, (v) => (v < 0.8 ? 'kurz und hart' : v > 1.25 ? 'lang und weich' : 'normal'), (v) => (p.fadeLen = v), 0.5, 1.6),
        unit('Unten', 'skin', () => (p.skin > 0.9 ? 'auf Haut' : mm(Math.round(fadeMin(p) * 100) / 10))), unit('Harte Kante zum Deckhaar', 'cut')),
      box('Längen', len('Vorn', 'front'), len('Oben', 'top'), len('Wirbel', 'crown'), len('Seiten', 'side'), len('Nacken', 'back')),
      box('Fall', seg('Scheitel', PARTS, p.part, (v) => (p.part = v)),
        slide('Richtung', p.flow, (v) => (v > 0.2 ? 'nach vorn' : v < -0.2 ? 'nach hinten' : 'neutral'), (v) => (p.flow = v), -1, 1),
        slide('Seitlich', p.sweep, (v) => (v > 0.12 ? 'zu deiner linken Seite' : v < -0.12 ? 'zu deiner rechten Seite' : 'mittig'), (v) => (p.sweep = v), -1, 1),
        slide('Tolle vorn', p.quiff, pct, (v) => (p.quiff = v), 0, 1)),
      box('Struktur', unit('Locken', 'curl', curlName),
        slide('Fülle oben', p.vol, cm, (v) => (p.vol = v), 0.2, 6), slide('Fülle seitlich', p.volSide, cm, (v) => (p.volSide = v), 0, 4),
        unit('Unordnung', 'messy'), unit('Strähnig', 'clump'), unit('Halt', 'hold')),
      box('Dein Ansatz', slide('Haaransatz', t.line, (v) => (Math.abs(v) < 0.05 ? 'wie gemessen' : `${Math.abs(v).toFixed(1).replace('.', ',')} cm ${v > 0 ? 'höher' : 'tiefer'}`), (v) => (t.line = v), -2, 3), slide('Haardichte', t.density, pct, (v) => (t.density = v), 0.35, 1.5)),
      h('button', { class: 'btn', disabled: !changed, onclick: reset, id: 'reset' }, 'Zurücksetzen')),
  ];
}

export function colorPanel(p: Paint, natural: string, naturalName: string, set: () => void): Node[] {
  const item = (id: string, name: string, bg: string) => h('button', { class: 'sw', 'aria-pressed': String(p.id === id), onclick: () => { p.id = id; set(); } }, h('i', { style: `background:${bg}` }), name);
  const own = h('input', { type: 'color', value: p.custom, 'aria-label': 'Eigene Farbe' });
  own.addEventListener('input', () => { p.custom = own.value; p.id = 'custom'; set(); });
  const g = h('input', { type: 'range', min: '0', max: '2', step: 'any', value: String(p.gloss), 'aria-label': 'Glanz' });
  g.style.setProperty('--f', `${p.gloss * 50}%`);
  g.addEventListener('input', () => { p.gloss = +g.value; g.style.setProperty('--f', `${p.gloss * 50}%`); set(); });
  return [
    h('div', { class: 'sws' }, item('own', `Deine (${naturalName})`, natural), ...COLORS.map((c) => item(c.id, c.name, c.streak ? `repeating-linear-gradient(100deg,${c.c} 0 7px,${c.tip} 7px 11px)` : c.tip ? `linear-gradient(${c.c} 25%,${c.tip})` : c.c)),
      h('label', { class: 'sw', 'aria-pressed': String(p.id === 'custom') }, own, 'Eigene')),
    h('label', { class: 'sl' }, h('span', {}, 'Glanz'), h('output', {}, ''), g),
  ];
}

/** Haarlängen lassen sich von außen nur grob messen: ehrlich als Bereich angeben */
const span = (v: number) => (v < 0.7 ? 'unter 1 cm' : v < 2 ? '1 bis 3 cm' : v < 4.5 ? '2 bis 5 cm' : v < 8 ? '5 bis 9 cm' : v < 14 ? '8 bis 15 cm' : `über ${Math.round(v / 5) * 5 - 5} cm`);
const SHAPES = { oval: 'Oval', rund: 'Rund', eckig: 'Markant', länglich: 'Länglich', herz: 'Herzförmig', diamant: 'Diamantförmig' };

/** Haaransatz auf dem echten Foto eingezeichnet */
export async function lineShot(f: Frame, head: Head, r: LineResult): Promise<HTMLCanvasElement> {
  const c = document.createElement('canvas'), g = c.getContext('2d')!, im = await f.photo.get();
  const top = project(f.cam, skullPoint(head.R, 0, 88).p), chin = project(f.cam, [head.lm[152 * 3], head.lm[152 * 3 + 1], head.lm[152 * 3 + 2]]), H = (chin[1] - top[1]) * 0.95, y0 = top[1] - H * 0.16, W = H * 1.12, x0 = (top[0] + chin[0]) / 2 - W / 2;
  c.width = 560; c.height = 500;
  const k = 560 / W;
  g.drawImage(im, x0, y0, W, H, 0, 0, 560, H * k);
  const at = (az: number, el: number) => { const q = project(f.cam, skullPoint(head.R, az, el).p); return [(q[0] - x0) * k, (q[1] - y0) * k] as const; };
  g.strokeStyle = '#d02f3e'; g.lineWidth = 5; g.lineJoin = g.lineCap = 'round';
  g.setLineDash(r.front ? [] : [12, 12]);
  g.beginPath();
  for (let a = -56; a <= 56; a += 2) g.lineTo(...at(a, lineAt(r.line, a)));
  g.stroke();
  g.setLineDash([]);
  const p = at(0, r.line.l[0]), b = project(f.cam, [0, (head.lm[66 * 3 + 1] + head.lm[296 * 3 + 1]) / 2, head.lm[9 * 3 + 2]]), by = (b[1] - y0) * k, bx = (b[0] - x0) * k;
  g.strokeStyle = '#1d3fa6'; g.lineWidth = 4;
  g.beginPath(); g.moveTo(...p); g.lineTo(bx, by); g.moveTo(bx - 14, by); g.lineTo(bx + 14, by); g.stroke();
  g.font = '700 26px "Sofia Sans Variable", sans-serif'; g.lineWidth = 6; g.strokeStyle = '#fff'; g.fillStyle = '#1d3fa6';
  const t = cm(r.forehead), ty = (p[1] + by) / 2 + 9;
  g.strokeText(t, bx + 16, ty); g.fillText(t, bx + 16, ty);
  return c;
}

export function factsPanel(o: { f: FaceFacts; h: HairFacts; r: LineResult; shot: HTMLCanvasElement | null; full: boolean; demo: boolean; views: number; iris: boolean; onScan: () => void; onDrop: () => void }): Node[] {
  const { f, h: a, r } = o, dl = (...k: [string, string][]) => h('dl', {}, ...k.flatMap(([t, d]) => [h('dt', {}, t), h('dd', {}, d)]));
  const out: Node[] = [];
  const sec = (t: string, ...k: (Node | null)[]) => out.push(h('section', { class: 'fx' }, h('h3', {}, t), ...k.filter((x): x is Node => !!x)));
  const c = `rgb(${a.color.map((v) => Math.round(255 * Math.pow(v, 1 / 2.2))).join(' ')})`;
  if (o.demo) sec('Beispielkopf', h('p', {}, 'Das ist nicht dein Kopf. Nach deinem Scan stehen hier deine eigenen Werte: Haarstruktur, Haaransatz, jetzige Längen und Gesichtsform.'), h('button', { class: 'btn pri', onclick: o.onScan }, 'Kopf scannen'));
  else {
    let zoom: HTMLElement | null = null;
    if (a.patch) { a.patch.className = 'lupe'; a.patch.setAttribute('role', 'img'); a.patch.setAttribute('aria-label', 'Nahaufnahme deiner Haare'); zoom = h('figure', {}, a.patch, h('figcaption', {}, 'Deine echten Haare, vergrößert aus dem schärfsten Bild')); }
    sec('Deine Haare', zoom, dl(['Struktur', a.bald ? 'zu kurz zum Messen' : a.sure < 0.1 ? (a.top <= 1.6 ? 'zu kurz für ein sicheres Ergebnis' : `wohl ${a.type}, Bild zu unscharf für ein sicheres Ergebnis`) : a.type], ['Farbe', a.colorName], ['Jetziger Schnitt', a.text], ...(a.bald ? [] : ([['Oben', span(a.top)], ['Seiten', span(a.side)], ['Nacken', o.full ? span(a.back) : 'nicht gescannt']] as [string, string][]))), h('i', { class: 'tone', style: `background:${c}` }));
  }
  sec(o.demo ? 'Stirn und Ansatz des Beispielkopfs' : 'Stirn und Haaransatz', o.shot, dl(['Stirnhöhe', cm(f.forehead)], ['Ansatz', o.demo ? 'Standardlinie' : !r.front ? 'verdeckt, Linie geschätzt' : a.recede > 0.35 ? 'Geheimratsecken sichtbar' : 'gleichmäßig']), !r.front && !o.demo ? h('p', { class: 'fine' }, 'Beim nächsten Scan die Haare im zweiten Schritt ganz aus der Stirn streichen, dann wird die Linie gemessen.') : null);
  sec('Gesicht und Kopf', dl(['Gesichtsform', SHAPES[f.shape]], ['Gesichtslänge', cm(f.length)], ['Wangenbreite', cm(f.cheek)], ['Kieferbreite', cm(f.jaw)], ['Kopfumfang', `ca. ${Math.round(f.head)} cm`], ['Kopfbreite × -tiefe', `${f.width.toFixed(1).replace('.', ',')} × ${f.depth.toFixed(1).replace('.', ',')} cm`]), o.iris ? null : h('p', { class: 'fine' }, 'Die Augen waren zu klein im Bild, darum ist die Größe geschätzt.'));
  if (!o.demo) sec('Scan', h('p', {}, `${o.views} Blickwinkel${o.full ? ', rundum vollständig' : '. Der Hinterkopf fehlt; dafür brauchst du den Rundum-Scan'}.`), h('div', { class: 'row' }, h('button', { class: 'btn', onclick: o.onScan }, 'Neu scannen'), h('button', { class: 'btn', onclick: o.onDrop }, 'Scan löschen')));
  out.push(h('p', { class: 'fine' }, 'Beispielkopf und Kopfvorlage: „Infinite, 3D Head Scan“ von Lee Perry-Smith, CC BY 3.0, bearbeitet. Gesichtserkennung: MediaPipe.'));
  return out;
}

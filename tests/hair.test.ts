import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FaceFacts, HairFacts, judge } from '../src/analysis/analyse';
import { fitHead, parseTemplate, skullPoint, skullRadius } from '../src/core/head';
import { grow, lengthAt, RH, RW, stubble } from '../src/hair/grow';
import { defaultLine, Fade, lineAt } from '../src/hair/params';
import { COLORS, styleBy, STYLES } from '../src/hair/styles';

const raw = readFileSync(new URL('../public/head.bin', import.meta.url));
const head = fitHead(parseTemplate(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer), null, 1), line = defaultLine();
const face = (o: Partial<FaceFacts> = {}): FaceFacts => ({ shape: 'oval', length: 18.5, cheek: 13.8, jaw: 10.8, brow: 11.8, forehead: 5.8, head: 57, width: 15.4, depth: 19.5, ...o });
const hair = (o: Partial<HairFacts> = {}): HairFacts => ({ color: [0.05, 0.03, 0.02], colorName: '', curl: 0.1, type: 'glatt', sure: 1, top: 12, front: 12, side: 3, back: 3, long: 0, fringe: false, recede: 0, bald: false, patch: null, text: '', ...o });

test('Katalog: eindeutig, vollständig, mit Vorschaubild', () => {
  assert.ok(STYLES.length >= 55);
  assert.equal(new Set(STYLES.map((s) => s.id)).size, STYLES.length);
  assert.equal(new Set(COLORS.map((s) => s.id)).size, COLORS.length);
  for (const s of STYLES) {
    assert.ok(s.ask.length > 10 && s.text.length > 10, s.id);
    assert.ok(existsSync(new URL(`../public/demo/t/${s.id}.webp`, import.meta.url)), `Vorschau fehlt: ${s.id}`);
    for (const v of Object.values(s.p)) if (typeof v === 'number') assert.ok(Number.isFinite(v));
  }
});

for (const s of STYLES) test(`Haare wachsen: ${s.name}`, () => {
  const h = grow({ R: head.R, line, p: s.p, density: 1, quality: 0.04, seed: 5 });
  assert.ok(h.strands > 500, `${h.strands} Haare`);
  assert.equal(h.first.length, h.strands + 1);
  let inside = 0, n = 0, longest = 0;
  for (let i = 0; i < h.pos.length; i += 4) {
    const [x, y, z, l] = h.pos.subarray(i, i + 4);
    assert.ok(Number.isFinite(x + y + z + l), 'ungültiger Punkt');
    longest = Math.max(longest, l);
    if (y > -4 && l > 0.3) { n++; if (Math.hypot(x, y, z) < skullRadius(head.R, x, y, z) - 0.25) inside++; }
  }
  assert.ok(inside <= n * 0.02, `${inside} von ${n} Punkten stecken im Kopf`);
  const max = Math.max(s.p.front, s.p.top, s.p.crown, s.p.side, s.p.back);
  assert.ok(longest <= max * 1.35 + 0.5, `längstes Haar ${longest} bei ${max} cm`);
  for (const k of h.idx) assert.ok(k < h.pos.length / 4);
});

const cut = (fade: Fade, o = {}) => ({ ...styleBy('f-low')!.p, side: 1.8, back: 1.8, fade, ...o });
/** Länge auf der Kopfhaut bei Azimut und Höhe (cm über Schädelmitte) */
const len = (p: ReturnType<typeof cut>, az: number, y: number) => {
  let a = -60, b = 80;
  for (let i = 0; i < 30; i++) { const m = (a + b) / 2; if (skullPoint(head.R, az, m).p[1] < y) a = m; else b = m; }
  return lengthAt(p, line, skullPoint(head.R, az, a).p).L;
};
/** Höhe, ab der die Haare 6 mm erreichen */
const reach = (p: ReturnType<typeof cut>, az: number) => { for (let y = -7; y < 9; y += 0.1) if (len(p, az, y) >= 0.6) return y; return 9; };

test('Fade: wird nach oben durchgehend länger, unten Haut', () => {
  for (const f of ['low', 'mid', 'high', 'drop', 'burst'] as Fade[]) {
    let last = 0;
    for (let y = -0.8; y < 7; y += 0.2) { const l = len(cut(f), 92, y); assert.ok(l >= last - 0.02, `${f} bei ${y}: ${l} < ${last}`); last = l; }
    assert.ok(len(cut(f), 92, -0.8) < 0.12, f);
    // echter Verlauf statt Kante: zwischen 1 und 9 mm liegen mindestens 1,5 cm
    let a = 9, b = 9;
    for (let y = -1; y < 9; y += 0.05) { const l = len(cut(f), 92, y); if (l >= 0.1 && a === 9) a = y; if (l >= 0.9 && b === 9) b = y; }
    assert.ok(b - a > 1.3, `${f}: Verlauf nur ${(b - a).toFixed(1)} cm`);
  }
});
test('Fade: Low, Mid und High liegen verschieden hoch', () => {
  for (const az of [70, 95, 150, 180]) {
    const [l, m, h] = (['low', 'mid', 'high'] as Fade[]).map((f) => reach(cut(f), az));
    assert.ok(l + 1 < m && m + 1 < h, `${az}°: ${l.toFixed(1)} ${m.toFixed(1)} ${h.toFixed(1)}`);
  }
});
test('Taper: nur Koteletten und Nacken, hinter dem Ohr bleibt es voll', () => {
  const t = (['taper-low', 'taper-mid', 'taper-high'] as Fade[]).map((f) => cut(f));
  for (const p of t) { assert.ok(len(p, 118, 1.5) > 1.7, `${p.fade} ${len(p, 118, 1.5)}`); assert.ok(len(p, 73, -2.8) < 0.1 && len(p, 180, -6.3) < 0.15, p.fade); }
  for (const az of [70, 180]) { const [a, b, c] = t.map((p) => reach(p, az)); assert.ok(a + 0.8 < b && b + 0.8 < c, `${az}°: ${a} ${b} ${c}`); }
  assert.ok(reach(cut('low'), 110) > reach(cut('taper-low'), 110) + 1.5);
});
test('Drop fällt hinten ab, Burst lässt den Nacken stehen, Mullet behält die Länge', () => {
  assert.ok(reach(cut('drop'), 75) - reach(cut('drop'), 160) > 4);
  assert.ok(len(cut('burst'), 95, 0) < 0.1 && len(cut('burst'), 175, -4) > 1.7);
  for (const id of ['mullet', 'mullet-burst', 'mullet-short']) assert.ok(len(styleBy(id)!.p, 170, -4) > 6, id);
});
test('Fade: Höhe und Länge des Verlaufs lassen sich verstellen', () => {
  assert.ok(reach(cut('mid', { fadeUp: 1.5 }), 95) > reach(cut('mid'), 95) + 1.2);
  assert.ok(reach(cut('mid', { fadeLen: 1.5 }), 95) > reach(cut('mid', { fadeLen: 0.6 }), 95) + 1);
  assert.ok(len(cut('mid', { skin: 0 }), 95, -0.8) > 0.25);
});
test('Kopfhaut: Stoppelschatten nur im Haarbereich, längere Haare decken mehr', () => {
  assert.ok(stubble(0.02) < 0.2 && stubble(0.3) > 0.4 && stubble(2) > 0.7);
  const h = grow({ R: head.R, line, p: styleBy('buzz')!.p, density: 1, quality: 0.02 }), at = (az: number, el: number) => h.root[(Math.floor(((el + 90) / 180) * RH) * RW + (Math.round(((az + 180) / 360) * RW) % RW)) * 2];
  assert.ok(at(0, 60) > 100 && at(180, 0) > 100);
  assert.equal(at(0, lineAt(line, 0) - 8), 0);
});
test('Buzz Cut: jede Länge vorhanden und wirklich verschieden', () => {
  const b = STYLES.filter((s) => s.tag === 'buzz' && s.p.fade === 'none').map((s) => s.p.top);
  assert.ok(b.length >= 7);
  for (let i = 1; i < b.length; i++) assert.ok(b[i] > b[i - 1]);
});

test('Bewertung: unterscheidet nach Gesicht, Stirn und Haar', () => {
  const pomp = styleBy('pomp')!, crop = styleBy('crop')!, long = face({ shape: 'länglich', length: 21 }), round = face({ shape: 'rund', length: 16 });
  assert.ok(judge(crop, long, hair()).score > judge(pomp, long, hair()).score + 15);
  assert.ok(judge(pomp, round, hair()).score > judge(crop, round, hair()).score + 15);
  const curls = styleBy('curly-fade')!;
  assert.ok(judge(curls, face(), hair({ curl: 0.75, type: 'lockig' })).score > judge(curls, face(), hair({ curl: 0 })).score + 10);
  assert.ok(judge(styleBy('slick')!, face(), hair({ recede: 0.9 })).score < judge(styleBy('slick')!, face(), hair()).score);
  const g = judge(styleBy('long')!, face(), hair({ top: 5, front: 5 }));
  assert.ok(g.con.some((c) => /Monate wachsen/.test(c)));
  for (const s of STYLES) for (const f of [face(), long, round]) { const v = judge(s, f, hair()); assert.ok(v.score >= 0 && v.score <= 100 && v.pro.length + v.con.length > 0); }
});

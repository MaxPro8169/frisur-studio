import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { FaceFacts, HairFacts, judge } from '../src/analysis/analyse';
import { fitHead, parseTemplate, skullPoint, skullRadius } from '../src/core/head';
import { grow, lengthAt } from '../src/hair/grow';
import { defaultLine } from '../src/hair/params';
import { COLORS, styleBy, STYLES } from '../src/hair/styles';

const raw = readFileSync(new URL('../public/head.bin', import.meta.url));
const head = fitHead(parseTemplate(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer), null, 1), line = defaultLine();
const face = (o: Partial<FaceFacts> = {}): FaceFacts => ({ shape: 'oval', length: 18.5, cheek: 13.8, jaw: 10.8, brow: 11.8, forehead: 5.8, head: 57, width: 15.4, depth: 19.5, ...o });
const hair = (o: Partial<HairFacts> = {}): HairFacts => ({ color: [0.05, 0.03, 0.02], colorName: '', curl: 0.1, type: 'glatt', sure: 1, top: 12, front: 12, side: 3, back: 3, long: 0, fringe: false, recede: 0, bald: false, patch: null, text: '', ...o });

test('Katalog: eindeutig, vollständig, mit Vorschaubild', () => {
  assert.ok(STYLES.length >= 30);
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

test('Fade: Seiten werden nach unten kürzer, Oberkopf bleibt lang', () => {
  const p = styleBy('curly-fade')!.p, at = (el: number) => lengthAt(p, line, skullPoint(head.R, 90, el).p).L;
  assert.ok(at(3) < at(20) && at(20) < at(60), `${at(3)} ${at(20)} ${at(60)}`);
  assert.ok(at(3) < 0.2);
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

import './styles.css';
import { CANON_V } from './data/canonical';
import { Analysis, analyze, HAIRTYPE_NAMES, HairType, SHAPE_NAMES, FaceShape } from './analysis/analysis';
import { buildHead, HeadBuild, HeadModel, makeHeadModel } from './head/head';
import { buildHair, HairBuild, Hairline, HairParams } from './hair/hair';
import { Viewer, ViewName } from './render/viewer';
import { framesFromPhotos } from './scan/capture';
import { LiveHandle, phaseText, primeVoice, say, setVoice, startLive360 } from './scan/live';
import { scanFromCapture } from './scan/pipeline';
import { fitSkullToHull } from './scan/hull';
import { getSegmenter } from './scan/segmenter';
import { Capture, Phase, ScanMode, ScanSession, Status } from './scan/turntable';
import { CurrentHair, estimateCurrent, headMeasures } from './analysis/current';
import { getLandmarker } from './scan/detector';
import { buildScan, Frame, Scan } from './scan/reconstruct';
import { barberCard, CATEGORY_NAMES, Category, DEFAULTS, FADE_NAMES, FLOW_NAMES, fmtLen, recommend, Rec, Style, STYLES } from './styles/catalog';
import { deleteFav, deleteScan, Favorite, listFavs, loadKV, loadScan, saveFav, saveKV, saveScan } from './storage';
import type { V3 } from './math';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const hex = (c: V3) => '#' + c.map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, '0')).join('');
const fromHex = (h: string): V3 => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

/* ------------------------------------------------------------------ Zustand */

interface State {
  scan: Scan | null;
  hm: HeadModel;
  head: HeadBuild | null;
  hair: HairBuild | null;
  analysis: Analysis;
  hairline: Hairline;
  myType: HairType;
  useMyTexture: boolean;
  styleId: string;
  params: HairParams;
  undo: HairParams[];
  quality: number;
  cat: Category | 'empfohlen' | 'alle';
  query: string;
  recs: Rec[];
  before: boolean;
  mine: CurrentHair | null;
}

const coarse = matchMedia('(pointer: coarse)').matches;
const viewer = new Viewer($('canvasHost'));
const hm0 = makeHeadModel(new Float32Array(CANON_V));
const S: State = {
  scan: null,
  hm: hm0,
  head: null,
  hair: null,
  analysis: analyze(hm0, null),
  hairline: analyze(hm0, null).hairline,
  myType: 'glatt',
  useMyTexture: true,
  styleId: 'textured-crop',
  params: { ...DEFAULTS },
  undo: [],
  quality: coarse ? 11000 : 18000,
  cat: 'empfohlen',
  query: '',
  recs: [],
  before: false,
  mine: null,
};

/* ------------------------------------------------------------------ Aufbau */

function setScan(scan: Scan | null) {
  S.scan = scan;
  if (import.meta.env.DEV && scan?.hull && location.search.includes('refit')) {
    const h0 = makeHeadModel(scan.pts);
    scan.skull = fitSkullToHull(h0.skull, scan.hull, h0);
    Object.assign(window, { __S: S });
  }
  S.hm = makeHeadModel(scan ? scan.pts : new Float32Array(CANON_V), scan?.skull);
  S.head?.group.traverse((o) => (o as THREE_Mesh).geometry?.dispose?.());
  S.head = buildHead(S.hm, scan);
  viewer.set('head', S.head.group);
  S.analysis = analyze(S.hm, scan);
  S.mine = null;
  if (scan?.hull) {
    try {
      S.mine = estimateCurrent(S.hm, scan.hull, scan.info?.hairUp ?? null, scan.info?.hairNat ?? null, scan.info?.scale ?? 1);
      const m = S.mine.hairline;
      Object.assign(S.analysis.hairline, { sideburnY: m.sideburnY, napeY: m.napeY, profile: m.profile });
    } catch (e) {
      console.warn('Frisur-Erkennung fehlgeschlagen', e);
    }
  }
  S.hairline = { ...S.analysis.hairline };
  S.myType = S.analysis.hairType;
  if (S.analysis.hairColor) S.params.color = boostColor(S.analysis.hairColor);
  if (S.mine) {
    const c = S.mine.colorRGB ?? S.analysis.hairColor;
    if (c) S.mine.params.color = boostColor(c);
    const t = S.myType;
    if (t === 'wellig') Object.assign(S.mine.params, { curl: 0.45, curlSize: 3.5, curlType: 'wave' });
    if (t === 'lockig') Object.assign(S.mine.params, { curl: 0.8, curlSize: 1.8, curlType: 'curl' });
    if (t === 'kraus') Object.assign(S.mine.params, { curl: 1, curlSize: 0.9, curlType: 'coil' });
  }
  S.recs = recommend(S.analysis, S.myType);
  $('scanState').textContent = scan ? (scan.hull ? 'Dein 3D-Scan · rundum' : `Dein Scan · ${scan.views.length} Ansichten`) : 'Demo-Kopf';
  $('btnBefore').hidden = !scan;
  setBefore(false);
}
type THREE_Mesh = { geometry?: { dispose?: () => void } };

/** Fotos sind meist etwas dunkler als echtes Haar im Licht – leicht anheben */
function boostColor(c: V3): V3 {
  return c.map((x) => Math.min(255, x * 1.1 + 6)) as V3;
}

let hairTimer = 0;
let hairGen = 0;
function regenHair(delay = 90) {
  clearTimeout(hairTimer);
  $('busy').hidden = false;
  const gen = ++hairGen;
  hairTimer = window.setTimeout(() => {
    requestAnimationFrame(() => {
      if (gen !== hairGen) return;
      const t0 = performance.now();
      const hb = buildHair(S.hm, effectiveParams(), S.hairline, S.head?.skinRGB ?? [214, 170, 145], S.quality);
      S.hair?.dispose();
      S.hair = hb;
      viewer.set('hair', S.before ? null : hb.group);
      $('busy').hidden = true;
      const ms = Math.round(performance.now() - t0);
      $('styleMeta').textContent = `${hb.strands.toLocaleString('de-DE')} Strähnen · ${ms} ms`;
    });
  }, delay);
}

/** Katalog-Frisur oder die erkannte eigene Frisur */
function styleById(id: string): Style | undefined {
  if (id === 'mine' && S.mine)
    return { id: 'mine', name: 'Deine Frisur (erkannt)', cats: [], desc: 'So sehen deine Haare laut Scan gerade aus. Von hier aus kannst du Längen ändern oder zu jeder anderen Frisur wechseln.', p: S.mine.params, face: [1, 1, 1, 1, 1, 1], hair: [1, 1, 1, 1], rec: 1, care: 'gering' };
  return STYLES.find((s) => s.id === id);
}

/** Haarstruktur des Nutzers auf eine Vorlage übertragen */
function effectiveParams(): HairParams {
  const p = { ...S.params };
  if (!S.useMyTexture) return p;
  const st = styleById(S.styleId);
  const styleCurl = st?.p.curl ?? 0;
  if (styleCurl > 0.45 || S.styleId === 'mine') return p; // Lockenfrisur / eigene Frisur bleibt wie sie ist
  if (S.myType === 'wellig' && p.curl < 0.4) Object.assign(p, { curl: 0.45, curlSize: 3.5, curlType: 'wave' });
  if (S.myType === 'lockig' && p.curl < 0.7) Object.assign(p, { curl: 0.8, curlSize: 1.8, curlType: 'curl', volume: Math.max(p.volume, 0.7) });
  if (S.myType === 'kraus' && p.curl < 0.9) Object.assign(p, { curl: 1, curlSize: 0.9, curlType: 'coil', volume: Math.max(p.volume, 0.85) });
  return p;
}

function applyStyle(id: string, record = true) {
  const st = styleById(id);
  if (!st) return;
  if (record) pushUndo();
  const color = id === 'mine' ? st.p.color ?? S.params.color : S.params.color, tip = S.params.tip;
  S.styleId = id;
  S.params = { ...DEFAULTS, ...st.p, color, tip };
  $('styleName').textContent = st.name;
  renderStyles();
  renderControls();
  regenHair(10);
  snapshotHot();
}

function pushUndo() {
  S.undo.push(structuredClone(S.params));
  if (S.undo.length > 40) S.undo.shift();
  ($('btnUndo') as HTMLButtonElement).disabled = false;
}

function setBefore(on: boolean) {
  S.before = on;
  $('btnBefore').setAttribute('aria-pressed', String(on));
  S.head?.setBefore(on);
  viewer.set('hair', on ? null : S.hair?.group ?? null);
  viewer.invalidate();
}

/* ------------------------------------------------------------------ Frisurenliste */

function renderCats() {
  const cats: [State['cat'], string][] = [['empfohlen', 'Für dich'], ['alle', 'Alle'], ...(Object.keys(CATEGORY_NAMES) as Category[]).map((k) => [k, CATEGORY_NAMES[k]] as [Category, string])];
  $('cats').innerHTML = cats.map(([k, n]) => `<button data-cat="${k}" aria-pressed="${S.cat === k}">${n}</button>`).join('');
}

function renderStyles() {
  const q = S.query.trim().toLowerCase();
  const recMap = new Map(S.recs.map((r) => [r.style.id, r]));
  let list: Style[] = S.cat === 'empfohlen' ? S.recs.map((r) => r.style) : STYLES.filter((s) => S.cat === 'alle' || s.cats.includes(S.cat as Category));
  if (q) list = STYLES.filter((s) => (s.name + ' ' + s.desc + ' ' + s.cats.join(' ') + ' ' + (s.p.fade ? FADE_NAMES[s.p.fade] : '')).toLowerCase().includes(q));
  const m = S.mine;
  const mineCard =
    m && (!q || 'deine frisur jetzt aktuell'.includes(q))
      ? `<button class="style mine-card" data-style="mine" aria-current="${S.styleId === 'mine'}">
        <b>Deine Frisur (erkannt)</b><span class="match">Scan</span>
        <p>Oben ${fmtLen(m.params.top)} · vorne ${fmtLen(m.params.front)} · Seiten ${fmtLen(m.params.sides)} · hinten ${fmtLen(m.params.back)}${m.similar ? ` – ähnlich wie „${esc(m.similar.name)}“` : ''}.</p>
        <div class="tags"><span class="hl">Ausgangspunkt</span>${m.params.fade !== 'none' ? `<span>${esc(FADE_NAMES[m.params.fade])}</span>` : ''}${m.params.part !== 'none' ? `<span>${m.params.part === 'center' ? 'Mittelscheitel' : 'Seitenscheitel'}</span>` : ''}</div>
      </button>`
      : '';
  $('styleList').innerHTML = mineCard + list
    .map((s) => {
      const r = recMap.get(s.id);
      const pct = r ? Math.round(r.score * 100) : 0;
      const tags = [s.p.fade && s.p.fade !== 'none' ? FADE_NAMES[s.p.fade] : '', `Pflege ${s.care}`, s.fringe ? 'Pony' : '', s.height ? 'Volumen oben' : ''].filter(Boolean);
      return `<button class="style" data-style="${s.id}" aria-current="${s.id === S.styleId}">
        <b>${esc(s.name)}</b><span class="match" title="Passung zu deiner Analyse">${pct}%</span>
        <p>${esc(s.desc)}</p>
        <div class="tags">${tags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>
        ${r && r.reasons.length ? `<div class="why">+ ${esc(r.reasons.slice(0, 2).join(' · '))}</div>` : ''}
        ${r && r.warn.length ? `<div class="why warn">− ${esc(r.warn[0])}</div>` : ''}
      </button>`;
    })
    .join('');
}

/* ------------------------------------------------------------------ Regler */

const LOG = { min: 0.1, max: 32 };
const toSlider = (cm: number) => (Math.log(Math.max(cm, LOG.min) / LOG.min) / Math.log(LOG.max / LOG.min)) * 1000;
const fromSlider = (v: number) => LOG.min * Math.pow(LOG.max / LOG.min, v / 1000);

interface Ctl {
  key: keyof HairParams;
  label: string;
  kind: 'len' | 'range' | 'select';
  min?: number;
  max?: number;
  step?: number;
  fmt?: (v: number) => string;
  opts?: [string, string][];
}

const pct = (v: number) => Math.round(v * 100) + ' %';
const GROUPS: { title: string; ctl: Ctl[] }[] = [
  {
    title: 'Längen',
    ctl: [
      { key: 'top', label: 'Oberkopf', kind: 'len' },
      { key: 'front', label: 'Vorne / Pony', kind: 'len' },
      { key: 'sides', label: 'Seiten', kind: 'len' },
      { key: 'back', label: 'Hinterkopf', kind: 'len' },
    ],
  },
  {
    title: 'Fade & Übergang',
    ctl: [
      { key: 'fade', label: 'Fade', kind: 'select', opts: Object.entries(FADE_NAMES) },
      { key: 'fadeBottom', label: 'Fade unten', kind: 'range', min: 0, max: 1.2, step: 0.05, fmt: (v) => (v < 0.02 ? 'Haut' : Math.round(v * 10) + ' mm') },
      { key: 'blend', label: 'Übergang Höhe', kind: 'range', min: 0, max: 1, step: 0.01, fmt: (v) => (v < 0.35 ? 'tief' : v > 0.65 ? 'hoch' : 'mittel') },
    ],
  },
  {
    title: 'Styling',
    ctl: [
      { key: 'flow', label: 'Richtung', kind: 'select', opts: Object.entries(FLOW_NAMES) },
      { key: 'part', label: 'Scheitel', kind: 'select', opts: [['none', 'Kein Scheitel'], ['left', 'Links'], ['center', 'Mitte'], ['right', 'Rechts']] },
      { key: 'lift', label: 'Ansatz-Volumen', kind: 'range', min: 0, max: 0.95, step: 0.01, fmt: pct },
      { key: 'frontLift', label: 'Tolle vorne', kind: 'range', min: 0, max: 1, step: 0.01, fmt: pct },
      { key: 'hold', label: 'Halt (Produkt)', kind: 'range', min: 0, max: 1, step: 0.01, fmt: pct },
      { key: 'messy', label: 'Textur / Unordnung', kind: 'range', min: 0, max: 1, step: 0.01, fmt: pct },
      { key: 'volume', label: 'Fülle', kind: 'range', min: 0, max: 1, step: 0.01, fmt: pct },
      { key: 'density', label: 'Haardichte', kind: 'range', min: 0.4, max: 1.4, step: 0.01, fmt: pct },
    ],
  },
  {
    title: 'Struktur',
    ctl: [
      { key: 'curlType', label: 'Art', kind: 'select', opts: [['wave', 'Wellen'], ['curl', 'Locken'], ['coil', 'Kraus / Coils']] },
      { key: 'curl', label: 'Stärke', kind: 'range', min: 0, max: 1, step: 0.01, fmt: (v) => (v < 0.03 ? 'glatt' : pct(v)) },
      { key: 'curlSize', label: 'Größe', kind: 'range', min: 0.6, max: 6, step: 0.1, fmt: (v) => v.toFixed(1).replace('.', ',') + ' cm' },
    ],
  },
];

const COLORS: [string, V3][] = [
  ['Schwarz', [24, 21, 20]],
  ['Dunkelbraun', [52, 36, 27]],
  ['Mittelbraun', [92, 62, 42]],
  ['Hellbraun', [132, 96, 66]],
  ['Dunkelblond', [158, 126, 88]],
  ['Blond', [208, 172, 116]],
  ['Platin', [228, 216, 196]],
  ['Kupfer', [152, 72, 38]],
  ['Grau', [140, 138, 136]],
];

function renderControls() {
  const p = S.params;
  let html = '';
  for (const g of GROUPS) {
    html += `<div class="group"><h3>${g.title}</h3>`;
    for (const c of g.ctl) {
      const id = 'c-' + c.key;
      const v = p[c.key] as number | string;
      if (c.kind === 'select') {
        html += `<label class="field"><span>${c.label}</span><select id="${id}" data-key="${c.key}">${c.opts!.map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label>`;
      } else if (c.kind === 'len') {
        html += `<label class="field"><span>${c.label}</span><input type="range" id="${id}" data-key="${c.key}" data-len="1" min="0" max="1000" step="1" value="${toSlider(v as number)}"><output id="o-${c.key}">${fmtLen(v as number)}</output></label>`;
      } else {
        html += `<label class="field"><span>${c.label}</span><input type="range" id="${id}" data-key="${c.key}" min="${c.min}" max="${c.max}" step="${c.step}" value="${v}"><output id="o-${c.key}">${c.fmt!(v as number)}</output></label>`;
      }
    }
    if (g.title === 'Struktur')
      html += `<label class="field"><span>Meine Struktur</span><select id="useMine"><option value="1" ${S.useMyTexture ? 'selected' : ''}>Auf Frisuren übertragen (${HAIRTYPE_NAMES[S.myType]})</option><option value="0" ${S.useMyTexture ? '' : 'selected'}>Nur Vorlage verwenden</option></select></label>`;
    html += `</div>`;
  }
  const mine = S.analysis.hairColor ? boostColor(S.analysis.hairColor) : null;
  html += `<div class="group"><h3>Farbe</h3><div class="swatches">
    ${mine ? `<button class="mine" data-color="${hex(mine)}" style="background:${hex(mine)}" aria-pressed="${hex(mine) === hex(p.color)}">Meine Farbe</button>` : ''}
    ${COLORS.map(([n, c]) => `<button data-color="${hex(c)}" title="${n}" aria-label="${n}" style="background:${hex(c)}" aria-pressed="${hex(c) === hex(p.color)}"></button>`).join('')}
    <input type="color" id="colorPick" value="${hex(p.color)}" aria-label="Eigene Farbe">
  </div>
  <label class="field"><span>Spitzen heller</span><input type="range" id="c-tip" data-key="tip" min="0" max="1" step="0.01" value="${p.tip}"><output id="o-tip">${pct(p.tip)}</output></label></div>`;
  $('controls').innerHTML = html;
  renderBarber();
}

function renderBarber() {
  const st = styleById(S.styleId);
  $('barber').textContent = barberCard(st?.name ?? 'Eigene Frisur', S.params);
}

let editing = false;
function onControl(e: Event) {
  const el = e.target as HTMLInputElement | HTMLSelectElement;
  const key = el.dataset.key as keyof HairParams | undefined;
  if (el.id === 'useMine') {
    S.useMyTexture = el.value === '1';
    regenHair();
    return;
  }
  if (el.id === 'colorPick') {
    if (!editing) pushUndo();
    editing = e.type === 'input';
    S.params.color = fromHex(el.value);
    regenHair(140);
    return;
  }
  if (!key) return;
  if (!editing) pushUndo();
  editing = e.type === 'input';
  const p = S.params as unknown as Record<string, unknown>;
  if (el instanceof HTMLSelectElement) p[key] = el.value;
  else if (el.dataset.len) p[key] = Math.round(fromSlider(+el.value) * 100) / 100;
  else p[key] = +el.value;
  const out = document.getElementById('o-' + key);
  if (out) {
    const ctl = GROUPS.flatMap((g) => g.ctl).find((c) => c.key === key);
    out.textContent = el.dataset.len ? fmtLen(p[key] as number) : ctl?.fmt ? ctl.fmt(p[key] as number) : pct(p[key] as number);
  }
  renderBarber();
  regenHair(e.type === 'input' ? 160 : 30);
  snapshotHot();
}

/* ------------------------------------------------------------------ Analyse */

const SHAPE_TIPS: Record<FaceShape, string[]> = {
  oval: ['Ausgewogene Proportionen – fast jede Frisur funktioniert.', 'Du kannst frei nach Haarstruktur und Pflegeaufwand wählen.'],
  rund: ['Höhe oben und kurze Seiten strecken das Gesicht (Quiff, Pompadour, High Fade).', 'Meide gerade Ponys und Volumen an den Seiten.'],
  eckig: ['Kantiger Kiefer ist ein Vorteil: kurze, saubere Schnitte betonen ihn.', 'Weiche, texturierte Längen oben gleichen bei Bedarf aus.'],
  herz: ['Ponys und mittlere Längen gleichen die breitere Stirn aus.', 'Sehr kurze Seiten mit viel Höhe oben eher vermeiden.'],
  laenglich: ['Ponys und Volumen an den Seiten verkürzen optisch.', 'Viel Höhe oben (Pompadour, hoher Quiff) lieber vermeiden.'],
  diamant: ['Fülle an Stirn und Kinn-Bereich gleicht breite Wangenknochen aus.', 'Fransige Ponys und Crops sind ideal, sehr hohe Fades eher nicht.'],
};

const NORWOOD = ['', 'Kein Rückgang erkennbar', 'Leichte Geheimratsecken (reife Hairline)', 'Deutliche Geheimratsecken', 'Stark zurückgehender Haaransatz'];

function bar(label: string, v: number, max: number, out: string, top = false) {
  return `<div class="bar-row ${top ? 'top' : ''}"><span>${label}</span><span class="track"><i style="width:${Math.max(2, Math.min(100, (v / max) * 100))}%"></i></span><output>${out}</output></div>`;
}

function renderAnalysis() {
  const a = S.analysis;
  const shapes = (Object.keys(a.shape.scores) as FaceShape[]).sort((x, y) => a.shape.scores[y] - a.shape.scores[x]);
  const r = a.ratios;
  const hl = S.hairline;
  const fh = hl.centerY - S.hm.browY;
  const views = S.scan?.views ?? [];
  $('analysis').innerHTML = `
  ${S.scan ? '' : `<section class="card"><b>Das ist der Demo-Kopf.</b><p class="fine">Scanne deinen Kopf, damit Gesichtsform, Haaransatz, Farbe und Struktur von dir stammen.</p><button class="btn primary" data-open-scan>Kopf scannen</button></section>`}
  <section class="card">
    <h3>Gesichtsform</h3>
    <div class="big-shape">${SHAPE_NAMES[a.shape.top]}</div>
    <p class="fine">Zweite Tendenz: ${SHAPE_NAMES[a.shape.second]} (${Math.round(a.shape.scores[a.shape.second] * 100)} %)</p>
    <div class="bars">${shapes.map((k, i) => bar(SHAPE_NAMES[k], a.shape.scores[k], 1, Math.round(a.shape.scores[k] * 100) + ' %', i === 0)).join('')}</div>
    <ul class="tiplist">${SHAPE_TIPS[a.shape.top].map((t) => `<li>${t}</li>`).join('')}</ul>
  </section>
  ${mineSection()}
  <section class="card">
    <h3>Proportionen</h3>
    <p class="fine">Bezogen auf die Wangenknochen-Breite (100 %).</p>
    <div class="bars">
      ${bar('Gesichtslänge', r.lengthToWidth, 1.8, Math.round(r.lengthToWidth * 100) + ' %')}
      ${bar('Stirn', r.forehead, 1.2, Math.round(r.forehead * 100) + ' %')}
      ${bar('Wangen', 1, 1.2, '100 %')}
      ${bar('Kiefer', r.jaw, 1.2, Math.round(r.jaw * 100) + ' %')}
    </div>
    <dl class="kv"><dt>Kieferwinkel</dt><dd>${Math.round(r.jawAngle)}°</dd><dt>Kinnbreite zu Kiefer</dt><dd>${Math.round(r.chin * 100)} %</dd></dl>
  </section>
  <section class="card">
    <h3>Haaransatz</h3>
    <p class="fine">${esc(a.hairlineNote)}</p>
    <dl class="kv">
      <dt>Stirnhöhe (Brauen bis Ansatz)</dt><dd>${fh.toFixed(1).replace('.', ',')} cm</dd>
      <dt>Geheimratsecken</dt><dd>${hl.recession.toFixed(1).replace('.', ',')} cm</dd>
      <dt>Einschätzung</dt><dd>${NORWOOD[hl.recession < 0.9 ? 1 : hl.recession < 1.9 ? 2 : hl.recession < 3 ? 3 : 4]}</dd>
    </dl>
    <label class="field"><span>Ansatz-Höhe</span><input type="range" id="hlC" min="${(S.hm.browY + 3.5).toFixed(2)}" max="${(S.hm.browY + 9.5).toFixed(2)}" step="0.05" value="${hl.centerY}"><output>${fh.toFixed(1).replace('.', ',')} cm</output></label>
    <label class="field"><span>Ecken</span><input type="range" id="hlR" min="0" max="4.5" step="0.05" value="${hl.recession}"><output>${hl.recession.toFixed(1).replace('.', ',')} cm</output></label>
    <button class="btn" id="hlReset">Auf Scan-Wert zurück</button>
  </section>
  <section class="card">
    <h3>Deine Haare</h3>
    <dl class="kv">
      <dt>Farbe</dt><dd>${a.hairColor ? `<span class="dot" style="background:${hex(a.hairColor)}"></span>${a.hairColorName}` : '–'}</dd>
      <dt>Struktur (Schätzung)</dt><dd>${S.scan ? HAIRTYPE_NAMES[a.hairType] + (a.hairTypeConfidence < 0.3 ? ' · unsicher' : '') : '–'}</dd>
    </dl>
    <label class="field"><span>Meine Struktur</span><select id="myType">${(Object.keys(HAIRTYPE_NAMES) as HairType[]).map((k) => `<option value="${k}" ${k === S.myType ? 'selected' : ''}>${HAIRTYPE_NAMES[k]}</option>`).join('')}</select></label>
    <p class="fine">Stimmt die Struktur nicht, stell sie hier richtig ein. Empfehlungen und Vorschau passen sich an.</p>
  </section>
  ${
    views.length
      ? `<section class="card"><h3>Scan</h3><div class="thumbs">${views
          .map((v) => `<figure><img alt="${v.label}" src="${v.canvas.toDataURL('image/jpeg', 0.6)}"><figcaption>${v.label} · ${Math.round(v.yaw)}°</figcaption></figure>`)
          .join('')}</div>
        <p class="fine">${S.scan!.frames} Aufnahmen fusioniert. Gespeichert nur auf diesem Gerät.</p>
        <div class="row"><button class="btn" data-open-scan>Neu scannen</button><button class="btn" id="btnDelScan">Scan löschen</button></div></section>`
      : ''
  }
  <p class="fine">Alle Werte sind Schätzungen aus Kamerabildern, keine medizinische Diagnose. ${S.scan?.info ? 'Maße über deine Iris (≈ 11,7 mm) auf echte Größe skaliert.' : 'Längen sind auf eine durchschnittliche Kopfgröße skaliert.'}</p>`;
}

const cm = (v: number) => v.toFixed(1).replace('.', ',') + ' cm';
function mineSection() {
  const scan = S.scan;
  if (!scan?.info) return '';
  const hmz = headMeasures(S.hm);
  const m = S.mine;
  const fadeTxt = m ? (m.params.fade === 'none' ? 'kein Fade' : FADE_NAMES[m.params.fade]) : '';
  return `<section class="card">
    <h3>Dein Kopf</h3>
    <dl class="kv">
      <dt>Kopfumfang (über den Brauen)</dt><dd>ca. ${cm(hmz.circumference)}</dd>
      <dt>Kopfbreite / -länge</dt><dd>${cm(hmz.width)} / ${cm(hmz.length)}</dd>
      <dt>Stirnhöhe</dt><dd>${cm(S.hairline.centerY - S.hm.browY)}</dd>
      <dt>Erfassung</dt><dd>${scan.hull ? (scan.info.closed ? 'rundum (360°)' : 'teilweise – Hinterkopf geschätzt') : 'nur Gesicht'}</dd>
    </dl>
  </section>
  ${
    m
      ? `<section class="card">
    <h3>Deine jetzige Frisur</h3>
    <dl class="kv">
      <dt>Oberkopf</dt><dd>${fmtLen(m.params.top)}</dd>
      <dt>Vorne / Pony</dt><dd>${fmtLen(m.params.front)}</dd>
      <dt>Seiten</dt><dd>${fmtLen(m.params.sides)}</dd>
      <dt>Hinterkopf</dt><dd>${fmtLen(m.params.back)}</dd>
      <dt>Übergang</dt><dd>${esc(fadeTxt)}</dd>
      <dt>Richtung</dt><dd>${esc(FLOW_NAMES[m.params.flow])}</dd>
      ${m.similar ? `<dt>Am ähnlichsten</dt><dd>${esc(m.similar.name)}</dd>` : ''}
    </dl>
    ${m.notes.length ? `<ul class="tiplist">${m.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
    <p class="fine">Aus der 3D-Form deiner Haare gemessen (Haardicke über der Kopfhaut). Liegende Haare wirken kürzer, als sie sind – stell die Längen bei Bedarf mit den Reglern nach.</p>
    <div class="row"><button class="btn primary" data-style="mine">Als Ausgangspunkt nehmen</button><button class="btn" id="btnShowScan">Scan ansehen (Vorher)</button></div>
  </section>`
      : ''
  }`;
}

/* ------------------------------------------------------------------ Favoriten */

async function renderFavs() {
  const favs = await listFavs();
  $('favList').innerHTML = favs.length
    ? favs.map((f) => `<div class="fav" role="button" tabindex="0" data-fav="${f.id}"><img alt="" src="${f.thumb}"><span>${esc(f.name)}</span><button class="del" data-del="${f.id}" aria-label="Löschen">×</button></div>`).join('')
    : `<p class="fine">Noch keine Favoriten. Wähle eine Frisur, pass sie an und tippe auf „Als Favorit speichern“.</p>`;
}
let favCache: Favorite[] = [];

/* ------------------------------------------------------------------ Scan-Dialog */

let live: LiveHandle | null = null;
const slots: (File | null)[] = [null, null, null, null];

function dlgShow(part: 'scanChoose' | 'scanLive' | 'scanWork' | 'scanErr') {
  for (const id of ['scanChoose', 'scanLive', 'scanWork', 'scanErr']) $(id).hidden = id !== part;
}
function openScan() {
  $('scanDlg').hidden = false;
  dlgShow('scanChoose');
  getLandmarker().catch(() => {});
  getSegmenter().catch(() => {});
}
function closeScan() {
  live?.stop();
  live = null;
  $('scanDlg').hidden = true;
}
function work(t: string, f?: number) {
  dlgShow('scanWork');
  $('workText').textContent = t;
  if (f !== undefined) $('workBar').style.width = Math.round(f * 100) + '%';
}
function fail(msg: string) {
  dlgShow('scanErr');
  $('errText').textContent = msg;
}

async function finishFrames(frames: Frame[]) {
  if (!frames.length) return fail('Auf den Aufnahmen wurde kein Gesicht gefunden. Achte auf gutes Licht und dass dein ganzes Gesicht zu sehen ist.');
  work('3D-Kopf wird berechnet …', 0.92);
  await new Promise((r) => setTimeout(r, 30));
  try {
    const scan = buildScan(frames);
    setScan(scan);
    regenHair(10);
    renderAll();
    $('welcome').hidden = true;
    closeScan();
    toast(scan.views.length < 2 ? 'Scan fertig. Tipp: Mit Seitenansichten wird er genauer.' : 'Scan fertig! Dreh deinen Kopf mit dem Finger.');
    viewer.setView('three');
    saveScan(scan).catch(() => {});
  } catch (e) {
    fail('Scan fehlgeschlagen: ' + (e as Error).message);
  }
}

/** Ergebnis eines Rundum-/Schnell-Scans zum 3D-Kopf verarbeiten */
async function finishCapture(cap: Capture) {
  if (import.meta.env.DEV) Object.assign(window, { __cap: cap, __S: S });
  try {
    work('3D-Kopf wird berechnet …', 0.02);
    const scan = await scanFromCapture(cap, (t, f) => work(t, f));
    setScan(scan);
    if (S.mine) {
      applyStyle('mine', false);
      setBefore(true);
    }
    regenHair(10);
    renderAll();
    $('welcome').hidden = true;
    closeScan();
    viewer.setView('three');
    const msg = S.mine
      ? `Scan fertig! Deine Frisur wurde erkannt${S.mine.similar ? ` (ähnlich „${S.mine.similar.name}“)` : ''}. Wähle links eine andere Frisur zum Wechseln.`
      : scan.hull
        ? 'Scan fertig! Dreh deinen Kopf mit dem Finger.'
        : 'Scan fertig – aber nur das Gesicht. Für den ganzen Kopf den Rundum-Scan nutzen.';
    toast(msg);
    say(S.mine ? 'Fertig. Deine jetzige Frisur ist erkannt. Du kannst jetzt andere Frisuren ausprobieren.' : 'Fertig.', true);
    saveScan(scan).catch((e) => console.warn('Speichern fehlgeschlagen', e));
  } catch (e) {
    console.error(e);
    fail('Scan fehlgeschlagen: ' + (e as Error).message);
  }
}

const PHASES: Phase[] = ['front', 'hairline', 'turn', 'top'];
let skipped = false;
let sayT = 0;

async function runLive(mode: ScanMode) {
  primeVoice();
  dlgShow('scanLive');
  skipped = false;
  $('liveHint').textContent = 'Wird vorbereitet …';
  $('liveSay').textContent = '';
  ($('liveDone') as HTMLButtonElement).disabled = true;
  $('liveSkip').hidden = true;
  $('livePhases').querySelector('[data-ph="turn"]')!.textContent = mode === 'schnell' ? 'Kopf drehen' : 'Rundum drehen';
  updatePhases('front');
  let doneT = 0;
  try {
    live = await startLive360(
      $('liveVideo') as HTMLVideoElement,
      $('liveOverlay') as HTMLCanvasElement,
      mode,
      (st: Status, changed: boolean) => {
        if (changed) {
          updatePhases(st.phase);
          const txt = phaseText(st.phase, mode);
          $('liveSay').textContent = txt;
          if (txt) say(txt, true);
          // Ansage nach ein paar Sekunden ausblenden, damit der Fortschrittsring frei ist
          clearTimeout(sayT);
          const ph = st.phase;
          if (ph === 'turn' || ph === 'top') sayT = window.setTimeout(() => live?.session.phase === ph && ($('liveSay').textContent = ''), 8000);
          $('liveSkip').hidden = st.phase !== 'hairline';
        }
        $('liveHint').textContent = st.hint + (st.phase === 'turn' && st.speed > 55 && mode !== 'schnell' ? ' – etwas langsamer!' : '');
        if (st.phase === 'turn' && st.speed > 70 && mode !== 'schnell') say('Langsamer drehen');
        $('liveProg').style.width = Math.round(st.progress * 100) + '%';
        const sess = live?.session;
        const enough = st.phase === 'top' || st.phase === 'done' || (st.phase === 'turn' && (mode === 'schnell' ? (sess?.quickBins.size ?? 0) >= 6 : st.coverage >= 0.45));
        ($('liveDone') as HTMLButtonElement).disabled = !enough;
        if (st.phase === 'done' && !doneT) doneT = window.setTimeout(() => live && $('liveDone').click(), 500);
      },
      (t) => ($('liveHint').textContent = t),
    );
  } catch (e) {
    const err = e as Error;
    fail(
      err.name === 'NotAllowedError' || err.name === 'SecurityError' || err.name === 'NotFoundError' || !navigator.mediaDevices
        ? 'Die Kamera ist hier nicht verfügbar oder wurde nicht erlaubt. Nutze stattdessen „360°-Video hochladen“ – dort kannst du direkt die Kamera deines Handys verwenden.'
        : 'Kamera-Fehler: ' + err.message,
    );
  }
}

function updatePhases(ph: Phase) {
  const idx = ph === 'done' ? 4 : PHASES.indexOf(ph);
  $('livePhases')
    .querySelectorAll<HTMLElement>('li')
    .forEach((li, i) => {
      li.classList.toggle('ok', i < idx);
      li.classList.toggle('now', i === idx);
      li.classList.toggle('skip', skipped && li.dataset.ph === 'hairline');
    });
}

/** 360°-Video: Bild für Bild durch dieselbe Scan-Logik schicken */
async function runVideo360(f: File) {
  work('Erkennung lädt …', 0);
  await getLandmarker((x) => work(`Gesichtserkennung lädt … ${Math.round(x * 100)} %`, x * 0.05));
  await getSegmenter((x) => work(`Haar-Erkennung lädt … ${Math.round(x * 100)} %`, 0.05 + x * 0.05));
  const url = URL.createObjectURL(f);
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.src = url;
  await new Promise<void>((res, rej) => {
    v.onloadeddata = () => res();
    v.onerror = () => rej(new Error('Das Video kann in diesem Browser nicht gelesen werden (Format?). Versuche MP4/MOV.'));
  });
  const dur = isFinite(v.duration) ? v.duration : 20;
  if (dur > 90) throw new Error('Das Video ist zu lang. Bitte höchstens 60 Sekunden.');
  const sc = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(v.videoWidth * sc);
  c.height = Math.round(v.videoHeight * sc);
  const g = c.getContext('2d')!;
  const sess = new ScanSession('auto');
  const fps = dur > 30 ? 6 : 10;
  const n = Math.floor(dur * fps);
  for (let i = 0; i < n; i++) {
    const t = i / fps;
    await new Promise<void>((res) => {
      const done = () => {
        v.removeEventListener('seeked', done);
        res();
      };
      v.addEventListener('seeked', done);
      v.currentTime = Math.min(dur - 0.01, t);
    });
    g.drawImage(v, 0, 0, c.width, c.height);
    const st = await sess.process(c, c.width, c.height, t * 1000);
    if (i % 3 === 0) work(`Video wird ausgewertet … ${Math.round((i / n) * 100)} % · ${Math.round(st.coverage * 100)} % rundum erfasst`, 0.1 + (i / n) * 0.6);
  }
  URL.revokeObjectURL(url);
  const cap = sess.result();
  if (!cap.keys.some((k) => k.pix)) throw new Error('Im Video wurde kein Gesicht gefunden. Am Anfang 2 Sekunden gerade in die Kamera schauen, gutes Licht.');
  await finishCapture(cap);
}


/* ------------------------------------------------------------------ Hilfen */

let toastT = 0;
function toast(t: string) {
  const el = $('toast');
  el.textContent = t;
  el.hidden = false;
  clearTimeout(toastT);
  toastT = window.setTimeout(() => (el.hidden = true), 3200);
}

function renderAll() {
  renderCats();
  renderStyles();
  renderControls();
  renderAnalysis();
  const st = styleById(S.styleId);
  $('styleName').textContent = st?.name ?? 'Eigene Frisur';
}

function snapshotHot() {
  saveKV('last', { styleId: S.styleId, params: S.params }).catch(() => {});
}

/* ------------------------------------------------------------------ Ereignisse */

document.addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  const b = t.closest<HTMLElement>('[data-open-scan]');
  if (b) return openScan();
  const v = t.closest<HTMLElement>('[data-view]');
  if (v) return viewer.setView(v.dataset.view as ViewName);
  const tab = t.closest<HTMLElement>('[data-tab]');
  if (tab) {
    document.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === tab)));
    document.querySelectorAll('.tab').forEach((x) => ((x as HTMLElement).hidden = x.id !== 'tab-' + tab.dataset.tab));
    if (tab.dataset.tab === 'favs') renderFavs();
    if (tab.dataset.tab === 'analysis') renderAnalysis();
    return;
  }
  const cat = t.closest<HTMLElement>('[data-cat]');
  if (cat) {
    S.cat = cat.dataset.cat as State['cat'];
    S.query = '';
    ($('search') as HTMLInputElement).value = '';
    renderCats();
    renderStyles();
    return;
  }
  const st = t.closest<HTMLElement>('[data-style]');
  if (st) {
    if (S.before) setBefore(false);
    applyStyle(st.dataset.style!);
    if (st.closest('#analysis')) toast('Deine erkannte Frisur ist jetzt der Ausgangspunkt.');
    return;
  }
  if (t.id === 'btnShowScan') {
    setBefore(true);
    viewer.setView('three');
    return;
  }
  const col = t.closest<HTMLElement>('[data-color]');
  if (col) {
    pushUndo();
    S.params.color = fromHex(col.dataset.color!);
    renderControls();
    regenHair(10);
    return;
  }
  const del = t.closest<HTMLElement>('[data-del]');
  if (del) {
    e.stopPropagation();
    await deleteFav(del.dataset.del!);
    return renderFavs();
  }
  const fav = t.closest<HTMLElement>('[data-fav]');
  if (fav) {
    favCache = await listFavs();
    const f = favCache.find((x) => x.id === fav.dataset.fav);
    if (f) {
      pushUndo();
      S.styleId = f.styleId;
      S.params = { ...DEFAULTS, ...f.params };
      renderAll();
      regenHair(10);
      toast(`„${f.name}“ geladen`);
    }
  }
});

$('cats').addEventListener('keydown', () => {});
$('search').addEventListener('input', (e) => {
  S.query = (e.target as HTMLInputElement).value;
  renderStyles();
});
$('controls').addEventListener('input', onControl);
$('controls').addEventListener('change', (e) => {
  onControl(e);
  editing = false;
});
$('analysis').addEventListener('input', (e) => {
  const el = e.target as HTMLInputElement;
  if (el.id === 'hlC' || el.id === 'hlR') {
    if (el.id === 'hlC') S.hairline.centerY = +el.value;
    else S.hairline.recession = +el.value;
    const out = el.nextElementSibling as HTMLElement;
    out.textContent = (el.id === 'hlC' ? +el.value - S.hm.browY : +el.value).toFixed(1).replace('.', ',') + ' cm';
    regenHair(160);
  }
});
$('analysis').addEventListener('change', (e) => {
  const el = e.target as HTMLSelectElement;
  if (el.id === 'myType') {
    S.myType = el.value as HairType;
    S.recs = recommend(S.analysis, S.myType);
    renderStyles();
    renderControls();
    regenHair(10);
  }
  if (el.id === 'hlC' || el.id === 'hlR') {
    renderAnalysis();
  }
});
$('analysis').addEventListener('click', async (e) => {
  const t = e.target as HTMLElement;
  if (t.id === 'hlReset') {
    S.hairline = { ...S.analysis.hairline };
    renderAnalysis();
    regenHair(10);
  }
  if (t.id === 'btnDelScan') {
    await deleteScan();
    setScan(null);
    regenHair(10);
    renderAll();
    toast('Scan gelöscht.');
  }
});

$('btnScan').addEventListener('click', openScan);
$('btnDemo').addEventListener('click', () => ($('welcome').hidden = true));
$('scanClose').addEventListener('click', closeScan);
$('optRundum').addEventListener('click', () => runLive('rundum'));
$('optSchnell').addEventListener('click', () => runLive('schnell'));
$('liveCancel').addEventListener('click', () => {
  live?.stop();
  live = null;
  speechSynthesis?.cancel();
  dlgShow('scanChoose');
});
$('liveVoice').addEventListener('click', (e) => {
  const el = e.currentTarget as HTMLElement;
  const on = el.getAttribute('aria-pressed') !== 'true';
  el.setAttribute('aria-pressed', String(on));
  el.textContent = on ? '🔊 Ansagen' : '🔇 Ansagen';
  setVoice(on);
});
$('liveSkip').addEventListener('click', () => {
  skipped = true;
  live?.session.skipHairline();
});
$('liveDone').addEventListener('click', () => {
  if (!live) return;
  const cap = live.session.result();
  live.stop();
  live = null;
  finishCapture(cap);
});
$('errBack').addEventListener('click', () => dlgShow('scanChoose'));
$('inVideo').addEventListener('change', async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0];
  (e.target as HTMLInputElement).value = '';
  if (!f) return;
  try {
    await runVideo360(f);
  } catch (err) {
    console.error(err);
    fail((err as Error).message);
  }
});
document.querySelectorAll<HTMLLabelElement>('.slot').forEach((slot) => {
  const input = slot.querySelector('input')!;
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    if (!f) return;
    slots[+slot.dataset.slot!] = f;
    slot.classList.add('has');
    slot.style.backgroundImage = `url(${URL.createObjectURL(f)})`;
    ($('btnPhotosGo') as HTMLButtonElement).disabled = false;
  });
});
async function runPhotos(files: File[]) {
  try {
    work('Gesichtserkennung lädt …', 0);
    await getLandmarker((x) => work(`Gesichtserkennung lädt … ${Math.round(x * 100)} %`, x * 0.2));
    const { frames, failed } = await framesFromPhotos(files, (t) => work(t, 0.5));
    if (failed && frames.length) toast(`${failed} Foto(s) ohne erkennbares Gesicht übersprungen.`);
    await finishFrames(frames);
  } catch (err) {
    fail((err as Error).message);
  }
}
$('btnPhotosGo').addEventListener('click', () => runPhotos(slots.filter(Boolean) as File[]));
$('inPhotos').addEventListener('change', (e) => {
  const files = [...((e.target as HTMLInputElement).files ?? [])];
  (e.target as HTMLInputElement).value = '';
  if (files.length) runPhotos(files);
});

$('btnRotate').addEventListener('click', (e) => {
  const on = (e.currentTarget as HTMLElement).getAttribute('aria-pressed') !== 'true';
  (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(on));
  viewer.autoRotate(on);
});
$('btnBefore').addEventListener('click', () => setBefore(!S.before));
$('btnUndo').addEventListener('click', () => {
  const p = S.undo.pop();
  if (!p) return;
  S.params = p;
  ($('btnUndo') as HTMLButtonElement).disabled = !S.undo.length;
  renderControls();
  regenHair(10);
});
$('btnReset').addEventListener('click', () => applyStyle(S.styleId));
$('btnFav').addEventListener('click', async () => {
  const st = styleById(S.styleId);
  const f: Favorite = {
    id: String(Date.now()),
    name: (st?.name ?? 'Eigene Frisur') + (S.undo.length ? ' (angepasst)' : ''),
    styleId: S.styleId,
    params: structuredClone(S.params),
    thumb: viewer.snapshot(360),
    createdAt: Date.now(),
  };
  await saveFav(f);
  toast('Als Favorit gespeichert.');
});
$('btnCopy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('barber').textContent ?? '');
    toast('Friseur-Karte kopiert.');
  } catch {
    const r = document.createRange();
    r.selectNodeContents($('barber'));
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(r);
    toast('Text markiert – jetzt kopieren.');
  }
});
const q = $('quality') as HTMLSelectElement;
q.value = String(S.quality);
q.addEventListener('change', () => {
  S.quality = +q.value;
  saveKV('quality', S.quality).catch(() => {});
  regenHair(10);
});
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('scanDlg').hidden) closeScan();
});

/* ------------------------------------------------------------------ Start */

(async () => {
  setScan(null);
  const qual = await loadKV<number>('quality');
  if (qual) {
    S.quality = qual;
    q.value = String(qual);
  }
  const last = await loadKV<{ styleId: string; params: HairParams }>('last');
  const scan = await loadScan().catch(() => null);
  if (scan) {
    setScan(scan);
    $('welcome').hidden = true;
  }
  if (last) {
    S.styleId = last.styleId;
    S.params = { ...DEFAULTS, ...last.params };
  } else {
    const st = STYLES.find((s) => s.id === (S.recs[0]?.style.id ?? 'textured-crop'))!;
    S.styleId = st.id;
    S.params = { ...DEFAULTS, ...st.p, color: S.params.color };
  }
  renderAll();
  regenHair(10);
  if (new URLSearchParams(location.search).has('demo')) $('welcome').hidden = true;
})();

import '@fontsource-variable/sofia-sans';
import '@fontsource-variable/sofia-sans-extra-condensed';
import './styles.css';
import { FaceFacts, faceFacts, HairFacts, hairFacts, judge, Verdict } from './analysis/analyse';
import { LineResult, measureLine } from './analysis/hairline';
import { Head, parseTemplate } from './core/head';
import { clamp, toLin, toSrgb, V3 } from './core/math';
import { Look, Stage } from './hair/gl';
import type { Hair } from './hair/grow';
import { Hairline, HairParams } from './hair/params';
import { Grower } from './hair/pool';
import { COLORS, styleBy, STYLES } from './hair/styles';
import { Frame, HW } from './photo/frame';
import { headOf, rebuildScan, Scan, VERSION } from './scan/build';
import { loadDemo } from './scan/demo';
import { dropScan, loadScan, loadThumb, prefs, saveScan, saveThumb } from './store';
import { FADE, openCard } from './ui/card';
import { comb, gestures } from './ui/comb';
import { $, h } from './ui/dom';
import { adjustPanel, colorPanel, factsPanel, Filter, lineShot, Paint, Row, stylesPanel, Tune } from './ui/panels';
import { openScanner } from './ui/scanner';
import { Viewer } from './ui/viewer';

type Tab = 'styles' | 'adjust' | 'color' | 'facts';
type Mode = 'before' | 'split' | 'after';
const phone = matchMedia('(pointer: coarse)').matches, QUALITY = phone ? 0.75 : 1;

const busy = (t: string | null) => { $('busy').hidden = !t; $('busy').querySelector('span')!.textContent = t ?? ''; };
const hex = (c: string): V3 => [1, 3, 5].map((i) => toLin(parseInt(c.slice(i, i + 2), 16) / 255)) as V3;
const css = (c: V3) => `rgb(${c.map((v) => Math.round(255 * clamp(toSrgb(v)))).join(' ')})`;

async function start() {
  busy('Wird geladen');
  let viewer: Viewer;
  try { viewer = new Viewer($<HTMLCanvasElement>('view')); } catch (e) {
    console.error(e);
    return busy('Dieser Browser kann die Haare nicht zeichnen (WebGL 2 fehlt). Bitte aktualisiere ihn oder nimm Safari, Chrome oder Edge.');
  }
  const tp = parseTemplate(await (await fetch(import.meta.env.BASE_URL + 'head.bin')).arrayBuffer()), grower = new Grower();

  let scan!: Scan, head!: Head, line!: LineResult, face!: FaceFacts, hair!: HairFacts, shot: HTMLCanvasElement | null = null;
  let verdicts = new Map<string, Verdict>(), thumbs = new Map<string, string>();
  let tab: Tab = 'styles', mode: Mode = 'after', cut = 0.5;
  let filter = prefs.get<Filter>('filter', 'Alle'), favs = prefs.get<string[]>('favs', []);
  let cur = prefs.get('style', 'curtains-taper'), P!: HairParams, changed = false;
  let booted = false;
  let tune: Tune = prefs.get('tune', { line: 0, density: 1 });
  const paint: Paint = prefs.get('paint', { id: 'own', custom: '#5b2f73', gloss: 1 });

  /** Frisur mit der eigenen Haarstruktur statt der des Models */
  const suit = (id: string): HairParams => {
    if (id === 'own') return ownCut();
    const s = styleBy(id) ?? STYLES[0], p = { ...s.p };
    if (!s.own && !hair.bald && hair.sure > 0.1) p.curl = Math.max(p.curl, hair.curl * 0.85);
    return p;
  };
  /** jetzige Frisur als verstellbarer Schnitt */
  const ownCut = (): HairParams => {
    const a = hair, long = a.long > 2, short = a.side < 1.6 && a.top > a.side * 1.7;
    return { front: a.front, top: a.top, crown: Math.min(a.top, long ? a.back : (a.top + a.back) / 2 + 1), side: a.side, back: a.back, fade: !long && short ? 'taper-low' : 'none', skin: 0.3, fadeUp: 0, fadeLen: 1, cut: 0, part: long ? 'center' : 'none', flow: a.fringe ? 0.9 : long ? 0.2 : -0.35, sweep: a.fringe ? 0.2 : 0, lift: 0.45, quiff: 0, vol: clamp(a.top * 0.28, 0.3, 2), volSide: long ? 1 : 0.3, curl: a.curl, lock: 0.8, clump: 0.5, messy: 0.35, hold: 0.35, sideFlow: -0.2 };
  };
  const shifted = (l: Hairline): Hairline => { const d = tune.line * 5.5, f = (v: number, i: number) => v + (i < 7 ? d * (1 - Math.max(0, i - 3) / 4) : 0); return { l: l.l.map(f), r: l.r.map(f) }; };

  const look = (): Look => {
    const c = COLORS.find((q) => q.id === paint.id), own = scan.demo ? hex('#3c2c22') : hair.color;
    const color = paint.id === 'custom' ? hex(paint.custom) : c ? hex(c.c) : own;
    const tip = c?.tip ? hex(c.tip) : (color.map((v) => Math.min(1, v * 1.7 + 0.004)) as V3);
    return { color, tip, tipMix: c?.tipMix ?? 0.14, streak: c?.streak ?? 0, gloss: paint.gloss, lock: 0.5, own: paint.id === 'own' && !scan.demo };
  };
  /** Farbtöne an die Belichtung der eigenen Fotos anpassen */
  let gain = 1;
  const exposure = () => gain * (paint.id === 'own' ? 1 : clamp((scan.light.skin[1] ?? 0.4) / 0.38, 0.6, 1.35));

  // ---------- Haare wachsen lassen: nur der neueste Wunsch zählt ----------
  let want: number | null = null, growing = false;
  const regrow = (q: number) => {
    want = q;
    if (growing) return;
    growing = true;
    void (async () => {
      while (want !== null) {
        const quality = want;
        want = null;
        if (quality >= QUALITY) busy(viewer.stage.ready && cur !== 'own' ? 'Haare wachsen' : viewer.stage.ready ? null : 'Haare wachsen');
        try { viewer.setHair(await grower.grow({ R: head.R, line: shifted(line.line), p: P, density: tune.density, quality })); } catch (e) { console.error(e); }
      }
      growing = false;
      busy(null);
      document.body.dataset.ready = '1';
    })();
  };
  const live = () => { mark(); regrow(QUALITY * 0.35); };
  const mark = () => { changed = true; if (mode === 'before') setMode('after'); else applySplit(); caption(); };

  // ---------- Vergleich ----------
  const real = () => cur === 'own' && !changed;
  const applySplit = () => {
    viewer.setSplit(real() || mode === 'before' ? 1.01 : mode === 'split' ? cut : 0);
    $('split').hidden = mode !== 'split' || real();
    $('split').style.left = `${cut * 100}%`;
    for (const b of document.querySelectorAll<HTMLButtonElement>('.seg button')) { b.classList.toggle('on', b.dataset.m === mode); b.setAttribute('aria-pressed', String(b.dataset.m === mode)); b.disabled = real(); }
  };
  const setMode = (m: Mode) => { mode = m; applySplit(); };
  for (const b of document.querySelectorAll<HTMLButtonElement>('.seg button')) b.onclick = () => setMode(b.dataset.m as Mode);
  let dragging = false;
  gestures($('stage'), $('view'), viewer, (x) => {
    if (x === null) { dragging = false; return false; }
    if (mode !== 'split' || real()) return false;
    if (!dragging && Math.abs(x - cut) > 0.09) return false;
    dragging = true;
    cut = clamp(x, 0.03, 0.97);
    applySplit();
    return true;
  });
  const back = $<HTMLCanvasElement>('blur').getContext('2d')!;
  viewer.onFrame = (f) => { const m = f.photo.now; if (m) { back.drawImage(m, 4, 0, 50, m.height, 0, 0, 11, 28); back.drawImage(m, m.width - 54, 0, 50, m.height, 11, 0, 11, 28); } };
  viewer.onAngle = comb($('comb'), viewer);

  // ---------- Beschriftung ----------
  const nameOf = (id: string) => (id === 'own' ? 'Deine jetzige Frisur' : styleBy(id)?.name ?? '');
  /** Bei reinen Fade- und Buzz-Schnitten heißt die Frisur nach dem, was eingestellt ist */
  const title = () => {
    if (changed && cur.startsWith('f-') && P.fade !== 'none') return FADE[P.fade] + (P.fade === styleBy(cur)!.p.fade ? ' (angepasst)' : '');
    if (changed && styleBy(cur)?.tag === 'buzz' && P.top === P.side) return `Buzz Cut ${String(Math.round(P.top * 100) / 10).replace('.', ',')} mm${P.fade === 'none' ? '' : ` mit ${FADE[P.fade]}`}`;
    return nameOf(cur) + (changed ? ' (angepasst)' : '');
  };
  const caption = () => {
    $('sName').textContent = title();
    const v = verdicts.get(cur), why = $('sWhy');
    why.replaceChildren();
    if (cur === 'own') why.textContent = changed ? 'Neu gezeichnet nach deinen Einstellungen.' : `Dein echtes Foto. ${hair.text}.`;
    else if (v) why.append(h('b', { class: 'vd ' + v.label.replace(' ', '-') }, `${v.label} · ${v.score}`), ' ' + [...(v.score >= 55 ? v.pro.slice(0, 2) : v.con.slice(0, 2)), ...(v.score >= 55 ? v.con.slice(0, 1) : v.pro.slice(0, 1))].join('. ') + '.');
    const f = $('fav'), on = favs.includes(cur);
    f.hidden = cur === 'own';
    f.setAttribute('aria-pressed', String(on));
    f.setAttribute('aria-label', on ? 'Nicht mehr merken' : 'Merken');
  };
  const pick = (id: string) => {
    cur = id; changed = false; P = suit(id);
    prefs.set('style', id);
    document.querySelectorAll('.st').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.id === id)));
    if (mode === 'before' && id !== 'own') mode = 'after';
    applySplit(); caption(); regrow(QUALITY);
    showSide(styleBy(id)?.view);
  };
  /** Einen Fade sieht man nur von der Seite: Kopf mitdrehen, wenn gerade die Front zu sehen ist */
  const showSide = (v = 0) => { if (booted && v > 60 && Math.abs(viewer.angle) < 38) viewer.turnTo(v); };
  $('fav').onclick = () => { favs = favs.includes(cur) ? favs.filter((f) => f !== cur) : [...favs, cur]; prefs.set('favs', favs); caption(); if (tab === 'styles' && filter === 'Gemerkt') render(); };
  $('card').onclick = () => void openCard({ viewer, name: title(), ask: cur === 'own' ? 'Meine jetzige Frisur als Ausgangspunkt.' : styleBy(cur)!.ask, p: P, real: real(), changed, split: real() ? 1.01 : 0 });

  // ---------- Vorschaubilder auf dem eigenen Kopf ----------
  let queue: { id: string; el: HTMLElement }[] = [], painting = false, tStage: Stage | null = null, tGrow: Grower | null = null, run = 0;
  const seen = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { seen.unobserve(e.target); queue.push({ id: (e.target as HTMLElement).dataset.k!, el: e.target as HTMLElement }); } void paintThumbs(); }, { rootMargin: '200px' });
  const crop = (src: CanvasImageSource): HTMLCanvasElement => { const c = document.createElement('canvas'); c.width = 260; c.height = 300; c.getContext('2d')!.drawImage(src, 110, 150, 660, 762, 0, 0, 260, 300); return c; };
  async function paintThumbs() {
    if (painting) return;
    painting = true;
    const me = run;
    while (queue.length && me === run) {
      const { id, el } = queue.shift()!;
      if (!el.isConnected && !thumbs.has(id)) continue;
      let url = thumbs.get(id);
      if (!url) {
        try {
          const f = viewer.nearest(styleBy(id)?.view ?? 20), key = `${scan.id}:4:${id}`;
          let b = scan.demo ? null : await loadThumb(key);
          if (!b) {
            let c: HTMLCanvasElement;
            if (id === 'own') c = crop(await f.photo.get());
            else {
              // erst das große Bild, dann die Vorschau
              while (growing) await new Promise((r) => setTimeout(r, 150));
              if (!tStage) { tStage = new Stage(document.createElement('canvas')); tStage.setHead(head); }
              tGrow ??= new Grower();
              const g: Hair = await tGrow.grow({ R: head.R, line: line.line, p: suit(id), density: 1, quality: 0.4 });
              if (me !== run) break;
              tStage.setHair(g);
              await tStage.load(f);
              tStage.draw(f, scan.light, { ...look(), color: scan.demo ? hex('#3c2c22') : hair.color, tipMix: 0.14, streak: 0, gloss: 1, own: !scan.demo }, { passes: 8, exposure: gain });
              c = crop(tStage.canvas);
            }
            b = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.86));
            if (b && !scan.demo) void saveThumb(key, b);
          }
          if (me !== run || !b) break;
          url = URL.createObjectURL(b);
          thumbs.set(id, url);
        } catch (e) { console.error(e); continue; }
      }
      if (!el.firstChild) el.append(h('img', { src: url, alt: '' }));
      await new Promise((r) => setTimeout(r));
    }
    painting = false;
    if (queue.length) void paintThumbs();
  }

  // ---------- Bereiche ----------
  const render = () => {
    for (const b of document.querySelectorAll<HTMLElement>('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.t === tab));
    const p = $('panel');
    seen.disconnect(); queue = [];
    if (tab === 'styles') {
      const rows: Row[] = STYLES.map((s) => ({ id: s.id, name: s.name, v: verdicts.get(s.id)!, thumb: thumbs.get(s.id) ?? null, group: s.group, tag: s.p.fade !== 'none' ? 'fade' : undefined, tag2: s.tag }));
      const pure = (r: Row) => (filter === 'Fades' && r.id.startsWith('f-')) || (filter === 'Buzz Cut') ? 1 : 0;
      // reine Fades und Buzz-Längen der Reihe nach, alles andere nach Eignung
      rows.sort((a, b) => pure(b) - pure(a) || (pure(a) ? 0 : b.v!.score - a.v!.score));
      if (!scan.demo) rows.unshift({ id: 'own', name: 'Jetzige Frisur', v: null, thumb: thumbs.get('own') ?? null, group: 'own' });
      p.replaceChildren(...stylesPanel({ rows, filter, favs, cur, onFilter: (f) => { filter = f; prefs.set('filter', f); render(); }, onPick: pick, watch: (el, id) => { el.dataset.k = id; seen.observe(el); } }));
    } else if (tab === 'adjust') {
      p.replaceChildren(...adjustPanel(P, tune, (l) => { prefs.set('tune', tune); const r = p.querySelector<HTMLButtonElement>('#reset'); if (r) r.disabled = false; if (l) live(); else { mark(); regrow(QUALITY); } }, () => { tune = { line: 0, density: 1 }; prefs.set('tune', tune); pick(cur); render(); }, { buzz: styleBy(cur)?.tag === 'buzz', again: render, side: () => showSide(75) }, changed || tune.line !== 0 || tune.density !== 1));
    } else if (tab === 'color') {
      p.replaceChildren(...colorPanel(paint, scan.demo ? '#3c2c22' : css(hair.color), scan.demo ? 'Dunkelbraun' : hair.colorName, () => {
        prefs.set('paint', paint);
        if (cur === 'own' && !changed) mark();
        viewer.setLook(look(), exposure());
        p.querySelectorAll('.sw').forEach((b, i, a) => b.setAttribute('aria-pressed', String(paint.id === (i === 0 ? 'own' : i === a.length - 1 ? 'custom' : COLORS[i - 1].id))));
      }));
    } else p.replaceChildren(...factsPanel({ f: face, h: hair, r: line, shot, full: scan.full, demo: !!scan.demo, views: viewer.frames.length, iris: scan.iris, onScan: () => void rescan(), onDrop: () => void drop() }));
  };
  const tabs = [...document.querySelectorAll<HTMLElement>('.tabs button')];
  tabs.forEach((b, i) => {
    b.onclick = () => { tab = b.dataset.t as Tab; render(); $('panel').scrollTop = 0; };
    b.onkeydown = (e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { const n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); n.click(); } };
  });

  /** Helligkeit der gezeichneten Haare auf die echten Haare im Foto abgleichen */
  const calibrate = async (): Promise<number> => {
    const f = viewer.nearest(25), k = { ...look(), color: scan.demo ? hex('#3c2c22') : hair.color, tipMix: 0.14, streak: 0, gloss: 1 }, lum = (c: V3) => c[0] * 0.25 + c[1] * 0.65 + c[2] * 0.1;
    viewer.stage.setHair(await grower.grow({ R: head.R, line: line.line, p: { ...styleBy('crew')!.p, front: 4, top: 4, crown: 4, side: 2.5, back: 2.5, fade: 'none', quiff: 0 }, density: 1, quality: 0.3 }));
    await viewer.stage.load(f);
    viewer.stage.draw(f, scan.light, k, { passes: 6 });
    const m = viewer.stage.measure(scan.demo || hair.bald ? undefined : (x, y) => f.hair[y * HW + x] > 225).mean;
    return m[1] ? clamp(lum(k.color) / lum(m), 0.4, 2) : 1;
  };

  // ---------- Scan übernehmen ----------
  const use = async (s: Scan) => {
    run++;
    thumbs.forEach((u) => URL.revokeObjectURL(u));
    thumbs = new Map(); tStage?.free(); tStage = null;
    scan = s;
    head = headOf(s, tp);
    line = measureLine(s.frames, head);
    face = faceFacts(head, line);
    hair = await hairFacts(s.frames, head, line);
    if (!s.full && hair.long <= 2) hair.back = Math.min(hair.back, hair.side); // Hinterkopf nicht gesehen
    if (s.demo) { hair.demo = true; for (const q of STYLES) thumbs.set(q.id, `${import.meta.env.BASE_URL}demo/t/${q.id}.webp`); }
    const front = (l: Frame[]) => l.reduce<Frame | null>((a, b) => (!a || Math.abs(b.yaw) < Math.abs(a.yaw) ? b : a), null);
    const f = front(s.frames.filter((q) => q.role === 'hairline')) ?? front(s.frames.filter((q) => q.role === 'turn'));
    shot = f ? await lineShot(f, head, line).catch(() => null) : null;
    verdicts = new Map(STYLES.map((q) => [q.id, judge(q, face, hair)]));
    if (s.demo && cur === 'own') cur = 'curtains-taper';
    if (cur !== 'own' && !styleBy(cur)) cur = STYLES[0].id;
    viewer.setScan(s.frames, s.full, s.light, head);
    gain = await calibrate().catch(() => 1);
    viewer.setLook(look(), exposure());
    const n = $('note');
    n.hidden = !s.demo;
    n.textContent = 'Beispielkopf';
    $('scan').textContent = s.demo ? 'Kopf scannen' : 'Neu scannen';
    pick(cur);
    render();
  };
  const rescan = async () => {
    const s = await openScanner(tp);
    if (!s) return;
    busy('Haare werden ausgewertet');
    void saveScan(s).catch((e) => { console.error(e); alert('Der Scan konnte nicht gespeichert werden, weil der Speicher voll ist. Er bleibt nur, solange diese Seite offen ist.'); });
    void navigator.storage?.persist?.().catch(() => undefined);
    cur = 'own'; tune = { line: 0, density: 1 }; prefs.set('tune', tune); mode = 'after'; paint.id = 'own';
    await use(s);
    tab = 'facts'; render();
  };
  const drop = async () => { if (!confirm('Scan und alle Bilder von diesem Gerät löschen?')) return; await dropScan(); tab = 'styles'; await use(await loadDemo(tp)); };
  $('scan').onclick = () => void rescan();

  // iPhones werfen den Grafikspeicher im Hintergrund weg: Seite dann neu aufbauen
  $('view').addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    const again = () => { if (document.hidden) return; document.removeEventListener('visibilitychange', again); const t = +(sessionStorage.getItem('gl') ?? 0); sessionStorage.setItem('gl', String(Date.now())); if (Date.now() - t > 20000) location.reload(); else busy('Der Grafikspeicher ist voll. Schließe andere Tabs und lade die Seite neu.'); };
    if (document.hidden) document.addEventListener('visibilitychange', again); else again();
  });
  if (import.meta.env.DEV || location.search.includes('test')) Object.assign(window, { fs: { use, viewer, tp, get state() { return { scan, head, line, face, hair, verdicts, P, cur }; } } });

  let old = await loadScan();
  if (old && (old.v ?? 1) < VERSION) {
    // Frühere Scans hatten auf iPad und iPhone oft leere Masken: aus den gespeicherten Fotos neu berechnen
    try { old = await rebuildScan(old, tp, (_, f) => busy(`Dein Scan wird verbessert: ${Math.round(f * 100)} %`)); await saveScan(old).catch(console.error); } catch (e) { console.error(e); }
  }
  await use(old ?? (await loadDemo(tp)));
  booted = true;
}
start().catch((e) => { console.error(e); busy('Die App konnte nicht geladen werden. Prüfe deine Internetverbindung und lade die Seite neu.'); });

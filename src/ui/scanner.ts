import type { Template } from '../core/head';
import { makeCanvas } from '../core/pic';
import { buildScan, Scan } from '../scan/build';
import { BINS, Key, Mode, Phase, Session, Status } from '../scan/session';
import { detectImage, detectVideo, faceVideo } from '../vision/models';
import { $, h } from './dom';

const TALK: Record<Phase, { t: string; s: string }> = {
  front: { t: 'Schau gerade in die Kamera', s: 'Kopf in den Rahmen, kurz stillhalten.' },
  hairline: { t: 'Streich die Haare aus der Stirn', s: 'Mit der Hand nach hinten halten, bis der Balken voll ist.' },
  down: { t: 'Hände runter', s: 'Lass die Haare los und schau weiter in die Kamera.' },
  turn: { t: 'Dreh dich langsam im Kreis', s: 'Auf dem Drehstuhl, gleichmäßig ohne Pause, etwa 20 Sekunden.' },
  top: { t: 'Senk das Kinn zur Brust', s: 'So sieht die Kamera deinen Oberkopf.' },
  done: { t: 'Fertig', s: '' },
};
const TURN_QUICK = { t: 'Dreh den Kopf weit nach links und rechts', s: 'Langsam, bis beide Seiten grün sind.' };

let ctx: AudioContext | null = null;
function beep(f: number, d = 0.09, w = 0) {
  if (!ctx) return;
  const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + w;
  o.frequency.value = f;
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g).connect(ctx.destination);
  o.start(t); o.stop(t + d + 0.02);
}
function say(t: string, on: boolean) {
  if (!on || !('speechSynthesis' in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(t);
  u.lang = 'de-DE'; u.rate = 1.02;
  speechSynthesis.speak(u);
}

/** Scan-Dialog: Auswahl → Kamera/Video/Fotos → Berechnung. Liefert den fertigen Scan oder null. */
export function openScanner(tp: Template): Promise<Scan | null> {
  const dlg = $<HTMLDialogElement>('dlg');
  return new Promise((done) => {
    let stop: () => void = () => {}, over = false;
    const close = (s: Scan | null) => { if (over) return; over = true; stop(); dlg.close(); dlg.replaceChildren(); dlg.onclose = null; done(s); };
    dlg.onclose = () => close(null);
    const show = (...k: Node[]) => dlg.replaceChildren(...k);
    const head = (t: string, back?: () => void) => h('div', { class: 'dhead' }, back ? h('button', { class: 'txt', onclick: back }, 'Zurück') : null, h('h2', {}, t), h('button', { class: 'txt', onclick: () => close(null) }, 'Schließen'));

    const choose = (msg?: string) => {
      stop(); stop = () => {};
      const opt = (t: string, s: string, f: () => void, best = false) => h('button', { class: 'opt' + (best ? ' best' : ''), onclick: f }, h('strong', {}, t), h('span', {}, s));
      show(head('Kopf scannen'), h('div', { class: 'dbody' },
        msg ? h('p', { class: 'warn', role: 'alert' }, msg) : null,
        opt('Rundum-Scan', 'Mit Drehstuhl. Erfasst auch den Hinterkopf. Dauert etwa eine Minute.', () => void live('rundum'), true),
        opt('Schnell-Scan', 'Ohne Drehstuhl. Du drehst nur den Kopf, der Hinterkopf fehlt.', () => void live('schnell')),
        opt('Video hochladen', 'Jemand filmt dich einmal rundherum, oder du drehst dich vor der Kamera.', () => $('fVideo').click()),
        opt('Fotos hochladen', 'Ein bis fünf Fotos: von vorn, schräg, von der Seite.', () => $('fPhoto').click()),
        h('div', { class: 'tips' }, h('h3', {}, 'So wird es scharf'), h('ul', {}, h('li', {}, 'Handy auf Augenhöhe fest hinstellen, etwa 60 cm entfernt.'), h('li', {}, 'Helles Licht von vorn, ruhiger Hintergrund.'), h('li', {}, 'Brille und Mütze ab, Haare so tragen wie immer.'), h('li', {}, 'Ton an: Beim Drehen sagt dir die Stimme, was dran ist.'))),
        h('p', { class: 'fine' }, 'Alle Bilder bleiben auf deinem Gerät. Nichts wird hochgeladen.')));
    };

    const work = async (keys: Key[]) => {
      stop(); stop = () => {};
      const bar = h('i', { class: 'pole' }), txt = h('p', {}, 'Einen Moment …'), pct = h('strong', {}, '0 %');
      show(h('div', { class: 'work' }, h('h2', {}, 'Dein Kopf wird aufgebaut'), h('div', { class: 'track' }, bar), pct, txt));
      try {
        const s = await buildScan(keys, tp, (t, f) => { txt.textContent = t; bar.style.width = `${Math.max(4, f * 100)}%`; pct.textContent = `${Math.round(f * 100)} %`; });
        close(s);
      } catch (e) { console.error(e); choose(e instanceof Error && /Masken/.test(e.message) ? 'Dein Gerät konnte Haare und Haut nicht trennen. Schließe andere Apps und Tabs und versuch es noch einmal.' : e instanceof Error && /Gesicht/.test(e.message) ? 'Auf den Bildern war kein Gesicht zu erkennen. Versuch es mit mehr Licht und schau am Anfang gerade in die Kamera.' : 'Der Scan konnte nicht berechnet werden. Bitte noch einmal versuchen.'); }
    };

    const live = async (mode: Mode, facing: 'user' | 'environment' = 'user') => {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx ??= AC ? new AC() : null; void ctx?.resume();
      let voice = true;
      say(' ', true); // iOS: Stimme durch Fingertipp freischalten
      const v = h('video', { playsInline: true, muted: true, autoplay: true, class: facing === 'user' ? 'mir' : '' }), ring = h('canvas', { class: 'ring' });
      const big = h('h2', {}, 'Kamera startet …'), small = h('p', {}, 'Bitte den Zugriff erlauben.'), hint = h('p', { class: 'hint', role: 'status' }), bar = h('i', { class: 'pole' });
      const skip = h('button', { class: 'btn', hidden: true, onclick: () => ses?.skip() }, 'Überspringen'), fin = h('button', { class: 'btn pri', hidden: true, onclick: () => ses?.go('done') }, 'Fertig');
      show(h('div', { class: 'live' }, v, ring, h('div', { class: 'ltop' }, h('button', { class: 'btn', onclick: () => choose() }, 'Abbrechen'), h('button', { class: 'btn', 'aria-pressed': 'true', onclick: (e: Event) => { voice = !voice; (e.currentTarget as HTMLElement).textContent = voice ? 'Ton an' : 'Ton aus'; if (!voice) speechSynthesis?.cancel(); } }, 'Ton an'), h('button', { class: 'btn', onclick: () => void live(mode, facing === 'user' ? 'environment' : 'user') }, 'Kamera wechseln')),
        h('div', { class: 'lbot' }, hint, big, small, h('div', { class: 'track' }, bar), h('div', { class: 'row' }, skip, fin))));
      stop();
      let on = true, st: MediaStream | null = null, ses: Session | null = null, lock: { release(): Promise<void> } | null = null;
      stop = () => { on = false; st?.getTracks().forEach((t) => t.stop()); if ('speechSynthesis' in window) speechSynthesis.cancel(); void lock?.release().catch(() => undefined); };
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotFoundError');
        st = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } });
        if (!on) { st.getTracks().forEach((t) => t.stop()); return; }
        v.srcObject = st;
        await v.play();
        void (navigator as unknown as { wakeLock?: { request(t: string): Promise<typeof lock> } }).wakeLock?.request('screen').then((l) => (lock = l)).catch(() => undefined);
      } catch (e) {
        const n = e instanceof DOMException ? e.name : '';
        if (on) choose(n === 'NotAllowedError' ? 'Die Kamera ist gesperrt. Erlaube sie in den Einstellungen des Browsers für diese Seite und versuch es noch einmal.' : n === 'NotReadableError' ? 'Die Kamera wird gerade von einer anderen App benutzt.' : 'Es wurde keine Kamera gefunden. Du kannst stattdessen ein Video oder Fotos hochladen.');
        return;
      }
      small.textContent = 'Gesichtserkennung wird geladen (beim ersten Mal rund 15 MB).';
      try { await faceVideo(); } catch (e) { console.error(e); if (on) choose('Die Gesichtserkennung konnte nicht geladen werden. Prüfe deine Internetverbindung.'); return; }
      if (!on) return;
      ses = new Session(mode, tp);
      let ph: Phase | '' = '', last = 0, mark = 0, hintT = 0, lastVideo = -1;
      const loop = async () => {
        if (!on || !ses) return;
        if (v.readyState >= 2 && v.currentTime !== lastVideo && v.videoWidth) {
          lastVideo = v.currentTime;
          const W = v.videoWidth, H = v.videoHeight;
          let s: Status;
          try { s = ses.push(v, W, H, await detectVideo(v), performance.now()); } catch (e) { console.error(e); requestAnimationFrame(() => void loop()); return; }
          if (!on) return;
          if (s.phase !== ph) {
            if (ph) { beep(660); beep(880, 0.14, 0.1); }
            ph = s.phase;
            const k = ph === 'turn' && mode === 'schnell' ? TURN_QUICK : TALK[ph];
            big.textContent = k.t; small.textContent = k.s;
            say(k.t + '. ' + k.s, voice);
            skip.hidden = !(ph === 'hairline' || ph === 'top');
          }
          if (ph === 'turn') {
            fin.hidden = !(ses.usable && s.coverage > 0.12);
            const q = Math.floor(s.coverage * 8);
            if (q > mark) { mark = q; beep(520 + q * 40); if (q === 4 && mode === 'rundum') say('Die Hälfte ist geschafft', voice); }
          } else fin.hidden = true;
          const now = performance.now();
          if (s.hint && s.hint !== hint.textContent && now - hintT > 700) { hint.textContent = s.hint; hintT = now; if (ph === 'turn' && now - last > 3500) { last = now; say(s.hint, voice); } } else if (!s.hint && now - hintT > 900) hint.textContent = '';
          bar.style.width = `${Math.round((ph === 'turn' && mode === 'schnell' ? Math.min(1, s.coverage * 3) : s.progress) * 100)}%`;
          paint(ring, s, mode, facing === 'user');
          if (s.phase === 'done') { beep(523, 0.12); beep(659, 0.12, 0.12); beep(784, 0.3, 0.24); say('Fertig. Du kannst wieder schauen.', voice); const r = await ses.result(); if (on) void work(r); return; }
        }
        requestAnimationFrame(() => void loop());
      };
      void loop();
    };

    const video = async (file: File) => {
      const v = h('video', { playsInline: true, muted: true, preload: 'auto' }), url = URL.createObjectURL(file), bar = h('i', { class: 'pole' }), txt = h('p', {}, 'Video wird gelesen …');
      let on = true;
      stop();
      stop = () => { on = false; URL.revokeObjectURL(url); };
      show(h('div', { class: 'work' }, h('h2', {}, 'Video wird ausgewertet'), h('div', { class: 'track' }, bar), txt, h('button', { class: 'btn', onclick: () => choose() }, 'Abbrechen')));
      try {
        await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('Video')); v.src = url; v.load(); });
        await faceVideo();
        const s = new Session('video', tp), dur = Math.min(v.duration || 0, 90), n = Math.min(300, Math.max(20, Math.round(dur * 10))), k = Math.min(1, 1920 / Math.max(v.videoWidth, v.videoHeight)), c = makeCanvas(Math.round(v.videoWidth * k), Math.round(v.videoHeight * k)), g = c.getContext('2d')!;
        for (let i = 0; i < n && on; i++) {
          const t = Math.min(dur - 0.03, (i / n) * dur);
          await new Promise<void>((ok) => { const to = setTimeout(ok, 1500); v.onseeked = () => { clearTimeout(to); ok(); }; v.currentTime = t; });
          g.drawImage(v, 0, 0, c.width, c.height);
          const r = s.push(c, c.width, c.height, await detectVideo(c), 1 + t * 1000);
          bar.style.width = `${(i / n) * 100}%`;
          txt.textContent = r.bins.filter(Boolean).length ? `${r.bins.filter(Boolean).length} von ${BINS} Blickwinkeln gefunden` : 'Gesicht wird gesucht …';
        }
        if (!on) return;
        const keys = await s.result();
        if (!keys.some((k) => k.lm)) return choose('Im Video war kein Gesicht zu erkennen. Es sollte am Anfang von vorn zu sehen sein.');
        await work(keys);
      } catch (e) { console.error(e); if (on) choose('Dieses Video kann der Browser nicht lesen. Am besten klappt MP4 oder MOV.'); }
    };

    const photos = async (files: File[]) => {
      stop(); stop = () => {};
      show(h('div', { class: 'work' }, h('h2', {}, 'Fotos werden gelesen'), h('div', { class: 'track' }, h('i', { class: 'pole', style: 'width:30%' }))));
      const all: Key[] = [];
      for (const f of files.slice(0, 8)) {
        try {
          const im = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, 2200 / Math.max(im.width, im.height)), c = makeCanvas(Math.round(im.width * k), Math.round(im.height * k));
          c.getContext('2d')!.drawImage(im, 0, 0, c.width, c.height);
          im.close();
          const lm = await detectImage(c);
          if (!lm) continue;
          const s = new Session('video', tp);
          s.push(c, c.width, c.height, lm, 1);
          all.push(...(await s.result()).filter((k) => k.lm));
        } catch (e) { console.error(e); }
      }
      if (!all.length) return choose('Auf den Fotos war kein Gesicht zu erkennen. Nimm Fotos, auf denen Augen und Nase zu sehen sind.');
      await work(all);
    };
    const pick = (id: string, f: (l: File[]) => void) => { const i = $<HTMLInputElement>(id); i.onchange = () => { const l = [...(i.files ?? [])]; i.value = ''; if (l.length) f(l); }; };
    pick('fVideo', (l) => void video(l[0]));
    pick('fPhoto', (l) => void photos(l));
    choose();
    dlg.showModal();
  });
}

/** Ring aus 48 Feldern: jedes Feld ein Blickwinkel */
function paint(c: HTMLCanvasElement, s: Status, mode: Mode, mirror: boolean) {
  const r = Math.min(2, devicePixelRatio || 1), w = c.clientWidth, H = c.clientHeight, g = c.getContext('2d')!;
  if (c.width !== Math.round(w * r) || c.height !== Math.round(H * r)) { c.width = Math.round(w * r); c.height = Math.round(H * r); }
  g.setTransform(r, 0, 0, r, 0, 0);
  g.clearRect(0, 0, w, H);
  const cy = H * 0.41, ry = Math.min(H * 0.3, w * 0.52), rx = ry * 0.76;
  g.fillStyle = 'rgba(12,16,19,.42)';
  g.beginPath(); g.rect(0, 0, w, H); g.ellipse(w / 2, cy, rx, ry, 0, 0, Math.PI * 2, true); g.fill();
  if (s.phase === 'front' || s.phase === 'top' || s.phase === 'hairline' || s.phase === 'down') {
    g.lineWidth = 5; g.strokeStyle = 'rgba(255,255,255,.85)';
    g.beginPath(); g.ellipse(w / 2, cy, rx, ry, 0, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = '#43c485'; g.lineWidth = 7;
    g.beginPath(); g.ellipse(w / 2, cy, rx, ry, 0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * s.progress); g.stroke();
    if (s.phase === 'hairline') { g.setLineDash([7, 7]); g.lineWidth = 3; g.strokeStyle = '#fff'; g.beginPath(); g.ellipse(w / 2, cy - ry * 0.16, rx * 0.62, ry * 0.45, 0, Math.PI * 1.17, Math.PI * 1.83); g.stroke(); g.setLineDash([]); }
    return;
  }
  // Blick von oben: vorn = unten
  const R0 = rx + 14, R1 = rx + 34, n = BINS;
  for (let i = 0; i < n; i++) {
    const deg = (i * 360) / n, a0 = Math.PI / 2 + (mirror ? 1 : -1) * ((deg * Math.PI) / 180), on = s.bins[i], side = deg > 180 ? 360 - deg : deg;
    if (mode === 'schnell' && side > 80) continue;
    g.save(); g.translate(w / 2, cy); g.scale(1, ry / rx); g.rotate(a0);
    g.fillStyle = on ? '#43c485' : 'rgba(255,255,255,.5)';
    const t = (Math.PI * R0) / n - 1.6;
    g.beginPath(); g.roundRect(R0, -t, R1 - R0 - (on ? 0 : 8), t * 2, 2); g.fill();
    g.restore();
  }
  const a = Math.PI / 2 + (mirror ? 1 : -1) * ((s.turn * Math.PI) / 180);
  g.save(); g.translate(w / 2, cy); g.scale(1, ry / rx); g.fillStyle = '#fff'; g.beginPath(); g.arc(Math.cos(a) * (R0 - 9), Math.sin(a) * (R0 - 9), 6, 0, 7); g.fill(); g.restore();
}

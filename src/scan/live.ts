import { getLandmarker } from './detector';
import { getSegmenter } from './segmenter';
import { Phase, ScanMode, ScanSession, Status } from './turntable';

/* ------------------------------------------------------------------ Sprachansagen */

let voiceOn = true;
let lastSpoken = '';
let lastSpokenT = 0;
export function setVoice(on: boolean) {
  voiceOn = on;
  if (!on) speechSynthesis?.cancel();
}
export function voiceEnabled() {
  return voiceOn && 'speechSynthesis' in window;
}
export function say(text: string, force = false) {
  if (!voiceEnabled()) return;
  const now = performance.now();
  if (!force && (text === lastSpoken && now - lastSpokenT < 6000)) return;
  lastSpoken = text;
  lastSpokenT = now;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'de-DE';
    const v = speechSynthesis.getVoices().find((x) => x.lang?.toLowerCase().startsWith('de'));
    if (v) u.voice = v;
    u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch {
    /* ohne Sprachausgabe weiter */
  }
}
/** iOS: Sprachausgabe muss in einer Nutzeraktion „aufgeweckt“ werden */
export function primeVoice() {
  if (!('speechSynthesis' in window)) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  } catch {
    /* egal */
  }
}

export const PHASE_TEXT: Record<Phase, string> = {
  front: 'Schau gerade in die Kamera und halte kurz still.',
  hairline: 'Streich jetzt deine Haare mit der Hand nach hinten aus der Stirn und halte sie fest, damit ich deinen Haaransatz sehe.',
  turn: '',
  top: 'Jetzt das Kinn zur Brust senken, damit ich deinen Oberkopf sehe.',
  done: 'Fertig! Dein Kopf wird jetzt berechnet.',
};

export function phaseText(p: Phase, mode: ScanMode) {
  if (p === 'turn')
    return mode === 'schnell'
      ? 'Lass die Hand wieder runter. Dreh jetzt den Kopf langsam ganz nach links, dann ganz nach rechts.'
      : 'Lass die Hand wieder runter. Dreh dich jetzt langsam und gleichmäßig auf dem Stuhl einmal komplett im Kreis, bis du wieder in die Kamera schaust. Ich sage dir Bescheid.';
  return PHASE_TEXT[p];
}

/* ------------------------------------------------------------------ Live-Schleife */

export interface LiveHandle {
  session: ScanSession;
  stop(): void;
}

export async function startLive360(
  video: HTMLVideoElement,
  overlay: HTMLCanvasElement,
  mode: ScanMode,
  onStatus: (s: Status, phaseChanged: boolean) => void,
  onLoad?: (t: string) => void,
): Promise<LiveHandle> {
  onLoad?.('Gesichtserkennung lädt …');
  await getLandmarker((f) => onLoad?.(`Gesichtserkennung lädt … ${Math.round(f * 100)} %`));
  onLoad?.('Haar-Erkennung lädt …');
  await getSegmenter((f) => onLoad?.(`Haar-Erkennung lädt … ${Math.round(f * 100)} %`));
  onLoad?.('Kamera wird gestartet …');
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
    audio: false,
  });
  video.srcObject = stream;
  video.muted = true;
  video.setAttribute('playsinline', '');
  await video.play();
  const session = new ScanSession(mode);
  let running = true;
  let busy = false;
  let lastT = -1;
  let lastPhase: Phase | null = null;
  const t0 = performance.now();
  const g = overlay.getContext('2d')!;
  const loop = async () => {
    if (!running) return;
    requestAnimationFrame(loop);
    if (busy || video.readyState < 2 || video.currentTime === lastT) return;
    lastT = video.currentTime;
    busy = true;
    try {
      const st = await session.process(video, video.videoWidth, video.videoHeight, performance.now());
      if (!running) return;
      draw(g, overlay, st, video.videoWidth, video.videoHeight, session);
      const changed = st.phase !== lastPhase;
      lastPhase = st.phase;
      onStatus(st, changed);
    } catch (e) {
      console.error(e);
    } finally {
      busy = false;
    }
  };
  loop();
  void t0;
  return {
    session,
    stop() {
      running = false;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}

/** Oval (vorne), Fortschrittsring (Drehung), alles gespiegelt wie das Vorschaubild */
function draw(g: CanvasRenderingContext2D, c: HTMLCanvasElement, st: Status, W: number, H: number, s: ScanSession) {
  const dpr = devicePixelRatio || 1;
  c.width = c.clientWidth * dpr;
  c.height = c.clientHeight * dpr;
  g.clearRect(0, 0, c.width, c.height);
  const cx = c.width / 2, cy = c.height * 0.47;
  const R = Math.min(c.width, c.height);
  if (st.phase === 'front' || st.phase === 'hairline') {
    g.lineWidth = 3 * dpr;
    g.strokeStyle = st.face ? 'rgba(255,255,255,0.9)' : 'rgba(255,255,255,0.45)';
    g.setLineDash([10 * dpr, 8 * dpr]);
    g.beginPath();
    g.ellipse(cx, cy, R * 0.27, R * 0.36, 0, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    if (st.phase === 'hairline') {
      // Stirnbereich markieren
      g.strokeStyle = st.progress > 0 ? 'rgba(80,220,140,0.9)' : 'rgba(255,200,80,0.9)';
      g.lineWidth = 4 * dpr;
      g.beginPath();
      g.ellipse(cx, cy, R * 0.27, R * 0.36, 0, Math.PI * 1.18, Math.PI * 1.82);
      g.stroke();
    }
  }
  // Ring mit 36 Segmenten (dunkler Untergrund, damit er auf jedem Hintergrund sichtbar ist)
  const rr = R * 0.43;
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = 14 * dpr;
  g.beginPath();
  g.arc(cx, cy, rr, 0, Math.PI * 2);
  g.stroke();
  for (let i = 0; i < 36; i++) {
    const on = st.bins[i];
    // gespiegelt: Drehung nach rechts im Bild = im Uhrzeigersinn
    const a0 = -Math.PI / 2 - ((i + 0.5) * Math.PI * 2) / 36 + 0.02, a1 = a0 + (Math.PI * 2) / 36 - 0.04;
    g.strokeStyle = on ? 'rgba(80,220,140,0.95)' : 'rgba(255,255,255,0.35)';
    g.lineWidth = (on ? 9 : 6) * dpr;
    g.beginPath();
    g.arc(cx, cy, rr, a0, a1);
    g.stroke();
  }
  if (st.phase === 'turn' && s.mode !== 'schnell') {
    // aktuelle Richtung
    const a = -Math.PI / 2 - (st.yaw * Math.PI) / 180;
    g.fillStyle = '#fff';
    g.beginPath();
    g.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 8 * dpr, 0, Math.PI * 2);
    g.fill();
    g.font = `${Math.round(30 * dpr)}px Inter, system-ui, sans-serif`;
    g.textAlign = 'center';
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.fillText(`${Math.round(st.coverage * 100)} %`, cx, cy + rr + 40 * dpr);
  }
  void W;
  void H;
}

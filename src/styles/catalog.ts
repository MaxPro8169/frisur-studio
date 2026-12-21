import type { HairParams } from '../hair/hair';
import type { Analysis, FaceShape, HairType } from '../analysis/analysis';
import { SHAPE_NAMES } from '../analysis/analysis';

export type Category = 'kurz' | 'mittel' | 'lang' | 'fade' | 'locken' | 'klassisch';

export interface Style {
  id: string;
  name: string;
  cats: Category[];
  desc: string;
  p: Partial<HairParams>;
  /** Eignung je Gesichtsform: oval, rund, eckig, herz, länglich, diamant */
  face: [number, number, number, number, number, number];
  /** Eignung je Haarstruktur: glatt, wellig, lockig, kraus */
  hair: [number, number, number, number];
  /** 0..1: wie gut bei Geheimratsecken */
  rec: number;
  fringe?: boolean;
  height?: boolean;
  care: 'gering' | 'mittel' | 'hoch';
}

export const DEFAULTS: HairParams = {
  top: 5,
  front: 5,
  sides: 2,
  back: 2,
  fade: 'none',
  fadeBottom: 0,
  blend: 0.45,
  flow: 'natural',
  part: 'none',
  lift: 0.2,
  frontLift: 0,
  curl: 0,
  curlSize: 2.5,
  curlType: 'wave',
  messy: 0.25,
  volume: 0.4,
  density: 1,
  hold: 0.4,
  color: [62, 44, 33],
  tip: 0.15,
};

export const STYLES: Style[] = [
  { id: 'buzz', name: 'Buzz Cut', cats: ['kurz'], desc: 'Rundum eine Länge mit der Maschine. Pflegeleicht, betont Kopf- und Gesichtsform.', p: { top: 0.6, front: 0.6, sides: 0.6, back: 0.6, messy: 0, lift: 0.5 }, face: [1, 0.35, 0.95, 0.5, 0.45, 0.7], hair: [1, 1, 1, 1], rec: 1, care: 'gering' },
  { id: 'buzz-fade', name: 'Buzz Cut + Skin Fade', cats: ['kurz', 'fade'], desc: 'Buzz Cut oben, an den Seiten auf Haut auslaufend. Sehr sauber und kantig.', p: { top: 0.7, front: 0.7, sides: 0.7, back: 0.7, fade: 'mid', fadeBottom: 0, messy: 0, lift: 0.5 }, face: [1, 0.4, 1, 0.5, 0.4, 0.65], hair: [1, 1, 1, 1], rec: 1, care: 'mittel' },
  { id: 'crew', name: 'Crew Cut', cats: ['kurz', 'klassisch'], desc: 'Oben kurz und leicht nach oben, vorne etwas länger, Seiten mit Taper.', p: { top: 2.6, front: 3.2, sides: 1.2, back: 1.2, fade: 'taper', fadeBottom: 0.3, flow: 'up', lift: 0.5, frontLift: 0.2, hold: 0.6, messy: 0.2 }, face: [1, 0.7, 1, 0.6, 0.55, 0.75], hair: [1, 0.9, 0.6, 0.5], rec: 0.85, height: true, care: 'gering' },
  { id: 'ivy', name: 'Ivy League', cats: ['kurz', 'klassisch'], desc: 'Längerer Crew Cut mit Seitenscheitel. Gepflegt, zeitlos.', p: { top: 4, front: 4.8, sides: 1.3, back: 1.3, fade: 'taper', fadeBottom: 0.3, flow: 'part', part: 'left', lift: 0.35, hold: 0.65, messy: 0.1 }, face: [1, 0.75, 0.95, 0.7, 0.6, 0.7], hair: [1, 0.8, 0.4, 0.3], rec: 0.6, care: 'mittel' },
  { id: 'french-crop', name: 'French Crop + Low Fade', cats: ['kurz', 'fade'], desc: 'Kurzer, gerader Pony nach vorne, Seiten mit Low Fade. Kaschiert Geheimratsecken sehr gut.', p: { top: 4, front: 4.2, sides: 1.5, back: 1.5, fade: 'low', fadeBottom: 0, flow: 'forward', lift: 0.15, hold: 0.5, messy: 0.2 }, face: [1, 0.55, 0.9, 0.85, 0.95, 0.95], hair: [1, 0.85, 0.55, 0.4], rec: 1, fringe: true, care: 'gering' },
  { id: 'textured-crop', name: 'Textured Crop + Mid Skin Fade', cats: ['kurz', 'fade'], desc: 'Oben texturiert und ungleichmäßig, kurzer Pony, Mid Skin Fade. Aktuell sehr gefragt.', p: { top: 4.8, front: 3.6, sides: 1.5, back: 1.5, fade: 'mid', fadeBottom: 0, flow: 'forward', lift: 0.35, hold: 0.55, messy: 0.7, volume: 0.55 }, face: [1, 0.65, 0.95, 0.85, 0.9, 0.95], hair: [1, 1, 0.75, 0.5], rec: 0.95, fringe: true, care: 'mittel' },
  { id: 'caesar', name: 'Caesar Cut', cats: ['kurz'], desc: 'Kurz, gleichmäßig nach vorne gekämmt mit geradem Pony.', p: { top: 2.8, front: 2.6, sides: 1, back: 1, fade: 'taper', fadeBottom: 0.3, flow: 'forward', lift: 0.05, hold: 0.4, messy: 0.08 }, face: [0.95, 0.45, 0.9, 0.8, 0.95, 0.85], hair: [1, 0.8, 0.6, 0.7], rec: 0.95, fringe: true, care: 'gering' },
  { id: 'quiff', name: 'Quiff + Mid Fade', cats: ['mittel', 'fade'], desc: 'Vorne hochgestylt mit Volumen, Seiten mit Mid Fade. Macht das Gesicht optisch länger.', p: { top: 6, front: 8, sides: 1.5, back: 1.5, fade: 'mid', fadeBottom: 0.1, flow: 'up', lift: 0.28, frontLift: 0.85, hold: 0.8, messy: 0.22, volume: 0.6 }, face: [1, 1, 0.85, 0.7, 0.35, 0.65], hair: [1, 0.9, 0.5, 0.3], rec: 0.45, height: true, care: 'hoch' },
  { id: 'pompadour', name: 'Pompadour + High Fade', cats: ['mittel', 'fade', 'klassisch'], desc: 'Viel Volumen vorne, glatt nach hinten, hoher Fade. Auffällig und elegant.', p: { top: 9, front: 11, sides: 1, back: 1.2, fade: 'high', fadeBottom: 0, flow: 'back', lift: 0.45, frontLift: 0.95, hold: 1, messy: 0.04, volume: 0.85 }, face: [1, 0.95, 0.8, 0.6, 0.25, 0.55], hair: [1, 0.8, 0.3, 0.2], rec: 0.3, height: true, care: 'hoch' },
  { id: 'slick-back', name: 'Slick Back + Undercut', cats: ['mittel', 'klassisch'], desc: 'Oben lang und glatt nach hinten, Seiten kurz abgesetzt.', p: { top: 11, front: 12, sides: 0.6, back: 0.6, fade: 'undercut', fadeBottom: 0.6, blend: 0.55, flow: 'back', lift: 0.12, hold: 0.95, messy: 0.04, volume: 0.35 }, face: [1, 0.7, 0.95, 0.6, 0.4, 0.75], hair: [1, 0.8, 0.3, 0.1], rec: 0.2, care: 'mittel' },
  { id: 'side-part', name: 'Seitenscheitel (Gentleman)', cats: ['mittel', 'klassisch'], desc: 'Sauberer Seitenscheitel, Seiten mit Taper. Passt immer, Büro wie Abiball.', p: { top: 6, front: 7, sides: 2, back: 1.8, fade: 'taper', fadeBottom: 0.3, flow: 'part', part: 'left', lift: 0.3, hold: 0.8, messy: 0.06 }, face: [1, 0.85, 0.9, 0.85, 0.6, 0.8], hair: [1, 0.85, 0.4, 0.2], rec: 0.5, care: 'mittel' },
  { id: 'comb-over', name: 'Comb Over + High Fade', cats: ['mittel', 'fade'], desc: 'Seitenscheitel mit Volumen, Seiten mit hohem Skin Fade. Moderner Kontrast.', p: { top: 7, front: 8, sides: 1.4, back: 1.4, fade: 'high', fadeBottom: 0, flow: 'part', part: 'left', lift: 0.45, frontLift: 0.3, hold: 0.85, messy: 0.12, volume: 0.6 }, face: [1, 0.95, 0.85, 0.65, 0.4, 0.6], hair: [1, 0.85, 0.35, 0.2], rec: 0.5, height: true, care: 'mittel' },
  { id: 'curtains', name: 'Mittelscheitel / Curtains', cats: ['mittel'], desc: 'Mittelscheitel, vorne vorhangartig zur Seite fallend. Weich, 90er/Neo-Look.', p: { top: 10, front: 12, sides: 5, back: 6, fade: 'none', flow: 'curtain', part: 'center', lift: 0.25, hold: 0.3, messy: 0.3, volume: 0.5 }, face: [1, 0.45, 0.85, 0.95, 0.7, 0.9], hair: [1, 1, 0.6, 0.2], rec: 0.3, fringe: true, care: 'mittel' },
  { id: 'curtains-taper', name: 'Curtains + Taper Fade', cats: ['mittel', 'fade'], desc: 'Curtains oben, Seiten und Nacken sauber getapert. Gepflegter als klassische Curtains.', p: { top: 9, front: 11, sides: 2.5, back: 2.5, fade: 'taper', fadeBottom: 0.3, flow: 'curtain', part: 'center', lift: 0.25, hold: 0.35, messy: 0.25, volume: 0.5 }, face: [1, 0.5, 0.9, 0.95, 0.75, 0.9], hair: [1, 1, 0.55, 0.2], rec: 0.3, fringe: true, care: 'mittel' },
  { id: 'wavy-middle', name: 'Wellige Mittelscheitel-Frisur', cats: ['mittel', 'locken'], desc: 'Mittellang mit natürlicher Welle und Mittelscheitel. Lässig, volumig.', p: { top: 12, front: 13, sides: 7, back: 8, flow: 'curtain', part: 'center', curl: 0.55, curlSize: 4, curlType: 'wave', lift: 0.3, hold: 0.25, messy: 0.4, volume: 0.65 }, face: [1, 0.5, 0.9, 0.95, 0.7, 0.9], hair: [0.6, 1, 0.85, 0.3], rec: 0.3, fringe: true, care: 'mittel' },
  { id: 'flow', name: 'Flow (nach hinten)', cats: ['lang'], desc: 'Lang über die Ohren, locker nach hinten. Braucht Geduld beim Rauswachsen.', p: { top: 13, front: 14, sides: 10, back: 12, flow: 'back', lift: 0.3, hold: 0.35, curl: 0.2, curlSize: 5, messy: 0.35, volume: 0.6 }, face: [1, 0.6, 1, 0.75, 0.5, 0.85], hair: [0.9, 1, 0.75, 0.2], rec: 0.3, care: 'mittel' },
  { id: 'wolf', name: 'Wolf Cut', cats: ['mittel', 'lang'], desc: 'Stufig, oben kurz und fransig, hinten länger. Viel Textur und Bewegung.', p: { top: 8, front: 9, sides: 9, back: 15, flow: 'forward', lift: 0.45, hold: 0.3, messy: 0.8, volume: 0.8, curl: 0.3, curlSize: 4 }, face: [1, 0.55, 0.95, 0.85, 0.75, 0.9], hair: [0.8, 1, 0.9, 0.3], rec: 0.75, fringe: true, care: 'mittel' },
  { id: 'mullet', name: 'Modern Mullet + Burst Fade', cats: ['mittel', 'fade'], desc: 'Burst Fade rund ums Ohr, Nacken lang, oben texturiert.', p: { top: 6, front: 6, sides: 1.5, back: 12, fade: 'burst', fadeBottom: 0, flow: 'forward', lift: 0.35, messy: 0.6, curl: 0.25, curlSize: 3.5, hold: 0.4, volume: 0.6 }, face: [1, 0.7, 0.9, 0.7, 0.6, 0.8], hair: [0.9, 1, 0.9, 0.5], rec: 0.75, fringe: true, care: 'mittel' },
  { id: 'messy-fringe', name: 'Messy Fringe + Taper', cats: ['mittel'], desc: 'Fransiger, unordentlicher Pony nach vorne, Seiten getapert.', p: { top: 7, front: 8, sides: 2, back: 2, fade: 'taper', fadeBottom: 0.3, flow: 'forward', lift: 0.3, hold: 0.35, messy: 0.85, volume: 0.6 }, face: [1, 0.55, 0.9, 0.9, 0.9, 0.95], hair: [1, 1, 0.6, 0.2], rec: 0.95, fringe: true, care: 'gering' },
  { id: 'broccoli', name: 'Broccoli / Perm + Drop Fade', cats: ['kurz', 'locken', 'fade'], desc: 'Dichte Locken oben (Dauerwelle oder natürlich), Drop Fade an den Seiten.', p: { top: 6, front: 6, sides: 1.5, back: 1.5, fade: 'drop', fadeBottom: 0, curl: 0.9, curlSize: 1.4, curlType: 'curl', lift: 0.6, hold: 0.3, messy: 0.3, volume: 0.9 }, face: [1, 0.65, 0.95, 0.75, 0.55, 0.85], hair: [0.5, 0.85, 1, 0.9], rec: 0.8, height: true, care: 'mittel' },
  { id: 'curly-top', name: 'Curly Top + High Fade', cats: ['kurz', 'locken', 'fade'], desc: 'Natürliche Locken oben, Seiten hoch ausrasiert.', p: { top: 6, front: 6.5, sides: 1, back: 1, fade: 'high', fadeBottom: 0, curl: 0.85, curlSize: 1.7, curlType: 'curl', lift: 0.5, hold: 0.25, messy: 0.35, volume: 0.8 }, face: [1, 0.75, 0.9, 0.7, 0.45, 0.75], hair: [0.3, 0.8, 1, 0.9], rec: 0.75, height: true, care: 'mittel' },
  { id: 'burst-curls', name: 'Lockiger Pony + Burst Fade', cats: ['kurz', 'locken', 'fade'], desc: 'Locken fallen nach vorne in die Stirn, Burst Fade ums Ohr.', p: { top: 6, front: 7, sides: 1.5, back: 2.5, fade: 'burst', fadeBottom: 0, flow: 'forward', curl: 0.8, curlSize: 1.6, curlType: 'curl', lift: 0.45, messy: 0.4, volume: 0.75 }, face: [1, 0.6, 0.9, 0.85, 0.85, 0.9], hair: [0.3, 0.85, 1, 0.8], rec: 0.95, fringe: true, care: 'mittel' },
  { id: 'afro-taper', name: 'Afro + Taper', cats: ['mittel', 'locken'], desc: 'Volle, runde Form aus Coils, Konturen mit Taper.', p: { top: 7, front: 6, sides: 4, back: 4, fade: 'taper', fadeBottom: 0.3, curl: 1, curlSize: 0.8, curlType: 'coil', lift: 0.8, hold: 0.6, messy: 0.2, volume: 1 }, face: [1, 0.6, 0.9, 0.8, 0.7, 0.85], hair: [0.1, 0.3, 0.8, 1], rec: 0.7, care: 'mittel' },
  { id: 'undercut', name: 'Undercut (zur Seite)', cats: ['mittel'], desc: 'Seiten sehr kurz abgesetzt, Deckhaar lang zur Seite gekämmt.', p: { top: 9, front: 10, sides: 0.3, back: 0.3, fade: 'undercut', fadeBottom: 0.3, blend: 0.55, flow: 'part', part: 'left', lift: 0.3, hold: 0.7, messy: 0.15, volume: 0.45 }, face: [1, 0.85, 0.9, 0.6, 0.45, 0.7], hair: [1, 0.85, 0.4, 0.1], rec: 0.4, care: 'mittel' },
  { id: 'faux-hawk', name: 'Faux Hawk', cats: ['kurz', 'fade'], desc: 'Mitte nach oben gestylt, Seiten mit Mid Fade.', p: { top: 6, front: 6, sides: 0.8, back: 0.8, fade: 'mid', fadeBottom: 0, flow: 'spiky', lift: 0.8, hold: 0.9, messy: 0.4, volume: 0.6 }, face: [1, 1, 0.8, 0.6, 0.3, 0.55], hair: [1, 0.8, 0.5, 0.4], rec: 0.55, height: true, care: 'hoch' },
  { id: 'spiky', name: 'Spiky Hair', cats: ['kurz'], desc: 'Kurze, fransige Spitzen in alle Richtungen nach oben.', p: { top: 5, front: 5, sides: 1.5, back: 1.5, fade: 'low', fadeBottom: 0.1, flow: 'spiky', lift: 0.85, hold: 0.95, messy: 0.7, volume: 0.5 }, face: [1, 0.9, 0.8, 0.55, 0.3, 0.55], hair: [1, 0.7, 0.3, 0.2], rec: 0.6, height: true, care: 'hoch' },
  { id: 'long', name: 'Lang (schulterlang)', cats: ['lang'], desc: 'Schulterlange Haare mit Mittelscheitel.', p: { top: 22, front: 20, sides: 22, back: 26, flow: 'curtain', part: 'center', lift: 0.12, hold: 0.08, curl: 0.05, curlSize: 6, messy: 0.25, volume: 0.5 }, face: [1, 0.55, 0.95, 0.85, 0.45, 0.9], hair: [1, 1, 0.8, 0.5], rec: 0.35, care: 'hoch' },
  { id: 'sbs', name: 'Short Back & Sides', cats: ['kurz', 'klassisch'], desc: 'Britischer Klassiker: Seiten kurz, oben etwas länger mit Scheitel.', p: { top: 4, front: 4.5, sides: 1.2, back: 1.2, fade: 'taper', fadeBottom: 0.5, flow: 'part', part: 'right', lift: 0.3, hold: 0.6, messy: 0.12 }, face: [1, 0.75, 0.95, 0.75, 0.65, 0.8], hair: [1, 0.85, 0.5, 0.4], rec: 0.65, care: 'gering' },
  { id: 'harvard', name: 'Harvard Clip', cats: ['kurz', 'klassisch', 'fade'], desc: 'Längerer Ivy League mit Low Fade und lockerem Seitenscheitel.', p: { top: 5, front: 6, sides: 1.5, back: 1.5, fade: 'low', fadeBottom: 0.3, flow: 'part', part: 'left', lift: 0.35, hold: 0.6, messy: 0.2 }, face: [1, 0.8, 0.95, 0.75, 0.6, 0.8], hair: [1, 0.9, 0.45, 0.3], rec: 0.6, care: 'mittel' },
  { id: 'two-block', name: 'Two Block (K-Style)', cats: ['mittel'], desc: 'Koreanischer Schnitt: Seiten kurz abgesetzt, Deckhaar fällt als Pony darüber.', p: { top: 9, front: 9, sides: 0.6, back: 0.6, fade: 'undercut', fadeBottom: 0.6, blend: 0.5, flow: 'forward', lift: 0.3, hold: 0.3, messy: 0.35, volume: 0.65 }, face: [1, 0.6, 0.85, 0.9, 0.85, 0.9], hair: [1, 0.85, 0.5, 0.2], rec: 0.9, fringe: true, care: 'mittel' },
  { id: 'wavy-taper', name: 'Wellen oben + Taper', cats: ['kurz', 'locken'], desc: 'Natürliche Welle oben locker nach vorne, Seiten getapert.', p: { top: 7, front: 7, sides: 1.5, back: 1.5, fade: 'taper', fadeBottom: 0.3, flow: 'forward', curl: 0.5, curlSize: 3, curlType: 'wave', lift: 0.4, hold: 0.35, messy: 0.5, volume: 0.6 }, face: [1, 0.65, 0.95, 0.85, 0.8, 0.9], hair: [0.6, 1, 0.85, 0.3], rec: 0.85, fringe: true, care: 'gering' },
  { id: 'shag', name: 'Shag', cats: ['lang', 'mittel'], desc: 'Stufig, fransig, mit Mittelscheitel und viel Bewegung.', p: { top: 9, front: 10, sides: 9, back: 12, flow: 'curtain', part: 'center', messy: 0.7, curl: 0.35, curlSize: 3.5, lift: 0.4, hold: 0.25, volume: 0.7 }, face: [1, 0.55, 0.95, 0.9, 0.7, 0.9], hair: [0.8, 1, 0.85, 0.3], rec: 0.45, fringe: true, care: 'mittel' },
  { id: 'edgy-crop', name: 'Kurzer Crop + Burst Fade', cats: ['kurz', 'fade'], desc: 'Sehr kurzer texturierter Crop, Burst Fade rund ums Ohr.', p: { top: 3.5, front: 3, sides: 1.2, back: 1.5, fade: 'burst', fadeBottom: 0, flow: 'forward', lift: 0.3, messy: 0.6, hold: 0.5 }, face: [1, 0.6, 0.95, 0.8, 0.85, 0.9], hair: [1, 1, 0.8, 0.6], rec: 0.95, fringe: true, care: 'gering' },
  { id: 'natural', name: 'Natürlich mittellang', cats: ['mittel'], desc: 'Ohne Fade, überall gleichmäßig etwas länger, natürlicher Fall.', p: { top: 7, front: 7, sides: 4, back: 4.5, fade: 'none', flow: 'natural', lift: 0.25, hold: 0.25, messy: 0.35, volume: 0.5 }, face: [1, 0.55, 0.9, 0.85, 0.7, 0.85], hair: [1, 1, 0.8, 0.4], rec: 0.6, care: 'gering' },
];

export const CATEGORY_NAMES: Record<Category, string> = {
  kurz: 'Kurz',
  mittel: 'Mittel',
  lang: 'Lang',
  fade: 'Fades',
  locken: 'Locken & Wellen',
  klassisch: 'Klassisch',
};

export const FADE_NAMES: Record<HairParams['fade'], string> = {
  none: 'Kein Fade',
  taper: 'Taper (nur Konturen)',
  low: 'Low Fade',
  mid: 'Mid Fade',
  high: 'High Fade',
  burst: 'Burst Fade',
  drop: 'Drop Fade',
  undercut: 'Undercut (abgesetzt)',
};

export const FLOW_NAMES: Record<HairParams['flow'], string> = {
  natural: 'Natürlich',
  forward: 'Nach vorne',
  back: 'Nach hinten',
  up: 'Hoch (Tolle)',
  part: 'Zur Seite (Scheitel)',
  sweep: 'Seitlich gefegt',
  spiky: 'Spiky / hoch',
  down: 'Fallend (lang)',
  curtain: 'Curtains (Mittelscheitel)',
};

const SHAPE_ORDER: FaceShape[] = ['oval', 'rund', 'eckig', 'herz', 'laenglich', 'diamant'];
const HAIR_ORDER: HairType[] = ['glatt', 'wellig', 'lockig', 'kraus'];

export interface Rec {
  style: Style;
  score: number;
  reasons: string[];
  warn: string[];
}

export function recommend(a: Analysis, myType: HairType): Rec[] {
  const out: Rec[] = STYLES.map((s) => {
    const reasons: string[] = [];
    const warn: string[] = [];
    let face = 0;
    for (const k of SHAPE_ORDER) face += a.shape.scores[k] * s.face[SHAPE_ORDER.indexOf(k)];
    const top = a.shape.top;
    const ft = s.face[SHAPE_ORDER.indexOf(top)];
    if (ft >= 0.9) reasons.push(`passt sehr gut zu ${SHAPE_NAMES[top].toLowerCase()}er Gesichtsform`);
    else if (ft < 0.55) warn.push(`bei ${SHAPE_NAMES[top].toLowerCase()}er Gesichtsform eher ungünstig`);
    if (top === 'rund' && s.height) reasons.push('Höhe oben streckt das Gesicht');
    if (top === 'laenglich' && s.fringe) reasons.push('Pony verkürzt das Gesicht optisch');
    if (top === 'laenglich' && s.height) warn.push('zusätzliche Höhe macht das Gesicht noch länger');
    if (top === 'herz' && s.fringe) reasons.push('Pony gleicht die breitere Stirn aus');
    const ht = s.hair[HAIR_ORDER.indexOf(myType)];
    if (ht >= 0.95) reasons.push(`funktioniert mit deinen ${myType === 'glatt' ? 'glatten' : myType === 'wellig' ? 'welligen' : myType === 'lockig' ? 'lockigen' : 'krausen'} Haaren`);
    else if (ht < 0.5) warn.push('braucht eine andere Haarstruktur (z. B. Dauerwelle/Glätten)');
    let rec = 1;
    if (a.norwood >= 2) {
      rec = s.rec;
      if (s.rec >= 0.85) reasons.push('kaschiert Geheimratsecken');
      else if (s.rec < 0.45) warn.push('legt Geheimratsecken frei');
    }
    let fh = 0.75;
    const fhcm = a.measures.foreheadHeight;
    if (fhcm > 6.4) {
      fh = s.fringe ? 1 : s.height ? 0.5 : 0.7;
      if (s.fringe) reasons.push('Pony verkürzt die hohe Stirn');
    } else if (fhcm < 5) fh = s.fringe ? 0.55 : 0.9;
    const score = 0.45 * face + 0.25 * ht + 0.2 * rec + 0.1 * fh;
    return { style: s, score, reasons, warn };
  });
  return out.sort((x, y) => y.score - x.score);
}

/* ------------------------------------------------------------------ Friseur-Karte */

const GUARDS: [number, string][] = [
  [0, 'Rasierer / Foil (0 mm)'],
  [0.05, '0,5 mm (ohne Aufsatz, Klinge zu)'],
  [0.1, '1 mm (ohne Aufsatz)'],
  [0.15, 'Aufsatz 0,5 (1,5 mm)'],
  [0.3, 'Aufsatz 1 (3 mm)'],
  [0.45, 'Aufsatz 1,5 (4,5 mm)'],
  [0.6, 'Aufsatz 2 (6 mm)'],
  [0.9, 'Aufsatz 3 (9 mm)'],
  [1.2, 'Aufsatz 4 (12 mm)'],
  [1.6, 'Aufsatz 5 (16 mm)'],
  [1.9, 'Aufsatz 6 (19 mm)'],
  [2.2, 'Aufsatz 7 (22 mm)'],
  [2.5, 'Aufsatz 8 (25 mm)'],
];

export function guardFor(cm: number) {
  if (cm > 2.7) return `Schere, ca. ${fmtLen(cm)}`;
  let best = GUARDS[0];
  for (const g of GUARDS) if (Math.abs(g[0] - cm) < Math.abs(best[0] - cm)) best = g;
  return best[1];
}

export function fmtLen(cm: number) {
  return cm < 3 ? `${Math.round(cm * 10)} mm` : `${cm.toFixed(cm < 10 ? 1 : 0).replace('.', ',')} cm`;
}

export function barberCard(name: string, p: HairParams): string {
  const lines: string[] = [];
  lines.push(`Wunschfrisur: ${name}`);
  lines.push('');
  if (p.fade === 'undercut') lines.push(`Seiten und Hinterkopf: Undercut, durchgehend ${guardFor(p.fadeBottom)}, harte Kante zum Deckhaar.`);
  else if (p.fade === 'none') lines.push(`Seiten: ${guardFor(p.sides)}. Hinterkopf: ${guardFor(p.back)}. Kein Fade.`);
  else {
    const where: Record<string, string> = {
      taper: 'nur an Koteletten und Nacken auslaufend',
      low: 'Übergang beginnt knapp über dem Ohr',
      mid: 'Übergang bis etwa Schläfenhöhe',
      high: 'Übergang bis kurz unter die Kopfkante',
      burst: 'halbkreisförmig rund ums Ohr, Nacken bleibt länger',
      drop: 'hinter dem Ohr nach unten Richtung Nacken abfallend',
    };
    lines.push(`Seiten: ${FADE_NAMES[p.fade]} – ${where[p.fade]}.`);
    lines.push(`  unten: ${guardFor(p.fadeBottom)}  →  oben: ${guardFor(p.sides)}`);
    lines.push(`Hinterkopf: ${guardFor(p.back)}${p.fade === 'burst' && p.back > 3 ? ' (Nacken lang lassen)' : ''}.`);
  }
  lines.push(`Deckhaar oben: ${fmtLen(p.top)}${p.top > 2.7 ? ', mit Schere' : ''}${p.messy > 0.5 ? ', stark texturiert (Point Cut / Effilieren)' : p.messy > 0.25 ? ', leicht texturiert' : ''}.`);
  lines.push(`Vorne/Pony: ${fmtLen(p.front)}.`);
  if (p.fade !== 'none' && p.fade !== 'undercut') lines.push(`Übergang Seite → Deckhaar: ${p.blend < 0.35 ? 'tief' : p.blend > 0.6 ? 'hoch' : 'mittel'}, weich verblendet.`);
  if (p.part !== 'none') lines.push(`Scheitel: ${p.part === 'center' ? 'Mitte' : p.part === 'left' ? 'links (von dir aus gesehen)' : 'rechts (von dir aus gesehen)'}.`);
  lines.push(`Styling-Richtung: ${FLOW_NAMES[p.flow]}.`);
  const prod: string[] = [];
  if (p.curl > 0.45) prod.push('Curl-Creme oder Leave-in, an der Luft trocknen oder Diffusor');
  else if (p.hold > 0.8) prod.push(p.messy < 0.2 ? 'Pomade (wasserbasiert) für Glanz und Halt' : 'Starke Paste oder Wax');
  else if (p.messy > 0.5) prod.push('Matte Clay/Paste, vorher Salzspray + Föhn');
  else prod.push('Leichte Creme oder Paste');
  if (p.volume > 0.6 || p.frontLift > 0.5) prod.push('Föhn mit Rundbürste für Volumen');
  lines.push(`Produkte: ${prod.join('; ')}.`);
  return lines.join('\n');
}

import type { HairParams } from './params';

export type Shape = 'oval' | 'rund' | 'eckig' | 'länglich' | 'herz' | 'diamant';
export interface Style {
  id: string;
  name: string;
  group: 'kurz' | 'mittel' | 'lang';
  text: string;
  /** Ansage für den Friseur */
  ask: string;
  p: HairParams;
  /** eigene Struktur nötig (Dauerwelle o. Ä.) statt der natürlichen */
  own?: boolean;
  /** Eignung je Gesichtsform −2..2 (fehlend = 0) */
  fit: Partial<Record<Shape, number>>;
  /** verdeckt die Stirn / betont sie */
  brow: -1 | 0 | 1;
  /** Struktur-Bereich, in dem der Schnitt gut fällt */
  curl: [number, number];
  /** Aufwand 1..3 */
  care: 1 | 2 | 3;
}
const base: HairParams = { front: 6, top: 5, crown: 4, side: 1.2, back: 1.2, fade: 'none', skin: 0, cut: 0, part: 'none', flow: 0.6, sweep: 0, lift: 0.35, quiff: 0, vol: 1.6, volSide: 0.4, curl: 0, lock: 0.7, clump: 0.5, messy: 0.3, hold: 0.4, sideFlow: -0.2 };
const s = (id: string, name: string, group: Style['group'], text: string, ask: string, p: Partial<HairParams>, fit: Style['fit'], brow: Style['brow'], curl: Style['curl'], care: Style['care'], own = false): Style => ({ id, name, group, text, ask, p: { ...base, ...p }, fit, brow, curl, care, own });

export const STYLES: Style[] = [
  s('buzz', 'Buzz Cut', 'kurz', 'Rundum maschinenkurz, kein Styling nötig.', 'Maschine 6 mm oben, Seiten 3 mm, Konturen sauber.', { front: 0.7, top: 0.7, crown: 0.7, side: 0.35, back: 0.35, vol: 0.2, messy: 0.1 }, { oval: 2, eckig: 2, rund: -2, länglich: -1, diamant: -1 }, 1, [0, 1], 1),
  s('buzz-fade', 'Buzz Cut mit Mid Fade', 'kurz', 'Kurzer Oberkopf, Seiten laufen auf Haut aus.', 'Oben 9 mm, Mid Fade auf Null, Kontur vorn gerade.', { front: 0.95, top: 0.95, crown: 0.9, side: 0.5, back: 0.5, fade: 'mid', skin: 1, vol: 0.3, messy: 0.1 }, { oval: 2, eckig: 2, herz: 1, rund: -1, länglich: -1 }, 1, [0, 1], 1),
  s('crew', 'Crew Cut', 'kurz', 'Klassisch kurz, vorn etwas länger und hochgestellt.', 'Oben 2,5 cm, vorn 3 cm, Seiten 9 mm mit Low Fade.', { front: 3, top: 2.4, crown: 1.8, side: 0.9, back: 0.9, fade: 'low', skin: 0.5, lift: 0.7, quiff: 0.35, vol: 0.9, hold: 0.7 }, { oval: 2, eckig: 1, rund: 1, länglich: -1 }, 1, [0, 0.5], 1),
  s('crop', 'French Crop', 'kurz', 'Kurzer gerader Pony, texturierter Oberkopf, hoher Übergang.', 'Oben 4 cm mit Textur, Pony stumpf, Mid Fade auf Haut.', { front: 4.2, top: 3.6, crown: 3, side: 0.8, back: 0.8, fade: 'mid', skin: 0.85, flow: 1, lift: 0.4, vol: 1.3, messy: 0.65, clump: 0.8 }, { länglich: 2, oval: 2, herz: 1, eckig: 1, rund: -1 }, -1, [0, 0.6], 2),
  s('caesar', 'Caesar', 'kurz', 'Gleichmäßig kurz, nach vorn gekämmt.', 'Rundum 2,5 cm, Pony gerade, Seiten 1,2 cm.', { front: 2.8, top: 2.6, crown: 2.4, side: 1.2, back: 1.2, fade: 'taper', flow: 1, lift: 0.22, vol: 0.7, messy: 0.3 }, { länglich: 2, oval: 1, herz: 1, rund: -1 }, -1, [0, 0.4], 1),
  s('spiky', 'Stachelig hoch', 'kurz', 'Oben kurz und in Strähnen aufgestellt.', 'Oben 4 cm stark ausgedünnt, Low Fade, mit Wachs hochstellen.', { front: 4.4, top: 4, crown: 3, side: 0.9, back: 0.9, fade: 'low', skin: 0.5, lift: 0.95, quiff: 0.7, flow: 0.2, vol: 2, messy: 0.75, clump: 0.95, lock: 1, hold: 0.95 }, { rund: 2, oval: 1, eckig: 1, länglich: -2 }, 1, [0, 0.3], 2),
  s('ivy', 'Ivy League', 'kurz', 'Gepflegter Kurzhaarschnitt mit seitlichem Scheitel.', 'Oben 4–5 cm, Scheitel links, Taper an Nacken und Koteletten.', { front: 5, top: 4.2, crown: 3, side: 1.4, back: 1.2, fade: 'taper', part: 'left', flow: 0.1, sweep: -0.5, lift: 0.4, vol: 1, hold: 0.75, messy: 0.12 }, { oval: 2, rund: 1, eckig: 1, diamant: 1 }, 1, [0, 0.35], 2),
  s('side-part', 'Seitenscheitel klassisch', 'kurz', 'Klare Linie, seitlich gekämmt, elegant.', 'Scheitel links, oben 7 cm, Seiten 1,5 cm mit Low Fade.', { front: 7.5, top: 7, crown: 5, side: 1.4, back: 1.3, fade: 'low', skin: 0.3, part: 'left', flow: -0.35, sweep: -0.6, lift: 0.45, quiff: 0.2, vol: 1.4, hold: 0.85, messy: 0.08, clump: 0.4 }, { oval: 2, rund: 2, herz: 1, diamant: 1, länglich: -1 }, 1, [0, 0.35], 3),
  s('quiff', 'Quiff', 'kurz', 'Vorn volle Tolle, nach hinten kürzer werdend.', 'Vorn 8 cm, hinten 4 cm, Mid Fade, hochföhnen.', { front: 8, top: 6.5, crown: 4, side: 1, back: 1, fade: 'mid', skin: 0.6, flow: -0.75, lift: 0.6, quiff: 0.9, vol: 2.4, hold: 0.8, messy: 0.35, clump: 0.6 }, { rund: 2, oval: 2, eckig: 1, länglich: -2, herz: -1 }, 1, [0, 0.45], 3),
  s('pomp', 'Pompadour', 'kurz', 'Glatte, hohe Welle über der Stirn.', 'Vorn 11 cm, oben 9 cm, High Fade, mit Pomade.', { front: 11, top: 9, crown: 6.5, side: 0.9, back: 0.9, fade: 'high', skin: 0.7, flow: -0.95, lift: 0.7, quiff: 0.85, vol: 3, hold: 0.95, messy: 0.06, clump: 0.4 }, { rund: 2, oval: 1, eckig: 1, länglich: -2, herz: -1 }, 1, [0, 0.3], 3),
  s('slick', 'Slick Back', 'mittel', 'Glatt nach hinten gelegt mit Glanz.', 'Oben 10 cm, Low Fade, alles nach hinten.', { front: 10, top: 10, crown: 8, side: 2, back: 1.8, fade: 'low', skin: 0.4, flow: -1, lift: 0.35, quiff: 0.3, vol: 1.3, hold: 0.9, messy: 0.08, clump: 0.45 }, { oval: 2, eckig: 1, rund: 1, länglich: -1, herz: -1 }, 1, [0, 0.3], 3),
  s('undercut', 'Undercut', 'mittel', 'Seiten rasiert, Oberkopf lang und abgesetzt.', 'Seiten 3 mm bis zur Kante, oben 12 cm, nicht verblenden.', { front: 12, top: 11, crown: 9, side: 0.35, back: 0.35, cut: 1, flow: -0.7, sweep: -0.6, lift: 0.5, quiff: 0.45, vol: 1.9, hold: 0.6, messy: 0.25 }, { oval: 2, eckig: 1, rund: 1, länglich: -2 }, 1, [0, 0.5], 2),
  s('textured-fringe', 'Textured Fringe Taper', 'kurz', 'Lockerer, fransiger Pony, Taper an den Kanten.', 'Oben 7 cm mit viel Textur, Pony fransig, Taper Fade.', { front: 7.5, top: 6.5, crown: 5, side: 1.7, back: 1.6, fade: 'taper', skin: 0.8, flow: 1, lift: 0.5, vol: 2, messy: 0.8, clump: 0.8, lock: 0.8, hold: 0.35 }, { länglich: 2, oval: 2, herz: 2, eckig: 1, rund: -1 }, -1, [0, 0.55], 2),
  s('broccoli', 'Lockenkopf mit Taper', 'kurz', 'Volle Locken oben, saubere Kanten – oft als Dauerwelle.', 'Oben 8 cm Dauerwelle, Low Taper Fade auf Haut.', { front: 8, top: 8, crown: 7, side: 1.6, back: 1.4, fade: 'low', skin: 0.9, flow: 0.8, lift: 0.75, curl: 0.72, vol: 2.4, messy: 0.5, clump: 0.85 }, { länglich: 1, oval: 2, eckig: 2, herz: 1, rund: -1 }, -1, [0.4, 1], 2, true),
  s('curly-fade', 'Locken mit High Fade', 'kurz', 'Kurze Locken oben, hoher Fade.', 'Oben 5 cm Naturlocken, High Fade auf Haut.', { front: 5.5, top: 5.5, crown: 5, side: 0.7, back: 0.7, fade: 'high', skin: 1, flow: 0.4, lift: 0.85, curl: 0.78, vol: 2, messy: 0.45, clump: 0.8 }, { rund: 1, oval: 2, eckig: 1, länglich: -1 }, 1, [0.5, 1], 2, true),
  s('afro', 'Afro', 'mittel', 'Runde, dichte Naturkrause.', 'Rund geschnitten, 7 cm, Konturen sauber.', { front: 9, top: 10, crown: 9, side: 7, back: 7, flow: 0.1, lift: 1, curl: 1, vol: 4.6, volSide: 3.2, messy: 0.4, clump: 0.25, lock: 0.5, hold: 0.5 }, { oval: 2, länglich: 1, herz: 1, diamant: 1, rund: -1 }, 0, [0.75, 1], 2, true),
  s('curtains-taper', 'Mittelscheitel mit Taper', 'mittel', 'Mittelscheitel, fällt locker über die Schläfen.', 'Oben 13 cm, Mittelscheitel, Taper an Nacken und Koteletten.', { front: 13, top: 12, crown: 9, side: 3, back: 2.4, fade: 'taper', skin: 0.7, part: 'center', flow: 0.35, lift: 0.4, vol: 1.7, curl: 0.12, hold: 0.25, clump: 0.55, lock: 0.9 }, { oval: 2, herz: 2, diamant: 2, eckig: 1, rund: 0, länglich: -1 }, 0, [0, 0.45], 2),
  s('wavy-middle', 'Welliger Mittelscheitel', 'mittel', 'Mittelscheitel mit weichen Wellen und Fülle.', 'Oben 14 cm, Stufen, Mittelscheitel, Seiten über dem Ohr.', { front: 14, top: 13, crown: 11, side: 6, back: 5, part: 'center', flow: 0.35, lift: 0.5, vol: 2, volSide: 0.7, curl: 0.36, hold: 0.3, clump: 0.65, lock: 0.9, messy: 0.4 }, { oval: 2, eckig: 2, diamant: 2, herz: 1, rund: 0, länglich: 0 }, 0, [0.15, 0.7], 2, true),
  s('eboy', 'Vorhang lang', 'mittel', 'Langer Mittelscheitel bis zu den Wangen.', 'Vorn 17 cm, oben 15 cm, Undercut an den Seiten verdeckt.', { front: 17, top: 15, crown: 12, side: 4, back: 4, part: 'center', flow: 0.45, lift: 0.35, vol: 1.7, curl: 0.08, hold: 0.2, clump: 0.6, lock: 0.9 }, { herz: 2, oval: 2, diamant: 1, eckig: 1, rund: 1, länglich: -1 }, 0, [0, 0.4], 2),
  s('side-swept', 'Seitlich gelegter Pony', 'mittel', 'Lange Stirnpartie fällt locker zur Seite.', 'Vorn 11 cm, zur Seite fallend, Taper.', { front: 11, top: 10, crown: 7, side: 2.4, back: 2, fade: 'taper', flow: 0.75, sweep: 0.9, lift: 0.4, vol: 1.8, hold: 0.35, messy: 0.35 }, { rund: 1, oval: 2, eckig: 2, herz: 2, länglich: 1 }, -1, [0, 0.45], 2),
  s('two-block', 'Two Block', 'mittel', 'Koreanischer Schnitt: Deckhaar fällt über kurze Seiten.', 'Seiten 1 cm, Deckhaar 11 cm darüber, Pony weich.', { front: 10, top: 10, crown: 9, side: 1, back: 1.4, cut: 0.8, flow: 0.9, sweep: 0.25, lift: 0.4, vol: 1.9, hold: 0.2, messy: 0.3, clump: 0.45 }, { oval: 2, länglich: 2, herz: 1, eckig: 1, rund: 0 }, -1, [0, 0.35], 2),
  s('bowl', 'Topfschnitt modern', 'mittel', 'Runde Linie, kräftiger gerader Pony.', 'Rundum gleiche Linie auf Brauenhöhe, darunter Fade.', { front: 8, top: 10, crown: 11, side: 1, back: 1.2, cut: 0.9, fade: 'low', skin: 0.4, flow: 1, lift: 0.2, vol: 1.5, hold: 0.1, messy: 0.08, clump: 0.3 }, { länglich: 2, oval: 1, herz: 1, rund: -2, eckig: -1 }, -1, [0, 0.25], 2),
  s('mullet', 'Moderner Mullet', 'mittel', 'Vorn kurz, hinten lang, Seiten mit Fade.', 'Oben 7 cm Textur, Nacken 14 cm stehen lassen, Seiten Mid Fade.', { front: 6, top: 7, crown: 10, side: 1.2, back: 14, flow: 0.8, lift: 0.5, vol: 1.8, volSide: 0.6, curl: 0.22, messy: 0.65, clump: 0.75, hold: 0.3 }, { oval: 2, eckig: 1, diamant: 1, rund: 0, länglich: 0 }, 0, [0, 0.7], 2),
  s('wolf', 'Wolf Cut', 'mittel', 'Stark gestuft, viel Bewegung, fransige Enden.', 'Stufen ab Kinn, Curtain-Pony, Längen bis Schulter.', { front: 13, top: 15, crown: 17, side: 19, back: 26, part: 'center', flow: 0.5, lift: 0.6, vol: 2.4, volSide: 0.9, curl: 0.3, messy: 0.75, clump: 0.75, hold: 0.2, lock: 0.9 }, { oval: 2, länglich: 1, eckig: 2, herz: 1, diamant: 1 }, 0, [0.1, 0.7], 2),
  s('flow', 'Bro Flow', 'mittel', 'Halblang, natürlich nach hinten fallend.', 'Rundum 15 cm, Stufen, hinter die Ohren.', { front: 16, top: 15, crown: 14, side: 11, back: 12, flow: -0.7, lift: 0.5, quiff: 0.3, vol: 1.7, volSide: 0.6, curl: 0.2, hold: 0.35, messy: 0.35, sideFlow: -0.8 }, { oval: 2, eckig: 2, diamant: 1, herz: 1, rund: 1 }, 1, [0.05, 0.6], 2),
  s('bob', 'Bob', 'mittel', 'Kinnlang mit klarer Linie.', 'Kinnlanger Bob, stumpf, Seitenscheitel.', { front: 21, top: 22, crown: 23, side: 15, back: 13, part: 'left', flow: 0.2, lift: 0.3, vol: 1.2, volSide: 0.8, hold: 0.12, messy: 0.06, clump: 0.3, lock: 1 }, { oval: 2, länglich: 2, herz: 2, diamant: 1, rund: -1 }, 0, [0, 0.3], 2),
  s('bob-wavy', 'Welliger Long Bob', 'lang', 'Schulterlang mit lockeren Wellen.', 'Long Bob bis Schulter, leichte Stufen.', { front: 28, top: 29, crown: 30, side: 22, back: 21, part: 'left', flow: 0.2, lift: 0.4, vol: 1.6, volSide: 1, curl: 0.38, hold: 0.12, messy: 0.3, clump: 0.65, lock: 1.1 }, { oval: 2, eckig: 2, länglich: 2, herz: 1, rund: 0 }, 0, [0.1, 0.7], 2, true),
  s('pixie', 'Pixie', 'kurz', 'Kurz und weich, längerer seitlicher Pony.', 'Pony 8 cm zur Seite, Seiten 2,5 cm weich, Nacken anliegend.', { front: 8, top: 6, crown: 5, side: 2.6, back: 2, flow: 0.8, sweep: 0.8, lift: 0.35, vol: 1.4, hold: 0.4, messy: 0.4, sideFlow: 0.3 }, { oval: 2, herz: 2, diamant: 1, eckig: 0, rund: -1 }, -1, [0, 0.4], 2),
  s('long', 'Lang und glatt', 'lang', 'Lange glatte Haare mit Mittelscheitel.', 'Spitzen gerade, Mittelscheitel.', { front: 46, top: 47, crown: 48, side: 40, back: 38, part: 'center', flow: 0.2, lift: 0.3, vol: 1.1, volSide: 1, hold: 0.08, messy: 0.08, clump: 0.35, lock: 1.1 }, { oval: 2, rund: 1, eckig: 1, herz: 1, länglich: -2 }, 0, [0, 0.2], 2),
  s('long-wavy', 'Lang und wellig', 'lang', 'Lange Haare mit weichen Beach-Wellen.', 'Lange Stufen, Wellen mit dem Diffusor.', { front: 44, top: 46, crown: 48, side: 40, back: 38, part: 'left', flow: 0.2, lift: 0.45, vol: 1.7, volSide: 1.3, curl: 0.42, hold: 0.08, messy: 0.3, clump: 0.7, lock: 1.2 }, { oval: 2, eckig: 2, herz: 2, rund: 1, diamant: 1, länglich: 0 }, 0, [0.15, 0.8], 2, true),
  s('long-curly', 'Lange Locken', 'lang', 'Volle, definierte Locken bis über die Schulter.', 'Rund gestuft, Locken trocken geschnitten.', { front: 34, top: 36, crown: 38, side: 32, back: 32, part: 'left', flow: 0.2, lift: 0.7, vol: 2.6, volSide: 2.1, curl: 0.72, hold: 0.1, messy: 0.35, clump: 0.85, lock: 1 }, { oval: 2, länglich: 2, herz: 2, eckig: 1, diamant: 1, rund: -1 }, 0, [0.45, 1], 3, true),
];
export const styleBy = (id: string) => STYLES.find((q) => q.id === id);

export interface Color { id: string; name: string; c: string; tip?: string; tipMix?: number; streak?: number }
/** Haarfarben als Mittelton im Bild (sRGB) */
export const COLORS: Color[] = [
  { id: 'black', name: 'Schwarz', c: '#1c1817' }, { id: 'dark', name: 'Dunkelbraun', c: '#33261f' }, { id: 'brown', name: 'Mittelbraun', c: '#523b2b' },
  { id: 'light', name: 'Hellbraun', c: '#775840' }, { id: 'dblond', name: 'Dunkelblond', c: '#957753' }, { id: 'blond', name: 'Blond', c: '#b99a6b' },
  { id: 'plat', name: 'Platin', c: '#d6cbb5' }, { id: 'copper', name: 'Kupfer', c: '#8d4726' }, { id: 'red', name: 'Rotbraun', c: '#5c2a1e' },
  { id: 'grey', name: 'Grau', c: '#8d8b88' }, { id: 'streaks', name: 'Blonde Strähnen', c: '#4d3829', tip: '#b0905f', streak: 0.38 }, { id: 'ombre', name: 'Helle Spitzen', c: '#3a2a20', tip: '#b08a58', tipMix: 0.9 },
  { id: 'blue', name: 'Blau', c: '#2a3f6b' }, { id: 'pink', name: 'Rosa', c: '#b86d86' }, { id: 'green', name: 'Grün', c: '#3b5a41' },
];

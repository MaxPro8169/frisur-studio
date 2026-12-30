# Frisur Studio

Scanne deinen Kopf rundum und probiere Frisuren auf deinen **echten Fotos** aus. Läuft im Browser auf PC, iPad und iPhone.

**Öffnen:** https://maxpro8169.github.io/frisur-studio/

## Was die App kann

- **Rundum-Scan** (Drehstuhl), Schnell-Scan (nur Kopf drehen), Video- oder Foto-Upload, mit Sprachansagen und Live-Prüfung von Licht, Abstand, Mitte und Blick
- **Studio-Fotos**: Person wird freigestellt, Belichtung rundum angeglichen, neutraler Hintergrund
- Vorschaubilder aller Frisuren an einem künstlichen Kopf (`public/kopf`)
- Nach dem ersten Start auch ohne Internet nutzbar
- **Haaransatz messen:** im zweiten Schritt streichst du die Haare aus der Stirn
- **Jetzige Frisur erkennen:** Struktur, Farbe, Längenbereich, Ansatz, mit Nahaufnahme deiner echten Haare
- **57 Frisuren** auf deinem Kopf (Taper und Fades in jeder Höhe, Buzz Cuts von 1,5 bis 25 mm, Mullets, Wolf Cuts, Mod Cut), aus jedem gescannten Blickwinkel, mit Vorher/Nachher-Vergleich
- **Passt / geht / eher nicht** mit Begründung nach Gesichtsform, Stirn, Ansatz, Haarstruktur und Länge
- **Alles einstellbar:** Längen, Fade (Art, Höhe, Verlauf), Scheitel, Fülle, Locken, Haaransatz, Dichte, Farbe
- **Friseurkarte:** ein Bild mit mehreren Ansichten, Längen und der Ansage für den Friseur

Alle Bilder bleiben auf dem Gerät.

## So funktioniert es

Die App zeigt keinen nachgebauten 3D-Kopf, sondern die Fotos aus dem Scan. Aus ihnen werden Kopfform, Kamerapositionen und Licht berechnet. Die alten Haare werden aus jedem Foto entfernt, neue Haare wachsen einzeln auf dem berechneten Schädel und werden mit passender Perspektive, Licht und Schatten ins Foto gezeichnet.

| Ordner | Inhalt |
| --- | --- |
| `src/scan` | Kamera-Ablauf, Rundum-Verfolgung, Kopfform und Kameras |
| `src/photo` | Masken, Licht, Entfernen der alten Haare |
| `src/hair` | Frisuren-Katalog, Haarwuchs, Zeichnen (WebGL 2) |
| `src/analysis` | Haaransatz, Haarstruktur, Gesicht, Bewertung |
| `src/ui` | Oberfläche |

## Entwickeln

```bash
npm install
npm run dev     # Entwicklungsserver
npm test        # Tests
npm run build   # fertige Seite in dist/
```

Jeder Push auf `main` veröffentlicht die Seite über GitHub Pages.

## Quellen

- Beispielkopf und Kopfvorlage: „Infinite, 3D Head Scan“ von Lee Perry-Smith, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), www.triplegangers.com, bearbeitet
- Gesichtserkennung und Segmentierung: [MediaPipe](https://github.com/google-ai-edge/mediapipe) (Apache 2.0)
- Schrift: Sofia Sans (SIL OFL)

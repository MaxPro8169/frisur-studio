# Frisur Studio 3D

Mit dieser Web-App scannst du deinen kompletten Kopf rundum – auf dem Drehstuhl vor der Kamera oder per 360°-Video – und siehst ihn danach als 3D-Modell mit deinen echten Haaren.
Die App erkennt deine jetzige Frisur, und du kannst von dort aus zu jeder anderen wechseln.
Du kannst mehr als 30 Herrenfrisuren anprobieren und Längen, Fade, Scheitel, Struktur und Farbe bis ins Detail einstellen.
Außerdem bekommst du Empfehlungen passend zu deiner Gesichtsform, deinem Haaransatz und deiner Haarstruktur.

Die App läuft im Browser auf PC, iPad und iPhone und lässt sich als App auf den Homescreen legen.
**Alles wird auf dem Gerät berechnet. Es werden keine Fotos hochgeladen.**

## Funktionen

| Bereich | Was passiert |
|---|---|
| **Rundum-Scan** | Geführt per Sprachansage in vier Schritten: 1. gerade schauen (Maßstab über die Iris, ≈ 11,7 mm), 2. Haare aus der Stirn streichen (Haaransatz wird gemessen), 3. einmal auf dem Drehstuhl im Kreis drehen (Fortschrittsring mit 36 Segmenten), 4. Kinn senken (Oberkopf). Alternativ Schnell-Scan (nur Kopf drehen), 360°-Video hochladen oder Fotos. |
| **Drehung ohne Gesicht** | Solange das Gesicht sichtbar ist, liefert MediaPipe (478 Punkte) die Kopfdrehung. Am Hinterkopf wird sie über den Bildfluss der Haare weitergeführt und beim Wiederauftauchen des Gesichts geschlossen (Loop Closure). Die Drehachse wird über Silhouetten-Kohärenz bestimmt, die Kamera ist perspektivisch modelliert. |
| **3D-Hülle** | Haar/Haut/Hintergrund kommen aus dem MediaPipe-Segmenter (selfie_multiclass). Aus allen Silhouetten entsteht eine radiale Visual Hull (Kopf **mit** Haaren), mit Fototextur aus den besten drei Ansichten je Punkt. |
| **Deine Frisur** | Der Schädel wird unter die Hülle gelegt. Aus der Haardicke je Zone ergeben sich Längen (oben, vorne, Seiten, hinten), dazu Fade/Taper, Pony, Scheitel, Farbe und der Haaransatz rundherum. Ergebnis: „Deine Frisur (erkannt)“ als Ausgangspunkt plus die ähnlichste Katalog-Frisur. |
| **3D-Rekonstruktion** | Jede Aufnahme wird per Ähnlichkeitstransformation (Horn-Quaternionen) in einen gemeinsamen Kopfraum gelegt. Danach werden die Punkte gewichtet gemittelt, und zwar nach Sichtbarkeit (Normale · Kamerarichtung). Seitenbereiche kommen so aus den Seitenaufnahmen. Mit Rauschen getestet: Fehler 0,7 mm statt 1,4 mm bei einem Einzelbild. |
| **Kopf** | Der Schädel wird an Stirn und Schläfen angepasst. Ohren, Hals und Schultern kommen dazu. Die Textur stammt aus bis zu vier Fotos und wird nach Blickwinkel gemischt. |
| **Analyse** | Gesichtsform (oval, rund, eckig, herzförmig, länglich, diamant) mit Wahrscheinlichkeiten. Proportionen von Stirn, Wangen und Kiefer, Kieferwinkel. Haaransatz und Geheimratsecken. Haarfarbe. Haarstruktur (glatt, wellig, lockig, kraus) per Strukturtensor. |
| **Haar-Engine** | Echte Strähnen (bis 26.000) mit Schwerkraft, Halt, Kämmrichtung, Scheitel, Wellen, Locken und Coils. Kollision mit Schädel, Gesicht, Ohren, Hals und Schultern. Kurze Bereiche und Fades werden als Fell-Schalen dargestellt, mit Haut, Stoppeln und Verlauf. Haarshader nach Kajiya-Kay. |
| **Fades** | Taper, Low, Mid, High, Burst, Drop und Undercut. Länge unten von Haut bis 12 mm, Höhe des Übergangs einstellbar. |
| **Empfehlungen** | Jede Frisur bekommt eine Passung aus Gesichtsform (45 %), Haarstruktur (25 %), Geheimratsecken (20 %) und Stirnhöhe (10 %), jeweils mit Begründung. |
| **Friseur-Karte** | Beschreibung zum Vorzeigen beim Friseur, mit Aufsatzgrößen in mm (z. B. „Aufsatz 2 (6 mm)“), Längen, Übergang und Produkten. |
| **Favoriten** | Looks mit Vorschaubild speichern und vergleichen (IndexedDB, nur lokal). |
| **Vorher** | Zeigt deinen gescannten Kopf rundum mit deinen echten Haaren (texturierte 3D-Hülle), zum direkten Vergleich. |

## Starten

```bash
npm install
npm run dev        # Entwicklung: http://localhost:5173 (auch im WLAN erreichbar)
npm run build      # Produktions-Build in dist/
npm test           # Mathe-Tests (Pose, Drehrichtung, Fusion)
```

**Kamera auf iPhone/iPad:** Browser erlauben die Kamera nur über HTTPS (oder localhost).
Hoste `dist/` deshalb über HTTPS, zum Beispiel mit GitHub Pages (Workflow liegt bei) oder Netlify.
Danach in Safari öffnen, auf „Teilen“ tippen und „Zum Home-Bildschirm“ wählen.

## Tipps für einen guten Scan

- Helles, gleichmäßiges Licht, kein Fenster im Rücken
- Handy fest hinstellen, Kamera auf Kopfhöhe, ca. 60 cm Abstand, Ton an
- Drehstuhl: **langsam** drehen (etwa 15–20 s für eine Runde), Kopf dabei ruhig halten
- Beim Haaransatz-Schritt die Haare wirklich aus der Stirn streichen und kurz halten
- Brille ab, Mund zu, neutraler Blick

## Grenzen (ehrlich)

- Eine Webseite kann die Kamera nur als normales Bild nutzen. Den Face-ID-Tiefensensor darf sie nicht verwenden. Die Kopfform kommt deshalb aus Silhouetten: Konvexe Formen (Hinterkopf, Haarvolumen) werden gut erfasst, Vertiefungen nicht – das Gesicht kommt deshalb aus den Landmarken.
- Die absolute Größe wird über den Iris-Durchmesser geschätzt (ca. ±5 %). Ist die Messung unplausibel, wird ein Durchschnittskopf angenommen.
- Längen werden aus der Haardicke geschätzt. Liegendes Haar wirkt kürzer, als es ist – die Regler sind zum Nachjustieren da.
- Gesichtsform, Haaransatz und Struktur sind Schätzungen, keine Diagnose.

## Technik

TypeScript, Vite, Three.js und MediaPipe Tasks Vision (Face Landmarker, Image Segmenter). Modell und WebAssembly werden mitgeliefert, es gibt kein CDN und kein Backend.

```
src/
  scan/        Erkennung, Segmentierung, 360°-Tracking (turntable), Hülle (hull), Live-Ablauf, Fusion
  head/        Schädel-Fit, Gesichts-Tiefenkarte, Kopf-Geometrie, Mehransichts-Textur
  hair/        Wuchsbereich, Längenfeld mit Fades, Strähnen-Simulation, Shader
  analysis/    Gesichtsform, Haaransatz, Haarfarbe, Struktur, aktuelle Frisur (current)
  styles/      Frisurenkatalog, Empfehlungen, Friseur-Karte
  render/      Viewer mit Orbit-Steuerung und Studiolicht
```

Das Referenz-Gesichtsmodell (`src/data/canonical.ts`) und das Erkennungsmodell stammen aus Google MediaPipe (Apache-2.0).

# Frisur Studio 3D

Mit dieser Web-App scannst du deinen Kopf mit Kamera, Video oder Fotos und siehst ihn danach als 3D-Modell rundum.
Du kannst mehr als 30 Herrenfrisuren anprobieren und Längen, Fade, Scheitel, Struktur und Farbe bis ins Detail einstellen.
Außerdem bekommst du Empfehlungen passend zu deiner Gesichtsform, deinem Haaransatz und deiner Haarstruktur.

Die App läuft im Browser auf PC, iPad und iPhone und lässt sich als App auf den Homescreen legen.
**Alles wird auf dem Gerät berechnet. Es werden keine Fotos hochgeladen.**

## Funktionen

| Bereich | Was passiert |
|---|---|
| **Scan** | Es gibt drei Wege: Live-Kamera mit geführter Kopfdrehung, ein Video (5–10 s) oder Fotos (vorne, links, rechts, unten). Die Gesichtserkennung von Google MediaPipe liefert 478 3D-Punkte pro Bild. |
| **3D-Rekonstruktion** | Jede Aufnahme wird per Ähnlichkeitstransformation (Horn-Quaternionen) in einen gemeinsamen Kopfraum gelegt. Danach werden die Punkte gewichtet gemittelt, und zwar nach Sichtbarkeit (Normale · Kamerarichtung). Seitenbereiche kommen so aus den Seitenaufnahmen. Mit Rauschen getestet: Fehler 0,7 mm statt 1,4 mm bei einem Einzelbild. |
| **Kopf** | Der Schädel wird an Stirn und Schläfen angepasst. Ohren, Hals und Schultern kommen dazu. Die Textur stammt aus bis zu vier Fotos und wird nach Blickwinkel gemischt. |
| **Analyse** | Gesichtsform (oval, rund, eckig, herzförmig, länglich, diamant) mit Wahrscheinlichkeiten. Proportionen von Stirn, Wangen und Kiefer, Kieferwinkel. Haaransatz und Geheimratsecken. Haarfarbe. Haarstruktur (glatt, wellig, lockig, kraus) per Strukturtensor. |
| **Haar-Engine** | Echte Strähnen (bis 26.000) mit Schwerkraft, Halt, Kämmrichtung, Scheitel, Wellen, Locken und Coils. Kollision mit Schädel, Gesicht, Ohren, Hals und Schultern. Kurze Bereiche und Fades werden als Fell-Schalen dargestellt, mit Haut, Stoppeln und Verlauf. Haarshader nach Kajiya-Kay. |
| **Fades** | Taper, Low, Mid, High, Burst, Drop und Undercut. Länge unten von Haut bis 12 mm, Höhe des Übergangs einstellbar. |
| **Empfehlungen** | Jede Frisur bekommt eine Passung aus Gesichtsform (45 %), Haarstruktur (25 %), Geheimratsecken (20 %) und Stirnhöhe (10 %), jeweils mit Begründung. |
| **Friseur-Karte** | Beschreibung zum Vorzeigen beim Friseur, mit Aufsatzgrößen in mm (z. B. „Aufsatz 2 (6 mm)“), Längen, Übergang und Produkten. |
| **Favoriten** | Looks mit Vorschaubild speichern und vergleichen (IndexedDB, nur lokal). |
| **Vorher** | Zeigt den Kopf mit deinen echten Haaren aus dem Scan, zum direkten Vergleich. |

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

- Helles, gleichmäßiges Licht von vorne, kein Fenster im Rücken
- Haare aus der Stirn, sonst wird der Haaransatz nur geschätzt
- Brille ab, Mund zu, neutraler Blick
- Kopf **langsam** drehen, etwa 30° pro Seite

## Grenzen (ehrlich)

- Eine Webseite kann die Kamera nur als normales Bild nutzen. Den Face-ID-Tiefensensor darf sie nicht verwenden. Gesicht und Proportionen werden genau erfasst, die Hinterkopfform wird aus den Gesichtsmaßen geschätzt.
- Die Größe ist auf einen Durchschnittskopf skaliert. Mit einer einzelnen Kamera lässt sich die absolute Größe nicht messen. Proportionen und Formen sind deine.
- Gesichtsform, Haaransatz und Struktur sind Schätzungen, keine Diagnose.

## Technik

TypeScript, Vite, Three.js und MediaPipe Tasks Vision (Face Landmarker). Modell und WebAssembly werden mitgeliefert, es gibt kein CDN und kein Backend.

```
src/
  scan/        Erkennung, Aufnahme (Live/Video/Fotos), Ausrichtung und Fusion
  head/        Schädel-Fit, Gesichts-Tiefenkarte, Kopf-Geometrie, Mehransichts-Textur
  hair/        Wuchsbereich, Längenfeld mit Fades, Strähnen-Simulation, Shader
  analysis/    Gesichtsform, Haaransatz, Haarfarbe, Struktur
  styles/      Frisurenkatalog, Empfehlungen, Friseur-Karte
  render/      Viewer mit Orbit-Steuerung und Studiolicht
```

Das Referenz-Gesichtsmodell (`src/data/canonical.ts`) und das Erkennungsmodell stammen aus Google MediaPipe (Apache-2.0).

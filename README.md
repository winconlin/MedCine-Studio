# MedCine Studio — Universal DICOM Converter & Anonymizer (PWA)

Plattformübergreifender, vollständig lokal laufender DICOM-Konverter, Viewer und Batch-Prozessor für **Web, macOS, Windows, Linux, iOS und Android** — ohne Installation und ohne Server-Upload.

## Funktionen

- **100% Lokal & Datenschutzfreundlich (Zero-Upload)**: Alle DICOM-Dateien bleiben lokal im Arbeitsspeicher des Geräts und funktionieren nach der PWA-Installation auch vollständig offline.
- **Automatische Erkennung**: Erkennt Einzelbild-DICOMs und mehrphasige Bewegtbild-/Cine-DICOMs automatisch.
- **Export ohne DICOM-Viewer**:
  - Bewegtbilder (Cine): `MP4 (H.264)`, `WebM`, `Animiertes GIF`, `PNG-Sequenz (ZIP)`
  - Einzelbilder: `PNG`, `JPG`, `WebP`
  - Metadaten-Sidecars pro Datei (`.json` + `.csv`), Queue-Report (`conversion-report-*.json`) und gesammelter Batch-ZIP-Download
- **Anonymisierung & Redaction**:
  - Selektives Ein- und Ausblenden einzelner DICOM-Overlay-Felder
  - Deterministische PHI-Anonymisierung (Platzhaltername, `ANON-XXXXXXXX`-ID, Altersberechnung)
  - Interaktive Pixel-Schwärzung (Blackout-Masken) direkt im Bild für eingebrannte Patientendaten (z. B. Ultraschall-Kopfzeilen)
- **Batch-Verarbeitung**: Ordner-Import, Dateien ohne Endung, `DICOMDIR`-Serienauswahl, Pause/Fortsetzen/Abbrechen, Priorisierung und Neuladen fehlgeschlagener Dateien.
- **Medizinische Bildbearbeitung**: Windowing-Presets (Auto, Weichteil, Lunge, Knochen, MR Hirn, US), manuelles WL/WW, Kontrastverstärkung, Gamma, Invertieren, Drehen/Spiegeln und FPS-Überschreibung.

## Automatisches Deployment über GitHub Pages

1. Push dieses Repository auf GitHub (`main`-Branch).
2. Öffne im GitHub-Repository **Settings → Pages**.
3. Wähle unter **Build and deployment → Source** die Option **GitHub Actions**.
4. Der Workflow `.github/workflows/deploy.yml` führt automatisch Type-Check, Unit-Tests und den PWA-Build aus und veröffentlicht die App direkt unter `https://<dein-username>.github.io/<repo-name>/`.

### GitHub Release erstellen

Wenn du ein Tag im Format `v1.0.0` pushst (`git tag v1.0.0 && git push origin v1.0.0`), erstellt der Workflow zusätzlich automatisch ein GitHub Release mit dem portablen Offline-Web-Paket (`medcine-studio-web-v1.0.0.zip`).

## Lokale Entwicklung

```bash
npm install
npm run dev
```

Tests & Build:

```bash
npm run lint
npx tsx --test src/utils/dicomLogic.test.ts
npm run build
```

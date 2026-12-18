# YouTube-Konverter (lokal)

Ein kleiner YouTube-Converter, der **nur auf deinem eigenen Gerät** läuft.
Kein externer Server, keine Anmeldung, keine Daten verlassen deinen Rechner
außer der Verbindung zu YouTube selbst.

- Video als MP4 (mit ffmpeg bis 1080p und höher)
- Nur Audio als MP3 (mit ffmpeg) oder M4A (ohne ffmpeg)
- yt-dlp wird beim ersten Start **automatisch** heruntergeladen, wenn es nicht installiert ist

> Hinweis: Videos von YouTube herunterzuladen ist nur bei eigenen Inhalten oder
> in Fällen erlaubt, die YouTube zulässt. Du bist selbst für die Nutzung verantwortlich.

---

## 1. Auf dem Computer starten

**Voraussetzung:** [Node.js](https://nodejs.org) (LTS-Version) installieren. Sonst nichts.

1. Ordner `yt-converter` auf den Computer kopieren.
2. Starten:
   - **Windows:** Doppelklick auf `start.bat`
   - **macOS / Linux:** im Terminal `./start.sh` oder `node server.js`
3. Der Browser öffnet automatisch `http://127.0.0.1:3456`.
4. Link einfügen → „Video“ oder „Nur Audio“ wählen → „Konvertieren“ → „Herunterladen“.

Beenden: im schwarzen Fenster `Strg+C` drücken oder das Fenster schließen.

Beim ersten Start lädt das Programm einmalig yt-dlp (ca. 40 MB) in den Ordner
`.tools`. Das dauert ein paar Sekunden.

### ffmpeg (optional)

Ohne ffmpeg funktioniert der Converter auch, aber nur mit fertigen Formaten
(meist bis 720p) und Audio als M4A statt MP3. Für 1080p, 4K und MP3 brauchst du ffmpeg:

- **Windows:** `winget install ffmpeg` (in der Eingabeaufforderung) oder ffmpeg von ffmpeg.org herunterladen und in den PATH legen
- **macOS:** `brew install ffmpeg`
- **Linux:** `sudo apt install ffmpeg`

Danach Server neu starten. Unter „ffmpeg“ im Programm steht dann „ffmpeg bereit“.

---

## 2. Auf GitHub hochladen

Der Code liegt inzwischen unter `https://github.com/lucen1234/youtube-converter`.

Falls du ihn selbst aktualisieren willst: kein Git nötig, das geht im Browser:

1. Auf [github.com](https://github.com) einloggen (dein Konto `lucen1234`).
2. Dein Repository `youtube-converter` öffnen.
3. **Add file** → **Upload files** anklicken und die geänderten Dateien hineinziehen.
   Die Ordner `downloads` und `.tools` nicht hochladen – die entstehen erst beim Start.
4. Unten auf **Commit changes** klicken.

### Kann die Seite direkt auf GitHub laufen (GitHub Pages)?

**Nein.** GitHub Pages liefert nur feste Dateien aus. Der Converter braucht ein
Programm, das auf einem Rechner läuft (den Server), um YouTube-Videos zu laden.
Deshalb muss der Converter lokal auf deinem Gerät laufen. Das Repo auf GitHub
ist nur die Ablage/Backup für den Code.

---

## 3. Auf dem Handy

### Android (einfachster Weg, ohne Server)

Es gibt fertige Apps, die dieselbe Technik wie dieser Converter benutzen und
direkt auf dem Handy laufen. Am bekanntesten:

- **Seal** (kostenlos, Open Source, immer auf dem neuesten Stand)
- **NewPipe** (kostenlos, Open Source)

Beide bekommst du über F-Droid oder (Seal) im Play Store. Damit kannst du Videos
und Audio direkt auf dem Handy speichern – ganz ohne Computer und ohne Server.

### Android mit diesem Converter (für Fortgeschrittene)

Mit der App **Termux** (kostenlos, F-Droid oder Play Store) kann der Converter
auch direkt auf dem Handy laufen:

```sh
pkg install nodejs python
pip install yt-dlp
cd /sdcard/Download/yt-converter   # Ordner, in dem die Dateien liegen
node server.js
```

Dann im Handy-Browser `http://127.0.0.1:3456` öffnen.

### iPhone

Apple erlaubt keine Apps, die YouTube-Videos herunterladen. Der Converter läuft
auf dem iPhone nicht. Nutze ihn auf dem Computer.

---

## 4. Wenn YouTube blockiert („Bot-Schutz“)

Manchmal meldet YouTube „Sign in to confirm you’re not a bot“. Das passiert vor
allem bei neuen Verbindungen. Möglichkeiten:

1. Erst ein paar Minuten warten und noch einmal versuchen.
2. Video vorher im Browser öffnen und abspielen, dann noch einmal versuchen.
3. Cookies aus deinem Browser nutzen: Vor dem Starten in der Konsole setzen:
   - Windows: `set COOKIES_FROM_BROWSER=chrome` und dann `start.bat`
   - macOS/Linux: `COOKIES_FROM_BROWSER=chrome node server.js`
   - erlaubt sind `chrome`, `firefox`, `edge`, `brave`, `chromium`
   - oder eine exportierte `cookies.txt`: `COOKIES_FILE=/pfad/cookies.txt node server.js`

   Hinweis: Der Converter liest dann die Cookies deines Browsers. Bleibe dabei
   am eigenen Gerät.

---

## Dateien

| Datei | Zweck |
| --- | --- |
| `server.js` | Lokaler Webserver (Node.js, keine Abhängigkeiten) |
| `public/index.html`, `style.css`, `app.js` | Oberfläche im Browser |
| `start.bat` / `start.sh` | Start per Doppelklick / Terminal |
| `downloads/` | Fertige Dateien (wird nach 1 Stunde automatisch geleert) |
| `.tools/` | Automatisch geladene yt-dlp-Datei |

Einstellungen über Umgebungsvariablen: `PORT` (Standard `3456`),
`COOKIES_FROM_BROWSER`, `COOKIES_FILE`.

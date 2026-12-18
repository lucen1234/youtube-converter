#!/usr/bin/env node
'use strict';

/*
 * Lokaler YouTube-Konverter
 * - Läuft nur auf deinem Gerät (127.0.0.1), kein externer Server.
 * - Benötigt Node.js (>= 18). yt-dlp wird beim ersten Start automatisch
 *   heruntergeladen, wenn es nicht im System installiert ist.
 * - ffmpeg ist optional: ohne ffmpeg gehen nur fertige Formate (meist bis 720p)
 *   und Audio als M4A/WebM statt MP3.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const TOOLS_DIR = path.join(ROOT, '.tools');
const DOWNLOAD_DIR = path.join(ROOT, 'downloads');
const PORT = Number(process.env.PORT) || 3456;
const HOST = process.env.HOST || '127.0.0.1';

const QUALITIES = ['best', '1080', '720', '480', '360'];
const JOB_MAX_AGE_MS = 60 * 60 * 1000; // Dateien nach 1 Stunde löschen

fs.mkdirSync(TOOLS_DIR, { recursive: true });
fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

const YTDLP_BIN = path.join(TOOLS_DIR, process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');

const state = {
  ytdlp: { status: 'checking', path: null, version: null, error: null },
  ffmpeg: { available: false },
  jsRuntimeFlags: [],
  cookieFlags: [],
};

/* ------------------------------------------------------------------ */
/* Hilfsfunktionen                                                     */
/* ------------------------------------------------------------------ */

function runCapture(cmd, args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    let child;
    try {
      child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      resolve({ ok: false, code: -1, out: '', err: String(e) });
      return;
    }
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch {}
    }, timeoutMs);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: false, code: -1, out, err: err + '\n' + String(e) });
    });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, code, out, err });
    });
  });
}

async function probe(cmd, extraArgs = []) {
  const r = await runCapture(cmd, [...extraArgs, '--version'], 10000);
  return r.ok ? r.out.trim().split(/\r?\n/)[0] : null;
}

function ytdlpAssetName() {
  if (process.platform === 'win32') return 'yt-dlp.exe';
  if (process.platform === 'darwin') return 'yt-dlp_macos';
  if (process.platform === 'linux') {
    if (process.arch === 'arm64') return 'yt-dlp_linux_aarch64';
    if (process.arch === 'arm') return 'yt-dlp_linux_armv7l';
    return 'yt-dlp_linux';
  }
  throw new Error('Nicht unterstütztes Betriebssystem: ' + process.platform);
}

async function downloadFile(url, dest, onProgress) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
  const total = Number(res.headers.get('content-length')) || 0;
  let got = 0;
  let last = 0;
  const file = fs.createWriteStream(dest);
  const reader = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (!file.write(value)) {
        await new Promise((resolve) => file.once('drain', resolve));
      }
      const now = Date.now();
      if (onProgress && now - last > 500) {
        last = now;
        onProgress(got, total);
      }
    }
  } finally {
    await new Promise((resolve, reject) => file.end((e) => (e ? reject(e) : resolve())));
  }
  if (total && got !== total) throw new Error('Download war unvollständig');
}

/* ------------------------------------------------------------------ */
/* Werkzeuge einrichten (yt-dlp, ffmpeg)                               */
/* ------------------------------------------------------------------ */

async function setupTools() {
  // ffmpeg (optional)
  state.ffmpeg.available = !!(await probe('ffmpeg'));

  // yt-dlp: 1. im System, 2. im Projektordner, 3. herunterladen
  const pathVer = await probe('yt-dlp');
  const localVer = pathVer ? null : await probe(YTDLP_BIN);

  if (pathVer) {
    state.ytdlp = { status: 'ready', path: 'yt-dlp', version: pathVer, error: null };
  } else if (localVer) {
    state.ytdlp = { status: 'ready', path: YTDLP_BIN, version: localVer, error: null };
  } else {
    state.ytdlp.status = 'downloading';
    console.log('yt-dlp wird heruntergeladen (nur einmalig) …');
    try {
      const asset = ytdlpAssetName();
      const url = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/' + asset;
      if (fs.existsSync(YTDLP_BIN)) fs.rmSync(YTDLP_BIN, { force: true });
      await downloadFile(url, YTDLP_BIN, (got, total) => {
        const mb = (got / 1048576).toFixed(1);
        process.stdout.write('\ryt-dlp: ' + mb + ' MB' + (total ? ' / ' + (total / 1048576).toFixed(1) + ' MB' : '') + '   ');
      });
      process.stdout.write('\n');
      if (process.platform !== 'win32') fs.chmodSync(YTDLP_BIN, 0o755);
      const v = await probe(YTDLP_BIN);
      if (!v) throw new Error('yt-dlp lässt sich nicht starten');
      state.ytdlp = { status: 'ready', path: YTDLP_BIN, version: v, error: null };
    } catch (e) {
      state.ytdlp = {
        status: 'error',
        path: null,
        version: null,
        error: String((e && e.message) || e),
      };
    }
  }

  // YouTube braucht bei neueren yt-dlp-Versionen eine JavaScript-Laufzeit.
  // Node ist ohnehin vorhanden, also nutzen wir es direkt.
  state.jsRuntimeFlags = [];
  if (state.ytdlp.status === 'ready') {
    const r = await runCapture(
      state.ytdlp.path,
      ['--js-runtimes', 'node:' + process.execPath, '--version'],
      10000
    );
    if (r.ok) state.jsRuntimeFlags = ['--js-runtimes', 'node:' + process.execPath];
  }

  // Optionale Cookies (falls YouTube den Bot-Schutz meldet)
  state.cookieFlags = [];
  if (process.env.COOKIES_FILE) {
    state.cookieFlags = ['--cookies', process.env.COOKIES_FILE];
  } else if (process.env.COOKIES_FROM_BROWSER) {
    state.cookieFlags = ['--cookies-from-browser', process.env.COOKIES_FROM_BROWSER];
  }

  console.log('yt-dlp: ' + (state.ytdlp.status === 'ready' ? state.ytdlp.version : state.ytdlp.status + ' (' + state.ytdlp.error + ')'));
  console.log('ffmpeg: ' + (state.ffmpeg.available ? 'gefunden' : 'nicht gefunden (optional)'));
}

/* ------------------------------------------------------------------ */
/* Aufträge                                                            */
/* ------------------------------------------------------------------ */

const jobs = new Map();
const queue = [];
let activeId = null;

function createJob({ url, mode, quality }) {
  const id = crypto.randomBytes(8).toString('hex');
  const dir = path.join(DOWNLOAD_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const job = {
    id,
    url,
    mode,
    quality,
    dir,
    status: 'queued',
    stage: 'Wartet …',
    progress: 0,
    speed: '',
    eta: '',
    fileName: null,
    fileSize: 0,
    error: null,
    createdAt: Date.now(),
  };
  jobs.set(id, job);
  queue.push(id);
  pump();
  return job;
}

function viewJob(job) {
  return {
    id: job.id,
    status: job.status,
    stage: job.stage,
    progress: Math.round(job.progress),
    speed: job.speed,
    eta: job.eta,
    fileName: job.fileName,
    fileSize: job.fileSize,
    error: job.error,
    mode: job.mode,
    quality: job.quality,
  };
}

function pump() {
  if (activeId) return;
  while (queue.length) {
    const id = queue.shift();
    const job = jobs.get(id);
    if (!job) continue;
    activeId = id;
    runJob(job)
      .catch(() => {})
      .finally(() => {
        activeId = null;
        pump();
      });
    return;
  }
}

function buildArgs(job) {
  const args = [
    '--newline',
    '--no-playlist',
    '--no-warnings',
    '--no-colors',
    ...state.jsRuntimeFlags,
    ...state.cookieFlags,
    '--progress-template',
    'download:PROG|%(progress._percent_str)s|%(progress._speed_str)s|%(progress._eta_str)s',
    '-o',
    path.join(job.dir, '%(title).100s [%(id)s].%(ext)s'),
  ];

  const lim = job.quality === 'best' ? '' : `[height<=?${Number(job.quality)}]`;
  const ff = state.ffmpeg.available;

  if (job.mode === 'audio') {
    if (ff) {
      args.push('-f', 'bestaudio/best', '-x', '--audio-format', 'mp3', '--audio-quality', '0');
    } else {
      args.push('-f', 'bestaudio[ext=m4a]/bestaudio/best');
    }
  } else if (ff) {
    args.push(
      '-f',
      `bestvideo[ext=mp4]${lim}+bestaudio[ext=m4a]/bestvideo${lim}+bestaudio/best${lim}`,
      '--merge-output-format',
      'mp4'
    );
  } else {
    args.push('-f', `best${lim}[ext=mp4]/best${lim}/best`);
  }

  args.push('--', job.url);
  return args;
}

function makeLineReader(onLine) {
  let buf = '';
  return (chunk) => {
    buf += chunk.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, '');
      buf = buf.slice(i + 1);
      if (line) onLine(line);
    }
  };
}

function runJob(job) {
  return new Promise((resolve) => {
    job.status = 'running';
    job.stage = 'Starte Download …';

    let child;
    try {
      child = spawn(state.ytdlp.path, buildArgs(job), {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (e) {
      job.error = String((e && e.message) || e);
      finishJob(job, -1, job.error);
      resolve();
      return;
    }

    const onOut = (line) => {
      if (line.startsWith('PROG|')) {
        const parts = line.split('|');
        const num = parseFloat((parts[1] || '').replace('%', '').trim());
        if (Number.isFinite(num)) job.progress = Math.max(0, Math.min(100, num));
        job.speed = (parts[2] || '').trim();
        job.eta = (parts[3] || '').trim();
        if (job.stage.startsWith('Starte')) job.stage = 'Lädt herunter …';
        return;
      }
      if (/^\[(ExtractAudio|Merger|VideoConvertor|VideoRemuxer|Fixup)/.test(line)) {
        job.stage = job.mode === 'audio' ? 'Wandle in MP3 um …' : 'Setze Bild und Ton zusammen …';
        job.speed = '';
        job.eta = '';
      }
      if (/^ERROR:/.test(line)) job.error = line;
    };

    let errTail = '';
    const onErr = (line) => {
      errTail = (errTail + '\n' + line).slice(-4000);
      if (/^ERROR:/.test(line)) job.error = line;
    };

    child.stdout.on('data', makeLineReader(onOut));
    child.stderr.on('data', makeLineReader(onErr));
    child.on('error', (e) => {
      job.error = String((e && e.message) || e);
    });
    child.on('close', (code) => {
      finishJob(job, code, errTail);
      resolve();
    });
  });
}

function finishJob(job, code, errText) {
  if (code === 0) {
    let files = [];
    try {
      files = fs
        .readdirSync(job.dir)
        .filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl') && !f.startsWith('.'))
        .map((name) => {
          let size = 0;
          try { size = fs.statSync(path.join(job.dir, name)).size; } catch {}
          return { name, size };
        })
        .sort((a, b) => b.size - a.size);
    } catch {}

    if (files.length) {
      job.fileName = files[0].name;
      job.fileSize = files[0].size;
      job.status = 'done';
      job.stage = 'Fertig';
      job.progress = 100;
      job.speed = '';
      job.eta = '';
      job.error = null;
      return;
    }
    job.error = 'ERROR: Es wurde keine Datei erzeugt';
  }

  job.status = 'error';
  job.stage = 'Fehler';
  job.speed = '';
  job.eta = '';
  job.error = friendlyError(job.error || errText);
}

function friendlyError(raw) {
  const lines = String(raw || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const errorLine = lines.filter((l) => /^ERROR:/i.test(l)).pop() || lines.pop() || 'Unbekannter Fehler';
  const msg = errorLine.replace(/^ERROR:\s*/i, '').trim();

  if (/Sign in to confirm you.?re not a bot/i.test(msg)) {
    return 'YouTube hat den Download blockiert (Bot-Schutz). Versuche es gleich noch einmal. Hilft das nicht, siehe Abschnitt „YouTube blockiert“ in der README.';
  }
  if (/Unsupported URL/i.test(msg)) {
    return 'Diese Adresse wird nicht unterstützt. Bitte einen YouTube-Link einfügen.';
  }
  if (/Video unavailable|This video is unavailable|Private video|removed by the uploader/i.test(msg)) {
    return 'Das Video ist nicht verfügbar (privat, gelöscht oder in deinem Land gesperrt).';
  }
  if (/ffmpeg.*(not found|not installed)|ffprobe.*not found/i.test(msg)) {
    return 'Diese Option braucht ffmpeg. Wähle eine niedrigere Qualität oder installiere ffmpeg.';
  }
  if (/is not a valid URL|not a valid URL/i.test(msg)) {
    return 'Bitte gib einen gültigen Link ein (https://…).';
  }
  if (/Unable to download webpage|Failed to resolve|getaddrinfo|timed out|Connection/i.test(msg)) {
    return 'Keine Verbindung zum Video-Dienst. Prüfe deine Internetverbindung und versuche es noch einmal.';
  }
  return msg.slice(0, 400) || 'Unbekannter Fehler';
}

/* ------------------------------------------------------------------ */
/* HTTP                                                                */
/* ------------------------------------------------------------------ */

const STATIC_MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
};

const FILE_MIME = {
  mp4: 'video/mp4',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  opus: 'audio/ogg',
  ogg: 'audio/ogg',
  wav: 'audio/wav',
  flac: 'audio/flac',
};

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function normalizeUrl(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) {
    if (/^[\w.-]+\.[a-z]{2,}\//i.test(s) || /^[\w.-]+\.[a-z]{2,}$/i.test(s)) s = 'https://' + s;
    else return null;
  }
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u.href;
  } catch {
    return null;
  }
}

function readJson(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('Anfrage ist zu groß'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('Ungültige Anfrage'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  try {
    rel = decodeURIComponent(rel);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Ungültige Adresse');
    return;
  }
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Zugriff verweigert');
    return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Nicht gefunden');
      return;
    }
    const type = STATIC_MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'no-cache',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
  });
}

function sendJobFile(req, res, job) {
  if (job.status !== 'done' || !job.fileName) {
    json(res, 404, { error: 'Die Datei ist noch nicht fertig.' });
    return;
  }
  const fp = path.join(job.dir, job.fileName);
  let st;
  try {
    st = fs.statSync(fp);
  } catch {
    json(res, 404, { error: 'Die Datei wurde bereits gelöscht.' });
    return;
  }
  const ext = path.extname(job.fileName).slice(1).toLowerCase();
  const ascii = job.fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  res.writeHead(200, {
    'Content-Type': FILE_MIME[ext] || 'application/octet-stream',
    'Content-Length': st.size,
    'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(job.fileName)}`,
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(fp).pipe(res);
}

function publicStatus() {
  return {
    ytdlp: {
      status: state.ytdlp.status,
      version: state.ytdlp.version,
      error: state.ytdlp.error,
    },
    ffmpeg: { available: state.ffmpeg.available },
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;

    if (p === '/api/status' && req.method === 'GET') {
      return json(res, 200, publicStatus());
    }

    if (p === '/api/jobs' && req.method === 'POST') {
      const body = await readJson(req);
      const url = normalizeUrl(body.url);
      if (!url) return json(res, 400, { error: 'Bitte gib einen gültigen Link ein (https://…).' });
      if (state.ytdlp.status !== 'ready') {
        return json(res, 503, {
          error:
            state.ytdlp.status === 'error'
              ? 'yt-dlp ist nicht verfügbar: ' + (state.ytdlp.error || 'Unbekannter Fehler')
              : 'yt-dlp wird noch geladen. Bitte warte einen Moment.',
        });
      }
      const mode = body.mode === 'audio' ? 'audio' : 'video';
      const quality = QUALITIES.includes(body.quality) ? body.quality : 'best';
      if (jobs.size >= 50) {
        return json(res, 429, { error: 'Zu viele Aufträge. Bitte warte kurz.' });
      }
      const job = createJob({ url, mode, quality });
      return json(res, 201, { id: job.id });
    }

    let m = p.match(/^\/api\/jobs\/([a-f0-9]{16})$/);
    if (m && req.method === 'GET') {
      const job = jobs.get(m[1]);
      if (!job) return json(res, 404, { error: 'Auftrag nicht gefunden.' });
      return json(res, 200, viewJob(job));
    }

    m = p.match(/^\/api\/jobs\/([a-f0-9]{16})\/file$/);
    if (m && (req.method === 'GET' || req.method === 'HEAD')) {
      const job = jobs.get(m[1]);
      if (!job) return json(res, 404, { error: 'Auftrag nicht gefunden.' });
      return sendJobFile(req, res, job);
    }

    if (p.startsWith('/api/')) return json(res, 404, { error: 'Nicht gefunden.' });

    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, p);

    return json(res, 405, { error: 'Methode nicht erlaubt.' });
  } catch (e) {
    try {
      json(res, 500, { error: 'Serverfehler: ' + String((e && e.message) || e) });
    } catch {}
  }
});

/* ------------------------------------------------------------------ */
/* Aufräumen                                                           */
/* ------------------------------------------------------------------ */

setInterval(() => {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (id === activeId) continue;
    if (job.status === 'running' || job.status === 'queued') continue;
    if (now - job.createdAt > JOB_MAX_AGE_MS) {
      jobs.delete(id);
      fs.rm(job.dir, { recursive: true, force: true }, () => {});
    }
  }
}, 10 * 60 * 1000).unref();

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

function openBrowser(url) {
  if (process.env.NO_OPEN === '1') return;
  let cmd;
  let args;
  if (process.platform === 'win32') {
    cmd = 'cmd';
    args = ['/c', 'start', '', url];
  } else if (process.platform === 'darwin') {
    cmd = 'open';
    args = [url];
  } else {
    cmd = 'xdg-open';
    args = [url];
  }
  try {
    const c = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    c.on('error', () => {});
    c.unref();
  } catch {}
}

server.on('error', (e) => {
  if (e && e.code === 'EADDRINUSE') {
    console.error('\nPort ' + PORT + ' ist schon belegt. Läuft der Konverter vielleicht schon?');
    console.error('Öffne einfach http://' + HOST + ':' + PORT + ' im Browser oder setze einen anderen Port, z. B. PORT=3457.');
  } else {
    console.error(e);
  }
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  const url = 'http://' + (HOST === '0.0.0.0' ? 'localhost' : HOST) + ':' + PORT;
  console.log('');
  console.log('  YouTube-Konverter läuft: ' + url);
  console.log('  Beenden mit Strg+C');
  console.log('');
  openBrowser(url);
  await setupTools();
});

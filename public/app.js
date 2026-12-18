(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const form = $('#form');
  const urlInput = $('#url');
  const pasteBtn = $('#paste');
  const submitBtn = $('#submit');
  const modeBtns = Array.from(document.querySelectorAll('#mode button'));
  const qualityRow = $('#quality-row');
  const qualitySel = $('#quality');
  const hint = $('#hint');
  const progressCard = $('#progress');
  const resultCard = $('#result');
  const errorCard = $('#error');
  const stageEl = $('#stage');
  const percentEl = $('#percent');
  const fillEl = $('#fill');
  const metaEl = $('#meta');
  const fileNameEl = $('#file-name');
  const downloadLink = $('#download');
  const badgeYtdlp = $('#badge-ytdlp');
  const badgeFfmpeg = $('#badge-ffmpeg');

  let mode = 'video';
  let busy = false;
  let ytdlpReady = false;
  let status = null;
  let pollTimer = null;

  function setBadge(el, state, text) {
    el.classList.toggle('ok', state === 'ok');
    el.classList.toggle('warn', state === 'warn');
    el.classList.toggle('bad', state === 'bad');
    el.lastElementChild.textContent = text;
  }

  function updateHint() {
    let text = '';
    let warn = false;
    if (status) {
      const y = status.ytdlp;
      if (y.status === 'error') {
        text = 'yt-dlp konnte nicht geladen werden: ' + (y.error || 'Unbekannter Fehler') + '. Prüfe die Internetverbindung und starte den Server neu.';
        warn = true;
      } else if (y.status !== 'ready') {
        text = 'yt-dlp wird einmalig heruntergeladen …';
        warn = true;
      } else if (mode === 'audio') {
        text = status.ffmpeg.available
          ? 'Audio wird als MP3 mit bester Qualität gespeichert.'
          : 'Ohne ffmpeg wird Audio als M4A gespeichert (kein MP3).';
        warn = !status.ffmpeg.available;
      } else {
        text = status.ffmpeg.available
          ? '1080p und höher: Bild und Ton werden mit ffmpeg zusammengesetzt.'
          : 'Ohne ffmpeg gehen nur fertige Formate (meist bis 720p).';
        warn = !status.ffmpeg.available;
      }
    }
    hint.textContent = text;
    hint.classList.toggle('warn', warn);
  }

  async function loadStatus() {
    try {
      const r = await fetch('/api/status', { cache: 'no-store' });
      if (!r.ok) throw new Error('Status ' + r.status);
      status = await r.json();
      const y = status.ytdlp;

      if (y.status === 'ready') {
        ytdlpReady = true;
        setBadge(badgeYtdlp, 'ok', 'yt-dlp ' + (y.version || 'bereit'));
      } else if (y.status === 'error') {
        ytdlpReady = false;
        setBadge(badgeYtdlp, 'bad', 'yt-dlp: Fehler');
      } else {
        ytdlpReady = false;
        setBadge(badgeYtdlp, 'warn', 'yt-dlp wird geladen …');
      }

      if (status.ffmpeg.available) setBadge(badgeFfmpeg, 'ok', 'ffmpeg bereit');
      else setBadge(badgeFfmpeg, 'warn', 'ffmpeg fehlt');

      submitBtn.disabled = !ytdlpReady || busy;
      updateHint();

      if (!ytdlpReady && y.status !== 'error') setTimeout(loadStatus, 1500);
    } catch (e) {
      setBadge(badgeYtdlp, 'bad', 'Server nicht erreichbar');
      setTimeout(loadStatus, 2500);
    }
  }

  modeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      mode = btn.dataset.mode;
      modeBtns.forEach((b) => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      qualityRow.classList.toggle('hidden', mode === 'audio');
      updateHint();
    });
  });

  pasteBtn.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        urlInput.value = text.trim();
        urlInput.focus();
      }
    } catch (e) {
      urlInput.focus();
    }
  });

  function setProgress(pct, stage, meta) {
    const p = Math.max(0, Math.min(100, Number(pct) || 0));
    fillEl.style.width = p + '%';
    percentEl.textContent = Math.round(p) + ' %';
    stageEl.textContent = stage || '';
    metaEl.textContent = meta || '';
  }

  function showError(msg) {
    busy = false;
    submitBtn.disabled = !ytdlpReady;
    submitBtn.textContent = 'Konvertieren';
    progressCard.classList.add('hidden');
    resultCard.classList.add('hidden');
    errorCard.textContent = msg;
    errorCard.classList.remove('hidden');
  }

  function formatSize(bytes) {
    if (!bytes) return '';
    if (bytes >= 1073741824) return (bytes / 1073741824).toFixed(2) + ' GB';
    if (bytes >= 1048576) return (bytes / 1048576).toFixed(1) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function showResult(id, job) {
    busy = false;
    submitBtn.disabled = !ytdlpReady;
    submitBtn.textContent = 'Konvertieren';
    progressCard.classList.add('hidden');
    errorCard.classList.add('hidden');
    resultCard.classList.remove('hidden');
    const size = job.fileSize ? '  ·  ' + formatSize(job.fileSize) : '';
    fileNameEl.textContent = (job.fileName || 'Datei') + size;
    downloadLink.href = '/api/jobs/' + encodeURIComponent(id) + '/file';
    downloadLink.setAttribute('download', job.fileName || '');
  }

  async function poll(id) {
    try {
      const r = await fetch('/api/jobs/' + encodeURIComponent(id), { cache: 'no-store' });
      if (!r.ok) throw new Error('Der Auftrag wurde nicht gefunden.');
      const job = await r.json();

      if (job.status === 'done') {
        showResult(id, job);
        return;
      }
      if (job.status === 'error') {
        showError(job.error || 'Unbekannter Fehler.');
        return;
      }

      if (job.status === 'running') {
        const meta = [];
        if (job.speed) meta.push(job.speed);
        if (job.eta) meta.push('noch ' + job.eta);
        setProgress(job.progress || 0, job.stage || 'Läuft …', meta.join(' · '));
      } else {
        setProgress(0, job.stage || 'Wartet …', '');
      }
      pollTimer = setTimeout(() => poll(id), 800);
    } catch (e) {
      showError((e && e.message) || 'Verbindung zum lokalen Server verloren.');
    }
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (busy || !ytdlpReady) return;
    const url = urlInput.value.trim();
    if (!url) {
      showError('Bitte füge zuerst einen Link ein.');
      return;
    }

    clearTimeout(pollTimer);
    busy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Konvertiere …';
    errorCard.classList.add('hidden');
    resultCard.classList.add('hidden');
    progressCard.classList.remove('hidden');
    setProgress(0, 'Starte …', '');

    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, mode, quality: qualitySel.value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Der Auftrag konnte nicht gestartet werden.');
      poll(data.id);
    } catch (e) {
      showError((e && e.message) || 'Der Auftrag konnte nicht gestartet werden.');
    }
  });

  loadStatus();
})();

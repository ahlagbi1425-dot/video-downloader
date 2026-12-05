'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const els = {
    form: $('form'), url: $('url'), paste: $('pasteBtn'), clear: $('clearBtn'), submit: $('submitBtn'),
    platforms: $('platforms'), detectLabel: $('detectLabel'), fieldIcon: $('fieldIcon'),
    alert: $('alert'), alertText: $('alertText'), skeleton: $('skeleton'), result: $('result'),
    preview: $('preview'), thumb: $('thumb'), play: $('playBtn'), duration: $('duration'), pbadge: $('pbadge'),
    title: $('title'), meta: $('meta'), wm: $('wm'), choose: $('choose'), options: $('options'),
    start: $('startBtn'), newBtn: $('newBtn'), newBtn2: $('newBtn2'), progress: $('progress'),
    pStatus: $('pStatus'), pPct: $('pPct'), pBar: $('pBar'), pSize: $('pSize'), pSpeed: $('pSpeed'), pEta: $('pEta'),
    cancel: $('cancelBtn'), done: $('done'), doneFile: $('doneFile'), save: $('saveBtn'), again: $('againBtn'),
    gallery: $('galleryBtn'), galleryLabel: $('galleryLabel'), readyHint: $('readyHint'), readyTitle: document.querySelector('#done .done-head b'),
    langBtn: $('langBtn'), langLabel: $('langLabel'),
  };

  // ---------- i18n ----------
  let lang = localStorage.getItem('vd-lang') || 'ar';
  if (!window.I18N[lang]) lang = 'ar';
  const t = (key, vars) => {
    let s = (window.I18N[lang] && window.I18N[lang][key]) ?? window.I18N.ar[key] ?? key;
    if (vars) for (const k in vars) s = s.replace(`{${k}}`, vars[k]);
    return s;
  };
  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.title = t('meta.title');
    document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
    document.querySelectorAll('[data-i18n-ph]').forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
    els.langLabel.textContent = lang === 'ar' ? 'English' : 'العربية';
    if (state.data) renderResult(state.data, true);
    if (state.lastError) showError(state.lastError);
    if (state.job) renderJob(state.job);
    detect();
  }
  els.langBtn.addEventListener('click', () => {
    lang = lang === 'ar' ? 'en' : 'ar';
    localStorage.setItem('vd-lang', lang);
    applyLang();
  });

  // ---------- state ----------
  const state = { data: null, selected: null, kind: 'video', job: null, poll: null, lastError: null, busy: false };

  // ---------- platform detection (client side, instant) ----------
  const PLATFORM_RE = {
    tiktok: /(^|\.)tiktok\.com$/i,
    youtube: /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/i,
    instagram: /(^|\.)(instagram\.com|instagr\.am)$/i,
    facebook: /(^|\.)(facebook\.com|fb\.watch|fb\.com)$/i,
    x: /(^|\.)(x\.com|twitter\.com)$/i,
  };
  const NAMES = { tiktok: 'TikTok', youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook', x: 'X (Twitter)' };

  function extractUrl(v) {
    const m = v.match(/https?:\/\/[^\s<>"']+/i);
    return m ? m[0] : v.trim();
  }
  function detectPlatform(v) {
    if (!v) return null;
    let s = extractUrl(v);
    if (!/^[a-z]+:\/\//i.test(s)) s = 'https://' + s;
    try {
      const host = new URL(s).hostname;
      for (const [k, re] of Object.entries(PLATFORM_RE)) if (re.test(host)) return k;
      return host.includes('.') ? 'unknown' : null;
    } catch {
      return null;
    }
  }
  function detect() {
    const v = els.url.value.trim();
    els.clear.classList.toggle('hidden', !v);
    els.paste.classList.toggle('hidden', !!v);
    const p = detectPlatform(v);
    els.platforms.classList.toggle('has-detect', !!p && p !== 'unknown');
    els.platforms.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c.dataset.p === p));
    els.fieldIcon.classList.toggle('on', !!p && p !== 'unknown');
    els.detectLabel.classList.remove('found', 'bad');
    if (p && p !== 'unknown') {
      els.detectLabel.textContent = `${t('detect.found')} ${NAMES[p]}`;
      els.detectLabel.classList.add('found');
    } else if (p === 'unknown') {
      els.detectLabel.textContent = t('detect.unknown');
      els.detectLabel.classList.add('bad');
    } else {
      els.detectLabel.textContent = t('detect.supported');
    }
    return p;
  }
  els.url.addEventListener('input', () => {
    hideError();
    detect();
  });

  // ---------- paste / clear ----------
  els.paste.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        els.url.value = extractUrl(text);
        detect();
        if (detectPlatform(text) && detectPlatform(text) !== 'unknown') analyze();
      }
    } catch {
      els.url.focus();
    }
  });
  els.clear.addEventListener('click', () => {
    els.url.value = '';
    detect();
    els.url.focus();
  });
  els.url.addEventListener('paste', () => {
    setTimeout(() => {
      const p = detect();
      if (p && p !== 'unknown') analyze();
    }, 0);
  });

  // ---------- errors ----------
  function showError(code) {
    state.lastError = code;
    els.alertText.textContent = t(`err.${code}`) === `err.${code}` ? t('err.SERVER_ERROR') : t(`err.${code}`);
    els.alert.classList.remove('hidden');
  }
  function hideError() {
    state.lastError = null;
    els.alert.classList.add('hidden');
  }

  // ---------- API ----------
  async function api(path, opts = {}) {
    if (!navigator.onLine) throw new Error('OFFLINE');
    let res;
    try {
      res = await fetch(path, {
        ...opts,
        headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      });
    } catch {
      throw new Error('NETWORK');
    }
    let data = {};
    try {
      data = await res.json();
    } catch {
      /* ignore */
    }
    if (!res.ok) throw new Error(data.error || (res.status === 429 ? 'RATE_LIMITED' : 'SERVER_ERROR'));
    return data;
  }

  // ---------- analyze ----------
  els.form.addEventListener('submit', (e) => {
    e.preventDefault();
    analyze();
  });

  async function analyze() {
    if (state.busy) return;
    const value = els.url.value.trim();
    hideError();
    if (!value) {
      showError('EMPTY');
      els.url.focus();
      return;
    }
    const p = detectPlatform(value);
    if (p === 'unknown') return showError('UNSUPPORTED_PLATFORM');
    if (!p) return showError('INVALID_URL');

    stopJob();
    state.busy = true;
    els.submit.disabled = true;
    els.submit.classList.add('loading');
    els.submit.querySelector('.cta-text').textContent = t('btn.analyzing');
    els.result.classList.add('hidden');
    els.skeleton.classList.remove('hidden');
    els.url.blur();
    try {
      const data = await api('/api/analyze', { method: 'POST', body: JSON.stringify({ url: value }) });
      state.data = data;
      state.kind = 'video';
      state.selected = (data.options.find((o) => o.kind === 'video') || data.options[0]).id;
      renderResult(data);
      els.result.classList.remove('hidden');
      requestAnimationFrame(() => els.result.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    } catch (err) {
      showError(err.message);
    } finally {
      state.busy = false;
      els.skeleton.classList.add('hidden');
      els.submit.disabled = false;
      els.submit.classList.remove('loading');
      els.submit.querySelector('.cta-text').textContent = t('btn.download');
    }
  }

  // ---------- render result ----------
  const fmtDur = (s) => {
    if (!s && s !== 0) return '';
    s = Math.round(s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(sec).padStart(2, '0')}`;
  };
  const fmtSize = (b) => {
    if (!b) return '';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return `${b.toFixed(b >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
  };
  const fmtNum = (n) => new Intl.NumberFormat(lang === 'ar' ? 'ar' : 'en', { notation: 'compact' }).format(n);

  function renderResult(d, keepPreview) {
    if (!keepPreview) {
      els.preview.querySelector('iframe')?.remove();
      els.preview.classList.toggle('landscape', d.platform === 'youtube' || d.platform === 'facebook');
      els.thumb.classList.toggle('hidden', !d.thumbnail);
      if (d.thumbnail) els.thumb.src = d.thumbnail;
      else els.thumb.removeAttribute('src');
      els.play.classList.toggle('hidden', !d.embed);
    }
    els.duration.textContent = fmtDur(d.duration);
    els.pbadge.textContent = d.platformName;
    els.title.textContent = d.title;
    const meta = [];
    if (d.uploader) meta.push(`${t('result.by')} ${d.uploader}`);
    if (d.viewCount) meta.push(`${fmtNum(d.viewCount)} ${t('result.views')}`);
    els.meta.textContent = meta.join(' • ');

    els.wm.classList.toggle('hidden', d.watermark === 'none');
    els.wm.classList.toggle('present', d.watermark === 'present');
    if (d.watermark !== 'none') els.wm.textContent = t(`wm.${d.watermark}`);

    const hasAudio = d.options.some((o) => o.kind === 'audio');
    document.querySelectorAll('.tab').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.kind === state.kind);
      if (tab.dataset.kind === 'audio') tab.classList.toggle('hidden', !hasAudio);
    });
    renderOptions();
  }

  function renderOptions() {
    const d = state.data;
    els.options.innerHTML = '';
    d.options.filter((o) => o.kind === state.kind).forEach((o) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'opt';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(o.id === state.selected));
      const label = document.createElement('b');
      label.textContent = o.label;
      const small = document.createElement('small');
      small.textContent = `${o.ext.toUpperCase()} • ${o.filesize ? '~' + fmtSize(o.filesize) : t('result.unknownSize')}`;
      b.append(label, small);
      if (o.original) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = t('result.original');
        b.append(tag);
      }
      b.addEventListener('click', () => {
        state.selected = o.id;
        renderOptions();
      });
      els.options.append(b);
    });
  }

  document.querySelectorAll('.tab').forEach((tab) =>
    tab.addEventListener('click', () => {
      state.kind = tab.dataset.kind;
      const first = state.data.options.find((o) => o.kind === state.kind);
      if (first) state.selected = first.id;
      renderResult(state.data, true);
    })
  );

  // Preview: official embed loaded only on click (no third-party requests before that)
  els.play.addEventListener('click', () => {
    const d = state.data;
    if (!d || !d.embed) return;
    const f = document.createElement('iframe');
    f.src = d.embed + (d.platform === 'youtube' ? '?autoplay=1&rel=0' : '');
    f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin';
    f.title = d.title;
    els.preview.append(f);
    els.play.classList.add('hidden');
  });

  // ---------- download job ----------
  els.start.addEventListener('click', startDownload);
  els.again.addEventListener('click', () => {
    stopJob();
    showView('choose');
  });
  [els.newBtn, els.newBtn2].forEach((b) =>
    b.addEventListener('click', () => {
      stopJob();
      state.data = null;
      els.result.classList.add('hidden');
      els.url.value = '';
      detect();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setTimeout(() => els.url.focus(), 300);
    })
  );
  els.cancel.addEventListener('click', async () => {
    const job = state.job;
    stopJob();
    showView('choose');
    if (job) api(`/api/jobs/${job.id}`, { method: 'DELETE' }).catch(() => {});
  });

  function showView(v) {
    els.choose.classList.toggle('hidden', v !== 'choose');
    els.progress.classList.toggle('hidden', v !== 'progress');
    els.done.classList.toggle('hidden', v !== 'done');
  }

  async function startDownload() {
    if (!state.data || !state.selected) return;
    hideError();
    els.start.disabled = true;
    try {
      const job = await api('/api/download', {
        method: 'POST',
        body: JSON.stringify({ token: state.data.token, optionId: state.selected }),
      });
      state.job = job;
      showView('progress');
      renderJob(job);
      pollJob(job.id);
    } catch (err) {
      showError(err.message);
      if (err.message === 'SESSION_EXPIRED') els.result.classList.add('hidden');
    } finally {
      els.start.disabled = false;
    }
  }

  function pollJob(id) {
    clearTimeout(state.poll);
    let failures = 0;
    const tick = async () => {
      try {
        const job = await api(`/api/jobs/${id}`);
        failures = 0;
        if (!state.job || state.job.id !== id) return;
        state.job = job;
        renderJob(job);
        if (job.status === 'ready') return onReady(job);
        if (job.status === 'error') {
          stopJob();
          showView('choose');
          return showError(job.error || 'DOWNLOAD_FAILED');
        }
        if (job.status === 'cancelled' || job.status === 'expired') {
          stopJob();
          return showView('choose');
        }
      } catch (err) {
        if (++failures > 5 || err.message === 'JOB_NOT_FOUND') {
          stopJob();
          showView('choose');
          return showError(err.message);
        }
      }
      state.poll = setTimeout(tick, 700);
    };
    state.poll = setTimeout(tick, 400);
  }

  function stopJob() {
    clearTimeout(state.poll);
    state.poll = null;
    state.job = null;
  }

  function renderJob(j) {
    const statusKey = j.status === 'queued' && j.queuePosition > 0 ? null : `status.${j.status}`;
    els.pStatus.textContent = statusKey ? t(statusKey) : t('status.queuedPos', { n: j.queuePosition });
    const pct = Math.max(0, Math.min(100, j.progress || 0));
    els.pPct.textContent = `${Math.floor(pct)}%`;
    els.pBar.style.width = `${pct}%`;
    const indeterminate = j.status === 'queued' || (j.status === 'downloading' && !j.total && pct === 0) || j.status === 'processing';
    els.pBar.parentElement.classList.toggle('indeterminate', indeterminate);
    els.pSize.textContent = j.total ? `${fmtSize(j.downloaded)} / ${fmtSize(j.total)}` : j.downloaded ? fmtSize(j.downloaded) : '';
    els.pSpeed.textContent = j.speed && j.status === 'downloading' ? `${fmtSize(j.speed)}/s` : '';
    els.pEta.textContent = j.eta != null && j.status === 'downloading' && j.eta > 0 ? `${fmtDur(j.eta)} ${t('status.eta')}` : '';
  }

  // ---------- deliver the file ----------
  const ua = navigator.userAgent;
  const isIOS = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const MAX_SHARE_BYTES = 400 * 1024 * 1024; // keep phone memory safe
  const MIME = { mp4: 'video/mp4', m4a: 'audio/mp4', mp3: 'audio/mpeg', webm: 'video/webm' };
  let shareFile = null;
  let blobUrl = null;

  function canShareFiles() {
    try {
      return typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [new File([''], 'v.mp4', { type: 'video/mp4' })] });
    } catch { return false; }
  }

  function resetDelivery() {
    shareFile = null;
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = null;
    els.gallery.classList.add('hidden');
    els.save.classList.remove('ghost-btn');
    els.save.classList.add('cta');
    els.readyTitle.textContent = t('status.ready');
    els.readyHint.textContent = t('ready.hint');
  }

  function nativeDownload(href, name) {
    const a = document.createElement('a');
    a.href = href;
    a.download = name || '';
    a.rel = 'noopener';
    document.body.append(a);
    a.click();
    a.remove();
  }

  els.gallery.addEventListener('click', async () => {
    if (!shareFile) return;
    try {
      await navigator.share({ files: [shareFile] });
    } catch (e) {
      if (e && e.name === 'AbortError') return; // user closed the sheet
      nativeDownload(blobUrl || els.save.href, shareFile.name);
    }
  });

  async function onReady(job) {
    clearTimeout(state.poll);
    resetDelivery();
    const href = `/api/jobs/${job.id}/file`;
    const name = job.filename || 'video.mp4';
    els.save.href = href;
    els.save.setAttribute('download', name);
    els.doneFile.textContent = `${name}${job.filesize ? ' — ' + fmtSize(job.filesize) : ''}`;
    showView('done');

    // iPhone/iPad: browser downloads land in the Files app, so offer the share sheet's
    // "Save Video" instead, which puts it straight into Photos.
    const small = !job.filesize || job.filesize <= MAX_SHARE_BYTES;
    if (isIOS && small && canShareFiles()) {
      els.readyTitle.textContent = t('status.readyNow');
      els.readyHint.textContent = t('ready.ios');
      els.gallery.classList.remove('hidden');
      els.gallery.disabled = true;
      els.galleryLabel.textContent = t('btn.preparing');
      els.save.classList.remove('cta');
      els.save.classList.add('ghost-btn');
      const id = job.id;
      try {
        const res = await fetch(href);
        if (!res.ok) throw new Error('fetch');
        const blob = await res.blob();
        if (!state.job || state.job.id !== id) return;
        const ext = (name.split('.').pop() || 'mp4').toLowerCase();
        shareFile = new File([blob], name, { type: MIME[ext] || blob.type || 'video/mp4' });
        blobUrl = URL.createObjectURL(blob);
        els.save.href = blobUrl;
        if (!navigator.canShare({ files: [shareFile] })) throw new Error('share');
        els.gallery.disabled = false;
        els.galleryLabel.textContent = t('btn.gallery');
      } catch {
        resetDelivery();
        nativeDownload(blobUrl || href, name);
      }
      return;
    }

    // Android: downloads show up in the Gallery under the "Download" album.
    if (isAndroid) els.readyHint.textContent = t('ready.android');
    nativeDownload(href, name);
  }

  // ---------- init ----------
  $('year').textContent = new Date().getFullYear();
  // Support share-target style links: /?url=...
  const qp = new URLSearchParams(location.search).get('url') || new URLSearchParams(location.search).get('text');
  if (qp) els.url.value = extractUrl(qp);
  applyLang();
  if (qp && detectPlatform(qp) && detectPlatform(qp) !== 'unknown') analyze();
  window.addEventListener('offline', () => showError('OFFLINE'));
  window.addEventListener('online', () => state.lastError === 'OFFLINE' && hideError());
})();

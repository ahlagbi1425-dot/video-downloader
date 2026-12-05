'use strict';
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const compression = require('compression');
const { rateLimit } = require('express-rate-limit');

const config = require('./config');
const { parseVideoUrl, embedUrl } = require('./platforms');
const { extractInfo, run } = require('./ytdlp');
const { buildOptions, publicOption } = require('./formats');
const { saveAnalysis, getAnalysis } = require('./store');
const jobs = require('./jobs');
const { AppError } = require('./errors');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', /^\d+$/.test(String(config.trustProxy)) ? Number(config.trustProxy) : config.trustProxy);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com', 'data:'],
        'img-src': ["'self'", 'data:', 'https:'],
        'media-src': ["'self'", 'blob:'],
        'connect-src': ["'self'"],
        'frame-src': [
          'https://www.youtube-nocookie.com',
          'https://www.tiktok.com',
          'https://www.instagram.com',
          'https://www.facebook.com',
          'https://platform.twitter.com',
        ],
        'upgrade-insecure-requests': process.env.NODE_ENV === 'production' ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    referrerPolicy: { policy: 'no-referrer' },
  })
);
app.use(compression());
app.use(express.json({ limit: '8kb' }));

const apiLimiter = rateLimit({ windowMs: 60_000, limit: 40, standardHeaders: 'draft-8', legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'RATE_LIMITED' }) });
const downloadLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
  handler: (req, res) => res.status(429).json({ error: 'RATE_LIMITED' }) });

app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

app.get('/api/health', (req, res) => res.json({ ok: true, ...jobs.stats() }));

/** Step 1: analyse a link and return metadata + available qualities. */
app.post('/api/analyze', apiLimiter, async (req, res, next) => {
  try {
    const parsed = parseVideoUrl(req.body && req.body.url);
    if (parsed.error) throw new AppError(parsed.error, 400);

    const info = await extractInfo(parsed.url, parsed.platform);
    const { options, watermark } = buildOptions(info);
    if (!options.length) throw new AppError('NO_VIDEO', 404);

    const token = saveAnalysis({ info, extraArgs: info.__extraArgs, url: parsed.url, platform: parsed.platform, options });
    res.json({
      token,
      platform: parsed.platform,
      platformName: parsed.platformName,
      title: info.title || info.description?.slice(0, 120) || 'video',
      uploader: info.uploader || info.channel || info.creator || null,
      duration: info.duration || null,
      thumbnail: pickThumb(info),
      viewCount: info.view_count ?? null,
      likeCount: info.like_count ?? null,
      uploadDate: info.upload_date || null,
      embed: embedUrl(parsed.platform, parsed.url, info),
      watermark,
      options: options.map(publicOption),
    });
  } catch (e) {
    next(e);
  }
});

function pickThumb(info) {
  if (info.thumbnail && /^https:\/\//.test(info.thumbnail)) return info.thumbnail;
  const t = (info.thumbnails || []).filter((x) => x.url && /^https:\/\//.test(x.url));
  t.sort((a, b) => (b.preference || 0) - (a.preference || 0) || (b.width || 0) - (a.width || 0));
  return t[0]?.url || null;
}

/** Step 2: start a download job for a chosen option. */
app.post('/api/download', downloadLimiter, (req, res, next) => {
  try {
    const { token, optionId } = req.body || {};
    const analysis = getAnalysis(token);
    if (!analysis) throw new AppError('SESSION_EXPIRED', 410);
    const option = analysis.options.find((o) => o.id === optionId);
    if (!option) throw new AppError('INVALID_OPTION', 400);
    const job = jobs.createJob(analysis, option);
    res.status(202).json(jobs.publicJob(job));
  } catch (e) {
    next(e);
  }
});

/** Step 3: poll progress. */
app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.getJob(req.params.id);
  if (!job) return res.status(404).json({ error: 'JOB_NOT_FOUND' });
  res.json(jobs.publicJob(job));
});

app.delete('/api/jobs/:id', (req, res) => {
  const ok = jobs.cancelJob(req.params.id);
  res.status(ok ? 200 : 404).json({ ok });
});

/** Step 4: deliver the file to the device. */
app.get('/api/jobs/:id/file', (req, res) => {
  const job = jobs.getJob(req.params.id);
  if (!job || job.status !== 'ready' || !job.filepath) {
    return res.status(410).type('html').send(goneHtml());
  }
  res.attachment(job.filename);
  res.set('X-Content-Type-Options', 'nosniff');
  res.sendFile(job.filepath, { dotfiles: 'allow', headers: { 'Cache-Control': 'no-store' } }, (err) => {
    if (!err) jobs.markDelivered(job);
  });
});

function goneHtml() {
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Video Downloader</title>
<body style="background:#0b0b1a;color:#eee;font-family:system-ui;display:grid;place-items:center;height:100vh;margin:0;text-align:center">
<div><h2>انتهت صلاحية الملف — The file has expired</h2><p><a style="color:#a78bfa" href="/">العودة / Go back</a></p></div>`;
}

app.use(
  express.static(path.join(__dirname, '..', 'public'), {
    extensions: ['html'],
    setHeaders(res, p) {
      if (/\.(css|js|svg|png|webp|woff2)$/.test(p)) res.set('Cache-Control', 'public, max-age=3600');
    },
  })
);

app.use('/api', (req, res) => res.status(404).json({ error: 'NOT_FOUND' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof AppError) {
    if (err.detail) console.warn(`[${err.code}] ${String(err.detail).replace(/https?:\/\/\S+/g, '<url>')}`);
    const body = { error: err.code };
    if (process.env.HIDE_ERROR_DETAIL !== '1' && err.detail) body.detail = String(err.detail).replace(/https?:\/\/\S+/g, '<url>').slice(0, 300);
    return res.status(err.status).json(body);
  }
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return res.status(400).json({ error: 'INVALID_URL' });
  console.error('Unexpected error:', err.message);
  res.status(500).json({ error: 'SERVER_ERROR' });
});

async function start() {
  await jobs.init();
  try {
    const { stdout } = await run(['--version'], { timeoutMs: 10_000 });
    console.log(`yt-dlp ${stdout.trim()}`);
  } catch {
    console.warn('WARNING: yt-dlp was not found. Set YTDLP_PATH or install it (see README).');
  }
  app.listen(config.port, config.host, () => console.log(`Video Downloader running on http://localhost:${config.port}`));
}

if (require.main === module) start();
module.exports = { app, start };

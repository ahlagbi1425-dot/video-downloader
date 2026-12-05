'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const config = require('./config');
const { run, baseArgs } = require('./ytdlp');
const { AppError } = require('./errors');
const { newId } = require('./store');

/**
 * Download jobs. Each job runs yt-dlp into its own private temp folder,
 * reports progress, and the resulting file is deleted shortly after it is
 * delivered (or after FILE_TTL_MS at the latest).
 */
const jobs = new Map();
const queue = [];
let running = 0;

const PROGRESS_PREFIX = 'VDLP';
const progressTemplate =
  `download:${PROGRESS_PREFIX} %(progress.downloaded_bytes)s %(progress.total_bytes)s ` +
  '%(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s';

function publicJob(j) {
  return {
    id: j.id,
    status: j.status, // queued | downloading | processing | ready | error | cancelled
    progress: Math.round(j.progress * 10) / 10,
    speed: j.speed || null,
    eta: j.eta ?? null,
    downloaded: j.downloaded || 0,
    total: j.total || null,
    queuePosition: j.status === 'queued' ? queue.indexOf(j) + 1 : 0,
    filename: j.status === 'ready' ? j.filename : undefined,
    filesize: j.status === 'ready' ? j.filesize : undefined,
    error: j.error || undefined,
  };
}

function createJob(analysis, option) {
  if (queue.length >= config.maxQueue) throw new AppError('BUSY', 503);
  const id = newId();
  const job = {
    id,
    status: 'queued',
    progress: 0,
    parts: option.parts || 1,
    partIndex: -1,
    option,
    info: analysis.info,
    extraArgs: analysis.extraArgs || [],
    platform: analysis.platform,
    dir: path.join(config.tmpDir, id),
    createdAt: Date.now(),
  };
  jobs.set(id, job);
  queue.push(job);
  pump();
  return job;
}

function pump() {
  while (running < config.maxConcurrentJobs && queue.length) {
    const job = queue.shift();
    if (job.status !== 'queued') continue;
    running++;
    execute(job)
      .catch(() => {})
      .finally(() => {
        running--;
        pump();
      });
  }
}

function setProgress(job, pct) {
  // keep monotonic so the bar never jumps backwards
  job.progress = Math.max(job.progress, Math.min(100, pct));
}

function onLine(job, line) {
  if (line.startsWith(PROGRESS_PREFIX)) {
    const [, dl, total, est, speed, eta] = line.split(' ');
    const d = Number(dl) || 0;
    const t = Number(total) || Number(est) || 0;
    if (job.partIndex < 0) job.partIndex = 0;
    job.downloaded = d;
    job.total = t || null;
    job.speed = Number(speed) || null;
    job.eta = Number.isFinite(Number(eta)) ? Number(eta) : null;
    if (t > 0) {
      const frac = Math.min(1, d / t);
      const idx = Math.min(job.partIndex, job.parts - 1);
      setProgress(job, ((idx + frac) / job.parts) * 92);
    }
    return;
  }
  if (/^\[download\] Destination:/.test(line)) {
    job.partIndex++;
    job.status = 'downloading';
    return;
  }
  if (/^\[(Merger|ExtractAudio|VideoConvertor|VideoRemuxer|FixupM3u8|FixupM4a|FixupTimestamp|FixupDuplicateMoov)\]/.test(line)) {
    job.status = 'processing';
    setProgress(job, 94);
  }
}

async function execute(job) {
  job.status = 'downloading';
  try {
    await fsp.mkdir(job.dir, { recursive: true, mode: 0o700 });
    const infoPath = path.join(job.dir, 'info.json');
    await fsp.writeFile(infoPath, JSON.stringify(job.info), { mode: 0o600 });
    job.info = null; // free memory

    const args = [
      ...baseArgs(job.platform),
      ...job.extraArgs,
      '--load-info-json', infoPath,
      ...job.option.args,
      '--newline',
      '--progress-template', progressTemplate,
      '--max-filesize', `${config.maxFileSizeMB}M`,
      '--no-part',
      '--no-mtime',
      '--windows-filenames',
      '--trim-filenames', '120',
      '--concurrent-fragments', '4',
      '-P', job.dir,
      '-o', 'media/%(title).90B.%(ext)s',
    ];
    await run(args, {
      timeoutMs: config.jobTimeoutMs,
      onSpawn: (child) => (job.child = child),
      onLine: (line) => onLine(job, line),
    });
    job.child = null;
    if (job.status === 'cancelled') return;
    await fsp.rm(infoPath, { force: true });

    let file = job.filepath;
    if (!file || !fs.existsSync(file)) {
      const mediaDir = path.join(job.dir, 'media');
      const files = (await fsp.readdir(mediaDir).catch(() => [])).map((f) => path.join(mediaDir, f));
      file = files.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
    }
    // Make sure the path really is inside the job folder
    if (!file || !path.resolve(file).startsWith(path.resolve(job.dir) + path.sep)) {
      throw new AppError('NO_OUTPUT', 500);
    }
    const st = await fsp.stat(file);
    if (st.size === 0) throw new AppError('NO_OUTPUT', 500);
    job.filepath = file;
    job.filesize = st.size;
    job.filename = path.basename(file);
    job.progress = 100;
    job.status = 'ready';
    scheduleCleanup(job, config.fileTtlMs);
  } catch (e) {
    job.child = null;
    if (job.status === 'cancelled') return;
    job.status = 'error';
    job.error = e instanceof AppError ? e.code : 'DOWNLOAD_FAILED';
    if (e.detail) console.warn(`[job ${job.id.slice(0, 8)}] ${job.error}: ${String(e.detail).replace(/https?:\/\/\S+/g, '<url>')}`);
    scheduleCleanup(job, 0);
  }
}

function scheduleCleanup(job, ms) {
  clearTimeout(job.cleanupTimer);
  job.cleanupTimer = setTimeout(() => removeJob(job.id), ms);
  job.cleanupTimer.unref();
}

async function removeJob(id) {
  const job = jobs.get(id);
  if (!job) return;
  if (job.child) job.child.kill('SIGKILL');
  await fsp.rm(job.dir, { recursive: true, force: true }).catch(() => {});
  // keep a tiny tombstone briefly so the client gets a clear status
  if (job.status === 'ready') job.status = 'expired';
  job.filepath = null;
  setTimeout(() => jobs.delete(id), 5 * 60_000).unref();
}

function cancelJob(id) {
  const job = jobs.get(id);
  if (!job) return false;
  job.status = 'cancelled';
  const qi = queue.indexOf(job);
  if (qi >= 0) queue.splice(qi, 1);
  if (job.child) job.child.kill('SIGKILL');
  scheduleCleanup(job, 500);
  return true;
}

function getJob(id) {
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) return null;
  return jobs.get(id) || null;
}

/** Called after the file has been fully sent to the user. */
function markDelivered(job) {
  scheduleCleanup(job, 2 * 60_000); // allow a quick retry, then delete
}

async function init() {
  // Clear leftovers from a previous run
  await fsp.rm(config.tmpDir, { recursive: true, force: true }).catch(() => {});
  await fsp.mkdir(config.tmpDir, { recursive: true, mode: 0o700 });
}

function stats() {
  return { running, queued: queue.length };
}

module.exports = { init, createJob, getJob, cancelJob, publicJob, markDelivered, stats };

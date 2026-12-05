'use strict';
const { spawn } = require('child_process');
const config = require('./config');
const { AppError, classifyYtdlpError } = require('./errors');

/** Common, safe arguments for every yt-dlp invocation. */
function baseArgs() {
  const a = [
    '--ignore-config', // never read config files that could inject options
    '--no-playlist',
    '--no-warnings',
    '--no-cache-dir',
    '--socket-timeout', '20',
    '--retries', '3',
  ];
  if (config.jsRuntime) a.push('--js-runtimes', config.jsRuntime);
  if (config.ytdlpProxy) a.push('--proxy', config.ytdlpProxy);
  if (config.ffmpegPath) a.push('--ffmpeg-location', config.ffmpegPath);
  return a;
}

/** Run yt-dlp, collect output. Arguments are passed as an array (no shell). */
function run(args, { timeoutMs, onLine, onSpawn } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(config.ytdlpPath, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) {
      return reject(new AppError('SERVER_MISCONFIGURED', 500, e.message));
    }
    onSpawn && onSpawn(child);
    let stdout = '';
    let stderr = '';
    let buf = '';
    let killedByTimeout = false;
    const timer = timeoutMs
      ? setTimeout(() => {
          killedByTimeout = true;
          child.kill('SIGKILL');
        }, timeoutMs)
      : null;

    child.stdout.on('data', (d) => {
      const str = d.toString();
      if (onLine) {
        buf += str;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          onLine(buf.slice(0, i).replace(/\r$/, ''));
          buf = buf.slice(i + 1);
        }
      } else {
        stdout += str;
        if (stdout.length > 50 * 1024 * 1024) child.kill('SIGKILL');
      }
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 64 * 1024) stderr = stderr.slice(-32 * 1024);
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      if (e.code === 'ENOENT') reject(new AppError('SERVER_MISCONFIGURED', 500, 'yt-dlp not found'));
      else reject(new AppError('EXTRACT_FAILED', 500, e.message));
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (buf && onLine) onLine(buf);
      if (killedByTimeout) return reject(new AppError('TIMEOUT', 504));
      if (code === 0) return resolve({ stdout, stderr });
      if (signal) return reject(new AppError('CANCELLED', 499));
      const err = classifyYtdlpError(stderr);
      err.detail = stderr.split('\n').filter((l) => l.startsWith('ERROR')).slice(-1)[0]?.slice(0, 300);
      reject(err);
    });
  });
}

async function extractInfo(url) {
  const { stdout } = await run([...baseArgs(), '-J', '--', url], { timeoutMs: config.analyzeTimeoutMs });
  let info;
  try {
    info = JSON.parse(stdout);
  } catch {
    throw new AppError('EXTRACT_FAILED', 500, 'bad json');
  }
  // A playlist/carousel: take the first video entry
  if (info._type === 'playlist') {
    const entry = (info.entries || []).find((e) => e && (e.formats || e.url));
    if (!entry) throw new AppError('NO_VIDEO', 404);
    info = { ...entry, webpage_url: entry.webpage_url || info.webpage_url };
  }
  if (info.is_live || info.live_status === 'is_live') throw new AppError('LIVE_NOT_SUPPORTED', 400);
  if (info.duration && info.duration > config.maxDurationSec) throw new AppError('TOO_LONG', 413);
  if (info.formats && info.formats.length && info.formats.every((f) => f.has_drm)) throw new AppError('DRM', 403);
  return info;
}

module.exports = { run, baseArgs, extractInfo };

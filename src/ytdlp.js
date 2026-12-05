'use strict';
const { spawn } = require('child_process');
const config = require('./config');
const { AppError, classifyYtdlpError } = require('./errors');

/** Common, safe arguments for every yt-dlp invocation. */
function baseArgs(platform) {
  const a = [
    '--ignore-config', // never read config files that could inject options
    '--no-playlist',
    '--no-warnings',
    '--no-cache-dir',
    '--socket-timeout', '20',
    '--retries', '3',
  ];
  if (config.jsRuntime) a.push('--js-runtimes', config.jsRuntime);
  if (config.ytdlpProxy && (config.proxyPlatforms.includes('all') || config.proxyPlatforms.includes(platform))) {
    a.push('--proxy', config.ytdlpProxy);
  }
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

// YouTube sometimes refuses the default clients from datacenter IPs; try others in turn.
const YT_CLIENT_FALLBACKS = (process.env.YT_PLAYER_CLIENTS || 'default;tv_simply,web_safari;mweb;android_vr,ios')
  .split(';').map((s) => s.trim()).filter(Boolean);

async function extractRaw(url, platform) {
  if (platform !== 'youtube') {
    return run([...baseArgs(platform), '-J', '--', url], { timeoutMs: config.analyzeTimeoutMs });
  }
  let lastErr;
  for (const clients of YT_CLIENT_FALLBACKS) {
    const extra = clients === 'default' ? [] : ['--extractor-args', `youtube:player_client=${clients}`];
    try {
      const res = await run([...baseArgs(platform), ...extra, '-J', '--', url], { timeoutMs: config.analyzeTimeoutMs });
      res.extractorArgs = extra;
      return res;
    } catch (e) {
      lastErr = e;
      // Only retry for errors a different client might fix
      if (!['EXTRACT_FAILED', 'BOT_CHECK', 'LOGIN_REQUIRED', 'NO_VIDEO'].includes(e.code)) throw e;
    }
  }
  if (lastErr && /player response|not a bot/i.test(lastErr.detail || '')) lastErr.code = 'BOT_CHECK', lastErr.status = 503;
  throw lastErr;
}

async function extractInfo(url, platform) {
  const { stdout, extractorArgs } = await extractRaw(url, platform);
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
  Object.defineProperty(info, '__extraArgs', { value: extractorArgs || [], enumerable: false });
  return info;
}

module.exports = { run, baseArgs, extractInfo };

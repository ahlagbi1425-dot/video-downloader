'use strict';
const os = require('os');
const path = require('path');

const int = (v, d) => (Number.isFinite(parseInt(v, 10)) ? parseInt(v, 10) : d);

module.exports = {
  port: int(process.env.PORT, 3000),
  host: process.env.HOST || '0.0.0.0',
  ytdlpPath: process.env.YTDLP_PATH || 'yt-dlp',
  ffmpegPath: process.env.FFMPEG_PATH || '', // empty = find in PATH
  tmpDir: process.env.TMP_DIR || path.join(os.tmpdir(), 'video-downloader'),
  maxConcurrentJobs: int(process.env.MAX_CONCURRENT_JOBS, 3),
  maxQueue: int(process.env.MAX_QUEUE, 20),
  maxDurationSec: int(process.env.MAX_DURATION_SEC, 3 * 60 * 60), // 3h
  maxFileSizeMB: int(process.env.MAX_FILESIZE_MB, 2048),
  analyzeTimeoutMs: int(process.env.ANALYZE_TIMEOUT_MS, 45_000),
  jobTimeoutMs: int(process.env.JOB_TIMEOUT_MS, 30 * 60_000),
  analysisTtlMs: int(process.env.ANALYSIS_TTL_MS, 15 * 60_000),
  fileTtlMs: int(process.env.FILE_TTL_MS, 15 * 60_000),
  trustProxy: process.env.TRUST_PROXY ?? '1',
  // Optional outbound proxy for yt-dlp (e.g. residential proxy you are licensed to use)
  // JS runtime yt-dlp uses for YouTube's player challenges (node is already installed)
  jsRuntime: process.env.YTDLP_JS_RUNTIME ?? 'node',
  ytdlpProxy: process.env.YTDLP_PROXY || '',
  // Platforms that use the proxy (others go direct to save proxy bandwidth)
  proxyPlatforms: (process.env.YTDLP_PROXY_PLATFORMS || 'youtube,instagram').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  // For local testing only: extra comma-separated hosts treated as "generic" platform
  testHosts: (process.env.ALLOW_TEST_HOSTS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
};

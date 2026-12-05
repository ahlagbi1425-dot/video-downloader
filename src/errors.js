'use strict';

class AppError extends Error {
  constructor(code, status = 400, detail) {
    super(code);
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

/** Translate yt-dlp stderr into a stable error code the UI can explain. */
function classifyYtdlpError(stderr = '') {
  const s = stderr.toLowerCase();
  const rules = [
    [/sign in to confirm you.?re not a bot|confirm you are not a robot/, 'BOT_CHECK', 503],
    [/private video|this video is private|account is private|is private/, 'PRIVATE', 403],
    [/sign in to confirm your age|age[- ]restricted|inappropriate for some users/, 'AGE_RESTRICTED', 403],
    [/login required|log in|requires authentication|cookies|rate-limit reached|login_required/, 'LOGIN_REQUIRED', 403],
    [/drm|protected by drm/, 'DRM', 403],
    [/not available in your country|geo.?restrict|blocked it in your country/, 'GEO_BLOCKED', 403],
    [/members-only|join this channel|premium|requires payment|paid content/, 'PAID_CONTENT', 403],
    [/live event will begin|is not currently live|premieres in/, 'NOT_LIVE_YET', 400],
    [/has been removed|video unavailable|does not exist|not found|404|no longer available|content isn.?t available|deleted/, 'NOT_FOUND', 404],
    [/no video|there.?s no video|no media found|requested format is not available|no video formats/, 'NO_VIDEO', 404],
    [/unsupported url/, 'UNSUPPORTED_URL', 400],
    [/file is larger than max-filesize|max-filesize/, 'TOO_LARGE', 413],
    [/http error 429|too many requests/, 'RATE_LIMITED_UPSTREAM', 503],
    [/unable to connect|timed out|network is unreachable|connection reset|name or service not known|temporary failure in name resolution|proxy/, 'NETWORK', 502],
  ];
  for (const [re, code, status] of rules) if (re.test(s)) return new AppError(code, status);
  return new AppError('EXTRACT_FAILED', 500);
}

module.exports = { AppError, classifyYtdlpError };

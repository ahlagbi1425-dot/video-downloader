'use strict';
const config = require('./config');

const PLATFORMS = {
  youtube: { name: 'YouTube', hosts: ['youtube.com', 'youtu.be', 'youtube-nocookie.com'] },
  tiktok: { name: 'TikTok', hosts: ['tiktok.com'] },
  instagram: { name: 'Instagram', hosts: ['instagram.com', 'instagr.am'] },
  facebook: { name: 'Facebook', hosts: ['facebook.com', 'fb.watch', 'fb.com'] },
  x: { name: 'X (Twitter)', hosts: ['x.com', 'twitter.com'] },
};

function hostMatches(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}

/**
 * Validate and normalise a user-supplied URL. Only http(s) URLs on the
 * supported platforms are accepted (prevents SSRF / arbitrary fetching).
 */
function parseVideoUrl(input) {
  if (typeof input !== 'string') return { error: 'INVALID_URL' };
  let raw = input.trim();
  if (!raw || raw.length > 2048) return { error: 'INVALID_URL' };
  // Pull the first URL out of pasted share text ("Check this out https://...")
  const m = raw.match(/https?:\/\/[^\s<>"']+/i);
  if (m) raw = m[0];
  else if (!/^[a-z]+:\/\//i.test(raw)) raw = 'https://' + raw;

  let u;
  try {
    u = new URL(raw);
  } catch {
    return { error: 'INVALID_URL' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'INVALID_URL' };
  if (u.username || u.password || (u.port && u.port !== '443' && u.port !== '80')) {
    if (!config.testHosts.includes(u.hostname.toLowerCase())) return { error: 'INVALID_URL' };
  }
  const host = u.hostname.toLowerCase();
  for (const [id, p] of Object.entries(PLATFORMS)) {
    if (p.hosts.some((d) => hostMatches(host, d))) {
      u.protocol = 'https:';
      return { url: u.toString(), platform: id, platformName: p.name };
    }
  }
  if (config.testHosts.includes(host)) return { url: u.toString(), platform: 'test', platformName: 'Test' };
  return { error: 'UNSUPPORTED_PLATFORM' };
}

/** Build an official embed URL for previewing (loaded only when the user clicks). */
function embedUrl(platform, url, info) {
  try {
    const u = new URL(url);
    switch (platform) {
      case 'youtube':
        return info.id && /^[\w-]{6,20}$/.test(info.id) ? `https://www.youtube-nocookie.com/embed/${info.id}` : null;
      case 'tiktok':
        return info.id && /^\d+$/.test(String(info.id)) ? `https://www.tiktok.com/player/v1/${info.id}` : null;
      case 'instagram': {
        const mm = (info.webpage_url || url).match(/instagram\.com\/(?:[\w.]+\/)?(p|reel|reels|tv)\/([\w-]+)/);
        return mm ? `https://www.instagram.com/${mm[1] === 'reels' ? 'reel' : mm[1]}/${mm[2]}/embed` : null;
      }
      case 'facebook':
        return `https://www.facebook.com/plugins/video.php?show_text=false&href=${encodeURIComponent(info.webpage_url || u.toString())}`;
      case 'x': {
        const mm = (info.webpage_url || url).match(/status(?:es)?\/(\d+)/);
        return mm ? `https://platform.twitter.com/embed/Tweet.html?id=${mm[1]}&theme=dark` : null;
      }
      default:
        return null;
    }
  } catch {
    return null;
  }
}

module.exports = { PLATFORMS, parseVideoUrl, embedUrl };

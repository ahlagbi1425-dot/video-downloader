'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseVideoUrl, embedUrl } = require('../src/platforms');
const { buildOptions, publicOption } = require('../src/formats');
const { classifyYtdlpError } = require('../src/errors');

test('detects supported platforms', () => {
  const cases = {
    'https://www.tiktok.com/@user/video/7300000000000000000': 'tiktok',
    'https://vm.tiktok.com/ZMabc123/': 'tiktok',
    'https://youtu.be/dQw4w9WgXcQ': 'youtube',
    'https://m.youtube.com/watch?v=dQw4w9WgXcQ': 'youtube',
    'https://www.youtube.com/shorts/abcdefghijk': 'youtube',
    'https://www.instagram.com/reel/Cxyz123/': 'instagram',
    'https://fb.watch/abc/': 'facebook',
    'https://www.facebook.com/watch/?v=123': 'facebook',
    'https://x.com/user/status/123456': 'x',
    'https://twitter.com/user/status/123456': 'x',
    'youtube.com/watch?v=dQw4w9WgXcQ': 'youtube',
    'Look at this! https://x.com/a/status/1 cool': 'x',
  };
  for (const [url, p] of Object.entries(cases)) assert.equal(parseVideoUrl(url).platform, p, url);
});

test('rejects unsupported / dangerous URLs', () => {
  for (const u of ['https://evil.com', 'https://youtube.com.evil.com/x', 'file:///etc/passwd', 'ftp://youtube.com/a',
    'http://169.254.169.254/', 'https://user:pw@youtube.com/', 'https://youtube.com:8080/', '', null, 'a'.repeat(3000)]) {
    assert.ok(parseVideoUrl(u).error, String(u).slice(0, 40));
  }
});

test('embed urls', () => {
  assert.equal(embedUrl('youtube', 'https://youtu.be/dQw4w9WgXcQ', { id: 'dQw4w9WgXcQ' }), 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(embedUrl('x', 'https://x.com/a/status/42', {}), 'https://platform.twitter.com/embed/Tweet.html?id=42&theme=dark');
  assert.equal(embedUrl('instagram', 'https://www.instagram.com/reel/AbC_1/', {}), 'https://www.instagram.com/reel/AbC_1/embed');
});

test('builds options & prefers watermark-free formats', () => {
  const info = {
    duration: 10,
    formats: [
      { format_id: 'wm', format_note: 'watermarked', vcodec: 'h264', acodec: 'aac', height: 1024, width: 576, filesize: 100 },
      { format_id: 'clean', vcodec: 'h264', acodec: 'aac', height: 1024, width: 576, filesize: 90 },
      { format_id: 'clean540', vcodec: 'h264', acodec: 'aac', height: 540, width: 304, filesize: 50 },
    ],
  };
  const { options, watermark } = buildOptions(info);
  assert.equal(watermark, 'removed');
  assert.equal(options[0].id, 'best');
  assert.match(options[0].args.join(' '), /format_note!\*=watermark/);
  assert.ok(options.find((o) => o.id === 'h540'));
  assert.ok(options.find((o) => o.id === 'mp3'));
  assert.equal(publicOption(options[0]).args, undefined);
});

test('separate audio/video => 2 parts and m4a option', () => {
  const info = {
    duration: 60,
    formats: [
      { format_id: '137', vcodec: 'avc1', acodec: 'none', height: 1080, tbr: 4000 },
      { format_id: '22', vcodec: 'avc1', acodec: 'none', height: 720, tbr: 2000 },
      { format_id: '140', vcodec: 'none', acodec: 'mp4a', ext: 'm4a', abr: 128, tbr: 128 },
    ],
  };
  const { options } = buildOptions(info);
  assert.equal(options[0].label, '1080p');
  assert.equal(options[0].parts, 2);
  assert.ok(options[0].filesize > 0);
  assert.ok(options.find((o) => o.id === 'm4a'));
});

test('classifies errors', () => {
  assert.equal(classifyYtdlpError('ERROR: [youtube] x: Private video').code, 'PRIVATE');
  assert.equal(classifyYtdlpError('ERROR: Sign in to confirm you’re not a bot').code, 'BOT_CHECK');
  assert.equal(classifyYtdlpError('ERROR: Video unavailable').code, 'NOT_FOUND');
  assert.equal(classifyYtdlpError('ERROR: This video is DRM protected').code, 'DRM');
  assert.equal(classifyYtdlpError('weird').code, 'EXTRACT_FAILED');
});

test('labels and selects H.264 so files play on every device', () => {
  const info = {
    duration: 60,
    formats: [
      { format_id: 'av1', vcodec: 'av01.0.12M.08', acodec: 'none', height: 2160, width: 3840, tbr: 9000 },
      { format_id: 'vp9', vcodec: 'vp09.00.40.08', acodec: 'none', height: 1440, width: 2560, tbr: 6000 },
      { format_id: 'avc1080', vcodec: 'avc1.640028', acodec: 'none', height: 1080, width: 1920, tbr: 4000 },
      { format_id: 'avc720', vcodec: 'avc1.4d401f', acodec: 'none', height: 720, width: 1280, tbr: 2000 },
      { format_id: 'aud', vcodec: 'none', acodec: 'mp4a.40.2', ext: 'm4a', abr: 128 },
    ],
  };
  const { options } = buildOptions(info);
  assert.equal(options[0].label, '1080p');
  for (const o of options.filter((x) => x.kind === 'video')) assert.match(o.args.join(' '), /vcodec:h264/, o.id);
  assert.ok(!options.find((o) => o.id === 'h2160' || o.id === 'h1440'));
});

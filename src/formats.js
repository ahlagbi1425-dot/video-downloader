'use strict';

/**
 * Turn yt-dlp's raw format list into a short list of user-facing options.
 * Each option keeps its yt-dlp selector server-side; the client only sees ids.
 */

const isWatermarked = (f) => /watermark/i.test(`${f.format_note || ''} ${f.format_id || ''}`);
const hasVideo = (f) => f.vcodec !== 'none' && (f.vcodec || f.height || f.width || f.ext === 'mp4');
const hasAudio = (f) => f.acodec !== 'none'; // undefined = unknown, assume present
// H.264 plays on every phone, PC and the iPhone Photos app; VP9/AV1 often don't.
const isCompat = (f) => !f.vcodec || /^(avc|h264)/i.test(f.vcodec);
const COMPAT_SORT = ['-S', 'vcodec:h264,acodec:m4a,ext'];

function qualityLabel(h) {
  if (h >= 4320) return '8K';
  if (h >= 2160) return '4K';
  if (h >= 1440) return '2K';
  return `${h}p`;
}

function buildOptions(info) {
  const dur = info.duration || 0;
  const size = (f) => (f ? f.filesize || f.filesize_approx || (f.tbr && dur ? Math.round(f.tbr * dur * 125) : 0) : 0);
  const formats = (info.formats && info.formats.length ? info.formats : [info]).filter(
    (f) => f && !f.has_drm && f.protocol !== 'mhtml' && !/storyboard/i.test(f.format_note || '')
  );

  const anyClean = formats.some((f) => hasVideo(f) && !isWatermarked(f));
  const anyWatermarked = formats.some((f) => hasVideo(f) && isWatermarked(f));
  // Prefer the platform's own clean (no-watermark) stream when it exposes one.
  const wmFilter = anyClean && anyWatermarked ? '[format_note!*=watermark]' : '';
  const allVideo = formats.filter((f) => hasVideo(f) && (!wmFilter || !isWatermarked(f)));
  // List only qualities we can deliver as H.264 when the platform offers H.264 at all,
  // so the label always matches the file the user actually gets.
  const compat = allVideo.filter(isCompat);
  const pool = compat.length ? compat : allVideo;

  const audios = formats.filter((f) => f.vcodec === 'none' && f.acodec !== 'none');
  const bestAudio = audios.sort((a, b) => (b.abr || b.tbr || 0) - (a.abr || a.tbr || 0))[0];
  const separateAudio = Boolean(bestAudio);

  // label by the short side so vertical 720x1280 shows as 720p
  const short = (f) => (f.width && f.height ? Math.min(f.width, f.height) : f.height || 0);
  const labelFor = (h) => { const f = pool.find((x) => x.height === h); return qualityLabel(f ? short(f) : h); };
  const heights = [...new Set(pool.map((f) => f.height || 0).filter((h) => h > 0))]
    .sort((a, b) => b - a);

  const options = [];
  const maxH = heights[0];

  const estimate = (h) => {
    const cands = pool.filter((f) => !h || f.height === h).sort((a, b) => size(b) - size(a) || (b.tbr || 0) - (a.tbr || 0));
    const v = cands[0];
    if (!v) return 0;
    return size(v) + (!hasAudio(v) && bestAudio ? size(bestAudio) : 0);
  };
  const partsFor = (h) => {
    const v = pool.find((f) => !h || f.height === h);
    return v && !hasAudio(v) && separateAudio ? 2 : 1;
  };

  // 1) Best quality, no re-encoding, H.264 preferred so it opens on any device
  options.push({
    id: 'best',
    kind: 'video',
    label: maxH ? labelFor(maxH) : 'HD',
    ext: 'mp4',
    original: true,
    height: maxH || null,
    filesize: estimate(maxH) || null,
    parts: partsFor(maxH),
    args: ['-f', `bv*${wmFilter}+ba/b${wmFilter}/bv*+ba/b`, ...COMPAT_SORT, '--merge-output-format', 'mp4'],
  });

  // 2) Specific resolutions, preferring H.264/AAC for best phone compatibility
  for (const h of heights.slice(0, 7)) {
    if (h === maxH) continue;
    if (h < 144) continue;
    options.push({
      id: `h${h}`,
      kind: 'video',
      label: labelFor(h),
      ext: 'mp4',
      height: h,
      filesize: estimate(h) || null,
      parts: partsFor(h),
      args: [
        '-f', `bv*[height<=${h}]${wmFilter}+ba/b[height<=${h}]${wmFilter}/b[height<=${h}]/b`,
        ...COMPAT_SORT,
        '--merge-output-format', 'mp4',
      ],
    });
  }

  // 3) Audio only
  if (separateAudio || formats.some(hasAudio)) {
    options.push({
      id: 'mp3',
      kind: 'audio',
      label: 'MP3',
      ext: 'mp3',
      filesize: bestAudio ? size(bestAudio) || null : null,
      parts: 1,
      args: ['-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '0'],
    });
    if (audios.some((a) => a.ext === 'm4a')) {
      options.push({
        id: 'm4a',
        kind: 'audio',
        label: 'M4A',
        ext: 'm4a',
        original: true,
        filesize: size(audios.find((a) => a.ext === 'm4a')) || null,
        parts: 1,
        args: ['-f', 'ba[ext=m4a]/ba', '-x', '--audio-format', 'm4a'],
      });
    }
  }

  return {
    options,
    watermark: anyWatermarked ? (anyClean ? 'removed' : 'present') : 'none',
  };
}

/** Strip server-only fields before sending to the browser. */
function publicOption(o) {
  const { args, parts, ...rest } = o;
  return rest;
}

module.exports = { buildOptions, publicOption };

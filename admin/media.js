// Client-side image/video processing, poster capture, filename generation, and WCAG contrast helpers.
import { validatePath } from './store.js';

export const MAX_IMAGE_LONG_SIDE = 2000;
export const WEBP_QUALITY = 0.86;
export const VIDEO_WARN_BYTES = 25 * 1024 * 1024;
export const VIDEO_BLOCK_BYTES = 95 * 1024 * 1024;

const RASTER_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'avif']);
const PASSTHROUGH_IMAGE_EXTS = new Set(['svg', 'gif']);
const VIDEO_EXTS = new Set(['mp4', 'webm']);
const VIDEO_RATIO_CANDIDATES = [
  ['9:16', 9 / 16],
  ['4:5', 4 / 5],
  ['1:1', 1],
  ['16:9', 16 / 9],
];

// ---------------------------------------------------------------------------
// WCAG contrast helpers
// ---------------------------------------------------------------------------

export function parseHex(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function normalizeHex(input) {
  const s = String(input || '').trim();
  const short = /^#?([0-9a-f]{3})$/i.exec(s);
  if (short) {
    const [r, g, b] = short[1];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const full = /^#?([0-9a-f]{6})$/i.exec(s);
  if (full) return `#${full[1]}`.toUpperCase();
  return null;
}

export function relativeLuminance(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  if (l1 == null || l2 == null) return null;
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

// ---------------------------------------------------------------------------
// Filename & asset path helpers
// ---------------------------------------------------------------------------

function randomToken(len = 6) {
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

export function formatMB(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} ميجابايت`;
}

/** Generate `uploads/<slug>-<6 random>.<ext>` using ASCII lowercase only. */
export function generateUploadPath(fileName, ext, fallbackSlug = 'media') {
  const cleanExt = String(ext || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const rawName = String(fileName || '');
  const dot = rawName.lastIndexOf('.');
  const stem = dot > 0 ? rawName.slice(0, dot) : rawName;
  let slug = stem
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) {
    slug = String(fallbackSlug || 'media').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'media';
  }
  const suffix = `-${randomToken(6)}.${cleanExt}`;
  slug = slug.slice(0, Math.max(1, 100 - suffix.length)).replace(/-+$/g, '') || 'media';
  return validatePath(`uploads/${slug}${suffix}`);
}

/** Resolve any site.json asset path for use inside /admin/. */
export function resolveAdminAsset(path, previewAssets = {}) {
  const s = String(path || '').trim();
  if (!s) return '';
  if (previewAssets && previewAssets[s]) return previewAssets[s];
  if (/^(https?:|blob:|data:)/i.test(s)) return s;
  const clean = s.replace(/^\.?\//, '');
  return clean.startsWith('/') ? clean : `../${clean}`;
}

// ---------------------------------------------------------------------------
// Image processing
// ---------------------------------------------------------------------------

function detectImageExtension(file) {
  const name = String(file?.name || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const extFromName = dot >= 0 ? name.slice(dot + 1) : '';
  const mimeMap = {
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/webp': 'webp',
    'image/avif': 'avif',
    'image/gif': 'gif',
    'image/svg+xml': 'svg',
  };
  const ext = extFromName || mimeMap[file?.type] || '';
  if (ext === 'jpeg') return 'jpg';
  if (RASTER_EXTS.has(ext) || PASSTHROUGH_IMAGE_EXTS.has(ext)) return ext;
  return mimeMap[file?.type] || '';
}

function loadImageElement(src, { crossOrigin } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image_load_failed'));
    img.src = src;
  });
}

async function svgDimensions(file) {
  try {
    const text = await file.text();
    const vb = /viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(text);
    if (vb) {
      const w = parseFloat(vb[1]);
      const h = parseFloat(vb[2]);
      if (w > 0 && h > 0) return { width: w, height: h };
    }
  } catch { /* ignore */ }
  return null;
}

function canvasToWebpBlob(canvas, quality = WEBP_QUALITY) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('webp_encode_failed'));
      },
      'image/webp',
      quality
    );
  });
}

/**
 * Process an uploaded image file:
 * - SVG and GIF are preserved untouched.
 * - Raster images are resized to max 2000px on the long side and encoded to WebP q0.86 (keeping alpha).
 */
export async function processImageFile(file, fallbackSlug = 'image') {
  const ext = detectImageExtension(file);
  if (!ext) {
    throw new Error('صيغة الصورة غير مدعومة. الصيغ المسموحة: PNG وJPG وWebP وAVIF وGIF وSVG.');
  }

  if (PASSTHROUGH_IMAGE_EXTS.has(ext)) {
    const path = generateUploadPath(file.name, ext, fallbackSlug);
    let width = 0;
    let height = 0;
    if (ext === 'svg') {
      const dims = await svgDimensions(file);
      if (dims) {
        width = dims.width;
        height = dims.height;
      }
    }
    if (!width || !height) {
      const tmpUrl = URL.createObjectURL(file);
      try {
        const img = await loadImageElement(tmpUrl);
        width = img.naturalWidth || 1;
        height = img.naturalHeight || 1;
      } catch {
        width = 1;
        height = 1;
      } finally {
        URL.revokeObjectURL(tmpUrl);
      }
    }
    return {
      path,
      blob: file,
      width,
      height,
      ratio: Number((width / height).toFixed(3)) || 1,
    };
  }

  let bitmap = null;
  let imgEl = null;
  let tmpUrl = null;
  let srcWidth = 0;
  let srcHeight = 0;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file);
        srcWidth = bitmap.width;
        srcHeight = bitmap.height;
      } catch {
        bitmap = null;
      }
    }
    if (!bitmap) {
      tmpUrl = URL.createObjectURL(file);
      imgEl = await loadImageElement(tmpUrl);
      srcWidth = imgEl.naturalWidth;
      srcHeight = imgEl.naturalHeight;
    }

    if (!srcWidth || !srcHeight) throw new Error('تعذّر قراءة أبعاد الصورة.');

    const longSide = Math.max(srcWidth, srcHeight);
    const scale = longSide > MAX_IMAGE_LONG_SIDE ? MAX_IMAGE_LONG_SIDE / longSide : 1;
    const width = Math.max(1, Math.round(srcWidth * scale));
    const height = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: true });
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap || imgEl, 0, 0, width, height);

    const blob = await canvasToWebpBlob(canvas, WEBP_QUALITY);
    const path = generateUploadPath(file.name, 'webp', fallbackSlug);
    return {
      path,
      blob,
      width,
      height,
      ratio: Number((width / height).toFixed(3)) || 1,
    };
  } finally {
    if (bitmap) bitmap.close();
    if (tmpUrl) URL.revokeObjectURL(tmpUrl);
  }
}

export async function measureImageUrl(url) {
  const img = await loadImageElement(url);
  const width = img.naturalWidth || 1;
  const height = img.naturalHeight || 1;
  return {
    width,
    height,
    ratio: Number((width / height).toFixed(3)) || 1,
  };
}

// ---------------------------------------------------------------------------
// Video processing & poster capture
// ---------------------------------------------------------------------------

export function detectNearestVideoRatio(width, height) {
  if (!width || !height) return '9:16';
  const actual = width / height;
  let best = '9:16';
  let minDiff = Infinity;
  for (const [label, target] of VIDEO_RATIO_CANDIDATES) {
    const diff = Math.abs(Math.log(actual / target));
    if (diff < minDiff) {
      minDiff = diff;
      best = label;
    }
  }
  return best;
}

function captureFrameFromVideo(src, { crossOrigin, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    if (crossOrigin) video.crossOrigin = crossOrigin;

    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
    };
    const fail = (reason) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(reason));
    };
    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const timer = setTimeout(() => fail('timeout'), timeoutMs);

    video.addEventListener('error', () => fail('load_error'), { once: true });

    video.addEventListener('loadedmetadata', () => {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const dur = Number.isFinite(video.duration) ? video.duration : 0;
      const targetTime = dur >= 1.2 ? 1.0 : dur > 0 ? Math.max(0.05, dur * 0.35) : 0;

      const grab = async () => {
        if (!video.videoWidth || !video.videoHeight) {
          finish({ width: vw || 0, height: vh || 0, posterBlob: null, corsBlocked: false });
          return;
        }
        const longSide = Math.max(video.videoWidth, video.videoHeight);
        const scale = longSide > MAX_IMAGE_LONG_SIDE ? MAX_IMAGE_LONG_SIDE / longSide : 1;
        const w = Math.max(1, Math.round(video.videoWidth * scale));
        const h = Math.max(1, Math.round(video.videoHeight * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        try {
          const ctx = canvas.getContext('2d');
          ctx.drawImage(video, 0, 0, w, h);
          const posterBlob = await canvasToWebpBlob(canvas, WEBP_QUALITY);
          finish({ width: video.videoWidth, height: video.videoHeight, posterBlob, corsBlocked: false });
        } catch {
          finish({ width: video.videoWidth, height: video.videoHeight, posterBlob: null, corsBlocked: true });
        }
      };

      if (targetTime > 0 && video.seekable && video.seekable.length > 0) {
        video.addEventListener('seeked', grab, { once: true });
        try {
          video.currentTime = targetTime;
        } catch {
          video.addEventListener('loadeddata', grab, { once: true });
        }
      } else if (video.readyState >= 2) {
        grab();
      } else {
        video.addEventListener('loadeddata', () => {
          if (targetTime > 0) {
            video.addEventListener('seeked', grab, { once: true });
            try { video.currentTime = targetTime; } catch { grab(); }
          } else {
            grab();
          }
        }, { once: true });
      }
    }, { once: true });

    video.src = src;
    video.load();
  });
}

function readVideoMetadataOnly(src, timeoutMs = 6000) {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';
    let settled = false;
    const done = (dims) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeAttribute('src');
      video.load();
      resolve(dims);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    video.addEventListener('loadedmetadata', () => {
      done(video.videoWidth && video.videoHeight ? { width: video.videoWidth, height: video.videoHeight } : null);
    }, { once: true });
    video.addEventListener('error', () => done(null), { once: true });
    video.src = src;
    video.load();
  });
}

function detectVideoExtension(file) {
  const name = String(file?.name || '').toLowerCase();
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1) : '';
  if (VIDEO_EXTS.has(ext)) return ext;
  if (file?.type === 'video/mp4') return 'mp4';
  if (file?.type === 'video/webm') return 'webm';
  return '';
}

/**
 * Process an uploaded MP4/WebM video file:
 * - Blocks > 95 MB, warns > 25 MB.
 * - Detects nearest ratio and auto-captures ~1s poster frame to WebP.
 */
export async function processVideoFile(file, fallbackSlug = 'video') {
  const ext = detectVideoExtension(file);
  if (!ext) {
    throw new Error('صيغة الفيديو غير مدعومة. يُسمح بملفات MP4 أو WebM فقط.');
  }
  if (file.size > VIDEO_BLOCK_BYTES) {
    throw new Error(`حجم الفيديو (${formatMB(file.size)}) يتجاوز الحد الأقصى المسموح به (95 ميجابايت).`);
  }

  const sizeWarning = file.size > VIDEO_WARN_BYTES
    ? `تنبيه: حجم الفيديو (${formatMB(file.size)}) كبير نسبيًا (أكثر من 25 ميجابايت)، وقد يستغرق الرفع والتشغيل وقتًا أطول.`
    : '';

  const videoPath = generateUploadPath(file.name, ext, fallbackSlug);
  const tmpUrl = URL.createObjectURL(file);
  let ratio = '9:16';
  let posterPath = '';
  let posterBlob = null;

  try {
    const captured = await captureFrameFromVideo(tmpUrl);
    if (captured.width && captured.height) {
      ratio = detectNearestVideoRatio(captured.width, captured.height);
    }
    if (captured.posterBlob) {
      posterBlob = captured.posterBlob;
      posterPath = generateUploadPath(file.name, 'webp', `${fallbackSlug}-poster`);
    }
  } catch {
    const dims = await readVideoMetadataOnly(tmpUrl);
    if (dims) ratio = detectNearestVideoRatio(dims.width, dims.height);
  } finally {
    URL.revokeObjectURL(tmpUrl);
  }

  return {
    videoPath,
    videoBlob: file,
    ratio,
    posterPath,
    posterBlob,
    sizeWarning,
  };
}

/**
 * Probe a video URL (external https:// or same-origin path) for ratio + ~1s poster capture.
 * Detects CORS blocks so the UI can ask for a manual poster.
 */
export async function probeVideoSource(url, fallbackSlug = 'video-poster') {
  const isExternal = /^https?:/i.test(url);
  try {
    const captured = await captureFrameFromVideo(url, isExternal ? { crossOrigin: 'anonymous' } : {});
    const ratio = captured.width && captured.height ? detectNearestVideoRatio(captured.width, captured.height) : null;
    if (captured.corsBlocked) {
      return { ratio, posterBlob: null, posterPath: '', corsBlocked: true };
    }
    if (captured.posterBlob) {
      return {
        ratio,
        posterBlob: captured.posterBlob,
        posterPath: generateUploadPath(fallbackSlug, 'webp', fallbackSlug),
        corsBlocked: false,
      };
    }
    return { ratio, posterBlob: null, posterPath: '', corsBlocked: false };
  } catch {
    const dims = await readVideoMetadataOnly(url);
    return {
      ratio: dims ? detectNearestVideoRatio(dims.width, dims.height) : null,
      posterBlob: null,
      posterPath: '',
      corsBlocked: isExternal,
    };
  }
}

// ---------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------

const FONT_WEIGHT_WORDS = [
  [/extra[-_ ]?light|ultra[-_ ]?light/i, 200], [/thin|hairline/i, 100], [/semi[-_ ]?bold|demi[-_ ]?bold|demi/i, 600], [/extra[-_ ]?bold|ultra[-_ ]?bold/i, 800],
  [/black|heavy/i, 900], [/bold/i, 700], [/medium/i, 500], [/light/i, 300], [/regular|normal|book/i, 400],
];

/** Checks that the browser can use the font and reads its name and weight from the file name. */
export async function processFontFile(file) {
  const ext = /\.(woff2|woff|ttf|otf)$/i.exec(file.name)?.[1].toLowerCase();
  if (!ext) throw new Error('صيغة الخط غير مدعومة. ارفع ملف TTF أو OTF أو WOFF2 أو WOFF.');
  if (file.size > 10 * 1024 * 1024) throw new Error('ملف الخط أكبر من 10 ميجابايت.');
  try {
    await new FontFace('upload-check', await file.arrayBuffer()).load();
  } catch {
    throw new Error('ملف الخط تالف أو غير صالح.');
  }
  const stem = file.name.replace(/\.[^.]+$/, '');
  const [pattern, weight] = FONT_WEIGHT_WORDS.find(([re]) => re.test(stem)) || [null, 400];
  const name = (pattern ? stem.replace(pattern, '') : stem).replace(/[-_\s]+/g, ' ').replace(/["'\\]/g, '').trim() || 'خط خاص';
  return { path: generateUploadPath(file.name, ext, 'font'), name, weight };
}

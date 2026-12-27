import { asset } from './dom.js';

export function loadImage(src) {
  const img = new Image();
  if (/^https?:/.test(src)) img.crossOrigin = 'anonymous';
  img.src = src;
  return img.decode().then(() => img);
}

/** Card colour that keeps a logo readable: white, or the site's dark colour behind a pale logo.
 *  A picture without transparency brings its own background, so its edge colour is used. */
export function cardFor(img) {
  const size = 48, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, size, size);
  const { data } = g.getImageData(0, 0, size, size);
  let alpha = 0, light = 0;
  for (let i = 0; i < data.length; i += 4) {
    alpha += data[i + 3];
    light += (data[i] * .2126 + data[i + 1] * .7152 + data[i + 2] * .0722) * data[i + 3];
  }
  if (alpha > size * size * 255 * .97) return { color: `rgb(${data[0]},${data[1]},${data[2]})`, clear: false };
  const pale = alpha > 0 && light / alpha > 185;
  return { color: pale ? getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() : '#ffffff', clear: true };
}

/** Colours `el` to suit the logo at `src`. Images the browser may not read keep the default card. */
const colors = new Map();
export function matchCard(el, src) {
  if (!colors.has(src)) colors.set(src, loadImage(asset(src)).then(img => cardFor(img).color).catch(() => ''));
  colors.get(src).then(color => { el.style.background = color; });
}

/** The logo centred on its card, as a canvas in the card's shape. */
export function drawCard(img, width, height, density = 2) {
  const { color, clear } = cardFor(img), room = clear ? .76 : 1;
  const iw = img.naturalWidth || 300, ih = img.naturalHeight || 300, k = Math.min(width / iw, height / ih) * room;
  const canvas = document.createElement('canvas');
  canvas.width = width * density; canvas.height = height * density;
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.fillStyle = color;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(density, density);
  g.drawImage(img, (width - iw * k) / 2, (height - ih * k) / 2, iw * k, ih * k);
  return canvas;
}

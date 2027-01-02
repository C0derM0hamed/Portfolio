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

const luminance = rgb => {
  const [r, g, b] = rgb.map(v => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return r * .2126 + g * .7152 + b * .0722;
};
const contrast = (a, b) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
const themeBg = () => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();

/** Brightness behind `el`: its section's background, or the page colour when the section has none. */
function lightBehind(el) {
  const g = document.createElement('canvas').getContext('2d');
  for (const color of [themeBg(), getComputedStyle(el.closest('.section')).backgroundColor]) { g.fillStyle = color; g.fillRect(0, 0, 1, 1); }
  return luminance([...g.getImageData(0, 0, 1, 1).data].slice(0, 3));
}

/** A partner logo: transparent or with its own background, how bright it is, and whether it touches its edges. */
function inspect(img) {
  const size = 64, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, size, size);
  const { data } = g.getImageData(0, 0, size, size), sum = [0, 0, 0];
  let alpha = 0, tight = false;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3], x = (i / 4) % size, y = Math.floor(i / 4 / size);
    alpha += a;
    for (let c = 0; c < 3; c++) sum[c] += data[i + c] * a;
    if (a > 40 && (x < 2 || y < 2 || x > size - 3 || y > size - 3)) tight = true;
  }
  const light = luminance(sum.map(v => v / (alpha || 1)));
  return { clear: alpha < size * size * 255 * .97, light, pale: light > .5, tight };
}

/** Shows a partner logo as it was uploaded. A picture with its own background fills its card untouched. A
 *  transparent one gets only the colour chosen in the dashboard (its own, else the one for white or coloured
 *  logos); with no choice nothing is added, unless the logo would be invisible on the section. */
export async function dressPartner(el, { src, bg }, { paleBg, colorBg }) {
  const info = await loadImage(asset(src)).then(inspect).catch(() => null);
  if (!info) { el.style.background = bg || ''; return; }
  if (!info.clear) return;
  let color = bg || (info.pale ? paleBg : colorBg);
  if (!color && contrast(info.light, lightBehind(el)) < 1.8) color = info.pale ? themeBg() : '#ffffff';
  el.style.background = color || '';
  el.classList.toggle('tight', info.tight);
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

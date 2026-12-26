import { $, $$, h, asset, draggable, whileVisible, REDUCED } from './dom.js';
import { openPlayer } from './dialogs.js';
import { crumpleInBackground } from './crumple.js';

const FRAMES = 12, SPEED = REDUCED ? 0 : 95, UNFOLD = 30; // px/s, frames/s
const SIZES = { '9:16': [235.1, 419.1, 25.1], '4:5': [320, 400, 25], '1:1': [390, 390, 28], '16:9': [671.4, 377.4, 40.3] };
const scale = () => innerWidth < 640 ? .68 : innerWidth < 1100 ? .85 : 1;
const clock = length => { const s = Math.round(length); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

function loadImage(src) {
  const img = new Image();
  if (/^https?:/.test(src)) img.crossOrigin = 'anonymous';
  img.src = src;
  return img.decode().then(() => img);
}
/** Stand-in poster for a clip without one. */
function blankPoster(w, hgt) {
  const canvas = h('canvas', { width: w, height: hgt }), g = canvas.getContext('2d'), css = getComputedStyle(document.documentElement);
  const fill = g.createLinearGradient(0, 0, w, hgt);
  fill.addColorStop(0, css.getPropertyValue('--primary').trim()); fill.addColorStop(1, css.getPropertyValue('--orbit-glow').trim());
  g.fillStyle = fill; g.fillRect(0, 0, w, hgt);
  return canvas;
}
/** Crop to the card's shape, as object-fit: cover does for the video. */
function cover(img, w, hgt) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, k = Math.max(w / iw, hgt / ih);
  const canvas = h('canvas', { width: w * 2, height: hgt * 2 });
  canvas.getContext('2d').drawImage(img, w - iw * k, hgt - ih * k, iw * k * 2, ih * k * 2);
  return canvas;
}

/** Crumpled drafts drift past; the one in focus unfolds and plays. */
export function startReel({ items, playLabel = 'تشغيل' }) {
  const reel = $('.reel');
  if (!reel) return;
  const track = $('.reel-track', reel);
  const videos = items.map((v, i) => ({ ...v, i, size: SIZES[v.ratio] || SIZES['9:16'] }));
  let cards = [], setWidth = 0, x = 0, speed = 0, hover = null, lastWidth = 0;

  const dress = card => {
    const { video: v, paper, time } = card;
    paper.classList.toggle('flat', !!v.failed);
    paper.classList.toggle('ready', !!v.sprite || !!v.failed);
    const image = v.sprite || (v.failed && v.poster && asset(v.poster));
    paper.style.backgroundImage = image ? `url("${image.replace(/["\\\n]/g, encodeURIComponent)}")` : v.failed ? 'var(--warm)' : '';
    if (v.duration) time.textContent = clock(v.duration);
  };
  const makeCard = (video, clone) => {
    const [w, hgt, pad] = video.size;
    const paper = h('span', { class: 'clip-paper' }), time = h('time'), media = h('video', { loop: true, playsinline: true, preload: 'none', tabindex: -1 });
    media.muted = true;
    const el = h('button', { class: 'clip', type: 'button', 'data-cursor': playLabel, vars: { '--w': w, '--h': hgt, '--pad': pad, '--frames': FRAMES, '--frame': FRAMES - 1 }, ...(clone ? { tabindex: -1, 'aria-hidden': 'true' } : { 'aria-label': `تشغيل فيديو ${video.title}` }) },
      paper, media, h('span', { class: 'clip-title' }, video.title, time));
    const card = { el, video, paper, time, media, frame: FRAMES - 1, shown: -1 };
    el.addEventListener('pointerenter', e => { if (e.pointerType !== 'touch') hover = card; });
    el.addEventListener('focus', () => { hover = card; });
    el.addEventListener('blur', () => { hover = null; });
    el.addEventListener('click', () => { if (!drag.moved()) { stop(card); openPlayer(video); } });
    dress(card);
    return card;
  };
  const build = () => {
    if (innerWidth === lastWidth) return; // mobile browsers fire resize while scrolling
    lastWidth = innerWidth;
    hover = null;
    track.style.setProperty('--k', scale());
    cards = videos.map(v => makeCard(v, false));
    track.replaceChildren(...cards.map(c => c.el));
    setWidth = track.scrollWidth + 18 * scale();
    for (let n = Math.ceil(innerWidth * 2 / setWidth); n > 0; n--) {
      const copies = videos.map(v => makeCard(v, true));
      track.append(...copies.map(c => c.el));
      cards.push(...copies);
    }
  };
  const stop = card => { card.media.pause(); card.el.classList.remove('playing'); };
  const play = card => {
    if (card.el.classList.contains('playing') || card.starting) return;
    if (!card.media.src) card.media.src = asset(card.video.src);
    card.starting = true;
    card.media.play().then(() => { if (card.active) card.el.classList.add('playing'); else card.media.pause(); }).catch(() => {}).finally(() => { card.starting = false; });
  };
  const drag = draggable(reel, { move: dx => { x += dx; } });
  reel.addEventListener('pointerleave', () => { hover = null; });
  build();
  addEventListener('resize', build);

  // the paper is folded in the background from the start, so it is ready before anyone scrolls here
  videos.forEach(async v => {
    const [width, height, pad] = v.size;
    try {
      const image = v.poster ? await loadImage(asset(v.poster)) : blankPoster(width, height);
      v.sprite = await crumpleInBackground(cover(image, width, height), { width, height, pad, frames: FRAMES, seed: v.i + 1 });
      await loadImage(v.sprite); // decode before swapping, so nothing flashes
    } catch (error) { v.failed = true; console.warn('Crumple effect skipped for', v.title, error); }
    cards.filter(c => c.video === v).forEach(dress);
  });
  new IntersectionObserver(([entry], io) => {
    if (!entry.isIntersecting) return;
    io.disconnect();
    videos.filter(v => v.src).forEach(v => {
      const probe = h('video', { preload: 'metadata', src: asset(v.src) });
      probe.addEventListener('loadedmetadata', () => { if (isFinite(probe.duration)) { v.duration = probe.duration; cards.filter(c => c.video === v).forEach(dress); } probe.removeAttribute('src'); probe.load(); }, { once: true });
    });
  }, { rootMargin: '400px' }).observe(reel);

  whileVisible(reel, dt => {
    speed += ((hover || drag.active() ? 0 : SPEED) - speed) * Math.min(1, dt * 4);
    if (!drag.active()) x -= speed * dt;
    x = ((x % setWidth) - setWidth) % setWidth;
    track.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;

    let active = hover;
    if (!active) {
      let best = Infinity;
      for (const card of cards) {
        const distance = Math.abs(card.el.offsetLeft + card.el.offsetWidth / 2 + x - reel.scrollLeft - innerWidth / 2);
        if (distance < best) { best = distance; active = card; }
      }
    }
    const busy = !!$('.player');
    for (const card of cards) {
      card.active = card === active && !busy;
      const goal = card === active ? 0 : FRAMES - 1, gap = goal - card.frame;
      card.frame += Math.sign(gap) * Math.min(Math.abs(gap), dt * UNFOLD);
      const frame = Math.round(card.frame);
      if (frame !== card.shown) { card.el.style.setProperty('--frame', frame); card.shown = frame; }
      card.el.classList.toggle('on', card === active);
      if (card.active && frame === 0 && !REDUCED) play(card); else if (card.el.classList.contains('playing')) stop(card);
    }
  });
}

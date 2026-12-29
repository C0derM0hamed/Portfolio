import { $, h, icon, asset, two, lockScroll, REDUCED } from './dom.js';
import { enter } from './motion.js';
import { cardFor, loadImage, matchCard } from './logo-card.js';

/** Full-screen dialog shell: focus trap, Escape, focus return. */
export function openDialog(el, { onClose, onKey, open = 500, shut = 380 } = {}) {
  const backdrop = h('div', { class: 'backdrop' });
  el.prepend(backdrop);
  const before = document.activeElement;
  const close = () => {
    removeEventListener('keydown', keys, true);
    const done = () => { el.remove(); lockScroll(false); onClose?.(); before?.focus?.({ preventScroll: true }); };
    if (REDUCED) done(); else el.animate([{}, { opacity: 0 }], { duration: shut, easing: 'ease' }).onfinish = done;
  };
  const keys = e => {
    if (e.key === 'Escape') { e.preventDefault(); return close(); }
    if (e.key === 'Tab') {
      const items = [...el.querySelectorAll('button,video')].filter(b => b.offsetParent !== null && !b.disabled), first = items[0], last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
    onKey?.(e);
  };
  addEventListener('keydown', keys, true);
  document.body.append(el);
  lockScroll(true);
  enter(backdrop, { opacity: 0 }, { duration: open, easing: 'ease' });
  $('[data-close]', el).focus({ preventScroll: true });
  $('[data-close]', el).addEventListener('click', close);
  return close;
}

export function openGallery(projects, project, image, nextLabel) {
  const number = h('b', { class: 'num-text' }), title = h('h3'), category = h('span', { class: 'latin-label' }), count = h('span', { class: 'gallery-count', 'aria-live': 'polite' });
  const picture = h('img', { fetchpriority: 'high', draggable: 'false' }), thumbs = h('div', { class: 'thumbs' });
  const round = (id, label, props) => h('button', { class: 'round', type: 'button', 'aria-label': label, ...props }, icon(id));
  const frame = h('div', { class: 'gallery-frame' }, picture);

  const show = direction => {
    const p = projects[project], n = p.images.length;
    count.textContent = `${two(image + 1)} / ${two(n)}`;
    const src = picture.src = asset(p.images[image].src);
    picture.style.cssText = '';
    // a logo on a transparent background gets a card it can be read on
    loadImage(src).then(img => { const card = cardFor(img); if (card.clear && picture.getAttribute('src') === src) picture.style.cssText = `background:${card.color};padding:clamp(18px,5vw,70px)`; }).catch(() => {});
    picture.alt = `${p.title} — صورة ${image + 1}`;
    [...thumbs.children].forEach((t, i) => t.classList.toggle('on', i === image));
    thumbs.children[image]?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: REDUCED ? 'auto' : 'smooth' });
    enter(picture, { opacity: 0, transform: direction ? `translateX(${direction * -70}px) scale(.97)` : 'scale(.94)' }, { duration: direction ? 750 : 900 });
  };
  const load = () => {
    const p = projects[project];
    enter(title.closest('.gallery-meta'), { opacity: 0, transform: 'translateY(16px)' }, { duration: 700 });
    number.textContent = two(project + 1); title.textContent = p.title; category.textContent = p.categoryEn || '';
    thumbs.replaceChildren(...p.images.map((img, i) => h('button', { type: 'button', 'aria-label': `صورة ${i + 1}`, onclick: () => { const d = i > image ? 1 : -1; image = i; show(d); } }, h('img', { fetchpriority: 'low', src: asset(img.src), alt: '' }))));
    [...thumbs.children].forEach((t, i) => matchCard(t, p.images[i].src));
  };
  const step = d => { const n = projects[project].images.length; if (n > 1) { image = (image + d + n) % n; show(d); } };

  let x = null;
  frame.addEventListener('pointerdown', e => { x = e.clientX; });
  frame.addEventListener('pointerup', e => { if (x !== null && Math.abs(e.clientX - x) > 50) step(e.clientX > x ? 1 : -1); x = null; });

  const el = h('div', { class: 'gallery', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'معرض المشروع' },
    h('header', {}, h('div', { class: 'gallery-meta' }, number, h('div', {}, title, category)), round('i-close', 'إغلاق', { 'data-close': true })),
    h('div', { class: 'gallery-stage' }, round('i-prev', 'الصورة السابقة', { onclick: () => step(-1) }), frame, round('i-next', 'الصورة التالية', { onclick: () => step(1) })),
    h('footer', {}, count, thumbs, projects.length > 1 && h('button', { class: 'btn btn-glass', type: 'button', onclick: () => { project = (project + 1) % projects.length; image = 0; load(); show(1); } }, h('span', {}, nextLabel, icon('i-next')))));
  openDialog(el, { onKey: e => { if (e.key === 'ArrowLeft') step(1); if (e.key === 'ArrowRight') step(-1); } });
  enter($('header', el), { opacity: 0, transform: 'translateY(-20px)' }, { duration: 800, delay: 120 });
  enter($('footer', el), { opacity: 0, transform: 'translateY(20px)' }, { duration: 800, delay: 160 });
  load();
  show(0);
}

export function openPlayer(video, onClose) {
  const [w, tall] = String(video.ratio || '9:16').split(':').map(Number), ratio = w / tall || 9 / 16;
  const media = h('video', { controls: true, controlslist: 'nodownload', autoplay: true, playsinline: true, src: asset(video.src), poster: asset(video.poster) || null, 'aria-label': video.title });
  media.style.cssText = ratio <= 1 ? `width:auto;height:min(84vh,${92 / ratio}vw)` : 'width:min(92vw,1280px);height:auto';
  const el = h('div', { class: 'player', role: 'dialog', 'aria-modal': 'true', 'aria-label': video.title }, media, h('button', { class: 'round', type: 'button', 'aria-label': 'إغلاق', 'data-close': true }, icon('i-close')));
  const close = openDialog(el, { onClose, open: 450, shut: 320 });
  el.addEventListener('click', e => { if (e.target === el || e.target.className === 'backdrop') close(); });
  enter(media, { opacity: 0, transform: 'scale(.92) translateY(30px)' }, { duration: 800 });
}

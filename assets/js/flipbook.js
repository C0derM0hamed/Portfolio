import { $, h, icon, asset, clamp, REDUCED } from './dom.js';
import { openDialog } from './dialogs.js';
import { enter } from './motion.js';

/**
 * A report opened like a printed book: a leaf turns around the spine and can be dragged.
 * Wide screens show two pages, narrow ones a single page. Arabic books turn left to right.
 */
export function openBook(report) {
  const pages = report.images, rtl = report.direction !== 'ltr', sign = rtl ? 1 : -1;
  const ratio = clamp(+pages[0].ratio || .7, .3, 3);
  const book = h('div', { class: 'book' }), count = h('span', { class: 'gallery-count', 'aria-live': 'polite' });
  const stage = h('div', { class: 'book-stage' }, book);
  let single, leaves = [], at = 0, width = 0;

  const page = i => {
    if (!pages[i]) return h('div', { class: 'page' });
    return h('div', { class: 'page' }, h('img', { fetchpriority: 'high', 'data-src': asset(pages[i].src), alt: `${report.title}، صفحة ${i + 1}`, draggable: 'false' }));
  };
  // an odd last page stays open next to the one before it
  const last = () => single ? leaves.length - 1 : Math.floor(pages.length / 2);

  /** p: 0 = not turned yet, 1 = fully turned */
  const pose = (leaf, p) => {
    leaf.p = p;
    leaf.el.style.transform = `rotateY(${sign * 180 * p}deg)`;
    leaf.el.style.setProperty('--shade', Math.sin(p * Math.PI).toFixed(3));
    leaf.el.style.visibility = single && p >= 1 ? 'hidden' : '';
  };
  const stack = () => leaves.forEach((leaf, i) => { leaf.el.style.zIndex = leaf.moving ? 1000 + (leaf.p < .5 ? -i : i) : leaf.p < .5 ? leaves.length - i : i; });
  // a closed book sits in the middle; an open one is centred on its spine
  const centre = () => {
    const first = leaves[0]?.p ?? 0, end = leaves.at(-1)?.p ?? 0;
    book.style.transform = single ? '' : `translateX(${sign * width * (.5 * (1 - first) - .5 * end)}px)`;
  };
  const turn = (leaf, to) => {
    cancelAnimationFrame(leaf.frame);
    const from = leaf.p, start = performance.now(), time = REDUCED ? 1 : 850 * Math.max(.35, Math.abs(to - from));
    leaf.moving = true;
    const step = now => {
      const t = clamp((now - start) / time, 0, 1);
      pose(leaf, from + (to - from) * (t < .5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2));
      leaf.moving = t < 1;
      stack(); centre();
      if (t < 1) leaf.frame = requestAnimationFrame(step);
    };
    leaf.frame = requestAnimationFrame(step);
  };
  const back = h('button', { class: 'round', type: 'button', 'aria-label': 'الصفحة السابقة', onclick: () => go(at - 1) }, icon(rtl ? 'i-prev' : 'i-next'));
  const next = h('button', { class: 'round', type: 'button', 'aria-label': 'الصفحة التالية', onclick: () => go(at + 1) }, icon(rtl ? 'i-next' : 'i-prev'));
  const status = () => {
    const from = single ? at + 1 : Math.max(1, at * 2), to = single ? from : Math.min(pages.length, at * 2 + 1);
    count.textContent = `${from < to && at ? `${from}-${to}` : from} / ${pages.length}`;
    back.disabled = at <= 0; next.disabled = at >= last();
    leaves.forEach((leaf, i) => { if (Math.abs(i - at) <= 2) leaf.el.querySelectorAll('img[data-src]').forEach(img => { img.src = img.dataset.src; img.removeAttribute('data-src'); }); });
  };
  function go(to) {
    to = clamp(to, 0, last());
    at = to;
    leaves.forEach((leaf, i) => { const goal = i < at ? 1 : 0; if (leaf.p !== goal || leaf.moving) turn(leaf, goal); });
    status();
  }

  const build = () => {
    const was = single, current = single ? at : Math.max(0, at * 2 - 1);
    const box = stage.getBoundingClientRect();
    single = box.width < 760 || pages.length < 2;
    if (was !== single) {
      leaves.forEach(leaf => cancelAnimationFrame(leaf.frame));
      const step = single ? 1 : 2;
      at = was === undefined ? 0 : single ? current : Math.min(last(), Math.ceil(current / 2));
      leaves = Array.from({ length: Math.ceil(pages.length / step) }, (_, i) => {
        const el = h('div', { class: 'leaf' }, page(i * step), single ? h('div', { class: 'page' }) : page(i * 2 + 1));
        return { el, p: 0 };
      });
      book.replaceChildren(...leaves.map(leaf => leaf.el));
      book.classList.toggle('rtl', rtl);
      book.classList.toggle('single', single);
      leaves.forEach((leaf, i) => pose(leaf, i < at ? 1 : 0));
      stack(); status();
    }
    width = Math.floor(Math.min(single ? box.width : box.width / 2, box.height * ratio));
    book.style.width = `${single ? width : width * 2}px`;
    book.style.height = `${width / ratio}px`;
    centre();
  };

  // Dragging: the leaf under the finger follows it; a tap turns the side that was tapped.
  let drag = null;
  stage.addEventListener('pointerdown', e => { if (!e.button && e.isPrimary) drag = { x: e.clientX, y: e.clientY, time: performance.now(), leaf: null }; });
  const move = e => {
    if (!drag) return;
    const dx = (e.clientX - drag.x) * sign;
    if (!drag.leaf) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - drag.y)) return;
      const index = dx > 0 ? at : at - 1;
      if (index < 0 || (dx > 0 && at >= last())) { drag = null; return; }
      drag.leaf = leaves[index]; drag.index = index;
      cancelAnimationFrame(drag.leaf.frame);
      drag.leaf.moving = true;
      stage.classList.add('dragging');
    }
    const turned = dx / (width * (single ? 1 : 1.7));
    pose(drag.leaf, clamp(drag.index === at ? turned : 1 + turned, 0, 1));
    stack(); centre();
  };
  const drop = e => {
    if (!drag) return;
    const { leaf, index, x, time } = drag, dx = (e.clientX - x) * sign, quick = performance.now() - time < 350;
    drag = null;
    stage.classList.remove('dragging');
    if (leaf) {
      const forward = index === at, enough = forward ? leaf.p > .3 || (quick && dx > 30) : leaf.p < .7 || (quick && dx < -30);
      leaf.moving = true;
      go(enough ? (forward ? at + 1 : at - 1) : at);
    } else if (e.type === 'pointerup' && Math.abs(dx) < 8 && e.target.closest('.leaf')) {
      const box = book.getBoundingClientRect(), left = e.clientX < box.left + box.width * (single ? .35 : .5);
      const forward = single ? (rtl ? e.clientX < box.left + box.width * .65 : !left) : left === rtl;
      go(at + (forward ? 1 : -1));
    }
  };

  const el = h('div', { class: 'gallery book-view', role: 'dialog', 'aria-modal': 'true', 'aria-label': report.title },
    h('header', {}, h('div', { class: 'gallery-meta' }, h('div', {}, h('h3', {}, report.title), h('span', { class: 'latin-label' }, report.categoryEn || ''))),
      h('button', { class: 'round', type: 'button', 'aria-label': 'إغلاق', 'data-close': true }, icon('i-close'))),
    stage,
    h('footer', {}, rtl ? [back, count, next] : [next, count, back]));
  addEventListener('pointermove', move);
  addEventListener('pointerup', drop);
  addEventListener('pointercancel', drop);
  addEventListener('resize', build);
  openDialog(el, {
    onKey: e => { if (e.key === 'ArrowLeft') go(at + sign); if (e.key === 'ArrowRight') go(at - sign); },
    onClose: () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', drop);
      removeEventListener('pointercancel', drop); removeEventListener('resize', build);
      leaves.forEach(leaf => cancelAnimationFrame(leaf.frame));
    },
  });
  build();
  enter(stage, { opacity: 0, transform: 'scale(.86) translateY(40px)' }, { duration: 900 });
  enter($('footer', el), { opacity: 0, transform: 'translateY(20px)' }, { duration: 800, delay: 160 });
}

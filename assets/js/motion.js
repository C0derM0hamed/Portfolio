import { $, $$, h, clamp, lerp, draggable, lockScroll, REDUCED, MOUSE } from './dom.js';

const OUT = 'cubic-bezier(.16,1,.3,1)', IN_OUT = 'cubic-bezier(.65,0,.35,1)';

/** Animate from `state` to whatever the stylesheet says. */
export function enter(el, state, options = {}) {
  if (REDUCED || !el) return null;
  const { to, ...timing } = options;
  return el.animate(to ? [state, to] : [{ offset: 0, ...state }], { duration: 1000, easing: OUT, fill: 'backwards', ...timing });
}

/* ---------- text ---------- */
const JOINED = /[\u0600-\u06FF]/; // Arabic letters connect, so those words move as one piece
export function splitLetters(root) {
  let i = 0;
  for (const node of [...root.childNodes]) {
    if (node.nodeType !== 3) continue;
    const parts = node.textContent.split(/(\s+)/).filter(Boolean).map(part => /^\s+$/.test(part) ? ' ' :
      h('span', { class: 'word' }, (JOINED.test(part) ? [part] : [...part]).map(ch => h('span', { class: 'char', vars: { '--i': i++ } }, ch))));
    node.replaceWith(...parts);
  }
}
function splitWords(el, wrap) {
  const words = el.textContent.trim().split(/\s+/);
  el.replaceChildren(...words.flatMap((word, i) => [i ? ' ' : '', wrap ? h('span', { class: 'rise' }, h('span', {}, word)) : h('span', {}, word)]));
}
export function fitTitles() {
  for (const el of $$('[data-fit]')) {
    const inner = $('.fit', el);
    el.style.fontSize = '100px';
    const available = el.clientWidth * el.dataset.fit;
    if (inner.offsetWidth && available > 0) el.style.fontSize = Math.min(+el.dataset.max, 100 * available / inner.offsetWidth).toFixed(2) + 'px';
  }
}

/* ---------- reveal on scroll ---------- */
const FROM = { up: { opacity: 0, transform: 'translateY(48px)' }, fade: { opacity: 0 }, scale: { opacity: 0, transform: 'scale(.9)' } };
function countUp(el, delay) {
  const target = +el.dataset.count || 0;
  if (REDUCED) return;
  el.textContent = '0';
  const start = performance.now() + delay;
  const step = now => {
    const t = clamp((now - start) / 1600, 0, 1);
    el.textContent = Math.round(target * (1 - (1 - t) ** 3));
    if (t < 1) requestAnimationFrame(step); else el.textContent = el.dataset.count;
  };
  requestAnimationFrame(step);
}
function reveal(el, extra = 0) {
  if (el.classList.contains('seen')) return;
  el.classList.add('seen');
  const delay = (+el.dataset.delay || 0) + extra;
  $$('[data-count]', el).forEach(n => countUp(n, delay + 200));
  if ('letters' in el.dataset) $$('.char', el).forEach((c, i) => enter(c, { transform: 'translateY(110%) rotate(5deg)' }, { duration: 1150, delay: delay + i * 45 }));
  else if ('rise' in el.dataset) $$('.rise>span', el).forEach((w, i) => enter(w, { transform: 'translateY(110%)' }, { delay: delay + i * 60 }));
  else if (el.dataset.reveal === 'clip') enter(el, { opacity: 0, clipPath: 'inset(16% 8% round 34px)', transform: 'scale(1.04)' }, { to: { opacity: 1, clipPath: 'inset(-20% round 0px)', transform: 'none' }, duration: 1500, delay });
  else enter(el, FROM[el.dataset.reveal], { duration: 1100, delay });
}
function watchReveals() {
  if (REDUCED) return;
  document.documentElement.classList.add('motion');
  const io = new IntersectionObserver(entries => entries.forEach(({ isIntersecting, target }) => {
    if (!isIntersecting) return;
    io.unobserve(target);
    if (target.dataset.stagger) [...target.children].forEach((child, i) => reveal(child, i * target.dataset.stagger));
    else reveal(target);
  }), { rootMargin: '0px 0px -8% 0px', threshold: .01 });
  $$('[data-stagger],[data-reveal],[data-letters],[data-rise]').forEach(el => { if (!el.parentElement.dataset.stagger) io.observe(el); });
}

/* ---------- endless horizontal loops ---------- */
const loops = [];
function makeLoops() {
  // repeats only fill the row: keyboards and screen readers skip them
  const spare = el => {
    el.setAttribute('aria-hidden', 'true');
    [el, ...$$('button', el)].forEach(b => b.matches('button') && b.setAttribute('tabindex', '-1'));
    return el;
  };
  for (const track of $$('[data-loop]')) {
    const items = [...track.childNodes], set = h('div', { class: 'set' });
    set.append(...items);
    track.append(set);
    const base = [...set.children];
    for (let n = 1; n < 12 && set.offsetWidth < innerWidth * 1.15 && set.offsetWidth; n++) set.append(...base.map(el => spare(el.cloneNode(true))));
    const copy = spare(set.cloneNode(true));
    track.append(copy);
    const speed = +track.dataset.loop, calm = 'calm' in track.dataset;
    const loop = { track, set, speed, calm, width: set.offsetWidth, x: speed > 0 ? -set.offsetWidth / 2 : 0, fling: 0, hover: false, hold: 'hold' in track.dataset, focus: false };
    if (calm) {
      const row = track.parentElement;
      loop.drag = draggable(row, { diagonal: true, move: (dx, _, dt) => { loop.x += dx; loop.fling = dx / dt; } });
      if (MOUSE) { row.addEventListener('pointerenter', () => { loop.hover = true; }); row.addEventListener('pointerleave', () => { loop.hover = false; }); }
      row.addEventListener('click', e => { if (loop.drag.moved()) e.stopPropagation(); }, true);
      if (loop.hold) browse(loop, row);
    }
    loops.push(loop);
  }
}
/** A row of things to open: arrows, keyboard focus, and pictures that load shortly before they slide in. */
function browse(loop, row) {
  $$('[data-step]', row.parentElement).forEach(b => b.addEventListener('click', () => { loop.fling = b.dataset.step * Math.min(innerWidth * .8, 620) * -Math.log(.04); }));
  row.addEventListener('focusin', ({ target }) => {
    if (!target.matches(':focus-visible')) return;
    row.scrollLeft = 0;
    loop.focus = true; loop.fling = 0;
    loop.x = innerWidth / 2 - target.offsetLeft - target.offsetWidth / 2;
  });
  row.addEventListener('focusout', () => { loop.focus = false; });
  row.addEventListener('scroll', () => { row.scrollLeft = 0; }); // browsers scroll to what gets focus; the row moves itself
  const near = new IntersectionObserver(entries => entries.forEach(({ isIntersecting, target }) => {
    if (!isIntersecting) return;
    near.unobserve(target);
    $$('img', target).forEach(img => { img.loading = 'eager'; });
  }), { root: row, rootMargin: '0px 900px' });
  new IntersectionObserver(([entry], io) => {
    if (!entry.isIntersecting) return;
    io.disconnect();
    $$('button', row).forEach(el => near.observe(el));
  }, { rootMargin: '900px' }).observe(row);
}
function moveLoops(dt, scrollSpeed) {
  for (const loop of loops) {
    if (!loop.width) continue;
    if (!loop.drag?.active()) {
      let speed = REDUCED ? 0 : loop.speed;
      if (!loop.calm) speed *= 1 + Math.min(Math.abs(scrollSpeed) / 500, 5);
      if (loop.hover || loop.focus) speed *= loop.hold ? 0 : .3;
      loop.x += (speed + loop.fling) * dt;
      loop.fling *= .04 ** dt;
    }
    loop.x = ((loop.x % loop.width) - loop.width) % loop.width;
    loop.track.style.transform = `translate3d(${loop.x.toFixed(2)}px,0,0)`;
  }
}

/* ---------- navigation ---------- */
let refreshNav = () => {};
function navigation() {
  const menu = $('.menu'), pill = $('i', menu), burger = $('.burger'), drawer = $('.drawer');
  let current = 'home';
  const light = link => {
    $$('a', menu).forEach(a => a.classList.toggle('lit', a === link));
    pill.style.opacity = link ? 1 : 0;
    if (link) { pill.style.width = link.offsetWidth + 'px'; pill.style.transform = `translateX(${link.offsetLeft}px)`; }
  };
  refreshNav = () => light($(`[data-link="${current}"]`, menu));
  $$('a', menu).forEach(a => a.addEventListener('pointerenter', () => light(a)));
  menu.addEventListener('pointerleave', refreshNav);
  const io = new IntersectionObserver(entries => entries.forEach(e => {
    if (!e.isIntersecting) return;
    current = e.target.id;
    $$('[data-link]').forEach(a => a.classList.toggle('active', a.dataset.link === current));
    if (!menu.matches(':hover')) refreshNav();
  }), { rootMargin: '-45% 0px -54% 0px' });
  $$('[data-section]').forEach(s => io.observe(s));

  const toggle = open => {
    drawer.classList.toggle('open', open);
    burger.setAttribute('aria-expanded', open);
    burger.setAttribute('aria-label', open ? 'إغلاق القائمة' : 'فتح القائمة');
    lockScroll(open);
  };
  burger.addEventListener('click', () => toggle(!drawer.classList.contains('open')));
  drawer.addEventListener('click', e => { if (e.target.closest('a')) toggle(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && drawer.classList.contains('open')) { toggle(false); burger.focus(); } });
}

/* ---------- pointer effects ---------- */
const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
const cursor = { x: -100, y: -100, tx: -100, ty: -100 };
function pointerEffects(showCursor) {
  if (!MOUSE) return;
  if (showCursor) document.documentElement.classList.add('has-mouse');
  const ringEl = $('.cursor'), label = $('span', ringEl);
  addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    cursor.tx = e.clientX; cursor.ty = e.clientY;
    mouse.tx = (e.clientX / innerWidth - .5) * 2; mouse.ty = (e.clientY / innerHeight - .5) * 2;
  }, { passive: true });
  document.addEventListener('pointerover', e => {
    const text = e.target.closest('[data-cursor]')?.dataset.cursor || '';
    label.textContent = text;
    ringEl.classList.toggle('over-label', !!text);
    ringEl.classList.toggle('over-link', !text && !!e.target.closest('a,button,.quotes'));
  });
  document.documentElement.addEventListener('pointerleave', () => ringEl.classList.add('away'));
  document.documentElement.addEventListener('pointerenter', () => ringEl.classList.remove('away'));
  for (const el of $$('.magnetic:not(.drawer .btn)')) {
    const inner = $('span', el);
    el.addEventListener('pointermove', e => {
      const r = el.getBoundingClientRect(), x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
      el.style.setProperty('--mx', `${x * .3}px`); el.style.setProperty('--my', `${y * .36}px`);
      inner.style.transform = `translate(${x * .1}px,${y * .14}px)`;
    });
    el.addEventListener('pointerleave', () => { el.style.removeProperty('--mx'); el.style.removeProperty('--my'); inner.style.transform = ''; });
  }
  for (const card of $$('.service-card')) {
    card.addEventListener('pointermove', e => {
      const r = card.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      card.style.setProperty('--px', x * 100 + '%'); card.style.setProperty('--py', y * 100 + '%');
      card.style.transform = `rotateX(${(.5 - y) * 7}deg) rotateY(${(x - .5) * 9}deg)`;
    });
    card.addEventListener('pointerleave', () => { card.style.transform = ''; });
  }
}

/* ---------- scroll-linked frame loop ---------- */
function scrollEffects() {
  const nav = $('.nav'), word = $('.hero-word'), figure = $('.hero-figure'), beams = $('.beams'), text = $('.hero-text');
  const about = $('#about'), lead = $('.about-lead'), leadWords = $$('.about-lead span'), photo = $('.about-photo img'), drifting = $$('[data-drift]').map(el => ({ el, y: 0 }));
  const contact = $('#contact'), grow = $('.grow'), ringEl = $('.cursor');
  const near = new Set();
  const io = new IntersectionObserver(entries => entries.forEach(e => near[e.isIntersecting ? 'add' : 'delete'](e.target)), { rootMargin: '25% 0px' });
  [$('#home'), about, contact].forEach(el => el && io.observe(el));
  let last = performance.now(), lastY = scrollY, speed = 0;

  const frame = now => {
    const dt = Math.min(.064, (now - last) / 1000) || .016, y = scrollY, vh = innerHeight;
    last = now;
    speed = lerp(speed, (y - lastY) / dt, .1);
    lastY = y;
    nav.classList.toggle('compact', y > 30);

    if (!REDUCED) {
      if (near.has($('#home'))) {
        mouse.x = lerp(mouse.x, mouse.tx, .06); mouse.y = lerp(mouse.y, mouse.ty, .06);
        const p = clamp(y / vh, 0, 1.3);
        word.style.transform = `translate3d(${mouse.x * -18}px,${y * .3 - mouse.y * 10}px,0)`;
        word.style.opacity = 1 - p * .85;
        figure.style.transform = `translate3d(${mouse.x * 14}px,${y * .06 + mouse.y * 6}px,0)`;
        beams.style.transform = `translate3d(${mouse.x * -8}px,${y * .16}px,0)`;
        text.style.transform = `translate3d(0,${y * -.08}px,0)`;
        text.style.opacity = 1 - clamp(p - .25, 0, 1) * 1.3;
      }
      if (about && near.has(about)) {
        const box = photo?.parentElement.getBoundingClientRect();
        if (box) photo.style.transform = `scale(1.12) translate3d(0,${(box.top + box.height / 2 - vh / 2) / vh * -34}px,0)`;
        for (const d of drifting) {
          const r = d.el.getBoundingClientRect();
          d.y = (r.top - d.y + r.height / 2 - vh / 2) * -d.el.dataset.drift;
          d.el.style.transform = `translate3d(0,${d.y.toFixed(2)}px,0)`;
        }
        // the lead paragraph lights up word by word
        const r = lead.getBoundingClientRect(), p = clamp((vh * .82 - r.top) / (r.height + vh * .3), 0, 1), reached = p * (leadWords.length + 3);
        leadWords.forEach((w, i) => {
          w.style.opacity = .16 + .84 * clamp(reached - i, 0, 1);
          w.classList.toggle('now', p < 1 && i < reached && i > reached - 3);
        });
      }
      if (contact && near.has(contact)) {
        const p = clamp((vh - contact.getBoundingClientRect().top) / (vh * .95), 0, 1);
        grow.style.transform = `scale(${.78 + .22 * (1 - (1 - p) ** 3)})`;
      }
    }
    cursor.x = lerp(cursor.x, cursor.tx, .2); cursor.y = lerp(cursor.y, cursor.ty, .2);
    ringEl.style.transform = `translate3d(${cursor.x}px,${cursor.y}px,0)`;
    moveLoops(dt, speed);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/* ---------- intro ---------- */
function heroEntrance() {
  enter($('.nav'), { opacity: 0, transform: 'translateY(-100%)' }, { duration: 1200, delay: 1000 });
  $$('.beam').forEach((b, i) => enter(b, { opacity: 0, transform: 'scaleY(0)' }, { duration: 1800, delay: 150 + i * 90, easing: IN_OUT }));
  enter($('.hero-glow'), { opacity: 0, transform: 'translateX(-50%) scale(.6)' }, { duration: 2200, delay: 100 });
  $$('.hero-word .char').forEach((c, i) => enter(c, { transform: 'translateY(108%) rotate(4deg)' }, { duration: 1400, delay: 380 + i * 70 }));
  enter($('.hero-word .ghost'), { opacity: 0, transform: 'translateY(14%)' }, { duration: 1800, delay: 1100 });
  enter($('.figure-box'), { clipPath: 'inset(100% -40% 0 -40%)', transform: 'translateY(80px) scale(1.1)' }, { to: { clipPath: 'inset(-40% -40% 0 -40%)', transform: 'none' }, duration: 1700, delay: 520 });
  enter($('.halo'), { opacity: 0, transform: 'translate(-50%,-50%) scale(.5)' }, { duration: 2000, delay: 900 });
  enter($('.ring .line'), { strokeDashoffset: 1 }, { duration: 2400, delay: 900, easing: IN_OUT });
  $$('[data-enter]').forEach(el => enter(el, { opacity: 0, transform: 'translateY(46px)', filter: 'blur(10px)' }, { duration: 1300, delay: 950 + el.dataset.enter * 110 }));
}

export async function playIntro(brand, design = {}) {
  const intro = $('#intro');
  if (REDUCED || design.intro === false || document.documentElement.classList.contains('is-preview')) { intro.remove(); return; }
  lockScroll(true);
  const name = $('.intro-name', intro);
  name.textContent = brand.introName;
  splitLetters(name);
  name.append(h('span', { class: 'char dot' }, '.'));
  document.fonts.ready.then(() => {
    const over = name.scrollWidth / name.clientWidth;
    if (over > 1) name.style.fontSize = `${parseFloat(getComputedStyle(name).fontSize) / over * .98}px`;
  });
  $('.intro-role', intro).textContent = brand.role;
  $$('.char', intro).forEach((c, i) => enter(c, { opacity: 0, transform: 'translateY(115%)' }, { duration: 900, delay: 100 + i * 40 }));
  enter($('.intro-role', intro), { opacity: 0, transform: 'translateY(12px)' }, { duration: 900, delay: 650 });

  enter($('.intro-line', intro), { opacity: 0 }, { duration: 600, delay: 500 });

  let ready = false;
  const image = $('.figure-box img');
  Promise.race([Promise.all([image?.decode().catch(() => {}), document.fonts.ready]), new Promise(r => setTimeout(r, 3200))]).then(() => { ready = true; });
  const bar = $('.intro-line i', intro), counter = $('.intro-count', intro), start = performance.now();
  await new Promise(done => {
    let p = 0;
    const tick = now => {
      const target = Math.min((now - start) / 1500, ready ? 1 : .88);
      p = lerp(p, target, .09);
      if (target === 1 && p > .992) p = 1;
      bar.style.transform = `scaleX(${p})`;
      counter.textContent = String(Math.round(p * 100)).padStart(3, '0');
      p < 1 ? requestAnimationFrame(tick) : done();
    };
    requestAnimationFrame(tick);
  });
  fitTitles();
  $('.intro-box', intro).animate([{}, { opacity: 0, transform: 'translateY(-40px)' }], { duration: 650, easing: IN_OUT, fill: 'forwards' });
  heroEntrance();
  const curtain = intro.animate([{ clipPath: 'inset(0)' }, { clipPath: 'inset(0 0 100%)' }], { duration: 1150, delay: 280, easing: 'cubic-bezier(.76,0,.24,1)', fill: 'forwards' });
  await Promise.race([curtain.finished, new Promise(r => setTimeout(r, 2500))]);
  intro.remove();
  lockScroll(false);
}

export function startMotion(design = {}) {
  $$('[data-letters] .fit,[data-split] .fit').forEach(splitLetters);
  $$('[data-rise]').forEach(el => splitWords(el, true));
  $$('.about-lead').forEach(el => splitWords(el, false));
  fitTitles();
  makeLoops();
  watchReveals();
  navigation();
  pointerEffects(design.cursor !== false);
  scrollEffects();
  let timer;
  const settle = () => { fitTitles(); loops.forEach(l => { l.width = l.set.offsetWidth; }); refreshNav(); };
  addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(settle, 120); });
  document.fonts.ready.then(settle);
}

// Small shared helpers. All content goes through text nodes / attributes, never innerHTML.
export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const lerp = (a, b, t) => a + (b - a) * t;
export const two = n => String(n).padStart(2, '0');
export const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const MOUSE = matchMedia('(hover: hover) and (pointer: fine)').matches;

export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'vars') for (const [name, v] of Object.entries(value)) el.style.setProperty(name, v);
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(3).filter(child => child != null && child !== false));
  return el;
}

export function icon(id, className) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  if (className) svg.setAttribute('class', className);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

let assets = {};
export const setAssets = map => { assets = map || {}; };
/** Resolve an asset path; unsaved dashboard uploads map to blob URLs. */
export const asset = path => (path && assets[path]) || safeUrl(path);

export function safeUrl(url) {
  const value = String(url || '').trim();
  if (!value) return '';
  try {
    return ['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(value, location.href).protocol) ? value : '';
  } catch { return ''; }
}

/** Runs `step(dt)` every animation frame, only while `el` is on screen. */
export function whileVisible(el, step) {
  let running = false, last = 0;
  const frame = now => {
    if (!running) return;
    const dt = Math.min(0.05, (now - (last || now)) / 1000);
    last = now;
    step(dt);
    requestAnimationFrame(frame);
  };
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && !running) { running = true; last = 0; requestAnimationFrame(frame); }
    else if (!entry.isIntersecting) running = false;
  }).observe(el);
}

/** Horizontal drag that leaves vertical scrolling alone. `moved()` tells clicks from drags. */
export function draggable(el, { start, move, end, diagonal = false } = {}) {
  let from = null, moved = false;
  el.addEventListener('pointerdown', e => {
    if (e.button) return;
    from = { x: e.clientX, y: e.clientY, time: performance.now() };
    moved = false;
  });
  addEventListener('pointermove', e => {
    if (!from) return;
    const dx = e.clientX - from.x, dy = e.clientY - from.y;
    if (!moved) {
      if (Math.abs(dx) <= 6 || (!diagonal && Math.abs(dx) <= Math.abs(dy))) return;
      moved = true;
      el.classList.add('dragging');
      start?.();
    }
    const now = performance.now();
    move?.(dx, dy, Math.max(1, now - from.time) / 1000);
    from = { x: e.clientX, y: e.clientY, time: now };
  });
  const stop = () => {
    if (!from) return;
    from = null;
    el.classList.remove('dragging');
    if (moved) end?.();
    setTimeout(() => { moved = false; });
  };
  addEventListener('pointerup', stop);
  addEventListener('pointercancel', stop);
  el.addEventListener('dragstart', e => e.preventDefault());
  return { moved: () => moved, active: () => !!from };
}

export function lockScroll(on) { document.documentElement.classList.toggle('locked', on); }

import { $, h, asset, clamp, draggable, whileVisible, REDUCED } from './dom.js';
import { openGallery } from './dialogs.js';

const TURN = REDUCED ? 0 : Math.PI * 2 / 16; // radians per second
const REST_TILT = -.22;

/** Designs spread over a slowly turning sphere. */
export function startSphere({ projects: all, nextProject, minTiles = 15, viewLabel = 'عرض', countOne = 'تصميم واحد', countTwo = 'تصميمان', countFew = 'تصاميم', countMany = 'تصميمًا' }) {
  const countLabel = n => n === 1 ? countOne : n === 2 ? countTwo : `${n} ${n <= 10 ? countFew : countMany}`;
  const stage = $('.sphere');
  if (!stage) return;
  const projects = all.filter(p => p.images?.length);
  const roomy = innerWidth < 640 ? 16 : 26, limit = Math.max(roomy, projects.length);

  // one image from each project per round: every project is on the sphere, however many there are
  const picks = [];
  const longest = Math.max(...projects.map(p => p.images.length));
  for (let image = 0; image < longest; image++) projects.forEach((p, project) => { if (p.images[image] && picks.length < limit) picks.push({ project, image, ...p.images[image] }); });

  // a handful of designs would leave the sphere bare, so they repeat
  for (let i = 0; picks.length && picks.length < Math.min(minTiles, limit); i++) picks.push({ ...picks[i], repeat: true });

  const label = h('p', { class: 'sphere-label', 'aria-live': 'polite' });
  const golden = Math.PI * (3 - Math.sqrt(5));
  const tiles = picks.map((pick, i) => {
    const y = (1 - (i + .5) / picks.length * 2) * .82, r = Math.sqrt(1 - y * y); // stay clear of the poles, which never move
    const el = h('button', { class: 'tile', type: 'button', 'data-cursor': viewLabel, ...(pick.repeat ? { tabindex: -1, 'aria-hidden': 'true' } : { 'aria-label': `${projects[pick.project].title}، التصميم ${pick.image + 1}` }) }, h('img', { fetchpriority: 'low', src: asset(pick.src), alt: '', loading: 'lazy', draggable: 'false' }));
    const show = () => { label.textContent = `${projects[pick.project].title}، ${countLabel(projects[pick.project].images.length)}`; label.classList.add('on'); };
    const hide = () => label.classList.remove('on');
    el.addEventListener('pointerenter', show); el.addEventListener('pointerleave', hide);
    el.addEventListener('focus', () => { if (el.matches(':focus-visible')) { show(); calm = .35; } });
    el.addEventListener('blur', () => { hide(); calm = 1; });
    el.addEventListener('click', () => { if (!drag.moved()) openGallery(projects, pick.project, pick.image, nextProject); });
    return { el, pick, x: Math.cos(golden * i) * r, y, z: Math.sin(golden * i) * r };
  });
  stage.append(label, ...tiles.map(t => t.el));

  let rx, ry, angle = 0, tilt = REST_TILT, spin = TURN, tiltSpeed = 0, calm = 1;
  const crowd = (roomy / Math.max(roomy, picks.length)) ** .35; // many designs: smaller tiles, spread taller
  const measure = () => {
    const w = stage.clientWidth, hgt = stage.clientHeight, width = clamp(Math.min(w, hgt) * .2, 74, 170) * Math.max(.6, crowd);
    rx = Math.min(w * .4, hgt * .78); ry = hgt * (crowd < 1 ? .39 : .34);
    tiles.forEach(({ el, pick }) => { el.style.width = width + 'px'; el.style.height = width / clamp(+pick.ratio || .8, .4, 2.5) + 'px'; });
  };
  measure();
  addEventListener('resize', measure);

  const drag = draggable(stage, { move(dx, dy, dt) {
    angle += dx / rx; tilt = clamp(tilt + dy / ry * .3, -.7, .7);
    spin = dx / rx / dt * .9; tiltSpeed = dy / ry / dt * .3;
  } });
  stage.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') calm = .35; });
  stage.addEventListener('pointerleave', () => { calm = 1; });

  whileVisible(stage, dt => {
    if (!drag.active()) {
      spin += (TURN * calm - spin) * Math.min(1, dt * 1.6);
      tiltSpeed *= .9;
      tilt += (REST_TILT - tilt) * Math.min(1, dt * .8);
    }
    angle += spin * dt; tilt = clamp(tilt + tiltSpeed * dt, -.7, .7);
    const ca = Math.cos(angle), sa = Math.sin(angle), ct = Math.cos(tilt), st = Math.sin(tilt);
    for (const { el, x, y, z } of tiles) {
      const px = x * ca + z * sa, back = z * ca - x * sa, py = y * ct - back * st, depth = (y * st + back * ct + 1) / 2;
      el.style.transform = `translate(-50%,-50%) translate3d(${(px * rx).toFixed(1)}px,${(py * ry).toFixed(1)}px,0) scale(${(.42 + .58 * depth).toFixed(3)})`;
      el.style.zIndex = Math.round(depth * 1000);
      el.style.opacity = (.28 + .72 * depth * depth).toFixed(3);
    }
  });
}

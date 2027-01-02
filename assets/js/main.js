import { $, $$, setAssets, h } from './dom.js';
import { render, applyTheme } from './render.js';
import { startMotion, playIntro } from './motion.js';
import { startSphere } from './sphere.js';
import { startVideos, startLogos } from './reel.js';
import { startContact } from './contact.js';
import { dressPartner } from './logo-card.js';
import { openBook } from './flipbook.js';

const PREVIEW = document.documentElement.classList.contains('is-preview') && parent !== window;
history.scrollRestoration = 'manual';

// Designs are not for taking: no save menu (right click, long press) and no dragging a picture out.
// The server also sends visitors reduced copies only (php/api.php, "Public pictures").
addEventListener('contextmenu', e => { if (!e.target.closest?.('input,textarea,a')) e.preventDefault(); });
addEventListener('dragstart', e => { if (e.target.closest?.('img,video,button')) e.preventDefault(); });

function build(saved) {
  const content = render(saved);
  startMotion(content.design);
  startSphere(content.work);
  startVideos(content.videos);
  startLogos(content.logos, content.work.viewLabel || 'عرض');
  startContact(content.contact, { preview: PREVIEW });
  $$('.partner').forEach(el => dressPartner(el, content.partners.logos[+el.dataset.logo], content.partners));
  $$('[data-report]').forEach(el => el.addEventListener('click', () => openBook(content.reports.items[+el.dataset.report])));
}
// Not scrollIntoView: inside the dashboard preview it would scroll the parent page too.
const jump = id => {
  const target = document.getElementById(id);
  if (target) scrollTo({ top: target.getBoundingClientRect().top + scrollY - (parseFloat(getComputedStyle(target).scrollMarginTop) || 0) - (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0), behavior: 'instant' });
};

async function start() {
  const response = await fetch('content/site.json', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`content/site.json: ${response.status}`);
  const content = await response.json();
  build(content);
  if (location.hash.length > 1) jump(decodeURIComponent(location.hash.slice(1)));
  await playIntro(content.brand, content.design);
}

/** Dashboard preview: content arrives by postMessage (see docs/CONTRACT.md). */
function startPreview() {
  const KEY = 'preview-position';
  let shown = null;
  addEventListener('message', ({ origin, source, data }) => {
    if (origin !== location.origin || source !== parent || !data) return;
    if (data.type === 'preview-theme') applyTheme(data.theme);
    if (data.type !== 'preview-content') return;
    const next = JSON.stringify([data.content, data.assets]);
    if (shown === null) {
      shown = next;
      setAssets(data.assets);
      build(data.content);
      $('#intro')?.remove();
      const saved = sessionStorage.getItem(KEY);
      sessionStorage.removeItem(KEY);
      requestAnimationFrame(() => saved?.startsWith('#') ? jump(saved.slice(1)) : saved ? scrollTo({ top: +saved, behavior: 'instant' }) : data.scrollTo && jump(data.scrollTo));
    } else if (next === shown) {
      if (data.scrollTo) jump(data.scrollTo);
    } else {
      sessionStorage.setItem(KEY, data.scrollTo ? `#${data.scrollTo}` : String(scrollY));
      location.reload();
    }
  });
  parent.postMessage({ type: 'preview-ready' }, location.origin);
}

if (PREVIEW) startPreview();
else start().catch(error => {
  console.error(error);
  $('#intro')?.remove();
  $('#app').replaceChildren(h('p', { class: 'empty' }, 'تعذّر تحميل محتوى الموقع. حدّث الصفحة وحاول مرة أخرى.'));
});

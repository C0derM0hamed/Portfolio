import { h, icon, asset, safeUrl, two, clamp } from './dom.js';
import { sectionOrder, themeDefaults, whatsappLink, withDefaults } from './defaults.js';

const THEME_VARS = { primary: '--primary', secondary: '--secondary', glow: '--glow', text: '--text', bgTop: '--bg-top', bg: '--bg', bgDeep: '--bg-deep', bgSoft: '--bg-soft', title: '--title', number: '--number', orbitGlow: '--orbit-glow', altBg: '--alt-bg', altText: '--alt-text', altAccent: '--alt-accent', altTitle: '--alt-title', altNumber: '--alt-number' };

export function applyTheme(theme = {}) {
  theme = { ...themeDefaults(theme), ...theme };
  for (const [key, name] of Object.entries(THEME_VARS)) {
    // a palette saved before the gradient existed has no bgTop: keep its background flat
    const color = theme[key] || (key === 'bgTop' ? theme.bg : '');
    if (/^#[0-9a-f]{6}$/i.test(color || '')) document.documentElement.style.setProperty(name, color);
  }
  if (theme.bg) document.querySelector('meta[name=theme-color]').content = theme.bg;
}

// Google Fonts offered in the dashboard; the two defaults are already linked in index.html
const FONTS = { Tajawal: '', Cairo: '400..900', Almarai: '400;700;800', 'IBM Plex Sans Arabic': '400;500;600;700', 'Readex Pro': '400..700', Alexandria: '400..900', 'Noto Kufi Arabic': '400..900', Changa: '400..800',
  Unbounded: '', Syne: '400..800', 'Space Grotesk': '400..700', Montserrat: '400..900', Oxanium: '400..800', Poppins: '500;600;700;800' };

const refit = () => requestAnimationFrame(() => requestAnimationFrame(() => document.fonts.ready.then(() => dispatchEvent(new Event('resize')))));

/** Some fonts are drawn much smaller than others at the same size. Returns the scale that makes
 *  this one as tall as the site's default font (letters 0.76em high). */
async function naturalScale(src) {
  const name = `measure-${Math.random().toString(36).slice(2)}`, face = new FontFace(name, `url(${JSON.stringify(src)})`);
  await face.load();
  document.fonts.add(face);
  const g = document.createElement('canvas').getContext('2d');
  const tall = (letter, families) => { g.font = `200px ${families}`; const m = g.measureText(letter); return [m.actualBoundingBoxAscent, m.width]; };
  // a letter the font lacks measures the same as the fallback alone
  const letter = ['ا', 'H'].find(l => String(tall(l, `"${name}",monospace`)) !== String(tall(l, 'monospace')));
  const height = letter ? tall(letter, `"${name}",monospace`)[0] / 200 : 0;
  document.fonts.delete(face);
  return height > 0 ? clamp(.76 / height, .7, 2.2) : 1;
}
/** `size` is the percentage picked in the dashboard, on top of the natural scale. */
async function loadOwnFont(name, files) {
  const scale = await naturalScale(files[0].src).catch(() => 1);
  const rules = files.map(({ src, weight, size }) => `@font-face{font-family:"${name}";src:url(${JSON.stringify(src)});font-weight:${files.length > 1 ? +weight || 400 : '100 900'};font-display:swap;size-adjust:${Math.round(scale * clamp(+size || 100, 50, 200))}%}`);
  document.head.append(h('style', {}, rules.join('')));
  await Promise.allSettled(files.map(({ weight }) => document.fonts.load(`${+weight || 400} 16px "${name}"`, 'اA')));
}

function applyFonts({ arabicFont, displayFont, customFonts = [] } = {}) {
  const root = document.documentElement.style;
  // Uploaded fonts. A family with one file uses it for every weight instead of a faked bold.
  const own = {};
  for (const file of customFonts) {
    const src = asset(file.src), name = String(file.name || '').replace(/["'\\\n]/g, '').trim();
    if (src && name) (own[name] ||= []).push({ src: new URL(src, location.href).href, weight: file.weight, size: file.size });
  }
  for (const name of new Set([arabicFont, displayFont])) if (own[name]) loadOwnFont(name, own[name]).then(refit);
  const known = [arabicFont, displayFont].map(name => Object.hasOwn(FONTS, name) || own[name] ? name : '');
  if (known[0]) root.setProperty('--arabic', `'${known[0]}','Tajawal',system-ui,sans-serif`);
  if (known[1]) root.setProperty('--display', `'${known[1]}','${known[0] || 'Tajawal'}',system-ui,sans-serif`);
  const extra = [...new Set(known)].filter(name => FONTS[name]);
  if (!extra.length) return;
  document.head.append(h('link', { rel: 'stylesheet', href: `https://fonts.googleapis.com/css2?${extra.map(name => `family=${name.replaceAll(' ', '+')}:wght@${FONTS[name]}`).join('&')}&display=swap`,
    // titles are sized to fit, so measure them again once the font is in
    onload: refit }));
}

const button = (label, href, { style = 'solid', arrow = false, before, ...props } = {}) =>
  h('a', { href: safeUrl(href) || '#', ...props, class: `btn btn-${style} magnetic ${props.class || ''}` },
    h('span', {}, before, label, arrow && icon('i-arrow', 'arrow')));
const external = url => /^https?:/i.test(url || '') ? { target: '_blank', rel: 'noopener' } : {};

const heading = (title, pill, ratio = .9, max = 200) =>
  h('header', { class: 'heading' },
    h('h2', { class: 'mega', 'data-fit': ratio, 'data-max': max, 'data-letters': true, 'aria-label': title }, h('span', { class: 'fit', 'aria-hidden': 'true' }, title)),
    pill && h('span', { class: 'tag', 'data-reveal': 'up', 'data-delay': 300 }, pill));

const section = (id, ...children) => h('section', { class: `section ${id}`, id, 'data-section': true }, children);

function heroWord(word, at) {
  const letters = [...String(word)];
  const split = at > 0 && at < letters.length;
  return h('span', { class: 'fit' }, split ? [letters.slice(0, at).join(''), h('br', { class: 'break' }), letters.slice(at).join('')] : word);
}

const BEAMS = [[6, 46, 22, .35, 8, 6.5, 1.2], [17, 2, 1.2, .7, 6, 4.6, .2], [29, 70, 30, .42, 9, 7, 2.4, 1], [44, 2, 1.2, .55, 7, 5.4, 3], [58, 34, 16, .38, 6.5, 6, .8, .5], [71, 2, 1.2, .65, 8, 4.2, 1.8], [83, 56, 26, .4, 7.5, 6.8, 3.6, 2], [94, 2, 1.2, .5, 6, 5, .5]];

function ring() {
  const box = h('div');
  // static markup, no content involved
  box.innerHTML = '<svg class="ring" viewBox="0 0 200 200" aria-hidden="true"><circle class="line" cx="100" cy="100" r="96" pathLength="1" stroke-dasharray="1"/><g><circle cx="100" cy="4" r="2.6"/></g></svg>';
  return box.firstChild;
}

function hero({ hero: c, brand, sections }, next) {
  return h('section', { class: 'hero', id: 'home', 'data-section': true },
    h('div', { class: 'hero-light', 'aria-hidden': 'true' }, h('div', { class: 'hero-glow' }), h('div', { class: 'hero-corner' }),
      h('div', { class: 'beams' }, BEAMS.map(([x, w, blur, o, t, fall, wait, lag = 0]) =>
      h('div', { class: w === 2 ? 'beam thin' : 'beam', vars: { '--x': x + '%', '--w': w + 'px', '--blur': blur + 'px', '--o': o, '--t': t + 's', '--fall': fall + 's', '--wait': wait + 's', '--lag': lag + 's' } })))),
    h('div', { class: 'hero-word', 'aria-hidden': 'true' },
      h('div', { class: 'mega ghost', 'data-fit': .96, 'data-max': 2000 }, heroWord(c.word, c.wordMobileBreak)),
      h('div', { class: 'mega', 'data-fit': .96, 'data-max': 2000, 'data-split': true }, heroWord(c.word, c.wordMobileBreak))),
    h('div', { class: 'hero-figure' }, h('div', { class: 'figure-box' },
      h('div', { class: 'halo' }), ring(),
      c.image && h('picture', {},
        c.imageMobile && h('source', { media: '(max-width:640px)', srcset: asset(c.imageMobile) }),
        h('img', { src: asset(c.image), alt: `${brand.name} — ${brand.role}`, fetchpriority: 'high' })), h('div', { class: 'rim' }))),
    h('div', { class: 'hero-text wrap' }, h('div', { class: 'hero-copy' },
      h('h1', { 'data-enter': 1 }, c.hello),
      h('p', { class: 'hero-role warm-text', 'data-enter': 2 }, brand.role.split(/(&)/).map(part => part === '&' ? h('em', {}, part) : part)),
      h('p', { class: 'hero-lead', 'data-enter': 3 }, c.lead),
      h('div', { class: 'hero-actions' },
        sections.work && c.primaryBtn && h('div', { 'data-enter': 4 }, button(c.primaryBtn, '#work', { arrow: true })),
        sections.contact && c.secondaryBtn && h('div', { 'data-enter': 5 }, button(c.secondaryBtn, '#contact', { style: 'glass' }))))),
    c.scroll && next && h('a', { class: 'scroll-cue', href: `#${next}`, 'data-enter': 6 }, h('i'), c.scroll));
}

function about({ about: c, brand, sections }) {
  const speeds = [.12, .18, .22, .08, .15, .2];
  return section('about', heading(c.title, c.pill),
    h('div', { class: 'wrap about-grid' },
      h('div', {},
        h('p', { class: 'about-lead' }, c.lead),
        h('div', { class: 'about-more' }, c.paragraphs.map((p, i) => h('p', { 'data-reveal': 'up', 'data-delay': [0, 120, 200][i] ?? 200 }, p))),
        c.tools.length > 0 && h('div', { class: 'tools' },
          h('span', { 'data-reveal': 'fade' }, c.toolsLabel),
          h('div', { 'data-stagger': 90 }, c.tools.map(t => h('div', { class: 'tool', 'data-reveal': 'up' }, h('span', { class: 'badge' }, t.short), h('span', { dir: 'ltr' }, t.name))))),
        c.stats.length > 0 && h('div', { class: 'stats', 'data-stagger': 120, vars: { '--columns': c.stats.length === 4 ? 2 : Math.min(c.stats.length, 3) } }, c.stats.map(s =>
          h('div', { class: 'stat', 'data-reveal': 'up' }, h('b', { class: 'num-text' }, h('i', { 'data-count': s.value, style: 'font-style:normal' }, String(s.value)), s.suffix), h('span', {}, s.label)))),
        sections.contact && c.cta && h('div', { class: 'about-cta', 'data-reveal': 'up' }, button(c.cta, '#contact', { arrow: true }))),
      h('figure', { class: 'about-card', 'data-reveal': 'clip' },
        h('div', { class: 'about-frame' },
          h('div', { class: 'about-photo' }, c.image && h('img', { src: asset(c.image), alt: brand.name, loading: 'lazy' })),
          h('figcaption', {}, h('div', {}, brand.name, h('small', {}, brand.role)), h('i'))),
        c.tools.slice(0, 6).map((t, i) => h('span', { class: 'badge floating', 'data-drift': speeds[i], 'aria-hidden': 'true' }, t.short)))));
}

function ribbons({ ribbons: words }) {
  const line = hollow => words.map((w, i) => [h('span', { class: hollow && i % 2 === 0 ? 'hollow' : '' }, w), icon('i-star')]);
  return h('section', { class: 'ribbons', id: 'ribbons', 'aria-label': words.join('، ') },
    h('div', { class: 'ribbon ribbon-back', 'aria-hidden': 'true' }, h('div', { class: 'track', 'data-loop': 55 }, line(true))),
    h('div', { class: 'ribbon ribbon-front', 'aria-hidden': 'true' }, h('div', { class: 'track', 'data-loop': -70 }, line(false))));
}

function services({ services: c, contact }) {
  return section('services', heading(c.title, c.pill),
    h('div', { class: 'wrap' }, h('div', { class: 'services-grid', 'data-stagger': 110 }, c.items.map((s, i) =>
      h('article', { class: 'service', 'data-reveal': 'up' }, h('div', { class: 'service-card' },
        h('div', { class: 'service-top' }, h('b', { class: 'num-text' }, two(i + 1)), h('span', { class: 'service-icon' }, icon(`service-${+s.icon || (i % 6) + 1}`))),
        h('h3', {}, s.title), h('span', { class: 'latin-label' }, s.en), h('p', {}, s.desc),
        c.linkLabel && h('a', { href: safeUrl(contact.button.url) || '#contact', ...external(contact.button.url) }, c.linkLabel, icon('i-arrow'))))))));
}

const work = ({ work: c }) => section('work', heading(c.title, c.pill),
  h('div', { class: 'sphere', 'data-reveal': 'fade', role: 'group', 'aria-label': c.hint }), h('p', { class: 'hint', 'data-reveal': 'fade' }, c.hint));

const videos = ({ videos: c }) => section('videos', heading(c.title, c.pill, .92, 190),
  h('div', { class: 'reel', 'data-reveal': 'fade', role: 'group', 'aria-label': c.title }, h('div', { class: 'reel-track' })), h('p', { class: 'hint', 'data-reveal': 'fade' }, c.hint));

const clients = ({ clients: c }) => section('clients', heading(c.title, c.pill, .86, 240),
  h('div', { class: 'quotes', 'data-reveal': 'fade' }, h('div', { class: 'track', 'data-loop': -34, 'data-calm': true },
    c.items.map(q => h('article', { class: 'quote' }, h('div', {}, icon('i-quote'), h('p', {}, q.text), q.role && h('span', {}, q.role)))))));

const logos = ({ logos: c }) => section('logos', heading(c.title, c.pill),
  h('div', { class: 'reel', 'data-reveal': 'fade', role: 'group', 'aria-label': c.title }, h('div', { class: 'reel-track' })), h('p', { class: 'hint', 'data-reveal': 'fade' }, c.hint));

const reports = ({ reports: c }) => section('reports', heading(c.title, c.pill),
  h('div', { class: 'report-row', 'data-reveal': 'fade', role: 'group', 'aria-label': c.title }, h('div', { class: 'track', 'data-loop': -45, 'data-calm': true, 'data-hold': true }, c.items.map((item, i) => {
    const ratio = Math.min(1.8, Math.max(.5, +item.images[0].ratio || .7)), side = item.direction === 'ltr' ? 'ltr' : 'rtl';
    return h('button', { class: `report ${side}`, type: 'button', 'data-report': i, 'data-cursor': c.openLabel, 'aria-label': `${c.openLabel} ${item.title || `تقرير ${i + 1}`}`, vars: { '--r': ratio } },
      h('span', { class: 'report-book' }, item.images[1] && h('img', { class: 'report-inside', src: asset(item.images[1].src), alt: '', loading: 'lazy' }), h('img', { class: 'report-cover', src: asset(item.images[0].src), alt: '', loading: 'lazy' })),
      h('strong', {}, item.title), item.categoryEn && h('span', { class: 'latin-label' }, item.categoryEn));
  }))),
  h('div', { class: 'row-steps' }, [['i-prev', 'التقارير على اليمين', -1], ['i-next', 'التقارير على اليسار', 1]].map(([id, label, way]) => h('button', { class: 'round', type: 'button', 'aria-label': label, 'data-step': way }, icon(id)))),
  h('p', { class: 'hint', 'data-reveal': 'fade' }, c.hint));

/** Two rows moving in opposite directions; a short list fills both rows, starting at a different logo. */
const partners = ({ partners: c }) => {
  const all = c.logos.map((logo, i) => ({ ...logo, i })), half = Math.ceil(all.length / 2), split = all.length >= 8;
  const rows = split ? [all.slice(0, half), all.slice(half)] : [all, [...all.slice(half), ...all.slice(0, half)]];
  return section('partners', heading(c.title, c.pill, .86, 170), rows.map((row, n) =>
    h('div', { class: 'partner-row', 'data-reveal': 'fade', 'aria-hidden': n && !split ? 'true' : null }, h('div', { class: 'track', 'data-loop': n ? -40 : 40, 'data-calm': true },
      row.map(logo => h('div', { class: 'partner', 'data-logo': logo.i, vars: { '--r': logo.ratio || 1.6 } }, h('img', { src: asset(logo.src), alt: `شريك نجاح ${logo.i + 1}`, draggable: 'false' })))))));
};

function contactForm({ form: c }) {
  const field = (tag, name, label, props) => h('label', { class: tag === 'textarea' ? 'wide' : '' }, h('span', {}, label), h(tag, { name, required: true, ...props }));
  return c.show !== false && h('form', { class: 'contact-form', 'data-reveal': 'up' },
    c.title && h('h4', {}, c.title),
    field('input', 'name', c.name, { maxlength: 100, autocomplete: 'name' }),
    field('input', 'reply', c.reply, { maxlength: 150, dir: 'auto' }),
    field('textarea', 'message', c.message, { maxlength: 3000, rows: 5 }),
    // people never see this one; bots fill it in
    h('input', { class: 'trap', name: 'website', tabindex: -1, autocomplete: 'off', 'aria-hidden': 'true' }),
    h('button', { class: 'btn btn-solid', type: 'submit' }, h('span', {}, icon('i-send'), c.button)),
    h('p', { class: 'form-note', role: 'status' }));
}

const contact = ({ contact: c }) => h('section', { class: 'contact', id: 'contact', 'data-section': true }, h('div', { class: 'wrap' },
  c.pill && h('span', { class: 'tag', 'data-reveal': 'up' }, c.pill),
  h('div', { class: 'grow' }, h('h2', { class: 'mega', 'data-fit': .94, 'data-max': 260, 'data-letters': true, 'aria-label': c.title }, h('span', { class: 'fit', 'aria-hidden': 'true' }, c.title))),
  h('h3', { 'data-rise': true }, c.heading),
  h('p', { class: 'contact-lead', 'data-reveal': 'up', 'data-delay': 200 }, c.lead),
  contactForm(c),
  c.button.label && h('div', { 'data-reveal': 'scale', 'data-delay': 300 }, button(c.button.label, c.button.url, { class: 'contact-main', before: icon('i-send'), ...external(c.button.url) })),
  h('div', { class: 'socials', 'data-stagger': 90 }, c.socials.map(s => h('div', { 'data-reveal': 'up' }, button(s.label, s.url, { style: 'glass', before: icon(`s-${s.icon}`), ...external(s.url) }))))));

const BUILD = { about, ribbons, services, work, logos, reports, videos, partners, clients, contact };
const NOT_IN_MENU = ['ribbons', 'partners', 'contact']; // contact has its own button
const withImages = items => items.filter(item => item.images?.some(image => image.src)).map(item => ({ ...item, images: item.images.filter(image => image.src) }));

/** Draws the page and returns the content it used, with newer settings filled in. */
export function render(saved) {
  const content = withDefaults(saved);
  content.logos.items = withImages(content.logos.items);
  content.reports.items = withImages(content.reports.items);
  content.partners.logos = content.partners.logos.filter(logo => logo.src);
  // a section with nothing in it would only show a bare title
  const sections = { ...content.sections, home: true };
  if (!content.services.items.length) sections.services = false;
  if (!content.work.projects.some(p => p.images?.length)) sections.work = false;
  if (!content.logos.items.length) sections.logos = false;
  if (!content.reports.items.length) sections.reports = false;
  if (!content.partners.logos.length) sections.partners = false;
  if (!content.videos.items.length) sections.videos = false;
  if (!content.clients.items.length) sections.clients = false;
  if (!content.ribbons.length) sections.ribbons = false;
  const site = { ...content, sections };
  const { nav, brand, meta, footer } = site;
  const order = sectionOrder(content.order).filter(id => sections[id]);
  const links = ['home', ...order.filter(id => !NOT_IN_MENU.includes(id))].filter(id => sections[id] && nav[id]);

  applyTheme(content.theme);
  applyFonts(content.design);
  if (brand.logoHeight > 0) document.documentElement.style.setProperty('--logo', `${brand.logoHeight}px`);
  if (meta.favicon) { const link = document.querySelector('link[rel=icon]'); link.removeAttribute('type'); link.href = asset(meta.favicon); }
  document.title = meta.title;
  document.querySelector('meta[name=description]').content = meta.description;

  document.querySelector('#app').replaceChildren(
    h('header', { class: 'nav' },
      h('a', { class: 'logo', href: '#home', 'aria-label': brand.name }, brand.logoImage ? h('img', { src: asset(brand.logoImage), alt: brand.name }) : brand.logoText),
      h('nav', { class: 'menu', 'aria-label': 'القائمة الرئيسية' }, h('i'), links.map(id => h('a', { href: `#${id}`, 'data-link': id }, nav[id]))),
      sections.contact ? button(nav.cta, '#contact', { style: 'glass', arrow: true, 'data-link': 'contact' }) : h('span'),
      h('button', { class: 'burger', type: 'button', 'aria-label': 'فتح القائمة', 'aria-expanded': 'false', 'aria-controls': 'drawer' }, h('i'), h('i'))),
    h('div', { class: 'drawer', id: 'drawer' },
      links.map((id, i) => h('a', { href: `#${id}`, 'data-link': id, vars: { '--i': i } }, h('small', {}, two(i + 1)), nav[id])),
      sections.contact && button(nav.cta, '#contact', { arrow: true })),
    h('main', {}, hero(site, order[0]), ...order.map(id => {
      const el = BUILD[id](site);
      if (content.light?.[id]) el.classList.add('light');
      return el;
    })),
    h('footer', { class: 'footer' }, h('div', { class: 'wrap' }, h('span', {}, `© ${new Date().getFullYear()} ${footer.text}`),
      h('div', { class: 'footer-socials' }, footer.socials.filter(s => safeUrl(s.url)).map(s => h('a', { class: 'round', href: safeUrl(s.url), 'aria-label': s.label, title: s.label, ...external(s.url) }, icon(`s-${s.icon}`)))),
      h('a', { href: '#home' }, footer.toTop, icon('i-up')))),
    whatsappButton(content.contact, sections.contact));
  return content;
}

/** Until a number is set the button leads to the contact box. */
function whatsappButton({ whatsapp, whatsappText }, hasContact) {
  const link = whatsappLink(whatsapp, whatsappText);
  return (link || hasContact) && h('a', { class: 'whatsapp', href: link || '#contact', 'aria-label': 'تواصل عبر واتساب', title: 'واتساب', ...external(link) }, icon('s-whatsapp'));
}

// Values for settings added after the first release. The site and the dashboard both run saved
// content through withDefaults(), so an older site.json keeps working without being rewritten.

/** Default page order; the hero is always first. */
export const SECTION_IDS = ['about', 'ribbons', 'services', 'work', 'logos', 'reports', 'videos', 'partners', 'clients', 'contact'];

/** Saved order first. Unknown names are dropped; missing sections go just before their default neighbour. */
export function sectionOrder(order) {
  const result = [...new Set(Array.isArray(order) ? order : [])].filter(id => SECTION_IDS.includes(id));
  for (let i = SECTION_IDS.length - 1; i >= 0; i--) {
    if (result.includes(SECTION_IDS[i])) continue;
    const at = result.indexOf(SECTION_IDS[i + 1]);
    result.splice(at < 0 ? result.length : at, 0, SECTION_IDS[i]);
  }
  return result;
}

/** Title and number colours follow the palette until they are chosen. */
export const themeDefaults = (theme = {}) => ({
  title: theme.text || '#F9F9F9', number: theme.primary || '#59E5CA',
  altTitle: theme.altAccent || '#3644D3', altNumber: theme.altAccent || '#3644D3',
});

const DEFAULTS = {
  sections: { logos: true, reports: true, partners: true },
  light: { about: false, services: true, work: false, logos: true, reports: false, videos: false, partners: true, clients: true },
  nav: { logos: 'الشعارات', reports: 'التقارير' },
  design: { customFonts: [] },
  logos: { title: 'LOGOS', pill: 'أعمال الشعارات', hint: 'اضغط على أي شعار لعرض الهوية كاملة', nextProject: 'الشعار التالي', items: [] },
  reports: { title: 'REPORTS', pill: 'تصاميم التقارير', hint: 'اضغط على أي تقرير وتصفّحه مثل الدفتر', openLabel: 'تصفّح', items: [] },
  partners: { title: 'PARTNERS', pill: 'شركاء النجاح', paleBg: '', colorBg: '', logos: [] },
  contact: {
    whatsapp: '', whatsappText: '', notifyEmail: 'studio@adeeb.info', // same fallback as php/api.php
    form: {
      show: true, title: 'أرسل لي رسالة', name: 'الاسم', reply: 'رقم الجوال أو البريد الإلكتروني', message: 'اكتب رسالتك هنا',
      button: 'إرسال الرسالة', sent: 'وصلت رسالتك، سأرد عليك قريبًا.',
    },
  },
  footer: {
    socials: [
      { label: 'Facebook', url: 'https://www.facebook.com/', icon: 'facebook' },
      { label: 'Instagram', url: 'https://www.instagram.com/', icon: 'instagram' },
      { label: 'YouTube', url: 'https://www.youtube.com/', icon: 'youtube' },
      { label: 'X', url: 'https://x.com/', icon: 'x' },
    ],
  },
};

const isObject = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
function fill(target, defaults) {
  for (const [key, value] of Object.entries(defaults)) {
    if (target[key] === undefined) target[key] = structuredClone(value);
    else if (isObject(value) && isObject(target[key])) fill(target[key], value);
  }
}

/** A copy of `content` with every missing newer setting filled in. */
export function withDefaults(content) {
  const full = structuredClone(content);
  if (!isObject(full)) return full;
  if (isObject(full.theme)) fill(full.theme, themeDefaults(full.theme));
  fill(full, DEFAULTS);
  return full;
}

/** Link that opens a WhatsApp chat, or '' when there is no usable number. */
export function whatsappLink(number, text) {
  const digits = String(number || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '').replace(/^00/, '');
  return digits.length >= 8 ? `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}` : '';
}

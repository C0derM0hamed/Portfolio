// Field definitions, theme presets, defaults, and backup validation for content/site.json.
import { isValidPath } from './store.js';

export const ORIGINAL_PALETTE = Object.freeze({
  primary: '#59E5CA',
  secondary: '#59E5CA',
  glow: '#3644D3',
  text: '#F9F9F9',
  bgTop: '#333FC0',
  bg: '#1A2976',
  bgDeep: '#0C1E4E',
  bgSoft: '#272F6B',
  metal1: '#A3ABEE',
  metal2: '#C9CDF4',
  metal3: '#E8EAFA',
  orbitGlow: '#3644D3',
  altBg: '#F9F9F9',
  altText: '#272F6B',
  altAccent: '#3644D3',
});

// Optional in older content and backups: the site falls back when they are missing.
const NEW_THEME_KEYS = ['bgTop', 'altBg', 'altText', 'altAccent'];

export const THEME_KEYS = [
  { key: 'primary', label: 'اللون الأساسي', hint: 'الأزرار الرئيسية والعناصر المميزة' },
  { key: 'secondary', label: 'اللون الثانوي', hint: 'الحدود والتفاصيل المساندة' },
  { key: 'glow', label: 'لون الإضاءة', hint: 'الظلال الخفيفة حول الأزرار' },
  { key: 'text', label: 'لون النص', hint: 'النصوص الأساسية على الخلفية' },
  { key: 'bgTop', label: 'أعلى الخلفية', hint: 'الدرجة العلوية للخلفية' },
  { key: 'bg', label: 'الخلفية الرئيسية', hint: 'اللون الأساسي لصفحات الموقع' },
  { key: 'bgDeep', label: 'الخلفية الداكنة', hint: 'أسفل الخلفية وشاشة البداية' },
  { key: 'bgSoft', label: 'خلفية البطاقات', hint: 'خلفيات البطاقات واللوحات' },
  { key: 'metal1', label: 'العناوين الكبيرة — داكن', hint: 'الدرجة الأولى للعناوين الكبيرة' },
  { key: 'metal2', label: 'العناوين الكبيرة — وسط', hint: 'الدرجة الوسطى للعناوين الكبيرة' },
  { key: 'metal3', label: 'العناوين الكبيرة — فاتح', hint: 'الدرجة الفاتحة للعناوين الكبيرة' },
  { key: 'orbitGlow', label: 'إضاءة الواجهة', hint: 'الإضاءة الخلفية في الواجهة والفيديوهات' },
  { key: 'altBg', label: 'خلفية الأقسام الفاتحة', hint: 'لون الخلفية للأقسام الفاتحة' },
  { key: 'altText', label: 'نص الأقسام الفاتحة', hint: 'النصوص على الخلفية الفاتحة' },
  { key: 'altAccent', label: 'تمييز الأقسام الفاتحة', hint: 'الأيقونات والأرقام على الخلفية الفاتحة' },
];

export const THEME_PRESETS = [
  {
    id: 'adeeb-identity',
    name: 'هوية أديب (الأصلية)',
    palette: { ...ORIGINAL_PALETTE },
  },
  {
    id: 'rose-velvet',
    name: 'الوردي المخملي',
    palette: {
      primary: '#E07C98',
      secondary: '#F3B7C6',
      glow: '#C9637F',
      text: '#FFF5F1',
      bg: '#2B1C24',
      bgDeep: '#1E1319',
      bgSoft: '#35232D',
      metal1: '#8E6F7B',
      metal2: '#C9AEB7',
      metal3: '#F0DCE1',
      orbitGlow: '#742C45',
      bgTop: '#35232D',
      altBg: '#F9F9F9',
      altText: '#2B1C24',
      altAccent: '#742C45',
    },
  },
  {
    id: 'charcoal-gold',
    name: 'الذهبي الفحمي',
    palette: {
      primary: '#E5B469',
      secondary: '#F5D69E',
      glow: '#C48E40',
      text: '#FDF7EE',
      bg: '#1F1B18',
      bgDeep: '#151210',
      bgSoft: '#2B2521',
      metal1: '#8A7B69',
      metal2: '#C7B6A0',
      metal3: '#EFE3D2',
      orbitGlow: '#61421C',
      bgTop: '#2B2521',
      altBg: '#F9F9F9',
      altText: '#1F1B18',
      altAccent: '#61421C',
    },
  },
  {
    id: 'midnight-blue',
    name: 'الأزرق الليلي',
    palette: {
      primary: '#7CB8F0',
      secondary: '#B7DBFA',
      glow: '#508FCF',
      text: '#F1F7FF',
      bg: '#17202E',
      bgDeep: '#0F1621',
      bgSoft: '#222E40',
      metal1: '#6A7B92',
      metal2: '#A8B9CE',
      metal3: '#DCE8F5',
      orbitGlow: '#23476E',
      bgTop: '#222E40',
      altBg: '#F9F9F9',
      altText: '#17202E',
      altAccent: '#23476E',
    },
  },
  {
    id: 'deep-emerald',
    name: 'الزمردي الهادئ',
    palette: {
      primary: '#6FD1AE',
      secondary: '#ADEBD4',
      glow: '#46AC88',
      text: '#F0FBF7',
      bg: '#162420',
      bgDeep: '#0E1916',
      bgSoft: '#20332E',
      metal1: '#6A877D',
      metal2: '#A7C6BB',
      metal3: '#DCEEE7',
      orbitGlow: '#1D5642',
      bgTop: '#20332E',
      altBg: '#F9F9F9',
      altText: '#162420',
      altAccent: '#1D5642',
    },
  },
  {
    id: 'warm-terracotta',
    name: 'المرجاني الدافئ',
    palette: {
      primary: '#EE8B74',
      secondary: '#F8BCA8',
      glow: '#CF644D',
      text: '#FFF4F1',
      bg: '#251B1C',
      bgDeep: '#191213',
      bgSoft: '#332527',
      metal1: '#8D7470',
      metal2: '#C8B0AC',
      metal3: '#EFE0DD',
      orbitGlow: '#6B2C22',
      bgTop: '#332527',
      altBg: '#F9F9F9',
      altText: '#251B1C',
      altAccent: '#6B2C22',
    },
  },
  {
    id: 'royal-violet',
    name: 'البنفسجي الملكي',
    palette: {
      primary: '#B594F2',
      secondary: '#D8C4FA',
      glow: '#8D6AD4',
      text: '#F8F4FF',
      bg: '#20182C',
      bgDeep: '#16101F',
      bgSoft: '#2D223D',
      metal1: '#7D7194',
      metal2: '#B9AED0',
      metal3: '#E7E0F4',
      orbitGlow: '#472F75',
      bgTop: '#2D223D',
      altBg: '#F9F9F9',
      altText: '#20182C',
      altAccent: '#472F75',
    },
  },
];

export const SERVICE_ICONS = [
  { value: 1, label: '1 — نجمة إبداعية (جرافيك)', iconId: 'service-1' },
  { value: 2, label: '2 — جوال (سوشيال ميديا)', iconId: 'service-2' },
  { value: 3, label: '3 — شاشة تشغيل (مونتاج)', iconId: 'service-3' },
  { value: 4, label: '4 — إطار عمودي (ريلز وإعلانات)', iconId: 'service-4' },
  { value: 5, label: '5 — هدف ودقة (هوية بصرية)', iconId: 'service-5' },
  { value: 6, label: '6 — طابعة (تصميم المطبوعات)', iconId: 'service-6' },
];

export const SOCIAL_ICONS = [
  { value: 'instagram', label: 'Instagram', iconId: 's-instagram' },
  { value: 'whatsapp', label: 'WhatsApp', iconId: 's-whatsapp' },
  { value: 'facebook', label: 'Facebook', iconId: 's-facebook' },
  { value: 'behance', label: 'Behance', iconId: 's-behance' },
  { value: 'linkedin', label: 'LinkedIn', iconId: 's-linkedin' },
  { value: 'youtube', label: 'YouTube', iconId: 's-youtube' },
  { value: 'tiktok', label: 'TikTok', iconId: 's-tiktok' },
  { value: 'x', label: 'X (تويتر)', iconId: 's-x' },
  { value: 'email', label: 'البريد الإلكتروني', iconId: 's-email' },
  { value: 'link', label: 'رابط عام', iconId: 's-link' },
];

export const VIDEO_RATIOS = [
  { value: '9:16', label: '9:16 (عمودي — ريلز وتيك توك)' },
  { value: '16:9', label: '16:9 (أفقي — يوتيوب وإعلانات)' },
  { value: '1:1', label: '1:1 (مربع)' },
  { value: '4:5', label: '4:5 (عمودي سوشيال)' },
];

export const SECTION_NAMES = {
  about: 'من أنا',
  ribbons: 'الشريط المتحرك',
  services: 'الخدمات',
  work: 'الأعمال',
  videos: 'الفيديوهات',
  clients: 'آراء العملاء',
  contact: 'التواصل',
};

/** Same rule as the site: saved order first, unknown names dropped, missing sections appended. */
export function sectionOrder(order) {
  const saved = Array.isArray(order) ? order : [];
  return [...new Set([...saved, ...Object.keys(SECTION_NAMES)])].filter((id) => Object.hasOwn(SECTION_NAMES, id));
}

export const SECTIONS = [
  {
    id: 'brand',
    title: 'الهوية والشعار',
    description: 'الاسم والشعار والمسمى الوظيفي.',
    fields: [
      { key: 'brand.name', label: 'الاسم الظاهر', type: 'text', placeholder: 'أديب عبدالله', half: true },
      { key: 'brand.role', label: 'المسمى الوظيفي', type: 'text', dir: 'ltr', placeholder: 'Graphic Designer & Video Editor', half: true },
      { key: 'brand.logoImage', label: 'صورة الشعار (اختيارية)', type: 'image', slug: 'logo', hint: 'تظهر بدل نص الشعار في الشريط العلوي' },
      { key: 'brand.logoText', label: 'نص الشعار في القائمة', type: 'text', dir: 'ltr', hint: 'يظهر إذا لم تُرفع صورة شعار', half: true },
      { key: 'brand.logoHeight', label: 'ارتفاع الشعار (بكسل)', type: 'number', min: 20, max: 64, step: 1, half: true },
      { key: 'brand.introName', label: 'الاسم في شاشة البداية', type: 'text', dir: 'ltr', placeholder: 'ADEEB ABDALLAH' },
    ],
  },
  {
    id: 'theme',
    title: 'الألوان',
    description: 'اختر لوحة جاهزة أو عدّل ألوان الموقع مع فحص وضوح القراءة.',
    kind: 'theme',
    fields: THEME_KEYS.map((t) => ({
      key: `theme.${t.key}`,
      themeKey: t.key,
      label: t.label,
      hint: t.hint,
      type: 'color',
    })),
  },
  {
    id: 'design',
    title: 'الخطوط',
    description: 'خط النصوص العربية وخط العناوين والأرقام.',
    fields: [
      { key: 'design.arabicFont', label: 'خط النصوص العربية', type: 'select', half: true, options: ['Tajawal', 'Cairo', 'Almarai', 'IBM Plex Sans Arabic', 'Readex Pro', 'Alexandria', 'Noto Kufi Arabic', 'Changa'].map((f) => ({ value: f, label: f })) },
      { key: 'design.displayFont', label: 'خط العناوين والأرقام', type: 'select', half: true, options: ['Unbounded', 'Syne', 'Space Grotesk', 'Montserrat', 'Oxanium', 'Poppins'].map((f) => ({ value: f, label: f })) },
    ],
  },
  {
    id: 'nav',
    title: 'القائمة',
    description: 'أسماء الروابط في الشريط العلوي وقائمة الجوال.',
    fields: [
      { key: 'nav.home', label: 'الرئيسية', type: 'text', half: true },
      { key: 'nav.about', label: 'من أنا', type: 'text', half: true },
      { key: 'nav.services', label: 'خدماتي', type: 'text', half: true },
      { key: 'nav.work', label: 'أعمالي', type: 'text', half: true },
      { key: 'nav.videos', label: 'الفيديوهات', type: 'text', half: true },
      { key: 'nav.clients', label: 'آراء العملاء', type: 'text', half: true },
      { key: 'nav.cta', label: 'زر التواصل في القائمة', type: 'text' },
    ],
  },
  {
    id: 'hero',
    title: 'الواجهة الرئيسية',
    description: 'ما يراه الزائر فور فتح الموقع.',
    previewSectionId: 'home',
    fields: [
      { key: 'hero.hello', label: 'جملة الترحيب', type: 'text' },
      { key: 'hero.lead', label: 'الوصف المختصر', type: 'textarea', rows: 3 },
      {
        key: 'hero.image',
        label: 'الصورة الرئيسية',
        type: 'image',
        slug: 'hero',
        hint: 'الأفضل صورة PNG أو WebP مفرّغة الخلفية.',
      },
      {
        key: 'hero.imageMobile',
        label: 'صورة الجوال (اختيارية)',
        type: 'image',
        slug: 'hero-mobile',
        hint: 'تُعرض على الجوال فقط؛ وإلا تُستخدم الصورة الرئيسية.',
      },
      { key: 'hero.word', label: 'الكلمة الكبيرة في الخلفية', type: 'text', dir: 'ltr', placeholder: 'PORTFOLIO' },
      { key: 'hero.primaryBtn', label: 'نص الزر الرئيسي', type: 'text', half: true, advanced: true },
      { key: 'hero.secondaryBtn', label: 'نص الزر الثانوي', type: 'text', half: true, advanced: true },
      { key: 'hero.scroll', label: 'نص مؤشر النزول', type: 'text', dir: 'ltr', placeholder: 'SCROLL', half: true, advanced: true },
      { key: 'hero.wordMobileBreak', label: 'كسر الكلمة على الجوال', type: 'number', min: 0, max: 30, step: 1, hint: 'عدد الأحرف في السطر الأول (0 بدون كسر)', half: true, advanced: true },
    ],
  },
  {
    id: 'about',
    title: 'من أنا',
    description: 'النبذة التعريفية، البرامج، الإحصائيات وصورة القسم.',
    previewSectionId: 'about',
    fields: [
      { key: 'about.title', label: 'العنوان بالإنجليزية', type: 'text', dir: 'ltr', half: true },
      { key: 'about.pill', label: 'الشارة التعريفية', type: 'text', half: true },
      { key: 'about.lead', label: 'الفقرة الافتتاحية', type: 'textarea', rows: 3 },
      {
        key: 'about.paragraphs',
        label: 'فقرات النبذة',
        type: 'array',
        itemKind: 'string',
        addLabel: 'إضافة فقرة',
        itemLabel: 'فقرة',
        createItem: () => '',
        placeholder: 'اكتب فقرة جديدة...',
      },
      { key: 'about.image', label: 'صورة قسم من أنا', type: 'image', slug: 'about' },
      { key: 'about.toolsLabel', label: 'عنوان قائمة البرامج', type: 'text' },
      {
        key: 'about.tools',
        label: 'البرامج المستخدمة',
        type: 'array',
        itemKind: 'object',
        addLabel: 'إضافة برنامج',
        itemLabel: 'برنامج',
        titleKey: 'name',
        createItem: () => ({ short: 'Ae', name: 'Adobe After Effects' }),
        fields: [
          { key: 'short', label: 'الاختصار', type: 'text', dir: 'ltr', placeholder: 'Ps', half: true },
          { key: 'name', label: 'اسم البرنامج', type: 'text', dir: 'ltr', placeholder: 'Adobe Photoshop', half: true },
        ],
      },
      {
        key: 'about.stats',
        label: 'الأرقام والإحصائيات',
        type: 'array',
        itemKind: 'object',
        addLabel: 'إضافة إحصائية',
        itemLabel: 'إحصائية',
        titleKey: 'label',
        createItem: () => ({ value: 10, suffix: '+', label: 'مشروع جديد' }),
        fields: [
          { key: 'value', label: 'الرقم', type: 'number', min: 0, step: 1, half: true },
          { key: 'suffix', label: 'الرمز', type: 'text', dir: 'ltr', placeholder: '+', half: true },
          { key: 'label', label: 'الوصف', type: 'text', placeholder: 'سنوات خبرة' },
        ],
      },
      { key: 'about.cta', label: 'نص زر التواصل أسفل القسم', type: 'text' },
    ],
  },
  {
    id: 'ribbons',
    title: 'الشريط المتحرك',
    description: 'العبارات التي تتحرك بين الأقسام.',
    fields: [
      {
        key: 'ribbons',
        label: 'عبارات الشريط المتحرك',
        type: 'array',
        itemKind: 'string-line',
        addLabel: 'إضافة عبارة',
        itemLabel: 'عبارة',
        createItem: () => 'CREATIVE DESIGN',
        dir: 'ltr',
        placeholder: 'BRANDING',
      },
    ],
  },
  {
    id: 'services',
    title: 'الخدمات',
    description: 'الخدمات المعروضة للعملاء وأيقوناتها.',
    previewSectionId: 'services',
    fields: [
      { key: 'services.title', label: 'العنوان بالإنجليزية', type: 'text', dir: 'ltr', half: true },
      { key: 'services.pill', label: 'الشارة التعريفية', type: 'text', half: true },
      {
        key: 'services.items',
        label: 'قائمة الخدمات',
        type: 'array',
        itemKind: 'object',
        addLabel: 'إضافة خدمة',
        itemLabel: 'خدمة',
        titleKey: 'title',
        createItem: () => ({ title: 'خدمة جديدة', en: 'NEW SERVICE', icon: 1, desc: '' }),
        fields: [
          { key: 'title', label: 'اسم الخدمة', type: 'text', half: true },
          { key: 'en', label: 'الاسم بالإنجليزية', type: 'text', dir: 'ltr', half: true },
          { key: 'icon', label: 'الأيقونة', type: 'icon-service' },
          { key: 'desc', label: 'وصف الخدمة', type: 'textarea', rows: 3 },
        ],
      },
      { key: 'services.linkLabel', label: 'نص رابط طلب الخدمة', type: 'text' },
    ],
  },
  {
    id: 'work',
    title: 'الأعمال',
    description: 'المشاريع ومعرض الصور لكل مشروع.',
    previewSectionId: 'work',
    fields: [
      { key: 'work.title', label: 'العنوان بالإنجليزية', type: 'text', dir: 'ltr', half: true },
      { key: 'work.pill', label: 'الشارة التعريفية', type: 'text', half: true },
      {
        key: 'work.projects',
        label: 'المشاريع',
        type: 'array',
        itemKind: 'object',
        addLabel: 'إضافة مشروع',
        itemLabel: 'مشروع',
        titleKey: 'title',
        createItem: () => ({ title: 'مشروع جديد', categoryEn: 'BRAND IDENTITY', images: [] }),
        fields: [
          { key: 'title', label: 'عنوان المشروع', type: 'text', half: true },
          { key: 'categoryEn', label: 'التصنيف بالإنجليزية', type: 'text', dir: 'ltr', placeholder: 'SOCIAL MEDIA', half: true },
          { key: 'images', label: 'صور المشروع', type: 'project-images', slug: 'project' },
        ],
      },
      { key: 'work.hint', label: 'تلميح أسفل الكرة', type: 'text', advanced: true },
      { key: 'work.nextProject', label: 'نص زر المشروع التالي', type: 'text', half: true, advanced: true },
      { key: 'work.viewLabel', label: 'كلمة المؤشر فوق التصميم', type: 'text', half: true, advanced: true },
      { key: 'work.countOne', label: 'صيغة العدد: 1', type: 'text', half: true, advanced: true },
      { key: 'work.countTwo', label: 'صيغة العدد: 2', type: 'text', half: true, advanced: true },
      { key: 'work.countFew', label: 'صيغة العدد: 3 إلى 10', type: 'text', half: true, advanced: true },
      { key: 'work.countMany', label: 'صيغة العدد: أكثر من 10', type: 'text', half: true, advanced: true },
      { key: 'work.minTiles', label: 'أقل عدد بطاقات على الكرة', type: 'number', min: 0, max: 26, step: 1, hint: '0 لإيقاف تكرار التصاميم على الكرة.', advanced: true },
    ],
  },
  {
    id: 'videos',
    title: 'الفيديوهات',
    description: 'مقاطع المونتاج والريلز وأغلفتها.',
    previewSectionId: 'videos',
    fields: [
      { key: 'videos.title', label: 'العنوان بالإنجليزية', type: 'text', dir: 'ltr', half: true },
      { key: 'videos.pill', label: 'الشارة التعريفية', type: 'text', half: true },
      {
        key: 'videos.items',
        label: 'قائمة الفيديوهات',
        type: 'array',
        itemKind: 'object',
        addLabel: 'إضافة فيديو',
        itemLabel: 'فيديو',
        titleKey: 'title',
        createItem: () => ({ title: 'فيديو جديد', type: 'Reels', src: '', poster: '', ratio: '9:16' }),
        fields: [
          { key: 'title', label: 'عنوان الفيديو', type: 'text', half: true },
          { key: 'type', label: 'النوع بالإنجليزية', type: 'text', dir: 'ltr', placeholder: 'Reels', half: true },
          { key: 'src', label: 'ملف الفيديو', type: 'video', slug: 'video' },
          { key: 'ratio', label: 'نسبة الأبعاد', type: 'select', options: VIDEO_RATIOS },
          { key: 'poster', label: 'صورة الغلاف', type: 'image', slug: 'poster', hint: 'تُلتقط تلقائيًا من الفيديو ويمكنك استبدالها هنا.' },
        ],
      },
      { key: 'videos.hint', label: 'تلميح أسفل الفيديوهات', type: 'text', half: true },
      { key: 'videos.playLabel', label: 'كلمة المؤشر فوق الفيديو', type: 'text', half: true },
    ],
  },
  {
    id: 'clients',
    title: 'آراء العملاء',
    description: 'شهادات وتقييمات العملاء.',
    previewSectionId: 'clients',
    fields: [
      { key: 'clients.title', label: 'العنوان بالإنجليزية', type: 'text', dir: 'ltr', half: true },
      { key: 'clients.pill', label: 'الشارة التعريفية', type: 'text', half: true },
      {
        key: 'clients.items',
        label: 'التقييمات',
        type: 'array',
        itemKind: 'object',
        addLabel: 'إضافة رأي عميل',
        itemLabel: 'تقييم',
        titleKey: 'role',
        createItem: () => ({ text: '', role: 'اسم العميل' }),
        fields: [
          { key: 'role', label: 'اسم العميل أو صفته', type: 'text' },
          { key: 'text', label: 'نص الرأي', type: 'textarea', rows: 3 },
        ],
      },
    ],
  },
  {
    id: 'contact',
    title: 'التواصل',
    description: 'دعوة التواصل، الزر الرئيسي، وحسابات الشبكات الاجتماعية.',
    previewSectionId: 'contact',
    fields: [
      { key: 'contact.title', label: 'العنوان بالإنجليزية', type: 'text', dir: 'ltr', half: true },
      { key: 'contact.pill', label: 'الشارة التعريفية', type: 'text', half: true },
      { key: 'contact.heading', label: 'العنوان التشجيعي', type: 'text' },
      { key: 'contact.lead', label: 'الفقرة التوضيحية', type: 'textarea', rows: 3 },
      { key: 'contact.button.label', label: 'نص زر التواصل الرئيسي', type: 'text', half: true },
      { key: 'contact.button.url', label: 'رابط زر التواصل الرئيسي', type: 'url', dir: 'ltr', placeholder: 'https://www.instagram.com/', half: true },
      {
        key: 'contact.socials',
        label: 'حسابات التواصل الاجتماعي',
        type: 'array',
        itemKind: 'object',
        addLabel: 'إضافة حساب تواصل',
        itemLabel: 'حساب',
        titleKey: 'label',
        createItem: () => ({ label: 'حساب جديد', url: 'https://', icon: 'instagram' }),
        fields: [
          { key: 'label', label: 'اسم الزر', type: 'text', placeholder: 'حسابي على Instagram', half: true },
          { key: 'url', label: 'الرابط', type: 'url', dir: 'ltr', placeholder: 'https://...', half: true },
          { key: 'icon', label: 'الأيقونة', type: 'icon-social' },
        ],
      },
    ],
  },
  {
    id: 'footer',
    title: 'الفوتر',
    description: 'شريط الحقوق السفلي وزر العودة للأعلى.',
    fields: [
      { key: 'footer.text', label: 'نص الحقوق (بعد © السنة)', type: 'text', half: true },
      { key: 'footer.toTop', label: 'نص زر العودة للأعلى', type: 'text', half: true },
    ],
  },
  {
    id: 'meta',
    title: 'إعدادات SEO',
    description: 'عنوان الموقع ووصفه في محركات البحث.',
    fields: [
      { key: 'meta.title', label: 'عنوان الموقع', type: 'text' },
      { key: 'meta.description', label: 'وصف الموقع', type: 'textarea', rows: 3 },
      { key: 'meta.favicon', label: 'أيقونة الموقع في المتصفح', type: 'image', slug: 'favicon', hint: 'صورة مربعة PNG أو SVG.' },
    ],
  },
  {
    id: 'sections',
    title: 'ترتيب وإظهار الأقسام',
    description: 'رتّب أقسام الموقع وتحكّم بظهورها وخلفيتها.',
    kind: 'sections',
    fields: [
      { key: 'sections.about', label: 'من أنا', type: 'boolean' },
      { key: 'sections.ribbons', label: 'الشريط المتحرك', type: 'boolean' },
      { key: 'sections.services', label: 'الخدمات', type: 'boolean' },
      { key: 'sections.work', label: 'الأعمال', type: 'boolean' },
      { key: 'sections.videos', label: 'الفيديوهات', type: 'boolean' },
      { key: 'sections.clients', label: 'آراء العملاء', type: 'boolean' },
      { key: 'sections.contact', label: 'التواصل', type: 'boolean' },
      { key: 'light.about', label: 'خلفية فاتحة: من أنا', type: 'boolean' },
      { key: 'light.services', label: 'خلفية فاتحة: الخدمات', type: 'boolean' },
      { key: 'light.work', label: 'خلفية فاتحة: الأعمال', type: 'boolean' },
      { key: 'light.videos', label: 'خلفية فاتحة: الفيديوهات', type: 'boolean' },
      { key: 'light.clients', label: 'خلفية فاتحة: آراء العملاء', type: 'boolean' },
      { key: 'design.intro', label: 'شاشة البداية المتحركة', type: 'boolean' },
      { key: 'design.cursor', label: 'المؤشر الدائري على الكمبيوتر', type: 'boolean' },
    ],
  },
];

const OPTIONAL_FIELDS = [
  ['brand.logoHeight', 'number'], ['design.arabicFont', 'string'], ['design.displayFont', 'string'], ['design.intro', 'boolean'], ['design.cursor', 'boolean'],
  ['work.viewLabel', 'string'], ['work.countOne', 'string'], ['work.countTwo', 'string'], ['work.countFew', 'string'], ['work.countMany', 'string'], ['work.minTiles', 'number'], ['videos.playLabel', 'string'],
];

// ---------------------------------------------------------------------------
// Path helpers & URL/shape validation
// ---------------------------------------------------------------------------

export function getAt(obj, path) {
  if (!path) return obj;
  let cur = obj;
  for (const part of path.split('.')) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

export function setAt(obj, path, value) {
  const parts = path.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!cur[key] || typeof cur[key] !== 'object') cur[key] = {};
    cur = cur[key];
  }
  cur[parts[parts.length - 1]] = value;
}

/** Accept only https:, http:, mailto:, tel: or relative URLs (rejects javascript:, data:, etc.). */
export function isSafeLinkUrl(value) {
  const s = String(value ?? '').trim();
  if (!s) return true;
  if (/[\u0000-\u001F\u007F]/.test(s)) return false;
  if (s.startsWith('//')) return false;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s);
  if (scheme && !['https', 'http', 'mailto', 'tel'].includes(scheme[1].toLowerCase())) return false;
  try {
    const base = typeof location !== 'undefined' ? location.href : 'https://example.com/admin/';
    const u = new URL(s, base);
    return ['https:', 'http:', 'mailto:', 'tel:'].includes(u.protocol);
  } catch {
    return false;
  }
}

/** Media URL field accepts https:// URLs or safe local site-root paths (assets/, uploads/). */
export function isSafeMediaUrl(value) {
  const s = String(value ?? '').trim();
  if (!s) return true;
  if (/[\u0000-\u001F\u007F]/.test(s)) return false;
  if (/^https:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      return u.protocol === 'https:' && Boolean(u.hostname);
    } catch {
      return false;
    }
  }
  if (/^(uploads|assets)\//.test(s) && !s.includes('..') && !s.includes('\\')) {
    return s.startsWith('uploads/') ? isValidPath(s) : true;
  }
  return false;
}

/** Collect every referenced `uploads/...` path inside a site content object. */
export function extractUploadPaths(content) {
  const found = new Set();
  const walk = (node) => {
    if (typeof node === 'string') {
      if (node.startsWith('uploads/') && isValidPath(node)) found.add(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (node && typeof node === 'object') {
      for (const val of Object.values(node)) walk(val);
    }
  };
  walk(content);
  return found;
}

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const VALID_RATIOS = new Set(['9:16', '16:9', '1:1', '4:5']);
const VALID_SOCIAL_ICONS = new Set(SOCIAL_ICONS.map((i) => i.value));

/** Validates imported/loaded JSON shape against the site.json contract. Returns string[] of Arabic errors. */
export function validateSiteShape(data) {
  const errors = [];
  if (!isPlainObject(data)) return ['يجب أن يكون الملف كائن JSON صالح.'];

  const reqObj = (key, label) => {
    if (!isPlainObject(data[key])) errors.push(`القسم "${label}" (${key}) مفقود أو غير صالح.`);
    return isPlainObject(data[key]) ? data[key] : null;
  };
  const reqStr = (obj, key, label) => {
    if (typeof obj[key] !== 'string') errors.push(`الحقل "${label}" يجب أن يكون نصًا.`);
  };
  const checkMedia = (val, label) => {
    if (typeof val !== 'string' || !isSafeMediaUrl(val)) errors.push(`مسار أو رابط "${label}" غير صالح.`);
  };
  const checkLink = (val, label) => {
    if (typeof val !== 'string' || !isSafeLinkUrl(val)) errors.push(`الرابط "${label}" غير صالح أو غير آمن.`);
  };

  const meta = reqObj('meta', 'إعدادات SEO');
  if (meta) {
    reqStr(meta, 'title', 'meta.title');
    reqStr(meta, 'description', 'meta.description');
  }

  const theme = reqObj('theme', 'الألوان');
  if (theme) {
    for (const t of THEME_KEYS) {
      if (theme[t.key] === undefined && NEW_THEME_KEYS.includes(t.key)) continue;
      if (!isHex(theme[t.key])) errors.push(`اللون theme.${t.key} يجب أن يكون بصيغة #RRGGBB.`);
    }
  }

  const brand = reqObj('brand', 'الهوية والشعار');
  if (brand) {
    for (const k of ['name', 'logoText', 'introName', 'role']) reqStr(brand, k, `brand.${k}`);
    checkMedia(brand.logoImage, 'brand.logoImage');
  }

  const nav = reqObj('nav', 'القائمة');
  if (nav) {
    for (const k of ['home', 'about', 'services', 'work', 'videos', 'clients', 'cta']) reqStr(nav, k, `nav.${k}`);
  }

  const sections = reqObj('sections', 'ترتيب وإظهار الأقسام');
  if (sections) {
    for (const k of ['about', 'ribbons', 'services', 'work', 'videos', 'clients', 'contact']) {
      if (typeof sections[k] !== 'boolean') errors.push(`sections.${k} يجب أن يكون قيمة منطقية (true/false).`);
    }
  }

  for (const [k, v] of Object.entries(data?.light ?? {})) {
    if (typeof v !== 'boolean') errors.push(`light.${k} يجب أن يكون قيمة منطقية (true/false).`);
  }

  // Added after the first release: checked only when present, the site has fallbacks.
  for (const [path, type] of OPTIONAL_FIELDS) {
    const v = getAt(data, path);
    if (v !== undefined && (typeof v !== type || (type === 'number' && !Number.isFinite(v)))) errors.push(`الحقل ${path} غير صالح.`);
  }
  if (data?.order !== undefined && (!Array.isArray(data.order) || data.order.some((id) => !Object.hasOwn(SECTION_NAMES, id)))) {
    errors.push('order يجب أن تكون قائمة بأسماء أقسام معروفة.');
  }
  if (data?.meta?.favicon !== undefined) checkMedia(data.meta.favicon, 'meta.favicon');

  const hero = reqObj('hero', 'الواجهة الرئيسية');
  if (hero) {
    for (const k of ['word', 'hello', 'lead', 'primaryBtn', 'secondaryBtn', 'scroll']) reqStr(hero, k, `hero.${k}`);
    if (typeof hero.wordMobileBreak !== 'number' || !Number.isFinite(hero.wordMobileBreak)) {
      errors.push('hero.wordMobileBreak يجب أن يكون رقمًا.');
    }
    checkMedia(hero.image, 'hero.image');
    checkMedia(hero.imageMobile, 'hero.imageMobile');
  }

  const about = reqObj('about', 'من أنا');
  if (about) {
    for (const k of ['title', 'pill', 'lead', 'toolsLabel', 'cta']) reqStr(about, k, `about.${k}`);
    checkMedia(about.image, 'about.image');
    if (!Array.isArray(about.paragraphs) || about.paragraphs.some((p) => typeof p !== 'string')) {
      errors.push('about.paragraphs يجب أن تكون مصفوفة نصوص.');
    }
    if (!Array.isArray(about.tools) || about.tools.some((t) => !isPlainObject(t) || typeof t.short !== 'string' || typeof t.name !== 'string')) {
      errors.push('about.tools غير صالحة.');
    }
    if (!Array.isArray(about.stats) || about.stats.some((s) => !isPlainObject(s) || typeof s.value !== 'number' || typeof s.suffix !== 'string' || typeof s.label !== 'string')) {
      errors.push('about.stats غير صالحة.');
    }
  }

  if (!Array.isArray(data.ribbons) || data.ribbons.some((w) => typeof w !== 'string')) {
    errors.push('ribbons يجب أن تكون مصفوفة نصوص.');
  }

  const services = reqObj('services', 'الخدمات');
  if (services) {
    for (const k of ['title', 'pill', 'linkLabel']) reqStr(services, k, `services.${k}`);
    if (!Array.isArray(services.items) || services.items.some((s) => !isPlainObject(s) || typeof s.title !== 'string' || typeof s.en !== 'string' || typeof s.desc !== 'string' || typeof s.icon !== 'number')) {
      errors.push('services.items غير صالحة.');
    }
  }

  const work = reqObj('work', 'الأعمال');
  if (work) {
    for (const k of ['title', 'pill', 'hint', 'nextProject']) reqStr(work, k, `work.${k}`);
    if (!Array.isArray(work.projects)) {
      errors.push('work.projects يجب أن تكون مصفوفة.');
    } else {
      work.projects.forEach((p, idx) => {
        if (!isPlainObject(p) || typeof p.title !== 'string' || typeof p.categoryEn !== 'string' || !Array.isArray(p.images)) {
          errors.push(`المشروع رقم ${idx + 1} في work.projects غير صالح.`);
          return;
        }
        p.images.forEach((img, j) => {
          if (!isPlainObject(img) || typeof img.ratio !== 'number' || !Number.isFinite(img.ratio) || img.ratio <= 0) {
            errors.push(`أبعاد الصورة ${j + 1} في المشروع ${idx + 1} غير صالحة.`);
          }
          checkMedia(img?.src, `work.projects[${idx}].images[${j}].src`);
        });
      });
    }
  }

  const videos = reqObj('videos', 'الفيديوهات');
  if (videos) {
    for (const k of ['title', 'pill', 'hint']) reqStr(videos, k, `videos.${k}`);
    if (!Array.isArray(videos.items)) {
      errors.push('videos.items يجب أن تكون مصفوفة.');
    } else {
      videos.items.forEach((v, idx) => {
        if (!isPlainObject(v) || typeof v.title !== 'string' || typeof v.type !== 'string' || !VALID_RATIOS.has(v.ratio)) {
          errors.push(`الفيديو رقم ${idx + 1} في videos.items غير صالح.`);
          return;
        }
        checkMedia(v.src, `videos.items[${idx}].src`);
        checkMedia(v.poster, `videos.items[${idx}].poster`);
      });
    }
  }

  const clients = reqObj('clients', 'آراء العملاء');
  if (clients) {
    for (const k of ['title', 'pill']) reqStr(clients, k, `clients.${k}`);
    if (!Array.isArray(clients.items) || clients.items.some((c) => !isPlainObject(c) || typeof c.text !== 'string' || typeof c.role !== 'string')) {
      errors.push('clients.items غير صالحة.');
    }
  }

  const contact = reqObj('contact', 'التواصل');
  if (contact) {
    for (const k of ['pill', 'title', 'heading', 'lead']) reqStr(contact, k, `contact.${k}`);
    if (!isPlainObject(contact.button) || typeof contact.button.label !== 'string') {
      errors.push('contact.button غير صالح.');
    } else {
      checkLink(contact.button.url, 'contact.button.url');
    }
    if (!Array.isArray(contact.socials)) {
      errors.push('contact.socials يجب أن تكون مصفوفة.');
    } else {
      contact.socials.forEach((s, idx) => {
        if (!isPlainObject(s) || typeof s.label !== 'string' || !VALID_SOCIAL_ICONS.has(s.icon)) {
          errors.push(`حساب التواصل رقم ${idx + 1} غير صالح.`);
          return;
        }
        checkLink(s.url, `contact.socials[${idx}].url`);
      });
    }
  }

  const footer = reqObj('footer', 'الفوتر');
  if (footer) {
    reqStr(footer, 'text', 'footer.text');
    reqStr(footer, 'toTop', 'footer.toTop');
  }

  return errors;
}

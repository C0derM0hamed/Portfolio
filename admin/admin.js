// Dashboard controller: startup mode detection, GitHub connect, undo/redo, live preview, save & backup.
import { $, h, svgIcon, uid } from './dom.js';
import {
  detectMode,
  createLocalStore,
  createCloudStore,
  createGitHubStore,
  guessRepo,
  StoreError,
} from './store.js';
import {
  SECTIONS,
  extractUploadPaths,
  listMedia,
  validateSiteShape,
  isSafeLinkUrl,
  isEmailOrEmpty,
  isSafeMediaUrl,
} from './schema.js';
import { renderSectionForm } from './fields.js';
import { withDefaults } from '../assets/js/defaults.js';

const PREFS_KEY = 'portfolio_admin_repo_prefs_v1';
const LOCAL_CREDS_KEY = 'portfolio_admin_github_v1';
const SESSION_CREDS_KEY = 'portfolio_admin_github_session_v1';
const EMAIL_KEY = 'portfolio_admin_email_v1';
const MAX_UNDO = 100;

const SECTION_GROUPS = [
  { title: 'التصميم', ids: ['brand', 'theme', 'design'] },
  { title: 'الصفحة الرئيسية', ids: ['hero', 'about', 'ribbons', 'services', 'work', 'logos', 'reports', 'videos', 'partners', 'clients', 'contact', 'footer'] },
  { title: 'الإعدادات', ids: ['nav', 'meta', 'sections'] },
];

const SECTION_ICONS = {
  brand: 'i-sec-brand',
  theme: 'i-sec-theme',
  design: 'i-sec-design',
  hero: 'i-sec-hero',
  about: 'i-sec-about',
  ribbons: 'i-sec-ribbons',
  services: 'i-sec-services',
  work: 'i-sec-work',
  videos: 'i-video',
  logos: 'i-sec-logos',
  reports: 'i-sec-reports',
  partners: 'i-sec-partners',
  inbox: 'i-sec-inbox',
  clients: 'i-sec-clients',
  contact: 'i-sec-contact',
  footer: 'i-sec-footer',
  nav: 'i-sec-nav',
  meta: 'i-sec-meta',
  sections: 'i-sec-sections',
};

// Not part of the site content: messages from the contact box, when the server collects them.
const INBOX = { id: 'inbox', title: 'الرسائل', description: 'رسائل الزوار من صندوق التواصل. لا تحتاج إلى حفظ.' };
const findSection = (id) => (id === 'inbox' && state.messages ? INBOX : SECTIONS.find((s) => s.id === id) || SECTIONS[0]);

function getGroupedSections() {
  const byId = new Map(SECTIONS.map((s) => [s.id, s]));
  const assigned = new Set();
  const groups = SECTION_GROUPS.map((g) => {
    const items = [];
    for (const id of g.ids) {
      const sec = byId.get(id);
      if (sec) {
        items.push(sec);
        assigned.add(id);
      }
    }
    return { title: g.title, items };
  });
  const last = groups[groups.length - 1];
  for (const sec of SECTIONS) {
    if (!assigned.has(sec.id)) last.items.push(sec);
  }
  if (state.messages) groups.unshift({ title: 'الزوار', items: [INBOX] });
  return groups.filter((g) => g.items.length > 0);
}

const ERROR_MESSAGES = {
  auth: 'فشل التحقق من الهوية. تأكد من صلاحية رمز الوصول (Token) وأنه لم تنتهِ صلاحيته.',
  not_found: 'تعذّر العثور على المستودع أو الفرع أو ملف المحتوى (content/site.json). تأكد من اسم المالك والمستودع والفرع.',
  permission: 'لا يملك الرمز صلاحية التعديل على هذا المستودع. فعّل صلاحية Contents: Read and write للمستودع فقط.',
  conflict: 'تم تعديل محتوى الموقع من مكان آخر منذ آخر تحميل. لم يتم الكتابة فوق النسخة الأحدث.',
  network: 'تعذّر الاتصال بالخادم أو بـ GitHub. تحقّق من الاتصال بالإنترنت وحاول مرة أخرى.',
  too_large: 'حجم أحد الملفات يتجاوز الحد الأقصى المسموح به (100 ميجابايت).',
  invalid: 'البيانات أو مسار أحد الملفات غير صالح. راجع المدخلات وحاول مجددًا.',
  rate_limited: 'محاولات كثيرة خاطئة. انتظر 15 دقيقة ثم حاول مرة أخرى.',
};

const CLOUD_ERROR_MESSAGES = {
  auth: 'البريد الإلكتروني أو كلمة المرور غير صحيحة.',
  network: 'تعذّر الاتصال بالخادم. تحقّق من الاتصال بالإنترنت وحاول مرة أخرى.',
  not_found: 'تعذّر العثور على محتوى الموقع.',
  permission: 'رفض الخادم الطلب. حدّث الصفحة وحاول مرة أخرى.',
};

const appRoot = $('#app');
const toastsRoot = $('#toasts');
const modalRoot = $('#modal-root');

const state = {
  mode: 'local', // 'local' | 'cloud' | 'github'
  store: null,
  messages: null, // contact box messages, or null when the server has none to offer
  connectionLabel: '',
  revision: '',
  savedContent: null,
  draft: null,
  activeSectionId: SECTIONS[0].id,
  pendingFiles: new Map(), // path -> { path, blob, objectUrl }
  sessionObjectUrls: new Map(), // path -> objectUrl (kept for session preview)
  videoNotices: new Map(), // videoSrc -> notice text
  undoStack: [],
  redoStack: [],
  changeSeq: 0,
  isSaving: false,
  saveProgress: 0,
  previewDevice: globalThis.matchMedia?.('(max-width: 600px)').matches ? 'mobile' : 'desktop',
  mobilePreviewOpen: false,
  previewReady: false,
  pendingScrollTo: null,
  previewTimer: null,
  previewIframe: null,
  previewResizeObserver: null,
};

// ---------------------------------------------------------------------------
// Storage helpers (never log token or put it in a URL)
// ---------------------------------------------------------------------------

function readRepoPrefs() {
  const guessed = guessRepo(window.location);
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return { ...guessed, remember: true };
    const parsed = JSON.parse(raw);
    return {
      owner: typeof parsed.owner === 'string' && parsed.owner ? parsed.owner : guessed.owner,
      repo: typeof parsed.repo === 'string' && parsed.repo ? parsed.repo : guessed.repo,
      branch: typeof parsed.branch === 'string' && parsed.branch ? parsed.branch : guessed.branch,
      remember: parsed.remember !== false,
    };
  } catch {
    return { ...guessed, remember: true };
  }
}

function writeRepoPrefs({ owner, repo, branch, remember }) {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({ owner, repo, branch, remember: Boolean(remember) }));
  } catch { /* ignore storage quota */ }
}

function readStoredCredentials() {
  for (const [storage, remember] of [[localStorage, true], [sessionStorage, false]]) {
    try {
      const raw = storage.getItem(remember ? LOCAL_CREDS_KEY : SESSION_CREDS_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.owner && parsed.repo && parsed.branch && parsed.token) {
        return { ...parsed, remember };
      }
    } catch { /* ignore */ }
  }
  return null;
}

function saveCredentials({ owner, repo, branch, token, remember }) {
  clearStoredToken();
  writeRepoPrefs({ owner, repo, branch, remember });
  const payload = JSON.stringify({ owner, repo, branch, token });
  try {
    if (remember) localStorage.setItem(LOCAL_CREDS_KEY, payload);
    else sessionStorage.setItem(SESSION_CREDS_KEY, payload);
  } catch { /* ignore */ }
}

function clearStoredToken() {
  try { localStorage.removeItem(LOCAL_CREDS_KEY); } catch { /* ignore */ }
  try { sessionStorage.removeItem(SESSION_CREDS_KEY); } catch { /* ignore */ }
}

// ---------------------------------------------------------------------------
// Dirty state & Undo/Redo
// ---------------------------------------------------------------------------

function isDirty() {
  if (!state.draft || !state.savedContent) return false;
  return JSON.stringify(state.draft) !== JSON.stringify(state.savedContent);
}

function isSectionDirty(sectionId) {
  if (!state.draft || !state.savedContent) return false;
  // The section-order screen edits three top-level keys.
  const keys = sectionId === 'sections' ? ['sections', 'order', 'light'] : [sectionId];
  return keys.some((k) => JSON.stringify(state.draft[k]) !== JSON.stringify(state.savedContent[k]));
}

function updateTopbarStatus() {
  const dirty = isDirty();
  const dirtyPill = $('#dirty-indicator');
  if (dirtyPill) {
    dirtyPill.classList.toggle('is-dirty', dirty);
    dirtyPill.textContent = dirty ? 'غير محفوظ' : 'محفوظ';
  }
  const canUndo = state.undoStack.length > 0 && !state.isSaving;
  const canRedo = state.redoStack.length > 0 && !state.isSaving;
  const canDiscard = dirty && !state.isSaving;
  const canSave = !state.isSaving;

  const undoBtn = $('#btn-undo');
  if (undoBtn) undoBtn.disabled = !canUndo;
  const redoBtn = $('#btn-redo');
  if (redoBtn) redoBtn.disabled = !canRedo;
  const discardBtn = $('#btn-discard');
  if (discardBtn) discardBtn.disabled = !canDiscard;
  const saveBtn = $('#btn-save');
  if (saveBtn) saveBtn.disabled = !canSave;

  for (const el of document.querySelectorAll('[data-action="undo"]')) el.disabled = !canUndo;
  for (const el of document.querySelectorAll('[data-action="redo"]')) el.disabled = !canRedo;
  for (const el of document.querySelectorAll('[data-action="discard"]')) el.disabled = !canDiscard;
  for (const el of document.querySelectorAll('[data-action="save"]')) el.disabled = !canSave;
}

const hasNewMessages = () => Boolean(state.messages?.some((m) => !m.read));

function updateSidebarNavStates() {
  const sectionsFlags = state.draft?.sections || {};
  for (const btn of appRoot.querySelectorAll('.nav-item')) {
    const id = btn.dataset.section;
    btn.classList.toggle('is-active', id === state.activeSectionId);
    btn.setAttribute('aria-current', id === state.activeSectionId ? 'page' : 'false');
    const isHidden = Object.prototype.hasOwnProperty.call(sectionsFlags, id) && sectionsFlags[id] === false;
    btn.classList.toggle('is-hidden-section', isHidden);
    btn.classList.toggle('is-dirty-section', id === 'inbox' ? hasNewMessages() : isSectionDirty(id));
  }
  const activeSection = findSection(state.activeSectionId);
  const mobileLabel = appRoot.querySelector('.mobile-section-label');
  if (mobileLabel && activeSection) mobileLabel.textContent = activeSection.title;
}

function commitChange(mutator, { coalesceKey = null, rerender = false, previewMode = 'content' } = {}) {
  if (!state.draft) return null;
  const before = structuredClone(state.draft);
  const res = mutator(state.draft);
  if (res === false) return null;
  const after = structuredClone(state.draft);
  if (JSON.stringify(before) === JSON.stringify(after)) return null;

  const now = Date.now();
  const top = state.undoStack[state.undoStack.length - 1];
  let changeId;
  if (coalesceKey && top && top.coalesceKey === coalesceKey && (now - top.timestamp) < 900) {
    top.after = after;
    top.timestamp = now;
    changeId = top.id;
  } else {
    changeId = ++state.changeSeq;
    state.undoStack.push({ id: changeId, before, after, coalesceKey, timestamp: now });
    if (state.undoStack.length > MAX_UNDO) state.undoStack.shift();
  }
  state.redoStack = [];

  updateTopbarStatus();
  updateSidebarNavStates();
  if (rerender) renderSectionWorkspace();
  if (previewMode === 'theme') sendPreviewTheme();
  else schedulePreviewContent();
  return changeId;
}

function undo() {
  if (state.isSaving || state.undoStack.length === 0) return;
  const entry = state.undoStack.pop();
  state.redoStack.push(entry);
  state.draft = structuredClone(entry.before);
  renderSectionWorkspace();
  updateTopbarStatus();
  updateSidebarNavStates();
  sendPreviewTheme();
  sendPreviewContent();
}

function redo() {
  if (state.isSaving || state.redoStack.length === 0) return;
  const entry = state.redoStack.pop();
  state.undoStack.push(entry);
  state.draft = structuredClone(entry.after);
  renderSectionWorkspace();
  updateTopbarStatus();
  updateSidebarNavStates();
  sendPreviewTheme();
  sendPreviewContent();
}

// ---------------------------------------------------------------------------
// Toasts & Modals
// ---------------------------------------------------------------------------

function toast(message, { kind = 'info', duration = 4500, actionLabel, onAction } = {}) {
  let el;
  const dismiss = () => {
    if (!el || !el.isConnected) return;
    el.remove();
  };
  el = h('div', { class: `toast is-${kind}`, role: kind === 'error' ? 'alert' : 'status' },
    h('span', { class: 'toast-msg' }, message),
    h('div', { class: 'toast-actions' },
      actionLabel && onAction && h('button', {
        type: 'button',
        class: 'btn btn-soft btn-xs',
        onclick: () => {
          dismiss();
          onAction();
        },
      }, actionLabel),
      h('button', {
        type: 'button',
        class: 'icon-btn',
        'aria-label': 'إغلاق الإشعار',
        onclick: dismiss,
      }, svgIcon('i-close'))
    )
  );
  toastsRoot.append(el);
  if (duration > 0) setTimeout(dismiss, duration);
  return dismiss;
}

function toastDelete(message, changeId, fallbackRestore) {
  toast(message, {
    kind: 'info',
    duration: 6500,
    actionLabel: 'تراجع',
    onAction: () => {
      const top = state.undoStack[state.undoStack.length - 1];
      if (top && top.id === changeId) undo();
      else fallbackRestore();
    },
  });
}

function closeModal() {
  modalRoot.replaceChildren();
}

function openModal({ title, bodyNodes, actions }) {
  closeModal();
  const prevFocus = document.activeElement;
  const finish = () => {
    closeModal();
    window.removeEventListener('keydown', onKey);
    prevFocus?.focus?.();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      finish();
    }
  };
  window.addEventListener('keydown', onKey);

  const card = h('div', { class: 'modal-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('h2', {}, title),
    ...bodyNodes,
    h('div', { class: 'modal-actions' },
      actions.map((act) =>
        h('button', {
          type: 'button',
          class: `btn ${act.variant || 'btn-ghost'} btn-sm`,
          onclick: () => {
            finish();
            act.onClick?.();
          },
        }, act.label)
      )
    )
  );
  const backdrop = h('div', {
    class: 'modal-backdrop',
    onclick: (e) => { if (e.target === backdrop) finish(); },
  }, card);
  modalRoot.append(backdrop);
  card.querySelector('button')?.focus();
}

// ---------------------------------------------------------------------------
// Media Blob Registry
// ---------------------------------------------------------------------------

function registerPendingFile(path, blob) {
  const prev = state.pendingFiles.get(path);
  if (prev?.objectUrl && prev.objectUrl !== state.sessionObjectUrls.get(path)) {
    URL.revokeObjectURL(prev.objectUrl);
  }
  const objectUrl = URL.createObjectURL(blob);
  state.pendingFiles.set(path, { path, blob, objectUrl });
  state.sessionObjectUrls.set(path, objectUrl);
  return objectUrl;
}

function getPreviewAssets() {
  const map = {};
  if (!state.draft) return map;
  const referenced = [...extractUploadPaths(state.draft)].sort();
  for (const path of referenced) {
    const url = state.sessionObjectUrls.get(path);
    if (url) map[path] = url;
  }
  return map;
}

function revokeAllSessionUrls() {
  for (const url of state.sessionObjectUrls.values()) {
    try { URL.revokeObjectURL(url); } catch { /* ignore */ }
  }
  state.sessionObjectUrls.clear();
  state.pendingFiles.clear();
}

// ---------------------------------------------------------------------------
// Live Preview Bridge (postMessage protocol)
// ---------------------------------------------------------------------------

function sendPreviewContent(scrollTo = null) {
  clearTimeout(state.previewTimer);
  if (!state.draft) return;
  if (!state.previewReady || !state.previewIframe?.contentWindow) {
    if (scrollTo) state.pendingScrollTo = scrollTo;
    return;
  }
  const payload = {
    type: 'preview-content',
    content: structuredClone(state.draft),
    assets: getPreviewAssets(),
  };
  if (scrollTo) payload.scrollTo = scrollTo;
  state.previewIframe.contentWindow.postMessage(payload, window.location.origin);
}

function sendPreviewTheme() {
  if (!state.draft || !state.previewReady || !state.previewIframe?.contentWindow) return;
  state.previewIframe.contentWindow.postMessage(
    { type: 'preview-theme', theme: { ...state.draft.theme } },
    window.location.origin
  );
}

function schedulePreviewContent() {
  clearTimeout(state.previewTimer);
  state.previewTimer = setTimeout(() => sendPreviewContent(), 500);
}

function updatePreviewScale() {
  const stage = $('#preview-stage');
  const wrap = $('#preview-frame-wrap');
  const iframe = state.previewIframe;
  if (!stage || !wrap || !iframe) return;

  const isMobile = state.previewDevice === 'mobile';
  const targetW = isMobile ? 390 : 1440;
  const targetH = isMobile ? 844 : 900;
  const availW = Math.max(180, stage.clientWidth - 24);
  const availH = Math.max(180, stage.clientHeight - 24);
  const scale = Math.min(1, availW / targetW, availH / targetH);

  wrap.classList.toggle('is-mobile', isMobile);
  wrap.style.width = `${Math.round(targetW * scale)}px`;
  wrap.style.height = `${Math.round(targetH * scale)}px`;
  iframe.style.width = `${targetW}px`;
  iframe.style.height = `${targetH}px`;
  iframe.style.transform = `scale(${scale})`;
}

window.addEventListener('message', (event) => {
  if (event.origin !== window.location.origin) return;
  if (!state.previewIframe || event.source !== state.previewIframe.contentWindow) return;
  if (!event.data || typeof event.data !== 'object') return;
  if (event.data.type === 'preview-ready') {
    state.previewReady = true;
    const targetScroll = state.pendingScrollTo;
    state.pendingScrollTo = null;
    sendPreviewContent(targetScroll);
  }
});

// ---------------------------------------------------------------------------
// Actions: Save, Discard, Backup Export/Import, Logout
// ---------------------------------------------------------------------------

function mapStoreError(err) {
  if (state.mode === 'cloud' && err && CLOUD_ERROR_MESSAGES[err.code]) return CLOUD_ERROR_MESSAGES[err.code];
  if (err && err.code && ERROR_MESSAGES[err.code]) return ERROR_MESSAGES[err.code];
  if (err instanceof StoreError && ERROR_MESSAGES[err.code]) return ERROR_MESSAGES[err.code];
  return 'حدث خطأ غير متوقع أثناء العملية. حاول مرة أخرى.';
}

function validateBeforeSave(content) {
  const problems = [];
  if (!isEmailOrEmpty(content?.contact?.notifyEmail)) problems.push('البريد الذي تصله رسائل صندوق التواصل غير صحيح.');
  if (!isSafeLinkUrl(content?.contact?.button?.url)) {
    problems.push('رابط زر التواصل الرئيسي غير صالح.');
  }
  (content?.contact?.socials || []).forEach((s, idx) => {
    if (!isSafeLinkUrl(s?.url)) problems.push(`رابط حساب التواصل رقم ${idx + 1} غير صالح.`);
  });
  (content?.footer?.socials || []).forEach((s, idx) => {
    if (!isSafeLinkUrl(s?.url)) problems.push(`رابط أيقونة نهاية الصفحة رقم ${idx + 1} غير صالح.`);
  });
  for (const [key, val] of Object.entries(content?.theme || {})) {
    if (!/^#[0-9a-f]{6}$/i.test(String(val || ''))) {
      problems.push(`قيمة اللون theme.${key} يجب أن تكون بصيغة #RRGGBB.`);
    }
  }
  for (const [label, path] of listMedia(content)) {
    if (!isSafeMediaUrl(path || '')) problems.push(`مسار الملف غير صالح: ${label}.`);
  }
  return problems;
}

function setSaveProgress(ratio) {
  state.saveProgress = ratio;
  const barWrap = $('#save-progress');
  const bar = $('#save-progress-bar');
  if (!barWrap || !bar) return;
  barWrap.hidden = !state.isSaving;
  bar.style.width = `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`;
}

function exportBackupJson() {
  if (!state.draft) return;
  const json = JSON.stringify(state.draft, null, 2) + '\n';
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const date = new Date().toISOString().slice(0, 10);
  const a = h('a', { href: url, download: `site-backup-${date}.json` });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('تم تنزيل نسخة احتياطية بصيغة JSON.', { kind: 'ok' });
}

async function importBackupFile(file) {
  if (!file) return;
  let parsed;
  try {
    const text = await file.text();
    parsed = JSON.parse(text);
  } catch {
    toast('ملف JSON غير صالح أو تالف.', { kind: 'error' });
    return;
  }
  const errors = validateSiteShape(parsed);
  if (errors.length > 0) {
    openModal({
      title: 'ملف النسخة الاحتياطية غير مطابق للبنية المطلوبة',
      bodyNodes: [
        h('p', {}, 'لم يتم استيراد الملف لوجود الأخطاء التالية:'),
        h('ul', { class: 'modal-list' }, errors.slice(0, 10).map((e) => h('li', {}, e))),
      ],
      actions: [{ label: 'إغلاق', variant: 'btn-primary' }],
    });
    return;
  }
  commitChange((draft) => {
    for (const k of Object.keys(draft)) delete draft[k];
    Object.assign(draft, withDefaults(parsed));
  }, { rerender: true });
  sendPreviewTheme();
  sendPreviewContent();
  toast('تم استيراد النسخة الاحتياطية بنجاح.', { kind: 'ok' });
}

async function reloadLatestFromStore() {
  try {
    const loaded = await state.store.load();
    state.savedContent = withDefaults(loaded.content);
    state.draft = structuredClone(state.savedContent);
    state.revision = loaded.revision;
    state.undoStack = [];
    state.redoStack = [];
    revokeAllSessionUrls();
    state.videoNotices.clear();
    renderDashboard();
    toast('تم تحميل أحدث نسخة من الموقع.', { kind: 'ok' });
  } catch (err) {
    toast(mapStoreError(err), { kind: 'error' });
  }
}

// Keep a copy of files a save is about to delete, so undo can bring them back.
async function keepDeletedFiles(paths) {
  let complete = true;
  for (const path of paths) {
    if (state.pendingFiles.has(path)) continue;
    try {
      const res = await fetch(`../${path}`);
      if (!res.ok) throw new Error(String(res.status));
      registerPendingFile(path, await res.blob());
    } catch {
      complete = false;
    }
  }
  return complete;
}

async function handleSave() {
  if (state.isSaving || !state.store || !state.draft) return;

  const problems = validateBeforeSave(state.draft);
  if (problems.length > 0) {
    openModal({
      title: 'راجع الحقول قبل الحفظ',
      bodyNodes: [
        h('p', {}, 'توجد قيم غير صالحة يجب تصحيحها أولًا:'),
        h('ul', { class: 'modal-list' }, problems.map((p) => h('li', {}, p))),
      ],
      actions: [{ label: 'حسنًا', variant: 'btn-primary' }],
    });
    return;
  }

  state.isSaving = true;
  updateTopbarStatus();
  setSaveProgress(0.05);

  // Snapshot: the user may keep typing while the save is running.
  const content = structuredClone(state.draft);
  const referenced = extractUploadPaths(content);
  const previouslySaved = extractUploadPaths(state.savedContent);
  const files = [];
  for (const path of referenced) {
    const pending = state.pendingFiles.get(path);
    if (pending && !(pending.saved && previouslySaved.has(path))) files.push({ path, blob: pending.blob });
  }
  const deletes = [...previouslySaved].filter((p) => !referenced.has(p));

  try {
    const undoSafe = await keepDeletedFiles(deletes);
    const res = await state.store.save({
      content,
      files,
      deletes,
      revision: state.revision,
      message: 'تحديث محتوى الموقع من لوحة التحكم',
      onProgress: (p) => setSaveProgress(p),
    });

    state.revision = res.revision;
    state.savedContent = content;
    // Blobs stay in memory so an undo followed by another save can upload them again.
    for (const f of files) {
      const pending = state.pendingFiles.get(f.path);
      if (pending) pending.saved = true;
    }
    if (!undoSafe) {
      state.undoStack = [];
      state.redoStack = [];
    }

    if (state.mode === 'github') {
      toast('تم حفظ التعديلات ونشرها على GitHub. سيظهر التحديث على الموقع المباشر خلال دقيقة تقريبًا.', {
        kind: 'ok',
        duration: 7500,
      });
    } else if (state.mode === 'cloud') {
      toast('تم الحفظ، والتعديلات ظهرت على الموقع الآن.', { kind: 'ok' });
    } else {
      toast('تم حفظ التعديلات على الخادم المحلي بنجاح.', { kind: 'ok' });
    }
  } catch (err) {
    if (err?.code === 'conflict') {
      openModal({
        title: 'تعارض في النسخة (Conflict)',
        bodyNodes: [
          h('p', {}, ERROR_MESSAGES.conflict),
          h('p', {}, 'يمكنك تنزيل تعديلاتك الحالية كملف JSON للاحتفاظ بها، أو تحميل أحدث نسخة منشورَة الآن.'),
        ],
        actions: [
          { label: 'إغلاق', variant: 'btn-ghost' },
          { label: 'تصدير تعديلاتي (JSON)', variant: 'btn-soft', onClick: exportBackupJson },
          { label: 'تحميل أحدث نسخة', variant: 'btn-primary', onClick: reloadLatestFromStore },
        ],
      });
    } else if (state.mode === 'cloud' && err?.code === 'auth') {
      openReloginModal();
    } else {
      toast(mapStoreError(err), { kind: 'error', duration: 6500 });
    }
  } finally {
    state.isSaving = false;
    setSaveProgress(0);
    updateTopbarStatus();
    updateSidebarNavStates();
  }
}

function handleDiscard() {
  if (!isDirty() || state.isSaving) return;
  openModal({
    title: 'تجاهل التغييرات غير المحفوظة؟',
    bodyNodes: [
      h('p', {}, 'سيتم التراجع عن جميع التعديلات منذ آخر حفظ والعودة للنسخة المحفوظة.'),
    ],
    actions: [
      { label: 'إلغاء', variant: 'btn-ghost' },
      {
        label: 'نعم، تجاهل التغييرات',
        variant: 'btn-primary',
        onClick: () => {
          state.draft = structuredClone(state.savedContent);
          state.undoStack = [];
          state.redoStack = [];
          state.pendingFiles.clear();
          state.videoNotices.clear();
          renderSectionWorkspace();
          updateTopbarStatus();
          updateSidebarNavStates();
          sendPreviewTheme();
          sendPreviewContent();
          toast('تم تجاهل التغييرات واستعادة النسخة المحفوظة.');
        },
      },
    ],
  });
}

function handleLogout() {
  const cloud = state.mode === 'cloud';
  const performLogout = async () => {
    if (cloud) {
      try {
        await state.store.logout();
      } catch (err) {
        toast(mapStoreError(err), { kind: 'error' }); // still signed in: say so instead of pretending
        return;
      }
    } else {
      clearStoredToken();
    }
    revokeAllSessionUrls();
    state.store = null;
    state.messages = null;
    if (state.activeSectionId === 'inbox') state.activeSectionId = SECTIONS[0].id;
    state.draft = null;
    state.savedContent = null;
    state.revision = '';
    state.undoStack = [];
    state.redoStack = [];
    state.videoNotices.clear();
    state.previewReady = false;
    state.previewResizeObserver?.disconnect();
    if (cloud) renderLoginScreen();
    else renderConnectScreen();
    toast(cloud ? 'تم تسجيل الخروج.' : 'تم تسجيل الخروج ومسح رمز الوصول.');
  };

  if (isDirty()) {
    openModal({
      title: 'تسجيل الخروج مع وجود تعديلات؟',
      bodyNodes: [h('p', {}, 'لديك تغييرات غير محفوظة سيتم فقدانها عند تسجيل الخروج.')],
      actions: [
        { label: 'البقاء', variant: 'btn-ghost' },
        { label: cloud ? 'تسجيل الخروج' : 'تسجيل الخروج ومسح الرمز', variant: 'btn-primary', onClick: performLogout },
      ],
    });
  } else {
    performLogout();
  }
}

// ---------------------------------------------------------------------------
// Views: Loading, Connect Screen, Dashboard
// ---------------------------------------------------------------------------

function renderStatusScreen(message, { error = false, retryFn = null } = {}) {
  appRoot.replaceChildren(
    h('main', { class: 'center-screen' },
      h('div', { class: 'status-card', role: error ? 'alert' : 'status' },
        error ? svgIcon('i-warn') : h('div', { class: 'spinner', 'aria-hidden': 'true' }),
        h('p', {}, message),
        retryFn && h('button', { type: 'button', class: 'btn btn-primary btn-sm', onclick: retryFn }, 'إعادة المحاولة')
      )
    )
  );
}

/** Email/password form (online back-ends). `onSuccess` runs once the session cookie is set. */
function loginForm(store, onSuccess) {
  const emailId = uid('login-email');
  const passwordId = uid('login-password');
  const rememberId = uid('login-remember');
  let savedEmail = '';
  try { savedEmail = localStorage.getItem(EMAIL_KEY) || ''; } catch { /* ignore */ }

  const emailInput = h('input', {
    id: emailId, type: 'email', name: 'email', class: 'input ltr', dir: 'ltr', required: true, autocomplete: 'username', value: savedEmail,
  });
  const passwordInput = h('input', {
    id: passwordId, type: 'password', name: 'password', class: 'input ltr', dir: 'ltr', required: true, autocomplete: 'current-password',
  });
  const rememberInput = h('input', { id: rememberId, type: 'checkbox', checked: true });
  const toggleBtn = h('button', {
    type: 'button',
    class: 'btn btn-ghost btn-sm',
    'aria-label': 'إظهار أو إخفاء كلمة المرور',
    onclick: () => {
      const shown = passwordInput.type === 'text';
      passwordInput.type = shown ? 'password' : 'text';
      toggleBtn.textContent = shown ? 'إظهار' : 'إخفاء';
    },
  }, 'إظهار');
  const errorBox = h('p', { class: 'field-error', role: 'alert', hidden: true });
  const submitBtn = h('button', { type: 'submit', class: 'btn btn-primary' }, 'تسجيل الدخول');

  return h('form', {
    class: 'connect-form',
    onsubmit: async (e) => {
      e.preventDefault();
      errorBox.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'جاري الدخول...';
      try {
        const email = emailInput.value.trim();
        await store.login({ email, password: passwordInput.value, remember: rememberInput.checked });
        try {
          if (rememberInput.checked) localStorage.setItem(EMAIL_KEY, email);
          else localStorage.removeItem(EMAIL_KEY);
        } catch { /* ignore */ }
        await onSuccess();
      } catch (err) {
        errorBox.textContent = mapStoreError(err);
        errorBox.hidden = false;
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'تسجيل الدخول';
      }
    },
  },
    h('div', { class: 'field' }, h('label', { class: 'field-label', for: emailId }, 'البريد الإلكتروني'), emailInput),
    h('div', { class: 'field' },
      h('label', { class: 'field-label', for: passwordId }, 'كلمة المرور'),
      h('div', { class: 'token-row' }, passwordInput, toggleBtn)
    ),
    h('label', { class: 'check-row', for: rememberId }, rememberInput, h('span', {}, 'تذكّرني على هذا الجهاز')),
    errorBox,
    submitBtn
  );
}

function renderLoginScreen() {
  const store = createCloudStore();
  appRoot.replaceChildren(
    h('main', { class: 'center-screen' },
      h('section', { class: 'connect-card', 'aria-label': 'تسجيل الدخول' },
        h('div', { class: 'connect-head' },
          h('h1', {}, 'لوحة تحكم البورتفوليو'),
          h('p', {}, 'سجّل الدخول لتعديل محتوى الموقع.')
        ),
        loginForm(store, () => openCloudDashboard(store))
      )
    )
  );
}

/** The session ended while editing: sign in again without losing the draft. */
function openReloginModal(resume = handleSave) {
  openModal({
    title: 'انتهت الجلسة',
    bodyNodes: [
      h('p', {}, 'سجّل الدخول مرة أخرى للمتابعة. تعديلاتك ما زالت موجودة.'),
      loginForm(state.store, () => {
        closeModal();
        resume();
      }),
    ],
    actions: [{ label: 'إغلاق', variant: 'btn-ghost' }],
  });
}

async function openCloudDashboard(store) {
  const loaded = await store.load();
  enterDashboard({ store, label: 'متصل', content: loaded.content, revision: loaded.revision });
}

function renderConnectScreen(initialError = '') {
  const prefs = readRepoPrefs();
  const ownerId = uid('gh-owner');
  const repoId = uid('gh-repo');
  const branchId = uid('gh-branch');
  const tokenId = uid('gh-token');
  const rememberId = uid('gh-rem');

  const ownerInput = h('input', { id: ownerId, type: 'text', class: 'input ltr', dir: 'ltr', required: true, value: prefs.owner });
  const repoInput = h('input', { id: repoId, type: 'text', class: 'input ltr', dir: 'ltr', required: true, value: prefs.repo });
  const branchInput = h('input', { id: branchId, type: 'text', class: 'input ltr', dir: 'ltr', required: true, value: prefs.branch });
  const tokenInput = h('input', {
    id: tokenId,
    type: 'password',
    class: 'input ltr',
    dir: 'ltr',
    required: true,
    autocomplete: 'current-password',
    placeholder: 'github_pat_...',
  });
  const rememberInput = h('input', { id: rememberId, type: 'checkbox', checked: prefs.remember });
  const toggleTokenBtn = h('button', {
    type: 'button',
    class: 'btn btn-ghost btn-sm',
    'aria-label': 'إظهار أو إخفاء الرمز',
    onclick: () => {
      const shown = tokenInput.type === 'text';
      tokenInput.type = shown ? 'password' : 'text';
      toggleTokenBtn.textContent = shown ? 'إظهار' : 'إخفاء';
    },
  }, 'إظهار');

  const errorBox = h('p', { class: 'field-error', role: 'alert', hidden: !initialError }, initialError);
  const submitBtn = h('button', { type: 'submit', class: 'btn btn-primary' }, 'اتصال وفتح لوحة التحكم');

  const form = h('form', {
    class: 'connect-form',
    onsubmit: async (e) => {
      e.preventDefault();
      const owner = ownerInput.value.trim();
      const repo = repoInput.value.trim();
      const branch = branchInput.value.trim() || 'main';
      const token = tokenInput.value.trim();
      const remember = rememberInput.checked;

      if (!owner || !repo || !branch || !token) {
        errorBox.textContent = 'يُرجى تعبئة جميع الحقول ورمز الوصول الشخصي.';
        errorBox.hidden = false;
        return;
      }

      errorBox.hidden = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'جاري التحقق من الاتصال...';

      try {
        const candidate = createGitHubStore({ owner, repo, branch, token });
        const verified = await candidate.verify();
        const loaded = await candidate.load();
        saveCredentials({ owner, repo, branch, token, remember });
        tokenInput.value = '';
        enterDashboard({
          store: candidate,
          label: verified.label || `${owner}/${repo} · ${branch}`,
          content: loaded.content,
          revision: loaded.revision,
        });
      } catch (err) {
        errorBox.textContent = mapStoreError(err);
        errorBox.hidden = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'اتصال وفتح لوحة التحكم';
      }
    },
  },
    h('div', { class: 'connect-grid' },
      h('div', { class: 'field' }, h('label', { class: 'field-label', for: ownerId }, 'المالك (Owner)'), ownerInput),
      h('div', { class: 'field' }, h('label', { class: 'field-label', for: repoId }, 'المستودع (Repo)'), repoInput),
      h('div', { class: 'field' }, h('label', { class: 'field-label', for: branchId }, 'الفرع (Branch)'), branchInput)
    ),
    h('div', { class: 'field' },
      h('label', { class: 'field-label', for: tokenId }, 'رمز الوصول الشخصي (Fine-grained Token)'),
      h('div', { class: 'token-row' }, tokenInput, toggleTokenBtn)
    ),
    h('label', { class: 'check-row', for: rememberId },
      rememberInput,
      h('span', {}, 'تذكّرني على هذا الجهاز')
    ),
    errorBox,
    submitBtn
  );

  const guide = h('div', { class: 'token-guide' },
    h('h2', {}, 'خطوات إنشاء رمز وصول آمن (مرة واحدة):'),
    h('ol', {},
      h('li', {}, 'افتح صفحة إنشاء الرمز على GitHub: ',
        h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener noreferrer' }, 'إنشاء Fine-grained Token')
      ),
      h('li', {}, 'اكتب اسمًا للرمز (مثل ', h('bdi', { dir: 'ltr' }, 'Portfolio Admin'), ') وحدّد مدة الصلاحية.'),
      h('li', {}, 'من ', h('strong', {}, h('bdi', { dir: 'ltr' }, 'Repository access')), ' اختر ', h('strong', {}, h('bdi', { dir: 'ltr' }, 'Only select repositories')), ' وحدد هذا المستودع فقط.'),
      h('li', {}, 'من ', h('strong', {}, h('bdi', { dir: 'ltr' }, 'Permissions ← Repository permissions')), ' اجعل ', h('strong', {}, h('bdi', { dir: 'ltr' }, 'Contents')), ' على ', h('strong', {}, h('bdi', { dir: 'ltr' }, 'Read and write')), '.'),
      h('li', {}, 'اضغط ', h('strong', {}, h('bdi', { dir: 'ltr' }, 'Generate token')), ' ثم انسخه والصقه في الحقل أعلاه.')
    )
  );

  appRoot.replaceChildren(
    h('main', { class: 'center-screen' },
      h('section', { class: 'connect-card', 'aria-label': 'الاتصال بمستودع GitHub' },
        h('div', { class: 'connect-head' },
          h('h1', {}, 'لوحة تحكم البورتفوليو'),
          h('p', {}, 'أدخل بيانات المستودع ورمز الوصول لتعديل محتوى الموقع ونشره مباشرة.')
        ),
        form,
        guide
      )
    )
  );
}

function renderSectionWorkspace() {
  const editorPane = $('#editor-pane');
  if (!editorPane) return;
  const section = findSection(state.activeSectionId);

  const fieldCtx = {
    getDraft: () => state.draft,
    getPreviewAssets,
    registerPendingFile,
    commitChange,
    toast,
    toastDelete,
    getVideoNotice: (src) => state.videoNotices.get(src) || '',
    setVideoNotice: (src, msg) => {
      if (!src) return;
      if (msg) state.videoNotices.set(src, msg);
      else state.videoNotices.delete(src);
    },
  };

  editorPane.replaceChildren(
    h('header', { class: 'section-header' },
      h('h2', {}, section.title),
      section.description && h('p', {}, section.description)
    ),
    section === INBOX ? renderInbox() : renderSectionForm(section, fieldCtx)
  );
}

async function switchSection(sectionId) {
  state.activeSectionId = sectionId;
  if (sectionId === 'inbox') {
    await loadMessages();
    if (state.activeSectionId !== 'inbox') return;
  }
  renderSectionWorkspace();
  if (sectionId === 'inbox' && state.messages.some((m) => !m.read)) changeMessages({ read: true });
  updateSidebarNavStates();
  const editorPane = $('#editor-pane');
  if (editorPane) editorPane.scrollTop = 0;

  const section = findSection(sectionId);
  if (section?.previewSectionId) {
    sendPreviewContent(section.previewSectionId);
  }
}

function setMobilePreviewOpen(open) {
  state.mobilePreviewOpen = Boolean(open);
  const pane = $('#preview-pane');
  if (pane) pane.classList.toggle('is-mobile-open', state.mobilePreviewOpen);
  document.body.classList.toggle('is-preview-open', state.mobilePreviewOpen);
  if (state.mobilePreviewOpen) {
    requestAnimationFrame(() => updatePreviewScale());
  }
}

let activeSheetCleanup = null;

function closeSheet() {
  if (activeSheetCleanup) {
    const fn = activeSheetCleanup;
    activeSheetCleanup = null;
    fn();
  }
}

function openSheet({ title, bodyNodes }) {
  closeSheet();
  const prevFocus = document.activeElement;
  document.body.classList.add('is-sheet-open');

  const closeBtn = h('button', {
    type: 'button',
    class: 'icon-btn sheet-close',
    'aria-label': 'إغلاق',
    onclick: () => closeSheet(),
  }, svgIcon('i-close'));

  const card = h('div', { class: 'sheet-card', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheet-head' },
      h('h2', {}, title),
      closeBtn
    ),
    h('div', { class: 'sheet-body' }, ...bodyNodes)
  );

  const backdrop = h('div', {
    class: 'sheet-backdrop',
    onclick: (e) => { if (e.target === backdrop) closeSheet(); },
  }, card);

  const getFocusable = () => [...card.querySelectorAll(
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
  )];

  const onKey = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSheet();
      return;
    }
    if (e.key === 'Tab') {
      const focusable = getFocusable();
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  window.addEventListener('keydown', onKey);
  modalRoot.append(backdrop);

  activeSheetCleanup = () => {
    window.removeEventListener('keydown', onKey);
    document.body.classList.remove('is-sheet-open');
    backdrop.remove();
    prevFocus?.focus?.();
  };

  const firstTarget = card.querySelector('.sheet-nav-item.is-active') || getFocusable()[0];
  firstTarget?.focus();
}

function openSectionsSheet() {
  const sectionsFlags = state.draft?.sections || {};
  const groups = getGroupedSections();
  const bodyNodes = groups.map((group) =>
    h('div', { class: 'sheet-group' },
      h('div', { class: 'sheet-group-title' }, group.title),
      group.items.map((sec) => {
        const isActive = sec.id === state.activeSectionId;
        const isHidden = Object.prototype.hasOwnProperty.call(sectionsFlags, sec.id) && sectionsFlags[sec.id] === false;
        const dirty = sec === INBOX ? hasNewMessages() : isSectionDirty(sec.id);
        return h('button', {
          type: 'button',
          class: `sheet-nav-item${isActive ? ' is-active' : ''}${isHidden ? ' is-hidden-section' : ''}${dirty ? ' is-dirty-section' : ''}`,
          'aria-current': isActive ? 'page' : 'false',
          onclick: () => {
            switchSection(sec.id);
            closeSheet();
          },
        },
          h('span', { class: 'sheet-nav-main' },
            svgIcon(SECTION_ICONS[sec.id] || 'i-sec-sections'),
            h('span', {}, sec.title)
          ),
          h('span', { class: 'sheet-nav-meta' },
            dirty && h('span', { class: 'nav-dot', 'aria-label': sec === INBOX ? 'رسائل جديدة' : 'تغييرات غير محفوظة' }),
            isActive && svgIcon('i-check')
          )
        );
      })
    )
  );
  openSheet({ title: 'أقسام الموقع', bodyNodes });
}

function openMoreSheet(importInput) {
  const dirty = isDirty();
  const items = [
    h('button', {
      type: 'button',
      class: 'sheet-action-item is-danger',
      dataset: { action: 'discard' },
      disabled: !dirty || state.isSaving,
      onclick: () => {
        closeSheet();
        handleDiscard();
      },
    }, svgIcon('i-discard'), h('span', {}, 'تجاهل التغييرات')),
    h('button', {
      type: 'button',
      class: 'sheet-action-item',
      onclick: () => {
        closeSheet();
        exportBackupJson();
      },
    }, svgIcon('i-download'), h('span', {}, 'تصدير JSON')),
    h('button', {
      type: 'button',
      class: 'sheet-action-item',
      onclick: () => {
        closeSheet();
        importInput.click();
      },
    }, svgIcon('i-import'), h('span', {}, 'استيراد JSON')),
    h('a', {
      class: 'sheet-action-item',
      href: '../index.html',
      target: '_blank',
      rel: 'noopener noreferrer',
      onclick: () => closeSheet(),
    }, svgIcon('i-external'), h('span', {}, 'فتح الموقع')),
  ];

  if (state.mode !== 'local') {
    items.push(
      h('button', {
        type: 'button',
        class: 'sheet-action-item is-danger',
        onclick: () => {
          closeSheet();
          handleLogout();
        },
      }, svgIcon('i-logout'), h('span', {}, 'تسجيل الخروج'))
    );
  }

  openSheet({ title: 'المزيد', bodyNodes: [h('div', { class: 'sheet-actions-list' }, ...items)] });
}

function renderSidebarNav() {
  $('.sidebar-nav').replaceChildren(
    ...getGroupedSections().map((group) =>
      h('div', { class: 'nav-group' },
        h('div', { class: 'nav-group-title' }, group.title),
        group.items.map((sec) =>
          h('button', {
            type: 'button',
            class: 'nav-item',
            dataset: { section: sec.id },
            onclick: () => switchSection(sec.id),
          },
            h('span', { class: 'nav-item-main' },
              svgIcon(SECTION_ICONS[sec.id] || 'i-sec-sections'),
              h('span', { class: 'nav-item-label' }, sec.title)
            ),
            h('span', { class: 'nav-dot', 'aria-hidden': 'true' })
          )
        )
      )
    )
  );
}

function renderDashboard() {
  state.previewReady = false;
  state.previewResizeObserver?.disconnect();
  closeSheet();

  const importInput = h('input', {
    type: 'file',
    accept: '.json,application/json',
    class: 'sr-only',
    onchange: async () => {
      const f = importInput.files?.[0];
      importInput.value = '';
      if (f) await importBackupFile(f);
    },
  });

  const activeSection = findSection(state.activeSectionId);

  const topbar = h('header', { class: 'topbar' },
    h('div', { class: 'topbar-brand' },
      h('strong', { class: 'topbar-title' }, 'لوحة التحكم'),
      h('span', { class: 'mode-label', title: state.connectionLabel }, state.connectionLabel),
      h('button', {
        type: 'button',
        class: 'mobile-section-btn',
        'aria-haspopup': 'dialog',
        onclick: openSectionsSheet,
      },
        h('span', { class: 'mobile-section-label' }, activeSection.title),
        svgIcon('i-chevron-down')
      ),
      h('span', { id: 'dirty-indicator', class: 'dirty-pill', 'aria-live': 'polite' }, 'محفوظ'),
      h('button', {
        type: 'button',
        class: 'icon-btn mobile-more-btn',
        'aria-label': 'المزيد',
        'aria-haspopup': 'dialog',
        onclick: () => openMoreSheet(importInput),
      }, svgIcon('i-more'))
    ),
    h('div', { class: 'topbar-actions' },
      h('div', { class: 'topbar-group' },
        h('button', {
          id: 'btn-undo',
          type: 'button',
          class: 'icon-btn topbar-icon-btn',
          'aria-label': 'تراجع',
          title: 'تراجع (Ctrl+Z خارج حقول النص)',
          onclick: undo,
        }, svgIcon('i-undo')),
        h('button', {
          id: 'btn-redo',
          type: 'button',
          class: 'icon-btn topbar-icon-btn',
          'aria-label': 'إعادة',
          title: 'إعادة (Ctrl+Y خارج حقول النص)',
          onclick: redo,
        }, svgIcon('i-redo'))
      ),
      h('div', { class: 'topbar-group' },
        h('button', {
          id: 'btn-discard',
          type: 'button',
          class: 'btn btn-ghost btn-sm',
          onclick: handleDiscard,
        }, 'تجاهل التغييرات'),
        h('button', {
          id: 'btn-save',
          type: 'button',
          class: 'btn btn-primary btn-sm',
          title: 'حفظ ونشر (Ctrl+S)',
          onclick: handleSave,
        }, svgIcon('i-save'), 'حفظ ونشر')
      )
    )
  );

  const progressBar = h('div', { id: 'save-progress', class: 'save-progress', hidden: true },
    h('div', { id: 'save-progress-bar', class: 'save-progress-bar' })
  );

  const sidebar = h('aside', { class: 'sidebar', 'aria-label': 'أقسام الموقع' },
    h('nav', { class: 'sidebar-nav' }),
    h('div', { class: 'sidebar-foot' },
      h('div', { class: 'sidebar-backup' },
        h('div', { class: 'sidebar-backup-title' }, 'نسخة احتياطية'),
        h('div', { class: 'sidebar-foot-row' },
          h('button', { type: 'button', class: 'btn btn-ghost btn-xs', onclick: exportBackupJson }, svgIcon('i-download'), 'تصدير JSON'),
          h('button', { type: 'button', class: 'btn btn-ghost btn-xs', onclick: () => importInput.click() }, svgIcon('i-import'), 'استيراد JSON')
        )
      ),
      importInput,
      state.mode !== 'local' && h('button', {
        type: 'button',
        class: 'btn btn-ghost btn-xs is-danger sidebar-logout',
        onclick: handleLogout,
      }, svgIcon('i-logout'), 'تسجيل الخروج')
    )
  );

  const editorPane = h('main', { id: 'editor-pane', class: 'editor-pane', tabindex: '-1' });

  const iframe = h('iframe', {
    id: 'preview-iframe',
    class: 'preview-iframe',
    src: '../index.html?preview=1',
    title: 'معاينة الموقع المباشرة',
  });
  state.previewIframe = iframe;

  const desktopBtn = h('button', {
    type: 'button',
    class: `device-btn ${state.previewDevice === 'desktop' ? 'is-active' : ''}`,
    'aria-pressed': String(state.previewDevice === 'desktop'),
    onclick: () => {
      state.previewDevice = 'desktop';
      desktopBtn.classList.add('is-active');
      desktopBtn.setAttribute('aria-pressed', 'true');
      mobileBtn.classList.remove('is-active');
      mobileBtn.setAttribute('aria-pressed', 'false');
      updatePreviewScale();
    },
  }, svgIcon('i-desktop'), 'سطح المكتب');

  const mobileBtn = h('button', {
    type: 'button',
    class: `device-btn ${state.previewDevice === 'mobile' ? 'is-active' : ''}`,
    'aria-pressed': String(state.previewDevice === 'mobile'),
    onclick: () => {
      state.previewDevice = 'mobile';
      mobileBtn.classList.add('is-active');
      mobileBtn.setAttribute('aria-pressed', 'true');
      desktopBtn.classList.remove('is-active');
      desktopBtn.setAttribute('aria-pressed', 'false');
      updatePreviewScale();
    },
  }, svgIcon('i-mobile'), 'جوال');

  const previewStage = h('div', { id: 'preview-stage', class: 'preview-stage' },
    h('div', { id: 'preview-frame-wrap', class: 'preview-frame-wrap' }, iframe)
  );

  const previewPane = h('section', { id: 'preview-pane', class: 'preview-pane', 'aria-label': 'المعاينة المباشرة' },
    h('div', { class: 'preview-toolbar' },
      h('div', { class: 'device-toggle', role: 'group', 'aria-label': 'حجم شاشة المعاينة' }, desktopBtn, mobileBtn),
      h('div', { class: 'preview-toolbar-actions' },
        h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-xs',
          title: 'إعادة تحميل المعاينة',
          onclick: () => {
            state.previewReady = false;
            iframe.src = '../index.html?preview=1';
          },
        }, svgIcon('i-refresh'), 'تحديث'),
        h('a', {
          class: 'btn btn-ghost btn-xs',
          href: '../index.html',
          target: '_blank',
          rel: 'noopener noreferrer',
          title: 'فتح الموقع العام في تبويب جديد',
        }, svgIcon('i-external'), 'الموقع'),
        h('button', {
          type: 'button',
          class: 'btn btn-soft btn-xs preview-mobile-close',
          onclick: () => setMobilePreviewOpen(false),
        }, svgIcon('i-close'), 'إغلاق')
      )
    ),
    previewStage
  );

  const mobileActionBar = h('div', { class: 'mobile-action-bar', role: 'toolbar', 'aria-label': 'إجراءات سريعة' },
    h('button', {
      type: 'button',
      class: 'icon-btn',
      dataset: { action: 'undo' },
      'aria-label': 'تراجع',
      title: 'تراجع',
      onclick: undo,
    }, svgIcon('i-undo')),
    h('button', {
      type: 'button',
      class: 'icon-btn',
      dataset: { action: 'redo' },
      'aria-label': 'إعادة',
      title: 'إعادة',
      onclick: redo,
    }, svgIcon('i-redo')),
    h('button', {
      type: 'button',
      class: 'btn btn-soft btn-sm mobile-preview-btn',
      onclick: () => setMobilePreviewOpen(true),
    }, svgIcon('i-eye'), 'معاينة'),
    h('button', {
      type: 'button',
      class: 'btn btn-primary btn-sm mobile-save-btn',
      dataset: { action: 'save' },
      onclick: handleSave,
    }, svgIcon('i-save'), 'حفظ ونشر')
  );

  const shell = h('div', { class: 'dashboard' },
    topbar,
    progressBar,
    h('div', { class: 'workspace' }, sidebar, editorPane, previewPane),
    mobileActionBar
  );

  appRoot.replaceChildren(shell);
  renderSidebarNav();
  renderSectionWorkspace();
  updateTopbarStatus();
  updateSidebarNavStates();

  state.previewResizeObserver = new ResizeObserver(() => updatePreviewScale());
  state.previewResizeObserver.observe(previewStage);
  requestAnimationFrame(() => updatePreviewScale());
}

function enterDashboard({ store, label, content, revision }) {
  state.store = store;
  state.connectionLabel = label;
  state.savedContent = withDefaults(content);
  state.draft = structuredClone(state.savedContent);
  state.revision = revision;
  state.undoStack = [];
  state.redoStack = [];
  state.pendingFiles.clear();
  state.videoNotices.clear();
  renderDashboard();
  loadMessages();
}

// ---------------------------------------------------------------------------
// Messages from the contact box
// ---------------------------------------------------------------------------

async function loadMessages() {
  if (!state.store?.messages) return;
  try {
    const first = !state.messages;
    state.messages = await state.store.messages();
    if (first && state.messages) renderSidebarNav();
    updateSidebarNavStates();
  } catch { /* the dashboard works without them; the next login or refresh tries again */ }
}

async function changeMessages(change) {
  try {
    state.messages = await state.store.updateMessages(change);
    updateSidebarNavStates();
    return true;
  } catch (err) {
    if (err?.code === 'auth') openReloginModal(() => changeMessages(change).then((ok) => ok && state.activeSectionId === 'inbox' && renderSectionWorkspace()));
    else toast(mapStoreError(err), { kind: 'error' });
    return false;
  }
}

function renderInbox() {
  const list = state.messages;
  const date = new Intl.DateTimeFormat('ar', { dateStyle: 'medium', timeStyle: 'short', numberingSystem: 'latn' });
  if (!list.length) return h('p', { class: 'empty-inline' }, 'لا توجد رسائل بعد. أي رسالة من صندوق التواصل ستظهر هنا.');
  return h('div', { class: 'section-fields' }, list.map((m) => {
    const link = /^\S+@\S+\.\S+$/.test(m.reply) ? `mailto:${m.reply}` : /^[+\d\s()-]{7,}$/.test(m.reply) ? `tel:${m.reply.replace(/[^+\d]/g, '')}` : '';
    return h('article', { class: `panel-block message ${m.read ? '' : 'is-new'}` },
      h('div', { class: 'block-head' }, h('h3', {}, m.name, !m.read && h('span', { class: 'count-badge' }, 'جديدة')), h('time', { class: 'field-hint' }, date.format(m.at * 1000))),
      link ? h('a', { class: 'message-reply', dir: 'ltr', href: link }, m.reply) : h('span', { class: 'message-reply', dir: 'auto' }, m.reply),
      h('p', { class: 'message-text', dir: 'auto' }, m.message),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm is-danger', onclick: () => openModal({
        title: 'حذف الرسالة؟',
        bodyNodes: [h('p', {}, `سيتم حذف رسالة ${m.name} نهائيًا.`)],
        actions: [
          { label: 'إلغاء', variant: 'btn-ghost' },
          { label: 'حذف', variant: 'btn-primary', onClick: async () => { if (await changeMessages({ delete: m.id })) renderSectionWorkspace(); } },
        ],
      }) }, svgIcon('i-trash'), 'حذف')
    );
  }));
}

// ---------------------------------------------------------------------------
// Global Shortcuts & Unload Guard
// ---------------------------------------------------------------------------

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.mobilePreviewOpen) {
    e.preventDefault();
    setMobilePreviewOpen(false);
    return;
  }

  const mod = e.ctrlKey || e.metaKey;
  if (!mod || e.altKey || !state.draft) return;

  const code = e.code;
  const key = (e.key || '').toLowerCase();

  if (code === 'KeyS' || key === 's') {
    e.preventDefault();
    handleSave();
    return;
  }

  const active = document.activeElement;
  const inTextField = Boolean(active && (
    active.tagName === 'TEXTAREA' ||
    active.isContentEditable ||
    (active.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color'].includes((active.type || 'text').toLowerCase()))
  ));
  if (inTextField) return;

  if ((code === 'KeyZ' || key === 'z') && !e.shiftKey) {
    e.preventDefault();
    undo();
  } else if (code === 'KeyY' || key === 'y' || ((code === 'KeyZ' || key === 'z') && e.shiftKey)) {
    e.preventDefault();
    redo();
  }
});

window.addEventListener('beforeunload', (e) => {
  if (isDirty()) {
    e.preventDefault();
    e.returnValue = '';
  }
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

async function boot() {
  renderStatusScreen('جاري تهيئة لوحة التحكم...');
  // The online builds say so in the page, so a failed ping cannot show the GitHub form there.
  const backend = document.querySelector('meta[name="portfolio-backend"]')?.content;
  state.mode = backend === 'cloud' ? 'cloud' : await detectMode();

  if (state.mode === 'local') {
    const localStore = createLocalStore();
    try {
      await localStore.verify();
      const loaded = await localStore.load();
      enterDashboard({
        store: localStore,
        label: 'خادم محلي',
        content: loaded.content,
        revision: loaded.revision,
      });
    } catch (err) {
      renderStatusScreen(mapStoreError(err), { error: true, retryFn: boot });
    }
    return;
  }

  if (state.mode === 'cloud') {
    const store = createCloudStore();
    try {
      if (await store.isLoggedIn()) await openCloudDashboard(store);
      else renderLoginScreen();
    } catch (err) {
      renderStatusScreen(mapStoreError(err), { error: true, retryFn: boot });
    }
    return;
  }

  const saved = readStoredCredentials();
  if (saved) {
    renderStatusScreen('جاري الاتصال بـ GitHub وتحميل المحتوى...');
    try {
      const ghStore = createGitHubStore(saved);
      const verified = await ghStore.verify();
      const loaded = await ghStore.load();
      enterDashboard({
        store: ghStore,
        label: verified.label || `${saved.owner}/${saved.repo} · ${saved.branch}`,
        content: loaded.content,
        revision: loaded.revision,
      });
      return;
    } catch (err) {
      if (err?.code === 'auth' || err?.code === 'permission') {
        clearStoredToken();
      }
      renderConnectScreen(mapStoreError(err));
      return;
    }
  }

  renderConnectScreen();
}

boot();

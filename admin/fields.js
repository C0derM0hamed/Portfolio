// Field-definition-driven form renderer, theme palette editor, arrays, and media controls.
import { h, svgIcon, uid } from './dom.js';
import {
  THEME_KEYS,
  THEME_PRESETS,
  ORIGINAL_PALETTE,
  SERVICE_ICONS,
  SOCIAL_ICONS,
  VIDEO_RATIOS,
  SECTION_NAMES,
  sectionOrder,
  getAt,
  setAt,
  isSafeLinkUrl,
  isSafeMediaUrl,
} from './schema.js';
import {
  contrastRatio,
  normalizeHex,
  resolveAdminAsset,
  processImageFile,
  processFontFile,
  measureImageUrl,
  processVideoFile,
  probeVideoSource,
} from './media.js';

let activeDrag = null; // { groupKey, index }
const openArrayItems = new Map(); // fieldKey -> Set<number>
const openAdvanced = new Set(); // ids of sections whose extra settings are open

function getOpenSet(key) {
  let set = openArrayItems.get(key);
  if (!set) {
    set = new Set();
    openArrayItems.set(key, set);
  }
  return set;
}

function remapOpenOnMove(key, from, to) {
  const set = openArrayItems.get(key);
  if (!set || set.size === 0) return;
  const next = new Set();
  for (const idx of set) {
    if (idx === from) next.add(to);
    else if (from < to && idx > from && idx <= to) next.add(idx - 1);
    else if (from > to && idx >= to && idx < from) next.add(idx + 1);
    else next.add(idx);
  }
  openArrayItems.set(key, next);
}

function remapOpenOnDelete(key, removedIdx) {
  const set = openArrayItems.get(key);
  if (!set || set.size === 0) return;
  const next = new Set();
  for (const idx of set) {
    if (idx === removedIdx) continue;
    next.add(idx > removedIdx ? idx - 1 : idx);
  }
  openArrayItems.set(key, next);
}

function isFilesDrag(event) {
  const types = event.dataTransfer?.types;
  return types ? [...types].includes('Files') : false;
}

function moveItem(arr, from, to) {
  if (from === to || from < 0 || to < 0 || from >= arr.length || to >= arr.length) return false;
  const [item] = arr.splice(from, 1);
  arr.splice(to, 0, item);
  return true;
}

function makeFieldWrap(labelText, inputEl, { id, hint, errorEl } = {}) {
  return h('div', { class: 'field' },
    h('label', { class: 'field-label', for: id }, labelText),
    inputEl,
    hint && h('p', { class: 'field-hint' }, hint),
    errorEl || null
  );
}

// ---------------------------------------------------------------------------
// Theme section
// ---------------------------------------------------------------------------

function contrastStatus(ratio) {
  if (ratio == null) return { level: 'warn', text: 'غير صالح' };
  if (ratio >= 4.5) return { level: 'ok', text: `واضح وممتاز (${ratio.toFixed(1)}:1)` };
  if (ratio >= 3.0) return { level: 'warn', text: `تباين متوسط (${ratio.toFixed(1)}:1)` };
  return { level: 'bad', text: `صعب القراءة (${ratio.toFixed(1)}:1)` };
}

function renderContrastCards(theme) {
  const textOnBg = contrastRatio(theme.text, theme.bg);
  const bgOnPrimary = contrastRatio(theme.bg, theme.primary);
  const st1 = contrastStatus(textOnBg);
  const st2 = contrastStatus(bgOnPrimary);

  const card1 = h('div', { class: `contrast-card is-${st1.level}` },
    h('div', {
      class: 'contrast-swatch',
      style: `background:${theme.bg}; color:${theme.text};`,
    }, 'نص عربي'),
    h('div', { class: 'contrast-info' },
      h('strong', {}, 'وضوح النص على الخلفية'),
      h('span', { class: 'contrast-badge' }, st1.text)
    )
  );

  const card2 = h('div', { class: `contrast-card is-${st2.level}` },
    h('div', {
      class: 'contrast-swatch is-btn',
      style: `background:${theme.primary}; color:${theme.bg};`,
    }, 'زر رئيسي'),
    h('div', { class: 'contrast-info' },
      h('strong', {}, 'وضوح نص الأزرار'),
      h('span', { class: 'contrast-badge' }, st2.text)
    )
  );

  return h('div', { class: 'contrast-grid', 'aria-live': 'polite' }, card1, card2);
}

function renderThemeSection(section, ctx) {
  const theme = ctx.getDraft().theme || {};
  const root = h('div', { class: 'theme-editor' });
  const contrastSlot = h('div', { class: 'contrast-slot' }, renderContrastCards(theme));
  const updateContrast = () => contrastSlot.replaceChildren(renderContrastCards(ctx.getDraft().theme || {}));

  const presetsRow = h('div', { class: 'presets-grid' },
    THEME_PRESETS.map((preset) => {
      const matches = THEME_KEYS.every((k) => String(theme[k.key] || '').toUpperCase() === preset.palette[k.key].toUpperCase());
      return h('button', {
        type: 'button',
        class: `preset-btn ${matches ? 'is-active' : ''}`,
        onclick: () => {
          ctx.commitChange((draft) => {
            draft.theme = { ...preset.palette };
          }, { rerender: true, previewMode: 'theme' });
          ctx.toast(`تم تطبيق لوحة "${preset.name}".`);
        },
      },
        h('span', { class: 'preset-dots', 'aria-hidden': 'true' },
          [preset.palette.bg, preset.palette.bgSoft, preset.palette.primary, preset.palette.text].map((hex) =>
            h('i', { style: `background:${hex}` })
          )
        ),
        h('span', { class: 'preset-name' }, preset.name)
      );
    })
  );

  const resetBtn = h('button', {
    type: 'button',
    class: 'btn btn-ghost btn-sm',
    onclick: () => {
      ctx.commitChange((draft) => {
        draft.theme = { ...ORIGINAL_PALETTE };
      }, { rerender: true, previewMode: 'theme' });
      ctx.toast('تمت استعادة الألوان الأصلية.');
    },
  }, svgIcon('i-undo'), 'استعادة الألوان الأصلية');

  const controlsGrid = h('div', { class: 'color-grid' },
    section.fields.map((field) => {
      const key = field.themeKey;
      const val = String(theme[key] || '#000000').toUpperCase();
      const pickerId = uid('clr');
      const hexId = uid('hex');
      const errEl = h('p', { class: 'field-error', hidden: true }, 'أدخل كود لون بصيغة #RRGGBB (مثل #59E5CA).');

      const picker = h('input', {
        id: pickerId,
        type: 'color',
        class: 'color-picker',
        value: /^#[0-9A-F]{6}$/i.test(val) ? val : '#000000',
        'aria-label': `منتقي ${field.label}`,
      });
      const hexInput = h('input', {
        id: hexId,
        type: 'text',
        class: 'input mono ltr',
        dir: 'ltr',
        value: val,
        maxlength: 7,
        spellcheck: 'false',
        'aria-label': `كود ${field.label}`,
      });

      const applyColor = (nextHex, coalesceKey) => {
        ctx.commitChange((draft) => {
          draft.theme[key] = nextHex;
        }, { coalesceKey, previewMode: 'theme' });
        updateContrast();
      };

      picker.addEventListener('input', () => {
        const nextHex = picker.value.toUpperCase();
        hexInput.value = nextHex;
        hexInput.classList.remove('is-invalid');
        errEl.hidden = true;
        applyColor(nextHex, `theme.${key}.picker`);
      });

      hexInput.addEventListener('input', () => {
        const normalized = normalizeHex(hexInput.value);
        if (!normalized) {
          hexInput.classList.add('is-invalid');
          errEl.hidden = false;
          return;
        }
        hexInput.classList.remove('is-invalid');
        errEl.hidden = true;
        picker.value = normalized;
        applyColor(normalized, `theme.${key}.hex`);
      });

      hexInput.addEventListener('blur', () => {
        const normalized = normalizeHex(hexInput.value);
        if (normalized) hexInput.value = normalized;
      });

      return h('div', { class: 'color-card' },
        h('div', { class: 'color-card-top' },
          h('label', { class: 'field-label', for: hexId }, field.label),
          h('span', { class: 'field-hint' }, field.hint)
        ),
        h('div', { class: 'color-controls' }, picker, hexInput),
        errEl
      );
    })
  );

  root.append(
    h('div', { class: 'panel-block' },
      h('div', { class: 'block-head' },
        h('h3', {}, 'فحص وضوح القراءة'),
        resetBtn
      ),
      contrastSlot
    ),
    h('div', { class: 'panel-block' },
      h('h3', {}, 'لوحات جاهزة'),
      presetsRow
    ),
    h('div', { class: 'panel-block' },
      h('h3', {}, 'تخصيص الألوان'),
      controlsGrid
    )
  );
  return root;
}

// ---------------------------------------------------------------------------
// Sections toggle view
// ---------------------------------------------------------------------------

function renderSectionOrder(ctx) {
  const data = ctx.getDraft();
  const order = sectionOrder(data.order);
  const groupKey = 'section-order';
  const move = (from, to) => ctx.commitChange((draft) => {
    const next = sectionOrder(draft.order);
    moveItem(next, from, to);
    draft.order = next;
  }, { rerender: true });
  const arrow = (id, idx, to, icon, label) => h('button', {
    type: 'button',
    class: 'icon-btn',
    disabled: to < 0 || to >= order.length,
    'aria-label': `${label}: ${SECTION_NAMES[id]}`,
    title: label,
    onclick: () => move(idx, to),
  }, svgIcon(icon));

  return h('div', { class: 'toggles-list order-list' }, order.map((id, idx) => {
    const row = h('div', { class: 'toggle-row order-row', draggable: 'true', dataset: { section: id } },
      h('span', { class: 'order-name' },
        h('span', { class: 'order-grip', 'aria-hidden': 'true', title: 'اسحب لإعادة الترتيب' }, svgIcon('i-grip')),
        h('b', {}, String(idx + 1)),
        h('span', { class: 'toggle-text' }, SECTION_NAMES[id]),
        data.sections?.[id] === false && h('small', { class: 'order-hidden-pill' }, 'مخفي')
      ),
      h('span', { class: 'order-btns' },
        arrow(id, idx, idx - 1, 'i-up', 'تحريك لأعلى'),
        arrow(id, idx, idx + 1, 'i-down', 'تحريك لأسفل')
      )
    );
    row.addEventListener('dragstart', (e) => {
      activeDrag = { groupKey, index: idx };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', id);
    });
    row.addEventListener('dragend', () => { activeDrag = null; });
    row.addEventListener('dragover', (e) => {
      if (activeDrag?.groupKey !== groupKey) return;
      e.preventDefault();
      row.classList.add('drag-over');
    });
    row.addEventListener('dragleave', () => row.classList.remove('drag-over'));
    row.addEventListener('drop', (e) => {
      if (activeDrag?.groupKey !== groupKey) return;
      e.preventDefault();
      row.classList.remove('drag-over');
      const from = activeDrag.index;
      activeDrag = null;
      if (from !== idx) move(from, idx);
    });
    return row;
  }));
}

function renderSectionsToggle(section, ctx) {
  const data = ctx.getDraft();
  const list = h('div', { class: 'toggles-list' },
    section.fields.map((field) => {
      const id = uid('sec');
      const checked = Boolean(getAt(data, field.key));
      const input = h('input', {
        id,
        type: 'checkbox',
        class: 'switch-input',
        checked,
        onchange: () => {
          ctx.commitChange((draft) => {
            setAt(draft, field.key, input.checked);
          });
        },
      });
      return h('label', { class: 'toggle-row', for: id },
        h('span', { class: 'toggle-text' }, field.label),
        h('span', { class: 'switch' }, input, h('span', { class: 'switch-track', 'aria-hidden': 'true' }))
      );
    })
  );
  return h('div', { class: 'panel-block' },
    h('h3', { class: 'order-title' }, 'ترتيب الأقسام'),
    h('p', { class: 'order-hint' }, 'اسحب القسم أو استخدم الأسهم. القائمة العلوية تتبع نفس الترتيب.'),
    renderSectionOrder(ctx),
    h('h3', { class: 'order-title' }, 'الإظهار والخلفية'),
    list,
    h('p', { class: 'notice-box' },
      'ملاحظة: الواجهة الرئيسية (Home) ظاهرة دائمًا في أول الموقع. كما تُخفى الأقسام التي لا تحتوي على عناصر (مثل الشعارات أو التقارير أو شركاء النجاح الفارغة) تلقائيًا حتى تضاف إليها عناصر.'
    )
  );
}

// ---------------------------------------------------------------------------
// Media fields (Single image, Project multi-images, Video + poster)
// ---------------------------------------------------------------------------

function renderImageControl({ value, slug, label, hint, onChange, onRemove, ctx, compact = false }) {
  const id = uid('img');
  const urlId = uid('imgurl');
  const fileInput = h('input', {
    id,
    type: 'file',
    accept: '.png,.jpg,.jpeg,.webp,.avif,.gif,.svg,image/*',
    class: 'sr-only',
  });
  const urlInput = h('input', {
    id: urlId,
    type: 'url',
    dir: 'ltr',
    class: 'input ltr',
    placeholder: 'https://example.com/image.webp',
    value: /^https?:\/\//i.test(value || '') ? value : '',
  });
  const errEl = h('p', { class: 'field-error', hidden: true });
  const statusEl = h('span', { class: 'media-status', hidden: true });

  const resolved = resolveAdminAsset(value, ctx.getPreviewAssets());
  const thumb = resolved
    ? h('img', { src: resolved, alt: label || 'معاينة الصورة', loading: 'lazy' })
    : h('div', { class: 'thumb-empty' }, svgIcon('i-image'), h('span', {}, 'لا توجد صورة'));

  const handleFiles = async (files) => {
    const file = files?.[0];
    if (!file) return;
    errEl.hidden = true;
    statusEl.hidden = false;
    statusEl.textContent = 'جاري تجهيز الصورة...';
    try {
      const processed = await processImageFile(file, slug);
      ctx.registerPendingFile(processed.path, processed.blob);
      onChange(processed.path, processed);
    } catch (err) {
      errEl.textContent = err.message || 'تعذّر معالجة الصورة.';
      errEl.hidden = false;
    } finally {
      statusEl.hidden = true;
      fileInput.value = '';
    }
  };

  fileInput.addEventListener('change', () => handleFiles(fileInput.files));

  const isExternal = /^https?:\/\//i.test(value || '');
  const urlRowId = uid('urlrow');
  const urlRow = h('div', { id: urlRowId, class: 'url-inline', hidden: !isExternal },
    urlInput,
    h('button', {
      type: 'button',
      class: 'btn btn-soft btn-sm',
      onclick: () => {
        const raw = urlInput.value.trim();
        if (!raw) return;
        if (!isSafeMediaUrl(raw) || (!/^https:\/\//i.test(raw) && !/^(uploads|assets)\//.test(raw))) {
          errEl.textContent = 'أدخل رابطًا يبدأ بـ https:// (أو مسارًا صالحًا داخل uploads/ أو assets/).';
          errEl.hidden = false;
          errEl.dispatchEvent(new CustomEvent('field-error', { bubbles: true }));
          return;
        }
        errEl.hidden = true;
        onChange(raw, null);
      },
    }, 'تطبيق')
  );

  const urlToggle = h('button', {
    type: 'button',
    class: `btn btn-ghost btn-sm url-toggle ${isExternal ? 'is-open' : ''}`,
    'aria-expanded': String(isExternal),
    'aria-controls': urlRowId,
    onclick: () => {
      const nextOpen = urlRow.hidden;
      urlRow.hidden = !nextOpen;
      urlToggle.setAttribute('aria-expanded', String(nextOpen));
      urlToggle.classList.toggle('is-open', nextOpen);
      if (nextOpen) urlInput.focus();
    },
  }, svgIcon('s-link'), 'استخدام رابط');

  const dropzone = h('div', { class: `media-box ${compact ? 'is-compact' : ''}` },
    h('div', { class: 'thumb-frame is-checkered' }, thumb),
    h('div', { class: 'media-actions-col' },
      h('div', { class: 'media-btns' },
        h('label', { class: 'btn btn-soft btn-sm media-primary-btn', for: id, tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } } },
          svgIcon('i-upload'),
          value ? 'استبدال' : 'رفع صورة'
        ),
        urlToggle,
        value && h('button', {
          type: 'button',
          class: 'btn btn-ghost btn-sm is-danger',
          onclick: () => {
            if (onRemove) onRemove();
            else onChange('', null);
          },
        }, svgIcon('i-trash'), 'إزالة'),
        fileInput
      ),
      urlRow,
      value && h('p', { class: 'media-path ltr', dir: 'ltr', title: value }, value),
      statusEl,
      errEl,
      h('p', { class: 'drop-hint' }, 'أو اسحب الصورة وأفلتها هنا')
    )
  );

  dropzone.addEventListener('dragover', (e) => {
    if (!isFilesDrag(e)) return;
    e.preventDefault();
    dropzone.classList.add('is-drop-active');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-drop-active'));
  dropzone.addEventListener('drop', (e) => {
    if (!isFilesDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dropzone.classList.remove('is-drop-active');
    handleFiles(e.dataTransfer.files);
  });

  return h('div', { class: 'field' },
    label && h('span', { class: 'field-label' }, label),
    dropzone,
    hint && h('p', { class: 'field-hint' }, hint)
  );
}

function renderProjectImagesField(images, { slug = 'project', label, sorted, background }, getTargetArray, ctx) {
  const fileId = uid('projimgs');
  const urlId = uid('projurl');
  const multiInput = h('input', {
    id: fileId,
    type: 'file',
    multiple: true,
    accept: '.png,.jpg,.jpeg,.webp,.avif,.gif,.svg,image/*',
    class: 'sr-only',
  });
  const urlInput = h('input', {
    id: urlId,
    type: 'url',
    dir: 'ltr',
    class: 'input ltr',
    placeholder: 'إضافة رابط صورة https://...',
  });
  const errEl = h('p', { class: 'field-error', hidden: true });
  const statusEl = h('span', { class: 'media-status', hidden: true });

  const uploadMany = async (fileList) => {
    const files = [...(fileList || [])];
    if (!files.length) return;
    // report pages: page-2 comes before page-10, whatever order the phone or computer sends them in
    if (sorted) files.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    errEl.hidden = true;
    statusEl.hidden = false;
    statusEl.textContent = `جاري معالجة ${files.length} صورة...`;
    const added = [];
    const failed = [];
    for (const file of files) {
      try {
        const res = await processImageFile(file, slug);
        ctx.registerPendingFile(res.path, res.blob);
        added.push({ src: res.path, ratio: res.ratio });
      } catch (err) {
        failed.push(`${file.name}: ${err.message}`);
      }
    }
    statusEl.hidden = true;
    multiInput.value = '';
    if (added.length) {
      ctx.commitChange((draft) => {
        const target = getTargetArray(draft);
        target.push(...added);
      }, { rerender: true });
      ctx.toast(`تمت إضافة ${added.length} صورة.`);
    }
    if (failed.length) {
      errEl.textContent = failed[0];
      errEl.hidden = false;
    }
  };

  multiInput.addEventListener('change', () => uploadMany(multiInput.files));

  const addByUrl = async () => {
    const raw = urlInput.value.trim();
    if (!raw) return;
    if (!isSafeMediaUrl(raw) || (!/^https:\/\//i.test(raw) && !/^(uploads|assets)\//.test(raw))) {
      errEl.textContent = 'أدخل رابط صورة يبدأ بـ https://';
      errEl.hidden = false;
      return;
    }
    errEl.hidden = true;
    let ratio = 0.8;
    try {
      const dims = await measureImageUrl(resolveAdminAsset(raw, ctx.getPreviewAssets()));
      if (dims.ratio > 0) ratio = dims.ratio;
    } catch { /* keep fallback 0.8 */ }
    ctx.commitChange((draft) => {
      const target = getTargetArray(draft);
      target.push({ src: raw, ratio });
    }, { rerender: true });
    urlInput.value = '';
  };

  const groupKey = `proj-imgs-${uid('g')}`;
  const cards = h('div', { class: 'proj-images-grid' },
    images.length === 0
      ? h('p', { class: 'empty-inline' }, 'لا توجد صور بعد. ارفع صورًا أو أسقطها هنا.')
      : images.map((img, idx) => {
        const replaceId = uid('repimg');
        const ratioId = uid('ratio');
        const replaceInput = h('input', {
          id: replaceId,
          type: 'file',
          accept: '.png,.jpg,.jpeg,.webp,.avif,.gif,.svg,image/*',
          class: 'sr-only',
        });
        replaceInput.addEventListener('change', async () => {
          const f = replaceInput.files?.[0];
          if (!f) return;
          try {
            const res = await processImageFile(f, slug);
            ctx.registerPendingFile(res.path, res.blob);
            ctx.commitChange((draft) => {
              const target = getTargetArray(draft);
              if (target[idx]) {
                target[idx].src = res.path;
                target[idx].ratio = res.ratio;
              }
            }, { rerender: true });
          } catch (err) {
            ctx.toast(err.message || 'تعذّر استبدال الصورة.', { kind: 'error' });
          } finally {
            replaceInput.value = '';
          }
        });

        const ratioInput = h('input', {
          id: ratioId,
          type: 'number',
          step: '0.01',
          min: '0.2',
          max: '5',
          class: 'input input-xs ltr',
          dir: 'ltr',
          value: img.ratio ?? 0.8,
          oninput: () => {
            const v = parseFloat(ratioInput.value);
            if (!Number.isFinite(v) || v <= 0) return;
            ctx.commitChange((draft) => {
              const target = getTargetArray(draft);
              if (target[idx]) target[idx].ratio = Number(v.toFixed(3));
            }, { coalesceKey: `${groupKey}.ratio.${idx}` });
          },
        });

        const thumb = h('div', { class: 'proj-img-thumb is-checkered' },
          h('img', { src: resolveAdminAsset(img.src, ctx.getPreviewAssets()), alt: `صورة ${idx + 1}`, loading: 'lazy' })
        );
        if (background) thumb.style.background = normalizeHex(img.bg) || '';

        const card = h('div', { class: 'proj-img-card', draggable: 'true' },
          h('div', { class: 'proj-img-head' },
            h('span', {
              class: 'icon-btn array-handle',
              title: 'اسحب لإعادة الترتيب',
              'aria-hidden': 'true',
            }, svgIcon('i-grip')),
            h('span', { class: 'idx-pill' }, `#${idx + 1}`),
            h('div', { class: 'item-actions' },
              h('button', {
                type: 'button',
                class: 'icon-btn',
                disabled: idx === 0,
                'aria-label': 'نقل الصورة لأعلى',
                title: 'تحريك لأعلى',
                onclick: () => ctx.commitChange((draft) => moveItem(getTargetArray(draft), idx, idx - 1), { rerender: true }),
              }, svgIcon('i-up')),
              h('button', {
                type: 'button',
                class: 'icon-btn',
                disabled: idx === images.length - 1,
                'aria-label': 'نقل الصورة لأسفل',
                title: 'تحريك لأسفل',
                onclick: () => ctx.commitChange((draft) => moveItem(getTargetArray(draft), idx, idx + 1), { rerender: true }),
              }, svgIcon('i-down')),
              h('button', {
                type: 'button',
                class: 'icon-btn is-danger',
                'aria-label': 'حذف الصورة',
                title: 'حذف الصورة',
                onclick: () => {
                  const deleted = structuredClone(img);
                  const changeId = ctx.commitChange((draft) => {
                    getTargetArray(draft).splice(idx, 1);
                  }, { rerender: true });
                  ctx.toastDelete('تم حذف الصورة.', changeId, () => {
                    ctx.commitChange((draft) => {
                      const arr = getTargetArray(draft);
                      arr.splice(Math.min(idx, arr.length), 0, deleted);
                    }, { rerender: true });
                  });
                },
              }, svgIcon('i-trash'))
            )
          ),
          thumb,
          h('div', { class: 'proj-img-meta' },
            h('label', { class: 'btn btn-ghost btn-xs', for: replaceId, tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); replaceInput.click(); } } }, 'استبدال'),
            replaceInput,
            h('label', { class: 'ratio-inline', for: ratioId },
              h('span', {}, 'النسبة:'),
              ratioInput
            )
          ),
          background && h('div', { class: 'proj-img-bg' },
            h('span', {}, 'لون الخلفية (للشفاف)'),
            colorOptional({
              value: img.bg,
              label: `لون خلفية الشعار ${idx + 1}`,
              coalesceKey: `${groupKey}.bg.${idx}`,
              onUpdate: (color, opts) => {
                thumb.style.background = color;
                ctx.commitChange((draft) => {
                  const logo = getTargetArray(draft)[idx];
                  if (logo) logo.bg = color;
                }, opts);
              },
            })
          )
        );

        let pointerOnInput = false;
        card.addEventListener('pointerdown', (e) => {
          pointerOnInput = Boolean(e.target.closest('input, textarea, select'));
        });
        card.addEventListener('dragstart', (e) => {
          if (pointerOnInput) { e.preventDefault(); return; }
          e.stopPropagation();
          activeDrag = { groupKey, index: idx };
          card.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('application/x-portfolio-reorder', String(idx));
        });
        card.addEventListener('dragend', () => {
          activeDrag = null;
          card.classList.remove('is-dragging');
        });
        card.addEventListener('dragover', (e) => {
          if (!activeDrag || activeDrag.groupKey !== groupKey) return;
          e.preventDefault();
          e.stopPropagation();
          card.classList.add('drag-over');
        });
        card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
        card.addEventListener('drop', (e) => {
          if (!activeDrag || activeDrag.groupKey !== groupKey) return;
          e.preventDefault();
          e.stopPropagation();
          card.classList.remove('drag-over');
          const from = activeDrag.index;
          activeDrag = null;
          if (from !== idx) {
            ctx.commitChange((draft) => moveItem(getTargetArray(draft), from, idx), { rerender: true });
          }
        });

        return card;
      })
  );

  const projUrlRowId = uid('projurlrow');
  const projUrlRow = h('div', { id: projUrlRowId, class: 'url-inline', hidden: true },
    urlInput,
    h('button', { type: 'button', class: 'btn btn-soft btn-sm', onclick: addByUrl }, 'إضافة')
  );
  const projUrlToggle = h('button', {
    type: 'button',
    class: 'btn btn-ghost btn-sm url-toggle',
    'aria-expanded': 'false',
    'aria-controls': projUrlRowId,
    onclick: () => {
      const nextOpen = projUrlRow.hidden;
      projUrlRow.hidden = !nextOpen;
      projUrlToggle.setAttribute('aria-expanded', String(nextOpen));
      projUrlToggle.classList.toggle('is-open', nextOpen);
      if (nextOpen) urlInput.focus();
    },
  }, svgIcon('s-link'), 'استخدام رابط');

  const dropBox = h('div', { class: 'proj-upload-zone' },
    h('div', { class: 'media-btns' },
      h('label', { class: 'btn btn-soft btn-sm media-primary-btn', for: fileId, tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); multiInput.click(); } } },
        svgIcon('i-upload'),
        'رفع صور'
      ),
      projUrlToggle,
      multiInput
    ),
    projUrlRow,
    statusEl,
    errEl,
    cards
  );

  dropBox.addEventListener('dragover', (e) => {
    if (!isFilesDrag(e)) return;
    e.preventDefault();
    dropBox.classList.add('is-drop-active');
  });
  dropBox.addEventListener('dragleave', () => dropBox.classList.remove('is-drop-active'));
  dropBox.addEventListener('drop', (e) => {
    if (!isFilesDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dropBox.classList.remove('is-drop-active');
    uploadMany(e.dataTransfer.files);
  });

  return h('div', { class: 'field' },
    h('span', { class: 'field-label' }, label),
    dropBox
  );
}

const FONT_WEIGHTS = [[100, 'رفيع جدًا'], [200, 'رفيع'], [300, 'خفيف'], [400, 'عادي'], [500, 'متوسط'], [600, 'نصف عريض'], [700, 'عريض'], [800, 'عريض جدًا'], [900, 'أسود']]
  .map(([value, label]) => ({ value, label: `${label} (${value})` }));

/** Uploaded fonts: files with the same name are the weights of one font. */
function renderFontsField(field, ctx) {
  const fonts = getAt(ctx.getDraft(), field.key) || [];
  const id = uid('font');
  const errEl = h('p', { class: 'field-error', hidden: true });
  const upload = async (list) => {
    const added = [];
    errEl.hidden = true;
    for (const file of [...list]) {
      try {
        const font = await processFontFile(file);
        ctx.registerPendingFile(font.path, file);
        added.push({ name: font.name, weight: font.weight, src: font.path });
      } catch (err) {
        errEl.textContent = `${file.name}: ${err.message}`;
        errEl.hidden = false;
      }
    }
    if (!added.length) return;
    ctx.commitChange((draft) => { draft.design.customFonts = [...(draft.design.customFonts || []), ...added]; }, { rerender: true });
    ctx.toast(`تم رفع خط "${added[0].name}". اختره من القوائم بالأسفل ثم اضغط حفظ.`, { kind: 'ok', duration: 7000 });
  };
  const input = h('input', { id, type: 'file', multiple: true, accept: '.woff2,.woff,.ttf,.otf', class: 'sr-only', onchange: () => upload(input.files) });

  return h('div', { class: 'array-block' },
    h('div', { class: 'array-head' }, h('h3', {}, field.label), h('span', { class: 'count-badge' }, String(fonts.length))),
    h('p', { class: 'field-hint' }, 'ارفع ملف الخط (TTF أو OTF أو WOFF2). لو الخط له أكثر من وزن مثل Regular وBold ارفعها كلها معًا، ثم اختر الخط من القوائم بالأسفل.'),
    fonts.map((font, idx) => h('div', { class: 'panel-block' },
      h('div', { class: 'field-row' },
        renderPrimitiveField({ label: 'اسم الخط', type: 'text', coalesceKey: `font.${idx}` }, font.name, (value, opts) => ctx.commitChange((draft) => {
          const { design } = draft, old = design.customFonts[idx].name;
          design.customFonts[idx].name = value;
          for (const key of ['arabicFont', 'displayFont']) if (design[key] === old && !design.customFonts.some((f) => f.name === old)) design[key] = value;
        }, opts), ctx),
        renderPrimitiveField({ label: 'الوزن', type: 'select', options: FONT_WEIGHTS }, font.weight, (value) => ctx.commitChange((draft) => { draft.design.customFonts[idx].weight = Number(value); }), ctx),
        renderPrimitiveField({ label: 'حجم الخط %', type: 'number', min: 50, max: 200, step: 5, hint: '100 هو الحجم المعتاد. كبّر الرقم لتكبير الكتابة.', coalesceKey: `font-size.${idx}` }, font.size ?? 100, (value, opts) => ctx.commitChange((draft) => {
          const all = draft.design.customFonts;
          for (const f of all) if (f.name === all[idx].name) f.size = value; // the weights of one font share a size
        }, opts), ctx)
      ),
      h('button', { type: 'button', class: 'btn btn-ghost btn-sm is-danger', onclick: () => ctx.commitChange((draft) => {
        const { design } = draft, [gone] = design.customFonts.splice(idx, 1);
        if (design.customFonts.some((f) => f.name === gone.name)) return;
        if (design.arabicFont === gone.name) design.arabicFont = 'Tajawal';
        if (design.displayFont === gone.name) design.displayFont = 'Unbounded';
      }, { rerender: true }) }, svgIcon('i-trash'), 'حذف')
    )),
    h('div', { class: 'media-btns' }, h('label', { class: 'btn btn-soft btn-sm media-primary-btn', for: id, tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } } }, svgIcon('i-upload'), 'رفع خط'), input),
    errEl
  );
}

function renderVideoSourceField({ item, itemIndex, ctx }) {
  const fileId = uid('vid');
  const urlId = uid('vidurl');
  const fileInput = h('input', {
    id: fileId,
    type: 'file',
    accept: '.mp4,.webm,video/mp4,video/webm',
    class: 'sr-only',
  });
  const urlInput = h('input', {
    id: urlId,
    type: 'url',
    dir: 'ltr',
    class: 'input ltr',
    placeholder: 'https://example.com/video.mp4',
    value: /^https?:\/\//i.test(item.src || '') ? item.src : '',
  });
  const errEl = h('p', { class: 'field-error', hidden: true });
  const warnText = item.src ? ctx.getVideoNotice(item.src) : '';
  const warnEl = h('p', { class: 'field-warning', hidden: !warnText }, warnText || '');
  const statusEl = h('span', { class: 'media-status', hidden: true });

  const resolvedSrc = resolveAdminAsset(item.src, ctx.getPreviewAssets());
  const previewVideo = resolvedSrc
    ? h('video', {
      src: resolvedSrc,
      poster: resolveAdminAsset(item.poster, ctx.getPreviewAssets()) || undefined,
      controls: true,
      playsinline: true,
      preload: 'metadata',
      class: 'video-mini-player',
    })
    : h('div', { class: 'thumb-empty' }, svgIcon('i-video'), h('span', {}, 'لا يوجد فيديو'));

  const handleVideoFile = async (files) => {
    const file = files?.[0];
    if (!file) return;
    errEl.hidden = true;
    statusEl.hidden = false;
    statusEl.textContent = 'جاري تحليل الفيديو والتقاط الغلاف...';
    try {
      const res = await processVideoFile(file, 'video');
      ctx.registerPendingFile(res.videoPath, res.videoBlob);
      if (res.posterBlob && res.posterPath) {
        ctx.registerPendingFile(res.posterPath, res.posterBlob);
      }
      ctx.setVideoNotice(res.videoPath, res.sizeWarning || '');
      ctx.commitChange((draft) => {
        const target = draft.videos.items[itemIndex];
        if (!target) return;
        target.src = res.videoPath;
        target.ratio = res.ratio;
        if (res.posterPath) target.poster = res.posterPath;
      }, { rerender: true });
      if (res.sizeWarning) ctx.toast(res.sizeWarning, { kind: 'warn' });
      else ctx.toast('تمت إضافة الفيديو وضبط النسبة والغلاف تلقائيًا.');
    } catch (err) {
      errEl.textContent = err.message || 'تعذّر معالجة الفيديو.';
      errEl.hidden = false;
    } finally {
      statusEl.hidden = true;
      fileInput.value = '';
    }
  };

  fileInput.addEventListener('change', () => handleVideoFile(fileInput.files));

  const applyVideoUrl = async () => {
    const raw = urlInput.value.trim();
    if (!raw) return;
    if (!isSafeMediaUrl(raw) || (!/^https:\/\//i.test(raw) && !/^(uploads|assets)\//.test(raw))) {
      errEl.textContent = 'أدخل رابط فيديو مباشر يبدأ بـ https://';
      errEl.hidden = false;
      return;
    }
    errEl.hidden = true;
    statusEl.hidden = false;
    statusEl.textContent = 'جاري فحص الفيديو والتقاط الغلاف...';
    const probe = await probeVideoSource(resolveAdminAsset(raw, ctx.getPreviewAssets()), 'video-poster');
    statusEl.hidden = true;
    if (probe.posterBlob && probe.posterPath) {
      ctx.registerPendingFile(probe.posterPath, probe.posterBlob);
    }
    const notice = probe.corsBlocked
      ? 'تنبيه CORS: يمنع الخادم الخارجي التقاط صورة الغلاف تلقائيًا. يُرجى رفع أو لصق صورة غلاف يدويًا أدناه.'
      : '';
    ctx.setVideoNotice(raw, notice);
    ctx.commitChange((draft) => {
      const target = draft.videos.items[itemIndex];
      if (!target) return;
      target.src = raw;
      if (probe.ratio) target.ratio = probe.ratio;
      if (probe.posterPath) target.poster = probe.posterPath;
    }, { rerender: true });
    if (notice) ctx.toast(notice, { kind: 'warn' });
  };

  const recapturePoster = async () => {
    if (!item.src) return;
    errEl.hidden = true;
    statusEl.hidden = false;
    statusEl.textContent = 'جاري التقاط الغلاف عند الثانية الأولى...';
    const probe = await probeVideoSource(resolveAdminAsset(item.src, ctx.getPreviewAssets()), 'video-poster');
    statusEl.hidden = true;
    if (probe.posterBlob && probe.posterPath) {
      ctx.registerPendingFile(probe.posterPath, probe.posterBlob);
      ctx.setVideoNotice(item.src, '');
      ctx.commitChange((draft) => {
        const target = draft.videos.items[itemIndex];
        if (!target) return;
        target.poster = probe.posterPath;
        if (probe.ratio) target.ratio = probe.ratio;
      }, { rerender: true });
      ctx.toast('تم تحديث صورة الغلاف من الفيديو.');
    } else {
      const msg = probe.corsBlocked
        ? 'يمنع الخادم الخارجي التقاط الإطار بسبب قيود CORS — أضف صورة غلاف يدويًا أدناه.'
        : 'تعذّر التقاط إطار تلقائيًا من هذا الفيديو. يمكنك إضافة صورة غلاف يدويًا أدناه.';
      ctx.setVideoNotice(item.src, msg);
      warnEl.textContent = msg;
      warnEl.hidden = false;
    }
  };

  const isExternal = /^https?:\/\//i.test(item.src || '');
  const vidUrlRowId = uid('vidurlrow');
  const vidUrlRow = h('div', { id: vidUrlRowId, class: 'url-inline', hidden: !isExternal },
    urlInput,
    h('button', { type: 'button', class: 'btn btn-soft btn-sm', onclick: applyVideoUrl }, 'تطبيق')
  );
  const vidUrlToggle = h('button', {
    type: 'button',
    class: `btn btn-ghost btn-sm url-toggle ${isExternal ? 'is-open' : ''}`,
    'aria-expanded': String(isExternal),
    'aria-controls': vidUrlRowId,
    onclick: () => {
      const nextOpen = vidUrlRow.hidden;
      vidUrlRow.hidden = !nextOpen;
      vidUrlToggle.setAttribute('aria-expanded', String(nextOpen));
      vidUrlToggle.classList.toggle('is-open', nextOpen);
      if (nextOpen) urlInput.focus();
    },
  }, svgIcon('s-link'), 'استخدام رابط');

  const box = h('div', { class: 'media-box' },
    h('div', { class: 'thumb-frame is-video' }, previewVideo),
    h('div', { class: 'media-actions-col' },
      h('div', { class: 'media-btns' },
        h('label', { class: 'btn btn-soft btn-sm media-primary-btn', for: fileId, tabindex: '0', onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } } },
          svgIcon('i-upload'),
          item.src ? 'استبدال الفيديو' : 'رفع فيديو'
        ),
        vidUrlToggle,
        item.src && h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: recapturePoster }, 'التقاط غلاف'),
        fileInput
      ),
      vidUrlRow,
      item.src && h('p', { class: 'media-path ltr', dir: 'ltr', title: item.src }, item.src),
      statusEl,
      warnEl,
      errEl,
      h('p', { class: 'drop-hint' }, 'يدعم MP4 وWebM (الحد الأقصى 95 ميجابايت).')
    )
  );

  box.addEventListener('dragover', (e) => {
    if (!isFilesDrag(e)) return;
    e.preventDefault();
    box.classList.add('is-drop-active');
  });
  box.addEventListener('dragleave', () => box.classList.remove('is-drop-active'));
  box.addEventListener('drop', (e) => {
    if (!isFilesDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    box.classList.remove('is-drop-active');
    handleVideoFile(e.dataTransfer.files);
  });

  return h('div', { class: 'field' },
    h('span', { class: 'field-label' }, 'ملف الفيديو أو رابط مباشر'),
    box
  );
}

// ---------------------------------------------------------------------------
// Generic field & array renderer
// ---------------------------------------------------------------------------

/** A colour that may be left out: picker, hex code and a button that empties it. `onUpdate('')` means no colour. */
function colorOptional({ value, label, onUpdate, coalesceKey, id = uid('copt') }) {
  const now = normalizeHex(value) || '';
  const picker = h('input', { type: 'color', class: 'color-picker', value: now || '#FFFFFF', 'aria-label': `منتقي ${label}` });
  const hex = h('input', { id, type: 'text', class: 'input mono ltr', dir: 'ltr', value: now, maxlength: 7, spellcheck: 'false', placeholder: 'بدون', 'aria-label': `كود ${label}` });
  const none = h('button', { type: 'button', class: 'icon-btn', 'aria-label': `بدون ${label}`, title: 'بدون لون', hidden: !now }, svgIcon('i-trash'));
  const set = (color) => {
    none.hidden = !color;
    hex.classList.remove('is-invalid');
    onUpdate(color, { coalesceKey });
  };
  picker.addEventListener('input', () => { hex.value = picker.value.toUpperCase(); set(hex.value); });
  hex.addEventListener('input', () => {
    const color = normalizeHex(hex.value);
    if (!color && hex.value.trim()) { hex.classList.add('is-invalid'); return; }
    if (color) picker.value = color;
    set(color || '');
  });
  none.addEventListener('click', () => { hex.value = ''; set(''); });
  return h('div', { class: 'color-controls' }, picker, hex, none);
}

function renderPrimitiveField(field, value, onUpdate, ctx) {
  const id = uid('inp');

  if (field.type === 'color-optional') {
    return makeFieldWrap(field.label, colorOptional({ value, label: field.label, onUpdate, coalesceKey: field.coalesceKey || id, id }), { id, hint: field.hint });
  }

  if (field.type === 'textarea') {
    const el = h('textarea', {
      id,
      class: `textarea ${field.dir === 'ltr' ? 'ltr' : ''}`,
      dir: field.dir || 'rtl',
      rows: field.rows || 3,
      placeholder: field.placeholder || '',
      value: value ?? '',
      oninput: () => onUpdate(el.value, { coalesceKey: field.coalesceKey || id }),
    });
    return makeFieldWrap(field.label, el, { id, hint: field.hint });
  }

  if (field.type === 'number') {
    const el = h('input', {
      id,
      type: 'number',
      class: 'input ltr',
      dir: 'ltr',
      min: field.min ?? undefined,
      max: field.max ?? undefined,
      step: field.step ?? 1,
      value: value ?? 0,
      oninput: () => {
        const n = el.value === '' ? 0 : Number(el.value);
        if (Number.isFinite(n)) onUpdate(n, { coalesceKey: field.coalesceKey || id });
      },
    });
    return makeFieldWrap(field.label, el, { id, hint: field.hint });
  }

  if (field.type === 'url') {
    const errEl = h('p', { class: 'field-error', hidden: true }, 'الرابط غير صالح. يُسمح فقط بـ https:, http:, mailto:, tel: أو مسار نسبي.');
    const el = h('input', {
      id,
      type: 'text',
      class: 'input ltr',
      dir: 'ltr',
      placeholder: field.placeholder || '',
      value: value ?? '',
      oninput: () => {
        const v = el.value.trim();
        if (!isSafeLinkUrl(v)) {
          el.classList.add('is-invalid');
          errEl.hidden = false;
          errEl.dispatchEvent(new CustomEvent('field-error', { bubbles: true }));
          return;
        }
        el.classList.remove('is-invalid');
        errEl.hidden = true;
        onUpdate(el.value, { coalesceKey: field.coalesceKey || id });
      },
    });
    return makeFieldWrap(field.label, el, { id, hint: field.hint, errorEl: errEl });
  }

  if (field.type === 'boolean') {
    const el = h('input', { id, type: 'checkbox', class: 'switch-input', checked: Boolean(value), onchange: () => onUpdate(el.checked) });
    return h('label', { class: 'toggle-row', for: id },
      h('span', { class: 'toggle-text' }, field.label),
      h('span', { class: 'switch' }, el, h('span', { class: 'switch-track', 'aria-hidden': 'true' }))
    );
  }

  if (field.type === 'select') {
    const el = h('select', {
      id,
      class: 'select',
      onchange: () => onUpdate(el.value),
    },
      field.options.map((opt) =>
        h('option', { value: opt.value, selected: String(value) === String(opt.value) }, opt.label)
      )
    );
    return makeFieldWrap(field.label, el, { id, hint: field.hint });
  }

  if (field.type === 'icon-service') {
    const current = Number(value) || 1;
    const grid = h('div', { class: 'icon-picker', role: 'radiogroup', 'aria-label': field.label },
      SERVICE_ICONS.map((opt) =>
        h('button', {
          type: 'button',
          role: 'radio',
          'aria-checked': String(current === opt.value),
          class: `icon-choice ${current === opt.value ? 'is-active' : ''}`,
          title: opt.label,
          'aria-label': opt.label,
          onclick: () => onUpdate(opt.value, { rerender: true }),
        },
          svgIcon(opt.iconId, 'icon icon-preview'),
          h('span', {}, String(opt.value))
        )
      )
    );
    return h('div', { class: 'field' },
      h('span', { class: 'field-label' }, field.label),
      grid
    );
  }

  if (field.type === 'icon-social') {
    const wrap = h('div', { class: 'social-select-row' },
      h('span', { class: 'social-preview-badge', 'aria-hidden': 'true' }, svgIcon(`s-${value || 'link'}`)),
      h('select', {
        id,
        class: 'select',
        onchange: (e) => onUpdate(e.target.value, { rerender: true }),
      },
        SOCIAL_ICONS.map((opt) =>
          h('option', { value: opt.value, selected: value === opt.value }, opt.label)
        )
      )
    );
    return makeFieldWrap(field.label, wrap, { id });
  }

  // Default: single-line text input
  const el = h('input', {
    id,
    type: 'text',
    class: `input ${field.dir === 'ltr' ? 'ltr' : ''}`,
    dir: field.dir || 'rtl',
    placeholder: field.placeholder || '',
    value: value ?? '',
    oninput: () => onUpdate(el.value, { coalesceKey: field.coalesceKey || id }),
  });
  return makeFieldWrap(field.label, el, { id, hint: field.hint });
}

function appendFieldsWithRows(container, fields, renderOne) {
  let i = 0;
  while (i < fields.length) {
    const f = fields[i];
    if (f.half && fields[i + 1]?.half) {
      container.append(h('div', { class: 'field-row' }, renderOne(f), renderOne(fields[i + 1])));
      i += 2;
    } else {
      container.append(renderOne(f));
      i += 1;
    }
  }
}

function renderItemThumb(field, item, ctx) {
  if (field.itemKind !== 'object' || !item) return null;
  const imgSrc = item.images?.[0]?.src || item.poster || '';
  if (imgSrc) {
    const resolved = resolveAdminAsset(imgSrc, ctx.getPreviewAssets());
    if (resolved) {
      return h('span', { class: 'item-thumb is-checkered', 'aria-hidden': 'true' },
        h('img', { src: resolved, alt: '', loading: 'lazy' })
      );
    }
  }
  if (field.key === 'services.items') {
    return h('span', { class: 'item-thumb item-thumb-icon', 'aria-hidden': 'true' },
      svgIcon(`service-${Number(item.icon) || 1}`)
    );
  }
  if (field.key === 'contact.socials' || field.key === 'footer.socials') {
    return h('span', { class: 'item-thumb item-thumb-icon', 'aria-hidden': 'true' },
      svgIcon(`s-${item.icon || 'link'}`)
    );
  }
  if (field.key === 'about.tools' && item.short) {
    return h('span', { class: 'item-thumb item-thumb-text ltr', dir: 'ltr', 'aria-hidden': 'true' },
      String(item.short).slice(0, 3)
    );
  }
  return null;
}

function renderArrayField(field, items, getArray, ctx) {
  const list = Array.isArray(items) ? items : [];
  const groupKey = `${field.key}-${uid('arr')}`;
  const openSet = getOpenSet(field.key);

  const moveWithState = (from, to) => {
    remapOpenOnMove(field.key, from, to);
    ctx.commitChange((draft) => moveItem(getArray(draft), from, to), { rerender: true });
  };

  const rows = list.length === 0
    ? h('p', { class: 'empty-inline' }, 'لا توجد عناصر بعد. اضغط على زر الإضافة بالأسفل.')
    : list.map((item, idx) => {
      const isOpen = openSet.has(idx);
      const bodyId = uid('arrbody');
      const titlePreview = field.itemKind === 'object'
        ? (item?.[field.titleKey] || `${field.itemLabel} #${idx + 1}`)
        : (String(item || '').trim() || `${field.itemLabel} #${idx + 1}`);
      const thumbEl = renderItemThumb(field, item, ctx);

      let bodyInner;
      if (field.itemKind === 'string' || field.itemKind === 'string-line') {
        const inputId = uid('str');
        const isLine = field.itemKind === 'string-line';
        const control = isLine
          ? h('input', {
            id: inputId,
            type: 'text',
            class: `input ${field.dir === 'ltr' ? 'ltr' : ''}`,
            dir: field.dir || 'rtl',
            placeholder: field.placeholder || '',
            value: item ?? '',
            oninput: () => ctx.commitChange((draft) => {
              getArray(draft)[idx] = control.value;
            }, { coalesceKey: `${field.key}.${idx}` }),
          })
          : h('textarea', {
            id: inputId,
            rows: 3,
            class: `textarea ${field.dir === 'ltr' ? 'ltr' : ''}`,
            dir: field.dir || 'rtl',
            placeholder: field.placeholder || '',
            value: item ?? '',
            oninput: () => ctx.commitChange((draft) => {
              getArray(draft)[idx] = control.value;
            }, { coalesceKey: `${field.key}.${idx}` }),
          });
        bodyInner = h('div', { class: 'field' },
          h('label', { class: 'sr-only', for: inputId }, `${field.itemLabel} ${idx + 1}`),
          control
        );
      } else {
        bodyInner = h('div', { class: 'array-item-fields' });
        appendFieldsWithRows(bodyInner, field.fields, (sub) => {
          if (sub.type === 'project-images') {
            return renderProjectImagesField(
              item.images || [],
              sub,
              (draft) => {
                const arr = getArray(draft);
                if (!arr[idx].images) arr[idx].images = [];
                return arr[idx].images;
              },
              ctx
            );
          }
          if (sub.type === 'video') {
            return renderVideoSourceField({ item, itemIndex: idx, ctx });
          }
          if (sub.type === 'image') {
            return renderImageControl({
              value: item?.[sub.key] || '',
              slug: sub.slug || 'media',
              label: sub.label,
              hint: sub.hint,
              compact: true,
              ctx,
              onChange: (nextVal) => ctx.commitChange((draft) => {
                const arr = getArray(draft);
                if (arr[idx]) arr[idx][sub.key] = nextVal;
              }, { rerender: true }),
            });
          }
          return renderPrimitiveField(
            { ...sub, coalesceKey: `${field.key}.${idx}.${sub.key}` },
            item?.[sub.key],
            (nextVal, opts = {}) => ctx.commitChange((draft) => {
              const arr = getArray(draft);
              if (arr[idx]) arr[idx][sub.key] = nextVal;
            }, opts),
            ctx
          );
        });
      }

      const bodyWrap = h('div', { id: bodyId, class: 'array-item-body', hidden: !isOpen }, bodyInner);

      const toggleBtn = h('button', {
        type: 'button',
        class: 'array-item-toggle',
        'aria-expanded': String(isOpen),
        'aria-controls': bodyId,
        onclick: () => {
          const nextOpen = bodyWrap.hidden;
          bodyWrap.hidden = !nextOpen;
          toggleBtn.setAttribute('aria-expanded', String(nextOpen));
          card.classList.toggle('is-open', nextOpen);
          if (nextOpen) openSet.add(idx);
          else openSet.delete(idx);
        },
      },
        thumbEl,
        h('span', { class: 'idx-pill' }, `#${idx + 1}`),
        h('strong', { class: 'item-summary' }, String(titlePreview)),
        h('span', { class: 'item-chevron', 'aria-hidden': 'true' }, svgIcon('i-down'))
      );

      const card = h('div', { class: `array-item ${isOpen ? 'is-open' : ''}`, draggable: 'true', dataset: { index: idx } },
        h('div', { class: 'array-item-head' },
          h('span', {
            class: 'array-handle',
            title: 'اسحب لإعادة الترتيب',
            'aria-hidden': 'true',
          }, svgIcon('i-grip')),
          toggleBtn,
          h('div', { class: 'item-actions' },
            h('button', {
              type: 'button',
              class: 'icon-btn',
              disabled: idx === 0,
              'aria-label': `تحريك ${field.itemLabel} لأعلى`,
              title: 'تحريك لأعلى',
              onclick: () => moveWithState(idx, idx - 1),
            }, svgIcon('i-up')),
            h('button', {
              type: 'button',
              class: 'icon-btn',
              disabled: idx === list.length - 1,
              'aria-label': `تحريك ${field.itemLabel} لأسفل`,
              title: 'تحريك لأسفل',
              onclick: () => moveWithState(idx, idx + 1),
            }, svgIcon('i-down')),
            h('button', {
              type: 'button',
              class: 'icon-btn is-danger',
              'aria-label': `حذف ${field.itemLabel}`,
              title: 'حذف',
              onclick: () => {
                const deleted = structuredClone(item);
                remapOpenOnDelete(field.key, idx);
                const changeId = ctx.commitChange((draft) => {
                  getArray(draft).splice(idx, 1);
                }, { rerender: true });
                ctx.toastDelete(`تم حذف ${field.itemLabel}.`, changeId, () => {
                  ctx.commitChange((draft) => {
                    const arr = getArray(draft);
                    arr.splice(Math.min(idx, arr.length), 0, deleted);
                  }, { rerender: true });
                });
              },
            }, svgIcon('i-trash'))
          )
        ),
        bodyWrap
      );

      let pointerOnInput = false;
      card.addEventListener('pointerdown', (e) => {
        pointerOnInput = Boolean(e.target.closest('input, textarea, select, button'));
      });
      card.addEventListener('dragstart', (e) => {
        if (pointerOnInput) { e.preventDefault(); return; }
        activeDrag = { groupKey, index: idx };
        card.classList.add('is-dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-portfolio-reorder', String(idx));
      });
      card.addEventListener('dragend', () => {
        activeDrag = null;
        card.classList.remove('is-dragging');
      });
      card.addEventListener('dragover', (e) => {
        if (!activeDrag || activeDrag.groupKey !== groupKey) return;
        e.preventDefault();
        card.classList.add('drag-over');
      });
      card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
      card.addEventListener('drop', (e) => {
        if (!activeDrag || activeDrag.groupKey !== groupKey) return;
        e.preventDefault();
        card.classList.remove('drag-over');
        const from = activeDrag.index;
        activeDrag = null;
        if (from !== idx) moveWithState(from, idx);
      });

      return card;
    });

  const addBtn = h('button', {
    type: 'button',
    class: 'btn btn-soft add-array-btn',
    onclick: () => {
      openSet.add(list.length);
      ctx.commitChange((draft) => {
        const arr = getArray(draft);
        arr.push(field.createItem());
      }, { rerender: true });
    },
  }, svgIcon('i-plus'), field.addLabel || 'إضافة عنصر');

  return h('div', { class: 'array-block' },
    h('div', { class: 'array-head' },
      h('h3', {}, field.label),
      h('span', { class: 'count-badge' }, `${list.length}`)
    ),
    h('div', { class: 'array-list' }, rows),
    addBtn
  );
}

// ---------------------------------------------------------------------------
// Section entry point
// ---------------------------------------------------------------------------

export function renderSectionForm(section, ctx) {
  if (section.kind === 'theme') return renderThemeSection(section, ctx);
  if (section.kind === 'sections') return renderSectionsToggle(section, ctx);

  const data = ctx.getDraft();
  const container = h('div', { class: 'section-fields' });

  const renderField = (field) => {
    if (field.type === 'array') {
      const val = getAt(data, field.key);
      return renderArrayField(
        field,
        val,
        (draft) => {
          if (field.key === 'ribbons') {
            if (!Array.isArray(draft.ribbons)) draft.ribbons = [];
            return draft.ribbons;
          }
          const parts = field.key.split('.');
          if (!Array.isArray(draft[parts[0]][parts[1]])) draft[parts[0]][parts[1]] = [];
          return draft[parts[0]][parts[1]];
        },
        ctx
      );
    }

    if (field.type === 'fonts') return renderFontsField(field, ctx);

    if (field.type === 'images') {
      return renderProjectImagesField(getAt(data, field.key) || [], field, (draft) => getAt(draft, field.key), ctx);
    }

    if (field.type === 'image') {
      const val = getAt(data, field.key) || '';
      return renderImageControl({
        value: val,
        slug: field.slug || 'image',
        label: field.label,
        hint: field.hint,
        ctx,
        onChange: (nextVal) => ctx.commitChange((draft) => {
          setAt(draft, field.key, nextVal);
        }, { rerender: true }),
      });
    }

    const val = getAt(data, field.key);
    const options = section.id === 'design' && field.type === 'select'
      ? [...new Set((data.design?.customFonts || []).map((f) => f.name))].filter(Boolean).map((name) => ({ value: name, label: `${name} (خطك الخاص)` })).concat(field.options)
      : field.options;
    return renderPrimitiveField(
      { ...field, options, coalesceKey: field.key },
      val,
      (nextVal, opts = {}) => ctx.commitChange((draft) => {
        setAt(draft, field.key, nextVal);
      }, opts),
      ctx
    );
  };

  const rawAdvanced = section.fields.filter((f) => f.advanced);
  const useAdvancedGroup = rawAdvanced.length >= 3;
  const mainFields = useAdvancedGroup ? section.fields.filter((f) => !f.advanced) : section.fields;

  appendFieldsWithRows(container, mainFields, renderField);

  if (useAdvancedGroup) {
    const advBody = h('div', { class: 'advanced-group-body' });
    appendFieldsWithRows(advBody, rawAdvanced, renderField);

    const details = h('details', { class: 'advanced-group', open: openAdvanced.has(section.id) },
      h('summary', { class: 'advanced-group-summary' },
        h('span', { class: 'advanced-group-title' }, 'نصوص وإعدادات إضافية'),
        h('span', { class: 'advanced-group-meta' },
          h('span', { class: 'count-badge' }, `${rawAdvanced.length}`),
          h('span', { class: 'item-chevron', 'aria-hidden': 'true' }, svgIcon('i-down'))
        )
      ),
      advBody
    );

    details.addEventListener('toggle', () => {
      if (details.open) openAdvanced.add(section.id);
      else openAdvanced.delete(section.id);
    });
    details.addEventListener('field-error', () => {
      details.open = true;
    });
    if (advBody.querySelector('.field-error:not([hidden])')) {
      details.open = true;
    }

    container.append(details);
  }

  return container;
}

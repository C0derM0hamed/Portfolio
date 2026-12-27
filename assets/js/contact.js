import { $ } from './dom.js';

/** Contact box: messages go to the site's own server and show up in the dashboard. */
export function startContact({ form: texts }, { preview = false } = {}) {
  const form = $('.contact-form');
  if (!form) return;
  const note = $('.form-note', form), button = $('button', form);
  const say = (text, kind) => { note.textContent = text; note.dataset.kind = kind; };
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (preview) return say('الإرسال متوقف في وضع المعاينة.', 'error');
    button.disabled = true;
    say('جاري الإرسال...', 'busy');
    try {
      const response = await fetch('api/message', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Portfolio-Admin': '1' },
        body: JSON.stringify(Object.fromEntries(new FormData(form))),
      });
      if (response.status === 429) return say('أرسلت رسائل كثيرة. حاول مرة أخرى بعد قليل.', 'error');
      if (!response.ok) throw new Error(response.status);
      form.reset();
      say(texts.sent, 'ok');
    } catch {
      say('تعذّر إرسال الرسالة. تحقّق من الاتصال وحاول مرة أخرى.', 'error');
    } finally { button.disabled = false; }
  });
}

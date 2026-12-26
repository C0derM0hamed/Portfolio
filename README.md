# Portfolio

موقع بورتفوليو عربي متحرك، مع لوحة تحكم لكل النصوص والصور والفيديوهات والألوان. موقع ثابت بدون خطوة build وبدون مكتبات.

## التشغيل على جهازك

يحتاج Node.js 20 أو أحدث.

```bash
npm run dev
```

- الموقع: http://localhost:5173/
- لوحة التحكم: http://localhost:5173/admin/ (الحفظ هنا يعدّل الملفات على جهازك مباشرة، وبعدها ارفع التعديلات بـ git)

## النشر على استضافة PHP (الموقع الأساسي: https://adeeb.info)

- الموقع: https://adeeb.info/
- لوحة التحكم: https://adeeb.info/admin/ (بالبريد الإلكتروني وكلمة المرور، والحفظ يظهر فورًا ولا يغيّر ملفات الـ repo)

لوحة التحكم تعمل بملف `php/api.php` وتحفظ في ملفات حقيقية على السيرفر، بدون قاعدة بيانات.

- `npm run build` يجهّز `dist-hosting/`، ومحتواه هو `public_html`.
- بجانب `public_html` يوجد مجلد خاص `portfolio-data/` فيه `staging/` و`login.json` (ناتج `scripts/set-login.mjs`)، ولا يوضع داخل `public_html` أبدًا.
- عند تحديث الكود على موقع شغال، لا ترفع `content/` ولا `uploads/` حتى لا يُمسح ما حُفظ من اللوحة:

```bash
rsync -rz -e "ssh -p PORT" --exclude /content/ --exclude /uploads/ dist-hosting/ USER@HOST:domains/DOMAIN/public_html/
```

## الروابط القديمة

- `https://adeeb-abdallah.pages.dev/` يحوّل على adeeb.info (`npm run deploy:redirect`).
- `https://c0derm0hamed.github.io/Portfolio/` يحوّل من سطر في أول `index.html` و`admin/index.html`.
- لتشغيل نسخة كاملة على Cloudflare مرة أخرى: `node scripts/build-cloudflare.mjs && npx wrangler@4 pages deploy --branch main`، وبيانات الدخول بـ `node scripts/set-login.mjs email.txt password.txt | npx wrangler@4 pages secret bulk --project-name adeeb-abdallah`.

## الملفات

| المسار | الوظيفة |
| --- | --- |
| `content/site.json` | كل محتوى الموقع وألوانه |
| `uploads/` | الملفات المرفوعة من لوحة التحكم |
| `assets/sample/` | أعمال وصور مؤقتة، استبدلها بأعمالك |
| `assets/js/`، `assets/css/` | الموقع والأنيميشن |
| `admin/` | لوحة التحكم |
| `cloudflare/` | سيرفر لوحة التحكم على Cloudflare |
| `php/` | سيرفر لوحة التحكم على استضافة PHP |
| `docs/CONTRACT.md` | تفاصيل تقنية |

الاختبارات: `npm test`

# Portfolio

موقع بورتفوليو عربي متحرك، مع لوحة تحكم لكل النصوص والصور والفيديوهات والألوان. موقع ثابت بدون خطوة build وبدون مكتبات.

## التشغيل على جهازك

يحتاج Node.js 20 أو أحدث.

```bash
npm run dev
```

- الموقع: http://localhost:5173/
- لوحة التحكم: http://localhost:5173/admin/ (الحفظ هنا يعدّل الملفات على جهازك مباشرة، وبعدها ارفع التعديلات بـ git)

## النشر على Cloudflare (الموقع الأساسي)

- الموقع: https://adeeb-abdallah.pages.dev/
- لوحة التحكم: https://adeeb-abdallah.pages.dev/admin/ (بالبريد الإلكتروني وكلمة المرور)

الحفظ من هذه اللوحة يظهر على الموقع فورًا ويُخزَّن على Cloudflare (المحتوى في D1 والملفات في KV)، ولا يغيّر ملفات الـ repo ولا نسخة GitHub Pages.

- نشر تعديل في الكود: `npm run deploy` (لا يمسح المحتوى المحفوظ من اللوحة).
- تغيير بيانات الدخول: ضع البريد وكلمة المرور في ملفين مؤقتين خارج المشروع، ثم أعد النشر بعدها:

```bash
node scripts/set-login.mjs email.txt password.txt | npx wrangler@4 pages secret bulk --project-name adeeb-abdallah
npm run deploy
```

## النشر على GitHub Pages

1. من الـ repo: **Settings ← Pages ← Deploy from a branch**، واختر `main` و`/ (root)`.
2. الموقع: `https://c0derm0hamed.github.io/Portfolio/`، ولوحة التحكم على `/admin/`.
3. لوحة التحكم أونلاين تطلب GitHub token: أنشئ [fine-grained token](https://github.com/settings/personal-access-tokens/new) لهذا الـ repo فقط بصلاحية **Contents: Read and write**. كل حفظ يعمل commit، والموقع يتحدّث خلال دقيقة تقريبًا.

أي شخص يقدر يفتح صفحة `/admin/`، لكن لا أحد يقدر يحفظ بدون token. لا تشاركه ولا تضعه داخل الملفات.

## الملفات

| المسار | الوظيفة |
| --- | --- |
| `content/site.json` | كل محتوى الموقع وألوانه |
| `uploads/` | الملفات المرفوعة من لوحة التحكم |
| `assets/sample/` | أعمال وصور مؤقتة، استبدلها بأعمالك |
| `assets/js/`، `assets/css/` | الموقع والأنيميشن |
| `admin/` | لوحة التحكم |
| `cloudflare/` | سيرفر لوحة التحكم على Cloudflare |
| `docs/CONTRACT.md` | تفاصيل تقنية |

الاختبارات: `npm test`

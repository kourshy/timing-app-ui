# ساعت کار — رابط کاربری (GitHub Pages)

این مخزن فقط رابط کاربریِ اپ «ساعت کار» را دارد؛ منطق سرور و شیت مرکزی در مخزن خصوصی `timing-rnd` است.
چون این صفحه روی میزبانی واقعی است، مرورگر آن را «اپ» می‌شناسد: با آیکون اختصاصی، پنجره‌ی مستقل و بدون نوار نشانی نصب می‌شود (دسکتاپ و اندروید) و روی `iOS` هم با آیکون به صفحه‌ی اصلی اضافه می‌شود — و هیچ نوشته‌ای از میزبانِ گوگل نشان داده نمی‌شود.

## فایل‌ها

| فایل | کار |
|---|---|
| `index.html` | رابط کاربری |
| `config.js` | **تنظیمات — باید پر شود** (نشانی بک‌اند و شناسه‌ی OAuth) |
| `manifest.json` | مشخصات اپ نصب‌شدنی |
| `sw.js` | سرویس‌ورکر (پوسته‌ی اپ) |
| `icons/` | آیکون‌ها |

## استقرار

هر `push` به `main` به‌طور خودکار روی `GitHub Pages` منتشر می‌شود:
`https://kourshy.github.io/timing-app-ui/`

## پیکربندی (مدیر، یک بار)

در `config.js` این دو مقدار را پر کنید و `push` کنید:

```js
window.APP_CONFIG = {
  backendUrl: 'https://script.google.com/macros/s/XXXX/exec', // نشانی دیپلوی backend
  googleClientId: 'XXXX.apps.googleusercontent.com'           // شناسه‌ی OAuth Client
};
```

همچنین در `Google Cloud Console ← APIs & Services ← Credentials`، در `OAuth Client` همین‌جا:
`Authorized JavaScript origins` باید `https://kourshy.github.io` اضافه باشد.

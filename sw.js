/* سرویس‌ورکر اپ «ساعت کار»:
   - پوسته‌ی اپ را برای بازشدن سریع (و نصب‌شدنی بودن) ذخیره می‌کند
   - درخواست‌های دیتا (به script.google.com) هرگز واسطه‌ای نمی‌شوند؛ همیشه شبکه */
const CACHE = 'saatkare-shell-v5';
const SHELL = ['./', './index.html', './config.js', './manifest.json', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './icons/favicon-48.png', './icons/favicon-16.png', './fonts/Vazirmatn-Regular.woff2', './fonts/Vazirmatn-SemiBold.woff2', './fonts/Vazirmatn-Bold.woff2'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return; // دیتا همیشه از شبکه
  event.respondWith(
    fetch(req)
      .then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html'))),
  );
});

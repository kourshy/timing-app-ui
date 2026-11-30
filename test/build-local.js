'use strict';
// نسخه‌ی محلی می‌سازد: node test/build-local.js  ->  test/dist/
// config.js محلی به /api اشاره می‌کند و کتابخانه‌ی گوگل با نسخه‌ی تقلبی (ورود بی‌درنگ) جایگزین می‌شود.
// پارامتر نشانی: ?as=ali@example.com  (پیش‌فرض: مدیر)
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(__dirname, 'dist');
fs.mkdirSync(OUT, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(OUT, 'index.html'));
fs.copyFileSync(path.join(ROOT, 'manifest.json'), path.join(OUT, 'manifest.json'));
fs.copyFileSync(path.join(ROOT, 'sw.js'), path.join(OUT, 'sw.js'));
fs.cpSync(path.join(ROOT, 'icons'), path.join(OUT, 'icons'), { recursive: true });

// config محلی: api داخلی همان سرور
fs.writeFileSync(path.join(OUT, 'config.js'),
  'window.APP_CONFIG = { backendUrl: "/api", googleClientId: "local-test-client.apps.googleusercontent.com" };\n');

// جایگزین GIS: دکمه/ورود بی‌صدا با نشانه‌ی آزمایشیِ ثبت‌شده در سرور + تله‌ی خطاهای صفحه
const stub = `
window.__errs = [];
window.onerror = function (m, src, line) { window.__errs.push(m + ' @line ' + line); return false; };
window.addEventListener('unhandledrejection', function (e) { window.__errs.push('rejection: ' + (e.reason && e.reason.message ? e.reason.message : e.reason)); });
window.__fakeEmail = new URLSearchParams(location.search).get('as') || 'manager@example.com';
window.google = { accounts: { id: {
  initialize: function (o) { window.__gsi = o; },
  renderButton: function (el) {
    el.innerHTML = '';
    var btn = document.createElement('button');
    btn.className = 'btn-ghost';
    btn.textContent = 'ورود آزمایشی (' + window.__fakeEmail + ')';
    btn.addEventListener('click', function () { window.__issue(); });
    el.appendChild(btn);
  },
  prompt: function () { setTimeout(function () { window.__issue(); }, 200); },
  disableAutoSelect: function () {}
} } };
window.__issue = function () {
  fetch('./tokens.json').then(function (r) { return r.json(); }).then(function (tokens) {
    var t = tokens[window.__fakeEmail] || tokens['manager@example.com'];
    if (window.__gsi) window.__gsi.callback({ credential: t });
  });
};
`;
const html = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
const marker = '<body class="loading">';
if (!html.includes(marker)) throw new Error('body marker missing');
// اسکریپت واقعی GIS حذف و نسخه‌ی تقلبی تزریق می‌شود
const out = html
  .replace('<script src="https://accounts.google.com/gsi/client" async defer></script>', '')
  .replace(marker, marker + '\n<script>' + stub + '</script>');
fs.writeFileSync(path.join(OUT, 'index.html'), out);

// بررسی نحوی همه‌ی اسکریپت‌های تزریقی/داخلی خروجی
const vm = require('vm');
const bad = [...out.matchAll(/<script>([\s\S]*?)<\/script>/g)]
  .map((m, i) => ({ i: i, body: m[1] }))
  .filter((x) => { try { new vm.Script(x.body); return false; } catch (err) { return true; } });
if (bad.length) throw new Error('injected script syntax error: ' + bad.map((x) => x.i).join(','));
console.log('built ' + OUT + ' (scripts OK)');

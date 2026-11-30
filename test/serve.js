'use strict';
// سرور آزمایشی مخزن رابط: node test/serve.js [port]
// فایل‌های استاتیک + نقطه‌ی /api که همان code.gs را با شبیه‌ساز Apps Script اجرا می‌کند
// (نشانه‌ی آزمایشی «tok-...» باید از قبل با seedTokens ثبت شده باشد)
const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createMockGas } = require('./mock-gas');

const ROOT = path.join(__dirname, 'dist'); // نسخه‌ی ساخته‌شده سرو می‌شود
const PORT = Number(process.argv[2]) || 8123;
const OWNER = 'manager@example.com';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

// ---------- نمونه‌ی ماندگارِ بک‌اند برای کل فرایند سرور ----------
const gas = createMockGas({ now: '2026-11-29T10:30:00+03:30', owner: OWNER });
const ctx = vm.createContext({
  console,
  SpreadsheetApp: gas.SpreadsheetApp,
  Utilities: gas.Utilities,
  LockService: gas.LockService,
  HtmlService: gas.HtmlService,
  Date: gas.Date,
  Session: gas.Session,
  PropertiesService: gas.PropertiesService,
  UrlFetchApp: gas.UrlFetchApp,
  ContentService: gas.ContentService,
  Logger: gas.Logger,
  CacheService: gas.CacheService,
});
const PRIVATE = 'D:' + path.sep + 'Milli' + path.sep + 'ZCode-Projects' + path.sep + 'timing-rnd'; // مسیر مطلق مخزن خصوصی (نکته: path.join با '..' اینجا به‌درستی کار نمی‌کند)
vm.runInContext(fs.readFileSync(path.join(PRIVATE, 'code.gs'), 'utf8'), ctx, { filename: 'code.gs' });
vm.runInContext(fs.readFileSync(path.join(PRIVATE, 'History.gs'), 'utf8'), ctx, { filename: 'History.gs' });
console.log('[harness] code.gs loaded from', path.join(PRIVATE, 'code.gs'), '| has bootstrap-today:', fs.readFileSync(path.join(PRIVATE, 'code.gs'), 'utf8').includes('today: tehranToday_(), member'));
ctx.OAUTH_CLIENT_ID = 'local-test-client.apps.googleusercontent.com';
gas.setMode('editor');
ctx.setupTeam();
ctx.importHistory();
const TEST_TOKENS = {}; // ایمیل -> نشانه‌ی آزمایشی با شکل JWT
function jwtFor(email) {
  TEST_TOKENS[email] = TEST_TOKENS[email] || ('aa'.repeat(40) + '.' + 'bb'.repeat(40) + '.cc-' + email.replace(/[^a-z]/g, ''));
  return TEST_TOKENS[email];
}
function seed(email, name, position, rows) {
  const prev = gas.mode();
  gas.setMode('backend'); // ثبت‌نام از راه سرور مرکزی (در واقعیت با هویت مالک اجرا می‌شود)
  const t = jwtFor(email);
  gas.tokens.set(t, { aud: 'local-test-client.apps.googleusercontent.com', email: email, email_verified: 'true', exp: Math.floor(Date.now() / 1000) + 86400 });
  ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify({ idToken: t, action: 'registerMember', name: name, position: position }) } });
  (rows || []).forEach((r) => {
    const p = r[0].split('/').map(Number);
    ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify({ idToken: t, action: 'saveEntry', entry: { jy: p[0], jm: p[1], jd: p[2], start: r[1], end: r[2], notes: r[3] } }) } });
  });
  gas.setMode(prev === 'backend' ? 'backend' : prev);
}
seed('ali@example.com', 'علی رضایی', 'توسعه‌دهنده بک‌اند', [
  ['1405/09/08', '09:00', '17:30', 'کار روی API'],
  ['1405/09/07', '10:00', '19:00', ''],
  ['1405/09/05', '09:30', '17:00', 'جلسه'],
  ['1405/09/03', '08:45', '16:30', ''],
  ['1405/08/31', '10:00', '15:00', ''],
]);
seed('sara@example.com', 'سارا محمدی', 'طراح رابط کاربری', [
  ['1405/09/08', '10:00', '15:00', ''],
  ['1405/09/07', '10:00', '16:00', ''],
]);
seed('reza@example.com', 'رضا کریمی', 'تست', []);
gas.setMode('app', OWNER);
gas.tokens.set(jwtFor(OWNER), { aud: 'local-test-client.apps.googleusercontent.com', email: OWNER, email_verified: 'true', exp: Math.floor(Date.now() / 1000) + 86400 });

// ---------- سرور ----------
function api(req, body, res) {
  const t = body.idToken || '';
  const info = t.split('.').length === 3 ? gas.tokens.get(t) : null; // مثل توکن‌اینفوی گوگل
  gas.setMode('backend');
  const out = ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({}, body, info ? {} : { __badToken: true }, info ? {} : { idToken: undefined })) } });
  gas.setMode('backend');
  // اگر نشانه معتبر نبود، doPost خودش unauthorized می‌دهد (چون کلیدی در بدنه نیست)
  res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end(out.getContentText());
}

http.createServer((req, res) => {
  if (req.method === 'GET' && req.url.split('?')[0] === '/tokens.json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(TEST_TOKENS));
    return;
  }
  if (req.method === 'POST' && req.url.split('?')[0] === '/api') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let parsed = {};
      try { parsed = JSON.parse(body || '{}'); } catch (e) { parsed = {}; }
      if (parsed.__badToken) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
        res.end(JSON.stringify({ ok: false, error: 'unauthorized' }));
        return;
      }
      // نشانه‌های نامعتبر: با پاک‌کردن idToken، سرور مرکزی خودش رد می‌کند
      if (!gas.tokens.get(parsed.idToken || '')) { parsed.idToken = 'invalid-' + Math.random(); }
      api(req, parsed, res);
    });
    return;
  }
  const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
  const file = path.join(ROOT, rel);
  if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log('http://127.0.0.1:' + PORT + '/'));

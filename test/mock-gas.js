/**
 * شبیه‌سازی سرویس‌های Apps Script برای اجرای code.gs در Node یا مرورگر، بدون Google واقعی.
 * فقط رفتارهایی که code.gs استفاده می‌کند پیاده شده است.
 *
 * سه حالت اجرا را شبیه‌سازی می‌کند:
 *   editor  — اجرای تابع از ادیتور توسط مالک (فعال = مؤثر = مالک)
 *   app     — دیپلوی «اجرا به‌عنوان کاربر» (فعال = مؤثر = کاربرِ فعلی)
 *   backend — دیپلوی «اجرا به‌عنوان من» با دسترسی عمومی (مؤثر = مالک، فعال = ناشناس)
 */
(function (root, factory) {
  // در Node ماژول است؛ در هر جای دیگر (مرورگر) سراسری. خودِ تابع ساخته می‌شود، نه شیءِ ماژول
  if (typeof window === 'undefined' && typeof module === 'object' && module.exports) module.exports = factory();
  else root.createMockGas = factory().createMockGas;
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function createMockGas(options) {
    options = options || {};
    const now = new Date(options.now || '2026-11-29T10:30:00+03:30');
    const OWNER = (options.owner || 'manager@example.com').toLowerCase();

    // ---------- نشست ----------
    let mode = 'editor';
    let user = ''; // در حالت app: ایمیل کاربر فعلی (اگر خالی باشد یعنی ایمیل شناخته نمی‌شود)
    const effectiveEmail = () => (mode === 'app' ? user : OWNER);
    const activeEmail = () => (mode === 'backend' ? '' : mode === 'editor' ? OWNER : user);

    // ---------- حافظه ----------
    let sheetCounter = 1;    // هر تب یک شناسه‌ی یکتا دارد؛ سلول‌ها بر اساس تب ذخیره می‌شوند، نه فایل
    const cells = new Map(); // "شناسه‌ی تب:ردیف,ستون" -> { sheetId, r, c, v, f, fmt }
    const drive = new Map(); // شناسه‌ی فایل -> { id, name, owner, sheets, proxy }
    const scriptProps = {};
    const userProps = new Map();
    const logs = [];
    const fetchLog = [];
    const shared = new Set(); // ایمیل‌هایی که شیت مرکزی (و اسکریپتِ پیوست) اشتباهاً با آن‌ها شریک شده است
    const tokens = new Map(); // نشانه‌های تست: نشانه -> payload توکن‌اینفو
    const caches = new Map(); // انبارهای CacheService
    const opCount = {};      // چند بار هر متدِ شیت صدا زده شده (برای سنجیدن بهینه‌سازی سرعت)
    let idCounter = 1;
    let dispatcher = null; // { doPost }
    let backendUrl = '';   // نشانی‌ای که fetch به آن، به doPost محلی وصل می‌شود

    const cellKey = (sheetId, r, c) => sheetId + ':' + r + ',' + c;
    const cellAt = (sheetId, r, c) => {
      const k = cellKey(sheetId, r, c);
      if (!cells.has(k)) cells.set(k, { sheetId: sheetId, r: r, c: c });
      return cells.get(k);
    };
    const hasContent = (c) => c.v !== undefined || c.f !== undefined;
    const isSheet = (sheet, c) => sheet.sheetId === c.sheetId;

    // متدهای فرمت‌بندی که در Apps Script وجود دارند ولی اینجا اثری ندارند.
    // هر متد دیگری که صدا زده شود و در این لیست نباشد خطا می‌دهد تا اشتباه بودن نام متد همین‌جا پیدا شود.
    const NOOP_METHODS = [
      'setFontWeight', 'setFontColor', 'setBackground', 'setHorizontalAlignment', 'setVerticalAlignment',
      'setBorder', 'setWrap', 'setHiddenGridlines', 'setFrozenRows', 'setFrozenColumns',
      'setColumnWidth', 'setRowHeight',
    ];

    function chainable(obj) {
      return new Proxy(obj, {
        get(t, p, receiver) {
          if (typeof p === 'symbol' || p === 'then') return Reflect.get(t, p);
          const count = (name) => { opCount[name] = (opCount[name] || 0) + 1; };
          if (p in t) {
            const v = t[p];
            if (typeof v !== 'function') return v;
            return function () { count(p); return v.apply(receiver, arguments); };
          }
          if (NOOP_METHODS.includes(p)) return function () { count(p); return receiver; };
          throw new Error('mock: unknown method "' + String(p) + '" (اشتباه در نام متد Apps Script؟)');
        },
      });
    }

    // همان فرمولِ میزان کارکردِ code.gs
    function evalFormula(sheetId, f) {
      const m = /^=IF\(OR\(D(\d+)="",E(\d+)=""\),"",MOD\(E(\d+)-D(\d+),1\)\)$/.exec(f);
      if (!m) throw new Error('mock: unsupported formula ' + f);
      const d = cellAt(sheetId, +m[1], 4).v;
      const e = cellAt(sheetId, +m[1], 5).v;
      if (d === '' || e === '' || d === undefined || e === undefined) return '';
      return ((e - d) % 1 + 1) % 1;
    }

    function display(sheetId, c) {
      const v = c.f !== undefined ? evalFormula(sheetId, c.f) : c.v;
      if (v === undefined || v === '') return '';
      if (typeof v === 'number') {
        // همیشه از روی دقیقه حساب می‌شود تا خطای اعشاری ساعت را یکی کم نشان ندهد
        const total = Math.round(v * 1440);
        const mins = ((total % 1440) + 1440) % 1440;
        const mm = String(mins % 60).padStart(2, '0');
        if (c.fmt === 'HH:MM') return String(Math.floor(mins / 60)).padStart(2, '0') + ':' + mm;
        if (c.fmt === '[h]:mm') return Math.floor(total / 60) + ':' + mm;
      }
      return String(v);
    }

    class Range {
      constructor(sheetId, r, c, nr, nc) { Object.assign(this, { sheetId, r, c, nr, nc }); }
      setValues(values) {
        if (values.length !== this.nr || values[0].length !== this.nc) {
          throw new Error('mock: setValues size mismatch');
        }
        values.forEach((row, i) => row.forEach((v, j) => {
          const cell = cellAt(this.sheetId, this.r + i, this.c + j);
          delete cell.v;
          delete cell.f;
          if (typeof v === 'string' && v[0] === '=') cell.f = v;
          else if (v !== '' && v !== undefined && v !== null) cell.v = v;
        }));
        return this;
      }
      setNumberFormats(formats) {
        if (formats.length !== this.nr || formats[0].length !== this.nc) {
          throw new Error('mock: setNumberFormats size mismatch');
        }
        formats.forEach((row, i) => row.forEach((v, j) => { cellAt(this.sheetId, this.r + i, this.c + j).fmt = v; }));
        return this;
      }
      getValues() {
        const out = [];
        for (let i = 0; i < this.nr; i++) {
          const row = [];
          for (let j = 0; j < this.nc; j++) {
            const cell = cellAt(this.sheetId, this.r + i, this.c + j);
            const v = cell.f !== undefined ? evalFormula(this.sheetId, cell.f) : cell.v;
            row.push(v === undefined ? '' : v);
          }
          out.push(row);
        }
        return out;
      }
      getDisplayValues() {
        const out = [];
        for (let i = 0; i < this.nr; i++) {
          const row = [];
          for (let j = 0; j < this.nc; j++) row.push(display(this.sheetId, cellAt(this.sheetId, this.r + i, this.c + j)));
          out.push(row);
        }
        return out;
      }
      getCell(i, j) {
        // مثل Apps Script: فقط دو آرگومان؛ نسخه‌ی بیش‌آرگومان وجود ندارد
        if (arguments.length > 2) throw new Error('mock: Range.getCell takes only 2 arguments');
        return chainable(new Range(this.sheetId, this.r + i - 1, this.c + j - 1, 1, 1));
      }
      // مثل Apps Script: جابه‌جایی نسبت به این بازه، با شمارش از صفر
      offset(r0, c0, nr, nc) {
        return chainable(new Range(
          this.sheetId,
          this.r + r0,
          this.c + c0,
          nr === undefined ? this.nr - r0 : nr,
          nc === undefined ? this.nc - c0 : nc,
        ));
      }
      getNumRows() { return this.nr; }
      getNumColumns() { return this.nc; }
      clearContent() {
        for (let i = 0; i < this.nr; i++) {
          for (let j = 0; j < this.nc; j++) {
            const cell = cellAt(this.sheetId, this.r + i, this.c + j);
            delete cell.v;
            delete cell.f;
          }
        }
        return this;
      }
    }

    class Sheet {
      constructor(ssId, name) {
        this.ssId = ssId;
        this.sheetId = 'sh' + (sheetCounter++);
        this._name = name;
        this.hidden = false;
        this.rtl = false;
      }
      getName() { return this._name; }
      setName(name) { this._name = String(name); return this; }
      isSheetHidden() { return this.hidden; }
      hideSheet() { this.hidden = true; }
      getLastRow() {
        let last = 0;
        cells.forEach((c) => { if (isSheet(this, c) && hasContent(c)) last = Math.max(last, c.r); });
        return last;
      }
      getLastColumn() {
        let last = 0;
        cells.forEach((c) => { if (isSheet(this, c) && hasContent(c)) last = Math.max(last, c.c); });
        return last;
      }
      getRange(r, c, nr, nc) {
        return chainable(new Range(this.sheetId, r, c, nr === undefined ? 1 : nr, nc === undefined ? 1 : nc));
      }
      getDataRange() {
        return chainable(new Range(this.sheetId, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)));
      }
      setRightToLeft(v) { this.rtl = !!v; return this; }
      insertRowBefore(r) { shiftRows(this, r, 1); return this; }
      deleteRow(r) {
        cells.forEach((c, k) => { if (isSheet(this, c) && c.r === r) cells.delete(k); });
        shiftRows(this, r + 1, -1);
        return this;
      }
    }

    // ردیف‌های from به بعد را جابه‌جا می‌کند (فقط در همان تب): اول همه از جای قدیم برداشته می‌شوند، بعد در جای جدید
    function shiftRows(sheet, from, delta) {
      const mine = [];
      cells.forEach((c, k) => { if (isSheet(sheet, c) && c.r >= from) mine.push([k, c]); });
      mine.forEach(([k]) => cells.delete(k));
      mine.forEach(([, c]) => {
        // مثل شیت واقعی، شماره‌ی ردیف داخل فرمول‌ها هم جابه‌جا می‌شود
        if (c.f) c.f = c.f.replace(/([DE])(\d+)/g, (all, letter, r) => letter + (Number(r) + delta));
        c.r += delta;
        cells.set(cellKey(c.sheetId, c.r, c.c), c);
      });
    }

    function createSpreadsheet(name, owner, firstSheetName) {
      const rec = { id: 'ss' + String(idCounter++).padStart(30, '0'), name: name, owner: owner, sheets: [], active: 0 };
      rec.proxy = {
        getId: () => rec.id,
        getName: () => rec.name,
        getUrl: () => 'https://docs.google.com/spreadsheets/d/' + rec.id + '/edit',
        getSheetByName: (n) => rec.sheets.find((s) => s.getName() === n) || null,
        getSheets: () => rec.sheets.slice(),
        insertSheet: (n) => {
          if (rec.sheets.some((s) => s.getName() === n)) throw new Error('mock: a sheet with this name already exists');
          const sh = chainable(new Sheet(rec.id, n));
          rec.sheets.push(sh);
          return sh;
        },
        deleteSheet: (sh) => {
          const i = rec.sheets.indexOf(sh);
          if (i < 0) throw new Error('mock: deleteSheet: sheet not in this spreadsheet');
          if (rec.sheets.length <= 1) throw new Error('mock: cannot delete the only sheet');
          rec.sheets.splice(i, 1);
          cells.forEach((c, k) => { if (isSheet(sh, c)) cells.delete(k); });
        },
        setActiveSheet: (sh) => { rec.active = Math.max(rec.sheets.indexOf(sh), 0); },
        moveActiveSheet: (pos) => {
          const sh = rec.sheets[rec.active];
          if (!sh) return;
          rec.sheets.splice(rec.active, 1);
          rec.sheets.splice(pos - 1, 0, sh);
          rec.active = pos - 1;
        },
      };
      drive.set(rec.id, rec);
      if (firstSheetName) rec.proxy.insertSheet(firstSheetName);
      return rec;
    }

    // فایلِ پیوستِ پروژه (شیت مرکزی)
    const bound = createSpreadsheet('شیت مرکزی', OWNER, 'Sheet1');

    // ---------- Properties ----------
    // برای هر حساب کاربری یک انبار جدا؛ کاربری که ایمیلش شناخته نمی‌شود هم حساب دارد
    function userStore() {
      const who = mode === 'app' ? (user || 'u-without-email') : OWNER;
      if (!userProps.has(who)) userProps.set(who, {});
      return userProps.get(who);
    }

    function properties(store, writeAllowed) {
      return {
        getProperty: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? String(store[k]) : null),
        setProperty: (k, v) => {
          if (!writeAllowed()) throw new Error('You do not have permission to set this property');
          store[k] = String(v);
        },
        deleteProperty: (k) => {
          if (!writeAllowed()) throw new Error('You do not have permission to set this property');
          delete store[k];
        },
      };
    }

    const Session = {
      getActiveUser: () => ({ getEmail: () => activeEmail() }),
      getEffectiveUser: () => ({ getEmail: () => effectiveEmail() }),
    };

    const SpreadsheetApp = {
      BorderStyle: { SOLID: 'SOLID' },
      // فقط مالک به شیت مرکزی دسترسی دارد
      getActiveSpreadsheet: () => (bound.owner === effectiveEmail() || shared.has(effectiveEmail()) ? bound.proxy : null),
      create: (name) => createSpreadsheet(name, effectiveEmail(), 'Sheet1').proxy,
      openById: (id) => {
        const rec = drive.get(id);
        if (!rec) throw new Error('No item with the given ID could be found');
        if (rec.owner !== effectiveEmail()) throw new Error('You do not have permission to access the requested document');
        return rec.proxy;
      },
    };

    const UrlFetchApp = {
      fetch: (url, params) => {
        params = params || {};
        fetchLog.push({ url: String(url), payload: params.payload });
        const u = String(url);
        // نقطه‌ی اعتبارسنجی نشانه‌ی گوگل
        if (u.indexOf('https://oauth2.googleapis.com/tokeninfo') === 0) {
          const t = /[?&]id_token=([^&]*)/.exec(u);
          const payload = t && tokens.get(decodeURIComponent(t[1]));
          if (!payload) return { getResponseCode: () => 400, getContentText: () => '{"error":"invalid_token"}' };
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify(payload) };
        }
        const hit = dispatcher && backendUrl && u.indexOf(backendUrl) === 0;
        if (!hit) return { getResponseCode: () => 404, getContentText: () => '' };
        const paramKey = /[?&]key=([^&]*)/.exec(u);
        let key = paramKey ? decodeURIComponent(paramKey[1]) : '';
        try {
          const body = JSON.parse(params.payload);
          if (body && body.key) key = String(body.key);
        } catch (err) { /* بدنه JSON نیست */ }
        // مثل دیپلوی واقعی: درخواست با هویت مالک اجرا می‌شود
        const prev = mode;
        mode = 'backend';
        let out;
        try {
          out = dispatcher.doPost({ parameter: { key: key }, postData: { contents: params.payload } });
        } finally {
          mode = prev;
        }
        return { getResponseCode: () => 200, getContentText: () => out.getContentText() };
      },
    };

    const scriptCache = {}; // انبار مشترکِ اسکریپت
    const CacheService = {
      getScriptCache: () => ({
        get: (k) => (Object.prototype.hasOwnProperty.call(scriptCache, k) ? scriptCache[k] : null),
        put: (k, v, timeoutInSeconds) => { scriptCache[k] = String(v); },
        remove: (k) => { delete scriptCache[k]; },
      }),
    };

    const ContentService = {
      MimeType: { JSON: 'JSON', TEXT: 'TEXT' },
      createTextOutput: (text) => ({ getContentText: () => String(text), setMimeType() { return this; } }),
    };

    return {
      Session: Session,
      SpreadsheetApp: SpreadsheetApp,
      PropertiesService: {
        // خواندنِ تنظیمات مشترک برای همه؛ نوشتن فقط مالک
        getScriptProperties: () => properties(scriptProps, () => effectiveEmail() === OWNER || shared.has(effectiveEmail())),
        getUserProperties: () => properties(userStore(), () => mode !== 'backend'),
      },
      UrlFetchApp: UrlFetchApp,
      CacheService: CacheService,
      tokens: tokens, // Map: نشانه -> payload
      cacheDump: () => Object.assign({}, scriptCache),
      ContentService: ContentService,
      Utilities: {
        formatDate: (date, tz) => {
          const parts = new Intl.DateTimeFormat('en-US', {
            timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric',
          }).formatToParts(date);
          const o = {};
          parts.forEach((p) => { o[p.type] = p.value; });
          return o.year + ',' + o.month + ',' + o.day;
        },
        // هشِ ساده‌ی قطعی برای کلید کش (ارقام ۰ تا ۲۵۵)
        computeDigest: (algo, str) => {
          const input = String(str);
          let h1 = 0x811c9dc5, h2 = 0x01000193;
          for (let i = 0; i < input.length; i++) {
            h1 = (((h1 ^ input.charCodeAt(i)) * 16777619) >>> 0);
            h1 = ((h1 << 7) | (h1 >>> 25)) >>> 0;
            h2 = (((h2 + input.charCodeAt(i) * (i + 7)) * 31) >>> 0);
            h2 = ((h2 << 5) | (h2 >>> 27)) >>> 0;
          }
          const bytes = [];
          for (let i = 0; i < 32; i++) {
            h1 = ((h1 * 16777619) ^ (h2 + i)) >>> 0;
            h2 = ((h2 * 31) ^ (h1 >>> 3)) >>> 0;
            bytes.push(h1 & 255, (h1 >>> 8) & 255, (h2 >>> 16) & 255);
          }
          return bytes.slice(0, 32);
        },
        base64EncodeWebSafe: (bytes) => {
          const arr = Array.isArray(bytes) ? bytes : [bytes];
          let bits = 0, value = 0, out = '';
          for (let i = 0; i < arr.length; i++) { value = (value << 8) | (arr[i] & 255); bits += 8; while (bits >= 6) { bits -= 6; out += 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_'[(value >>> bits) & 63]; } }
          if (bits > 0) out += 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789-_'[(value << (6 - bits)) & 63];
          return out;
        },
        DigestAlgorithm: { SHA_256: 'SHA_256' },
        getUuid: () => {
          let s = '';
          for (let i = 0; i < 32; i++) s += '0123456789abcdef'[Math.floor(Math.random() * 16)];
          return s.slice(0, 8) + '-' + s.slice(8, 12) + '-' + s.slice(12, 16) + '-' + s.slice(16, 20) + '-' + s.slice(20);
        },
      },
      LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
      HtmlService: {
        createTemplateFromFile: () => ({ evaluate: () => ({ setTitle() { return this; }, addMetaTag() { return this; } }) }),
        createHtmlOutputFromFile: () => ({ setTitle() { return this; }, addMetaTag() { return this; } }),
      },
      Logger: { log: (m) => { logs.push(String(m)); } },
      Date: class FakeDate extends Date {
        constructor(...args) { if (args.length === 0) super(now.getTime()); else super(...args); }
        static now() { return now.getTime(); }
      },

      // ---------- کنترل برای تست‌ها ----------
      OWNER: OWNER,
      boundId: bound.id,
      // mode: 'editor' | 'app' | 'backend'؛ email: کاربر فعلی در حالت app
      setMode: (m, email) => { mode = m; user = String(email || '').toLowerCase(); },
      mode: () => mode + (mode === 'app' ? ':' + (user || '(بدون ایمیل)') : ''),
      // fetch به این نشانی را به doPost محلی (با هویت مالک) وصل می‌کند
      connectBackend: (url, fns) => { backendUrl = url; dispatcher = fns; },
      disconnectBackend: () => { dispatcher = null; },
      fetchLog: fetchLog,
      ops: () => Object.assign({}, opCount),
      logs: logs,
      scriptProps: scriptProps,
      clearUserCache: (email) => { userProps.delete(String(email || user || 'u-without-email').toLowerCase()); },
      shareSheet: (email) => { shared.add(String(email).toLowerCase()); },
      files: () => Array.from(drive.values()).map((r) => ({
        id: r.id, name: r.name, owner: r.owner,
        sheets: r.sheets.map((s) => s.getName() + (s.isSheetHidden() ? ' (پنهان)' : '')),
      })),
      sheet: (ssId, name) => {
        const rec = drive.get(ssId);
        if (!rec) return null;
        const sh = name ? rec.sheets.find((s) => s.getName() === name) : rec.sheets[0];
        return sh || null;
      },
      // متن نمایش‌داده‌شده‌ی یک ردیف در یک تب (پیش‌فرض: ستون‌های B تا I)
      row: (ssId, sheetName, r, firstCol, count) => {
        const sh = drive.get(ssId) && drive.get(ssId).sheets.find((s) => s.getName() === sheetName);
        if (!sh) throw new Error('mock: sheet not found: ' + sheetName);
        return sh.getRange(r, firstCol || 2, 1, count || 8).getDisplayValues()[0];
      },
    };
  }

  return { createMockGas: createMockGas };
}));

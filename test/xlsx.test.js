'use strict';
// تست خروجی اکسل: node test/xlsx.test.js
// کدِ ساخت xlsx را از داخل Index.html بیرون می‌کشد و همان کدِ واقعی اپ را اجرا می‌کند؛
// بعد فایل را با unzip و پایتون (zipfile + xml) باز بررسی می‌کند.
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const START = '/* ---------- خروجی اکسل';
const END = '/* ---------- بازه‌های آماری';
const a = html.indexOf(START);
const b = html.indexOf(END);
if (a < 0 || b < 0) throw new Error('export block markers not found in Index.html');
const block = html.slice(a, b);

let passed = 0;
let failed = 0;
function check(name, cond, detail) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (detail ? '  ->  ' + detail : '')); }
}

// ابزارهایی که بلوکِ خروجی از بقیه‌ی اسکریپت لازم دارد (همان تعریف‌های Index.html)
const helpers = `
  function sum(list, pick) { return list.reduce(function (acc, x) { return acc + pick(x); }, 0); }
  function toMin(t) { return +t.slice(0, 2) * 60 + +t.slice(3, 5); }
  function workedMinutes(start, end) { var m = toMin(end) - toMin(start); return ((m % 1440) + 1440) % 1440; }
  var keyOf = function (d) { return d.key; };
`;
const ctx = vm.createContext({ console, TextEncoder });
vm.runInContext(helpers + block + '\nthis.build = buildXlsx; this.crc = crc32;', ctx, { filename: 'export-block.js' });

const rows = [
  { key: '1405/09/01', day: 'یک شنبه', start: '09:00', end: '17:30' },
  { key: '1405/09/02', day: 'دوشنبه', start: '08:45', end: '16:15' },
  { key: '1405/09/03', day: 'سه شنبه', start: '22:00', end: '02:00' }, // عبور از نیمه‌شب
  { key: '1405/09/04', day: 'چهار شنبه', start: '', end: '' },          // فقط توضیحات
  { key: '1405/09/05', day: 'پنج شنبه', start: '=HYPERLINK("http://evil.example")', end: '10:00' }, // متنِ مخرب
];

console.log('\n[ساخت فایل]');
const bytes = ctx.build(rows);
check('خروجی Uint8Array است و با امضای ZIP شروع می‌شود', Object.prototype.toString.call(bytes) === '[object Uint8Array]' && bytes[0] === 0x50 && bytes[1] === 0x4b, Object.prototype.toString.call(bytes));
check('CRC32 استاندارد: مقدار دانسته', ctx.crc(new TextEncoder().encode('123456789')) === 0xCBF43926);
check('اندازه‌ی فایل منطقی است', bytes.length > 2000 && bytes.length < 20000, String(bytes.length));

// فایل در یک پوشه‌ی تازه‌ی خالی در temp نوشته می‌شود
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'timing-xlsx-'));
const file = path.join(dir, 'out.xlsx');
fs.writeFileSync(file, Buffer.from(bytes));

let unzipOk = true;
let unzipOut = '';
try { unzipOut = execFileSync('unzip', ['-t', file], { encoding: 'utf8' }); } catch (e) { unzipOk = false; unzipOut = String(e); }
check('unzip -t: بایگانی سالم است', unzipOk && /No errors detected/.test(unzipOut), unzipOut.slice(-120));

const report = JSON.parse(execFileSync('python', ['-I', path.join(__dirname, '..', 'tools', 'check_xlsx.py'), file], { encoding: 'utf8' }));

console.log('\n[ساختار xlsx]');
check('هیچ خطای CRC یا XML در بخش‌ها نیست', report.errors.length === 0, json(report.errors));
const parts = ['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'docProps/app.xml', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml'];
check('هر ۸ بخشِ لازم موجود است', parts.every((p) => report.parts.includes(p)), json(report.parts));
const sheet = report.sheets[0];
check('یک برگه با نام «ساعت کاری» و راست‌به‌چپ', report.sheets.length === 1 && sheet.name === 'ساعت کاری' && sheet.rightToLeft === '1', json(report.sheets.map((s) => [s.name, s.rightToLeft])));
check('ابعاد جدول درست است (۵ ستون، ۶ ردیف)', sheet.dimension === 'A1:E6', sheet.dimension);
check('فرمت‌های عددی ساعت و کارکرد تعریف شده‌اند', report.numFmts['164'] === 'hh:mm' && report.numFmts['165'] === '[h]:mm', json(report.numFmts));
check('هیچ سلولی فرمول نیست', sheet.rows.every((r) => r.every((c) => !c.formula)));

const header = sheet.rows[0].map((c) => c.value);
check('هدر دقیقاً: تاریخ، روز، ساعت شروع، ساعت اتمام، میزان کارکرد', json(header) === json(['تاریخ', 'روز', 'ساعت شروع', 'ساعت اتمام', 'میزان کارکرد']), json(header));
check('هدر با سبکِ پررنگ (ستون سبک ۱)', sheet.rows[0].every((c) => c.style === '1' && c.type === 'inlineStr'));
check('تاریخ‌ها متن‌اند و به ترتیب', json(sheet.rows.slice(1).map((r) => r[0].value)) === json(rows.map((r) => r.key)));
check('نام روزها از داده می‌آید', sheet.rows[1][1].value === 'یک شنبه' && sheet.rows[5][1].value === 'پنج شنبه');

const r2 = sheet.rows[2];
check('شروع ۰۸:۴۵ به‌صورت مقدار زمانی واقعی (۰٫۳۶۴۵۸۳۳۳)', r2[2].type === 'n' && r2[2].style === '2' && r2[2].value === '0.36458333', json(r2[2]));
check('اتمام ۱۶:۱۵ = ۰٫۶۷۷۰۸۳۳۳', r2[3].value === '0.67708333' && r2[3].style === '2');
check('کارکرد = ۷:۳۰ (۰٫۳۱۲۵) با قالب [h]:mm', r2[4].value === '0.31250000' && r2[4].style === '3', json(r2[4]));
const r3 = sheet.rows[3];
check('عبور از نیمه‌شب ۲۲:۰۰ تا ۰۲:۰۰ = ۴:۰۰', r3[4].value === '0.16666667', json(r3[4]));
const r4 = sheet.rows[4];
check('روزِ فقط توضیحات: ستون‌های ساعت و کارکرد خالی', r4.length === 2, json(r4));
const r5 = sheet.rows[5];
check('ساعتِ نامعتبر هرگز در فایل نمی‌نشیند (فقط تاریخ، روز و اتمام)', r5.length === 3 && r5.every((c) => !c.formula) && r5[2].ref === 'D6', json(r5));

fs.rmSync(dir, { recursive: true, force: true });
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exitCode = failed ? 1 : 0;

function json(v) { return JSON.stringify(v); }

# -*- coding: utf-8 -*-
"""اعتبارسنجی فایل xlsx تولیدشده توسط اپ: بایگانی سالم و همه‌ی بخش‌های XML خوب‌ساخته.
استفاده:  python -I tools/check_xlsx.py <مسیر فایل xlsx>
خروجی: یک شیء JSON با فهرست بخش‌ها و سلول‌های برگه."""
import io
import json
import sys
import zipfile
import xml.etree.ElementTree as ET

NS = {
    'm': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
}


def main(path):
    out = {'file': path, 'parts': [], 'sheets': [], 'errors': []}
    with zipfile.ZipFile(path) as z:
        bad = z.testzip()  # None اگر CRC همه‌ی عضوها درست باشد
        if bad is not None:
            out['errors'].append('crc mismatch: ' + bad)
        out['parts'] = [i.filename for i in z.infolist()]
        for name in z.namelist():
            try:
                ET.fromstring(z.read(name))
            except ET.ParseError as e:
                out['errors'].append('xml error in %s: %s' % (name, e))
        # برگه‌ها و رابطه‌های کتاب
        wb = ET.fromstring(z.read('xl/workbook.xml'))
        rels = ET.fromstring(z.read('xl/_rels/workbook.xml.rels'))
        targets = {r.get('Id'): r.get('Target') for r in rels}
        for sh in wb.find('m:sheets', NS):
            rid = sh.get('{%s}id' % NS['r'])
            target = 'xl/' + targets[rid].lstrip('/')
            ws = ET.fromstring(z.read(target))
            view = ws.find('m:sheetViews/m:sheetView', NS)
            rows = []
            for row in ws.find('m:sheetData', NS):
                cells = []
                for c in row:
                    t = c.get('t')
                    v = c.find('m:v', NS)
                    is_ = c.find('m:is', NS)
                    if t == 'inlineStr':
                        val = ''.join(x.text or '' for x in is_.iter('{%s}t' % NS['m']))
                    else:
                        val = v.text if v is not None else None
                    cells.append({'ref': c.get('r'), 'type': t or 'n', 'style': c.get('s'), 'value': val,
                                  'formula': c.find('m:f', NS) is not None})
                rows.append(cells)
            out['sheets'].append({
                'name': sh.get('name'),
                'rightToLeft': None if view is None else view.get('rightToLeft'),
                'dimension': ws.find('m:dimension', NS).get('ref'),
                'rows': rows,
            })
        styles = ET.fromstring(z.read('xl/styles.xml'))
        out['numFmts'] = {n.get('numFmtId'): n.get('formatCode') for n in styles.find('m:numFmts', NS)}
        out['cellXfs'] = [x.get('numFmtId') for x in styles.find('m:cellXfs', NS)]
    # هیچ سلولی نباید فرمول باشد (تزریق فرمول از متن کاربر غیرممکن باشد)
    for sh in out['sheets']:
        for row in sh['rows']:
            for c in row:
                if c['formula']:
                    out['errors'].append('unexpected formula at ' + c['ref'])
    return out


if __name__ == '__main__':
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
    print(json.dumps(main(sys.argv[1]), ensure_ascii=False))

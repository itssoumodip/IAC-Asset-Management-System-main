"""Asset data clean-up: proposals first, changes only after review.

Step 1, propose (READ-ONLY):
  python -I "import sql/asset_cleanup.py" propose "<Fixed asset 26-27 Mini.xlsx>" [--db iac_prod_2026_12_08] [--out proposals.xlsx]
  Writes one workbook: a Read me, the field rules per subcategory, every proposed change (current value,
  proposed value, where it comes from, how sure it is, Apply Y/blank), and two to-do lists (serial numbers
  to read off devices, bills to upload).

Step 2, review: open the workbook, sheet "Proposed changes". Put Y in "Apply" for every row to make,
  clear it for rows to skip. You may edit "Proposed value". Do not edit the hidden columns.

Step 3, build the SQL from the reviewed workbook (READ-ONLY, writes a file):
  python -I "import sql/asset_cleanup.py" apply "<reviewed proposals.xlsx>" --sql fix.sql
  The SQL changes a field only if it still holds the value shown as "Current value" (so nothing edited by
  someone in the meantime is overwritten), records every change in the audit history, and sends nothing.
  Run it on a local copy first, then on production after a backup.

Nothing is invented: brand and model come only from words already in the asset's own text; rules come
from the most common value in the Finance fixed asset register for the same subcategory.
"""
import argparse, datetime, importlib.util, json, os, re, sys
from collections import Counter, defaultdict

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('fv', os.path.join(HERE, 'finance_validation.py'))
fv = importlib.util.module_from_spec(spec); spec.loader.exec_module(fv)
far = fv.far
blank = fv.blank

# ----------------------------------------------------------------------------------------------
# The structure: which details each kind of asset must have.
#   'device'   brand, model, serial number
#   'branded'  brand (and model if there is one), no serial number
#   'none'     no brand, model or serial number (land, furniture, installations...)
# Every asset also needs cost, purchase date, capitalisation date, supplier, invoice number, an
# attached invoice, useful life and a depreciation method; land, live stock and valuables are not
# depreciated, so they need no useful life.

DEVICE = {
    'Laptop', 'Desktop', 'Tablet', 'Mobile Phone', 'UPS', 'External Storage', 'Docking Station', 'Printer',
    'Scanner', 'Camera', 'Projector', 'Television', 'Video Conferencing Device', 'Speaker', 'Microphone',
    'Studio Equipment', 'CCTV Camera', 'NVR / DVR', 'Networking', 'Wi-Fi Access Point', 'Biometric Device',
    'Air Conditioner', 'Refrigerator', 'Washing Machine', 'Water Heater', 'Inverter', 'Stabilizer',
    'Water Purifier', 'Induction Cooktop', 'Car', 'Two-wheeler', 'Van', 'Shredder', 'Telephone',
    'Lawn Mower', 'Tractor & Trolley', 'Water Pump', 'Floor Scrubber', 'Access Control',
}
BRANDED = {
    'Keyboard & Mouse', 'Charger & Adapter', 'IT Accessory', 'Fan', 'Light', 'Kitchen', 'Cookware',
    'Weighing Scale', 'Fire Extinguisher', 'Training & Research Kit', 'Bicycle', 'Boat', 'Garden Tool',
    'Tools & Equipment', 'Microwave', 'Software', 'Design Software', 'Business Software',
}
NOT_DEPRECIATED = {'Land', 'Land Development', 'Live Stock', 'Valuables'}

def kind(asset_type):
    if asset_type in DEVICE: return 'device'
    if asset_type in BRANDED: return 'branded'
    return 'none'

# ----------------------------------------------------------------------------------------------
# Brand: a known brand word in the asset's own description or model, or a model code that only one
# brand uses. Canonical spelling on the right.

BRANDS = [
    (r'hp|hewlett[ -]?packard', 'HP'), (r'lenovo|ideapad|thinkpad|thinkcentre', 'Lenovo'), (r'dell|inspiron|latitude|vostro', 'Dell'),
    (r'asus|vivobook|zenbook', 'Asus'), (r'acer|aspire', 'Acer'), (r'apple|imac|macbook|ipad|iphone', 'Apple'),
    (r'samsung', 'Samsung'), (r'lg', 'LG'), (r'sony', 'Sony'), (r'hikvision|hik ?vision', 'Hikvision'),
    (r'cp ?plus', 'CP Plus'), (r'epson', 'Epson'), (r'canon', 'Canon'), (r'brother', 'Brother'),
    (r'daikin', 'Daikin'), (r'voltas', 'Voltas'), (r'blue ?star', 'Blue Star'), (r'godrej', 'Godrej'),
    (r'kent', 'Kent'), (r'havells', 'Havells'), (r'crompton', 'Crompton'), (r'bajaj', 'Bajaj'),
    (r'philips', 'Philips'), (r'logitech', 'Logitech'), (r'jbl', 'JBL'), (r'bose', 'Bose'), (r'cisco', 'Cisco'),
    (r'fortinet|fortigate', 'Fortinet'), (r'cambium', 'Cambium'), (r'tp-?link', 'TP-Link'), (r'd-?link', 'D-Link'),
    (r'seagate', 'Seagate'), (r'western digital|wd', 'WD'), (r'sandisk', 'SanDisk'), (r'apc', 'APC'),
    (r'luminous', 'Luminous'), (r'microtek', 'Microtek'), (r'v-?guard', 'V-Guard'), (r'whirlpool', 'Whirlpool'),
    (r'ifb', 'IFB'), (r'panasonic', 'Panasonic'), (r'haier', 'Haier'), (r'usha', 'Usha'), (r'orient', 'Orient'),
    (r'prestige', 'Prestige'), (r'mahindra', 'Mahindra'), (r'honda', 'Honda'), (r'hero', 'Hero'), (r'tvs', 'TVS'),
    (r'godox', 'Godox'), (r'sennheiser', 'Sennheiser'), (r'boya', 'Boya'), (r'zebronics', 'Zebronics'),
    (r'benq', 'BenQ'), (r'viewsonic', 'ViewSonic'), (r'hitachi', 'Hitachi'), (r'carrier', 'Carrier'),
    (r'lloyd', 'Lloyd'), (r'syrotech', 'Syrotech'), (r'redmi|xiaomi|\bmi\b', 'Xiaomi'), (r'timewatch', 'TimeWatch'),
    (r'essl', 'eSSL'), (r'matrix', 'Matrix'), (r'daichi', 'Daichi'), (r'artis', 'Artis'), (r'eureka forbes|aquaguard', 'Eureka Forbes'),
    (r'livpure', 'Livpure'), (r'pureit', 'Pureit'), (r'maruti|suzuki', 'Maruti Suzuki'), (r'tata', 'Tata'),
    (r'royal enfield', 'Royal Enfield'), (r'yamaha', 'Yamaha'), (r'poly(com)?', 'Poly'), (r'yealink', 'Yealink'),
    (r'gripp', 'Gripp'), (r'oscar', 'Oscar'), (r'kodak', 'Kodak'), (r'portronics', 'Portronics'),
    (r'fujitsu', 'Fujitsu'), (r'benq', 'BenQ'), (r'yealink', 'Yealink'),
    (r'realme', 'Realme'), (r'oneplus', 'OnePlus'), (r'vivo', 'Vivo'), (r'oppo', 'Oppo'), (r'motorola', 'Motorola'),
]
BRAND_RE = [(re.compile(rf'(?i)(?<![a-z0-9]){p}(?![a-z0-9])'), name) for p, name in BRANDS]
MODEL_CODE = [  # model number patterns used by a single brand
    (r'(?i)\b1[45]s?-?(fq|fr|fc|dq|eg|er|du|dy|ef|fd|fb)\d', 'HP'), (r'(?i)\bvictus\b|\bpavilion\b|\benvy\b|\belitebook\b|\bprobook\b', 'HP'),
    (r'(?i)\b8[12][a-z]\d{3}[a-z0-9]{2,}in\b', 'Lenovo'), (r'(?i)\bx1[45]0[45][a-z]{1,3}\b', 'Asus'),
    (r'(?i)\bds-?2cd|\bds-?7[0-9]{3}', 'Hikvision'), (r'(?i)\bcp-?un[cr]', 'CP Plus'), (r'(?i)\bA[23]\d{3}\b.*\b(mac|ipad|apple)', 'Apple'),
]
MODEL_CODE = [(re.compile(p), b) for p, b in MODEL_CODE]
GENERIC_BRAND = {'hp': 'HP', 'asus': 'Asus', 'lenovo': 'Lenovo', 'lg': 'LG', 'dell': 'Dell', 'apple': 'Apple'}

def find_brand(text):
    found = {name for rx, name in BRAND_RE if rx.search(text)}
    if len(found) == 1: return found.pop(), 'brand name in the description'
    if found: return None, None  # two brands mentioned: do not guess
    codes = {b for rx, b in MODEL_CODE if rx.search(text)}
    if len(codes) == 1: return codes.pop(), 'model number belongs to this brand'
    return None, None

UNIT = re.compile(r'(?i)^\d+(\.\d+)?(gb|tb|mp|mah|va|kva|w|kw|v|amp|a|inch|hz|mm|cm|ltr|l|channel|port|ch|th|nd|rd|st)$')

def find_model(a):
    """A model code already written in the description: one word mixing letters and digits
    (at least 2 of each, 5+ characters), not a size or unit such as 8GB, 25AMP or 8-channel."""
    text = a['description'] or ''
    for c in re.findall(r'(?<![A-Za-z0-9\-])[A-Za-z0-9][A-Za-z0-9\-/]{4,}(?![A-Za-z0-9\-])', text):
        c = c.strip('-/')
        n = fv.norm(c)
        if len(n) < 5 or len(re.findall(r'\d', n)) < 2 or len(re.findall(r'[a-z]', n)) < 2: continue
        if UNIT.match(c.replace('-', '')) or UNIT.match(n): continue
        if re.match(r'(?i)^(i[3579]|ryzen|rtx|gtx|ddr\d|core)', c): continue  # processor / memory, not the model
        if a['serial_number'] and fv.norm(a['serial_number']) == n: continue
        if a['invoice_number'] and n in fv.norm(a['invoice_number']): continue
        return c
    return None

# ----------------------------------------------------------------------------------------------

def rules_from_sheet(rows, linked, assets):
    """Most common (rate, life) in the Finance sheet per portal subcategory, then per category."""
    by_type, by_cat = defaultdict(Counter), defaultdict(Counter)
    life_type, life_cat = defaultdict(Counter), defaultdict(Counter)
    for r in rows:
        for a in linked.get(r['row'], []):
            if a['removed']: continue
            if r['rate'] is not None:
                by_type[a['asset_type']][round(r['rate'] * 100, 2)] += 1; by_cat[a['category']][round(r['rate'] * 100, 2)] += 1
            if r['life'] and float(r['life']).is_integer() and r['life'] > 0:
                life_type[a['asset_type']][int(r['life'])] += 1; life_cat[a['category']][int(r['life'])] += 1
    def pick(c1, c2, t, cat):
        c = c1.get(t) or c2.get(cat)
        if not c: return None, None
        v, n = c.most_common(1)[0]
        level = 'subcategory' if c1.get(t) else 'category'
        return v, f'most common in the Finance sheet for this {level} ({n} of {sum(c.values())} rows)'
    out = {}
    for a in assets:
        k = (a['category'], a['asset_type'])
        if k in out: continue
        rate, rate_why = pick(by_type, by_cat, a['asset_type'], a['category'])
        life, life_why = pick(life_type, life_cat, a['asset_type'], a['category'])
        out[k] = {'rate': rate, 'rate_why': rate_why, 'life': life, 'life_why': life_why}
    return out

def method_code(rate, methods):
    if rate is None: return None
    if rate == 0: return 'NO_DEPRECIATION'
    code = 'WDV_' + f'{rate:.2f}'.replace('.', '_')
    return code if code in methods else None

def propose(args):
    rows = far.load(args.sheet)
    assets = fv.read_portal(args)
    live = [a for a in assets if not a['removed']]
    linked, how_of = fv.match(rows, assets)
    row_of = {a['id']: n for n, g in linked.items() for a in g if not a['removed']}
    by_row = {r['row']: r for r in rows}
    methods = read_methods(args)
    rules = rules_from_sheet(rows, linked, live)
    sheet_fill = {x['asset']['id']: x for x in fv.plan_fills(rows, linked)}

    P = []
    def add(a, field, proposed, source, sure, apply_default=None):
        cur = a.get(field)
        if isinstance(cur, str) and field in ('purchase_date', 'capitalisation_date'): cur = cur[:10]
        if isinstance(proposed, datetime.date): proposed = proposed.isoformat()
        if cur is not None and str(cur).strip() == str(proposed).strip(): return
        P.append({'id': a['id'], 'code': a['asset_code'], 'name': a['description'], 'team': fv.TEAM_NAME.get(a['team'], a['team']),
                  'type': a['asset_type'], 'location': a['location_name'], 'field': field,
                  'current': '' if cur is None else str(cur), 'proposed': str(proposed), 'source': source, 'sure': sure,
                  'apply': apply_default if apply_default is not None else ('Y' if sure in ('Certain', 'Very likely') else '')})

    for a in live:
        r = by_row.get(row_of.get(a['id']))
        ref = f"Finance sheet row {r['row']}" if r else None
        # 1. Blank fields the Finance sheet fills (same rules as the validation report).
        for k, v in (sheet_fill.get(a['id'], {}).get('fields') or {}).items():
            add(a, k, v, ref, 'Certain')
        # 2. Blank fields the purchase order recorded at import.
        po = (a['legacy_metadata'] or {}).get('purchaseOrder')
        if isinstance(po, dict):
            src = f"Purchase order {po.get('po')}"
            if blank(a['supplier']) and po.get('vendor'): add(a, 'supplier', po['vendor'], src, 'Certain')
            if a['purchase_date'] is None and po.get('date'): add(a, 'purchase_date', po['date'], src + ' (PO date)', 'Likely')
            if a['cost'] is None and po.get('priceInclGst'): add(a, 'purchase_cost', round(float(po['priceInclGst']), 2), src + ' (price incl. GST)', 'Likely')
        # 3. Depreciation: the books' rate for assets on the Finance sheet.
        rule = rules[(a['category'], a['asset_type'])]
        if r and r['rate'] is not None:
            code = method_code(round(r['rate'] * 100, 2), methods)
            if code and a['depreciation_method'] != code:
                add(a, 'depreciation_method', code, f"{ref} (WDV {r['rate'] * 100:g}%)", 'Certain')
        elif a['asset_type'] in NOT_DEPRECIATED:
            if a['depreciation_method'] != 'NO_DEPRECIATION': add(a, 'depreciation_method', 'NO_DEPRECIATION', 'Land, live stock and valuables are not depreciated', 'Very likely')
        elif a['depreciation_method'] in (None, 'NO_DEPRECIATION', 'WDV'):
            code = method_code(rule['rate'], methods)
            if code: add(a, 'depreciation_method', code, f"Rule: {rule['rate_why']}", 'Rule')
        # 4. Useful life by rule (the Finance sheet value, when there is one, came in step 1).
        if a['useful_life_years'] is None and a['id'] not in sheet_fill and a['asset_type'] not in NOT_DEPRECIATED and rule['life']:
            add(a, 'useful_life_years', rule['life'], f"Rule: {rule['life_why']}", 'Rule')
        # 5. Capitalisation date = purchase date when nothing better is known (put to use on purchase).
        filled = sheet_fill.get(a['id'], {}).get('fields') or {}
        if a['capitalisation_date'] is None and 'capitalisation_date' not in filled and a['purchase_date']:
            add(a, 'capitalisation_date', a['purchase_date'][:10], 'Rule: same as the purchase date', 'Rule')
        if a['purchase_date'] is None and 'purchase_date' not in filled and a['capitalisation_date']:
            add(a, 'purchase_date', a['capitalisation_date'][:10], 'Rule: same as the capitalisation date', 'Rule')
        # 6. Brand and model from the asset's own text (devices and branded items only).
        k = kind(a['asset_type'])
        if k != 'none':
            if blank(a['manufacturer']):
                b, why = find_brand(a['description'] or '')
                if b:
                    add(a, 'manufacturer', b, f'Asset text: {why}', 'Very likely' if 'name' in why else 'Likely')
                else:
                    b, why = find_brand(' '.join(filter(None, [a['description'], a['model']])))
                    if b: add(a, 'manufacturer', b, f'Model field: {why.replace("description", "model field")} (check: "{a["model"]}")', 'Likely')
            else:
                canon = GENERIC_BRAND.get(a['manufacturer'].strip().lower())
                if canon and canon != a['manufacturer'].strip():
                    add(a, 'manufacturer', canon, 'Same brand, standard spelling', 'Very likely')
            if blank(a['model']):
                m = find_model(a)
                if m: add(a, 'model', m, 'Asset text: model number in the description', 'Likely')
    P.sort(key=lambda p: (p['code'], p['field']))

    # ---- To-do lists
    serial_todo = []
    for a in live:
        if kind(a['asset_type']) == 'device' and blank(a['serial_number']):
            serial_todo.append({'location': a['location_name'] or '(no location)', 'code': a['asset_code'], 'name': a['description'],
                                'team': fv.TEAM_NAME.get(a['team'], a['team']), 'type': a['asset_type'], 'status': a['status'],
                                'brand': a['manufacturer'], 'model': a['model']})
    serial_todo.sort(key=lambda x: (x['location'], x['type'], x['code']))
    bills = defaultdict(list)
    for a in live:
        if a['invoice_attached']: continue
        r = by_row.get(row_of.get(a['id']))
        key = (a['invoice_number'] or (r and r['bill']) or '').strip()
        if not key: key = f"(no bill number) {a['supplier'] or (r and r['party']) or 'unknown supplier'}, {fv.d(a['purchase_date']) or 'no date'}"
        bills[key].append(a)
    bill_todo = []
    for key, g in bills.items():
        a0 = g[0]; r = by_row.get(row_of.get(a0['id']))
        bill_todo.append({'bill': key, 'supplier': a0['supplier'] or (r and r['party']), 'date': fv.d(a0['purchase_date']),
                          'n': len(g), 'value': fv.money(sum(a['cost'] or 0 for a in g)),
                          'codes': ', '.join(a['asset_code'] for a in g)[:2000]})
    bill_todo.sort(key=lambda x: (x['bill'].startswith('('), -x['n'], x['bill']))

    write_proposals(args, live, P, rules, serial_todo, bill_todo)

def read_methods(args):
    import subprocess
    out = subprocess.run(['docker', 'exec', '-i', args.container, 'psql', '-U', args.user, '-d', args.db, '-At'],
                         input='SELECT method_code FROM depreciation_method_rules;', capture_output=True, text=True)
    if out.returncode: raise SystemExit(out.stderr)
    return set(out.stdout.split())

# ----------------------------------------------------------------------------------------------
# Writing

HEAD = PatternFill('solid', fgColor='1F4E78'); WHITE = Font(bold=True, color='FFFFFF')
SURE_FILL = {'Certain': 'E2EFDA', 'Very likely': 'EDF5E6', 'Likely': 'FFF2CC', 'Rule': 'FCE4D6'}
FIELD_NAME = {'purchase_cost': 'Purchase cost', 'purchase_date': 'Purchase date', 'capitalisation_date': 'Capitalisation date',
              'invoice_number': 'Invoice number', 'supplier': 'Supplier', 'serial_number': 'Serial number',
              'useful_life_years': 'Useful life (years)', 'depreciation_method': 'Depreciation method',
              'manufacturer': 'Brand', 'model': 'Model'}

def sheet(wb, title, intro, cols, rows, fills=None):
    ws = wb.create_sheet(title)
    ws['A1'] = title; ws['A1'].font = Font(bold=True, size=14)
    ws['A2'] = intro; ws['A2'].alignment = Alignment(wrap_text=True, vertical='top')
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=min(len(cols), 9)); ws.row_dimensions[2].height = 48
    ws['A3'] = f'{len(rows)} rows'
    for i, (name, _k, w) in enumerate(cols, 1):
        c = ws.cell(row=5, column=i, value=name); c.fill = HEAD; c.font = WHITE; c.alignment = Alignment(wrap_text=True)
        ws.column_dimensions[get_column_letter(i)].width = w
    for n, r in enumerate(rows, 6):
        for i, (_name, k, _w) in enumerate(cols, 1):
            c = ws.cell(row=n, column=i, value=r.get(k)); c.alignment = Alignment(wrap_text=True, vertical='top')
            if fills and k in fills and r.get(fills[k]) in SURE_FILL:
                c.fill = PatternFill('solid', fgColor=SURE_FILL[r[fills[k]]])
    ws.freeze_panes = 'A6'
    if rows: ws.auto_filter.ref = f'A5:{get_column_letter(len(cols))}{len(rows) + 5}'
    return ws

def write_proposals(args, live, P, rules, serial_todo, bill_todo):
    today = datetime.date.today()
    out = args.out or os.path.join(os.path.expanduser('~'), 'Documents', 'IAC Finance validation', f'Asset clean-up proposals - {today}.xlsx')
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Read me'
    by_field = Counter(FIELD_NAME.get(p['field'], p['field']) for p in P)
    by_sure = Counter(p['sure'] for p in P)
    lines = [
        ('Asset clean-up proposals', None),
        (f'Prepared {today:%d-%m-%Y} from database "{args.db}" and {os.path.basename(args.sheet)}. Nothing has been changed yet.', None),
        ('', None),
        ('HOW TO USE THIS WORKBOOK', None),
        ('1. Open "Proposed changes". Each row is one field of one asset: current value, proposed value, where it comes from, how sure it is.', None),
        ('2. "Apply" is Y for Certain and Very likely rows. Check the others and type Y to accept them. Clear Y to skip a row. You may edit "Proposed value".', None),
        ('3. Save the file and send it back. The SQL is built only from rows marked Y, and changes a field only if it still holds the current value.', None),
        ('4. "Serial numbers to read" and "Bills to upload" are jobs for people: these details cannot be worked out from the data.', None),
        ('', None),
        ('HOW SURE', None),
        ('Certain: copied from a document (Finance fixed asset register row, purchase order).', None),
        ('Very likely: the brand name is written in the asset\'s own description, or the same brand in standard spelling.', None),
        ('Likely: worked out from a model number or a purchase order date/price; check before applying.', None),
        ('Rule: what the Finance sheet uses for the same kind of asset (most common value); Finance should agree the rule.', None),
        ('', None),
        ('COUNTS', None),
        ('Assets checked (not removed)', len(live)),
        ('Proposed changes', len(P)),
        *[(f'   {k}', v) for k, v in by_sure.most_common()],
        *[(f'   {k}', v) for k, v in by_field.most_common()],
        ('Assets that need their serial number read off the device', len(serial_todo)),
        ('Bills to upload (assets with no invoice attached, grouped by bill)', len(bill_todo)),
        ('', None),
        ('Nothing is invented: a brand is proposed only when the asset\'s own text names it or its model number belongs to one brand; when two brands are mentioned, nothing is proposed.', None),
    ]
    for i, (k, v) in enumerate(lines, 1):
        c = ws.cell(row=i, column=1, value=k)
        if v is not None: ws.cell(row=i, column=2, value=v)
        if k.isupper() or i == 1: c.font = Font(bold=True, size=14 if i == 1 else 11, color='1F4E78')
    ws.column_dimensions['A'].width = 120; ws.column_dimensions['B'].width = 12

    rows = [dict(p, field_name=FIELD_NAME.get(p['field'], p['field'])) for p in P]
    pc = sheet(wb, 'Proposed changes', 'One row per proposed change. Type Y in Apply to accept, clear it to skip. Do not edit the grey columns at the right (they tie each row to the asset).',
               [('Apply (Y)', 'apply', 9), ('Asset ID', 'code', 16), ('Asset name', 'name', 36), ('Team', 'team', 9),
                ('Subcategory', 'type', 16), ('Location', 'location', 14), ('Field', 'field_name', 18),
                ('Current value', 'current', 22), ('Proposed value', 'proposed', 24), ('Where it comes from', 'source', 40),
                ('How sure', 'sure', 11), ('asset id', 'id', 10), ('field key', 'field', 10)],
               rows, fills={'sure': 'sure', 'proposed': 'sure'})
    dv = DataValidation(type='list', formula1='"Y"', allow_blank=True); pc.add_data_validation(dv)
    if rows: dv.add(f'A6:A{len(rows) + 5}')
    for col in ('L', 'M'):
        pc.column_dimensions[col].hidden = False
        for c in pc[col][4:]: c.font = Font(color='999999')

    rule_rows = []
    counts = Counter((a['category'], a['asset_type']) for a in live)
    for (cat, typ), n in sorted(counts.items()):
        k = kind(typ); r = rules[(cat, typ)]
        need = {'device': 'Brand, model, serial number', 'branded': 'Brand (model if any)', 'none': 'No brand or serial needed'}[k]
        dep = 'Not depreciated' if typ in NOT_DEPRECIATED else (f"WDV {r['rate']:g}%" if r['rate'] is not None else '(no Finance rule: decide)')
        life = '-' if typ in NOT_DEPRECIATED else (f"{r['life']} years" if r['life'] else '(decide)')
        rule_rows.append({'cat': cat, 'type': typ, 'n': n, 'need': need, 'dep': dep, 'life': life,
                          'why': r['rate_why'] or ''})
    sheet(wb, 'Field rules', 'What each kind of asset must have. Every asset also needs cost, purchase date, capitalisation date, supplier, invoice number and an attached invoice. Depreciation and useful life come from the Finance sheet (most common value for that kind of asset); please confirm or correct them.',
          [('Category', 'cat', 26), ('Subcategory', 'type', 24), ('Assets', 'n', 8), ('Identity details needed', 'need', 28),
           ('Depreciation', 'dep', 18), ('Useful life', 'life', 12), ('Rule taken from', 'why', 50)], rule_rows)
    sheet(wb, 'Serial numbers to read', 'Devices with no serial number in the portal, grouped by location so one person can check a whole area. Read the serial number on the label (often under the device or behind the battery) and enter it in the portal.',
          [('Location', 'location', 18), ('Asset ID', 'code', 16), ('Asset name', 'name', 40), ('Team', 'team', 9),
           ('Subcategory', 'type', 18), ('Status', 'status', 11), ('Brand', 'brand', 14), ('Model', 'model', 18), ('Serial number (write here)', 'x', 24)], serial_todo)
    sheet(wb, 'Bills to upload', 'Assets with no invoice attached, grouped by bill: uploading one bill covers every asset listed on its row. Upload the bill in the portal (Invoices) and link it to these assets.',
          [('Bill number', 'bill', 30), ('Supplier', 'supplier', 28), ('Date', 'date', 11), ('Assets', 'n', 8),
           ('Value (Rs)', 'value', 14), ('Asset IDs', 'codes', 80)], bill_todo)
    wb.save(out)
    print(f'{len(P)} proposals', dict(by_sure), dict(by_field))
    print(f'serials to read {len(serial_todo)}; bills to upload {len(bill_todo)}')
    print('wrote', out)

# ----------------------------------------------------------------------------------------------
# Apply: reviewed workbook -> SQL

COLS = {'purchase_cost': 'numeric', 'purchase_date': 'date', 'capitalisation_date': 'date', 'invoice_number': 'text',
        'supplier': 'text', 'serial_number': 'text', 'useful_life_years': 'int', 'depreciation_method': 'text',
        'manufacturer': 'text', 'model': 'text'}

def apply(args):
    wb = openpyxl.load_workbook(args.workbook, read_only=True, data_only=True)
    ws = wb['Proposed changes']
    rows = list(ws.iter_rows(min_row=5, values_only=True))
    head = [str(h or '') for h in rows[0]]
    ix = {h: head.index(h) for h in ('Apply (Y)', 'Asset ID', 'Current value', 'Proposed value', 'Where it comes from', 'asset id', 'field key')}
    take = []
    for r in rows[1:]:
        if str(r[ix['Apply (Y)']] or '').strip().upper() != 'Y': continue
        field = r[ix['field key']]
        if field not in COLS: raise SystemExit(f'unknown field {field!r} for {r[ix["Asset ID"]]}')
        val = r[ix['Proposed value']]
        if val is None or str(val).strip() == '': raise SystemExit(f'empty proposed value for {r[ix["Asset ID"]]} {field}')
        if isinstance(val, datetime.datetime): val = val.date().isoformat()
        typ = COLS[field]
        val = str(val).strip()
        if typ == 'date': datetime.date.fromisoformat(val[:10]); val = val[:10]
        if typ in ('numeric', 'int'): float(val)
        cur = r[ix['Current value']]
        cur = None if cur is None or str(cur) == '' else (cur.date().isoformat() if isinstance(cur, datetime.datetime) else str(cur))
        take.append({'id': r[ix['asset id']], 'code': r[ix['Asset ID']], 'field': field, 'cur': cur, 'val': val,
                     'source': str(r[ix['Where it comes from']] or '')})
    if not take: raise SystemExit('no rows marked Y')
    q = lambda v: 'NULL' if v is None else "'" + str(v).replace("'", "''") + "'"
    L = ['-- Asset clean-up: changes approved in ' + os.path.basename(args.workbook).replace('\n', ' '),
         f'-- {len(take)} field changes on {len({t["id"] for t in take})} assets. A field is changed only if it still holds',
         '-- the "Current value" from the workbook. Every change is audited. Sends no notifications.',
         '\\set ON_ERROR_STOP on', 'BEGIN;',
         "CREATE TEMP TABLE importer ON COMMIT DROP AS SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code='SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;",
         'CREATE TEMP TABLE chg (id uuid, field text, cur text, val text, source text) ON COMMIT DROP;',
         'INSERT INTO chg VALUES']
    L.append(',\n'.join(f"  ({q(t['id'])}, {q(t['field'])}, {q(t['cur'])}, {q(t['val'])}, {q(t['source'])})" for t in take) + ';')
    L += ['CREATE TEMP TABLE done (id uuid, field text, cur text, val text, source text) ON COMMIT DROP;']
    for field, typ in COLS.items():
        cur_txt = f"coalesce(a.{field}::text, '')" if typ != 'numeric' else f"coalesce(round(a.{field}, 2)::text, '')"
        cmp = f"(c.cur IS NULL AND (a.{field} IS NULL{' OR btrim(a.' + field + ') = ' + chr(39) * 2 if typ == 'text' else ''})) OR " \
              f"(c.cur IS NOT NULL AND ({cur_txt} = c.cur{' OR a.' + field + ' = c.cur::numeric' if typ in ('numeric', 'int') else ''}))"
        L.append(f"WITH u AS (UPDATE assets a SET {field} = c.val::{typ}, version = a.version + 1, updated_at = now() "
                 f"FROM chg c WHERE c.id = a.id AND c.field = '{field}' AND a.removed_at IS NULL AND ({cmp}) RETURNING c.*) "
                 f"INSERT INTO done SELECT * FROM u;")
    L += ['INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)',
          "SELECT (SELECT id FROM importer), 'USER', 'asset', d.id, 'ASSET_UPDATED', jsonb_build_object('source', 'Asset clean-up (reviewed proposals)',",
          "       'changes', jsonb_object_agg(d.field, jsonb_build_object('from', d.cur, 'to', d.val, 'basis', d.source))), gen_random_uuid()",
          '  FROM done d GROUP BY d.id;',
          "DO $$ BEGIN RAISE NOTICE 'Changed % of % approved fields on % assets', (SELECT count(*) FROM done), (SELECT count(*) FROM chg), (SELECT count(DISTINCT id) FROM done); END $$;",
          "SELECT 'skipped (value changed since the proposal)' AS note, a.asset_code, c.field, c.cur AS expected FROM chg c JOIN assets a ON a.id = c.id",
          '  WHERE NOT EXISTS (SELECT 1 FROM done d WHERE d.id = c.id AND d.field = c.field) ORDER BY 2, 3;',
          'COMMIT;']
    with open(args.sql, 'w', encoding='utf-8', newline='\n') as fh: fh.write('\n'.join(L) + '\n')
    print(f'{len(take)} approved changes -> {args.sql}', dict(Counter(t['field'] for t in take)))

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    p = sub.add_parser('propose'); p.add_argument('sheet'); p.add_argument('--out')
    p.add_argument('--db', default='iac_prod_2026_12_08'); p.add_argument('--container', default='iac-asset-platform-db-1'); p.add_argument('--user', default='iac_local')
    a = sub.add_parser('apply'); a.add_argument('workbook'); a.add_argument('--sql', required=True)
    args = ap.parse_args()
    propose(args) if args.cmd == 'propose' else apply(args)

if __name__ == '__main__':
    main()

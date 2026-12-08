"""Finance sheet vs portal: a READ-ONLY validation report for Finance and leadership.

Usage:
  python -I "import sql/finance_validation.py" "<path to Fixed asset 26-27.xlsx>" [--out report.xlsx]
         [--db iac_asset_management] [--container iac-asset-platform-db-1] [--user iac_local]

Reads the Finance fixed asset register (sheet CONSOLIDATED, through generate-far-import.py's
loader) and the assets in the LOCAL database (docker exec psql, SELECT only). Writes one Excel
workbook. It changes nothing in the database or the sheet, and can be re-run after corrections.

Matching rule (a Finance sheet row may cover several portal assets, e.g. "22 CCTV cameras"):
  1. Register row reference: assets imported from the sheet remember their CONSOLIDATED row
     number (legacy_metadata financeRegister.row / fixedAssetRegister.row / costCorrection.registerRow).
  2. Serial number: a portal asset with no reference whose serial appears in exactly one sheet
     row's serial or model column.
  3. Invoice + cost: still unmatched, the invoice number appears in exactly one sheet row's bill
     column and the cost agrees (within Rs 1) with that row's value or per-unit value.
Anything left over is reported as "in the portal, not in the sheet" or "in the sheet, not in the
portal".

The output contains organisation data: keep it out of git.
"""
import argparse, datetime, difflib, importlib.util, json, os, re, subprocess, sys
from collections import Counter, defaultdict

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location('far', os.path.join(HERE, 'generate-far-import.py'))
far = importlib.util.module_from_spec(spec); spec.loader.exec_module(far)

TOL = 1.0  # rupees
TEAM_NAME = {'IT': 'IT', 'ADM': 'Admin', 'PRJ': 'Projects'}

# ----------------------------------------------------------------------------------------------
# Helpers

def norm(v):
    return re.sub(r'[^a-z0-9]', '', str(v or '').lower())

def blank(v):
    return v is None or (isinstance(v, str) and not v.strip())

def money(v):
    return None if v is None else f'{float(v):,.2f}'

def d(v):
    if v is None: return None
    if isinstance(v, str): v = datetime.date.fromisoformat(v[:10])
    return v.strftime('%d-%m-%Y')

def bill_norm(s):
    """Bill number without punctuation, case or leading zeros ("OCS/JUL-23/04419" = "ocsjul234419")."""
    s = re.sub(r'(?i)\b(jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b', lambda m: m.group(1)[:3], str(s or ''))
    return re.sub(r'\d+', lambda m: str(int(m.group())), norm(s))

def bill_tokens(s):
    """A bill cell can list several bills ("A1, A2 & A3"); slashes are part of a bill number."""
    parts = re.split(r'[,;&\n]|\band\b', str(s or ''))
    return {bill_norm(p) for p in parts + [str(s or '')] if bill_norm(p)}

SUPPLIER_NOISE = r'\b(pvt|private|ltd|limited|llp|inc|co|company|the|m/s|ms|enterprises?|india)\b'

def supplier_key(s):
    s = re.sub(SUPPLIER_NOISE, ' ', str(s or '').lower().replace('.', ' '))
    return norm(s)

def same_supplier(a, b):
    ka, kb = supplier_key(a), supplier_key(b)
    if not ka or not kb: return True
    if ka in kb or kb in ka: return True
    return difflib.SequenceMatcher(None, ka, kb).ratio() >= 0.75

def rate_of(method):
    m = re.match(r'WDV_(\d+)_(\d+)$', method or '')
    return float(f'{m.group(1)}.{m.group(2)}') if m else None

# ----------------------------------------------------------------------------------------------
# Reading

SQL = r"""
WITH RECURSIVE up AS (
  SELECT id, id AS root, code, parent_id FROM locations
  UNION ALL SELECT up.id, l.id, l.code, l.parent_id FROM up JOIN locations l ON l.id = up.parent_id
), root AS (SELECT DISTINCT ON (id) id, code FROM up WHERE parent_id IS NULL)
SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.asset_code), '[]'::jsonb) FROM (
  SELECT a.id, a.asset_code, a.description, a.category, a.asset_type, a.manufacturer, a.model, a.serial_number, a.remarks,
         a.status, a.finance_status, a.purchase_cost, a.purchase_date, a.capitalisation_date,
         a.invoice_number, a.supplier, a.useful_life_years, a.depreciation_method, a.quantity,
         a.removed_at IS NOT NULL AS removed, a.removed_reason, a.legacy_metadata,
         t.code AS team, l.code AS location_code, coalesce(l.name, l.site) AS location_name,
         r.code AS location_root, dm.calculation_type AS method_type, dm.rate_percent AS method_rate,
         EXISTS (SELECT 1 FROM invoice_assets ia WHERE ia.asset_id = a.id) AS invoice_attached
    FROM assets a
    LEFT JOIN teams t ON t.id = a.owning_team_id
    LEFT JOIN locations l ON l.id = a.location_id
    LEFT JOIN root r ON r.id = a.location_id
    LEFT JOIN depreciation_method_rules dm ON dm.method_code = a.depreciation_method
) x;
"""

def read_portal(args):
    sql = 'BEGIN TRANSACTION READ ONLY;\n' + SQL + '\nROLLBACK;\n'
    out = subprocess.run(['docker', 'exec', '-i', args.container, 'psql', '-U', args.user, '-d', args.db,
                          '-At', '-v', 'ON_ERROR_STOP=1'], input=sql, capture_output=True, text=True,
                         encoding='utf-8')
    if out.returncode: raise SystemExit('database read failed:\n' + out.stderr)
    line = next(l for l in out.stdout.splitlines() if l.startswith('['))
    assets = json.loads(line)
    for a in assets:
        a['cost'] = float(a['purchase_cost']) if a['purchase_cost'] is not None else None
        meta = a['legacy_metadata'] or {}
        ref = None
        for key in ('financeRegister', 'fixedAssetRegister'):
            if isinstance(meta.get(key), dict) and meta[key].get('row'): ref = int(meta[key]['row'])
        if ref is None and isinstance(meta.get('costCorrection'), dict) and meta['costCorrection'].get('registerRow'):
            ref = int(meta['costCorrection']['registerRow'])
        a['ref'] = ref
        a['correction'] = meta.get('costCorrection') if isinstance(meta.get('costCorrection'), dict) else None
    return assets

def read_sheet_blank_value_rows(path):
    """Sheet rows with an item name but no purchase value (the loader skips them)."""
    ws = openpyxl.load_workbook(path, data_only=True, read_only=True)['CONSOLIDATED']
    rows = [list(r) for r in ws.iter_rows(values_only=True)]
    hi = next(i for i, r in enumerate(rows) if 'Particulars' in r)
    head = [re.sub(r'[^a-z0-9]', '', str(h or '').lower()) for h in rows[hi]]
    cn, cc = head.index('particulars'), head.index('purchasevalue')
    cg = head.index('grouping')
    out = []
    for n, r in enumerate(rows[hi + 1:], start=hi + 2):
        r = r + [None] * 40
        name, cost = far.text(r[cn]), far.num(r[cc])
        if name and not (cost and cost > 0) and not re.match(r'(?i)^(sub)?total|grand total', name):
            out.append({'row': n, 'name': name, 'group': far.text(r[cg]), 'value': r[cc]})
    return out

# ----------------------------------------------------------------------------------------------
# Matching

def match(rows, assets):
    by_row = {r['row']: r for r in rows}
    linked = defaultdict(list)       # sheet row -> [(asset, how)]
    how_of = {}
    for a in assets:
        if a['ref'] in by_row:
            linked[a['ref']].append(a); how_of[a['id']] = 'register row'
    tok = {r['row']: set(far.tokens(r)) for r in rows}
    owner = defaultdict(set)
    for n, ts in tok.items():
        for t in ts: owner[t].add(n)
    for a in assets:
        if a['id'] in how_of or a['removed']: continue
        s = norm(a['serial_number'])
        if len(s) >= 6 and len(owner.get(s, ())) == 1:
            n = next(iter(owner[s])); linked[n].append(a); how_of[a['id']] = 'serial number'
    bills = {r['row']: bill_tokens(r['bill']) for r in rows}
    for a in assets:
        if a['id'] in how_of or a['removed'] or a['cost'] is None: continue
        inv = bill_norm(a['invoice_number'])
        if len(inv) < 4: continue
        hits = []
        for r in rows:
            if inv not in bills[r['row']]: continue
            qty = r['qty'] if r['qty'] and r['qty'] >= 1 else 1
            if abs(a['cost'] - r['cost']) <= TOL or abs(a['cost'] - r['cost'] / qty) <= TOL:
                hits.append(r['row'])
        if len(hits) == 1:
            linked[hits[0]].append(a); how_of[a['id']] = 'invoice and cost'
    return linked, how_of

# ----------------------------------------------------------------------------------------------
# Checks

def compare(rows, linked):
    diffs = []
    def add(r, a, field, portal, sheet, action):
        diffs.append({'code': a['asset_code'] if a else '(row total)', 'name': (a['description'] if a else r['name']),
                      'team': TEAM_NAME.get(a['team'], a['team']) if a else '', 'row': r['row'],
                      'sheet_item': r['name'], 'field': field, 'portal': portal, 'sheet': sheet, 'action': action})
    for r in rows:
        group = [a for a in linked.get(r['row'], []) if not a['removed']]
        if not group: continue
        cat, _typ, team = far.classify(r)
        qty = int(r['qty']) if r['qty'] and r['qty'] >= 1 else 1
        # Cost: compared for the whole sheet row (a row can be several assets).
        costs = [a['cost'] for a in group]
        units = sum(int(a['quantity']) if a['quantity'] and a['quantity'] > 1 else 1 for a in group)
        if all(c is not None for c in costs):
            total = round(sum(costs), 2)
            ok = abs(total - r['cost']) <= TOL or (r['gross26'] and abs(total - r['gross26']) <= TOL)
            # Fewer assets than the sheet quantity: compare with the value of the units present
            # (the missing units are reported under Quantity).
            if not ok and qty > 1 and units < qty:
                ok = abs(total - r['cost'] / qty * units) <= max(TOL, units)
            if not ok:
                corr = next((a['correction'] for a in group if a['correction']), None)
                note = ''
                if corr:
                    note = f" Portal cost was changed from {money(corr.get('from'))} to {money(corr.get('to'))} on {d(corr.get('at'))} ({corr.get('reason')})."
                sheet_v = money(r['cost']) + (f" (gross block {money(r['gross26'])})" if r['gross26'] and abs(r['gross26'] - r['cost']) > TOL else '')
                a0 = group[0] if len(group) == 1 else None
                add(r, a0, 'Purchase cost' + ('' if a0 else f' (total of {len(group)} assets)'), money(total), sheet_v,
                    'Finance to confirm the correct value (incl. GST?) against the bill; correct the portal or the sheet.' + note)
        # Quantity: number of portal assets vs the sheet quantity.
        if qty > 1 and units != qty:
            add(r, None, 'Quantity', f'{units} in portal ({len(group)} records)', str(qty),
                'Count the items physically; add the missing records or correct the sheet quantity.')
        rate = r['rate']
        for a in group:
            sheet_date = r['dop'] or r['docap']
            if a['purchase_date'] and sheet_date and a['purchase_date'][:10] != sheet_date.isoformat():
                add(r, a, 'Purchase date', d(a['purchase_date']), d(sheet_date), 'Check the bill date; correct the wrong one.')
            if a['capitalisation_date'] and r['docap'] and a['capitalisation_date'][:10] != r['docap'].isoformat():
                add(r, a, 'Capitalisation date', d(a['capitalisation_date']), d(r['docap']), 'Finance to confirm the date the asset was put to use.')
            if not blank(a['invoice_number']) and r['bill']:
                inv = bill_norm(a['invoice_number'])
                bt = bill_tokens(r['bill'])
                if inv not in bt and not any(inv in t or t in inv for t in bt if len(t) >= 6):
                    add(r, a, 'Invoice number', a['invoice_number'], r['bill'], 'Check the bill; correct the invoice number in the portal or the sheet.')
            if not blank(a['supplier']) and r['party'] and not same_supplier(a['supplier'], r['party']):
                add(r, a, 'Supplier', a['supplier'], r['party'], 'Check the bill; use the supplier name printed on it.')
            sn = norm(a['serial_number'])
            # The sheet's serial column sometimes holds the model number: ignore those parts.
            known = norm(' '.join(filter(None, [a['model'], a['description'], r['model'], r['name']])))
            toks = {t for t in far.tokens({'model': None, 'serial': r['serial']}) if t not in known}
            if re.match(r'(?i)\s*(lenovo|hp|dell|asus|acer|apple|samsung|lg|epson|canon)\b', r['serial'] or ''):
                toks = set()  # brand + model in the serial column, not a serial number
            if len(sn) >= 4 and r['serial'] and toks and sn not in toks and not any(sn in t for t in toks):
                add(r, a, 'Serial number', a['serial_number'], r['serial'], 'Read the serial on the device; correct the wrong one.')
            if a['useful_life_years'] and r['life'] and float(r['life']).is_integer() and int(a['useful_life_years']) != int(r['life']):
                add(r, a, 'Useful life (years)', str(a['useful_life_years']), str(int(r['life'])), 'Finance to confirm the useful life to use.')
            mtype, mrate = a['method_type'], float(a['method_rate']) if a['method_rate'] is not None else None
            if rate:
                if a['depreciation_method'] is None:
                    pass  # reported under Missing information
                elif mtype == 'NONE':
                    add(r, a, 'Depreciation rate', 'No depreciation', f'WDV {rate * 100:g}%', 'Finance to confirm; the books depreciate this asset, the portal does not.')
                elif mtype != 'WDV':
                    add(r, a, 'Depreciation rate', f'{mtype} {mrate or 0:g}%', f'WDV {rate * 100:g}%', 'Finance to confirm the method; the portal should match the books.')
                elif mrate is not None and abs(mrate - rate * 100) > 0.01:
                    add(r, a, 'Depreciation rate', f'WDV {mrate:g}%', f'WDV {rate * 100:g}%', 'Finance to confirm the rate; the portal should match the books.')
            want = far.location(r).split('-')[:2]
            if a['location_root'] and r['location'] and a['location_root'].split('-')[:2] != want:
                add(r, a, 'Location (site)', f"{a['location_name']} ({a['location_root']})", r['location'],
                    'Confirm where the asset is; correct the portal or the sheet.')
            if a['status'] in ('Disposed', 'Sold', 'Retired', 'Scrapped'):
                add(r, a, 'Status', a['status'], 'Still on the register',
                    'Finance to record the disposal in the books, or correct the portal status.')
    return diffs

def plan_fills(rows, linked):
    """Blank portal fields the Finance sheet can fill. Never overwrites a value already entered.
    Cost and serial are filled only when they can be tied to one asset unambiguously."""
    fills = []
    for r in rows:
        group = [a for a in linked.get(r['row'], []) if not a['removed']]
        if not group: continue
        qty = int(r['qty']) if r['qty'] and r['qty'] >= 1 else 1
        unit_cost = None
        if len(group) == 1 and qty == 1: unit_cost = r['cost']
        elif len(group) == qty: unit_cost = round(r['cost'] / qty, 2)
        life = int(r['life']) if r['life'] and r['life'] > 0 and float(r['life']).is_integer() else None
        serial = r['serial'] if len(group) == 1 and qty == 1 else None
        for a in group:
            f = {}
            if a['cost'] is None and unit_cost: f['purchase_cost'] = unit_cost
            if a['purchase_date'] is None and (r['dop'] or r['docap']): f['purchase_date'] = r['dop'] or r['docap']
            if a['capitalisation_date'] is None and r['docap']: f['capitalisation_date'] = r['docap']
            if blank(a['invoice_number']) and r['bill']: f['invoice_number'] = r['bill'][:200]
            if blank(a['supplier']) and r['party']: f['supplier'] = r['party'][:200]
            if blank(a['serial_number']) and serial: f['serial_number'] = serial[:200]
            if a['useful_life_years'] is None and life: f['useful_life_years'] = life
            if f:
                fills.append({'asset': a, 'row': r['row'], 'fields': f})
    return fills

FILL_COLS = [('purchase_cost', 'numeric'), ('purchase_date', 'date'), ('capitalisation_date', 'date'),
             ('invoice_number', 'text'), ('supplier', 'text'), ('serial_number', 'text'), ('useful_life_years', 'int')]

def write_fill_sql(fills, path, sheet_name):
    def lit(v, typ):
        if v is None: return f'NULL::{typ}'
        if isinstance(v, datetime.date): return f"DATE '{v.isoformat()}'"
        if isinstance(v, (int, float)): return f'{v}::{typ}'
        return "'" + str(v).replace("'", "''") + "'"
    src = f'Finance fixed asset register ({sheet_name}): blank fields filled'
    L = [f'-- Fill BLANK asset fields from the Finance fixed asset register. Generated by finance_validation.py.',
         f'-- {len(fills)} assets. Never overwrites a value; safe to run again (a second run changes nothing).',
         '-- Run on the LOCAL database first and check the report. Sends no notifications.',
         '\\set ON_ERROR_STOP on', 'BEGIN;',
         "CREATE TEMP TABLE importer ON COMMIT DROP AS SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code='SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;",
         'CREATE TEMP TABLE fill (id uuid PRIMARY KEY, sheet_row int, ' + ', '.join(f'{c} {t}' for c, t in FILL_COLS) + ') ON COMMIT DROP;',
         'INSERT INTO fill VALUES']
    L.append(',\n'.join('  (' + ', '.join([f"'{x['asset']['id']}'", str(x['row'])] +
                                         [lit(x['fields'].get(c), t) for c, t in FILL_COLS]) + ')' for x in fills) + ';')
    blank_of = {c: (f"nullif(btrim(a.{c}), '') IS NULL" if t == 'text' else f'a.{c} IS NULL') for c, t in FILL_COLS}
    L += ['CREATE TEMP TABLE filled ON COMMIT DROP AS',
          'SELECT f.id, f.sheet_row, jsonb_strip_nulls(jsonb_build_object(' +
          ', '.join(f"'{c}', CASE WHEN {blank_of[c]} THEN to_jsonb(f.{c}) END" for c, _t in FILL_COLS) + ')) AS changes',
          '  FROM fill f JOIN assets a ON a.id = f.id AND a.removed_at IS NULL;',
          "DELETE FROM filled WHERE changes = '{}'::jsonb;",
          'UPDATE assets a SET ' + ', '.join(
              f"{c} = CASE WHEN {blank_of[c]} THEN coalesce(f.{c}, a.{c}) ELSE a.{c} END" for c, _t in FILL_COLS) +
          ', version = a.version + 1, updated_at = now()',
          '  FROM fill f JOIN filled x ON x.id = f.id WHERE a.id = f.id;',
          'INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)',
          f"SELECT (SELECT id FROM importer), 'USER', 'asset', x.id, 'ASSET_UPDATED', jsonb_build_object('source', '{src.replace(chr(39), chr(39) * 2)}', 'row', x.sheet_row, 'filled', x.changes), gen_random_uuid() FROM filled x;",
          "DO $$ BEGIN RAISE NOTICE 'Assets filled: %', (SELECT count(*) FROM filled); END $$;",
          'SELECT k AS field, count(*) FROM filled, jsonb_object_keys(changes) k GROUP BY 1 ORDER BY 2 DESC;',
          'COMMIT;']
    with open(path, 'w', encoding='utf-8', newline='\n') as fh:
        fh.write('\n'.join(L) + '\n')

MISSING = [
    ('invoice_attached', 'No invoice attached', lambda a: not a['invoice_attached']),
    ('cost', 'No purchase cost', lambda a: a['cost'] is None),
    ('serial', 'No serial number', lambda a: blank(a['serial_number'])),
    ('date', 'No purchase date', lambda a: a['purchase_date'] is None),
    ('supplier', 'No supplier', lambda a: blank(a['supplier'])),
    ('invoice_no', 'No invoice number', lambda a: blank(a['invoice_number'])),
]

# ----------------------------------------------------------------------------------------------
# Writing

HEAD = PatternFill('solid', fgColor='1F4E78')
WHITE = Font(bold=True, color='FFFFFF')

def table(wb, title, intro, cols, rows):
    ws = wb.create_sheet(title[:31])
    ws['A1'] = title; ws['A1'].font = Font(bold=True, size=14)
    ws['A2'] = intro; ws['A2'].alignment = Alignment(wrap_text=True, vertical='top')
    ws.merge_cells(start_row=2, start_column=1, end_row=2, end_column=max(len(cols), 4))
    ws.row_dimensions[2].height = 45
    ws['A3'] = f'{len(rows)} rows'
    for i, (name, _key, width) in enumerate(cols, 1):
        c = ws.cell(row=5, column=i, value=name); c.fill = HEAD; c.font = WHITE
        c.alignment = Alignment(wrap_text=True, vertical='center')
        ws.column_dimensions[get_column_letter(i)].width = width
    for n, r in enumerate(rows, 6):
        for i, (_name, key, _w) in enumerate(cols, 1):
            c = ws.cell(row=n, column=i, value=r.get(key))
            c.alignment = Alignment(wrap_text=True, vertical='top')
    ws.freeze_panes = 'A6'
    if rows: ws.auto_filter.ref = f'A5:{get_column_letter(len(cols))}{len(rows) + 5}'
    return ws

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('sheet')
    ap.add_argument('--out')
    ap.add_argument('--db', default='iac_asset_management')
    ap.add_argument('--container', default='iac-asset-platform-db-1')
    ap.add_argument('--user', default='iac_local')
    ap.add_argument('--fill-sql', help='also write SQL that fills blank portal fields from the sheet (not run)')
    args = ap.parse_args()
    today = datetime.date.today()
    out = args.out or os.path.join(os.path.expanduser('~'), 'Documents', 'IAC Finance validation',
                                   f'Finance sheet vs portal - {today.isoformat()}.xlsx')
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)

    rows = far.load(args.sheet)
    no_value = read_sheet_blank_value_rows(args.sheet)
    assets = read_portal(args)
    live = [a for a in assets if not a['removed']]
    linked, how_of = match(rows, assets)
    diffs = compare(rows, linked)
    fills = plan_fills(rows, linked)

    matched_ids = {a['id'] for g in linked.values() for a in g}
    portal_only = [a for a in live if a['id'] not in matched_ids]
    sheet_only, sheet_removed = [], []
    for r in rows:
        g = linked.get(r['row'], [])
        _cat, _typ, team = far.classify(r)
        rec = {'row': r['row'], 'name': r['name'], 'group': r['group'], 'sub': r['sub'], 'team': TEAM_NAME[team],
               'location': r['location'], 'cost': money(r['cost']), 'qty': int(r['qty']) if r['qty'] else None,
               'date': d(r['dop'] or r['docap']), 'bill': r['bill'], 'party': r['party'], 'serial': r['serial']}
        if not g:
            rec['action'] = 'Find the asset and add it to the portal, or tell Finance if it no longer exists.'
            sheet_only.append(rec)
        elif all(a['removed'] for a in g):
            rec['codes'] = ', '.join(a['asset_code'] for a in g)
            rec['reason'] = '; '.join(sorted({a['removed_reason'] or '' for a in g} - {''}))
            rec['action'] = 'Removed from the portal but still on the books: Finance to write it off, or restore it in the portal.'
            sheet_removed.append(rec)

    def arow(a, extra=None):
        r = {'code': a['asset_code'], 'name': a['description'], 'team': TEAM_NAME.get(a['team'], a['team']),
             'category': a['category'], 'type': a['asset_type'], 'status': a['status'],
             'finance': a['finance_status'], 'cost': money(a['cost']), 'date': d(a['purchase_date']),
             'invoice': a['invoice_number'], 'supplier': a['supplier'], 'serial': a['serial_number'],
             'location': a['location_name']}
        r.update(extra or {})
        return r
    po_rows = [arow(a, {'action': 'Finance to check whether this asset is in the books; add it to the sheet or tell IT why not.'})
               for a in portal_only]

    by_row = {r['row']: r for r in rows}
    row_of = {a['id']: n for n, g in linked.items() for a in g}
    SHEET_KEY = {'cost': 'cost', 'serial': 'serial', 'date': 'dop', 'supplier': 'party', 'invoice_no': 'bill'}
    miss_rows, miss_count, both_blank = [], Counter(), Counter()
    for a in live:
        gaps = [(k, label) for k, label, test in MISSING if test(a)]
        for _k, g in gaps: miss_count[g] += 1
        if gaps:
            r = by_row.get(row_of.get(a['id']))
            also = [label for k, label in gaps if k in SHEET_KEY and r is not None and not r[SHEET_KEY[k]]]
            for g in also: both_blank[g] += 1
            miss_rows.append(arow(a, {'gaps': ', '.join(g for _k, g in gaps), 'n': len(gaps),
                                      'row': r['row'] if r else 'not in sheet',
                                      'also': ', '.join(also),
                                      'action': 'Upload the bill in the portal and fill in the blank fields from it.'
                                                + (' Finance to add the same details to the sheet.' if also else '')}))
    miss_rows.sort(key=lambda r: (-r['n'], r['code']))

    # ---- Workbook
    wb = openpyxl.Workbook(); ws = wb.active; ws.title = 'Summary'
    ws['A1'] = 'Asset data check: portal vs Finance fixed asset register'; ws['A1'].font = Font(bold=True, size=16)
    st = os.stat(args.sheet)
    info = [
        ('Prepared on', today.strftime('%d-%m-%Y')),
        ('Finance sheet', f"{os.path.basename(args.sheet)} (sheet CONSOLIDATED, file saved {datetime.datetime.fromtimestamp(st.st_mtime):%d-%m-%Y %H:%M})"),
        ('Portal data', f'Asset database "{args.db}" as of {datetime.datetime.now():%d-%m-%Y %H:%M}'),
    ]
    for i, (k, v) in enumerate(info, 3):
        ws.cell(row=i, column=1, value=k).font = Font(bold=True); ws.cell(row=i, column=2, value=v)
    by_how = Counter(how_of[a['id']] for a in assets if a['id'] in how_of and not a['removed'])
    field_counts = Counter(x['field'].split(' (')[0] for x in diffs)
    counts = [
        ('THE TWO LISTS', None),
        ('Rows in the Finance sheet (with a purchase value)', len(rows)),
        ('Value of those rows (Rs)', money(sum(r['cost'] for r in rows))),
        ('Assets in the portal (not removed)', len(live)),
        ('Value of those assets (Rs, where a cost is entered)', money(sum(a['cost'] or 0 for a in live))),
        ('Sheet rows matched to at least one portal asset', sum(1 for r in rows if any(not a['removed'] for a in linked.get(r['row'], [])))),
        ('Portal assets matched to a sheet row', sum(by_how.values())),
        ('   matched by register row number', by_how.get('register row', 0)),
        ('   matched by serial number', by_how.get('serial number', 0)),
        ('   matched by invoice number and cost', by_how.get('invoice and cost', 0)),
        ('PROBLEMS', None),
        ('Values that do not agree (see "Differences")', len(diffs)),
        *[(f'   {k}', v) for k, v in field_counts.most_common()],
        ('In the portal, not in the Finance sheet', len(portal_only)),
        ('In the Finance sheet, not in the portal', len(sheet_only)),
        *[(f'   owned by {k}', v) for k, v in Counter(r['team'] for r in sheet_only).most_common()],
        ('In the Finance sheet, removed from the portal', len(sheet_removed)),
        ('Finance sheet rows with an item but no purchase value', len(no_value)),
        ('Portal assets missing key information', len(miss_rows)),
        *[(f'   {label}' + (f'  (Finance sheet also blank for {both_blank[label]})' if both_blank[label] else ''), miss_count[label])
          for _k, label, _t in MISSING],
        ('Blank portal fields the Finance sheet can fill (see "Can be filled from sheet")', len(fills) and sum(len(x['fields']) for x in fills)),
    ]
    r0 = len(info) + 4
    for i, (k, v) in enumerate(counts):
        c = ws.cell(row=r0 + i, column=1, value=k)
        if v is None: c.font = Font(bold=True, color='1F4E78')
        else: ws.cell(row=r0 + i, column=2, value=v)
    r1 = r0 + len(counts) + 1
    notes = [
        'HOW ASSETS WERE MATCHED',
        'One Finance sheet row can cover several portal assets (for example one bill for 22 CCTV cameras), so costs and quantities are compared for the whole row.',
        '1. Register row: assets imported from the Finance sheet remember their sheet row number.',
        '2. Serial number: otherwise, the asset\'s serial number appears in exactly one sheet row.',
        '3. Invoice number and cost: otherwise, the invoice number is in exactly one sheet row\'s bill number and the cost agrees within Rs 1.',
        'Costs agree when they are within Rs 1 of the sheet\'s purchase value or its gross block at 31-3-2026. Supplier names are compared ignoring "Pvt Ltd", punctuation and small spelling differences.',
        'Depreciation is compared using the rate behind each portal method (plain "WDV" in the portal is 15%). Location is compared by site only (Head Office, Project Site, etc.).',
        'Team and category are not compared: the Finance sheet groups assets differently from the portal.',
        'Each sheet in this workbook lists the sheet row number and the portal Asset ID, so every number can be traced.',
    ]
    for i, t in enumerate(notes):
        c = ws.cell(row=r1 + i, column=1, value=t)
        if i == 0: c.font = Font(bold=True, color='1F4E78')
    ws.column_dimensions['A'].width = 62; ws.column_dimensions['B'].width = 70

    table(wb, 'Differences', 'Values that are different in the portal and in the Finance sheet. Each row is one value to check against the bill.',
          [('Asset ID', 'code', 18), ('Asset name (portal)', 'name', 36), ('Team', 'team', 10), ('Sheet row', 'row', 9),
           ('Item (Finance sheet)', 'sheet_item', 30), ('What differs', 'field', 22), ('Portal value', 'portal', 26),
           ('Finance sheet value', 'sheet', 30), ('Suggested action', 'action', 50)],
          sorted(diffs, key=lambda x: (x['field'], x['row'], x['code'])))
    acols = [('Asset ID', 'code', 18), ('Asset name', 'name', 36), ('Team', 'team', 10), ('Category', 'category', 18),
             ('Subcategory', 'type', 18), ('Status', 'status', 11), ('Finance review', 'finance', 12),
             ('Cost (Rs)', 'cost', 13), ('Purchase date', 'date', 12), ('Invoice no.', 'invoice', 18),
             ('Supplier', 'supplier', 24), ('Serial no.', 'serial', 20), ('Location', 'location', 18)]
    table(wb, 'In portal not in sheet', 'Assets in the portal that could not be matched to any row of the Finance sheet.',
          acols + [('Suggested action', 'action', 50)], po_rows)
    scols = [('Sheet row', 'row', 9), ('Item', 'name', 36), ('Group', 'group', 20), ('Sub group', 'sub', 16),
             ('Team (worked out)', 'team', 11), ('Location', 'location', 14), ('Purchase value (Rs)', 'cost', 14),
             ('Qty', 'qty', 6), ('Purchase date', 'date', 12), ('Bill no.', 'bill', 20), ('Party', 'party', 24),
             ('Serial no.', 'serial', 20)]
    table(wb, 'In sheet not in portal', 'Rows of the Finance sheet with no asset in the portal.',
          scols + [('Suggested action', 'action', 50)], sheet_only)
    table(wb, 'In sheet removed in portal', 'Rows of the Finance sheet whose portal assets were all removed.',
          scols + [('Portal Asset IDs', 'codes', 22), ('Removal reason', 'reason', 30), ('Suggested action', 'action', 50)], sheet_removed)
    table(wb, 'Missing information', 'Portal assets (not removed) with key information missing. Most missing details are on the bill: uploading it fills most gaps.',
          [('Asset ID', 'code', 18), ('Asset name', 'name', 36), ('Team', 'team', 10), ('What is missing', 'gaps', 40),
           ('Count', 'n', 7), ('Sheet row', 'row', 11), ('Also blank in Finance sheet', 'also', 34)]
          + acols[3:] + [('Suggested action', 'action', 40)], miss_rows)
    table(wb, 'Sheet rows without value', 'Rows of the Finance sheet that name an item but have no purchase value. They were not compared.',
          [('Sheet row', 'row', 9), ('Item', 'name', 40), ('Group', 'group', 22), ('Purchase value cell', 'value', 18)],
          [dict(x, value=None if x['value'] is None else str(x['value']),
                ) for x in no_value])
    fill_rows = []
    for x in fills:
        a = x['asset']
        for k, v in x['fields'].items():
            fill_rows.append({'code': a['asset_code'], 'name': a['description'], 'team': TEAM_NAME.get(a['team'], a['team']),
                              'row': x['row'], 'field': k.replace('_', ' ').capitalize(),
                              'value': d(v) if isinstance(v, datetime.date) else (money(v) if k == 'purchase_cost' else v)})
    table(wb, 'Can be filled from sheet', 'Blank portal fields that the Finance sheet has a value for. Filling them never overwrites a value already in the portal. Costs and serials are filled only when the sheet row ties to one asset (or one row per unit).',
          [('Asset ID', 'code', 18), ('Asset name', 'name', 36), ('Team', 'team', 10), ('Sheet row', 'row', 9),
           ('Field', 'field', 22), ('Value from Finance sheet', 'value', 36)], fill_rows)
    wb.save(out)
    if args.fill_sql:
        write_fill_sql(fills, args.fill_sql, os.path.basename(args.sheet))
        print(f'fill SQL for {len(fills)} assets ({len(fill_rows)} fields) ->', args.fill_sql)

    print(f'sheet rows {len(rows)} (+{len(no_value)} without value); portal assets {len(live)} live, {len(assets) - len(live)} removed')
    print('matched', dict(by_how))
    print(f'differences {len(diffs)}', dict(field_counts))
    print(f'portal only {len(portal_only)}; sheet only {len(sheet_only)} {dict(Counter(r["team"] for r in sheet_only))}; sheet removed {len(sheet_removed)}')
    print(f'missing info {len(miss_rows)}', dict(miss_count))
    print('wrote', out)

if __name__ == '__main__':
    main()

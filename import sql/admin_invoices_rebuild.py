"""Build admin-invoices-rebuild.sql: rebuild the Admin team's chairs, tables / desks / storage, air
conditioners, ventilation fans, blinds, signage and picture frames from the current invoices kept
in Notion (approved by the user on 11-Dec-2026).

1. Takes OFF the register (the portal's "Remove from register": removed_at, reason, movement and
   audit; restorable) every existing Admin record of those item types (list REMOVE below).
2. Adds one record per invoice line with its quantity ("Chair, James MB", quantity 61), with
   category, vendor, invoice number, date, location and the invoice image(s) attached.
   (The first run added one record per unit; step 0 deletes those if nobody used them.)

Unit cost: each group's grand total (all its invoices, GST included: IAC is not GST-registered)
is spread over the units by their invoice rate, so freight, accessories, installation, GST and
rounding are shared by value. The last unit takes the paise left over, so every group adds up to
its invoices exactly.

Usage:
  python -I "import sql/admin_invoices_rebuild.py"      (writes admin-invoices-rebuild.sql)
  The SQL needs the invoice images (kept out of git) in a folder visible to psql, e.g.:
  docker cp <images folder> iac-asset-platform-db-1:/tmp/admin-invoices
  docker exec -i iac-asset-platform-db-1 psql -U iac_local -d iac_asset_management \
      -v imgdir=/tmp/admin-invoices [-v apply=1] < "import sql/admin-invoices-rebuild.sql"
  Without -v apply=1 it is a DRY RUN: it shows what would happen and rolls back.
  Re-runnable: records already removed are skipped, items already added (same group/line/unit)
  are not added twice.
"""
import pathlib
from decimal import Decimal, ROUND_HALF_UP

HERE = pathlib.Path(__file__).resolve().parent
TAG = 'admin-invoices-2026-12-lines'
OLD_UNIT_TAG = 'admin-invoices-2026-12'  # first run: one record per unit (replaced by one record per line)
SOURCE = 'Notion invoices (Admin rebuild 2026-12)'

# Existing Admin records of the replaced item types (user approved 11-Dec-2026).
REMOVE = {
    'Chairs (incl. chair and table sets, stools)':
        '000020 000023 000024 000034 000039 000043 000093 000097 000103 000127 000141 000214 000215 000216 000218 000279',
    'Tables / desks / storage': '000018 000191 000288 000290 000291',
    'Air conditioners': '000011 000031 000032 000044 000046 000054 000064 000065 000066 000067 000094 000098 '
                        '000110 000147 000174 000182 000226 000227 000228 000229 000230 000231',
    'Ventilation / exhaust fans': '000050 000099 000154',
    'Blinds': '000111',
    'Signage / name plates': '000117 000140 000260 000261 000262 000263 000264',
    'Picture frames': '000107',
    'Swing bins (Notion has only a quotation)': '000125',
    # Added 15-Dec-2026 from the new Notion rows (lights, dustbins).
    'Lights': '000004 000100 000118 000119 000120',
    'Dustbins': '000146',
}

FURN = ('Furniture', 'WDV_25_89', 10)
AC = ('Electrical Equipment', 'WDV_45_07', 5)
FAN = ('Electrical Equipment', 'WDV_25_89', 10)
LIGHT = ('Electrical Equipment', 'WDV_25_89', 10)
BIN = ('Housekeeping & Cleaning', 'NO_DEPRECIATION', 10)
SFPL = 'Sagar Finstocks Pvt Ltd'

# group: key, location code, supplier, total (all its invoices), files, invoices (number -> date),
# lines: (description, asset_type, (category, method, life), manufacturer, model, qty, rate, invoice number)
GROUPS = [
    dict(key='CS-1343', loc='IAC-HO-2F', supplier='Comfort Seating', total='67142.00',
         files=['cs-1343-01-23-24.jpg'], inv={'CS/1343/01/23-24': '2024-01-17'},
         lines=[('Chair, James HB (high back)', 'Chair', FURN, 'Prisca', 'James HB', 1, '5600', 'CS/1343/01/23-24'),
                ('Chair, James MB (medium back)', 'Chair', FURN, 'Prisca', 'James MB', 11, '4600', 'CS/1343/01/23-24')]),
    dict(key='CS-696', loc='IAC-HO-3F', supplier='Comfort Seating', total='289336.00',
         files=['cs-696-09-24-25.jpg'], inv={'CS/696/09/24-25': '2024-09-07'},
         lines=[('Chair, James MB (medium back)', 'Chair', FURN, 'Prisca', 'James MB', 61, '4000', 'CS/696/09/24-25')]),
    dict(key='CS-825', loc='IAC-HO-3F', supplier='Comfort Seating', total='3198.00',
         files=['cs-825-10-24-25.jpg'], inv={'CS/825/10/24-25': '2024-10-02'},
         lines=[('Chair, Casper (white)', 'Chair', FURN, 'Prisca', 'Casper', 2, '1355', 'CS/825/10/24-25')]),
    dict(key='CS-598', loc='IAC-HO-GF', supplier='Comfort Seating', total='188800.00',
         files=['cs-598-08-25-26.jpg'], inv={'CS/598/08/25-26': '2025-08-14'},
         lines=[('Chair, James MB (medium back)', 'Chair', FURN, 'Prisca', 'James MB', 40, '4000', 'CS/598/08/25-26')]),
    dict(key='CS-949', loc='IAC-SITE-SIRAKOL', supplier='Comfort Seating', total='903880.00',
         files=['cs-949-11-26-27.jpg'], inv={'CS/949/11/26-27': '2026-11-06'},
         lines=[('Chair, James MB (medium back)', 'Chair', FURN, 'Prisca', 'James MB', 188, '4000', 'CS/949/11/26-27')]),
    dict(key='FCK-1814', loc='IAC-HO-2F', supplier='Featherlite Collections', total='138923.00',
         files=['fck-2324-1814.jpg'], inv={'FCK/2324/1814': '2024-01-05'},
         lines=[('Storage unit STO-7575-E (white)', 'Cabinet', FURN, 'Featherlite', 'STO-7575-E', 1, '5404.93', 'FCK/2324/1814'),
                ('Workstation E2L12060-E (white)', 'Desk', FURN, 'Featherlite', 'E2L12060-E', 3, '14508.86', 'FCK/2324/1814'),
                ('Mobile pedestal 400x450x600 (white)', 'Cabinet', FURN, 'Featherlite', 'Mobile Pedestal HT-E', 7, '5851.96', 'FCK/2324/1814'),
                ('Conference table, 8 seater E8C18090 (white, with Vertebra)', 'Table', FURN, 'Featherlite', 'E8C18090', 1, '16947.23', 'FCK/2324/1814'),
                ('Workstation E1L12060-E (white)', 'Desk', FURN, 'Featherlite', 'E1L12060-E', 1, '8388.52', 'FCK/2324/1814')]),
    dict(key='FCK-1870', loc='IAC-HO-2F', supplier='Featherlite Collections', total='18798.00',
         files=['fck-2324-1870.jpg'], inv={'FCK/2324/1870': '2024-01-16'},
         lines=[('Executive table E1E15075-E (white)', 'Desk', FURN, 'Featherlite', 'E1E15075-E', 1, '15930.44', 'FCK/2324/1870')]),
    dict(key='FCK-1175', loc='IAC-HO-3F', supplier='Featherlite Collections', total='24658.00',
         files=['fck-2425-1175.jpg'], inv={'FCK/2425/1175': '2024-10-07'},
         lines=[('Bar stool, Leaf, without arms (white)', 'Chair', FURN, 'Featherlite', 'Leaf', 3, '6632.20', 'FCK/2425/1175')]),
    dict(key='FCK-2196', loc='IAC-HO-2F', supplier='Featherlite Collections', total='21058.00',
         files=['fck-2425-2196.jpg'], inv={'FCK/2425/2196': '2025-03-21'},
         lines=[('Mobile pedestal 400x450x600 (white)', 'Cabinet', FURN, 'Featherlite', 'Mobile Pedestal HT-E', 1, '5104.65', 'FCK/2425/2196'),
                ('Storage unit STO-7575-E (white)', 'Cabinet', FURN, 'Featherlite', 'STO-7575-E', 2, '5470.68', 'FCK/2425/2196')]),
    dict(key='FCK-1954', loc='IAC-HO-2F', supplier='Featherlite Collections', total='85652.00',
         files=['fck-2526-1954.png'], inv={'FCK/2526/1954': '2026-02-02'},
         lines=[('Visitor chair, Magna Flip, with writing desk', 'Chair', FURN, 'Featherlite', 'V Magna Flip', 15, '4839.12', 'FCK/2526/1954')]),
    dict(key='DTHS-SIRAKOL-VRF', loc='IAC-SITE-SIRAKOL-SB', supplier='Dyna Temp HVAC Systems Pvt Ltd',
         total=str(Decimal('533054.36') + Decimal('431756.08') + Decimal('31232.00') + Decimal('65165.50') + Decimal('148139.54')),
         files=['dths-22-23-278.png', 'dths-23-24-037.png', 'dths-23-24-099.png', 'dths-23-24-151.png',
                'dths-23-24-152-p1.png', 'dths-23-24-152-p2.png'],
         inv={'DTHS/W/22-23/278': '2023-03-01', 'DTHS/W/23-24/037': '2023-05-10', 'DTHS/W/23-24/099': '2023-07-18',
              'DTHS/W/23-24/151': '2023-09-07', 'DTHS/W/23-24/152': '2023-09-07'},
         lines=[('LG VRF outdoor unit 14 HP, side discharge', 'Air Conditioner', AC, 'LG', '14 HP ODU', 1, '212140.80', 'DTHS/W/22-23/278'),
                ('LG VRF indoor unit 1.02 TR, hi-wall', 'Air Conditioner', AC, 'LG', 'JRNU12GSJA4', 2, '17962.96', 'DTHS/W/22-23/278'),
                ('LG VRF indoor unit 1.28 TR, cassette', 'Air Conditioner', AC, 'LG', 'JRNU15GTPA4', 1, '24222.00', 'DTHS/W/22-23/278'),
                ('LG VRF indoor unit 2.56 TR, cassette', 'Air Conditioner', AC, 'LG', 'JRNU30GTPA4', 2, '25180.00', 'DTHS/W/22-23/278'),
                ('LG VRF indoor unit 3.02 TR, cassette', 'Air Conditioner', AC, 'LG', 'JRNU36GTNA4', 2, '25400.00', 'DTHS/W/22-23/278'),
                ('LG VRF outdoor unit 5 HP', 'Air Conditioner', AC, 'LG', 'JRUV050GSD5', 1, '99889.92', 'DTHS/W/23-24/037'),
                ('LG VRF outdoor unit 6 HP', 'Air Conditioner', AC, 'LG', 'JRUV060GSD5', 2, '118709.76', 'DTHS/W/23-24/037')]),
    dict(key='DTHS-HOGF-VRF', loc='IAC-HO-GF', supplier='Dyna Temp HVAC Systems Pvt Ltd',
         total=str(Decimal('504391.68') + Decimal('522892.80') + Decimal('212695.00') + Decimal('7819.28')
                   + Decimal('99766.64') + Decimal('64900.00') + Decimal('23813.22')),
         files=['dths-25-26-106.jpg', 'dths-25-26-161.jpg', 'dths-25-26-065.png', 'dths-25-26-112.png',
                'dths-25-26-179.png', 'dths-25-26-181.jpg', 'dths-25-26-229.png'],
         inv={'DTHS/W/25-26/106': '2025-06-24', 'DTHS/W/25-26/161': '2025-07-26', 'DTHS/W/25-26/065': '2025-05-21',
              'DTHS/W/25-26/112': '2025-06-25', 'DTHS/W/25-26/179': '2025-08-04', 'DTHS/W/25-26/181': '2025-08-04',
              'DTHS/W/25-26/229': '2025-09-18'},
         lines=[('LG VRF indoor unit 2.02 TR, one-way cassette', 'Air Conditioner', AC, 'LG', 'JRNU24GTTB4', 1, '26080.00', 'DTHS/W/25-26/106'),
                ('LG VRF indoor unit 1.5 TR, one-way cassette', 'Air Conditioner', AC, 'LG', 'JRNU18GTTB4', 1, '24879.00', 'DTHS/W/25-26/106'),
                ('LG VRF indoor unit 0.8 TR, one-way cassette', 'Air Conditioner', AC, 'LG', 'JRNU12GTUB4', 2, '22345.00', 'DTHS/W/25-26/106'),
                ('LG VRF indoor unit 2.56 TR, large cassette', 'Air Conditioner', AC, 'LG', 'JRNU24GTPA4', 4, '29799.00', 'DTHS/W/25-26/106'),
                ('LG VRF indoor unit 2.02 TR, large cassette', 'Air Conditioner', AC, 'LG', 'JRNU30GTPA4', 2, '27592.00', 'DTHS/W/25-26/106'),
                ('LG VRF outdoor unit 10 HP', 'Air Conditioner', AC, 'LG', '10 HP ODU', 2, '204255.00', 'DTHS/W/25-26/161')]),
    dict(key='DTHS-HOGF-FANS', loc='IAC-HO-GF', supplier='Dyna Temp HVAC Systems Pvt Ltd',
         total=str(Decimal('96760.00') + Decimal('36849.28') + Decimal('31860.00')),
         files=['dths-25-26-177.png', 'dths-25-26-230.png', 'dths-25-26-178.png'],
         inv={'DTHS/W/25-26/177': '2025-08-04', 'DTHS/W/25-26/230': '2025-09-18', 'DTHS/W/25-26/178': '2025-08-04'},
         lines=[('Inline ventilation fan 1200 CFM', 'Fan', FAN, None, 'Inline fan 1200 CFM', 1, '40000', 'DTHS/W/25-26/177'),
                ('Inline ventilation fan 1000 CFM', 'Fan', FAN, None, 'Inline fan 1000 CFM', 1, '32000', 'DTHS/W/25-26/177'),
                ('Inline ventilation fan 300 CFM', 'Fan', FAN, None, 'Inline fan 300 CFM', 1, '10000', 'DTHS/W/25-26/177')]),
    dict(key='DTHS-153', loc='IAC-HO-3F', supplier='Dyna Temp HVAC Systems Pvt Ltd', total='71073.76',
         files=['dths-24-25-153.png'], inv={'DTHS/W/24-25/153': '2024-09-11'},
         lines=[('Inline ventilation fan 400 CFM, mixed flow (with ducting and grille)', 'Fan', FAN, None, 'Mixed flow inline fan 400 CFM', 1, '22250', 'DTHS/W/24-25/153')]),
    dict(key='LIFESTYLE-01216', loc='IAC-HO-3F', supplier='Lifestyle Furnishing Pvt Ltd', total='47900.00',
         files=['lifestyle-01216.png'], inv={'01216': '2024-10-03'},
         lines=[('Window blinds, set of 235 sq ft', 'Interiors & Fixtures', FURN, None, 'BL Blinds 28331', 1, '42220', '01216')]),
    dict(key='AC-24-25-022', loc='IAC-HO-3F', supplier="Architect's Choice", total='13275.00',
         files=['architects-choice-ac-24-25-022.png'], inv={'AC/24-25/022': '2024-11-05'},
         lines=[('Name plate, stainless steel (office signage)', 'Signage', FURN, None, 'SS name plate', 9, '1250', 'AC/24-25/022')]),
    dict(key='GARIAHAT-3934', loc='IAC-HO-3F', supplier='Gariahat Art Framing', total='26000.00',
         files=['gariahat-3934.png'], inv={'3934': '2024-10-29'},
         lines=[('Framed pictures, set (hand bill 3934)', 'Interiors & Fixtures', FURN, None, None, 1, '26000', '3934')]),
    dict(key='VOUCHER-109', loc='IAC-HO-3F', supplier='Local purchase (IAC voucher)', total='5600.00',
         files=['iac-voucher-109.png'], inv={'Voucher 109': '2026-10-30'},
         lines=[('Iron table (extra staff setup)', 'Table', FURN, None, None, 1, '5600', 'Voucher 109')]),
    # ---- Added 15-Dec-2026 from the new Notion rows ----
    dict(key='SFPL-2324-00389', loc='IAC-SITE-SIRAKOL', supplier=SFPL, total='107716.00',
         files=['sfpl-2324-00389.jpg'], inv={'19WSA2324/00389': '2023-05-22'},
         lines=[('LED light, 12W surface deco COB (NW, white)', 'Light', LIGHT, None, 'Mainstream 12W surface deco COB', 36, '1589.83', '19WSA2324/00389'),
                ('LED light, 7W surface deco COB (NW, white)', 'Light', LIGHT, None, 'Mainstream 7W surface deco COB', 28, '1216.10', '19WSA2324/00389')]),
    dict(key='SFPL-2324-00735', loc='IAC-HO', supplier=SFPL, total='37520.00',
         files=['sfpl-2324-00735.jpg'], inv={'19WSA2324/00735': '2023-06-09'},
         lines=[('LED light, 12W surface deco COB (NW, white)', 'Light', LIGHT, None, 'Mainstream 12W surface deco COB', 20, '1589.83', '19WSA2324/00735')]),
    dict(key='SFPL-2324-02769', loc='IAC-HO-2F', supplier=SFPL, total='9380.00',
         files=['sfpl-2324-02769.jpg'], inv={'19WSA2324/02769': '2024-01-22'},
         lines=[('LED light, 12W surface deco COB (NW, white), studio', 'Light', LIGHT, None, 'Mainstream 12W surface deco COB', 5, '1589.83', '19WSA2324/02769')]),
    dict(key='SFPL-2425-01341', loc='IAC-HO-3F', supplier=SFPL, total='164730.00',
         files=['sfpl-2425-01341.jpg'], inv={'19WSA2425/01341': '2024-08-30'},
         lines=[('LED light, 7W deco COB (silver, NW)', 'Light', LIGHT, None, 'Mainstream 7W deco COB silver', 114, '1224.58', '19WSA2425/01341')]),
    dict(key='SFPL-2425-01415', loc='IAC-HO-3F', supplier=SFPL, total=str(Decimal('77000.00') + Decimal('6000.00')),
         files=['sfpl-2425-01415.jpg', 'sfpl-2425-01425.jpg'], inv={'19WSA2425/01415': '2024-09-05', '19WSA2425/01425': '2024-09-06'},
         lines=[('LED panel light SP780X LED22S-4000 (with EP50 end caps)', 'Light', LIGHT, None, 'SP780X LED22S-4000 PSU W5L 113 OC', 20, '3262.71', '19WSA2425/01415')]),
    dict(key='SFPL-2425-01595', loc='IAC-HO-3F', supplier=SFPL, total='42955.00',
         files=['sfpl-2425-01595.jpg'], inv={'19WSA2425/01595': '2024-09-27'},
         lines=[('LED light, 7W deco COB (silver, NW)', 'Light', LIGHT, None, 'Mainstream 7W deco COB silver', 29, '1224.58', '19WSA2425/01595'),
                ('LED light, 7W COB Pro (NW)', 'Light', LIGHT, None, 'Mainstream 7W LED COB Pro', 1, '889.84', '19WSA2425/01595')]),
    dict(key='SFPL-2425-02483', loc='IAC-SITE', supplier=SFPL, total='64750.00',
         files=['sfpl-2425-02483.jpg'], inv={'19WSA2425/02483': '2025-01-11'},
         lines=[('LED light, 5W all-weather IP67 (warm white), for signage', 'Light', LIGHT, None, 'Decorative 5W all-weather IP67', 35, '1567.80', '19WSA2425/02483')]),
    dict(key='SATYA-FRESH-AIR', loc='IAC-HO-3F', supplier='Satya Aircon & Engg. Services Pvt Ltd',
         total=str(Decimal('139161.60') + Decimal('118817.16')),
         files=['satya-saes-m-24-25-033.jpg', 'satya-saes-24-25-146.jpg'],
         inv={'SAES/M/24-25/033': '2024-09-11', 'SAES/24-25/146': '2024-09-11'},
         lines=[('Treated fresh air unit, 3.5 TR DX type (with ducting and installation)', 'Air Conditioner', AC, None, '3.5 TR DX fresh air unit', 1, '108720', 'SAES/M/24-25/033')]),
    dict(key='DTHS-24-25-152', loc='IAC-HO-3F', supplier='Dyna Temp HVAC Systems Pvt Ltd', total='401483.20',
         files=['dths-24-25-152-p1.jpg', 'dths-24-25-152-p2.jpg'], inv={'DTHS/W/24-25/152': '2024-09-11'},
         lines=[('VRF AC installation, HO 3rd floor (piping, refrigerant, cabling, labour for 14 HP and 10 HP ODU, 15 cassettes)', 'Air Conditioner', AC, None, None, 1, '401483.20', 'DTHS/W/24-25/152')]),
    dict(key='LIFESTYLE-00844', loc='IAC-HO-GF', supplier='Lifestyle Furnishing Pvt Ltd', total='14500.00',
         files=['lifestyle-00844.jpg'], inv={'00844': '2025-08-23'},
         lines=[('Dustbin (item 25149)', 'Dustbin', BIN, None, '25149', 3, '4148.80', '00844')]),
    dict(key='LIFESTYLE-00883', loc='IAC-HO', supplier='Lifestyle Furnishing Pvt Ltd', total='3000.00',
         files=['lifestyle-00883.jpg'], inv={'00883': '2025-08-29'},
         lines=[('Flooring, 30 sq ft (item 22540)', 'Interiors & Fixtures', FURN, None, '22540', 1, '3000', '00883')]),
]

CENT = Decimal('0.01')


def q(v):
    if v is None:
        return 'NULL'
    return "'" + str(v).replace("'", "''") + "'"


def allocate(group):
    """Spread the group total over every unit by rate; last unit takes the remainder."""
    total = Decimal(group['total'])
    units = [(i, u, line) for i, line in enumerate(group['lines'], 1) for u in range(1, line[5] + 1)]
    weight = sum(Decimal(line[6]) for _, _, line in units)
    rows, spent = [], Decimal(0)
    for n, (i, u, line) in enumerate(units):
        cost = (total * Decimal(line[6]) / weight).quantize(CENT, ROUND_HALF_UP)
        if n == len(units) - 1:
            cost = total - spent
        spent += cost
        rows.append((i, u, line, cost))
    assert spent == total
    return rows


def main():
    out = [HEADER.format(tag=TAG)]
    files = sorted({f for g in GROUPS for f in g['files']})
    out.append('-- Invoice images (read by psql from :imgdir).')
    for n, f in enumerate(files):
        out.append(f"\\set img{n} `base64 -w0 :imgdir/{f}`")
    out.append('CREATE TEMP TABLE inv_files(fname text PRIMARY KEY, mime text, data bytea) ON COMMIT DROP;')
    for n, f in enumerate(files):
        mime = 'image/png' if f.endswith('.png') else 'image/jpeg'
        out.append(f"INSERT INTO inv_files VALUES ({q(f)}, {q(mime)}, decode(:'img{n}', 'base64'));")

    out.append('\nCREATE TEMP TABLE remove_list(code text PRIMARY KEY, item_type text) ON COMMIT DROP;')
    out.append('INSERT INTO remove_list VALUES')
    vals = [f"  ('IAC-ADM-{c}', {q(t)})" for t, codes in REMOVE.items() for c in codes.split()]
    out.append(',\n'.join(vals) + ';')

    out.append('\nCREATE TEMP TABLE plan(gord int, gkey text, line int, unit int, description text, category text, asset_type text,'
               ' manufacturer text, model text, loc text, purchase_date date, invoice_number text, supplier text,'
               ' qty int, cost numeric, method text, life int, remarks text, PRIMARY KEY (gkey, line, unit)) ON COMMIT DROP;')
    out.append('CREATE TEMP TABLE plan_files(gkey text, fname text) ON COMMIT DROP;')
    rows, total_cost = [], Decimal(0)
    for gord, g in enumerate(GROUPS, 1):
        others = [k for k in g['inv']]
        per_line = {}
        for i, u, line, cost in allocate(g):
            per_line[i] = (line, per_line.get(i, (line, Decimal(0)))[1] + cost)
        for i, (line, cost) in per_line.items():
            desc, atype, (cat, method, life), mfr, model, qty, rate, invno = line
            each = (cost / qty).quantize(CENT, ROUND_HALF_UP)
            remarks = (f"From invoice {invno} ({g['supplier']}), item {i}: quantity {qty}, about {each} each. "
                       f"Cost = share of {g['total']} for invoice(s) {', '.join(others)}, GST and charges included.")
            rows.append(f"  ({gord}, {q(g['key'])}, {i}, 1, {q(desc)}, {q(cat)}, {q(atype)}, {q(mfr)}, {q(model)}, "
                        f"{q(g['loc'])}, DATE {q(g['inv'][invno])}, {q(invno)}, {q(g['supplier'])}, {qty}, {cost}, "
                        f"{q(method)}, {life}, {q(remarks)})")
            total_cost += cost
        for f in g['files']:
            out.append(f"INSERT INTO plan_files VALUES ({q(g['key'])}, {q(f)});")
    out.append('INSERT INTO plan VALUES\n' + ',\n'.join(rows) + ';')
    out.append(BODY.format(tag=TAG, source=SOURCE, old=OLD_UNIT_TAG))
    (HERE / 'admin-invoices-rebuild.sql').write_text('\n'.join(out) + '\n', encoding='utf-8', newline='\n')
    print(f'groups {len(GROUPS)}, assets {len(rows)}, cost {total_cost}, files {len(files)}, '
          f'remove {sum(len(c.split()) for c in REMOVE.values())}')


HEADER = """-- Admin rebuild from the current Notion invoices ({tag}). Generated by admin_invoices_rebuild.py.
-- Takes the replaced Admin item types off the register (restorable) and adds one record per invoice line, with its quantity.
-- DRY RUN unless -v apply=1. Needs -v imgdir=<folder with the invoice images>. Sends NO notifications.
\\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE importer ON COMMIT DROP AS
  SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code='SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;
"""

BODY = """
DO $$ BEGIN
  IF (SELECT count(*) FROM importer) <> 1 THEN RAISE EXCEPTION 'No Super Admin user found'; END IF;
  IF EXISTS (SELECT 1 FROM plan p WHERE NOT EXISTS (SELECT 1 FROM locations l WHERE l.code = p.loc)) THEN
    RAISE EXCEPTION 'Unknown location code in the plan'; END IF;
  IF EXISTS (SELECT 1 FROM plan_files f WHERE NOT EXISTS (SELECT 1 FROM inv_files i WHERE i.fname = f.fname)) THEN
    RAISE EXCEPTION 'Invoice image missing'; END IF;
END $$;

-- Before.
DO $$ BEGIN
  RAISE NOTICE 'BEFORE: Admin records on the register: %, value %',
    (SELECT count(*) FROM assets a JOIN teams t ON t.id=a.owning_team_id WHERE t.code='ADM' AND a.removed_at IS NULL),
    (SELECT sum(purchase_cost) FROM assets a JOIN teams t ON t.id=a.owning_team_id WHERE t.code='ADM' AND a.removed_at IS NULL);
END $$;

-- Step 0: delete the one-record-per-unit records the first run of this script added (tag {old}),
-- only if nobody used them since (no holder, ticket, label, photo... and no history but the import).
CREATE TEMP TABLE old_units ON COMMIT DROP AS
SELECT a.id, a.asset_code, false AS touched FROM assets a WHERE a.legacy_metadata->'notionInvoice'->>'tag' = '{old}';
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.conrelid::regclass AS tbl, att.attname AS col
             FROM pg_constraint c JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = ANY (c.conkey)
            WHERE c.contype = 'f' AND c.confrelid = 'assets'::regclass AND c.conrelid <> 'invoice_assets'::regclass LOOP
    EXECUTE format('UPDATE old_units o SET touched = true WHERE EXISTS (SELECT 1 FROM %s x WHERE x.%I = o.id)', r.tbl, r.col);
  END LOOP;
END $$;
UPDATE old_units o SET touched = true WHERE EXISTS (SELECT 1 FROM audit_events e WHERE e.entity_type = 'asset'
   AND e.entity_id = o.id AND e.action NOT IN ('ASSET_CREATED', 'INVOICE_UPLOADED'));
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM old_units WHERE touched) THEN
    RAISE EXCEPTION 'Some per-unit records were used since (%); not deleting', (SELECT string_agg(asset_code, ', ') FROM old_units WHERE touched);
  END IF;
  RAISE NOTICE 'Deleting % one-record-per-unit records from the first run (% .. %)', (SELECT count(*) FROM old_units),
    (SELECT min(asset_code) FROM old_units), (SELECT max(asset_code) FROM old_units);
END $$;
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'import', NULL, 'ADMIN_INVOICE_UNITS_DELETED', jsonb_build_object(
  'tag', '{tag}', 'deleted', (SELECT count(*) FROM old_units),
  'assetCodes', (SELECT coalesce(jsonb_agg(asset_code ORDER BY asset_code), '[]'::jsonb) FROM old_units),
  'reason', 'Replaced by one record per invoice line with its quantity (user request)'), gen_random_uuid()
 WHERE EXISTS (SELECT 1 FROM old_units);
DELETE FROM invoice_assets x USING old_units o WHERE x.asset_id = o.id;
DELETE FROM assets a USING old_units o WHERE a.id = o.id;
-- Numbering restarts at the first free code (codes still in use are skipped).
UPDATE team_asset_counters k SET next_value = 1 FROM teams t WHERE t.id = k.team_id AND t.code = 'ADM' AND EXISTS (SELECT 1 FROM old_units);

-- Step 1: take the replaced records off the register (same as the portal's Remove from register).
CREATE TEMP TABLE to_remove ON COMMIT DROP AS
SELECT a.id, a.asset_code, r.item_type, a.description, a.quantity, a.purchase_cost,
       EXISTS (SELECT 1 FROM assignments s WHERE s.asset_id = a.id AND s.ended_at IS NULL) AS held
  FROM remove_list r JOIN assets a ON a.asset_code = r.code
  JOIN teams t ON t.id = a.owning_team_id AND t.code = 'ADM'
 WHERE a.removed_at IS NULL;
DO $$ DECLARE r record; BEGIN
  IF EXISTS (SELECT 1 FROM to_remove WHERE held) THEN
    RAISE EXCEPTION 'Someone holds %; record its return first', (SELECT string_agg(asset_code, ', ') FROM to_remove WHERE held);
  END IF;
  RAISE NOTICE 'Removing % records (% listed codes; already removed or missing are skipped):',
    (SELECT count(*) FROM to_remove), (SELECT count(*) FROM remove_list);
  FOR r IN SELECT * FROM to_remove ORDER BY item_type, asset_code LOOP
    RAISE NOTICE '  remove % [%] % (qty %, %)', r.asset_code, r.item_type, r.description, r.quantity, r.purchase_cost;
  END LOOP;
END $$;
UPDATE assets a SET removed_at = now(), removed_by = (SELECT id FROM importer),
       removed_reason = 'Replaced by item-wise records from the current invoices (Admin rebuild 2026-12): ' || x.item_type,
       version = version + 1, updated_at = now()
  FROM to_remove x WHERE x.id = a.id;
INSERT INTO asset_movements(asset_id, kind, reason, actor_id)
SELECT id, 'STATUS_CHANGE', 'Removed from the register: replaced by item-wise records from the current invoices', (SELECT id FROM importer)
  FROM to_remove;
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', id, 'ASSET_REMOVED',
       jsonb_build_object('source', '{source}', 'tag', '{tag}', 'assetCode', asset_code,
                          'reason', 'Replaced by item-wise records from the current invoices: ' || item_type), gen_random_uuid()
  FROM to_remove;

-- Step 2: invoices into the portal's invoice store (same file is stored once).
INSERT INTO invoices(file, mime, size, sha256, original_name, uploaded_by, extraction_state)
SELECT data, mime, length(data), encode(sha256(data), 'hex'), fname, (SELECT id FROM importer), 'PENDING'
  FROM inv_files ON CONFLICT (sha256) DO NOTHING;

-- Step 3: one record per item (skips items this script already added).
ALTER TABLE plan ADD COLUMN new_id uuid;
SELECT pg_advisory_xact_lock(hashtextextended('iac-asset-sequence', 0));
DO $$ DECLARE p record; nxt bigint; prefix text; code text; tid uuid; aid uuid; n int := 0; BEGIN
  SELECT id INTO tid FROM teams WHERE teams.code = 'ADM';
  FOR p IN SELECT * FROM plan pl WHERE NOT EXISTS (
      SELECT 1 FROM assets a WHERE a.removed_at IS NULL AND a.legacy_metadata->'notionInvoice'->>'tag' = '{tag}'
         AND a.legacy_metadata->'notionInvoice'->>'group' = pl.gkey
         AND (a.legacy_metadata->'notionInvoice'->>'line')::int = pl.line
         AND (a.legacy_metadata->'notionInvoice'->>'unit')::int = pl.unit)
    ORDER BY gord, line, unit LOOP
    SELECT k.next_value, t.asset_code_prefix INTO nxt, prefix FROM team_asset_counters k JOIN teams t ON t.id = k.team_id
     WHERE k.team_id = tid FOR UPDATE OF k;
    LOOP code := 'IAC-' || prefix || '-' || lpad(nxt::text, 6, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM assets WHERE asset_code = code); nxt := nxt + 1; END LOOP;
    UPDATE team_asset_counters SET next_value = nxt + 1 WHERE team_id = tid;
    INSERT INTO assets(asset_code, category, asset_type, description, quantity, manufacturer, model, ownership_type, status,
      condition, risk_level, owning_team_id, location_id, purchase_date, capitalisation_date, purchase_cost, currency,
      residual_value, depreciation_method, useful_life_years, finance_pending, finance_status, invoice_number, supplier,
      remarks, legacy_metadata, created_by)
    VALUES (code, p.category, p.asset_type, p.description, p.qty, p.manufacturer, p.model, 'Owned', 'In Use', 'Good', 'Low', tid,
      (SELECT id FROM locations WHERE locations.code = p.loc), p.purchase_date, p.purchase_date, p.cost, 'INR',
      round(p.cost * 0.05, 2), p.method, p.life, false, 'APPROVED', p.invoice_number, p.supplier,
      p.remarks || ' Condition not physically checked.',
      jsonb_build_object('notionInvoice', jsonb_build_object('source', '{source}', 'tag', '{tag}', 'group', p.gkey,
                         'line', p.line, 'unit', p.unit)),
      (SELECT id FROM importer))
    RETURNING id INTO aid;
    UPDATE plan SET new_id = aid WHERE gkey = p.gkey AND line = p.line AND unit = p.unit;
    INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
    VALUES ((SELECT id FROM importer), 'USER', 'asset', aid, 'ASSET_CREATED',
      jsonb_build_object('source', '{source}', 'tag', '{tag}', 'assetCode', code, 'invoice', p.invoice_number), gen_random_uuid());
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'Added % records', n;
END $$;

-- Step 4: attach each group's invoice image(s) to its new records.
INSERT INTO invoice_assets(invoice_id, asset_id, linked_by)
SELECT i.id, p.new_id, (SELECT id FROM importer)
  FROM plan p JOIN plan_files f ON f.gkey = p.gkey JOIN inv_files x ON x.fname = f.fname
  JOIN invoices i ON i.sha256 = encode(sha256(x.data), 'hex')
 WHERE p.new_id IS NOT NULL ON CONFLICT DO NOTHING;
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', p.new_id, 'INVOICE_UPLOADED',
       jsonb_build_object('source', '{source}', 'files', (SELECT jsonb_agg(f.fname) FROM plan_files f WHERE f.gkey = p.gkey)),
       gen_random_uuid()
  FROM plan p WHERE p.new_id IS NOT NULL;

INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'import', NULL, 'ADMIN_INVOICES_REBUILT', jsonb_build_object(
  'tag', '{tag}', 'removed', (SELECT count(*) FROM to_remove), 'added', (SELECT count(*) FROM plan WHERE new_id IS NOT NULL),
  'removedCodes', (SELECT coalesce(jsonb_agg(asset_code ORDER BY asset_code), '[]'::jsonb) FROM to_remove)), gen_random_uuid();

-- After.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT p.gkey, count(*) n, sum(p.qty) qty, sum(p.cost) cost, min(a.asset_code) first_code, max(a.asset_code) last_code
             FROM plan p LEFT JOIN assets a ON a.id = p.new_id GROUP BY p.gkey ORDER BY min(p.gord) LOOP
    RAISE NOTICE '  added %: % records (qty %), %, codes % .. %', r.gkey, r.n, r.qty, r.cost, r.first_code, r.last_code;
  END LOOP;
  RAISE NOTICE 'AFTER: Admin records on the register: %, value %',
    (SELECT count(*) FROM assets a JOIN teams t ON t.id=a.owning_team_id WHERE t.code='ADM' AND a.removed_at IS NULL),
    (SELECT sum(purchase_cost) FROM assets a JOIN teams t ON t.id=a.owning_team_id WHERE t.code='ADM' AND a.removed_at IS NULL);
END $$;

\\if :{{?apply}}
COMMIT;
\\echo 'APPLIED.'
\\else
ROLLBACK;
\\echo 'DRY RUN: nothing was changed. Run again with -v apply=1 to apply.'
\\endif
"""

if __name__ == '__main__':
    main()

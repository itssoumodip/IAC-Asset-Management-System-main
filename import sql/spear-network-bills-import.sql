-- Network equipment from Spear Networks Pvt Ltd: one asset per device, with serial numbers.
--
--   Bill TI/010/2025-26  21-08-2025  FMC Fortuna Ground floor      3,23,082.00  register row 440 (4,02,136)
--   Bill TI/011/2024-25  04-09-2024  FMC Fortuna 3rd floor A1-A3   3,09,741.64  register row 217 (3,09,741.64)
--   Bill TI/039/2022-23  30-12-2022  Sirakol site, fibre cable        65,638.68  NOT on the register
--
-- Cost per device = bill price x 1.02 (2% freight on the bill) x 1.18 (GST) = price x 1.2036.
-- Each register row still adds up to its register value; the rounding goes to the rack/cabling line.
--
-- Row 440: the combined asset (IAC-IT-000305 "Networking Rack") keeps its Asset ID and becomes the
--   rack and cabling; firewall, switch and 4 Wi-Fi access points are added. The register is 79,054
--   higher than the bill; that amount stays on the rack/cabling asset and is noted for Finance to
--   check (79,054 is also exactly register row 218, which names bill TI/011/2024-25).
-- Row 217: Finance filed it as Admin "Electrical Installation"; it is the 3rd floor network. If the
--   rest-of-register import already made that asset, it becomes the rack/cabling (moved to the IT
--   team); otherwise all devices are added. Register row 218 (79,054) is left as it is.
-- Fibre cable: added on its own, waiting for Finance review (not on the register).
--
-- In Use / Good ("condition not physically checked"). Sends NO notifications. Refuses to run twice;
-- a serial number already in the software is never added again.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL iac.strict_links = 'on';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM audit_events WHERE action = 'REGISTER_IMPORTED' AND changes->>'tag' = 'spear-network-bills') THEN
    RAISE EXCEPTION 'The Spear Networks bills (spear-network-bills) were already imported.';
  END IF;
END $$;
CREATE TEMP TABLE importer ON COMMIT DROP AS
  SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code = 'SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;

-- row = register row (NULL: not on the register). Unit 1 of a row takes over its combined asset.
CREATE TEMP TABLE unit (n serial, row int, unit int, category text, asset_type text, description text,
  manufacturer text, model text, serial text, cost numeric, location_code text, bought date, capitalised date,
  bill text, po text, action text, asset_id uuid, asset_code text) ON COMMIT DROP;
INSERT INTO unit (row, unit, category, asset_type, description, manufacturer, model, serial, cost,
  location_code, bought, capitalised, bill, po) VALUES
  -- Bill TI/010/2025-26, Ground floor. Rack + cabling = 33,930 x 1.2036 (40,837.80 after the bill's
  -- round-off) + 79,054 the register has above the bill = 1,19,891.80.
  (440, 1, 'Security & ELV', 'Networking', 'Network rack and structured cabling, Ground floor: Netrack 9U wall rack, fan, PDU, cable manager; Commscope 24-port jack panel, 48 Cat6 jacks, RJ45 plugs, patch cords', 'Netrack / Commscope', '9U wall mount', NULL, 119891.80, 'IAC-HO-GF', DATE '2025-08-21', DATE '2025-09-03', 'TI/010/2025-26', NULL),
  (440, 2, 'Security & ELV', 'Networking', 'Fortinet FG-60F firewall with 3-year Unified Threat Protection, Ground floor', 'Fortinet', 'FG-60F', 'FGT60FTK24032222', 115545.60, 'IAC-HO-GF', DATE '2025-08-21', DATE '2025-09-03', 'TI/010/2025-26', NULL),
  (440, 3, 'Security & ELV', 'Networking', 'Cisco C1300-48P-4G 48-port PoE switch, Ground floor', 'Cisco', 'C1300-48P-4G', 'PVN29131HX2', 55967.40, 'IAC-HO-GF', DATE '2025-08-21', DATE '2025-09-03', 'TI/010/2025-26', NULL),
  (440, 4, 'Security & ELV', 'Wi-Fi Access Point', 'Cambium XV2-21X Wi-Fi 6 access point, Ground floor', 'Cambium', 'XV2-21X0A00-RW', 'WBBA00CW1J4G', 27682.80, 'IAC-HO-GF', DATE '2025-08-21', DATE '2025-09-03', 'TI/010/2025-26', NULL),
  (440, 5, 'Security & ELV', 'Wi-Fi Access Point', 'Cambium XV2-21X Wi-Fi 6 access point, Ground floor', 'Cambium', 'XV2-21X0A00-RW', 'WBBC0250QV4M', 27682.80, 'IAC-HO-GF', DATE '2025-08-21', DATE '2025-09-03', 'TI/010/2025-26', NULL),
  (440, 6, 'Security & ELV', 'Wi-Fi Access Point', 'Cambium XV2-21X Wi-Fi 6 access point, Ground floor', 'Cambium', 'XV2-21X0A00-RW', 'WBBB01CMNWRD', 27682.80, 'IAC-HO-GF', DATE '2025-08-21', DATE '2025-09-03', 'TI/010/2025-26', NULL),
  (440, 7, 'Security & ELV', 'Wi-Fi Access Point', 'Cambium XV2-21X Wi-Fi 6 access point, Ground floor', 'Cambium', 'XV2-21X0A00-RW', 'WBBB007QP8TF', 27682.80, 'IAC-HO-GF', DATE '2025-08-21', DATE '2025-09-03', 'TI/010/2025-26', NULL),
  -- Bill TI/011/2024-25 (PO IACPF/2024-25/017), 3rd floor. Rack + cabling = 29,846 x 1.2036.
  (217, 1, 'Security & ELV', 'Networking', 'Network rack and structured cabling, 3rd floor: Netrack 9U wall rack, fan, PDU, shelf, cable manager; Commscope 3 jack panels, 39 Cat6 jacks, RJ45 plugs, face plates, patch cords', 'Netrack / Commscope', '9U wall mount', NULL, 35922.64, 'IAC-HO-3F', DATE '2024-09-04', DATE '2024-10-09', 'TI/011/2024-25', 'IACPF/2024-25/017'),
  (217, 2, 'Security & ELV', 'Networking', 'Fortinet FG-60F firewall with 3-year Unified Threat Protection, 3rd floor', 'Fortinet', 'FG-60F', 'FGT60FTK2309CC00', 115545.60, 'IAC-HO-3F', DATE '2024-09-04', DATE '2024-10-09', 'TI/011/2024-25', 'IACPF/2024-25/017'),
  (217, 3, 'Security & ELV', 'Networking', 'Cisco C1300-24P-4G 24-port PoE switch, 3rd floor', 'Cisco', 'C1300-24P-4G', 'DNI273700H1', 47542.20, 'IAC-HO-3F', DATE '2024-09-04', DATE '2024-10-09', 'TI/011/2024-25', 'IACPF/2024-25/017'),
  (217, 4, 'Security & ELV', 'Wi-Fi Access Point', 'Cambium XV2-2 Wi-Fi access point, 3rd floor', 'Cambium', 'XV2-2 RW', 'W8ZB0R3DS2J8', 27682.80, 'IAC-HO-3F', DATE '2024-09-04', DATE '2024-10-09', 'TI/011/2024-25', 'IACPF/2024-25/017'),
  (217, 5, 'Security & ELV', 'Wi-Fi Access Point', 'Cambium XV2-21X Wi-Fi 6 access point, 3rd floor', 'Cambium', 'XV2-21X0A00-RW', 'W6YK10ZD539Z', 27682.80, 'IAC-HO-3F', DATE '2024-09-04', DATE '2024-10-09', 'TI/011/2024-25', 'IACPF/2024-25/017'),
  (217, 6, 'Security & ELV', 'Wi-Fi Access Point', 'Cambium XV2-21X Wi-Fi 6 access point, 3rd floor', 'Cambium', 'XV2-21X0A00-RW', 'W6YL19Q3P3S7', 27682.80, 'IAC-HO-3F', DATE '2024-09-04', DATE '2024-10-09', 'TI/011/2024-25', 'IACPF/2024-25/017'),
  (217, 7, 'Security & ELV', 'Wi-Fi Access Point', 'Cambium XV2-21X Wi-Fi 6 access point, 3rd floor', 'Cambium', 'XV2-21X0A00-RW', 'W6YL1CFCDR5L', 27682.80, 'IAC-HO-3F', DATE '2024-09-04', DATE '2024-10-09', 'TI/011/2024-25', 'IACPF/2024-25/017'),
  -- Bill TI/039/2022-23, Sirakol: 1,253 m (4,110 ft) at 42 + freight 3,000 + GST.
  (NULL, 1, 'Security & ELV', 'Networking', 'Commscope outdoor single-mode fibre cable, 6 core, 1,253 m (4,110 ft), Sirakol site', 'Commscope', 'Outdoor SMF 9m 6 core', NULL, 65638.68, 'IAC-SITE-SIRAKOL', DATE '2022-12-30', NULL, 'TI/039/2022-23', NULL);
CREATE TEMP TABLE regtotal (row int PRIMARY KEY, total numeric) ON COMMIT DROP;
INSERT INTO regtotal VALUES (440, 402136.00), (217, 309741.64);

DO $$ DECLARE r record; BEGIN
  -- Every register row must add up to its register value.
  FOR r IN SELECT u.row, sum(u.cost) AS s, t.total FROM unit u JOIN regtotal t ON t.row = u.row GROUP BY u.row, t.total LOOP
    IF abs(r.s - r.total) > 0.01 THEN RAISE EXCEPTION 'Row %: devices add up to % but the register says %.', r.row, r.s, r.total; END IF;
  END LOOP;
  IF (SELECT count(*) FROM locations WHERE code IN ('IAC-HO-GF', 'IAC-HO-3F', 'IAC-SITE-SIRAKOL') AND active) <> 3 THEN
    RAISE EXCEPTION 'Locations IAC-HO-GF / IAC-HO-3F / IAC-SITE-SIRAKOL are missing.';
  END IF;
END $$;

-- Unit 1 of a register row takes over the combined asset already in the software for that row.
UPDATE unit SET action = 'convert', asset_id = a.id, asset_code = a.asset_code
  FROM assets a
 WHERE unit.row IS NOT NULL AND unit.unit = 1 AND a.removed_at IS NULL
   AND coalesce(a.legacy_metadata->'financeRegister'->>'row', a.legacy_metadata->'fixedAssetRegister'->>'row') = unit.row::text
   AND coalesce(a.legacy_metadata->'financeRegister'->>'unit', '1') = '1';
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT u.row, u.asset_code FROM unit u
            WHERE u.action = 'convert' AND EXISTS (SELECT 1 FROM assignments s WHERE s.asset_id = u.asset_id AND s.ended_at IS NULL) LOOP
    RAISE EXCEPTION 'Row %: % has a holder; split it by hand.', r.row, r.asset_code;
  END LOOP;
END $$;
-- Never twice: a device whose serial is already in the software, or the fibre bill already recorded.
UPDATE unit SET action = 'exists', asset_code = a.asset_code
  FROM assets a
 WHERE unit.action IS NULL AND length(unit.serial) >= 6
   AND regexp_replace(lower(a.serial_number), '[^a-z0-9]', '', 'g') = regexp_replace(lower(unit.serial), '[^a-z0-9]', '', 'g');
UPDATE unit SET action = 'exists', asset_code = a.asset_code
  FROM assets a
 WHERE unit.action IS NULL AND unit.row IS NULL AND a.invoice_number = unit.bill;
UPDATE unit SET action = 'new' WHERE action IS NULL;

-- Depreciation schedules on a combined asset (e.g. row 217 from the register import): each device
-- gets its share; the combined asset keeps the rack/cabling share.
CREATE TEMP TABLE share ON COMMIT DROP AS
SELECT u.row, u.unit, u.cost, p.asset_id AS parent_id, (SELECT sum(cost) FROM unit x WHERE x.row = u.row) AS total
  FROM unit u JOIN unit p ON p.row = u.row AND p.unit = 1 AND p.action = 'convert';

-- The combined asset becomes the rack and cabling (moved to IT if Finance filed it under Admin).
UPDATE assets a SET
  category = u.category, asset_type = u.asset_type, description = u.description,
  manufacturer = u.manufacturer, model = u.model, serial_number = u.serial,
  owning_team_id = (SELECT id FROM teams WHERE code = 'IT'), department_id = NULL,
  purchase_cost = u.cost,
  residual_value = CASE WHEN a.residual_value IS NULL THEN NULL ELSE round(a.residual_value * u.cost / a.purchase_cost, 2) END,
  purchase_date = u.bought, capitalisation_date = coalesce(u.capitalised, a.capitalisation_date),
  invoice_number = u.bill, supplier = 'Spear Networks Pvt Ltd',
  location_id = (SELECT id FROM locations WHERE code = u.location_code),
  remarks = concat_ws(' ', nullif(btrim(a.remarks), ''),
    format('Split %s: register row %s (bill %s) was one combined asset of %s; now one asset per device. Cost = bill price x 1.02 freight x 1.18 GST.%s',
           to_char(now(), 'DD-MM-YYYY'), u.row, u.bill, a.purchase_cost,
           CASE WHEN u.row = 440 THEN ' Includes 79,054 the register has above bill TI/010/2025-26 (3,23,082): Finance to confirm.' ELSE '' END)),
  legacy_metadata = coalesce(a.legacy_metadata, '{}'::jsonb)
    || jsonb_build_object('financeRegister', coalesce(a.legacy_metadata->'financeRegister', a.legacy_metadata->'fixedAssetRegister', '{}'::jsonb)
         || jsonb_build_object('row', u.row, 'unit', 1, 'units', (SELECT count(*) FROM unit x WHERE x.row = u.row), 'bill', u.bill, 'unitCost', u.cost))
    || jsonb_build_object('splitFromCombined', jsonb_build_object('previousCost', a.purchase_cost,
         'previousDescription', a.description, 'at', now())),
  version = a.version + 1, updated_at = now()
  FROM unit u WHERE u.action = 'convert' AND a.id = u.asset_id;

-- The other devices: new assets numbered from the IT counter.
SELECT pg_advisory_xact_lock(hashtextextended('iac-asset-sequence', 0));
DO $$ DECLARE u record; nxt bigint; prefix text; acode text; tid uuid; aid uuid; parent record; BEGIN
  SELECT id INTO tid FROM teams WHERE code = 'IT';
  FOR u IN SELECT * FROM unit WHERE action = 'new' ORDER BY n LOOP
    parent := NULL;
    SELECT a.finance_pending, a.finance_status INTO parent FROM unit p JOIN assets a ON a.id = p.asset_id
     WHERE p.row = u.row AND p.action = 'convert';
    SELECT k.next_value, t.asset_code_prefix INTO nxt, prefix FROM team_asset_counters k JOIN teams t ON t.id = k.team_id
     WHERE k.team_id = tid FOR UPDATE OF k;
    LOOP acode := 'IAC-' || prefix || '-' || lpad(nxt::text, 6, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM assets WHERE asset_code = acode); nxt := nxt + 1; END LOOP;
    UPDATE team_asset_counters SET next_value = nxt + 1 WHERE team_id = tid;
    INSERT INTO assets(asset_code, category, asset_type, description, manufacturer, model, serial_number,
      ownership_type, status, condition, risk_level, owning_team_id, location_id, purchase_date, purchase_cost,
      currency, invoice_number, supplier, capitalisation_date, finance_pending, finance_status, remarks,
      legacy_metadata, created_by)
    VALUES (acode, u.category, u.asset_type, u.description, u.manufacturer, u.model, u.serial,
      'Owned', 'In Use', 'Good', 'Low', tid, (SELECT id FROM locations WHERE code = u.location_code), u.bought, u.cost,
      'INR', u.bill, 'Spear Networks Pvt Ltd', u.capitalised,
      coalesce(parent.finance_pending, true), coalesce(parent.finance_status, 'PENDING'),
      CASE WHEN u.row IS NULL
        THEN format('Bill %s (Spear Networks). NOT on the finance fixed asset register: Finance to review. Cost incl. freight and GST. Condition not physically checked.', u.bill)
        ELSE format('From the finance register (row %s), bill %s%s: device %s of %s. Cost = bill price x 1.02 freight x 1.18 GST. Condition not physically checked.',
                    u.row, u.bill, coalesce(', PO ' || u.po, ''), u.unit, (SELECT count(*) FROM unit x WHERE x.row = u.row)) END,
      CASE WHEN u.row IS NULL
        THEN jsonb_build_object('purchaseBill', jsonb_build_object('source', 'Spear Networks bills', 'bill', u.bill, 'onRegister', false))
        ELSE jsonb_build_object('financeRegister', jsonb_build_object('source', 'Spear Networks bills', 'row', u.row, 'unit', u.unit,
          'units', (SELECT count(*) FROM unit x WHERE x.row = u.row), 'bill', u.bill, 'po', u.po,
          'party', 'Spear Networks Pvt Ltd', 'unitCost', u.cost)) END,
      (SELECT id FROM importer))
    RETURNING id INTO aid;
    UPDATE unit SET asset_id = aid, asset_code = acode WHERE n = u.n;
  END LOOP;
END $$;

INSERT INTO depreciation_schedules(asset_id, financial_year_start, method, rate, purchase_cost, opening_value,
  depreciation_charge, closing_value, accumulated_depreciation)
SELECT u.asset_id, d.financial_year_start, d.method, d.rate,
       round(d.purchase_cost * s.cost / s.total, 2), round(d.opening_value * s.cost / s.total, 2),
       round(d.depreciation_charge * s.cost / s.total, 2), round(d.closing_value * s.cost / s.total, 2),
       round(d.accumulated_depreciation * s.cost / s.total, 2)
  FROM share s JOIN unit u ON u.row = s.row AND u.unit = s.unit AND u.action = 'new'
  JOIN depreciation_schedules d ON d.asset_id = s.parent_id;
UPDATE depreciation_schedules d SET
  purchase_cost = round(d.purchase_cost * s.cost / s.total, 2), opening_value = round(d.opening_value * s.cost / s.total, 2),
  depreciation_charge = round(d.depreciation_charge * s.cost / s.total, 2), closing_value = round(d.closing_value * s.cost / s.total, 2),
  accumulated_depreciation = round(d.accumulated_depreciation * s.cost / s.total, 2)
  FROM share s WHERE s.unit = 1 AND d.asset_id = s.parent_id;

INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', u.asset_id,
       CASE WHEN u.action = 'new' THEN 'ASSET_CREATED' ELSE 'ASSET_UPDATED' END,
       jsonb_build_object('source', 'Spear Networks bills', 'registerRow', u.row, 'unit', u.unit, 'bill', u.bill,
                          'serial', u.serial, 'assetCode', u.asset_code), gen_random_uuid()
  FROM unit u WHERE u.action IN ('new', 'convert');
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'import', NULL, 'REGISTER_IMPORTED', jsonb_build_object('tag', 'spear-network-bills',
  'converted', (SELECT count(*) FROM unit WHERE action = 'convert'), 'created', (SELECT count(*) FROM unit WHERE action = 'new'),
  'alreadyThere', (SELECT count(*) FROM unit WHERE action = 'exists')), gen_random_uuid();

DO $$ DECLARE r record; BEGIN
  RAISE NOTICE 'Combined assets split: %, devices added: %, already there (skipped): %',
    (SELECT count(*) FROM unit WHERE action = 'convert'), (SELECT count(*) FROM unit WHERE action = 'new'),
    (SELECT count(*) FROM unit WHERE action = 'exists');
  FOR r IN SELECT * FROM unit ORDER BY n LOOP
    RAISE NOTICE '% row % #% % % % %', r.bill, coalesce(r.row::text, '-'), r.unit, rpad(r.action, 7), r.asset_code, coalesce(r.serial, ''), r.cost;
  END LOOP;
END $$;
COMMIT;

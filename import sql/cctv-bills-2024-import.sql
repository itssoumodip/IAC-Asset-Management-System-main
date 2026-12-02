-- CCTV bills from CRM Enterprise Business Pvt. Ltd. (2024): one asset per device, with serial numbers.
--
--   Register row 119  bill 2324K1CEB0806  22-01-2024  IAC Studio, FMC Fortuna 2nd floor   31,742
--   Register row 191  bill 2425K1CEB0589  05-09-2024  FMC Fortuna 3rd floor (A1-A3)      63,803
--   Register row 232  bill 2425K1CEB0785  28-10-2024  FMC Fortuna 3rd floor (A1-A3)      18,408
--
-- Rows 119 and 191 are each ONE combined asset today (IAC-IT-000259, IAC-IT-000286). That asset keeps
-- its Asset ID and history and becomes the NVR (or first camera); the other devices are added.
-- Row 232 is added as 3 cameras (if the rest-of-register import already made one combined asset for
-- it, that asset becomes camera 1).
--
-- Costs: bill price + 18% GST per device; installation charge, connectors and round-off are added
-- to that bill's NVR. Each bill still adds up exactly to the finance register value (checked below).
-- New devices are In Use / Good ("condition not physically checked"). Sends NO notifications.
-- Refuses to run twice; a serial number already in the software is never added again.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL iac.strict_links = 'on';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM audit_events WHERE action = 'REGISTER_IMPORTED' AND changes->>'tag' = 'cctv-bills-2024') THEN
    RAISE EXCEPTION 'The CCTV bills (cctv-bills-2024) were already imported.';
  END IF;
END $$;
CREATE TEMP TABLE importer ON COMMIT DROP AS
  SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code = 'SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;

CREATE TEMP TABLE unit (row int, unit int, units int, category text, asset_type text, description text,
  manufacturer text, model text, serial text, cost numeric, location_code text, bought date, capitalised date,
  bill text, po text, action text, asset_id uuid, asset_code text, PRIMARY KEY (row, unit)) ON COMMIT DROP;
INSERT INTO unit (row, unit, units, category, asset_type, description, manufacturer, model, serial, cost,
  location_code, bought, capitalised, bill, po) VALUES
  -- Row 119: IAC Studio, 2nd floor. NVR 3,400 + installation 2,000 (+GST) = 6,372.
  (119, 1, 9, 'Security & ELV', 'NVR / DVR', 'Hikvision 4-channel NVR DS-7104NI-Q1/M (IAC Studio CCTV, incl. installation)', 'Hikvision', 'DS-7104NI-Q1/M', 'AG0689270', 6372.00, 'IAC-HO-2F', DATE '2024-01-22', DATE '2024-01-25', '2324K1CEB0806', 'IACPF/2023/152'),
  (119, 2, 9, 'Security & ELV', 'CCTV Camera', 'Hikvision 2MP IP dome camera DS-2CD3321G0-I (IAC Studio)', 'Hikvision', 'DS-2CD3321G0-I', 'K32024171', 3127.00, 'IAC-HO-2F', DATE '2024-01-22', DATE '2024-01-25', '2324K1CEB0806', 'IACPF/2023/152'),
  (119, 3, 9, 'Security & ELV', 'CCTV Camera', 'Hikvision 2MP IP dome camera DS-2CD3321G0-I (IAC Studio)', 'Hikvision', 'DS-2CD3321G0-I', 'K32024161', 3127.00, 'IAC-HO-2F', DATE '2024-01-22', DATE '2024-01-25', '2324K1CEB0806', 'IACPF/2023/152'),
  (119, 4, 9, 'Security & ELV', 'CCTV Camera', 'Hikvision 2MP IP dome camera DS-2CD3321G0-I (IAC Studio)', 'Hikvision', 'DS-2CD3321G0-I', 'K32024168', 3127.00, 'IAC-HO-2F', DATE '2024-01-22', DATE '2024-01-25', '2324K1CEB0806', 'IACPF/2023/152'),
  (119, 5, 9, 'Security & ELV', 'CCTV Camera', 'Hikvision 2MP IP dome camera DS-2CD3321G0-I (IAC Studio)', 'Hikvision', 'DS-2CD3321G0-I', 'K32024131', 3127.00, 'IAC-HO-2F', DATE '2024-01-22', DATE '2024-01-25', '2324K1CEB0806', 'IACPF/2023/152'),
  (119, 6, 9, 'IT Hardware', 'External Storage', 'Daichi 2TB surveillance hard disk (in the IAC Studio NVR)', 'Daichi', 'HDD 2TB', 'DAX00BE00389', 2596.00, 'IAC-HO-2F', DATE '2024-01-22', DATE '2024-01-25', '2324K1CEB0806', 'IACPF/2023/152'),
  (119, 7, 9, 'Security & ELV', 'Wi-Fi Access Point', 'TP-Link EAP225 indoor Wi-Fi access point (IAC Studio)', 'TP-Link', 'EAP225', '223B0N3002080', 5133.00, 'IAC-HO-2F', DATE '2024-01-22', DATE '2024-01-25', '2324K1CEB0806', 'IACPF/2023/152'),
  (119, 8, 9, 'Security & ELV', 'Wi-Fi Access Point', 'TP-Link EAP225 indoor Wi-Fi access point (IAC Studio)', 'TP-Link', 'EAP225', '223B0N3002665', 5133.00, 'IAC-HO-2F', DATE '2024-01-22', DATE '2024-01-25', '2324K1CEB0806', 'IACPF/2023/152'),
  -- Row 191: 3rd floor. NVR 7,950 + installation 2,500 + 20 RJ45 connectors 120 (+GST) + round-off 0.40 = 12,473.
  (191, 1, 8, 'Security & ELV', 'NVR / DVR', 'Hikvision 8-channel NVR DS-7608NXI-K2 (3rd floor CCTV, incl. installation and connectors)', 'Hikvision', 'DS-7608NXI-K2', 'FA6268377', 12473.00, 'IAC-HO-3F', DATE '2024-09-05', DATE '2024-09-20', '2425K1CEB0589', 'IACPF/2024-25/021'),
  (191, 2, 8, 'Security & ELV', 'CCTV Camera', 'Hikvision 5MP IP camera DS-2CD3156G2-IS (3rd floor)', 'Hikvision', 'DS-2CD3156G2-IS', 'L23894810', 6844.00, 'IAC-HO-3F', DATE '2024-09-05', DATE '2024-09-20', '2425K1CEB0589', 'IACPF/2024-25/021'),
  (191, 3, 8, 'Security & ELV', 'CCTV Camera', 'Hikvision 5MP IP camera DS-2CD3156G2-IS (3rd floor)', 'Hikvision', 'DS-2CD3156G2-IS', 'L23894811', 6844.00, 'IAC-HO-3F', DATE '2024-09-05', DATE '2024-09-20', '2425K1CEB0589', 'IACPF/2024-25/021'),
  (191, 4, 8, 'Security & ELV', 'CCTV Camera', 'Hikvision 5MP IP camera DS-2CD3156G2-IS (3rd floor)', 'Hikvision', 'DS-2CD3156G2-IS', 'L23894818', 6844.00, 'IAC-HO-3F', DATE '2024-09-05', DATE '2024-09-20', '2425K1CEB0589', 'IACPF/2024-25/021'),
  (191, 5, 8, 'Security & ELV', 'CCTV Camera', 'Hikvision 5MP IP camera DS-2CD3156G2-IS (3rd floor)', 'Hikvision', 'DS-2CD3156G2-IS', 'L23894808', 6844.00, 'IAC-HO-3F', DATE '2024-09-05', DATE '2024-09-20', '2425K1CEB0589', 'IACPF/2024-25/021'),
  (191, 6, 8, 'Security & ELV', 'CCTV Camera', 'Hikvision 5MP IP camera DS-2CD3156G2-IS (3rd floor)', 'Hikvision', 'DS-2CD3156G2-IS', 'L23894804', 6844.00, 'IAC-HO-3F', DATE '2024-09-05', DATE '2024-09-20', '2425K1CEB0589', 'IACPF/2024-25/021'),
  (191, 7, 8, 'IT Hardware', 'External Storage', 'Seagate 4TB surveillance hard disk (in the 3rd floor NVR)', 'Seagate', 'HDD 4TB', 'ZW62A49D', 8555.00, 'IAC-HO-3F', DATE '2024-09-05', DATE '2024-09-20', '2425K1CEB0589', 'IACPF/2024-25/021'),
  (191, 8, 8, 'IT Hardware', 'External Storage', 'Seagate 4TB surveillance hard disk (in the 3rd floor NVR)', 'Seagate', 'HDD 4TB', 'ZW62AM8D', 8555.00, 'IAC-HO-3F', DATE '2024-09-05', DATE '2024-09-20', '2425K1CEB0589', 'IACPF/2024-25/021'),
  -- Row 232: 3rd floor, 3 cameras at 5,200 + GST = 6,136.
  (232, 1, 3, 'Security & ELV', 'CCTV Camera', 'Hikvision 5MP IP camera DS-2CD3151G0-I (3rd floor)', 'Hikvision', 'DS-2CD3151G0-I', 'FA1838462', 6136.00, 'IAC-HO-3F', DATE '2024-10-28', DATE '2024-11-08', '2425K1CEB0785', 'IACPF/2024-25/045'),
  (232, 2, 3, 'Security & ELV', 'CCTV Camera', 'Hikvision 5MP IP camera DS-2CD3151G0-I (3rd floor)', 'Hikvision', 'DS-2CD3151G0-I', 'FA1838268', 6136.00, 'IAC-HO-3F', DATE '2024-10-28', DATE '2024-11-08', '2425K1CEB0785', 'IACPF/2024-25/045'),
  (232, 3, 3, 'Security & ELV', 'CCTV Camera', 'Hikvision 5MP IP camera DS-2CD3151G0-I (3rd floor)', 'Hikvision', 'DS-2CD3151G0-I', 'J47901375', 6136.00, 'IAC-HO-3F', DATE '2024-10-28', DATE '2024-11-08', '2425K1CEB0785', 'IACPF/2024-25/045');
-- Devices per bill, counted from the list above.
UPDATE unit SET units = (SELECT count(*) FROM unit u2 WHERE u2.row = unit.row);

-- Every bill must add up to its finance register value.
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT u.row, sum(u.cost) AS total, v.reg FROM unit u
             JOIN (VALUES (119, 31742.00), (191, 63803.00), (232, 18408.00)) v(row, reg) ON v.row = u.row
            GROUP BY u.row, v.reg LOOP
    IF abs(r.total - r.reg) > 0.5 THEN
      RAISE EXCEPTION 'Row %: devices add up to % but the register says %.', r.row, r.total, r.reg;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM locations WHERE code IN ('IAC-HO-2F', 'IAC-HO-3F') AND active HAVING count(*) = 2) THEN
    RAISE EXCEPTION 'Locations IAC-HO-2F / IAC-HO-3F are missing.';
  END IF;
END $$;

-- Unit 1 takes over the combined asset already in the software for that register row (if any).
UPDATE unit SET action = 'convert', asset_id = a.id, asset_code = a.asset_code
  FROM assets a
 WHERE unit.unit = 1 AND a.removed_at IS NULL
   AND coalesce(a.legacy_metadata->'financeRegister'->>'row', a.legacy_metadata->'fixedAssetRegister'->>'row') = unit.row::text
   AND coalesce(a.legacy_metadata->'financeRegister'->>'unit', '1') = '1';
-- Never twice: a device whose serial is already on another asset is skipped.
UPDATE unit SET action = 'exists', asset_code = a.asset_code
  FROM assets a
 WHERE unit.action IS NULL AND length(unit.serial) >= 6
   AND regexp_replace(lower(a.serial_number), '[^a-z0-9]', '', 'g') = regexp_replace(lower(unit.serial), '[^a-z0-9]', '', 'g');
UPDATE unit SET action = 'new' WHERE action IS NULL;

-- The combined asset becomes the first device: its own type, serial, cost and location.
UPDATE assets a SET
  category = u.category, asset_type = u.asset_type, description = u.description,
  manufacturer = u.manufacturer, model = u.model, serial_number = u.serial,
  purchase_cost = u.cost,
  residual_value = CASE WHEN a.residual_value > u.cost THEN NULL ELSE a.residual_value END,
  purchase_date = u.bought, capitalisation_date = u.capitalised,
  invoice_number = u.bill, supplier = 'CRM Enterprise Business Pvt. Ltd.',
  location_id = (SELECT id FROM locations WHERE code = u.location_code),
  remarks = concat_ws(' ', nullif(btrim(a.remarks), ''),
    format('Split %s: register row %s (bill %s, PO %s) was one combined asset of %s; now one asset per device (%s devices). Cost = bill price + 18%% GST.',
           to_char(now(), 'DD-MM-YYYY'), u.row, u.bill, u.po, a.purchase_cost, u.units)),
  legacy_metadata = coalesce(a.legacy_metadata, '{}'::jsonb)
    || jsonb_build_object('financeRegister', coalesce(a.legacy_metadata->'financeRegister', jsonb_build_object('row', u.row))
         || jsonb_build_object('row', u.row, 'unit', 1, 'units', u.units, 'bill', u.bill, 'po', u.po))
    || jsonb_build_object('splitFromCombined', jsonb_build_object('previousCost', a.purchase_cost, 'previousDescription', a.description, 'at', now())),
  version = a.version + 1, updated_at = now()
  FROM unit u WHERE u.action = 'convert' AND a.id = u.asset_id;

-- The other devices: new assets numbered from the IT counter.
SELECT pg_advisory_xact_lock(hashtextextended('iac-asset-sequence', 0));
DO $$ DECLARE u record; nxt bigint; prefix text; acode text; tid uuid; aid uuid; parent record; BEGIN
  SELECT id INTO tid FROM teams WHERE code = 'IT';
  FOR u IN SELECT * FROM unit WHERE action = 'new' ORDER BY row, unit LOOP
    -- Same finance standing as the combined asset it came from; row 232 waits for Finance.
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
      'INR', u.bill, 'CRM Enterprise Business Pvt. Ltd.', u.capitalised,
      coalesce(parent.finance_pending, true), coalesce(parent.finance_status, 'PENDING'),
      format('From the finance register (row %s), bill %s, PO %s: device %s of %s. Cost = bill price + 18%% GST. Condition not physically checked.',
             u.row, u.bill, u.po, u.unit, u.units),
      jsonb_build_object('financeRegister', jsonb_build_object('source', 'CCTV bills 2024', 'row', u.row, 'unit', u.unit,
        'units', u.units, 'bill', u.bill, 'po', u.po, 'party', 'CRM Enterprise Business Pvt. Ltd.', 'unitCost', u.cost)),
      (SELECT id FROM importer))
    RETURNING id INTO aid;
    UPDATE unit SET asset_id = aid, asset_code = acode WHERE row = u.row AND unit = u.unit;
  END LOOP;
END $$;

INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', u.asset_id,
       CASE WHEN u.action = 'new' THEN 'ASSET_CREATED' ELSE 'ASSET_UPDATED' END,
       jsonb_build_object('source', 'CCTV bills 2024', 'registerRow', u.row, 'unit', u.unit, 'bill', u.bill,
                          'serial', u.serial, 'assetCode', u.asset_code), gen_random_uuid()
  FROM unit u WHERE u.action IN ('new', 'convert');
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'import', NULL, 'REGISTER_IMPORTED', jsonb_build_object('tag', 'cctv-bills-2024',
  'converted', (SELECT count(*) FROM unit WHERE action = 'convert'), 'created', (SELECT count(*) FROM unit WHERE action = 'new'),
  'alreadyThere', (SELECT count(*) FROM unit WHERE action = 'exists')), gen_random_uuid();

DO $$ DECLARE r record; BEGIN
  RAISE NOTICE 'Combined assets split: %, devices added: %, already there (skipped): %',
    (SELECT count(*) FROM unit WHERE action = 'convert'), (SELECT count(*) FROM unit WHERE action = 'new'),
    (SELECT count(*) FROM unit WHERE action = 'exists');
  FOR r IN SELECT * FROM unit ORDER BY row, unit LOOP
    RAISE NOTICE 'row % #% % % % % %', r.row, r.unit, rpad(r.action, 7), r.asset_code, r.serial, r.cost, r.description;
  END LOOP;
END $$;
COMMIT;

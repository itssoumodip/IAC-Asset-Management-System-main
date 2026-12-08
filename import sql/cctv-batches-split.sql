
-- Split the combined CCTV assets into one asset per camera (finance register quantities).
--
--   Register row 66   bill 2223K1CEB0709  24-01-2023  Sirakol Site Office   7 cameras  53,489.03
--                     (incl. hard disk, box, connectors; the register lists the 7 serial numbers)
--   Register row 289  bills 2425K1CEB0944/0946/1000/1030  23-12-2024  Sirakol site  22 cameras  5,63,104.08
--   Register row 293  bill 2425K1CEB1288  19-03-2025  34,998.92 - the same 22 cameras (decided 03-12-2026):
--                     its cost is added to row 289's cameras and its combined asset (IAC-IT-000297 or
--                     whatever code it has) is removed from the register as merged (record kept).
--                     22 cameras x 27,186.50 = 5,98,103.00 = 5,63,104.08 + 34,998.92.
--
-- The combined asset (today "7 x CCTV Camera" / "22 x CCTV Camera") keeps its Asset ID and history
-- and becomes camera 1; cameras 2..N are added. Cost = total / N, rounded to paise; camera 1 takes
-- the rounding difference, so each row still adds up exactly to its register value. Residual value
-- and any depreciation schedules are shared out the same way. Same location, dates, bill, supplier,
-- team and finance status as the combined asset. Sends NO notifications. Refuses to run twice;
-- a row that is already split (has camera 2) is skipped.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL iac.strict_links = 'on';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM audit_events WHERE action = 'REGISTER_IMPORTED' AND changes->>'tag' = 'cctv-batches-split') THEN
    RAISE EXCEPTION 'The CCTV batches (cctv-batches-split) were already split.';
  END IF;
END $$;
CREATE TEMP TABLE importer ON COMMIT DROP AS
  SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code = 'SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;

CREATE TEMP TABLE batch (row int PRIMARY KEY, units int, serials text[], description text, merge_row int) ON COMMIT DROP;
INSERT INTO batch VALUES
  (66, 7,
   -- As written in the register (K46457674 and K6457669 may be typos of K69457674 / K69457669).
   ARRAY['K69457668', 'K69457667', 'K46457674', 'K69457677', 'K69457672', 'K6457669', 'K69457680'],
   'CCTV camera, Sirakol Site Office (incl. share of hard disk, box and connectors)', NULL),
  (289, 22, NULL, 'CCTV camera, Sirakol site', 293);

-- A row whose cost belongs to another row's cameras (293 -> 289): its live combined asset.
CREATE TEMP TABLE merged ON COMMIT DROP AS
SELECT b.row AS into_row, m.id, m.asset_code, m.purchase_cost, m.invoice_number, m.legacy_metadata->'financeRegister'->>'row' AS row
  FROM batch b
  JOIN assets m ON m.removed_at IS NULL AND b.merge_row IS NOT NULL
   AND m.legacy_metadata->'financeRegister'->>'row' = b.merge_row::text;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM merged LOOP
    IF EXISTS (SELECT 1 FROM assignments s WHERE s.asset_id = r.id AND s.ended_at IS NULL) THEN
      RAISE EXCEPTION 'Row %: % has a holder; merge it by hand.', r.row, r.asset_code;
    END IF;
    IF EXISTS (SELECT 1 FROM depreciation_schedules d WHERE d.asset_id = r.id) THEN
      RAISE EXCEPTION 'Row %: % has depreciation schedules; merge it by hand.', r.row, r.asset_code;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM merged GROUP BY into_row ORDER BY 1 DESC LIMIT 1) > 1 THEN
    RAISE EXCEPTION 'More than one live asset for a merged row: check by hand.';
  END IF;
END $$;

-- The combined asset for each row: live, register row = batch row, not yet split.
-- Its total includes the merged row's cost.
CREATE TEMP TABLE parent ON COMMIT DROP AS
SELECT b.row, b.units, b.serials, b.description, a.id, a.asset_code,
       a.purchase_cost + coalesce((SELECT sum(m.purchase_cost) FROM merged m WHERE m.into_row = b.row), 0) AS total,
       a.residual_value,
       concat_ws(', ', nullif(btrim(a.invoice_number), ''),
         (SELECT string_agg(m.invoice_number, ', ') FROM merged m WHERE m.into_row = b.row)) AS bills
  FROM batch b
  JOIN assets a ON a.removed_at IS NULL
   AND a.legacy_metadata->'financeRegister'->>'row' = b.row::text
   AND coalesce(a.legacy_metadata->'financeRegister'->>'unit', '1') = '1'
 WHERE NOT EXISTS (SELECT 1 FROM assets x WHERE x.removed_at IS NULL
                     AND x.legacy_metadata->'financeRegister'->>'row' = b.row::text
                     AND coalesce(x.legacy_metadata->'financeRegister'->>'unit', '1') <> '1');
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT b.row FROM batch b WHERE NOT EXISTS (SELECT 1 FROM parent p WHERE p.row = b.row) LOOP
    RAISE NOTICE 'Row %: no combined asset to split (already split, or not in the software) - skipped.', r.row;
  END LOOP;
  FOR r IN SELECT p.row, p.asset_code FROM parent p
            WHERE EXISTS (SELECT 1 FROM assignments s WHERE s.asset_id = p.id AND s.ended_at IS NULL) LOOP
    RAISE EXCEPTION 'Row %: % has a holder; split it by hand.', r.row, r.asset_code;
  END LOOP;
  FOR r IN SELECT p.row, p.asset_code FROM parent p WHERE p.total IS NULL OR p.total <= 0 LOOP
    RAISE EXCEPTION 'Row %: % has no purchase cost to share out.', r.row, r.asset_code;
  END LOOP;
END $$;

-- One line per camera with its cost; camera 1 takes the rounding difference.
CREATE TEMP TABLE unit ON COMMIT DROP AS
SELECT p.row, g.n AS unit, p.units, p.id AS parent_id, p.asset_code AS parent_code, p.total, p.bills,
       p.serials[g.n] AS serial,
       format('%s (camera %s of %s)', p.description, g.n, p.units) AS description,
       CASE WHEN g.n = 1 THEN p.total - (p.units - 1) * floor(p.total * 100 / p.units) / 100
            ELSE floor(p.total * 100 / p.units) / 100 END AS cost,
       NULL::uuid AS asset_id, NULL::text AS asset_code
  FROM parent p CROSS JOIN LATERAL generate_series(1, p.units) AS g(n);
UPDATE unit SET asset_id = parent_id, asset_code = parent_code WHERE unit = 1;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT row, sum(cost) AS s, max(total) AS t FROM unit GROUP BY row LOOP
    IF r.s <> r.t THEN RAISE EXCEPTION 'Row %: cameras add up to % but the asset says %.', r.row, r.s, r.t; END IF;
  END LOOP;
END $$;

-- Cameras 2..N: copies of the combined asset with their own serial and cost.
SELECT pg_advisory_xact_lock(hashtextextended('iac-asset-sequence', 0));
DO $$ DECLARE u record; a record; nxt bigint; prefix text; acode text; aid uuid; BEGIN
  FOR u IN SELECT * FROM unit WHERE unit > 1 ORDER BY row, unit LOOP
    SELECT * INTO a FROM assets WHERE id = u.parent_id;
    SELECT k.next_value, t.asset_code_prefix INTO nxt, prefix FROM team_asset_counters k JOIN teams t ON t.id = k.team_id
     WHERE k.team_id = a.owning_team_id FOR UPDATE OF k;
    LOOP acode := 'IAC-' || prefix || '-' || lpad(nxt::text, 6, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM assets WHERE asset_code = acode); nxt := nxt + 1; END LOOP;
    UPDATE team_asset_counters SET next_value = nxt + 1 WHERE team_id = a.owning_team_id;
    INSERT INTO assets(asset_code, category, asset_type, description, manufacturer, model, serial_number,
      ownership_type, status, condition, risk_level, owning_team_id, department_id, location_id,
      purchase_date, capitalisation_date, purchase_cost, currency, residual_value, depreciation_method,
      useful_life_years, invoice_number, supplier, warranty_expiry, finance_pending, finance_status,
      remarks, legacy_metadata, created_by)
    VALUES (acode, a.category, a.asset_type, u.description, a.manufacturer, a.model, u.serial,
      a.ownership_type, a.status, a.condition, a.risk_level, a.owning_team_id, a.department_id, a.location_id,
      a.purchase_date, a.capitalisation_date, u.cost, a.currency,
      CASE WHEN a.residual_value IS NULL THEN NULL ELSE round(a.residual_value * u.cost / u.total, 2) END,
      a.depreciation_method, a.useful_life_years, nullif(u.bills, ''), a.supplier, a.warranty_expiry,
      a.finance_pending, a.finance_status,
      format('From the finance register (row %s): camera %s of %s, split from %s. Cost = %s / %s.',
             u.row, u.unit, u.units, u.parent_code, u.total, u.units),
      jsonb_build_object('financeRegister',
        coalesce(a.legacy_metadata->'financeRegister', '{}'::jsonb)
          || jsonb_build_object('unit', u.unit, 'units', u.units, 'unitCost', u.cost, 'splitFrom', u.parent_code)),
      (SELECT id FROM importer))
    RETURNING id INTO aid;
    UPDATE unit SET asset_id = aid, asset_code = acode WHERE row = u.row AND unit = u.unit;
  END LOOP;
END $$;

-- Depreciation schedules (if any): each camera gets its share; the combined asset keeps camera 1's share.
INSERT INTO depreciation_schedules(asset_id, financial_year_start, method, rate, purchase_cost, opening_value,
  depreciation_charge, closing_value, accumulated_depreciation)
SELECT u.asset_id, d.financial_year_start, d.method, d.rate,
       round(d.purchase_cost * u.cost / u.total, 2), round(d.opening_value * u.cost / u.total, 2),
       round(d.depreciation_charge * u.cost / u.total, 2), round(d.closing_value * u.cost / u.total, 2),
       round(d.accumulated_depreciation * u.cost / u.total, 2)
  FROM unit u JOIN depreciation_schedules d ON d.asset_id = u.parent_id
 WHERE u.unit > 1;
UPDATE depreciation_schedules d SET
  purchase_cost = round(d.purchase_cost * u.cost / u.total, 2), opening_value = round(d.opening_value * u.cost / u.total, 2),
  depreciation_charge = round(d.depreciation_charge * u.cost / u.total, 2), closing_value = round(d.closing_value * u.cost / u.total, 2),
  accumulated_depreciation = round(d.accumulated_depreciation * u.cost / u.total, 2)
  FROM unit u WHERE u.unit = 1 AND d.asset_id = u.parent_id;

-- The combined asset becomes camera 1.
UPDATE assets a SET
  description = u.description, serial_number = coalesce(u.serial, a.serial_number), purchase_cost = u.cost,
  invoice_number = coalesce(nullif(u.bills, ''), a.invoice_number),
  residual_value = CASE WHEN a.residual_value IS NULL THEN NULL ELSE round(a.residual_value * u.cost / u.total, 2) END,
  remarks = concat_ws(' ', nullif(btrim(a.remarks), ''),
    format('Split %s: was one combined asset for %s cameras (%s); now camera 1 of %s.',
           to_char(now(), 'DD-MM-YYYY'), u.units, u.total, u.units)),
  legacy_metadata = coalesce(a.legacy_metadata, '{}'::jsonb)
    || jsonb_build_object('financeRegister', coalesce(a.legacy_metadata->'financeRegister', '{}'::jsonb)
         || jsonb_build_object('unit', 1, 'units', u.units, 'unitCost', u.cost))
    || jsonb_build_object('splitFromCombined', jsonb_build_object('previousCost', a.purchase_cost,
         'previousDescription', a.description, 'at', now())),
  version = a.version + 1, updated_at = now()
  FROM unit u WHERE u.unit = 1 AND a.id = u.parent_id;

-- The merged row's combined asset: its cost now sits in the cameras, so it leaves the register
-- (soft remove: record and history kept, can be restored). Only when its target row was split.
UPDATE assets a SET removed_at = now(), removed_by = (SELECT id FROM importer),
  removed_reason = format('Merged into register row %s: bill %s is part of the same %s cameras (%s and %s to %s); its %s is included in their cost.',
                          m.into_row, coalesce(m.invoice_number, '-'), p.units, p.asset_code,
                          (SELECT min(asset_code) FROM unit WHERE row = m.into_row AND unit > 1),
                          (SELECT max(asset_code) FROM unit WHERE row = m.into_row AND unit > 1),
                          m.purchase_cost),
  version = a.version + 1, updated_at = now()
  FROM merged m JOIN parent p ON p.row = m.into_row
 WHERE a.id = m.id;
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', m.id, 'ASSET_UPDATED',
       jsonb_build_object('source', 'CCTV batch split', 'registerRow', m.row, 'mergedInto', m.into_row,
                          'assetCode', m.asset_code, 'note', 'Removed: cost merged into the split cameras'), gen_random_uuid()
  FROM merged m JOIN parent p ON p.row = m.into_row;

INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', u.asset_id,
       CASE WHEN u.unit = 1 THEN 'ASSET_UPDATED' ELSE 'ASSET_CREATED' END,
       jsonb_build_object('source', 'CCTV batch split', 'registerRow', u.row, 'unit', u.unit, 'units', u.units,
                          'assetCode', u.asset_code, 'cost', u.cost), gen_random_uuid()
  FROM unit u;
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'import', NULL, 'REGISTER_IMPORTED', jsonb_build_object('tag', 'cctv-batches-split',
  'rows', (SELECT count(*) FROM parent), 'created', (SELECT count(*) FROM unit WHERE unit > 1)), gen_random_uuid();

DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT row, count(*) AS n, round(sum(cost), 2) AS s, max(parent_code) AS first_code,
                  min(asset_code) FILTER (WHERE unit > 1) AS from_code, max(asset_code) FILTER (WHERE unit > 1) AS to_code
             FROM unit GROUP BY row ORDER BY row LOOP
    RAISE NOTICE 'Row %: % cameras, total %: % (camera 1) and % to %', r.row, r.n, r.s, r.first_code, r.from_code, r.to_code;
  END LOOP;
  FOR r IN SELECT asset_code, row, into_row FROM merged LOOP
    RAISE NOTICE 'Row %: % removed, its cost merged into row %', r.row, r.asset_code, r.into_row;
  END LOOP;
END $$;
COMMIT;

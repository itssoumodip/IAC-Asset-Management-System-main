-- CCTV cameras at their camera price only; the rest of each bill as one "CCTV system" asset.
-- Run AFTER cctv-batches-split.sql (the cameras must already be one asset each).
--
--   Register row 289 (+293 merged)  22 Sirakol cameras     total 5,98,103.00
--     camera price 6,844 (5,800 + GST): ESTIMATED from CRM Enterprise bill 2425K1CEB0589
--     (Sep 2024, Hikvision 5MP DS-2CD3156G2-IS), same vendor; the Sirakol bills
--     2425K1CEB0944/0946/1000/1030/1288 were not available.
--     22 x 6,844 = 1,50,568; system (NVR, hard disks, cabling, poles, installation) = 4,47,535.00
--   Register row 66  7 Sirakol Site Office cameras  total 53,489.03
--     camera price 3,127 (2,650 + GST): ESTIMATED from CRM Enterprise bill 2324K1CEB0806
--     (Hikvision 2MP DS-2CD3321G0-I; same "K" serial format); bill 2223K1CEB0709 not available.
--     7 x 3,127 = 21,889; system (hard disk, recorder box, connectors, installation) = 31,600.03
--
-- Each register row still adds up to its register value. Same location, dates, bills, supplier,
-- team and finance status as the cameras. Sends NO notifications. Refuses to run twice; stops
-- (changing nothing) if a row is not split as expected or any camera has depreciation schedules.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL iac.strict_links = 'on';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM audit_events WHERE action = 'REGISTER_IMPORTED' AND changes->>'tag' = 'cctv-camera-price-fix') THEN
    RAISE EXCEPTION 'The CCTV camera prices (cctv-camera-price-fix) were already fixed.';
  END IF;
END $$;
CREATE TEMP TABLE importer ON COMMIT DROP AS
  SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code = 'SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;

CREATE TEMP TABLE fix (row int PRIMARY KEY, cameras int, camera_price numeric, source text, system_description text) ON COMMIT DROP;
INSERT INTO fix VALUES
  (289, 22, 6844.00, 'estimated from CRM Enterprise bill 2425K1CEB0589 (Hikvision 5MP DS-2CD3156G2-IS, 5,800 + GST); replace with the price on the Sirakol bills when found',
   'Sirakol CCTV system: NVR, hard disks, cabling, poles and installation for the 22 cameras'),
  (66, 7, 3127.00, 'estimated from CRM Enterprise bill 2324K1CEB0806 (Hikvision 2MP DS-2CD3321G0-I, 2,650 + GST); replace with the price on bill 2223K1CEB0709 when found',
   'Sirakol Site Office CCTV system: hard disk, recorder box, connectors and installation for the 7 cameras');

-- The cameras of each row (live, one per unit).
CREATE TEMP TABLE cam ON COMMIT DROP AS
SELECT f.row, a.id, a.asset_code, a.purchase_cost, a.residual_value,
       (a.legacy_metadata->'financeRegister'->>'unit')::int AS unit
  FROM fix f JOIN assets a ON a.removed_at IS NULL
   AND a.legacy_metadata->'financeRegister'->>'row' = f.row::text
   AND a.asset_type = 'CCTV Camera';
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT f.row, f.cameras, count(c.id) AS n FROM fix f LEFT JOIN cam c ON c.row = f.row GROUP BY f.row, f.cameras LOOP
    IF r.n <> r.cameras THEN
      RAISE EXCEPTION 'Row %: expected % camera assets, found %. Run cctv-batches-split.sql first, or check by hand.', r.row, r.cameras, r.n;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM cam c JOIN depreciation_schedules d ON d.asset_id = c.id) THEN
    RAISE EXCEPTION 'Some cameras have depreciation schedules; fix their prices by hand.';
  END IF;
  IF EXISTS (SELECT 1 FROM fix f JOIN assets a ON a.removed_at IS NULL
              AND a.legacy_metadata->'financeRegister'->>'row' = f.row::text AND a.asset_type <> 'CCTV Camera') THEN
    RAISE EXCEPTION 'A row already has a non-camera asset (system asset made before?): check by hand.';
  END IF;
END $$;

CREATE TEMP TABLE total ON COMMIT DROP AS
SELECT c.row, sum(c.purchase_cost) AS total, f.cameras * f.camera_price AS cameras_total,
       sum(c.purchase_cost) - f.cameras * f.camera_price AS system_cost,
       (array_agg(c.id ORDER BY c.unit))[1] AS first_id
  FROM cam c JOIN fix f ON f.row = c.row GROUP BY c.row, f.cameras, f.camera_price;
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM total WHERE system_cost <= 0 LOOP
    RAISE EXCEPTION 'Row %: camera prices (%) would be more than the register total (%).', r.row, r.cameras_total, r.total;
  END LOOP;
END $$;

-- The system asset: a copy of camera 1 with the rest of the bill.
SELECT pg_advisory_xact_lock(hashtextextended('iac-asset-sequence', 0));
CREATE TEMP TABLE made (row int, asset_id uuid, asset_code text, cost numeric) ON COMMIT DROP;
DO $$ DECLARE t record; a record; f record; nxt bigint; prefix text; acode text; aid uuid; BEGIN
  FOR t IN SELECT * FROM total ORDER BY row LOOP
    SELECT * INTO a FROM assets WHERE id = t.first_id;
    SELECT * INTO f FROM fix WHERE row = t.row;
    SELECT k.next_value, tm.asset_code_prefix INTO nxt, prefix FROM team_asset_counters k JOIN teams tm ON tm.id = k.team_id
     WHERE k.team_id = a.owning_team_id FOR UPDATE OF k;
    LOOP acode := 'IAC-' || prefix || '-' || lpad(nxt::text, 6, '0');
      EXIT WHEN NOT EXISTS (SELECT 1 FROM assets WHERE asset_code = acode); nxt := nxt + 1; END LOOP;
    UPDATE team_asset_counters SET next_value = nxt + 1 WHERE team_id = a.owning_team_id;
    INSERT INTO assets(asset_code, category, asset_type, description, ownership_type, status, condition, risk_level,
      owning_team_id, department_id, location_id, purchase_date, capitalisation_date, purchase_cost, currency,
      residual_value, depreciation_method, useful_life_years, invoice_number, supplier, finance_pending, finance_status,
      remarks, legacy_metadata, created_by)
    VALUES (acode, a.category, 'NVR / DVR', f.system_description, a.ownership_type, a.status, a.condition, a.risk_level,
      a.owning_team_id, a.department_id, a.location_id, a.purchase_date, a.capitalisation_date, t.system_cost, a.currency,
      CASE WHEN a.residual_value IS NULL THEN NULL ELSE round(a.residual_value * t.system_cost / a.purchase_cost / f.cameras, 2) END,
      a.depreciation_method, a.useful_life_years, a.invoice_number, a.supplier, a.finance_pending, a.finance_status,
      format('From the finance register (row %s): everything on the bill except the %s cameras (register total %s minus %s x %s). Camera price %s.',
             t.row, f.cameras, t.total, f.cameras, f.camera_price, f.source),
      jsonb_build_object('financeRegister', coalesce(a.legacy_metadata->'financeRegister', '{}'::jsonb)
        || jsonb_build_object('unit', 'system', 'unitCost', t.system_cost, 'cameraPrice', f.camera_price, 'cameraPriceEstimated', true)),
      (SELECT id FROM importer))
    RETURNING id INTO aid;
    INSERT INTO made VALUES (t.row, aid, acode, t.system_cost);
  END LOOP;
END $$;

-- Cameras: their camera price only.
UPDATE assets a SET
  purchase_cost = f.camera_price,
  residual_value = CASE WHEN a.residual_value IS NULL THEN NULL ELSE round(a.residual_value * f.camera_price / a.purchase_cost, 2) END,
  remarks = concat_ws(' ', nullif(btrim(a.remarks), ''),
    format('Price corrected %s: camera only, %s (was %s, a share of the whole CCTV bill); the rest of the bill is %s. Camera price %s.',
           to_char(now(), 'DD-MM-YYYY'), f.camera_price, a.purchase_cost, m.asset_code, f.source)),
  legacy_metadata = jsonb_set(coalesce(a.legacy_metadata, '{}'::jsonb), '{financeRegister}',
    coalesce(a.legacy_metadata->'financeRegister', '{}'::jsonb)
      || jsonb_build_object('unitCost', f.camera_price, 'cameraPriceEstimated', true, 'systemAsset', m.asset_code)),
  version = a.version + 1, updated_at = now()
  FROM cam c JOIN fix f ON f.row = c.row JOIN made m ON m.row = c.row
 WHERE a.id = c.id;

DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT t.row, t.total, (SELECT sum(purchase_cost) FROM assets a WHERE a.removed_at IS NULL
             AND a.legacy_metadata->'financeRegister'->>'row' = t.row::text) AS now_total FROM total t LOOP
    IF r.now_total <> r.total THEN RAISE EXCEPTION 'Row %: total is now % but was %.', r.row, r.now_total, r.total; END IF;
  END LOOP;
END $$;

INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', c.id, 'ASSET_UPDATED',
       jsonb_build_object('source', 'CCTV camera price fix', 'registerRow', c.row, 'assetCode', c.asset_code,
                          'purchaseCost', jsonb_build_object('from', c.purchase_cost, 'to', f.camera_price)), gen_random_uuid()
  FROM cam c JOIN fix f ON f.row = c.row;
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', m.asset_id, 'ASSET_CREATED',
       jsonb_build_object('source', 'CCTV camera price fix', 'registerRow', m.row, 'assetCode', m.asset_code, 'cost', m.cost), gen_random_uuid()
  FROM made m;
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'import', NULL, 'REGISTER_IMPORTED',
       jsonb_build_object('tag', 'cctv-camera-price-fix', 'rows', (SELECT count(*) FROM made)), gen_random_uuid();

DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT t.row, f.cameras, f.camera_price, m.asset_code, m.cost, t.total
             FROM total t JOIN fix f ON f.row = t.row JOIN made m ON m.row = t.row ORDER BY t.row LOOP
    RAISE NOTICE 'Row %: % cameras at % each; % CCTV system % ; total %', r.row, r.cameras, r.camera_price, r.asset_code, r.cost, r.total;
  END LOOP;
END $$;
COMMIT;

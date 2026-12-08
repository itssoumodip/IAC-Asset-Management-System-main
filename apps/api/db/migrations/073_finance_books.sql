BEGIN;

-- Finance dashboard: two depreciation books (spec docs/superpowers/specs/2026-12-07-finance-dashboard-design.md).
-- Companies Act 2013 Schedule II stays in depreciation_schedules (per asset). The Income Tax Act book is kept
-- per block of assets in it_block_years. Every rate and life seeded here is a starting value for Finance to
-- confirm (finance_confirmations), not tax advice.

ALTER TABLE assets
  ADD COLUMN IF NOT EXISTS disposal_proceeds numeric(14,2) CHECK (disposal_proceeds >= 0),
  ADD COLUMN IF NOT EXISTS it_block_code text;

CREATE TABLE it_blocks (
  code text PRIMARY KEY,
  label text NOT NULL,
  rate_percent numeric(5,2) NOT NULL CHECK (rate_percent BETWEEN 0 AND 100),
  active boolean NOT NULL DEFAULT true,
  notes text,
  version int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO it_blocks(code, label, rate_percent) VALUES
  ('BUILDING_RES', 'Buildings, mainly residential', 5),
  ('BUILDING', 'Buildings, other', 10),
  ('FURNITURE', 'Furniture and fittings, including electrical fittings', 10),
  ('PLANT_MACHINERY', 'Plant and machinery, general', 15),
  ('MOTOR_CAR', 'Motor cars (not used in a hire business)', 15),
  ('COMPUTERS', 'Computers, including computer software', 40),
  ('INTANGIBLES', 'Know-how, patents, copyrights, licences', 25),
  ('NO_DEPRECIATION', 'Land, and anything not depreciable', 0);

ALTER TABLE assets
  ADD CONSTRAINT assets_it_block_code_fkey FOREIGN KEY (it_block_code) REFERENCES it_blocks(code);

CREATE TABLE it_block_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_code text NOT NULL,
  asset_type text,
  block_code text NOT NULL REFERENCES it_blocks(code),
  version int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX it_block_mappings_scope ON it_block_mappings(category_code, coalesce(asset_type, ''));

CREATE TABLE companies_act_classes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_code text NOT NULL,
  asset_type text,
  schedule_ii_entry text NOT NULL,
  useful_life_years numeric(5,2) CHECK (useful_life_years IS NULL OR useful_life_years > 0),
  residual_percent numeric(5,2) NOT NULL DEFAULT 5 CHECK (residual_percent BETWEEN 0 AND 100),
  calculation_type text NOT NULL CHECK (calculation_type IN ('SLM', 'WDV', 'NONE')),
  version int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX companies_act_classes_scope ON companies_act_classes(category_code, coalesce(asset_type, ''));

-- Category-level defaults for every category in use or in the catalogue.
CREATE TEMP TABLE finance_category_seed ON COMMIT DROP AS
SELECT DISTINCT code FROM (
  SELECT code FROM reference_values WHERE kind = 'CATEGORY'
  UNION SELECT category FROM assets
  UNION SELECT 'Land & Building'
) c WHERE code IS NOT NULL AND btrim(code) <> '';

INSERT INTO it_block_mappings(category_code, block_code)
SELECT code, CASE
    WHEN code IN ('IT Hardware', 'Software License') THEN 'COMPUTERS'
    WHEN code = 'Furniture' THEN 'FURNITURE'
    WHEN code = 'Vehicle' THEN 'MOTOR_CAR'
    WHEN code = 'Land & Building' THEN 'BUILDING'
    ELSE 'PLANT_MACHINERY' END
FROM finance_category_seed;

INSERT INTO companies_act_classes(category_code, schedule_ii_entry, useful_life_years, calculation_type)
SELECT s.code,
       coalesce(v.entry, 'Plant and machinery, general'),
       coalesce(v.life, 15),
       coalesce(v.method, 'WDV')
FROM finance_category_seed s
LEFT JOIN (VALUES
    ('IT Hardware', 'Computers, end-user devices', 3::numeric, 'WDV'),
    ('Office Equipment', 'Office equipment', 5, 'WDV'),
    ('Audio Visual', 'Office equipment', 5, 'WDV'),
    ('Furniture', 'Furniture and fittings, general', 10, 'WDV'),
    ('Electrical Equipment', 'Electrical installations and equipment', 10, 'WDV'),
    ('Security & ELV', 'Electrical installations and equipment', 10, 'WDV'),
    ('Clinical/Therapy Equipment', 'Plant and machinery, medical', 13, 'WDV'),
    ('Medical & First Aid', 'Plant and machinery, medical', 13, 'WDV'),
    ('Vehicle', 'Motor cars (not hire business)', 8, 'WDV'),
    ('Land & Building', 'Buildings other than factory (RCC)', 60, 'WDV'),
    ('Software License', 'Not in Schedule II (intangible, AS 26)', 3, 'SLM')
  ) v(category, entry, life, method) ON v.category = s.code;

-- Subcategory rows, for the subcategories that exist under these categories.
CREATE TEMP TABLE finance_type_seed ON COMMIT DROP AS
SELECT DISTINCT category, asset_type FROM (
  SELECT category, asset_type FROM assets
  UNION SELECT 'IT Hardware', code FROM reference_values WHERE kind = 'ASSET_TYPE' AND code IN ('Laptop', 'Desktop', 'Networking')
) t WHERE asset_type IS NOT NULL AND btrim(asset_type) <> '';

INSERT INTO companies_act_classes(category_code, asset_type, schedule_ii_entry, useful_life_years, calculation_type)
SELECT category, asset_type, x.entry, x.life, x.method FROM finance_type_seed
CROSS JOIN LATERAL (SELECT
    CASE WHEN category = 'IT Hardware' AND asset_type ~* '(server|switch|router|firewall|network|nas|storage)' THEN 'Computers, servers and networks'
         WHEN category = 'IT Hardware' AND asset_type ~* '(laptop|desktop)' THEN 'Computers, end-user devices'
         WHEN category = 'Vehicle' AND asset_type ~* '(scooter|bike|motor ?cycle|two.?wheeler)' THEN 'Motor cycles, scooters'
         WHEN category = 'Vehicle' AND asset_type ~* '(car|suv|van)' THEN 'Motor cars (not hire business)'
         WHEN category = 'Land & Building' AND asset_type ~* 'land' THEN 'Land (not depreciated)'
         WHEN category = 'Land & Building' AND asset_type ~* 'build' THEN 'Buildings other than factory (RCC)'
    END AS entry,
    CASE WHEN category = 'IT Hardware' AND asset_type ~* '(server|switch|router|firewall|network|nas|storage)' THEN 6
         WHEN category = 'IT Hardware' AND asset_type ~* '(laptop|desktop)' THEN 3
         WHEN category = 'Vehicle' AND asset_type ~* '(scooter|bike|motor ?cycle|two.?wheeler)' THEN 10
         WHEN category = 'Vehicle' AND asset_type ~* '(car|suv|van)' THEN 8
         WHEN category = 'Land & Building' AND asset_type ~* 'land' THEN NULL
         WHEN category = 'Land & Building' AND asset_type ~* 'build' THEN 60
    END::numeric AS life,
    CASE WHEN category = 'Land & Building' AND asset_type ~* 'land' THEN 'NONE' ELSE 'WDV' END AS method
) x
WHERE x.entry IS NOT NULL
ON CONFLICT DO NOTHING;

INSERT INTO it_block_mappings(category_code, asset_type, block_code)
SELECT category, asset_type, 'NO_DEPRECIATION' FROM finance_type_seed
WHERE category = 'Land & Building' AND asset_type ~* 'land'
ON CONFLICT DO NOTHING;

CREATE TABLE it_block_years (
  block_code text NOT NULL REFERENCES it_blocks(code),
  financial_year_start int NOT NULL,
  opening_wdv numeric(14,2) NOT NULL CHECK (opening_wdv >= 0),
  additions_full numeric(14,2),
  additions_half numeric(14,2),
  sale_proceeds numeric(14,2),
  depreciation numeric(14,2),
  closing_wdv numeric(14,2),
  possible_gain numeric(14,2),
  source text NOT NULL CHECK (source IN ('OPENING_ENTRY', 'CALCULATED')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (block_code, financial_year_start)
);

CREATE TABLE depreciation_years (
  book text NOT NULL CHECK (book IN ('COMPANIES', 'INCOME_TAX')),
  financial_year_start int NOT NULL,
  status text NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  closed_by uuid REFERENCES users(id),
  closed_at timestamptz,
  reason text,
  PRIMARY KEY (book, financial_year_start)
);

CREATE TABLE finance_confirmations (
  item text PRIMARY KEY,
  confirmed_by uuid REFERENCES users(id),
  confirmed_at timestamptz,
  note text
);
INSERT INTO finance_confirmations(item) VALUES
  ('ENTITY_STATUS'), ('IT_RATES'), ('SCHEDULE_II_LIVES'), ('HALF_RATE_COUNTING'),
  ('WDV_BELOW_RESIDUAL'), ('IT_OPENING_WDV');

-- A closed financial year cannot change: neither its Schedule II rows nor its Income Tax block rows.
CREATE FUNCTION finance_closed_year_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  book_name text := TG_ARGV[0];
  fy int;
BEGIN
  FOR fy IN SELECT unnest(ARRAY[
      CASE WHEN TG_OP <> 'INSERT' THEN OLD.financial_year_start END,
      CASE WHEN TG_OP <> 'DELETE' THEN NEW.financial_year_start END]) LOOP
    IF fy IS NOT NULL AND EXISTS (
      SELECT 1 FROM depreciation_years
       WHERE book = book_name AND financial_year_start = fy AND status = 'CLOSED') THEN
      RAISE EXCEPTION 'Financial year % is closed for %', fy, book_name USING ERRCODE = 'P0001';
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

CREATE TRIGGER depreciation_schedules_closed_year
  BEFORE INSERT OR UPDATE OR DELETE ON depreciation_schedules
  FOR EACH ROW EXECUTE FUNCTION finance_closed_year_guard('COMPANIES');
CREATE TRIGGER it_block_years_closed_year
  BEFORE INSERT OR UPDATE OR DELETE ON it_block_years
  FOR EACH ROW EXECUTE FUNCTION finance_closed_year_guard('INCOME_TAX');

COMMIT;

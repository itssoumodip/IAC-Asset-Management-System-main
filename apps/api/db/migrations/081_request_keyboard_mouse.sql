-- Requests list: a combined "Keyboard & Mouse" left requesters unsure what they were asking for.
-- Add Keyboard and Mouse as their own subcategories (same category, teams and custody rule as the
-- combined one) and hide the combined one from the request list only. It stays for existing
-- assets and inventory, and requests that already name it can still be resent.
BEGIN;

ALTER TABLE asset_type_policies ADD COLUMN requestable boolean NOT NULL DEFAULT true;

INSERT INTO reference_values(kind, code, label)
VALUES ('ASSET_TYPE', 'Keyboard', 'Keyboard'), ('ASSET_TYPE', 'Mouse', 'Mouse')
ON CONFLICT (kind, code) DO NOTHING;

INSERT INTO asset_type_policies(asset_type_code, requires_custodian, category_code, owning_team_id, handling_team_id)
SELECT n.code, coalesce(p.requires_custodian, true), coalesce(p.category_code, 'IT Hardware'),
       coalesce(p.owning_team_id, cp.handling_team_id), coalesce(p.handling_team_id, cp.handling_team_id)
  FROM (VALUES ('Keyboard'), ('Mouse')) AS n(code)
  LEFT JOIN asset_type_policies p ON p.asset_type_code = 'Keyboard & Mouse'
  LEFT JOIN category_policies cp ON cp.category_code = coalesce(p.category_code, 'IT Hardware')
ON CONFLICT (asset_type_code) DO NOTHING;

UPDATE asset_type_policies SET requestable = false WHERE asset_type_code = 'Keyboard & Mouse';

COMMIT;

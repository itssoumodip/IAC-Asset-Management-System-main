BEGIN;

-- Migration 004 filled this list only from methods already recorded on assets, so where none had
-- been recorded the Disposal method box offered nothing but "Not set". Give it the usual choices.
-- A list someone has already set up is left as it is; Super Admin can edit it in Master data.
INSERT INTO reference_values(kind, code, label)
SELECT 'DISPOSAL_METHOD', v.name, v.name
FROM (VALUES
  ('Sold'),
  ('Scrapped'),
  ('E-waste recycler'),
  ('Donated'),
  ('Exchanged / buy-back'),
  ('Returned to vendor'),
  ('Written off (lost or stolen)')
) AS v(name)
WHERE NOT EXISTS (SELECT 1 FROM reference_values WHERE kind = 'DISPOSAL_METHOD' AND active)
ON CONFLICT (kind, code) DO NOTHING;

COMMIT;

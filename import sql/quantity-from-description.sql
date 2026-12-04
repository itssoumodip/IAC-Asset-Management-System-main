-- Admin / Projects records imported as one record per batch carry the batch size in their
-- description ("Chair And Tables (qty 61)"). Put it in the quantity column (migration 066).
-- Safe to run any number of times: only records still at quantity 1 are changed.
-- Run after the rest-of-register import (far-2026-27-rest-import.sql), once the app is deployed.
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE importer ON COMMIT DROP AS
  SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code = 'SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;
CREATE TEMP TABLE changed ON COMMIT DROP AS
SELECT a.id, a.asset_code, (regexp_match(a.description, '\(qty (\d+)\)'))[1]::int AS quantity
  FROM assets a JOIN teams t ON t.id = a.owning_team_id
 WHERE t.code IN ('ADM', 'PRJ') AND a.quantity = 1 AND a.description ~ '\(qty \d+\)';
DELETE FROM changed WHERE quantity NOT BETWEEN 2 AND 1000000;
UPDATE assets a SET quantity = c.quantity, version = a.version + 1, updated_at = now()
  FROM changed c WHERE a.id = c.id;
INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', c.id, 'ASSET_UPDATED',
       jsonb_build_object('source', 'Quantity from description', 'assetCode', c.asset_code,
                          'quantity', jsonb_build_object('from', 1, 'to', c.quantity)), gen_random_uuid()
  FROM changed c;
DO $$ BEGIN RAISE NOTICE 'Quantity set from the description on % records', (SELECT count(*) FROM changed); END $$;
COMMIT;

-- Register row 383 (CCTV, 12,272, bought 24-08-2025) is in the software twice:
--   IAC-IT-000299  one combined "CCTV Camera" from the register import: no supplier, location or holder
--   IAC-IT-000215..218  the 4 CP Plus cameras (Optima Infotech, 24-08-2025): 3,009+3,009+3,127+3,127 = 12,272
-- (Row 384, the 5th CP Plus camera at 3,009, is already linked to IAC-IT-000214.)
-- Fix: link the 4 real cameras to row 383 (units 1-4) and REMOVE IAC-IT-000299 from the register
-- (soft remove: record and history kept, can be restored). Nothing is deleted. No notifications.
-- Every condition is checked first; if production differs, it stops and changes nothing.
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE importer ON COMMIT DROP AS
  SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code = 'SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;
CREATE TEMP TABLE cam (unit int, asset_code text PRIMARY KEY) ON COMMIT DROP;
INSERT INTO cam VALUES (1, 'IAC-IT-000215'), (2, 'IAC-IT-000216'), (3, 'IAC-IT-000217'), (4, 'IAC-IT-000218');

DO $$ DECLARE dup record; BEGIN
  SELECT a.* INTO dup FROM assets a WHERE a.asset_code = 'IAC-IT-000299';
  IF dup.id IS NULL OR dup.removed_at IS NOT NULL THEN
    RAISE EXCEPTION 'IAC-IT-000299 is not a live asset here: nothing to fix.';
  END IF;
  IF dup.legacy_metadata->'financeRegister'->>'row' IS DISTINCT FROM '383' OR abs(dup.purchase_cost - 12272) > 1 THEN
    RAISE EXCEPTION 'IAC-IT-000299 is not register row 383 at 12,272 here: check by hand.';
  END IF;
  IF EXISTS (SELECT 1 FROM assignments s WHERE s.asset_id = dup.id AND s.ended_at IS NULL) THEN
    RAISE EXCEPTION 'IAC-IT-000299 has a holder: check by hand.';
  END IF;
  IF (SELECT count(*) FROM assets a JOIN cam c ON c.asset_code = a.asset_code
       WHERE a.removed_at IS NULL AND a.purchase_date = DATE '2025-08-24' AND a.legacy_metadata->'financeRegister' IS NULL) <> 4 THEN
    RAISE EXCEPTION 'IAC-IT-000215..218 are not the 4 unlinked live cameras of 24-08-2025 here: check by hand.';
  END IF;
  IF (SELECT sum(a.purchase_cost) FROM assets a JOIN cam c ON c.asset_code = a.asset_code) <> 12272 THEN
    RAISE EXCEPTION 'IAC-IT-000215..218 do not add up to 12,272 here: check by hand.';
  END IF;
END $$;

UPDATE assets a SET
  legacy_metadata = coalesce(a.legacy_metadata, '{}'::jsonb) || jsonb_build_object('financeRegister',
    jsonb_build_object('row', 383, 'unit', c.unit, 'units', 4, 'item', 'CCTV Camera', 'unitCost', a.purchase_cost,
                       'purchaseDate', '2025-08-24', 'capitalised', '2025-09-03')),
  capitalisation_date = coalesce(a.capitalisation_date, DATE '2025-09-03'),
  version = a.version + 1, updated_at = now()
  FROM cam c WHERE c.asset_code = a.asset_code;

UPDATE assets SET removed_at = now(), removed_by = (SELECT id FROM importer),
  removed_reason = 'Duplicate of register row 383: the same 4 CP Plus cameras are IAC-IT-000215 to IAC-IT-000218 (12,272 in total).',
  version = version + 1, updated_at = now()
 WHERE asset_code = 'IAC-IT-000299';

INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'asset', a.id, 'ASSET_UPDATED',
       jsonb_build_object('source', 'CCTV duplicate fix', 'registerRow', 383, 'assetCode', a.asset_code,
                          'note', CASE WHEN a.asset_code = 'IAC-IT-000299' THEN 'Removed as a duplicate of IAC-IT-000215..218'
                                       ELSE 'Linked to register row 383' END), gen_random_uuid()
  FROM assets a WHERE a.asset_code IN ('IAC-IT-000215', 'IAC-IT-000216', 'IAC-IT-000217', 'IAC-IT-000218', 'IAC-IT-000299');
DO $$ BEGIN RAISE NOTICE 'Row 383: IAC-IT-000215..218 linked, IAC-IT-000299 removed as a duplicate.'; END $$;
COMMIT;

-- STEP 1 of the Admin / Projects redo: REMOVE ONLY. Nothing is added back here.
-- Run admin-projects-redo.sql afterwards to add the register's Admin / Projects rows again properly
-- (it finds nothing left to remove and just adds).
--
-- Removes the Admin / Projects records the fixed asset register import created, but ONLY those
-- nobody has touched since: no holder, ticket, photo, label print, change request, verification,
-- kit or any other record pointing at it, and no history apart from the import itself (and the
-- quantity fill). Anything touched is KEPT and listed, so no one's work is lost.
-- Records added by hand (not from the register) are never touched.
-- Sends NO notifications.
--
-- DRY RUN BY DEFAULT: shows what would be removed, then rolls back (changes nothing):
--   $P < "import sql/admin-projects-remove.sql"
-- To really remove (take a backup first: removal can only be undone from the backup):
--   $P -v apply=1 < "import sql/admin-projects-remove.sql"
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL iac.strict_links = 'on';
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM audit_events WHERE action = 'FAR_IMPORTED' AND changes->>'tag' = '2026-27-redo') THEN
    RAISE EXCEPTION 'The Admin / Projects items were already redone (2026-27-redo); nothing to remove.';
  END IF;
END $$;
CREATE TEMP TABLE importer ON COMMIT DROP AS
  SELECT ur.user_id AS id FROM user_roles ur WHERE ur.role_code='SUPER_ADMIN' ORDER BY ur.granted_at LIMIT 1;

-- The import's Admin / Projects records, and which of them were touched since.
CREATE TEMP TABLE old_import ON COMMIT DROP AS
SELECT a.id, a.asset_code, a.description, a.legacy_metadata->'fixedAssetRegister'->>'row' AS row, false AS touched, ''::text AS why
  FROM assets a JOIN teams t ON t.id = a.owning_team_id
 WHERE t.code IN ('ADM', 'PRJ')
   AND a.legacy_metadata->'fixedAssetRegister'->>'source' = 'Fixed asset register 2026-27';
-- Anything else pointing at the record (every foreign key to assets, found from the catalog).
DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT c.conrelid::regclass AS tbl, att.attname AS col
             FROM pg_constraint c JOIN pg_attribute att ON att.attrelid = c.conrelid AND att.attnum = ANY (c.conkey)
            WHERE c.contype = 'f' AND c.confrelid = 'assets'::regclass
              AND c.conrelid <> 'depreciation_schedules'::regclass LOOP
    EXECUTE format('UPDATE old_import o SET touched = true, why = why || %L
                     WHERE EXISTS (SELECT 1 FROM %s x WHERE x.%I = o.id)', r.tbl || ' ', r.tbl, r.col);
  END LOOP;
END $$;
-- History beyond the import itself (someone edited, assigned, verified it...).
UPDATE old_import o SET touched = true, why = why || 'history '
 WHERE EXISTS (SELECT 1 FROM audit_events e WHERE e.entity_type = 'asset' AND e.entity_id = o.id
                 AND coalesce(e.changes->>'source', '') NOT IN ('Fixed asset register 2026-27', 'Quantity from description'));

-- What will happen.
DO $$ DECLARE r record; BEGIN
  RAISE NOTICE 'Admin / Projects records from the register import: %', (SELECT count(*) FROM old_import);
  RAISE NOTICE '  to remove (untouched): %', (SELECT count(*) FROM old_import WHERE NOT touched);
  RAISE NOTICE '  to keep (someone used them): %', (SELECT count(*) FROM old_import WHERE touched);
  FOR r IN SELECT * FROM old_import WHERE touched ORDER BY asset_code LOOP
    RAISE NOTICE '  Kept % (register row %) %: %', r.asset_code, r.row, r.description, btrim(r.why);
  END LOOP;
  RAISE NOTICE 'Other Admin / Projects records (added by hand, never removed here): %',
    (SELECT count(*) FROM assets a JOIN teams t ON t.id = a.owning_team_id
      WHERE t.code IN ('ADM', 'PRJ') AND a.id NOT IN (SELECT id FROM old_import));
END $$;

INSERT INTO audit_events(actor_id, actor_kind, entity_type, entity_id, action, changes, request_id)
SELECT (SELECT id FROM importer), 'USER', 'import', NULL, 'ADMIN_PROJECTS_REMOVED', jsonb_build_object(
  'tag', '2026-27-remove', 'removed', (SELECT count(*) FROM old_import WHERE NOT touched),
  'assetCodes', (SELECT coalesce(jsonb_agg(asset_code ORDER BY asset_code), '[]'::jsonb) FROM old_import WHERE NOT touched),
  'reason', 'Removed before adding again properly: batch size in Quantity, names without (qty N)'), gen_random_uuid();
DELETE FROM depreciation_schedules d USING old_import o WHERE d.asset_id = o.id AND NOT o.touched;
DELETE FROM assets a USING old_import o WHERE a.id = o.id AND NOT o.touched;
-- Numbering restarts at 000001 when the records are added again (codes still in use are skipped).
UPDATE team_asset_counters k SET next_value = 1
  FROM teams t
 WHERE t.id = k.team_id AND t.code IN ('ADM', 'PRJ');

DO $$ BEGIN
  RAISE NOTICE 'Admin / Projects records left: %',
    (SELECT count(*) FROM assets a JOIN teams t ON t.id = a.owning_team_id WHERE t.code IN ('ADM', 'PRJ'));
END $$;

\if :{?apply}
COMMIT;
\echo 'REMOVED. Next: run admin-projects-redo.sql to add them back properly.'
\else
ROLLBACK;
\echo 'DRY RUN: nothing was changed. Run again with -v apply=1 to remove.'
\endif

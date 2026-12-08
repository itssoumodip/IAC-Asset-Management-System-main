BEGIN;

-- Finance dashboard follow-up (review of 073):
-- - Closing a year also stores assets with no charge (land, fully depreciated), so they are part of the
--   closed year instead of showing as missing from it: allow method NONE.
-- - Mark who wrote each Schedule II row. Rows written by closing a year are worked out again if a super
--   admin reopens that year; rows from the register import or the Run button (IMPORTED) always stand.
ALTER TABLE depreciation_schedules DROP CONSTRAINT IF EXISTS depreciation_schedules_method_check;
ALTER TABLE depreciation_schedules ADD CONSTRAINT depreciation_schedules_method_check
  CHECK (method IN ('SLM', 'WDV', 'NONE'));
ALTER TABLE depreciation_schedules
  ADD COLUMN source text NOT NULL DEFAULT 'IMPORTED' CHECK (source IN ('IMPORTED', 'CLOSING'));

COMMIT;

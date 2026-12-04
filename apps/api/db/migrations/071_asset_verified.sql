-- When an asset was last physically checked, by whom and how: a picture taken of it (PHOTO), a
-- verification cycle that found it (CYCLE), or someone marking it checked (MANUAL). Shown as the
-- Verified column in the catalog, so unchecked assets are easy to find.
ALTER TABLE assets
  ADD COLUMN last_verified_at timestamptz,
  ADD COLUMN last_verified_by uuid REFERENCES users(id),
  ADD COLUMN last_verified_how text CHECK (last_verified_how IS NULL OR last_verified_how IN ('PHOTO', 'CYCLE', 'MANUAL'));
CREATE INDEX assets_last_verified_idx ON assets(last_verified_at);

-- Start from what is already known: the newest picture of each asset, or the newest "found" in a
-- verification cycle, whichever is later.
WITH seen AS (
  SELECT asset_id, at, by_user, how FROM (
    SELECT p.asset_id, p.updated_at AS at, p.updated_by AS by_user, 'PHOTO' AS how FROM asset_photos p
    UNION ALL
    SELECT e.asset_id, e.created_at, e.created_by, 'PHOTO' FROM asset_extra_photos e
    UNION ALL
    SELECT v.asset_id, v.verified_at, v.verified_by, 'CYCLE' FROM verification_items v
     WHERE v.verification_status = 'FOUND' AND v.verified_at IS NOT NULL
  ) x
), latest AS (
  SELECT DISTINCT ON (asset_id) asset_id, at, by_user, how FROM seen ORDER BY asset_id, at DESC
)
UPDATE assets a SET last_verified_at = l.at, last_verified_by = l.by_user, last_verified_how = l.how
  FROM latest l WHERE l.asset_id = a.id;

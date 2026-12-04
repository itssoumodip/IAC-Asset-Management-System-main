-- Quantity on an asset record: Admin and Projects items (chairs, tables, books, kits) are recorded
-- as one record for a batch ("61 chairs"), not one record per piece. IT equipment stays at 1.
-- quantity_unit is optional ("m" for cable, "set", "kg"); empty means pieces.
ALTER TABLE assets
  ADD COLUMN quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 1000000),
  ADD COLUMN quantity_unit text CHECK (quantity_unit IS NULL OR length(quantity_unit) BETWEEN 1 AND 20);

-- Records already imported from the finance register carry the batch size in their description,
-- e.g. "Chair And Tables (qty 61)". Take it into the new column (Admin and Projects only).
UPDATE assets a
   SET quantity = (regexp_match(a.description, '\(qty (\d+)\)'))[1]::int
  FROM teams t
 WHERE t.id = a.owning_team_id
   AND t.code IN ('ADM', 'PRJ')
   AND a.description ~ '\(qty \d+\)'
   AND (regexp_match(a.description, '\(qty (\d+)\)'))[1]::int BETWEEN 1 AND 1000000;

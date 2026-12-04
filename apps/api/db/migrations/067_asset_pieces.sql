-- How many physical items a record stands for, for counts on dashboards, charts, inventory and
-- store: the quantity when it is counted in pieces (no unit, pcs, nos, set, units), otherwise 1
-- (1,253 m of cable is one item, not 1,253). Kept by the database, so it can never drift.
ALTER TABLE assets
  ADD COLUMN pieces integer GENERATED ALWAYS AS (
    CASE
      WHEN quantity_unit IS NULL
        OR lower(btrim(quantity_unit)) IN ('pc', 'pcs', 'piece', 'pieces', 'no', 'nos', 'number', 'numbers',
                                           'unit', 'units', 'set', 'sets', 'ea', 'each')
      THEN quantity
      ELSE 1
    END
  ) STORED;

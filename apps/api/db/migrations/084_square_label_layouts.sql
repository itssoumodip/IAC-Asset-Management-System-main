BEGIN;

-- Print labels offers four square sizes, but recording a square print was refused by this rule.
ALTER TABLE asset_label_prints DROP CONSTRAINT IF EXISTS asset_label_prints_layout_check;
ALTER TABLE asset_label_prints ADD CONSTRAINT asset_label_prints_layout_check
  CHECK (layout IN ('A4_40','A4_24','A4_14','THERMAL_50x25','A4_SQ_38','A4_SQ_50','THERMAL_40x40','THERMAL_50x50'));

COMMIT;

import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import type { Db } from './db';
import type { Actor } from './security';
import { insertObject, terminal } from './domain-helpers';

/** A record for several items can become one record per item; more than this stays a batch. */
export const MAX_SPLIT = 100;

/** Serial numbers in item order; an empty one is allowed and can be filled in later. */
export const serialNumbersInput = z.array(z.string().trim().max(200)).max(MAX_SPLIT).optional();
export const splitInput = z.object({ serialNumbers: serialNumbersInput }).strict();

/** An amount shared over n items in whole paise; the first item takes the rounding difference. */
export function shareAmount(total: string | number | null, n: number): (string | null)[] {
  if (total == null) return Array.from({ length: n }, () => null);
  const paise = Math.round(Number(total) * 100);
  const each = Math.floor(paise / n);
  return Array.from({ length: n }, (_, i) => ((i ? each : paise - each * (n - 1)) / 100).toFixed(2));
}

// Belongs to the one record, or is set again for the new ones.
const NOT_COPIED = new Set([
  'id', 'asset_code', 'serial_number', 'barcode', 'quantity', 'pieces', 'purchase_cost', 'residual_value',
  'import_row_id', 'legacy_metadata', 'parent_asset_id', 'created_by', 'created_at', 'updated_at', 'version', 'status',
]);

/**
 * Turns a locked asset row for N items into N records of one item each. The first keeps its Asset ID,
 * holder and history; the others get their own Asset IDs, the same details, and the invoices and
 * picture. The cost is shared out, so the total does not change. Items split off a record someone
 * holds start In Store, because only the first is known to be with that person.
 */
export async function splitAsset(
  db: Db,
  c: PoolClient,
  actor: Actor,
  asset: any,
  serials: string[] | undefined,
  nextCode: () => Promise<string>,
) {
  const n = Number(asset.quantity);
  if (n < 2) throw new ConflictException('This record is already a single item');
  if (Number(asset.pieces) !== n)
    throw new ConflictException(`This record is measured in ${asset.quantity_unit}, not counted in items`);
  if (n > MAX_SPLIT) throw new ConflictException(`A record can be split into at most ${MAX_SPLIT} items`);
  if (asset.removed_at || terminal.has(asset.status))
    throw new ConflictException('This asset is no longer in use, so it cannot be split');
  if (serials && serials.length > n) throw new UnprocessableEntityException('There are more serial numbers than items');
  const given = (serials ?? []).filter(Boolean).map((s) => s.toLowerCase());
  if (new Set(given).size !== given.length)
    throw new UnprocessableEntityException('Each item needs its own serial number; one is entered twice');
  const [kit] = await db.query(
    'SELECT 1 FROM assets WHERE (id=$1 AND parent_asset_id IS NOT NULL) OR parent_asset_id=$1 LIMIT 1',
    [asset.id],
    c,
  );
  if (kit) throw new ConflictException('This asset is part of a kit; detach it first');
  // A closed year holds this record's full value; splitting it would change figures already closed.
  const [closed] = await db.query(
    `SELECT 1 FROM depreciation_schedules s JOIN depreciation_years y
        ON y.financial_year_start=s.financial_year_start AND y.status='CLOSED'
      WHERE s.asset_id=$1 LIMIT 1`,
    [asset.id],
    c,
  );
  if (closed)
    throw new ConflictException('Finance has closed a year that includes this record, so it cannot be split');
  const [held] = await db.query('SELECT 1 FROM assignments WHERE asset_id=$1 AND ended_at IS NULL', [asset.id], c);
  const costs = shareAmount(asset.purchase_cost, n);
  const residuals = shareAmount(asset.residual_value, n);
  const [first] = await db.query(
    `UPDATE assets SET quantity=1,purchase_cost=$2,residual_value=$3,serial_number=$4,version=version+1,updated_at=now()
      WHERE id=$1 RETURNING *`,
    [asset.id, costs[0], residuals[0], serials ? serials[0] || null : asset.serial_number],
    c,
  );
  const copy = Object.fromEntries(Object.entries(asset).filter(([key]) => !NOT_COPIED.has(key)));
  const items = [first];
  for (let i = 1; i < n; i++) {
    const created = await insertObject(
      db,
      'assets',
      {
        ...copy,
        asset_code: await nextCode(),
        serial_number: serials?.[i] || null,
        quantity: 1,
        purchase_cost: costs[i],
        residual_value: residuals[i],
        status: held ? 'In Store' : asset.status,
        created_by: actor.id,
      },
      c,
    );
    await db.query(
      `INSERT INTO invoice_assets(invoice_id,asset_id,linked_by)
       SELECT invoice_id,$2,$3 FROM invoice_assets WHERE asset_id=$1`,
      [asset.id, created.id, actor.id],
      c,
    );
    await db.query(
      `INSERT INTO asset_photos(asset_id,content,mime_type,sha256,updated_by)
       SELECT $2,content,mime_type,sha256,$3 FROM asset_photos WHERE asset_id=$1`,
      [asset.id, created.id, actor.id],
      c,
    );
    await db.audit(c, actor, 'asset', created.id, 'ASSET_CREATED', {
      assetCode: created.asset_code,
      splitFrom: asset.asset_code,
    });
    items.push(created);
  }
  await db.audit(c, actor, 'asset', asset.id, 'ASSET_SPLIT', { into: items.map((item) => item.asset_code) });
  return items as any[];
}

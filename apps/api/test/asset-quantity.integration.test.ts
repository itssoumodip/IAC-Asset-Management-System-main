import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/main';
import { Db } from '../src/db';
import { DomainService } from '../src/domain';
import { configuration } from '../src/config';
import type { AuthRequest } from '../src/security';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Asset quantity integration requires a database name ending _test');
const tag = `qty-${randomUUID()}`;

describe('asset quantity and room-kept In Use', { skip: !connection, concurrency: false }, () => {
  let app: INestApplication, db: Db, domain: DomainService;
  let admin: any, locationId: string;
  const refs = {
    CATEGORY: `${tag} category`,
    ROOM_TYPE: `${tag} chair`,
    PERSONAL_TYPE: `${tag} laptop`,
    OWNERSHIP: `${tag} ownership`,
    CONDITION: `${tag} condition`,
    RISK: `${tag} risk`,
  };
  const req = (user: any) =>
    ({
      user,
      get: (name: string) => (name.toLowerCase() === 'idempotency-key' ? randomUUID() : undefined),
    }) as AuthRequest;
  const base = (assetType: string, extra: Record<string, unknown> = {}) => ({
    category: refs.CATEGORY,
    assetType,
    description: `${tag} synthetic`,
    ownershipType: refs.OWNERSHIP,
    status: 'In Store',
    condition: refs.CONDITION,
    riskLevel: refs.RISK,
    locationId,
    amcApplies: false,
    ...extra,
  });

  before(async () => {
    process.env.DATABASE_URL = connection;
    app = await createApp();
    db = app.get(Db);
    domain = app.get(DomainService);
    admin = { id: randomUUID(), email: `${tag}@example.org`, displayName: `${tag} Admin`, roles: ['SUPER_ADMIN'] };
    await db.query(
      `INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version,mfa_enrolled_at)
       VALUES($1,$2,$3,'ACTIVE',now(),now(),$4,now())`,
      [admin.id, admin.email, admin.displayName, configuration().noticeVersion],
    );
    await db.query("INSERT INTO user_roles(user_id,role_code) VALUES($1,'SUPER_ADMIN')", [admin.id]);
    for (const [kind, code] of [
      ['CATEGORY', refs.CATEGORY],
      ['ASSET_TYPE', refs.ROOM_TYPE],
      ['ASSET_TYPE', refs.PERSONAL_TYPE],
      ['OWNERSHIP', refs.OWNERSHIP],
      ['CONDITION', refs.CONDITION],
      ['RISK', refs.RISK],
    ])
      await db.query('INSERT INTO reference_values(kind,code,label) VALUES($1,$2,$2)', [kind, code]);
    // A chair is kept in a room (no holder needed); a laptop needs a holder.
    await db.query(
      `INSERT INTO asset_type_policies(asset_type_code,requires_custodian) VALUES($1,false),($2,true)`,
      [refs.ROOM_TYPE, refs.PERSONAL_TYPE],
    );
    const [location] = await db.query(
      `INSERT INTO locations(code,name,level,site) VALUES($1,$1,'SITE',$1) RETURNING id`,
      [`${tag}-site`],
    );
    locationId = location.id;
  });

  after(async () => {
    await app?.close();
  });

  it('records a batch with its quantity and unit', async () => {
    const before: any = await domain.dashboard(req(admin));
    const asset: any = await domain.createAsset(req(admin), base(refs.ROOM_TYPE, { quantity: 61, quantityUnit: 'pcs' }));
    assert.equal(asset.quantity, 61);
    assert.equal(asset.quantityUnit, 'pcs');
    // The catalog's cards and its total count pieces, as the dashboards do, and say how many records hold them.
    const after: any = await domain.dashboard(req(admin));
    assert.deepEqual([after.assets.total - before.assets.total, after.assets.records - before.assets.records], [61, 1]);
    assert.equal(after.unknownCounts.warrantyExpiry - before.unknownCounts.warrantyExpiry, 61, 'no warranty date on any of them');
    const listed: any = await domain.assets(req(admin), { asset: asset.assetCode });
    assert.deepEqual([listed.totalPieces, listed.totalCount], [61, 1]);
    const single: any = await domain.createAsset(req(admin), base(refs.PERSONAL_TYPE));
    assert.equal(single.quantity, 1);
  });

  it('lets a room-kept item be In Use with nobody holding it, but not a personal one', async () => {
    const chairs: any = await domain.createAsset(req(admin), base(refs.ROOM_TYPE, { status: 'In Use', quantity: 10 }));
    assert.equal(chairs.status, 'In Use');
    await assert.rejects(
      domain.createAsset(req(admin), base(refs.PERSONAL_TYPE, { status: 'In Use' })),
      (error: any) => error.status === 409,
    );
  });

  it('makes one record per item when asked, sharing the cost', async () => {
    const mouse: any = await domain.createAsset(
      req(admin),
      base(refs.PERSONAL_TYPE, { quantity: 3, separate: true, serialNumbers: ['M-1', 'M-2'], purchaseCost: '1000.00' }),
    );
    assert.equal(mouse.splitItems.length, 3);
    const rows = await db.query(
      `SELECT asset_code,quantity,serial_number,purchase_cost::text AS cost,finance_status,status
         FROM assets WHERE id=ANY($1::uuid[]) ORDER BY asset_code`,
      [mouse.splitItems.map((i: any) => i.id)],
    );
    assert.equal(new Set(rows.map((r: any) => r.asset_code)).size, 3);
    assert.deepEqual(rows.map((r: any) => r.quantity), [1, 1, 1]);
    assert.deepEqual(rows.map((r: any) => r.serial_number), ['M-1', 'M-2', null]);
    assert.deepEqual(rows.map((r: any) => r.cost), ['333.34', '333.33', '333.33'], 'the total stays 1000');
    assert.deepEqual(rows.map((r: any) => r.finance_status), ['PENDING', 'PENDING', 'PENDING']);
  });

  it('splits an assigned record: the holder keeps one, the rest go to store', async () => {
    const pair: any = await domain.createAsset(req(admin), base(refs.PERSONAL_TYPE, { quantity: 2, serialNumber: 'P-1' }));
    await db.query('INSERT INTO assignments(asset_id,user_id,assigned_by) VALUES($1,$2,$2)', [pair.id, admin.id]);
    await db.query("UPDATE assets SET status='In Use' WHERE id=$1", [pair.id]);
    const [invoice] = await db.query(
      `INSERT INTO invoices(file,mime,size,sha256,original_name,uploaded_by)
       VALUES('x','application/pdf',1,$1,'mice.pdf',$2) RETURNING id`,
      [tag, admin.id],
    );
    await db.query('INSERT INTO invoice_assets(invoice_id,asset_id,linked_by) VALUES($1,$2,$3)', [invoice.id, pair.id, admin.id]);
    const at = (version: number) =>
      ({ user: admin, get: (name: string) => (name.toLowerCase() === 'if-match' ? `"${version}"` : randomUUID()) }) as AuthRequest;
    await assert.rejects(
      domain.splitRecord(at(pair.version), pair.id, { serialNumbers: ['same', 'SAME'] }),
      (error: any) => error.status === 422,
    );
    const done: any = await domain.splitRecord(at(pair.version), pair.id, { serialNumbers: ['P-1', 'P-2'] });
    assert.equal(done.quantity, 1);
    assert.equal(done.currentAssignment.userId, admin.id);
    const [other] = await db.query(
      `SELECT a.status,a.serial_number,(SELECT count(*)::int FROM invoice_assets i WHERE i.asset_id=a.id) AS invoices,
              (SELECT count(*)::int FROM assignments s WHERE s.asset_id=a.id) AS holders
         FROM assets a WHERE a.id=$1`,
      [done.splitItems[1].id],
    );
    assert.deepEqual({ ...other }, { status: 'In Store', serial_number: 'P-2', invoices: 1, holders: 0 });
    await assert.rejects(domain.splitRecord(at(done.version), pair.id, {}), (error: any) => error.status === 409);
  });

  it('does not split something measured, such as cable in metres', async () => {
    const cable: any = await domain.createAsset(req(admin), base(refs.ROOM_TYPE, { quantity: 50, quantityUnit: 'm' }));
    const match = { user: admin, get: () => `"${cable.version}"` } as unknown as AuthRequest;
    await assert.rejects(domain.splitRecord(match, cable.id, {}), /measured in m/);
  });

  it('lists the assets of a supplier, however the name is typed', async () => {
    const bought: any = await domain.createAsset(req(admin), base(refs.PERSONAL_TYPE, { supplier: `${tag} Traders Pvt. Ltd` }));
    const query = { user: admin, get: () => undefined } as unknown as AuthRequest;
    const found: any = await domain.assets(query, { supplier: `${tag.toUpperCase()} traders pvt ltd` });
    assert.deepEqual(found.items.map((a: any) => a.id), [bought.id]);
    const searched: any = await domain.assets(query, { q: `${tag} traders` });
    assert.deepEqual(searched.items.map((a: any) => a.id), [bought.id]);
  });

  it('refuses a quantity below 1', async () => {
    await assert.rejects(
      domain.createAsset(req(admin), base(refs.ROOM_TYPE, { quantity: 0 })),
      (error: any) => error.status === 422 || error.status === 400,
    );
  });
});

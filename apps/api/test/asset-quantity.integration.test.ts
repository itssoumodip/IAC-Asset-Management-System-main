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
    const asset: any = await domain.createAsset(req(admin), base(refs.ROOM_TYPE, { quantity: 61, quantityUnit: 'pcs' }));
    assert.equal(asset.quantity, 61);
    assert.equal(asset.quantityUnit, 'pcs');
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

  it('refuses a quantity below 1', async () => {
    await assert.rejects(
      domain.createAsset(req(admin), base(refs.ROOM_TYPE, { quantity: 0 })),
      (error: any) => error.status === 422 || error.status === 400,
    );
  });
});

import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import sharp from 'sharp';
import { createApp } from '../src/main';
import { Db } from '../src/db';
import { DomainService } from '../src/domain';
import { AssetExtraPhotoService } from '../src/asset-photos';
import { configuration } from '../src/config';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Asset verified integration requires a database name ending _test');
const tag = `verified-${randomUUID()}`;

/** A picture of an asset marks it verified; the catalog filters on it. */
describe('asset verified by photo', { skip: !connection, concurrency: false }, () => {
  let app: INestApplication, db: Db, domain: DomainService, photos: AssetExtraPhotoService;
  let admin: any, assetId: string, otherId: string;
  const req = (user: any) => ({ user, get: (n: string) => (n.toLowerCase() === 'idempotency-key' ? randomUUID() : undefined) }) as any;

  before(async () => {
    process.env.DATABASE_URL = connection;
    app = await createApp();
    db = app.get(Db);
    domain = app.get(DomainService);
    photos = app.get(AssetExtraPhotoService);
    admin = { id: randomUUID(), email: `${tag}@example.org`, displayName: `${tag} Admin`, roles: ['SUPER_ADMIN'], teams: [] };
    await db.query(
      `INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version,mfa_enrolled_at)
       VALUES($1,$2,$3,'ACTIVE',now(),now(),$4,now())`,
      [admin.id, admin.email, admin.displayName, configuration().noticeVersion],
    );
    await db.query("INSERT INTO user_roles(user_id,role_code) VALUES($1,'SUPER_ADMIN')", [admin.id]);
    for (const [kind, code] of [['CATEGORY', `${tag} c`], ['ASSET_TYPE', `${tag} t`], ['OWNERSHIP', `${tag} o`], ['CONDITION', `${tag} k`], ['RISK', `${tag} r`]])
      await db.query('INSERT INTO reference_values(kind,code,label) VALUES($1,$2,$2)', [kind, code]);
    const make = async () =>
      (await domain.createAsset(req(admin), {
        category: `${tag} c`, assetType: `${tag} t`, description: `${tag} item`, ownershipType: `${tag} o`,
        status: 'In Store', condition: `${tag} k`, riskLevel: `${tag} r`, amcApplies: false,
      })) as any;
    assetId = (await make()).id;
    otherId = (await make()).id;
  });
  after(async () => {
    await app?.close();
  });

  it('starts unchecked, and a picture marks it verified by that person', async () => {
    const [before] = await db.query('SELECT last_verified_at FROM assets WHERE id=$1', [assetId]);
    assert.equal(before.last_verified_at, null);
    const jpeg = await sharp({ create: { width: 32, height: 32, channels: 3, background: '#336699' } }).jpeg().toBuffer();
    await photos.add(req(admin), assetId, { dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}`, label: 'Front', reason: 'Stock check' });
    const [after] = await db.query('SELECT last_verified_at, last_verified_by, last_verified_how FROM assets WHERE id=$1', [assetId]);
    assert.ok(after.last_verified_at);
    assert.equal(after.last_verified_by, admin.id);
    assert.equal(after.last_verified_how, 'PHOTO');
  });

  it('filters the catalog by verified / never checked', async () => {
    const codes = async (verified: string) =>
      ((await domain.assets(req(admin), { q: tag, verified })) as any).items.map((a: any) => a.id);
    assert.deepEqual(await codes('yes'), [assetId]);
    assert.deepEqual(await codes('no'), [otherId]);
    assert.equal((await codes('yes,no')).length, 2);
    const listed = ((await domain.assets(req(admin), { q: tag, verified: 'yes' })) as any).items[0];
    assert.equal(listed.lastVerifiedHow, 'PHOTO');
  });
});

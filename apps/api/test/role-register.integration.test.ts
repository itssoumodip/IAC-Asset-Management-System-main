import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Db } from '../src/db';
import { DomainService } from '../src/domain';
import { InsightsService } from '../src/insights';
import { LocationsService } from '../src/locations';
import { PeopleService } from '../src/people';
import { StoreService } from '../src/store';
import { VendorService } from '../src/vendors';
import { buildAssetCsv } from '../src/export-jobs';
import { allocateAssetCode } from '../src/domain-assets';
import { ADM_TEAM_ID, IT_TEAM_ID } from './team-fixtures';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Role register integration requires a database ending _test');
const tag = `rolereg-${randomUUID()}`;
const actor = (roles: string[], teams: any[] = []): any => ({
  id: randomUUID(),
  email: `${tag}@example.org`,
  roles,
  teams,
});
const as = (user: any): any => ({ user });

/** What each role sees of the register: everyone's assets for register-wide jobs, never prices or
 *  staff names beyond what the job needs. */
describe('the asset register by role', { skip: !connection, concurrency: false }, () => {
  let db: Db, domain: DomainService;
  const admin = actor(['SUPER_ADMIN']);
  const holder = randomUUID();
  let locationId: string;
  let assetId: string;
  before(async () => {
    db = new Db();
    domain = new DomainService(db);
    for (const [id, name] of [
      [admin.id, `${tag} admin`],
      [holder, `${tag} holder`],
    ])
      await db.query(
        "INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version) VALUES($1,$2,$3,'ACTIVE',now(),now(),'1')",
        [id, `${id}@example.org`, name],
      );
    locationId = (
      await db.query("INSERT INTO locations(code,name,level) VALUES($1,$2,'SITE') RETURNING id", [
        `R${randomUUID().slice(0, 12)}`.toUpperCase(),
        `${tag} site`,
      ])
    )[0].id;
    await db.tx(async (c) => {
      const code = await allocateAssetCode(db, IT_TEAM_ID, c);
      const [asset] = await db.query(
        `INSERT INTO assets(asset_code,category,asset_type,description,ownership_type,status,condition,risk_level,owning_team_id,purchase_cost,purchase_date,supplier,location_id)
         VALUES($1,'IT Hardware','Laptop',$2,'Owned','In Use','Good','Low',$3,50000,current_date,$4,$5) RETURNING id`,
        [code, `${tag} laptop`, IT_TEAM_ID, `${tag} supplier`, locationId],
        c,
      );
      assetId = asset.id;
      await db.query(
        'INSERT INTO assignments(asset_id,user_id,assigned_by) VALUES($1,$2,$3)',
        [asset.id, holder, admin.id],
        c,
      );
    });
  });
  after(async () => db?.onModuleDestroy());

  const find = async (user: any, q = `${tag} laptop`) =>
    (await domain.assets(as(user), { q, limit: 50 })).items as any[];

  it('Store, Auditor, Insurer and Procurement find every asset; staff and a teamless Technician do not', async () => {
    for (const role of ['STORE', 'AUDITOR', 'INSURER', 'PROCUREMENT', 'FINANCE', 'EXECUTIVE'])
      assert.equal((await find(actor([role]))).length, 1, role);
    for (const role of ['EMPLOYEE', 'TECHNICIAN'])
      assert.equal((await find(actor([role]))).length, 0, role);
  });

  it('shows no price or supplier to Store, Auditor or Procurement', async () => {
    for (const role of ['STORE', 'AUDITOR', 'PROCUREMENT']) {
      const [row] = await find(actor([role]));
      assert.equal(row.purchaseCost ?? null, null, role);
      assert.equal(row.supplier ?? null, null, role);
    }
  });

  it('never tells an Insurer who holds an asset', async () => {
    const insurer = actor(['INSURER']);
    const [row] = await find(insurer);
    assert.ok(!JSON.stringify(row).includes(`${tag} holder`));
    assert.equal((await find(insurer, `${tag} holder`)).length, 0, 'searching a name finds nothing');
    assert.deepEqual(await new InsightsService(db).holders(as(insurer)), []);
    await assert.rejects(new LocationsService(db).assets(as(insurer), locationId, {}));
    const csv = await buildAssetCsv(db, insurer, { q: `${tag} laptop` } as any).catch(() => null);
    assert.ok(!csv || !JSON.stringify(csv).includes(`${tag} holder`));
  });

  it('counts handovers waiting for confirmation only among the assets a person may see', async () => {
    const pending = async (user: any) =>
      ((await domain.dashboard(as(user))) as any).assets.pendingAcknowledgements as number;
    const it = actor(['EMPLOYEE'], [{ teamId: IT_TEAM_ID, teamCode: 'IT', level: 'MEMBER' }]);
    const adm = actor(['EMPLOYEE'], [{ teamId: ADM_TEAM_ID, teamCode: 'ADM', level: 'MEMBER' }]);
    const before = [await pending(it), await pending(adm)];
    await db.query('UPDATE assignments SET ended_at=now() WHERE asset_id=$1', [assetId]);
    assert.deepEqual([await pending(it), await pending(adm)], [before[0]! - 1, before[1]]);
  });

  it('gives the store its stock numbers without the money', async () => {
    const store = new StoreService(db);
    assert.equal((await store.summary(as(actor(['STORE'])))).storeValue, null);
    assert.ok((await store.listStore(as(actor(['STORE'])))).items.every((l) => l.purchaseValue === null));
    assert.equal(typeof (await store.summary(as(admin))).storeValue, 'number');
  });

  it('keeps the assets bought from a vendor to people who may see suppliers', async () => {
    const vendors = new VendorService(db);
    assert.equal(((await vendors.list(as(actor(['PROCUREMENT'])), {})) as any).showsAssets, false);
    assert.equal(((await vendors.list(as(actor(['FINANCE'])), {})) as any).showsAssets, true);
  });

  it('lets Finance and Procurement pick our contact person for a vendor, but not an employee', async () => {
    const people = new PeopleService(db);
    for (const role of ['FINANCE', 'PROCUREMENT'])
      assert.ok(Array.isArray((await people.assignableAnywhere(as(actor([role])), {})).items), role);
    await assert.rejects(people.assignableAnywhere(as(actor(['EMPLOYEE'])), {}));
  });
});

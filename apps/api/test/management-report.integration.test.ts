import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/main';
import { Db } from '../src/db';
import { ManagementReportService } from '../src/management-report';
import { allocateAssetCode } from '../src/domain-assets';
import { IT_TEAM_ID } from './team-fixtures';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Management report integration requires a database name ending _test');
const tag = `mgmt-${randomUUID()}`;
const actor = (roles: string[]): any => ({
  user: { id: randomUUID(), email: `${tag}@example.org`, roles, teams: [] },
});

describe('management report', { skip: !connection, concurrency: false }, () => {
  let app: INestApplication, db: Db, service: ManagementReportService;
  const finance = actor(['FINANCE']);
  const executive = actor(['EXECUTIVE']);

  const asset = (status: string, extra = '') =>
    db.tx(async (c) => {
      const code = await allocateAssetCode(db, IT_TEAM_ID, c);
      const [row] = await db.query(
        `INSERT INTO assets(asset_code,category,asset_type,description,ownership_type,status,condition,risk_level,
                            owning_team_id,purchase_cost,created_at,removed_at,warranty_expiry)
         VALUES($1,'IT Hardware','Laptop',$2,'Owned',$3,'Good','Low',$4,1000,now()-interval '200 days',
                ${extra === 'removed' ? 'now()' : 'NULL'}, current_date + 30) RETURNING id`,
        [code, tag, status, IT_TEAM_ID],
        c,
      );
      return row.id as string;
    });

  before(async () => {
    process.env.DATABASE_URL = connection;
    app = await createApp();
    await app.init();
    db = app.get(Db);
    service = app.get(ManagementReportService);
    await db.query(
      `INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version)
       VALUES($1,$2,$3,'ACTIVE',now(),now(),'1')`,
      [finance.user.id, `${tag}@example.org`, tag],
    );
  });
  after(async () => app?.close());

  it('is only for Super Admin, Finance and Executive', async () => {
    await assert.rejects(service.report(actor(['EMPLOYEE'])), /permission/i);
    await assert.rejects(service.report(actor(['AUDITOR'])), /permission/i);
    assert.ok((await service.report(executive)).asOf);
  });

  it('counts idle stock, items held by leavers, and leaves removed and written-off assets out', async () => {
    const was = await service.report(finance);
    await asset('In Store');
    await asset('In Store', 'removed');
    await asset('Lost');
    const [left] = await db.query(
      "INSERT INTO users(email,display_name,state,left_at) VALUES($1,$2,'DIRECTORY',now()) RETURNING id",
      [`${tag}-left@example.org`, `${tag} left`],
    );
    await db.query('INSERT INTO assignments(asset_id,user_id,assigned_by) VALUES($1,$2,$3)', [
      await asset('Assigned'), left.id, finance.user.id,
    ]);
    const now = await service.report(finance);
    assert.equal(now.register.assets - was.register.assets, 2);
    assert.equal(now.savings.idle.count - was.savings.idle.count, 1);
    assert.equal(now.savings.idle.cost! - was.savings.idle.cost!, 1000);
    assert.equal(now.savings.leavers.count - was.savings.leavers.count, 1);
    assert.equal(now.cover.warranty - was.cover.warranty, 2);
    // Each figure opens a list of the same size, with the asset's details.
    const listed = async (list: string) => (await service.assets(finance, { list })).items;
    const leavers = await listed('leavers');
    assert.equal(leavers.length, now.savings.leavers.count);
    assert.equal(leavers.find((a) => a.description === tag)?.holder?.name, `${tag} left`);
    assert.ok((await listed('idle')).some((a) => a.description === tag && a.purchaseCost === 1000));
    assert.equal((await listed('warranty')).length, now.cover.warranty);
    for (const step of now.replacement.steps)
      assert.equal((await listed(`life${step.years}`)).length, step.count);
    await assert.rejects(service.assets(actor(['EMPLOYEE']), { list: 'idle' }), /permission/i);
  });

  it('forecasts dated plans and reports paid seats without a user', async () => {
    const was = await service.report(finance);
    await db.query(
      `INSERT INTO subscriptions(name,category,billing_cycle,cost,currency,status,renewal_date,seats_total,owning_team_id,created_by)
       VALUES($1,'AI tool','YEARLY',12000,'INR','ACTIVE',(now() AT TIME ZONE 'Asia/Kolkata')::date + 20,4,$2,$3)`,
      [tag, IT_TEAM_ID, finance.user.id],
    );
    const now = await service.report(finance);
    assert.equal(now.payments!.months.length, 12);
    assert.equal(Math.round(now.payments!.total - was.payments!.total), 12000);
    assert.equal(now.upcoming.count - was.upcoming.count, 1);
    assert.equal(now.savings.seats.seats - was.savings.seats.seats, 4);
    assert.equal(Math.round(now.savings.seats.yearly! - was.savings.seats.yearly!), 12000);
  });
});

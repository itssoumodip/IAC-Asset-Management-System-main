import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Db } from '../src/db';
import { SubscriptionInvoiceService } from '../src/subscription-invoices';
import { IT_TEAM_ID } from './team-fixtures';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Release fixes integration requires a database name ending _test');
const tag = `fix-${randomUUID()}`;
const person = (roles: string[], teams: any[] = []): any => ({
  id: randomUUID(), email: `${tag}@example.org`, roles, teams, requestId: randomUUID(),
});
const pdf = (extra: string) =>
  `data:application/pdf;base64,${Buffer.from(`%PDF-1.4\n% ${tag} ${extra}\n%%EOF\n`).toString('base64')}`;

describe('fixes from the release audit', { skip: !connection, concurrency: false }, () => {
  let db: Db;
  const it1 = person(['EMPLOYEE'], [{ teamId: IT_TEAM_ID, teamCode: 'IT', level: 'MEMBER' }]);
  const finance = person(['FINANCE']);

  before(async () => {
    db = new Db();
    for (const u of [it1, finance])
      await db.query(
        `INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version)
         VALUES($1,$2,$3,'ACTIVE',now(),now(),'1')`,
        [u.id, `${tag}-${u.id}@example.org`, tag],
      );
  });
  after(async () => db?.onModuleDestroy());

  it('moves the renewal date only when every seat has been billed', async () => {
    const service = new SubscriptionInvoiceService(db);
    const [plan] = await db.query(
      `INSERT INTO subscriptions(name,category,billing_cycle,cost,currency,status,start_date,renewal_date,owning_team_id,created_by)
       VALUES($1,'AI tool','YEARLY',2400,'INR','ACTIVE','2025-03-03','2026-03-03',$2,$3) RETURNING id`,
      [tag, IT_TEAM_ID, it1.id],
    );
    const renewal = async () =>
      (await db.query("SELECT to_char(renewal_date,'YYYY-MM-DD') AS day FROM subscriptions WHERE id=$1", [plan.id]))[0].day;
    const invoices: string[] = [];
    for (const u of [it1, finance]) {
      const [seat] = await db.query(
        'INSERT INTO subscription_assignments(subscription_id,user_id,assigned_by) VALUES($1,$2,$3) RETURNING id',
        [plan.id, u.id, it1.id],
      );
      const created = await service.upload({ user: it1 } as any, plan.id, {
        dataUrl: pdf(seat.id), fileName: 'seat.pdf', amount: 1200,
        periodStart: '2026-03-03', periodEnd: '2027-03-02', seatAssignmentId: seat.id,
      });
      invoices.push(created.id);
    }
    await service.approve({ user: finance } as any, invoices[0]!, { version: 1 });
    assert.equal(await renewal(), '2026-03-03', 'one of two seats is not enough');
    await service.approve({ user: finance } as any, invoices[1]!, { version: 1 });
    assert.equal(await renewal(), '2027-03-03');
  });

  it('offers disposal methods to choose from', async () => {
    const [row] = await db.query(
      "SELECT count(*)::int AS n FROM reference_values WHERE kind='DISPOSAL_METHOD' AND active",
    );
    assert.ok(row.n > 0);
  });
});

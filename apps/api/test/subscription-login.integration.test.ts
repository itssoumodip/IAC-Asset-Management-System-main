import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Db } from '../src/db';
import { SubscriptionService } from '../src/subscriptions';
import { IT_TEAM_ID } from './team-fixtures';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Subscription login integration requires a database ending _test');
const tag = `sublogin-${randomUUID().slice(0, 8)}`;
const person = (roles: string[], teams: any[] = []): any => ({ id: randomUUID(), email: `${tag}@example.org`, roles, teams, requestId: randomUUID() });

describe('subscription responsible person and login', { skip: !connection, concurrency: false }, () => {
  let db: Db, service: SubscriptionService;
  const itMember = person(['EMPLOYEE'], [{ teamId: IT_TEAM_ID, teamCode: 'IT', level: 'MEMBER' }]);
  const finance = person(['FINANCE']);
  const holder = person(['EMPLOYEE']);
  const stranger = person(['EMPLOYEE']);
  const secret = `S3cret-${randomUUID().slice(0, 6)}`;
  let subId = '';

  before(async () => {
    db = new Db();
    service = new SubscriptionService(db);
    for (const u of [itMember, finance, holder, stranger])
      await db.query(
        "INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version) VALUES($1,$2,$3,'ACTIVE',now(),now(),'1')",
        [u.id, `${tag}-${u.id}@example.org`, `${tag} ${u.id.slice(0, 4)}`],
      );
    const created = await service.create({ user: itMember } as any, {
      name: `${tag} Design tool`,
      category: 'AI tool',
      billingCycle: 'YEARLY',
      cost: 1000,
      responsibleUserId: holder.id,
      loginUsername: 'team@example.org',
      loginPassword: secret,
      userIds: [holder.id],
    });
    subId = created.id;
  });
  after(async () => db?.onModuleDestroy());

  it('stores the password encrypted and never sends it with the subscription', async () => {
    const [row] = await db.query('SELECT login_secret_ciphertext FROM subscriptions WHERE id=$1', [subId]);
    assert.ok(row.login_secret_ciphertext);
    assert.ok(!row.login_secret_ciphertext.includes(secret));
    const detail: any = await service.detail({ user: finance } as any, subId);
    assert.equal(detail.loginUsername, 'team@example.org');
    assert.equal(detail.hasLoginPassword, true);
    assert.equal(detail.responsible.userId, holder.id);
    assert.ok(!JSON.stringify(detail).includes(secret));
  });

  it('shows the password to the IT team and the people who use it, not to others', async () => {
    assert.equal((await service.login({ user: itMember } as any, subId)).password, secret);
    assert.equal((await service.login({ user: holder } as any, subId)).password, secret);
    await assert.rejects(service.login({ user: stranger } as any, subId), /people who use it/);
    await assert.rejects(service.login({ user: finance } as any, subId), /people who use it/);
    const [viewed] = await db.query(
      "SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action='SUBSCRIPTION_LOGIN_VIEWED'",
      [subId],
    );
    assert.equal(viewed.n, 2);
  });

  it('lists it on the holder’s own My subscriptions page, with who to ask and the login ID, never the password', async () => {
    const mine: any = await service.mine({ user: holder } as any);
    const item = mine.items.find((s: any) => s.id === subId);
    assert.ok(item);
    assert.equal(item.via, 'PERSON');
    assert.equal(item.responsible.id, holder.id);
    assert.equal(item.loginUsername, 'team@example.org');
    assert.equal(item.hasLoginPassword, true);
    assert.ok(!JSON.stringify(mine).includes(secret));
    const other: any = await service.mine({ user: stranger } as any);
    assert.ok(!other.items.some((s: any) => s.id === subId));
  });

  it('keeps the password when the box is left empty, and never writes it to the audit log', async () => {
    const detail: any = await service.detail({ user: itMember } as any, subId);
    await service.update({ user: itMember } as any, subId, {
      name: detail.name,
      category: detail.category,
      billingCycle: detail.billingCycle,
      cost: detail.cost,
      responsibleUserId: holder.id,
      loginUsername: 'team@example.org',
      version: detail.version,
    });
    assert.equal((await service.login({ user: itMember } as any, subId)).password, secret);
    const [leak] = await db.query(
      'SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND changes::text LIKE $2',
      [subId, `%${secret}%`],
    );
    assert.equal(leak.n, 0);
  });
});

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

describe('subscription logins, responsible person and who may open it', { skip: !connection, concurrency: false }, () => {
  let db: Db, service: SubscriptionService;
  const itMember = person(['EMPLOYEE'], [{ teamId: IT_TEAM_ID, teamCode: 'IT', level: 'MEMBER' }]);
  const finance = person(['FINANCE']);
  const holder = person(['EMPLOYEE']);
  const second = person(['EMPLOYEE']);
  const responsible = person(['EMPLOYEE']);
  const stranger = person(['EMPLOYEE']);
  const teamSecret = `Team-${randomUUID().slice(0, 6)}`;
  const ownSecret = `Own-${randomUUID().slice(0, 6)}`;
  let subId = '';
  const req = (user: any) => ({ user }) as any;
  const loginId = async (label: string) =>
    ((await service.detail(req(itMember), subId)) as any).logins.find((l: any) => l.label === label).id as string;

  before(async () => {
    db = new Db();
    service = new SubscriptionService(db);
    for (const u of [itMember, finance, holder, second, responsible, stranger])
      await db.query(
        "INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version) VALUES($1,$2,$3,'ACTIVE',now(),now(),'1')",
        [u.id, `${tag}-${u.id}@example.org`, `${tag} ${u.id.slice(0, 4)}`],
      );
    const created = await service.create(req(itMember), {
      name: `${tag} Design tool`,
      category: 'AI tool',
      billingCycle: 'YEARLY',
      cost: 1000,
      notes: 'Card ending 1234',
      paymentMethod: 'Company card',
      responsibleUserId: responsible.id,
      logins: [
        { label: 'Team account', username: 'team@example.org', password: teamSecret },
        { label: 'Holder only', username: 'holder@example.org', password: ownSecret, userId: holder.id },
      ],
      userIds: [holder.id, second.id],
    });
    subId = created.id;
  });
  after(async () => db?.onModuleDestroy());

  it('stores several logins, passwords encrypted and never sent with the subscription', async () => {
    const rows = await db.query('SELECT secret_ciphertext FROM subscription_logins WHERE subscription_id=$1', [subId]);
    assert.equal(rows.length, 2);
    for (const r of rows) assert.ok(r.secret_ciphertext && !r.secret_ciphertext.includes(teamSecret) && !r.secret_ciphertext.includes(ownSecret));
    const detail: any = await service.detail(req(finance), subId);
    assert.deepEqual(detail.logins.map((l: any) => [l.label, l.username, l.hasPassword]), [
      ['Team account', 'team@example.org', true],
      ['Holder only', 'holder@example.org', true],
    ]);
    assert.equal(detail.responsible.userId, responsible.id);
    assert.ok(!JSON.stringify(detail).includes(teamSecret) && !JSON.stringify(detail).includes(ownSecret));
  });

  it('lets the people who use it and the responsible person open it, not others', async () => {
    const asHolder: any = await service.detail(req(holder), subId);
    assert.equal(asHolder.access, 'USER');
    assert.deepEqual(asHolder.people, []);
    assert.equal(asHolder.notes, null);
    assert.equal(asHolder.paymentMethod, null);
    assert.deepEqual(asHolder.logins.map((l: any) => l.label), ['Team account', 'Holder only']);
    // The second user sees only the shared login, not the one kept for the holder.
    const asSecond: any = await service.detail(req(second), subId);
    assert.deepEqual(asSecond.logins.map((l: any) => l.label), ['Team account']);
    const asResponsible: any = await service.detail(req(responsible), subId);
    assert.equal(asResponsible.access, 'RESPONSIBLE');
    assert.equal(asResponsible.people.length, 2);
    assert.equal(asResponsible.logins.length, 2);
    await assert.rejects(service.detail(req(stranger), subId), /people who use/);
  });

  it('shows each password only to the IT team, the responsible person and whom it is for', async () => {
    const team = await loginId('Team account');
    const own = await loginId('Holder only');
    assert.equal((await service.loginPassword(req(itMember), subId, own)).password, ownSecret);
    assert.equal((await service.loginPassword(req(holder), subId, own)).password, ownSecret);
    assert.equal((await service.loginPassword(req(second), subId, team)).password, teamSecret);
    assert.equal((await service.loginPassword(req(responsible), subId, own)).password, ownSecret);
    await assert.rejects(service.loginPassword(req(second), subId, own), /people who use it/);
    await assert.rejects(service.loginPassword(req(stranger), subId, team), /people who use it/);
    await assert.rejects(service.loginPassword(req(finance), subId, team), /people who use it/);
    const [viewed] = await db.query(
      "SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND action='SUBSCRIPTION_LOGIN_VIEWED'",
      [subId],
    );
    assert.equal(viewed.n, 4);
  });

  it('lists it on My subscriptions for users and the responsible person, never with a password', async () => {
    const mine: any = await service.mine(req(second));
    const item = mine.items.find((s: any) => s.id === subId);
    assert.equal(item.via, 'PERSON');
    assert.deepEqual(item.logins.map((l: any) => l.label), ['Team account']);
    const resp: any = await service.mine(req(responsible));
    const ritem = resp.items.find((s: any) => s.id === subId);
    assert.equal(ritem.via, 'RESPONSIBLE');
    assert.equal(ritem.isResponsible, true);
    assert.equal(ritem.logins.length, 2);
    assert.ok(!JSON.stringify([mine, resp]).includes(teamSecret));
    const other: any = await service.mine(req(stranger));
    assert.ok(!other.items.some((s: any) => s.id === subId));
  });

  it('keeps a password when its box is left empty, removes dropped logins, and never logs a password', async () => {
    const detail: any = await service.detail(req(itMember), subId);
    const team = detail.logins.find((l: any) => l.label === 'Team account');
    await service.update(req(itMember), subId, {
      name: detail.name,
      category: detail.category,
      billingCycle: detail.billingCycle,
      cost: detail.cost,
      responsibleUserId: responsible.id,
      logins: [
        { id: team.id, label: 'Team account', username: 'team@example.org' },
        { label: 'Admin', username: 'admin@example.org', password: 'Admin-pass-1' },
      ],
      version: detail.version,
    });
    const after: any = await service.detail(req(itMember), subId);
    assert.deepEqual(after.logins.map((l: any) => l.label), ['Team account', 'Admin']);
    assert.equal((await service.loginPassword(req(itMember), subId, team.id)).password, teamSecret);
    const [leak] = await db.query(
      'SELECT count(*)::int AS n FROM audit_events WHERE entity_id=$1 AND (changes::text LIKE $2 OR changes::text LIKE $3 OR changes::text LIKE $4)',
      [subId, `%${teamSecret}%`, `%${ownSecret}%`, '%Admin-pass-1%'],
    );
    assert.equal(leak.n, 0);
  });

  it('refuses a login with neither a login ID nor a password', async () => {
    const detail: any = await service.detail(req(itMember), subId);
    await assert.rejects(
      service.update(req(itMember), subId, {
        name: detail.name,
        category: detail.category,
        billingCycle: detail.billingCycle,
        cost: detail.cost,
        logins: [{ label: 'Empty one' }],
        version: detail.version,
      }),
      /login ID or a password/,
    );
  });
});

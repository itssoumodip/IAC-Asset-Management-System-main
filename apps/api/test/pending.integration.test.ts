import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/main';
import { Db } from '../src/db';
import { configuration, hash, signedCsrf, token } from '../src/config';
import { allocateAssetCode } from '../src/domain-assets';
import { IT_TEAM_ID, joinTeam } from './team-fixtures';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Pending integration requires a database name ending _test');
const tag = `pending-${randomUUID()}`;

describe('GET /me/pending: what is waiting on each person', { skip: !connection, concurrency: false }, () => {
  let app: INestApplication, db: Db, base: string;
  let employee: any, manager: any, itMember: any, finance: any;
  const call = async (user: any | null, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: configuration().origin,
        ...(user
          ? {
              Cookie: `${configuration().sessionCookie}=${user.session}; ${configuration().csrfCookie}=${user.csrf}`,
              'X-CSRF-Token': user.csrf,
            }
          : {}),
        'Idempotency-Key': randomUUID(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const pending = async (user: any) => {
    const res = await call(user, 'GET', '/me/pending');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body as { items: { key: string; count: number; href: string; label: string; tone: string }[]; total: number };
  };
  const countOf = async (user: any, key: string) => (await pending(user)).items.find((i) => i.key === key)?.count ?? 0;
  const addAsset = (team: string, financeStatus = 'APPROVED') =>
    db.tx(async (c) => {
      const code = await allocateAssetCode(db, team, c);
      const [asset] = await db.query(
        `INSERT INTO assets(asset_code,category,asset_type,description,ownership_type,status,condition,risk_level,owning_team_id,finance_status)
         VALUES($1,'IT Hardware','Laptop',$2,'Owned','In Use','Good','Low',$3,$4) RETURNING id`,
        [code, `${tag} laptop`, team, financeStatus],
        c,
      );
      return asset.id as string;
    });

  before(async () => {
    process.env.DATABASE_URL = connection;
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
    db = app.get(Db);
    const user = async (roles: string[], name: string) => {
      const u = { id: randomUUID(), email: `${tag}-${randomUUID()}@example.org`, displayName: name, roles, csrf: signedCsrf(), session: token() };
      await db.query(
        `INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version,mfa_enrolled_at)
         VALUES($1,$2,$3,'ACTIVE',now(),now(),$4,now())`,
        [u.id, u.email, u.displayName, configuration().noticeVersion],
      );
      for (const role of roles) await db.query('INSERT INTO user_roles(user_id,role_code) VALUES($1,$2)', [u.id, role]);
      await db.query(
        `INSERT INTO sessions(id_hash,user_id,csrf_hash,expires_at,mfa_verified_at)
         VALUES($1,$2,$3,now()+interval '1 hour',now())`,
        [hash(u.session), u.id, hash(u.csrf)],
      );
      return u;
    };
    manager = await user(['EMPLOYEE'], 'Pending manager');
    employee = await user(['EMPLOYEE'], 'Pending requester');
    itMember = await joinTeam(db, await user(['EMPLOYEE'], 'Pending IT member'), 'MEMBER', IT_TEAM_ID);
    finance = await user(['FINANCE'], 'Pending finance');
    await db.query('UPDATE users SET manager_id=$2 WHERE id=$1', [employee.id, manager.id]);
  });

  after(async () => {
    await app?.close();
  });

  it('needs a session', async () => {
    assert.equal((await call(null, 'GET', '/me/pending')).status, 401);
  });

  it('a new employee is all caught up', async () => {
    assert.deepEqual(await pending(employee), { items: [], total: 0 });
  });

  it('a request waits on the reporting manager, then on the requester once sent back', async () => {
    const created = await call(employee, 'POST', '/requests', { items: [{ assetType: 'Laptop', quantity: 1 }] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const mine = await pending(manager);
    assert.deepEqual(mine.items, [
      {
        key: 'request_approvals',
        label: 'Request waiting for your approval',
        count: 1,
        href: '/requests?tab=approve',
        tone: 'warning',
      },
    ]);
    assert.equal(mine.total, 1);

    const back = await call(manager, 'POST', `/requests/${created.body.id}/actions`, { action: 'SEND_BACK', comment: 'Which model?' });
    assert.equal(back.status, 201, JSON.stringify(back.body));
    assert.equal(await countOf(manager, 'request_approvals'), 0);
    const requester = (await pending(employee)).items.find((i) => i.key === 'request_changes');
    assert.equal(requester?.count, 1);
    assert.equal(requester?.href, '/requests?tab=mine');
  });

  it('items to confirm and disputes: the holder confirms, the custody team sorts out disputes', async () => {
    const disputesBefore = await countOf(itMember, 'disputes_to_resolve');
    const first = await addAsset(IT_TEAM_ID);
    const second = await addAsset(IT_TEAM_ID);
    await db.query('INSERT INTO assignments(asset_id,user_id,assigned_by) VALUES($1,$2,$3)', [first, employee.id, itMember.id]);
    await db.query(
      "INSERT INTO assignments(asset_id,user_id,assigned_by,acknowledgement,acknowledged_at,dispute_reason) VALUES($1,$2,$3,'DISPUTED',now(),'Wrong serial')",
      [second, employee.id, itMember.id],
    );
    const rows = (await pending(employee)).items;
    assert.equal(rows.find((i) => i.key === 'assets_to_confirm')?.count, 1);
    assert.equal(rows.find((i) => i.key === 'assets_reported')?.count, 1);
    assert.ok(!rows.some((i) => i.key === 'disputes_to_resolve'), 'an employee does not resolve disputes');
    assert.equal(await countOf(itMember, 'disputes_to_resolve'), disputesBefore + 1);

    // The link opens exactly those assets.
    const list = await call(itMember, 'GET', '/assets?attention=disputed&limit=100');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.ok(list.body.items.some((a: any) => a.id === second));
    assert.ok(!list.body.items.some((a: any) => a.id === first));
  });

  it('tickets assigned to an IT member, and Finance work only for Finance', async () => {
    await db.query(
      `INSERT INTO tickets(reporter_id,team_id,owner_id,subject,description,category,priority)
       VALUES($1,$2,$3,'Pending test','Synthetic','HARDWARE','LOW')`,
      [employee.id, IT_TEAM_ID, itMember.id],
    );
    const mine = (await pending(itMember)).items.find((i) => i.key === 'tickets_mine');
    assert.equal(mine?.count, 1);
    assert.equal(mine?.href, `/tickets?ownerId=${itMember.id}&status=OPEN,IN_PROGRESS`);
    const listed = await call(itMember, 'GET', `/tickets?ownerId=${itMember.id}&status=OPEN,IN_PROGRESS`);
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    assert.equal(listed.body.items.length, 1);

    const before = await countOf(finance, 'finance_review');
    await addAsset(IT_TEAM_ID, 'PENDING');
    assert.equal(await countOf(finance, 'finance_review'), before + 1);
    assert.ok(!(await pending(itMember)).items.some((i) => i.key === 'finance_review'));
    assert.ok(!(await pending(employee)).items.some((i) => i.key === 'finance_review'));
  });

  it('every check runs for the widest roles, and each row links to a page', async () => {
    const superAdmin = await (async () => {
      const u = { id: randomUUID(), csrf: signedCsrf(), session: token() };
      await db.query(
        `INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version,mfa_enrolled_at)
         VALUES($1,$2,'Pending admin','ACTIVE',now(),now(),$3,now())`,
        [u.id, `${tag}-${u.id}@example.org`, configuration().noticeVersion],
      );
      for (const role of ['SUPER_ADMIN', 'AUDITOR', 'INSURER', 'PROCUREMENT'])
        await db.query('INSERT INTO user_roles(user_id,role_code) VALUES($1,$2)', [u.id, role]);
      await db.query(
        `INSERT INTO sessions(id_hash,user_id,csrf_hash,expires_at,mfa_verified_at) VALUES($1,$2,$3,now()+interval '1 hour',now())`,
        [hash(u.session), u.id, hash(u.csrf)],
      );
      return joinTeam(db, u, 'LEAD', IT_TEAM_ID);
    })();
    const started = Date.now();
    const body = await pending(superAdmin);
    const took = Date.now() - started;
    for (const item of body.items) {
      assert.ok(item.count > 0);
      assert.match(item.href, /^\/[a-z]/);
    }
    assert.ok(took < 5000, `took ${took} ms`);
  });
});

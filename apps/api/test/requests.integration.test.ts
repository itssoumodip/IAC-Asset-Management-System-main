import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/main';
import { Db } from '../src/db';
import { configuration, hash, signedCsrf, token } from '../src/config';
import { ADM_TEAM_ID, IT_TEAM_ID, joinTeam } from './team-fixtures';
import { LINK_MANAGERS_SQL } from '../src/zoho-managers';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Requests integration requires a database name ending _test');
const tag = `req-${randomUUID()}`;

describe('item requests: approval flow', { skip: !connection, concurrency: false }, () => {
  let app: INestApplication, db: Db, base: string;
  let plainBoss: any, plainStaff: any;
  let employee: any, manager: any, cco: any, member: any, admLead: any, admin: any, loner: any, stand: any;
  let savedSettings: any;
  const call = async (user: any, method: string, path: string, body?: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        Origin: configuration().origin,
        Cookie: `${configuration().sessionCookie}=${user.session}; ${configuration().csrfCookie}=${user.csrf}`,
        'X-CSRF-Token': user.csrf,
        'Idempotency-Key': randomUUID(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: await response.json() };
  };
  const stageOf = async (requestId: string) =>
    (await db.query('SELECT stage,waiting_on_id FROM asset_requests WHERE id=$1', [requestId]))[0];
  const setApprover = (user: any | null) =>
    db.query('UPDATE request_approval_settings SET approver_id=$1,approver_title=$2', [user?.id ?? null, 'CCO']);

  before(async () => {
    process.env.DATABASE_URL = connection;
    app = await createApp();
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${app.getHttpServer().address().port}/api/v1`;
    db = app.get(Db);
    [savedSettings] = await db.query('SELECT approver_id,approver_title FROM request_approval_settings');
    const user = async (roles: string[], name = 'Requests test') => {
      const u = {
        id: randomUUID(),
        email: `${tag}-${randomUUID()}@example.org`,
        displayName: name,
        roles,
        csrf: signedCsrf(),
        session: token(),
      };
      await db.query(
        `INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version,mfa_enrolled_at)
         VALUES($1,$2,$3,'ACTIVE',now(),now(),$4,now())`,
        [u.id, u.email, u.displayName, configuration().noticeVersion],
      );
      for (const role of roles)
        await db.query('INSERT INTO user_roles(user_id,role_code) VALUES($1,$2)', [u.id, role]);
      await db.query(
        `INSERT INTO sessions(id_hash,user_id,csrf_hash,expires_at,mfa_verified_at)
         VALUES($1,$2,$3,now()+interval '1 hour',now())`,
        [hash(u.session), u.id, hash(u.csrf)],
      );
      return u;
    };
    // The manager is also an IT lead, so they can use the Approvals page too.
    manager = await joinTeam(db, await user(['EMPLOYEE'], 'Manager'), 'LEAD', IT_TEAM_ID);
    employee = await user(['EMPLOYEE'], 'Requester');
    cco = await user(['EMPLOYEE'], 'Chief');
    member = await joinTeam(db, await user(['EMPLOYEE'], 'IT member'), 'MEMBER', IT_TEAM_ID);
    admLead = await joinTeam(db, await user(['EMPLOYEE'], 'Admin lead'), 'LEAD', ADM_TEAM_ID);
    admin = await user(['SUPER_ADMIN'], 'Admin');
    loner = await user(['EMPLOYEE'], 'No manager');
    stand = await user(['EMPLOYEE'], 'Stand-in');
    await db.query('UPDATE users SET manager_id=$2 WHERE id=$1', [employee.id, manager.id]);
    plainBoss = await user(['EMPLOYEE'], 'Plain Boss');
    plainStaff = await user(['EMPLOYEE'], 'Plain Staff');
    await setApprover(cco);
  });

  after(async () => {
    if (savedSettings)
      await db?.query('UPDATE request_approval_settings SET approver_id=$1,approver_title=$2', [
        savedSettings.approver_id,
        savedSettings.approver_title,
      ]);
    await app?.close();
  });

  it('an ordinary employee who is a reporting manager in Zoho gets the request and the email', async () => {
    // Linked the way the Zoho sync links people: Zoho sends the manager as "Name CODE".
    const code = `PB-${tag.slice(-8)}`;
    await db.query(
      `UPDATE users SET state='DIRECTORY', email_verified_at=NULL, zoho_record_id=$2, employee_code=$3 WHERE id=$1`,
      [plainBoss.id, `z-${code}`, code],
    );
    await db.query('UPDATE users SET manager_name=$2, manager_id=NULL WHERE id=$1', [plainStaff.id, `Plain Boss ${code}`]);
    await db.query(LINK_MANAGERS_SQL);
    const [linked] = await db.query('SELECT manager_id FROM users WHERE id=$1', [plainStaff.id]);
    assert.equal(linked.manager_id, plainBoss.id, 'linked by the employee code in the Zoho text');

    const route = await call(plainStaff, 'GET', '/requests/route');
    assert.equal(route.body.manager?.name, 'Plain Boss');
    assert.equal(route.body.managerSkipped, null);

    const [before] = await db.query("SELECT enabled FROM email_settings WHERE template='request_approval_needed'");
    await db.query(
      "INSERT INTO email_settings(template,enabled) VALUES('request_approval_needed',true) ON CONFLICT(template) DO UPDATE SET enabled=true",
    );
    let requestId: string;
    try {
      const created = await call(plainStaff, 'POST', '/requests', { items: [{ assetType: 'Laptop', quantity: 1 }] });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      requestId = created.body.id;
    } finally {
      if (before) await db.query("UPDATE email_settings SET enabled=$1 WHERE template='request_approval_needed'", [before.enabled]);
      else await db.query("DELETE FROM email_settings WHERE template='request_approval_needed'");
    }
    // Waits on them even before they have signed in, and the email goes to their Zoho address.
    assert.deepEqual(await stageOf(requestId), { stage: 'MANAGER', waiting_on_id: plainBoss.id });
    const mail = await db.query(
      `SELECT 1 FROM notification_outbox o JOIN email_deliveries d ON d.outbox_id=o.id
        WHERE o.template='request_approval_needed' AND o.event_key LIKE $1 AND d.recipient=$2`,
      [`%${requestId}%`, plainBoss.email],
    );
    assert.equal(mail.length, 1, 'the manager is emailed');

    // Once they sign in: no team, no admin role, yet it is in their "To approve" list and they decide.
    await db.query("UPDATE users SET state='ACTIVE', email_verified_at=now() WHERE id=$1", [plainBoss.id]);
    const inbox = await call(plainBoss, 'GET', '/requests/inbox');
    assert.equal(inbox.status, 200, JSON.stringify(inbox.body));
    assert.ok(inbox.body.items.some((r: any) => r.id === requestId), 'in their To approve list');
    assert.equal((await call(plainBoss, 'GET', `/requests/${requestId}`)).status, 200);
    const ok = await call(plainBoss, 'POST', `/requests/${requestId}/actions`, { action: 'APPROVE' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.deepEqual(await stageOf(requestId), { stage: 'APPROVER', waiting_on_id: cco.id });
  });

  it('lists requestable item types without stock levels', async () => {
    const catalog = await call(employee, 'GET', '/requests/catalog');
    assert.equal(catalog.status, 200);
    const laptop = catalog.body.items.find((i: any) => i.assetTypeCode === 'Laptop');
    assert.ok(laptop, 'Laptop can be requested');
    assert.equal('inStock' in laptop, false, 'requesters never see stock');
    // Keyboard and Mouse are separate; the combined inventory type is not offered.
    const codes = catalog.body.items.map((i: any) => i.assetTypeCode);
    assert.ok(codes.includes('Keyboard') && codes.includes('Mouse'));
    assert.ok(!codes.includes('Keyboard & Mouse'));
  });

  it('requester → manager → CCO → teams hand over, with the whole history recorded', async () => {
    // Before sending, the requester sees who it goes to.
    const route = await call(employee, 'GET', '/requests/route');
    assert.equal(route.status, 200, JSON.stringify(route.body));
    assert.deepEqual([route.body.manager?.name, route.body.approver?.name], ['Manager', 'Chief']);
    const created = await call(employee, 'POST', '/requests', {
      items: [
        { assetType: 'Laptop', quantity: 1, specification: '16 GB RAM' },
        { assetType: `Desk mat ${tag}`, quantity: 1, custom: true, itItem: false },
      ],
      neededBy: '2030-01-15',
      remarks: 'New joiner',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const requestId = created.body.id;
    assert.deepEqual(await stageOf(requestId), { stage: 'MANAGER', waiting_on_id: manager.id });

    // Only the person it waits on decides; the requester and others cannot.
    assert.equal((await call(employee, 'POST', `/requests/${requestId}/actions`, { action: 'APPROVE' })).status, 403);
    assert.equal((await call(cco, 'POST', `/requests/${requestId}/actions`, { action: 'APPROVE' })).status, 403);
    assert.equal((await call(loner, 'GET', `/requests/${requestId}`)).status, 403, 'not part of this request');
    // A rejection needs a reason.
    assert.equal((await call(manager, 'POST', `/requests/${requestId}/actions`, { action: 'REJECT' })).status, 422);

    // The IT team sees a request only once the CCO has approved it.
    assert.equal((await call(member, 'GET', `/requests/${requestId}`)).status, 403, 'IT waits for the CCO');
    const itBefore = await call(member, 'GET', '/requests/all?stage=ALL');
    assert.equal(itBefore.status, 200, JSON.stringify(itBefore.body));
    assert.ok(!itBefore.body.items.some((r: any) => r.id === requestId));
    assert.equal((await call(employee, 'GET', '/requests/all')).status, 403);
    const adminView = await call(admin, 'GET', '/requests/all?stage=MANAGER');
    assert.ok(adminView.body.items.some((r: any) => r.id === requestId), 'admins see every step');
    assert.ok(adminView.body.counts.manager >= 1);

    const inbox = await call(manager, 'GET', '/requests/inbox');
    assert.ok(inbox.body.items.some((r: any) => r.id === requestId));
    const comment = await call(employee, 'POST', `/requests/${requestId}/comments`, { comment: 'Needed for Monday' });
    assert.equal(comment.status, 201, JSON.stringify(comment.body));

    // The manager approves from the Approvals page.
    const approvals = await call(manager, 'GET', '/approvals?tab=requests');
    const waitingRow = approvals.body.items.find((i: any) => i.id === requestId);
    assert.ok(waitingRow);
    assert.ok(waitingRow.requestNumber > 0);
    assert.ok('neededBy' in waitingRow);
    // The reporting manager is not told what the store has.
    assert.equal(waitingRow.inStock, undefined);
    const step1 = await call(manager, 'PATCH', `/approvals/${requestId}`, { decision: 'APPROVE', reason: 'Fine' });
    assert.equal(step1.status, 200, JSON.stringify(step1.body));
    assert.deepEqual(await stageOf(requestId), { stage: 'APPROVER', waiting_on_id: cco.id });

    const step2 = await call(cco, 'POST', `/requests/${requestId}/actions`, { action: 'APPROVE', comment: 'OK' });
    assert.equal(step2.status, 201, JSON.stringify(step2.body));
    assert.equal(step2.body.stage, 'FULFILMENT');
    const lines = await db.query(
      'SELECT id,asset_type_code,status,handling_team_id,custom_item FROM asset_request_items WHERE request_id=$1',
      [requestId],
    );
    const laptop = lines.find((l) => l.asset_type_code === 'Laptop')!;
    const mat = lines.find((l) => l.custom_item)!;
    assert.equal(laptop.status, 'APPROVED');
    assert.equal(mat.handling_team_id, ADM_TEAM_ID, 'a typed-in non-IT item goes to the Admin team');

    // Nothing like it is in store, so Procurement lists it; the menu count is that same list.
    const toBuy = await call(admin, 'GET', '/requests/to-buy');
    assert.equal(toBuy.status, 200, JSON.stringify(toBuy.body));
    const matLine = toBuy.body.items.find((i: any) => i.id === mat.id);
    assert.equal(matLine?.requestId, requestId);
    assert.deepEqual([matLine.canClose, matLine.canDecline], [true, true], 'a Super Admin can close or decline it');
    const menu = await call(admin, 'GET', '/me/pending');
    assert.equal(menu.body.items.find((i: any) => i.key === 'to_buy').count, toBuy.body.items.length);

    const itAfter = await call(member, 'GET', '/requests/all?stage=FULFILMENT');
    assert.ok(itAfter.body.items.some((r: any) => r.id === requestId), 'IT sees it after the CCO');
    assert.equal((await call(member, 'GET', `/requests/${requestId}`)).status, 200);

    const queue = await call(member, 'GET', '/requests/queue');
    assert.ok(queue.body.toFulfil.some((l: any) => l.id === laptop.id));
    assert.ok(!queue.body.toFulfil.some((l: any) => l.id === mat.id), 'IT does not see Admin items');
    const handed = await call(member, 'POST', `/requests/items/${laptop.id}/fulfil`, {});
    assert.equal(handed.status, 201, JSON.stringify(handed.body));
    assert.equal((await call(employee, 'POST', `/requests/${requestId}/cancel`, {})).status, 409, 'too late to cancel');
    const declined = await call(admLead, 'POST', `/requests/items/${mat.id}/decision`, {
      decision: 'REJECT',
      reason: 'We have spare mats; collect one from the front desk',
    });
    assert.equal(declined.status, 201, JSON.stringify(declined.body));
    assert.equal((await stageOf(requestId)).stage, 'COMPLETED');

    const detail = await call(employee, 'GET', `/requests/${requestId}`);
    assert.equal(detail.status, 200, JSON.stringify(detail.body));
    assert.deepEqual(
      detail.body.events.map((e: any) => `${e.action}:${e.actedAs}`),
      [
        'SUBMITTED:REQUESTER',
        'COMMENTED:REQUESTER',
        'APPROVED:MANAGER',
        'APPROVED:APPROVER',
        'FULFILLED:TEAM',
        'DECLINED:TEAM',
        'COMPLETED:SYSTEM',
      ],
    );
    assert.equal(detail.body.events[3].actedAsLabel, 'Approver');
    assert.equal(detail.body.events[3].actor.id, cco.id);

    // New email types are off until switched on; the existing hand-over email still goes.
    const mails = await db.query('SELECT template FROM notification_outbox WHERE event_key LIKE $1', [
      `%${requestId}%`,
    ]);
    assert.ok(!mails.some((m) => m.template === 'request_approval_needed'), 'new emails default off');
    const handOver = await db.query('SELECT 1 FROM notification_outbox WHERE event_key=$1', [
      `request-item-to-hand-over:${laptop.id}`,
    ]);
    assert.equal(handOver.length, 1);
  });

  it('with no manager the CCO step comes first; send back and resubmit restarts the chain', async () => {
    const created = await call(loner, 'POST', '/requests', { items: [{ assetType: 'Laptop', quantity: 1 }] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const requestId = created.body.id;
    assert.deepEqual(await stageOf(requestId), { stage: 'APPROVER', waiting_on_id: cco.id });
    const back = await call(cco, 'POST', `/requests/${requestId}/actions`, {
      action: 'SEND_BACK',
      comment: 'Which model?',
    });
    assert.equal(back.status, 201, JSON.stringify(back.body));
    assert.equal((await stageOf(requestId)).stage, 'CHANGES_REQUESTED');
    assert.equal((await call(employee, 'PUT', `/requests/${requestId}`, { items: [{ assetType: 'Laptop', quantity: 1 }] })).status, 403);
    const again = await call(loner, 'PUT', `/requests/${requestId}`, {
      items: [{ assetType: 'Laptop', quantity: 1, specification: 'ThinkPad' }],
    });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.deepEqual(await stageOf(requestId), { stage: 'APPROVER', waiting_on_id: cco.id });
    const reject = await call(cco, 'POST', `/requests/${requestId}/actions`, { action: 'REJECT', comment: 'No budget' });
    assert.equal(reject.status, 201);
    assert.equal((await stageOf(requestId)).stage, 'REJECTED');
    const detail = await call(loner, 'GET', `/requests/${requestId}`);
    assert.deepEqual(
      detail.body.events.map((e: any) => e.action),
      ['SUBMITTED', 'SKIPPED', 'SENT_BACK', 'RESUBMITTED', 'SKIPPED', 'REJECTED'],
    );
  });

  it('a request is held when nobody can approve, and an admin reassigns it', async () => {
    await setApprover(null);
    const created = await call(loner, 'POST', '/requests', { items: [{ assetType: 'Laptop', quantity: 2 }] });
    const requestId = created.body.id;
    assert.deepEqual(await stageOf(requestId), { stage: 'APPROVER', waiting_on_id: null });
    const held = await call(admin, 'GET', '/requests/all?stage=HELD');
    assert.ok(held.body.items.some((r: any) => r.id === requestId && r.held));
    // Only an admin reassigns, never to the requester, and a reason is needed.
    assert.equal((await call(cco, 'POST', `/requests/${requestId}/reassign`, { userId: stand.id, comment: 'x' })).status, 403);
    assert.equal((await call(admin, 'POST', `/requests/${requestId}/reassign`, { userId: loner.id, comment: 'x' })).status, 422);
    const moved = await call(admin, 'POST', `/requests/${requestId}/reassign`, { userId: stand.id, comment: 'CCO on leave' });
    assert.equal(moved.status, 201, JSON.stringify(moved.body));
    assert.deepEqual(await stageOf(requestId), { stage: 'APPROVER', waiting_on_id: stand.id });
    const ok = await call(stand, 'POST', `/requests/${requestId}/actions`, { action: 'APPROVE' });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    assert.equal((await stageOf(requestId)).stage, 'FULFILMENT');

    // Saving the setting moves requests still held at that step to the new approver.
    const second = await call(loner, 'POST', '/requests', { items: [{ assetType: 'Laptop', quantity: 1 }] });
    assert.deepEqual(await stageOf(second.body.id), { stage: 'APPROVER', waiting_on_id: null });
    assert.equal((await call(employee, 'PUT', '/requests/settings', { approverId: cco.id, approverTitle: 'CCO' })).status, 403);
    // The CCO has their own email; switched on, it goes out when a request reaches them.
    const [before] = await db.query("SELECT enabled FROM email_settings WHERE template='request_cco_approval'");
    await db.query(
      "INSERT INTO email_settings(template,enabled) VALUES('request_cco_approval',true) ON CONFLICT(template) DO UPDATE SET enabled=true",
    );
    const saved = await call(admin, 'PUT', '/requests/settings', { approverId: cco.id, approverTitle: 'CCO' });
    if (before) await db.query("UPDATE email_settings SET enabled=$1 WHERE template='request_cco_approval'", [before.enabled]);
    else await db.query("DELETE FROM email_settings WHERE template='request_cco_approval'");
    const ccoMail = await db.query(
      `SELECT 1 FROM notification_outbox o JOIN email_deliveries d ON d.outbox_id=o.id
        WHERE o.template='request_cco_approval' AND o.event_key LIKE $1 AND d.recipient=$2`,
      [`%${second.body.id}%`, cco.email],
    );
    assert.equal(ccoMail.length, 1, 'the CCO is emailed');
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.ok(saved.body.moved >= 1);
    assert.deepEqual(await stageOf(second.body.id), { stage: 'APPROVER', waiting_on_id: cco.id });
    // Zoho People staff who have not signed in yet can be chosen, and are listed first.
    const zohoId = randomUUID();
    await db.query(
      `INSERT INTO users(id,email,display_name,state,zoho_record_id) VALUES($1,$2,$3,'DIRECTORY',$4)`,
      [zohoId, `${tag}-zoho@example.org`, `Zoho person ${tag}`, `z-${tag}`],
    );
    const found = await call(admin, 'GET', `/requests/settings/people?q=${encodeURIComponent(tag)}`);
    const ids = found.body.items.map((p: any) => p.id);
    assert.ok(ids.includes(zohoId), JSON.stringify(found.body));
    assert.ok(ids.indexOf(zohoId) < ids.indexOf(cco.id), 'Zoho staff are listed before people not in Zoho');
    const settings = await call(admin, 'GET', '/requests/settings');
    assert.equal(settings.body.approver.id, cco.id);
  });

  it('a reply from the requester to a sent-back request goes back to the reporting manager', async () => {
    const created = await call(employee, 'POST', '/requests', { items: [{ assetType: 'Mouse', quantity: 1 }] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const requestId = created.body.id;
    const back = await call(manager, 'POST', `/requests/${requestId}/actions`, { action: 'SEND_BACK', comment: 'Why a new one?' });
    assert.equal(back.status, 201, JSON.stringify(back.body));
    // While it waits on the requester, the manager still follows it.
    const waiting = await call(manager, 'GET', '/requests/inbox');
    assert.ok(waiting.body.sentBack.some((r: any) => r.id === requestId), 'listed under "Sent back by you"');
    assert.ok(!waiting.body.items.some((r: any) => r.id === requestId));

    const reply = await call(employee, 'POST', `/requests/${requestId}/comments`, { comment: 'The old one is broken' });
    assert.equal(reply.status, 201, JSON.stringify(reply.body));
    assert.equal(reply.body.resent, true);
    assert.deepEqual(await stageOf(requestId), { stage: 'MANAGER', waiting_on_id: manager.id });
    const inbox = await call(manager, 'GET', '/requests/inbox');
    assert.ok(inbox.body.items.some((r: any) => r.id === requestId), 'back in their To approve list');
    const detail = await call(manager, 'GET', `/requests/${requestId}`);
    const last = detail.body.events.at(-1);
    assert.deepEqual([last.action, last.comment], ['RESUBMITTED', 'The old one is broken']);
    // A comment from anyone else, or from the requester at another step, stays a comment.
    const note = await call(employee, 'POST', `/requests/${requestId}/comments`, { comment: 'Thanks' });
    assert.equal(note.body.resent, undefined);
    assert.equal((await stageOf(requestId)).stage, 'MANAGER');
    await call(employee, 'POST', `/requests/${requestId}/cancel`, { comment: 'test done' });
  });

  it('the requester can cancel while it is being approved', async () => {
    const created = await call(employee, 'POST', '/requests', { items: [{ assetType: 'Laptop', quantity: 1 }] });
    assert.equal((await call(manager, 'POST', `/requests/${created.body.id}/cancel`, {})).status, 403);
    const cancelled = await call(employee, 'POST', `/requests/${created.body.id}/cancel`, { comment: 'Not needed now' });
    assert.equal(cancelled.status, 201, JSON.stringify(cancelled.body));
    assert.equal((await stageOf(created.body.id)).stage, 'CANCELLED');
    const late = await call(manager, 'POST', `/requests/${created.body.id}/actions`, { action: 'APPROVE' });
    assert.equal(late.status, 409);
  });

  it('rejects items not in the list unless typed in, and duplicate lines', async () => {
    const unknown = await call(employee, 'POST', '/requests', {
      items: [{ assetType: `${tag}-nope`, quantity: 1 }],
    });
    assert.equal(unknown.status, 422);
    const dup = await call(employee, 'POST', '/requests', {
      items: [
        { assetType: 'Laptop', quantity: 1 },
        { assetType: 'laptop', quantity: 2, custom: true },
      ],
    });
    assert.equal(dup.status, 422);
  });
});

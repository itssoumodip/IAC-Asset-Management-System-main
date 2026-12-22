import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Db } from '../src/db';
import { SubscriptionInvoiceService } from '../src/subscription-invoices';
import { canViewInvoices } from '../src/subscriptions';
import { queueMissingInvoiceReminders } from '../src/subscription-reminders';
import { emailType } from '../src/email-catalog';
import { IT_TEAM_ID } from './team-fixtures';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Subscription invoice integration requires a database ending _test');
const tag = `subinv-${randomUUID().slice(0, 8)}`;
const person = (roles: string[], teams: any[] = []): any => ({ id: randomUUID(), email: `${tag}@example.org`, roles, teams, requestId: randomUUID() });
// A tiny real PDF (the upload checks the content, not just the name).
const pdf = (extra: string) => `data:application/pdf;base64,${Buffer.from(`%PDF-1.4\n% ${extra}\n%%EOF\n`).toString('base64')}`;

describe('subscription invoices', { skip: !connection, concurrency: false }, () => {
  let db: Db, service: SubscriptionInvoiceService;
  const itMember = person(['EMPLOYEE'], [{ teamId: IT_TEAM_ID, teamCode: 'IT', level: 'MEMBER' }]);
  const finance = person(['FINANCE']);
  const employee = person(['EMPLOYEE']);
  let subId = '';
  let linkId = '';

  before(async () => {
    db = new Db();
    service = new SubscriptionInvoiceService(db);
    for (const u of [itMember, finance, employee])
      await db.query(
        "INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version) VALUES($1,$2,$3,'ACTIVE',now(),now(),'1')",
        [u.id, `${tag}-${u.id}@example.org`, `${tag} ${u.id.slice(0, 4)}`],
      );
    await db.query("INSERT INTO user_roles(user_id,role_code) VALUES($1,'FINANCE')", [finance.id]);
    const [s] = await db.query(
      `INSERT INTO subscriptions(name, category, billing_cycle, cost, currency, status, owning_team_id, created_by)
       VALUES($1,'AI tool','YEARLY',4999,'INR','ACTIVE',$2,$3) RETURNING id`,
      [`${tag} plan`, IT_TEAM_ID, itMember.id],
    );
    subId = s.id;
  });
  after(async () => db?.onModuleDestroy());

  it('lets only the IT team attach an invoice, and refuses a fake file', async () => {
    await assert.rejects(service.upload({ user: employee } as any, subId, { dataUrl: pdf('a'), fileName: 'a.pdf' }), /IT team/);
    await assert.rejects(
      service.upload({ user: itMember } as any, subId, { dataUrl: `data:application/pdf;base64,${Buffer.from('not a pdf').toString('base64')}` }),
      /PDF, JPEG or PNG/,
    );
    const created = await service.upload({ user: itMember } as any, subId, {
      dataUrl: pdf(tag),
      fileName: 'vidiq-2026.pdf',
      amount: 4999,
      periodStart: '2026-08-13',
      periodEnd: '2027-08-12',
    });
    linkId = created.id;
    await assert.rejects(service.upload({ user: itMember } as any, subId, { dataUrl: pdf(tag), fileName: 'again.pdf' }), /already attached/);
    const list = await service.list({ user: finance } as any, subId);
    assert.equal(list.items.length, 1);
    assert.equal(list.items[0].status, 'PENDING');
    assert.equal(list.items[0].amount, 4999);
    assert.equal(list.items[0].seatAssignmentId, null, 'existing combined invoices still cover the plan');
  });

  it('can attach a separate invoice to one seat while keeping it on the same subscription', async () => {
    const [separate] = await db.query(
      `INSERT INTO subscriptions(name,category,billing_cycle,cost,currency,status,start_date,renewal_date,owning_team_id,created_by)
       VALUES($1,'AI tool','YEARLY',3600,'INR','ACTIVE','2026-03-03','2027-03-03',$2,$3) RETURNING id`,
      [`${tag} seat plan`, IT_TEAM_ID, itMember.id],
    );
    const seatUsers = [employee, finance, itMember];
    const seats = [];
    for (const user of seatUsers) {
      const [seat] = await db.query(
        'INSERT INTO subscription_assignments(subscription_id,user_id,assigned_by) VALUES($1,$2,$3) RETURNING id',
        [separate.id, user.id, itMember.id],
      );
      seats.push(seat);
    }
    const created = [];
    for (const [index, seat] of seats.entries()) {
      created.push(await service.upload({ user: itMember } as any, separate.id, {
        dataUrl: pdf(`${tag}-seat-specific-${index}`),
        fileName: `seat-${index + 1}.pdf`,
        amount: 1200,
        periodStart: '2026-03-03',
        periodEnd: '2027-03-02',
        seatAssignmentId: seat.id,
      }));
    }
    const list = await service.list({ user: finance } as any, separate.id);
    assert.equal(list.items.length, 3);
    assert.equal(list.seats.length, 3);
    for (const [index, createdInvoice] of created.entries()) {
      const item = list.items.find((invoice) => invoice.id === createdInvoice.id)!;
      assert.equal(item.seatAssignmentId, seats[index]?.id);
      assert.equal(item.seatUserName, list.seats.find((s: any) => s.assignmentId === seats[index]?.id)?.name);
    }
    assert.equal(list.periods[0]?.status, 'WAITING');
    assert.deepEqual(list.periods[0]?.seatCoverage, { invoiced: 3, total: 3 });
    await assert.rejects(
      service.upload({ user: itMember } as any, subId, {
        dataUrl: pdf(`${tag}-wrong-seat`), fileName: 'wrong-seat.pdf', seatAssignmentId: seats[0]?.id,
      }),
      /current seat assigned to this subscription/,
    );
    const queue = await service.queue({ user: finance } as any, { status: 'PENDING' });
    assert.equal(queue.items.find((invoice) => invoice.id === created[0]?.id)?.seatUserName, list.items.find((invoice) => invoice.id === created[0]?.id)?.seatUserName);
    for (const invoice of created) await service.approve({ user: finance } as any, invoice.id, { version: 1 });
    const approved = await service.list({ user: finance } as any, separate.id);
    assert.equal(approved.periods[0]?.status, 'APPROVED');
    assert.deepEqual(approved.periods[0]?.seatCoverage, { invoiced: 3, total: 3 });
  });

  it('lets Finance send it back with a reason, then approve a corrected one', async () => {
    const waiting = await service.queue({ user: finance } as any, { status: 'PENDING' });
    const item = waiting.items.find((i) => i.id === linkId)!;
    await assert.rejects(service.reject({ user: itMember } as any, linkId, { note: 'x', version: item.version }), /Only Finance/);
    await assert.rejects(service.reject({ user: finance } as any, linkId, { version: item.version }), (e: any) => e.status === 422 || e.status === 400);
    await service.reject({ user: finance } as any, linkId, { note: 'GST number missing', version: item.version });
    await assert.rejects(service.approve({ user: finance } as any, linkId, { version: item.version + 1 }), /already decided/);
    const fixed = await service.upload({ user: itMember } as any, subId, { dataUrl: pdf(`${tag}-fixed`), fileName: 'fixed.pdf', amount: 4999 });
    await service.approve({ user: finance } as any, fixed.id, { version: 1 });
    const list = await service.list({ user: itMember } as any, subId);
    assert.deepEqual(list.items.map((i) => i.status).sort(), ['APPROVED', 'REJECTED']);
    assert.equal(list.items.find((i) => i.status === 'REJECTED')!.decisionNote, 'GST number missing');
  });

  it('lets only a Super Admin delete one, with a reason; the file is kept and can be attached again', async () => {
    const reason = { reason: 'Attached to the wrong plan' };
    await assert.rejects(service.remove({ user: finance } as any, linkId, reason), /Only a Super Admin/);
    const [admin] = await db.query("INSERT INTO users(email,display_name,state) VALUES($1,$2,'ACTIVE') RETURNING id", [`${tag}-admin@example.org`, `${tag} admin`]);
    await service.remove({ user: { ...person(['SUPER_ADMIN']), id: admin.id } } as any, linkId, reason);
    assert.ok(!(await service.list({ user: finance } as any, subId)).items.some((i) => i.id === linkId));
    const [event] = await db.query("SELECT 1 AS found FROM audit_events WHERE action = 'SUBSCRIPTION_INVOICE_DELETED' AND entity_id = $1", [subId]);
    assert.ok(event);
    await service.upload({ user: itMember } as any, subId, { dataUrl: pdf(tag), fileName: 'again.pdf' });
  });
});

describe('subscription invoice history: access, periods, totals and reminders', { skip: !connection, concurrency: false }, () => {
  let db: Db, service: SubscriptionInvoiceService;
  const itMember = person(['EMPLOYEE'], [{ teamId: IT_TEAM_ID, teamCode: 'IT', level: 'MEMBER' }]);
  const finance = person(['FINANCE']);
  const auditor = person(['AUDITOR']);
  const executive = person(['EXECUTIVE']);
  const superAdmin = person(['SUPER_ADMIN']);
  const responsible = person(['EMPLOYEE']);
  const user = person(['EMPLOYEE']);
  let subId = '';
  let firstId = '';
  let periods: { start: string; end: string; status: string }[] = [];

  before(async () => {
    db = new Db();
    service = new SubscriptionInvoiceService(db);
    await db.query("DELETE FROM email_settings WHERE template = 'subscription_invoice_missing'");
    for (const u of [itMember, finance, auditor, executive, superAdmin, responsible, user])
      await db.query(
        "INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version) VALUES($1,$2,$3,'ACTIVE',now(),now(),'1')",
        [u.id, `${tag}-h-${u.id}@example.org`, `${tag} ${u.id.slice(0, 4)}`],
      );
    for (const [u, role] of [[finance, 'FINANCE'], [auditor, 'AUDITOR'], [executive, 'EXECUTIVE'], [superAdmin, 'SUPER_ADMIN']] as const)
      await db.query('INSERT INTO user_roles(user_id,role_code) VALUES($1,$2)', [u.id, role]);
    await db.query("INSERT INTO team_memberships(user_id,team_id,level) VALUES($1,$2,'MEMBER')", [itMember.id, IT_TEAM_ID]);
    // Monthly, started 75 days ago: two periods have ended and the third is the current one.
    const [s] = await db.query(
      `INSERT INTO subscriptions(name, category, billing_cycle, cost, currency, status, start_date, responsible_user_id, owning_team_id, created_by)
       VALUES($1,'AI tool','MONTHLY',1500,'INR','ACTIVE',(now() AT TIME ZONE 'Asia/Kolkata')::date - 75,$2,$3,$4) RETURNING id`,
      [`${tag} monthly`, responsible.id, IT_TEAM_ID, itMember.id],
    );
    subId = s.id;
    await db.query('INSERT INTO subscription_assignments(subscription_id,user_id,assigned_by) VALUES($1,$2,$3)', [subId, user.id, itMember.id]);
  });
  after(async () => {
    await db?.query("DELETE FROM email_settings WHERE template = 'subscription_invoice_missing'");
    await db?.onModuleDestroy();
  });

  it('lists the expected periods, all missing or due, and prefills the next one with the plan amount', async () => {
    const list = await service.list({ user: itMember } as any, subId);
    periods = list.periods;
    assert.deepEqual(periods.map((p) => p.status), ['MISSING', 'MISSING', 'DUE']);
    assert.equal(list.billingCycle, 'MONTHLY');
    assert.deepEqual(list.suggestion, { periodStart: periods[2]!.start, periodEnd: periods[2]!.end, amount: 1500, currency: 'INR' });
    assert.equal(list.canUpload, true);
  });

  it('records the invoice number, and counts approved and waiting amounts but not sent-back ones', async () => {
    const first = await service.upload({ user: itMember } as any, subId, {
      dataUrl: pdf(`${tag}-p0`), fileName: 'p0.pdf', amount: 1500, invoiceNumber: 'INV-001',
      periodStart: periods[0]!.start, periodEnd: periods[0]!.end,
    });
    firstId = first.id;
    await service.approve({ user: finance } as any, first.id, { version: 1 });
    const bad = await service.upload({ user: itMember } as any, subId, {
      dataUrl: pdf(`${tag}-p1-bad`), fileName: 'p1-bad.pdf', amount: 9999, periodStart: periods[1]!.start, periodEnd: periods[1]!.end,
    });
    await service.reject({ user: finance } as any, bad.id, { note: 'Wrong amount', version: 1 });
    await service.upload({ user: itMember } as any, subId, {
      dataUrl: pdf(`${tag}-p2`), fileName: 'p2.pdf', amount: 1500, periodStart: periods[2]!.start, periodEnd: periods[2]!.end,
    });
    const list = await service.list({ user: finance } as any, subId);
    assert.equal(list.items.length, 3);
    assert.equal(list.items[list.items.length - 1]!.invoiceNumber, 'INV-001');
    assert.deepEqual(list.periods.map((p) => p.status), ['APPROVED', 'SENT_BACK', 'WAITING']);
    assert.deepEqual(list.totals!.allTime, [{ currency: 'INR', approved: 1500, waiting: 1500 }]);
    assert.equal(list.suggestion, null, 'only the IT team gets a prefill');
    assert.equal(list.canUpload, false);
  });

  it('shows invoices to the IT team, Finance, Super Admin and auditors only, in the API', async () => {
    for (const who of [itMember, finance, superAdmin, auditor]) {
      const list = await service.list({ user: who } as any, subId);
      assert.equal(list.items.length, 3);
      const f = await service.file({ user: who } as any, firstId);
      assert.ok(f.file.length > 0);
    }
    for (const who of [executive, responsible, user]) {
      await assert.rejects(service.list({ user: who } as any, subId), (e: any) => e.status === 403);
      await assert.rejects(service.file({ user: who } as any, firstId), (e: any) => e.status === 403);
    }
    assert.equal(canViewInvoices(executive), false);
    assert.equal(canViewInvoices(auditor), true);
  });

  it('keeps auditors read-only', async () => {
    await assert.rejects(service.upload({ user: auditor } as any, subId, { dataUrl: pdf(`${tag}-aud`) }), /IT team/);
    await assert.rejects(service.approve({ user: auditor } as any, firstId, { version: 2 }), /Only Finance/);
  });

  it('lists subscriptions with missing invoices for Finance only', async () => {
    await assert.rejects(service.missing({ user: itMember } as any), (e: any) => e.status === 403);
    await assert.rejects(service.missing({ user: auditor } as any), (e: any) => e.status === 403);
    const out = await service.missing({ user: finance } as any);
    const mine = out.items.find((i: any) => i.subscriptionId === subId);
    assert.ok(mine, 'the subscription with a sent-back period is listed');
    assert.deepEqual(mine.missing, [{ start: periods[1]!.start, end: periods[1]!.end }]);
  });

  it('moves the next renewal to the day after the latest approved period, and never back', async () => {
    const [y] = await db.query(
      `INSERT INTO subscriptions(name, category, billing_cycle, cost, currency, status, start_date, renewal_date, owning_team_id, created_by)
       VALUES($1,'Communication','YEARLY',51610,'INR','ACTIVE','2025-08-18','2026-08-18',$2,$3) RETURNING id, version`,
      [`${tag} yearly`, IT_TEAM_ID, itMember.id],
    );
    const renewal = async () => (await db.query('SELECT renewal_date, version FROM subscriptions WHERE id = $1', [y.id]))[0];
    const next = await service.upload({ user: itMember } as any, y.id, {
      dataUrl: pdf(`${tag}-y2`), fileName: 'dv-26-27.pdf', amount: 51610, invoiceNumber: 'DV/26-27/00099',
      periodStart: '2026-08-18', periodEnd: '2027-08-17',
    });
    assert.equal(String((await renewal()).renewal_date).slice(0, 10), '2026-08-18', 'waiting invoices do not move it');
    await service.approve({ user: finance } as any, next.id, { version: 1 });
    const after = await renewal();
    assert.equal(String(after.renewal_date).slice(0, 10), '2027-08-18');
    assert.equal(after.version, y.version + 1);
    // Approving the older, missing year later leaves the renewal where it is.
    const old = await service.upload({ user: itMember } as any, y.id, {
      dataUrl: pdf(`${tag}-y1`), fileName: 'dv-25-26.pdf', amount: 51610, periodStart: '2025-08-18', periodEnd: '2026-08-17',
    });
    await service.approve({ user: finance } as any, old.id, { version: 1 });
    assert.equal(String((await renewal()).renewal_date).slice(0, 10), '2027-08-18');
  });

  it('queues no missing-invoice reminder while the email is off, and one per period once it is on', async () => {
    const key = `subscription-invoice-missing:${subId}:${periods[1]!.start}`;
    await queueMissingInvoiceReminders(db);
    assert.equal((await db.query('SELECT 1 FROM notification_outbox WHERE event_key = $1', [key])).length, 0);
    await db.query("INSERT INTO email_settings(template, enabled) VALUES('subscription_invoice_missing', true)");
    await queueMissingInvoiceReminders(db);
    await queueMissingInvoiceReminders(db);
    assert.equal((await db.query('SELECT 1 FROM notification_outbox WHERE event_key = $1', [key])).length, 1);
    assert.equal(emailType('subscription_invoice_missing')?.defaultEnabled, false);
  });
});

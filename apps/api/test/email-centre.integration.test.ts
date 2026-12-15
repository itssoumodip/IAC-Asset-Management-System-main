import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Db } from '../src/db';
import { EmailCentreService } from '../src/email-centre';
import { queueRenewalReminders } from '../src/subscription-reminders';
import { decrypt } from '../src/config';
import { IT_TEAM_ID } from './team-fixtures';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Email centre integration requires a database ending _test');
const tag = `mail-${randomUUID().slice(0, 8)}`;

describe('email centre and renewal reminders', { skip: !connection, concurrency: false }, () => {
  let db: Db, centre: EmailCentreService;
  const admin: any = { id: randomUUID(), roles: ['SUPER_ADMIN'], teams: [], requestId: randomUUID() };
  const responsible = { id: randomUUID(), email: `${tag}-owner@example.org` };
  let subId = '';
  const payloadOf = async (eventKey: string) => {
    const [row] = await db.query('SELECT payload FROM notification_outbox WHERE event_key=$1', [eventKey]);
    return row ? JSON.parse(decrypt(row.payload.ciphertext, 'AUTH_MAIL_ENCRYPTION_KEY')) : null;
  };

  before(async () => {
    db = new Db();
    centre = new EmailCentreService(db);
    // Start from the built-in setting (an earlier run switches the reminder on).
    await db.query("DELETE FROM email_settings WHERE template = 'SUBSCRIPTION_RENEWAL'");
    await db.query(
      "INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version) VALUES($1,$2,$3,'ACTIVE',now(),now(),'1'),($4,$5,$6,'ACTIVE',now(),now(),'1')",
      [admin.id, `${tag}-admin@example.org`, `${tag} admin`, responsible.id, responsible.email, `${tag} owner`],
    );
    await db.query("INSERT INTO user_roles(user_id,role_code) VALUES($1,'SUPER_ADMIN')", [admin.id]);
    const [sub] = await db.query(
      `INSERT INTO subscriptions(name, category, billing_cycle, cost, currency, renewal_date, status, owning_team_id, created_by, responsible_user_id)
       VALUES($1,'AI tool','YEARLY',1200,'INR',(now() AT TIME ZONE 'Asia/Kolkata')::date + 20,'ACTIVE',$2,$3,$4) RETURNING id`,
      [`${tag} plan`, IT_TEAM_ID, admin.id, responsible.id],
    );
    subId = sub.id;
  });
  after(async () => {
    // Leave the reminder off again for other tests.
    await db?.query("DELETE FROM email_settings WHERE template = 'SUBSCRIPTION_RENEWAL'");
    await db?.onModuleDestroy();
  });

  it('lists every email, with sign-in emails always on and renewal reminders off', async () => {
    const list = await centre.list({ user: admin } as any);
    const reset = list.items.find((i) => i.key === 'RESET_PASSWORD')!;
    assert.equal(reset.enabled, true);
    assert.equal(reset.required, true);
    assert.equal(list.items.find((i) => i.key === 'SUBSCRIPTION_RENEWAL')!.enabled, false);
    await assert.rejects(centre.save({ user: admin } as any, 'RESET_PASSWORD', { enabled: false, version: 0 }), /always on/);
    await assert.rejects(centre.list({ user: { ...admin, roles: ['EMPLOYEE'] } } as any), (e: any) => e.status === 403);
  });

  it('queues no renewal reminder while it is switched off', async () => {
    await queueRenewalReminders(db);
    assert.equal(await payloadOf(`subscription-renewal:${subId}:${await renewalOf()}:30`), null);
  });

  it('queues one reminder with the edited text once switched on, and only once', async () => {
    const current = (await centre.list({ user: admin } as any)).items.find((i) => i.key === 'SUBSCRIPTION_RENEWAL')!;
    await centre.save({ user: admin } as any, 'SUBSCRIPTION_RENEWAL', {
      enabled: true,
      subject: 'Renewal: {{subscription}} in {{days}} days',
      body: 'Hello,\n\n{{default_text}}\n\nIT team',
      version: current.version,
    });
    await queueRenewalReminders(db);
    await queueRenewalReminders(db);
    const key = `subscription-renewal:${subId}:${await renewalOf()}:30`;
    const payload = await payloadOf(key);
    assert.equal(payload.subject, `Renewal: ${tag} plan in 20 days`);
    assert.match(payload.text, /^Hello,\n\n/);
    assert.match(payload.text, /renews in 20 days/);
    const recipients = await db.query(
      'SELECT d.recipient FROM email_deliveries d JOIN notification_outbox o ON o.id=d.outbox_id WHERE o.event_key=$1',
      [key],
    );
    assert.ok(recipients.some((r: any) => r.recipient === responsible.email));
  });

  it('sends the full built-in message, filled in, with a portal link', async () => {
    await db.query("DELETE FROM email_settings WHERE template = 'finance_rejected'");
    const key = `${tag}:finance-rejected`;
    await db.tx((c) =>
      db.notify(c, key, 'finance_rejected', [responsible.email], {
        subject: 'short subject',
        text: 'short text',
        vars: { asset_code: 'IAC-IT-000123', reason: 'Invoice is missing', link: '/assets/abc' },
      }),
    );
    const payload = await payloadOf(key);
    assert.equal(payload.subject, 'Asset IAC-IT-000123 was sent back by Finance');
    assert.match(payload.text, /^Hello,\n\nFinance has sent an asset back for correction\.\n\nAsset: IAC-IT-000123\n/);
    assert.match(payload.text, /Reason: Invoice is missing/);
    assert.match(payload.text, /https?:\/\/[^\s]+\/assets\/abc/);
    assert.match(payload.text, /Regards,\nIT Team/);
  });

  it('falls back to the short text when a detail the message needs is missing', async () => {
    const key = `${tag}:finance-rejected-missing`;
    await db.tx((c) =>
      db.notify(c, key, 'finance_rejected', [responsible.email], {
        subject: 'short subject',
        text: 'short text',
        vars: { asset_code: 'IAC-IT-000123' },
      }),
    );
    const payload = await payloadOf(key);
    assert.equal(payload.subject, 'Asset IAC-IT-000123 was sent back by Finance');
    assert.equal(payload.text, 'short text');
  });

  async function renewalOf() {
    const [row] = await db.query('SELECT renewal_date FROM subscriptions WHERE id=$1', [subId]);
    return String(row.renewal_date).slice(0, 10);
  }
});

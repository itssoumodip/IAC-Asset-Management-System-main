import 'reflect-metadata';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Db } from '../src/db';
import { NotificationsService } from '../src/notifications';
import { configuration } from '../src/config';

const connection = process.env.TEST_DATABASE_URL;
if (connection && !new URL(connection).pathname.endsWith('_test'))
  throw new Error('Notifications integration requires a database ending _test');
const tag = `unote-${randomUUID().slice(0, 8)}`;

describe('portal notifications from emails, and removing IT notices', { skip: !connection, concurrency: false }, () => {
  let db: Db, service: NotificationsService;
  const actor = (id: string, roles: string[]) => ({ user: { id, roles, teams: [], requestId: randomUUID() } }) as any;
  const admin = { id: randomUUID(), email: `${tag}-admin@example.org` };
  const person = { id: randomUUID(), email: `${tag}-person@example.org` };
  const other = { id: randomUUID(), email: `${tag}-other@example.org` };
  const disabled = { id: randomUUID(), email: `${tag}-gone@example.org` };
  const mine = (userId: string) =>
    db.query('SELECT * FROM user_notifications WHERE user_id=$1 ORDER BY created_at', [userId]);
  const send = (key: string, template: string, recipients: string[], link?: string) =>
    db.tx((c) =>
      db.notify(c, `${tag}:${key}`, template, recipients, {
        subject: `Asset ${tag} has been assigned to you`,
        text: `The asset ${tag} is now with you.\n\nOpen My assets: https://portal.example.org/my-assets`,
        vars: link ? { link } : {},
      }),
    );

  before(async () => {
    db = new Db();
    service = new NotificationsService(db);
    const version = configuration().noticeVersion;
    for (const [u, state] of [[admin, 'ACTIVE'], [person, 'ACTIVE'], [other, 'ACTIVE'], [disabled, 'DISABLED']] as const)
      await db.query(
        `INSERT INTO users(id,email,display_name,state,email_verified_at,portal_accepted_at,portal_notice_version)
         VALUES($1,$2,$3,$4,now(),now(),$5)`,
        [u.id, u.email, `${tag} ${u.email}`, state, version],
      );
    await db.query("INSERT INTO user_roles(user_id,role_code) VALUES($1,'SUPER_ADMIN')", [admin.id]);
    // request_update is a new email type: off unless a Super Admin switched it on.
    await db.query("DELETE FROM email_settings WHERE template='request_update'");
  });
  after(async () => {
    await db?.onModuleDestroy();
  });

  it('creates one notification per app user an email is queued to, with a portal link', async () => {
    await send('assigned', 'ASSIGNMENT_CREATED', [person.email, disabled.email, `${tag}-outsider@example.org`], '/my-assets');
    await send('assigned', 'ASSIGNMENT_CREATED', [person.email], '/my-assets'); // the same event again
    const rows = await mine(person.id);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].title, `Asset ${tag} has been assigned to you`);
    assert.equal(rows[0].path, '/my-assets');
    assert.equal(rows[0].template, 'ASSIGNMENT_CREATED');
    assert.doesNotMatch(rows[0].message, /https?:/);
    assert.equal(rows[0].read_at, null);
    assert.equal((await mine(disabled.id)).length, 0);
  });

  it('creates none for sign-in emails or emails switched off in the Email centre', async () => {
    await send('off', 'request_update', [other.email], '/requests');
    await send('signin', 'RESET_PASSWORD', [other.email]);
    assert.equal((await mine(other.id)).length, 0);
  });

  it('shows the notification with the unread count; read and dismiss are the person’s own', async () => {
    const inbox = await service.inbox(actor(person.id, ['EMPLOYEE']));
    const item = inbox.items.find((i) => i.kind === 'PERSONAL' && i.title.includes(tag))!;
    assert.ok(item);
    assert.equal(item.read, false);
    assert.equal((item as any).category, 'Assets');
    const before = (await service.unreadCount(actor(person.id, ['EMPLOYEE']))).unreadCount;
    assert.ok(before >= 1);
    await assert.rejects(service.markRead(actor(other.id, ['EMPLOYEE']), item.id), (e: any) => e.status === 404);
    await service.markRead(actor(person.id, ['EMPLOYEE']), item.id);
    assert.equal((await service.unreadCount(actor(person.id, ['EMPLOYEE']))).unreadCount, before - 1);
    await assert.rejects(service.dismiss(actor(other.id, ['EMPLOYEE']), item.id), (e: any) => e.status === 404);
    await service.dismiss(actor(person.id, ['EMPLOYEE']), item.id);
    const after = await service.inbox(actor(person.id, ['EMPLOYEE']));
    assert.equal(after.items.some((i) => i.id === item.id), false);
    // Dismissed, not erased.
    assert.ok((await mine(person.id))[0].dismissed_at);
  });

  it('marks personal notifications read with Mark all as read', async () => {
    await send('second', 'ASSIGNMENT_CREATED', [person.email], `${configuration().origin}/my-assets`);
    assert.ok((await mine(person.id)).some((r) => r.read_at === null));
    await service.markAllRead(actor(person.id, ['EMPLOYEE']));
    assert.ok((await mine(person.id)).every((r) => r.read_at !== null));
  });

  it('lets only a Super Admin remove an IT notice, keeping it on record with an audit entry', async () => {
    const [notice] = await db.query(
      `INSERT INTO in_app_announcements(title,message,path,created_by) VALUES($1,'Hello everyone','/dashboard',$2) RETURNING id`,
      [`${tag} notice`, admin.id],
    );
    const seen = async () =>
      (await service.inbox(actor(person.id, ['EMPLOYEE']))).items.some((i) => i.id === notice.id);
    assert.equal(await seen(), true);
    await assert.rejects(service.remove(actor(person.id, ['EMPLOYEE']), notice.id, {}), (e: any) => e.status === 403);
    await service.remove(actor(admin.id, ['SUPER_ADMIN']), notice.id, { reason: 'Posted by mistake' });
    assert.equal(await seen(), false);
    await assert.rejects(service.markRead(actor(person.id, ['EMPLOYEE']), notice.id), (e: any) => e.status === 404);
    const [row] = await db.query('SELECT deleted_at,deleted_by FROM in_app_announcements WHERE id=$1', [notice.id]);
    assert.ok(row.deleted_at);
    assert.equal(row.deleted_by, admin.id);
    const [audit] = await db.query(
      "SELECT actor_id,changes FROM audit_events WHERE entity_id=$1 AND action='ANNOUNCEMENT_DELETED'",
      [notice.id],
    );
    assert.equal(audit.actor_id, admin.id);
    assert.equal(audit.changes.reason, 'Posted by mistake');
    assert.equal(audit.changes.title, `${tag} notice`);
    await assert.rejects(service.remove(actor(admin.id, ['SUPER_ADMIN']), notice.id, {}), (e: any) => e.status === 404);
  });
});

import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, PoolClient, types } from 'pg';
types.setTypeParser(1082, (value) => value);
import { randomUUID } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { configuration, encrypt, requestContext } from './config';
import type { Actor } from './security';
import { emailType, placeholdersIn, renderEmail } from './email-catalog';
import { notificationText, notificationTitle, portalPath } from './user-notifications';
@Injectable()
export class Db implements OnModuleDestroy {
  readonly pool: Pool;
  private readonly transaction = new AsyncLocalStorage<{ client: PoolClient; savepoint: number }>();
  constructor() {
    if (!configuration().databaseUrl) throw new Error('DATABASE_URL is required');
    this.pool = new Pool({
      connectionString: configuration().databaseUrl,
      max: configuration().databasePoolMax,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      ...(process.env.DATABASE_SSL === 'true' ? { ssl: { rejectUnauthorized: true } } : {}),
    });
    this.pool.on('error', () => process.stderr.write('Database pool connection error\n'));
  }
  async query(sql: string, values: any[] = [], client?: PoolClient): Promise<any[]> {
    return (await (client || this.transaction.getStore()?.client || this.pool).query(sql, values))
      .rows;
  }
  async tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const current = this.transaction.getStore();
    if (current) {
      const name = `nested_${++current.savepoint}`;
      await current.client.query(`SAVEPOINT ${name}`);
      try {
        const result = await fn(current.client);
        await current.client.query(`RELEASE SAVEPOINT ${name}`);
        return result;
      } catch (error) {
        await current.client.query(`ROLLBACK TO SAVEPOINT ${name}`);
        await current.client.query(`RELEASE SAVEPOINT ${name}`);
        throw error;
      }
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await this.transaction.run({ client, savepoint: 0 }, () => fn(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async audit(
    client: PoolClient,
    actor: Actor | null,
    entityType: string,
    entityId: string | null,
    action: string,
    changes: object = {},
  ): Promise<void> {
    await this.query(
      'INSERT INTO audit_events(actor_id,actor_kind,entity_type,entity_id,action,changes,request_id) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        actor?.id || null,
        actor ? 'USER' : 'SYSTEM',
        entityType,
        entityId,
        action,
        changes,
        actor?.requestId || requestContext.getStore()?.id || randomUUID(),
      ],
      client,
    );
  }
  async notify(
    client: PoolClient,
    eventKey: string,
    template: string,
    recipients: string[],
    data: { subject: string; text: string; vars?: Record<string, string> },
  ): Promise<void> {
    // Email centre: a switched-off email is not queued at all (sign-in emails are always on), and
    // an edited subject / text replaces the built-in one, filled in with this email's details.
    const type = emailType(template);
    const [setting] = await this.query(
      'SELECT enabled, subject, body FROM email_settings WHERE lower(template) = lower($1)',
      [template],
      client,
    );
    const enabled = type?.required ? true : (setting?.enabled ?? type?.defaultEnabled ?? true);
    if (!enabled) return;
    const origin = configuration().origin;
    const values: Record<string, string> = {
      portal_link: origin,
      // A link given as a path ("/my-assets") becomes a full address on this portal.
      ...Object.fromEntries(
        Object.entries(data.vars ?? {}).map(([k, v]) => [k.toLowerCase(), k.toLowerCase() === 'link' && v.startsWith('/') ? `${origin}${v}` : v]),
      ),
      default_subject: data.subject,
      default_text: data.text,
    };
    // The built-in template is used only when every detail it names was passed; otherwise the
    // short text from the code goes out, never a message with gaps.
    const complete = (text: string) => placeholdersIn(text).every((p) => p in values);
    const builtIn = type?.template;
    const subjectSource = setting?.subject || (builtIn && complete(builtIn.subject) ? builtIn.subject : null);
    const bodySource = setting?.body || (builtIn && complete(builtIn.body) ? builtIn.body : null);
    const message = type?.required
      ? { subject: data.subject, text: data.text }
      : {
          subject: subjectSource ? renderEmail(subjectSource, values).trim() || data.subject : data.subject,
          text: bodySource ? renderEmail(bodySource, values).trim() || data.text : data.text,
        };
    const rows = await this.query(
      'INSERT INTO notification_outbox(event_key,template,payload) VALUES($1,$2,$3) ON CONFLICT(event_key) DO NOTHING RETURNING id',
      [
        eventKey,
        template,
        { ciphertext: encrypt(JSON.stringify(message), 'AUTH_MAIL_ENCRYPTION_KEY') },
      ],
      client,
    );
    if (!rows[0]) return;
    const addresses = [...new Set(recipients.map((v) => v.trim().toLowerCase()))];
    for (const recipient of addresses) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient))
        throw new Error('Invalid notification recipient');
      await this.query(
        'INSERT INTO email_deliveries(outbox_id,recipient) VALUES($1,$2) ON CONFLICT DO NOTHING',
        [rows[0].id, recipient],
        client,
      );
    }
    // The same message on each recipient's portal Notifications page, for those who are app users.
    // Sign-in emails carry one-time links and are for people not signed in, so they get none.
    if (type?.required || !addresses.length) return;
    await this.query(
      `INSERT INTO user_notifications(user_id,outbox_id,template,title,message,path)
       SELECT u.id,$1,$2,$3,$4,$5 FROM users u
       WHERE u.email=ANY($6::text[]) AND u.state<>'DISABLED'
       ON CONFLICT (outbox_id,user_id) DO NOTHING`,
      [
        rows[0].id,
        template,
        notificationTitle(message.subject),
        notificationText(data.text),
        portalPath(data.vars?.link ?? data.vars?.LINK, origin),
        addresses,
      ],
      client,
    );
  }
  async onModuleDestroy() {
    await this.pool.end();
  }
}

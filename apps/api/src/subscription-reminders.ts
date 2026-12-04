import { Db } from './db';
import { configuration } from './config';
import { IT_TEAM_ID } from './domain-helpers';

const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

/**
 * Renewal reminders for subscriptions: one email at 30 days and one at 7 days before the renewal
 * date, to the responsible person and the IT team. Each (subscription, renewal date, stage) is
 * queued once, so running this often is safe. Whether it is sent at all is the Email centre's
 * "Subscription renewal coming up" switch (off until a Super Admin turns it on) and the server's
 * email switch. Returns how many reminders were queued.
 */
export async function queueRenewalReminders(db: Db): Promise<number> {
  const due = await db.query(
    `SELECT s.id, s.name, s.vendor, s.renewal_date, s.cost, s.currency, s.auto_renew,
            (s.renewal_date - ${TODAY}) AS days, ru.email AS responsible_email
       FROM subscriptions s
       LEFT JOIN users ru ON ru.id = s.responsible_user_id AND ru.state = 'ACTIVE' AND ru.left_at IS NULL
      WHERE s.status IN ('ACTIVE','TRIAL') AND s.renewal_date BETWEEN ${TODAY} AND ${TODAY} + 30`,
  );
  if (!due.length) return 0;
  const it = await db.query(
    `SELECT DISTINCT u.email FROM team_memberships m JOIN users u ON u.id = m.user_id
      WHERE m.team_id = $1 AND u.state = 'ACTIVE' AND u.left_at IS NULL`,
    [IT_TEAM_ID],
  );
  let queued = 0;
  for (const s of due) {
    const stage = s.days <= 7 ? '7' : '30';
    // DATE columns come back as 'YYYY-MM-DD' text (db.ts), so no time-zone shift here.
    const renewal = String(s.renewal_date).slice(0, 10);
    const recipients = [...new Set([s.responsible_email, ...it.map((r: any) => r.email)].filter(Boolean) as string[])];
    if (!recipients.length) continue;
    const when = s.days === 0 ? 'today' : `in ${s.days} day${s.days === 1 ? '' : 's'}`;
    const cost = s.cost != null ? `${s.currency} ${Number(s.cost).toLocaleString('en-IN')}` : 'not recorded';
    const link = `${configuration().origin}/subscriptions/${s.id}`;
    await db.tx(async (c) => {
      const before = await db.query(
        'SELECT 1 FROM notification_outbox WHERE event_key = $1',
        [`subscription-renewal:${s.id}:${renewal}:${stage}`],
        c,
      );
      if (before.length) return;
      await db.notify(c, `subscription-renewal:${s.id}:${renewal}:${stage}`, 'SUBSCRIPTION_RENEWAL', recipients, {
        subject: `Subscription renews ${when}: ${s.name}`,
        text:
          `${s.name}${s.vendor ? ` (${s.vendor})` : ''} renews ${when}, on ${renewal}.\n` +
          `Cost: ${cost}. ${s.auto_renew ? 'It renews automatically: the card will be charged.' : 'It does not renew by itself: renew it by hand if it is still needed.'}\n\n` +
          `Check it is still needed and who uses it: ${link}`,
        vars: {
          subscription: s.name,
          vendor: s.vendor ?? '',
          renewal_date: renewal,
          days: String(s.days),
          cost,
          auto_renew: s.auto_renew ? 'Yes' : 'No',
          link,
        },
      });
      const sent = await db.query('SELECT 1 FROM notification_outbox WHERE event_key = $1', [`subscription-renewal:${s.id}:${renewal}:${stage}`], c);
      if (sent.length) queued += 1;
    });
  }
  return queued;
}

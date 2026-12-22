import type { PoolClient } from 'pg';
import type { Db } from './db';
import { can } from './policy';
import type { Actor } from './security';

/** What Finance approves on an asset. Insurance is left out: a yearly renewal is not a new cost. */
const REVIEWED: readonly [column: string, label: string][] = [
  ['purchase_cost', 'purchase cost'],
  ['residual_value', 'residual value'],
  ['disposal_proceeds', 'sale price'],
  ['purchase_date', 'purchase date'],
  ['capitalisation_date', 'capitalisation date'],
  ['depreciation_method', 'depreciation method'],
  ['useful_life_years', 'useful life'],
  ['invoice_number', 'invoice number'],
  ['supplier', 'supplier'],
];

/**
 * An approved asset whose finance details were changed by someone who cannot approve them goes back
 * to Finance. `before` and `after` are the asset rows around the edit, in the same transaction.
 */
export async function reviewAgainIfChanged(
  db: Db,
  c: PoolClient,
  actor: Actor,
  before: any,
  after: any,
  reason: string,
): Promise<void> {
  if (before.finance_status !== 'APPROVED' || can(actor, 'asset.finance_edit')) return;
  const show = (value: unknown) => (value == null || value === '' ? 'empty' : String(value));
  const changed = REVIEWED.filter(([column]) => show(before[column]) !== show(after[column]));
  if (!changed.length) return;
  const names = changed.map(([, label]) => label).join(', ');
  // The edit itself already moved the version on.
  await db.query("UPDATE assets SET finance_status='PENDING' WHERE id=$1", [after.id], c);
  await db.audit(c, actor, 'asset', after.id, 'FINANCE_RESUBMITTED', {
    via: 'edit',
    changes: Object.fromEntries(
      changed.map(([column]) => [column, { from: show(before[column]), to: show(after[column]) }]),
    ),
  });
  // Names only: a team member who reads these notes may not be allowed to see the cost.
  await db.query(
    "INSERT INTO finance_comments(asset_id,author_id,body,entry_type) VALUES($1,$2,$3,'EVENT')",
    [after.id, actor.id, `Changed after approval (${names}), so it is back with Finance. Reason: ${reason}`],
    c,
  );
  await submitAssetToFinance(db, c, actor, after, 'edit', {
    audit: false,
    detail: changed
      .map(([column, label]) => `${label}: ${show(before[column])} → ${show(after[column])}`)
      .join('; '),
  });
}

/**
 * Puts a freshly registered asset in front of Finance. The asset row is already in the
 * review queue (finance_pending=true => finance_status PENDING, shown as "Submitted"); this
 * records the submission and notifies every active FINANCE user, in-app and by email, through
 * the existing outbox. Runs in the caller's transaction so it commits or rolls back with the
 * asset. Assets without a cost or invoice are still submitted and flagged "missing cost" in the
 * queue (finance.ts derives the flag), because Finance is the one who completes those fields.
 */
export async function submitAssetToFinance(
  db: Db,
  c: PoolClient,
  actor: { id: string },
  asset: { id: string; asset_code: string; description: string; purchase_cost?: string | null },
  via = 'create',
  options: { audit?: boolean; detail?: string } = {},
): Promise<void> {
  const missing = asset.purchase_cost == null;
  const resubmitted = via !== 'create';
  // Resubmissions already record FINANCE_RESUBMITTED; only new submissions are audited here.
  if (options.audit !== false)
    await db.audit(c, actor as any, 'asset', asset.id, 'FINANCE_SUBMITTED', {
      via,
      missingCost: missing,
    });
  const recipients = (
    await db.query(
      `SELECT DISTINCT u.email FROM users u JOIN user_roles r ON r.user_id=u.id
       WHERE r.role_code='FINANCE' AND u.state='ACTIVE' AND u.email_verified_at IS NOT NULL`,
      [],
      c,
    )
  ).map((r) => r.email);
  // Edited after approval, corrected after a rejection, or new.
  const state = via === 'edit' ? 'was changed after approval' : 'was corrected and resubmitted';
  const subject = resubmitted
    ? `Asset ${asset.asset_code} ${state}`
    : `Asset ${asset.asset_code} awaits Finance review`;
  const what = resubmitted ? state : 'was registered and needs review';
  const note = missing ? ' Cost is missing; please add it while approving.' : '';
  await db.query(
    `INSERT INTO in_app_announcements(title,message,path,created_by,audience)
     VALUES($1,$2,'/assets',$3,'FINANCE')`,
    [subject.slice(0, 100), `${asset.description.slice(0, 300)} ${what}.${note}${options.detail ? ` ${options.detail}` : ''}`.slice(0, 500), actor.id],
    c,
  );
  if (recipients.length)
    // A resubmission can happen many times, so its key must be unique per event.
    await db.notify(
      c,
      resubmitted
        ? `finance-resubmitted:${asset.id}:${Date.now()}`
        : `finance-submitted:${asset.id}:${via}`,
      'finance_submitted',
      recipients,
      {
        subject,
        text: `Asset ${asset.asset_code} (${asset.description}) ${resubmitted ? `${state}, and is back` : 'was registered and is waiting'} in the Finance review queue.${note}\n\nOpen Finance review in the portal to approve or reject it.`,
        vars: {
          asset_code: asset.asset_code,
          asset_description: asset.description,
          state: resubmitted ? state : 'was registered',
          cost_note: missing ? '\n\nThe purchase cost is missing; please add it while approving.' : '',
          link: '/finance',
        },
      },
    );
}

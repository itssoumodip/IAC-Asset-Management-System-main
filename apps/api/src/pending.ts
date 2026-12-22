import { Controller, Get, Inject, Injectable, Req, UseGuards } from '@nestjs/common';
import { Db } from './db';
import { IT_TEAM_ID, assetScope } from './domain-helpers';
import { can, teamsFor } from './policy';
import { type Actor, AuthRequest, SessionGuard } from './security';

/**
 * "Waiting on you": everything that is pending on the signed-in person, as counts with a link to
 * the page where they act. One SQL statement of count sub-queries, only for the checks that
 * person may act on (the same permission rules as the pages the links open).
 */

export type PendingTone = 'danger' | 'warning' | 'neutral';
export interface PendingItem {
  key: PendingKey;
  label: string;
  count: number;
  href: string;
  tone: PendingTone;
}

/** Shown in this order (most urgent kinds of work first). */
export const PENDING_KEYS = [
  'request_approvals',
  'request_changes',
  'request_lines_decide',
  'request_handover',
  'request_held',
  'transfers',
  'assets_to_confirm',
  'disputes_to_resolve',
  'asset_edits',
  'finance_review',
  'subscription_invoices',
  'finance_rejected',
  'tickets_mine',
  'tickets_unowned',
  'maintenance_due',
  'verification_items',
  'to_buy',
  'subscriptions_renewing',
  'insurance_ending',
  'assets_reported',
] as const;
export type PendingKey = (typeof PENDING_KEYS)[number];

/** The roles that own protected asset fields and review edits to them (as the Approvals page). */
const EDIT_REVIEWER_ROLES = ['SUPER_ADMIN', 'STORE', 'AUDITOR', 'TECHNICIAN'];

type PendingActor = Pick<Actor, 'id' | 'roles' | 'teams'>;

const teamIdsOf = (actor: PendingActor) => (actor.teams ?? []).map((t) => t.teamId);
const leadTeamIdsOf = (actor: PendingActor) =>
  (actor.teams ?? []).filter((t) => t.level === 'LEAD').map((t) => t.teamId);
const isSuper = (actor: PendingActor) => actor.roles.includes('SUPER_ADMIN');

/**
 * Which checks apply to this person: only work they can actually do, on a page they can open.
 * Pure, so it is unit-tested without a database.
 */
export function pendingChecks(actor: PendingActor): Set<PendingKey> {
  const keys = new Set<PendingKey>();
  const superAdmin = isSuper(actor);
  const teams = teamIdsOf(actor);
  const leads = leadTeamIdsOf(actor);
  const decider = can(actor, 'approvals.act') || can(actor, 'system.admin');
  // Everyone: approvals as reporting manager or named approver, own requests sent back,
  // items to confirm and items they reported.
  keys.add('request_approvals');
  keys.add('request_changes');
  keys.add('assets_to_confirm');
  keys.add('assets_reported');
  // Older request lines from before the approval flow: decided by the handling team's lead.
  if (decider && (superAdmin || leads.length)) keys.add('request_lines_decide');
  // Approved lines the person's team hands over (Requests → Team requests).
  if (superAdmin || teams.length) keys.add('request_handover');
  // Requests nobody can approve until an admin reassigns them.
  if (can(actor, 'system.admin')) keys.add('request_held');
  // Team transfers wait on the receiving team (Approvals → Transfers).
  if (decider && (superAdmin || teams.length)) keys.add('transfers');
  // Disputed handovers: the team that holds custody of the asset sorts them out.
  const custody = teamsFor(actor, 'asset.custody');
  if (custody === 'ALL' || custody.length) keys.add('disputes_to_resolve');
  if (actor.roles.some((r) => EDIT_REVIEWER_ROLES.includes(r))) keys.add('asset_edits');
  if (can(actor, 'asset.finance_edit')) {
    keys.add('finance_review');
    keys.add('subscription_invoices');
  }
  // Assets Finance sent back: fixed by the owning team (people who may edit them).
  const editTeams = teamsFor(actor, 'asset.edit');
  if (editTeams === 'ALL' ? superAdmin : editTeams.length) keys.add('finance_rejected');
  if (can(actor, 'ticket.work')) {
    keys.add('tickets_mine');
    if (superAdmin || teams.length) keys.add('tickets_unowned');
    keys.add('maintenance_due');
  }
  if (can(actor, 'verification.perform')) keys.add('verification_items');
  if (can(actor, 'procurement.view')) keys.add('to_buy');
  // Informational reminders only for the people whose job they are (not every Super Admin).
  if (teams.includes(IT_TEAM_ID)) keys.add('subscriptions_renewing');
  if (actor.roles.includes('INSURER')) keys.add('insurance_ending');
  return keys;
}

const LABELS: Record<PendingKey, { one: string; many: string; tone: PendingTone }> = {
  request_approvals: { one: 'Request waiting for your approval', many: 'Requests waiting for your approval', tone: 'warning' },
  request_changes: { one: 'Request sent back to you to update', many: 'Requests sent back to you to update', tone: 'warning' },
  request_lines_decide: { one: 'Requested item waiting for your decision', many: 'Requested items waiting for your decision', tone: 'warning' },
  request_handover: { one: 'Approved item for your team to hand over', many: 'Approved items for your team to hand over', tone: 'warning' },
  request_held: { one: 'Request held with no approver', many: 'Requests held with no approver', tone: 'danger' },
  transfers: { one: 'Team transfer to accept', many: 'Team transfers to accept', tone: 'warning' },
  assets_to_confirm: { one: 'Item to confirm you received', many: 'Items to confirm you received', tone: 'warning' },
  disputes_to_resolve: { one: 'Handover the holder disputed', many: 'Handovers the holders disputed', tone: 'danger' },
  asset_edits: { one: 'Asset edit to review', many: 'Asset edits to review', tone: 'warning' },
  finance_review: { one: 'Asset waiting for Finance review', many: 'Assets waiting for Finance review', tone: 'warning' },
  subscription_invoices: { one: 'Subscription invoice to review', many: 'Subscription invoices to review', tone: 'warning' },
  finance_rejected: { one: 'Asset Finance sent back to fix', many: 'Assets Finance sent back to fix', tone: 'danger' },
  tickets_mine: { one: 'Support ticket assigned to you', many: 'Support tickets assigned to you', tone: 'warning' },
  tickets_unowned: { one: 'Support ticket nobody has taken', many: 'Support tickets nobody has taken', tone: 'danger' },
  maintenance_due: { one: 'Maintenance due this week or overdue', many: 'Maintenance jobs due this week or overdue', tone: 'warning' },
  verification_items: { one: 'Asset left to check in your verification', many: 'Assets left to check in your verification', tone: 'neutral' },
  to_buy: { one: 'Approved item to buy (none in store)', many: 'Approved items to buy (none in store)', tone: 'warning' },
  subscriptions_renewing: { one: 'Subscription renewing within 7 days', many: 'Subscriptions renewing within 7 days', tone: 'neutral' },
  insurance_ending: { one: 'Asset insurance ending within 30 days', many: 'Asset insurance ending within 30 days', tone: 'neutral' },
  assets_reported: { one: 'Item you reported, with the team to check', many: 'Items you reported, with the team to check', tone: 'neutral' },
};

/** Where each row opens: the page (and tab or filter) where the person acts. */
export function pendingHref(key: PendingKey, actor: PendingActor): string {
  switch (key) {
    case 'request_approvals':
      return '/requests?tab=approve';
    case 'request_changes':
      return '/requests?tab=mine';
    case 'request_handover':
      return '/requests?tab=team';
    case 'request_held':
      return '/requests?tab=all';
    case 'request_lines_decide':
      return '/approvals?tab=requests';
    case 'transfers':
      return '/approvals?tab=transfers';
    case 'asset_edits':
      return '/approvals?tab=asset-edits';
    case 'assets_to_confirm':
    case 'assets_reported':
      return '/my-assets';
    case 'disputes_to_resolve':
      return '/assets?attention=disputed';
    case 'finance_review':
    case 'subscription_invoices':
      return '/finance';
    case 'finance_rejected':
      return '/assets?attention=finance_rejected';
    case 'tickets_mine':
      return `/tickets?ownerId=${encodeURIComponent(actor.id)}&status=OPEN,IN_PROGRESS`;
    case 'tickets_unowned':
      return isSuper(actor) ? '/tickets?unowned=1' : `/tickets?unowned=1&teamId=${teamIdsOf(actor).join(',')}`;
    case 'maintenance_due':
      return '/maintenance';
    case 'verification_items':
      return '/verification';
    case 'to_buy':
      return '/procurement';
    case 'subscriptions_renewing':
      return '/subscriptions';
    case 'insurance_ending':
      return '/insurance';
  }
}

/** Rows with a count above zero, in the fixed order, with their label, link and tone. */
export function pendingRows(
  counts: Partial<Record<PendingKey, number>>,
  actor: PendingActor,
): PendingItem[] {
  const rows: PendingItem[] = [];
  for (const key of PENDING_KEYS) {
    const count = Number(counts[key] ?? 0);
    if (!(count > 0)) continue;
    const l = LABELS[key];
    rows.push({ key, label: count === 1 ? l.one : l.many, count, href: pendingHref(key, actor), tone: l.tone });
  }
  return rows;
}

const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const NO_ID = '00000000-0000-0000-0000-000000000000';
const IN_STOCK = "('In Store','Ready to Assign')";

/** The count sub-query for each check; `p` adds a parameter and returns its placeholder. */
function countSql(key: PendingKey, actor: PendingActor, p: (value: unknown) => string): string {
  const me = () => p(actor.id);
  const superAdmin = isSuper(actor);
  const ids = (list: string[]) => `${p(list.length ? list : [NO_ID])}::uuid[]`;
  const teamFilter = (column: string, list: 'ALL' | string[]) =>
    list === 'ALL' ? 'TRUE' : `${column}=ANY(${ids(list)})`;
  switch (key) {
    case 'request_approvals': {
      const id = me();
      return `SELECT count(*) FROM asset_requests r
        WHERE r.waiting_on_id=${id} AND r.stage IN ('MANAGER','APPROVER') AND r.requester_id<>${id}`;
    }
    case 'request_changes':
      return `SELECT count(*) FROM asset_requests r WHERE r.requester_id=${me()} AND r.stage='CHANGES_REQUESTED'`;
    case 'request_lines_decide':
      return `SELECT count(*) FROM asset_request_items i JOIN asset_requests r ON r.id=i.request_id
        WHERE i.status='PENDING' AND r.stage='FULFILMENT'
          AND ${teamFilter('i.handling_team_id', superAdmin ? 'ALL' : leadTeamIdsOf(actor))}`;
    case 'request_handover':
      return `SELECT count(*) FROM asset_request_items i JOIN asset_requests r ON r.id=i.request_id
        WHERE i.status='APPROVED' AND r.stage='FULFILMENT'
          AND ${teamFilter('i.handling_team_id', superAdmin ? 'ALL' : teamIdsOf(actor))}`;
    case 'request_held':
      return `SELECT count(*) FROM asset_requests r LEFT JOIN users w ON w.id=r.waiting_on_id
        WHERE r.stage IN ('MANAGER','APPROVER') AND (r.waiting_on_id IS NULL
          OR NOT (w.state<>'DISABLED' AND w.left_at IS NULL AND w.merged_into_user_id IS NULL))`;
    case 'transfers':
      return `SELECT count(*) FROM asset_team_transfers x
        WHERE x.state='REQUESTED' AND ${teamFilter('x.to_team_id', superAdmin ? 'ALL' : teamIdsOf(actor))}`;
    case 'assets_to_confirm':
    case 'assets_reported':
      return `SELECT count(*) FROM assignments g JOIN assets a ON a.id=g.asset_id
        WHERE g.user_id=${me()} AND g.ended_at IS NULL AND a.removed_at IS NULL
          AND g.acknowledgement='${key === 'assets_to_confirm' ? 'PENDING' : 'DISPUTED'}'`;
    case 'disputes_to_resolve':
      return `SELECT count(*) FROM assignments g JOIN assets a ON a.id=g.asset_id
        WHERE g.ended_at IS NULL AND g.acknowledgement='DISPUTED' AND a.removed_at IS NULL
          AND ${teamFilter('a.owning_team_id', teamsFor(actor, 'asset.custody'))}`;
    case 'asset_edits':
      return superAdmin
        ? `SELECT count(*) FROM asset_change_requests r WHERE r.status='PENDING'`
        : `SELECT count(*) FROM asset_change_requests r WHERE r.status='PENDING' AND r.owner_role=ANY(${p(
            actor.roles.filter((role) => EDIT_REVIEWER_ROLES.includes(role)),
          )}::text[])`;
    case 'finance_review':
      return `SELECT count(*) FROM assets a WHERE a.removed_at IS NULL AND a.finance_status='PENDING'`;
    case 'subscription_invoices':
      return `SELECT count(*) FROM subscription_invoices si WHERE si.status='PENDING'`;
    case 'finance_rejected':
      return `SELECT count(*) FROM assets a WHERE a.removed_at IS NULL AND a.finance_status='REJECTED'
          AND ${teamFilter('a.owning_team_id', teamsFor(actor, 'asset.edit'))}`;
    case 'tickets_mine':
      return `SELECT count(*) FROM tickets t WHERE t.owner_id=${me()} AND t.status<>'COMPLETED'`;
    case 'tickets_unowned':
      return `SELECT count(*) FROM tickets t WHERE t.owner_id IS NULL AND t.status<>'COMPLETED'
          AND ${teamFilter('t.team_id', superAdmin ? 'ALL' : teamIdsOf(actor))}`;
    case 'maintenance_due': {
      const values: unknown[] = [];
      // assetScope numbers its own parameters from 1; renumber them into this statement.
      const scope = assetScope(actor as Actor, values).replace(/\$(\d+)/g, (_m, n) => p(values[Number(n) - 1]));
      return `SELECT count(*) FROM maintenance_schedules s JOIN assets a ON a.id=s.asset_id
        WHERE s.active AND a.removed_at IS NULL AND s.next_due <= ${TODAY} + 7 AND ${scope}`;
    }
    case 'verification_items':
      // Assets in the person's open rounds (the round's location and every place inside it)
      // that nobody has checked yet in that round.
      return `WITH RECURSIVE mine AS (
          SELECT vc.id AS cycle_id, vc.location_id FROM verification_cycles vc
           WHERE vc.status='ACTIVE' AND vc.auditor_id=${me()}
          UNION ALL
          SELECT m.cycle_id, l.id FROM mine m JOIN locations l ON l.parent_id=m.location_id)
        SELECT count(DISTINCT m.cycle_id::text || a.id::text) FROM mine m JOIN assets a ON a.location_id=m.location_id
         WHERE a.removed_at IS NULL AND a.status NOT IN ('Retired','Disposed','Sold','Scrapped')
           AND NOT EXISTS (SELECT 1 FROM verification_items vi WHERE vi.cycle_id=m.cycle_id
                            AND vi.asset_id=a.id AND vi.verification_status<>'PENDING')`;
    case 'to_buy':
      return `SELECT count(*) FROM asset_request_items i JOIN asset_requests r ON r.id=i.request_id
        WHERE i.status='APPROVED' AND r.stage='FULFILMENT'
          AND NOT EXISTS (SELECT 1 FROM assets a WHERE a.asset_type=i.asset_type_code AND a.removed_at IS NULL AND a.status IN ${IN_STOCK})`;
    case 'subscriptions_renewing':
      return `SELECT count(*) FROM subscriptions s
        WHERE s.status IN ('ACTIVE','TRIAL') AND s.renewal_date BETWEEN ${TODAY} AND ${TODAY} + 7`;
    case 'insurance_ending':
      return `SELECT count(*) FROM assets a WHERE a.removed_at IS NULL
          AND a.insurance_expiry BETWEEN ${TODAY} AND ${TODAY} + 30`;
  }
}

/** The one statement for this person: `SELECT (sub-query)::int AS "key", …`. */
export function pendingQuery(actor: PendingActor): { sql: string; values: unknown[] } {
  const values: unknown[] = [];
  const p = (value: unknown) => {
    values.push(value);
    return `$${values.length}`;
  };
  const columns = PENDING_KEYS.filter((key) => pendingChecks(actor).has(key)).map(
    (key) => `(${countSql(key, actor, p)})::int AS "${key}"`,
  );
  return { sql: `SELECT ${columns.join(',\n')}`, values };
}

@Injectable()
export class PendingService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async forUser(actor: PendingActor): Promise<{ items: PendingItem[]; total: number }> {
    const { sql, values } = pendingQuery(actor);
    const [counts] = await this.db.query(sql, values);
    const items = pendingRows(counts ?? {}, actor);
    return { items, total: items.reduce((sum, item) => sum + item.count, 0) };
  }
}

@Controller('me')
@UseGuards(SessionGuard)
export class PendingController {
  constructor(@Inject(PendingService) private readonly service: PendingService) {}

  /** Everything waiting on the signed-in person, with counts and where to act. */
  @Get('pending')
  pending(@Req() req: AuthRequest) {
    return this.service.forUser(req.user);
  }
}

import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Put,
  Query,
  Req,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { Db } from './db';
import { emailType } from './email-catalog';
import { camel, id, parse, text } from './domain-helpers';
import { AuthRequest, SessionGuard } from './security';
import { assertCan, can } from './policy';
import {
  type Approver,
  type RequestStage,
  type Route,
  type RouteInput,
  CLOSED_STAGES,
  STAGE_LABEL,
  canCancel,
  canDecide,
  commentRequired,
  routeOnSubmit,
  routeToApprover,
  stageWhenLinesDone,
} from './request-workflow';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const comment = z.string().trim().max(2000);
const lineInput = z
  .object({
    /** A subcategory from the list, or, with `custom`, the name the requester typed. */
    assetType: text(100),
    quantity: z.number().int().min(1).max(50),
    // What exactly is needed, e.g. "16 GB RAM, for video editing" (optional).
    specification: text(500).nullable().optional(),
    /** Not in the list: typed in by the requester. */
    custom: z.boolean().optional(),
    /** For a typed-in item: an IT item goes to the IT team, anything else to the Admin team. */
    itItem: z.boolean().optional(),
  })
  .strict();
const createInput = z
  .object({
    items: z.array(lineInput).min(1).max(20),
    neededBy: isoDate.nullable().optional(),
    remarks: text(1000).nullable().optional(),
  })
  .strict();
const fulfilInput = z.object({ assetIds: z.array(z.string().uuid()).max(50).optional() }).strict();
export const requestDecisionInput = z
  .object({ decision: z.enum(['APPROVE', 'REJECT']), reason: z.string().trim().max(1000).optional().default('') })
  .strict()
  .superRefine((decision, context) => {
    if (decision.decision === 'REJECT' && !decision.reason)
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'A reason is required to reject' });
  });
export const approvalActionInput = z
  .object({ action: z.enum(['APPROVE', 'REJECT', 'SEND_BACK']), comment: comment.optional().default('') })
  .strict()
  .superRefine((value, context) => {
    if (commentRequired(value.action) && !value.comment)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['comment'],
        message: value.action === 'REJECT' ? 'Say why it is not approved' : 'Say what needs to change',
      });
  });
const commentInput = z.object({ comment: comment.min(1, 'Write a comment') }).strict();
const cancelInput = z.object({ comment: comment.optional().default('') }).strict();
const reassignInput = z
  .object({ userId: z.string().uuid(), comment: comment.min(1, 'Say why it is reassigned') })
  .strict();
const settingsInput = z
  .object({ approverId: z.string().uuid().nullable(), approverTitle: z.string().trim().min(1).max(60) })
  .strict();
const listQuery = z
  .object({ stage: z.enum(['OPEN', 'HELD', 'ALL', 'MANAGER', 'APPROVER', 'CHANGES_REQUESTED', 'FULFILMENT', 'COMPLETED', 'REJECTED', 'CANCELLED']).optional() })
  .strict();
const peopleQuery = z.object({ q: z.string().trim().max(100).optional() }).strict();

const IN_STOCK = "('In Store','Ready to Assign')";
/**
 * A person who can approve: still with IAC and not switched off. Zoho People staff who have not
 * signed in yet count (state DIRECTORY / INVITED): the request waits for them to sign in.
 */
const ACTIVE_SQL = (u: string) =>
  `(${u}.state<>'DISABLED' AND ${u}.left_at IS NULL AND ${u}.merged_into_user_id IS NULL)`;
/** Can be emailed: an approver whose address is confirmed in the portal or comes from Zoho People. */
const MAILABLE_SQL = (u: string) =>
  `(${ACTIVE_SQL(u)} AND (${u}.email_verified_at IS NOT NULL OR ${u}.zoho_record_id IS NOT NULL))`;
/** The IT team arranges requests, so it follows every request, but only once the CCO has approved it. */
const inItTeam = (req: AuthRequest) => (req.user.teams ?? []).some((t) => t.teamCode === 'IT');
const seesAll = (req: AuthRequest) => can(req.user, 'system.admin') || inItTeam(req);
/** The request has passed the named approver (CCO) and reached the team at least once. */
const CLEARED_SQL = (r: string) =>
  `EXISTS (SELECT 1 FROM asset_request_events ce WHERE ce.request_id=${r}.id AND ce.to_stage='FULFILMENT')`;
const isSuper = (req: AuthRequest) => req.user.roles.includes('SUPER_ADMIN');
const leadOf = (req: AuthRequest, teamId: string | null) =>
  !!teamId && (req.user.teams ?? []).some((t) => t.teamId === teamId && t.level === 'LEAD');
const memberOf = (req: AuthRequest, teamId: string | null) =>
  !!teamId && (req.user.teams ?? []).some((t) => t.teamId === teamId);
const NO_IDS = ['00000000-0000-0000-0000-000000000000'];

type ActedAs = 'REQUESTER' | 'MANAGER' | 'APPROVER' | 'TEAM' | 'ADMIN' | 'SYSTEM';
type EventAction =
  | 'SUBMITTED'
  | 'RESUBMITTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'SENT_BACK'
  | 'COMMENTED'
  | 'REASSIGNED'
  | 'SKIPPED'
  | 'HELD'
  | 'FULFILLED'
  | 'DECLINED'
  | 'CANCELLED'
  | 'COMPLETED';
interface EventInput {
  actor: AuthRequest['user'] | null;
  actedAs: ActedAs;
  label: string;
  action: EventAction;
  from?: string | null;
  to?: string | null;
  comment?: string | null;
  details?: object;
  itemId?: string | null;
}
interface RequestRow {
  id: string;
  request_number: string;
  requester_id: string;
  requester_name: string;
  requester_email: string;
  stage: RequestStage;
  waiting_on_id: string | null;
  manager_id: string | null;
  cancelled_at: string | null;
  version: number;
}

const itemsText = (items: { quantity: number; asset_type_code?: string; assetType?: string }[]) =>
  items.map((i) => `${i.quantity} × ${i.asset_type_code ?? i.assetType}`).join(', ');
const requestLink = (requestId: string) => `/requests?open=${requestId}`;

/**
 * Item requests. The requester picks item types (or types one in), then the request goes to their
 * reporting manager, then to the named approver an admin chooses (e.g. the CCO), then to the team
 * that handles each item (IT or Admin), which hands it over. Every step is recorded.
 */
@Injectable()
export class RequestsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  /** What can be requested: every active subcategory and the team that handles it. No stock. */
  async catalog() {
    const rows = await this.db.query(
      `SELECT p.asset_type_code, p.category_code, coalesce(p.handling_team_id,cp.handling_team_id) AS team_id,
              t.code AS team_code, t.name AS team_name
         FROM asset_type_policies p
         JOIN reference_values v ON v.kind='ASSET_TYPE' AND v.code=p.asset_type_code AND v.active
         LEFT JOIN category_policies cp ON cp.category_code=p.category_code
         LEFT JOIN teams t ON t.id=coalesce(p.handling_team_id,cp.handling_team_id)
        WHERE p.requestable
        ORDER BY p.category_code, p.asset_type_code`,
    );
    return { items: rows.map(camel) };
  }

  /* ------------------------------------------------------------------ recording and routing */

  private async event(c: PoolClient, requestId: string, e: EventInput): Promise<string> {
    const [row] = await this.db.query(
      `INSERT INTO asset_request_events(request_id,item_id,actor_id,acted_as,acted_as_label,action,from_stage,to_stage,comment,details)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
      [
        requestId,
        e.itemId ?? null,
        e.actor?.id ?? null,
        e.actedAs,
        e.label,
        e.action,
        e.from ?? null,
        e.to ?? null,
        e.comment?.trim() || null,
        e.details ?? {},
      ],
      c,
    );
    await this.db.audit(c, e.actor, 'asset_request', requestId, `REQUEST_${e.action}`, {
      actedAs: e.actedAs,
      label: e.label,
      from: e.from ?? null,
      to: e.to ?? null,
      comment: e.comment?.trim() || null,
      ...(e.itemId ? { itemId: e.itemId } : {}),
      ...(e.details ?? {}),
    });
    return row.id;
  }

  private async settings(c?: PoolClient) {
    const [row] = await this.db.query(
      `SELECT s.approver_id,s.approver_title,s.updated_at,s.version,u.display_name AS approver_name,u.email AS approver_email,
              ${ACTIVE_SQL('u')} AS approver_active,
              EXISTS(SELECT 1 FROM user_photos p WHERE p.user_id=u.id) AS approver_has_photo
         FROM request_approval_settings s LEFT JOIN users u ON u.id=s.approver_id`,
      [],
      c,
    );
    // People see this step simply as "the approver": the stored title (e.g. CCO) is not shown.
    return { ...(row ?? { approver_id: null, approver_active: false, version: 1 }), approver_title: 'approver' };
  }

  /** Requester's reporting manager (from Zoho People) and the named approver, for routing. */
  private async routeInput(c: PoolClient | undefined, requesterId: string): Promise<RouteInput & { managerId: string | null }> {
    const [person] = await this.db.query(
      `SELECT m.id,m.display_name,${ACTIVE_SQL('m')} AS active
         FROM users r LEFT JOIN users m ON m.id=r.manager_id WHERE r.id=$1`,
      [requesterId],
      c,
    );
    const s = await this.settings(c);
    const manager: Approver | null = person?.id
      ? { id: person.id, name: person.display_name, active: !!person.active }
      : null;
    const approver: Approver | null = s.approver_id
      ? { id: s.approver_id, name: s.approver_name, active: !!s.approver_active }
      : null;
    return { requesterId, manager, approver, approverTitle: s.approver_title, managerId: manager?.id ?? null };
  }

  /**
   * Who a new request from this person would go to, shown before they send it: their reporting
   * manager, then the named approver, then the team (each step may be skipped, as when sending).
   */
  async routePreview(req: AuthRequest) {
    const routing = await this.routeInput(undefined, req.user.id);
    const route = routeOnSubmit(routing);
    const after = route.stage === 'MANAGER' ? routeToApprover(routing, [routing.manager!.id]) : route;
    const skipped = (stage: 'MANAGER' | 'APPROVER') =>
      [...route.notes, ...(after === route ? [] : after.notes)].find((n) => n.stage === stage && n.kind === 'SKIPPED')?.text ?? null;
    return {
      manager: routing.manager ? { name: routing.manager.name } : null,
      managerSkipped: skipped('MANAGER'),
      approver: routing.approver ? { name: routing.approver.name } : null,
      approverSkipped: skipped('APPROVER'),
    };
  }

  /** People (other than the requester) who approved since the last (re)submission. */
  private async approvedThisRound(c: PoolClient, requestId: string): Promise<string[]> {
    const rows = await this.db.query(
      `SELECT e.actor_id FROM asset_request_events e
        WHERE e.request_id=$1 AND e.action='APPROVED' AND e.actor_id IS NOT NULL AND e.item_id IS NULL
          AND e.created_at >= coalesce((SELECT max(s.created_at) FROM asset_request_events s
                                         WHERE s.request_id=$1 AND s.action IN ('SUBMITTED','RESUBMITTED')), '-infinity')`,
      [requestId],
      c,
    );
    return rows.map((r) => r.actor_id);
  }

  private async lockRequest(c: PoolClient, requestId: string): Promise<RequestRow> {
    id(requestId);
    const [row] = await this.db.query(
      `SELECT r.id,r.request_number,r.requester_id,r.stage,r.waiting_on_id,r.manager_id,r.cancelled_at,r.version,
              u.display_name AS requester_name,u.email AS requester_email
         FROM asset_requests r JOIN users u ON u.id=r.requester_id WHERE r.id=$1 FOR UPDATE OF r`,
      [requestId],
      c,
    );
    if (!row) throw new NotFoundException('Request not found');
    return row;
  }

  private async emailOf(c: PoolClient, userIds: (string | null | undefined)[]): Promise<string[]> {
    const ids = [...new Set(userIds.filter((v): v is string => !!v))];
    if (!ids.length) return [];
    return (
      await this.db.query(`SELECT u.email FROM users u WHERE u.id=ANY($1::uuid[]) AND ${MAILABLE_SQL('u')}`, [ids], c)
    ).map((r) => r.email);
  }

  private async itemsOf(c: PoolClient, requestId: string) {
    return this.db.query(
      `SELECT i.id,i.asset_type_code,i.quantity,i.status,i.handling_team_id,t.name AS team_name
         FROM asset_request_items i LEFT JOIN teams t ON t.id=i.handling_team_id
        WHERE i.request_id=$1 ORDER BY i.asset_type_code`,
      [requestId],
      c,
    );
  }

  private stepLabel(stage: RequestStage, title: string) {
    return stage === 'MANAGER' ? 'Reporting manager' : stage === 'APPROVER' ? title : STAGE_LABEL[stage];
  }

  /**
   * Moves the request to where `route` says, recording skipped / held steps, and tells the next
   * approver (or the handling teams) and the requester.
   */
  private async applyRoute(c: PoolClient, r: RequestRow, from: RequestStage, route: Route, title: string) {
    const nextStage: RequestStage = route.stage;
    await this.db.query(
      `UPDATE asset_requests SET stage=$2,waiting_on_id=$3,version=version+1 WHERE id=$1`,
      [r.id, nextStage, route.waitingOnId],
      c,
    );
    for (const n of route.notes)
      await this.event(c, r.id, {
        actor: null,
        actedAs: 'SYSTEM',
        label: 'System',
        action: n.kind,
        from: n.stage,
        to: n.kind === 'SKIPPED' ? null : n.stage,
        comment: n.text,
        details: { reason: n.reason },
      });
    const items = await this.itemsOf(c, r.id);
    const number = String(r.request_number);
    if (nextStage === 'FULFILMENT') {
      await this.db.query(
        "UPDATE asset_request_items SET status='APPROVED',decided_at=now() WHERE request_id=$1 AND status='PENDING'",
        [r.id],
        c,
      );
      for (const line of items.filter((i) => i.status === 'PENDING' && i.handling_team_id)) {
        const team = (
          await this.db.query(
            `SELECT DISTINCT u.email FROM team_memberships m JOIN users u ON u.id=m.user_id
              WHERE m.team_id=$1 AND u.id<>$2 AND ${MAILABLE_SQL('u')}`,
            [line.handling_team_id, r.requester_id],
            c,
          )
        ).map((x) => x.email);
        if (team.length)
          await this.db.notify(c, `request-item-to-hand-over:${line.id}`, 'request_to_hand_over', team, {
            subject: `Request #${number}: hand over ${line.quantity} × ${line.asset_type_code}`,
            text: `${line.quantity} × ${line.asset_type_code} was approved for ${r.requester_name}.\n\nOpen Requests → Team requests in the portal to hand it over.`,
            vars: {
              request_number: number,
              item: line.asset_type_code,
              quantity: String(line.quantity),
              requester: r.requester_name,
              link: '/requests?tab=team',
            },
          });
      }
      const teams = [...new Set(items.map((i) => i.team_name).filter(Boolean))].join(' and ') || 'the team';
      await this.tellRequester(c, r, `stage-${route.stage}`, {
        update: `Your request has been approved and is now with the ${teams} team to hand over.`,
        next: 'The team will hand the items over to you. You will get another email when each one is ready.',
      });
      return;
    }
    if (route.waitingOnId) {
      const to = await this.emailOf(c, [route.waitingOnId]);
      const step = this.stepLabel(nextStage, title);
      if (to.length)
        await this.db.notify(c, `request-approval:${r.id}:${nextStage}:${route.waitingOnId}:${Date.now()}`,
          // Step 2 has its own email so it can be switched on for the CCO on its own.
          nextStage === 'APPROVER' ? 'request_cco_approval' : 'request_approval_needed',
          to,
          {
          subject: `Request #${number} from ${r.requester_name} needs your approval`,
          text: `${r.requester_name} has asked for ${itemsText(items)}.\n\nOpen Requests → To approve in the portal to approve, send back or reject it.`,
          vars: {
            request_number: number,
            requester: r.requester_name,
            step,
            items: itemsText(items),
            link: requestLink(r.id),
          },
        });
      if (from !== nextStage)
        await this.tellRequester(c, r, `stage-${nextStage}-${route.waitingOnId}`, {
          update: `Your request is now waiting for approval from ${nextStage === 'MANAGER' ? 'your reporting manager' : `the ${title}`}.`,
          next: 'You will get an email when it moves on.',
        });
    }
  }

  private async tellRequester(
    c: PoolClient,
    r: RequestRow,
    key: string,
    m: { update: string; next: string; comment?: string },
  ) {
    const to = await this.emailOf(c, [r.requester_id]);
    if (!to.length) return;
    await this.db.notify(c, `request-update:${r.id}:${key}:${Date.now()}`, 'request_update', to, {
      subject: `Request #${r.request_number}: ${m.update.replace(/\.$/, '')}`,
      text: `${m.update}\n\n${m.comment ? `Comment: ${m.comment}\n\n` : ''}${m.next}`,
      vars: {
        request_number: String(r.request_number),
        update: m.update,
        // Empty when nobody wrote one: the email then leaves the Comment row out.
        comment: m.comment || '',
        next_step: m.next,
        link: requestLink(r.id),
      },
    });
  }

  /* ------------------------------------------------------------------ raising */

  /** Checks the lines and works out each one's category and handling team. */
  private async resolveLines(c: PoolClient, lines: z.infer<typeof lineInput>[]) {
    const names = lines.map((l) => l.assetType.trim().toLowerCase());
    if (new Set(names).size !== names.length)
      throw new UnprocessableEntityException('Each item can appear once; change its quantity instead');
    const known: { code: string; category: string; team_id: string | null }[] = await this.db.query(
      `SELECT p.asset_type_code AS code, p.category_code AS category,
              coalesce(p.handling_team_id,cp.handling_team_id) AS team_id
         FROM asset_type_policies p
         JOIN reference_values v ON v.kind='ASSET_TYPE' AND v.code=p.asset_type_code AND v.active
         LEFT JOIN category_policies cp ON cp.category_code=p.category_code
        WHERE lower(p.asset_type_code)=ANY($1::text[])`,
      [names],
      c,
    );
    const teams = await this.db.query(`SELECT id,code FROM teams WHERE code IN ('IT','ADM') AND active`, [], c);
    const it = teams.find((t) => t.code === 'IT')?.id ?? null;
    const admin = teams.find((t) => t.code === 'ADM')?.id ?? null;
    const missing: string[] = [];
    const resolved = lines.map((line) => {
      const match = known.find((k) => k.code.toLowerCase() === line.assetType.trim().toLowerCase());
      if (match)
        return { ...line, code: match.code, category: match.category, teamId: match.team_id, custom: false };
      if (!line.custom) {
        missing.push(line.assetType);
        return null;
      }
      return {
        ...line,
        code: line.assetType.trim(),
        category: line.itItem ? 'Other IT item' : 'Other item',
        teamId: line.itItem ? it : admin,
        custom: true,
      };
    });
    if (missing.length)
      throw new UnprocessableEntityException(
        `Not in the list: ${missing.join(', ')}. Choose it from the list or type it in as a new item.`,
      );
    return resolved.map((r) => r!);
  }

  private async insertLines(c: PoolClient, requestId: string, lines: Awaited<ReturnType<RequestsService['resolveLines']>>) {
    for (const line of lines)
      await this.db.query(
        `INSERT INTO asset_request_items(request_id,asset_type_code,category_code,handling_team_id,quantity,specification,custom_item)
         VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [requestId, line.code, line.category, line.teamId, line.quantity, line.specification?.trim() || null, line.custom],
        c,
      );
  }

  async create(req: AuthRequest, body: unknown) {
    const input = parse(createInput, body);
    return this.db.tx(async (c) => {
      const lines = await this.resolveLines(c, input.items);
      const routing = await this.routeInput(c, req.user.id);
      const [request] = await this.db.query(
        `INSERT INTO asset_requests(requester_id,needed_by,remarks,stage,manager_id,submitted_at)
         VALUES($1,$2,$3,'MANAGER',$4,now()) RETURNING id,request_number`,
        [req.user.id, input.neededBy ?? null, input.remarks?.trim() || null, routing.managerId],
        c,
      );
      await this.insertLines(c, request.id, lines);
      const row = await this.lockRequest(c, request.id);
      const route = routeOnSubmit(routing);
      await this.event(c, request.id, {
        actor: req.user,
        actedAs: 'REQUESTER',
        label: 'Requester',
        action: 'SUBMITTED',
        to: route.stage,
        comment: input.remarks ?? null,
        details: {
          items: lines.map((l) => ({ item: l.code, quantity: l.quantity, custom: l.custom })),
          neededBy: input.neededBy ?? null,
        },
      });
      await this.applyRoute(c, row, 'MANAGER', route, routing.approverTitle);
      return { id: request.id, requestNumber: Number(request.request_number), stage: route.stage };
    });
  }

  /** After "send back for changes": the requester edits and sends it again; the chain restarts. */
  async resubmit(req: AuthRequest, requestId: string, body: unknown) {
    const input = parse(createInput, body);
    return this.db.tx(async (c) => {
      const r = await this.lockRequest(c, requestId);
      if (r.requester_id !== req.user.id) throw new ForbiddenException('Only the requester can change this request');
      if (r.stage !== 'CHANGES_REQUESTED')
        throw new ConflictException('Only a request sent back for changes can be edited');
      const lines = await this.resolveLines(c, input.items);
      const routing = await this.routeInput(c, req.user.id);
      await this.db.query('DELETE FROM asset_request_items WHERE request_id=$1', [r.id], c);
      await this.insertLines(c, r.id, lines);
      await this.db.query(
        'UPDATE asset_requests SET needed_by=$2,remarks=$3,manager_id=$4,submitted_at=now() WHERE id=$1',
        [r.id, input.neededBy ?? null, input.remarks?.trim() || null, routing.managerId],
        c,
      );
      const route = routeOnSubmit(routing);
      await this.event(c, r.id, {
        actor: req.user,
        actedAs: 'REQUESTER',
        label: 'Requester',
        action: 'RESUBMITTED',
        from: 'CHANGES_REQUESTED',
        to: route.stage,
        comment: input.remarks ?? null,
        details: {
          items: lines.map((l) => ({ item: l.code, quantity: l.quantity, custom: l.custom })),
          neededBy: input.neededBy ?? null,
        },
      });
      await this.applyRoute(c, r, 'CHANGES_REQUESTED', route, routing.approverTitle);
      return { id: r.id, stage: route.stage };
    });
  }

  /* ------------------------------------------------------------------ approving */

  async act(req: AuthRequest, requestId: string, body: unknown) {
    const input = parse(approvalActionInput, body);
    return this.db.tx(async (c) => {
      const r = await this.lockRequest(c, requestId);
      if (!canDecide({ stage: r.stage, waitingOnId: r.waiting_on_id, requesterId: r.requester_id }, req.user.id)) {
        if (r.requester_id === req.user.id) throw new ForbiddenException('You cannot approve your own request');
        if (CLOSED_STAGES.includes(r.stage) || r.stage === 'FULFILMENT' || r.stage === 'CHANGES_REQUESTED')
          throw new ConflictException('This request is no longer waiting for approval');
        throw new ForbiddenException('This request is not waiting for you');
      }
      const s = await this.settings(c);
      const from = r.stage;
      const actedAs: ActedAs = from === 'MANAGER' ? 'MANAGER' : 'APPROVER';
      const label = this.stepLabel(from, s.approver_title);
      const items = await this.itemsOf(c, r.id);
      if (input.action === 'APPROVE') {
        const routing = await this.routeInput(c, r.requester_id);
        const approved = [...(await this.approvedThisRound(c, r.id)), req.user.id];
        const route: Route =
          from === 'MANAGER' ? routeToApprover(routing, approved) : { stage: 'FULFILMENT', waitingOnId: null, notes: [] };
        await this.event(c, r.id, { actor: req.user, actedAs, label, action: 'APPROVED', from, to: route.stage, comment: input.comment });
        await this.applyRoute(c, r, from, route, routing.approverTitle);
        return { id: r.id, stage: route.stage };
      }
      const to: RequestStage = input.action === 'REJECT' ? 'REJECTED' : 'CHANGES_REQUESTED';
      await this.event(c, r.id, {
        actor: req.user,
        actedAs,
        label,
        action: input.action === 'REJECT' ? 'REJECTED' : 'SENT_BACK',
        from,
        to,
        comment: input.comment,
      });
      if (to === 'REJECTED') {
        await this.db.query(
          `UPDATE asset_requests SET stage='REJECTED',waiting_on_id=NULL,closed_at=now(),version=version+1 WHERE id=$1`,
          [r.id],
          c,
        );
        await this.db.query(
          `UPDATE asset_request_items SET status='REJECTED',decision_note=$2,decided_by=$3,decided_at=now()
            WHERE request_id=$1 AND status IN ('PENDING','APPROVED')`,
          [r.id, input.comment, req.user.id],
          c,
        );
        await this.tellRequester(c, r, 'rejected', {
          update: `Your request for ${itemsText(items)} was not approved by the ${label === 'Reporting manager' ? 'reporting manager' : label}.`,
          next: 'If you still need it, you can raise a new request with more details.',
          comment: input.comment,
        });
      } else {
        await this.db.query(
          `UPDATE asset_requests SET stage='CHANGES_REQUESTED',waiting_on_id=requester_id,version=version+1 WHERE id=$1`,
          [r.id],
          c,
        );
        await this.tellRequester(c, r, 'sent-back', {
          update: `Your request was sent back for changes by the ${label === 'Reporting manager' ? 'reporting manager' : label}.`,
          next: 'Open the request, make the changes and send it again, or cancel it.',
          comment: input.comment,
        });
      }
      return { id: r.id, stage: to };
    });
  }

  /** Admin: give the current approval step to someone else (e.g. the approver has left). */
  async reassign(req: AuthRequest, requestId: string, body: unknown) {
    assertCan(req.user, 'system.admin');
    const input = parse(reassignInput, body);
    return this.db.tx(async (c) => {
      const r = await this.lockRequest(c, requestId);
      if (r.stage !== 'MANAGER' && r.stage !== 'APPROVER')
        throw new ConflictException('Only a request waiting for approval can be reassigned');
      if (input.userId === r.requester_id)
        throw new UnprocessableEntityException('The requester cannot approve their own request');
      const [person] = await this.db.query(
        `SELECT u.id,u.display_name FROM users u WHERE u.id=$1 AND ${ACTIVE_SQL('u')}`,
        [input.userId],
        c,
      );
      if (!person) throw new UnprocessableEntityException('Choose a person who can sign in to the portal');
      if (person.id === r.waiting_on_id) throw new ConflictException('The request is already waiting on this person');
      const s = await this.settings(c);
      await this.event(c, r.id, {
        actor: req.user,
        actedAs: 'ADMIN',
        label: 'Admin',
        action: 'REASSIGNED',
        from: r.stage,
        to: r.stage,
        comment: input.comment,
        details: { fromUserId: r.waiting_on_id, toUserId: person.id, toName: person.display_name },
      });
      await this.applyRoute(c, r, r.stage, { stage: r.stage, waitingOnId: person.id, notes: [] }, s.approver_title);
      return { id: r.id, stage: r.stage, waitingOnId: person.id };
    });
  }

  async addComment(req: AuthRequest, requestId: string, body: unknown) {
    const input = parse(commentInput, body);
    return this.db.tx(async (c) => {
      const r = await this.lockRequest(c, requestId);
      const role = await this.roleIn(c, req, r);
      if (!role) throw new ForbiddenException('You are not part of this request');
      // The requester's reply to a request sent back for changes is their answer: it goes back
      // through the approval chain unchanged, starting again with the reporting manager.
      if (r.stage === 'CHANGES_REQUESTED' && r.requester_id === req.user.id) {
        const routing = await this.routeInput(c, req.user.id);
        await this.db.query('UPDATE asset_requests SET manager_id=$2,submitted_at=now() WHERE id=$1', [r.id, routing.managerId], c);
        const route = routeOnSubmit(routing);
        const eventId = await this.event(c, r.id, {
          actor: req.user,
          actedAs: 'REQUESTER',
          label: 'Requester',
          action: 'RESUBMITTED',
          from: 'CHANGES_REQUESTED',
          to: route.stage,
          comment: input.comment,
          details: { reply: true },
        });
        await this.applyRoute(c, r, 'CHANGES_REQUESTED', route, routing.approverTitle);
        return { id: eventId, resent: true, stage: route.stage };
      }
      const eventId = await this.event(c, r.id, {
        actor: req.user,
        actedAs: role.actedAs,
        label: role.label,
        action: 'COMMENTED',
        from: r.stage,
        to: r.stage,
        comment: input.comment,
      });
      // Everyone involved so far (requester, approvers, whoever it waits on), except the author.
      const people = (
        await this.db.query(
          `SELECT DISTINCT actor_id FROM asset_request_events WHERE request_id=$1 AND actor_id IS NOT NULL`,
          [r.id],
          c,
        )
      ).map((x) => x.actor_id);
      const to = await this.emailOf(
        c,
        [r.requester_id, r.waiting_on_id, ...people].filter((p) => p !== req.user.id),
      );
      if (to.length)
        await this.db.notify(c, `request-comment:${eventId}`, 'request_comment', to, {
          subject: `Request #${r.request_number}: new comment from ${req.user.displayName}`,
          text: `${req.user.displayName} commented on request #${r.request_number}:\n\n${input.comment}`,
          vars: {
            request_number: String(r.request_number),
            author: req.user.displayName,
            comment: input.comment,
            link: requestLink(r.id),
          },
        });
      return { id: eventId };
    });
  }

  async cancel(req: AuthRequest, requestId: string, body: unknown = {}) {
    const input = parse(cancelInput, body ?? {});
    return this.db.tx(async (c) => {
      const r = await this.lockRequest(c, requestId);
      if (r.requester_id !== req.user.id) throw new ForbiddenException('Only the requester can cancel');
      if (r.stage === 'CANCELLED') return { cancelled: true };
      const items = await this.itemsOf(c, r.id);
      const anyFulfilled = items.some((i) => i.status === 'FULFILLED');
      if (!canCancel({ stage: r.stage, requesterId: r.requester_id }, req.user.id, anyFulfilled))
        throw new ConflictException(
          anyFulfilled ? 'Something has already been handed over, so this request cannot be cancelled' : 'This request is already closed',
        );
      await this.db.query(
        `UPDATE asset_requests SET stage='CANCELLED',cancelled_at=now(),closed_at=now(),waiting_on_id=NULL,version=version+1 WHERE id=$1`,
        [r.id],
        c,
      );
      await this.db.query(
        "UPDATE asset_request_items SET status='CANCELLED' WHERE request_id=$1 AND status IN ('PENDING','APPROVED')",
        [r.id],
        c,
      );
      await this.event(c, r.id, {
        actor: req.user,
        actedAs: 'REQUESTER',
        label: 'Requester',
        action: 'CANCELLED',
        from: r.stage,
        to: 'CANCELLED',
        comment: input.comment,
      });
      // Tell whoever was working on it: the approver it waited on, or the handling teams.
      const notify =
        r.stage === 'FULFILMENT'
          ? (
              await this.db.query(
                `SELECT DISTINCT u.email FROM asset_request_items i JOIN team_memberships m ON m.team_id=i.handling_team_id
                   JOIN users u ON u.id=m.user_id WHERE i.request_id=$1 AND ${MAILABLE_SQL('u')}`,
                [r.id],
                c,
              )
            ).map((x) => x.email)
          : r.waiting_on_id && r.waiting_on_id !== r.requester_id
            ? await this.emailOf(c, [r.waiting_on_id])
            : [];
      if (notify.length)
        await this.db.notify(c, `request-cancelled:${r.id}`, 'request_cancelled', notify, {
          subject: `Request #${r.request_number} was cancelled by ${r.requester_name}`,
          text: `${r.requester_name} cancelled request #${r.request_number}. Nothing more is needed from you.`,
          vars: {
            request_number: String(r.request_number),
            requester: r.requester_name,
            comment: input.comment || '',
            link: requestLink(r.id),
          },
        });
      return { cancelled: true };
    });
  }

  /* ------------------------------------------------------------------ fulfilling team */

  private async lineFor(c: PoolClient, itemId: string) {
    id(itemId);
    const [row] = await this.db.query(
      `SELECT i.*,r.request_number,r.requester_id,r.cancelled_at,r.stage,u.email AS requester_email,u.display_name AS requester_name,
              t.name AS team_name
         FROM asset_request_items i JOIN asset_requests r ON r.id=i.request_id
         JOIN users u ON u.id=r.requester_id LEFT JOIN teams t ON t.id=i.handling_team_id
        WHERE i.id=$1 FOR UPDATE OF i, r`,
      [itemId],
      c,
    );
    if (!row) throw new NotFoundException('Request item not found');
    return row;
  }

  async isRequestItem(itemId: string) {
    const [row] = await this.db.query('SELECT 1 FROM asset_request_items WHERE id=$1', [itemId]);
    return !!row;
  }

  async isRequest(requestId: string) {
    const [row] = await this.db.query('SELECT 1 FROM asset_requests WHERE id=$1', [requestId]);
    return !!row;
  }

  /** Closes the request once every line is handed over, declined or cancelled. */
  private async closeIfDone(c: PoolClient, requestId: string) {
    const items = await this.itemsOf(c, requestId);
    const done = stageWhenLinesDone(items.map((i) => i.status));
    if (!done) return;
    await this.db.query(
      `UPDATE asset_requests SET stage=$2,closed_at=now(),waiting_on_id=NULL,version=version+1 WHERE id=$1 AND stage='FULFILMENT'`,
      [requestId, done],
      c,
    );
    await this.event(c, requestId, {
      actor: null,
      actedAs: 'SYSTEM',
      label: 'System',
      action: 'COMPLETED',
      from: 'FULFILMENT',
      to: done,
      comment: done === 'COMPLETED' ? 'Every item is handed over or closed.' : 'No item could be given.',
    });
  }

  /**
   * The handling team's lead: decides a line still pending from before this flow (approve or
   * reject), or declines an approved line it cannot supply (with a reason).
   */
  async decide(req: AuthRequest, itemId: string, body: unknown) {
    const { decision, reason } = parse(requestDecisionInput, body);
    return this.db.tx(async (c) => {
      const line = await this.lineFor(c, itemId);
      if (!isSuper(req) && !leadOf(req, line.handling_team_id))
        throw new ForbiddenException('Only the lead of the handling team can decide this');
      if (line.requester_id === req.user.id && !isSuper(req))
        throw new ForbiddenException('You cannot decide your own request');
      if (line.stage !== 'FULFILMENT' || line.cancelled_at)
        throw new ConflictException('This item is not with the team yet');
      if (line.status === 'APPROVED' && decision === 'APPROVE')
        throw new ConflictException('This item is already approved');
      if (line.status !== 'PENDING' && line.status !== 'APPROVED')
        throw new ConflictException('This item has already been decided');
      const status = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      await this.db.query(
        `UPDATE asset_request_items SET status=$2,decision_note=$3,decided_by=$4,decided_at=now() WHERE id=$1`,
        [line.id, status, reason, req.user.id],
        c,
      );
      const teamLabel = line.team_name ? `${line.team_name} team` : 'Team';
      await this.event(c, line.request_id, {
        actor: req.user,
        actedAs: leadOf(req, line.handling_team_id) ? 'TEAM' : 'ADMIN',
        label: leadOf(req, line.handling_team_id) ? `${teamLabel} lead` : 'Admin',
        action: status === 'APPROVED' ? 'APPROVED' : 'DECLINED',
        from: 'FULFILMENT',
        to: 'FULFILMENT',
        comment: reason,
        itemId: line.id,
        details: { item: line.asset_type_code, quantity: line.quantity },
      });
      await this.db.notify(c, `request-item-${status.toLowerCase()}:${line.id}`, 'request_decided', [line.requester_email], {
        subject: `Request #${line.request_number}: ${line.asset_type_code} ${status === 'APPROVED' ? 'approved' : 'not approved'}`,
        text: `Your request for ${line.quantity} × ${line.asset_type_code} was ${status === 'APPROVED' ? 'approved. The team will hand it over soon.' : 'not approved.'}\n\nNote: ${reason}`,
        vars: {
          request_number: String(line.request_number),
          item: line.asset_type_code,
          quantity: String(line.quantity),
          decision: status === 'APPROVED' ? 'approved' : 'not approved',
          note: reason || 'none',
          next_step:
            status === 'APPROVED'
              ? 'The team will hand the item over to you soon. You will get another email when it is ready.'
              : 'If you still need it, you can raise a new request with more details, or speak to the team.',
          link: requestLink(line.request_id),
        },
      });
      await this.closeIfDone(c, line.request_id);
      return { id: line.id, status };
    });
  }

  async fulfil(req: AuthRequest, itemId: string, body: unknown = {}) {
    const { assetIds = [] } = parse(fulfilInput, body ?? {});
    return this.db.tx(async (c) => {
      const line = await this.lineFor(c, itemId);
      if (!isSuper(req) && !memberOf(req, line.handling_team_id))
        throw new ForbiddenException('Only the handling team can hand this over');
      if (line.status !== 'APPROVED' || line.stage !== 'FULFILMENT')
        throw new ConflictException('Only approved items can be handed over');
      // When assets are named, each must now be with the requester and of the requested type.
      if (assetIds.length) {
        const ok = await this.db.query(
          `SELECT a.id,a.asset_code FROM assets a
             JOIN assignments s ON s.asset_id=a.id AND s.ended_at IS NULL AND s.user_id=$2
            WHERE a.id=ANY($1::uuid[]) AND (a.asset_type=$3 OR $4)`,
          [assetIds, line.requester_id, line.asset_type_code, !!line.custom_item],
          c,
        );
        if (ok.length !== new Set(assetIds).size)
          throw new UnprocessableEntityException(
            'Every handed-over asset must be assigned to the requester and match the requested item',
          );
      }
      await this.db.query(
        `UPDATE asset_request_items SET status='FULFILLED',fulfilled_by=$2,fulfilled_at=now() WHERE id=$1`,
        [line.id, req.user.id],
        c,
      );
      const team = memberOf(req, line.handling_team_id);
      await this.event(c, line.request_id, {
        actor: req.user,
        actedAs: team ? 'TEAM' : 'ADMIN',
        label: team ? `${line.team_name ?? 'Handling'} team` : 'Admin',
        action: 'FULFILLED',
        from: 'FULFILMENT',
        to: 'FULFILMENT',
        itemId: line.id,
        details: { item: line.asset_type_code, quantity: line.quantity, assetIds },
      });
      await this.db.notify(c, `request-item-fulfilled:${line.id}`, 'request_fulfilled', [line.requester_email], {
        subject: `Request #${line.request_number}: ${line.asset_type_code} is ready`,
        text: `Your requested ${line.asset_type_code} has been handed over. Please confirm it on My assets when you receive it.`,
        vars: { request_number: String(line.request_number), item: line.asset_type_code, link: '/my-assets' },
      });
      await this.closeIfDone(c, line.request_id);
      return { id: line.id, status: 'FULFILLED' };
    });
  }

  /* ------------------------------------------------------------------ reading */

  /** The role this person has in the request, or null when it is none of their business. */
  private async roleIn(
    c: PoolClient | undefined,
    req: AuthRequest,
    r: { id: string; requester_id: string; waiting_on_id: string | null; manager_id: string | null; stage: RequestStage },
  ): Promise<{ actedAs: ActedAs; label: string } | null> {
    const me = req.user.id;
    if (r.requester_id === me) return { actedAs: 'REQUESTER', label: 'Requester' };
    const s = await this.settings(c);
    if (r.waiting_on_id === me)
      return r.stage === 'MANAGER'
        ? { actedAs: 'MANAGER', label: 'Reporting manager' }
        : { actedAs: 'APPROVER', label: s.approver_title };
    if (r.manager_id === me) return { actedAs: 'MANAGER', label: 'Reporting manager' };
    const [acted] = await this.db.query(
      `SELECT acted_as,acted_as_label FROM asset_request_events
        WHERE request_id=$1 AND actor_id=$2 AND acted_as IN ('MANAGER','APPROVER','TEAM')
        ORDER BY created_at DESC LIMIT 1`,
      [r.id, me],
      c,
    );
    if (acted) return { actedAs: acted.acted_as, label: acted.acted_as_label };
    const teamIds = (req.user.teams ?? []).map((t) => t.teamId);
    // The handling teams join in only once the CCO has approved the request.
    if (teamIds.length) {
      const [team] = await this.db.query(
        `SELECT t.name FROM asset_request_items i JOIN teams t ON t.id=i.handling_team_id
          WHERE i.request_id=$1 AND i.handling_team_id=ANY($2::uuid[])
            AND EXISTS (SELECT 1 FROM asset_requests r WHERE r.id=i.request_id AND ${CLEARED_SQL('r')}) LIMIT 1`,
        [r.id, teamIds],
        c,
      );
      if (team) return { actedAs: 'TEAM', label: `${team.name} team` };
    }
    if (can(req.user, 'system.admin')) return { actedAs: 'ADMIN', label: 'Admin' };
    if (inItTeam(req)) {
      const [cleared] = await this.db.query(`SELECT 1 FROM asset_requests r WHERE r.id=$1 AND ${CLEARED_SQL('r')}`, [r.id], c);
      if (cleared) return { actedAs: 'TEAM', label: 'IT team' };
    }
    return null;
  }

  private summarySelect(where: string) {
    return `SELECT r.id,r.request_number,r.needed_by,r.remarks,r.created_at,r.submitted_at,r.closed_at,r.stage,r.manager_id,
              r.waiting_on_id,w.display_name AS waiting_on_name,
              EXISTS(SELECT 1 FROM user_photos p WHERE p.user_id=w.id) AS waiting_on_has_photo,
              (w.id IS NOT NULL AND NOT ${ACTIVE_SQL('w')}) AS waiting_on_inactive,
              u.id AS requester_id,u.display_name AS requester_name,u.email AS requester_email,u.designation AS requester_designation,
              EXISTS(SELECT 1 FROM user_photos p WHERE p.user_id=u.id) AS requester_has_photo,
              (SELECT e.created_at FROM asset_request_events e WHERE e.request_id=r.id ORDER BY e.created_at DESC LIMIT 1) AS last_activity_at,
              json_agg(json_build_object('id',i.id,'assetType',i.asset_type_code,'category',i.category_code,
                'quantity',i.quantity,'specification',i.specification,'status',i.status,'decisionNote',i.decision_note,
                'teamCode',t.code,'teamName',t.name,'custom',i.custom_item)
                ORDER BY i.asset_type_code) FILTER (WHERE i.id IS NOT NULL) AS items
         FROM asset_requests r JOIN users u ON u.id=r.requester_id
         LEFT JOIN users w ON w.id=r.waiting_on_id
         LEFT JOIN asset_request_items i ON i.request_id=r.id
         LEFT JOIN teams t ON t.id=i.handling_team_id
        WHERE ${where}
        GROUP BY r.id,w.id,u.id`;
  }

  private mapSummary(title: string) {
    return (row: any) => {
      const s = camel(row);
      return {
        ...s,
        requestNumber: Number(row.request_number),
        items: row.items ?? [],
        stageLabel: row.stage === 'APPROVER' ? `With ${title}` : STAGE_LABEL[row.stage as RequestStage],
        held: (row.stage === 'APPROVER' || row.stage === 'MANAGER') && (!row.waiting_on_id || row.waiting_on_inactive),
      };
    };
  }

  async mine(req: AuthRequest) {
    const s = await this.settings();
    const rows = await this.db.query(
      `${this.summarySelect('r.requester_id=$1')} ORDER BY r.created_at DESC LIMIT 100`,
      [req.user.id],
    );
    return { items: rows.map(this.mapSummary(s.approver_title)), approverTitle: s.approver_title };
  }

  /** Requests waiting for this person's approval (reporting manager or named approver). */
  async inbox(req: AuthRequest) {
    const s = await this.settings();
    const rows = await this.db.query(
      `${this.summarySelect(`r.waiting_on_id=$1 AND r.stage IN ('MANAGER','APPROVER') AND r.requester_id<>$1`)} ORDER BY r.created_at`,
      [req.user.id],
    );
    // Requests this person sent back, still waiting on the requester, so they can follow them.
    const sentBack = await this.db.query(
      `${this.summarySelect(`r.stage='CHANGES_REQUESTED' AND EXISTS (SELECT 1 FROM asset_request_events sb
          WHERE sb.request_id=r.id AND sb.action='SENT_BACK' AND sb.actor_id=$1)`)} ORDER BY r.created_at`,
      [req.user.id],
    );
    return {
      items: rows.map(this.mapSummary(s.approver_title)),
      sentBack: sentBack.map(this.mapSummary(s.approver_title)),
      approverTitle: s.approver_title,
    };
  }

  /**
   * Every request, by stage, with how many sit at each step (Super Admin and the IT team).
   * HELD lists the ones nobody can act on until an admin reassigns them.
   */
  async all(req: AuthRequest, raw: unknown) {
    if (!seesAll(req)) throw new ForbiddenException('Insufficient permission');
    const { stage = 'OPEN' } = parse(listQuery, raw ?? {});
    const s = await this.settings();
    // The IT team sees a request only after the CCO has approved it; Super Admins see every step.
    const admin = can(req.user, 'system.admin');
    const scope = admin ? 'true' : CLEARED_SQL('r');
    const stageWhere =
      stage === 'ALL'
        ? 'true'
        : stage === 'OPEN'
          ? `r.stage IN ('MANAGER','APPROVER','CHANGES_REQUESTED','FULFILMENT')`
          : stage === 'HELD'
            ? `r.stage IN ('MANAGER','APPROVER') AND (r.waiting_on_id IS NULL OR NOT ${ACTIVE_SQL('w')})`
            : 'r.stage=$1';
    const where = `(${stageWhere}) AND ${scope}`;
    const rows = await this.db.query(
      `${this.summarySelect(where)} ORDER BY r.created_at DESC LIMIT 500`,
      stageWhere === 'r.stage=$1' ? [stage] : [],
    );
    const [counts] = await this.db.query(
      `SELECT count(*) FILTER (WHERE r.stage='MANAGER')::int AS manager,
              count(*) FILTER (WHERE r.stage='APPROVER')::int AS approver,
              count(*) FILTER (WHERE r.stage='CHANGES_REQUESTED')::int AS changes_requested,
              count(*) FILTER (WHERE r.stage='FULFILMENT')::int AS fulfilment,
              count(*) FILTER (WHERE r.stage IN ('MANAGER','APPROVER') AND (r.waiting_on_id IS NULL OR NOT ${ACTIVE_SQL('w')}))::int AS held,
              count(*) FILTER (WHERE r.stage='COMPLETED' AND r.closed_at > now() - interval '30 days')::int AS completed_recent
         FROM asset_requests r LEFT JOIN users w ON w.id=r.waiting_on_id WHERE ${scope}`,
    );
    return {
      items: rows.map(this.mapSummary(s.approver_title)),
      approverTitle: s.approver_title,
      counts: camel(counts),
      scope: admin ? 'ALL' : 'APPROVED_BY_CCO',
    };
  }

  /** One request with its whole history and what this person may do with it. */
  async detail(req: AuthRequest, requestId: string) {
    id(requestId);
    const s = await this.settings();
    const [row] = await this.db.query(
      this.summarySelect('r.id=$1'),
      [requestId],
    );
    if (!row) throw new NotFoundException('Request not found');
    const role = await this.roleIn(undefined, req, {
      id: row.id,
      requester_id: row.requester_id,
      waiting_on_id: row.waiting_on_id,
      manager_id: row.manager_id,
      stage: row.stage,
    });
    if (!role) throw new ForbiddenException('You are not part of this request');
    const [events, people] = await Promise.all([
      this.db.query(
        `SELECT e.id,e.action,e.acted_as,e.acted_as_label,e.from_stage,e.to_stage,e.comment,e.details,e.created_at,e.item_id,
                a.id AS actor_id,a.display_name AS actor_name,EXISTS(SELECT 1 FROM user_photos p WHERE p.user_id=a.id) AS actor_has_photo,
                i.asset_type_code AS item_name
           FROM asset_request_events e LEFT JOIN users a ON a.id=e.actor_id
           LEFT JOIN asset_request_items i ON i.id=e.item_id
          WHERE e.request_id=$1 ORDER BY e.created_at, e.id`,
        [requestId],
      ),
      this.db.query(
        `SELECT m.id,m.display_name,${ACTIVE_SQL('m')} AS active,EXISTS(SELECT 1 FROM user_photos p WHERE p.user_id=m.id) AS has_photo
           FROM users m WHERE m.id=$1`,
        [row.manager_id ?? NO_IDS[0]],
      ),
    ]);
    const summary = this.mapSummary(s.approver_title)(row);
    const anyFulfilled = (row.items ?? []).some((i: any) => i.status === 'FULFILLED');
    const heldNote =
      summary.held
        ? [...events].reverse().find((e: any) => e.action === 'HELD')?.comment ??
          (row.waiting_on_inactive ? 'The person this waits on has left IAC or their account is switched off. An admin needs to reassign it.' : null)
        : null;
    const manager = people[0];
    return {
      ...summary,
      approverTitle: s.approver_title,
      manager: manager
        ? { id: manager.id, name: manager.display_name, active: manager.active, hasPhoto: manager.has_photo }
        : null,
      heldNote,
      myRole: role,
      events: events.map((e: any) => ({
        id: e.id,
        action: e.action,
        actedAs: e.acted_as,
        actedAsLabel: e.acted_as === 'APPROVER' ? 'Approver' : e.acted_as_label,
        fromStage: e.from_stage,
        toStage: e.to_stage,
        comment: e.comment,
        details: e.details,
        createdAt: e.created_at,
        itemName: e.item_name,
        actor: e.actor_id ? { id: e.actor_id, name: e.actor_name, hasPhoto: e.actor_has_photo } : null,
      })),
      can: {
        decide: canDecide({ stage: row.stage, waitingOnId: row.waiting_on_id, requesterId: row.requester_id }, req.user.id),
        comment: true,
        cancel: canCancel({ stage: row.stage, requesterId: row.requester_id }, req.user.id, anyFulfilled),
        resubmit: row.stage === 'CHANGES_REQUESTED' && row.requester_id === req.user.id,
        reassign: can(req.user, 'system.admin') && (row.stage === 'MANAGER' || row.stage === 'APPROVER'),
      },
    };
  }

  /**
   * What this person has to act on: requests waiting for their approval, older lines still
   * waiting for their team lead's decision, and approved lines their team hands over.
   */
  async queue(req: AuthRequest) {
    const teamIds = (req.user.teams ?? []).map((t) => t.teamId);
    const leadIds = (req.user.teams ?? []).filter((t) => t.level === 'LEAD').map((t) => t.teamId);
    const superAdmin = isSuper(req);
    const approvals = (await this.inbox(req)).items.map((r: any) => ({ kind: 'APPROVAL', ...r }));
    if (!superAdmin && !teamIds.length) return { toDecide: approvals, toFulfil: [] };
    const select = `SELECT i.id,i.asset_type_code,i.category_code,i.quantity,i.specification,i.status,i.decision_note,i.custom_item,
        i.handling_team_id,t.code AS team_code,t.name AS team_name,r.id AS request_id,r.request_number,r.needed_by,r.remarks,
        r.created_at,u.id AS requester_id,u.display_name AS requester_name,u.email AS requester_email,
        EXISTS(SELECT 1 FROM user_photos p WHERE p.user_id=u.id) AS requester_has_photo,
        (SELECT coalesce(sum(a.pieces),0)::int FROM assets a WHERE a.asset_type=i.asset_type_code AND a.removed_at IS NULL AND a.status IN ${IN_STOCK}) AS in_stock
      FROM asset_request_items i JOIN asset_requests r ON r.id=i.request_id
      JOIN users u ON u.id=r.requester_id LEFT JOIN teams t ON t.id=i.handling_team_id`;
    const map = (r: any) => ({ kind: 'LINE', ...camel(r), requestNumber: Number(r.request_number) });
    const toDecide = await this.db.query(
      `${select} WHERE i.status='PENDING' AND r.stage='FULFILMENT'
         ${superAdmin ? '' : 'AND i.handling_team_id=ANY($1::uuid[])'}
       ORDER BY r.created_at`,
      superAdmin ? [] : [leadIds.length ? leadIds : NO_IDS],
    );
    const toFulfil = await this.db.query(
      `${select} WHERE i.status='APPROVED' AND r.stage='FULFILMENT' ${superAdmin ? '' : 'AND i.handling_team_id=ANY($1::uuid[])'}
       ORDER BY r.needed_by NULLS LAST, r.created_at`,
      superAdmin ? [] : [teamIds],
    );
    return { toDecide: [...approvals, ...toDecide.map(map)], toFulfil: toFulfil.map(map) };
  }

  /**
   * Procurement: approved lines with nothing in store, oldest first ("approved requests to buy").
   * The menu count (pending.ts, to_buy) uses the same rule.
   */
  async toBuy(req: AuthRequest) {
    assertCan(req.user, 'procurement.view');
    const rows = await this.db.query(
      `SELECT i.id,i.asset_type_code,i.category_code,i.quantity,i.specification,i.handling_team_id,t.code AS team_code,
              r.id AS request_id,r.requester_id,r.request_number,r.needed_by,i.decided_at,u.display_name AS requester_name
         FROM asset_request_items i JOIN asset_requests r ON r.id=i.request_id
         JOIN users u ON u.id=r.requester_id LEFT JOIN teams t ON t.id=i.handling_team_id
        WHERE i.status='APPROVED' AND r.stage='FULFILMENT'
          AND NOT EXISTS (SELECT 1 FROM assets a WHERE a.asset_type=i.asset_type_code AND a.removed_at IS NULL AND a.status IN ${IN_STOCK})
        ORDER BY i.decided_at`,
    );
    return {
      items: rows.map((r: any) => ({
        ...camel(r),
        requestNumber: Number(r.request_number),
        // The same rules as fulfil() and decide() below, so a button is never shown to be refused.
        canClose: isSuper(req) || memberOf(req, r.handling_team_id),
        canDecline: isSuper(req) || (leadOf(req, r.handling_team_id) && r.requester_id !== req.user.id),
      })),
    };
  }

  /* ------------------------------------------------------------------ settings */

  async getSettings(req: AuthRequest) {
    assertCan(req.user, 'system.admin');
    const s = await this.settings();
    const [{ held }] = await this.db.query(
      `SELECT count(*)::int AS held FROM asset_requests r LEFT JOIN users w ON w.id=r.waiting_on_id
        WHERE r.stage IN ('MANAGER','APPROVER') AND (r.waiting_on_id IS NULL OR NOT ${ACTIVE_SQL('w')})`,
    );
    return {
      approverTitle: s.approver_title,
      approver: s.approver_id
        ? { id: s.approver_id, displayName: s.approver_name, email: s.approver_email, active: !!s.approver_active, hasPhoto: !!s.approver_has_photo }
        : null,
      updatedAt: s.updated_at ?? null,
      heldCount: held,
      approverEmail: await this.approverEmailState(s.approver_id),
    };
  }

  /** Whether the step-2 email is switched on in the Email centre, and whether the approver can get it. */
  private async approverEmailState(approverId: string | null) {
    const [row] = await this.db.query(`SELECT enabled FROM email_settings WHERE lower(template)='request_cco_approval'`);
    const [person] = approverId
      ? await this.db.query(`SELECT 1 FROM users u WHERE u.id=$1 AND ${MAILABLE_SQL('u')}`, [approverId])
      : [];
    return { enabled: row?.enabled ?? emailType('request_cco_approval')?.defaultEnabled ?? false, reachable: !!person };
  }

  /** People who can be chosen as the named approver: Zoho People staff first, then other accounts. */
  async approverCandidates(req: AuthRequest, raw: unknown) {
    assertCan(req.user, 'system.admin');
    const { q = '' } = parse(peopleQuery, raw ?? {});
    const rows = await this.db.query(
      `SELECT u.id,u.display_name,u.email,u.employee_code,u.designation,d.name AS department,u.state,
              EXISTS(SELECT 1 FROM user_photos p WHERE p.user_id=u.id) AS has_photo
         FROM users u LEFT JOIN departments d ON d.id=u.department_id
        WHERE ${ACTIVE_SQL('u')}
          AND ($1='' OR u.display_name ILIKE '%'||$1||'%' OR u.email ILIKE '%'||$1||'%'
               OR coalesce(u.designation,'') ILIKE '%'||$1||'%' OR coalesce(u.employee_code,'') ILIKE '%'||$1||'%')
        ORDER BY (u.zoho_record_id IS NULL), u.display_name LIMIT 40`,
      [q.replace(/[%_\\]/g, (m) => `\\${m}`)],
    );
    return { items: rows.map(camel) };
  }

  /**
   * Saves the named approver. Requests held at that step, or waiting on the previous approver,
   * move to the new one (or on, if the new one has already approved them).
   */
  async saveSettings(req: AuthRequest, body: unknown) {
    assertCan(req.user, 'system.admin');
    const input = parse(settingsInput, body);
    return this.db.tx(async (c) => {
      const before = await this.settings(c);
      if (input.approverId) {
        const [person] = await this.db.query(`SELECT 1 FROM users u WHERE u.id=$1 AND ${ACTIVE_SQL('u')}`, [input.approverId], c);
        if (!person) throw new UnprocessableEntityException('Choose a person who can sign in to the portal');
      }
      await this.db.query(
        `UPDATE request_approval_settings SET approver_id=$1,approver_title=$2,updated_by=$3,updated_at=now(),version=version+1`,
        [input.approverId, input.approverTitle, req.user.id],
        c,
      );
      await this.db.audit(c, req.user, 'request_approval_settings', null, 'REQUEST_APPROVER_CHANGED', {
        from: { approverId: before.approver_id, title: before.approver_title },
        to: input,
      });
      let moved = 0;
      if (input.approverId !== before.approver_id) {
        const waiting = await this.db.query(
          `SELECT r.id FROM asset_requests r LEFT JOIN users w ON w.id=r.waiting_on_id
            WHERE r.stage='APPROVER' AND (r.waiting_on_id IS NULL OR r.waiting_on_id=$1 OR NOT ${ACTIVE_SQL('w')})
            ORDER BY r.created_at`,
          [before.approver_id ?? NO_IDS[0]],
          c,
        );
        for (const { id: requestId } of waiting) {
          const r = await this.lockRequest(c, requestId);
          const routing = await this.routeInput(c, r.requester_id);
          const route = routeToApprover(routing, await this.approvedThisRound(c, r.id));
          if (route.stage === r.stage && route.waitingOnId === r.waiting_on_id) continue;
          await this.event(c, r.id, {
            actor: req.user,
            actedAs: 'ADMIN',
            label: 'Admin',
            action: 'REASSIGNED',
            from: 'APPROVER',
            to: route.stage,
            comment: `The ${input.approverTitle} was changed in request settings.`,
            details: { fromUserId: r.waiting_on_id, toUserId: route.waitingOnId },
          });
          await this.applyRoute(c, r, 'APPROVER', route, input.approverTitle);
          moved++;
        }
      }
      return { ...(await this.getSettings(req)), moved };
    });
  }
}

@Controller('requests')
@UseGuards(SessionGuard)
export class RequestsController {
  constructor(@Inject(RequestsService) private readonly service: RequestsService) {}

  @Get('catalog')
  catalog() {
    return this.service.catalog();
  }
  @Get('mine')
  mine(@Req() req: AuthRequest) {
    return this.service.mine(req);
  }
  @Get('inbox')
  inbox(@Req() req: AuthRequest) {
    return this.service.inbox(req);
  }
  @Get('all')
  all(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.all(req, query);
  }
  @Get('queue')
  queue(@Req() req: AuthRequest) {
    return this.service.queue(req);
  }
  @Get('route')
  routePreview(@Req() req: AuthRequest) {
    return this.service.routePreview(req);
  }
  @Get('to-buy')
  toBuy(@Req() req: AuthRequest) {
    return this.service.toBuy(req);
  }
  @Get('settings')
  settings(@Req() req: AuthRequest) {
    return this.service.getSettings(req);
  }
  @Put('settings')
  saveSettings(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.saveSettings(req, body);
  }
  @Get('settings/people')
  approverCandidates(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.approverCandidates(req, query);
  }
  @Post()
  create(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.create(req, body);
  }
  @Post('items/:id/decision')
  decide(@Req() req: AuthRequest, @Param('id') itemId: string, @Body() body: unknown) {
    return this.service.decide(req, itemId, body);
  }
  @Post('items/:id/fulfil')
  fulfil(@Req() req: AuthRequest, @Param('id') itemId: string, @Body() body: unknown) {
    return this.service.fulfil(req, itemId, body);
  }
  @Get(':id')
  detail(@Req() req: AuthRequest, @Param('id') requestId: string) {
    return this.service.detail(req, requestId);
  }
  @Put(':id')
  resubmit(@Req() req: AuthRequest, @Param('id') requestId: string, @Body() body: unknown) {
    return this.service.resubmit(req, requestId, body);
  }
  @Post(':id/actions')
  act(@Req() req: AuthRequest, @Param('id') requestId: string, @Body() body: unknown) {
    return this.service.act(req, requestId, body);
  }
  @Post(':id/comments')
  comment(@Req() req: AuthRequest, @Param('id') requestId: string, @Body() body: unknown) {
    return this.service.addComment(req, requestId, body);
  }
  @Post(':id/reassign')
  reassign(@Req() req: AuthRequest, @Param('id') requestId: string, @Body() body: unknown) {
    return this.service.reassign(req, requestId, body);
  }
  @Post(':id/cancel')
  cancel(@Req() req: AuthRequest, @Param('id') requestId: string, @Body() body: unknown) {
    return this.service.cancel(req, requestId, body);
  }
}

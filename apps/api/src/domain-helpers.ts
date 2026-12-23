import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import './validation-messages';
import type { PoolClient } from 'pg';
import type { Actor, AuthRequest } from './security';
import { Db } from './db';
import { INSURER_ASSET_FIELDS, can, seesWholeRegister, teamsFor, visibleAssetFields, type Action } from './policy';
export const IT_TEAM_ID = '00000000-0000-4000-8000-000000000001';
export const ADM_TEAM_ID = '00000000-0000-4000-8000-000000000002';
export const PRJ_TEAM_ID = '00000000-0000-4000-8000-000000000003';

export const text = (max = 5000) => z.string().trim().min(1).max(max);
export const uuid = z.string().uuid();
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (s) => !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s,
    'Invalid date',
  );
const optionalText = (max = 1000) => text(max).nullable().optional();
const optionalDate = date.nullable().optional();
const money = z
  .string()
  .regex(/^\d{1,12}(\.\d{1,2})?$/)
  .nullable()
  .optional();
export const statuses = [
  'Active',
  'In Store',
  'Assigned',
  'In Use',
  'Ready to Assign',
  'Broken',
  'Scrapped',
  'Under Repair',
  'Lost',
  'Stolen',
  'Retired',
  'Disposed',
  'Leased',
  'Under Verification',
  'Sold',
  'In Use',
  'Ready to Assign',
  'Broken',
  'Scrapped',
] as const;
export const NON_REPORTABLE_STATUSES = ['Retired', 'Disposed', 'Sold', 'Scrapped', 'Lost', 'Stolen'] as const;
export const terminal = new Set(['Retired', 'Disposed', 'Sold', 'Scrapped']);
export const assetInput = z
  .object({
    category: text(100),
    assetType: text(100),
    description: text(2000),
    manufacturer: optionalText(),
    model: optionalText(),
    serialNumber: optionalText(),
    barcode: optionalText(),
    configuration: optionalText(5000),
    graphics: optionalText(),
    ownershipType: text(100),
    owningTeamId: uuid.optional(),
    departmentId: uuid.nullable().optional(),
    locationId: uuid.nullable().optional(),
    assetOwner: optionalText(),
    status: z.enum(statuses),
    condition: text(100),
    riskLevel: text(100),
    warrantyExpiry: optionalDate,
    amcApplies: z.boolean().optional(),
    amcExpiry: optionalDate,
    purchaseDate: optionalDate,
    capitalisationDate: optionalDate,
    purchaseCost: money,
    currency: z.literal('INR').optional(),
    residualValue: money,
    depreciationMethod: optionalText(),
    usefulLifeYears: z.number().int().min(1).max(100).nullable().optional(),
    invoiceNumber: optionalText(),
    supplier: optionalText(),
    insurancePolicyNumber: optionalText(),
    insuranceExpiry: optionalDate,
    lastAuditDate: optionalDate,
    nextAuditDate: optionalDate,
    disposalDate: optionalDate,
    disposalMethod: optionalText(),
    disposalReference: optionalText(),
    // What was received for it: 0 when scrapped, lost or given away.
    disposalProceeds: money,
    dataWipeRequired: z.enum(['Yes', 'No', 'Not Applicable']).nullable().optional(),
    remarks: optionalText(5000),
    commentType: optionalText(),
    // One record for a batch of identical items (Admin / Projects: chairs, tables, books…).
    quantity: z.number().int().min(1).max(1_000_000).optional(),
    quantityUnit: optionalText(20),
  })
  .strict();
export const assetPatch = assetInput
  .partial()
  .extend({ reason: text(), overrideReason: optionalText(1000) })
  .strict();
export const ticketInput = z
  .object({
    assetId: uuid.optional(),
    relatedTicketId: uuid.optional(),
    /** Team the reporter wants to handle it; omitted means route automatically. */
    teamId: uuid.optional(),
    subject: text(160),
    description: text(),
    category: text(100),
    priority: z.enum(['LOW', 'MEDIUM', 'HIGH']),
    photos: z
      .array(z.string().max(Math.ceil((400 * 1024) / 3) * 4 + 23))
      .max(3)
      .optional(),
  })
  .strict();
export const assignInput = z.object({ userId: uuid, note: optionalText(5000) }).strict();
export const reassignInput = assignInput.extend({ reason: text() }).strict();
export const returnInput = z
  .object({ reason: text(), condition: text(100), locationId: uuid.nullable().optional() })
  .strict();
export const ackInput = z
  .object({ decision: z.enum(['ACCEPTED', 'DISPUTED']), reason: optionalText(5000) })
  .strict()
  .refine((x) => x.decision !== 'DISPUTED' || !!x.reason, 'Dispute reason is required');
export const updateInput = z
  .object({ body: text(), visibility: z.enum(['PUBLIC', 'INTERNAL']) })
  .strict();
export const statusInput = z
  .object({ status: z.enum(['IN_PROGRESS', 'COMPLETED']), resolution: optionalText(5000) })
  .strict()
  .refine((x) => x.status !== 'COMPLETED' || !!x.resolution, 'Resolution is required');
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success)
    throw new UnprocessableEntityException({
      message: 'Invalid fields',
      fields: result.error.flatten(),
    });
  return result.data;
}
export function id(value: string): string {
  return parse(uuid, value);
}
/** True when the actor holds the action for at least one team (or globally). */
export function canSomewhere(actor: Actor, action: Action): boolean {
  const teams = teamsFor(actor, action);
  return teams === 'ALL' || teams.length > 0;
}
/**
 * Cheap pre-check before validation or expensive work: refuse callers who cannot
 * perform the action for any team. The authoritative per-asset check still runs
 * inside the transaction against the locked row's owning team.
 */
/** Dashboard role: first global role held, else TEAM for any team membership, else EMPLOYEE. */
export function primaryRole(actor: Actor): string {
  for (const role of ['SUPER_ADMIN', 'FINANCE', 'EXECUTIVE'])
    if (actor.roles.includes(role)) return role;
  return actor.teams?.length ? 'TEAM' : 'EMPLOYEE';
}
export function assertCanSomewhere(actor: Actor, action: Action): void {
  if (!canSomewhere(actor, action)) throw new ForbiddenException('Insufficient permission');
}
export const snake = (s: string) => s.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
export const camel = (row: any): any =>
  Object.fromEntries(
    Object.entries(row).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]),
  );
export const found = <T>(value: T | undefined): T => {
  if (!value) throw new NotFoundException('Record not found');
  return value;
};
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** In a Held by / Department filter, "none" means "nobody holds it" / "no department". */
export const NONE_FILTER = 'none';
export const isIdOrNone = (p: string) => p === NONE_FILTER || UUID_RE.test(p);
/** One id or several comma-separated ids (at most 100); "none" may be one of them. */
const uuidList = z
  .string()
  .max(3800)
  .refine((v) => {
    const parts = filterList(v);
    return parts.length > 0 && parts.length <= 100 && parts.every(isIdOrNone);
  }, 'Invalid id list');
/** `column` is one of the ids, or empty when "none" is chosen too. */
export function idOrNoneClause(column: string, list: string[], values: unknown[]) {
  const ids = list.filter((p) => p !== NONE_FILTER);
  const parts: string[] = [];
  if (ids.length) {
    values.push(ids);
    parts.push(`${column}=ANY($${values.length}::uuid[])`);
  }
  if (list.includes(NONE_FILTER)) parts.push(`${column} IS NULL`);
  return `(${parts.join(' OR ')})`;
}
/** A text column filter set to this matches assets where the field is not filled in. */
export const BLANK_TEXT = '__blank__';
export function blankClause(column: string) {
  return `(${column} IS NULL OR btrim(${column}::text)='')`;
}
/** Brand is one of these (any letter case), or not recorded when "none" is chosen too. */
export function brandClause(list: string[], values: unknown[]) {
  const names = list.filter((p) => p !== NONE_FILTER).map((b) => b.toLowerCase());
  const parts: string[] = [];
  if (names.length) {
    values.push(names);
    parts.push(`lower(btrim(a.manufacturer))=ANY($${values.length}::text[])`);
  }
  if (list.includes(NONE_FILTER)) parts.push(blankClause('a.manufacturer'));
  return `(${parts.join(' OR ')})`;
}
/** In one of these locations or anywhere inside them, or no location when "none" is chosen too. */
export function locationClause(list: string[], values: unknown[]) {
  const ids = list.filter((p) => p !== NONE_FILTER);
  const parts: string[] = [];
  if (ids.length) {
    values.push(ids);
    parts.push(`a.location_id IN (
      WITH RECURSIVE location_subtree AS (
        SELECT id FROM locations WHERE id=ANY($${values.length}::uuid[])
        UNION ALL
        SELECT child.id FROM locations child JOIN location_subtree parent ON child.parent_id=parent.id
      )
      SELECT id FROM location_subtree)`);
  }
  if (list.includes(NONE_FILTER)) parts.push('a.location_id IS NULL');
  return `(${parts.join(' OR ')})`;
}
/** Bought in one of these financial years (April to March, by starting year). */
export function financialYearClause(years: string[], values: unknown[]) {
  values.push(years.map(Number));
  return `extract(year FROM a.purchase_date - interval '3 months')::int = ANY($${values.length}::int[])`;
}
/** Held now by one of these people, or by nobody when "none" is chosen too. */
export function holderClause(list: string[], values: unknown[]) {
  const ids = list.filter((p) => p !== NONE_FILTER);
  const parts: string[] = [];
  if (ids.length) {
    values.push(ids);
    parts.push(
      `EXISTS(SELECT 1 FROM assignments holder WHERE holder.asset_id=a.id AND holder.ended_at IS NULL AND holder.user_id=ANY($${values.length}::uuid[]))`,
    );
  }
  if (list.includes(NONE_FILTER))
    parts.push('NOT EXISTS(SELECT 1 FROM assignments holder WHERE holder.asset_id=a.id AND holder.ended_at IS NULL)');
  return `(${parts.join(' OR ')})`;
}
/** Split a comma-separated filter value into distinct, trimmed parts. */
export function filterList(value: string | undefined): string[] {
  return [...new Set((value ?? '').split(',').map((v) => v.trim()).filter(Boolean))].slice(0, 100);
}
export function requestPage(query: any, fields: string[]) {
  const input = parse(
    z
      .object({
        limit: z.coerce.number().int().min(1).max(100).default(25),
        cursor: z.string().max(1000).optional(),
        q: z.string().trim().max(100).optional(),
        asset: z.string().trim().max(100).optional(),
        model: z.string().trim().max(100).optional(),
        serialNumber: z.string().trim().max(100).optional(),
        barcode: z.string().trim().max(100).optional(),
        warrantyExpiry: z.string().trim().max(20).optional(),
        purchaseDate: z.string().trim().max(20).optional(),
        purchaseCost: z.string().trim().max(30).optional(),
        // Financial years (April to March) by starting year, one or several: 2022 = FY 2022-23.
        fy: z
          .string()
          .max(200)
          .refine((v) => filterList(v).every((y) => /^(19|20)\d\d$/.test(y)), 'Invalid financial year')
          .optional(),
        // Asset filters accept one value or several, comma-separated (column checkbox filters).
        status: z.string().max(2000).optional(),
        category: z.string().max(2000).optional(),
        assetType: z.string().max(4000).optional(),
        manufacturer: z.string().max(4000).optional(),
        // One supplier name, matched the way vendors are (letter case, spaces and dots ignored).
        supplier: z.string().trim().max(200).optional(),
        condition: z.string().max(2000).optional(),
        riskLevel: z.string().max(2000).optional(),
        ownershipType: z.string().max(2000).optional(),
        departmentId: uuidList.optional(),
        owningTeamId: uuidList.optional(),
        locationId: uuidList.optional(),
        holderId: uuidList.optional(),
        // Dashboard "Needs attention" rows open exactly the assets they count.
        attention: z
          .enum(['unconfirmed', 'no_cost', 'no_date', 'no_warranty', 'left_holder', 'finance_pending', 'finance_rejected', 'disputed'])
          .optional(),
        // Asset list order: Asset ID A-Z (default), Z-A, recently added, recently updated.
        sort: z.enum(['code', 'code_desc', 'added', 'updated']).optional(),
        removed: z.enum(['only']).optional(),
        priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
        ownerId: uuid.optional(),
        unowned: z.enum(['1']).optional(),
        teamId: uuid.optional(),
        entityType: z.string().max(100).optional(),
        entityId: uuid.optional(),
        labelPrinted: z.enum(['no']).optional(),
        // Physically checked: yes (last 12 months), old (over 12 months ago), no (never); comma list.
        verified: z.string().regex(/^(yes|old|no)(,(yes|old|no))*$/).optional(),
      })
      .strict(),
    query,
  );
  let after: any[] | null = null;
  if (input.cursor) {
    try {
      const decoded = JSON.parse(Buffer.from(input.cursor, 'base64url').toString());
      if (
        !Array.isArray(decoded) ||
        decoded.length !== fields.length ||
        decoded.some((x) => typeof x !== 'string' || x.length > 100)
      )
        throw Error();
      after = decoded;
    } catch {
      throw new BadRequestException('Invalid cursor');
    }
  }
  return { ...input, after };
}
export function page(
  rows: any[],
  limit: number,
  fields: string[],
): { items: any[]; nextCursor: string | null; totalCount?: number; totalPieces?: number } {
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return {
    items: items.map(camel),
    nextCursor: hasMore
      ? Buffer.from(
          JSON.stringify(
            fields.map((f) => (last[f] instanceof Date ? last[f].toISOString() : String(last[f]))),
          ),
        ).toString('base64url')
      : null,
  };
}
/**
 * Super Admin, Finance, Executive, Store, Auditor, Insurer and Procurement see every asset (which
 * fields they see is decided separately). A Technician sees the assets on their own tickets. Team users see their own teams'
 * assets plus assets owned by teams they have view_grants on (ADM<->PRJ shared viewing).
 * IT is not shared: IT sees only IT; ADM/PRJ never see IT items. Anyone with the Employee
 * role also sees assets currently assigned to them.
 */
export function assetScope(actor: Actor, values: any[]) {
  if (seesWholeRegister(actor)) return 'TRUE';
  if (actor.roles.includes('TECHNICIAN')) {
    values.push(actor.id);
    return `EXISTS(
      SELECT 1 FROM tickets assigned_ticket
      WHERE assigned_ticket.asset_id=a.id AND assigned_ticket.owner_id=$${values.length}
    )`;
  }
  const clauses: string[] = [];
  const teamIds = (actor.teams ?? []).map((t) => t.teamId);
  if (!teamIds.length) {
    if (actor.roles.includes('EMPLOYEE')) {
      values.push(actor.id);
      clauses.push(
        `a.id IN (SELECT own.asset_id FROM assignments own WHERE own.user_id=$${values.length} AND own.ended_at IS NULL)`,
      );
    }
    return clauses.length ? `(${clauses.join(' OR ')})` : 'FALSE';
  }
  // IT sees only IT.
  if (teamIds.includes(IT_TEAM_ID)) {
    values.push(teamIds);
    clauses.push(`a.owning_team_id=ANY($${values.length}::uuid[])`);
  } else {
    // Non-IT: own teams.
    values.push(teamIds);
    clauses.push(`a.owning_team_id=ANY($${values.length}::uuid[])`);
    // Shared viewing via team_view_grants: viewer's teams can see owner's teams' assets.
    // IT is excluded from shared viewing.
    const viewerParamIdx = values.length + 1;
    values.push(teamIds);
    const itParamIdx = values.length + 1;
    values.push(IT_TEAM_ID);
    clauses.push(`
      a.owning_team_id IN (
        SELECT owner_team_id FROM team_view_grants
        WHERE viewer_team_id = ANY($${viewerParamIdx}::uuid[])
        AND owner_team_id <> $${itParamIdx}::uuid
      )
    `);
  }
  // A hashed IN list, not a per-row EXISTS: one lookup however large the register is.
  if (actor.roles.includes('EMPLOYEE')) {
    values.push(actor.id);
    clauses.push(
      `a.id IN (SELECT own.asset_id FROM assignments own WHERE own.user_id=$${values.length} AND own.ended_at IS NULL)`,
    );
  }
  return clauses.length ? `(${clauses.join(' OR ')})` : 'FALSE';
}
/**
 * Asset types kept in a room rather than with a person (chairs, CCTV, racks: "needs a holder" off
 * in Categories) may be In Use with nobody holding them. Types that need a holder may not.
 */
export async function keptInRoom(db: Db, assetType: string, c?: PoolClient) {
  const [policy] = await db.query(
    'SELECT requires_custodian FROM asset_type_policies WHERE asset_type_code=$1',
    [assetType],
    c,
  );
  return !!policy && !policy.requires_custodian;
}
/** Lists, dashboards and exports leave out assets removed from the register. */
export const LIVE_ASSET = 'a.removed_at IS NULL';
export const employeeAssetColumns = [
  'id',
  'asset_code',
  'owning_team_id',
  'version',
  'removed_at',
  'removed_reason',
  'category',
  'asset_type',
  'description',
  'manufacturer',
  'model',
  'serial_number',
  'barcode',
  'configuration',
  'graphics',
  'ownership_type',
  'department_id',
  'location_id',
  'status',
  'condition',
  'risk_level',
  'warranty_expiry',
  'amc_applies',
  'amc_expiry',
  'purchase_date',
  'currency',
  'insurance_expiry',
  'last_audit_date',
  'next_audit_date',
  'disposal_date',
  'disposal_method',
  'data_wipe_required',
  'quantity',
  'quantity_unit',
  'last_verified_at',
  'last_verified_how',
];
export const privateAssetColumns = [
  'asset_owner',
  'purchase_cost',
  'capitalisation_date',
  'residual_value',
  'depreciation_method',
  'useful_life_years',
  'invoice_number',
  'supplier',
  'insurance_policy_number',
  'disposal_reference',
  'disposal_proceeds',
  'remarks',
  'comment_type',
  'finance_pending',
  'finance_status',
  'finance_rejection_reason',
  'legacy_metadata',
  'import_row_id',
  'created_at',
  'updated_at',
];
export function assetColumns(actor: Actor) {
  // The insurer's fields come from the Field permissions page, by form name (purchaseCost) or
  // column (purchase_cost). Only real asset columns pass; with none ticked, just the code shows.
  const known = new Set([...employeeAssetColumns, ...privateAssetColumns, ...INSURER_ASSET_FIELDS]);
  const insurerFields = visibleAssetFields(actor)
    .map((f) => f.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`))
    .filter((f) => known.has(f));
  const columns = actor.roles.includes('INSURER')
    ? [...new Set(['id', 'asset_code', 'version', ...insurerFields])]
    : [...employeeAssetColumns, ...(can(actor, 'asset.view_private') ? privateAssetColumns : [])];
  return columns
    .map((c) => `a.${c}`)
    .join(',');
}
export function ticketScope(actor: Actor, values: any[]) {
  if (actor.roles.includes('SUPER_ADMIN')) return 'TRUE';
  values.push(actor.id);
  const reporter = `t.reporter_id=$${values.length}`;
  const teamIds = (actor.teams ?? []).map((t) => t.teamId);
  if (!teamIds.length) return reporter;
  values.push(teamIds);
  return `(t.team_id=ANY($${values.length}::uuid[]) OR ${reporter})`;
}
/** ticket.work applies only within the ticket's own team (Super Admin everywhere). */
export function canWorkTicket(actor: Actor, teamId: string): boolean {
  return (
    actor.roles.includes('SUPER_ADMIN') || (actor.teams ?? []).some((t) => t.teamId === teamId)
  );
}
export const ticketColumns =
  't.id,t.ticket_number,t.asset_id,t.related_ticket_id,t.subject,t.description,t.category,t.priority,t.status,t.owner_id,t.resolution,t.created_at,t.updated_at,t.completed_at,t.version,t.team_id';
export async function idempotent<T>(
  db: Db,
  req: AuthRequest,
  route: string,
  body: unknown,
  execute: (c: PoolClient) => Promise<T>,
): Promise<T> {
  const key = req.get('Idempotency-Key');
  if (!key || key.length < 8 || key.length > 200)
    throw new BadRequestException('Idempotency-Key must contain 8 to 200 characters');
  // If-Match participates so a stale command cannot be repurposed with the same key.
  const hash = createHash('sha256')
    .update(JSON.stringify({ body, ifMatch: req.get('If-Match') || null }))
    .digest('hex');
  return db.tx(async (c) => {
    await db.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
      [`${req.user.id}:${route}:${key}`],
      c,
    );
    const [prior] = await db.query(
      'SELECT * FROM idempotency_keys WHERE user_id=$1 AND route=$2 AND key=$3 FOR UPDATE',
      [req.user.id, route, key],
      c,
    );
    if (prior && new Date(prior.expires_at) > new Date()) {
      if (prior.request_hash !== hash)
        throw new ConflictException('Idempotency key was already used for a different request');
      return prior.response_body as T;
    }
    if (prior)
      await db.query(
        'DELETE FROM idempotency_keys WHERE user_id=$1 AND route=$2 AND key=$3',
        [req.user.id, route, key],
        c,
      );
    const result = await execute(c);
    await db.query(
      `INSERT INTO idempotency_keys(user_id,route,key,request_hash,response_code,response_body,expires_at) VALUES($1,$2,$3,$4,200,$5,now()+interval '24 hours')`,
      [req.user.id, route, key, hash, JSON.stringify(result)],
      c,
    );
    return result;
  });
}
export async function insertObject(
  db: Db,
  table: 'assets' | 'assignments' | 'tickets',
  data: Record<string, unknown>,
  client: PoolClient,
) {
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  const cols = entries.map(([k]) => snake(k));
  return (
    await db.query(
      `INSERT INTO ${table}(${cols.join(',')}) VALUES(${entries.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`,
      entries.map(([, v]) => v),
      client,
    )
  )[0];
}
export async function patchObject(
  db: Db,
  table: 'assets' | 'tickets',
  resourceId: string,
  data: Record<string, unknown>,
  client: PoolClient,
) {
  const entries = Object.entries(data).filter(([, v]) => v !== undefined);
  const values = entries.map(([, v]) => v);
  values.push(resourceId);
  return (
    await db.query(
      `UPDATE ${table} SET ${entries.map(([k], i) => `${snake(k)}=$${i + 1}`).join(',')},version=version+1,updated_at=now() WHERE id=$${values.length} RETURNING *`,
      values,
      client,
    )
  )[0];
}
export async function validateReference(
  db: Db,
  kind: string,
  code: string,
  c: PoolClient,
  field = kind,
) {
  const [value] = await db.query(
    'SELECT code FROM reference_values WHERE kind=$1 AND code=$2 AND active FOR SHARE',
    [kind, code],
    c,
  );
  if (!value) throw new UnprocessableEntityException(`Invalid or inactive ${field}`);
}
export async function validateAsset(
  db: Db,
  data: any,
  c: PoolClient,
  previous?: any,
  actor?: Actor,
  overrideReason?: string,
) {
  for (const [key, kind] of [
    ['category', 'CATEGORY'],
    ['assetType', 'ASSET_TYPE'],
    ['ownershipType', 'OWNERSHIP'],
    ['condition', 'CONDITION'],
    ['riskLevel', 'RISK'],
    ['status', 'STATUS'],
    ['depreciationMethod', 'DEPRECIATION_METHOD'],
    ['disposalMethod', 'DISPOSAL_METHOD'],
    ['commentType', 'COMMENT_TYPE'],
    ['dataWipeRequired', 'DATA_WIPE'],
  ] as const) {
    if (data[key] == null || (previous && previous[key] === data[key])) continue;
    await validateReference(db, kind, data[key], c, key);
  }
  for (const [key, table] of [
    ['departmentId', 'departments'],
    ['locationId', 'locations'],
  ] as const) {
    if (!data[key] || (previous && previous[key] === data[key])) continue;
    if (
      !(
        await db.query(`SELECT id FROM ${table} WHERE id=$1 AND active FOR SHARE`, [data[key]], c)
      )[0]
    )
      throw new UnprocessableEntityException(`Invalid or inactive ${key}`);
  }
  if (
    data.depreciationMethod &&
    (!previous ||
      previous.depreciationMethod !== data.depreciationMethod ||
      previous.owningTeamId !== data.owningTeamId ||
      previous.category !== data.category)
  ) {
    const [method] = await db.query(
      `SELECT rv.code, rule.team_id, rule.category_code
       FROM reference_values rv
       LEFT JOIN depreciation_method_rules rule ON rule.method_code=rv.code
       WHERE rv.kind='DEPRECIATION_METHOD' AND rv.code=$1 AND rv.active FOR SHARE OF rv`,
      [data.depreciationMethod],
      c,
    );
    if (!method) throw new UnprocessableEntityException('Choose an active depreciation method');
    const teamId = data.owningTeamId ?? previous?.owningTeamId;
    const categoryCode = data.category ?? previous?.category;
    if (method.team_id && method.team_id !== teamId)
      throw new UnprocessableEntityException('This depreciation method is only available for its assigned team');
    if (method.category_code && method.category_code !== categoryCode)
      throw new UnprocessableEntityException('This depreciation method is only available for its assigned asset category');
  }
  const parts = new Intl.DateTimeFormat('en', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const today = ['year', 'month', 'day']
    .map((type) => parts.find((p) => p.type === type)!.value)
    .join('-');
  if (data.purchaseDate && data.purchaseDate > today)
    throw new UnprocessableEntityException('Purchase date cannot be in the future');
  if (data.disposalDate && data.disposalDate > today)
    throw new UnprocessableEntityException('Disposal date cannot be in the future');
  if (
    data.residualValue != null &&
    (data.purchaseCost == null || Number(data.residualValue) > Number(data.purchaseCost))
  )
    throw new UnprocessableEntityException('Residual must not exceed purchase cost');
  if (data.amcExpiry && !data.amcApplies)
    throw new UnprocessableEntityException('AMC expiry requires AMC applicability');
  if (data.warrantyExpiry && data.purchaseDate && data.warrantyExpiry < data.purchaseDate)
    throw new UnprocessableEntityException('Warranty predates purchase');
  if (data.lastAuditDate && data.nextAuditDate && data.nextAuditDate <= data.lastAuditDate)
    throw new UnprocessableEntityException('Next audit must follow last audit');
  if (data.disposalProceeds != null && !data.disposalDate)
    throw new UnprocessableEntityException('Enter the disposal date with the sale price');
  // An old record already closed without its evidence can still have its other details corrected.
  const alreadyIncomplete =
    previous && previous.status === data.status && (!previous.disposalDate || !previous.disposalReference);
  if (terminal.has(data.status) && !alreadyIncomplete && (!data.disposalDate || !data.disposalReference))
    throw new UnprocessableEntityException(
      'Terminal assets require disposal date and evidence reference',
    );
  await validateOwnership(db, data, c, previous, actor, overrideReason);
}
const fieldIssue = (field: string, message: string) =>
  new UnprocessableEntityException({
    message,
    fields: { formErrors: [], fieldErrors: { [field]: [message] } },
  });
/** Owning team and room-held asset type rules. */
async function validateOwnership(
  db: Db,
  data: any,
  c: PoolClient,
  previous?: any,
  actor?: Actor,
  overrideReason?: string,
) {
  const teamId = data.owningTeamId ?? IT_TEAM_ID;
  const [team] = await db.query('SELECT active FROM teams WHERE id=$1 FOR SHARE', [teamId], c);
  if (!team || (!team.active && previous?.owningTeamId !== teamId))
    throw fieldIssue('owningTeamId', 'Invalid or inactive owning team');
  const [policy] = await db.query(
    'SELECT requires_custodian, owning_team_id, handling_team_id FROM asset_type_policies WHERE asset_type_code=$1',
    [data.assetType],
    c,
  );
  const typeOrLocationChanged =
    !previous || previous.assetType !== data.assetType || previous.locationId !== data.locationId;
  if (policy && !policy.requires_custodian && !data.locationId && typeOrLocationChanged)
    throw fieldIssue('locationId', 'This asset type is kept in a room; choose a location');

  const categoryOrTeamChanged =
    !previous ||
    previous.category !== data.category ||
    previous.assetType !== data.assetType ||
    previous.owningTeamId !== data.owningTeamId;
  if (categoryOrTeamChanged) {
    const [type] = await db.query(
      'SELECT category_code,owning_team_id FROM asset_type_policies WHERE asset_type_code=$1',
      [data.assetType],
      c,
    );
    const [category] = await db.query(
      `SELECT p.category_code,array_agg(ct.team_id) AS teams
       FROM category_policies p LEFT JOIN category_teams ct USING (category_code)
       WHERE p.category_code=$1 GROUP BY p.category_code`,
      [data.category],
      c,
    );
    if (!category) {
      if (
        type?.owning_team_id &&
        type.owning_team_id !== teamId &&
        !(teamId === PRJ_TEAM_ID && type.owning_team_id === ADM_TEAM_ID)
      ) {
        if (!actor?.roles?.includes('SUPER_ADMIN') || !overrideReason)
          throw fieldIssue('assetType', 'This asset type belongs to another team');
      }
      return;
    }
    const categoryTeams = category.teams ?? [];
    const categoryAllowed = categoryTeams.includes(teamId);
    if (!categoryAllowed) {
      if (!actor?.roles?.includes('SUPER_ADMIN') || !overrideReason)
        throw fieldIssue('category', 'This category belongs to another team');
    }
    if (!type || (type.category_code && type.category_code !== data.category))
      throw fieldIssue('assetType', 'Choose a subcategory of the selected category');
    if (actor?.roles?.includes('SUPER_ADMIN') && !categoryAllowed && !overrideReason)
      throw fieldIssue('category', 'An override reason is required');
  }
}
/**
 * Someone who may be given custody: a current Zoho directory person, an invited person who has
 * not signed in yet (both are real staff who have not left), or an active, verified account.
 * llowInvited also admits invited people who have left (used when ending a kit's custody).
 */
export async function eligibleEmployee(
  db: Db,
  userId: string,
  c: PoolClient,
  allowInvited = false,
) {
  return found(
    (
      await db.query(
        `SELECT u.id,u.email,u.state FROM users u JOIN user_roles r ON r.user_id=u.id AND r.role_code='EMPLOYEE' WHERE u.id=$1 AND u.merged_into_user_id IS NULL AND (($2::boolean AND u.state='INVITED') OR (u.state IN ('DIRECTORY','INVITED') AND u.left_at IS NULL) OR (u.state='ACTIVE' AND u.email_verified_at IS NOT NULL AND u.portal_accepted_at IS NOT NULL)) FOR SHARE OF u`,
        [userId, allowInvited],
        c,
      )
    )[0],
  );
}

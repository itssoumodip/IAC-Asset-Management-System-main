import { ConflictException, ForbiddenException, UnprocessableEntityException } from '@nestjs/common';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import type { Db } from './db';
import { serialNumbersInput, splitAsset, splitInput } from './asset-split';
import { reviewAgainIfChanged, submitAssetToFinance } from './finance-submit';
import { MasterDomain } from './domain-masters';
import {
  assertKitEditAllowed,
  assertNotKitPart,
  attachKitInput,
  attachPart,
  cascadeAssign,
  cascadeReturn,
  detachKitInput,
  detachPart,
  kitView,
  lockKitParts,
} from './asset-kits';
import { Actor, AuthRequest, assertVersion, requireRole } from './security';
import {
  FINANCE_FIELDS,
  WRITE_OFF_STATUSES,
  approvalOwner,
  assertCan,
  can,
  insurerOnly,
} from './policy';
import {
  IT_TEAM_ID,
  assertCanSomewhere,
  canSomewhere,
  assetColumns,
  assetInput,
  assetPatch,
  assetScope,
  assignInput,
  reassignInput,
  returnInput,
  ackInput,
  camel,
  eligibleEmployee,
  filterList,
  financialYearClause,
  holderClause,
  idOrNoneClause,
  BLANK_TEXT,
  blankClause,
  brandClause,
  locationClause,
  found,
  id,
  idempotent,
  insertObject,
  keptInRoom,
  page,
  parse,
  patchObject,
  requestPage,
  terminal,
  text,
  validateAsset,
} from './domain-helpers';
import { assetFieldRestrictions, stripHiddenFields } from './role-field';

/**
 * After imported codes land, move every counter past them: the legacy IT sequence from
 * IAC-IT- codes only, and each team's counter from codes with that team's prefix. This
 * keeps the next create from walking thousands of taken numbers under the counter lock.
 */
export async function reconcileAssetCounters(db: Db, c: PoolClient): Promise<void> {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('iac-asset-sequence',0))", [], c);
  await db.query(
    `SELECT setval('asset_number_seq',greatest((SELECT last_value FROM asset_number_seq),
       (SELECT coalesce(max(substring(asset_code from 8)::bigint),1) FROM assets WHERE asset_code ~ '^IAC-IT-[0-9]{6}$')),true)`,
    [],
    c,
  );
  await db.query(
    `UPDATE team_asset_counters k SET next_value=greatest(k.next_value,m.top+1)
     FROM (SELECT t.id,max(right(a.asset_code,6)::bigint) AS top FROM teams t
           JOIN assets a ON a.asset_code ~ ('^IAC-'||t.asset_code_prefix||'-[0-9]{6}$')
           GROUP BY t.id) m
     WHERE k.team_id=m.id`,
    [],
    c,
  );
}

/**
 * Next free code for the team, e.g. IAC-ADM-000042. The counter row lock serialises
 * concurrent creates, and it is updated in the caller's transaction so a rolled-back
 * create does not consume a number. Codes already taken (imports) are skipped.
 */
export async function allocateAssetCode(db: Db, teamId: string, c: PoolClient): Promise<string> {
  // Shared with register-import reconciliation so a create waits instead of colliding.
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('iac-asset-sequence',0))", [], c);
  const [counter] = await db.query(
    'SELECT k.next_value,t.asset_code_prefix FROM team_asset_counters k JOIN teams t ON t.id=k.team_id WHERE k.team_id=$1 FOR UPDATE OF k',
    [teamId],
    c,
  );
  if (!counter) throw new ConflictException('Owning team has no asset code counter');
  let start = Number(counter.next_value);
  // Seeds, scripts and older tooling still number IT assets from asset_number_seq.
  if (teamId === IT_TEAM_ID)
    start = Math.max(
      start,
      Number((await db.query("SELECT nextval('asset_number_seq') AS n", [], c))[0].n),
    );
  for (let next = start; ; next++) {
    if (next > 999999) throw new ConflictException('Asset code range exhausted');
    const code = `IAC-${counter.asset_code_prefix}-${String(next).padStart(6, '0')}`;
    if (!(await db.query('SELECT 1 FROM assets WHERE asset_code=$1', [code], c))[0]) {
      await db.query(
        'UPDATE team_asset_counters SET next_value=$2 WHERE team_id=$1',
        [teamId, next + 1],
        c,
      );
      return code;
    }
  }
}

/** Finance fields need Finance; other fields need team edit; write-offs need team retire. */
function assertEditAllowed(actor: Actor, before: any, changes: Record<string, unknown>) {
  const keys = Object.keys(changes);
  // Approval and rejection carry an audit trail and reviewer; they must go through Finance review.
  if (changes.financePending !== undefined)
    throw new ConflictException('Use Finance review to approve or reject');
  if (keys.some((k) => FINANCE_FIELDS.includes(k))) assertCan(actor, 'asset.edit_finance', before.owning_team_id);
  if (keys.some((k) => !FINANCE_FIELDS.includes(k)))
    assertCan(actor, 'asset.edit', before.owning_team_id);
  if (changes.owningTeamId !== undefined && changes.owningTeamId !== before.owning_team_id)
    assertCan(actor, 'asset.change_team');
  const status = changes.status as string | undefined;
  if (status && status !== before.status && WRITE_OFF_STATUSES.has(status))
    assertCan(actor, 'asset.retire', before.owning_team_id);
  if (status === 'Ready to Assign' && status !== before.status) {
    const lead =
      actor.roles.includes('SUPER_ADMIN') ||
      actor.teams?.some((team) => team.teamId === before.owning_team_id && team.level === 'LEAD');
    if (!lead) throw new ForbiddenException('Only an owning-team lead can mark an asset Ready to Assign');
  }
}

export class AssetDomain extends MasterDomain {
  async assets(req: AuthRequest, query: any) {
    const p = requestPage(query, ['asset_code', 'id']);
    const values: any[] = [];
    const where = [assetScope(req.user, values)];
    // Removed assets only when a Super Admin asks for them; otherwise they are left out.
    where.push(p.removed === 'only' && req.user.roles.includes('SUPER_ADMIN') ? 'a.removed_at IS NOT NULL' : 'a.removed_at IS NULL');
    // Each filter takes one value or several (comma-separated): any of them matches.
    for (const [key, column, cast] of [
      ['category', 'category', 'text'],
      ['assetType', 'asset_type', 'text'],
      ['owningTeamId', 'owning_team_id', 'uuid'],
      ['condition', 'condition', 'text'],
      ['riskLevel', 'risk_level', 'text'],
      ['ownershipType', 'ownership_type', 'text'],
    ] as const) {
      const list = filterList(p[key]);
      if (list.length) {
        values.push(list);
        where.push(`a.${column}=ANY($${values.length}::${cast}[])`);
      }
    }
    // Department: the chosen ones, plus "none" for assets with no department.
    const departments = filterList(p.departmentId);
    if (departments.length) where.push(idOrNoneClause('a.department_id', departments, values));
    // Brand: the register spells brands inconsistently (HP / hp), so match ignoring case;
    // "none" = no brand recorded.
    const brands = filterList(p.manufacturer);
    if (brands.length) where.push(brandClause(brands, values));
    const maySeeSupplier =
      can(req.user, 'asset.view_private') &&
      !(await assetFieldRestrictions(this.db, req.user)).hidden.has('supplier');
    if (p.supplier) {
      if (!maySeeSupplier) throw new ForbiddenException('Your role cannot see suppliers');
      values.push(p.supplier);
      where.push(`vendor_key(a.supplier)=vendor_key($${values.length})`);
    }
    const statuses = filterList(p.status);
    if (statuses.length) {
      // Assigned and In Use are the same held state.
      if (statuses.some((s) => s === 'Assigned' || s === 'In Use')) statuses.push('Assigned', 'In Use');
      values.push([...new Set(statuses)]);
      where.push(`a.status=ANY($${values.length}::text[])`);
    }
    // The chosen locations and everything inside them; "none" = no location set.
    if (p.locationId) where.push(locationClause(filterList(p.locationId), values));
    // Bought in these financial years (April to March), e.g. from the dashboard's Spend charts.
    const years = filterList(p.fy);
    if (years.length) where.push(financialYearClause(years, values));
    // Everything these people currently hold; "none" = held by nobody.
    if (p.holderId) where.push(holderClause(filterList(p.holderId), values));
    // Same rules as the dashboard counts, so a row's number matches the list it opens.
    const attention: Record<string, string> = {
      unconfirmed: `EXISTS(SELECT 1 FROM assignments ack WHERE ack.asset_id=a.id AND ack.ended_at IS NULL AND ack.acknowledgement='PENDING')`,
      no_cost: 'a.purchase_cost IS NULL',
      no_date: 'a.purchase_date IS NULL',
      no_warranty: 'a.warranty_expiry IS NULL',
      left_holder: `EXISTS(SELECT 1 FROM assignments lh JOIN users lu ON lu.id=lh.user_id WHERE lh.asset_id=a.id AND lh.ended_at IS NULL AND lu.left_at IS NOT NULL)`,
      finance_pending: `a.finance_status<>'APPROVED'`,
      // Home page "Waiting on you": Finance sent it back / the holder disputed the handover.
      finance_rejected: `a.finance_status='REJECTED'`,
      disputed: `EXISTS(SELECT 1 FROM assignments dis WHERE dis.asset_id=a.id AND dis.ended_at IS NULL AND dis.acknowledgement='DISPUTED')`,
    };
    if (p.attention) where.push(attention[p.attention]!);
    // Verified column: checked in the last 12 months, longer ago, or never.
    if (p.verified) {
      const when: Record<string, string> = {
        yes: `a.last_verified_at >= now() - interval '12 months'`,
        old: `a.last_verified_at < now() - interval '12 months'`,
        no: 'a.last_verified_at IS NULL',
      };
      where.push(`(${[...new Set(p.verified.split(','))].map((v) => when[v]).join(' OR ')})`);
    }
    if (p.labelPrinted && canSomewhere(req.user, 'asset.label'))
      where.push('NOT EXISTS(SELECT 1 FROM asset_label_prints lp WHERE lp.asset_id=a.id)');
    if (p.q) {
      // ILIKE so the pg_trgm indexes from migration 043 apply; escape LIKE wildcards in user text.
      // Also matches the person currently holding the asset (custodian name).
      values.push(`%${p.q.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(
        `(a.asset_code ILIKE $${values.length} OR a.description ILIKE $${values.length} OR a.serial_number ILIKE $${values.length} OR a.model ILIKE $${values.length} OR a.manufacturer ILIKE $${values.length} OR a.barcode ILIKE $${values.length}${maySeeSupplier ? ` OR a.supplier ILIKE $${values.length}` : ''}${insurerOnly(req.user) ? '' : `
          OR a.id IN (SELECT hs.asset_id FROM assignments hs JOIN users hu ON hu.id = hs.user_id
                      WHERE hs.ended_at IS NULL AND hu.display_name ILIKE $${values.length})`})`,
      );
    }
    const ilike = (column: string, value: string) => {
      values.push(`%${value.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`${column} ILIKE $${values.length}`);
    };
    if (p.asset) {
      values.push(`%${p.asset.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(a.asset_code ILIKE $${values.length} OR a.description ILIKE $${values.length})`);
    }
    // Text column filters: "contains", or BLANK_TEXT for "not filled in".
    for (const [key, column] of [
      ['model', 'a.model'],
      ['serialNumber', 'a.serial_number'],
      ['barcode', 'a.barcode'],
    ] as const) {
      const value = p[key];
      if (value === BLANK_TEXT) where.push(blankClause(column));
      else if (value) ilike(column, value);
    }
    for (const [key, column] of [
      ['warrantyExpiry', 'a.warranty_expiry'],
      ['purchaseDate', 'a.purchase_date'],
    ] as const) {
      const value = p[key];
      if (value === BLANK_TEXT) where.push(`${column} IS NULL`);
      else if (value) {
        values.push(value);
        where.push(`${column}::text=$${values.length}`);
      }
    }
    if (p.purchaseCost === BLANK_TEXT && can(req.user, 'asset.view_private')) {
      where.push('a.purchase_cost IS NULL');
    } else if (p.purchaseCost && can(req.user, 'asset.view_private')) {
      const amount = Number(p.purchaseCost);
      if (!Number.isFinite(amount) || amount < 0)
        throw new UnprocessableEntityException('Purchase cost filter must be a nonnegative amount');
      values.push(amount);
      where.push(`a.purchase_cost=$${values.length}`);
    }
    // Records (rows of this list) and the pieces in them: one record can cover 61 chairs.
    const [totals] = p.after
      ? []
      : await this.db.query(
          `SELECT count(*)::int AS records,coalesce(sum(a.pieces),0)::int AS pieces FROM assets a WHERE ${where.join(' AND ')}`,
          values,
        );
    // Sort order. The page cursor is (sort key, id); dates are compared as full-precision
    // text so paging never skips or repeats rows that share a timestamp.
    const at = (col: string) => `to_char(${col} AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US')`;
    const sort = {
      code: { key: 'a.asset_code', desc: false },
      code_desc: { key: 'a.asset_code', desc: true },
      added: { key: at('a.created_at'), desc: true },
      updated: { key: at('a.updated_at'), desc: true },
    }[p.sort ?? 'code'];
    if (p.after) {
      values.push(...p.after);
      where.push(`(${sort.key},a.id)${sort.desc ? '<' : '>'}($${values.length - 1},$${values.length}::uuid)`);
    }
    values.push(p.limit + 1);
    const dir = sort.desc ? 'DESC' : 'ASC';
    const rows = await this.db.query(
      `SELECT ${assetColumns(req.user)},${sort.key} AS sort_key,EXISTS(SELECT 1 FROM asset_photos ph WHERE ph.asset_id=a.id) AS has_photo${canSomewhere(req.user, 'asset.label') ? `,(SELECT max(lp.printed_at) FROM asset_label_prints lp WHERE lp.asset_id=a.id) AS last_label_printed_at` : ''} FROM assets a WHERE ${where.join(' AND ')} ORDER BY ${sort.key} ${dir},a.id ${dir} LIMIT $${values.length}`,
      values,
    );
    const result = page(rows, p.limit, ['sort_key', 'id']);
    if (totals) {
      result.totalCount = Number(totals.records);
      result.totalPieces = Number(totals.pieces);
    }
    for (const item of result.items) delete (item as { sortKey?: unknown }).sortKey;
    await this.attachCurrentAssignments(req.user, result.items);
    // Field permissions page: drop fields every one of this user's roles may not see.
    stripHiddenFields(result.items, (await assetFieldRestrictions(this.db, req.user)).hidden);
    return result;
  }
  async attachCurrentAssignments(actor: Actor, items: any[], client?: PoolClient) {
    if (!items.length) return;
    const values: any[] = [items.map((a) => a.id)];
    // An outside insurer sees the assets, never which member of staff holds them.
    const all = can(actor, 'asset.view_all') && !insurerOnly(actor);
    const own = all ? '' : ' AND s.user_id=$2';
    if (!all) values.push(actor.id);
    const assignments = await this.db.query(
      `SELECT s.id,s.asset_id,s.user_id,s.acknowledgement,s.acknowledged_at,s.dispute_reason,s.assigned_at,s.version,
              u.display_name AS employee_name,u.designation AS employee_designation,ud.name AS employee_department,
              u.email AS employee_email,EXISTS(SELECT 1 FROM user_photos up WHERE up.user_id=s.user_id) AS employee_has_photo
       FROM assignments s
       JOIN users u ON u.id=s.user_id
       LEFT JOIN departments ud ON ud.id=u.department_id
       WHERE s.ended_at IS NULL AND s.asset_id=ANY($1::uuid[])${own}`,
      values,
      client,
    );
    for (const asset of items)
      asset.currentAssignment = assignments.find((a) => a.asset_id === asset.id)
        ? camel(assignments.find((a) => a.asset_id === asset.id))
        : null;
  }
  async asset(req: AuthRequest, assetId: string, client?: PoolClient) {
    const values: any[] = [id(assetId)];
    const scope = assetScope(req.user, values);
    const row = found(
      (
        await this.db.query(
          `SELECT ${assetColumns(req.user)}${can(req.user, 'asset.view_private') ? '' : ',a.finance_status AS finance_status,a.finance_rejection_reason AS finance_rejection_reason'} FROM assets a WHERE a.id=$1 AND ${scope}`,
          values,
          client,
        )
      )[0],
    );
    const result = camel(row);
    if (
      !can(req.user, 'asset.view_private') &&
      !can(req.user, 'asset.edit', result.owningTeamId) &&
      !can(req.user, 'asset.finance_edit')
    ) {
      delete result.financeStatus;
      delete result.financeRejectionReason;
    }
    result.identifiers = (
      await this.db.query(
        "SELECT id,kind,value,created_at,created_by FROM asset_identifiers WHERE asset_id=$1 AND kind='QR' ORDER BY value",
        [assetId],
        client,
      )
    ).map(camel);
    Object.assign(result, await kitView(this.db, assetId, client));
    await this.attachCurrentAssignments(req.user, [result], client);
    // Custody evidence is for private-column viewers or the employee's own currently
    // open assignment. Never expose previous custodians or notes.
    if (can(req.user, 'asset.view_private'))
      result.timeline = (
        await this.db.query(
          'SELECT id,occurred_at AS created_at,kind,reason AS body FROM asset_movements WHERE asset_id=$1 ORDER BY occurred_at DESC,id DESC LIMIT 50',
          [assetId],
          client,
        )
      ).map(camel);
    else if (req.user.roles.includes('EMPLOYEE'))
      result.timeline = (
        await this.db.query(
          "SELECT e.id,e.occurred_at AS created_at,e.kind,CASE e.kind WHEN 'ACCEPTED' THEN 'You confirmed these asset details.' WHEN 'DISPUTED' THEN 'You reported a discrepancy.' ELSE 'Your assignment record was updated.' END AS body FROM assignment_events e JOIN assignments a ON a.id=e.assignment_id WHERE a.asset_id=$1 AND a.user_id=$2 AND a.ended_at IS NULL ORDER BY e.occurred_at DESC,e.id DESC LIMIT 50",
          [assetId, req.user.id],
          client,
        )
      ).map(camel);
    else result.timeline = [];
    stripHiddenFields([result], (await assetFieldRestrictions(this.db, req.user)).hidden);
    return result;
  }
  async createAsset(req: AuthRequest, body: unknown) {
    assertCanSomewhere(req.user, 'asset.create');
    const parsed = parse(
      assetInput.extend({
        overrideReason: text(1000).optional(),
        // One record per item (two mice for two people), each with its own Asset ID and serial number.
        separate: z.boolean().optional(),
        serialNumbers: serialNumbersInput,
      }),
      body,
    );
    const { overrideReason, separate, serialNumbers, ...assetData } = parsed;
    const split = !!separate && (assetData.quantity ?? 1) > 1;
    // Callers that predate team ownership create IT assets.
    const data = { ...assetData, owningTeamId: assetData.owningTeamId ?? IT_TEAM_ID };
    assertCan(req.user, 'asset.create', data.owningTeamId);
    if (
      FINANCE_FIELDS.some((f) => (data as any)[f] != null) &&
      !can(req.user, 'asset.edit_finance', data.owningTeamId)
    )
      throw new ForbiddenException('Finance fields are set by Finance');
    if (data.status === 'Assigned')
      throw new ConflictException('Assign custody using the assignment workflow');
    return idempotent(this.db, req, 'POST /assets', split ? { ...data, separate, serialNumbers } : data, async (c) => {
      // In Use with nobody holding it: only for types kept in a room (chairs, CCTV…).
      if (data.status === 'In Use' && !(await keptInRoom(this.db, data.assetType, c)))
        throw new ConflictException('Assign custody using the assignment workflow');
      await validateAsset(this.db, data, c, undefined, req.user, overrideReason ?? undefined);
      const assetCode = await allocateAssetCode(this.db, data.owningTeamId, c);
      const asset = await insertObject(
        this.db,
        'assets',
        { ...data, assetCode, createdBy: req.user.id, financePending: true },
        c,
      );
      await this.db.audit(c, req.user, 'asset', asset.id, 'ASSET_CREATED', {
        assetCode,
        fields: Object.keys(data),
      });
      await submitAssetToFinance(this.db, c, req.user, asset);
      const items = split
        ? await splitAsset(this.db, c, req.user, asset, serialNumbers, () =>
            allocateAssetCode(this.db, data.owningTeamId, c))
        : [];
      if (overrideReason)
        await this.db.audit(c, req.user, 'asset', asset.id, 'ASSET_CATEGORY_OVERRIDE', {
          reason: overrideReason,
          category: data.category,
          assetType: data.assetType,
        });
      const result = await this.asset(req, asset.id, c);
      return split
        ? { ...result, splitItems: items.map((i) => ({ id: i.id, assetCode: i.asset_code, version: i.version })) }
        : result;
    });
  }
  /** One record per item, for a record that covers several (two mice under one Asset ID). */
  async splitRecord(req: AuthRequest, assetId: string, body: unknown) {
    id(assetId);
    const { serialNumbers } = parse(splitInput, body);
    return this.db.tx(async (c) => {
      const asset = found((await this.db.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [assetId], c))[0]);
      assertCan(req.user, 'asset.edit', asset.owning_team_id);
      assertCan(req.user, 'asset.create', asset.owning_team_id);
      const { locked } = await assetFieldRestrictions(this.db, req.user);
      if (locked.has('quantity') || (serialNumbers && locked.has('serialNumber')))
        throw new ForbiddenException('Your role cannot change the quantity or serial number');
      assertVersion(req, asset.version);
      const items = await splitAsset(this.db, c, req.user, asset, serialNumbers, () =>
        allocateAssetCode(this.db, asset.owning_team_id, c));
      const codes = items.map((item) => item.asset_code).join(', ');
      for (const item of items)
        await this.db.query(
          "INSERT INTO asset_movements(asset_id,kind,reason,actor_id) VALUES($1,'STATUS_CHANGE',$2,$3)",
          [item.id, `Split from ${asset.asset_code} into separate items: ${codes}`.slice(0, 1000), req.user.id],
          c,
        );
      return {
        ...(await this.asset(req, assetId, c)),
        splitItems: items.map((i) => ({ id: i.id, assetCode: i.asset_code, version: i.version })),
      };
    });
  }
  async editAsset(req: AuthRequest, assetId: string, body: unknown) {
    if (!canSomewhere(req.user, 'asset.edit') && !can(req.user, 'asset.finance_edit'))
      throw new ForbiddenException('Insufficient permission');
    id(assetId);
    const { reason, overrideReason, ...changes } = parse(assetPatch, body);
    if (!Object.keys(changes).length) throw new ConflictException('No catalog changes supplied');
    // Field permissions page: refuse fields every one of this user's roles may not edit.
    const { locked } = await assetFieldRestrictions(this.db, req.user);
    const blocked = Object.keys(changes).filter((field) => locked.has(field));
    if (blocked.length)
      throw new ForbiddenException(`Your role cannot change: ${blocked.join(', ')}`);
    return this.db.tx(async (c) => {
      const before = found(
        (await this.db.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [assetId], c))[0],
      );
      assertEditAllowed(req.user, before, changes);
      assertVersion(req, before.version);
      const owner = can(req.user, 'asset.edit', before.owning_team_id)
        ? null
        : approvalOwner(
            Object.keys(changes)
              .filter((field) => !FINANCE_FIELDS.includes(field))
              .map((field) => field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)),
            req.user.roles,
          );
      if (owner) {
        const [request] = await this.db.query(
          `INSERT INTO asset_change_requests(asset_id,requester_id,owner_role,proposed_changes,reason,asset_version)
           VALUES($1,$2,$3,$4,$5,$6)
           RETURNING id,status,owner_role,asset_version,created_at`,
          [assetId, req.user.id, owner, changes, reason, before.version],
          c,
        );
        await this.db.audit(c, req.user, 'asset_change_request', request.id, 'CREATED', {
          assetId,
          ownerRole: owner,
          fields: Object.keys(changes),
          reason,
        });
        return { approvalRequested: true, request: camel(request) };
      }
      await assertKitEditAllowed(this.db, before, changes, c);
      const merged = { ...camel(before), ...changes };
      await validateAsset(this.db, merged, c, camel(before), req.user, overrideReason ?? undefined);
      const [custody] = await this.db.query(
        'SELECT id FROM assignments WHERE asset_id=$1 AND ended_at IS NULL',
        [assetId],
        c,
      );
      if (terminal.has(before.status) && changes.status && changes.status !== before.status)
        throw new ConflictException('Terminal assets cannot return to active inventory');
      if (
        ['Assigned', 'In Use'].includes(merged.status) &&
        !custody &&
        !(merged.status === 'In Use' && (await keptInRoom(this.db, merged.assetType, c)))
      )
        throw new ConflictException('Assigned or In Use status requires assignment workflow');
      if (custody && (terminal.has(merged.status) || merged.status === 'In Store'))
        throw new ConflictException(
          'This asset is held by someone. Use "Return to store" on the asset page first, then change the status.',
        );
      const after = await patchObject(this.db, 'assets', assetId, changes, c);
      const kind =
        changes.locationId !== undefined && changes.locationId !== before.location_id
          ? 'RELOCATE'
          : changes.status && changes.status !== before.status
            ? 'STATUS_CHANGE'
            : null;
      if (kind)
        await this.db.query(
          'INSERT INTO asset_movements(asset_id,kind,from_location_id,to_location_id,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6)',
          [assetId, kind, before.location_id, after.location_id, reason, req.user.id],
          c,
        );
      await this.db.audit(c, req.user, 'asset', assetId, 'ASSET_UPDATED', {
        fields: Object.keys(changes),
        reason,
      });
      await reviewAgainIfChanged(this.db, c, req.user, before, after, reason);
      if (overrideReason)
        await this.db.audit(c, req.user, 'asset', assetId, 'ASSET_CATEGORY_OVERRIDE', {
          reason: overrideReason,
          category: changes.category ?? before.category,
          assetType: changes.assetType ?? before.asset_type,
        });
      if (changes.owningTeamId !== undefined && changes.owningTeamId !== before.owning_team_id)
        await this.db.audit(c, req.user, 'asset', assetId, 'ASSET_TEAM_CHANGED', {
          from: before.owning_team_id,
          to: changes.owningTeamId,
          reason,
        });
      return this.asset(req, assetId, c);
    });
  }
  async changeRequests(req: AuthRequest) {
    const values: unknown[] = [];
    const where = ['r.status=$1'];
    values.push('PENDING');
    if (!req.user.roles.includes('SUPER_ADMIN')) {
      values.push(req.user.roles);
      where.push(`r.owner_role=ANY($${values.length}::text[])`);
    }
    return (
      await this.db.query(
        `SELECT r.id,r.asset_id,r.requester_id,r.owner_role,r.proposed_changes,r.reason,
                r.asset_version,r.status,r.created_at,u.display_name AS requester_name,
                a.asset_code,a.description
         FROM asset_change_requests r
         JOIN users u ON u.id=r.requester_id
         JOIN assets a ON a.id=r.asset_id
         WHERE ${where.join(' AND ')}
         ORDER BY r.created_at DESC`,
        values,
      )
    ).map(camel);
  }
  async reviewChangeRequest(req: AuthRequest, requestId: string, body: unknown) {
    id(requestId);
    const input = parse(
      z.object({ decision: z.enum(['APPROVE', 'REJECT']), reason: z.string().trim().max(1000).optional().default('') })
        .strict()
        .superRefine((decision, context) => {
          if (decision.decision === 'REJECT' && !decision.reason)
            context.addIssue({ code: z.ZodIssueCode.custom, path: ['reason'], message: 'A reason is required to reject' });
        }),
      body,
    );
    return this.db.tx(async (c) => {
      const request = found(
        (
          await this.db.query(
            'SELECT * FROM asset_change_requests WHERE id=$1 FOR UPDATE',
            [requestId],
            c,
          )
        )[0],
      );
      if (!req.user.roles.includes('SUPER_ADMIN') && !req.user.roles.includes(request.owner_role))
        throw new ForbiddenException('Only the owning role can review this request');
      if (request.status !== 'PENDING') throw new ConflictException('This request was already reviewed');
      if (input.decision === 'REJECT') {
        const [updated] = await this.db.query(
          `UPDATE asset_change_requests
           SET status='REJECTED',reviewed_by=$2,review_reason=$3,reviewed_at=now()
           WHERE id=$1 RETURNING *`,
          [requestId, req.user.id, input.reason],
          c,
        );
        await this.db.audit(c, req.user, 'asset_change_request', requestId, 'REJECTED', {
          reason: input.reason,
        });
        return camel(updated);
      }
      const asset = found(
        (await this.db.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [request.asset_id], c))[0],
      );
      if (asset.version !== request.asset_version)
        throw new ConflictException('The asset changed; submit a new request');
      const changes = request.proposed_changes;
      const merged = { ...camel(asset), ...changes };
      await assertKitEditAllowed(this.db, asset, changes, c);
      await validateAsset(this.db, merged, c, camel(asset), req.user);
      const [after] = await this.db.query(
        `UPDATE assets SET ${Object.keys(changes)
          .map((key, index) => `${key.replace(/[A-Z]/g, (letter: string) => `_${letter.toLowerCase()}`)}=$${index + 2}`)
          .join(',')},version=version+1,updated_at=now()
         WHERE id=$1 RETURNING *`,
        [request.asset_id, ...Object.values(changes)],
        c,
      );
      const [updated] = await this.db.query(
        `UPDATE asset_change_requests
         SET status='APPROVED',reviewed_by=$2,review_reason=$3,reviewed_at=now()
         WHERE id=$1 RETURNING *`,
        [requestId, req.user.id, input.reason],
        c,
      );
      await this.db.audit(c, req.user, 'asset_change_request', requestId, 'APPROVED', {
        reason: input.reason,
        fields: Object.keys(changes),
      });
      await this.db.audit(c, req.user, 'asset', request.asset_id, 'ASSET_UPDATED_BY_APPROVAL', {
        requestId,
        fields: Object.keys(changes),
      });
      return { request: camel(updated), asset: camel(after) };
    });
  }
  async assign(
    req: AuthRequest,
    assetId: string,
    body: unknown,
    reassign = false,
    options: { sendEmail?: boolean; allowInvited?: boolean } = {},
  ) {
    assertCanSomewhere(req.user, 'asset.custody');
    id(assetId);
    const data: any = parse(reassign ? reassignInput : assignInput, body);
    return idempotent(
      this.db,
      req,
      `POST /assets/${assetId}/${reassign ? 'reassign' : 'assignments'}`,
      data,
      async (c) => {
        const asset = found(
          (await this.db.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [assetId], c))[0],
        );
        assertCan(req.user, 'asset.custody', asset.owning_team_id);
        if (asset.removed_at) throw new ConflictException('This asset was removed from the register');
        await assertNotKitPart(this.db, asset, c);
        assertVersion(req, asset.version);
        const [old] = await this.db.query(
          'SELECT a.*,u.email,u.state AS holder_state FROM assignments a JOIN users u ON u.id=a.user_id WHERE a.asset_id=$1 AND a.ended_at IS NULL FOR UPDATE OF a',
          [assetId],
          c,
        );
        if (terminal.has(asset.status))
          throw new ConflictException('Terminal asset cannot be assigned');
        if (reassign) {
          if (!old) throw new ConflictException('There is no current custody to reassign');
          if (old.user_id === data.userId)
            throw new ConflictException('Employee already holds this asset');
        } else if (old || !['In Store', 'Ready to Assign'].includes(asset.status))
          throw new ConflictException('Asset must be In Store or Ready to Assign without current custody');
        const user = await eligibleEmployee(this.db, data.userId, c, options.allowInvited === true);
        if (old) {
          await this.db.query(
            'UPDATE assignments SET ended_at=now(),ended_by=$2,version=version+1 WHERE id=$1',
            [old.id, req.user.id],
            c,
          );
          await this.db.query(
            "INSERT INTO assignment_events(assignment_id,actor_id,kind,details) VALUES($1,$2,'REASSIGNED_OUT',$3)",
            [old.id, req.user.id, JSON.stringify({ reason: data.reason })],
            c,
          );
          if (options.sendEmail !== false)
            await this.db.notify(
              c,
              `assignment:${old.id}:ended`,
              'ASSIGNMENT_ENDED',
              old.holder_state === 'DIRECTORY' ? [] : [old.email],
              {
                subject: `Asset ${asset.asset_code} returned`,
                text: 'Your custody record was closed. Sign in to review your assigned assets.',
                vars: { asset_code: asset.asset_code, asset_description: asset.description ?? '', link: '/my-assets' },
              },
            );
        }
        const row = await insertObject(
          this.db,
          'assignments',
          { assetId, userId: user.id, assignedBy: req.user.id, handoverNote: data.note },
          c,
        );
        const [updated] = await this.db.query(
          "UPDATE assets SET status='In Use',version=version+1,updated_at=now() WHERE id=$1 RETURNING version",
          [assetId],
          c,
        );
        await this.db.query(
          'INSERT INTO asset_movements(asset_id,kind,from_assignment_id,to_assignment_id,reason,actor_id) VALUES($1,$2,$3,$4,$5,$6)',
          [
            assetId,
            reassign ? 'REASSIGN' : 'ASSIGN',
            old?.id || null,
            row.id,
            data.reason || data.note || 'Assigned by administrator',
            req.user.id,
          ],
          c,
        );
        await this.db.query(
          "INSERT INTO assignment_events(assignment_id,actor_id,kind) VALUES($1,$2,'ASSIGNED')",
          [row.id, req.user.id],
          c,
        );
        await this.db.audit(
          c,
          req.user,
          'assignment',
          row.id,
          reassign ? 'ASSET_REASSIGNED' : 'ASSET_ASSIGNED',
          { assetId, userId: user.id, priorAssignmentId: old?.id || null },
        );
        await cascadeAssign(
          this.db,
          c,
          req.user,
          await lockKitParts(this.db, assetId, c),
          user.id,
          reassign ? 'REASSIGN' : 'ASSIGN',
          data.reason || data.note || 'Assigned by administrator',
          asset,
        );
        if (options.sendEmail !== false && user.state !== 'DIRECTORY')
          await this.db.notify(
            c,
            `assignment:${row.id}:created`,
            'ASSIGNMENT_CREATED',
            [user.email],
            {
              subject: `Asset ${asset.asset_code} assigned`,
              text: 'An asset has been assigned to you. Sign in to verify its details and accept or dispute the assignment.',
              vars: { asset_code: asset.asset_code, asset_description: asset.description ?? '', link: '/my-assets' },
            },
          );
        return {
          ...camel(row),
          assetVersion: updated.version,
          previousAssignmentVersion: old ? old.version + 1 : null,
        };
      },
    );
  }
  /** Super Admin: take an asset off the register (hidden everywhere; record and history kept). */
  async removeFromRegister(req: AuthRequest, assetId: string, body: unknown) {
    if (!req.user.roles.includes('SUPER_ADMIN')) throw new ForbiddenException('Only a Super Admin can remove assets');
    id(assetId);
    const { reason } = parse(z.object({ reason: text(1000) }).strict(), body);
    return this.db.tx(async (c) => {
      const asset = found((await this.db.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [assetId], c))[0]);
      assertVersion(req, asset.version);
      if (asset.removed_at) throw new ConflictException('This asset is already removed from the register');
      const [held] = await this.db.query('SELECT 1 FROM assignments WHERE asset_id=$1 AND ended_at IS NULL', [assetId], c);
      if (held) throw new ConflictException('Someone holds this asset. Record its return first, then remove it.');
      await this.db.query(
        'UPDATE assets SET removed_at=now(),removed_by=$2,removed_reason=$3,version=version+1,updated_at=now() WHERE id=$1',
        [assetId, req.user.id, reason],
        c,
      );
      await this.db.query(
        "INSERT INTO asset_movements(asset_id,kind,reason,actor_id) VALUES($1,'STATUS_CHANGE',$2,$3)",
        [assetId, `Removed from the register: ${reason}`, req.user.id],
        c,
      );
      await this.db.audit(c, req.user, 'asset', assetId, 'ASSET_REMOVED', { reason, assetCode: asset.asset_code });
      return this.asset(req, assetId, c);
    });
  }
  /** Super Admin: bring a removed asset back onto the register. */
  async restoreToRegister(req: AuthRequest, assetId: string, body: unknown) {
    if (!req.user.roles.includes('SUPER_ADMIN')) throw new ForbiddenException('Only a Super Admin can restore assets');
    id(assetId);
    const { reason } = parse(z.object({ reason: text(1000) }).strict(), body);
    return this.db.tx(async (c) => {
      const asset = found((await this.db.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [assetId], c))[0]);
      assertVersion(req, asset.version);
      if (!asset.removed_at) throw new ConflictException('This asset is on the register');
      await this.db.query(
        'UPDATE assets SET removed_at=NULL,removed_by=NULL,removed_reason=NULL,version=version+1,updated_at=now() WHERE id=$1',
        [assetId],
        c,
      );
      await this.db.query(
        "INSERT INTO asset_movements(asset_id,kind,reason,actor_id) VALUES($1,'STATUS_CHANGE',$2,$3)",
        [assetId, `Restored to the register: ${reason}`, req.user.id],
        c,
      );
      await this.db.audit(c, req.user, 'asset', assetId, 'ASSET_RESTORED', { reason, assetCode: asset.asset_code });
      return this.asset(req, assetId, c);
    });
  }
  async receiveIntoStore(req: AuthRequest, assetId: string, body: unknown) {
    assertCanSomewhere(req.user, 'asset.custody');
    id(assetId);
    const data = parse(
      z.object({ locationId: z.string().uuid(), note: text(5000) }).strict(),
      body,
    );
    return this.db.tx(async (c) => {
      const asset = found(
        (await this.db.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [assetId], c))[0],
      );
      assertCan(req.user, 'asset.custody', asset.owning_team_id);
      // Any active location: stock is kept in ordinary rooms too, not only Store/Rack levels.
      const [location] = await this.db.query(
        'SELECT id FROM locations WHERE id=$1 AND active',
        [data.locationId],
        c,
      );
      if (!location) throw new UnprocessableEntityException('Choose an active location');
      const [assignment] = await this.db.query(
        'SELECT id FROM assignments WHERE asset_id=$1 AND ended_at IS NULL',
        [assetId],
        c,
      );
      if (assignment) throw new ConflictException('Return current custody before receiving into store');
      if (terminal.has(asset.status)) throw new ConflictException('Terminal assets cannot be received into store');
      await this.db.query(
        // In store = no department (it belonged to whoever held it).
        "UPDATE assets SET location_id=$2,status='In Store',department_id=NULL,version=version+1,updated_at=now() WHERE id=$1 RETURNING *",
        [assetId, data.locationId],
        c,
      );
      await this.db.query(
        'INSERT INTO asset_movements(asset_id,kind,from_location_id,to_location_id,reason,actor_id) VALUES($1,\'RELOCATE\',$2,$3,$4,$5)',
        [assetId, asset.location_id, data.locationId, data.note, req.user.id],
        c,
      );
      await this.db.audit(c, req.user, 'asset', assetId, 'ASSET_RECEIVED_IN_STORE', {
        fromLocationId: asset.location_id,
        toLocationId: data.locationId,
        note: data.note,
      });
      return this.asset(req, assetId, c);
    });
  }

  async returnAsset(req: AuthRequest, assignmentId: string, body: unknown) {
    assertCanSomewhere(req.user, 'asset.custody');
    id(assignmentId);
    const data = parse(returnInput, body);
    return idempotent(this.db, req, `POST /assignments/${assignmentId}/return`, data, async (c) => {
      // All custody commands lock the asset before the assignment to avoid lock inversion.
      const hint = found(
        (await this.db.query('SELECT asset_id FROM assignments WHERE id=$1', [assignmentId], c))[0],
      );
      const asset = found(
        (await this.db.query('SELECT * FROM assets WHERE id=$1 FOR UPDATE', [hint.asset_id], c))[0],
      );
      assertCan(req.user, 'asset.custody', asset.owning_team_id);
      await assertNotKitPart(this.db, asset, c);
      const row = found(
        (
          await this.db.query(
            'SELECT a.*,u.email,u.state AS holder_state FROM assignments a JOIN users u ON u.id=a.user_id WHERE a.id=$1 FOR UPDATE OF a',
            [assignmentId],
            c,
          )
        )[0],
      );
      assertVersion(req, row.version);
      if (row.ended_at) throw new ConflictException('Assignment already ended');
      const merged = {
        ...camel(asset),
        condition: data.condition,
        locationId: data.locationId === undefined ? asset.location_id : data.locationId,
        status: 'In Store',
      };
      await validateAsset(this.db, merged, c, camel(asset));
      const [ended] = await this.db.query(
        'UPDATE assignments SET ended_at=now(),ended_by=$2,version=version+1 WHERE id=$1 RETURNING *',
        [assignmentId, req.user.id],
        c,
      );
      const updated = await patchObject(
        this.db,
        'assets',
        asset.id,
        // Back in store, it no longer belongs to the holder's department.
        { status: 'In Store', condition: data.condition, locationId: merged.locationId, departmentId: null },
        c,
      );
      await this.db.query(
        "INSERT INTO asset_movements(asset_id,kind,from_assignment_id,from_location_id,to_location_id,reason,actor_id) VALUES($1,'RETURN',$2,$3,$4,$5,$6)",
        [asset.id, assignmentId, asset.location_id, updated.location_id, data.reason, req.user.id],
        c,
      );
      await this.db.query(
        "INSERT INTO assignment_events(assignment_id,actor_id,kind,details) VALUES($1,$2,'RETURNED',$3)",
        [assignmentId, req.user.id, JSON.stringify({ reason: data.reason })],
        c,
      );
      await this.db.audit(c, req.user, 'assignment', assignmentId, 'ASSET_RETURNED', {
        assetId: asset.id,
        reason: data.reason,
      });
      await cascadeReturn(
        this.db,
        c,
        req.user,
        await lockKitParts(this.db, asset.id, c),
        data,
        asset,
      );
      await this.db.notify(
        c,
        `assignment:${assignmentId}:ended`,
        'ASSIGNMENT_ENDED',
        row.holder_state === 'DIRECTORY' ? [] : [row.email],
        {
          subject: `Asset ${asset.asset_code} returned`,
          text: 'Your custody record was closed. Sign in to review your assigned assets.',
          vars: { asset_code: asset.asset_code, asset_description: asset.description ?? '', link: '/my-assets' },
        },
      );
      return { ...camel(ended), assetVersion: updated.version };
    });
  }
  async attachKitPart(req: AuthRequest, parentId: string, body: unknown) {
    assertCanSomewhere(req.user, 'asset.custody');
    id(parentId);
    const data = parse(attachKitInput, body);
    return idempotent(this.db, req, `POST /assets/${parentId}/kit`, data, async (c) => {
      await attachPart(this.db, c, req.user, parentId, data);
      return this.asset(req, parentId, c);
    });
  }
  async detachKitPart(req: AuthRequest, parentId: string, partId: string, body: unknown) {
    assertCanSomewhere(req.user, 'asset.custody');
    id(parentId);
    id(partId);
    const data = parse(detachKitInput, body);
    return idempotent(this.db, req, `DELETE /assets/${parentId}/kit/${partId}`, data, async (c) => {
      await detachPart(this.db, c, req.user, parentId, partId, data);
      return this.asset(req, parentId, c);
    });
  }
  async acknowledge(req: AuthRequest, assignmentId: string, body: unknown) {
    requireRole(req, 'EMPLOYEE');
    id(assignmentId);
    const data = parse(ackInput, body);
    return this.db.tx(async (c) => {
      const hint = found(
        (
          await this.db.query(
            'SELECT asset_id FROM assignments WHERE id=$1 AND user_id=$2 AND ended_at IS NULL',
            [assignmentId, req.user.id],
            c,
          )
        )[0],
      );
      await this.db.query('SELECT id FROM assets WHERE id=$1 FOR UPDATE', [hint.asset_id], c);
      const row = found(
        (
          await this.db.query(
            'SELECT * FROM assignments WHERE id=$1 AND user_id=$2 AND ended_at IS NULL FOR UPDATE',
            [assignmentId, req.user.id],
            c,
          )
        )[0],
      );
      assertVersion(req, row.version);
      if (row.acknowledgement !== 'PENDING')
        throw new ConflictException('Assignment has already been acknowledged');
      const [after] = await this.db.query(
        'UPDATE assignments SET acknowledgement=$2,acknowledged_at=now(),dispute_reason=$3,version=version+1 WHERE id=$1 RETURNING *',
        [assignmentId, data.decision, data.decision === 'DISPUTED' ? data.reason : null],
        c,
      );
      await this.db.query(
        'INSERT INTO assignment_events(assignment_id,actor_id,kind,details) VALUES($1,$2,$3,$4)',
        [assignmentId, req.user.id, data.decision, JSON.stringify({ reason: data.reason || null })],
        c,
      );
      await this.db.audit(c, req.user, 'assignment', assignmentId, 'ASSIGNMENT_ACKNOWLEDGED', {
        decision: data.decision,
      });
      if (data.decision === 'DISPUTED') {
        // The asset's team is told so it can correct the record (off by default in the Email centre).
        const [asset] = await this.db.query(
          'SELECT id,asset_code,description,owning_team_id FROM assets WHERE id=$1',
          [hint.asset_id],
          c,
        );
        const team = (
          await this.db.query(
            `SELECT DISTINCT u.email FROM team_memberships m JOIN users u ON u.id=m.user_id
             WHERE m.team_id=$1 AND u.state='ACTIVE' AND u.id<>$2`,
            [asset.owning_team_id, req.user.id],
            c,
          )
        ).map((r) => r.email);
        if (team.length)
          await this.db.notify(c, `assignment:${assignmentId}:disputed`, 'ASSIGNMENT_DISPUTED', team, {
            subject: `Asset ${asset.asset_code} was disputed by ${req.user.displayName}`,
            text: `${req.user.displayName} disputed the assignment of asset ${asset.asset_code}.\n\nReason: ${data.reason || 'none given'}`,
            vars: {
              holder: req.user.displayName,
              asset_code: asset.asset_code,
              asset_description: asset.description ?? '',
              reason: data.reason || 'none given',
              link: `/assets/${asset.id}`,
            },
          });
      }
      return camel(after);
    });
  }
}

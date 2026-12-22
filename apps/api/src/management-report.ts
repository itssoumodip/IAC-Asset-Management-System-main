import { Controller, Get, Inject, Injectable, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { Db } from './db';
import { parse } from './domain-helpers';
import { inrRates, toInr } from './exchange-rates';
import { FinanceDashboardService } from './finance-dashboard';
import { fyOf } from './finance-books';
import { pageRestrictions } from './page-fields';
import { WRITE_OFF_STATUSES, assertCan } from './policy';
import { assetFieldRestrictions, stripHiddenFields } from './role-field';
import { AuthRequest, SessionGuard } from './security';
import { PERIOD_MONTHS, addMonths } from './subscription-periods';

/**
 * Management report: the one page Executive and Finance take into a meeting. Where the money is
 * now, what has to be paid in the coming year, what will need replacing and what could be saved.
 * Every figure comes from records already in the portal; nothing here is stored.
 */

const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const MONTHS = 12;
const LIST = 8;
const IDLE_DAYS = 90;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** The assets behind the counts, shared by the figures and the lists they open. $1 write-offs, $2 idle days. */
const CARE_SETS = `live AS (
           SELECT a.id, a.pieces, coalesce(a.purchase_cost, 0)::float8 AS cost, a.status, a.created_at,
                  a.warranty_expiry, a.amc_applies, a.amc_expiry, a.insurance_expiry
             FROM assets a WHERE a.removed_at IS NULL AND a.status <> ALL($1::text[])),
         moved AS (SELECT asset_id, max(occurred_at)::date AS day FROM asset_movements GROUP BY asset_id),
         idle AS (
           SELECT l.id, l.pieces, l.cost, coalesce(m.day, l.created_at::date) AS since
             FROM live l LEFT JOIN moved m ON m.asset_id = l.id
            WHERE l.status IN ('In Store', 'Ready to Assign')
              AND NOT EXISTS (SELECT 1 FROM assignments s WHERE s.asset_id = l.id AND s.ended_at IS NULL)
              AND ${TODAY} - coalesce(m.day, l.created_at::date) >= $2),
         leavers AS (
           SELECT l.id, l.pieces, l.cost,
                  (SELECT max(u.left_at) FROM assignments s JOIN users u ON u.id = s.user_id
                    WHERE s.asset_id = l.id AND s.ended_at IS NULL) AS left_at
             FROM live l
            WHERE EXISTS (SELECT 1 FROM assignments s JOIN users u ON u.id = s.user_id
                           WHERE s.asset_id = l.id AND s.ended_at IS NULL AND u.left_at IS NOT NULL))`;
const within90 = (column: string) => `${column} BETWEEN ${TODAY} AND ${TODAY} + 90`;
/** Lists read straight from the database: which rows, what the last column says. */
const CARE_LISTS = {
  idle: { from: "SELECT id, to_char(since, 'YYYY-MM-DD') AS note, since::text AS ord FROM idle", label: 'Unused since' },
  leavers: { from: "SELECT id, to_char(left_at, 'YYYY-MM-DD') AS note, left_at::text AS ord FROM leavers", label: 'Holder left on' },
  warranty: { from: `SELECT id, to_char(warranty_expiry, 'YYYY-MM-DD') AS note, warranty_expiry::text AS ord FROM live WHERE ${within90('warranty_expiry')}`, label: 'Warranty ends' },
  amc: { from: `SELECT id, to_char(amc_expiry, 'YYYY-MM-DD') AS note, amc_expiry::text AS ord FROM live WHERE amc_applies AND ${within90('amc_expiry')}`, label: 'AMC ends' },
  insurance: { from: `SELECT id, to_char(insurance_expiry, 'YYYY-MM-DD') AS note, insurance_expiry::text AS ord FROM live WHERE ${within90('insurance_expiry')}`, label: 'Insurance ends' },
} as const;
const LIFE_LISTS: Record<string, number> = { life0: 0, life1: 1, life2: 2, life3: 3 };
const listQuery = z.object({
  list: z.enum(['idle', 'leavers', 'warranty', 'amc', 'insurance', 'life0', 'life1', 'life2', 'life3', 'category']),
  category: z.string().max(200).optional(),
}).strict();

export interface PlanRow {
  id: string; name: string; cycle: string; cost: number | null; currency: string;
  renewalDate: string | null; autoRenew: boolean; audience: string; seatsTotal: number | null; seatsUsed: number;
}

/**
 * The days a plan is charged from `today` up to (not including) `until`. A renewal date already
 * passed is rolled forward by whole cycles. One-time and free plans have none.
 */
export function chargeDates(cycle: string, renewalDate: string | null, today: string, until: string): string[] {
  const step = PERIOD_MONTHS[cycle];
  if (!step || !renewalDate) return [];
  const out: string[] = [];
  // Always counted from the original date, so a plan renewing on the 31st does not drift to the 28th.
  const gap = (Number(today.slice(0, 4)) - Number(renewalDate.slice(0, 4))) * 12
    + Number(today.slice(5, 7)) - Number(renewalDate.slice(5, 7));
  for (let k = Math.max(0, Math.floor(gap / step) - 1); ; k++) {
    const day = addMonths(renewalDate, k * step);
    if (day >= until) return out;
    if (day >= today) out.push(day);
  }
}

/** Subscription payments due in the 12 calendar months starting with this one, in rupees. */
export function forecast(plans: PlanRow[], today: string, rates: Record<string, number>) {
  const first = `${today.slice(0, 7)}-01`;
  const until = addMonths(first, MONTHS);
  const months = Array.from({ length: MONTHS }, (_, i) => ({ month: addMonths(first, i), cost: 0, payments: 0 }));
  const undated = { count: 0, yearly: 0 };
  let unconverted = 0;
  let noCost = 0;
  for (const p of plans) {
    const step = PERIOD_MONTHS[p.cycle];
    if (!step) continue;
    if (p.cost == null) { noCost++; continue; }
    const inr = toInr(p.cost, p.currency, rates);
    if (inr == null) { unconverted++; continue; }
    if (!p.renewalDate) {
      undated.count++;
      undated.yearly += inr * (12 / step);
      continue;
    }
    for (const day of chargeDates(p.cycle, p.renewalDate, today, until)) {
      const slot = months.find((m) => m.month.slice(0, 7) === day.slice(0, 7))!;
      slot.cost += inr;
      slot.payments++;
    }
  }
  return {
    months: months.map((m) => ({ ...m, cost: round2(m.cost) })),
    total: round2(months.reduce((t, m) => t + m.cost, 0)),
    undated: { count: undated.count, yearly: round2(undated.yearly) },
    unconverted, noCost,
  };
}

/** Paid seats nobody is recorded as using. Only plans given to named people can be judged. */
export function unusedSeats(plans: PlanRow[], rates: Record<string, number>) {
  const items = plans.flatMap((p) => {
    const step = PERIOD_MONTHS[p.cycle];
    const free = (p.seatsTotal ?? 0) - p.seatsUsed;
    if (!step || p.audience !== 'PEOPLE' || !p.seatsTotal || free <= 0) return [];
    const inr = toInr(p.cost, p.currency, rates);
    return [{ id: p.id, name: p.name, free, seats: p.seatsTotal,
      yearly: inr == null ? null : round2((inr * (12 / step) * free) / p.seatsTotal) }];
  }).sort((a, b) => (b.yearly ?? 0) - (a.yearly ?? 0));
  return {
    plans: items.length, seats: items.reduce((t, i) => t + i.free, 0),
    yearly: round2(items.reduce((t, i) => t + (i.yearly ?? 0), 0)), items: items.slice(0, LIST),
  };
}

@Injectable()
export class ManagementReportService {
  constructor(
    @Inject(Db) private readonly db: Db,
    @Inject(FinanceDashboardService) private readonly finance: FinanceDashboardService,
  ) {}

  /** Every asset behind one of the report's figures, with its full details. */
  async assets(req: AuthRequest, query: unknown) {
    assertCan(req.user, 'finance.dashboard_view');
    const { list, category } = parse(listQuery, query);
    const { hidden } = await assetFieldRestrictions(this.db, req.user);
    const dateHidden = { warranty: 'warrantyExpiry', amc: 'amcExpiry', insurance: 'insuranceExpiry' }[list as string];
    let noteLabel = 'Life left';
    let picked: { id: string; note: string }[];
    if (list in CARE_LISTS) {
      const source = CARE_LISTS[list as keyof typeof CARE_LISTS];
      noteLabel = source.label;
      picked = await this.db.query(
        `WITH ${CARE_SETS}, chosen AS (${source.from})
         SELECT id, note FROM chosen WHERE $1::text[] IS NOT NULL AND $2::int IS NOT NULL ORDER BY ord, id`,
        [[...WRITE_OFF_STATUSES], IDLE_DAYS],
      );
    } else {
      const [{ today }] = await this.db.query(`SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS today`);
      picked = (await this.finance.replacementAssets(req, fyOf(today),
        list === 'category' ? { category: category ?? '' } : { years: LIFE_LISTS[list] }))
        .map((r) => ({ id: r.id, note: r.lifeLeft <= 0 ? 'Ended' : `${r.lifeLeft.toFixed(1)} years` }));
    }
    const rows = await this.db.query(
      `SELECT a.id, a.asset_code, a.description, a.manufacturer, a.model, a.serial_number, a.category, a.asset_type,
              a.pieces, a.status, a.purchase_date, a.purchase_cost::float8 AS cost, a.supplier, a.invoice_number,
              t.name AS team, coalesce(nullif(l.name, ''), l.code) AS location, h.id AS holder_id, h.display_name AS holder_name
         FROM assets a
         LEFT JOIN teams t ON t.id = a.owning_team_id
         LEFT JOIN locations l ON l.id = a.location_id
         LEFT JOIN assignments s ON s.asset_id = a.id AND s.ended_at IS NULL
         LEFT JOIN users h ON h.id = s.user_id
        WHERE a.id = ANY($1::uuid[])`,
      [picked.map((p) => p.id)],
    );
    const byId = new Map(rows.map((r: any) => [r.id, r]));
    const items = picked.flatMap(({ id, note }) => {
      const r = byId.get(id);
      return r ? [{
        id, assetCode: r.asset_code, description: r.description, manufacturer: r.manufacturer, model: r.model,
        serialNumber: r.serial_number, category: r.category, assetType: r.asset_type, pieces: r.pieces, status: r.status,
        purchaseDate: r.purchase_date, purchaseCost: r.cost, supplier: r.supplier, invoiceNumber: r.invoice_number,
        team: hidden.has('owningTeamId') ? null : r.team, location: hidden.has('locationId') ? null : r.location,
        holder: r.holder_id ? { id: r.holder_id, name: r.holder_name } : null,
        note: dateHidden && hidden.has(dateHidden) ? '' : (note ?? ''),
      }] : [];
    });
    stripHiddenFields(items, hidden);
    return { noteLabel, items };
  }

  async report(req: AuthRequest) {
    assertCan(req.user, 'finance.dashboard_view');
    const [{ today }] = await this.db.query(`SELECT to_char(${TODAY}, 'YYYY-MM-DD') AS today`);
    const fy = fyOf(today);
    const gone = [...WRITE_OFF_STATUSES];
    const [{ hidden: assetHidden }, { hidden: planHidden }, fx, summary, replacement, [care], plans] = await Promise.all([
      assetFieldRestrictions(this.db, req.user),
      pageRestrictions(this.db, req.user, 'subscription'),
      inrRates(this.db),
      this.finance.summary(req, { fy }),
      this.finance.replacementPlan(req, fy),
      this.db.query(
        `WITH ${CARE_SETS}
         SELECT (SELECT coalesce(sum(pieces), 0)::int FROM live) AS assets,
                (SELECT coalesce(sum(cost), 0)::float8 FROM live) AS cost,
                (SELECT coalesce(sum(pieces), 0)::int FROM idle) AS idle_count,
                (SELECT coalesce(sum(cost), 0)::float8 FROM idle) AS idle_cost,
                (SELECT coalesce(sum(pieces), 0)::int FROM leavers) AS leaver_count,
                (SELECT coalesce(sum(cost), 0)::float8 FROM leavers) AS leaver_cost,
                (SELECT count(*)::int FROM live WHERE ${within90('warranty_expiry')}) AS warranty90,
                (SELECT count(*)::int FROM live WHERE amc_applies AND ${within90('amc_expiry')}) AS amc90,
                (SELECT count(*)::int FROM live WHERE ${within90('insurance_expiry')}) AS insurance90`,
        [gone, IDLE_DAYS],
      ),
      this.db.query(
        `SELECT s.id, s.name, s.billing_cycle AS cycle, s.cost::float8 AS cost, s.currency, s.auto_renew AS "autoRenew",
                to_char(s.renewal_date, 'YYYY-MM-DD') AS "renewalDate", s.audience, s.seats_total AS "seatsTotal",
                (SELECT count(*)::int FROM subscription_assignments sa
                  WHERE sa.subscription_id = s.id AND sa.ended_at IS NULL) AS "seatsUsed"
           FROM subscriptions s WHERE s.status IN ('ACTIVE', 'TRIAL') ORDER BY s.name`,
      ) as Promise<PlanRow[]>,
    ]);
    const noAssetCost = assetHidden.has('purchaseCost');
    const noPlanCost = planHidden.has('cost');
    const noRenewal = planHidden.has('renewal');
    const assetMoney = (n: number) => (noAssetCost ? null : round2(n));
    const paid = forecast(plans, today, fx.rates);
    const seats = unusedSeats(plans, fx.rates);
    const soon = addMonths(today, 2);
    const upcoming = noRenewal ? [] : plans
      .flatMap((p) => chargeDates(p.cycle, p.renewalDate, today, soon).slice(0, 1).map((date) => ({
        id: p.id, name: p.name, date, autoRenew: p.autoRenew, cost: noPlanCost ? null : toInr(p.cost, p.currency, fx.rates) })))
      .sort((a, b) => a.date.localeCompare(b.date) || (b.cost ?? 0) - (a.cost ?? 0));
    return {
      asOf: today, fy,
      register: {
        assets: care.assets, cost: assetMoney(care.cost), bookValue: summary.companies.bookValue,
        charge: summary.companies.charge, chargeByYear: summary.chargeByYear,
        notIncluded: summary.notIncluded.COMPANIES, ratesConfirmed: summary.ratesConfirmed,
      },
      // Which month a plan falls in is its renewal date, so the forecast goes when either is hidden.
      payments: noPlanCost || noRenewal ? null : { ...paid, rates: { asOf: fx.asOf, stale: fx.stale } },
      upcoming: { count: upcoming.length, items: upcoming.slice(0, LIST) },
      replacement,
      savings: {
        idle: { days: IDLE_DAYS, count: care.idle_count, cost: assetMoney(care.idle_cost) },
        leavers: { count: care.leaver_count, cost: assetMoney(care.leaver_cost) },
        seats: noPlanCost
          ? { ...seats, yearly: null, items: seats.items.map((i) => ({ ...i, yearly: null })) }
          : seats,
      },
      cover: { warranty: care.warranty90, amc: care.amc90, insurance: care.insurance90 },
    };
  }
}

@Controller('management-report')
@UseGuards(SessionGuard)
export class ManagementReportController {
  constructor(@Inject(ManagementReportService) private readonly service: ManagementReportService) {}

  @Get('assets')
  assets(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.assets(req, query);
  }
  @Get()
  report(@Req() req: AuthRequest) {
    return this.service.report(req);
  }
}

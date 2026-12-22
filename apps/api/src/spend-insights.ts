import { Controller, Get, Inject, Injectable, Query, Req, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { Db } from './db';
import { parse, text, uuid } from './domain-helpers';
import { assertCan, can } from './policy';
import { assetFieldRestrictions } from './role-field';
import { AuthRequest, SessionGuard } from './security';

const filterInput = z
  .object({
    fy: z
      .string()
      .regex(/^\d{4}$/)
      .transform(Number)
      .optional(),
    departmentId: uuid.optional(),
    category: text(100).optional(),
    teamId: uuid.optional(),
  })
  .strict();

const TODAY = "(now() AT TIME ZONE 'Asia/Kolkata')::date";
const PRICED = "a.purchase_cost IS NOT NULL AND a.currency='INR'";
/** The same rule as the Finance gaps: a number typed on the asset, or a linked invoice file. */
const HAS_INVOICE = `(nullif(btrim(a.invoice_number),'') IS NOT NULL
  OR EXISTS (SELECT 1 FROM invoice_assets ia WHERE ia.asset_id=a.id))`;

/**
 * The detail of the dashboard's Spend insights section. Loaded only when that section is open, so
 * the dashboard itself stays quick. Totals follow /dashboard/admin (same permission and filters);
 * what single items cost, and from whom, needs the right to see costs.
 */
@Injectable()
export class SpendInsightsService {
  constructor(@Inject(Db) private readonly db: Db) {}

  async read(req: AuthRequest, query: unknown) {
    assertCan(req.user, 'report.view');
    const filters = parse(filterInput, query);
    const { hidden } = await assetFieldRestrictions(this.db, req.user);
    const detail = can(req.user, 'asset.view_private') && !hidden.has('purchaseCost');

    const values: unknown[] = [];
    const where = ['a.removed_at IS NULL'];
    for (const [column, value] of [
      ['a.department_id', filters.departmentId],
      ['a.category', filters.category],
      ['a.owning_team_id', filters.teamId],
    ] as const)
      if (value !== undefined) {
        values.push(value);
        where.push(`${column}=$${values.length}`);
      }
    const scope = where.join(' AND ');
    // Months always show one financial year (April to March): the chosen one, else the current one.
    const [{ current }] = await this.db.query(
      `SELECT extract(year FROM ${TODAY} - interval '3 months')::int AS current`,
    );
    const year: number = filters.fy ?? current;
    const inYear = (y: number) => `a.purchase_date>=make_date(${y},4,1) AND a.purchase_date<make_date(${y + 1},4,1)`;
    // Everything else covers the chosen year, or all years.
    const picked = filters.fy === undefined ? 'TRUE' : inYear(year);
    // A year still running is compared with the same days of the year before, not with all of it.
    const samePeriod =
      year === current ? `a.purchase_date<=(${TODAY} - interval '1 year')::date` : 'TRUE';

    const grouped = async (key: string, label: string, join = '') =>
      (await this.db.query(
        `SELECT ${label} AS label,sum(a.purchase_cost)::float8 AS spend,sum(a.pieces)::int AS count
         FROM assets a ${join} WHERE ${scope} AND ${PRICED} AND ${picked}
         GROUP BY ${key} ORDER BY 2 DESC,1 LIMIT 8`,
        values,
      )) as { label: string | null; spend: number; count: number }[];
    const named = (column: string) =>
      grouped(`lower(btrim(coalesce(${column},'')))`, `nullif(btrim(coalesce(mode() WITHIN GROUP (ORDER BY ${column}),'')),'')`);

    const [[totals], monthRows, teams, types, brands, suppliers, biggest] = await Promise.all([
      this.db.query(
        `SELECT coalesce(sum(a.purchase_cost) FILTER (WHERE ${PRICED} AND ${picked}),0)::float8 AS spend,
           coalesce(sum(a.pieces) FILTER (WHERE ${PRICED} AND ${picked}),0)::int AS pieces,
           coalesce(sum(a.purchase_cost) FILTER (WHERE ${PRICED} AND ${inYear(year)}),0)::float8 AS "yearSpend",
           coalesce(sum(a.purchase_cost) FILTER (WHERE ${PRICED} AND ${inYear(year - 1)} AND ${samePeriod}),0)::float8 AS "lastYearSpend",
           coalesce(sum(a.purchase_cost) FILTER (WHERE ${PRICED} AND ${picked} AND NOT ${HAS_INVOICE}),0)::float8 AS "noInvoiceSpend",
           count(*) FILTER (WHERE ${PRICED} AND ${picked} AND NOT ${HAS_INVOICE})::int AS "noInvoice",
           count(*) FILTER (WHERE a.purchase_cost IS NULL AND ${picked})::int AS "noCost",
           coalesce(sum(a.purchase_cost) FILTER (WHERE ${PRICED} AND a.purchase_date IS NULL),0)::float8 AS "noDateSpend",
           count(*) FILTER (WHERE ${PRICED} AND a.purchase_date IS NULL)::int AS "noDate"
         FROM assets a WHERE ${scope}`,
        values,
      ),
      this.db.query(
        `SELECT to_char(a.purchase_date,'YYYY-MM') AS month,sum(a.purchase_cost)::float8 AS spend
         FROM assets a WHERE ${scope} AND ${PRICED}
           AND a.purchase_date>=make_date(${year - 1},4,1) AND a.purchase_date<make_date(${year + 1},4,1)
         GROUP BY 1`,
        values,
      ),
      grouped('a.owning_team_id,t.name', "coalesce(t.name,'No team')", 'LEFT JOIN teams t ON t.id=a.owning_team_id'),
      detail && !hidden.has('assetType') ? grouped('a.asset_type', 'a.asset_type') : null,
      detail && !hidden.has('manufacturer') ? named('a.manufacturer') : null,
      detail && !hidden.has('supplier')
        ? grouped("vendor_key(coalesce(a.supplier,''))", "nullif(btrim(coalesce(mode() WITHIN GROUP (ORDER BY a.supplier),'')),'')")
        : null,
      detail
        ? this.db.query(
            `SELECT a.id,a.asset_code AS "assetCode",a.asset_type AS "assetType",a.description,
               a.pieces,a.purchase_cost::float8 AS cost,a.purchase_date AS "purchaseDate",a.supplier
             FROM assets a WHERE ${scope} AND ${PRICED} AND ${picked} AND a.purchase_cost>0
             ORDER BY a.purchase_cost DESC,a.asset_code LIMIT 10`,
            values,
          )
        : null,
    ]);
    if (biggest)
      for (const row of biggest)
        for (const field of ['assetType', 'description', 'purchaseDate', 'supplier'])
          if (hidden.has(field)) row[field] = null;

    const spentIn = new Map<string, number>(monthRows.map((m: any) => [m.month, m.spend]));
    const months = Array.from({ length: 12 }, (_, i) => {
      const key = (y: number) => `${i < 9 ? y : y + 1}-${String(((i + 3) % 12) + 1).padStart(2, '0')}`;
      return { month: key(year), spend: spentIn.get(key(year)) ?? 0, lastYear: spentIn.get(key(year - 1)) ?? 0 };
    });
    return { year, running: year === current, totals, months, teams, types, brands, suppliers, biggest };
  }
}

@Controller('dashboard')
@UseGuards(SessionGuard)
export class SpendInsightsController {
  constructor(@Inject(SpendInsightsService) private readonly service: SpendInsightsService) {}

  @Get('spend')
  read(@Req() req: AuthRequest, @Query() query: unknown) {
    return this.service.read(req, query);
  }
}

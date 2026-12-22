import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UnprocessableEntityException,
  UseGuards,
} from '@nestjs/common';
import { z } from 'zod';
import { Db } from './db';
import { WRITE_OFF_STATUSES, assertCan } from './policy';
import { parse } from './domain-helpers';
import { assetFieldRestrictions } from './role-field';
import { AuthRequest, SessionGuard, assertVersion } from './security';
import {
  BLOCKING_GAPS,
  assetGaps,
  chargeByYear,
  companiesRow,
  companiesSchedule,
  fyEndDate,
  fyOf,
  itBlockYear,
  itNotional,
  makeBlockResolver,
  makeClassMatcher,
  matchClass,
  resolveItBlock,
  type Book,
  type CompaniesClass,
  type FinanceAsset,
  type Gap,
  type ItBlock,
  type ItBlockMapping,
  type ItBlockYear,
} from './finance-books';

/**
 * Finance dashboard: both depreciation books (Schedule II per asset, Income Tax per block), data gaps,
 * settings and year closing. Open years are worked out live from finance-books.ts; closing a year
 * stores those figures (depreciation_schedules, it_block_years) and the database then locks them.
 * Spec: docs/superpowers/specs/2026-12-07-finance-dashboard-design.md.
 */

/** The first year the books are kept in the portal: the register's 2025-26 figures. */
export const FIRST_FY = 2025;
const NEARING_END_YEARS = 1;
/** Years after the current one shown as projected depreciation. */
const PROJECTION_YEARS = 3;
/** Assets listed by name in the summary's "life ending" list. */
const LIFE_ENDING_LIST = 10;
const PAGE_SIZE = 100;
/** Fewest assets behind a money figure shown to a role that may not see cost. */
const MIN_GROUP = 5;
/** Per-asset figures that give away the cost: hidden with it for roles that may not see cost. */
const MONEY_FIELDS = ['purchaseCost', 'residualValue', 'opening', 'charge', 'accumulated', 'bookValue', 'disposalProceeds'];
const BOOKS: Book[] = ['COMPANIES', 'INCOME_TAX'];

export interface Filters {
  fy: number; teamId?: string; category?: string; locationId?: string; search?: string; gap?: Gap;
}
export interface BookTotals {
  cost: number | null; opening: number | null; charge: number | null; accumulated: number | null; bookValue: number | null;
  fullyDepreciated: number; nearingEnd: number; assets: number;
}
export interface Breakdown {
  key: string; label: string; assets: number; cost: number | null; companiesBookValue: number | null;
  itBookValue: number | null; companiesCharge: number | null; itCharge: number | null;
}

const today = () => new Date().toISOString().slice(0, 10);
const round2 = (n: number) => Math.round(n * 100) / 100;
const reason = z.string().trim().min(1).max(1000);
const sum = <T>(rows: T[], f: (r: T) => number) => rows.reduce((t, r) => t + f(r), 0);

const filterQuery = z.object({
  fy: z.coerce.number().int().min(2000).max(2100),
  teamId: z.string().uuid().optional(),
  category: z.string().trim().min(1).max(150).optional(),
  locationId: z.string().uuid().optional(),
  search: z.string().trim().min(1).max(150).optional(),
  gap: z.enum(['NO_COST', 'NO_DATE', 'NO_SALE_PROCEEDS', 'NO_IT_BLOCK', 'NO_INVOICE', 'DEFAULT_LIFE',
    'DEFAULT_RESIDUAL', 'RESIDUAL_OVER_5', 'NOT_IN_CLOSED_YEAR']).optional(),
});
/** Query strings give '' for an empty select; treat it as no filter. */
const cleanQuery = (q: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(q).filter(([, v]) => v !== '' && v != null));

@Injectable()
export class FinanceDashboardService {
  constructor(@Inject(Db) private readonly db: Db) {}

  // ---------------------------------------------------------------------------------------------
  // Loading

  /** keepRemovedFy: also load removed assets that have a stored Schedule II row for that (closed) year. */
  private async loadAssets(f: Partial<Filters> & { keepRemovedFy?: number }, assetId?: string): Promise<FinanceAsset[]> {
    const values: unknown[] = [];
    const where: string[] = [];
    if (f.keepRemovedFy != null) {
      values.push(f.keepRemovedFy);
      where.push(`(a.removed_at IS NULL OR EXISTS (SELECT 1 FROM depreciation_schedules k
        WHERE k.asset_id = a.id AND k.financial_year_start = $1))`);
    } else where.push('a.removed_at IS NULL');
    const add = (sql: string, value: unknown) => { values.push(value); where.push(sql.replace('?', `$${values.length}`)); };
    if (assetId) add('a.id = ?', assetId);
    if (f.teamId) add('a.owning_team_id = ?', f.teamId);
    if (f.category) add('a.category = ?', f.category);
    if (f.locationId) add('a.location_id = ?', f.locationId);
    if (f.search) {
      values.push(`%${f.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      where.push(`(a.asset_code ILIKE $${values.length} OR a.description ILIKE $${values.length})`);
    }
    const rows = await this.db.query(
      `SELECT a.id, a.asset_code, a.description, a.category, a.asset_type, a.owning_team_id, t.name AS team_name,
              a.location_id, coalesce(nullif(l.name, ''), l.code) AS location_name, a.status,
              a.purchase_cost::float8 AS cost,
              to_char(coalesce(a.capitalisation_date, a.purchase_date), 'YYYY-MM-DD') AS put_to_use,
              to_char(a.disposal_date, 'YYYY-MM-DD') AS disposal_date,
              a.disposal_proceeds::float8 AS disposal_proceeds,
              (nullif(btrim(a.invoice_number), '') IS NOT NULL
                 OR EXISTS (SELECT 1 FROM invoice_assets ia WHERE ia.asset_id = a.id)) AS has_invoice,
              rule.calculation_type, rule.rate_percent::float8 AS rate_percent,
              a.useful_life_years::float8 AS useful_life_years, a.residual_value::float8 AS residual_value,
              a.it_block_code, a.removed_at IS NOT NULL AS removed,
              coalesce((SELECT json_agg(json_build_object(
                  'fy', ds.financial_year_start, 'opening', ds.opening_value::float8,
                  'charge', ds.depreciation_charge::float8, 'closing', ds.closing_value::float8,
                  'purchaseCost', ds.purchase_cost::float8, 'accumulated', ds.accumulated_depreciation::float8,
                  'source', ds.source))
                FROM depreciation_schedules ds WHERE ds.asset_id = a.id), '[]'::json) AS stored
         FROM assets a
         JOIN teams t ON t.id = a.owning_team_id
         LEFT JOIN locations l ON l.id = a.location_id
         LEFT JOIN depreciation_method_rules rule ON rule.method_code = a.depreciation_method
        WHERE ${where.join(' AND ')}
        ORDER BY a.asset_code`,
      values,
    );
    return rows.map((r: any) => ({
      id: r.id, assetCode: r.asset_code, description: r.description, category: r.category, assetType: r.asset_type,
      teamId: r.owning_team_id, teamName: r.team_name, locationId: r.location_id, locationName: r.location_name,
      status: r.status, cost: r.cost, putToUse: r.put_to_use, disposalDate: r.disposal_date,
      disposalProceeds: r.disposal_proceeds, hasInvoice: r.has_invoice, ownCalculationType: r.calculation_type ?? null,
      ownRatePercent: r.rate_percent, ownLifeYears: r.useful_life_years, ownResidual: r.residual_value,
      itBlockCode: r.it_block_code, stored: r.stored, removed: r.removed,
    }));
  }

  private async loadSettings() {
    const [classes, mappings, blocks, years, confirmations] = await Promise.all([
      this.db.query(`SELECT id, category_code, asset_type, schedule_ii_entry, useful_life_years::float8 AS life,
                            residual_percent::float8 AS residual_percent, calculation_type, version
                       FROM companies_act_classes ORDER BY category_code, asset_type NULLS FIRST`),
      this.db.query(`SELECT id, category_code, asset_type, block_code, version
                       FROM it_block_mappings ORDER BY category_code, asset_type NULLS FIRST`),
      this.db.query(`SELECT code, label, rate_percent::float8 AS rate_percent, active, notes, version
                       FROM it_blocks ORDER BY rate_percent DESC, code`),
      this.db.query(`SELECT book, financial_year_start AS fy, status, closed_at FROM depreciation_years`),
      this.db.query(`SELECT c.item, c.confirmed_at, u.display_name AS confirmed_by, c.note
                       FROM finance_confirmations c LEFT JOIN users u ON u.id = c.confirmed_by ORDER BY c.item`),
    ]);
    return {
      classes: classes.map((r: any) => ({ id: r.id, version: r.version, categoryCode: r.category_code,
        assetType: r.asset_type, scheduleIIEntry: r.schedule_ii_entry, usefulLifeYears: r.life,
        residualPercent: r.residual_percent, calculationType: r.calculation_type })) as (CompaniesClass & { id: string; version: number })[],
      mappings: mappings.map((r: any) => ({ id: r.id, version: r.version, categoryCode: r.category_code,
        assetType: r.asset_type, blockCode: r.block_code })) as (ItBlockMapping & { id: string; version: number })[],
      blocks: blocks.map((r: any) => ({ code: r.code, label: r.label, ratePercent: r.rate_percent, active: r.active,
        notes: r.notes, version: r.version })) as (ItBlock & { active: boolean; notes: string | null; version: number })[],
      years: years as { book: Book; fy: number; status: 'OPEN' | 'CLOSED'; closed_at: Date | null }[],
      confirmations: confirmations.map((r: any) => ({ item: r.item, confirmedAt: r.confirmed_at,
        confirmedBy: r.confirmed_by, note: r.note })),
    };
  }

  private yearStatus(years: { book: Book; fy: number; status: string; closed_at: Date | null }[], book: Book, fy: number) {
    const row = years.find((y) => y.book === book && Number(y.fy) === fy);
    return { status: (row?.status ?? 'OPEN') as 'OPEN' | 'CLOSED', closedAt: row?.status === 'CLOSED' ? row.closed_at : null };
  }

  // ---------------------------------------------------------------------------------------------
  // Income Tax blocks

  /** Every block, worked out over all assets (a block is one figure; filters do not apply). */
  private async computeBlocks(fy: number, settings: Awaited<ReturnType<FinanceDashboardService['loadSettings']>>,
    all: FinanceAsset[]): Promise<ItBlockYear[]> {
    if (fy < FIRST_FY) return [];
    const stored = await this.db.query(
      `SELECT block_code, financial_year_start AS fy, source, opening_wdv::float8 AS opening,
              additions_full::float8 AS additions_full, additions_half::float8 AS additions_half,
              sale_proceeds::float8 AS sale_proceeds, depreciation::float8 AS depreciation,
              closing_wdv::float8 AS closing, possible_gain::float8 AS possible_gain
         FROM it_block_years WHERE financial_year_start <= $1`, [fy],
    );
    const byBlock = new Map<string, FinanceAsset[]>();
    const blockOf = makeBlockResolver(settings.mappings);
    for (const a of all) {
      const code = blockOf(a);
      if (!code || a.cost == null) continue;
      (byBlock.get(code) ?? byBlock.set(code, []).get(code)!).push(a);
    }
    const closedIt = new Set(settings.years.filter((y) => y.book === 'INCOME_TAX' && y.status === 'CLOSED').map((y) => Number(y.fy)));
    return settings.blocks.map((block) => {
      const assets = byBlock.get(block.code) ?? [];
      let result!: ItBlockYear;
      let openingMissing = false;
      for (let y = FIRST_FY; y <= fy; y++) {
        const row = stored.find((s: any) => s.block_code === block.code && Number(s.fy) === y);
        if (y === FIRST_FY && !row) openingMissing = true;
        // Stored figures stand only while their year is closed; a reopened year is worked out again.
        if (row && row.depreciation != null && closedIt.has(y)) {
          result = { blockCode: block.code, fy: y, ratePercent: block.ratePercent, opening: row.opening,
            additionsFull: row.additions_full ?? 0, additionsHalf: row.additions_half ?? 0,
            saleProceeds: row.sale_proceeds ?? 0, depreciation: row.depreciation, closing: row.closing ?? 0,
            possibleGain: row.possible_gain ?? 0, openingMissing, ceased: false, source: 'STORED', proceedsMissing: 0 };
          continue;
        }
        const opening = y === FIRST_FY ? (row?.opening ?? 0) : result.closing;
        const end = fyEndDate(y);
        const sold = assets.filter((a) => a.disposalDate && fyOf(a.disposalDate) === y);
        result = {
          ...itBlockYear({
            blockCode: block.code, ratePercent: block.ratePercent, fy: y, opening,
            additions: assets.filter((a) => a.putToUse && fyOf(a.putToUse) === y)
              .map((a) => ({ cost: a.cost!, putToUse: a.putToUse! })),
            saleProceeds: sum(sold, (a) => a.disposalProceeds ?? 0),
            remainingAssets: assets.filter((a) => (!a.putToUse || a.putToUse <= end)
              && (!a.disposalDate || a.disposalDate > end)).length,
            everHadAssets: assets.some((a) => !a.putToUse || a.putToUse <= end),
          }),
          openingMissing,
          // Disposals with no sale price: the block's figure is not reliable until Finance adds them.
          proceedsMissing: sold.filter((a) => a.disposalProceeds == null).length,
        };
      }
      return result;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Rows

  private rowsFor(fy: number, assets: FinanceAsset[], settings: Awaited<ReturnType<FinanceDashboardService['loadSettings']>>) {
    const closedYears = new Set(settings.years.filter((y) => y.book === 'COMPANIES' && y.status === 'CLOSED').map((y) => Number(y.fy)));
    const closed = closedYears.has(fy);
    const now = today();
    const rate = new Map(settings.blocks.map((b) => [b.code, b.ratePercent]));
    const classOf = makeClassMatcher(settings.classes);
    const blockOf = makeBlockResolver(settings.mappings);
    const out = [];
    for (const asset of assets) {
      const cls = classOf(asset);
      const companies = companiesRow(asset, cls, fy, { today: now, nearingEndYears: NEARING_END_YEARS, closed, closedYears });
      if (!companies) continue; // not in service in this year
      const blockCode = blockOf(asset);
      const gaps = [...new Set<Gap>([...assetGaps(asset, cls, blockCode, fy), ...companies.gaps])];
      const it = blockCode ? itNotional(asset, rate.get(blockCode) ?? 0, fy).find((r) => r.fy === fy) ?? null : null;
      // Schedule II judges its own row (a closed year's stored row counts whatever the asset says now).
      const blocked: Record<Book, boolean> = {
        COMPANIES: companies.gaps.some((g) => BLOCKING_GAPS.COMPANIES.has(g)),
        INCOME_TAX: gaps.some((g) => BLOCKING_GAPS.INCOME_TAX.has(g)),
      };
      out.push({ asset, cls, companies, blockCode, gaps, it, blocked });
    }
    return out;
  }

  private out(r: ReturnType<FinanceDashboardService['rowsFor']>[number], book: Book) {
    const { asset, companies: c, it } = r;
    const base = {
      id: asset.id, assetCode: asset.assetCode, description: asset.description, category: asset.category,
      assetType: asset.assetType, teamId: asset.teamId, teamName: asset.teamName, locationId: asset.locationId,
      locationName: asset.locationName, status: asset.status, putToUse: asset.putToUse, disposalDate: asset.disposalDate,
      disposalProceeds: asset.disposalProceeds, purchaseCost: asset.cost, residualValue: asset.cost == null ? null : c.residual,
      usefulLifeYears: c.lifeYears, depreciationMethod: c.calculationType, lifeUsed: c.lifeUsed, lifeLeft: c.lifeLeft,
      scheduleIIEntry: r.cls?.scheduleIIEntry ?? null, itBlockCode: r.blockCode, gaps: r.gaps,
      blocked: r.blocked[book],
    };
    if (book === 'COMPANIES')
      return { ...base, ratePercent: c.ratePercent, opening: c.opening, charge: c.charge, accumulated: c.accumulated,
        bookValue: c.closing, fullyDepreciated: c.fullyDepreciated, nearingEnd: c.nearingEnd, source: c.source };
    return { ...base, ratePercent: null as number | null, opening: it?.opening ?? 0,
      charge: it?.charge ?? 0, accumulated: asset.cost == null || !it ? 0 : asset.cost - it.closing,
      bookValue: it?.closing ?? 0, fullyDepreciated: false, nearingEnd: false, source: 'LIVE' as const };
  }

  /** Field permissions: hidden fields go, and with cost hidden every per-asset money figure goes too. */
  private async mask<T extends Record<string, unknown>>(req: AuthRequest, items: T[]): Promise<T[]> {
    const { hidden } = await assetFieldRestrictions(this.db, req.user);
    const drop = new Set(hidden);
    if (hidden.has('purchaseCost')) MONEY_FIELDS.forEach((f) => drop.add(f));
    if (!drop.size) return items;
    return items.map((item) => Object.fromEntries(Object.entries(item).filter(([k]) => !drop.has(k))) as T);
  }

  // ---------------------------------------------------------------------------------------------
  // Read endpoints

  async summary(req: AuthRequest, f: Filters) {
    assertCan(req.user, 'finance.dashboard_view');
    const { hidden } = await assetFieldRestrictions(this.db, req.user);
    const costHidden = hidden.has('purchaseCost');
    // A role that may not see cost cannot narrow the totals down to one asset by searching for it.
    if (costHidden) f = { ...f, search: undefined };
    const settings = await this.loadSettings();
    const filtered = Boolean(f.teamId || f.category || f.locationId || f.search);
    const keepRemoved = this.removedKeptFor(settings, f.fy);
    const all = await this.loadAssets({ keepRemovedFy: keepRemoved });
    const assets = filtered ? await this.loadAssets({ ...f, keepRemovedFy: keepRemoved }) : all;
    const blocks = await this.computeBlocks(f.fy, settings, all.filter((a) => !a.removed));
    const rows = this.rowsFor(f.fy, assets, settings);
    const counted = (book: Book) => rows.filter((r) => !r.blocked[book]);
    const comp = counted('COMPANIES');
    const itRows = counted('INCOME_TAX');
    const companies: BookTotals = {
      cost: sum(comp, (r) => r.companies.cost), opening: sum(comp, (r) => r.companies.opening),
      charge: sum(comp, (r) => r.companies.charge), accumulated: sum(comp, (r) => r.companies.accumulated),
      bookValue: sum(comp, (r) => r.companies.closing),
      fullyDepreciated: comp.filter((r) => r.companies.fullyDepreciated).length,
      nearingEnd: comp.filter((r) => r.companies.nearingEnd).length, assets: comp.length,
    };
    const incomeTax = {
      opening: sum(blocks, (b) => b.opening), additions: sum(blocks, (b) => b.additionsFull + b.additionsHalf),
      saleProceeds: sum(blocks, (b) => b.saleProceeds), charge: sum(blocks, (b) => b.depreciation),
      bookValue: sum(blocks, (b) => b.closing), possibleGain: sum(blocks, (b) => b.possibleGain),
      blocks: blocks.map((b) => ({ ...b, label: settings.blocks.find((s) => s.code === b.blockCode)?.label ?? b.blockCode })),
    };
    const incomeTaxIllustrative = {
      cost: sum(itRows, (r) => r.asset.cost ?? 0), charge: sum(itRows, (r) => r.it?.charge ?? 0),
      bookValue: sum(itRows, (r) => r.it?.closing ?? 0), assets: itRows.length,
    };
    const breakdown = (key: (r: (typeof rows)[number]) => [string, string]): Breakdown[] => {
      const map = new Map<string, Breakdown>();
      for (const r of rows) {
        const [k, label] = key(r);
        const b = map.get(k) ?? map.set(k, { key: k, label, assets: 0, cost: 0, companiesBookValue: 0, itBookValue: 0,
          companiesCharge: 0, itCharge: 0 }).get(k)!;
        const compOk = !r.blocked.COMPANIES;
        const itOk = !r.blocked.INCOME_TAX;
        b.assets++;
        if (compOk) {
          b.cost! += r.companies.cost;
          b.companiesBookValue! += r.companies.closing;
          b.companiesCharge! += r.companies.charge;
        }
        if (itOk) {
          b.itBookValue! += r.it?.closing ?? 0;
          b.itCharge! += r.it?.charge ?? 0;
        }
      }
      return [...map.values()].sort((a, b) => b.companiesBookValue! - a.companiesBookValue!);
    };
    const gapCounts = new Map<Gap, { gap: Gap; count: number; cost: number | null }>();
    for (const r of rows) for (const g of r.gaps) {
      const e = gapCounts.get(g) ?? gapCounts.set(g, { gap: g, count: 0, cost: 0 }).get(g)!;
      e.count++;
      e.cost! += r.asset.cost ?? 0;
    }
    const notIncluded = Object.fromEntries(BOOKS.map((book) => {
      const left = rows.filter((r) => r.blocked[book]);
      return [book, { count: left.length, cost: sum(left, (r) => r.asset.cost ?? 0) as number | null }];
    })) as Record<Book, { count: number; cost: number | null }>;
    // Schedule II charge per year: every asset with a cost and a date (disposed ones too, up to their
    // year of disposal), from the first year to a few years past today's, projected as held today.
    const currentFy = fyOf(today());
    const lastFy = Math.max(f.fy, currentFy) + PROJECTION_YEARS;
    const closedYears = new Set(settings.years.filter((y) => y.book === 'COMPANIES' && y.status === 'CLOSED').map((y) => Number(y.fy)));
    const classOf = makeClassMatcher(settings.classes);
    const years: { fy: number; charge: number | null; projected: boolean }[] = chargeByYear(
      assets.filter((a) => a.cost != null && a.putToUse).map((a) => companiesSchedule(a, classOf(a), lastFy, closedYears)),
      FIRST_FY, lastFy, currentFy);
    // Assets whose Schedule II life has ended or ends within a year: least life left first.
    const ending = comp.filter((r) => r.companies.fullyDepreciated || r.companies.nearingEnd);
    const lifeEnding = {
      count: ending.length,
      items: ending
        .sort((a, b) => a.companies.lifeLeft - b.companies.lifeLeft)
        .slice(0, LIFE_ENDING_LIST)
        .map((r) => ({
          id: r.asset.id, assetCode: r.asset.assetCode, description: r.asset.description, category: r.asset.category,
          lifeLeft: r.companies.lifeLeft, fullyDepreciated: r.companies.fullyDepreciated,
          bookValue: costHidden ? null : r.companies.closing,
        })),
    };
    const status = Object.fromEntries(BOOKS.map((b) => [b, this.yearStatus(settings.years, b, f.fy).status])) as Record<Book, 'OPEN' | 'CLOSED'>;
    const closedAt = Object.fromEntries(BOOKS.map((b) => [b, this.yearStatus(settings.years, b, f.fy).closedAt])) as Record<Book, Date | null>;
    const result = {
      fy: f.fy, status, closedAt, companies, incomeTax, incomeTaxIllustrative, chargeByYear: years, lifeEnding,
      byCategory: breakdown((r) => [r.asset.category, r.asset.category]),
      byTeam: breakdown((r) => [r.asset.teamId, r.asset.teamName]),
      byLocation: breakdown((r) => [r.asset.locationId ?? 'none', r.asset.locationName ?? 'No location']),
      gaps: [...gapCounts.values()].sort((a, b) => b.count - a.count),
      notIncluded,
      openingMissingBlocks: blocks.filter((b) => b.openingMissing && b.ratePercent > 0).map((b) => b.blockCode),
      ratesConfirmed: settings.confirmations.every((c) => c.confirmedAt != null),
    };
    if (costHidden) {
      // Too few assets behind a figure would give away what one asset cost: withhold it.
      const small = (n: number) => n < MIN_GROUP;
      const blank = <T extends object>(o: T, keys: (keyof T)[]) => { for (const k of keys) (o as any)[k] = null; };
      if (small(companies.assets)) {
        blank(companies, ['cost', 'opening', 'charge', 'accumulated', 'bookValue']);
        for (const y of years) y.charge = null;
      }
      if (small(incomeTaxIllustrative.assets)) blank(incomeTaxIllustrative, ['cost', 'charge', 'bookValue']);
      for (const b of [...result.byCategory, ...result.byTeam, ...result.byLocation])
        if (small(b.assets)) blank(b, ['cost', 'companiesBookValue', 'itBookValue', 'companiesCharge', 'itCharge']);
      for (const g of result.gaps) if (small(g.count)) g.cost = null;
      for (const n of Object.values(notIncluded)) if (small(n.count)) n.cost = null;
    }
    return result;
  }

  /** In a closed Schedule II year, assets removed since still count (their stored rows are the year). */
  private removedKeptFor(settings: Awaited<ReturnType<FinanceDashboardService['loadSettings']>>, fy: number) {
    return this.yearStatus(settings.years, 'COMPANIES', fy).status === 'CLOSED' ? fy : undefined;
  }

  /**
   * Assets still in service by when their Schedule II life ends: already ended, then within one, two
   * and three years. Amounts are what they cost to buy, not a quote for replacing them.
   */
  async replacementPlan(req: AuthRequest, fy: number) {
    assertCan(req.user, 'finance.dashboard_view');
    const { hidden } = await assetFieldRestrictions(this.db, req.user);
    const costHidden = hidden.has('purchaseCost');
    const rows = await this.dueForReplacement(fy);
    const steps = [0, 1, 2, 3].map((years) => {
      const mine = rows.filter((r) => Math.ceil(r.companies.lifeLeft) === years);
      return { years, count: mine.length, cost: costHidden ? null : round2(sum(mine, (r) => r.companies.cost)) };
    });
    const groups = new Map<string, { label: string; count: number; cost: number | null }>();
    for (const r of rows) {
      const g = groups.get(r.asset.category)
        ?? groups.set(r.asset.category, { label: r.asset.category, count: 0, cost: costHidden ? null : 0 }).get(r.asset.category)!;
      g.count++;
      if (g.cost != null) g.cost = round2(g.cost + r.companies.cost);
    }
    return { steps, categories: [...groups.values()].sort((a, b) => (b.cost ?? 0) - (a.cost ?? 0) || b.count - a.count) };
  }

  /** Assets in service with at most three years of Schedule II life left. */
  private async dueForReplacement(fy: number) {
    const settings = await this.loadSettings();
    return this.rowsFor(fy, await this.loadAssets({}), settings).filter((r) =>
      !r.blocked.COMPANIES && r.companies.calculationType !== 'NONE' && r.companies.lifeLeft <= 3
      && !r.asset.disposalDate && !WRITE_OFF_STATUSES.has(r.asset.status));
  }

  /** The same assets as the replacement plan counts, by id with the years of life left. */
  async replacementAssets(req: AuthRequest, fy: number, only: { years?: number; category?: string }) {
    assertCan(req.user, 'finance.dashboard_view');
    return (await this.dueForReplacement(fy))
      .filter((r) => (only.years == null || Math.ceil(r.companies.lifeLeft) === only.years)
        && (only.category == null || r.asset.category === only.category))
      .sort((a, b) => a.companies.lifeLeft - b.companies.lifeLeft || (b.companies.cost ?? 0) - (a.companies.cost ?? 0))
      .map((r) => ({ id: r.asset.id, lifeLeft: r.companies.lifeLeft }));
  }

  async assets(req: AuthRequest, f: Filters & { book: Book; page: number; all?: boolean }) {
    assertCan(req.user, 'finance.dashboard_view');
    const settings = await this.loadSettings();
    let rows = this.rowsFor(f.fy, await this.loadAssets(f), settings);
    if (f.gap) rows = rows.filter((r) => r.gaps.includes(f.gap!));
    const total = rows.length;
    const page = Math.max(1, f.page || 1);
    const slice = f.all ? rows : rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const blockRate = new Map(settings.blocks.map((b) => [b.code, b.ratePercent]));
    const items = slice.map((r) => {
      const row = this.out(r, f.book);
      return f.book === 'INCOME_TAX' ? { ...row, ratePercent: r.blockCode ? blockRate.get(r.blockCode) ?? null : null } : row;
    });
    return { items: await this.mask(req, items), total, pageSize: PAGE_SIZE };
  }

  async assetSchedule(req: AuthRequest, assetId: string) {
    assertCan(req.user, 'finance.dashboard_view');
    parse(z.string().uuid(), assetId);
    const [asset] = await this.loadAssets({}, assetId);
    if (!asset) throw new NotFoundException('Asset not found');
    const settings = await this.loadSettings();
    const toFy = fyOf(today());
    const blockCode = resolveItBlock(asset, settings.mappings);
    const rate = settings.blocks.find((b) => b.code === blockCode)?.ratePercent ?? 0;
    const { hidden } = await assetFieldRestrictions(this.db, req.user);
    const money = !hidden.has('purchaseCost');
    return {
      assetCode: asset.assetCode, description: asset.description,
      companies: money ? companiesSchedule(asset, matchClass(asset, settings.classes), toFy) : [],
      incomeTax: money && blockCode ? itNotional(asset, rate, toFy) : [],
      itBlockCode: blockCode, moneyHidden: !money,
    };
  }

  async itBlocks(req: AuthRequest, fy: number) {
    assertCan(req.user, 'finance.dashboard_view');
    const settings = await this.loadSettings();
    const items = await this.computeBlocks(fy, settings, await this.loadAssets({}));
    const labels = new Map(settings.blocks.map((b) => [b.code, b.label]));
    return { items: items.map((b) => ({ ...b, label: labels.get(b.blockCode) ?? b.blockCode })),
      status: this.yearStatus(settings.years, 'INCOME_TAX', fy).status };
  }

  /** Everything the auditors' Excel file needs, unpaged and field-masked; the browser builds the file. */
  async exportData(req: AuthRequest, f: Filters) {
    assertCan(req.user, 'finance.dashboard_view');
    const [summary, companies, incomeTax, settings] = await Promise.all([
      this.summary(req, f),
      this.assets(req, { ...f, book: 'COMPANIES', page: 1, all: true }),
      this.assets(req, { ...f, book: 'INCOME_TAX', page: 1, all: true }),
      this.settings(req),
    ]);
    return {
      generatedAt: new Date().toISOString(), fy: f.fy, status: summary.status, summary,
      companies: companies.items, incomeTax: incomeTax.items, blocks: summary.incomeTax.blocks,
      gaps: companies.items.filter((r: any) => r.gaps.length > 0), settings,
    };
  }
  // ---------------------------------------------------------------------------------------------
  // Settings (Finance edits; everyone who sees the dashboard may read them)

  async settings(req: AuthRequest) {
    assertCan(req.user, 'finance.dashboard_view');
    const s = await this.loadSettings();
    const openings = await this.db.query(
      `SELECT block_code, opening_wdv::float8 AS opening FROM it_block_years
        WHERE financial_year_start=$1 AND source='OPENING_ENTRY'`, [FIRST_FY]);
    return {
      firstFy: FIRST_FY,
      itBlocks: s.blocks, mappings: s.mappings, classes: s.classes, confirmations: s.confirmations,
      openings: openings.map((r: any) => ({ blockCode: r.block_code, openingWdv: r.opening })),
      years: s.years.map((y) => ({ book: y.book, fy: Number(y.fy), status: y.status, closedAt: y.closed_at })),
    };
  }

  async updateItBlock(req: AuthRequest, code: string, body: unknown) {
    assertCan(req.user, 'depreciation.manage_methods');
    const input = parse(z.object({
      label: z.string().trim().min(1).max(150), ratePercent: z.number().min(0).max(100),
      active: z.boolean(), notes: z.string().trim().max(1000).nullable().optional(), reason,
    }).strict(), body);
    return this.db.tx(async (c) => {
      const [before] = await this.db.query(
        `SELECT code, label, rate_percent::float8 AS "ratePercent", active, notes, version FROM it_blocks WHERE code=$1 FOR UPDATE`,
        [code], c);
      if (!before) throw new NotFoundException('Income Tax block not found');
      assertVersion(req, before.version);
      const [after] = await this.db.query(
        `UPDATE it_blocks SET label=$2, rate_percent=$3, active=$4, notes=$5, version=version+1, updated_at=now()
          WHERE code=$1 RETURNING code, label, rate_percent::float8 AS "ratePercent", active, notes, version`,
        [code, input.label, round2(input.ratePercent), input.active, input.notes ?? null], c);
      await this.db.audit(c, req.user, 'finance_books', null, 'IT_BLOCK_UPDATED', { before, after, reason: input.reason });
      return after;
    });
  }

  async upsertMapping(req: AuthRequest, body: unknown) {
    assertCan(req.user, 'depreciation.manage_methods');
    const input = parse(z.object({
      id: z.string().uuid().optional(), categoryCode: z.string().trim().min(1).max(150),
      assetType: z.string().trim().min(1).max(150).nullable(), blockCode: z.string().trim().min(1).max(50), reason,
    }).strict(), body);
    return this.db.tx(async (c) => {
      const [block] = await this.db.query('SELECT code FROM it_blocks WHERE code=$1', [input.blockCode], c);
      if (!block) throw new UnprocessableEntityException('Choose an Income Tax block');
      let before = null;
      if (input.id) {
        [before] = await this.db.query('SELECT * FROM it_block_mappings WHERE id=$1 FOR UPDATE', [input.id], c);
        if (!before) throw new NotFoundException('Mapping not found');
        assertVersion(req, before.version);
      }
      const [row] = await this.unique(() => this.db.query(
        input.id
          ? `UPDATE it_block_mappings SET category_code=$2, asset_type=$3, block_code=$4, version=version+1, updated_at=now()
              WHERE id=$1 RETURNING id, category_code AS "categoryCode", asset_type AS "assetType", block_code AS "blockCode", version`
          : `INSERT INTO it_block_mappings(id, category_code, asset_type, block_code) VALUES(coalesce($1, gen_random_uuid()), $2, $3, $4)
              RETURNING id, category_code AS "categoryCode", asset_type AS "assetType", block_code AS "blockCode", version`,
        [input.id ?? null, input.categoryCode, input.assetType, input.blockCode], c), 'That category and subcategory already have a block');
      await this.db.audit(c, req.user, 'finance_books', null, input.id ? 'IT_MAPPING_UPDATED' : 'IT_MAPPING_CREATED',
        { before, after: row, reason: input.reason });
      return row;
    });
  }

  async deleteMapping(req: AuthRequest, id: string, body: unknown) {
    assertCan(req.user, 'depreciation.manage_methods');
    const input = parse(z.object({ reason }).strict(), body);
    return this.db.tx(async (c) => {
      const [before] = await this.db.query('SELECT * FROM it_block_mappings WHERE id=$1 FOR UPDATE', [id], c);
      if (!before) throw new NotFoundException('Mapping not found');
      assertVersion(req, before.version);
      await this.db.query('DELETE FROM it_block_mappings WHERE id=$1', [id], c);
      await this.db.audit(c, req.user, 'finance_books', null, 'IT_MAPPING_DELETED', { before, reason: input.reason });
      return { deleted: true, id };
    });
  }

  async upsertClass(req: AuthRequest, body: unknown) {
    assertCan(req.user, 'depreciation.manage_methods');
    const input = parse(z.object({
      id: z.string().uuid().optional(), categoryCode: z.string().trim().min(1).max(150),
      assetType: z.string().trim().min(1).max(150).nullable(), scheduleIIEntry: z.string().trim().min(1).max(200),
      usefulLifeYears: z.number().positive().max(100).nullable(), residualPercent: z.number().min(0).max(100),
      calculationType: z.enum(['SLM', 'WDV', 'NONE']), reason,
    }).strict(), body);
    if (input.calculationType !== 'NONE' && input.usefulLifeYears == null)
      throw new UnprocessableEntityException('Give a useful life for SLM or WDV');
    return this.db.tx(async (c) => {
      let before = null;
      if (input.id) {
        [before] = await this.db.query('SELECT * FROM companies_act_classes WHERE id=$1 FOR UPDATE', [input.id], c);
        if (!before) throw new NotFoundException('Class not found');
        assertVersion(req, before.version);
      }
      const values = [input.id ?? null, input.categoryCode, input.assetType, input.scheduleIIEntry,
        input.usefulLifeYears, round2(input.residualPercent), input.calculationType];
      const returning = `RETURNING id, category_code AS "categoryCode", asset_type AS "assetType",
        schedule_ii_entry AS "scheduleIIEntry", useful_life_years::float8 AS "usefulLifeYears",
        residual_percent::float8 AS "residualPercent", calculation_type AS "calculationType", version`;
      const [row] = await this.unique(() => this.db.query(
        input.id
          ? `UPDATE companies_act_classes SET category_code=$2, asset_type=$3, schedule_ii_entry=$4, useful_life_years=$5,
               residual_percent=$6, calculation_type=$7, version=version+1, updated_at=now() WHERE id=$1 ${returning}`
          : `INSERT INTO companies_act_classes(id, category_code, asset_type, schedule_ii_entry, useful_life_years,
               residual_percent, calculation_type) VALUES(coalesce($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7) ${returning}`,
        values, c), 'That category and subcategory already have a Schedule II class');
      await this.db.audit(c, req.user, 'finance_books', null, input.id ? 'CLASS_UPDATED' : 'CLASS_CREATED',
        { before, after: row, reason: input.reason });
      return row;
    });
  }

  /** Opening WDV of a block at the start of the first year, from Finance's last computation of income. */
  async setOpening(req: AuthRequest, blockCode: string, body: unknown) {
    assertCan(req.user, 'depreciation.manage_methods');
    const input = parse(z.object({ openingWdv: z.number().min(0).max(1e12), reason }).strict(), body);
    return this.db.tx(async (c) => {
      const [block] = await this.db.query('SELECT code FROM it_blocks WHERE code=$1', [blockCode], c);
      if (!block) throw new NotFoundException('Income Tax block not found');
      const [before] = await this.db.query(
        `SELECT opening_wdv::float8 AS opening FROM it_block_years WHERE block_code=$1 AND financial_year_start=$2`,
        [blockCode, FIRST_FY], c);
      await this.closedGuard(() => this.db.query(
        `INSERT INTO it_block_years(block_code, financial_year_start, opening_wdv, source) VALUES($1, $2, $3, 'OPENING_ENTRY')
         ON CONFLICT (block_code, financial_year_start) DO UPDATE SET opening_wdv=EXCLUDED.opening_wdv,
           source='OPENING_ENTRY', additions_full=NULL, additions_half=NULL, sale_proceeds=NULL, depreciation=NULL,
           closing_wdv=NULL, possible_gain=NULL, updated_at=now()`,
        [blockCode, FIRST_FY, round2(input.openingWdv)], c));
      await this.db.audit(c, req.user, 'finance_books', null, 'IT_OPENING_SET',
        { blockCode, fy: FIRST_FY, before: before?.opening ?? null, after: input.openingWdv, reason: input.reason });
      return { blockCode, fy: FIRST_FY, openingWdv: round2(input.openingWdv) };
    });
  }

  async confirm(req: AuthRequest, item: string, body: unknown) {
    assertCan(req.user, 'depreciation.manage_methods');
    const input = parse(z.object({ note: z.string().trim().max(1000).optional() }).strict(), body ?? {});
    return this.db.tx(async (c) => {
      const [row] = await this.db.query(
        `UPDATE finance_confirmations SET confirmed_by=$2, confirmed_at=now(), note=$3 WHERE item=$1
         RETURNING item, confirmed_at AS "confirmedAt", note`, [item, req.user.id, input.note ?? null], c);
      if (!row) throw new NotFoundException('Unknown confirmation item');
      await this.db.audit(c, req.user, 'finance_books', null, 'CONFIRMED', { item, note: input.note ?? null });
      return row;
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Closing a year: store the live figures, then the database refuses any change to them.

  async closeYear(req: AuthRequest, book: Book, fy: number, body: unknown) {
    assertCan(req.user, 'depreciation.manage_methods');
    const input = parse(z.object({ reason }).strict(), body);
    parse(z.enum(['COMPANIES', 'INCOME_TAX']), book);
    parse(z.number().int().min(FIRST_FY).max(2100), fy);
    return this.db.tx(async (c) => {
      await this.db.query("SELECT pg_advisory_xact_lock(hashtextextended('iac-finance-books', 0))", [], c);
      const settings = await this.loadSettings();
      if (this.yearStatus(settings.years, book, fy).status === 'CLOSED')
        throw new ConflictException('That financial year is already closed');
      if (fy > FIRST_FY && this.yearStatus(settings.years, book, fy - 1).status !== 'CLOSED')
        throw new ConflictException(`Close financial year ${fy - 1}-${String(fy).slice(2)} first`);
      if (today() <= fyEndDate(fy))
        throw new ConflictException(`Financial year ${fy}-${String(fy + 1).slice(2)} is not over until 31 March ${fy + 1}`);
      const all = (await this.loadAssets({})).filter((a) => !a.removed);
      let stored = 0;
      if (book === 'COMPANIES') {
        const rows = this.rowsFor(fy, all, settings)
          .filter((r) => !r.blocked.COMPANIES)
          .map((r) => r.companies)
          // Every counted asset, land and fully written-off ones too; rows already stored stay as they are.
          .filter((r) => r.source === 'LIVE');
        for (let i = 0; i < rows.length; i += 5000) {
          const part = rows.slice(i, i + 5000);
          await this.db.query(
            `INSERT INTO depreciation_schedules(asset_id, financial_year_start, method, rate, purchase_cost,
               opening_value, depreciation_charge, closing_value, accumulated_depreciation, source)
             SELECT *, 'CLOSING' FROM unnest($1::uuid[], $2::int[], $3::text[], $4::numeric[], $5::numeric[], $6::numeric[],
               $7::numeric[], $8::numeric[], $9::numeric[])
             ON CONFLICT (asset_id, financial_year_start) DO UPDATE SET method=EXCLUDED.method, rate=EXCLUDED.rate,
               purchase_cost=EXCLUDED.purchase_cost, opening_value=EXCLUDED.opening_value,
               depreciation_charge=EXCLUDED.depreciation_charge, closing_value=EXCLUDED.closing_value,
               accumulated_depreciation=EXCLUDED.accumulated_depreciation, source='CLOSING'`,
            [part.map((r) => r.assetId), part.map(() => fy), part.map((r) => r.calculationType),
              part.map((r) => Math.min(r.ratePercent, 100)), part.map((r) => r.cost), part.map((r) => r.opening),
              part.map((r) => r.charge), part.map((r) => r.closing), part.map((r) => r.accumulated)], c);
        }
        stored = rows.length;
      } else {
        const missing = settings.blocks.filter((b) => b.ratePercent > 0).map((b) => b.code);
        const blocks = await this.computeBlocks(fy, settings, all);
        const noOpening = blocks.filter((b) => b.openingMissing && missing.includes(b.blockCode)).map((b) => b.blockCode);
        if (noOpening.length)
          throw new ConflictException(`Enter the opening WDV at 1 April ${FIRST_FY} for: ${noOpening.join(', ')}`);
        const noSalePrice = blocks.filter((b) => (b.proceedsMissing ?? 0) > 0).map((b) => b.blockCode);
        if (noSalePrice.length)
          throw new ConflictException(`Add the sale price of assets disposed of this year in: ${noSalePrice.join(', ')}`);
        for (const b of blocks) {
          await this.db.query(
            `INSERT INTO it_block_years(block_code, financial_year_start, opening_wdv, additions_full, additions_half,
               sale_proceeds, depreciation, closing_wdv, possible_gain, source)
             VALUES($1, $2, $3, $4, $5, $6, $7, $8, $9, 'CALCULATED')
             ON CONFLICT (block_code, financial_year_start) DO UPDATE SET opening_wdv=EXCLUDED.opening_wdv,
               additions_full=EXCLUDED.additions_full, additions_half=EXCLUDED.additions_half,
               sale_proceeds=EXCLUDED.sale_proceeds, depreciation=EXCLUDED.depreciation,
               closing_wdv=EXCLUDED.closing_wdv, possible_gain=EXCLUDED.possible_gain, updated_at=now()`,
            [b.blockCode, fy, b.opening, b.additionsFull, b.additionsHalf, b.saleProceeds, b.depreciation, b.closing,
              b.possibleGain], c);
        }
        stored = blocks.length;
      }
      await this.db.query(
        `INSERT INTO depreciation_years(book, financial_year_start, status, closed_by, closed_at, reason)
         VALUES($1, $2, 'CLOSED', $3, now(), $4)
         ON CONFLICT (book, financial_year_start) DO UPDATE SET status='CLOSED', closed_by=EXCLUDED.closed_by,
           closed_at=now(), reason=EXCLUDED.reason`,
        [book, fy, req.user.id, input.reason], c);
      await this.db.audit(c, req.user, 'finance_books', null, 'YEAR_CLOSED', { book, fy, stored, reason: input.reason });
      return { book, fy, status: 'CLOSED' as const, stored };
    });
  }

  /** Super admin only: opens a closed year again (its stored rows stay, and can then be replaced). */
  async reopenYear(req: AuthRequest, book: Book, fy: number, body: unknown) {
    assertCan(req.user, 'system.admin');
    const input = parse(z.object({ reason }).strict(), body);
    parse(z.enum(['COMPANIES', 'INCOME_TAX']), book);
    return this.db.tx(async (c) => {
      const [later] = await this.db.query(
        `SELECT 1 FROM depreciation_years WHERE book=$1 AND financial_year_start=$2 AND status='CLOSED'`, [book, fy + 1], c);
      if (later) throw new ConflictException('Reopen the later year first');
      const [row] = await this.db.query(
        `UPDATE depreciation_years SET status='OPEN', reason=$3 WHERE book=$1 AND financial_year_start=$2 AND status='CLOSED'
         RETURNING book`, [book, fy, input.reason], c);
      if (!row) throw new ConflictException('That financial year is not closed');
      await this.db.audit(c, req.user, 'finance_books', null, 'YEAR_REOPENED', { book, fy, reason: input.reason });
      return { book, fy, status: 'OPEN' as const };
    });
  }

  /** The closed-year trigger's error, as a 409 the page can show. */
  private async closedGuard<T>(fn: () => Promise<T>): Promise<T> {
    try { return await fn(); } catch (e: any) {
      if (e?.code === 'P0001' && /is closed/.test(e.message)) throw new ConflictException('That financial year is closed');
      throw e;
    }
  }

  private async unique<T>(fn: () => Promise<T>, message: string): Promise<T> {
    try { return await fn(); } catch (e: any) {
      if (e?.code === '23505') throw new ConflictException(message);
      throw e;
    }
  }
}

@Controller('finance-dashboard')
@UseGuards(SessionGuard)
export class FinanceDashboardController {
  constructor(@Inject(FinanceDashboardService) private readonly service: FinanceDashboardService) {}

  private filters(q: Record<string, unknown>): Filters {
    return parse(filterQuery, cleanQuery(q)) as Filters;
  }

  @Get('summary')
  summary(@Req() req: AuthRequest, @Query() q: Record<string, unknown>) {
    return this.service.summary(req, this.filters(q));
  }

  @Get('assets')
  assets(@Req() req: AuthRequest, @Query() q: Record<string, unknown>) {
    const book = parse(z.enum(['COMPANIES', 'INCOME_TAX']), q.book ?? 'COMPANIES') as Book;
    const page = parse(z.coerce.number().int().min(1).max(100000), q.page ?? 1) as number;
    const { book: _b, page: _p, ...rest } = q;
    return this.service.assets(req, { ...this.filters(rest), book, page });
  }

  @Get('export')
  exportData(@Req() req: AuthRequest, @Query() q: Record<string, unknown>) {
    return this.service.exportData(req, this.filters(q));
  }

  @Get('assets/:id/schedule')
  schedule(@Req() req: AuthRequest, @Param('id') id: string) {
    return this.service.assetSchedule(req, id);
  }

  @Get('it-blocks')
  itBlocks(@Req() req: AuthRequest, @Query('fy') fy: string) {
    return this.service.itBlocks(req, parse(z.coerce.number().int().min(2000).max(2100), fy) as number);
  }

  @Get('settings')
  settings(@Req() req: AuthRequest) {
    return this.service.settings(req);
  }

  @Patch('settings/it-blocks/:code')
  updateItBlock(@Req() req: AuthRequest, @Param('code') code: string, @Body() body: unknown) {
    return this.service.updateItBlock(req, code, body);
  }

  @Post('settings/it-block-mappings')
  upsertMapping(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.upsertMapping(req, body);
  }

  @Delete('settings/it-block-mappings/:id')
  deleteMapping(@Req() req: AuthRequest, @Param('id') id: string, @Body() body: unknown) {
    return this.service.deleteMapping(req, id, body);
  }

  @Post('settings/companies-classes')
  upsertClass(@Req() req: AuthRequest, @Body() body: unknown) {
    return this.service.upsertClass(req, body);
  }

  @Put('it-blocks/:code/opening')
  setOpening(@Req() req: AuthRequest, @Param('code') code: string, @Body() body: unknown) {
    return this.service.setOpening(req, code, body);
  }

  @Post('confirmations/:item')
  confirm(@Req() req: AuthRequest, @Param('item') item: string, @Body() body: unknown) {
    return this.service.confirm(req, item, body);
  }

  @Post('years/:book/:fy/close')
  close(@Req() req: AuthRequest, @Param('book') book: string, @Param('fy') fy: string, @Body() body: unknown) {
    return this.service.closeYear(req, book as Book, Number(fy), body);
  }

  @Post('years/:book/:fy/reopen')
  reopen(@Req() req: AuthRequest, @Param('book') book: string, @Param('fy') fy: string, @Body() body: unknown) {
    return this.service.reopenYear(req, book as Book, Number(fy), body);
  }
}

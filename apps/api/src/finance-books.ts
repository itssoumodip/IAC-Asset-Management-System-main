import { calculateDepreciationCharge } from './depreciation';

/**
 * The two depreciation books behind the Finance dashboard, as pure functions (no database), so the
 * live figures for an open year and the rows written when Finance closes a year come from one place.
 * Spec: docs/superpowers/specs/2026-12-07-finance-dashboard-design.md (sections 5 and 6).
 *
 * - Companies Act 2013, Schedule II: per asset, SLM or WDV, pro-rata by days, residual (salvage) value.
 * - Income Tax Act: per block of assets; additions put to use for less than 180 days in the year get
 *   half the rate; sale money comes off the block.
 * A financial year is named by its start year: 2025 = 1 April 2025 to 31 March 2026. Whole rupees.
 * Every rate, life and percentage is a Finance-set value, not a statement of the law.
 */

export type Book = 'COMPANIES' | 'INCOME_TAX';
export type CalculationType = 'SLM' | 'WDV' | 'NONE';
export type Gap = 'NO_COST' | 'NO_DATE' | 'NO_SALE_PROCEEDS' | 'NO_IT_BLOCK' | 'NO_INVOICE'
  | 'DEFAULT_LIFE' | 'DEFAULT_RESIDUAL' | 'RESIDUAL_OVER_5' | 'NOT_IN_CLOSED_YEAR';

/** Gaps that stop an asset being counted in a book: it is left out of that book's totals. */
export const BLOCKING_GAPS: Record<Book, ReadonlySet<Gap>> = {
  COMPANIES: new Set<Gap>(['NO_COST', 'NO_DATE', 'NOT_IN_CLOSED_YEAR']),
  INCOME_TAX: new Set<Gap>(['NO_COST', 'NO_DATE', 'NO_SALE_PROCEEDS', 'NO_IT_BLOCK']),
};

export interface StoredYear {
  fy: number; opening: number; charge: number; closing: number;
  /** Stored Schedule II rows: cost and accumulated as stored, and who wrote the row. */
  purchaseCost?: number; accumulated?: number; source?: 'IMPORTED' | 'CLOSING';
}

export interface FinanceAsset {
  id: string; assetCode: string; description: string; category: string; assetType: string;
  teamId: string; teamName: string; locationId: string | null; locationName: string | null; status: string;
  cost: number | null; putToUse: string | null; disposalDate: string | null; disposalProceeds: number | null;
  hasInvoice: boolean; ownCalculationType: CalculationType | null; ownRatePercent: number | null;
  ownLifeYears: number | null; ownResidual: number | null; itBlockCode: string | null; stored: StoredYear[];
  /** Removed from the register since (kept only for closed years it is stored in). */
  removed?: boolean;
}

export interface CompaniesClass {
  categoryCode: string; assetType: string | null; scheduleIIEntry: string;
  usefulLifeYears: number | null; residualPercent: number; calculationType: CalculationType;
}
export interface ItBlock { code: string; label: string; ratePercent: number }
export interface ItBlockMapping { categoryCode: string; assetType: string | null; blockCode: string }

export interface CompaniesRow {
  assetId: string; fy: number; calculationType: CalculationType; ratePercent: number;
  lifeYears: number; residual: number; cost: number; opening: number; charge: number; closing: number;
  accumulated: number; lifeUsed: number; lifeLeft: number; fullyDepreciated: boolean; nearingEnd: boolean;
  source: 'STORED' | 'LIVE'; gaps: Gap[];
}

export interface ItBlockYear {
  blockCode: string; fy: number; ratePercent: number; opening: number; additionsFull: number;
  additionsHalf: number; saleProceeds: number; depreciation: number; closing: number; possibleGain: number;
  openingMissing: boolean; ceased: boolean; source: 'STORED' | 'LIVE';
  /** Disposals in the year with no sale price recorded (worked out by the dashboard service). */
  proceedsMissing?: number;
}

const DAY = 86_400_000;
const DEFAULT_LIFE = 5;
const DEFAULT_RESIDUAL_PERCENT = 5;
const ms = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const round2 = (n: number) => Math.round(n * 100) / 100;

export const fyStartDate = (fy: number) => `${fy}-04-01`;
export const fyEndDate = (fy: number) => `${fy + 1}-03-31`;
/** The financial year a date falls in. */
export const fyOf = (iso: string) => (+iso.slice(5, 7) >= 4 ? +iso.slice(0, 4) : +iso.slice(0, 4) - 1);

/** Days the asset is in service within the year, both ends counted, capped at 365 (as the register). */
export function daysInServiceInFy(fy: number, putToUse: string | null, disposal: string | null): number {
  const from = Math.max(ms(fyStartDate(fy)), putToUse ? ms(putToUse) : -Infinity);
  const to = Math.min(ms(fyEndDate(fy)), disposal ? ms(disposal) : Infinity);
  if (to < from) return 0;
  return Math.min(365, Math.round((to - from) / DAY) + 1);
}

/** WDV rate that brings cost down to the residual over the life: 1 − (residual ÷ cost)^(1 ÷ life). */
export function wdvRateFromLife(lifeYears: number, residualPercent: number): number {
  if (!(lifeYears > 0)) return 0;
  const share = Math.min(Math.max(residualPercent, 0), 100) / 100;
  return round2((1 - Math.pow(share, 1 / lifeYears)) * 100);
}

const key = (category: string | null, assetType: string | null) =>
  `${(category ?? '').toLowerCase()}\u0000${(assetType ?? '').toLowerCase()}`;

/** A lookup by (category, subcategory): the subcategory row beats the category row. Built once per request. */
export function makeClassMatcher(classes: CompaniesClass[]): (asset: FinanceAsset) => CompaniesClass | null {
  const map = new Map<string, CompaniesClass>();
  for (const c of classes) if (!map.has(key(c.categoryCode, c.assetType))) map.set(key(c.categoryCode, c.assetType), c);
  return (asset) => (asset.assetType ? map.get(key(asset.category, asset.assetType)) : undefined)
    ?? map.get(key(asset.category, null)) ?? null;
}

/** The asset's own block, else the subcategory mapping, else the category mapping. Built once per request. */
export function makeBlockResolver(mappings: ItBlockMapping[]): (asset: FinanceAsset) => string | null {
  const map = new Map<string, string>();
  for (const m of mappings) if (!map.has(key(m.categoryCode, m.assetType))) map.set(key(m.categoryCode, m.assetType), m.blockCode);
  return (asset) => asset.itBlockCode
    ?? (asset.assetType ? map.get(key(asset.category, asset.assetType)) : undefined)
    ?? map.get(key(asset.category, null)) ?? null;
}

export const matchClass = (asset: FinanceAsset, classes: CompaniesClass[]) => makeClassMatcher(classes)(asset);
export const resolveItBlock = (asset: FinanceAsset, mappings: ItBlockMapping[]) => makeBlockResolver(mappings)(asset);

interface CompaniesInputs { calculationType: CalculationType; ratePercent: number; lifeYears: number; residual: number }

function companiesInputs(asset: FinanceAsset, cls: CompaniesClass | null): CompaniesInputs {
  const cost = asset.cost ?? 0;
  const calculationType = asset.ownCalculationType ?? cls?.calculationType ?? 'WDV';
  const lifeYears = asset.ownLifeYears && asset.ownLifeYears > 0
    ? asset.ownLifeYears
    : cls?.usefulLifeYears && cls.usefulLifeYears > 0 ? cls.usefulLifeYears : DEFAULT_LIFE;
  const classPercent = cls?.residualPercent ?? DEFAULT_RESIDUAL_PERCENT;
  const residual = round2(Math.min(cost, Math.max(0, asset.ownResidual ?? (cost * classPercent) / 100)));
  // A residual of nothing would make the WDV formula 100%; fall back to the class percentage.
  const residualPercent = cost > 0 && residual > 0 ? (residual / cost) * 100 : classPercent;
  const ratePercent = calculationType === 'NONE' ? 0
    : calculationType === 'SLM' ? round2(100 / lifeYears)
    : asset.ownRatePercent ?? wdvRateFromLife(lifeYears, residualPercent);
  return { calculationType, ratePercent, lifeYears, residual };
}

/**
 * Schedule II rows from the year the asset was put to use up to toFy. A stored row wins: the register's
 * import or an earlier run (IMPORTED) always, a row written by closing a year (CLOSING) only while that
 * year is still closed, so a reopened year is worked out again. Other years are live, each opening at
 * the previous closing value (cost in the first year). A closed year with no stored row carries the
 * value forward with no charge, as the closed year shows it. Stops after the year of disposal.
 */
export function companiesSchedule(asset: FinanceAsset, cls: CompaniesClass | null, toFy: number,
  closedYears: ReadonlySet<number> = new Set()): CompaniesRow[] {
  if (asset.cost == null || !asset.putToUse) return [];
  const cost = asset.cost;
  const inputs = companiesInputs(asset, cls);
  const usable = asset.stored.filter((s) => s.source !== 'CLOSING' || closedYears.has(s.fy));
  const stored = new Map(usable.map((s) => [s.fy, s]));
  const first = Math.min(fyOf(asset.putToUse), ...usable.map((s) => s.fy));
  const last = Math.min(toFy, asset.disposalDate ? fyOf(asset.disposalDate) : toFy);
  const rows: CompaniesRow[] = [];
  let closing = cost;
  for (let fy = first; fy <= last; fy++) {
    const row = stored.get(fy);
    let opening: number, charge: number;
    if (row) {
      ({ opening, charge } = row);
      closing = row.closing;
    } else {
      opening = closing;
      const days = closedYears.has(fy) ? 0 : daysInServiceInFy(fy, asset.putToUse, asset.disposalDate);
      charge = days === 0 ? 0 : calculateDepreciationCharge({
        calculationType: inputs.calculationType, purchaseCost: cost, residualValue: inputs.residual,
        openingValue: opening, usefulLifeYears: inputs.lifeYears, ratePercent: inputs.ratePercent, daysInService: days,
      });
      closing = opening - charge;
    }
    const rowCost = row?.purchaseCost ?? cost;
    rows.push({
      assetId: asset.id, fy, ...inputs, cost: rowCost, opening, charge, closing,
      accumulated: row?.accumulated ?? round2(rowCost - closing),
      lifeUsed: 0, lifeLeft: 0, fullyDepreciated: false, nearingEnd: false,
      source: row ? 'STORED' : 'LIVE', gaps: [],
    });
  }
  return rows;
}

/**
 * Schedule II charge for each financial year from fromFy to toFy, summed over the assets' schedules.
 * Years after currentFy are projections: today's assets kept as they are, nothing bought or sold.
 */
export function chargeByYear(schedules: { fy: number; charge: number }[][], fromFy: number, toFy: number,
  currentFy: number): { fy: number; charge: number; projected: boolean }[] {
  const totals = new Map<number, number>();
  for (let fy = fromFy; fy <= toFy; fy++) totals.set(fy, 0);
  for (const rows of schedules)
    for (const r of rows) if (totals.has(r.fy)) totals.set(r.fy, totals.get(r.fy)! + r.charge);
  return [...totals].map(([fy, charge]) => ({ fy, charge: Math.round(charge), projected: fy > currentFy }));
}
/**
 * One asset's Schedule II row for a year, with life used and left. Null when the asset was not in
 * service that year (put to use later, or disposed before it). An asset with no cost or no date gets a
 * zero row carrying its gaps.
 * In a closed year the stored row is the figure, whatever the asset's cost, dates or gaps say now, so
 * a closed year never moves. An asset with no stored row shows no charge and the gap
 * NOT_IN_CLOSED_YEAR, which keeps it out of the closed year's totals.
 */
export function companiesRow(
  asset: FinanceAsset, cls: CompaniesClass | null, fy: number,
  opts: { today: string; nearingEndYears: number; closed: boolean; closedYears?: ReadonlySet<number> },
): CompaniesRow | null {
  const closedYears = new Set(opts.closedYears ?? []);
  if (opts.closed) closedYears.add(fy);
  const inputs = companiesInputs(asset, cls);
  const lifeFigures = (closing: number, residual: number) => {
    if (!asset.putToUse) return { lifeUsed: 0, lifeLeft: inputs.lifeYears, fullyDepreciated: false, nearingEnd: false };
    const end = Math.min(ms(fyEndDate(fy)), ms(opts.today), asset.disposalDate ? ms(asset.disposalDate) : Infinity);
    const lifeUsed = Math.max(0, Math.round(((end - ms(asset.putToUse)) / DAY + 1) / 365 * 10) / 10);
    const lifeLeft = inputs.calculationType === 'NONE' ? 0 : Math.max(0, round2(inputs.lifeYears - lifeUsed));
    const fullyDepreciated = inputs.calculationType !== 'NONE' && (closing <= residual + 1 || lifeLeft === 0);
    return { lifeUsed, lifeLeft, fullyDepreciated,
      nearingEnd: inputs.calculationType !== 'NONE' && !fullyDepreciated && lifeLeft <= opts.nearingEndYears };
  };
  const frozen = opts.closed ? asset.stored.find((s) => s.fy === fy) : undefined;
  if (frozen) {
    const cost = frozen.purchaseCost ?? asset.cost ?? 0;
    const gaps = assetGaps(asset, cls, 'n/a', fy).filter((g) => !BLOCKING_GAPS.COMPANIES.has(g));
    return { assetId: asset.id, fy, ...inputs, cost, opening: frozen.opening, charge: frozen.charge,
      closing: frozen.closing, accumulated: frozen.accumulated ?? round2(cost - frozen.closing),
      source: 'STORED', gaps, ...lifeFigures(frozen.closing, inputs.residual) };
  }
  if (asset.putToUse && ms(asset.putToUse) > ms(fyEndDate(fy))) return null;
  if (asset.disposalDate && ms(asset.disposalDate) < ms(fyStartDate(fy))) return null;
  const gaps = assetGaps(asset, cls, 'n/a', fy);
  const cost = asset.cost ?? 0;
  if (asset.cost == null || !asset.putToUse) {
    return { assetId: asset.id, fy, ...inputs, cost, opening: 0, charge: 0, closing: 0, accumulated: 0,
      source: 'LIVE', gaps, ...lifeFigures(0, inputs.residual) };
  }
  const row = companiesSchedule(asset, cls, fy, closedYears).find((r) => r.fy === fy)!;
  if (opts.closed) gaps.push('NOT_IN_CLOSED_YEAR');
  return { ...row, gaps, ...lifeFigures(row.closing, inputs.residual) };
}

/**
 * One Income Tax block for one year. Additions in use for 180 days or more get the full rate, the rest
 * half. Sale money comes off the full-rate part first. A block that would go negative depreciates
 * nothing, closes at nil and shows the excess as a possible short-term gain. A block whose assets are
 * all gone is flagged (ceased) for Finance and not worked out.
 */
export function itBlockYear(input: {
  blockCode: string; ratePercent: number; fy: number; opening: number;
  additions: { cost: number; putToUse: string }[]; saleProceeds: number; remainingAssets: number;
  /** False when no register asset has ever been in the block: then it is not 'ceased', it just depreciates. */
  everHadAssets?: boolean;
}): ItBlockYear {
  let additionsFull = 0;
  let additionsHalf = 0;
  for (const a of input.additions) {
    if (daysInServiceInFy(input.fy, a.putToUse, null) >= 180) additionsFull += a.cost;
    else additionsHalf += a.cost;
  }
  const base = { blockCode: input.blockCode, fy: input.fy, ratePercent: input.ratePercent, opening: input.opening,
    additionsFull, additionsHalf, saleProceeds: input.saleProceeds, openingMissing: false, source: 'LIVE' as const };
  const ceased = input.everHadAssets !== false && input.remainingAssets === 0
    && input.opening + additionsFull + additionsHalf > 0;
  if (ceased) return { ...base, depreciation: 0, closing: 0, possibleGain: 0, ceased };
  let full = input.opening + additionsFull - input.saleProceeds;
  let half = additionsHalf;
  let possibleGain = 0;
  if (full < 0) { half += full; full = 0; }
  if (half < 0) { possibleGain = -half; half = 0; }
  const depreciation = Math.round((full * input.ratePercent) / 100) + Math.round((half * input.ratePercent) / 200);
  const closing = possibleGain > 0 ? 0 : full + half - depreciation;
  return { ...base, depreciation, closing, possibleGain, ceased };
}

/**
 * Illustrative Income Tax WDV for one asset (the return works per block, not per asset): cost, then the
 * block rate each year, half in a first year under 180 days; nothing in the year it is sold.
 */
export function itNotional(asset: FinanceAsset, ratePercent: number, toFy: number): StoredYear[] {
  if (asset.cost == null || !asset.putToUse) return [];
  const first = fyOf(asset.putToUse);
  const last = Math.min(toFy, asset.disposalDate ? fyOf(asset.disposalDate) : toFy);
  const rows: StoredYear[] = [];
  let value = asset.cost;
  for (let fy = first; fy <= last; fy++) {
    const sold = asset.disposalDate != null && fyOf(asset.disposalDate) === fy;
    const share = fy === first && daysInServiceInFy(fy, asset.putToUse, null) < 180 ? 0.5 : 1;
    const charge = sold ? 0 : Math.round((value * ratePercent * share) / 100);
    rows.push({ fy, opening: value, charge, closing: value - charge });
    value -= charge;
  }
  return rows;
}

/** What is missing or doubtful about an asset for the given year (blocking ones: BLOCKING_GAPS). */
export function assetGaps(asset: FinanceAsset, cls: CompaniesClass | null, blockCode: string | null, fy: number): Gap[] {
  const gaps: Gap[] = [];
  if (asset.cost == null) gaps.push('NO_COST');
  if (!asset.putToUse) gaps.push('NO_DATE');
  if (asset.disposalDate && fyOf(asset.disposalDate) === fy && asset.disposalProceeds == null) gaps.push('NO_SALE_PROCEEDS');
  if (!blockCode) gaps.push('NO_IT_BLOCK');
  if (!asset.hasInvoice) gaps.push('NO_INVOICE');
  const type = asset.ownCalculationType ?? cls?.calculationType ?? 'WDV';
  if (type !== 'NONE' && !(asset.ownLifeYears && asset.ownLifeYears > 0)) gaps.push('DEFAULT_LIFE');
  // Land and other assets that are not depreciated need no salvage value.
  if (type !== 'NONE' && asset.ownResidual == null) gaps.push('DEFAULT_RESIDUAL');
  if (type !== 'NONE' && asset.cost != null && asset.cost > 0 && asset.ownResidual != null && asset.ownResidual > asset.cost * 0.05 + 0.005)
    gaps.push('RESIDUAL_OVER_5');
  return gaps;
}

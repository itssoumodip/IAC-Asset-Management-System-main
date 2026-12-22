import { formatInr } from './admin-insights';

/** Finance dashboard helpers (both depreciation books). A financial year is named by its start year:
 * 2025 = FY 2025-26 (1 April 2025 to 31 March 2026). */

export type Book = 'COMPANIES' | 'INCOME_TAX';

/** The depreciation report page (sidebar: Depreciation). Every link to it goes through here. */
export function depreciationHref(opts: { tab?: 'overview' | 'companies' | 'incomeTax' | 'gaps'; fy?: number } = {}): string {
  const params = new URLSearchParams();
  if (opts.tab && opts.tab !== 'overview') params.set('tab', opts.tab);
  if (opts.fy) params.set('fy', String(opts.fy));
  const query = params.toString();
  return `/depreciation${query ? `?${query}` : ''}`;
}
export const FIRST_FY = 2025;

export interface BookTotals {
  /** Money is null when the viewer cannot see cost and the group is too small to show. */
  cost: number | null; opening: number | null; charge: number | null; accumulated: number | null; bookValue: number | null;
  fullyDepreciated: number; nearingEnd: number; assets: number;
}
export interface ItTotals {
  opening: number; additions: number; saleProceeds: number; charge: number; bookValue: number; possibleGain: number;
}
export interface ItBlockYear {
  blockCode: string; label?: string; fy: number; ratePercent: number; opening: number; additionsFull: number;
  additionsHalf: number; saleProceeds: number; depreciation: number; closing: number; possibleGain: number;
  openingMissing: boolean; ceased: boolean; source: 'STORED' | 'LIVE';
  /** Assets disposed of this year with no sale price recorded. */
  proceedsMissing?: number;
}
export interface Breakdown {
  key: string; label: string; assets: number; cost: number | null; companiesBookValue: number | null;
  itBookValue: number | null; companiesCharge: number | null; itCharge: number | null;
}
export interface FinanceSummary {
  fy: number;
  status: Record<Book, 'OPEN' | 'CLOSED'>;
  closedAt: Record<Book, string | null>;
  companies: BookTotals;
  incomeTax: ItTotals & { blocks: ItBlockYear[] };
  incomeTaxIllustrative: { cost: number; charge: number; bookValue: number; assets: number };
  byCategory: Breakdown[]; byTeam: Breakdown[]; byLocation: Breakdown[];
  gaps: { gap: string; count: number; cost: number | null }[];
  notIncluded: Record<Book, { count: number; cost: number | null }>;
  openingMissingBlocks: string[];
  /** Schedule II charge per financial year; years after this one are projected. Null when withheld. */
  chargeByYear: { fy: number; charge: number | null; projected: boolean }[];
  /** Assets whose Schedule II life has ended or ends within a year (count, and the first few). */
  lifeEnding: {
    count: number;
    items: { id: string; assetCode: string; description: string; category: string; lifeLeft: number;
      fullyDepreciated: boolean; bookValue: number | null }[];
  };
  ratesConfirmed: boolean;
}
/** One asset in a book. Money fields are missing when the viewer's field permissions hide cost. */
export interface FinanceAssetRow {
  id: string; assetCode: string; description: string; category: string; assetType: string;
  teamName: string; locationName: string | null; status: string; putToUse: string | null; disposalDate: string | null;
  purchaseCost?: number | null; residualValue?: number | null; usefulLifeYears?: number; lifeUsed: number;
  lifeLeft: number; depreciationMethod?: string; ratePercent: number | null; opening?: number; charge?: number;
  accumulated?: number; bookValue?: number; fullyDepreciated?: boolean; nearingEnd?: boolean; source: string;
  gaps: string[]; itBlockCode: string | null; scheduleIIEntry: string | null; blocked?: boolean;
}
export interface ExportData {
  generatedAt: string; fy: number; status: Record<Book, 'OPEN' | 'CLOSED'>;
  summary: Pick<FinanceSummary, 'notIncluded'> & { companies: BookTotals; incomeTax: ItTotals };
  companies: FinanceAssetRow[]; incomeTax: FinanceAssetRow[]; gaps: FinanceAssetRow[]; blocks: ItBlockYear[];
  settings: {
    itBlocks: { code: string; label: string; ratePercent: number }[];
    classes: { categoryCode: string; assetType: string | null; scheduleIIEntry: string; usefulLifeYears: number | null;
      residualPercent: number; calculationType: string }[];
    confirmations: { item: string; confirmedAt: string | null }[];
  };
}

export const GAP_LABELS: Record<string, string> = {
  NO_COST: 'Purchase cost missing',
  NO_DATE: 'Purchase date missing',
  NO_SALE_PROCEEDS: 'Sale price missing',
  NO_IT_BLOCK: 'Income Tax block not chosen',
  NO_INVOICE: 'Invoice missing',
  DEFAULT_LIFE: 'Standard useful life used',
  DEFAULT_RESIDUAL: 'Standard salvage value used',
  RESIDUAL_OVER_5: 'Salvage value above 5% of cost',
  NOT_IN_CLOSED_YEAR: 'Not in the closed year',
};
/** fix = the asset is left out of a book until solved; check = look at it; standard = nothing is wrong. */
export type GapLevel = 'fix' | 'check' | 'standard';
export const GAP_LEVELS: { level: GapLevel; title: string }[] = [
  { level: 'fix', title: 'Must fix: left out of the figures' },
  { level: 'check', title: 'Please check: counted, but something is missing or unusual' },
  { level: 'standard', title: 'For information: a standard value is used' },
];
/** What each issue means, how to solve it, and the box on the asset's edit page that solves it. */
export const GAP_HELP: Record<string, { level: GapLevel; problem: string; solution: string; field?: string }> = {
  NO_COST: { level: 'fix', field: 'purchaseCost',
    problem: 'There is no purchase cost, so no depreciation can be worked out.',
    solution: 'Enter the purchase cost including GST, as on the invoice.' },
  NO_DATE: { level: 'fix', field: 'purchaseDate',
    problem: 'There is no purchase date, so the start of depreciation is not known.',
    solution: 'Enter the purchase date from the invoice. If it was put to use later, enter the capitalisation date too.' },
  NO_SALE_PROCEEDS: { level: 'fix', field: 'disposalProceeds',
    problem: 'It was disposed of this year with no sale price recorded. The Income Tax year cannot be closed without it.',
    solution: 'Enter the sale price received. Enter 0 if it was scrapped, lost or given away.' },
  NO_IT_BLOCK: { level: 'fix',
    problem: 'Its category has no Income Tax block, so there is no tax rate to use.',
    solution: 'Choose the block for the category in Depreciation settings. That solves it for every asset in the category.' },
  NO_INVOICE: { level: 'check', field: 'asset-invoice',
    problem: 'It has no invoice number and no invoice file. The cost is counted but cannot be proved in an audit.',
    solution: 'Attach the invoice file, or enter the invoice number.' },
  RESIDUAL_OVER_5: { level: 'check', field: 'residualValue',
    problem: 'Schedule II normally allows a salvage value of up to 5% of cost. A higher value makes the yearly depreciation too low.',
    solution: 'Lower the residual value to 5% of cost or less. Keep it only if there is a technical reason, and write the reason in Remarks.' },
  NOT_IN_CLOSED_YEAR: { level: 'check',
    problem: 'It was added, or its details completed, after this year was closed, so the saved figures do not include it.',
    solution: 'It counts from the next open year. To include it in this year, a Super Admin must reopen the year.' },
  DEFAULT_LIFE: { level: 'standard', field: 'usefulLifeYears',
    problem: 'No useful life is entered, so the standard life of its category is used.',
    solution: 'Nothing to do if the standard life suits it. Enter a useful life only if this asset is different.' },
  DEFAULT_RESIDUAL: { level: 'standard', field: 'residualValue',
    problem: 'No salvage value is entered, so the standard percentage of its category is used (normally 5% of cost).',
    solution: 'Nothing to do if the standard is right. Enter a residual value only if this asset is different.' },
};
const levelOrder = (gap: string) => GAP_LEVELS.findIndex((l) => l.level === (GAP_HELP[gap]?.level ?? 'check'));
/** Most serious first; equal ones keep their order. */
export const sortGaps = (gaps: string[]) => [...gaps].sort((a, b) => levelOrder(a) - levelOrder(b));
/** Gaps that keep an asset out of a book's totals (as the API's BLOCKING_GAPS). */
export const BLOCKING: Record<Book, string[]> = {
  COMPANIES: ['NO_COST', 'NO_DATE'],
  INCOME_TAX: ['NO_COST', 'NO_DATE', 'NO_SALE_PROCEEDS', 'NO_IT_BLOCK'],
};

export const CONFIRMATION_TEXT: Record<string, string> = {
  ENTITY_STATUS: 'Which books apply to IAC. For a charitable trust, tax depreciation is not allowed on assets already claimed as application of income (sec 11(6)).',
  IT_RATES: 'Income Tax block rates, and which categories go into each block.',
  SCHEDULE_II_LIVES: 'Schedule II useful life, residual % and method for each category.',
  HALF_RATE_COUNTING: '180 days counted from the put-to-use date to 31 March; sale proceeds reduce the full-rate part first.',
  WDV_BELOW_RESIDUAL: 'Under WDV, depreciation continues below the residual value (as in the asset register).',
  IT_OPENING_WDV: 'Opening WDV of every block at 1 April 2025 (closing WDV in the FY 2024-25 computation of income).',
};

/** The financial year of a day, in India time. */
export function currentFy(today: Date): number {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: 'numeric' })
    .formatToParts(today);
  const year = Number(parts.find((p) => p.type === 'year')!.value);
  const month = Number(parts.find((p) => p.type === 'month')!.value);
  return month >= 4 ? year : year - 1;
}
export const fyLabel = (fy: number) => `FY ${fy}-${String((fy + 1) % 100).padStart(2, '0')}`;
export function fyOptions(today: Date, first = FIRST_FY): number[] {
  const out: number[] = [];
  for (let fy = Math.max(first, currentFy(today)); fy >= first; fy--) out.push(fy);
  return out;
}

/** Why a year cannot be closed yet (the API refuses it for the same reasons), or null when it can. */
export function closeYearWait(fy: number, first: number, previousClosed: boolean, today = new Date()): string | null {
  if (today < new Date(fy + 1, 3, 1)) return `Can be closed from 1 April ${fy + 1}`;
  if (fy > first && !previousClosed) return `Close ${fyLabel(fy - 1)} first`;
  return null;
}

export function financeQuery(f: {
  fy: number; teamId?: string; category?: string; locationId?: string; search?: string; gap?: string; book?: string;
  page?: number;
}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  return `?${q.toString()}`;
}

export function notIncludedLine(n: { count: number; cost: number | null }): string {
  if (!n.count) return '';
  const cost = n.cost == null ? 'Cost withheld' : formatInr(n.cost);
  return `${cost} (${n.count} ${n.count === 1 ? 'asset' : 'assets'}) not included because of data gaps`;
}

export function validateRate(v: string): string | null {
  if (!/^\d+(\.\d{1,2})?$/.test(v.trim())) return 'Enter a rate such as 15 or 63.16';
  return Number(v) > 100 ? 'A rate cannot be above 100%' : null;
}
export function validateLife(v: string): string | null {
  if (!v.trim()) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 'A useful life must be more than 0 years';
  return n > 100 ? 'A useful life cannot be more than 100 years' : null;
}
/** Same formula as the API: 1 − (salvage ÷ cost)^(1 ÷ life), as a percentage to 2 places. */
export function wdvRateFromLife(lifeYears: number, residualPercent: number): number {
  if (!(lifeYears > 0)) return 0;
  return Math.round((1 - Math.pow(Math.min(Math.max(residualPercent, 0), 100) / 100, 1 / lifeYears)) * 10000) / 100;
}

type Cell = string | number | null;
export interface Sheet { name: string; headers: string[]; rows: Cell[][] }
const num = (v: number | null | undefined): Cell => (typeof v === 'number' ? v : null);
const gapText = (gaps: string[]) => sortGaps(gaps).map((g) => GAP_LABELS[g] ?? g).join('; ');
const solutionText = (gaps: string[]) => sortGaps(gaps).filter((g) => GAP_HELP[g]?.level !== 'standard')
  .map((g) => GAP_HELP[g]?.solution).filter(Boolean).join(' ');

const ASSET_HEADERS = ['Asset code', 'Description', 'Category', 'Team', 'Location', 'Put to use', 'Cost', 'Salvage',
  'Life (yrs)', 'Life used', 'Life left'];
const assetCells = (r: FinanceAssetRow): Cell[] => [r.assetCode, r.description, r.category, r.teamName,
  r.locationName ?? '', r.putToUse ?? '', num(r.purchaseCost), num(r.residualValue), num(r.usefulLifeYears),
  num(r.lifeUsed), num(r.lifeLeft)];

/** The auditors' workbook, sheet by sheet (the browser writes it with exceljs). */
export function exportSheets(data: ExportData): Sheet[] {
  const s = data.summary;
  return [
    {
      name: 'Summary',
      headers: ['Item', 'Schedule II (Companies Act)', 'Income Tax Act'],
      rows: [
        ['Financial year', fyLabel(data.fy), fyLabel(data.fy)],
        ['Status', data.status.COMPANIES === 'CLOSED' ? 'Closed' : 'Provisional',
          data.status.INCOME_TAX === 'CLOSED' ? 'Closed' : 'Provisional'],
        ['Opening value', s.companies.opening, s.incomeTax.opening],
        ['Depreciation for the year', s.companies.charge, s.incomeTax.charge],
        ['Closing value (net book value / WDV)', s.companies.bookValue, s.incomeTax.bookValue],
        ['Cost', s.companies.cost, null],
        ['Accumulated depreciation', s.companies.accumulated, null],
        ['Additions in the year', null, s.incomeTax.additions],
        ['Sale proceeds in the year', null, s.incomeTax.saleProceeds],
        ['Short-term capital gain (sec 50)', null, s.incomeTax.possibleGain],
        ['Assets included', s.companies.assets, null],
        ['Assets left out (missing data)', s.notIncluded.COMPANIES.count, s.notIncluded.INCOME_TAX.count],
        ['Cost left out (missing data)', s.notIncluded.COMPANIES.cost, s.notIncluded.INCOME_TAX.cost],
        ['Generated', data.generatedAt, data.generatedAt],
      ],
    },
    {
      name: 'Schedule II',
      headers: [...ASSET_HEADERS, 'Schedule II entry', 'Method', 'Rate %', 'Opening', 'Depreciation', 'Accumulated',
        'Net book value', 'Missing data'],
      rows: data.companies.map((r) => [...assetCells(r), r.scheduleIIEntry ?? '', r.depreciationMethod ?? '',
        num(r.ratePercent), num(r.opening), num(r.charge), num(r.accumulated), num(r.bookValue), gapText(r.gaps)]),
    },
    {
      name: 'Income Tax blocks',
      headers: ['Block', 'Rate %', 'Opening WDV', 'Additions (180+ days)', 'Additions (under 180 days)', 'Sale proceeds',
        'Depreciation', 'Closing WDV', 'Short-term capital gain (sec 50)', 'Notes'],
      rows: data.blocks.map((b) => [b.label ?? b.blockCode, b.ratePercent, b.opening, b.additionsFull, b.additionsHalf,
        b.saleProceeds, b.depreciation, b.closing, b.possibleGain,
        [b.openingMissing ? 'Opening WDV not entered' : '', b.ceased ? 'Block ceased: gain or loss under sec 50' : '',
          (b.proceedsMissing ?? 0) > 0 ? `Sale price missing for ${b.proceedsMissing}` : ''].filter(Boolean).join('; ')]),
    },
    {
      name: 'Missing data',
      headers: ['Asset code', 'Description', 'Category', 'Team', 'Cost', 'Issue', 'What to do'],
      rows: data.gaps.map((r) => [r.assetCode, r.description, r.category, r.teamName, num(r.purchaseCost),
        gapText(r.gaps), solutionText(r.gaps)]),
    },
    {
      name: 'Settings used',
      headers: ['Setting', 'Applies to', 'Value'],
      rows: [
        ...data.settings.itBlocks.map((b): Cell[] => ['Income Tax block rate %', b.label, b.ratePercent]),
        ...data.settings.classes.map((c): Cell[] => ['Schedule II class',
          c.assetType ? `${c.categoryCode} / ${c.assetType}` : c.categoryCode,
          `${c.scheduleIIEntry}: ${c.calculationType}${c.usefulLifeYears ? `, ${c.usefulLifeYears} yrs` : ''}, residual ${c.residualPercent}%`]),
      ],
    },
  ];
}

export async function downloadFinanceWorkbook(data: ExportData): Promise<void> {
  const Excel = await import('exceljs');
  const workbook = new Excel.Workbook();
  for (const sheet of exportSheets(data)) {
    const ws = workbook.addWorksheet(sheet.name);
    ws.addRow(sheet.headers);
    for (const row of sheet.rows) ws.addRow(row);
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    ws.columns.forEach((c) => { c.width = 16; });
  }
  const buffer = await workbook.xlsx.writeBuffer();
  const { downloadFile } = await import('./transfer-files');
  downloadFile(`finance-books-${fyLabel(data.fy).replace(/\s/g, '')}.xlsx`,
    new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
}

/** Columns for the "depreciation by year" chart: projected years marked, the chosen year highlighted.
 * Empty when the figures are withheld from the viewer. */
export function depreciationYearColumns(
  years: FinanceSummary['chargeByYear'],
  selectedFy: number,
): { label: string; value: number; detail: string; selected: boolean }[] {
  if (years.some((y) => y.charge == null)) return [];
  return years.map((y) => ({
    label: `${fyLabel(y.fy).replace(/^FY /, '')}${y.projected ? ' (est.)' : ''}`,
    value: y.charge ?? 0,
    detail: `${y.projected ? 'Projected' : 'Charged'}: ${formatInr(y.charge ?? 0)}`,
    selected: y.fy === selectedFy,
  }));
}

/** Slices for a part-of-whole chart: known, positive values only, largest first. */
export function sliceItems(entries: { label: string; value: number | null }[]): { label: string; value: number }[] {
  return entries
    .filter((e): e is { label: string; value: number } => typeof e.value === 'number' && e.value > 0)
    .sort((a, b) => b.value - a.value);
}

/** The Overview dashboard's year picker ('' = all years) as a books year: this year by default,
 * and never before the first year the books are kept. */
export function dashboardFy(picked: string, now: Date): number {
  return picked ? Math.max(FIRST_FY, Number(picked)) : currentFy(now);
}

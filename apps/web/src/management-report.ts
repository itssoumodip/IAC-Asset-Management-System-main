/** The management report's data (GET /management-report) and the sentences written from it. */

type Money = number | null;

export interface ManagementReportData {
  asOf: string;
  fy: number;
  register: {
    assets: number; cost: Money; bookValue: Money; charge: Money;
    chargeByYear: { fy: number; charge: Money; projected: boolean }[];
    notIncluded: { count: number; cost: Money }; ratesConfirmed: boolean;
  };
  payments: {
    months: { month: string; cost: number; payments: number }[]; total: number;
    undated: { count: number; yearly: number }; unconverted: number; noCost: number;
    rates: { asOf: string | null; stale: boolean };
  } | null;
  upcoming: { count: number; items: { id: string; name: string; date: string; autoRenew: boolean; cost: Money }[] };
  replacement: {
    steps: { years: number; count: number; cost: Money }[];
    categories: { label: string; count: number; cost: Money }[];
  };
  savings: {
    idle: { days: number; count: number; cost: Money };
    leavers: { count: number; cost: Money };
    seats: { plans: number; seats: number; yearly: Money;
      items: { id: string; name: string; free: number; seats: number; yearly: Money }[] };
  };
  cover: { warranty: number; amc: number; insurance: number };
}

export interface ReportAsset {
  id: string; assetCode: string; description?: string; manufacturer?: string | null; model?: string | null;
  serialNumber?: string | null; category?: string; assetType?: string; pieces: number; status?: string;
  purchaseDate?: string | null; purchaseCost?: number | null; supplier?: string | null; invoiceNumber?: string | null;
  team?: string | null; location?: string | null; holder: { id: string; name: string } | null; note: string;
}
export interface ReportAssetList { noteLabel: string; items: ReportAsset[] }

const LIST_TITLES: Record<string, string> = {
  life0: 'Assets past the end of useful life', life1: 'Assets reaching the end of life within a year',
  life2: 'Assets reaching the end of life in 1 to 2 years', life3: 'Assets reaching the end of life in 2 to 3 years',
  idle: 'Assets unused in store', leavers: 'Assets held by people who have left',
  warranty: 'Warranty ending in the next 90 days', amc: 'AMC ending in the next 90 days',
  insurance: 'Insurance ending in the next 90 days',
};
export const reportListTitle = (list: string, category?: string | null) =>
  list === 'category' ? `${category ?? ''}: replacement in the next 3 years` : (LIST_TITLES[list] ?? 'Assets');
export const reportListLink = (list: string, category?: string) =>
  `/management-report/assets?${new URLSearchParams({ list, ...(category == null ? {} : { category }) })}`;

/** The parts of the report a person can leave out; the choice is kept in their browser. */
export const REPORT_PARTS = [
  { key: 'totals', label: 'Totals' },
  { key: 'points', label: 'Points to discuss' },
  { key: 'payments', label: 'Subscription payments' },
  { key: 'depreciation', label: 'Depreciation by year' },
  { key: 'life', label: 'End of useful life' },
  { key: 'categories', label: 'Replacement by category' },
  { key: 'upcoming', label: 'Subscriptions due' },
  { key: 'seats', label: 'Seats with no user' },
  { key: 'cover', label: 'Cover ending' },
  { key: 'list-life0', label: 'List: past useful life' },
  { key: 'list-life1', label: 'List: life ending within a year' },
  { key: 'list-idle', label: 'List: unused in store' },
  { key: 'list-leavers', label: 'List: held by leavers' },
] as const;
export type ReportPart = (typeof REPORT_PARTS)[number]['key'];

const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString('en-IN')} ${count === 1 ? one : many}`;

export const stepLabel = (years: number) =>
  years === 0 ? 'Life already ended' : years === 1 ? 'Within 1 year' : `In ${years - 1} to ${years} years`;

/** The points worth raising, most costly first. Only what the figures show; nothing when all is well. */
export function keyPoints(d: ManagementReportData, inr: (value: number) => string): { text: string; to: string }[] {
  const amount = (v: Money, before: string) => (v ? `${before}${inr(v)}` : '');
  const points: { text: string; to: string; weight: number }[] = [];
  const ended = d.replacement.steps.find((s) => s.years === 0);
  const next = d.replacement.steps.find((s) => s.years === 1);
  if (ended?.count)
    points.push({ weight: ended.cost ?? 0, to: reportListLink('life0'),
      text: `${n(ended.count, 'asset')} in use ${ended.count === 1 ? 'is' : 'are'} past the end of useful life${amount(ended.cost, ', bought for ')}.` });
  if (next?.count)
    points.push({ weight: next.cost ?? 0, to: reportListLink('life1'),
      text: `${n(next.count, 'more asset')} will reach the end of useful life within a year${amount(next.cost, ', bought for ')}.` });
  const { idle, leavers, seats } = d.savings;
  if (idle.count)
    points.push({ weight: idle.cost ?? 0, to: reportListLink('idle'),
      text: `${n(idle.count, 'asset')} ${idle.count === 1 ? 'has' : 'have'} been unused in store for over ${idle.days} days${amount(idle.cost, ', bought for ')}. Reuse before buying new.` });
  if (leavers.count)
    points.push({ weight: leavers.cost ?? 0, to: reportListLink('leavers'),
      text: `${n(leavers.count, 'asset')} ${leavers.count === 1 ? 'is' : 'are'} still held by people who have left${amount(leavers.cost, ', bought for ')}.` });
  if (seats.seats)
    points.push({ weight: seats.yearly ?? 0, to: '/subscriptions',
      text: `${n(seats.seats, 'subscription seat')} ${seats.seats === 1 ? 'has' : 'have'} no user recorded${seats.yearly ? `, costing about ${inr(seats.yearly)} a year` : ''}.` });
  if (d.register.notIncluded.count)
    points.push({ weight: d.register.notIncluded.cost ?? 0, to: '/depreciation?tab=gaps',
      text: `${n(d.register.notIncluded.count, 'asset')} ${d.register.notIncluded.count === 1 ? 'is' : 'are'} left out of the book value because the cost or date is missing.` });
  return points.sort((a, b) => b.weight - a.weight).map(({ text, to }) => ({ text, to }));
}

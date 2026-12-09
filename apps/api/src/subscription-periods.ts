/**
 * Billing periods of a subscription, worked out from its billing cycle and start date, and which
 * of them have an invoice. Dates are plain 'YYYY-MM-DD' strings (DATE columns come back as text).
 */

export const PERIOD_MONTHS: Record<string, number> = { MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, YEARLY: 12 };
/** How many periods the page lists at most (the most recent ones). */
export const MAX_PERIODS = 36;

export type PeriodStatus = 'APPROVED' | 'WAITING' | 'SENT_BACK' | 'DUE' | 'MISSING';
export interface BillingPeriod {
  start: string;
  end: string;
  status: PeriodStatus;
  /** The invoices that cover it (not sent back), newest first. */
  invoiceIds: string[];
  /** Present when this period is billed as separate invoices for assigned seats. */
  seatCoverage?: { invoiced: number; total: number };
}
export interface PeriodInvoice {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  periodStart: string | null;
  periodEnd: string | null;
  seatAssignmentId?: string | null;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(`${s.slice(0, 10)}T00:00:00Z`);

/** start + n months, kept on the start's day of month (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(start: string, n: number): string {
  const d = utc(start);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return iso(new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last))));
}
export function addDays(day: string, n: number): string {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/** The k-th period from the start (k = 0 is the first). */
export function periodAt(cycle: string, startDate: string, k: number): { start: string; end: string } | null {
  const months = PERIOD_MONTHS[cycle];
  if (!months) return null;
  return { start: addMonths(startDate, k * months), end: addDays(addMonths(startDate, (k + 1) * months), -1) };
}

/** True when an invoice's billing period takes in the middle of this period. */
function covers(inv: PeriodInvoice, p: { start: string; end: string }): boolean {
  const from = inv.periodStart ?? inv.periodEnd;
  const to = inv.periodEnd ?? inv.periodStart;
  if (!from || !to) return false;
  const days = Math.round((utc(p.end).getTime() - utc(p.start).getTime()) / 86_400_000);
  const mid = addDays(p.start, Math.floor(days / 2));
  return from.slice(0, 10) <= mid && to.slice(0, 10) >= mid;
}

/**
 * The periods that have begun by `until` (most recent MAX_PERIODS, oldest first), each marked
 * Approved / Waiting / Sent back (only sent-back invoices) / Due (current, none yet) / Missing
 * (ended, none). `invoices` should be newest first. One-time and free plans have none.
 */
export function billingPeriods(
  cycle: string,
  startDate: string | null,
  until: string,
  invoices: PeriodInvoice[],
  requiredSeatAssignmentIds: string[] = [],
): BillingPeriod[] {
  if (!startDate || !PERIOD_MONTHS[cycle] || startDate.slice(0, 10) > until) return [];
  const months = PERIOD_MONTHS[cycle]!;
  const s = utc(startDate);
  const u = utc(until);
  // Index of the period that contains `until` (estimate by months, then correct for the day).
  let k = Math.floor(((u.getUTCFullYear() - s.getUTCFullYear()) * 12 + u.getUTCMonth() - s.getUTCMonth()) / months);
  while (k > 0 && periodAt(cycle, startDate, k)!.start > until) k -= 1;
  while (periodAt(cycle, startDate, k + 1)!.start <= until) k += 1;
  const out: BillingPeriod[] = [];
  for (let i = Math.max(0, k - MAX_PERIODS + 1); i <= k; i += 1) {
    const p = periodAt(cycle, startDate, i)!;
    const matched = invoices.filter((inv) => covers(inv, p));
    const wholeSubscription = matched.filter((inv) => !inv.seatAssignmentId);
    const seatInvoices = matched.filter((inv) => inv.seatAssignmentId);
    let status: PeriodStatus;
    let seatCoverage: BillingPeriod['seatCoverage'];
    if (wholeSubscription.length || !seatInvoices.length || !requiredSeatAssignmentIds.length) {
      const live = matched.filter((inv) => inv.status !== 'REJECTED');
      status = live.some((inv) => inv.status === 'APPROVED')
        ? 'APPROVED'
        : live.length
          ? 'WAITING'
          : matched.length
            ? 'SENT_BACK'
            : p.end < until
              ? 'MISSING'
              : 'DUE';
    } else {
      const seatStates = requiredSeatAssignmentIds.map((seatId) => {
        const forSeat = seatInvoices.filter((inv) => inv.seatAssignmentId === seatId);
        if (forSeat.some((inv) => inv.status === 'APPROVED')) return 'APPROVED';
        if (forSeat.some((inv) => inv.status === 'PENDING')) return 'PENDING';
        if (forSeat.some((inv) => inv.status === 'REJECTED')) return 'REJECTED';
        return 'MISSING';
      });
      const invoiced = seatStates.filter((state) => state === 'APPROVED' || state === 'PENDING').length;
      seatCoverage = { invoiced, total: requiredSeatAssignmentIds.length };
      status = seatStates.every((state) => state === 'APPROVED')
        ? 'APPROVED'
        : seatStates.some((state) => state === 'PENDING')
          ? 'WAITING'
          : seatStates.some((state) => state === 'REJECTED')
            ? 'SENT_BACK'
            : p.end < until
              ? 'MISSING'
              : 'DUE';
    }
    const live = matched.filter((inv) => inv.status !== 'REJECTED');
    out.push({ ...p, status, invoiceIds: live.map((inv) => inv.id), ...(seatCoverage ? { seatCoverage } : {}) });
  }
  return out;
}

/**
 * The period to suggest for the next invoice: the most recent one with no invoice (Due, Missing
 * or Sent back), otherwise the one after the last listed period.
 */
export function nextPeriod(cycle: string, startDate: string | null, periods: BillingPeriod[]): { start: string; end: string } | null {
  if (!startDate || !PERIOD_MONTHS[cycle]) return null;
  const open = [...periods].reverse().find((p) => p.status === 'DUE' || p.status === 'MISSING' || p.status === 'SENT_BACK');
  if (open) return { start: open.start, end: open.end };
  if (!periods.length) return periodAt(cycle, startDate, 0);
  const last = periods[periods.length - 1]!;
  let k = 0;
  while (periodAt(cycle, startDate, k)!.start <= last.start) k += 1;
  return periodAt(cycle, startDate, k);
}

/** Start of the Indian financial year (1 April) that `day` falls in. */
export function financialYearStart(day: string): string {
  const y = Number(day.slice(0, 4));
  return Number(day.slice(5, 7)) >= 4 ? `${y}-04-01` : `${y - 1}-04-01`;
}

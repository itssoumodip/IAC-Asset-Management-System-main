import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import { formatInr } from '../admin-insights';
import { readDataUrl } from './FinanceReview';
import { INVOICE_ACCEPT, invoiceFileProblem } from './invoice-access';
import { Badge, ErrorNotice, Field, Panel, Select, buttonClass, cx, displayDate, fileInputClass, inputClass, useReasonDialog } from './ui';
import { DatePicker } from './DatePicker';

export interface SubscriptionInvoice {
  id: string;
  subscriptionId: string;
  subscriptionName?: string;
  subscriptionCode?: string;
  invoiceId: string;
  seatAssignmentId?: string | null;
  seatUserId?: string | null;
  seatUserName?: string | null;
  invoiceNumber?: string | null;
  fileName: string;
  mime: string;
  size: number;
  amount: number | null;
  currency: string;
  periodStart: string | null;
  periodEnd: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  decisionNote: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  uploadedBy: string | null;
  uploadedAt: string;
  version: number;
}

const STATUS = {
  PENDING: { value: 'PENDING', label: 'Waiting for Finance' },
  APPROVED: { value: 'ACCEPTED', label: 'Approved' },
  REJECTED: { value: 'REJECTED', label: 'Sent back' },
} as const;

const amountText = (i: SubscriptionInvoice) =>
  i.amount == null ? 'Amount not entered' : i.currency === 'INR' ? formatInr(i.amount) : `${i.currency} ${i.amount.toLocaleString('en-IN')}`;
const periodText = (i: SubscriptionInvoice) =>
  i.periodStart || i.periodEnd
    ? `${i.periodStart ? displayDate(i.periodStart) : '…'} – ${i.periodEnd ? displayDate(i.periodEnd) : '…'}`
    : null;

export type PeriodStatus = 'APPROVED' | 'WAITING' | 'SENT_BACK' | 'DUE' | 'MISSING';
export interface BillingPeriod {
  start: string;
  end: string;
  status: PeriodStatus;
  invoiceIds: string[];
  seatCoverage?: { invoiced: number; total: number };
}
interface Money {
  currency: string;
  approved: number;
  waiting: number;
}
export interface SubscriptionInvoiceList {
  items: SubscriptionInvoice[];
  seats: { assignmentId: string; userId: string; name: string }[];
  /** Null when the cost field is hidden from this person. */
  totals: { yearStart: string; thisYear: Money[]; allTime: Money[] } | null;
  periods: BillingPeriod[];
  billingCycle: string | null;
  tracksPeriods: boolean;
  hasStartDate: boolean;
  /** What to prefill in Add invoice (IT team only). */
  suggestion: { periodStart: string | null; periodEnd: string | null; amount: number | null; currency: string } | null;
  canUpload: boolean;
  /** Super Admin may delete an invoice attached by mistake. */
  canDelete?: boolean;
  canDecide: boolean;
}

const money = (amount: number, currency: string) =>
  currency === 'INR' ? formatInr(amount) : `${currency} ${amount.toLocaleString('en-IN')}`;
const monthYear = (day: string) =>
  new Date(`${day.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
/** "Aug 2026" for a monthly period, "Aug 2026 – Oct 2026" otherwise. */
export function periodLabel(p: { start: string; end: string }, cycle: string | null) {
  return cycle === 'MONTHLY' ? monthYear(p.start) : `${monthYear(p.start)} – ${monthYear(p.end)}`;
}
const CYCLE_TEXT: Record<string, string> = { MONTHLY: 'monthly', QUARTERLY: 'quarterly', HALF_YEARLY: 'half-yearly', YEARLY: 'yearly' };
const PERIOD_STYLE: Record<PeriodStatus, { label: string; chip: string }> = {
  APPROVED: { label: 'Approved', chip: 'border-sky-500/40 bg-sky-50 text-sky-800' },
  WAITING: { label: 'Waiting for Finance', chip: 'border-yellow-200 bg-yellow-50 text-yellow-800' },
  SENT_BACK: { label: 'Sent back, needs a new invoice', chip: 'border-red-400/50 bg-red-50 text-red-700' },
  DUE: { label: 'Current period, no invoice yet', chip: 'border-navy-200 bg-white text-navy-700' },
  MISSING: { label: 'Missing', chip: 'border-red-400 bg-red-50 text-red-700 font-semibold' },
};
const SHOWN_PERIODS = 12;

/**
 * What Add invoice starts with: a chosen period (a missing chip), otherwise the suggested next
 * period, and the plan amount and currency when known.
 */
export function invoiceFormPrefill(
  suggestion: SubscriptionInvoiceList['suggestion'],
  period?: { start: string; end: string },
): { from: string; to: string; amount: string; currency: string } {
  return {
    from: period?.start ?? suggestion?.periodStart ?? '',
    to: period?.end ?? suggestion?.periodEnd ?? '',
    amount: suggestion?.amount != null ? String(suggestion.amount) : '',
    currency: suggestion?.currency ?? 'INR',
  };
}

/** A helpful editable starting point when one bill represents one of several assigned seats. */
export function invoiceAmountForCoverage(planAmount: number | null, seatCount: number, perSeat: boolean): string {
  if (planAmount == null) return '';
  return perSeat && seatCount > 0 ? (planAmount / seatCount).toFixed(2) : String(planAmount);
}

function MoneyBox({ title, rows }: { title: string; rows: Money[] }) {
  return (
    <div className="min-w-0 flex-1 rounded-lg border border-gray-200 p-3">
      <p className="m-0 text-xs font-medium text-gray-500">{title}</p>
      {rows.length ? (
        rows.map((m) => (
          <p key={m.currency} className="m-0 mt-1">
            <strong className="text-lg font-semibold tabular-nums text-navy-900">{money(m.approved, m.currency)}</strong>
            <span className="ml-1 text-xs text-gray-500">approved</span>
            {m.waiting ? <span className="block text-xs text-yellow-800">+ {money(m.waiting, m.currency)} waiting for Finance</span> : null}
          </p>
        ))
      ) : (
        <p className="m-0 mt-1 text-sm text-gray-500">No approved invoices yet</p>
      )}
    </div>
  );
}

/**
 * Invoices on a subscription's page, for the IT team, Finance and auditors only: totals, the
 * billing periods with any missing invoice, the full history (newest first) with View and
 * Download, and Add invoice for the IT team (prefilled with the next period and the plan amount).
 */
export function SubscriptionInvoicesPanel({ subscriptionId, subscriptionName }: { subscriptionId: string; subscriptionName?: string }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['subscription-invoices', subscriptionId],
    queryFn: ({ signal }) => api<SubscriptionInvoiceList>(`/subscriptions/${subscriptionId}/invoices`, { signal }),
  });
  const action = useAction();
  const [askReason, reasonDialog] = useReasonDialog();
  const [open, setOpen] = useState(false);
  const [allPeriods, setAllPeriods] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [number, setNumber] = useState('');
  const [seatAssignmentId, setSeatAssignmentId] = useState('');
  const data = query.data;
  const items = data?.items ?? [];
  const periods = data?.periods ?? [];
  const missing = periods.filter((p) => p.status === 'MISSING').length;
  const shown = allPeriods ? periods : periods.slice(-SHOWN_PERIODS);

  function openForm(period?: { start: string; end: string }) {
    const p = invoiceFormPrefill(data?.suggestion ?? null, period);
    setFrom(p.from);
    setTo(p.to);
    setAmount(p.amount);
    setCurrency(p.currency);
    setNumber('');
    setSeatAssignmentId('');
    setFile(null);
    setFileError('');
    setOpen(true);
  }

  async function upload() {
    if (!file) return;
    try {
      await action.mutateAsync({
        path: `/subscriptions/${subscriptionId}/invoices`,
        method: 'POST',
        body: {
          dataUrl: await readDataUrl(file),
          fileName: file.name,
          amount: amount.trim() ? Number(amount) : null,
          currency,
          periodStart: from || null,
          periodEnd: to || null,
          invoiceNumber: number.trim() || null,
          seatAssignmentId: seatAssignmentId || null,
        },
      });
      setOpen(false);
      void client.invalidateQueries({ queryKey: ['subscription-invoices'] });
    } catch {
      /* shown below */
    }
  }

  /** Super Admin override for an invoice attached by mistake; the reason is kept in the audit trail. */
  async function remove(i: SubscriptionInvoice) {
    const reason = await askReason({
      title: `Delete the invoice ${i.fileName}?`,
      message:
        i.status === 'APPROVED'
          ? 'It is removed from this subscription and from Finance review. A renewal date it already moved forward stays as it is.'
          : 'It is removed from this subscription and from Finance review.',
      label: 'Why is it being deleted?',
      confirmLabel: 'Delete invoice',
      danger: true,
    });
    if (!reason) return;
    try {
      await action.mutateAsync({ path: `/subscription-invoices/${i.id}`, method: 'DELETE', body: { reason } });
      void client.invalidateQueries({ queryKey: ['subscription-invoices'] });
    } catch {
      /* shown below */
    }
  }

  return (
    <Panel
      className="mb-0"
      title={`Invoices${items.length ? ` · ${items.length}` : ''}`}
      action={
        data?.canUpload && !open ? (
          <button type="button" className={buttonClass('primary', 'sm')} onClick={() => openForm()}>
            Add invoice
          </button>
        ) : null
      }
    >
      {reasonDialog}
      <ErrorNotice error={query.error ?? action.error} />
      <p className="mb-4 text-xs text-gray-500">Only the IT team, Finance and auditors can see invoices. The people who use this subscription cannot.</p>

      {/* Two "nothing yet" boxes say no more than the history below does. */}
      {data?.totals && (data.totals.thisYear.length || data.totals.allTime.length) ? (
        <div className="mb-5 flex flex-col gap-3 sm:flex-row">
          <MoneyBox title={`This financial year (from ${displayDate(data.totals.yearStart)})`} rows={data.totals.thisYear} />
          <MoneyBox title="All time" rows={data.totals.allTime} />
        </div>
      ) : null}

      {open ? (
        <div className="mb-5 rounded-lg border border-navy-100 bg-navy-50/40 p-4" role="group" aria-label="Add invoice">
          <h3 className="mb-3 text-sm font-semibold text-navy-900">Add invoice{subscriptionName ? ` for ${subscriptionName}` : ''}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Invoice file (PDF, JPEG or PNG, up to 10 MB)" htmlFor="sub-invoice-file">
              <input
                id="sub-invoice-file"
                type="file"
                accept={INVOICE_ACCEPT}
                className={fileInputClass}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  const problem = f ? invoiceFileProblem(f) : null;
                  setFileError(problem ?? '');
                  setFile(f && !problem ? f : null);
                }}
              />
            </Field>
            <div className="grid grid-cols-[1fr_6rem] gap-2">
              <Field label="Amount (optional)" htmlFor="sub-invoice-amount">
                <input
                  id="sub-invoice-amount"
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  className={inputClass}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </Field>
              <Field label="Currency" htmlFor="sub-invoice-currency">
                <input
                  id="sub-invoice-currency"
                  className={inputClass}
                  maxLength={3}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                />
              </Field>
            </div>
            <Field label="Invoice number (optional)" htmlFor="sub-invoice-number">
              <input id="sub-invoice-number" className={inputClass} maxLength={100} value={number} onChange={(e) => setNumber(e.target.value)} />
            </Field>
            <Select
              label="Invoice covers"
              htmlFor="sub-invoice-seat"
              value={seatAssignmentId}
              options={[
                { value: '', label: 'Whole subscription / multiple seats' },
                ...(data?.seats ?? []).map((seat) => ({ value: seat.assignmentId, label: seat.name })),
              ]}
              hint={seatAssignmentId ? 'Starts with an even share of the plan cost; change it to match this invoice.' : undefined}
              onChange={(value) => {
                setSeatAssignmentId(value);
                setAmount(invoiceAmountForCoverage(data?.suggestion?.amount ?? null, data?.seats.length ?? 0, !!value));
              }}
            />
            <Field label="Billing period from" htmlFor="sub-invoice-from">
              <DatePicker id="sub-invoice-from" value={from} onChange={setFrom} max={to || undefined} />
            </Field>
            <Field label="Billing period to" htmlFor="sub-invoice-to">
              <DatePicker id="sub-invoice-to" value={to} onChange={setTo} min={from || undefined} />
            </Field>
          </div>
          {fileError ? <p className="mt-2 text-xs text-red-700">{fileError}</p> : null}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-gray-500">The invoice goes to Finance for approval.</p>
            <span className="flex gap-2">
              <button type="button" className={buttonClass('secondary')} disabled={action.isPending} onClick={() => setOpen(false)}>
                Cancel
              </button>
              <button type="button" className={buttonClass()} disabled={!file || action.isPending} onClick={() => void upload()}>
                {action.isPending ? 'Uploading…' : 'Attach invoice'}
              </button>
            </span>
          </div>
        </div>
      ) : null}

      {data?.tracksPeriods ? (
        <div className="mb-5">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-navy-900">
              Billing periods{data.billingCycle && CYCLE_TEXT[data.billingCycle] ? ` (${CYCLE_TEXT[data.billingCycle]})` : ''}
            </h3>
            {periods.length ? (
              <span className={cx('text-xs', missing ? 'font-semibold text-red-700' : 'text-gray-500')}>
                {missing ? `${missing} missing` : 'No missing invoices'}
              </span>
            ) : null}
          </div>
          {!data.hasStartDate ? (
            <p className="text-sm text-gray-500">Add a start date in Edit details to track which billing periods have an invoice.</p>
          ) : periods.length ? (
            <>
              <ul className="flex flex-wrap gap-2" aria-label="Billing periods">
                {shown.map((p) => {
                  const style = PERIOD_STYLE[p.status];
                  const text = periodLabel(p, data.billingCycle);
                  const canAdd = data.canUpload && (p.status === 'MISSING' || p.status === 'DUE' || p.status === 'SENT_BACK');
                  const cls = cx('inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs', style.chip);
                  return (
                    <li key={p.start}>
                      {canAdd ? (
                        <button
                          type="button"
                          className={cx(cls, 'transition-colors hover:border-navy-300')}
                          title={`${style.label}: add the invoice for ${text}`}
                          aria-label={`${text}: ${style.label}. Add invoice`}
                          onClick={() => openForm(p)}
                        >
                          {text}
                          {p.status === 'MISSING' ? <span>· Missing</span> : null}
                        </button>
                      ) : (
                        <span className={cls} title={style.label} aria-label={`${text}: ${style.label}`}>
                          {text}
                          {p.status === 'MISSING' ? <span>· Missing</span> : null}
                        </span>
                      )}
                      {p.seatCoverage ? (
                        <span className="ml-1 text-[11px] text-gray-500">{p.seatCoverage.invoiced}/{p.seatCoverage.total} seats</span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {periods.length > SHOWN_PERIODS ? (
                <button type="button" className={cx(buttonClass('ghost', 'sm'), 'mt-2')} onClick={() => setAllPeriods(!allPeriods)}>
                  {allPeriods ? 'Show recent only' : `Show all ${periods.length} periods`}
                </button>
              ) : null}
              {/* Colour key for the period chips (squares in the chips' own colours). */}
              <ul className="m-0 mt-3 flex list-none flex-wrap items-center gap-x-4 gap-y-1.5 p-0 text-[11px] text-gray-500" aria-label="Colour key">
                {[
                  ['Approved', 'border-sky-500/40 bg-sky-50'],
                  ['Waiting', 'border-yellow-200 bg-yellow-50'],
                  ['Missing or sent back', 'border-red-400 bg-red-50'],
                  ['Current', 'border-navy-200 bg-white'],
                ].map(([label, swatch]) => (
                  <li key={label} className="inline-flex items-center gap-1.5">
                    <span className={cx('inline-block size-3 shrink-0 rounded-sm border', swatch)} aria-hidden="true" />
                    {label}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-gray-500">The first billing period has not started yet.</p>
          )}
        </div>
      ) : null}

      <h3 className="mb-1 text-sm font-semibold text-navy-900">History</h3>
      {query.isLoading ? (
        <p className="text-sm text-gray-500">Loading invoices…</p>
      ) : items.length ? (
        <ul className="divide-y divide-gray-100" aria-label="Invoice history">
          {items.map((i) => (
            <li key={i.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-sm font-semibold text-navy-900">{periodText(i) ?? 'No billing period'}</strong>
                  <Badge value={STATUS[i.status].value} label={STATUS[i.status].label} />
                </div>
                <p className="mt-0.5 text-sm text-gray-800">
                  {amountText(i)}
                  {i.invoiceNumber ? <span className="text-gray-500"> · Invoice no. {i.invoiceNumber}</span> : null}
                </p>
                {i.seatAssignmentId ? <p className="mt-0.5 text-xs text-gray-500">Seat: {i.seatUserName ?? 'Former assignee'}</p> : null}
                <p className="mt-0.5 break-all text-xs text-gray-500">{i.fileName}</p>
                <p className="text-xs text-gray-500">
                  Attached {displayDate(i.uploadedAt)}
                  {i.uploadedBy ? ` by ${i.uploadedBy}` : ''}
                </p>
                {i.status !== 'PENDING' ? (
                  <p className={cx('mt-0.5 text-xs', i.status === 'REJECTED' ? 'text-red-700' : 'text-gray-500')}>
                    {i.status === 'REJECTED' ? 'Sent back' : 'Approved'}
                    {i.decidedBy ? ` by ${i.decidedBy}` : ''}
                    {i.decidedAt ? ` on ${displayDate(i.decidedAt)}` : ''}
                    {i.decisionNote ? `: ${i.decisionNote}` : ''}
                  </p>
                ) : null}
              </div>
              <span className="flex shrink-0 flex-wrap gap-2">
                <a href={`/api/v1/subscription-invoices/${i.id}/file`} target="_blank" rel="noreferrer noopener" className={cx(buttonClass('secondary', 'sm'), 'max-[650px]:min-h-[44px] no-underline')} aria-label={`View ${i.fileName}`}>
                  View
                </a>
                <a href={`/api/v1/subscription-invoices/${i.id}/file?download=1`} download={i.fileName} className={cx(buttonClass('secondary', 'sm'), 'max-[650px]:min-h-[44px] no-underline')} aria-label={`Download ${i.fileName}`}>
                  Download
                </a>
                {data?.canDelete ? (
                  <button
                    type="button"
                    className={cx(buttonClass('ghost', 'sm'), 'text-red-700')}
                    disabled={action.isPending}
                    onClick={() => void remove(i)}
                    aria-label={`Delete ${i.fileName}`}
                  >
                    Delete
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-500">No invoices attached yet.</p>
      )}
    </Panel>
  );
}

const useMissingInvoices = () =>
  useQuery({
    queryKey: ['subscription-invoices', 'missing'],
    queryFn: ({ signal }) =>
      api<{ items: { subscriptionId: string; subscriptionName: string; subscriptionCode: string; billingCycle: string; missing: { start: string; end: string }[] }[] }>(
        '/finance/subscription-invoices/missing',
        { signal },
      ),
  });
const useInvoiceQueue = (show: 'PENDING' | 'ALL') =>
  useQuery({
    queryKey: ['subscription-invoices', 'queue', show],
    queryFn: ({ signal }) =>
      api<{ items: SubscriptionInvoice[] }>(`/finance/subscription-invoices${show === 'PENDING' ? '?status=PENDING' : ''}`, { signal }),
  });

/** Top of Finance review: how many subscription invoices need attention, and a jump down to them. */
export function SubscriptionInvoiceCounts() {
  const waiting = useInvoiceQueue('PENDING').data?.items.length;
  const missing = useMissingInvoices().data?.items.length;
  if (waiting === undefined || missing === undefined) return null;
  return (
    <button
      type="button"
      className={buttonClass('ghost', 'sm')}
      onClick={() => document.getElementById('subscription-invoices')?.scrollIntoView()}
    >
      <span>
        Subscription invoices: <span className={waiting ? 'font-semibold text-navy-700' : undefined}>{waiting} waiting</span> · {missing} missing
      </span>
      <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true">
        <path d="M8 3v10M4 9l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" />
      </svg>
    </button>
  );
}

/** Finance review: live subscriptions whose billing periods ended with no invoice. */
export function MissingSubscriptionInvoices() {
  const query = useMissingInvoices();
  const items = query.data?.items ?? [];
  return (
    <Panel className="mb-0" title={`Subscriptions missing invoices${items.length ? ` · ${items.length}` : ''}`}>
      <ErrorNotice error={query.error} />
      {items.length ? (
        <ul className="divide-y divide-gray-100">
          {items.map((s) => (
            <li key={s.subscriptionId} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <Link to={`/subscriptions/${s.subscriptionId}`} className="font-medium text-navy-700 no-underline hover:text-navy-500">
                  {s.subscriptionName}
                </Link>
                <span className="ml-2 font-mono text-xs text-gray-500">{s.subscriptionCode}</span>
                <span className="block text-xs text-gray-500">
                  {s.missing
                    .slice(-3)
                    .map((p) => periodLabel(p, s.billingCycle))
                    .join(', ')}
                  {s.missing.length > 3 ? ` and ${s.missing.length - 3} earlier` : ''}
                </span>
              </div>
              <span className="text-sm font-semibold text-red-700">{s.missing.length} missing</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-500">{query.isLoading ? 'Loading…' : 'Every billing period that has ended has an invoice.'}</p>
      )}
    </Panel>
  );
}

/** Finance review: subscription invoices waiting for a decision, and recent decisions. */
export function SubscriptionInvoiceQueue() {
  const client = useQueryClient();
  const [show, setShow] = useState<'PENDING' | 'ALL'>('PENDING');
  const query = useInvoiceQueue(show);
  const action = useAction();
  const [askReason, reasonDialog] = useReasonDialog();
  const items = query.data?.items ?? [];

  async function decide(i: SubscriptionInvoice, approve: boolean) {
    const note = await askReason(
      approve
        ? { title: `Approve the invoice for ${i.subscriptionName}?`, message: `${i.fileName} · ${amountText(i)}`, label: 'Note', optional: true, confirmLabel: 'Approve' }
        : { title: `Send back the invoice for ${i.subscriptionName}?`, message: `${i.fileName} · ${amountText(i)}`, label: 'What needs fixing?', confirmLabel: 'Send back', danger: true },
    );
    if (note === null) return;
    try {
      await action.mutateAsync({
        path: `/finance/subscription-invoices/${i.id}/${approve ? 'approve' : 'reject'}`,
        method: 'POST',
        body: { ...(note ? { note } : {}), version: i.version },
      });
      void client.invalidateQueries({ queryKey: ['subscription-invoices'] });
    } catch {
      /* shown below */
    }
  }

  return (
    <Panel
      className="mb-0"
      title={`Subscription invoices${show === 'PENDING' ? ` waiting · ${items.length}` : ''}`}
      action={
        <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setShow(show === 'PENDING' ? 'ALL' : 'PENDING')}>
          {show === 'PENDING' ? 'Show decided too' : 'Waiting only'}
        </button>
      }
    >
      {reasonDialog}
      <ErrorNotice error={query.error ?? action.error} />
      {items.length ? (
        <ul className="divide-y divide-gray-100">
          {items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <Link to={`/subscriptions/${i.subscriptionId}`} className="font-medium text-navy-700 no-underline hover:text-navy-500">
                  {i.subscriptionName}
                </Link>
                <span className="ml-2 font-mono text-xs text-gray-500">{i.subscriptionCode}</span>
                <span className="block text-xs text-gray-500">
                  <a href={`/api/v1/subscription-invoices/${i.id}/file`} target="_blank" rel="noreferrer noopener" className="text-navy-700">
                    {i.fileName}
                  </a>
                  {' · '}
                  {[amountText(i), periodText(i), i.seatUserName ? `seat: ${i.seatUserName}` : null, `attached ${displayDate(i.uploadedAt)}${i.uploadedBy ? ` by ${i.uploadedBy}` : ''}`]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              {i.status === 'PENDING' ? (
                <span className="flex gap-2">
                  <button type="button" className={buttonClass('secondary', 'sm')} disabled={action.isPending} onClick={() => void decide(i, false)}>
                    Send back
                  </button>
                  <button type="button" className={buttonClass('primary', 'sm')} disabled={action.isPending} onClick={() => void decide(i, true)}>
                    Approve
                  </button>
                </span>
              ) : (
                <Badge value={STATUS[i.status].value} label={STATUS[i.status].label} />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-500">{show === 'PENDING' ? 'No subscription invoices are waiting.' : 'No subscription invoices yet.'}</p>
      )}
    </Panel>
  );
}

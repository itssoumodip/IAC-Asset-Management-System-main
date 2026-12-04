import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import { formatInr } from '../admin-insights';
import { INVOICE_MAX_BYTES, readDataUrl } from './FinanceReview';
import { Badge, ErrorNotice, Field, Panel, buttonClass, cx, displayDate, fileInputClass, inputClass, useReasonDialog } from './ui';

export interface SubscriptionInvoice {
  id: string;
  subscriptionId: string;
  subscriptionName?: string;
  subscriptionCode?: string;
  invoiceId: string;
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

/** Invoices on a subscription's page: the IT team attaches them; Finance's decision shows here. */
export function SubscriptionInvoicesPanel({ subscriptionId }: { subscriptionId: string }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['subscription-invoices', subscriptionId],
    queryFn: ({ signal }) =>
      api<{ items: SubscriptionInvoice[]; canUpload: boolean; canDecide: boolean }>(`/subscriptions/${subscriptionId}/invoices`, { signal }),
  });
  const action = useAction();
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const items = query.data?.items ?? [];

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
        },
      });
      setFile(null);
      setAmount('');
      setFrom('');
      setTo('');
      void client.invalidateQueries({ queryKey: ['subscription-invoices'] });
    } catch {
      /* shown below */
    }
  }

  return (
    <Panel title={`Invoices${items.length ? ` · ${items.length}` : ''}`}>
      <ErrorNotice error={query.error ?? action.error} />
      {query.data?.canUpload ? (
        <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Invoice file (PDF, JPEG or PNG, up to 10 MB)" htmlFor="sub-invoice-file">
              <input
                id="sub-invoice-file"
                type="file"
                accept="application/pdf,image/jpeg,image/png"
                className={fileInputClass}
                onChange={(e) => {
                  const f = e.target.files?.[0] ?? null;
                  setFileError(f && f.size > INVOICE_MAX_BYTES ? 'Choose a file up to 10 MB.' : '');
                  setFile(f && f.size <= INVOICE_MAX_BYTES ? f : null);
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
            <Field label="Billing period from (optional)" htmlFor="sub-invoice-from">
              <input id="sub-invoice-from" type="date" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
            </Field>
            <Field label="Billing period to (optional)" htmlFor="sub-invoice-to">
              <input id="sub-invoice-to" type="date" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
            </Field>
          </div>
          {fileError ? <p className="mt-2 text-xs text-red-700">{fileError}</p> : null}
          <div className="mt-3 flex items-center justify-between gap-3">
            <p className="text-xs text-gray-500">The invoice goes to Finance for approval.</p>
            <button type="button" className={buttonClass()} disabled={!file || action.isPending} onClick={() => void upload()}>
              {action.isPending ? 'Uploading…' : 'Attach invoice'}
            </button>
          </div>
        </div>
      ) : null}
      {items.length ? (
        <ul className="divide-y divide-gray-100">
          {items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-start gap-3 py-3">
              <div className="min-w-0 flex-1">
                <a href={`/api/v1/subscription-invoices/${i.id}/file`} target="_blank" rel="noreferrer noopener" className="font-medium text-navy-700 no-underline hover:underline">
                  {i.fileName}
                </a>
                <span className="block text-xs text-gray-500">
                  {[amountText(i), periodText(i), `attached ${displayDate(i.uploadedAt)}${i.uploadedBy ? ` by ${i.uploadedBy}` : ''}`]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {i.status !== 'PENDING' ? (
                  <span className={cx('mt-0.5 block text-xs', i.status === 'REJECTED' ? 'text-red-700' : 'text-gray-500')}>
                    {i.status === 'REJECTED' ? 'Sent back' : 'Approved'}
                    {i.decidedBy ? ` by ${i.decidedBy}` : ''}
                    {i.decidedAt ? ` on ${displayDate(i.decidedAt)}` : ''}
                    {i.decisionNote ? `: ${i.decisionNote}` : ''}
                  </span>
                ) : null}
              </div>
              <Badge value={STATUS[i.status].value} label={STATUS[i.status].label} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-gray-500">No invoices attached yet.</p>
      )}
    </Panel>
  );
}

/** Finance review: subscription invoices waiting for a decision, and recent decisions. */
export function SubscriptionInvoiceQueue() {
  const client = useQueryClient();
  const [show, setShow] = useState<'PENDING' | 'ALL'>('PENDING');
  const query = useQuery({
    queryKey: ['subscription-invoices', 'queue', show],
    queryFn: ({ signal }) =>
      api<{ items: SubscriptionInvoice[] }>(`/finance/subscription-invoices${show === 'PENDING' ? '?status=PENDING' : ''}`, { signal }),
  });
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
                <Link to={`/subscriptions/${i.subscriptionId}`} className="font-medium text-navy-700 no-underline hover:underline">
                  {i.subscriptionName}
                </Link>
                <span className="ml-2 font-mono text-xs text-gray-500">{i.subscriptionCode}</span>
                <span className="block text-xs text-gray-500">
                  <a href={`/api/v1/subscription-invoices/${i.id}/file`} target="_blank" rel="noreferrer noopener" className="text-navy-700">
                    {i.fileName}
                  </a>
                  {' · '}
                  {[amountText(i), periodText(i), `attached ${displayDate(i.uploadedAt)}${i.uploadedBy ? ` by ${i.uploadedBy}` : ''}`]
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

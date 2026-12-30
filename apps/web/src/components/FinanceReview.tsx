import { formatInr } from '../admin-insights';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAction, usePages } from '../hooks';
import { can, useSession } from '../session';
import type { Asset, FinanceComment, FinanceQueueItem, InvoiceMeta, ProposedField } from '../types';
import { useReferences } from './References';
import { BarList, Card, FoldedCharts, PairedColumnChart, StatTile } from './charts';
import {
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  LoadMore,
  PageTitle,
  Panel,
  displayDate,
  buttonClass,
  noticeClass,
  actionsClass,
  inputClass,
  formStackClass,
  Select,
  tableClass,
  tableWrapClass,
  cx,
} from './ui';
import { MissingSubscriptionInvoices, SubscriptionInvoiceCounts, SubscriptionInvoiceQueue } from './SubscriptionInvoices';
import { AssetPicture } from './AssetPicture';

import {
  invoiceFileUrl,
  invoiceStateLabel,
  mayUploadInvoice,
  mayViewInvoices,
  readFileDataUrl,
} from './invoice-access';
import { Link } from 'react-router-dom';

export { INVOICE_ACCEPT, INVOICE_MAX_BYTES } from './invoice-access';

export function FinanceBadge({
  asset,
}: {
  asset: Pick<Asset, 'financeStatus' | 'financeRejectionReason'>;
}) {
  if (asset.financeStatus === 'REJECTED')
    return <Badge value="REJECTED" label={asset.financeRejectionReason ? `Sent back: ${asset.financeRejectionReason}` : 'Sent back'} />;
  if (asset.financeStatus === 'PENDING') return <Badge value="PENDING" label="Waiting for review" />;
  if (asset.financeStatus === 'APPROVED') return <Badge value="ACTIVE" label="Finance approved" />;
  return null;
}

/** A file as a data URL labelled with its real type (see readFileDataUrl). */
export const readDataUrl = (file: File): Promise<string> => readFileDataUrl(file);

export const useInvoices = (assetId: string, watchForUpdates = false, enabled = true) =>
  useQuery({
    queryKey: ['asset-invoices', assetId],
    enabled,
    queryFn: ({ signal }) =>
      api<{ items: InvoiceMeta[] }>(`/assets/${assetId}/invoices`, { signal }),
    // Keep checking while the worker is still reading the newest invoice.
    refetchInterval: (query) =>
      watchForUpdates || query.state.data?.items.some((i) => i.extractionState === 'PENDING')
        ? 3000
        : false,
  });

// The PDF viewer (PDF.js) is large, so it loads only when an invoice is opened.
const InvoiceViewer = lazy(() => import('./InvoiceViewer'));

export function InvoicePreview({ invoice, height }: { invoice: InvoiceMeta; height?: string }) {
  return (
    <Suspense fallback={<Loading label="Opening invoice…" />}>
      <InvoiceViewer
        src={invoiceFileUrl(invoice.id)}
        name={invoice.originalName}
        mime={invoice.mime}
        height={height}
      />
    </Suspense>
  );
}

function ExtractionNote({ invoice }: { invoice: InvoiceMeta }) {
  if (invoice.extractionState === 'PENDING')
    return (
      <div className={noticeClass()} role="status">
        Reading invoice…
      </div>
    );
  if (invoice.extractionState === 'FAILED')
    return (
      <div className={noticeClass('warning')} role="status">
        {(invoice.extractionError ?? 'The invoice could not be read').replace(/[.\s]*$/, '.')} Enter the values by hand.
      </div>
    );
  return null;
}

/**
 * Finance status, the asset's invoices (each can be viewed in place or opened in a new tab) and the
 * Finance discussion on the asset detail page. Invoices are attached or replaced from Edit asset.
 */
export function FinanceStatusPanel({ asset }: { asset: Asset }) {
  const { user } = useSession();
  const team = asset.owningTeamId ?? undefined;
  const mayUpload = mayUploadInvoice(user, team);
  const mayView = mayViewInvoices(user, team);
  const invoices = useInvoices(asset.id, false, !!asset.financeStatus && mayView);
  const queryClient = useQueryClient();
  const action = useAction();
  const [viewing, setViewing] = useState<string>();
  if (!asset.financeStatus || !mayView) return null;
  const refresh = () => void queryClient.invalidateQueries();
  const editInvoiceHref = `/assets/${asset.id}/edit#asset-invoice`;
  return (
    <Panel title="Finance & invoices" className="finance-status-panel">
      <p>
        <FinanceBadge asset={asset} />
      </p>
      {asset.financeStatus === 'REJECTED' ? (
        <div className={noticeClass('danger')} role="status">
          <strong>Finance sent this back</strong>
          <p>{asset.financeRejectionReason}</p>
          <p className="mt-2 text-sm">
            Attaching a corrected invoice in Edit asset automatically resubmits this asset to Finance.
          </p>
          {mayUpload ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <Link className={cx(buttonClass('secondary', 'sm'), 'max-[650px]:min-h-[44px]')} to={editInvoiceHref}>
                Attach corrected invoice
              </Link>
              <button
                type="button"
                className={buttonClass('primary', 'sm')}
                disabled={action.isPending}
                onClick={() =>
                  void action
                    .mutateAsync({ path: `/finance/assets/${asset.id}/resubmit` })
                    .then(refresh, () => undefined)
                }
              >
                Resubmit for review
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
      <ErrorNotice error={action.error ?? invoices.error} />
      {invoices.isPending ? (
        <Loading label="Loading invoices…" />
      ) : invoices.data?.items.length ? (
        <ul className="mt-3 grid gap-2" aria-label="Invoices">
          {invoices.data.items.map((invoice) => {
            const open = viewing === invoice.id;
            return (
              <li key={invoice.id} className="min-w-0 rounded-lg border border-gray-200 p-3">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <div className="min-w-0 flex-1 basis-48">
                    <a
                      href={invoiceFileUrl(invoice.id)}
                      target="_blank"
                      rel="noreferrer noopener"
                      title="Open the invoice in a new tab"
                      className="break-all font-medium text-navy-700 no-underline hover:text-navy-500"
                    >
                      {invoice.originalName}
                    </a>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {displayDate(invoice.uploadedAt)} · {invoiceStateLabel(invoice.extractionState)}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={buttonClass('secondary', 'sm')}
                    aria-expanded={open}
                    aria-controls={`invoice-preview-${invoice.id}`}
                    onClick={() => setViewing(open ? undefined : invoice.id)}
                  >
                    {open ? 'Hide invoice' : 'View invoice'}
                  </button>
                </div>
                {open ? (
                  <div id={`invoice-preview-${invoice.id}`} className="mt-3 min-w-0">
                    <InvoicePreview invoice={invoice} height="70vh" />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : invoices.error ? null : (
        <p className="muted">
          No invoice uploaded yet.
          {mayUpload ? (
            <>
              {' '}
              <Link className="text-navy-700 font-medium no-underline hover:text-navy-500" to={editInvoiceHref}>
                Attach it in Edit asset
              </Link>
              .
            </>
          ) : null}
        </p>
      )}
      <FinanceConversation assetId={asset.id} teamId={team} />
    </Panel>
  );
}

export function FinanceConversation({
  assetId,
  teamId,
}: {
  assetId: string;
  teamId?: string;
}) {
  const { user } = useSession();
  const comments = useQuery({
    queryKey: ['finance-comments', assetId],
    queryFn: ({ signal }) =>
      api<{ items: FinanceComment[] }>(`/assets/${assetId}/finance-comments`, { signal }),
    refetchInterval: 5000,
  });
  const action = useAction();
  const client = useQueryClient();
  const [body, setBody] = useState('');
  const [showAll, setShowAll] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const mayComment = can(user, 'asset.finance_edit') || can(user, 'asset.edit', teamId);
  const entries = comments.data?.items ?? [];
  const visibleEntries = showAll ? entries : entries.slice(-4);
  // Keep the newest message in view when one arrives (yours or someone else's).
  const newest = entries[entries.length - 1]?.id;
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [newest]);

  async function addComment(event: FormEvent) {
    event.preventDefault();
    const message = body.trim();
    if (!message) return;
    await action
      .mutateAsync({
        path: `/assets/${assetId}/finance-comments`,
        body: { body: message },
      })
      .then(() => {
        setBody('');
        // Show the new comment at once instead of waiting for the next refresh.
        void client.invalidateQueries({ queryKey: ['finance-comments', assetId] });
      })
      .catch(() => undefined);
  }

  return (
    <section className="mt-5 border-t border-gray-200 pt-4" aria-label="Finance discussion">
      <h3 className="m-0 font-medium text-gray-900">Finance discussion</h3>
      <ErrorNotice error={comments.error ?? action.error} />
      {comments.isPending ? (
        <Loading label="Loading discussion…" />
      ) : comments.error ? null : comments.data?.items.length ? (
        <>
          {entries.length > 4 ? (
            <button
              type="button"
              className={buttonClass('ghost', 'sm')}
              onClick={() => setShowAll((current) => !current)}
            >
              {showAll ? 'Show recent updates' : `Show all ${entries.length} updates`}
            </button>
          ) : null}
          {/* A chat: your messages on the right, everyone else's on the left, workflow steps
              (submitted, approved, sent back) as small centred lines between them. */}
          <ol ref={list} className="mt-3 flex max-h-96 flex-col gap-2.5 overflow-y-auto">
            {visibleEntries.map((entry) => {
              if (entry.entryType === 'EVENT')
                return (
                  <li key={entry.id} className="flex flex-col items-center gap-0.5 px-2 py-1 text-center">
                    <p className="m-0 text-xs text-gray-600">{entry.body}</p>
                    <time className="text-[11px] text-gray-400" dateTime={entry.createdAt}>
                      {displayDate(entry.createdAt, true)}
                    </time>
                  </li>
                );
              const mine = entry.authorId === user?.id;
              return (
                <li key={entry.id} className={cx('flex', mine ? 'justify-end' : 'justify-start')}>
                  <div
                    className={cx(
                      'max-w-[85%] min-w-0 rounded-xl border px-3 py-2 sm:max-w-[75%]',
                      mine ? 'rounded-br-sm border-navy-100 bg-navy-50' : 'rounded-bl-sm border-gray-200 bg-gray-50',
                    )}
                  >
                    <div className="mb-0.5 flex flex-wrap items-baseline justify-between gap-x-3 text-xs">
                      <strong className="font-medium text-gray-800">{mine ? 'You' : entry.authorName}</strong>
                      <time className="text-gray-500" dateTime={entry.createdAt}>
                        {displayDate(entry.createdAt, true)}
                      </time>
                    </div>
                    <p className="m-0 text-sm break-words whitespace-pre-wrap text-gray-800">{entry.body}</p>
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <p className="mt-2 text-sm text-gray-500">No discussion yet.</p>
      )}
      {mayComment ? (
        <form className="mt-4 grid gap-2 border-t border-gray-100 pt-3" onSubmit={addComment}>
          <label className="text-sm text-gray-700" htmlFor={`finance-comment-${assetId}`}>
            Add a comment
          </label>
          <textarea
            id={`finance-comment-${assetId}`}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={2000}
            rows={3}
            placeholder="Ask a question or explain what changed…"
          />
          <div className="flex justify-end">
            <button
              type="submit"
              className={buttonClass('primary', 'sm')}
              disabled={action.isPending || !body.trim()}
            >
              {action.isPending ? 'Sending…' : 'Send comment'}
            </button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

type FormValues = Record<'supplier' | 'invoiceNumber' | 'purchaseDate' | 'purchaseCost', string>;
const FIELD_SOURCE: Record<
  keyof FormValues,
  'supplier' | 'invoiceNumber' | 'invoiceDate' | 'totalAmount'
> = {
  supplier: 'supplier',
  invoiceNumber: 'invoiceNumber',
  purchaseDate: 'invoiceDate',
  purchaseCost: 'totalAmount',
};
const LABELS: Record<keyof FormValues, string> = {
  supplier: 'Supplier',
  invoiceNumber: 'Invoice number',
  purchaseDate: 'Purchase date (invoice date)',
  purchaseCost: 'Purchase cost (INR, total incl. GST)',
};

function ReviewForm({
  asset,
  invoice,
  onDone,
}: {
  asset: Asset;
  invoice: InvoiceMeta | undefined;
  onDone: () => void;
}) {
  const read = invoice?.extractionState === 'DONE' ? invoice.fields : {};
  // The register is kept in INR: a total billed in another currency is shown for reference
  // but never offered as the purchase cost.
  const foreignTotal =
    read.currency && read.currency.value !== 'INR' && read.totalAmount
      ? { currency: read.currency.value, amount: read.totalAmount.value }
      : null;
  const proposals: typeof read = foreignTotal ? { ...read, totalAmount: undefined } : read;
  const initial = (name: keyof FormValues) => {
    const proposed = proposals[FIELD_SOURCE[name]];
    if (proposed) return proposed.value;
    const current = String((asset as Record<string, unknown>)[name] ?? '');
    return name === 'purchaseDate' ? current.slice(0, 10) : current;
  };
  const [values, setValues] = useState<FormValues>(() => ({
    supplier: initial('supplier'),
    invoiceNumber: initial('invoiceNumber'),
    purchaseDate: initial('purchaseDate'),
    purchaseCost: initial('purchaseCost'),
  }));
  const [reason, setReason] = useState('Verified against the invoice');
  const [rejecting, setRejecting] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const action = useAction();
  const proposalFor = (name: keyof FormValues): ProposedField | undefined =>
    proposals[FIELD_SOURCE[name]];
  async function approve(event: FormEvent) {
    event.preventDefault();
    const fields = Object.fromEntries(
      Object.entries(values)
        .filter(([, v]) => v.trim())
        .map(([k, v]) => [k, v.trim()]),
    );
    await action
      .mutateAsync({
        path: `/finance/assets/${asset.id}/approve`,
        body: { fields, reason: reason.trim() },
        version: asset.version,
      })
      .then(onDone, () => undefined);
  }
  async function reject(event: FormEvent) {
    event.preventDefault();
    await action
      .mutateAsync({
        path: `/finance/assets/${asset.id}/reject`,
        body: { reason: rejectReason.trim() },
      })
      .then(onDone, () => undefined);
  }
  const gstin = proposals.gstin;
  return (
    <form onSubmit={rejecting ? reject : approve} className={formStackClass}>
      {invoice ? <ExtractionNote invoice={invoice} /> : null}
      {foreignTotal ? (
        <div className={noticeClass('warning')} role="status">
          This invoice is in {foreignTotal.currency}: the total is{' '}
          <strong>
            {foreignTotal.currency} {foreignTotal.amount}
          </strong>
          . Enter the purchase cost in INR at the rate that was paid.
        </div>
      ) : null}
      <ErrorNotice error={action.error} />
      <div className="form-grid">
        {(Object.keys(values) as (keyof FormValues)[]).map((name) => {
          const proposal = proposalFor(name);
          const proposed = proposal && proposal.value === values[name];
          return (
            <Field
              key={name}
              label={LABELS[name]}
              htmlFor={`fin-${name}`}
              hint={
                proposed
                  ? `Proposed from invoice (${Math.round(proposal.confidence * 100)}% sure). Check it.`
                  : undefined
              }
            >
              <input
                id={`fin-${name}`}
                className={proposed ? 'proposed' : undefined}
                value={values[name]}
                inputMode={name === 'purchaseCost' ? 'decimal' : 'text'}
                placeholder={name === 'purchaseDate' ? 'YYYY-MM-DD' : undefined}
                onChange={(event) => setValues({ ...values, [name]: event.target.value })}
              />
            </Field>
          );
        })}
      </div>
      {gstin ? (
        <p className="muted">
          GSTIN on invoice: <strong>{gstin.value}</strong> ({Math.round(gstin.confidence * 100)}%)
        </p>
      ) : null}
      {rejecting ? (
        <>
          <Field label="What needs fixing?" htmlFor="fin-reject-reason">
            <textarea
              id="fin-reject-reason"
              required
              value={rejectReason}
              onChange={(event) => setRejectReason(event.target.value)}
            />
          </Field>
          <div className={actionsClass}>
            <button
              className={buttonClass('danger')}
              disabled={action.isPending || !rejectReason.trim()}
            >
              Send back to team
            </button>
            <button
              type="button"
              className={buttonClass('secondary')}
              onClick={() => setRejecting(false)}
            >
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <Field label="Approval note" htmlFor="fin-reason">
            <input
              id="fin-reason"
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </Field>
          <div className={actionsClass}>
            <button className={buttonClass()} disabled={action.isPending || !reason.trim()}>
              Approve
            </button>
            <button
              type="button"
              className={buttonClass('secondary')}
              onClick={() => setRejecting(true)}
            >
              Send back…
            </button>
          </div>
        </>
      )}
    </form>
  );
}

function ReviewPane({ item, onDone }: { item: FinanceQueueItem; onDone: () => void }) {
  const asset = useQuery({
    queryKey: ['asset', item.id],
    queryFn: ({ signal }) => api<Asset>(`/assets/${item.id}`, { signal }),
    refetchInterval: 3000,
  });
  const invoices = useInvoices(item.id, true);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState('');
  const newestInvoiceId = invoices.data?.items[0]?.id;
  useEffect(() => setSelectedInvoiceId(''), [newestInvoiceId]);
  if (asset.isPending || invoices.isPending) return <Loading />;
  if (asset.error || invoices.error) return <ErrorNotice error={asset.error ?? invoices.error} />;
  const invoice =
    invoices.data.items.find((file) => file.id === selectedInvoiceId) ?? invoices.data.items[0];
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="min-w-0">
        {invoices.data.items.length > 1 ? (
          <div className="mb-3 rounded-xl border border-gray-200 bg-white p-3">
            <p className="mb-2 text-sm font-medium text-gray-800">
              Invoice attachments ({invoices.data.items.length})
            </p>
            {/* Long file names are cut short (full name on hover) so the chips never push the page sideways. */}
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              {invoices.data.items.map((file) => (
                <button
                  key={file.id}
                  type="button"
                  className={cx(buttonClass(file.id === invoice?.id ? 'primary' : 'secondary', 'sm'), 'max-w-full justify-start sm:max-w-80')}
                  aria-pressed={file.id === invoice?.id}
                  title={file.originalName}
                  onClick={() => setSelectedInvoiceId(file.id)}
                >
                  <span className="min-w-0 truncate">{file.originalName}</span>
                  <span className="shrink-0 opacity-80">· {displayDate(file.uploadedAt)}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {invoice ? (
          <InvoicePreview invoice={invoice} height="max(22rem, calc(100vh - 15rem))" />
        ) : (
          <Empty compact title="No invoice uploaded">
            Ask the owning team to upload the invoice, or enter the values by hand.
          </Empty>
        )}
      </div>
      <Panel
        title={`${asset.data.assetCode} · ${asset.data.description}`}
        className="xl:sticky xl:top-20"
      >
        <div className="mb-5">
          <FinanceConversation
            assetId={asset.data.id}
            teamId={asset.data.owningTeamId ?? undefined}
          />
        </div>
        {asset.data.financeStatus === 'REJECTED' ? (
          <div className={noticeClass('warning')}>
            <p>Sent back: {asset.data.financeRejectionReason}</p>
            <p className="mt-2 text-sm">
              When the team uploads a corrected invoice, this asset returns to the queue and
              the newest attachment appears here.
            </p>
          </div>
        ) : null}
        {asset.data.financeStatus === 'APPROVED' ? (
          // Already approved: show what was approved instead of offering the decision again.
          <div className="flex flex-col gap-4">
            <p className={noticeClass('success')}>Approved by Finance.</p>
            <dl className="grid grid-cols-2 gap-4 text-sm">
              {(
                [
                  ['Supplier', asset.data.supplier],
                  ['Invoice number', asset.data.invoiceNumber],
                  [
                    'Purchase date',
                    asset.data.purchaseDate ? displayDate(asset.data.purchaseDate) : null,
                  ],
                  [
                    'Purchase cost',
                    asset.data.purchaseCost == null
                      ? null
                      : formatInr(Number(asset.data.purchaseCost)),
                  ],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-gray-500">{label}</dt>
                  <dd className="mt-0.5 text-gray-900">{value || 'Not recorded'}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <ReviewForm
            key={`${item.id}:${invoice?.id}:${invoice?.extractionState}`}
            asset={asset.data}
            invoice={invoice}
            onDone={onDone}
          />
        )}
      </Panel>
    </div>
  );
}

interface FinanceSummary {
  pending: number;
  rejected: number;
  approved: number;
  blockers: { noCost: number; noInvoice: number; readingInvoice: number; manualEntry: number };
  pendingValue: number;
  approvedValueThisYear: number;
  medianWaitDays: number | null;
  oldestWaitDays: number | null;
  byTeam: { teamId: string; code: string; name: string; pending: number; rejected: number }[];
  weeks: { weekStart: string; approved: number; rejected: number }[];
}

const waitText = (d: number | null) => (d == null ? '—' : d < 1 ? 'Under a day' : `${Math.round(d)} day${Math.round(d) === 1 ? '' : 's'}`);

/** Numbers above the queue (the three status tiles switch the queue below) and the folded charts. */
function FinanceSnapshot({
  status,
  onStatus,
}: {
  status: string;
  onStatus: (status: string) => void;
}) {
  const summary = useQuery({
    queryKey: ['finance-summary'],
    queryFn: ({ signal }) => api<FinanceSummary>('/finance/summary', { signal }),
    refetchInterval: 15000,
  });
  const s = summary.data;
  if (summary.error) return <ErrorNotice error={summary.error} retry={() => void summary.refetch()} />;
  if (!s) return null;
  const pick = (value: string) => (
    <button
      type="button"
      onClick={() => onStatus(value)}
      aria-pressed={status === value}
      className={`flex min-w-0 flex-col rounded-xl border bg-white px-4 py-3.5 text-left transition-colors ${
        status === value ? 'border-navy-500 ring-2 ring-navy-100' : 'border-gray-200 hover:border-navy-200'
      }`}
    >
      <span className="text-xs font-medium text-gray-500">
        {value === 'PENDING' ? 'Waiting for review' : value === 'REJECTED' ? 'Sent back' : 'Approved'}
      </span>
      <strong data-count className="mt-1 text-2xl leading-tight font-semibold tracking-tight text-navy-900 tabular-nums">
        {(value === 'PENDING' ? s.pending : value === 'REJECTED' ? s.rejected : s.approved).toLocaleString('en-IN')}
      </strong>
      <span className="mt-0.5 text-xs text-gray-500">
        {value === 'PENDING' ? 'Open the queue' : value === 'REJECTED' ? 'Waiting for the team' : 'Checked against invoice'}
      </span>
    </button>
  );
  const blockers = [
    { label: 'No invoice attached', value: s.blockers.noInvoice },
    { label: 'No purchase cost', value: s.blockers.noCost },
    { label: 'Invoice could not be read', value: s.blockers.manualEntry },
    { label: 'Invoice still being read', value: s.blockers.readingInvoice },
  ];
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {pick('PENDING')}
        {pick('REJECTED')}
        {pick('APPROVED')}
        <StatTile label="Value waiting" value={formatInr(s.pendingValue)} detail="Purchase cost in the queue" />
        <StatTile
          label="Typical wait"
          value={waitText(s.medianWaitDays)}
          detail={s.oldestWaitDays != null ? `Oldest ${waitText(s.oldestWaitDays).toLowerCase()}` : 'Nothing waiting'}
        />
        <StatTile label="Approved this year" value={formatInr(s.approvedValueThisYear)} detail="Purchases since 1 April" />
      </div>
      <FoldedCharts storageKey="finance-review-charts" aside={<SubscriptionInvoiceCounts />}>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Approved and sent back, last 12 weeks">
          <PairedColumnChart
            series={['Approved', 'Sent back']}
            empty="No decisions in the last 12 weeks"
            xLabel={(key) => `Week of ${displayDate(key)}`}
            points={s.weeks.map((w) => ({
              key: w.weekStart,
              label: displayDate(w.weekStart).replace(/,?\s*\d{4}$/, ''),
              a: w.approved,
              b: w.rejected,
            }))}
          />
        </Card>
        <Card title="What is holding the queue">
          <BarList valueLabel="Assets" empty="Nothing is blocking the queue" items={blockers} />
        </Card>
        <Card title="Waiting by team">
          <BarList
            valueLabel="Waiting"
            empty="No team has assets waiting"
            items={s.byTeam
              .filter((t) => t.pending > 0)
              .map((t) => ({ label: t.name, value: t.pending, note: t.rejected ? `${t.rejected} sent back` : undefined }))}
          />
        </Card>
      </div>
      </FoldedCharts>
    </>
  );
}

const dash = <span className="text-gray-400">—</span>;
/** Details Finance still has to fill in, besides the invoice (which has its own column). */
function missingDetails(item: FinanceQueueItem) {
  const names = [
    item.purchaseCost == null && 'cost',
    !item.supplier && 'supplier',
    !item.invoiceNumber && 'invoice number',
    !item.purchaseDate && 'purchase date',
  ].filter(Boolean);
  return names.join(', ').replace(/^./, (letter) => letter.toUpperCase());
}

/** The assets to review, one line each: what it is, its value and what is missing. */
function QueueTable({ items, onOpen }: { items: FinanceQueueItem[]; onOpen: (item: FinanceQueueItem) => void }) {
  return (
    <div className={tableWrapClass}>
      <table className={tableClass}>
        <thead>
          <tr>
            <th>Asset</th>
            <th>Team</th>
            <th>Supplier</th>
            <th className="text-right">Value</th>
            <th>Invoice</th>
            <th>Also missing</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr
              key={item.id}
              className="cursor-pointer"
              onClick={() => {
                if (!window.getSelection()?.toString()) onOpen(item);
              }}
            >
              <td>
                <span className="flex items-center gap-3">
                  <AssetPicture assetId={item.id} size={36} />
                  <span className="min-w-0">
                    <span className="block font-medium text-navy-700">{item.assetCode}</span>
                    <span className="line-clamp-2 max-w-80 text-xs whitespace-normal text-gray-600">{item.description}</span>
                    {item.financeStatus === 'REJECTED' && item.financeRejectionReason ? (
                      <span className="mt-0.5 line-clamp-2 max-w-80 text-xs whitespace-normal text-red-700">
                        Sent back: {item.financeRejectionReason}
                      </span>
                    ) : null}
                  </span>
                </span>
              </td>
              <td>{item.teamCode}</td>
              <td>{item.supplier || dash}</td>
              <td className="text-right">{item.purchaseCost == null ? dash : formatInr(Number(item.purchaseCost))}</td>
              <td className={item.invoiceState === null ? 'text-gray-500!' : undefined}>
                {item.invoiceState === null ? 'No invoice' : invoiceStateLabel(item.invoiceState)}
              </td>
              <td>{missingDetails(item) || dash}</td>
              <td className="text-right">
                <button
                  type="button"
                  className={buttonClass('secondary', 'sm')}
                  aria-label={`${item.financeStatus === 'APPROVED' ? 'Open' : 'Review'} ${item.assetCode}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpen(item);
                  }}
                >
                  {item.financeStatus === 'APPROVED' ? 'Open' : 'Review'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FinanceReview() {
  const refs = useReferences();
  const [status, setStatus] = useState('PENDING');
  const [teamId, setTeamId] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<FinanceQueueItem>();
  const queryClient = useQueryClient();
  const queue = usePages<FinanceQueueItem>('/finance/queue', {
    status,
    teamId: teamId || undefined,
    q: q.trim() || undefined,
  }, true, 5000);
  const items = queue.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <PageTitle
        eyebrow="FINANCE"
        title="Finance review"
        description="Check each asset against its invoice, correct the proposed values, then approve or send it back."
      />
      {selected ? null : (
        <FinanceSnapshot
          status={status}
          onStatus={(value) => {
            setStatus(value);
            setSelected(undefined);
          }}
        />
      )}
      <div className="mb-4 grid grid-cols-2 gap-3 max-[650px]:[&>input]:col-span-2 sm:grid-cols-[12rem_14rem_1fr]">
        <Select
          label=""
          ariaLabel="Status"
          htmlFor="finance-status-filter"
          value={status}
          onChange={(value) => {
            setStatus(value);
            setSelected(undefined);
          }}
          options={[
            { value: 'PENDING', label: 'Waiting for review' },
            { value: 'REJECTED', label: 'Sent back' },
            { value: 'APPROVED', label: 'Approved' },
          ]}
        />
        <Select
          label=""
          ariaLabel="Team"
          htmlFor="finance-team-filter"
          value={teamId}
          onChange={setTeamId}
          options={[
            { value: '', label: 'All teams' },
            ...(refs.data?.teams ?? []).map((t) => ({ value: t.id, label: `${t.code} · ${t.name}` })),
          ]}
        />
        <input
          aria-label="Search assets"
          className={inputClass}
          placeholder="Search asset code or description"
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
      </div>
      <ErrorNotice error={queue.error} retry={() => void queue.refetch()} />
      {selected ? (
        <>
          {/* One asset at a time, full width: invoice on the left, the review form on the right. */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              className={buttonClass('ghost', 'sm')}
              onClick={() => setSelected(undefined)}
            >
              ← Back to queue
            </button>
            {(() => {
              const index = items.findIndex((i) => i.id === selected.id);
              return index >= 0 ? (
                <div className="flex items-center gap-2 text-sm text-gray-500">
                  <button
                    type="button"
                    className={buttonClass('secondary', 'sm')}
                    disabled={index <= 0}
                    onClick={() => setSelected(items[index - 1])}
                  >
                    Previous
                  </button>
                  <span className="tabular-nums">
                    {index + 1} of {items.length}
                  </span>
                  <button
                    type="button"
                    className={buttonClass('secondary', 'sm')}
                    disabled={index >= items.length - 1}
                    onClick={() => setSelected(items[index + 1])}
                  >
                    Next
                  </button>
                </div>
              ) : null;
            })()}
          </div>
          <ReviewPane
            key={selected.id}
            item={selected}
            onDone={() => {
              // Move straight to the next asset in the queue after a decision.
              const index = items.findIndex((i) => i.id === selected.id);
              setSelected(items[index + 1]);
              void queryClient.invalidateQueries();
            }}
          />
        </>
      ) : (
        <Panel
          title={`Queue${items.length ? ` · ${items.length}${queue.hasNextPage ? '+' : ''}` : ''}`}
        >
          {queue.isPending ? (
            <Loading />
          ) : items.length ? (
            <QueueTable
              items={items}
              onOpen={(item) => {
                setSelected(item);
                // The review starts at the top, wherever in the list the row was.
                window.scrollTo(0, 0);
              }}
            />
          ) : (
            <Empty compact title="Nothing to review">No assets match this filter.</Empty>
          )}
          <LoadMore
            available={queue.hasNextPage}
            loading={queue.isFetchingNextPage}
            onClick={() => void queue.fetchNextPage()}
          />
        </Panel>
      )}
      {/* Subscription invoices the IT team attached, waiting for approval. */}
      {selected ? null : (
        <div id="subscription-invoices" className="mt-6 grid scroll-mt-20 items-start gap-6 xl:grid-cols-2">
          <SubscriptionInvoiceQueue />
          <MissingSubscriptionInvoices />
        </div>
      )}
    </>
  );
}

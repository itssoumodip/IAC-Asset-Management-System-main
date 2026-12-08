import { createContext, useContext, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { formatInr } from '../admin-insights';
import { useSession } from '../session';
import type { Asset } from '../types';
import { summaryLine } from '../executive';
import { inrShort } from './OverviewDashboard';
import { BarList, Card, EmptyChart, StatTile } from './charts';
import { Badge, ErrorNotice, Loading, buttonClass, displayDate } from './ui';
import { AssetPicture } from './AssetPicture';
import { useCareSummary } from './AssetCare';
import { currentFy, depreciationHref, financeQuery, fyLabel, type FinanceSummary } from '../finance-dashboard';

/*
  Dashboards for the global roles that are not Super Admin / Executive / team members:
  Finance, Store, Auditor, Insurer and Procurement (ROLES-AND-PAGES.md "Dashboards per role").
*/

const plain = (n: number) => n.toLocaleString('en-IN');
const financeMoney = (n: number | null | undefined) => (n == null ? '—' : inrShort(n));
const viewLink = (to: string, label = 'Open') => (
  <Link to={to} className="text-xs font-medium text-navy-700 no-underline hover:underline">
    {label}
  </Link>
);

/**
 * Every dashboard has the same order: title, then asset insights (`top`), then the role's own
 * panels, then warranty / subscriptions (`extras`), and support tickets last.
 * UserDashboard fills these; each dashboard places them.
 */
export const DashboardSlots = createContext<{ top?: ReactNode; extras?: ReactNode }>({});
export function DashboardTop() {
  const { top } = useContext(DashboardSlots);
  return top ? <div className="[&>section]:mt-0">{top}</div> : null;
}
export function DashboardExtras() {
  const { extras } = useContext(DashboardSlots);
  return extras ? <>{extras}</> : null;
}

function Shell({
  title,
  line,
  actions,
  children,
}: {
  title: string;
  line?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-navy-900">{title}</h1>
          {line ? <p className="mt-1 text-sm text-gray-500">{line}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </header>
      <DashboardTop />
      {children}
      <DashboardExtras />
      <MyItemsStrip />
    </div>
  );
}

/** Everyone is also an employee: a slim reminder of their own equipment. */
function MyItemsStrip() {
  const { user } = useSession();
  const assets = useQuery({
    // Exactly what this person holds (not the first page of everything they can see).
    queryKey: ['my-assets', user?.id],
    queryFn: ({ signal }) =>
      api<{ items: Asset[] }>(`/assets?holderId=${encodeURIComponent(user?.id ?? '')}&limit=100`, {
        signal,
      }),
    enabled: !!user?.id,
  });
  const mine = (assets.data?.items ?? []).filter((a) => a.currentAssignment?.userId === user?.id);
  const toConfirm = mine.filter((a) => a.currentAssignment?.acknowledgement === 'PENDING').length;
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-5 py-3 text-sm">
      <span className="text-gray-600">
        <span className="font-medium text-gray-900">Your own equipment:</span> {mine.length} with
        you
        {toConfirm ? (
          <span className="ml-2 font-medium text-yellow-800">· {toConfirm} to confirm</span>
        ) : null}
      </span>
      <span className="flex gap-2">
        <Link to="/my-assets" className={buttonClass('secondary', 'sm')}>
          My assets
        </Link>
        <Link to="/tickets/new" className={buttonClass('ghost', 'sm')}>
          Report a problem
        </Link>
      </span>
    </section>
  );
}

function AttentionLink({ label, count, to }: { label: string; count: number | null; to: string }) {
  return (
    <li>
      <Link
        to={to}
        className="flex items-center gap-3 py-2 text-sm no-underline hover:text-navy-700"
      >
        <span className="flex-1 text-gray-700">{label}</span>
        <span className={`tabular-nums font-semibold ${count ? 'text-red-700' : 'text-gray-500'}`}>
          {count == null ? '—' : plain(count)}
        </span>
        <span aria-hidden="true" className="text-gray-400">
          ›
        </span>
      </Link>
    </li>
  );
}

interface FinanceItem {
  id: string;
  assetCode: string;
  description: string;
  teamCode: string;
  missingCost: boolean;
  missingInvoice: boolean;
  financeRejectionReason: string | null;
  createdAt: string;
}
type Page<T> = { items: T[]; nextCursor: string | null };
interface FinanceQueueSummary {
  pending: number;
  rejected: number;
  blockers: { noCost: number; noInvoice: number; readingInvoice: number; manualEntry: number };
  pendingValue: number;
  oldestWaitDays: number | null;
}

export function FinanceDashboard() {
  const pending = useQuery({
    queryKey: ['finance-dash', 'PENDING'],
    queryFn: ({ signal }) =>
      api<Page<FinanceItem>>('/finance/queue?status=PENDING&limit=50', { signal }),
  });
  const rejected = useQuery({
    queryKey: ['finance-dash', 'REJECTED'],
    queryFn: ({ signal }) =>
      api<Page<FinanceItem>>('/finance/queue?status=REJECTED&limit=50', { signal }),
  });
  const queueSummary = useQuery({
    queryKey: ['finance-dash', 'queue-summary'],
    queryFn: ({ signal }) => api<FinanceQueueSummary>('/finance/summary', { signal }),
    refetchInterval: 30000,
  });
  const fy = currentFy(new Date());
  const books = useQuery({
    queryKey: ['finance-dash', 'books', fy],
    queryFn: ({ signal }) =>
      api<FinanceSummary>(`/finance-dashboard/summary${financeQuery({ fy })}`, { signal }),
  });
  const subscriptionInvoices = useQuery({
    queryKey: ['finance-dash', 'subscription-invoices'],
    queryFn: ({ signal }) =>
      api<{ items: unknown[] }>('/finance/subscription-invoices?status=PENDING', { signal }),
  });
  const missingSubscriptionInvoices = useQuery({
    queryKey: ['finance-dash', 'missing-subscription-invoices'],
    queryFn: ({ signal }) =>
      api<{ items: { missing: unknown[] }[] }>('/finance/subscription-invoices/missing', {
        signal,
      }),
  });
  const waiting = pending.data?.items ?? [];
  const missingCost =
    queueSummary.data?.blockers.noCost ?? waiting.filter((i) => i.missingCost).length;
  const noInvoice =
    queueSummary.data?.blockers.noInvoice ?? waiting.filter((i) => i.missingInvoice).length;
  const pendingSubscriptionCount = subscriptionInvoices.data?.items.length ?? 0;
  const missingPeriods = (missingSubscriptionInvoices.data?.items ?? []).reduce(
    (n, s) => n + s.missing.length,
    0,
  );
  const bookGaps = books.data?.notIncluded.COMPANIES.count ?? 0;
  const pendingAssets = queueSummary.data?.pending ?? waiting.length;
  const rejectedAssets = queueSummary.data?.rejected ?? rejected.data?.items.length ?? 0;
  const attentionReady =
    !queueSummary.isPending &&
    !subscriptionInvoices.isPending &&
    !missingSubscriptionInvoices.isPending &&
    !books.isPending;
  const needsAttention =
    pendingAssets > 0 ||
    pendingSubscriptionCount > 0 ||
    missingPeriods > 0 ||
    bookGaps > 0 ||
    (books.data?.openingMissingBlocks.length ?? 0) > 0;

  return (
    <Shell
      title="Finance"
      line={summaryLine([
        { label: 'waiting for your review', count: pendingAssets },
        { label: 'without a cost', count: missingCost },
        { label: 'sent back to teams', count: rejectedAssets },
      ])}
      actions={
        <>
          <Link to={depreciationHref()} className={buttonClass('secondary')}>
            Depreciation report
          </Link>
          <Link to="/finance" className={buttonClass()}>
            Review queue
          </Link>
        </>
      }
    >
      <ErrorNotice
        error={
          pending.error ??
          rejected.error ??
          queueSummary.error ??
          books.error ??
          subscriptionInvoices.error ??
          missingSubscriptionInvoices.error
        }
        retry={() => {
          void pending.refetch();
          void rejected.refetch();
          void queueSummary.refetch();
          void books.refetch();
          void subscriptionInvoices.refetch();
          void missingSubscriptionInvoices.refetch();
        }}
      />
      {pending.isPending ? (
        <Loading label="Loading Finance…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile
              label="Waiting for review"
              value={plain(pendingAssets)}
              detail="New and corrected assets"
              to="/finance"
            />
            <StatTile
              label="Missing cost"
              value={plain(missingCost)}
              detail={`${noInvoice} without an invoice`}
              to="/finance"
            />
            <StatTile
              label="Pending asset value"
              value={inrShort(queueSummary.data?.pendingValue ?? 0)}
              detail="Value awaiting Finance decision"
              to="/finance"
            />
            <StatTile
              label="Subscription invoices waiting"
              value={subscriptionInvoices.data ? plain(pendingSubscriptionCount) : '—'}
              detail="Approval needed"
              to="/finance"
            />
          </div>
          <Card title="Finance attention" action={viewLink('/finance', 'Open review queue')}>
            <p className="mb-2 text-sm text-gray-600">
              {!attentionReady
                ? 'Loading current queues…'
                : needsAttention
                  ? 'These queues and book checks need follow-up.'
                  : 'No outstanding Finance actions.'}
            </p>
            <ul className="divide-y divide-gray-100">
              <AttentionLink
                label="Asset reviews waiting"
                count={queueSummary.data ? pendingAssets : null}
                to="/finance"
              />
              <AttentionLink
                label="Pending assets missing cost"
                count={queueSummary.data ? missingCost : null}
                to="/finance"
              />
              <AttentionLink
                label="Subscription invoices awaiting approval"
                count={subscriptionInvoices.data ? pendingSubscriptionCount : null}
                to="/finance"
              />
              <AttentionLink
                label="Subscription billing periods missing"
                count={missingSubscriptionInvoices.data ? missingPeriods : null}
                to="/finance"
              />
              <AttentionLink
                label="Assets excluded from Schedule II totals"
                count={books.data ? bookGaps : null}
                to={depreciationHref({ tab: 'gaps' })}
              />
              <AttentionLink
                label="Income Tax blocks missing opening WDV"
                count={books.data ? books.data.openingMissingBlocks.length : null}
                to="/depreciation/settings"
              />
            </ul>
          </Card>
          <div className="grid gap-6 lg:grid-cols-5">
            <Card
              title="Review queue"
              className="lg:col-span-3"
              action={viewLink('/finance', 'Open queue')}
            >
              {waiting.length ? (
                <ul className="divide-y divide-gray-100">
                  {waiting.slice(0, 8).map((i) => (
                    <li key={i.id} className="flex items-center gap-3 py-2.5">
                      <AssetPicture assetId={i.id} size={32} />
                      <div className="min-w-0 flex-1">
                        <Link
                          to="/finance"
                          className="text-sm font-medium text-navy-700 no-underline hover:underline"
                        >
                          {i.assetCode}
                        </Link>
                        <span className="block truncate text-xs text-gray-500">
                          {i.teamCode} · {i.description}
                        </span>
                      </div>
                      {i.missingInvoice ? (
                        <Badge value="PENDING" label="No invoice" />
                      ) : i.missingCost ? (
                        <Badge value="PENDING" label="No cost" />
                      ) : (
                        <Badge value="OPEN" label="Ready" />
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyChart>Nothing waiting for review</EmptyChart>
              )}
            </Card>
            <Card title="Sent back to teams" className="lg:col-span-2">
              {rejected.data?.items.length ? (
                <ul className="divide-y divide-gray-100">
                  {rejected.data.items.slice(0, 6).map((i) => (
                    <li key={i.id} className="py-2.5 text-sm">
                      <span className="font-medium text-gray-900">{i.assetCode}</span>
                      <span className="text-xs text-gray-500"> · {i.teamCode}</span>
                      {i.financeRejectionReason ? (
                        <p className="mt-0.5 line-clamp-2 text-xs text-gray-600">
                          “{i.financeRejectionReason}”
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyChart>Nothing waiting on a team’s correction</EmptyChart>
              )}
            </Card>
          </div>
        </>
      )}
    </Shell>
  );
}

/** Read-only financial summary for roles allowed to view the organization dashboard. */
export function FinanceOverviewCard({ fy: selectedFy }: { fy?: number } = {}) {
  const fy = selectedFy ?? currentFy(new Date());
  const books = useQuery({
    queryKey: ['finance-overview', fy],
    queryFn: ({ signal }) =>
      api<FinanceSummary>(`/finance-dashboard/summary${financeQuery({ fy })}`, { signal }),
  });
  const s = books.data;
  return (
    <Card
      title={`Finance · ${fyLabel(fy)}`}
      action={viewLink(depreciationHref({ fy }), 'Open depreciation')}
    >
      {books.isError ? (
        <ErrorNotice error={books.error} retry={() => void books.refetch()} />
      ) : !s ? (
        <Loading label="Loading financial summary…" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile
              label="Schedule II book value"
              value={financeMoney(s.companies.bookValue)}
              detail={`${plain(s.companies.assets)} assets counted`}
            />
            <StatTile
              label="Schedule II depreciation"
              value={financeMoney(s.companies.charge)}
              detail="Selected financial year"
            />
            <StatTile
              label="Income Tax closing WDV"
              value={financeMoney(s.incomeTax.bookValue)}
              detail="Block basis; asset values are illustrative"
            />
            <StatTile
              label="Cost excluded for data gaps"
              value={financeMoney(s.notIncluded.COMPANIES.cost)}
              detail={`${plain(s.notIncluded.COMPANIES.count)} assets`}
            />
          </div>
        </>
      )}
    </Card>
  );
}

export function StoreDashboard() {
  const stores = useQuery({
    queryKey: ['store-dash', 'locations'],
    queryFn: ({ signal }) =>
      api<{
        items: {
          id: string;
          code: string;
          name: string;
          inStoreCount: number;
          assetCount: number;
          purchaseValue: number;
        }[];
      }>('/store', { signal }),
  });
  const activity = useQuery({
    queryKey: ['store-dash', 'activity'],
    queryFn: ({ signal }) =>
      api<{
        items: {
          id: string;
          occurredAt: string;
          action: string;
          assetCode: string;
          actorName: string;
          locationName: string | null;
        }[];
      }>('/store/activity', { signal }),
  });
  const ready = useQuery({
    queryKey: ['store-dash', 'ready'],
    queryFn: ({ signal }) =>
      api<{ items: Asset[] }>(`/assets?status=${encodeURIComponent('Ready to Assign')}&limit=50`, {
        signal,
      }),
  });
  const items = stores.data?.items ?? [];
  const inStore = items.reduce((s, l) => s + l.inStoreCount, 0);
  const value = items.reduce((s, l) => s + l.purchaseValue, 0);
  const label: Record<string, string> = {
    ASSET_RECEIVED: 'Received into store',
    ASSET_ISSUED: 'Issued to a person',
    STORE_RETURN_RECEIVED: 'Return received',
  };
  return (
    <Shell
      title="Store"
      line={summaryLine([
        { label: 'items in store', count: inStore },
        { label: 'ready to assign', count: ready.data?.items.length ?? 0 },
      ])}
      actions={
        <Link to="/store" className={buttonClass()}>
          Open store
        </Link>
      }
    >
      <ErrorNotice error={stores.error ?? activity.error} />
      {stores.isPending ? (
        <Loading label="Loading store…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile
              label="In store"
              value={plain(inStore)}
              detail="Across all stores and racks"
              to="/store"
            />
            <StatTile
              label="Ready to assign"
              value={plain(ready.data?.items.length ?? 0)}
              detail="Prepared for hand-over"
              to="/assets?status=Ready%20to%20Assign"
            />
            <StatTile
              label="Store locations"
              value={plain(items.length)}
              detail="Stores and racks"
              to="/locations"
            />
            <StatTile label="Value in store" value={inrShort(value)} detail="Purchase cost" />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Items per store" action={viewLink('/store')}>
              <BarList
                valueLabel="In store"
                empty="No store locations yet"
                items={items.map((l) => ({
                  label: l.name || l.code,
                  value: l.inStoreCount,
                  note: l.purchaseValue ? inrShort(l.purchaseValue) : undefined,
                }))}
              />
            </Card>
            <Card title="Recent store activity">
              {activity.data?.items.length ? (
                <ul className="divide-y divide-gray-100">
                  {activity.data.items.slice(0, 8).map((a) => (
                    <li key={a.id} className="flex items-center gap-3 py-2.5 text-sm">
                      <span className="font-medium text-navy-700">{a.assetCode}</span>
                      <span className="flex-1 truncate text-gray-700">
                        {label[a.action] ?? a.action}
                        {a.locationName ? ` · ${a.locationName}` : ''}
                      </span>
                      <span className="text-xs whitespace-nowrap text-gray-500">
                        {displayDate(a.occurredAt)}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyChart>No store activity yet</EmptyChart>
              )}
            </Card>
          </div>
        </>
      )}
    </Shell>
  );
}

interface Cycle {
  id: string;
  cycleId: string;
  locationName: string;
  status: string;
  startedAt: string;
  totalItems: number;
  verifiedItems: number;
  notFoundItems: number;
  wrongPlaceItems: number;
}
export function AuditorDashboard() {
  const cycles = useQuery({
    queryKey: ['verification-cycles'],
    queryFn: ({ signal }) => api<{ items: Cycle[] }>('/verification/cycles', { signal }),
  });
  const all = cycles.data?.items ?? [];
  const open = all.filter((c) => c.status !== 'COMPLETED');
  const sum = (k: keyof Cycle) => open.reduce((s, c) => s + Number(c[k] ?? 0), 0);
  const toVerify =
    sum('totalItems') - sum('verifiedItems') - sum('notFoundItems') - sum('wrongPlaceItems');
  return (
    <Shell
      title="Verification"
      line={summaryLine([
        { label: 'cycles open', count: open.length },
        { label: 'items still to check', count: Math.max(0, toVerify) },
      ])}
      actions={
        <Link to="/verification" className={buttonClass()}>
          Start or continue a cycle
        </Link>
      }
    >
      <ErrorNotice error={cycles.error} />
      {cycles.isPending ? (
        <Loading label="Loading verification…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile
              label="To verify"
              value={plain(Math.max(0, toVerify))}
              detail="In open cycles"
              to="/verification"
            />
            <StatTile
              label="Verified"
              value={plain(sum('verifiedItems'))}
              detail="Found in place"
              to="/verification"
            />
            <StatTile
              label="Not found"
              value={plain(sum('notFoundItems'))}
              detail="Need follow-up"
              to="/verification"
            />
            <StatTile
              label="Wrong place"
              value={plain(sum('wrongPlaceItems'))}
              detail="Found elsewhere"
              to="/verification"
            />
          </div>
          <Card title="Verification cycles" action={viewLink('/verification')}>
            {all.length ? (
              <ul className="divide-y divide-gray-100">
                {all.slice(0, 8).map((c) => {
                  const done = c.verifiedItems + c.notFoundItems + c.wrongPlaceItems;
                  const pct = c.totalItems ? Math.round((done / c.totalItems) * 100) : 0;
                  return (
                    <li key={c.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-gray-900">{c.locationName}</span>
                        <span className="text-xs text-gray-500">
                          {' '}
                          · {c.cycleId} · started {displayDate(c.startedAt)}
                        </span>
                        <span className="mt-1.5 block h-2.5 rounded-[4px] bg-gray-100">
                          <span
                            className="block h-2.5 rounded-[4px] bg-chart-1"
                            style={{ width: `${pct}%` }}
                          />
                        </span>
                      </div>
                      <span className="w-20 text-right text-xs text-gray-500 tabular-nums">
                        {done}/{c.totalItems}
                      </span>
                      <Badge
                        value={c.status === 'COMPLETED' ? 'COMPLETED' : 'IN_PROGRESS'}
                        label={c.status.toLowerCase().replace('_', ' ')}
                      />
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyChart>No verification cycles yet</EmptyChart>
            )}
          </Card>
        </>
      )}
    </Shell>
  );
}

export function InsurerDashboard() {
  // Counts come from the server summary, so this stays quick on a large register.
  const summary = useCareSummary('insurance');
  const locations = useQuery({
    queryKey: ['insurer-dash', 'locations'],
    queryFn: ({ signal }) =>
      api<{
        items: {
          id: string;
          name: string;
          code: string;
          assetCount: number;
          totalPurchasePrice: number;
        }[];
      }>('/insurance/locations', { signal }),
  });
  const s = summary.data;
  const c = s?.insurance;
  const insured = (c?.active ?? 0) + (c?.due30 ?? 0) + (c?.due90 ?? 0);
  const total = s?.value?.total ?? 0;
  return (
    <Shell
      title="Insurance"
      line={`${plain(insured)} of ${plain(s?.total ?? 0)} assets covered, purchase value ${formatInr(total)}.`}
      actions={
        <Link to="/insurance" className={buttonClass()}>
          Insurance view
        </Link>
      }
    >
      <ErrorNotice error={summary.error ?? locations.error} />
      {summary.isPending ? (
        <Loading label="Loading insurance…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile
              label="Insured assets"
              value={plain(insured)}
              detail={`${plain(c?.due30 ?? 0)} renew within 30 days`}
              to="/insurance?show=active"
            />
            <StatTile
              label="Total purchase value"
              value={inrShort(total)}
              detail={
                s?.value ? `${inrShort(s.value.atRisk)} without cover` : 'Sum of purchase cost'
              }
              to="/insurance"
            />
            <StatTile
              label="Not insured"
              value={plain((c?.missing ?? 0) + (c?.expired ?? 0))}
              detail="Missing or expired cover"
              to="/insurance?show=missing"
            />
            <StatTile
              label="Repaired assets"
              value={plain(s?.repairedAssets ?? 0)}
              detail="With repair history"
              to="/insurance"
            />
          </div>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Value by location" action={viewLink('/insurance')}>
              <BarList
                valueLabel="Value"
                format={inrShort}
                empty="No location totals yet"
                items={(locations.data?.items ?? []).map((l) => ({
                  label: l.name || l.code,
                  value: l.totalPurchasePrice,
                  note: `${l.assetCount} assets`,
                }))}
              />
            </Card>
            <Card title="Cover status" action={viewLink('/insurance')}>
              <BarList
                valueLabel="Assets"
                empty="No assets in view"
                items={[
                  { label: 'Insured', value: c?.active ?? 0, to: '/insurance?show=active' },
                  {
                    label: 'Renew within 30 days',
                    value: c?.due30 ?? 0,
                    to: '/insurance?show=due30',
                  },
                  {
                    label: 'Renew in 31–90 days',
                    value: c?.due90 ?? 0,
                    to: '/insurance?show=due90',
                  },
                  { label: 'Cover expired', value: c?.expired ?? 0, to: '/insurance?show=expired' },
                  { label: 'Not insured', value: c?.missing ?? 0, to: '/insurance?show=missing' },
                ]}
              />
            </Card>
          </div>
        </>
      )}
    </Shell>
  );
}
export function ProcurementDashboard() {
  const toBuy = useQuery({
    queryKey: ['procurement-dash', 'to-buy'],
    queryFn: ({ signal }) =>
      api<{
        items: {
          id: string;
          assetTypeCode: string;
          categoryCode: string;
          quantity: number;
          teamCode: string | null;
          requestNumber: number;
          neededBy: string | null;
          decidedAt: string;
          requesterName: string;
        }[];
      }>('/requests/to-buy', { signal }),
  });
  const purchases = useQuery({
    queryKey: ['procurement-dash', 'purchases'],
    queryFn: ({ signal }) =>
      api<{
        items: {
          id: string;
          purchaseCode: string;
          supplier: string;
          purchaseDate: string;
          quantity: number;
          amount: number;
        }[];
      }>('/procurement', { signal }),
  });
  const lines = toBuy.data?.items ?? [];
  const units = lines.reduce((s, l) => s + l.quantity, 0);
  const monthStart = new Date();
  monthStart.setDate(1);
  const thisMonth = (purchases.data?.items ?? []).filter(
    (p) => new Date(p.purchaseDate) >= monthStart,
  );
  const spentThisMonth = thisMonth.reduce((s, p) => s + Number(p.amount || 0), 0);
  return (
    <Shell
      title="Procurement"
      line={summaryLine([{ label: 'approved items to buy', count: lines.length }])}
      actions={
        <Link to="/procurement" className={buttonClass()}>
          Record a purchase
        </Link>
      }
    >
      <ErrorNotice error={toBuy.error ?? purchases.error} />
      {toBuy.isPending ? (
        <Loading label="Loading procurement…" />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile
              label="To buy"
              value={plain(lines.length)}
              detail={`${units} units approved`}
            />
            <StatTile
              label="Purchases this month"
              value={plain(thisMonth.length)}
              detail="Recorded"
              to="/procurement"
            />
            <StatTile
              label="Spent this month"
              value={inrShort(spentThisMonth)}
              detail="Recorded amount"
              to="/procurement"
            />
            <StatTile
              label="All purchases"
              value={plain(purchases.data?.items.length ?? 0)}
              detail="On record"
              to="/procurement"
            />
          </div>
          <div className="grid gap-6 lg:grid-cols-5">
            <Card title="Approved requests to buy" className="lg:col-span-3">
              {lines.length ? (
                <ul className="divide-y divide-gray-100">
                  {lines.slice(0, 10).map((l) => (
                    <li key={l.id} className="flex flex-wrap items-center gap-3 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-gray-900">
                          {l.quantity} × {l.assetTypeCode}
                        </span>
                        <span className="block text-xs text-gray-500">
                          Request #{l.requestNumber} · {l.requesterName}
                          {l.teamCode ? ` · for ${l.teamCode}` : ''}
                        </span>
                      </div>
                      <span className="text-xs text-gray-500">
                        {l.neededBy
                          ? `Needed by ${displayDate(l.neededBy)}`
                          : `Approved ${displayDate(l.decidedAt)}`}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyChart>Nothing approved is waiting to be bought</EmptyChart>
              )}
            </Card>
            <Card
              title="Recent purchases"
              className="lg:col-span-2"
              action={viewLink('/procurement')}
            >
              {purchases.data?.items.length ? (
                <ul className="divide-y divide-gray-100">
                  {purchases.data.items.slice(0, 6).map((p) => (
                    <li key={p.id} className="flex items-center gap-3 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <span className="font-medium text-gray-900">{p.supplier}</span>
                        <span className="block text-xs text-gray-500">
                          {p.purchaseCode} · {displayDate(p.purchaseDate)}
                        </span>
                      </div>
                      <span className="text-sm text-gray-900 tabular-nums">
                        {formatInr(Number(p.amount))}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyChart>No purchases recorded yet</EmptyChart>
              )}
            </Card>
          </div>
        </>
      )}
    </Shell>
  );
}

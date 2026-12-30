import { useEffect, useMemo, useRef, useState, useId, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { formatInr } from '../admin-insights';
import { useAction } from '../hooks';
import { can, useSession } from '../session';
import type { AssignablePerson, User } from '../types';
import { LeaveFormLink, useLeaveForm } from './leave-form';
import { Card, ColumnChart, DonutChart, EmptyChart, FoldedCharts, StatTile } from './charts';
import { PersonPicker } from './PersonPicker';
import { SubscriptionInvoicesPanel } from './SubscriptionInvoices';
import { SupplierLink, VendorNameInput } from './Vendors';
import { addBillingMonths } from '../subscription-dates';
import { ColumnFilter, ColumnsMenu, FilterChips, FiltersButton, SortMenu, fromList, toList, type FilterGroup } from './ColumnFilter';
import { useReferences } from './References';
import {
  Avatar,
  Checkbox,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  PersonChip,
  Select,
  backLinkClass,
  buttonClass,
  cx,
  displayDate,
  inputClass,
  tableClass,
  tableWrapClass,
  useReasonDialog,
  useRowOpen,
} from './ui';
import { DatePicker } from './DatePicker';

/* ------------------------------------------------------------- access */

export const IT_TEAM_ID = '00000000-0000-4000-8000-000000000001';
/** Only the IT team (any level) and Super Admin add, change or assign subscriptions. */
export function canManageSubscriptions(user: User | undefined) {
  return !!user && (user.roles.includes('SUPER_ADMIN') || (user.teams ?? []).some((t) => t.teamId === IT_TEAM_ID));
}
/** Leadership, Finance and auditors may look; everyone else sees only their own. */
export function canViewSubscriptions(user: User | undefined) {
  return canManageSubscriptions(user) || can(user, 'report.view') || can(user, 'asset.finance_edit');
}

/* -------------------------------------------------------------- types */

type Cycle = 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY' | 'ONE_TIME' | 'FREE';
type Status = 'TRIAL' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED';
type Audience = 'PEOPLE' | 'DEPARTMENT' | 'ORGANISATION';
const AUDIENCE_LABEL: Record<Audience, string> = { PEOPLE: 'Specific people', DEPARTMENT: 'A department', ORGANISATION: 'Everyone' };
interface Holder {
  userId: string;
  name: string;
  hasPhoto: boolean;
}
interface Subscription {
  id: string;
  code: string;
  name: string;
  vendor: string | null;
  category: string;
  plan: string | null;
  billingCycle: Cycle;
  cost: number | null;
  monthlyCost: number | null;
  /** The same in rupees at today's rate (null when no rate is known). */
  costInr?: number | null;
  monthlyCostInr?: number | null;
  currency: string;
  seatsTotal: number | null;
  seatsUsed: number;
  startDate: string | null;
  renewalDate: string | null;
  daysToRenewal: number | null;
  autoRenew: boolean;
  status: Status;
  accountEmail: string | null;
  website: string | null;
  paymentMethod: string | null;
  departmentId: string | null;
  departmentIds?: string[];
  departmentNames?: string[];
  department: string | null;
  audience: Audience;
  logoVersion: number | null;
  notes: string | null;
  /** Who answers for the plan and gets its renewal reminders. */
  responsible?: { userId: string; name: string; hasPhoto: boolean } | null;
  /** The logins (no passwords: read one with GET /subscriptions/:id/logins/:loginId). */
  logins?: SubscriptionLogin[];
  holders: Holder[];
  version: number;
}
interface SubscriptionPerson {
  assignmentId: string;
  userId: string;
  name: string;
  email: string;
  designation: string | null;
  department: string | null;
  left: boolean;
  hasPhoto: boolean;
  assignedAt: string;
  note: string | null;
  assignedBy: string | null;
  endedAt: string | null;
  endNote: string | null;
  endedBy: string | null;
}
interface SubscriptionLogin {
  id: string;
  label: string | null;
  username: string | null;
  hasPassword: boolean;
  /** Kept for one person; null = for everyone who uses it. */
  userId: string | null;
  userName: string | null;
}
interface SubscriptionDetailData extends Subscription {
  people: SubscriptionPerson[];
  history: SubscriptionPerson[];
  canManage: boolean;
  /** MANAGE: IT team; VIEW: leadership, Finance, auditors; RESPONSIBLE / USER: read-only for them. */
  access?: 'MANAGE' | 'VIEW' | 'RESPONSIBLE' | 'USER';
  /** IT team, Finance, auditors and Super Admin: the Invoices panel (the API checks the same). */
  canViewInvoices?: boolean;
  lockedFields?: string[];
}
export interface SubscriptionSummary {
  live: number;
  trials: number;
  monthlySpend: number | null; // null when Field permissions hide cost
  yearlySpend: number | null;
  renewalsDue30: number;
  renewalsPassed: number;
  seatsTotal: number;
  seatsUsed: number;
  peopleCount: number | null; // null when Field permissions hide people
  withFreeSeats: number;
  rates: { asOf: string | null; stale: boolean; unconverted: number };
  byCategory: { label: string; count: number; monthly: number }[];
  months: { month: string; renewals: number; cost: number }[];
  upcoming: { id: string; name: string; vendor: string | null; renewalDate: string; days: number; cost: number | null; costInr: number | null; currency: string; autoRenew: boolean }[];
  topPeople: { userId: string; name: string; hasPhoto: boolean; count: number; monthlyShare: number | null }[];
}

const CYCLE_LABEL: Record<Cycle, string> = {
  MONTHLY: 'Monthly',
  QUARTERLY: 'Every 3 months',
  HALF_YEARLY: 'Every 6 months',
  YEARLY: 'Yearly',
  ONE_TIME: 'One-time',
  FREE: 'Free',
};
const STATUS_LABEL: Record<Status, string> = { TRIAL: 'Trial', ACTIVE: 'Active', CANCELLED: 'Cancelled', EXPIRED: 'Expired' };
const STATUS_TONE: Record<Status, string> = {
  ACTIVE: 'bg-sky-50 text-sky-800 ring-sky-100',
  TRIAL: 'bg-yellow-50 text-yellow-800 ring-yellow-200',
  CANCELLED: 'bg-gray-100 text-gray-600 ring-gray-200',
  EXPIRED: 'bg-red-50 text-red-700 ring-red-100',
};
const dash = <span className="text-gray-400">—</span>;
const money = (n: number | null | undefined, currency = 'INR') =>
  n == null ? '—' : currency === 'INR' ? formatInr(n) : `${currency} ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** Amount in its own currency, with today's rupee value underneath for foreign currencies. */
function MoneyCell({ amount, currency, inr, sub }: { amount: number | null; currency: string; inr?: number | null; sub?: string }) {
  return (
    <>
      <span className="block whitespace-nowrap tabular-nums text-gray-900">{money(amount, currency)}</span>
      {currency !== 'INR' && amount != null ? (
        <span className="block whitespace-nowrap text-xs text-gray-500 tabular-nums">{inr != null ? `≈ ${formatInr(inr)}` : 'No rate today'}</span>
      ) : null}
      {sub ? <span className="text-xs text-gray-500">{sub}</span> : null}
    </>
  );
}

function StatusPill({ status }: { status: Status }) {
  return (
    <span className={cx('inline-flex rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ring-1 ring-inset', STATUS_TONE[status])}>
      {STATUS_LABEL[status]}
    </span>
  );
}

/** How far away a renewal is. A plan that renews by itself is never "late", so it stays calm. */
function renewalAway(days: number, autoRenew: boolean) {
  const count = `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'}`;
  if (days < 0)
    return autoRenew
      ? { text: `Was due ${count} ago`, tone: 'text-gray-500' }
      : { text: `Passed ${count} ago`, tone: 'font-medium text-red-700' };
  return {
    text: days === 0 ? 'Today' : `In ${count}`,
    tone: days <= 30 ? 'font-medium text-yellow-800' : 'text-gray-500',
  };
}
/** The vendor, when it says more than the subscription's own name does. */
const otherVendor = (s: { name: string; vendor: string | null }) =>
  s.vendor && s.vendor.trim().toLowerCase() !== s.name.trim().toLowerCase() ? s.vendor : null;

/** Renewal date plus how far away it is. */
function RenewalCell({ s }: { s: Pick<Subscription, 'renewalDate' | 'daysToRenewal' | 'status' | 'autoRenew'> }) {
  if (!s.renewalDate) return <span className="text-gray-400">No date</span>;
  const live = s.status === 'ACTIVE' || s.status === 'TRIAL';
  const away = renewalAway(s.daysToRenewal ?? 0, s.autoRenew);
  return (
    <div className="flex flex-col">
      <span className="whitespace-nowrap text-gray-800">{displayDate(s.renewalDate)}</span>
      {live ? (
        <>
          <span className={cx('text-xs whitespace-nowrap', away.tone)}>{away.text}</span>
          {s.autoRenew ? <span className="text-xs whitespace-nowrap text-gray-500">Renews by itself</span> : null}
        </>
      ) : null}
    </div>
  );
}

function SeatsCell({ s }: { s: Pick<Subscription, 'seatsTotal' | 'seatsUsed'> }) {
  if (s.seatsTotal == null) return <span className="text-gray-700">{s.seatsUsed} <span className="text-xs text-gray-400">· no limit</span></span>;
  const pct = Math.min(100, Math.round((s.seatsUsed / s.seatsTotal) * 100));
  // A full plan is normal; only more people than seats is a problem.
  const over = s.seatsUsed - s.seatsTotal;
  return (
    <div className="min-w-24">
      <span className="text-sm text-gray-800 tabular-nums">
        {s.seatsUsed} / {s.seatsTotal}
        {over > 0 ? <span className="ml-1 text-xs font-medium text-red-700">{over} over</span> : null}
      </span>
      <span className="mt-1 block h-1 max-w-24 rounded-full bg-gray-100">
        <span
          data-grow="x"
          className={cx('block h-1 origin-left rounded-full', over > 0 ? 'bg-red-600' : 'bg-navy-300')}
          style={{ width: `${pct}%` }}
        />
      </span>
    </div>
  );
}

/* --------------------------------------------------------------- list */

/** Columns the subscription list can show; the subscription column (logo, name) is always on. */
const subscriptionColumns = [
  { key: 'type', label: 'Type' },
  { key: 'vendor', label: 'Vendor' },
  { key: 'plan', label: 'Plan' },
  { key: 'audience', label: 'For' },
  { key: 'people', label: 'People' },
  { key: 'seats', label: 'Seats' },
  { key: 'cost', label: 'Cost' },
  { key: 'monthly', label: 'Per month' },
  { key: 'billing', label: 'Billing' },
  { key: 'start', label: 'Started' },
  { key: 'renewal', label: 'Renewal' },
  { key: 'autoRenew', label: 'Auto-renew' },
  { key: 'status', label: 'Status' },
] as const;
type SubscriptionColumn = (typeof subscriptionColumns)[number]['key'];
const defaultSubscriptionColumns: SubscriptionColumn[] = ['type', 'audience', 'people', 'seats', 'cost', 'renewal', 'status'];
/** Header filters, kept in the URL as comma-separated lists. */
const FILTER_KEYS = ['type', 'vendor', 'audience', 'billing', 'renewal', 'status'] as const;
type FilterKey = (typeof FILTER_KEYS)[number];
const renewalBand = (s: Subscription) =>
  !s.renewalDate ? 'none' : (s.daysToRenewal ?? 0) < 0 ? 'passed' : (s.daysToRenewal ?? 0) <= 30 ? 'due30' : 'later';
const audienceKey = (s: Subscription) => (s.audience === 'DEPARTMENT' ? `DEPT:${s.department ?? ''}` : s.audience);

/** Vendor logo (fetched by the server from the website's domain), or initials on a tile. */
export function SubscriptionLogo({ s, size = 32 }: { s: Pick<Subscription, 'id' | 'name' | 'logoVersion'>; size?: number }) {
  const [failed, setFailed] = useState(false);
  const initials = s.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';
  const style = { width: size, height: size };
  return s.logoVersion != null && !failed ? (
    <img
      src={`/api/v1/subscriptions/${s.id}/logo?v=${s.logoVersion}`}
      alt=""
      loading="lazy"
      className="shrink-0 rounded-lg bg-white object-contain p-1 ring-1 ring-gray-200"
      style={style}
      onError={() => setFailed(true)}
    />
  ) : (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-lg bg-navy-50 text-xs font-semibold text-navy-700 ring-1 ring-navy-100"
      style={style}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

export function SubscriptionList() {
  const { user } = useSession();
  const openRow = useRowOpen();
  const manage = canManageSubscriptions(user);
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = params.get('q') ?? '';
  const sort = params.get('sort') ?? 'renewal';
  const sel = (key: FilterKey) => toList(params.get(key));
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  useEffect(() => {
    const timer = setTimeout(() => search.trim() !== q && update('q', search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);
  // The server searches (including the people using each one); filters and sort run here.
  const list = useQuery({
    queryKey: ['subscriptions', q],
    queryFn: ({ signal }) => api<{ items: Subscription[] }>(`/subscriptions${q ? `?q=${encodeURIComponent(q)}` : ''}`, { signal }),
    placeholderData: (previous) => previous,
  });
  const summary = useQuery({
    queryKey: ['subscriptions', 'summary'],
    queryFn: ({ signal }) => api<SubscriptionSummary>('/subscriptions/summary', { signal }),
  });
  const [columns, setColumns] = useState<SubscriptionColumn[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem('subscription-columns-v1') ?? 'null');
      return Array.isArray(saved)
        ? (saved.filter((k) => subscriptionColumns.some((c) => c.key === k)) as SubscriptionColumn[])
        : defaultSubscriptionColumns;
    } catch {
      return defaultSubscriptionColumns;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('subscription-columns-v1', JSON.stringify(columns));
    } catch {
      // Column choice still applies for this visit if storage is unavailable.
    }
  }, [columns]);
  const s = summary.data;
  const all = list.data?.items ?? [];
  const n = (v: number | undefined) => (v ?? 0).toLocaleString('en-IN');

  const distinct = (pick: (x: Subscription) => string | null, label?: (v: string) => string) =>
    [...new Set(all.map(pick).filter(Boolean) as string[])]
      .sort((a, b) => (label ? label(a) : a).localeCompare(label ? label(b) : b))
      .map((v) => ({ value: v, label: `${label ? label(v) : v} (${all.filter((x) => pick(x) === v).length})` }));
  const audienceLabel = (v: string) => (v.startsWith('DEPT:') ? `Department: ${v.slice(5)}` : AUDIENCE_LABEL[v as Audience]);
  const groups: FilterGroup[] = [
    { key: 'type', title: 'Type', options: distinct((x) => x.category), selected: sel('type') },
    { key: 'vendor', title: 'Vendor', options: distinct((x) => x.vendor), selected: sel('vendor') },
    { key: 'audience', title: 'For', options: distinct(audienceKey, audienceLabel), selected: sel('audience') },
    { key: 'billing', title: 'Billing', options: distinct((x) => x.billingCycle, (v) => CYCLE_LABEL[v as Cycle]), selected: sel('billing') },
    {
      key: 'renewal',
      title: 'Renewal',
      options: [
        { value: 'passed', label: 'Renewal date passed' },
        { value: 'due30', label: 'Renews within 30 days' },
        { value: 'later', label: 'Later' },
        { value: 'none', label: 'No renewal date' },
      ],
      selected: sel('renewal'),
    },
    { key: 'status', title: 'Status', options: distinct((x) => x.status, (v) => STATUS_LABEL[v as Status]), selected: sel('status') },
  ];
  const matches = (x: Subscription) => {
    const has = (key: FilterKey, value: string | null) => !sel(key).length || (value != null && sel(key).includes(value));
    return (
      has('type', x.category) &&
      has('vendor', x.vendor) &&
      has('audience', audienceKey(x)) &&
      has('billing', x.billingCycle) &&
      has('renewal', renewalBand(x)) &&
      has('status', x.status)
    );
  };
  const items = all.filter(matches).sort((a, b) => {
    const live = (x: Subscription) => (x.status === 'ACTIVE' || x.status === 'TRIAL' ? 0 : 1);
    if (sort === 'name') return a.name.localeCompare(b.name);
    if (sort === 'cost') return (b.monthlyCostInr ?? 0) - (a.monthlyCostInr ?? 0);
    if (sort === 'people') return b.seatsUsed - a.seatsUsed;
    // Default: live ones first, soonest renewal first, no date last.
    return live(a) - live(b) || (a.renewalDate ?? '9999').localeCompare(b.renewalDate ?? '9999') || a.name.localeCompare(b.name);
  });
  const setFilter = (key: string, values: string[]) => update(key, fromList(values));
  const applyFilters = (next: Record<string, string[]>) => {
    const p = new URLSearchParams(params);
    for (const [key, values] of Object.entries(next)) {
      if (values.length) p.set(key, fromList(values));
      else p.delete(key);
    }
    setParams(p, { replace: true });
  };
  const shown = subscriptionColumns.filter((c) => columns.includes(c.key));
  const filterFor: Partial<Record<SubscriptionColumn, FilterKey>> = {
    type: 'type',
    vendor: 'vendor',
    audience: 'audience',
    billing: 'billing',
    renewal: 'renewal',
    status: 'status',
  };
  const header = (key: SubscriptionColumn, label: string) => {
    const fk = filterFor[key];
    const group = fk ? groups.find((g) => g.key === fk) : undefined;
    const right = key === 'cost' || key === 'monthly';
    return (
      <th key={key} className={right ? 'text-right' : undefined}>
        <span className="inline-flex items-center gap-1">
          {label}
          {group ? <ColumnFilter title={label} options={group.options} selected={group.selected} onApply={(v) => setFilter(group.key, v)} /> : null}
        </span>
      </th>
    );
  };
  const cell = (sub: Subscription, key: SubscriptionColumn): ReactNode => {
    switch (key) {
      case 'type':
        return sub.category;
      case 'vendor':
        return sub.vendor ?? dash;
      case 'plan':
        return sub.plan ?? dash;
      case 'audience':
        return sub.audience === 'PEOPLE' ? (
          <span className="text-sm text-gray-700">Named people</span>
        ) : (
          <span className="text-sm text-gray-700">
            {sub.audience === 'ORGANISATION' ? 'Everyone' : (sub.department ?? '—')}
          </span>
        );
      case 'people':
        return sub.holders.length ? (
          <div className="flex items-center">
            <div className="flex -space-x-2">
              {sub.holders.slice(0, 4).map((h) => (
                <span key={h.userId} title={h.name} className="rounded-full ring-2 ring-white">
                  <AvatarSmall userId={h.userId} name={h.name} hasPhoto={h.hasPhoto} />
                </span>
              ))}
            </div>
            {sub.seatsUsed > 4 ? <span className="ml-2 text-xs text-gray-500">+{sub.seatsUsed - 4}</span> : null}
          </div>
        ) : (
          <span className="text-gray-400">{sub.audience === 'PEOPLE' ? 'Nobody yet' : '—'}</span>
        );
      case 'seats':
        return <SeatsCell s={sub} />;
      case 'cost':
        return <MoneyCell amount={sub.cost} currency={sub.currency} inr={sub.costInr} sub={CYCLE_LABEL[sub.billingCycle]} />;
      case 'monthly':
        return sub.monthlyCost ? <MoneyCell amount={sub.monthlyCost} currency={sub.currency} inr={sub.monthlyCostInr} /> : dash;
      case 'billing':
        return CYCLE_LABEL[sub.billingCycle];
      case 'start':
        return sub.startDate ? displayDate(sub.startDate) : dash;
      case 'renewal':
        return <RenewalCell s={sub} />;
      case 'autoRenew':
        return sub.autoRenew ? 'Yes' : 'No';
      case 'status':
        return <StatusPill status={sub.status} />;
    }
  };
  const filtering = FILTER_KEYS.some((k) => sel(k).length) || !!q;

  return (
    <>
      <PageTitle
        eyebrow="ASSETS"
        title="Subscriptions"
        description="Software, AI tools, cloud services and anything else paid for on a cycle, with who uses each one and when it renews."
        action={
          manage ? (
            <Link to="/subscriptions/new" className={cx(buttonClass(), 'max-[650px]:min-h-[44px]')}>
              Add subscription
            </Link>
          ) : undefined
        }
      />
      <ErrorNotice error={summary.error ?? list.error} retry={() => void list.refetch()} />
      {s ? (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <StatTile label="Active subscriptions" value={n(s.live)} detail={s.trials ? `${s.trials} on trial` : 'In use now'} to="/subscriptions" />
            <StatTile label="Monthly spend" value={s.monthlySpend == null ? '—' : formatInr(s.monthlySpend)} detail="Active plans, per month" />
            <StatTile label="Yearly spend" value={s.yearlySpend == null ? '—' : formatInr(s.yearlySpend)} detail="At today's plans" />
            <StatTile label="Renew in 30 days" value={n(s.renewalsDue30)} detail={s.renewalsPassed ? `${s.renewalsPassed} past the renewal date` : 'Plan ahead'} to="/subscriptions?renewal=due30" />
            <StatTile label="Seats used" value={s.seatsTotal ? `${n(s.seatsUsed)} / ${n(s.seatsTotal)}` : n(s.seatsUsed)} detail={s.withFreeSeats ? `${s.withFreeSeats} with free seats` : 'On plans with a seat limit'} />
            <StatTile label="People with access" value={s.peopleCount == null ? '—' : n(s.peopleCount)} detail="At least one subscription" />
          </div>
          <p className="mb-4 text-xs text-gray-500">
            Spend is in rupees, converting other currencies at today's exchange rate
            {s.rates.asOf ? ` (rates of ${displayDate(s.rates.asOf)})` : ''}.
            {s.rates.stale ? ' The rates service could not be reached, so the last saved rates are used.' : ''}
            {s.rates.unconverted ? ` ${s.rates.unconverted} plan${s.rates.unconverted === 1 ? '' : 's'} in a currency without a rate are left out.` : ''}
          </p>
          <Card title="Renewing soon" className="mb-5">
            {s.upcoming.length ? (
              <ul className="grid gap-x-8 gap-y-3 sm:grid-cols-2 xl:grid-cols-3">
                {s.upcoming.map((u) => (
                  <li key={u.id} className="flex min-w-0 items-center gap-3 text-sm">
                    <Link to={`/subscriptions/${u.id}`} className="min-w-0 flex-1 no-underline">
                      <span className="block truncate font-medium text-gray-900 hover:text-navy-700">{u.name}</span>
                      <span className="text-xs text-gray-500">
                        {otherVendor(u) ? `${otherVendor(u)} · ` : ''}{money(u.cost, u.currency)}{u.currency !== 'INR' && u.costInr != null ? ` (≈ ${formatInr(u.costInr)})` : ''}
                        {u.autoRenew ? ' · renews by itself' : ''}
                      </span>
                    </Link>
                    <span className={cx('text-xs whitespace-nowrap', renewalAway(u.days, u.autoRenew).tone)}>{renewalAway(u.days, u.autoRenew).text}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-gray-500">Nothing renews in the next 60 days.</p>
            )}
          </Card>
          {/* Open on a laptop; on a phone the list would otherwise start several screens down. */}
          <FoldedCharts storageKey="subscription-charts" defaultOpen={window.innerWidth > 650}>
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Monthly spend by type">
              <DonutChart
                valueLabel="Per month"
                labelHeader="Type"
                centerLabel="Per month"
                format={formatInr}
                empty="No active paid subscriptions"
                items={s.byCategory.map((c) => ({ label: c.label, value: c.monthly, to: `/subscriptions?type=${encodeURIComponent(c.label)}` }))}
              />
            </Card>
            <Card title="Renewals, next 12 months">
              <ColumnChart
                valueLabel="Renewal cost"
                labelHeader="Month"
                empty="No renewals in the next 12 months"
                format={formatInr}
                shortFormat={(v) => (v >= 1e5 ? `₹${(v / 1e5).toFixed(1)}L` : v >= 1e3 ? `₹${Math.round(v / 1e3)}k` : `₹${Math.round(v)}`)}
                items={s.months.map((m) => {
                  const label = new Date(m.month).toLocaleDateString('en-IN', { month: 'short' });
                  return { label, value: m.cost, detail: `${label}: ${m.renewals} renewal${m.renewals === 1 ? '' : 's'} · ${formatInr(m.cost)}` };
                })}
              />
            </Card>
          </div>
          </FoldedCharts>
        </>
      ) : null}

      <Panel title="All subscriptions" action={<span className="text-sm text-gray-500">{n(items.length)} of {n(all.length)} shown</span>}>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <input
            type="search"
            className={cx(inputClass, 'min-w-56 flex-1')}
            placeholder="Search name, vendor, plan or the person using it"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Search subscriptions"
          />
          <SortMenu
            value={sort}
            onChange={(value) => update('sort', value === 'renewal' ? '' : value)}
            options={[
              { value: 'renewal', label: 'Renewing soonest' },
              { value: 'name', label: 'Name (A–Z)' },
              { value: 'cost', label: 'Highest monthly cost' },
              { value: 'people', label: 'Most people' },
            ]}
          />
          <ColumnsMenu
            columns={subscriptionColumns}
            visible={columns}
            onChange={setColumns}
            defaults={defaultSubscriptionColumns}
            extra={1}
          />
          {/* Phones hide the table headers, so their filters live behind this button. */}
          <div className="md:hidden">
            <FiltersButton groups={groups} onApply={applyFilters} />
          </div>
        </div>
        <FilterChips
          groups={groups}
          onRemove={(key, value) => setFilter(key, sel(key as FilterKey).filter((v) => v !== value))}
          onClearAll={() => {
            const p = new URLSearchParams(params);
            FILTER_KEYS.forEach((k) => p.delete(k));
            setParams(p, { replace: true });
          }}
        />
        {list.isPending ? (
          <Loading />
        ) : items.length ? (
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Subscription</th>
                  {shown.map((c) => header(c.key, c.label))}
                </tr>
              </thead>
              <tbody>
                {items.map((sub) => (
                  <tr key={sub.id} {...openRow(`/subscriptions/${sub.id}`)}>
                    <td>
                      <div className="flex min-w-48 items-center gap-3">
                        <SubscriptionLogo s={sub} />
                        <div className="min-w-0">
                          <Link to={`/subscriptions/${sub.id}`} className="block truncate font-medium text-navy-700 no-underline hover:text-navy-500">
                            {sub.name}
                          </Link>
                          <span className="block truncate text-xs text-gray-500">
                            {otherVendor(sub) ? `${otherVendor(sub)} · ` : ''}
                            {sub.code}
                          </span>
                        </div>
                      </div>
                    </td>
                    {shown.map((c) => (
                      <td key={c.key} className={c.key === 'cost' || c.key === 'monthly' ? 'text-right' : undefined}>
                        {cell(sub, c.key)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title={filtering ? 'Nothing matches' : 'No subscriptions yet'}
            action={
              manage && !filtering ? (
                <Link to="/subscriptions/new" className={cx(buttonClass(), 'max-[650px]:min-h-[44px]')}>
                  Add the first subscription
                </Link>
              ) : undefined
            }
          >
            {filtering
              ? 'Try another filter or clear the search.'
              : 'Record software, AI tools and services here, then give them to the people who use them.'}
          </Empty>
        )}
      </Panel>
    </>
  );
}

/** Small Zoho photo (or initials) used in stacked lists. */
function AvatarSmall({ userId, name, hasPhoto }: Holder) {
  return <Avatar userId={userId} name={name} hasPhoto={hasPhoto} size={28} />;
}

/* --------------------------------------------------------------- form */

interface FormState {
  name: string;
  vendor: string;
  category: string;
  plan: string;
  billingCycle: Cycle;
  cost: string;
  currency: string;
  seatsTotal: string;
  startDate: string;
  renewalDate: string;
  autoRenew: boolean;
  status: Status;
  accountEmail: string;
  website: string;
  paymentMethod: string;
  departmentIds: string[];
  audience: Audience;
  notes: string;
}
/** One login row on the form. The password is typed only to set or change it; empty keeps the saved one. */
interface LoginForm {
  key: string;
  id?: string;
  label: string;
  username: string;
  password: string;
  hasPassword: boolean;
  clear: boolean;
  userId: string;
}
const newLogin = (): LoginForm => ({ key: Math.random().toString(36).slice(2), label: '', username: '', password: '', hasPassword: false, clear: false, userId: '' });
const emptyForm: FormState = {
  name: '',
  vendor: '',
  category: '',
  plan: '',
  billingCycle: 'MONTHLY',
  cost: '',
  currency: 'INR',
  seatsTotal: '',
  startDate: '',
  renewalDate: '',
  autoRenew: true,
  status: 'ACTIVE',
  accountEmail: '',
  website: '',
  paymentMethod: '',
  departmentIds: [],
  audience: 'PEOPLE',
  notes: '',
};
/** Currencies offered on the form (Indian rupee first). */
const CURRENCIES = [
  { code: 'INR', name: 'Indian rupee' },
  { code: 'USD', name: 'US dollar' },
  { code: 'EUR', name: 'Euro' },
  { code: 'GBP', name: 'British pound' },
  { code: 'AED', name: 'UAE dirham' },
  { code: 'SGD', name: 'Singapore dollar' },
  { code: 'AUD', name: 'Australian dollar' },
  { code: 'CAD', name: 'Canadian dollar' },
] as const;
const CYCLE_MONTHS: Partial<Record<Cycle, number>> = { MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, YEARLY: 12 };

function DepartmentPicker({
  departments,
  selectedIds,
  onChange,
  disabled = false,
}: {
  departments: { id: string; name: string; active: boolean }[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const optionsId = useId();
  const selectedNames = selectedIds
    .map((id) => departments.find((department) => department.id === id)?.name)
    .filter((name): name is string => !!name);
  const selectionLabel = selectedNames.length
    ? `${selectedNames.join(', ')}${selectedIds.length > selectedNames.length ? `, +${selectedIds.length - selectedNames.length} more` : ''}`
    : selectedIds.length
      ? `${selectedIds.length} departments selected`
      : 'Choose one or more departments';

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative max-w-md">
      <button
        ref={buttonRef}
        type="button"
        className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-lg border border-gray-300 bg-white px-3 text-left text-sm text-gray-800 hover:border-gray-400 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-navy-500 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400"
        aria-expanded={open}
        aria-controls={optionsId}
        aria-label={`Departments: ${selectionLabel}`}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span className={cx('min-w-0 flex-1 truncate', !selectedNames.length && 'text-gray-400')}>
          {selectionLabel}
        </span>
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          className={cx('size-4 shrink-0 text-gray-400 transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        >
          <path d="m5 7.5 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <div
        id={optionsId}
        role="group"
        aria-label="Department options"
        className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-y-auto rounded-lg border border-gray-200 bg-white p-1.5 shadow-lg"
        hidden={!open}
      >
          {departments.map((department) => {
            const selected = selectedIds.includes(department.id);
            return (
              <div
                key={department.id}
                className={cx(
                  'rounded-md px-2.5 py-2 hover:bg-gray-50',
                  selected && 'bg-navy-50 hover:bg-navy-50',
                  !department.active && !selected && 'opacity-50',
                )}
              >
                <Checkbox
                  label={`${department.name}${department.active ? '' : ' (inactive)'}`}
                  checked={selected}
                  disabled={disabled || (!department.active && !selected)}
                  onChange={(checked) => onChange(
                    checked
                      ? [...new Set([...selectedIds, department.id])]
                      : selectedIds.filter((id) => id !== department.id),
                  )}
                />
              </div>
            );
          })}
          {!departments.length ? (
            <p className="px-3 py-2 text-sm text-gray-500">No departments are available.</p>
          ) : null}
      </div>
    </div>
  );
}

/** Add or edit a subscription (IT team only), laid out like the asset form. */
export function SubscriptionForm() {
  const { id } = useParams();
  const editing = !!id;
  const leave = useLeaveForm();
  const { user } = useSession();
  const refs = useReferences();
  const client = useQueryClient();
  const action = useAction<{ id: string; code?: string }>();
  const existing = useQuery({
    queryKey: ['subscription', id],
    queryFn: ({ signal }) => api<SubscriptionDetailData>(`/subscriptions/${id}`, { signal }),
    enabled: editing,
  });
  const [form, setForm] = useState<FormState>(emptyForm);
  // People to give it to straight away (adding only; later changes happen on the subscription page).
  const [picked, setPicked] = useState<AssignablePerson[]>([]);
  // Responsible person (gets the renewal reminders) and "remove the saved password".
  const [responsible, setResponsible] = useState<AssignablePerson>();
  const [responsibleSearch, setResponsibleSearch] = useState('');
  const [responsibleQ, setResponsibleQ] = useState('');
  const [logins, setLogins] = useState<LoginForm[]>([]);
  const setLogin = (key: string, patch: Partial<LoginForm>) => setLogins((all) => all.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  useEffect(() => {
    const timer = setTimeout(() => setResponsibleQ(responsibleSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [responsibleSearch]);
  const responsibleQuery = useQuery({
    queryKey: ['assignable-people', 'subscription-responsible', responsibleQ],
    queryFn: ({ signal }) =>
      api<{ items: AssignablePerson[] }>(`/assignable-people?limit=25${responsibleQ ? `&q=${encodeURIComponent(responsibleQ)}` : ''}`, { signal }),
    placeholderData: (previous) => previous,
  });
  const [personSearch, setPersonSearch] = useState('');
  const [personQ, setPersonQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setPersonQ(personSearch.trim()), 250);
    return () => clearTimeout(timer);
  }, [personSearch]);
  const peopleQuery = useQuery({
    queryKey: ['assignable-people', 'subscription-form', personQ],
    queryFn: ({ signal }) =>
      api<{ items: AssignablePerson[] }>(`/assignable-people?limit=25${personQ ? `&q=${encodeURIComponent(personQ)}` : ''}`, { signal }),
    enabled: !editing && form.audience === 'PEOPLE',
    placeholderData: (previous) => previous,
  });
  useEffect(() => {
    const s = existing.data;
    if (!s) return;
    setForm({
      name: s.name,
      vendor: s.vendor ?? '',
      category: s.category,
      plan: s.plan ?? '',
      billingCycle: s.billingCycle,
      cost: s.cost != null ? String(s.cost) : '',
      currency: s.currency,
      seatsTotal: s.seatsTotal != null ? String(s.seatsTotal) : '',
      startDate: s.startDate?.slice(0, 10) ?? '',
      renewalDate: s.renewalDate?.slice(0, 10) ?? '',
      autoRenew: s.autoRenew,
      status: s.status,
      accountEmail: s.accountEmail ?? '',
      website: s.website ?? '',
      paymentMethod: s.paymentMethod ?? '',
      departmentIds: s.departmentIds ?? (s.departmentId ? [s.departmentId] : []),
      audience: s.audience ?? 'PEOPLE',
      notes: s.notes ?? '',
    });
    setLogins(
      (s.logins ?? []).map((l) => ({
        key: l.id,
        id: l.id,
        label: l.label ?? '',
        username: l.username ?? '',
        password: '',
        hasPassword: l.hasPassword,
        clear: false,
        userId: l.userId ?? '',
      })),
    );
    setResponsible(
      s.responsible
        ? ({ id: s.responsible.userId, displayName: s.responsible.name, hasPhoto: s.responsible.hasPhoto } as AssignablePerson)
        : undefined,
    );
  }, [existing.data]);
  const types = (refs.data?.values ?? []).filter((v) => v.kind === 'SUBSCRIPTION_CATEGORY' && v.active);
  const departments = (refs.data?.departments ?? []).filter(
    (department) => department.active || form.departmentIds.includes(department.id),
  );
  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));
  const monthly = useMemo(() => {
    const months = CYCLE_MONTHS[form.billingCycle];
    const cost = Number(form.cost);
    return months && form.cost && !Number.isNaN(cost) ? cost / months : null;
  }, [form.billingCycle, form.cost]);

  if (!canManageSubscriptions(user))
    return <Empty title="Access required">Only the IT team can add or change subscriptions.</Empty>;
  const loginsLocked = !!existing.data?.lockedFields?.includes('login');
  const departmentsLocked = !!existing.data?.lockedFields?.includes('department');
  // Who a login can be kept for: the people who have it, the ones being given it, and the responsible person.
  const loginPeople = new Map<string, string>();
  for (const p of existing.data?.people ?? []) loginPeople.set(p.userId, p.name);
  for (const p of picked) loginPeople.set(p.id, p.displayName);
  if (responsible) loginPeople.set(responsible.id, responsible.displayName);
  for (const l of existing.data?.logins ?? []) if (l.userId && l.userName) loginPeople.set(l.userId, l.userName);
  if (editing && existing.isPending) return <Loading label="Loading subscription…" />;

  /** Fills the renewal date one cycle after the start date when it is empty. */
  function suggestRenewal(start: string) {
    const months = CYCLE_MONTHS[form.billingCycle];
    if (!start || !months || form.renewalDate) return;
    const renewal = addBillingMonths(start, months);
    if (renewal) update('renewalDate', renewal);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (action.isPending) return;
    const body = {
      name: form.name.trim(),
      vendor: form.vendor.trim() || null,
      category: form.category,
      plan: form.plan.trim() || null,
      billingCycle: form.billingCycle,
      cost: form.billingCycle === 'FREE' || !form.cost.trim() ? null : Number(form.cost),
      currency: form.currency.trim().toUpperCase() || 'INR',
      seatsTotal: form.seatsTotal.trim() ? Number(form.seatsTotal) : null,
      startDate: form.startDate || null,
      renewalDate: form.renewalDate || null,
      autoRenew: form.autoRenew,
      status: form.status,
      accountEmail: form.accountEmail.trim() || null,
      website: form.website.trim() || null,
      paymentMethod: form.paymentMethod.trim() || null,
      departmentIds: form.audience === 'DEPARTMENT' ? form.departmentIds : [],
      // Keep the first department for clients that still use the original single-department field.
      departmentId: form.audience === 'DEPARTMENT' ? form.departmentIds[0] ?? null : null,
      audience: form.audience,
      notes: form.notes.trim() || null,
      responsibleUserId: responsible?.id ?? null,
      // Left out when this role may not change logins (the server keeps them as they are).
      ...(loginsLocked
        ? {}
        : {
            logins: logins
              .filter((l) => l.id || l.username.trim() || l.password)
              .map((l) => ({
                ...(l.id ? { id: l.id } : {}),
                label: l.label.trim() || null,
                username: l.username.trim() || null,
                userId: l.userId || null,
                // Empty keeps the saved password; "remove" sends null.
                ...(l.password ? { password: l.password } : l.clear ? { password: null } : {}),
              })),
          }),
      ...(editing ? { version: existing.data!.version } : { userIds: form.audience === 'PEOPLE' ? picked.map((p) => p.id) : [] }),
    };
    try {
      const result = await action.mutateAsync({
        path: editing ? `/subscriptions/${id}` : '/subscriptions',
        method: editing ? 'PUT' : 'POST',
        body,
      });
      void client.invalidateQueries({ queryKey: ['subscriptions'] });
      void client.invalidateQueries({ queryKey: ['subscription', id] });
      leave(`/subscriptions/${editing ? id : result.id}`);
    } catch {
      /* shown by ErrorNotice */
    }
  }

  const section = (title: string, children: ReactNode, hint?: string) => (
    <section className="rounded-xl border border-gray-200 bg-white p-5">
      <h2 className="text-base font-semibold text-navy-900">{title}</h2>
      {hint ? <p className="mt-0.5 mb-4 text-sm text-gray-500">{hint}</p> : <div className="mb-4" />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 [&>*]:min-w-0">{children}</div>
    </section>
  );
  const input = (key: keyof FormState, label: string, props: InputHTMLAttributes<HTMLInputElement> = {}, hint?: string) => (
    <Field label={label} htmlFor={`sub-${key}`} hint={hint}>
      <input
        id={`sub-${key}`}
        className={inputClass}
        value={form[key] as string}
        onChange={(e) => update(key, e.target.value as never)}
        {...props}
      />
    </Field>
  );

  return (
    <>
      <LeaveFormLink to={editing ? `/subscriptions/${id}` : '/subscriptions'} className={backLinkClass}>
        ← {editing ? 'Back to subscription' : 'Subscriptions'}
      </LeaveFormLink>
      <PageTitle
        eyebrow="ASSETS / SUBSCRIPTIONS"
        title={editing ? `Edit ${existing.data?.name ?? 'subscription'}` : 'Add subscription'}
        description="Record what the organisation pays for, then give it to the people who use it on the next screen."
      />
      <form className="flex flex-col gap-6" onSubmit={(e) => void submit(e)}>
        <ErrorNotice error={action.error} />
        {section(
          'What it is',
          <>
            {input('name', 'Name', { required: true, maxLength: 150, placeholder: 'For example: ChatGPT Team' })}
            <Field label="Vendor" htmlFor="sub-vendor" hint="Pick a name from the vendor list so the subscription shows on that vendor’s page.">
              <VendorNameInput
                id="sub-vendor"
                value={form.vendor as string}
                onChange={(v) => update('vendor', v as never)}
                maxLength={150}
                placeholder="For example: OpenAI"
              />
            </Field>
            {input('website', 'Website', { maxLength: 500, placeholder: 'For example: openai.com' }, 'Used to show the vendor’s logo in the list.')}
            <Select
              label="Type"
              htmlFor="sub-category"
              value={form.category}
              onChange={(v) => update('category', v)}
              options={[{ value: '', label: 'Choose a type' }, ...types.map((t) => ({ value: t.code, label: t.label }))]}
              required
            />
            {input('plan', 'Plan', { maxLength: 150, placeholder: 'For example: Team, Pro, Business' })}
            <Select
              label="Status"
              htmlFor="sub-status"
              value={form.status}
              onChange={(v) => update('status', v as Status)}
              options={(Object.keys(STATUS_LABEL) as Status[]).map((k) => ({ value: k, label: STATUS_LABEL[k] }))}
            />
            <div className="sm:col-span-2 lg:col-span-3">
              <Field label="Notes (optional)" htmlFor="sub-notes">
                <textarea
                  id="sub-notes"
                  className={cx(inputClass, 'h-auto py-2')}
                  rows={2}
                  maxLength={5000}
                  value={form.notes}
                  onChange={(e) => update('notes', e.target.value)}
                  placeholder="Anything useful: who approved it, what it is used for, how to cancel"
                />
              </Field>
            </div>
          </>,
        )}
        <section className="rounded-xl border border-gray-200 bg-white p-5">
          <h2 className="text-base font-semibold text-navy-900">
            Who uses it <span className="ml-1 text-xs font-medium text-gray-500">Required</span>
          </h2>
          <p className="mt-0.5 mb-4 text-sm text-gray-500">
            Some plans are for named people (one seat each), some are for a whole department, and some are for everyone.
          </p>
          <div role="radiogroup" aria-label="Who uses it" aria-required="true" className="mb-4 grid grid-cols-3 gap-1 rounded-lg border border-gray-200 bg-white p-1 sm:inline-grid sm:grid-cols-[repeat(3,auto)]">
            {(Object.keys(AUDIENCE_LABEL) as Audience[]).map((a) => (
              <button
                key={a}
                type="button"
                role="radio"
                aria-checked={form.audience === a}
                disabled={editing && departmentsLocked}
                onClick={() => update('audience', a)}
                className={cx(
                  'rounded-md px-2 py-1.5 text-center text-sm leading-tight font-medium transition-colors sm:px-4',
                  form.audience === a ? 'bg-navy-700 text-white' : 'text-gray-600 hover:text-navy-700',
                )}
              >
                {AUDIENCE_LABEL[a]}
              </button>
            ))}
          </div>
          {form.audience === 'DEPARTMENT' ? (
            <div className="max-w-md" role="group" aria-label="Departments" aria-required="true">
              <p className="mb-1.5 text-sm font-medium text-gray-700">
                Departments <span className="text-red-700">*</span>
              </p>
              <DepartmentPicker
                departments={departments}
                selectedIds={form.departmentIds}
                disabled={departmentsLocked}
                onChange={(departmentIds) => update('departmentIds', departmentIds)}
              />
            </div>
          ) : form.audience === 'ORGANISATION' ? (
            <p className="rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900">Available to everyone in the organisation, for example antivirus or the company email plan.</p>
          ) : editing ? (
            <p className="text-sm text-gray-600">
              Give or remove people on the{' '}
              <Link to={`/subscriptions/${id}`} className="font-medium text-navy-700">
                subscription page
              </Link>
              .
            </p>
          ) : (
            <div className="max-w-2xl">
              <PersonPicker
                label="Add people"
                people={(peopleQuery.data?.items ?? []).filter((p) => !picked.some((x) => x.id === p.id))}
                loading={peopleQuery.isFetching}
                search={personSearch}
                onSearch={setPersonSearch}
                selected={undefined}
                onSelect={(p) => {
                  if (p && !picked.some((x) => x.id === p.id)) setPicked([...picked, p]);
                  setPersonSearch('');
                }}
              />
              {picked.length ? (
                <ul className="mt-3 flex flex-wrap gap-2">
                  {picked.map((p) => (
                    <li key={p.id} className="inline-flex items-center gap-2 rounded-full border border-gray-200 bg-white py-1 pr-1.5 pl-1">
                      <Avatar userId={p.id} name={p.displayName} hasPhoto={p.hasPhoto} size={24} />
                      <span className="text-sm text-gray-800">{p.displayName}</span>
                      <button
                        type="button"
                        className="rounded-full px-1.5 text-gray-400 hover:bg-gray-100 hover:text-red-700"
                        aria-label={`Remove ${p.displayName}`}
                        onClick={() => setPicked(picked.filter((x) => x.id !== p.id))}
                      >
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className={cx('mt-2 text-xs', form.seatsTotal && picked.length > Number(form.seatsTotal) ? 'font-medium text-red-700' : 'text-gray-500')}>
                {picked.length
                  ? `${picked.length} ${picked.length === 1 ? 'person' : 'people'} chosen${form.seatsTotal ? ` of ${form.seatsTotal} seats` : ''}.`
                  : 'Search and pick one or more people. You can also do this later.'}
              </p>
            </div>
          )}
        </section>
        {section(
          'Cost and renewal',
          <>
            <Select
              label="Billing"
              htmlFor="sub-cycle"
              value={form.billingCycle}
              onChange={(v) => update('billingCycle', v as Cycle)}
              options={(Object.keys(CYCLE_LABEL) as Cycle[]).map((k) => ({ value: k, label: CYCLE_LABEL[k] }))}
            />
            {form.billingCycle === 'FREE'
              ? null
              : input(
                  'cost',
                  'Cost per billing period',
                  { type: 'number', min: 0, step: '0.01', inputMode: 'decimal', placeholder: '0.00' },
                  monthly != null ? `About ${formatInr(monthly)} a month for the whole plan` : 'The price for the whole plan, not per person',
                )}
            <Select
              label="Currency"
              htmlFor="sub-currency"
              value={form.currency}
              onChange={(v) => update('currency', v)}
              options={CURRENCIES.map((cur) => ({ value: cur.code, label: `${cur.code} · ${cur.name}` }))}
            />
            {input('seatsTotal', 'Seats', { type: 'number', min: 1, step: 1, inputMode: 'numeric', placeholder: 'No limit' }, 'How many people the plan allows. Leave empty if not limited.')}
            <Field label="Start date" htmlFor="sub-startDate">
              <DatePicker
                id="sub-startDate"
                value={form.startDate}
                onChange={(value) => {
                  update('startDate', value);
                  suggestRenewal(value);
                }}
              />
            </Field>
            <Field label="Next renewal" htmlFor="sub-renewalDate" hint="Filled one billing period after the start date if left empty">
              <DatePicker id="sub-renewalDate" value={form.renewalDate} onChange={(value) => update('renewalDate', value)} />
            </Field>
            <div className="flex items-end pb-2 sm:col-span-2 lg:col-span-3">
              <Checkbox label="Renews automatically (the card is charged without asking)" checked={form.autoRenew} onChange={(v) => update('autoRenew', v)} />
            </div>
          </>,
        )}
        {section(
          'Responsibility, login and payment',
          <>
            <div className="sm:col-span-2 lg:col-span-3 max-w-2xl">
              <PersonPicker
                label="Responsible person"
                people={responsibleQuery.data?.items ?? []}
                loading={responsibleQuery.isFetching}
                search={responsibleSearch}
                onSearch={setResponsibleSearch}
                selected={responsible}
                onSelect={(p) => {
                  setResponsible(p ?? undefined);
                  if (!p) setResponsibleSearch('');
                }}
              />
              <p className="mt-1 text-xs text-gray-500">Answers for this plan and gets the renewal reminders.</p>
            </div>
            {input('accountEmail', 'Account email', { type: 'email', maxLength: 254, placeholder: 'The email the account is registered with' })}
            {input(
              'paymentMethod',
              'Payment mode / paid by',
              { maxLength: 150, placeholder: 'For example: HDFC card ending 1234, paid by Finance' },
              'How it is paid and who pays it.',
            )}
            <div className="sm:col-span-2 lg:col-span-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-gray-900">Logins</h3>
                  <p className="text-xs text-gray-500">
                    Add as many as needed: a team account, an admin account, one per person. Passwords are stored encrypted; the IT
                    team, the responsible person and the people a login is for can see them.
                  </p>
                </div>
                {!loginsLocked ? (
                  <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setLogins((all) => [...all, newLogin()])} disabled={logins.length >= 50}>
                    Add a login
                  </button>
                ) : null}
              </div>
              {loginsLocked ? <p className="text-xs text-gray-500">Your role cannot change the logins.</p> : null}
              {!logins.length && !loginsLocked ? <p className="rounded-lg border border-dashed border-gray-300 px-3 py-3 text-sm text-gray-500">No login yet.</p> : null}
              <ul className="flex flex-col gap-3">
                {logins.map((l, i) => (
                  <li key={l.key} className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <Field label="Name" htmlFor={`login-${l.key}-label`}>
                        <input id={`login-${l.key}-label`} className={inputClass} maxLength={100} value={l.label} disabled={loginsLocked}
                          onChange={(e) => setLogin(l.key, { label: e.target.value })} placeholder={`For example: ${i ? 'Admin account' : 'Team account'}`} />
                      </Field>
                      <Field label="Login ID" htmlFor={`login-${l.key}-username`}>
                        <input id={`login-${l.key}-username`} className={inputClass} maxLength={254} autoComplete="off" value={l.username} disabled={loginsLocked}
                          onChange={(e) => setLogin(l.key, { username: e.target.value })} placeholder="User name or email" />
                      </Field>
                      <Field label="Password" htmlFor={`login-${l.key}-password`} hint={l.hasPassword ? 'Saved. Leave empty to keep it.' : undefined}>
                        <input id={`login-${l.key}-password`} type="password" autoComplete="new-password" className={inputClass} maxLength={500} value={l.password} disabled={loginsLocked}
                          onChange={(e) => setLogin(l.key, { password: e.target.value, clear: e.target.value ? false : l.clear })}
                          placeholder={l.hasPassword ? '•••••••• (saved)' : ''} />
                      </Field>
                      <Select
                        label="For"
                        htmlFor={`login-${l.key}-user`}
                        value={l.userId}
                        onChange={(v) => setLogin(l.key, { userId: v })}
                        disabled={loginsLocked}
                        options={[
                          { value: '', label: 'Everyone who uses it' },
                          ...[...loginPeople.entries()].map(([value, label]) => ({ value, label: `Only ${label}` })),
                        ]}
                      />
                    </div>
                    {!loginsLocked ? (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                        {l.hasPassword ? (
                          <Checkbox label="Remove the saved password" checked={l.clear && !l.password} onChange={(v) => setLogin(l.key, { clear: v })} />
                        ) : (
                          <span />
                        )}
                        <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setLogins((all) => all.filter((x) => x.key !== l.key))}>
                          Remove this login
                        </button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          </>,
          'Do not put passwords in Notes: Notes are visible to everyone who can open the subscription.',
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <LeaveFormLink to={editing ? `/subscriptions/${id}` : '/subscriptions'} className={cx(buttonClass('secondary'), 'max-[650px]:min-h-[44px]')}>
            Cancel
          </LeaveFormLink>
          <button type="submit" className={buttonClass()} disabled={action.isPending || !form.name.trim() || !form.category || (form.audience === 'DEPARTMENT' && !form.departmentIds.length && !departmentsLocked)}>
            {action.isPending ? 'Saving…' : editing ? 'Save changes' : 'Add subscription'}
          </button>
        </div>
      </form>
    </>
  );
}

/**
 * Login ID and password for a subscription. The password is fetched only when someone presses
 * "Show password" (the read is logged) and is forgotten when the page is left.
 */
function LoginPanel({ s }: { s: SubscriptionDetailData }) {
  const [shown, setShown] = useState<Record<string, string | null>>({});
  const [error, setError] = useState<unknown>(null);
  const [copied, setCopied] = useState('');
  const logins = s.logins;
  if (logins === undefined && !s.accountEmail) return null;
  const canReveal = s.access !== 'VIEW';
  const reveal = async (loginId: string) => {
    setError(null);
    try {
      const r = await api<{ username: string | null; password: string | null }>(`/subscriptions/${s.id}/logins/${loginId}`);
      setShown((all) => ({ ...all, [loginId]: r.password }));
    } catch (e) {
      setError(e);
    }
  };
  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      window.setTimeout(() => setCopied(''), 1500);
    } catch {
      /* clipboard not allowed: the value is on screen */
    }
  };
  const row = (label: string, value: ReactNode, copyValue?: string | null, copyKey = label) => (
    <div className="py-2">
      <span className="block text-xs text-gray-500">{label}</span>
      <span className="mt-0.5 flex min-w-0 items-center justify-between gap-2 text-sm text-gray-900">
        <span className="min-w-0 break-all">{value}</span>
        {copyValue ? (
          <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => void copy(copyKey, copyValue)}>
            {copied === copyKey ? 'Copied' : 'Copy'}
          </button>
        ) : null}
      </span>
    </div>
  );
  return (
    <Panel className="mb-0" title={logins?.length ? `Login & account · ${logins.length} login${logins.length === 1 ? '' : 's'}` : 'Login & account'}>
      <ErrorNotice error={error} />
      {s.accountEmail ? <div className="border-b border-gray-100">{row('Account email', s.accountEmail, s.accountEmail)}</div> : null}
      {logins?.length ? (
        <ul className="divide-y divide-gray-100">
          {logins.map((l, i) => (
            <li key={l.id} className="py-3 first:pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium text-gray-900">{l.label || `Login ${i + 1}`}</span>
                <span className={cx('rounded-md px-2 py-0.5 text-[11px] font-medium', l.userId ? 'bg-navy-50 text-navy-700' : 'bg-gray-100 text-gray-600')}>
                  {l.userId ? `Only ${l.userName ?? 'one person'}` : 'Everyone who uses it'}
                </span>
              </div>
              {row('Login ID', l.username || 'Not recorded', l.username, `user-${l.id}`)}
              {row(
                'Password',
                !l.hasPassword ? (
                  'Not recorded'
                ) : l.id in shown ? (
                  <span>{shown[l.id] ?? '—'}</span>
                ) : canReveal ? (
                  <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => void reveal(l.id)}>
                    Show password
                  </button>
                ) : (
                  'Saved'
                ),
                shown[l.id],
                `pass-${l.id}`,
              )}
            </li>
          ))}
        </ul>
      ) : logins !== undefined ? (
        <p className="py-2 text-sm text-gray-500">No login recorded.</p>
      ) : null}
      <p className="mt-3 text-xs text-gray-500">
        Passwords are visible to the IT team, the responsible person and the people each login is for. Each time a password is shown it is recorded.
      </p>
    </Panel>
  );
}

/* ------------------------------------------------------------- detail */

/** Rows in "People with access" before "Show all". */
const SHOWN_PEOPLE = 8;
/** People who have left come first and are never cut off: their access still has to be removed. */
export function peopleToShow<T extends { left: boolean }>(people: T[], all: boolean): T[] {
  const left = people.filter((p) => p.left);
  const sorted = [...left, ...people.filter((p) => !p.left)];
  return all ? sorted : sorted.slice(0, Math.max(SHOWN_PEOPLE, left.length));
}

export function SubscriptionDetail() {
  const { id } = useParams();
  const { user } = useSession();
  const query = useQuery({
    queryKey: ['subscription', id],
    queryFn: ({ signal }) => api<SubscriptionDetailData>(`/subscriptions/${id}`, { signal }),
  });
  const client = useQueryClient();
  const action = useAction();
  const [askReason, reasonDialog] = useReasonDialog();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<AssignablePerson>();
  const [note, setNote] = useState('');
  const [allPeople, setAllPeople] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const people = useQuery({
    queryKey: ['assignable-people', 'subscription', q],
    queryFn: ({ signal }) =>
      api<{ items: AssignablePerson[] }>(`/assignable-people?limit=25${q ? `&q=${encodeURIComponent(q)}` : ''}`, { signal }),
    enabled: !!query.data?.canManage,
    placeholderData: (previous) => previous,
  });
  const s = query.data;
  const refresh = () => {
    void query.refetch();
    void client.invalidateQueries({ queryKey: ['subscriptions'] });
  };

  if (query.isPending) return <Loading label="Loading subscription…" />;
  if (query.error || !s) return <ErrorNotice error={query.error} retry={() => void query.refetch()} />;
  const holderIds = new Set(s.people.map((p) => p.userId));
  const full = s.seatsTotal != null && s.seatsUsed >= s.seatsTotal;
  const live = s.status === 'ACTIVE' || s.status === 'TRIAL';

  async function give() {
    if (!picked) return;
    try {
      await action.mutateAsync({ path: `/subscriptions/${id}/people`, method: 'POST', body: { userId: picked.id, note: note.trim() || null } });
      setPicked(undefined);
      setSearch('');
      setNote('');
      refresh();
    } catch {
      /* shown below */
    }
  }
  async function takeBack(person: SubscriptionPerson) {
    const why = await askReason({
      title: `Remove ${person.name} from ${s!.name}?`,
      label: 'Note',
      message: 'For example: left the team.',
      optional: true,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (why === null) return;
    try {
      await action.mutateAsync({
        path: `/subscriptions/${id}/people/${person.assignmentId}/end`,
        method: 'POST',
        body: { note: why || null },
      });
      refresh();
    } catch {
      /* shown below */
    }
  }

  const fact = (label: string, value: ReactNode) => (
    <div className="min-w-0">
      <dt className="text-xs text-gray-500">{label}</dt>
      <dd className="m-0 mt-0.5 text-sm break-words text-gray-900">{value ?? dash}</dd>
    </div>
  );

  return (
    <>
      {reasonDialog}
      {canViewSubscriptions(user) ? (
        <Link to="/subscriptions" className={backLinkClass}>
          ← Subscriptions
        </Link>
      ) : (
        <Link to="/my-subscriptions" className={backLinkClass}>
          ← My subscriptions
        </Link>
      )}
      <PageTitle
        eyebrow={`SUBSCRIPTION · ${s.code}`}
        title={s.name}
        description={[otherVendor(s), s.plan, s.category].filter(Boolean).join(' · ')}
        action={
          s.canManage ? (
            <Link to={`/subscriptions/${id}/edit`} state={{ from: `/subscriptions/${id}` }} className={cx(buttonClass('secondary'), 'max-[650px]:min-h-[44px]')}>
              Edit details
            </Link>
          ) : undefined
        }
      />
      <ErrorNotice error={action.error} />
      {s.access === 'USER' || s.access === 'RESPONSIBLE' ? (
        <p className="mb-6 rounded-lg bg-navy-50 px-4 py-3 text-sm text-navy-900">
          {s.access === 'RESPONSIBLE'
            ? 'You are responsible for this subscription: you get its renewal reminders. Only the IT team can change it.'
            : 'You use this subscription. Only the IT team can change it; raise a support request if something is wrong.'}
        </p>
      ) : null}
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="Status" value={STATUS_LABEL[s.status]} detail={!live ? 'No longer in use' : s.autoRenew ? 'Renews by itself' : 'Renew by hand'} />
        <StatTile
          label="Cost"
          value={money(s.cost, s.currency)}
          detail={[
            s.currency !== 'INR' && s.costInr != null ? `≈ ${formatInr(s.costInr)} today` : null,
            s.billingCycle !== 'MONTHLY' && s.monthlyCostInr != null ? `about ${formatInr(s.monthlyCostInr)}/month` : CYCLE_LABEL[s.billingCycle],
          ]
            .filter(Boolean)
            .join(' · ')}
        />
        <StatTile label="Seats" value={s.seatsTotal ? `${s.seatsUsed} / ${s.seatsTotal}` : String(s.seatsUsed)} detail={s.seatsTotal ? (full ? 'All seats in use' : `${s.seatsTotal - s.seatsUsed} free`) : 'No seat limit'} />
        <StatTile
          label="Next renewal"
          value={s.renewalDate ? displayDate(s.renewalDate) : '—'}
          detail={s.daysToRenewal == null ? 'No date set' : renewalAway(s.daysToRenewal, s.autoRenew).text}
        />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-5">
        <div className="flex flex-col gap-6 lg:col-span-3">
          <Panel title="Details" className="mb-0">
            <div className="mb-5 flex items-center gap-3">
              <SubscriptionLogo s={s} size={48} />
              <div className="min-w-0">
                <span className="block truncate font-semibold text-navy-900">{s.name}</span>
                <span className="block truncate text-xs text-gray-500">{[otherVendor(s), s.plan].filter(Boolean).join(' · ') || s.category}</span>
              </div>
            </div>
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 max-[650px]:gap-x-4 lg:grid-cols-3">
              {fact('Type', s.category)}
              {fact('Plan', s.plan)}
              {/* Links to the vendor page when a vendor of that name exists. */}
              {fact('Vendor', s.vendor ? <SupplierLink supplier={s.vendor} /> : null)}
              {fact(s.audience === 'DEPARTMENT' ? 'Departments' : 'For', s.audience === 'DEPARTMENT' ? s.department ?? '—' : AUDIENCE_LABEL[s.audience])}
              {fact('Started', s.startDate ? displayDate(s.startDate) : null)}
              {fact('Billing', CYCLE_LABEL[s.billingCycle])}
              {s.responsible !== undefined
                ? fact(
                    'Responsible person',
                    s.responsible ? (
                      <PersonChip userId={s.responsible.userId} name={s.responsible.name} hasPhoto={s.responsible.hasPhoto} size={24} />
                    ) : (
                      'Not set'
                    ),
                  )
                : null}
              {s.paymentMethod ? fact('Payment mode / paid by', s.paymentMethod) : null}
              {s.website
                ? fact(
                    'Website',
                    <a href={/^https?:\/\//i.test(s.website) ? s.website : `https://${s.website}`} target="_blank" rel="noreferrer noopener" className="break-all text-navy-700">
                      {s.website}
                    </a>,
                  )
                : null}
            </dl>
            {s.notes ? (
              <div className="mt-5 border-t border-gray-100 pt-4">
                <dl>{fact('Notes', <span className="whitespace-pre-wrap">{s.notes}</span>)}</dl>
              </div>
            ) : null}
          </Panel>
          <LoginPanel s={s} />
          {s.canViewInvoices ? <SubscriptionInvoicesPanel subscriptionId={s.id} subscriptionName={s.name} /> : null}
        </div>

        {s.access === 'USER' ? null : (
        <div className="flex flex-col gap-6 lg:col-span-2">
          <Panel className="mb-0" title={`People with access · ${s.people.length}`}>
          {s.audience !== 'PEOPLE' ? (
            <p className="mb-4 rounded-lg bg-navy-50 px-3 py-2 text-sm text-navy-900">
              {s.audience === 'ORGANISATION'
                ? 'This subscription is for everyone in the organisation.'
                : `This subscription is for ${s.department ?? 'the selected departments'}: everyone in them uses it.`}{' '}
              Named people below have their own seat.
            </p>
          ) : null}
          {s.canManage && live && full ? (
            // No empty form when every seat is taken: say so and point to where seats are added.
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 px-4 py-3">
              <p className="text-sm text-gray-700">All seats are in use. Remove someone below, or add seats to give access to more people.</p>
              <Link to={`/subscriptions/${s.id}/edit`} className={cx(buttonClass('secondary', 'sm'), 'max-[650px]:min-h-[44px]')}>
                Add seats
              </Link>
            </div>
          ) : null}
          {s.canManage && live && !full ? (
            <div className="mb-5 rounded-lg border border-gray-200 bg-gray-50 p-4">
              <div className="flex flex-col gap-3">
                <PersonPicker
                  label="Give to"
                  people={(people.data?.items ?? []).filter((p) => !holderIds.has(p.id))}
                  loading={people.isFetching}
                  search={search}
                  onSearch={setSearch}
                  selected={picked}
                  onSelect={setPicked}
                  disabled={full || action.isPending}
                />
                <input
                  className={inputClass}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={1000}
                  placeholder="Note (optional), for example: needs it for report writing"
                  aria-label="Note"
                />
                <button type="button" className={cx(buttonClass(), 'self-end')} disabled={!picked || full || action.isPending} onClick={() => void give()}>
                  {action.isPending ? 'Saving…' : 'Give access'}
                </button>
              </div>
            </div>
          ) : null}
          {s.people.length ? (
            <ul className="divide-y divide-gray-100">
              {peopleToShow(s.people, allPeople).map((p) => (
                <li key={p.assignmentId} className="flex items-center gap-3 py-2">
                  <div className="min-w-0 flex-1">
                    <PersonChip
                      userId={p.userId}
                      name={p.name}
                      hasPhoto={p.hasPhoto}
                      detail={p.designation || p.department || undefined}
                      designation={p.designation}
                      department={p.department}
                      email={p.email}
                      holdingsHref={`/assets?holderId=${p.userId}`}
                    />
                    <span className="block pl-[38px] text-xs text-gray-500">
                      Since {displayDate(p.assignedAt)}
                      {p.assignedBy ? ` · given by ${p.assignedBy}` : ''}
                      {p.note ? ` · ${p.note}` : ''}
                      {p.left ? <span className="ml-1 font-medium text-red-700">· has left, remove access</span> : null}
                    </span>
                  </div>
                  {s.canManage ? (
                    <button type="button" className={buttonClass('secondary', 'sm')} aria-label={`Remove access for ${p.name}`} disabled={action.isPending} onClick={() => void takeBack(p)}>
                      Remove
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-gray-500">Nobody has this subscription yet.</p>
          )}
          {s.people.length > peopleToShow(s.people, false).length ? (
            <button type="button" className={cx(buttonClass('ghost', 'sm'), 'mt-2')} onClick={() => setAllPeople(!allPeople)}>
              {allPeople ? 'Show fewer' : `Show all ${s.people.length} people`}
            </button>
          ) : null}
          </Panel>
          <Panel title="Past access" className="mb-0">
            {s.history.length ? (
              <ul className="divide-y divide-gray-100">
                {s.history.map((p) => (
                  <li key={p.assignmentId} className="py-2.5 text-sm">
                    <span className="font-medium text-gray-900">{p.name}</span>
                    <span className="block text-xs text-gray-500">
                      {displayDate(p.assignedAt)} – {p.endedAt ? displayDate(p.endedAt) : ''}
                      {p.endedBy ? ` · removed by ${p.endedBy}` : ''}
                      {p.endNote ? ` · ${p.endNote}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-gray-500">No one has had access removed yet.</p>
            )}
          </Panel>
        </div>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------ my subscriptions */

/** One login of my subscription: its ID, and the password on request (the read is logged). */
function MyLogin({ subscriptionId, login, index }: { subscriptionId: string; login: SubscriptionLogin; index: number }) {
  const [password, setPassword] = useState<string | null>(null);
  // The server's reason, so a real cause (no access, a password saved with another key) is visible.
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className="mt-2 border-t border-gray-100 pt-2 text-xs text-gray-600">
      <span className="block font-medium text-gray-900">
        {login.label || `Login ${index + 1}`}
        {login.userId ? <span className="ml-1 font-normal text-gray-500">(yours only)</span> : null}
      </span>
      {login.username ? (
        <span className="block break-all">
          Login: <span className="font-medium text-gray-900">{login.username}</span>
        </span>
      ) : null}
      {login.hasPassword ? (
        password ? (
          <span className="block break-all">
            Password: <span className="font-mono text-gray-900">{password}</span>
          </span>
        ) : (
          <button
            type="button"
            className="mt-1 font-medium text-navy-700 hover:text-navy-500"
            onClick={async () => {
              try {
                const r = await api<{ password: string | null }>(`/subscriptions/${subscriptionId}/logins/${login.id}`);
                setPassword(r.password ?? '—');
                setFailed(null);
              } catch (error) {
                setFailed(error instanceof Error && error.message ? error.message : 'Could not load the password.');
              }
            }}
          >
            Show password
          </button>
        )
      ) : null}
      {failed ? (
        <span className="mt-1 block text-red-700">
          {/\.\s*$/.test(failed) ? failed : `${failed}.`}
          {/\bIT\b/.test(failed) ? null : ' If this keeps happening, ask IT.'}
        </span>
      ) : null}
    </div>
  );
}

type MySubscription = {
  id: string;
  name: string;
  vendor: string | null;
  plan: string | null;
  category: string;
  status: Status;
  renewalDate: string | null;
  website: string | null;
  logoVersion?: number | null;
  accountEmail?: string | null;
  responsible?: { id: string; name: string } | null;
  assignedAt: string | null;
  via: 'PERSON' | 'DEPARTMENT' | 'ORGANISATION' | 'RESPONSIBLE';
  isResponsible?: boolean;
  logins?: SubscriptionLogin[];
};

/** My subscriptions page: what the signed-in person uses, read-only. Anyone can open it. */
export function MySubscriptionsPage() {
  return (
    <>
      <PageTitle
        eyebrow="ASSETS"
        title="My subscriptions"
        description="The software and online services you use at work, or answer for: given to you, to your department, or to everyone. Open one to see its details and logins."
      />
      <MySubscriptions page />
    </>
  );
}

/** The signed-in person's subscriptions: on My assets (hidden when none) or as its own page. */
export function MySubscriptions({ page = false }: { page?: boolean }) {
  const query = useQuery({
    queryKey: ['subscriptions', 'mine'],
    queryFn: ({ signal }) => api<{ items: MySubscription[] }>('/subscriptions/mine', { signal }),
  });
  const items = query.data?.items ?? [];
  if (page && query.isPending) return <Loading label="Loading your subscriptions…" />;
  if (page && query.error) return <ErrorNotice error={query.error} retry={() => void query.refetch()} />;
  if (!items.length)
    return page ? (
      <Empty title="No subscriptions yet">
        Nothing has been given to you, your department or everyone. Raise a support request if you need access to a tool.
      </Empty>
    ) : null;
  return (
    <Panel title={page ? `${items.length} subscription${items.length === 1 ? '' : 's'}` : `Your subscriptions · ${items.length}`} className={page ? undefined : 'mt-6'}>
      {/* items-start: each card is as tall as its own content, so a card with logins does not leave
          empty space in the cards beside it. */}
      <ul className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((s) => (
          <li key={s.id} className="rounded-lg border border-gray-200 bg-white px-4 py-3">
            {/* Logo beside the name and the line under it, on My assets and on My subscriptions. */}
            <div className="flex items-start gap-3">
              <SubscriptionLogo s={{ id: s.id, name: s.name, logoVersion: s.logoVersion ?? null }} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex items-start justify-between gap-2">
                  <Link to={`/subscriptions/${s.id}`} className="min-w-0 truncate font-medium text-gray-900 no-underline hover:text-navy-500">
                    {s.name}
                  </Link>
                  <StatusPill status={s.status} />
                </div>
                <span className="block text-xs text-gray-500">{[s.vendor, s.plan, s.category].filter(Boolean).join(' · ')}</span>
              </div>
            </div>
            {page && (s.renewalDate || s.accountEmail || s.responsible) ? (
              <dl className="mt-2 grid gap-0.5 text-xs text-gray-600">
                {s.renewalDate ? (
                  <div>
                    <dt className="inline">Renews: </dt>
                    <dd className="inline text-gray-900">{displayDate(s.renewalDate)}</dd>
                  </div>
                ) : null}
                {s.accountEmail ? (
                  <div className="break-all">
                    <dt className="inline">Account: </dt>
                    <dd className="inline text-gray-900">{s.accountEmail}</dd>
                  </div>
                ) : null}
                {s.responsible ? (
                  <div>
                    <dt className="inline">Ask: </dt>
                    <dd className="inline text-gray-900">{s.responsible.name}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
            <span className="mt-2 block text-xs text-gray-500">
              {s.via === 'PERSON' && s.assignedAt
                ? `Yours since ${displayDate(s.assignedAt)}`
                : s.via === 'DEPARTMENT'
                  ? 'Through your department'
                  : s.via === 'RESPONSIBLE'
                    ? 'You are responsible for it'
                    : 'For everyone'}
              {s.isResponsible && s.via !== 'RESPONSIBLE' ? ' · you are responsible for it' : ''}
            </span>
            {(s.logins ?? []).map((l, i) => (
              <MyLogin key={l.id} subscriptionId={s.id} login={l} index={i} />
            ))}
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-medium">
              {s.website ? (
                <a href={/^https?:\/\//i.test(s.website) ? s.website : `https://${s.website}`} target="_blank" rel="noreferrer noopener" className="text-navy-700">
                  Open website
                </a>
              ) : null}
              <Link to={`/subscriptions/${s.id}`} className="text-navy-700">
                View details
              </Link>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-gray-500">Need access to another tool, or no longer use one? Raise a support request so IT can update it.</p>
    </Panel>
  );
}

/**
 * Dashboard card for everyone who may view subscriptions (IT, Super Admin, Finance, leadership,
 * auditors): spend, renewals coming up and seat use, each opening the Subscriptions page.
 */
export function SubscriptionsCard() {
  const { user } = useSession();
  const allowed = canViewSubscriptions(user);
  const summary = useQuery({
    queryKey: ['subscriptions', 'summary'],
    queryFn: ({ signal }) => api<SubscriptionSummary>('/subscriptions/summary', { signal }),
    enabled: allowed,
  });
  if (!allowed) return null;
  const s = summary.data;
  const open = (to: string, label = 'Open') => (
    <Link to={to} className="text-xs font-medium text-navy-700 no-underline hover:text-navy-500">
      {label}
    </Link>
  );
  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card title="Subscriptions" action={open('/subscriptions')}>
        {!s ? (
          <Loading />
        ) : (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-4 text-sm">
            <div>
              <dt className="text-xs text-gray-500">Active</dt>
              <dd className="mt-0.5 text-lg font-semibold text-navy-900 tabular-nums">{s.live.toLocaleString('en-IN')}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Per month</dt>
              <dd className="mt-0.5 text-lg font-semibold text-navy-900 tabular-nums">{s.monthlySpend == null ? '—' : formatInr(s.monthlySpend)}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Renew in 30 days</dt>
              <dd className={cx('mt-0.5 text-lg font-semibold tabular-nums', s.renewalsDue30 ? 'text-yellow-800' : 'text-navy-900')}>
                <Link to="/subscriptions?renewal=due30" className="text-inherit no-underline hover:text-navy-500">
                  {s.renewalsDue30}
                </Link>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Renewal passed</dt>
              <dd className={cx('mt-0.5 text-lg font-semibold tabular-nums', s.renewalsPassed ? 'text-red-700' : 'text-navy-900')}>
                <Link to="/subscriptions?renewal=passed" className="text-inherit no-underline hover:text-navy-500">
                  {s.renewalsPassed}
                </Link>
              </dd>
            </div>
            <div className="col-span-2 text-xs text-gray-500">
              {s.yearlySpend == null ? '' : `${formatInr(s.yearlySpend)} a year · `}{s.peopleCount == null ? '' : `${s.peopleCount} people with access`}
              {s.seatsTotal ? ` · ${s.seatsUsed} of ${s.seatsTotal} seats used` : ''}
            </div>
          </dl>
        )}
      </Card>
      <Card title="Subscription spend by type" action={open('/subscriptions')}>
        {s ? (
          <DonutChart
            valueLabel="Per month"
            labelHeader="Type"
            centerLabel="Per month"
            format={formatInr}
            empty="No active paid subscriptions"
            items={s.byCategory.map((c) => ({ label: c.label, value: c.monthly, to: `/subscriptions?type=${encodeURIComponent(c.label)}` }))}
          />
        ) : (
          <Loading />
        )}
      </Card>
      <Card title="Subscriptions renewing soon" action={open('/subscriptions?renewal=due30')}>
        {s?.upcoming.length ? (
          <ul className="divide-y divide-gray-100">
            {s.upcoming.map((u) => (
              <li key={u.id} className="flex items-center gap-3 py-2.5 text-sm">
                <Link to={`/subscriptions/${u.id}`} className="min-w-0 flex-1 truncate font-medium text-gray-900 no-underline hover:text-navy-700">
                  {u.name}
                </Link>
                <span className="text-xs whitespace-nowrap text-gray-500">{u.currency !== 'INR' && u.costInr != null ? formatInr(u.costInr) : money(u.cost, u.currency)}</span>
                <span className={cx('text-right text-xs whitespace-nowrap', renewalAway(u.days, u.autoRenew).tone)}>{renewalAway(u.days, u.autoRenew).text}</span>
              </li>
            ))}
          </ul>
        ) : s ? (
          <EmptyChart>Nothing renews in the next 60 days</EmptyChart>
        ) : (
          <Loading />
        )}
      </Card>
    </div>
  );
}

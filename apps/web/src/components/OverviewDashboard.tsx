import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { fyText, useDashboardYear } from './dashboard-year';
import { api, queryString } from '../api';
import { can, useSession } from '../session';
import { formatInr, fyOptions } from '../admin-insights';
import {
  formatHours,
  teamTotals,
  type TeamStatusRow,
  type TrendWeek,
} from '../executive';
import { useReferences } from './References';
import { buttonClass, cx, displayDate, ErrorNotice, Loading, Select } from './ui';
import { BarList, Card, ColumnChart, DonutChart, PairedColumnChart, StatTile } from './charts';
import { IMPORT_TOOLS_ENABLED } from './DataTransfer';
import { canSeeInsurance, canSeeWarranty, useCareSummary } from './AssetCare';
import { PageReveal } from './PageReveal';
import { WaitingOnYou, useWaitingKeys } from './WaitingOnYou';
import { SpendInsights, spendInsightsQuery } from './SpendInsights';
import { subscriptionInsightsQuery } from './SubscriptionInsights';

interface Summary {
  assets?: {
    total: number;
    assigned: number;
    pendingAcknowledgements: number;
    warrantyExpiring: number;
  };
  tickets?: {
    total: number;
    open: number;
    inProgress: number;
    completed: number;
    unassigned: number;
  };
  unknownCounts?: { warrantyExpiry: number; amcExpiry: number; financePending: number };
  imports?: { quarantined: number };
}
interface ExecutiveData {
  assetsByTeam: TeamStatusRow[];
  needsAttention: {
    pendingFinance: number;
    leftHoldersWithAssets: number;
    warrantyExpiring30: number;
    amcExpiring30: number;
    openHighTickets: number;
  };
  ticketTrends: {
    weeks: TrendWeek[];
    teams: {
      teamId: string;
      teamName: string;
      opened: number;
      completed: number;
      medianResolutionHours: number | null;
    }[];
  };
}
interface AdminData {
  filters: { fy: number; fyLabel: string };
  kpis: {
    totalAssets: number;
    totalSpend: number;
    fySpend: number;
    missingCost: number;
    assigned: number;
    assignedPct: number;
    openTickets: number;
    warrantyExpiring: number;
  };
  spendByYear: { label: string; spend: number; count: number }[];
  spendByCategory: { label: string; spend: number; count: number }[];
  spendByDepartment: { label: string; spend: number; count: number }[];
  statusCounts: { label: string; count: number }[];
  ticketWeeks: { weekStart: string; opened: number; completed: number }[];
  expiring: {
    assetId: string;
    assetCode: string;
    assetType: string;
    kind: 'Warranty' | 'AMC';
    date: string;
  }[];
  topReported: { assetId: string; assetCode: string; assetType: string; tickets: number }[];
  financeGaps: {
    assetId: string;
    assetCode: string;
    assetType: string;
    missingCost: boolean;
    missingDate: boolean;
  }[];
  recentActivity: { action: string; entityType: string; actor: string; occurredAt: string }[];
  /** When the figures were computed; totals are refreshed in the background. */
  asOf?: string;
}
type Filters = {
  fy: string;
  departmentId: string;
  category: string;
  yearOnly?: string;
  teamId?: string;
};
const noFilters: Filters = { fy: '', departmentId: '', category: '' };

const plain = (n: number) => n.toLocaleString('en-IN');

export interface Figure {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  to?: string;
}
const figureColumns: Record<number, string> = {
  2: 'sm:grid-cols-2',
  3: 'sm:grid-cols-3',
  4: 'sm:grid-cols-2 xl:grid-cols-4',
  6: 'sm:grid-cols-2 xl:grid-cols-3',
};
/**
 * The second line of figures under a dashboard's headline tiles: one quiet panel with the name on
 * the left and the number on the right. A zero is grey, so only real numbers stand out.
 * Made for 2, 3, 4 or 6 figures, which leave no gap in the last row.
 */
export function FigureStrip({ items }: { items: Figure[] }) {
  return (
    <ul
      className={cx(
        'm-0 grid list-none gap-px overflow-hidden rounded-xl border border-gray-200 bg-gray-100 p-0',
        figureColumns[items.length],
      )}
    >
      {items.map((item) => {
        const quiet = item.value === '0' || item.value === '₹0';
        const body = (
          <>
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-gray-800">{item.label}</span>
              {item.detail ? <span className="block text-xs text-gray-500">{item.detail}</span> : null}
            </span>
            <span
              className={cx(
                'text-lg font-semibold whitespace-nowrap tabular-nums',
                item.value === '—' ? 'text-gray-400' : quiet ? 'text-gray-500' : 'text-navy-900',
              )}
            >
              {item.value}
            </span>
          </>
        );
        const cell = 'flex h-full items-center gap-3 bg-white px-4 py-2.5';
        return (
          <li key={item.label} className="min-w-0">
            {item.to ? (
              <Link
                to={item.to}
                className={cx(cell, 'no-underline transition-colors hover:bg-gray-50 focus-visible:-outline-offset-2')}
              >
                {body}
              </Link>
            ) : (
              <div className={cell}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** ₹ in Indian units for headline numbers: ₹4.2 Cr, ₹18.5 L, ₹45,999. */
export function inrShort(value: number) {
  if (value >= 1e7) return `₹${(value / 1e7).toFixed(value >= 1e8 ? 0 : 1)} Cr`;
  if (value >= 1e5) return `₹${(value / 1e5).toFixed(value >= 1e6 ? 0 : 1)} L`;
  return formatInr(value);
}

function useAdminData(filters: Filters) {
  return useQuery({
    queryKey: ['dashboard-admin', filters],
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<AdminData>(`/dashboard/admin${queryString(filters)}`, { signal }),
  });
}

type Tone = 'danger' | 'warning' | 'neutral';
export interface AttentionItem {
  label: string;
  count: number | undefined;
  to?: string;
  tone: Tone;
  /** The same fact in "Waiting on you" (its key), which is always on screen above. */
  waits?: string;
}
const toneDot: Record<Tone, string> = {
  danger: 'bg-red-600',
  warning: 'bg-yellow-500',
  neutral: 'bg-navy-500',
};

export function AttentionList({ items }: { items: AttentionItem[] }) {
  const open = items.filter((i) => (i.count ?? 0) > 0);
  const clear = items.filter((i) => !((i.count ?? 0) > 0));
  const row = (item: AttentionItem) => {
    const active = (item.count ?? 0) > 0;
    const body = (
      <>
        <span
          className={cx(
            'size-2 shrink-0 rounded-full',
            active ? toneDot[item.tone] : 'bg-gray-200',
          )}
          aria-hidden="true"
        />
        <span className={cx('min-w-0 flex-1 text-sm', active ? 'text-gray-800' : 'text-gray-400')}>
          {item.label}
        </span>
        <span
          className={cx(
            'text-sm tabular-nums',
            active ? 'font-semibold text-gray-900' : 'text-gray-400',
          )}
        >
          {item.count == null ? '—' : plain(item.count)}
        </span>
        <svg
          viewBox="0 0 16 16"
          className={cx(
            'size-3.5 shrink-0',
            item.to ? 'text-gray-400 group-hover:text-navy-700' : 'invisible',
          )}
          aria-hidden="true"
        >
          <path d="m6 4 4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
      </>
    );
    const cls = 'group flex min-h-9 max-[650px]:min-h-[44px] items-center gap-3 px-1 py-2';
    return (
      <li key={item.label} className="-mb-px border-b border-gray-100">
        {item.to ? (
          <Link
            to={item.to}
            className={cx(cls, 'rounded-md no-underline hover:bg-gray-50 focus-visible:-outline-offset-2')}
          >
            {body}
          </Link>
        ) : (
          <div className={cls}>{body}</div>
        )}
      </li>
    );
  };
  return (
    <>
      {open.length === 0 ? (
        <p className="m-0 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800">
          Everything is in order. Nothing needs action right now.
        </p>
      ) : null}
      {/* The last line of the list falls just outside it and is cut off. */}
      {open.length ? (
        <ul className="-my-1 grid gap-x-10 overflow-hidden lg:grid-cols-2 lg:[&>li:last-child:nth-child(odd)]:col-span-2">{open.map(row)}</ul>
      ) : null}
      {/* Clear checks are not listed as rows of zeros: one quiet line says what was checked. */}
      {clear.length && open.length ? (
        <p className="mt-3 mb-0 flex items-start gap-2 border-t border-gray-100 pt-3 text-xs leading-relaxed text-gray-500">
          <svg
            viewBox="0 0 16 16"
            className="mt-0.5 size-3.5 shrink-0 text-sky-600"
            aria-hidden="true"
          >
            <path
              d="m3.5 8.5 3 3 6-7"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>
            No problems with:{' '}
            {clear.map((c) => c.label.charAt(0).toLowerCase() + c.label.slice(1)).join(', ')}.
          </span>
        </p>
      ) : null}
    </>
  );
}

/** The small link at the right of a card's title. On phones it is easier to tap, in the same space. */
export const openLink = (to: string, label = 'Open') => (
  <Link
    to={to}
    className="shrink-0 text-xs font-medium text-navy-700 no-underline hover:text-navy-500 max-[650px]:-mx-2 max-[650px]:-my-4 max-[650px]:px-2 max-[650px]:py-4"
  >
    {label}
  </Link>
);

/**
 * Charts over the whole register (the warranty register rows the dashboard already loads):
 * cover ending by month, missing details, most-reported assets and the age of the fleet.
 * Every bar that has a matching list opens it.
 */
export function RegisterCharts({
  topReported,
  first,
}: {
  /** A card of the page's own, shown before the others in the same grid. */
  first?: ReactNode;
  /** Leave out to hide the most-reported card (e.g. on team dashboards). */
  topReported?: { assetId: string; assetCode: string; assetType: string; tickets: number }[];
}) {
  // Counts come from the server (one small summary), so this stays quick on a large register.
  const s = useCareSummary('warranty').data;
  const months = (s?.months ?? []).slice(0, 6);
  const g = s?.gaps;
  const gaps = [
    ...(g?.purchaseCost != null
      ? [{ label: 'Purchase cost', value: g.purchaseCost, to: '/assets?attention=no_cost' }]
      : []),
    ...(g?.purchaseDate != null
      ? [{ label: 'Purchase date', value: g.purchaseDate, to: '/assets?attention=no_date' }]
      : []),
    ...(s?.warranty
      ? [
          {
            label: 'Warranty end date',
            value: s.warranty.missing,
            to: '/warranty-expiry?show=missing',
          },
        ]
      : []),
    ...(s?.insurance
      ? [{ label: 'Insurance cover', value: s.insurance.missing, to: '/insurance?show=missing' }]
      : []),
    ...(g?.location != null ? [{ label: 'Location', value: g.location }] : []),
  ];
  const ageLabels = ['< 1 yr', '1–2 yrs', '2–3 yrs', '3–4 yrs', '4–5 yrs', '5+ yrs'];
  const ages = (s?.ages ?? []).map((value, i) => ({
    label: ageLabels[i],
    value,
    detail: `${ageLabels[i]}: ${value} assets`,
  }));
  const undated = g?.purchaseDate ?? 0;

  return (
    <div className={cx('grid gap-6', topReported || first ? 'lg:grid-cols-2' : 'lg:grid-cols-3')}>
      {first}
      <Card title="Warranty and AMC ending, next 6 months" action={openLink('/warranty-expiry')}>
        <ColumnChart
          valueLabel="Ending"
          labelHeader="Month"
          empty="Nothing ends in the next 6 months"
          format={(n) => `${n} ending`}
          shortFormat={(n) => String(n)}
          items={months.map((m) => {
            const label = new Date(m.month).toLocaleDateString('en-IN', { month: 'short' });
            return {
              label,
              value: m.warranty + m.amc,
              detail: `${label}: ${m.warranty} warranty, ${m.amc} AMC`,
            };
          })}
        />
      </Card>
      <Card title="Missing details">
        <BarList valueLabel="Assets" empty="Every asset has its key details" items={gaps} />
      </Card>
      {topReported ? (
        <Card title="Most-reported assets" action={openLink('/tickets')}>
          <BarList
            valueLabel="Tickets"
            empty="No tickets raised against assets yet"
            items={topReported.map((r) => ({
              label: `${r.assetCode} · ${r.assetType}`,
              value: r.tickets,
              to: `/assets/${r.assetId}`,
            }))}
          />
        </Card>
      ) : null}
      <Card title="Assets by age">
        <ColumnChart
          valueLabel="Assets"
          labelHeader="Age"
          empty="No purchase dates recorded"
          format={(n) => `${n} assets`}
          shortFormat={(n) => String(n)}
          items={ages}
        />
        {undated ? (
          <p className="mt-2 text-xs text-gray-500">{undated} assets have no purchase date.</p>
        ) : null}
      </Card>
    </div>
  );
}

function FilterSelect({
  id,
  label,
  value,
  onChange,
  options,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="flex min-w-40 flex-col gap-1 text-xs font-medium text-gray-500 max-sm:min-w-0">
      <span>{label}</span>
      <Select
        label=""
        htmlFor={id}
        ariaLabel={label}
        value={value}
        onChange={onChange}
        className="h-9"
        options={options}
      />
    </div>
  );
}

/** The dashboard's sections; one shows at a time, picked with the buttons under the title. */
type Section = 'work' | 'overview' | 'attention' | 'assets' | 'subscriptions' | 'spend' | 'depreciation' | 'tickets';

/** Segmented section buttons: one row that scrolls sideways on a phone instead of wrapping. */
export function SectionTabs<T extends string>({
  sections,
  value,
  onChange,
}: {
  sections: { key: T; label: string; badge?: number }[];
  value: T;
  onChange: (key: T) => void;
}) {
  // Keep the chosen tab in view when the bar scrolls sideways (phones).
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = bar.current;
    if (!box) return;
    // Centred, and only the bar moves: the page itself must not jump.
    const centre = () => {
      const el = box.querySelector<HTMLElement>('[aria-selected="true"]');
      if (el) box.scrollLeft = el.offsetLeft - (box.clientWidth - el.offsetWidth) / 2;
    };
    centre();
    // The tabs get wider when the font or a count badge arrives; keep the chosen one in view.
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(centre);
    for (const tab of box.children) watch.observe(tab);
    return () => watch.disconnect();
  }, [value, sections.length]);
  return (
    <div
      ref={bar}
      role="tablist"
      aria-label="Sections"
      className="relative flex max-w-full gap-1 overflow-x-auto rounded-xl border border-gray-200 bg-white p-1 [scrollbar-width:none] sm:self-start [&::-webkit-scrollbar]:hidden"
    >
      {sections.map((s) => (
        <button
          key={s.key}
          type="button"
          role="tab"
          aria-selected={value === s.key}
          onClick={() => onChange(s.key)}
          className={cx(
            'inline-flex shrink-0 items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium whitespace-nowrap transition-colors',
            value === s.key ? 'bg-navy-700 text-white' : 'text-gray-700 hover:bg-gray-100',
          )}
        >
          {s.label}
          {s.badge ? (
            <span
              className={cx(
                'rounded-md px-1.5 py-px text-xs font-semibold tabular-nums',
                value === s.key ? 'bg-white text-navy-700' : 'bg-red-50 text-red-700',
              )}
            >
              {s.badge}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

export function OverviewDashboard({
  assetCare,
  subscriptions,
  assetInsights,
  depreciation,
  work,
  showTickets = true,
}: {
  /**
   * The role's own work as the first tab (e.g. Finance's review queue). When given, the page opens
   * on it and its label names the page.
   */
  work?: { label: string; badge?: number; content: ReactNode };
  /** Tickets tab; off for roles that do not handle support tickets (e.g. Finance). */
  showTickets?: boolean;
  assetCare?: ReactNode;
  subscriptions?: ReactNode;
  assetInsights?: ReactNode;
  /** The Depreciation section, for the page's year ('' = all) and team; only for those who may see the books. */
  depreciation?: (fy: string, team: string) => ReactNode;
}) {
  const { user } = useSession();
  const now = new Date();
  // The master picker: one financial year and one team for the whole page (kept in the address).
  const { fy, setFy, team, setTeam, withYear } = useDashboardYear();
  const [picked, setPicked] = useState({ departmentId: '', category: '' });
  const filters: Filters = { ...picked, fy, teamId: team };
  const setFilters = (next: Filters) => {
    setPicked({ departmentId: next.departmentId, category: next.category });
    if (next.fy !== fy) setFy(next.fy);
  };
  const refs = useReferences();
  // Which section shows, kept in the address so a refresh or a shared link opens the same one.
  const [params, setParams] = useSearchParams();
  const sectionParam = params.get('section');
  const home: Section = work ? 'work' : 'overview';
  const section: Section =
    sectionParam === 'overview' ||
    sectionParam === 'attention' ||
    sectionParam === 'assets' ||
    sectionParam === 'spend' ||
    (sectionParam === 'tickets' && showTickets) ||
    (sectionParam === 'subscriptions' && subscriptions) ||
    (sectionParam === 'depreciation' && depreciation)
      ? sectionParam
      : home;
  const setSection = (next: Section) => {
    const out = new URLSearchParams(params);
    if (next === home) out.delete('section');
    else out.set('section', next);
    setParams(out, { replace: true });
  };
  const summary = useQuery({
    queryKey: ['dashboard'],
    queryFn: ({ signal }) => api<Summary>('/dashboard', { signal }),
  });
  const exec = useQuery({
    queryKey: ['dashboard', 'executive'],
    queryFn: ({ signal }) => api<ExecutiveData>('/dashboard/executive', { signal }),
  });
  // With a year chosen, the headline figures count only assets bought in that year.
  const all = useAdminData(
    fy ? { ...noFilters, fy, yearOnly: '1', teamId: team } : { ...noFilters, teamId: team },
  );
  const spend = useAdminData(filters);
  // Once the open section is ready, fetch the next ones quietly, one at a time (the server is
  // small), so switching to them is immediate.
  const client = useQueryClient();
  const ready = !all.isPending && !exec.isPending && !spend.isPending;
  const warmSubscriptions = !!subscriptions;
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const timer = setTimeout(async () => {
      await client.prefetchQuery(spendInsightsQuery(filters));
      if (!live || !warmSubscriptions) return;
      await client.prefetchQuery({
        queryKey: ['subscriptions', 'summary'],
        queryFn: ({ signal }) => api('/subscriptions/summary', { signal }),
      });
      if (live) await client.prefetchQuery(subscriptionInsightsQuery);
    }, 1000);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [client, ready, warmSubscriptions, filters.fy, filters.teamId, filters.departmentId, filters.category]);
  // Risk figures for the Overview tab, for the same team as the rest of the page.
  const insurance = useCareSummary('insurance', canSeeInsurance(user), team).data;
  const warranty = useCareSummary('warranty', canSeeWarranty(user), team).data;
  const withTeam = (path: string) =>
    team ? `${path}${path.includes('?') ? '&' : '?'}team=${team}` : path;
  const isAdmin = can(user, 'system.admin');
  /** The asset catalog with the Spend filters (year, department, category) plus `extra`. */
  function spendLink(extra: Record<string, string>) {
    const params = new URLSearchParams();
    if (filters.fy) params.set('fy', filters.fy);
    if (filters.departmentId) params.set('departmentId', filters.departmentId);
    if (filters.category) params.set('category', filters.category);
    if (filters.teamId) params.set('owningTeamId', filters.teamId);
    for (const [key, value] of Object.entries(extra)) params.set(key, value);
    return `/assets?${params}`;
  }
  /** Spend lists departments by name; the catalog filters by id ("none" = no department). */
  function departmentIdFor(name: string) {
    if (name === 'No department') return 'none';
    return refs.data?.departments.find((d) => d.name === name)?.id;
  }

  const attention = exec.data?.needsAttention;
  const waiting = useWaitingKeys();
  const k = all.data?.kpis;
  const statuses = all.data?.statusCounts ?? [];
  const totalAssets = k?.totalAssets ?? 0;
  const inStore = statuses.find((s) => s.label === 'In Store')?.count ?? 0;
  const teams = exec.data ? teamTotals(exec.data.assetsByTeam) : [];
  const teamCount = teams.reduce((sum, t) => sum + t.count, 0);

  const items: AttentionItem[] = [
    {
      label: 'Waiting for Finance review',
      count: attention?.pendingFinance,
      waits: 'finance_review',
      // Only Finance can open the review queue; others (e.g. Executive) just see the count.
      to: can(user, 'asset.finance_edit') ? '/finance' : '/assets?attention=finance_pending',
      tone: 'warning',
    },
    {
      label: 'Assets held by people who have left',
      count: attention?.leftHoldersWithAssets,
      to: '/assets?attention=left_holder',
      tone: 'danger',
    },
    {
      label: 'Warranty ending in 30 days',
      count: attention?.warrantyExpiring30,
      to: '/warranty-expiry?show=due30',
      tone: 'warning',
    },
    {
      label: 'AMC ending in 30 days',
      count: attention?.amcExpiring30,
      to: '/warranty-expiry?cover=amc&show=due30',
      tone: 'warning',
    },
    {
      label: 'Not yet confirmed by the holder',
      count: summary.data?.assets?.pendingAcknowledgements,
      to: '/assets?attention=unconfirmed',
      tone: 'neutral',
    },
    ...(isAdmin && IMPORT_TOOLS_ENABLED
      ? [
          {
            label: 'Import rows to review',
            count: summary.data?.imports?.quarantined,
            to: '/admin/imports',
            tone: 'neutral' as Tone,
          },
        ]
      : []),
    {
      label: 'Assets missing purchase cost',
      count: k?.missingCost,
      to: '/assets?attention=no_cost',
      tone: 'neutral',
    },
    {
      label: 'Assets with unknown warranty date',
      count: summary.data?.unknownCounts?.warrantyExpiry,
      to: '/warranty-expiry?show=missing',
      tone: 'neutral',
    },
  ];
  const openItems = items.filter((i) => (i.count ?? 0) > 0);
  const openCount = openItems.length;
  // On the Overview tab, only what "Waiting on you" above does not say already. That panel counts all
  // teams, so with one team picked its own number is shown here too.
  const attentionNow = openItems.filter((i) => team || !i.waits || !waiting.has(i.waits)).slice(0, 6);

  const error = summary.error ?? exec.error ?? all.error ?? spend.error ?? refs.error;
  const categories = refs.data?.values.filter((v) => v.kind.toLowerCase() === 'category') ?? [];

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="m-0 text-2xl font-semibold tracking-tight text-navy-900 max-[650px]:text-xl">Overview</h1>
          {fy || team ? (
            <p className="mt-1 mb-0 text-sm text-navy-700">
              Showing{' '}
              {team
                ? `${refs.data?.teams?.find((t) => t.id === team)?.name ?? 'one team'}’s assets`
                : 'assets'}
              {fy ? ` bought in ${fyText(fy)} (1 April ${fy} to 31 March ${Number(fy) + 1})` : ''}.{' '}
              <button
                type="button"
                className="text-navy-700 font-medium no-underline hover:text-navy-500"
                onClick={() => {
                  setFy('');
                  setTeam('');
                }}
              >
                Show everything
              </button>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-end gap-2 max-sm:grid max-sm:w-full max-sm:grid-cols-2">
          <FilterSelect
            id="dash-year-top"
            label="Financial year"
            value={fy}
            onChange={setFy}
            options={[{ value: '', label: 'All years' }, ...fyOptions(now)]}
          />
          <FilterSelect
            id="dash-team-top"
            label="Team"
            value={team}
            onChange={setTeam}
            options={[
              { value: '', label: 'All teams' },
              ...(refs.data?.teams ?? [])
                .filter((t) => t.active || t.id === team)
                .map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
          {can(user, 'asset.create') ? (
            <Link to="/assets/new" className={cx(buttonClass(), 'max-sm:col-span-2 max-[650px]:h-[44px]')}>
              Add asset
            </Link>
          ) : null}
        </div>
      </header>

      <ErrorNotice
        error={error}
        retry={() => {
          void summary.refetch();
          void exec.refetch();
          void all.refetch();
          void spend.refetch();
          void refs.refetch();
        }}
      />

      {/* What is pending on this person (approvals, reviews, tickets…), above every tab. */}
      <WaitingOnYou />

      <SectionTabs
        value={section}
        onChange={setSection}
        sections={[
          ...(work ? [{ key: 'work' as const, label: work.label, badge: work.badge }] : []),
          { key: 'overview', label: 'Overview' },
          { key: 'attention', label: 'Needs attention', badge: openCount || undefined },
          { key: 'assets', label: 'Asset insights' },
          // Subscriptions get their own tab (only for those who may view them), apart from assets.
          ...(subscriptions
            ? [{ key: 'subscriptions' as const, label: 'Subscription insights' }]
            : []),
          { key: 'spend', label: 'Spend insights' },
          ...(depreciation ? [{ key: 'depreciation' as const, label: 'Depreciation' }] : []),
          ...(showTickets ? [{ key: 'tickets' as const, label: 'Tickets' }] : []),
        ]}
      />

      {/* Switching sections replays the page's opening animation (slide up, bars grow, numbers count). */}
      <PageReveal revealKey={section} onMount={false}>
        <div className="flex flex-col gap-6">
          {section === 'work' && work ? (
            work.content
          ) : section === 'assets' ? (
            assetInsights ? (
              <div className="[&>section]:mt-0">{assetInsights}</div>
            ) : (
              <p className="text-sm text-gray-500">No asset insights for your role.</p>
            )
          ) : section === 'subscriptions' ? (
            <div>{subscriptions}</div>
          ) : section === 'depreciation' && depreciation ? (
            <div>{depreciation(fy, team)}</div>
          ) : all.isPending || exec.isPending ? (
            <Loading label="Loading dashboard…" />
          ) : (
            <>
              {section === 'overview' ? (
                <>
                  {/* What to act on comes first, then the figures. */}
                  {attentionNow.length ? (
                    <Card
                      title="Needs attention"
                      action={
                        <button
                          type="button"
                          className="-my-3 text-xs font-medium text-navy-700 hover:text-navy-500"
                          onClick={() => setSection('attention')}
                        >
                          See all {openCount}
                        </button>
                      }
                    >
                      <AttentionList items={attentionNow} />
                    </Card>
                  ) : null}
                  <div className="grid gap-3">
                    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                      <StatTile
                        label="Total assets"
                        value={plain(totalAssets)}
                        detail={fy ? `Bought in ${fyText(fy)}` : 'In the register'}
                        to={withYear('/assets')}
                      />
                      <StatTile
                        label="Assigned"
                        value={plain(k?.assigned ?? 0)}
                        detail={`${k?.assignedPct ?? 0}% of ${fy ? 'these' : 'all'} assets`}
                        to={withYear('/assets?status=In%20Use')}
                      />
                      <StatTile
                        label="Total spend"
                        value={inrShort(k?.totalSpend ?? 0)}
                        detail="Recorded purchase cost"
                      />
                      <StatTile
                        label={`Spend in ${all.data?.filters.fyLabel ?? 'this FY'}`}
                        value={inrShort(k?.fySpend ?? 0)}
                        detail="April to March"
                      />
                    </div>

                    {/* Stock, and what can go wrong (cover, service, people who left), for the same team. */}
                    <FigureStrip
                      items={[
                        {
                          label: 'In store',
                          value: plain(inStore),
                          detail: 'Ready to issue',
                          to: withYear('/assets?status=In%20Store'),
                        },
                        {
                          label: 'Value not insured',
                          value: insurance?.value ? inrShort(insurance.value.atRisk) : '—',
                          detail: insurance?.insurance
                            ? `${plain(insurance.insurance.missing + insurance.insurance.expired)} assets without cover`
                            : 'Purchase cost without live cover',
                          to: withTeam('/insurance?show=missing,expired'),
                        },
                        {
                          label: 'Warranty ending in 90 days',
                          value: warranty?.warranty
                            ? plain(warranty.warranty.due30 + warranty.warranty.due90)
                            : '—',
                          detail: warranty?.warranty
                            ? `${plain(warranty.warranty.expired)} already ended`
                            : 'Warranty dates',
                          to: withTeam('/warranty-expiry?show=due30,due90'),
                        },
                        {
                          label: 'Open tickets',
                          value: plain(k?.openTickets ?? 0),
                          detail: `${plain(summary.data?.tickets?.unassigned ?? 0)} without an owner`,
                          to: showTickets ? '/tickets' : undefined,
                        },
                        {
                          label: 'High-priority tickets',
                          value: plain(attention?.openHighTickets ?? 0),
                          detail: 'Open, high or urgent',
                          to: showTickets ? '/tickets' : undefined,
                        },
                        {
                          label: 'Held by people who left',
                          value: plain(attention?.leftHoldersWithAssets ?? 0),
                          detail: 'Assets to recover',
                          to: '/assets?attention=left_holder',
                        },
                      ]}
                    />
                  </div>

                  <div className="grid gap-6 lg:grid-cols-2">
                    <Card title="Assets by status">
                      <DonutChart
                        valueLabel="Assets"
                        labelHeader="Status"
                        centerLabel="Assets"
                        empty="No assets yet"
                        items={statuses.map((s) => ({
                          label: s.label,
                          value: s.count,
                          to: withYear(`/assets?status=${encodeURIComponent(s.label)}`),
                        }))}
                      />
                    </Card>
                    <Card title={fy ? 'Assets by team, all years' : 'Assets by team'}>
                      <BarList
                        valueLabel="Assets"
                        empty="No team-owned assets yet"
                        items={teams.map((t) => ({
                          label: t.label,
                          value: t.count,
                          // Long enough to sit under the name, which fills the card beside the ring.
                          note: [
                            t.value ? inrShort(t.value) : '',
                            `${Math.round((t.count / Math.max(1, teamCount)) * 100)}% of assets`,
                          ]
                            .filter(Boolean)
                            .join(' · '),
                          to: `/assets?owningTeamId=${t.teamId}`,
                        }))}
                      />
                    </Card>
                  </div>
                </>
              ) : null}

              {section === 'attention' ? (
                <>
                  <Card
                    title="Needs attention"
                    action={
                      openCount ? (
                        <span className="rounded-md bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">
                          {openCount} open
                        </span>
                      ) : null
                    }
                  >
                    <AttentionList items={items} />
                  </Card>
                  {assetCare ? <div>{assetCare}</div> : null}
                </>
              ) : null}

              {section === 'spend' ? (
                <section aria-labelledby="spend-heading" className="flex flex-col gap-6">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <h2 id="spend-heading" className="m-0 text-base font-semibold text-navy-900">
                        Spend
                      </h2>
                      <p className="m-0 text-xs text-gray-500">
                        Purchase cost of assets that have a price
                        {spend.isFetching && spend.data ? ' · updating…' : ''}
                      </p>
                      <Link
                        to={spendLink({})}
                        className="mt-1 inline-block text-xs text-navy-700 no-underline hover:text-navy-500"
                      >
                        {filters.fy
                          ? `See all assets bought in FY ${filters.fy}-${String(Number(filters.fy) + 1).slice(-2)}`
                          : 'See these assets in the catalog'}{' '}
                        →
                      </Link>
                    </div>
                    {/* Year and team come from the master picker at the top of the page. */}
                    <div className="flex flex-wrap gap-2">
                      <FilterSelect
                        id="dash-department"
                        label="Department"
                        value={filters.departmentId}
                        onChange={(departmentId) => setFilters({ ...filters, departmentId })}
                        options={[
                          { value: '', label: 'All departments' },
                          ...(refs.data?.departments ?? []).map((d) => ({
                            value: d.id,
                            label: `${d.name}${d.active ? '' : ' (inactive)'}`,
                          })),
                        ]}
                      />
                      <FilterSelect
                        id="dash-category"
                        label="Category"
                        value={filters.category}
                        onChange={(category) => setFilters({ ...filters, category })}
                        options={[
                          { value: '', label: 'All categories' },
                          ...categories.map((c) => ({
                            value: c.code,
                            label: `${c.label}${c.active ? '' : ' (inactive)'}`,
                          })),
                        ]}
                      />
                    </div>
                  </div>
                  <SpendInsights filters={filters} link={spendLink}>
                  <div
                    className={cx(
                      'grid gap-6 transition-opacity lg:grid-cols-3',
                      spend.isFetching && spend.data && 'opacity-70',
                    )}
                  >
                    <Card title="By financial year">
                      {/* Each year opens its assets in the catalog; the chosen year stays highlighted. */}
                      <ColumnChart
                        valueLabel="Spend"
                        empty="No priced assets yet"
                        format={formatInr}
                        shortFormat={inrShort}
                        items={(spend.data?.spendByYear ?? []).map((y) => {
                          const year = y.label.match(/\d{4}/)?.[0] ?? '';
                          return {
                            label: y.label.replace('FY ', ''),
                            value: y.spend,
                            detail: `${y.label}: ${formatInr(y.spend)} · ${y.count} assets`,
                            to: year ? spendLink({ fy: year }) : undefined,
                            selected: !!year && filters.fy === year,
                          };
                        })}
                      />
                    </Card>
                    <Card title="By category">
                      <BarList
                        valueLabel="Spend"
                        empty="No priced assets yet"
                        format={inrShort}
                        items={(spend.data?.spendByCategory ?? []).map((c) => ({
                          label: c.label,
                          value: c.spend,
                          note: `${plain(c.count)} assets`,
                          to: c.label === 'Other' ? undefined : spendLink({ category: c.label }),
                        }))}
                      />
                    </Card>
                    <Card title="By department">
                      <BarList
                        valueLabel="Spend"
                        empty="No priced assets yet"
                        format={inrShort}
                        items={(spend.data?.spendByDepartment ?? []).map((d) => {
                          const id = departmentIdFor(d.label);
                          return {
                            label: d.label,
                            value: d.spend,
                            note: `${plain(d.count)} assets`,
                            to: id ? spendLink({ departmentId: id }) : undefined,
                          };
                        })}
                      />
                    </Card>
                  </div>
                  </SpendInsights>
                </section>
              ) : null}

              {section === 'tickets' && showTickets ? (
                <section aria-label="Support tickets" className="flex flex-col gap-4">
                  <div className="grid gap-6 lg:grid-cols-5">
                    <div className="lg:col-span-5">
                      <FigureStrip
                        items={[
                          {
                            label: 'Open tickets',
                            value: plain(k?.openTickets ?? 0),
                            detail: 'Support requests',
                            to: showTickets ? '/tickets' : undefined,
                          },
                          {
                            label: 'High-priority open',
                            value: plain(exec.data?.needsAttention.openHighTickets ?? 0),
                            detail: 'Need a quick answer',
                            to: '/tickets?priority=HIGH',
                          },
                          {
                            label: 'Without an owner',
                            value: plain(summary.data?.tickets?.unassigned ?? 0),
                            detail: 'Nobody has taken them',
                            to: '/tickets?unowned=1',
                          },
                        ]}
                      />
                    </div>
                    <Card
                      title="Most-reported assets"
                      className="lg:col-span-2"
                      action={openLink('/tickets')}
                    >
                      <BarList
                        valueLabel="Tickets"
                        empty="No tickets raised against assets yet"
                        items={(all.data?.topReported ?? []).map((r) => ({
                          label: `${r.assetCode} · ${r.assetType}`,
                          value: r.tickets,
                          to: `/assets/${r.assetId}`,
                        }))}
                      />
                    </Card>
                    <Card title="Tickets, last 12 weeks" className="lg:col-span-3">
                      <PairedColumnChart
                        series={['Opened', 'Completed']}
                        empty="No tickets in the last 12 weeks"
                        xLabel={(key) => `Week of ${displayDate(key)}`}
                        points={(all.data?.ticketWeeks ?? []).map((w) => ({
                          key: w.weekStart,
                          label: displayDate(w.weekStart).replace(/,?\s*\d{4}$/, ''),
                          a: w.opened,
                          b: w.completed,
                        }))}
                      />
                      {exec.data?.ticketTrends.teams.length ? (
                        <div className="mt-4 grid gap-2 sm:grid-cols-3">
                          {exec.data.ticketTrends.teams.map((t) => (
                            <Link
                              key={t.teamId}
                              to={`/tickets?teamId=${t.teamId}`}
                              className="rounded-lg bg-gray-50 px-3 py-2 no-underline transition-colors hover:bg-navy-50"
                            >
                              <span className="block text-xs font-medium text-gray-700">
                                {t.teamName}
                              </span>
                              <span className="block text-[11px] text-gray-500">
                                {t.opened} opened · {t.completed} done
                                {t.medianResolutionHours == null
                                  ? ''
                                  : ` · usually ${formatHours(t.medianResolutionHours)}`}
                              </span>
                            </Link>
                          ))}
                        </div>
                      ) : null}
                    </Card>
                  </div>
                </section>
              ) : null}
            </>
          )}
        </div>
      </PageReveal>
    </div>
  );
}

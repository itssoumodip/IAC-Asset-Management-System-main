import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatInr } from '../admin-insights';
import { api } from '../api';
import { useSession } from '../session';
import { BarList, Card, ColumnChart, DonutChart, EmptyChart, StatTile } from './charts';
import { inrShort } from './OverviewDashboard';
import { canViewSubscriptions, type SubscriptionSummary } from './Subscriptions';
import { ErrorNotice, Loading, cx } from './ui';

type Group = { label: string | null; yearly: number; count: number };
/** A part is null when this person may not see the fields behind it. */
interface Insights {
  autoRenew: number | null;
  payments: {
    months: { month: string; cost: number; payments: number }[];
    total: number;
    undated: { count: number; yearly: number };
    unconverted: number;
    noCost: number;
  } | null;
  dearest: { id: string; name: string; yearly: number }[] | null;
  vendors: Group[] | null;
  audiences: Group[] | null;
  seats: {
    plans: number;
    seats: number;
    yearly: number | null;
    items: { id: string; name: string; free: number; seats: number; yearly: number | null }[];
  } | null;
  billed: { month: string; amount: number }[] | null;
  invoices: { pending: number; withoutInvoice: number } | null;
  missing: { cost: number | null; renewal: number | null; responsible: number | null; vendor: number | null };
}

export const subscriptionInsightsQuery = {
  queryKey: ['subscriptions', 'insights'],
  queryFn: ({ signal }: { signal?: AbortSignal }) => api<Insights>('/subscription-insights', { signal }),
};

const plain = (n: number) => n.toLocaleString('en-IN');
const plural = (n: number, one: string) => `${plain(n)} ${one}${n === 1 ? '' : 's'}`;
const monthName = (month: string) => new Date(`${month}T00:00:00`).toLocaleDateString('en-IN', { month: 'short' });
const openLink = (to: string, label = 'Open') => (
  <Link to={to} className="text-xs font-medium text-navy-700 no-underline hover:text-navy-500">
    {label}
  </Link>
);

/** Rows of a name, a line under it and a figure; the list form used by several cards here. */
function Rows({ rows }: { rows: { key: string; title: string; note?: ReactNode; value: ReactNode; to?: string }[] }) {
  return (
    <ul className="m-0 list-none divide-y divide-gray-100 p-0">
      {rows.map((row) => {
        const body = (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-gray-900">{row.title}</span>
              {row.note ? <span className="block truncate text-xs text-gray-500">{row.note}</span> : null}
            </span>
            <span className="text-sm font-medium whitespace-nowrap text-gray-900 tabular-nums">{row.value}</span>
          </>
        );
        return (
          <li key={row.key}>
            {row.to ? (
              <Link to={row.to} className="flex items-center gap-3 rounded-md py-2.5 no-underline hover:bg-gray-50">
                {body}
              </Link>
            ) : (
              <div className="flex items-center gap-3 py-2.5">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The dashboards' Subscription insights section: what it costs, when it is paid, for whom, and what is wasted or missing. */
export function SubscriptionInsights() {
  const { user } = useSession();
  const allowed = canViewSubscriptions(user);
  const summary = useQuery({
    queryKey: ['subscriptions', 'summary'],
    queryFn: ({ signal }) => api<SubscriptionSummary>('/subscriptions/summary', { signal }),
    enabled: allowed,
  });
  const insights = useQuery({ ...subscriptionInsightsQuery, enabled: allowed });
  if (!allowed) return null;
  const s = summary.data;
  const d = insights.data;
  if (!s || !d)
    return summary.error || insights.error ? (
      <ErrorNotice
        error={summary.error ?? insights.error}
        retry={() => {
          void summary.refetch();
          void insights.refetch();
        }}
      />
    ) : (
      <Loading label="Loading subscriptions…" />
    );
  const bars = (groups: Group[], blank: string, to?: (label: string) => string) => (
    <BarList
      valueLabel="Per year"
      empty="No paid subscriptions"
      format={inrShort}
      items={groups.map((g) => ({
        label: g.label ?? blank,
        value: g.yearly,
        note: plural(g.count, 'plan'),
        to: g.label && to ? to(g.label) : undefined,
      }))}
    />
  );
  const missing = [
    { key: 'cost', title: 'No cost', count: d.missing.cost, note: 'Not counted in any figure here' },
    { key: 'renewal', title: 'No renewal date', count: d.missing.renewal, note: 'Cannot remind you before it renews', to: '/subscriptions?renewal=none' },
    { key: 'responsible', title: 'No responsible person', count: d.missing.responsible, note: 'Nobody to ask about it' },
    { key: 'vendor', title: 'No vendor', count: d.missing.vendor, note: undefined },
    { key: 'invoice', title: 'No invoice added', count: d.invoices?.withoutInvoice, note: 'Paid plans only' },
  ].filter((m) => (m.count ?? 0) > 0);
  const left = [
    d.payments?.undated.count ? `${plural(d.payments.undated.count, 'plan')} without a renewal date` : '',
    s.rates.unconverted ? `${plural(s.rates.unconverted, 'plan')} in a currency without a rate` : '',
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Active plans"
          value={plain(s.live)}
          detail={[s.trials ? plural(s.trials, 'trial') : '', d.autoRenew == null ? '' : `${plain(d.autoRenew)} renew by themselves`].filter(Boolean).join(' · ') || undefined}
          to="/subscriptions"
        />
        <StatTile
          label="Cost per year"
          value={s.yearlySpend == null ? '—' : inrShort(s.yearlySpend)}
          detail={s.monthlySpend == null ? 'Hidden for your role' : `${inrShort(s.monthlySpend)} a month`}
        />
        <StatTile
          label="Renew in 30 days"
          value={plain(s.renewalsDue30)}
          detail={s.renewalsPassed ? `${plain(s.renewalsPassed)} past the renewal date` : 'None past the date'}
          to={s.renewalsDue30 || !s.renewalsPassed ? '/subscriptions?renewal=due30' : '/subscriptions?renewal=passed'}
        />
        <StatTile
          label="Paid seats not used"
          value={d.seats ? plain(d.seats.seats) : '—'}
          detail={d.seats?.yearly ? `${inrShort(d.seats.yearly)} a year` : d.seats?.seats ? undefined : 'Nothing wasted'}
        />
      </div>
      {/* An odd last card takes the full row instead of leaving a gap beside it. */}
      <div className="grid gap-6 lg:grid-cols-2 lg:[&>*:last-child:nth-child(odd)]:col-span-2">
        {d.payments ? (
          <Card title="To pay in the next 12 months">
            <ColumnChart
              valueLabel="To pay"
              labelHeader="Month"
              empty="No payments with a date"
              format={formatInr}
              shortFormat={inrShort}
              items={d.payments.months.map((m) => ({
                label: monthName(m.month),
                value: m.cost,
                detail: `${monthName(m.month)}: ${formatInr(m.cost)} · ${plural(m.payments, 'payment')}`,
              }))}
            />
            <p className="m-0 mt-3 text-xs text-gray-500">
              {inrShort(d.payments.total)} in total.{left.length ? ` Not included: ${left.join(', ')}.` : ''}
            </p>
          </Card>
        ) : null}
        {s.monthlySpend != null ? (
          <Card title="Cost by type" action={openLink('/subscriptions')}>
            <DonutChart
              valueLabel="Per month"
              labelHeader="Type"
              centerLabel="Per month"
              format={inrShort}
              empty="No paid subscriptions"
              items={s.byCategory.map((c) => ({ label: c.label, value: c.monthly, to: `/subscriptions?type=${encodeURIComponent(c.label)}` }))}
            />
          </Card>
        ) : null}
        {d.dearest ? (
          <Card title="Most expensive plans, per year">
            <BarList
              valueLabel="Per year"
              empty="No paid subscriptions"
              format={inrShort}
              items={d.dearest.map((p) => ({ label: p.name, value: p.yearly, to: `/subscriptions/${p.id}` }))}
            />
          </Card>
        ) : null}
        <Card title="Renewing soon" action={openLink('/subscriptions?renewal=due30', 'Next 30 days')}>
          {s.upcoming.length ? (
            <Rows
              rows={s.upcoming.map((u) => ({
                key: u.id,
                title: u.name,
                note:
                  u.days == null ? undefined : (
                    <span className={cx(u.days < 0 && 'font-medium text-red-700')}>
                      {u.days < 0 ? `${plural(-u.days, 'day')} past the date` : u.days === 0 ? 'Today' : `In ${plural(u.days, 'day')}`}
                      {u.autoRenew ? ' · renews by itself' : ' · needs renewing by hand'}
                    </span>
                  ),
                value: u.costInr == null ? '—' : formatInr(u.costInr),
                to: `/subscriptions/${u.id}`,
              }))}
            />
          ) : (
            <EmptyChart>Nothing renews in the next 60 days</EmptyChart>
          )}
        </Card>
        {d.vendors ? <Card title="By vendor, per year">{bars(d.vendors, 'Vendor not recorded', (v) => `/subscriptions?vendor=${encodeURIComponent(v)}`)}</Card> : null}
        {d.audiences ? <Card title="Who it is for, per year">{bars(d.audiences, 'Department not recorded')}</Card> : null}
        {d.billed ? (
          <Card
            title="Billed, last 12 months"
            action={d.invoices?.pending ? <span className="text-xs text-gray-500">{plain(d.invoices.pending)} waiting for review</span> : null}
          >
            <ColumnChart
              valueLabel="Billed"
              labelHeader="Month"
              empty="No subscription invoices with an amount yet"
              format={formatInr}
              shortFormat={inrShort}
              items={d.billed.map((m) => ({ label: monthName(m.month), value: m.amount, detail: `${monthName(m.month)}: ${formatInr(m.amount)}` }))}
            />
          </Card>
        ) : null}
        {d.seats ? (
          <Card title="Paid seats nobody uses">
            {d.seats.items.length ? (
              <Rows
                rows={d.seats.items.map((i) => ({
                  key: i.id,
                  title: i.name,
                  note: `${plain(i.free)} of ${plural(i.seats, 'seat')} free`,
                  value: i.yearly == null ? '' : `${inrShort(i.yearly)} a year`,
                  to: `/subscriptions/${i.id}`,
                }))}
              />
            ) : (
              <EmptyChart>Every paid seat is in use</EmptyChart>
            )}
          </Card>
        ) : null}
        {s.topPeople.length ? (
          <Card title="People with the most subscriptions">
            <BarList
              valueLabel="Subscriptions"
              items={s.topPeople.map((p) => ({ label: p.name, value: p.count, to: `/people/${p.userId}` }))}
            />
          </Card>
        ) : null}
        <Card title="Missing details">
          {missing.length ? (
            <Rows rows={missing.map((m) => ({ key: m.key, title: m.title, note: m.note, value: plain(m.count!), to: m.to }))} />
          ) : (
            <EmptyChart>Every subscription has its key details</EmptyChart>
          )}
        </Card>
      </div>
    </div>
  );
}

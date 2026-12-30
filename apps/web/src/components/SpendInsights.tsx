import type { ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatInr } from '../admin-insights';
import { api, queryString } from '../api';
import { BarList, Card, PairedColumnChart, StatTile } from './charts';
import { fyText } from './dashboard-year';
import { inrShort } from './OverviewDashboard';
import { ErrorNotice, Loading, displayDate } from './ui';

type Group = { label: string | null; spend: number; count: number };
interface Spend {
  /** The financial year the months show, by its first calendar year. */
  year: number;
  /** That year is not over yet. */
  running: boolean;
  totals: {
    spend: number;
    pieces: number;
    yearSpend: number;
    lastYearSpend: number;
    noInvoice: number;
    noInvoiceSpend: number;
    noCost: number;
    noDate: number;
    noDateSpend: number;
  };
  months: { month: string; spend: number; lastYear: number }[];
  teams: Group[];
  /** Null when this person may not see what single items cost, or that field. */
  types: Group[] | null;
  brands: Group[] | null;
  suppliers: Group[] | null;
  biggest:
    | {
        id: string;
        assetCode: string;
        assetType: string | null;
        description: string | null;
        pieces: number;
        cost: number;
        purchaseDate: string | null;
        supplier: string | null;
      }[]
    | null;
}

type SpendFilters = { fy: string; departmentId: string; category: string; teamId?: string };
export const spendInsightsQuery = (filters: SpendFilters) => ({
  queryKey: ['dashboard-spend', filters],
  queryFn: ({ signal }: { signal?: AbortSignal }) => api<Spend>(`/dashboard/spend${queryString(filters)}`, { signal }),
});

const plain = (n: number) => n.toLocaleString('en-IN');
const monthName = (month: string, year = false) =>
  new Date(`${month}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short', ...(year ? { year: 'numeric' } : {}) });

/** How this year compares with the one before, in words. */
function change(now: number, before: number) {
  if (!before) return 'Nothing to compare with last year';
  const pct = Math.round(((now - before) / before) * 100);
  return pct === 0 ? 'Same as last year' : `${Math.abs(pct)}% ${pct > 0 ? 'more' : 'less'} than last year`;
}

/** The Spend section: headline figures, the page's own charts (children), then when, on what, from whom and what is missing. */
export function SpendInsights({
  filters,
  link,
  children,
}: {
  children: ReactNode;
  filters: SpendFilters;
  /** The asset catalog with the page's filters plus these. */
  link: (extra: Record<string, string>) => string;
}) {
  const query = useQuery({ ...spendInsightsQuery(filters), placeholderData: keepPreviousData });
  if (!query.data)
    return (
      <>
        {query.isPending ? <Loading label="Loading spend details…" /> : <ErrorNotice error={query.error} retry={() => void query.refetch()} />}
        {children}
      </>
    );
  const { totals: t, year, running, months, teams, types, brands, suppliers, biggest } = query.data;
  const bars = (rows: Group[], blank: string, to?: (label: string) => string) => (
    <BarList
      valueLabel="Spend"
      empty="No priced assets yet"
      format={inrShort}
      items={rows.map((r) => ({
        label: r.label ?? blank,
        value: r.spend,
        note: `${plain(r.count)} ${r.count === 1 ? 'asset' : 'assets'}`,
        to: r.label && to ? to(r.label) : undefined,
      }))}
    />
  );
  const gaps = [
    { label: 'No purchase cost', count: t.noCost, note: 'Not counted in any figure here', to: link({ attention: 'no_cost' }) },
    { label: 'No invoice', count: t.noInvoice, note: `${inrShort(t.noInvoiceSpend)} of spend`, to: undefined },
    ...(filters.fy
      ? []
      : [{ label: 'No purchase date', count: t.noDate, note: `${inrShort(t.noDateSpend)} is in no year`, to: link({ attention: 'no_date' }) }]),
  ].filter((g) => g.count > 0);
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label={filters.fy ? `Spend in ${fyText(filters.fy)}` : 'Total spend'}
          value={inrShort(t.spend)}
          detail={`${plain(t.pieces)} assets with a price`}
          to={link({})}
        />
        <StatTile
          label={running ? 'This year so far' : `Whole of ${fyText(String(year))}`}
          value={inrShort(t.yearSpend)}
          detail={`${change(t.yearSpend, t.lastYearSpend)}${running && t.lastYearSpend ? ' by this date' : ''}`}
          to={link({ fy: String(year) })}
        />
        <StatTile label="Average price" value={t.pieces ? inrShort(t.spend / t.pieces) : '—'} detail="For one asset" />
        <StatTile
          label="Spend with an invoice"
          value={t.spend ? `${Math.floor(((t.spend - t.noInvoiceSpend) / t.spend) * 100)}%` : '—'}
          detail={t.noInvoice ? `${inrShort(t.noInvoiceSpend)} has none` : 'All of it'}
        />
      </div>
      {children}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Month by month">
          <PairedColumnChart
            series={[fyText(String(year)), fyText(String(year - 1))]}
            points={months.map((m) => ({ key: m.month, label: monthName(m.month), a: m.spend, b: m.lastYear }))}
            xLabel={(key) => monthName(key)}
            format={inrShort}
            period="month"
            empty="Nothing with a price and a date was bought in these two years"
          />
        </Card>
        <Card title="By team">
          {/* The longer line sits under each name, so three teams fill the card beside the chart. */}
          <BarList
            valueLabel="Spend"
            empty="No priced assets yet"
            format={inrShort}
            items={teams.map((r) => ({
              label: r.label ?? 'No team',
              value: r.spend,
              note: `${plain(r.count)} ${r.count === 1 ? 'asset' : 'assets'} · ${t.spend ? Math.round((r.spend / t.spend) * 100) : 0}% of spend`,
            }))}
          />
        </Card>
        {types ? <Card title="By product type">{bars(types, 'No type', (assetType) => link({ assetType }))}</Card> : null}
        {suppliers ? <Card title="By supplier">{bars(suppliers, 'Supplier not recorded', (supplier) => link({ supplier }))}</Card> : null}
        {brands ? <Card title="By brand">{bars(brands, 'Brand not recorded', (manufacturer) => link({ manufacturer }))}</Card> : null}
        <Card title="Missing details">
          {gaps.length ? (
            <ul className="m-0 list-none divide-y divide-gray-100 p-0">
              {gaps.map((g) => {
                const body = (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-gray-800">{g.label}</span>
                      <span className="block text-xs text-gray-500">{g.note}</span>
                    </span>
                    <span className="text-sm font-semibold text-gray-900 tabular-nums">{plain(g.count)}</span>
                  </>
                );
                return (
                  <li key={g.label}>
                    {g.to ? (
                      <Link to={g.to} className="flex items-center gap-3 rounded-md py-2.5 no-underline hover:bg-gray-50">
                        {body}
                      </Link>
                    ) : (
                      <div className="flex items-center gap-3 py-2.5">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="m-0 text-sm text-gray-500">Every asset here has a cost, a date and an invoice.</p>
          )}
        </Card>
      </div>
      {biggest?.length ? (
        <Card title="Biggest purchases">
          <ul className="m-0 list-none divide-y divide-gray-100 p-0">
            {biggest.map((b) => (
              <li key={b.id}>
                <Link to={`/assets/${b.id}`} className="flex items-center gap-4 rounded-md py-2.5 no-underline hover:bg-gray-50">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-gray-900">
                      {b.description || b.assetType || b.assetCode}
                      {b.pieces > 1 ? ` × ${plain(b.pieces)}` : ''}
                    </span>
                    <span className="block truncate text-xs text-gray-500">
                      {[b.assetCode, b.supplier, b.purchaseDate ? displayDate(b.purchaseDate) : 'No date'].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  <span className="text-sm font-semibold whitespace-nowrap text-gray-900 tabular-nums">{formatInr(b.cost)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}

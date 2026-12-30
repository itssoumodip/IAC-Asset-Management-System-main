import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { formatInr } from '../admin-insights';
import { BarList, Card, ColumnChart, DonutChart, StatTile, quietScroll } from './charts';
import { ErrorNotice, Loading, Select, cx } from './ui';
import { fyText, useDashboardYear } from './dashboard-year';
import { inrShort } from './OverviewDashboard';
import { fyOptions } from '../admin-insights';

interface Slice {
  label: string;
  count: number;
  value?: number;
}
export interface Holder {
  userId: string;
  name: string;
  department: string | null;
  count: number;
}
interface InsightsData {
  money: boolean;
  teamId: string | null;
  teams: { id: string; name: string; count: number }[];
  topHolders: Holder[];
  multiHolders: number;
  total: number;
  live: number;
  liveValue: number | null;
  byStatus: Slice[];
  byType: Slice[];
  byCategory: Slice[];
  byDepartment: (Slice & { id?: string | null })[];
  byCondition: Slice[];
  byLocation: (Slice & { id?: string | null })[];
  completeness: {
    total: number;
    serial: number;
    model: number;
    brand: number;
    cost: number;
    purchaseDate: number;
    warranty: number;
    location: number;
  };
  idle: { under30: number; to90: number; to180: number; over180: number };
  byYear: Slice[];
  bySupplier: Slice[];
  age: {
    underOne: number;
    oneToThree: number;
    threeToFive: number;
    overFive: number;
    unknown: number;
  };
  warranty: { expired: number; within30: number; within90: number; later: number; unknown: number };
  custody: { held: number; unheld: number };
  insurance: { insured: number; expiring90: number; uninsured: number };
  audit: { within12m: number; older: number; never: number };
}

/** Which charts each role sees, closest to their daily work first. */
export type InsightsVariant =
  'overview' | 'finance' | 'store' | 'auditor' | 'insurer' | 'procurement' | 'team' | 'employee';

type ChartKey =
  | 'holders'
  | 'category'
  | 'department'
  | 'type'
  | 'status'
  | 'condition'
  | 'year'
  | 'age'
  | 'warranty'
  | 'custody'
  | 'insurance'
  | 'audit'
  | 'supplier'
  | 'valueDepartment'
  | 'location'
  | 'completeness'
  | 'idle';

// Even counts so the two-column grid has no empty half-rows.
const CHARTS: Record<InsightsVariant, ChartKey[]> = {
  overview: [
    'department',
    'holders',
    'category',
    'type',
    'location',
    'status',
    'completeness',
    'idle',
    'year',
    'warranty',
    'age',
    'custody',
  ],
  finance: ['valueDepartment', 'year', 'supplier', 'age', 'type', 'completeness'],
  store: ['custody', 'idle', 'status', 'condition', 'location', 'type', 'department', 'holders'],
  auditor: [
    'audit',
    'completeness',
    'department',
    'location',
    'condition',
    'holders',
    'status',
    'custody',
  ],
  insurer: ['insurance', 'warranty', 'department', 'type', 'age', 'condition'],
  procurement: ['year', 'supplier', 'age', 'type', 'warranty', 'department'],
  team: [
    'department',
    'holders',
    'category',
    'type',
    'location',
    'status',
    'completeness',
    'idle',
    'warranty',
    'condition',
  ],
  employee: ['type', 'warranty'],
};

const plain = (n: number) => n.toLocaleString('en-IN');
/** Bar lists that show every row (no "Other"); long ones scroll inside the card. */
const ALL_ROWS = Number.POSITIVE_INFINITY;
/**
 * Every department (or place) with its own bar, largest first, "No department" included as a
 * row like the others; no "Other". About ten rows show, the rest scroll (no visible scrollbar),
 * so the card stays as tall as its neighbour.
 */
function GroupBars({
  rows,
  noneLabel,
  link,
}: {
  rows: { id?: string | null; label: string; count: number }[];
  noneLabel: string;
  link: (id: string) => string;
}) {
  const sorted = [...rows].sort((a, b) => b.count - a.count);
  return (
    <div className={cx('max-h-[17.5rem]', quietScroll)}>
      <BarList
        items={sorted.map((r) => ({
          label: r.id ? r.label : noneLabel,
          value: r.count,
          to: link(r.id ?? 'none'),
        }))}
        limit={ALL_ROWS}
        valueLabel="Assets"
        empty="No assets yet"
      />
    </div>
  );
}
export function useHolders() {
  return useQuery({
    queryKey: ['dashboard', 'holders'],
    queryFn: ({ signal }) => api<{ items: Holder[] }>('/dashboard/holders', { signal }),
    staleTime: 60_000,
  });
}

export function useBrands() {
  return useQuery({
    queryKey: ['dashboard', 'brands'],
    queryFn: ({ signal }) =>
      api<{ items: { name: string; count: number }[] }>('/dashboard/brands', { signal }),
    staleTime: 60_000,
  });
}

/**
 * Charts at the top of each dashboard, computed over the assets that person may see.
 * Financial year and team are page-wide (in the address). `pickers={false}` when the page already
 * has the master year / team picker (the Overview), so they are not shown twice.
 */
export function AssetInsights({
  variant,
  pickers = true,
}: {
  variant: InsightsVariant;
  pickers?: boolean;
}) {
  // '' = all years / every team the viewer can see; shared through the address with the whole page.
  const { fy, setFy, team: teamId, setTeam: chooseTeam } = useDashboardYear();
  const query = useQuery({
    queryKey: ['dashboard', 'insights', teamId, fy],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      if (teamId) params.set('teamId', teamId);
      if (fy) params.set('fy', fy);
      const search = params.toString();
      return api<InsightsData>(`/dashboard/insights${search ? `?${search}` : ''}`, { signal });
    },
    staleTime: 60_000,
    placeholderData: (previous) => previous,
  });
  // A team (from a link) the viewer does not see falls back to all teams.
  const staleTeam = !!teamId && !!query.data && !query.data.teams.some((t) => t.id === teamId);
  useEffect(() => {
    if (staleTeam) chooseTeam('');
  }, [staleTeam]);
  if (query.error) return <ErrorNotice error={query.error} retry={() => void query.refetch()} />;
  const d = query.data;
  // Say it is loading instead of showing an empty tab.
  if (!d) return <Loading label="Loading asset insights…" />;
  if (staleTeam || (d.total === 0 && !teamId && !fy)) return null;

  const counts = (items: Slice[]) => items.map((s) => ({ label: s.label, value: s.count }));
  // Chart links open the asset catalog with the same team and financial year chosen.
  const assetsLink = (key: string, value: string) =>
    `/assets?${new URLSearchParams({
      [key]: value,
      ...(teamId ? { owningTeamId: teamId } : {}),
      ...(fy ? { fy } : {}),
    })}`;
  const allLink = `/assets${teamId || fy ? `?${new URLSearchParams({ ...(teamId ? { owningTeamId: teamId } : {}), ...(fy ? { fy } : {}) })}` : ''}`;
  const teamName = d.teams.find((t) => t.id === teamId)?.name;
  const card = (key: ChartKey) => {
    switch (key) {
      case 'holders':
        return (
          <Card
            key={key}
            title="Who holds the most"
            action={
              <span className="text-xs text-gray-500">
                {plain(d.multiHolders)} hold more than one
              </span>
            }
          >
            {/* The top 10 people, each with their own bar (no "Other"); everyone is on People. */}
            <BarList
              items={d.topHolders.map((h) => ({
                label: h.name,
                value: h.count,
                note: h.department ?? undefined,
                to: assetsLink('holderId', h.userId),
              }))}
              limit={ALL_ROWS}
              valueLabel="Assets held"
              empty="Nobody holds an asset yet"
            />
          </Card>
        );
      case 'department':
        return (
          <Card
            key={key}
            title="Assets by department"
            action={
              <span className="text-xs text-gray-500">
                {plain(d.byDepartment.length)} departments
              </span>
            }
          >
            <GroupBars
              rows={d.byDepartment}
              noneLabel="No department"
              link={(id) => assetsLink('departmentId', id)}
            />
          </Card>
        );
      case 'location':
        return (
          <Card
            key={key}
            title="By location"
            action={
              <span className="text-xs text-gray-500">{plain(d.byLocation.length)} places</span>
            }
          >
            {/* Pie: the biggest places in colour, the smaller ones share one grey slice but
                each is still listed by name; every row opens its assets. */}
            <DonutChart
              items={[...d.byLocation]
                .sort((a, b) => b.count - a.count)
                .map((s) => ({
                  label: s.label,
                  value: s.count,
                  to: assetsLink('locationId', s.id ?? 'none'),
                }))}
              valueLabel="Assets"
              labelHeader="Location"
              centerLabel="Assets"
              empty="No assets yet"
              listAll
            />
          </Card>
        );
      case 'completeness': {
        // Share of assets with each detail filled in; a row opens the ones missing it.
        const c = d.completeness;
        const rows: [string, number, string, string][] = [
          ['Serial number', c.serial, 'serialNumber', '__blank__'],
          ['Model', c.model, 'model', '__blank__'],
          ['Brand', c.brand, 'manufacturer', 'none'],
          ['Location', c.location, 'locationId', 'none'],
          ['Warranty date', c.warranty, 'warrantyExpiry', '__blank__'],
          ['Purchase date', c.purchaseDate, 'purchaseDate', '__blank__'],
          ...(d.money
            ? ([['Purchase cost', c.cost, 'purchaseCost', '__blank__']] as [
                string,
                number,
                string,
                string,
              ][])
            : []),
        ];
        const filled = rows.reduce((sum, [, missing]) => sum + (c.total - missing), 0);
        const score =
          c.total && rows.length ? Math.round((filled / (c.total * rows.length)) * 100) : 100;
        return (
          <Card
            key={key}
            title="Data completeness"
            action={<span className="text-xs text-gray-500">{score}% filled in</span>}
          >
            <BarList
              items={rows.map(([label, missing, param, blank]) => ({
                label,
                value: c.total ? Math.round(((c.total - missing) / c.total) * 100) : 100,
                note: missing ? `${plain(missing)} missing` : 'complete',
                to: missing ? assetsLink(param, blank) : undefined,
              }))}
              format={(v) => `${v}%`}
              limit={ALL_ROWS}
              valueLabel="Filled in"
            />
          </Card>
        );
      }
      case 'idle':
        return (
          <Card
            key={key}
            title="Sitting in store"
            action={
              <span className="text-xs text-gray-500">Unassigned, by time since last moved</span>
            }
          >
            <ColumnChart
              items={[
                { label: 'Under 30 days', value: d.idle.under30 },
                { label: '30–90 days', value: d.idle.to90 },
                { label: '3–6 months', value: d.idle.to180 },
                { label: 'Over 6 months', value: d.idle.over180 },
              ].map((s) => ({ ...s, detail: `${s.label}: ${plain(s.value)}` }))}
              format={plain}
              valueLabel="Assets"
              labelHeader="Idle for"
              empty="Nothing is sitting in store"
            />
          </Card>
        );
      case 'valueDepartment':
        return (
          <Card key={key} title={d.money ? 'Purchase value by department' : 'Assets by department'}>
            <BarList
              items={d.byDepartment
                .map((s) => ({
                  label: s.label,
                  value: d.money ? (s.value ?? 0) : s.count,
                  note: `${plain(s.count)} assets`,
                }))
                .sort((a, b) => b.value - a.value)}
              format={d.money ? formatInr : plain}
              valueLabel={d.money ? 'Purchase value' : 'Assets'}
            />
          </Card>
        );
      case 'category':
        return (
          <Card key={key} title="By category">
            <div className={cx('max-h-80', quietScroll)}>
              <BarList
                items={d.byCategory.map((s) => ({
                  label: s.label,
                  value: s.count,
                  note: d.money ? inrShort(s.value ?? 0) : undefined,
                  to: assetsLink('category', s.label),
                }))}
                limit={Number.POSITIVE_INFINITY}
                valueLabel="Assets"
              />
            </div>
          </Card>
        );
      case 'type':
        return (
          <Card key={key} title="By subcategory">
            {/* Every subcategory (there are dozens, too many for a donut); the list scrolls. */}
            <div className={cx('max-h-80', quietScroll)}>
              <BarList
                items={counts(d.byType).map((s, _, all) => ({
                  ...s,
                  note: `${Math.round((s.value / all.reduce((sum, t) => sum + t.value, 0)) * 100)}%`,
                  to: assetsLink('assetType', s.label),
                }))}
                limit={Number.POSITIVE_INFINITY}
                valueLabel="Assets"
              />
            </div>
          </Card>
        );
      case 'status':
        return (
          <Card key={key} title="By status">
            <DonutChart
              items={counts(d.byStatus).map((s) => ({ ...s, to: assetsLink('status', s.label) }))}
              valueLabel="Assets"
              labelHeader="Status"
              centerLabel="Assets"
            />
          </Card>
        );
      case 'condition':
        return (
          <Card key={key} title="By condition">
            <DonutChart
              items={counts(d.byCondition)}
              valueLabel="Assets"
              labelHeader="Condition"
              centerLabel="Assets"
            />
          </Card>
        );
      case 'year':
        return (
          <Card key={key} title={d.money ? 'Purchases by year (value)' : 'Purchases by year'}>
            <ColumnChart
              items={d.byYear.map((s) => ({
                label: s.label,
                value: d.money ? (s.value ?? 0) : s.count,
                detail: `${plain(s.count)} assets`,
              }))}
              format={d.money ? formatInr : plain}
              shortFormat={d.money ? inrShort : plain}
              valueLabel={d.money ? 'Purchase value' : 'Assets'}
              labelHeader="Year"
            />
          </Card>
        );
      case 'supplier':
        return (
          <Card key={key} title="Top suppliers">
            <BarList
              items={d.bySupplier.map((s) => ({
                label: s.label,
                value: s.count,
                note: d.money ? formatInr(s.value ?? 0) : undefined,
              }))}
              valueLabel="Assets"
            />
          </Card>
        );
      case 'age':
        return (
          <Card key={key} title="Age of assets in use">
            <ColumnChart
              items={[
                { label: 'Under 1 yr', value: d.age.underOne },
                { label: '1–3 yrs', value: d.age.oneToThree },
                { label: '3–5 yrs', value: d.age.threeToFive },
                { label: 'Over 5 yrs', value: d.age.overFive },
                { label: 'Unknown', value: d.age.unknown },
              ]}
              format={plain}
              valueLabel="Assets"
              labelHeader="Age"
            />
          </Card>
        );
      case 'warranty':
        return (
          <Card key={key} title="Warranty">
            <DonutChart
              items={[
                { label: 'Expired', value: d.warranty.expired },
                { label: 'Ends within 30 days', value: d.warranty.within30 },
                { label: 'Ends in 30–90 days', value: d.warranty.within90 },
                { label: 'Covered beyond 90 days', value: d.warranty.later },
                { label: 'Not recorded', value: d.warranty.unknown },
              ]}
              valueLabel="Assets"
              labelHeader="Warranty"
              centerLabel="Assets"
            />
          </Card>
        );
      case 'custody':
        return (
          <Card key={key} title="Held by someone">
            <DonutChart
              items={[
                {
                  label: 'Held by a person',
                  value: d.custody.held,
                  to: assetsLink('status', 'In Use'),
                },
                { label: 'Not held', value: d.custody.unheld },
              ]}
              valueLabel="Assets"
              labelHeader="Custody"
              centerLabel="Assets"
            />
          </Card>
        );
      case 'insurance':
        return (
          <Card key={key} title="Insurance">
            <DonutChart
              items={[
                { label: 'Insured', value: d.insurance.insured },
                { label: 'Expiring in 90 days', value: d.insurance.expiring90 },
                { label: 'Not insured', value: d.insurance.uninsured },
              ]}
              valueLabel="Assets"
              labelHeader="Insurance"
              centerLabel="Assets"
            />
          </Card>
        );
      case 'audit':
        return (
          <Card key={key} title="Last audit">
            <DonutChart
              items={[
                { label: 'Audited in last 12 months', value: d.audit.within12m },
                { label: 'Audited over a year ago', value: d.audit.older },
                { label: 'Never audited', value: d.audit.never },
              ]}
              valueLabel="Assets"
              labelHeader="Audit"
              centerLabel="Assets"
            />
          </Card>
        );
    }
  };

  return (
    <section className="mt-8" aria-label="Asset charts">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="m-0 text-base font-semibold text-navy-900">Asset insights</h2>
          <span className="text-xs text-gray-500">
            {teamName ? `${teamName} team’s assets` : 'Based on the assets you can see'}
            {fy ? `, bought in ${fyText(fy)}` : ''}
          </span>
        </div>
        {pickers ? (
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-44">
              <Select
                label="Financial year"
                htmlFor="insights-fy"
                value={fy}
                onChange={setFy}
                options={[{ value: '', label: 'All years' }, ...fyOptions(new Date())]}
              />
            </div>
            {d.teams.length > 1 ? (
              <div className="w-56">
                <Select
                  label="Team"
                  htmlFor="insights-team"
                  value={teamId}
                  onChange={chooseTeam}
                  options={[
                    { value: '', label: 'All teams' },
                    ...d.teams.map((t) => ({
                      value: t.id,
                      label: `${t.name} (${plain(t.count)})`,
                    })),
                  ]}
                />
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      {d.total === 0 ? (
        <p className="mb-4 text-sm text-gray-500">
          {fy
            ? `No assets bought in ${fyText(fy)}${teamName ? ' for this team' : ''}.`
            : 'This team has no assets yet.'}
        </p>
      ) : null}
      {variant !== 'employee' ? (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {/* Counts pieces (61 chairs = 61). "In service" = every status except sold, disposed, lost, retired, scrapped or stolen. */}
          <StatTile
            label="Assets in service"
            value={plain(d.live)}
            detail={`${plain(d.total)} ${fy ? `bought in ${fyText(fy)}` : 'on the register'}, ${plain(d.total - d.live)} sold, disposed or lost`}
            to={allLink}
          />
          <StatTile
            label="Held by people"
            value={plain(d.custody.held)}
            detail={
              d.multiHolders === 1
                ? '1 person holds more than one'
                : `${plain(d.multiHolders)} people hold more than one`
            }
          />
          <StatTile
            label="Warranty ending in 90 days"
            value={plain(d.warranty.within30 + d.warranty.within90)}
            detail={`${plain(d.warranty.expired)} already expired`}
          />
          <StatTile
            label={d.money ? 'Cost of assets in service' : 'Departments'}
            value={
              d.money ? (
                // The exact rupees; smaller on phones so the figure stays inside the tile.
                <span className="whitespace-nowrap max-[650px]:text-base">{formatInr(d.liveValue ?? 0)}</span>
              ) : (
                plain(d.byDepartment.length)
              )
            }
            detail={d.money ? 'Purchase cost, before depreciation' : 'With assets'}
          />
        </div>
      ) : null}
      <div className="grid gap-6 lg:grid-cols-2">{CHARTS[variant].map(card)}</div>
    </section>
  );
}

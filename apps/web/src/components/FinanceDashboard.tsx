import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { formatInr } from '../admin-insights';
import { can, useSession } from '../session';
import type { References } from '../types';
import {
  BLOCKING,
  FIRST_FY,
  GAP_HELP,
  GAP_LABELS,
  GAP_LEVELS,
  currentFy,
  depreciationYearColumns,
  downloadFinanceWorkbook,
  financeQuery,
  fyLabel,
  fyOptions,
  sliceItems,
  sortGaps,
  type Book,
  type ExportData,
  type FinanceAssetRow,
  type Breakdown,
  type FinanceSummary,
  type ItBlockYear,
} from '../finance-dashboard';
import { BarList, Card, ColumnChart, DonutChart, EmptyChart, StatTile } from './charts';
import { inrShort } from './OverviewDashboard';
import {
  Drawer,
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  Select,
  buttonClass,
  cx,
  displayDate,
  inputClass,
  linkClass,
  noticeClass,
  tableClass,
  tableWrapClass,
} from './ui';

export type Tab = 'overview' | 'companies' | 'incomeTax' | 'gaps';
const plain = (n: number) => n.toLocaleString('en-IN');
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Summary' },
  { id: 'companies', label: 'Schedule II' },
  { id: 'incomeTax', label: 'Income Tax' },
  { id: 'gaps', label: 'Missing data' },
];
const money = (v: number | null | undefined) => (typeof v === 'number' ? formatInr(v) : '—');
const years = (v: number | null | undefined) => (typeof v === 'number' ? v.toFixed(1) : '—');

/** Finance dashboard: Schedule II and Income Tax depreciation side by side, with the data gaps that
 * keep assets out of the figures. Finance, Executive and Auditor; edits live in Depreciation settings. */
export function DepreciationReport({ embedded = false }: { embedded?: boolean } = {}) {
  const { user } = useSession();
  const [searchParams, setSearchParams] = useSearchParams();
  const canEdit = can(user, 'depreciation.manage_methods');
  const availableFys = fyOptions(new Date());
  const requestedFy = Number(searchParams.get('fy'));
  const currentYear = currentFy(new Date());
  const defaultFy = availableFys.includes(currentYear)
    ? currentYear
    : (availableFys[0] ?? currentYear);
  const fy = availableFys.includes(requestedFy) ? requestedFy : defaultFy;
  const setFy = (value: number) =>
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value === defaultFy) next.delete('fy');
      else next.set('fy', String(value));
      return next;
    });
  const [teamId, setTeamId] = useState('');
  const [category, setCategory] = useState('');
  const [locationId, setLocationId] = useState('');
  const tab = TABS.find((t) => t.id === searchParams.get('tab'))?.id ?? 'overview';
  const selectTab = (value: Tab) =>
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      if (value === 'overview') next.delete('tab');
      else next.set('tab', value);
      return next;
    });
  const [gap, setGap] = useState('');
  const [exporting, setExporting] = useState<string | null>(null);
  const filters = { fy, teamId, category, locationId };
  // Summary cards open another tab of this page, keeping the chosen year.
  const tabHref = (value: Tab) => {
    const next = new URLSearchParams(searchParams);
    if (value === 'overview') next.delete('tab');
    else next.set('tab', value);
    return `?${next}`;
  };

  const refs = useQuery({
    queryKey: ['references'],
    queryFn: ({ signal }) => api<References>('/references', { signal }),
    staleTime: 300_000,
  });
  const summary = useQuery({
    queryKey: ['finance-dashboard', 'summary', filters],
    queryFn: ({ signal }) =>
      api<FinanceSummary>(`/finance-dashboard/summary${financeQuery(filters)}`, { signal }),
    placeholderData: keepPreviousData,
  });

  const exportExcel = async () => {
    setExporting('Preparing the Excel file…');
    try {
      await downloadFinanceWorkbook(
        await api<ExportData>(`/finance-dashboard/export${financeQuery(filters)}`),
      );
      setExporting(null);
    } catch (e) {
      setExporting(e instanceof Error ? e.message : 'The export failed. Try again.');
    }
  };

  const categories = (refs.data?.values ?? []).filter((v) => v.kind === 'CATEGORY' && v.active);
  const s = summary.data?.fy === fy ? summary.data : undefined;
  const statusBadge = (book: Book, label: string) =>
    s ? (
      <span
        className={cx(
          'rounded-md px-2.5 py-1 text-xs font-semibold',
          s.status[book] === 'CLOSED' ? 'bg-navy-700 text-white' : 'bg-yellow-100 text-yellow-900',
        )}
      >
        {label}:{' '}
        {s.status[book] === 'CLOSED' ? `Closed ${displayDate(s.closedAt[book])}` : 'Provisional'}
      </span>
    ) : null;

  return (
    <div className="space-y-5">
      {embedded ? (
        <div className="flex justify-end">
          <div className="flex flex-wrap gap-2 print:hidden">
            <button
              type="button"
              className={buttonClass('secondary')}
              onClick={exportExcel}
              disabled={!!exporting && exporting.endsWith('…')}
            >
              Excel
            </button>
            <button
              type="button"
              className={buttonClass('secondary')}
              onClick={() => window.print()}
            >
              Print / PDF
            </button>
            {canEdit && (
              <Link to="/depreciation/settings" className={cx(buttonClass('secondary'), 'max-[650px]:min-h-[44px]')}>
                Settings
              </Link>
            )}
          </div>
        </div>
      ) : (
        <PageTitle
          eyebrow="Finance & reporting"
          title="Depreciation"
          description="Companies Act (Schedule II) and Income Tax Act."
          action={
            <div className="flex flex-wrap gap-2 print:hidden">
              <button
                type="button"
                className={buttonClass('secondary')}
                onClick={exportExcel}
                disabled={!!exporting && exporting.endsWith('…')}
              >
                Excel
              </button>
              <button
                type="button"
                className={buttonClass('secondary')}
                onClick={() => window.print()}
              >
                Print / PDF
              </button>
              {canEdit && (
                <Link to="/depreciation/settings" className={cx(buttonClass('secondary'), 'max-[650px]:min-h-[44px]')}>
                  Settings
                </Link>
              )}
            </div>
          }
        />
      )}
      {exporting && (
        <p role="status" className="text-sm text-gray-600 print:hidden">
          {exporting}
        </p>
      )}

      <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap print:hidden">
        <Select
          label="Financial year"
          htmlFor="fd-fy"
          value={String(fy)}
          onChange={(v) => setFy(Number(v))}
          options={availableFys.map((y) => ({ value: String(y), label: fyLabel(y) }))}
        />
        <Select
          label="Team"
          htmlFor="fd-team"
          value={teamId}
          onChange={setTeamId}
          options={[
            { value: '', label: 'All teams' },
            ...(refs.data?.teams ?? [])
              .filter((t) => t.active)
              .map((t) => ({ value: t.id, label: t.name })),
          ]}
        />
        <Select
          label="Category"
          htmlFor="fd-category"
          value={category}
          onChange={setCategory}
          options={[
            { value: '', label: 'All categories' },
            ...categories.map((c) => ({ value: c.code, label: c.label })),
          ]}
        />
        <Select
          label="Location"
          htmlFor="fd-location"
          value={locationId}
          onChange={setLocationId}
          options={[
            { value: '', label: 'All locations' },
            ...(refs.data?.locations ?? []).map((l) => ({
              value: l.id,
              label: l.path || l.name || l.code,
            })),
          ]}
        />
      </div>
      <div className="flex flex-wrap gap-2">
        <span className="rounded-md bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-800">
          {fyLabel(fy)}
        </span>
        {statusBadge('COMPANIES', 'Schedule II')}
        {statusBadge('INCOME_TAX', 'Income Tax')}
      </div>

      <div
        role="tablist"
        aria-label="Finance dashboard sections"
        className="flex gap-1 overflow-x-auto border-b border-gray-200 print:hidden"
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={cx(
              'whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold',
              tab === t.id ? 'border-navy-700 text-navy-700' : 'border-transparent text-gray-600',
            )}
            onClick={() => selectTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {summary.isError ? (
        <ErrorNotice error={summary.error} retry={() => summary.refetch()} />
      ) : !s ? (
        <Loading label="Working out both books…" />
      ) : tab === 'overview' ? (
        <DepreciationSummary
          s={s}
          linkTo={tabHref}
          filtered={Boolean(teamId || category || locationId)}
        />
      ) : tab === 'companies' ? (
        <AssetBook key={JSON.stringify(filters)} filters={filters} />
      ) : tab === 'incomeTax' ? (
        <IncomeTax fy={fy} />
      ) : (
        <Gaps key={JSON.stringify(filters)} s={s} filters={filters} gap={gap} setGap={setGap} />
      )}
    </div>
  );
}

/** Groups whose money is withheld (too few assets for a viewer who cannot see cost) are left out of charts. */
function shown(
  rows: Breakdown[],
): (Breakdown & { companiesBookValue: number; companiesCharge: number })[] {
  return rows.filter(
    (b): b is Breakdown & { companiesBookValue: number; companiesCharge: number } =>
      b.companiesBookValue != null && b.companiesCharge != null,
  );
}

const cardLink = 'text-xs font-medium text-navy-700 no-underline hover:text-navy-500';

/**
 * The depreciation summary: both books' headline figures, then the charts and checks. Used on the
 * Depreciation page (Summary tab) and in the Overview dashboard's Depreciation section.
 * `linkTo` gives the address of another tab of the Depreciation page; `filtered` says the
 * team / category / location filters are narrowing Schedule II (Income Tax blocks never are).
 */
export function DepreciationSummary({
  s,
  linkTo,
  filtered = false,
}: {
  s: FinanceSummary;
  linkTo: (tab: Tab) => string;
  filtered?: boolean;
}) {
  const c = s.companies;
  const it = s.incomeTax;
  const tiles = 'grid grid-cols-1 gap-3 sm:grid-cols-2 [&>*]:h-full';
  const columns = depreciationYearColumns(s.chargeByYear, s.fy);
  const byCategory = shown(s.byCategory);
  const checks = [
    // A standard value in use is not a problem to list here; the Missing data tab explains it.
    ...s.gaps.filter((g) => GAP_HELP[g.gap]?.level !== 'standard').map((g) => ({
      key: g.gap,
      label: GAP_LABELS[g.gap] ?? g.gap,
      count: g.count,
      note: BLOCKING.COMPANIES.includes(g.gap) || BLOCKING.INCOME_TAX.includes(g.gap) ? 'Left out' : 'Please check',
      to: linkTo('gaps'),
    })),
    ...(s.openingMissingBlocks.length
      ? [{ key: 'opening', label: 'Income Tax blocks without opening WDV', count: s.openingMissingBlocks.length,
          note: 'Left at nil', to: linkTo('incomeTax') }]
      : []),
  ];
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card title="Companies Act (Schedule II)" action={<Link to={linkTo('companies')} className={cardLink}>Asset schedule</Link>}>
          <div className={tiles}>
            <StatTile label="Gross block (cost)" value={money(c.cost)} detail={`${plain(c.assets)} assets`} />
            <StatTile label="Accumulated depreciation" value={money(c.accumulated)} detail="To the end of the year" />
            <StatTile label="Net book value" value={money(c.bookValue)} detail="Cost less depreciation" />
            <StatTile label={`Depreciation ${fyLabel(s.fy)}`} value={money(c.charge)} detail="Charge for the year" />
          </div>
        </Card>
        <Card
          title={filtered ? 'Income Tax Act (whole organisation)' : 'Income Tax Act (block of assets)'}
          action={<Link to={linkTo('incomeTax')} className={cardLink}>Blocks</Link>}
        >
          <div className={tiles}>
            <StatTile label="Opening WDV" value={money(it.opening)} detail="Start of the year" />
            <StatTile label="Additions" value={money(it.additions)} detail="Put to use this year" />
            <StatTile label="Closing WDV" value={money(it.bookValue)} detail="End of the year" />
            <StatTile
              label={`Depreciation ${fyLabel(s.fy)}`}
              value={money(it.charge)}
              detail={it.possibleGain > 0 ? `Short-term gain ${money(it.possibleGain)} (sec 50)` : 'Charge for the year'}
            />
          </div>
        </Card>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card title="Depreciation by year (Schedule II)">
          <ColumnChart
            items={columns}
            format={formatInr}
            shortFormat={inrShort}
            valueLabel="Depreciation"
            labelHeader="Financial year"
            empty={s.chargeByYear.some((y) => y.charge == null) ? 'Hidden for your role.' : 'No depreciation yet.'}
          />
          {columns.some((col) => col.label.endsWith('(est.)')) && (
            <p className="mt-3 text-xs text-gray-500">(est.) assumes today’s assets, with nothing bought or sold.</p>
          )}
        </Card>
        <Card title="Net book value by category">
          <DonutChart
            items={sliceItems(byCategory.map((b) => ({ label: b.label, value: b.companiesBookValue })))}
            format={inrShort}
            centerLabel="Net book value"
            valueLabel="Net book value"
            labelHeader="Category"
            empty="No assets."
          />
        </Card>
        <Card title={`Top categories by depreciation, ${fyLabel(s.fy)}`}>
          <BarList
            items={byCategory.map((b) => ({ label: b.label, value: b.companiesCharge }))}
            format={inrShort}
            valueLabel="Depreciation"
            limit={6}
            empty="No depreciation this year."
          />
        </Card>
        <Card title="Income Tax: closing WDV by block">
          <DonutChart
            items={sliceItems(it.blocks.map((b) => ({ label: b.label ?? b.blockCode, value: b.closing })))}
            format={inrShort}
            centerLabel="Closing WDV"
            valueLabel="Closing WDV"
            labelHeader="Block"
            empty="No block has a value yet."
          />
        </Card>
        <Card title="Life ending" action={<Link to={linkTo('companies')} className={cardLink}>Asset schedule</Link>}>
          <p className="mb-2 text-sm text-gray-600">
            {plain(c.fullyDepreciated)} fully depreciated · {plain(c.nearingEnd)} ending within a year
          </p>
          {s.lifeEnding.items.length ? (
            <ul className="divide-y divide-gray-100">
              {s.lifeEnding.items.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="min-w-0">
                    <Link to={`/assets/${a.id}`} className="font-medium text-navy-700 no-underline hover:text-navy-500">
                      {a.assetCode}
                    </Link>
                    <span className="block truncate text-xs text-gray-500">{a.description} · {a.category}</span>
                  </span>
                  <span className="shrink-0 text-right text-xs">
                    <span className="block font-medium text-gray-900">
                      {a.fullyDepreciated ? 'Fully depreciated' : `${years(a.lifeLeft)} yrs left`}
                    </span>
                    {a.bookValue != null && <span className="text-gray-500">{money(a.bookValue)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyChart>No asset is at the end of its life.</EmptyChart>
          )}
        </Card>
        <Card title="Data checks" action={<Link to={linkTo('gaps')} className={cardLink}>Missing data</Link>}>
          {checks.length ? (
            <ul className="divide-y divide-gray-100">
              {checks.map((k) => (
                <li key={k.key}>
                  <Link to={k.to} className="flex items-center justify-between gap-3 py-2 text-sm no-underline">
                    <span className="min-w-0 text-gray-700">{k.label}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="font-medium text-gray-900 tabular-nums">{plain(k.count)}</span>
                      <span
                        className={cx(
                          'rounded-md px-2 py-0.5 text-xs font-semibold',
                          k.note === 'Please check' ? 'bg-gray-100 text-gray-700' : 'bg-red-50 text-red-700',
                        )}
                      >
                        {k.note}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyChart>No data problems.</EmptyChart>
          )}
        </Card>
      </div>
    </div>
  );
}

/** The Overview dashboard's Depreciation section: the same summary for the dashboard's year and team. */
export function DepreciationOverview({ fy, teamId }: { fy: number; teamId: string }) {
  const filters = { fy, teamId, category: '', locationId: '' };
  const summary = useQuery({
    queryKey: ['finance-dashboard', 'summary', filters],
    queryFn: ({ signal }) =>
      api<FinanceSummary>(`/finance-dashboard/summary${financeQuery(filters)}`, { signal }),
    placeholderData: keepPreviousData,
  });
  const s = summary.data?.fy === fy ? summary.data : undefined;
  const page = (tab: Tab = 'overview') => {
    const p = new URLSearchParams();
    if (tab !== 'overview') p.set('tab', tab);
    if (fy !== currentFy(new Date())) p.set('fy', String(fy));
    const q = p.toString();
    return `/depreciation${q ? `?${q}` : ''}`;
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-600">
          {fyLabel(fy)}
          {s ? ` · Schedule II ${s.status.COMPANIES === 'CLOSED' ? 'closed' : 'provisional'} · Income Tax ${s.status.INCOME_TAX === 'CLOSED' ? 'closed' : 'provisional'}` : ''}
        </p>
      </div>
      {summary.isError ? (
        <ErrorNotice error={summary.error} retry={() => void summary.refetch()} />
      ) : !s ? (
        <Loading label="Working out both books…" />
      ) : (
        <DepreciationSummary s={s} linkTo={page} filtered={Boolean(teamId)} />
      )}
    </div>
  );
}
function useAssets(book: Book, filters: Record<string, string | number>, page: number, gap = '') {
  return useQuery({
    queryKey: ['finance-dashboard', 'assets', book, filters, page, gap],
    queryFn: ({ signal }) =>
      api<{ items: FinanceAssetRow[]; total: number; pageSize: number }>(
        `/finance-dashboard/assets${financeQuery({ ...filters, book, page, gap } as any)}`,
        { signal },
      ),
    placeholderData: keepPreviousData,
  });
}

const dash = <span className="text-gray-400">—</span>;
/** The two statements have many money columns: tighter cells and two-line headings keep them all on a laptop. */
const compactColumns = '[&_th]:px-2! [&_th]:align-bottom [&_th]:whitespace-normal! [&_td]:min-w-0! [&_td]:px-2!';

function AssetBook({
  filters,
}: {
  filters: { fy: number; teamId: string; category: string; locationId: string };
}) {
  const book: Book = 'COMPANIES';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<FinanceAssetRow | null>(null);
  const query = useAssets(book, { ...filters, ...(search ? { search } : {}) }, page);
  const rows = query.data?.items ?? [];
  const pages = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.pageSize)) : 1;
  return (
    <Panel
      title="Asset schedule (Schedule II)"
      action={
        <input
          aria-label="Search assets"
          placeholder="Search code or description"
          className={cx(inputClass, 'w-56 print:hidden')}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      }
    >
      {query.isError ? (
        <ErrorNotice error={query.error} retry={() => query.refetch()} />
      ) : !query.data ? (
        <Loading />
      ) : !rows.length ? (
        <Empty compact title="No assets match these filters" />
      ) : (
        <>
          <div className={tableWrapClass}>
            <table className={cx(tableClass, compactColumns)}>
              <thead>
                <tr>
                  <th className="sticky left-0 bg-white">Asset</th>
                  <th>Put to use</th>
                  <th className="text-right">Cost / residual value</th>
                  <th className="text-right">Life / used / left (years)</th>
                  <th>Method / rate</th>
                  <th className="text-right">Opening</th>
                  <th className="text-right">Depreciation</th>
                  <th className="text-right">Accumulated</th>
                  <th className="text-right">Book value</th>
                  <th>Flags</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="cursor-pointer" onClick={() => setOpen(r)}>
                    <td className="sticky left-0 bg-white">
                      {/* A button, so the schedule also opens from the keyboard; the row handles the click. */}
                      <button type="button" className="font-medium text-navy-700 hover:text-navy-500" aria-haspopup="dialog">
                        {r.assetCode}
                      </button>
                      <span className="block max-w-44 truncate text-xs text-gray-600" title={r.description}>
                        {r.description}
                      </span>
                      <span className="block max-w-44 truncate text-xs text-gray-500">{r.category}</span>
                    </td>
                    <td className="whitespace-nowrap">{r.putToUse ? displayDate(r.putToUse) : dash}</td>
                    <td className="text-right">
                      {money(r.purchaseCost)}
                      <span className="block text-xs text-gray-500">{money(r.residualValue)}</span>
                    </td>
                    <td className="text-right whitespace-nowrap">
                      {years(r.usefulLifeYears)} / {years(r.lifeUsed)} / {years(r.lifeLeft)}
                    </td>
                    <td>
                      {r.depreciationMethod ?? dash}{' '}
                      {r.ratePercent != null ? `${r.ratePercent}%` : ''}
                    </td>
                    <td className="text-right">{money(r.opening)}</td>
                    <td className="text-right">{money(r.charge)}</td>
                    <td className="text-right">{money(r.accumulated)}</td>
                    <td className="text-right">{money(r.bookValue)}</td>
                    <td className="max-w-32 text-xs">
                      {r.fullyDepreciated && (
                        <span className="mr-1 font-semibold text-gray-700">Fully depreciated</span>
                      )}
                      {r.nearingEnd && (
                        <span className="mr-1 font-semibold text-navy-700">Nearing end</span>
                      )}
                      {r.gaps
                        .filter(
                          (g) =>
                            BLOCKING[book].includes(g) ||
                            g === 'NO_INVOICE' ||
                            g === 'NOT_IN_CLOSED_YEAR',
                        )
                        .map((g) => (
                          <span key={g} className={cx('mr-1', BLOCKING[book].includes(g) ? 'text-red-700' : 'text-gray-600')}>
                            {GAP_LABELS[g]}
                          </span>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center justify-between gap-2 text-sm print:hidden">
            <span>
              {query.data.total} assets · page {page} of {pages}
            </span>
            <span className="flex gap-2">
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                Previous
              </button>
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </span>
          </div>
        </>
      )}
      <ScheduleDrawer row={open} onClose={() => setOpen(null)} />
    </Panel>
  );
}

function ScheduleDrawer({ row, onClose }: { row: FinanceAssetRow | null; onClose: () => void }) {
  const query = useQuery({
    queryKey: ['finance-dashboard', 'schedule', row?.id],
    enabled: !!row,
    queryFn: ({ signal }) =>
      api<{
        companies: {
          fy: number;
          opening: number;
          charge: number;
          closing: number;
          accumulated: number;
          source: string;
        }[];
        incomeTax: { fy: number; opening: number; charge: number; closing: number }[];
        itBlockCode: string | null;
        moneyHidden: boolean;
      }>(`/finance-dashboard/assets/${row!.id}/schedule`, { signal }),
  });
  const d = query.data;
  return (
    <Drawer
      open={!!row}
      title={row ? `${row.assetCode}: depreciation schedule` : ''}
      description={row?.description}
      onClose={onClose}
    >
      {row && (
        <div className="space-y-4 text-sm">
          <p>
            <Link to={`/assets/${row.id}`} className="font-semibold text-navy-700 no-underline hover:text-navy-500">
              Open the asset
            </Link>
            {row.scheduleIIEntry && (
              <span className="block text-gray-600">Schedule II: {row.scheduleIIEntry}</span>
            )}
          </p>
          {query.isError ? (
            <ErrorNotice error={query.error} />
          ) : !d ? (
            <Loading />
          ) : d.moneyHidden ? (
            <p>Hidden for your role.</p>
          ) : (
            <>
              <h3 className="font-semibold">Schedule II, year by year</h3>
              <ScheduleTable rows={d.companies} />
              <h3 className="pt-2 font-semibold">Income Tax, year by year</h3>
              {d.itBlockCode ? (
                <>
                  <p className="text-xs text-gray-600">
                    Block: {d.itBlockCode}. The Income Tax Act works out depreciation for the whole
                    block, so these figures for one asset are a guide; the block totals are on the
                    Income Tax tab.
                  </p>
                  <ScheduleTable rows={d.incomeTax} />
                </>
              ) : (
                <p className="text-gray-600">
                  This asset is not in an Income Tax block yet. Choose its block in Depreciation
                  settings.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </Drawer>
  );
}

function ScheduleTable({
  rows,
}: {
  rows: { fy: number; opening: number; charge: number; closing: number }[];
}) {
  if (!rows.length) return <p className="text-gray-600">No figures yet.</p>;
  return (
    <div className={tableWrapClass}>
      <table className={tableClass}>
        <thead>
          <tr>
            <th>Year</th>
            <th className="text-right">Opening</th>
            <th className="text-right">Depreciation</th>
            <th className="text-right">Closing</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.fy}>
              <td>{fyLabel(r.fy)}</td>
              <td className="text-right">{money(r.opening)}</td>
              <td className="text-right">{money(r.charge)}</td>
              <td className="text-right">{money(r.closing)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function IncomeTax({ fy }: { fy: number }) {
  const blocks = useQuery({
    queryKey: ['finance-dashboard', 'it-blocks', fy],
    queryFn: ({ signal }) =>
      api<{ items: ItBlockYear[] }>(`/finance-dashboard/it-blocks?fy=${fy}`, { signal }),
  });
  const items = blocks.data?.items ?? [];
  // Column totals from the rows themselves, so each column adds up on screen.
  const sum = (pick: (b: ItBlockYear) => number) => items.reduce((n, b) => n + (pick(b) ?? 0), 0);
  const noOpening = items.filter((b) => b.openingMissing && b.ratePercent > 0).length;
  return (
    <div className="space-y-5">
      {noOpening ? (
        <div className={noticeClass('warning')} role="status">
          <strong>
            {noOpening === 1 ? 'One block has' : `${noOpening} blocks have`} no starting WDV for 1
            April {FIRST_FY}.
          </strong>{' '}
          Their figures count only assets added since then, so they are lower than the tax return.
          Enter the starting WDV in <Link to="/depreciation/settings">Depreciation settings</Link>.
        </div>
      ) : null}
      <Panel
        title="Block of assets"
        action={
          <span className="text-xs text-gray-600">Whole organisation; filters do not apply</span>
        }
      >
        {blocks.isError ? (
          <ErrorNotice error={blocks.error} />
        ) : !blocks.data ? (
          <Loading />
        ) : (
          <div className={tableWrapClass}>
            <table className={cx(tableClass, compactColumns)}>
              <thead>
                <tr>
                  <th className="sticky left-0 bg-white">Block</th>
                  <th className="text-right">Rate</th>
                  <th className="text-right">Opening WDV</th>
                  <th className="text-right">Additions (180 days or more)</th>
                  <th className="text-right">Additions (under 180 days, half rate)</th>
                  <th className="text-right">Sale proceeds</th>
                  <th className="text-right">Depreciation</th>
                  <th className="text-right">Closing WDV</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {items.map((b) => (
                  <tr key={b.blockCode}>
                    <td className="sticky left-0 bg-white font-semibold whitespace-normal!">
                      {b.label ?? b.blockCode}
                    </td>
                    <td className="text-right">{b.ratePercent}%</td>
                    <td className="text-right">{money(b.opening)}</td>
                    <td className="text-right">{money(b.additionsFull)}</td>
                    <td className="text-right">{money(b.additionsHalf)}</td>
                    <td className="text-right">{money(b.saleProceeds)}</td>
                    <td className="text-right">{money(b.depreciation)}</td>
                    <td className="text-right">{money(b.closing)}</td>
                    <td className="max-w-44 text-xs">
                      {b.openingMissing && b.ratePercent > 0 && (
                        <span className="block text-red-700">
                          Starting WDV ({FIRST_FY}) not entered
                        </span>
                      )}
                      {(b.proceedsMissing ?? 0) > 0 && (
                        <span className="block text-red-700">
                          Sale price missing for {b.proceedsMissing} disposed{' '}
                          {b.proceedsMissing === 1 ? 'asset' : 'assets'}
                        </span>
                      )}
                      {b.ceased && (
                        <span className="block text-red-700">
                          Block ceased: gain or loss under sec 50
                        </span>
                      )}
                      {b.possibleGain > 0 && (
                        <span className="block text-red-700">
                          Short-term capital gain {money(b.possibleGain)} (sec 50)
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className="sticky left-0 bg-white">Total</td>
                  <td />
                  <td className="text-right">{money(sum((b) => b.opening))}</td>
                  <td className="text-right">{money(sum((b) => b.additionsFull))}</td>
                  <td className="text-right">{money(sum((b) => b.additionsHalf))}</td>
                  <td className="text-right">{money(sum((b) => b.saleProceeds))}</td>
                  <td className="text-right">{money(sum((b) => b.depreciation))}</td>
                  <td className="text-right">{money(sum((b) => b.closing))}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Gaps({
  s,
  filters,
  gap,
  setGap,
}: {
  s: FinanceSummary;
  filters: { fy: number; teamId: string; category: string; locationId: string };
  gap: string;
  setGap: (g: string) => void;
}) {
  const { user } = useSession();
  const [page, setPage] = useState(1);
  const levels = GAP_LEVELS.map((l) => ({ ...l, gaps: s.gaps.filter((g) => (GAP_HELP[g.gap]?.level ?? 'check') === l.level) }))
    .filter((l) => l.gaps.length);
  const selected = gap || levels[0]?.gaps[0]?.gap || '';
  const query = useAssets('COMPANIES', filters, page, selected);
  if (!s.gaps.length) return <Empty title="Nothing is missing for these filters." />;
  const pages = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.pageSize)) : 1;
  const help = GAP_HELP[selected];
  const inSettings = selected === 'NO_IT_BLOCK' || selected === 'NOT_IN_CLOSED_YEAR';
  const mayFix = can(user, 'asset.finance_edit');
  return (
    <div className="space-y-5">
      {levels.map((l) => (
        <section key={l.level} aria-label={l.title}>
          <h2 className={cx('mb-2 text-sm font-semibold', l.level === 'fix' ? 'text-red-700' : 'text-gray-700')}>{l.title}</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {l.gaps.map((g) => (
              <button
                key={g.gap}
                type="button"
                aria-pressed={selected === g.gap}
                onClick={() => {
                  setGap(g.gap);
                  setPage(1);
                }}
                className={cx(
                  'flex flex-col items-start justify-start rounded-xl border bg-white p-3 text-left hover:border-navy-300 hover:bg-navy-50 sm:p-4',
                  selected === g.gap ? 'border-navy-700' : 'border-gray-200',
                )}
              >
                <span className="block text-sm text-gray-600">{GAP_LABELS[g.gap] ?? g.gap}</span>
                <span className="block text-xl font-semibold text-gray-900 sm:text-2xl">{g.count.toLocaleString('en-IN')}</span>
                <span className="block text-xs text-gray-600">
                  {[
                    g.cost != null && g.cost > 0 ? `${formatInr(g.cost)} of cost` : g.gap === 'NO_COST' ? 'Amount not known' : '',
                    l.level === 'fix' && !BLOCKING.COMPANIES.includes(g.gap) ? 'Income Tax only' : '',
                  ].filter(Boolean).join(' · ')}
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
      <Panel title={GAP_LABELS[selected] ?? 'Assets'}>
        {help ? (
          <dl className="mb-4 grid gap-x-4 gap-y-1 rounded-lg bg-gray-50 px-4 py-3 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="font-medium text-gray-900">Issue</dt>
            <dd className="m-0 text-gray-700">{help.problem}</dd>
            <dt className="font-medium text-gray-900">What to do</dt>
            <dd className="m-0 text-gray-700">
              {help.solution}
              {inSettings && can(user, 'depreciation.manage_methods') ? (
                <Link to="/depreciation/settings" className={cx(linkClass, 'ml-2')}>Open Depreciation settings</Link>
              ) : null}
            </dd>
          </dl>
        ) : null}
        {query.isError ? (
          <ErrorNotice error={query.error} />
        ) : !query.data ? (
          <Loading />
        ) : (
          <>
            {/* The same table (cards on a phone) as the other tabs, with a direct way to fix each asset. */}
            <div className={tableWrapClass}>
              <table className={tableClass}>
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Category</th>
                    <th>Team</th>
                    <th>Issues on this asset</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {query.data.items.map((r) => (
                    <tr key={r.id}>
                      <td>
                        <Link
                          to={`/assets/${r.id}`}
                          className="font-medium text-navy-700 no-underline hover:text-navy-500"
                        >
                          {r.assetCode}
                        </Link>
                        <span className="block text-xs text-gray-500">{r.description}</span>
                      </td>
                      <td>{r.category}</td>
                      <td>{r.teamName}</td>
                      <td>
                        {sortGaps(r.gaps).map((g) => (
                          <span
                            key={g}
                            className={cx('block', GAP_HELP[g]?.level === 'fix' ? 'text-red-700' : GAP_HELP[g]?.level === 'standard' ? 'text-gray-500' : 'text-gray-800')}
                          >
                            {GAP_LABELS[g] ?? g}
                          </span>
                        ))}
                      </td>
                      <td className="text-right">
                        <Link
                          to={mayFix && !inSettings ? `/assets/${r.id}/edit${help?.field ? `#${help.field}` : ''}` : `/assets/${r.id}`}
                          aria-label={`${mayFix && !inSettings ? 'Fix' : 'Open'} ${r.assetCode}`}
                          className={cx(buttonClass('secondary', 'sm'), 'no-underline')}
                        >
                          {mayFix && !inSettings ? (help?.level === 'standard' ? 'Change' : 'Fix') : 'Open'}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between text-sm print:hidden">
              <span>{query.data.total} assets</span>
              <span className="flex gap-2">
                <button
                  type="button"
                  className={buttonClass('secondary', 'sm')}
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className={buttonClass('secondary', 'sm')}
                  disabled={page >= pages}
                  onClick={() => setPage(page + 1)}
                >
                  Next
                </button>
              </span>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}

/** On the home dashboard: a bar that takes the person to the Depreciation page. */
export function DepreciationSection() {
  return (
    <Link
      to="/depreciation"
      className="flex items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 no-underline print:hidden"
    >
      <span>
        <span className="block text-base font-semibold text-navy-700">Depreciation</span>
        <span className="block text-xs text-gray-600">
          Companies Act (Schedule II) and Income Tax Act
        </span>
      </span>
      <span className={buttonClass('secondary', 'sm')}>Open</span>
    </Link>
  );
}

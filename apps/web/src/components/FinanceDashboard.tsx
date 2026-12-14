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
  GAP_LABELS,
  currentFy,
  downloadFinanceWorkbook,
  financeQuery,
  fyLabel,
  fyOptions,
  type Book,
  type ExportData,
  type FinanceAssetRow,
  type Breakdown,
  type FinanceSummary,
  type ItBlockYear,
} from '../finance-dashboard';
import { BarList, Card, StatTile } from './charts';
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
  noticeClass,
  tableClass,
  tableWrapClass,
} from './ui';

type Tab = 'overview' | 'companies' | 'incomeTax' | 'gaps';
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
          s.status[book] === 'CLOSED' ? 'bg-[#333F90] text-white' : 'bg-[#F0C63E]/40 text-gray-900',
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
              <Link to="/depreciation/settings" className={buttonClass('secondary')}>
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
                <Link to="/depreciation/settings" className={buttonClass('secondary')}>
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

      <div className="flex flex-wrap items-end gap-3 print:hidden">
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
              tab === t.id ? 'border-[#333F90] text-[#333F90]' : 'border-transparent text-gray-600',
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
        <Overview s={s} />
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

function Overview({ s }: { s: FinanceSummary }) {
  const c = s.companies;
  const it = s.incomeTax;
  const left = s.notIncluded.COMPANIES;
  // Tiles open another tab of this page, keeping the chosen year and filters.
  const [params] = useSearchParams();
  const tabHref = (tab: Tab) => {
    const next = new URLSearchParams(params);
    next.set('tab', tab);
    return `?${next}`;
  };
  // Same look as the dashboards: a titled card per book, every tile the same height.
  const grid = 'grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4 [&>*]:h-full';
  return (
    <div className="flex flex-col gap-6">
      <Card
        title="Companies Act (Schedule II)"
        action={
          <Link
            to={tabHref('companies')}
            className="text-xs font-medium text-navy-700 no-underline hover:underline"
          >
            Asset schedule
          </Link>
        }
      >
        <div className={grid}>
          <StatTile label="Cost" value={money(c.cost)} detail={`${plain(c.assets)} assets`} />
          <StatTile
            label="Accumulated depreciation"
            value={money(c.accumulated)}
            detail="Up to the end of the year"
          />
          <StatTile
            label="Depreciation for the year"
            value={money(c.charge)}
            detail="Charged this year"
          />
          <StatTile
            label="Net book value"
            value={money(c.bookValue)}
            detail="Cost less depreciation"
          />
        </div>
      </Card>
      <Card
        title="Income Tax Act (block of assets)"
        action={
          <Link
            to={tabHref('incomeTax')}
            className="text-xs font-medium text-navy-700 no-underline hover:underline"
          >
            Blocks
          </Link>
        }
      >
        <div className={grid}>
          <StatTile label="Opening WDV" value={money(it.opening)} detail="Start of the year" />
          <StatTile label="Additions" value={money(it.additions)} detail="Bought this year" />
          <StatTile
            label="Depreciation for the year"
            value={money(it.charge)}
            detail="Charged this year"
          />
          <StatTile label="Closing WDV" value={money(it.bookValue)} detail="End of the year" />
        </div>
      </Card>
      <Card title="Checks">
        <div className={grid}>
          <StatTile
            label="Fully depreciated"
            value={plain(c.fullyDepreciated)}
            detail="Book value at its floor"
          />
          <StatTile
            label="Life ending within a year"
            value={plain(c.nearingEnd)}
            detail="Plan replacements"
          />
          <StatTile
            label="Left out: missing data"
            value={plain(left.count)}
            detail={
              left.cost != null && left.count > 0
                ? `${money(left.cost)} cost · fix them`
                : 'Nothing to fix'
            }
            to={tabHref('gaps')}
          />
          {s.openingMissingBlocks.length > 0 ? (
            <StatTile
              label="Blocks without opening WDV"
              value={plain(s.openingMissingBlocks.length)}
              detail="Enter them in Settings"
              to={tabHref('incomeTax')}
            />
          ) : null}
          {it.possibleGain > 0 ? (
            <StatTile
              label="Short-term capital gain (sec 50)"
              value={money(it.possibleGain)}
              detail="See Income Tax"
              to={tabHref('incomeTax')}
            />
          ) : null}
        </div>
      </Card>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Panel title="Net book value by category">
          <BarList
            items={shown(s.byCategory).map((b) => ({
              label: b.label,
              value: b.companiesBookValue,
            }))}
            format={formatInr}
            valueLabel="Net book value"
            limit={10}
            empty="No assets."
          />
        </Panel>
        <Panel title="Depreciation for the year by category">
          <BarList
            items={shown(s.byCategory).map((b) => ({ label: b.label, value: b.companiesCharge }))}
            format={formatInr}
            valueLabel="Depreciation"
            limit={10}
            empty="No depreciation this year."
          />
        </Panel>
      </div>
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
        <Empty title="No assets match these filters." />
      ) : (
        <>
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th className="sticky left-0 bg-white">Asset</th>
                  <th>Category</th>
                  <th>Put to use</th>
                  <th className="text-right">Cost</th>
                  <th className="text-right">Residual value</th>
                  <th className="text-right">Useful life / used / left (years)</th>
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
                      <span className="font-semibold text-[#333F90]">{r.assetCode}</span>
                      <span className="block max-w-56 truncate text-xs text-gray-600">
                        {r.description}
                      </span>
                    </td>
                    <td>{r.category}</td>
                    <td>{r.putToUse ? displayDate(r.putToUse) : '—'}</td>
                    <td className="text-right">{money(r.purchaseCost)}</td>
                    <td className="text-right">{money(r.residualValue)}</td>
                    <td className="text-right">
                      {years(r.usefulLifeYears)} / {years(r.lifeUsed)} / {years(r.lifeLeft)}
                    </td>
                    <td>
                      {r.depreciationMethod ?? '—'}{' '}
                      {r.ratePercent != null ? `${r.ratePercent}%` : ''}
                    </td>
                    <td className="text-right">{money(r.opening)}</td>
                    <td className="text-right">{money(r.charge)}</td>
                    <td className="text-right">{money(r.accumulated)}</td>
                    <td className="text-right">{money(r.bookValue)}</td>
                    <td className="text-xs">
                      {r.fullyDepreciated && (
                        <span className="mr-1 font-semibold text-gray-700">Fully depreciated</span>
                      )}
                      {r.nearingEnd && (
                        <span className="mr-1 font-semibold text-[#333F90]">Nearing end</span>
                      )}
                      {r.gaps
                        .filter(
                          (g) =>
                            BLOCKING[book].includes(g) ||
                            g === 'NO_INVOICE' ||
                            g === 'NOT_IN_CLOSED_YEAR',
                        )
                        .map((g) => (
                          <span key={g} className="mr-1 text-red-700">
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
            <Link to={`/assets/${row.id}`} className="font-semibold text-[#333F90] underline">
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
            <table className={tableClass}>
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
                    <td className="sticky left-0 bg-white font-semibold">
                      {b.label ?? b.blockCode}
                    </td>
                    <td className="text-right">{b.ratePercent}%</td>
                    <td className="text-right">{money(b.opening)}</td>
                    <td className="text-right">{money(b.additionsFull)}</td>
                    <td className="text-right">{money(b.additionsHalf)}</td>
                    <td className="text-right">{money(b.saleProceeds)}</td>
                    <td className="text-right">{money(b.depreciation)}</td>
                    <td className="text-right">{money(b.closing)}</td>
                    <td className="text-xs">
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
  const [page, setPage] = useState(1);
  const selected = gap || s.gaps[0]?.gap || '';
  const query = useAssets('COMPANIES', filters, page, selected);
  if (!s.gaps.length) return <Empty title="No data gaps for these filters." />;
  const pages = query.data ? Math.max(1, Math.ceil(query.data.total / query.data.pageSize)) : 1;
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {s.gaps.map((g) => (
          <button
            key={g.gap}
            type="button"
            onClick={() => {
              setGap(g.gap);
              setPage(1);
            }}
            className={cx(
              'rounded-xl border bg-white p-3 text-left sm:p-4',
              selected === g.gap ? 'border-[#333F90]' : 'border-gray-200',
            )}
          >
            <span className="block text-sm text-gray-600">{GAP_LABELS[g.gap] ?? g.gap}</span>
            <span className="block text-xl font-bold text-gray-900 sm:text-2xl">{g.count}</span>
            <span className="block text-xs text-gray-600">
              {BLOCKING.COMPANIES.includes(g.gap) || BLOCKING.INCOME_TAX.includes(g.gap)
                ? 'Left out of the figures'
                : 'Warning'}
              {g.cost != null && g.cost > 0 && ` · ${formatInr(g.cost)} of cost`}
            </span>
          </button>
        ))}
      </div>
      <Panel title={GAP_LABELS[selected] ?? 'Assets'}>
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
                    <th>What is missing</th>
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
                          className="font-medium text-navy-700 no-underline hover:underline"
                        >
                          {r.assetCode}
                        </Link>
                        <span className="block text-xs text-gray-500">{r.description}</span>
                      </td>
                      <td>{r.category}</td>
                      <td>{r.teamName}</td>
                      <td>{r.gaps.map((g) => GAP_LABELS[g] ?? g).join(' · ')}</td>
                      <td className="text-right">
                        <Link
                          to={`/assets/${r.id}/edit`}
                          className={cx(buttonClass('secondary', 'sm'), 'no-underline')}
                        >
                          Fix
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
        <span className="block text-base font-semibold text-[#333F90]">Depreciation</span>
        <span className="block text-xs text-gray-600">
          Companies Act (Schedule II) and Income Tax Act
        </span>
      </span>
      <span className={buttonClass('secondary', 'sm')}>Open</span>
    </Link>
  );
}

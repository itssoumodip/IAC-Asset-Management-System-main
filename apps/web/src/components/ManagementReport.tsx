import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatInr } from '../admin-insights';
import { api } from '../api';
import { fyLabel } from '../finance-dashboard';
import { REPORT_PARTS, keyPoints, reportListLink, stepLabel, type ManagementReportData, type ReportPart } from '../management-report';
import { BarList, Card, ColumnChart, EmptyChart, StatTile } from './charts';
import { ColumnsMenu } from './ColumnFilter';
import { inrShort } from './OverviewDashboard';
import { ReportAssetSection, printTable } from './ReportAssets';
import { ErrorNotice, Loading, PageTitle, buttonClass, displayDate, cx, linkClass, noticeClass, tableClass, tableWrapClass } from './ui';

const money = (value: number | null) => (value == null ? '—' : inrShort(value));
const full = (value: number | null) => (value == null ? <span className="text-gray-400">—</span> : formatInr(value));
const monthName = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
const grid = 'grid gap-4 empty:hidden lg:grid-cols-2 print:grid-flow-dense print:grid-cols-2 print:gap-3 [&>*]:break-inside-avoid';
const PARTS_KEY = 'management-report-parts';
const allParts = REPORT_PARTS.map((p) => p.key);
function savedParts(): ReportPart[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(PARTS_KEY) ?? 'null');
    if (Array.isArray(saved)) return allParts.filter((key) => saved.includes(key));
  } catch { /* a damaged or blocked store means the full report */ }
  return allParts;
}

/** One printable page for Executive and Finance: value now, payments ahead, replacements, savings. */
export function ManagementReport() {
  const query = useQuery({
    queryKey: ['management-report'],
    queryFn: ({ signal }) => api<ManagementReportData>('/management-report', { signal }),
  });
  const d = query.data;
  const [parts, setParts] = useState<ReportPart[]>(savedParts);
  function choose(next: ReportPart[]) {
    setParts(next);
    try { localStorage.setItem(PARTS_KEY, JSON.stringify(next)); } catch { /* kept for this visit only */ }
  }
  // The browser prints the page title at the top of each sheet and offers it as the PDF's name.
  const asOf = d?.asOf;
  useEffect(() => {
    if (!asOf) return;
    const before = document.title;
    document.title = `IAC Management report ${asOf}`;
    return () => { document.title = before; };
  }, [asOf]);
  return (
    // Browsers leave background colours out of a print unless told: the bars are backgrounds.
    <div className="space-y-4 [print-color-adjust:exact] print:space-y-3 print:[zoom:0.85]">
      <PageTitle
        eyebrow="India Autism Center"
        title="Management report"
        description={d ? `Position on ${displayDate(d.asOf)}, ${fyLabel(d.fy)}. Amounts in rupees.` : undefined}
        action={
          <div className="flex flex-wrap gap-2 print:hidden">
            <ColumnsMenu label="Customize" columns={REPORT_PARTS} visible={parts} onChange={choose} defaults={allParts} />
            <button type="button" className={buttonClass('secondary')} disabled={!d} onClick={() => window.print()}>
              Print / PDF
            </button>
          </div>
        }
      />
      <ErrorNotice error={query.error} retry={() => void query.refetch()} />
      {query.isPending ? <Loading label="Preparing the report…" /> : null}
      {d ? <Report d={d} parts={parts} /> : null}
    </div>
  );
}

function Report({ d, parts }: { d: ManagementReportData; parts: ReportPart[] }) {
  const has = (key: ReportPart) => parts.includes(key);
  const points = keyPoints(d, inrShort);
  const due = d.replacement.steps.filter((s) => s.years <= 1);
  const dueCost = due.some((s) => s.cost == null) ? null : due.reduce((t, s) => t + (s.cost ?? 0), 0);
  const left = [
    d.payments?.undated.count ? `${d.payments.undated.count} with no renewal date (about ${inrShort(d.payments.undated.yearly)} a year)` : '',
    d.payments?.noCost ? `${d.payments.noCost} with no cost` : '',
    d.payments?.unconverted ? `${d.payments.unconverted} in a currency with no rate` : '',
  ].filter(Boolean);
  return (
    <>
      {d.register.ratesConfirmed ? null : (
        <div className={noticeClass('warning')} role="status">
          Depreciation figures are provisional until Finance confirms the rates in Depreciation settings.
        </div>
      )}
      {has('totals') ? <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 print:grid-cols-4">
        <StatTile label="Assets in use" value={d.register.assets.toLocaleString('en-IN')} detail={`Bought for ${money(d.register.cost)}`} to="/assets" />
        <StatTile label="Book value (Schedule II)" value={money(d.register.bookValue)} detail={`Depreciation ${money(d.register.charge)} this year`} to="/depreciation" />
        <StatTile label="Subscriptions, next 12 months" value={money(d.payments?.total ?? null)} detail={`${d.upcoming.count} due within 2 months`} to="/subscriptions" />
        <StatTile label="Due for replacement within a year" value={money(dueCost)} detail={`${due.reduce((t, s) => t + s.count, 0).toLocaleString('en-IN')} assets, at purchase cost`} to={reportListLink('life1')} />
      </div> : null}

      {has('points') ? <Card title="Points to discuss" className="break-inside-avoid">
        {points.length ? (
          <ul className="m-0 grid list-none gap-2.5 p-0">
            {points.map((p) => (
              <li key={p.text} className="flex items-start justify-between gap-4 text-sm text-gray-800">
                <span>{p.text}</span>
                <Link to={p.to} className={`${linkClass} print:hidden`}>Open</Link>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyChart>Nothing needs a decision right now</EmptyChart>
        )}
      </Card> : null}

      <div className={grid}>
        {has('payments') ? <Card title="Subscription payments by month" className="print:col-span-2">
          {d.payments ? (
            <>
              <ColumnChart
                items={d.payments.months.map((m) => ({ label: monthName(m.month), value: m.cost, detail: `${m.payments} payments` }))}
                format={formatInr} shortFormat={inrShort} empty="No dated renewals in the next 12 months" labelHeader="Month" valueLabel="Payments" />
              {left.length ? <p className="mt-3 text-xs text-gray-500">Not in the chart: {left.join('; ')}.</p> : null}
              {d.payments.rates.stale ? <p className="mt-1 text-xs text-gray-500">Foreign plans use saved exchange rates, which may be out of date.</p> : null}
            </>
          ) : <EmptyChart>Your role does not show subscription costs</EmptyChart>}
        </Card> : null}
        {has('depreciation') ? <Card title="Depreciation by year (Schedule II)">
          <ColumnChart
            items={d.register.chargeByYear.filter((y) => y.charge != null).map((y) => ({
              label: fyLabel(y.fy).replace('FY ', ''), value: y.charge!, selected: y.fy === d.fy,
              detail: y.projected ? 'Projected, if nothing is bought or sold' : 'Charge for the year' }))}
            format={formatInr} shortFormat={inrShort} labelHeader="Year" valueLabel="Depreciation" />
          <p className="mt-3 text-xs text-gray-500">Later years are projected from the assets held today.</p>
        </Card> : null}
        {has('life') ? <Card title="When assets reach the end of useful life">
          <div className={cx(tableWrapClass, printTable)}>
            <table className={tableClass}>
              <thead><tr><th>When</th><th className="text-right">Assets</th><th className="text-right">Purchase cost</th></tr></thead>
              <tbody>
                {d.replacement.steps.map((s) => (
                  <tr key={s.years}>
                    <td>{s.count ? <Link to={reportListLink(`life${s.years}`)} className={linkClass}>{stepLabel(s.years)}</Link> : stepLabel(s.years)}</td>
                    <td className="text-right tabular-nums">{s.count.toLocaleString('en-IN')}</td>
                    <td className="text-right tabular-nums">{full(s.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-gray-500">Original purchase cost, not a quote. Replacements may cost more.</p>
        </Card> : null}
        {has('categories') ? <Card title="Replacement need by category, next 3 years">
          <BarList
            items={d.replacement.categories.map((c) => ({ label: c.label, value: c.cost ?? c.count, to: reportListLink('category', c.label),
              note: c.cost == null ? undefined : `${c.count} assets` }))}
            format={(v) => (d.replacement.categories.some((c) => c.cost == null) ? v.toLocaleString('en-IN') : inrShort(v))}
            empty="No assets reach the end of life in 3 years" valueLabel="Purchase cost" />
        </Card> : null}
        {has('upcoming') ? <Card title="Subscriptions due within 2 months" className="print:col-span-2">
          {d.upcoming.items.length ? (
            <div className={cx(tableWrapClass, printTable)}>
              <table className={tableClass}>
                <thead><tr><th>Subscription</th><th>Due</th><th className="text-right">Amount</th></tr></thead>
                <tbody>
                  {d.upcoming.items.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <Link to={`/subscriptions/${u.id}`} className={`${linkClass} !whitespace-normal`}>{u.name}</Link>
                        <span className="block text-xs text-gray-500">{u.autoRenew ? 'Renews by itself' : 'Needs a decision'}</span>
                      </td>
                      <td className="whitespace-nowrap">{displayDate(u.date)}</td>
                      <td className="text-right tabular-nums">{full(u.cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyChart>No renewals due</EmptyChart>}
          {d.upcoming.count > d.upcoming.items.length ? (
            <p className="mt-3 text-xs text-gray-500">Showing the first {d.upcoming.items.length} of {d.upcoming.count}.</p>
          ) : null}
        </Card> : null}
        {has('seats') ? <Card title="Seats with no user recorded">
          {d.savings.seats.items.length ? (
            <div className={cx(tableWrapClass, printTable)}>
              <table className={tableClass}>
                <thead><tr><th>Subscription</th><th className="text-right">Unused</th><th className="text-right">Cost a year</th></tr></thead>
                <tbody>
                  {d.savings.seats.items.map((s) => (
                    <tr key={s.id}>
                      <td><Link to={`/subscriptions/${s.id}`} className={linkClass}>{s.name}</Link></td>
                      <td className="text-right tabular-nums">{s.free} of {s.seats}</td>
                      <td className="text-right tabular-nums">{full(s.yearly)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <EmptyChart>Every paid seat has a user</EmptyChart>}
        </Card> : null}
      </div>
      {has('cover') ? <Card title="Cover ending in the next 90 days" className="break-inside-avoid">
        <dl className="m-0 grid grid-cols-3 gap-4 text-sm">
          {([['Warranty', d.cover.warranty, 'warranty'], ['AMC', d.cover.amc, 'amc'], ['Insurance', d.cover.insurance, 'insurance']] as const).map(([label, count, list]) => (
            <div key={label}>
              <dt className="text-xs text-gray-500">{label}</dt>
              <dd className="m-0 mt-0.5 text-lg font-semibold text-navy-900 tabular-nums">
                {count ? <Link to={reportListLink(list)} className="text-navy-700 no-underline hover:text-navy-500">{count.toLocaleString('en-IN')}</Link> : 0}
              </dd>
            </div>
          ))}
        </dl>
      </Card> : null}
      {(['life0', 'life1', 'idle', 'leavers'] as const).filter((list) => has(`list-${list}`)).map((list) => <ReportAssetSection key={list} list={list} />)}
    </>
  );
}

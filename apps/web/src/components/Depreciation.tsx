import { formatInr } from '../admin-insights';
import { StatTile } from './charts';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import { useSession } from '../session';
import { can } from '../session';
import { Link } from 'react-router-dom';
import { useListFilters } from './ColumnFilter';
import {
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  Select,
  buttonClass,
  tableWrapClass,
  tableClass,
  cx,
} from './ui';
import { AssetPicture } from './AssetPicture';
import { depreciationHref } from '../finance-dashboard';

interface DepreciationRow {
  id: string;
  assetCode: string;
  description: string;
  assetType: string;
  category: string;
  owningTeamId: string;
  teamName: string;
  status: string;
  purchaseDate: string | null;
  purchaseCost: number | null;
  residualValue: number | null;
  depreciationMethod: string | null;
  usefulLifeYears: number | null;
  capitalisationDate: string | null;
  currentValue: number;
  depreciatedValue: number;
}
interface DepreciationMethodOption {
  code: string;
  label: string;
  active: boolean;
  calculationType: 'SLM' | 'WDV' | 'NONE';
  ratePercent: number | null;
  teamName: string | null;
  categoryLabel: string | null;
}

/** Depreciation page: per-asset purchase date, capitalisation date, method, rate,
 * current value, depreciated value. Run by period; Companies Act and Income Tax views. */
export function Depreciation() {
  const { user } = useSession();
  const allowed = can(user, 'asset.finance_edit');
  if (!allowed)
    return (
      <Panel>
        <p role="alert">You need finance edit permission to view depreciation.</p>
      </Panel>
    );

  const [fyStart, setFyStart] = useState<number>(new Date().getFullYear());
  const [method, setMethod] = useState('SLM');

  const query = useQuery({
    queryKey: ['depreciation'],
    queryFn: ({ signal }) => api<{ items: DepreciationRow[] }>('/depreciation', { signal }),
  });
  const methodsQuery = useQuery({
    queryKey: ['depreciation-methods'],
    queryFn: ({ signal }) => api<{ items: DepreciationMethodOption[] }>('/depreciation/methods', { signal }),
  });
  const action = useAction();

  const allRows = query.data?.items ?? [];
  const list = useListFilters(allRows, [
    { key: 'category', title: 'Category', value: (a) => a.category },
    { key: 'team', title: 'Team', value: (a) => a.teamName },
    { key: 'capitalised', title: 'Capitalised', value: (a) => (a.capitalisationDate ? 'Capitalised' : 'Not capitalised') },
    { key: 'method', title: 'Method', value: (a) => a.depreciationMethod },
  ]);
  const data = list.filtered;

  // Summary stats (follow the column filters)
  const totalPurchaseCost = data.reduce((sum, a) => sum + (a.purchaseCost ?? 0), 0);
  const totalCurrentValue = data.reduce((sum, a) => sum + a.currentValue, 0);
  const uncappeditalised = data.filter((a) => !a.capitalisationDate).length;

  async function runDepreciation() {
    if (action.isPending) return;
    await action
      .mutateAsync({
        path: '/depreciation/run',
        method: 'POST',
        body: { financialYearStart: fyStart, method },
      })
      .then(() => {
        void query.refetch();
      })
      .catch(() => undefined);
  }

  return (
    <>
      <PageTitle
        eyebrow="FINANCE & REPORTS"
        title="Depreciation"
        description="Per-asset purchase date, capitalisation date, method, rate, current value and depreciated value. Run by period."
        action={
          <Link to={depreciationHref()} className={buttonClass('secondary')}>
            Depreciation report (both books)
          </Link>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="muted">Manage reusable calculation rules and rates.</p>
        {can(user, 'depreciation.manage_methods') ? <Link className={buttonClass('secondary')} to="/depreciation/settings">Depreciation settings</Link> : null}
      </div>
      <ErrorNotice error={action.error ?? query.error ?? methodsQuery.error} />

      <div className="flex flex-col gap-6">
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile label="Assets with cost" value={<>{data.length}</>} />
          <StatTile label="Purchase cost" value={<>{formatInr(totalPurchaseCost)}</>} />
          <StatTile label="Current value" value={<>{formatInr(totalCurrentValue)}</>} />
          <StatTile label="Not capitalised" value={<>{uncappeditalised}</>} />
        </div>
      </div>

      <Panel title="Depreciation register">
        <div className="form-actions" style={{ marginBottom: 12, gap: 16, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className="muted small-text">Financial year:</span>
            <input
              type="number"
              value={fyStart}
              onChange={(e) => setFyStart(parseInt(e.target.value, 10) || new Date().getFullYear())}
              min="2000"
              max="2100"
              style={{ width: 90 }}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <span className="muted small-text">Method:</span>
            <Select
              label=""
              htmlFor="dep-method"
              value={method}
              onChange={setMethod}
              options={(methodsQuery.data?.items ?? [])
                .filter((item) => item.active)
                .map((item) => ({
                  value: item.code,
                  label: `${item.label}${item.categoryLabel ? ` · ${item.categoryLabel}` : ''}${item.teamName ? ` · ${item.teamName}` : ''}`,
                }))}
            />
          </div>
          <button
            className={buttonClass()}
            type="button"
            disabled={action.isPending || methodsQuery.isPending || !(methodsQuery.data?.items.some((item) => item.active))}
            onClick={runDepreciation}
          >
            {action.isPending ? 'Running…' : 'Run depreciation'}
          </button>
        </div>
        <p className="muted small-text">
          Each asset uses its own method; the one chosen here covers assets without a method. In
          the year an asset is put to use, only the days from its capitalisation date count.
          Capitalisation date is set automatically at first assignment.
        </p>
        <div className="mt-3 mb-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-gray-500" aria-live="polite">
            Showing <span className="font-medium text-gray-900">{data.length.toLocaleString('en-IN')}</span>
            {list.active ? ` of ${allRows.length.toLocaleString('en-IN')}` : ''} assets
          </p>
          {list.button}
        </div>
        {list.chips}
        {query.isPending ? (
          <Loading />
        ) : data.length ? (
          <div className={tableWrapClass}>
            <table className={cx(tableClass, 'category-table')}>
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Description</th>
                  <th>Category{list.funnel('category')}</th>
                  <th>Team{list.funnel('team')}</th>
                  <th>Purchase date</th>
                  <th>Purchase cost</th>
                  <th>Capitalisation date{list.funnel('capitalised')}</th>
                  <th>Method{list.funnel('method')}</th>
                  <th>Current value</th>
                  <th>Depreciated value</th>
                </tr>
              </thead>
              <tbody>
                {data.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">
                      <div className="flex items-center gap-3">
                        <AssetPicture assetId={a.id} size={36} />
                        {a.assetCode}
                      </div>
                    </td>
                    <td>{a.description}</td>
                    <td>{a.category}</td>
                    <td>{a.teamName}</td>
                    <td>{a.purchaseDate ?? '—'}</td>
                    <td className="mono">
                      {a.purchaseCost != null ? `₹${a.purchaseCost.toLocaleString('en-IN')}` : '—'}
                    </td>
                    <td>{a.capitalisationDate ?? '—'}</td>
                    <td>{a.depreciationMethod ?? '—'}</td>
                    <td className="mono">{formatInr(a.currentValue)}</td>
                    <td className="mono">{formatInr(a.depreciatedValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={list.active ? 'Nothing matches these filters' : 'No depreciable assets'} />
        )}
      </Panel>

      <Panel title="Depreciation schedules by period">
        <p className="muted">
          Run depreciation for a financial year to generate per-asset schedules. Use the buttons
          above to run for the selected year and method.
        </p>
        <div className="muted small-text">
          SLM: (Purchase cost − Residual value) ÷ Useful life years, never below the residual value.
          WDV: rate × opening written-down value (the rate already allows for scrap value).
          First year: × days in service ÷ 365. Charges are rounded to whole rupees, like the
          finance register. No-depreciation methods (land) are skipped.
        </div>
      </Panel>
    </>
  );
}

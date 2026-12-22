import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { formatInr } from '../admin-insights';
import { api } from '../api';
import { reportListTitle, type ReportAsset, type ReportAssetList } from '../management-report';
import { downloadTable } from '../transfer-files';
import { Card } from './charts';
import { Empty, ErrorNotice, Loading, PageTitle, backLinkClass, buttonClass, displayDate, linkClass, noticeClass, tableClass, tableWrapClass, cx } from './ui';

/** Tighter table cells on paper, so every column fits the width of an A4 page. */
export const printTable =
  'print:overflow-visible print:[&_td]:text-[11px]! print:[&_td_a]:text-[11px]! print:[&_td]:min-w-0! print:[&_td]:px-1.5! print:[&_td]:py-1! print:[&_th]:px-1.5! print:[&_th]:py-1! print:[&_th]:text-[10px]! print:[&_tr]:break-inside-avoid';

export function useReportAssets(search: string, enabled = true) {
  return useQuery({
    queryKey: ['management-report', 'assets', search],
    queryFn: ({ signal }) => api<ReportAssetList>(`/management-report/assets?${search}`, { signal }),
    enabled,
  });
}

const name = (a: ReportAsset) => [a.manufacturer, a.model].filter(Boolean).join(' ') || a.description || '—';

/** Every asset behind one figure of the management report. The whole row opens the asset. */
export function ReportAssetTable({ data }: { data: ReportAssetList }) {
  const navigate = useNavigate();
  const money = data.items.some((a) => a.purchaseCost != null);
  return (
    <div className={cx(tableWrapClass, printTable)}>
      <table className={cx(tableClass, 'card-table')}>
        <thead>
          <tr>
            <th>Asset</th>
            <th>Serial number</th>
            <th>Held by</th>
            <th>Location</th>
            <th>Status</th>
            <th>Bought</th>
            {money ? <th>Cost</th> : null}
            <th>{data.noteLabel}</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((a) => (
            <tr key={a.id} className="cursor-pointer" onClick={(event) => {
              // Links and selected text inside the row keep their own behaviour.
              if ((event.target as HTMLElement).closest('a,button') || window.getSelection()?.toString()) return;
              navigate(`/assets/${a.id}`);
            }}>
              <td className="!whitespace-normal">
                <Link to={`/assets/${a.id}`} className="font-mono text-xs font-medium whitespace-nowrap text-navy-700 no-underline hover:text-navy-500 print:text-[10px]">{a.assetCode}</Link>
                <span className="block text-gray-900">{name(a)}{a.pieces > 1 ? ` × ${a.pieces}` : ''}</span>
                <span className="block text-xs text-gray-500 print:text-[10px]">{[a.assetType ?? a.category, a.team].filter(Boolean).join(' · ')}</span>
              </td>
              <td className="break-all">{a.serialNumber || '—'}</td>
              <td>{a.holder ? <Link to={`/people/${a.holder.id}`} className={cx(linkClass, '!whitespace-normal')}>{a.holder.name}</Link> : '—'}</td>
              <td>{a.location || '—'}</td>
              <td className="whitespace-nowrap">{a.status}</td>
              <td className="whitespace-nowrap">{a.purchaseDate ? displayDate(a.purchaseDate) : '—'}</td>
              {money ? <td className="whitespace-nowrap tabular-nums">{a.purchaseCost == null ? '—' : formatInr(a.purchaseCost)}</td> : null}
              <td className="whitespace-nowrap">{/^\d{4}-\d\d-\d\d$/.test(a.note) ? displayDate(a.note) : a.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One list inside the report (and its print). Nothing is shown when the list is empty. */
export function ReportAssetSection({ list }: { list: string }) {
  const query = useReportAssets(`list=${list}`);
  if (query.data && !query.data.items.length) return null;
  return (
    <Card
      title={`${reportListTitle(list)}${query.data ? ` · ${query.data.items.length}` : ''}`}
      action={<Link to={`/management-report/assets?list=${list}`} className={cx(linkClass, 'print:hidden')}>Open list</Link>}
    >
      <ErrorNotice error={query.error} retry={() => void query.refetch()} />
      {query.isPending ? <Loading label="Loading assets…" /> : null}
      {query.data ? <ReportAssetTable data={query.data} /> : null}
    </Card>
  );
}

/** Page: the assets behind a figure someone clicked, to read, print or take to Excel. */
export function ReportAssetsPage() {
  const [params] = useSearchParams();
  const query = useReportAssets(params.toString());
  const [failed, setFailed] = useState('');
  const d = query.data;
  const title = reportListTitle(params.get('list') ?? '', params.get('category'));
  const cost = d?.items.reduce((t, a) => t + (a.purchaseCost ?? 0), 0) ?? 0;
  return (
    <div className="[print-color-adjust:exact]">
      <Link to="/management-report" className={cx(backLinkClass, 'print:hidden')}>← Management report</Link>
      <PageTitle
        title={title}
        description={d ? `${d.items.length.toLocaleString('en-IN')} records${cost ? `, bought for ${formatInr(cost)}` : ''}` : undefined}
        action={
          <div className="flex gap-2 print:hidden">
            <button type="button" className={buttonClass('secondary')} disabled={!d?.items.length} onClick={() => {
              setFailed('');
              void downloadTable(title, [
                { key: 'assetCode', label: 'Asset ID' }, { key: 'description', label: 'Description' }, { key: 'manufacturer', label: 'Brand' },
                { key: 'model', label: 'Model' }, { key: 'serialNumber', label: 'Serial number' }, { key: 'pieces', label: 'Quantity' },
                { key: 'category', label: 'Category' }, { key: 'assetType', label: 'Type' }, { key: 'team', label: 'Team' },
                { key: 'holderName', label: 'Held by' }, { key: 'location', label: 'Location' }, { key: 'status', label: 'Status' },
                { key: 'purchaseDate', label: 'Bought' }, { key: 'purchaseCost', label: 'Cost' }, { key: 'supplier', label: 'Supplier' },
                { key: 'invoiceNumber', label: 'Invoice number' }, { key: 'note', label: d!.noteLabel },
              ], d!.items.map((a) => ({ ...a, holderName: a.holder?.name ?? '' })), 'xlsx')
                .catch((error: unknown) => setFailed(error instanceof Error ? error.message : 'The export failed.'));
            }}>
              Excel
            </button>
            <button type="button" className={buttonClass('secondary')} disabled={!d?.items.length} onClick={() => window.print()}>
              Print / PDF
            </button>
          </div>
        }
      />
      {failed ? <div className={cx(noticeClass('danger'), 'mb-4')} role="alert">{failed}</div> : null}
      <ErrorNotice error={query.error} retry={() => void query.refetch()} />
      {query.isPending ? <Loading label="Loading assets…" /> : null}
      {d ? <Card>{d.items.length ? <ReportAssetTable data={d} /> : <Empty title="No assets here now" />}</Card> : null}
    </div>
  );
}

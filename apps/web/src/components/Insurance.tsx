import { formatInr } from '../admin-insights';
import { StatTile } from './charts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useSession } from '../session';
import { can } from '../session';
import { useListFilters } from './ColumnFilter';
import {
  Badge,
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  tableWrapClass,
  tableClass,
  cx,
} from './ui';
import { AssetPicture } from './AssetPicture';

interface InsurerAsset {
  id: string;
  assetCode: string;
  description: string;
  category: string;
  assetType: string;
  purchaseDate: string | null;
  purchaseCost: number | null;
  location: string | null;
  status: string;
  repairCount: number;
}

/** Insurance view: insurer-only list — asset name, photo, purchase price, purchase date,
 * repair history; export. */
export function Insurance() {
  const { user } = useSession();
  const allowed = can(user, 'insurer.view');
  if (!allowed)
    return (
      <Panel>
        <p role="alert">You need insurance view permission to view this page.</p>
      </Panel>
    );

  const assets = useQuery({
    queryKey: ['insurance-assets'],
    queryFn: ({ signal }) => api<{ items: InsurerAsset[] }>('/insurance', { signal }),
  });

  const list = useListFilters(assets.data?.items ?? [], [
    { key: 'category', title: 'Category', value: (a) => a.category },
    { key: 'type', title: 'Type', value: (a) => a.assetType },
    { key: 'location', title: 'Location', value: (a) => a.location },
    { key: 'status', title: 'Status', value: (a) => a.status },
  ]);
  const totalPurchasePrice = list.filtered.reduce(
    (sum, a) => sum + (a.purchaseCost ?? 0),
    0,
  );

  return (
    <>
      <PageTitle
        eyebrow="FINANCE & REPORTS"
        title="Insurance view"
        description="Insurer-only list of covered assets, purchase details, current location, status and repair history."
      />
      <ErrorNotice error={assets.error} />

      <Panel title="Insured assets">
        <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatTile label="Insured assets" value={<>{list.filtered.length}</>} detail={list.active ? `of ${assets.data?.items.length ?? 0}` : undefined} />
          <StatTile label="Total purchase price" value={<>{formatInr(totalPurchasePrice)}</>} />
        </div>
        <div className="mb-2 flex justify-end">{list.button}</div>
        {list.chips}
        {assets.isPending ? (
          <Loading />
        ) : list.filtered.length ? (
          <div className={tableWrapClass}>
            <table className={cx(tableClass, 'category-table')}>
              <thead>
                <tr>
                  <th>Asset ID</th>
                  <th>Name</th>
                  <th>Category{list.funnel('category')}</th>
                  <th>Type{list.funnel('type')}</th>
                  <th>Purchase date</th>
                  <th>Purchase price</th>
                  <th>Location{list.funnel('location')}</th>
                  <th>Status{list.funnel('status')}</th>
                  <th>Repairs</th>
                </tr>
              </thead>
              <tbody>
                {list.filtered.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">
                      <div className="flex items-center gap-3">
                        <AssetPicture assetId={a.id} size={36} />
                        {a.assetCode}
                      </div>
                    </td>
                    <td>{a.description}</td>
                    <td>{a.category}</td>
                    <td>{a.assetType}</td>
                    <td>{a.purchaseDate ?? '—'}</td>
                    <td className="mono">
                      {a.purchaseCost != null
                        ? `₹${a.purchaseCost.toLocaleString('en-IN')}`
                        : '—'}
                    </td>
                    <td>{a.location ?? '—'}</td>
                    <td>
                      <Badge value={a.status} />
                    </td>
                    <td className="mono">{a.repairCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={list.active ? 'Nothing matches these filters' : 'No insured assets'} />
        )}
      </Panel>
    </>
  );
}

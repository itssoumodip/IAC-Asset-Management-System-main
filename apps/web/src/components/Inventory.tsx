import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { can, useSession } from '../session';
import {
  ColumnFilter,
  ColumnsMenu,
  FilterChips,
  FiltersButton,
  SortMenu,
  fromList,
  toList,
  type FilterGroup,
} from './ColumnFilter';
import {
  Badge,
  Empty,
  ErrorNotice,
  inputClass,
  linkClass,
  Loading,
  PageTitle,
  Panel,
  Select,
  buttonClass,
  tableWrapClass,
  tableClass,
  cx,
  useRowOpen,
} from './ui';
import { locationLabel, useReferences } from './References';
import { BarList, Card, DonutChart, StatTile } from './charts';

interface InventoryRow {
  category: string;
  asset_type: string;
  owning_team_id: string;
  team_code: string;
  team_name: string;
  total_count: number;
  in_store_count: number;
  ready_count: number;
  assigned_count: number;
  other_count: number;
  min_in_store: number;
  stock_status: string;
  /** Where this product type is kept: place name and how many there, most first. */
  places?: { name: string; count: number }[];
}

interface InventoryResponse {
  items: InventoryRow[];
  summary: { productTypes: number; low: number; out: number };
  scope: 'own' | 'all';
  defaultScope: 'own' | 'all';
}

type StatusView = 'all' | 'low' | 'out';
const viewHref = (item: InventoryRow) =>
  `/assets?category=${encodeURIComponent(item.category)}&assetType=${encodeURIComponent(item.asset_type ?? '')}&owningTeamId=${encodeURIComponent(item.owning_team_id)}`;
const ALL_TEAMS = '__all';
/**
 * The server calls every type with none available "Out of stock". That is only a problem when a
 * minimum was set. Otherwise it is "All in use" when every item is assigned, or "None available"
 * when some are broken, sold or lost. The numbers do not change.
 */
function stockWords(item: InventoryRow): { value: string; label: string } {
  if (item.stock_status !== 'Out of stock')
    return { value: item.stock_status === 'Low stock' ? 'PENDING' : 'In Stock', label: item.stock_status };
  if (item.min_in_store > 0) return { value: 'Out of stock', label: 'Out of stock' };
  return { value: '', label: item.total_count > 0 && item.assigned_count === item.total_count ? 'All in use' : 'None available' };
}
/** The filter lists the server's groups; this one covers "All in use" too. */
const stockGroupLabel = (status: string) => (status === 'Out of stock' ? 'None available' : status);

/** A count; zeros are gray so the real numbers stand out. */
function CountCell({ value }: { value: number }) {
  return <td className={cx('num', value === 0 && '!text-gray-400')}>{value.toLocaleString('en-IN')}</td>;
}

function MinCell({ item, canEdit }: { item: InventoryRow; canEdit: boolean }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(String(item.min_in_store));
  useEffect(() => setDraft(String(item.min_in_store)), [item.min_in_store]);
  const save = useMutation({
    mutationFn: () =>
      api('/inventory/min-stock', {
        method: 'PUT',
        body: {
          category: item.category,
          assetType: item.asset_type,
          owningTeamId: item.owning_team_id,
          minInStore: Number(draft),
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['inventory'] }),
  });
  if (!canEdit) return <>{item.min_in_store}</>;
  const valid = /^\d{1,7}$/.test(draft);
  const dirty = draft !== String(item.min_in_store);
  return (
    <span className="flex flex-col items-end gap-1 max-[650px]:items-start">
      <input
        // Quiet until used: a plain number on a light patch, and a full box on hover or focus.
        className={cx(
          inputClass,
          'h-8 !w-14 shrink-0 !px-2 text-right tabular-nums [appearance:textfield] min-[651px]:border-transparent min-[651px]:bg-gray-50 min-[651px]:hover:border-gray-300 min-[651px]:hover:bg-white min-[651px]:focus:border-navy-500 min-[651px]:focus:bg-white',
          draft === '0' && '!text-gray-400',
        )}
        title="Fewest to keep in store. Type a number to change it."
        type="number"
        min={0}
        step={1}
        inputMode="numeric"
        aria-label={`Minimum in store for ${item.asset_type || item.category}`}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      {dirty ? (
        <button
          type="button"
          className={buttonClass('secondary', 'sm')}
          disabled={!valid || save.isPending}
          onClick={() => save.mutate()}
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
      ) : null}
      {save.isError ? (
        <small role="alert" className="text-xs text-red-700">
          Could not save
        </small>
      ) : null}
    </span>
  );
}

/** Columns that can be shown or hidden (Product type is always shown). */
const INVENTORY_COLUMNS = [
  { key: 'category', label: 'Category' },
  { key: 'team', label: 'Team' },
  { key: 'places', label: 'Kept at' },
  { key: 'stock', label: 'Stock' },
  { key: 'total', label: 'Total' },
  { key: 'inStore', label: 'In store' },
  { key: 'ready', label: 'Ready' },
  { key: 'assigned', label: 'Assigned' },
  { key: 'other', label: 'Other' },
  { key: 'min', label: 'Minimum' },
] as const;
type InventoryColumn = (typeof INVENTORY_COLUMNS)[number]['key'];
const DEFAULT_COLUMNS: InventoryColumn[] = INVENTORY_COLUMNS.map((c) => c.key);
// v2: "Kept at" added; a list saved before it existed would hide it.
const COLUMNS_KEY = 'iac.inventory.columns.v2';
/** Filters kept in the address, like the asset catalog. */
const FILTER_KEYS = ['type', 'category', 'team', 'stock'] as const;

export function Inventory() {
  const { user } = useSession();
  const refs = useReferences();
  const openRow = useRowOpen();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const search = params.get('q') ?? '';
  const locationId = params.get('locationId') ?? '';
  const allTeams = params.get('allTeams') === 'true';
  // One team picked in the Team box (wins over My teams / All teams).
  const owningTeamId = /^[0-9a-f-]{36}$/i.test(params.get('owningTeamId') ?? '') ? params.get('owningTeamId')! : '';
  const status: StatusView = params.get('view') === 'low' || params.get('view') === 'out' ? (params.get('view') as StatusView) : 'all';
  const sort = params.get('sort') ?? 'total';
  const picked = (key: string) => toList(params.get(key));
  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const setStatus = (view: StatusView) => setParam('view', view === 'all' ? '' : view);
  const [columns, setColumns] = useState<InventoryColumn[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(COLUMNS_KEY) ?? 'null');
      return Array.isArray(saved) ? saved.filter((k) => DEFAULT_COLUMNS.includes(k)) : DEFAULT_COLUMNS;
    } catch {
      return DEFAULT_COLUMNS;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(COLUMNS_KEY, JSON.stringify(columns));
    } catch {
      // Still applies for this visit.
    }
  }, [columns]);
  const show = (key: InventoryColumn) => columns.includes(key);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (q.trim() !== search) setParam('q', q.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [q]);

  // Server side: search, location, team scope and the low / out view. Column filters run on the rows.
  const apiParams = new URLSearchParams();
  if (search) apiParams.set('q', search);
  if (owningTeamId) apiParams.set('owningTeamId', owningTeamId);
  else if (allTeams) apiParams.set('allTeams', 'true');
  if (locationId) apiParams.set('locationId', locationId);
  if (status !== 'all') apiParams.set('status', status);
  const qs = apiParams.toString();

  const query = useQuery({
    queryKey: ['inventory', qs],
    queryFn: ({ signal }) => api<InventoryResponse>(`/inventory${qs ? `?${qs}` : ''}`, { signal }),
    placeholderData: (previous) => previous,
  });
  const allRows = query.data?.items ?? [];
  const summary = query.data?.summary;
  const defaultOwn = query.data?.defaultScope === 'own';
  const teamChoices = (refs.data?.teams ?? []).filter((t) => t.active || t.id === owningTeamId);

  const count = (pick: (r: InventoryRow) => string) => {
    const map = new Map<string, number>();
    for (const r of allRows) map.set(pick(r), (map.get(pick(r)) ?? 0) + 1);
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  };
  const filterGroups: FilterGroup[] = [
    { key: 'type', title: 'Product type', options: count((r) => r.asset_type || 'Unspecified').map(([v, n]) => ({ value: v, label: `${v} (${n})` })), selected: picked('type') },
    { key: 'category', title: 'Category', options: count((r) => r.category).map(([v, n]) => ({ value: v, label: `${v} (${n})` })), selected: picked('category') },
    { key: 'team', title: 'Team', options: count((r) => r.team_code).map(([v, n]) => ({ value: v, label: `${v} (${n})` })), selected: picked('team') },
    { key: 'stock', title: 'Stock', options: count((r) => r.stock_status).map(([v, n]) => ({ value: v, label: `${stockGroupLabel(v)} (${n})` })), selected: picked('stock') },
  ];
  // Location is filtered on the server (it decides which assets a row counts), with everything
  // inside a chosen place included. Shown as the "Kept at" column's funnel, like the catalog.
  const locationGroup: FilterGroup = {
    key: 'locationId',
    title: 'Kept at',
    options: [
      { value: 'none', label: 'No location' },
      ...(refs.data?.locations ?? [])
        .filter((item) => item.active)
        .map((item) => ({ value: item.id, label: locationLabel(item) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ],
    selected: toList(locationId),
  };
  filterGroups.push(locationGroup);
  const groupOf = (key: string) => filterGroups.find((g) => g.key === key)!;
  const setList = (key: string, values: string[]) => setParam(key, fromList(values));
  const matches = (key: string, value: string) => !picked(key).length || picked(key).includes(value);
  const available = (r: InventoryRow) => r.in_store_count + r.ready_count;
  const rows = allRows
    .filter(
      (r) =>
        matches('type', r.asset_type || 'Unspecified') &&
        matches('category', r.category) &&
        matches('team', r.team_code) &&
        matches('stock', r.stock_status),
    )
    .sort((a, b) =>
      sort === 'type'
        ? (a.asset_type || '').localeCompare(b.asset_type || '')
        : sort === 'available'
          ? available(b) - available(a)
          : sort === 'short'
            ? available(a) - a.min_in_store - (available(b) - b.min_in_store)
            : b.total_count - a.total_count,
    );

  const filtered = Boolean(search || locationId || status !== 'all' || FILTER_KEYS.some((k) => picked(k).length));
  const shortRows = rows
    .map((r) => ({
      label: `${r.asset_type || 'Unspecified'} · ${r.team_code}`,
      value: Math.max(0, r.min_in_store - available(r)),
      note: `min ${r.min_in_store}`,
      to: viewHref(r),
    }))
    .filter((r) => r.value > 0);
  const totals = rows.reduce(
    (t, r) => ({
      total: t.total + r.total_count,
      inStore: t.inStore + r.in_store_count,
      ready: t.ready + r.ready_count,
      assigned: t.assigned + r.assigned_count,
      other: t.other + r.other_count,
    }),
    { total: 0, inStore: 0, ready: 0, assigned: 0, other: 0 },
  );

  return (
    <>
      <PageTitle
        eyebrow="INVENTORY & STORE"
        title="Inventory"
        description="Stock levels for each product type: how many are in store, ready, assigned or elsewhere."
        action={
          // Which teams' stock is loaded (server side), top right like Store; the Team column filter narrows the rows.
          defaultOwn || teamChoices.length > 1 ? (
            <div className="w-full sm:w-56">
              <Select
                label="Team"
                htmlFor="inventory-scope"
                value={owningTeamId || (allTeams || !defaultOwn ? ALL_TEAMS : '')}
                onChange={(value) => {
                  const next = new URLSearchParams(params);
                  next.delete('allTeams');
                  next.delete('owningTeamId');
                  if (value === ALL_TEAMS) {
                    if (defaultOwn) next.set('allTeams', 'true');
                  } else if (value) next.set('owningTeamId', value);
                  setParams(next, { replace: true });
                }}
                options={[
                  ...(defaultOwn ? [{ value: '', label: 'My teams' }] : []),
                  { value: ALL_TEAMS, label: 'All teams' },
                  ...teamChoices.map((t) => ({ value: t.id, label: t.name })),
                ]}
              />
            </div>
          ) : undefined
        }
      />
      <ErrorNotice
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      />
      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatTile label="Total assets" value={totals.total.toLocaleString('en-IN')} detail="Every status, counted by piece" to="/assets" />
        <StatTile
          label="Available"
          value={(totals.inStore + totals.ready).toLocaleString('en-IN')}
          detail={`${totals.inStore} in store, ${totals.ready} ready`}
          to="/assets?status=In%20Store,Ready%20to%20Assign"
        />
        <StatTile
          label="With staff"
          value={totals.assigned.toLocaleString('en-IN')}
          detail={totals.total ? `${Math.round((totals.assigned / totals.total) * 100)}% in use` : 'Assigned'}
          to="/assets?status=In%20Use,Assigned"
        />
        {(
          [
            {
              view: 'all',
              label: 'Product types',
              detail: 'Kinds of item',
              value: summary?.productTypes,
              tone: 'text-navy-900',
            },
            { view: 'low', label: 'Low stock', detail: 'Below the minimum', value: summary?.low, tone: 'text-yellow-800' },
            { view: 'out', label: 'None available', detail: 'All in use or elsewhere', value: summary?.out, tone: 'text-navy-900' },
          ] as const
        ).map((chip) => (
          <button
            key={chip.view}
            type="button"
            aria-pressed={status === chip.view}
            onClick={() =>
              setStatus(status === chip.view && chip.view !== 'all' ? 'all' : chip.view)
            }
            className={cx(
              'flex flex-col rounded-xl border bg-white px-4 py-3 text-left transition-colors',
              status === chip.view
                ? 'border-navy-500 ring-1 ring-navy-500'
                : 'border-gray-200 hover:border-navy-300',
            )}
          >
            <span className="text-xs font-medium text-gray-500">{chip.label}</span>
            <strong
              className={cx(
                'mt-1 text-2xl font-semibold tabular-nums',
                chip.value ? chip.tone : 'text-navy-900',
              )}
            >
              {chip.value ?? '—'}
            </strong>
            <span className="mt-0.5 text-xs text-gray-500">{chip.detail}</span>
          </button>
        ))}
      </div>
      {rows.length ? (
        <div className={cx('mb-6 grid gap-6', shortRows.length ? 'lg:grid-cols-3' : 'lg:grid-cols-2')}>
          <Card title="Where the assets are">
            <DonutChart
              valueLabel="Assets"
              labelHeader="Where"
              centerLabel="Assets"
              items={[
                { label: 'In store', value: totals.inStore, to: '/assets?status=In%20Store' },
                { label: 'Ready to assign', value: totals.ready, to: '/assets?status=Ready%20to%20Assign' },
                { label: 'With staff', value: totals.assigned, to: '/assets?status=In%20Use,Assigned' },
                { label: 'Other (broken, repair, sold, disposed, lost)', value: totals.other },
              ]}
            />
          </Card>
          <Card title="Largest product types">
            <BarList
              valueLabel="Assets"
              limit={6}
              items={rows.map((r) => ({
                label: `${r.asset_type || 'Unspecified'} · ${r.team_code}`,
                value: r.total_count,
                note: `${r.in_store_count + r.ready_count} available`,
                to: viewHref(r),
              }))}
            />
          </Card>
          {/* Only when something is short; otherwise one line above the table says so. */}
          {shortRows.length ? (
            <Card title="Short of minimum stock">
              <BarList valueLabel="Short by" limit={6} items={shortRows} />
            </Card>
          ) : null}
        </div>
      ) : null}
      <Panel title="Stock by product type">
        {/* Same toolbar as the asset catalog: search, sort, columns; filters on each column. */}
        <div className="mb-4 flex flex-wrap items-center gap-3 max-[650px]:gap-2">
          <input
            type="search"
            className={cx(inputClass, 'min-w-56 flex-1 max-[650px]:basis-full')}
            placeholder="Search category or product type"
            value={q}
            onChange={(event) => setQ(event.target.value)}
            aria-label="Search inventory"
          />
          <SortMenu
            value={sort}
            onChange={(value) => setParam('sort', value === 'total' ? '' : value)}
            options={[
              { value: 'total', label: 'Most assets' },
              { value: 'available', label: 'Most available' },
              { value: 'short', label: 'Furthest below minimum' },
              { value: 'type', label: 'Product type (A–Z)' },
            ]}
          />
          <ColumnsMenu columns={INVENTORY_COLUMNS} visible={columns} onChange={setColumns} defaults={DEFAULT_COLUMNS} extra={1} />
          <div className="flex-none md:hidden">
            <FiltersButton
              groups={filterGroups}
              onApply={(next) => {
                const out = new URLSearchParams(params);
                for (const [key, values] of Object.entries(next)) {
                  if (values.length) out.set(key, fromList(values));
                  else out.delete(key);
                }
                setParams(out, { replace: true });
              }}
            />
          </div>
        </div>
        <FilterChips
          groups={filterGroups}
          onRemove={(key, value) => setList(key, picked(key).filter((v) => v !== value))}
          onClearAll={() => {
            setQ('');
            const next = new URLSearchParams(params);
            for (const key of ['q', 'locationId', 'view', ...FILTER_KEYS]) next.delete(key);
            setParams(next, { replace: true });
          }}
        />
        {!query.isPending ? (
          <p className="mb-3 text-sm text-gray-500" aria-live="polite">
            {/* A type owned by two teams has two rows, so this can be more than the "Product types" tile. */}
            <span className="font-medium text-gray-900">{rows.length.toLocaleString('en-IN')}</span>{' '}
            {rows.length === 1 ? 'stock line' : 'stock lines'} (one per product type and team)
            {' · '}Assets in them: <span className="font-medium text-gray-900">{totals.total.toLocaleString('en-IN')}</span>
            {!filtered && rows.length && !shortRows.length
              ? rows.some((r) => r.min_in_store > 0)
                ? ' · Every minimum is met'
                : ' · No minimum stock set yet'
              : null}
          </p>
        ) : null}
        {query.isPending ? (
          <Loading label="Loading inventory…" />
        ) : rows.length ? (
          <div className={tableWrapClass}>
            <table className={cx(tableClass, '[&_.num]:text-right [&_.num]:tabular-nums [&_td]:!min-w-0 md:[&_.num]:!px-1.5 md:[&_td]:!px-2 md:[&_th]:!px-2')}>
              <thead>
                <tr>
                  <th>
                    Product type
                    <ColumnFilter title="Product type" options={groupOf('type').options} selected={groupOf('type').selected} onApply={(v) => setList('type', v)} />
                  </th>
                  {show('category') ? (
                    <th>
                      Category
                      <ColumnFilter title="Category" options={groupOf('category').options} selected={groupOf('category').selected} onApply={(v) => setList('category', v)} />
                    </th>
                  ) : null}
                  {show('team') ? (
                    <th>
                      Team
                      <ColumnFilter title="Team" options={groupOf('team').options} selected={groupOf('team').selected} onApply={(v) => setList('team', v)} />
                    </th>
                  ) : null}
                  {show('places') ? (
                    <th>
                      Kept at
                      <ColumnFilter title="Kept at" options={locationGroup.options} selected={locationGroup.selected} onApply={(v) => setList('locationId', v)} />
                    </th>
                  ) : null}
                  {show('stock') ? (
                    <th>
                      Stock
                      <ColumnFilter title="Stock" options={groupOf('stock').options} selected={groupOf('stock').selected} onApply={(v) => setList('stock', v)} />
                    </th>
                  ) : null}
                  {show('total') ? <th className="num">Total</th> : null}
                  {show('inStore') ? <th className="num">In store</th> : null}
                  {show('ready') ? <th className="num">Ready</th> : null}
                  {show('assigned') ? <th className="num">Assigned</th> : null}
                  {show('other') ? <th className="num">Other</th> : null}
                  {show('min') ? <th className="num">Minimum</th> : null}
                  <th aria-label="Open" />
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => (
                  <tr key={`${item.category}-${item.asset_type}-${item.owning_team_id}`} {...openRow(viewHref(item))}>
                    <td>
                      <span className="font-medium text-gray-900">
                        {item.asset_type || 'Unspecified'}
                      </span>
                    </td>
                    {show('category') ? <td>{item.category}</td> : null}
                    {show('team') ? <td>{item.team_code}</td> : null}
                    {show('places') ? (
                      <td className="text-sm">
                        {(item.places ?? []).length ? (
                          // The main place; every place with its count is in the tooltip.
                          <div title={(item.places ?? []).map((p) => `${p.name}: ${p.count}`).join('\n')}>
                            <span className="block max-w-44 truncate whitespace-nowrap">{item.places![0]!.name}</span>
                            {item.places!.length > 1 ? (
                              <span className="block text-xs whitespace-nowrap text-gray-500">
                                {item.places![0]!.count} here · {item.places!.length - 1} more {item.places!.length === 2 ? 'place' : 'places'}
                              </span>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                    ) : null}
                    {show('stock') ? (
                      <td>
                        <Badge {...stockWords(item)} />
                      </td>
                    ) : null}
                    {show('total') ? <CountCell value={item.total_count} /> : null}
                    {show('inStore') ? <CountCell value={item.in_store_count} /> : null}
                    {show('ready') ? <CountCell value={item.ready_count} /> : null}
                    {show('assigned') ? <CountCell value={item.assigned_count} /> : null}
                    {show('other') ? <CountCell value={item.other_count} /> : null}
                    {show('min') ? (
                      // A click beside the box must not open the catalog and lose a number not saved yet.
                      <td className="num cursor-default" onClick={(event) => event.stopPropagation()}>
                        <MinCell item={item} canEdit={can(user, 'asset.edit', item.owning_team_id)} />
                      </td>
                    ) : null}
                    <td>
                      <Link className={linkClass} to={viewHref(item)}>
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : filtered ? (
          <Empty title="No matching stock">Try clearing a filter or search term.</Empty>
        ) : defaultOwn && !allTeams && !owningTeamId ? (
          <Empty
            title="Your teams have no stock"
            action={
              <button type="button" className={buttonClass('secondary')} onClick={() => setParam('allTeams', 'true')}>
                Show all teams
              </button>
            }
          >
            Only stock owned by your own teams is shown here.
          </Empty>
        ) : (
          <Empty title="No assets yet">
            Stock appears here once assets are added to the catalog.
          </Empty>
        )}
      </Panel>
    </>
  );
}

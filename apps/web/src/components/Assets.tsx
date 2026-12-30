import { useEffect, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useAction, usePages } from '../hooks';
import { can, insurerOnly, useSession } from '../session';
import { canSeeWarranty } from './AssetCare';
import type { Asset, AssignablePerson, InvoiceMeta } from '../types';
import { fetchAllPages } from '../transfer-files';
import { catalogHref, rememberCatalogSearch } from '../catalog-return';
import { formatInr, fyOptions } from '../admin-insights';
import { AssetPhoto } from './AssetPhoto';
import { AssetTags } from './AssetTags';
import { PersonPicker } from './PersonPicker';
import { useBrands, useHolders } from './Insights';
import {
  ColumnFilter,
  ColumnsMenu,
  FilterChips,
  FiltersButton,
  SortMenu,
  TextColumnFilter,
  fromList,
  toList,
  type FilterGroup,
} from './ColumnFilter';
import { StoreReceiving } from './StoreReceiving';
import { AssetDetailTabs } from './AssetDetailTabs';
import { BulkTransfer, ExportRecords, FormTransfer, IMPORT_TOOLS_ENABLED } from './DataTransfer';
import {
  FinanceStatusPanel,
  INVOICE_ACCEPT,
  readDataUrl,
  useInvoices,
} from './FinanceReview';
import { invoiceFileProblem, invoiceFileUrl, mayUploadInvoice } from './invoice-access';
import {
  useReferences,
  ReferenceSelect,
  ReferenceBadge,
  referenceLabel,
  locationLabel,
  referenceOptions,
} from './References';
import {
  Checkbox,
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  LoadMore,
  PageTitle,
  Panel,
  Timeline,
  displayDate,
  Select,
  backLinkClass,
  actionsClass,
  buttonClass,
  filterBarClass,
  searchFormClass,
  tableWrapClass,
  inputClass,
  cx,
  noticeClass,
  tableClass,
  formStackClass,
  PersonChip,
  fileInputClass,
  useRowOpen,
} from './ui';
import { LeaveFormLink, useLeaveForm } from './leave-form';
import { AssetPicture, noValue } from './AssetPicture';
import { DatePicker } from './DatePicker';
import { SerialNumberInputs, SplitResult } from './SplitItems';
import { canSplit } from '../split-items';
import type { SplitItem } from '../split-items';
const assetExportColumns = [
  'assetCode',
  'description',
  'category',
  'assetType',
  'manufacturer',
  'model',
  'serialNumber',
  'barcode',
  'configuration',
  'graphics',
  'ownershipType',
  'status',
  'condition',
  'riskLevel',
  'departmentId',
  'locationId',
  'warrantyExpiry',
  'amcApplies',
  'amcExpiry',
  'purchaseDate',
  'insuranceExpiry',
  'lastAuditDate',
  'nextAuditDate',
  'disposalDate',
  'disposalMethod',
  'dataWipeRequired',
];
const assetAdminExportColumns = [
  'purchaseCost',
  'residualValue',
  'depreciationMethod',
  'usefulLifeYears',
  'capitalisationDate',
  'invoiceNumber',
  'supplier',
  'insurancePolicyNumber',
  'disposalReference',
  'disposalProceeds',
  'remarks',
  'commentType',
  'financePending',
];
function assetExportRow(asset: Record<string, unknown>, manage: boolean) {
  const columns = [...assetExportColumns, ...(manage ? assetAdminExportColumns : [])];
  return Object.fromEntries(columns.map((key) => [key, asset[key] ?? '']));
}

const terminalAssetStatuses = new Set(['Retired', 'Disposed', 'Sold', 'Scrapped']);
const catalogColumns = [
  { key: 'asset', label: 'Asset' },
  { key: 'manufacturer', label: 'Brand' },
  { key: 'category', label: 'Category' },
  { key: 'assetType', label: 'Subcategory' },
  { key: 'departmentId', label: 'Department' },
  { key: 'holderId', label: 'Held by' },
  { key: 'status', label: 'Status' },
  { key: 'owningTeamId', label: 'Owning team' },
  { key: 'ownershipType', label: 'Ownership' },
  { key: 'model', label: 'Model' },
  { key: 'serialNumber', label: 'Serial number' },
  { key: 'barcode', label: 'Barcode' },
  { key: 'locationId', label: 'Location' },
  { key: 'condition', label: 'Condition' },
  { key: 'riskLevel', label: 'Risk' },
  { key: 'warrantyExpiry', label: 'Warranty expiry' },
  { key: 'purchaseDate', label: 'Purchase date' },
  { key: 'purchaseCost', label: 'Purchase cost' },
  { key: 'verified', label: 'Verified' },
] as const;
// Fits a laptop without sideways scroll; the other columns are one click away in Columns.
export const defaultCatalogColumns = ['asset', 'category', 'assetType', 'holderId', 'status', 'locationId', 'verified'];
const oldDefaultColumns = ['asset', 'manufacturer', 'category', 'assetType', 'departmentId', 'holderId', 'status', 'model', 'serialNumber', 'locationId', 'verified'];
const columnsKey = 'asset-catalog-columns-v4';
/** The columns this person chose, or the standard ones. */
export function savedCatalogColumns(read: (key: string) => string | null): string[] {
  const parse = (raw: string | null) => {
    const list: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(list)
      ? list.filter((key): key is string => typeof key === 'string' && catalogColumns.some((column) => column.key === key))
      : null;
  };
  try {
    const chosen = parse(read(columnsKey));
    if (chosen) return chosen;
    const v3 = parse(read('asset-catalog-columns-v3'));
    const v2 = v3 ? null : parse(read('asset-catalog-columns-v2'));
    // The Verified column arrived after v2: show it once to people with a saved choice.
    const saved = v3 ?? (v2 && !v2.includes('verified') ? [...v2, 'verified'] : v2);
    // v3 was saved on every visit, so the old standard list there does not mean somebody chose it.
    return !saved || saved.join() === oldDefaultColumns.join() ? defaultCatalogColumns : saved;
  } catch {
    return defaultCatalogColumns;
  }
}
function canAssign(asset: Asset) {
  return ['In Store', 'Ready to Assign'].includes(asset.status) && !asset.currentAssignment;
}
function canTransfer(asset: Asset) {
  return !!asset.currentAssignment && !terminalAssetStatuses.has(asset.status);
}
// The sticky Asset column gets a right edge, so text of the next column scrolling under it reads as clipped,
// not as part of the Asset cell. Phone cards (≤650px) are not sticky, so no edge there.
const stickyEdgeClass = 'first:shadow-[inset_-1px_0_0_var(--border)] max-[650px]:first:shadow-none';
/** Verified column: when the asset was last physically checked and how, or "Not checked". */
function VerifiedCell({ asset }: { asset: Asset }) {
  // Same font size and line as the other cells (no text-xs), so it shares their baseline and left edge.
  // Only brand colours exist in the theme: sky = checked recently, yellow = over a year ago, red = never.
  const dot = 'mr-1.5 inline-block size-1.5 shrink-0 rounded-full align-middle';
  if (!asset.lastVerifiedAt)
    return <span className="whitespace-nowrap font-medium text-red-700"><span className={cx(dot, 'bg-red-600')} aria-hidden="true" />Not checked</span>;
  const old = Date.now() - new Date(asset.lastVerifiedAt).getTime() > 365 * 864e5;
  const how = asset.lastVerifiedHow === 'PHOTO' ? 'photo' : asset.lastVerifiedHow === 'CYCLE' ? 'stocktake' : 'checked';
  return (
    <span
      className={cx(old && 'text-yellow-800')}
      title={old ? `Last checked by ${how}, over a year ago` : `Last checked by ${how}`}
    >
      <span className="whitespace-nowrap">
        <span className={cx(dot, old ? 'bg-yellow-500' : 'bg-sky-600')} aria-hidden="true" />
        {displayDate(asset.lastVerifiedAt)}
      </span>
      <span className="block text-xs text-gray-500 first-letter:uppercase">{old ? `${how}, over a year ago` : how}</span>
    </span>
  );
}
// Row thumbnail: the shared asset picture, sized by the catalog's "image size" picker (CSS).
function AssetThumb({ asset }: { asset: Asset }) {
  return <AssetPicture assetId={asset.id} hasPhoto={!!asset.hasPhoto} size={null} className="asset-catalog-thumb" />;
}
/** What each `?attention=` value on the catalog means (the dashboard "Needs attention" rows). */
const attentionLabels: Record<string, string> = {
  unconfirmed: 'Custody not yet confirmed by the holder',
  no_cost: 'Assets missing purchase cost',
  no_date: 'Assets missing purchase date',
  no_warranty: 'Assets with no warranty end date',
  left_holder: 'Assets held by people who have left',
  finance_pending: 'Waiting for Finance review',
  finance_rejected: 'Sent back by Finance to fix',
  disputed: 'Handover disputed by the holder',
};

/** Small row of live numbers above the catalog; each one opens the matching list. */
function CatalogSnapshot({ active }: { active?: string }) {
  const { user } = useSession();
  // The warranty page is for leadership, Finance, auditors and teams; others get no link to it.
  const warranty = canSeeWarranty(user);
  const summary = useQuery({
    queryKey: ['dashboard'],
    queryFn: ({ signal }) =>
      api<{
        assets?: { total: number; records?: number; assigned: number; inStore?: number; pendingAcknowledgements: number; warrantyExpiring: number };
        unknownCounts?: { warrantyExpiry: number };
      }>('/dashboard', { signal }),
  });
  const a = summary.data?.assets;
  if (!a) return null;
  const n = (v: number | undefined) => (v ?? 0).toLocaleString('en-IN');
  const tile = (label: string, value: string, detail: string, to: string, on = false, warn = false) => (
    <Link
      key={label}
      to={to}
      className={cx(
        'flex min-w-0 flex-col rounded-xl border bg-white px-4 py-3 no-underline transition-colors max-[650px]:px-3',
        on ? 'border-navy-500 ring-2 ring-navy-100' : 'border-gray-200 hover:border-navy-200',
      )}
    >
      <span className="text-xs font-medium text-gray-500">{label}</span>
      <strong className={cx('mt-0.5 text-xl font-semibold tabular-nums', warn ? 'text-red-700' : 'text-navy-900')}>{value}</strong>
      <span className="text-xs text-gray-500">{detail}</span>
    </Link>
  );
  return (
    <div className={cx('mb-4 grid gap-3', warranty ? 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-6' : insurerOnly(user) ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4')}>
      {tile('All assets', n(a.total), a.records != null && a.records !== a.total ? `In ${n(a.records)} rows` : 'In the register', '/assets', !active)}
      {tile('In use', n(a.assigned), a.total ? `${Math.round((a.assigned / a.total) * 100)}% of assets` : 'Assigned', '/assets?status=In%20Use,Assigned')}
      {tile('In store', n(a.inStore), 'Ready to issue', '/assets?status=In%20Store')}
      {insurerOnly(user) ? null : tile('Not confirmed', n(a.pendingAcknowledgements), 'Waiting for the holder', '/assets?attention=unconfirmed', active === 'unconfirmed', a.pendingAcknowledgements > 0)}
      {warranty ? tile('Warranty ending', n(a.warrantyExpiring), 'Within 30 days', '/warranty-expiry?show=due30', false, a.warrantyExpiring > 0) : null}
      {warranty ? tile('No warranty date', n(summary.data?.unknownCounts?.warrantyExpiry), 'Add the end date', '/assets?attention=no_warranty', active === 'no_warranty') : null}
    </div>
  );
}

const LARGE_EXPORT_FILTERS = ['q', 'status', 'category', 'assetType', 'manufacturer', 'departmentId',
  'owningTeamId', 'holderId', 'locationId', 'fy'];
function largeExportFilters(filters: Record<string, string | undefined>) {
  const on = Object.entries(filters).filter(([key, value]) => value && key !== 'sort');
  return on.every(([key]) => LARGE_EXPORT_FILTERS.includes(key)) ? Object.fromEntries(on) : undefined;
}
/** What the edit form changed: untouched fields are left out, so a field the person's role may not
 *  change never blocks saving the ones it may. */
export function changedFields(body: Record<string, unknown>, before: Record<string, unknown>) {
  const NUMBERS = new Set(['purchaseCost', 'residualValue', 'disposalProceeds', 'usefulLifeYears', 'quantity']);
  const text = (key: string, value: unknown) => {
    if (value == null || value === '') return '';
    if (NUMBERS.has(key)) return String(Number(value));
    if (/(Date|Expiry)$/.test(key)) return String(value).slice(0, 10);
    return String(value).trim();
  };
  return Object.fromEntries(Object.entries(body).filter(([key, value]) =>
    key === 'amcApplies' ? Boolean(value) !== Boolean(before[key]) : text(key, value) !== text(key, before[key])));
}

export function AssetList({ assignmentMode = false }: { assignmentMode?: boolean }) {
  const { user } = useSession();
  const manage = can(user, 'asset.view_all');
  const [params, setParams] = useSearchParams();
  const refs = useReferences();
  // Remember this search and filters so coming back from an asset reopens the same list.
  const searchKey = params.toString();
  useEffect(() => {
    if (!assignmentMode) rememberCatalogSearch(searchKey);
  }, [assignmentMode, searchKey]);
  const filters = {
    q: params.get('q') || undefined,
    asset: params.get('asset') || undefined,
    model: params.get('model') || undefined,
    serialNumber: params.get('serialNumber') || undefined,
    barcode: params.get('barcode') || undefined,
    warrantyExpiry: params.get('warrantyExpiry') || undefined,
    purchaseDate: params.get('purchaseDate') || undefined,
    purchaseCost: params.get('purchaseCost') || undefined,
    status: assignmentMode ? 'In Store,Ready to Assign' : params.get('status') || undefined,
    category: params.get('category') || undefined,
    assetType: params.get('assetType') || undefined,
    manufacturer: params.get('manufacturer') || undefined,
    // From a vendor or a supplier name: every asset bought from them.
    supplier: params.get('supplier') || undefined,
    condition: params.get('condition') || undefined,
    riskLevel: params.get('riskLevel') || undefined,
    ownershipType: params.get('ownershipType') || undefined,
    departmentId: params.get('departmentId') || undefined,
    holderId: params.get('holderId') || undefined,
    locationId: params.get('locationId') || undefined,
    owningTeamId: params.get('owningTeamId') || undefined,
    sort: params.get('sort') || undefined,
    removed: params.get('removed') === 'only' ? 'only' : undefined,
    attention: params.get('attention') || undefined,
    verified: params.get('verified') || undefined,
    // Financial years bought (2022 = FY 2022-23), e.g. from the dashboard's Spend charts.
    fy: params.get('fy') || undefined,
  };
  const showAssign = !assignmentMode && can(user, 'asset.custody');
  const showCreate = can(user, 'asset.create');
  const openRow = useRowOpen();
  const query = usePages<Asset>('/assets', filters);
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => savedCatalogColumns((key) => localStorage.getItem(key)));
  const serialColumn = visibleColumns.includes('serialNumber');
  // Phones show short cards (picture, asset, status, holder); the arrow on a card opens all its details.
  const [openCards, setOpenCards] = useState<Set<string>>(() => new Set());
  const toggleCard = (id: string) =>
    setOpenCards((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const [thumbSize, setThumbSize] = useState(() => {
    try {
      const stored = Number(localStorage.getItem('asset-catalog-thumb-size'));
      return [40, 58, 76, 96].includes(stored) ? stored : 58;
    } catch { return 58; }
  });
  // One size setting for the whole row, so text and avatars grow with the picture.
  const catalogSize =
    thumbSize <= 40 ? { key: 's', avatar: 22 } : thumbSize <= 58 ? { key: 'm', avatar: 26 } : thumbSize <= 76 ? { key: 'l', avatar: 32 } : { key: 'xl', avatar: 38 };
  // Saved only when the person changes them, so a better standard view can still reach everyone else.
  function changeColumns(columns: string[]) {
    setVisibleColumns(columns);
    try {
      localStorage.setItem(columnsKey, JSON.stringify(columns));
    } catch {
      // The selected columns still work for this page view if storage is unavailable.
    }
  }
  const holders = useHolders();
  const brands = useBrands();
  // Column checkbox filters: every value is a comma-separated list in the URL.
  const refOptions = (kind: string, selected: string[]) =>
    (refs.data?.values ?? [])
      .filter((v) => v.kind === kind && (v.active || selected.includes(v.code)))
      .map((v) => ({ value: v.code, label: v.label }))
      .sort((a, b) => a.label.localeCompare(b.label));
  const sel = (key: string) => toList(params.get(key));
  const filterGroups: FilterGroup[] = [
    ...(!assignmentMode
      ? [
          {
            key: 'status',
            title: 'Status',
            options: refOptions('STATUS', sel('status')),
            selected: sel('status'),
          },
        ]
      : []),
    {
      key: 'category',
      title: 'Category',
      options: refOptions('CATEGORY', sel('category')),
      selected: sel('category'),
    },
    {
      key: 'condition',
      title: 'Condition',
      options: refOptions('CONDITION', sel('condition')),
      selected: sel('condition'),
    },
    {
      key: 'riskLevel',
      title: 'Risk',
      options: refOptions('RISK', sel('riskLevel')),
      selected: sel('riskLevel'),
    },
    {
      key: 'ownershipType',
      title: 'Ownership',
      options: refOptions('OWNERSHIP', sel('ownershipType')),
      selected: sel('ownershipType'),
    },
    {
      key: 'assetType',
      title: 'Subcategory',
      options: refOptions('ASSET_TYPE', sel('assetType')),
      selected: sel('assetType'),
    },
    {
      key: 'manufacturer',
      title: 'Brand',
      options: [
        { value: 'none', label: 'No brand' },
        ...(brands.data?.items ?? []).map((b) => ({
          value: b.name,
          label: `${b.name} (${b.count})`,
        })),
      ],
      selected: sel('manufacturer'),
    },
    {
      key: 'departmentId',
      title: 'Department',
      // "No department" first, then the departments ("none" is understood by the API).
      options: [
        { value: 'none', label: 'No department' },
        ...(refs.data?.departments ?? [])
          .filter((d) => d.active || sel('departmentId').includes(d.id))
          .map((d) => ({ value: d.id, label: d.name })),
      ],
      selected: sel('departmentId'),
    },
    ...(!assignmentMode
      ? [
          {
            key: 'holderId',
            title: 'Held by',
            // Only people who hold something, with how many items each holds.
            options: [
              { value: 'none', label: 'Not held by anyone' },
              ...(holders.data?.items ?? [])
                .slice()
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((h) => ({ value: h.userId, label: `${h.name} (${h.count})` })),
            ],
            selected: sel('holderId'),
          },
        ]
      : []),
    {
      key: 'locationId',
      title: 'Location',
      options: [
        { value: 'none', label: 'No location' },
        ...(refs.data?.locations ?? [])
          .filter((l) => l.active || sel('locationId').includes(l.id))
          .map((l) => ({ value: l.id, label: locationLabel(l) })),
      ],
      selected: sel('locationId'),
    },
    {
      // Not a table column: shows as a chip (and in the phone Filters panel) when set.
      key: 'fy',
      title: 'Financial year',
      options: [
        ...fyOptions(),
        ...sel('fy')
          .filter((y) => !fyOptions().some((o) => o.value === y))
          .map((y) => ({ value: y, label: `FY ${y}-${String(Number(y) + 1).slice(-2)}` })),
      ],
      selected: sel('fy'),
    },
    {
      key: 'verified',
      title: 'Verified',
      options: [
        { value: 'yes', label: 'Checked in the last 12 months' },
        { value: 'old', label: 'Checked over 12 months ago' },
        { value: 'no', label: 'Never checked' },
      ],
      selected: sel('verified'),
    },
    ...(manage
      ? [
          {
            key: 'owningTeamId',
            title: 'Team',
            options: (refs.data?.teams ?? []).map((t) => ({
              value: t.id,
              label: `${t.name} (${t.code})`,
            })),
            selected: sel('owningTeamId'),
          },
        ]
      : []),
  ];
  const groupFor = (key: string) => filterGroups.find((g) => g.key === key);
  function setFilter(key: string, values: string[]) {
    const next = new URLSearchParams(params);
    if (values.length) next.set(key, fromList(values));
    else next.delete(key);
    setParams(next);
  }
  function applyFilters(all: Record<string, string[]>) {
    const next = new URLSearchParams(params);
    for (const [key, values] of Object.entries(all)) {
      if (values.length) next.set(key, fromList(values));
      else next.delete(key);
    }
    setParams(next);
  }
  const loadedItems = query.data?.pages.flatMap((page) => page.items) ?? [];
  const matchingCount = query.data?.pages[0]?.totalCount;
  const matchingPieces = query.data?.pages[0]?.totalPieces;
  const items = assignmentMode ? loadedItems.filter(canAssign) : loadedItems;
  const filtered = Object.entries(filters).some(([key, value]) => value && key !== 'sort');
  const allowedCatalogColumns = catalogColumns.filter(
    (column) =>
      (column.key !== 'purchaseCost' || can(user, 'asset.view_private')) &&
      (column.key !== 'owningTeamId' || manage),
  );
  const [search, setSearch] = useState(filters.q ?? '');
  function update(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next);
  }
  function searchSubmit(event: FormEvent) {
    event.preventDefault();
    update('q', search.trim());
  }
  const sortMenu = (
    <SortMenu
      value={filters.sort ?? 'code'}
      onChange={(value) => update('sort', value === 'code' ? '' : value)}
      options={[
        { value: 'code', label: 'Asset ID (A–Z)' },
        { value: 'code_desc', label: 'Newest Asset ID first' },
        { value: 'added', label: 'Recently added' },
        { value: 'updated', label: 'Recently updated' },
      ]}
    />
  );
  function renderColumnFilter(column: (typeof catalogColumns)[number]) {
    const group = groupFor(column.key);
    if (group)
      return (
        <ColumnFilter
          title={column.label}
          options={group.options}
          selected={group.selected}
          onApply={(values) => setFilter(column.key, values)}
        />
      );
    return (
      <TextColumnFilter
        title={column.label}
        value={params.get(column.key) ?? ''}
        placeholder={
          column.key === 'purchaseDate' || column.key === 'warrantyExpiry'
            ? 'YYYY-MM-DD'
            : column.key === 'purchaseCost'
              ? 'Exact amount'
              : 'Contains…'
        }
        // Asset ID and description are always filled in; every other text column can be blank.
        blankLabel={
          column.key === 'asset'
            ? null
            : column.key === 'warrantyExpiry'
              ? 'Only assets with no warranty date'
              : column.key === 'purchaseDate'
                ? 'Only assets with no purchase date'
                : column.key === 'purchaseCost'
                  ? 'Only assets with no purchase cost'
                  : `Only assets with no ${column.label.toLowerCase()}`
        }
        onApply={(value) => update(column.key, value)}
      />
    );
  }
  function renderColumnValue(asset: Asset, key: (typeof catalogColumns)[number]['key']) {
    const location = refs.data?.locations.find((item) => item.id === asset.locationId);
    switch (key) {
      case 'asset':
        return (
          <div className="flex items-center gap-2">
          <Link
            to={assignmentMode ? `/assets/${asset.id}/assign` : `/assets/${asset.id}`}
            className="asset-list-link group flex min-w-0 flex-1 items-center gap-3 no-underline"
          >
            <AssetThumb asset={asset} />
            <span className="min-w-0">
              <span className="block font-medium text-navy-700 group-hover:text-navy-500">{asset.assetCode}</span>
              <span className="line-clamp-2 max-w-64 min-w-28 text-xs whitespace-normal text-gray-500">{asset.description}</span>
              {/* Phones show it among the card's details instead. */}
              {asset.serialNumber && !serialColumn ? (
                <span className="block max-w-64 text-xs wrap-anywhere whitespace-normal text-gray-500 max-[650px]:hidden">
                  Serial {asset.serialNumber}
                </span>
              ) : null}
              {(asset.quantity ?? 1) > 1 ? (
                <span className="mt-0.5 inline-block rounded-md bg-navy-50 px-2 py-0.5 text-[11px] font-medium text-navy-700">
                  × {asset.quantity!.toLocaleString('en-IN')} {asset.quantityUnit || 'pcs'}
                </span>
              ) : null}
            </span>
          </Link>
          <button
            type="button"
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 min-[651px]:hidden"
            aria-expanded={openCards.has(asset.id)}
            aria-label={openCards.has(asset.id) ? `Hide details of ${asset.assetCode}` : `Show all details of ${asset.assetCode}`}
            onClick={() => toggleCard(asset.id)}
          >
            <svg viewBox="0 0 16 16" className={cx('size-4', openCards.has(asset.id) && 'rotate-180')} aria-hidden="true">
              <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" />
            </svg>
          </button>
          </div>
        );
      case 'manufacturer': return asset.manufacturer || noValue;
      case 'category': return referenceLabel(refs.data, 'CATEGORY', asset.category);
      case 'assetType': return referenceLabel(refs.data, 'ASSET_TYPE', asset.assetType);
      case 'departmentId': return refs.data?.departments.find((item) => item.id === asset.departmentId)?.name ?? noValue;
      case 'holderId':
        return asset.currentAssignment?.employeeName ? (
          <PersonChip
            userId={asset.currentAssignment.userId ?? ''}
            name={asset.currentAssignment.employeeName}
            hasPhoto={asset.currentAssignment.employeeHasPhoto}
            designation={asset.currentAssignment.employeeDesignation}
            department={asset.currentAssignment.employeeDepartment}
            email={asset.currentAssignment.employeeEmail}
            size={catalogSize.avatar}
            holdingsHref={asset.currentAssignment.userId ? `/assets?holderId=${asset.currentAssignment.userId}` : undefined}
          />
        ) : refs.data?.teams?.find((item) => item.id === asset.owningTeamId)?.name ?? noValue;
      case 'status': return <ReferenceBadge refs={refs.data} kind="STATUS" value={asset.status} />;
      case 'owningTeamId': return refs.data?.teams?.find((item) => item.id === asset.owningTeamId)?.name ?? noValue;
      case 'ownershipType': return referenceLabel(refs.data, 'OWNERSHIP', asset.ownershipType);
      case 'model': return asset.model || noValue;
      case 'serialNumber': return asset.serialNumber ? <span className="wrap-anywhere">{asset.serialNumber}</span> : noValue;
      case 'barcode': return asset.barcode ? <span className="wrap-anywhere">{asset.barcode}</span> : noValue;
      case 'locationId': return asset.locationId ? location ? locationLabel(location) : 'Location unavailable' : noValue;
      case 'condition': return asset.condition ? referenceLabel(refs.data, 'CONDITION', asset.condition) : noValue;
      case 'riskLevel': return asset.riskLevel ? referenceLabel(refs.data, 'RISK', asset.riskLevel) : noValue;
      case 'warrantyExpiry': return asset.warrantyExpiry ? displayDate(asset.warrantyExpiry) : noValue;
      case 'verified': return <VerifiedCell asset={asset} />;
      case 'purchaseDate': return asset.purchaseDate ? displayDate(asset.purchaseDate) : noValue;
      case 'purchaseCost': return asset.purchaseCost == null ? noValue : formatInr(Number(asset.purchaseCost));
    }
  }

  // Phones: slightly smaller buttons so Assign, Add and Export fit on one line.
  const phoneButton = 'max-[650px]:min-w-0 max-[650px]:flex-1 max-[650px]:px-2 max-[650px]:text-[13px] max-[650px]:whitespace-nowrap';
  const exportControl = (
    <ExportRecords
      name="assets"
      // At the right end of the title row, so the menu opens towards the left.
      menuAlign="right"
      // The large export knows only some of the filters; with any other on, it is not offered, so
      // it never gives a different list from the one on screen.
      backgroundFilters={largeExportFilters(filters)}
      columns={[...assetExportColumns, ...(manage ? assetAdminExportColumns : [])]}
      load={async () =>
        (await fetchAllPages('/assets', filters)).map((item) => assetExportRow(item, manage))
      }
    />
  );
  return (
    <>
      {assignmentMode ? (
        <Link to={catalogHref()} className={backLinkClass}>
          ← Asset catalog
        </Link>
      ) : null}
      <PageTitle
        eyebrow={manage ? 'INVENTORY / ASSETS' : 'MY WORKSPACE / ASSETS'}
        title={assignmentMode ? 'Assign an asset' : manage ? 'Asset catalog' : 'Your assets'}
        description={
          assignmentMode
            ? 'Pick an In Store asset, then choose who receives it.'
            : manage
              ? 'Every asset in the register, with who holds it and its status.'
              : 'Equipment assigned to you.'
        }
        action={
          // Assign, Add and Export share one line, also on phones.
          <div className={cx(actionsClass, 'max-[650px]:w-full max-[650px]:flex-nowrap max-[650px]:gap-2')}>
            {manage && showAssign ? (
              <Link className={cx(buttonClass('secondary'), phoneButton, 'max-[650px]:h-11')} to="/assignments/new">
                Assign asset
              </Link>
            ) : null}
            {manage && showCreate ? (
              <Link className={cx(buttonClass(), phoneButton, 'max-[650px]:h-11')} to="/assets/new">
                Add asset
              </Link>
            ) : null}
            {/* Same height as the buttons beside it; on phones it takes an equal share of the line. */}
            <div className="max-[650px]:min-w-0 max-[650px]:flex-1 [&>div>div>button]:h-10 [&>div>div>button]:text-sm max-[650px]:[&>div]:w-full max-[650px]:[&>div>div]:flex-1 max-[650px]:[&>div>div>button]:w-full max-[650px]:[&>div>div>button]:px-2 max-[650px]:[&>div>div>button]:text-[13px]">
              {exportControl}
            </div>
          </div>
        }
      />
      {IMPORT_TOOLS_ENABLED && can(user, 'asset.import') && !assignmentMode ? (
        <div className="mb-4 grid gap-3 lg:grid-cols-2">
          <BulkTransfer module="assets" />
          <BulkTransfer module="assignments" />
        </div>
      ) : null}
      {manage && !assignmentMode ? <CatalogSnapshot active={filters.attention} /> : null}
      <Panel>
        {filters.attention && attentionLabels[filters.attention] ? (
          <div className={cx(noticeClass('info'), 'mb-4 flex flex-wrap items-center justify-between gap-3')} role="status">
            <span>
              Showing only: <span className="font-semibold">{attentionLabels[filters.attention]}</span>
            </span>
            <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => update('attention', '')}>
              Show all assets
            </button>
          </div>
        ) : null}
        {filters.supplier ? (
          <div className={cx(noticeClass('info'), 'mb-4 flex flex-wrap items-center justify-between gap-3')} role="status">
            <span>
              Showing only assets supplied by <span className="font-semibold">{filters.supplier}</span>
            </span>
            <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => update('supplier', '')}>
              Show all assets
            </button>
          </div>
        ) : null}
        {filters.removed ? (
          <div className={cx(noticeClass('warning'), 'mb-4 flex flex-wrap items-center justify-between gap-3')} role="status">
            <span>Active assets are hidden in this view. You are viewing removed asset records only.</span>
            <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => update('removed', '')}>
              Return to active assets
            </button>
          </div>
        ) : null}
        {/* Phones: three even rows — search + Search; Sort | Image size; Columns | Filters. */}
        <div className={cx(filterBarClass, 'asset-catalog-filter-bar max-[650px]:!grid max-[650px]:!grid-cols-2 max-[650px]:!items-center max-[650px]:!gap-2')}>
          <form
            className={cx(
              searchFormClass,
              'max-[650px]:order-1 max-[650px]:!col-span-full max-[650px]:!w-full max-[650px]:!min-w-0 max-[650px]:!flex-nowrap max-[650px]:[&>input]:!basis-auto',
            )}
            onSubmit={searchSubmit}
          >
            <label htmlFor="asset-search" className="sr-only">
              Search assets
            </label>
            <input
              id="asset-search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search asset ID, description, model, brand, serial, barcode or holder name"
              className={inputClass}
              maxLength={100}
            />
            <button className={buttonClass('secondary')} type="submit">
              Search
            </button>
            {/* Inside the search row so it keeps its natural size (the filter bar stretches its children).
                Phones show it on the next row instead, beside Image size. */}
            <div className="max-[650px]:hidden">{sortMenu}</div>
          </form>
          <div className="hidden !min-w-0 max-[650px]:order-2 max-[650px]:block [&>*]:w-full [&_button]:w-full [&_button]:min-w-0 [&_button]:justify-center [&_button]:px-2">
            {sortMenu}
          </div>
          {!assignmentMode ? (
            <div className="asset-catalog-mobile-actions max-[650px]:order-4 max-[650px]:!col-span-full max-[650px]:!grid max-[650px]:!grid-cols-2 max-[650px]:!gap-2 max-[650px]:!w-full md:contents">
              <div className="!min-w-0 !flex-none [&>button]:w-full [&>button]:min-w-0 [&>button]:px-2">
                <ColumnsMenu
                  columns={allowedCatalogColumns}
                  visible={visibleColumns}
                  onChange={changeColumns}
                  defaults={defaultCatalogColumns.filter((key) => allowedCatalogColumns.some((column) => column.key === key))}
                />
              </div>
              {/* Phones hide the table headers, so their filters live beside Columns. */}
              <div className="!min-w-0 !flex-none md:hidden [&>button]:w-full [&>button]:min-w-0 [&>button]:px-2">
                <FiltersButton groups={filterGroups} onApply={applyFilters} />
              </div>
            </div>
          ) : (
            <div className="flex-none md:hidden max-[650px]:order-3 [&>button]:w-full">
              <FiltersButton groups={filterGroups} onApply={applyFilters} />
            </div>
          )}
          {!assignmentMode ? (
            <div className="flex !min-w-0 !flex-none items-center max-[650px]:order-3 max-[650px]:w-full">
              <div className="w-48 !min-w-0 max-[650px]:!w-full">
                <Select
                  label=""
                  ariaLabel="Image size"
                  htmlFor="asset-catalog-image-size"
                  value={String(thumbSize)}
                  onChange={(value) => {
                    const next = Number(value);
                    setThumbSize(next);
                    try { localStorage.setItem('asset-catalog-thumb-size', String(next)); } catch {}
                  }}
                  className="!px-3"
                  options={[
                    { value: '40', label: 'Small images' },
                    { value: '58', label: 'Medium images' },
                    { value: '76', label: 'Large images' },
                    { value: '96', label: 'Extra large images' },
                  ]}
                />
              </div>
            </div>
          ) : null}
        </div>
        <FilterChips
          groups={filterGroups}
          onRemove={(key, value) =>
            setFilter(
              key,
              toList(params.get(key)).filter((v) => v !== value),
            )
          }
        onClearAll={() => {
          const next = new URLSearchParams(params);
          [
            'q', 'asset', 'model', 'serialNumber', 'barcode', 'warrantyExpiry',
            'purchaseDate', 'purchaseCost', 'status', 'category', 'assetType',
            'manufacturer', 'condition', 'riskLevel', 'ownershipType', 'departmentId',
            'holderId', 'locationId', 'owningTeamId', 'fy', 'supplier',
          ].forEach((key) => next.delete(key));
          setParams(next);
        }}
        />
        {!assignmentMode ? (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 empty:hidden">
            {!query.isPending && !query.error ? (
              <p className="m-0 text-sm text-gray-500" aria-live="polite">
                {(matchingPieces ?? matchingCount)?.toLocaleString('en-IN') ?? 'Unknown number of'} assets
                {matchingPieces !== undefined && matchingPieces !== matchingCount
                  ? ` in ${matchingCount?.toLocaleString('en-IN')} rows. One row can hold many, such as 61 chairs.`
                  : ''}
              </p>
            ) : null}
            {/* The notice above has the way back while removed assets are shown. */}
            {user?.roles.includes('SUPER_ADMIN') && !filters.removed ? (
              <button
                type="button"
                className={cx(buttonClass('ghost', 'sm'), 'ml-auto max-[650px]:-ml-3')}
                onClick={() => update('removed', 'only')}
              >
                Show removed assets
              </button>
            ) : null}
          </div>
        ) : null}
        <ErrorNotice
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
        {query.isPending ? (
          <Loading label="Loading assets..." />
        ) : items.length ? (
          <div className={cx(tableWrapClass, 'asset-catalog-table', 'asset-catalog-compact')}>
            {/* The image size drives the whole row: picture, text, avatar and padding (tailwind.css). */}
            <table
              className={cx(tableClass, 'asset-catalog-sized')}
              data-size={catalogSize.key}
              style={{ '--asset-catalog-thumb-size': `${thumbSize}px` } as CSSProperties}
            >
              <thead>
                <tr>
                  {allowedCatalogColumns
                    .filter((column) => visibleColumns.includes(column.key))
                    .map((column) => (
                      <th key={column.key} data-column={column.key} className={cx(stickyEdgeClass, column.key === 'purchaseCost' && 'text-right')}>
                        {column.label}
                        {renderColumnFilter(column)}
                      </th>
                    ))}
                </tr>
              </thead>
              <tbody>
                {items.map((asset) => {
                  const row = openRow(assignmentMode ? `/assets/${asset.id}/assign` : `/assets/${asset.id}`);
                  return (
                  <tr key={asset.id} {...row} className={cx(row.className, 'asset-list-row', openCards.has(asset.id) && 'asset-card-open')}>
                    {allowedCatalogColumns
                      .filter((column) => visibleColumns.includes(column.key))
                      .map((column) => (
                        <td
                          key={column.key}
                          data-label={column.label}
                          data-column={column.key}
                          className={cx(
                            stickyEdgeClass,
                            // Words wrap so the columns fit; phone card labels use sentence case like the other lists.
                            '!min-w-0 whitespace-normal max-[650px]:before:tracking-normal max-[650px]:before:normal-case',
                            column.key === 'purchaseCost' && 'text-right',
                          )}
                        >
                          {renderColumnValue(asset, column.key)}
                        </td>
                      ))}
                    {asset.serialNumber && !serialColumn ? (
                      <td
                        data-label="Serial number"
                        data-column="serialNumber"
                        className="!min-w-0 whitespace-normal max-[650px]:before:tracking-normal max-[650px]:before:normal-case min-[651px]:hidden"
                      >
                        {renderColumnValue(asset, 'serialNumber')}
                      </td>
                    ) : null}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : !query.error ? (
          <Empty
            title={
              assignmentMode
                ? 'No assets ready for assignment'
                : manage && filtered
                  ? 'Nothing matches'
                : manage
                  ? 'Your register starts here'
                  : 'No assets to display'
            }
            action={
              assignmentMode ? (
                <div className={actionsClass}>
                  {showCreate ? (
                    <Link className={buttonClass()} to="/assets/new">
                      Create asset
                    </Link>
                  ) : null}
                  {IMPORT_TOOLS_ENABLED && can(user, 'system.admin') ? (
                    <Link className={buttonClass('secondary')} to="/admin/imports">
                      Import review
                    </Link>
                  ) : null}
                </div>
              ) : showCreate && !filtered ? (
                <Link className={buttonClass()} to="/assets/new">
                  Create your first asset
                </Link>
              ) : undefined
            }
          >
            {assignmentMode
              ? 'Only assets in store that nobody holds can be assigned. Change the search or filters, or add an asset first.'
              : manage && filtered
                ? 'Try another filter or clear the search.'
              : manage
                ? 'Add an asset or stage a reviewed import to begin.'
                : 'Assigned equipment will appear here. Adjust your filters if needed.'}
          </Empty>
        ) : null}
        <LoadMore
          available={query.hasNextPage && !query.isPlaceholderData}
          loading={query.isFetchingNextPage}
          onClick={() => {
            void query.fetchNextPage();
          }}
        />
      </Panel>
    </>
  );
}
function KitPanel({ asset }: { asset: Asset }) {
  const action = useAction();
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [lookupError, setLookupError] = useState('');
  const [detachReason, setDetachReason] = useState('');
  const parts = asset.kitParts ?? [];
  async function attach(event: FormEvent) {
    event.preventDefault();
    setLookupError('');
    const wanted = code.trim().toUpperCase();
    const found = await api<{ items: Asset[] }>(
      `/assets?q=${encodeURIComponent(wanted)}&limit=20`,
    ).catch(() => undefined);
    const part = found?.items.find((item) => item.assetCode.toUpperCase() === wanted);
    if (!part) {
      setLookupError('No asset with that code was found.');
      return;
    }
    await action
      .mutateAsync({
        path: `/assets/${asset.id}/kit`,
        body: { partAssetId: part.id, reason: reason.trim() },
        idempotent: true,
      })
      .then(() => {
        setCode('');
        setReason('');
      })
      .catch(() => undefined);
  }
  async function detach(part: { id: string }) {
    if (!detachReason.trim()) return;
    await action
      .mutateAsync({
        path: `/assets/${asset.id}/kit/${part.id}`,
        method: 'DELETE',
        body: { reason: detachReason.trim() },
        idempotent: true,
      })
      .then(() => setDetachReason(''))
      .catch(() => undefined);
  }
  return (
    <Panel title="Kit">
      <p className="muted">
        Parts in a kit are assigned, transferred and returned together with this asset.
      </p>
      {parts.length ? (
        <Field label="Detach reason" htmlFor="kit-detach-reason">
          <input
            id="kit-detach-reason"
            value={detachReason}
            onChange={(event) => setDetachReason(event.target.value)}
            maxLength={5000}
            placeholder="Required to detach a part"
          />
        </Field>
      ) : null}
      {parts.length ? (
        <ul className="plain-list">
          {parts.map((part) => (
            <li key={part.id}>
              <Link to={`/assets/${part.id}`}>{part.assetCode}</Link> {part.description}
              <button
                type="button"
                className={buttonClass('secondary')}
                disabled={action.isPending || !detachReason.trim()}
                onClick={() => void detach(part)}
              >
                Detach
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">No parts attached.</p>
      )}
      <form className="form-stack subsection" onSubmit={attach}>
        <Field label="Part asset code" htmlFor="kit-part-code">
          <input
            id="kit-part-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="IAC-IT-000123"
            required
          />
        </Field>
        <Field label="Reason" htmlFor="kit-reason">
          <input
            id="kit-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={5000}
            required
          />
        </Field>
        {lookupError ? <p role="alert">{lookupError}</p> : null}
        <button
          className={buttonClass()}
          disabled={action.isPending || !code.trim() || !reason.trim()}
        >
          Attach part
        </button>
      </form>
    </Panel>
  );
}
export function AssetDetail() {
  const { id } = useParams();
  const { user } = useSession();
  const manage = can(user, 'asset.view_all');
  const refs = useReferences();
  const query = useQuery({
    queryKey: ['asset', id],
    queryFn: ({ signal }) => api<Asset>(`/assets/${id}`, { signal }),
    enabled: !!id,
  });
  const action = useAction();
  const [custodySnapshot, setCustodySnapshot] = useState<{ id: string; version: number }>();
  const [decision, setDecision] = useState('');
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [condition, setCondition] = useState('');
  const [location, setLocation] = useState('');
  if (query.isPending) return <Loading label="Loading asset details..." />;
  if (query.error) {
    if (query.error instanceof ApiError && query.error.status === 404) {
      return (
        <Empty title="Asset not found">
          <p>This asset does not exist or belongs to another team.</p>
        </Empty>
      );
    }
    return (
      <ErrorNotice
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      />
    );
  }
  const asset = query.data;
  if (!asset) return <Empty title="Asset not found" />;
  const assetTeam = asset.owningTeamId ?? undefined;
  const mayEdit = can(user, 'asset.edit', assetTeam) || can(user, 'asset.finance_edit');
  const mayLabel = can(user, 'asset.label', assetTeam);
  const mayCustody =
    can(user, 'asset.custody', assetTeam) &&
    !asset.kitParent &&
    (canTransfer(asset) || canAssign(asset));
  const assignment = asset.currentAssignment;
  const own = assignment?.userId === user?.id;
  const department = refs.data?.departments.find((value) => value.id === asset.departmentId)?.name;
  const loc = refs.data?.locations.find((value) => value.id === asset.locationId);
  async function acknowledge(event: FormEvent) {
    event.preventDefault();
    if (!custodySnapshot) return;
    await action
      .mutateAsync({
        path: `/assignments/${custodySnapshot.id}/acknowledgement`,
        body: { decision, ...(decision === 'DISPUTED' ? { reason: reason.trim() } : {}) },
        version: custodySnapshot.version,
        idempotent: true,
      })
      .then(() => {
        setDecision('');
        setReason('');
      })
      .catch(() => undefined);
  }
  async function returnAsset(event: FormEvent) {
    event.preventDefault();
    if (!custodySnapshot) return;
    await action
      .mutateAsync({
        path: `/assignments/${custodySnapshot.id}/return`,
        body: { condition, locationId: location, reason: reason.trim() },
        version: custodySnapshot.version,
        idempotent: true,
      })
      .then(() => {
        setReturning(false);
        setReason('');
      })
      .catch(() => undefined);
  }
  return (
    <>
      <Link to={catalogHref()} className={backLinkClass}>
        ← Asset catalog
      </Link>
      <PageTitle
        eyebrow={asset.assetCode}
        title={asset.description}
        description={`${referenceLabel(refs.data, 'CATEGORY', asset.category)} · ${referenceLabel(refs.data, 'ASSET_TYPE', asset.assetType)}`}
        action={
          manage && (mayEdit || mayLabel || mayCustody) ? (
            <div className={actionsClass}>
              {mayEdit ? (
                <Link className={buttonClass('secondary')} to={`/assets/${id}/edit`} state={{ from: `/assets/${id}` }}>
                  Edit asset
                </Link>
              ) : null}
              {mayLabel ? (
                <Link className={buttonClass('secondary')} to={`/assets/labels?ids=${asset.id}`}>
                  Print label
                </Link>
              ) : null}
              {!mayCustody ? null : canTransfer(asset) ? (
                <Link className={buttonClass()} to={`/assets/${id}/assign?transfer=1`} state={{ from: `/assets/${id}` }}>
                  Transfer custody
                </Link>
              ) : canAssign(asset) ? (
                <Link className={buttonClass()} to={`/assets/${id}/assign`} state={{ from: `/assets/${id}` }}>
                  Assign asset
                </Link>
              ) : null}
            </div>
          ) : own ? (
            <Link className={buttonClass()} to={`/tickets/new?assetId=${asset.id}`}>
              Raise a ticket
            </Link>
          ) : undefined
        }
      />
      <ExportRecords
        name={`asset-${asset.assetCode}`}
        columns={[...assetExportColumns, ...(manage ? assetAdminExportColumns : [])]}
        load={async () => [assetExportRow(await api<Asset>(`/assets/${asset.id}`), manage)]}
      />
      <ErrorNotice
        error={action.error}
        retry={() => {
          void query.refetch();
        }}
      />
      {manage || mayEdit ? <FinanceStatusPanel asset={asset} /> : null}
      {!manage ? (
        <div className={noticeClass()}>
          Asset details are read-only. Contact Admin or raise a support ticket to request a
          correction.
        </div>
      ) : null}
      {own && assignment?.acknowledgement === 'PENDING' ? (
        <div className={noticeClass('warning')}>
          <strong>This asset needs your confirmation</strong>
          <p>
            Check the serial number, description, and condition against the item received. A
            discrepancy records your feedback without changing custody.
          </p>
          <div className={actionsClass}>
            <button
              type="button"
              className={buttonClass()}
              onClick={() => {
                setDecision('ACCEPTED');
                setReason('');
                setCustodySnapshot(
                  assignment ? { id: assignment.id, version: assignment.version } : undefined,
                );
              }}
            >
              Details are correct
            </button>
            <button
              type="button"
              className={buttonClass('secondary')}
              onClick={() => {
                setDecision('DISPUTED');
                setReason('');
                setCustodySnapshot(
                  assignment ? { id: assignment.id, version: assignment.version } : undefined,
                );
              }}
            >
              Report discrepancy
            </button>
          </div>
          {decision ? (
            <form className="inline-form" onSubmit={acknowledge}>
              {decision === 'DISPUTED' ? (
                <FormTransfer
                  formId="asset-discrepancy"
                  fields={[{ key: 'reason', label: 'Discrepancy reason', required: true }]}
                  values={{ reason }}
                  disabled={action.isPending}
                  onImport={(data) => {
                    if (typeof data.reason === 'string') setReason(data.reason);
                  }}
                  description="Load a discrepancy description for review. Submission remains a separate action."
                />
              ) : null}
              {decision === 'DISPUTED' ? (
                <Field label="What needs correcting?" htmlFor="dispute-reason">
                  <textarea
                    id="dispute-reason"
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    required
                    maxLength={5000}
                  />
                </Field>
              ) : (
                <p>Confirm that these asset details match the equipment you received.</p>
              )}
              <button
                className={buttonClass()}
                disabled={action.isPending || (decision === 'DISPUTED' && !reason.trim())}
              >
                {action.isPending
                  ? 'Saving...'
                  : decision === 'DISPUTED'
                    ? 'Submit discrepancy'
                    : 'Confirm acceptance'}
              </button>
              <button
                type="button"
                className={buttonClass('ghost')}
                onClick={() => setDecision('')}
              >
                Cancel
              </button>
            </form>
          ) : null}
        </div>
      ) : null}
      <AssetDetailTabs
        summary={
          <div className="stack">
            <Panel title="Asset summary">
              <p className="asset-code">{asset.assetCode}</p>
              <p>{asset.description}</p>
              <Badge value={asset.status} />
              <p className="muted">
                {assignment?.employeeName
                  ? `Assigned to ${assignment.employeeName}`
                  : loc
                    ? `Located at ${locationLabel(loc)}`
                    : 'No current custodian or location'}
              </p>
            </Panel>
            <AssetPhoto key={`summary-${asset.id}`} asset={asset} manage={manage} />
          </div>
        }
        details={
          <div className="detail-grid">
            <Panel title="Asset overview">
              <dl className="details">
                <dt>Asset ID</dt>
                <dd className="mono">{asset.assetCode}</dd>
                <dt>Status</dt>
                <dd>
                  <ReferenceBadge refs={refs.data} kind="STATUS" value={asset.status} />
                </dd>
                <dt>Manufacturer / model</dt>
                <dd>
                  {[asset.manufacturer, asset.model].filter(Boolean).join(' / ') || 'Unknown'}
                </dd>
                <dt>Serial number</dt>
                <dd>{asset.serialNumber || 'Unknown'}</dd>
                <dt>Condition</dt>
                <dd>{referenceLabel(refs.data, 'CONDITION', asset.condition)}</dd>
                <dt>Risk level</dt>
                <dd>{referenceLabel(refs.data, 'RISK', asset.riskLevel)}</dd>
                {manage ? (
                  <>
                    <dt>Owning team</dt>
                    <dd>
                      {refs.data?.teams?.find((item) => item.id === asset.owningTeamId)?.name ??
                        'Unknown'}
                    </dd>
                  </>
                ) : null}
                <dt>Department</dt>
                <dd>{department || 'Unknown'}</dd>
                <dt>Location</dt>
                <dd>{loc ? locationLabel(loc) : 'Unknown'}</dd>
                <dt>Ownership</dt>
                <dd>{referenceLabel(refs.data, 'OWNERSHIP', asset.ownershipType)}</dd>
              </dl>
              {asset.configuration ? (
                <div className="subsection">
                  <h3>Configuration</h3>
                  <p className="preserve">{asset.configuration}</p>
                </div>
              ) : null}
            </Panel>
            <div className="stack">
              <AssetPhoto key={asset.id} asset={asset} manage={manage} />
              <Panel title="Current custody">
                {assignment ? (
                  <>
                    <Badge value={assignment.acknowledgement} />
                    <p className="muted">
                      {assignment.assignedAt
                        ? `Assigned ${displayDate(assignment.assignedAt)}`
                        : 'Current assignment recorded'}
                    </p>
                    {manage ? (
                      <div className="custody-person">
                        <strong>{assignment.employeeName || 'Employee name not recorded'}</strong>
                        {assignment.employeeDesignation ? (
                          <span>{assignment.employeeDesignation}</span>
                        ) : null}
                        {assignment.employeeDepartment ? (
                          <span className="muted">{assignment.employeeDepartment}</span>
                        ) : null}
                      </div>
                    ) : null}
                    {assignment.acknowledgedAt ? (
                      <p>Confirmed {displayDate(assignment.acknowledgedAt, true)}</p>
                    ) : null}
                    {manage && !asset.kitParent ? (
                      <button
                        type="button"
                        className="button secondary"
                        onClick={() => {
                          setReturning(!returning);
                          setCustodySnapshot(
                            assignment
                              ? { id: assignment.id, version: assignment.version }
                              : undefined,
                          );
                          setCondition(asset.condition ?? '');
                          setLocation(asset.locationId ?? '');
                          setReason('');
                        }}
                      >
                        Record return
                      </button>
                    ) : null}
                  </>
                ) : (
                  <p className="muted">No current assignment.</p>
                )}
                {returning && assignment ? (
                  <form className="form-stack subsection" onSubmit={returnAsset}>
                    <FormTransfer
                      formId="asset-return"
                      fields={[
                        {
                          key: 'condition',
                          required: true,
                          options: referenceOptions(refs.data, 'CONDITION').map(
                            (item) => item.code,
                          ),
                        },
                        {
                          key: 'locationId',
                          required: true,
                          options:
                            refs.data?.locations
                              .filter((item) => item.active)
                              .map((item) => item.id) ?? [],
                        },
                        { key: 'reason', required: true },
                      ]}
                      values={{ condition, locationId: location, reason }}
                      disabled={action.isPending || refs.isPending || !!refs.error}
                      onImport={(data) => {
                        if (typeof data.condition === 'string') setCondition(data.condition);
                        if (typeof data.locationId === 'string') setLocation(data.locationId);
                        if (typeof data.reason === 'string') setReason(data.reason);
                      }}
                    />
                    <Field label="Returned condition" htmlFor="return-condition">
                      <ReferenceSelect
                        id="return-condition"
                        kind="condition"
                        refs={refs.data}
                        value={condition}
                        onChange={setCondition}
                      />
                    </Field>
                    <Select
                      label="Return location"
                      htmlFor="return-location"
                      value={location}
                      onChange={setLocation}
                      required={true}
                      options={[
                        { value: '', label: 'Select location' },
                        ...(refs.data?.locations
                          .filter((item) => item.active || item.id === location)
                          .map((item) => ({
                            value: item.id,
                            label: `${locationLabel(item)}${!item.active ? ' (inactive)' : ''}`,
                            disabled: !item.active,
                          })) || []),
                      ]}
                    />
                    <Field label="Return reason" htmlFor="return-reason">
                      <textarea
                        id="return-reason"
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        maxLength={5000}
                        required
                      />
                    </Field>
                    <button className="button" disabled={action.isPending || !reason.trim()}>
                      Confirm return
                    </button>
                  </form>
                ) : null}
              </Panel>
              <Panel title="Coverage & dates">
                <dl className="details">
                  <dt>Warranty expires</dt>
                  <dd>{displayDate(asset.warrantyExpiry)}</dd>
                  <dt>AMC</dt>
                  <dd>
                    {asset.amcApplies
                      ? displayDate(asset.amcExpiry)
                      : asset.amcApplies === false
                        ? 'Not applicable'
                        : 'Unknown'}
                  </dd>
                  <dt>Next audit</dt>
                  <dd>{displayDate(asset.nextAuditDate)}</dd>
                </dl>
              </Panel>
            </div>
            {manage ? (
              <Panel title="Finance metadata">
                <p className="muted">
                  Operational records only. Valuations require Finance policy approval.
                </p>
                <dl className="details">
                  <dt>Purchase cost</dt>
                  <dd>{asset.purchaseCost == null ? 'Pending' : `INR ${asset.purchaseCost}`}</dd>
                  <dt>Residual value</dt>
                  <dd>
                    {asset.residualValue == null
                      ? 'Waiting for Finance'
                      : `INR ${asset.residualValue}`}
                  </dd>
                  <dt>Purchase date</dt>
                  <dd>{displayDate(asset.purchaseDate)}</dd>
                </dl>
              </Panel>
            ) : null}
            {asset.kitParent ? (
              <Panel title="Kit">
                <p>
                  Part of kit{' '}
                  <Link to={`/assets/${asset.kitParent.id}`}>{asset.kitParent.assetCode}</Link>.
                  Custody changes are made on the kit; detach this item first to move it on its own.
                </p>
              </Panel>
            ) : null}
            <AssetTags asset={asset} canEdit={mayEdit} />
            {mayCustody && !asset.currentAssignment && !asset.kitParent ? (
              <Panel title="Store receiving">
                <p className="muted">Record where an unassigned asset was received.</p>
                <StoreReceiving asset={asset} refs={refs.data} />
              </Panel>
            ) : null}
            {can(user, 'asset.custody', assetTeam) && !asset.kitParent ? (
              <KitPanel asset={asset} />
            ) : null}
            <Panel title="Asset history">
              <Timeline items={asset.timeline ?? []} />
            </Panel>
          </div>
        }
        tickets={
          <Panel title="Tickets">
            <p className="muted">Support requests linked to this asset.</p>
            <Link
              className="button secondary"
              to={`/tickets?assetId=${encodeURIComponent(asset.id)}`}
            >
              View asset tickets
            </Link>
          </Panel>
        }
        users={
          <Panel title="Users">
            {assignment ? (
              <div className="custody-person">
                <strong>{assignment.employeeName || 'Current user not recorded'}</strong>
                {assignment.employeeDesignation ? (
                  <span>{assignment.employeeDesignation}</span>
                ) : null}
                {assignment.employeeDepartment ? (
                  <span className="muted">{assignment.employeeDepartment}</span>
                ) : null}
              </div>
            ) : (
              <p className="muted">No user currently holds this asset.</p>
            )}
          </Panel>
        }
        history={
          <Panel title="History">
            <Timeline items={asset.timeline ?? []} />
          </Panel>
        }
      />
    </>
  );
}
const textFields = [
  ['description', 'Description'],
  ['manufacturer', 'Manufacturer'],
  ['model', 'Model'],
  ['serialNumber', 'Serial number'],
  ['barcode', 'Barcode / QR value'],
] as const;
const dateFields = [
  ['purchaseDate', 'Purchase date'],
  ['capitalisationDate', 'Capitalisation date'],
  ['warrantyExpiry', 'Warranty expiry'],
  ['insuranceExpiry', 'Insurance expiry'],
  ['lastAuditDate', 'Last audit date'],
  ['nextAuditDate', 'Next audit date'],
  ['disposalDate', 'Disposal date'],
] as const;
const assetEditableFields = [
  ...textFields.map(([key]) => key),
  ...dateFields.map(([key]) => key),
  'category',
  'assetType',
  'ownershipType',
  'status',
  'condition',
  'riskLevel',
  'departmentId',
  'locationId',
  'configuration',
  'graphics',
  'amcExpiry',
  'purchaseCost',
  'residualValue',
  'usefulLifeYears',
  'invoiceNumber',
  'supplier',
  'insurancePolicyNumber',
  'disposalMethod',
  'depreciationMethod',
  'commentType',
  'dataWipeRequired',
  'disposalReference',
  'disposalProceeds',
  'remarks',
];
const assetReferenceKinds: Record<string, string> = {
  category: 'CATEGORY',
  assetType: 'ASSET_TYPE',
  ownershipType: 'OWNERSHIP',
  status: 'STATUS',
  condition: 'CONDITION',
  riskLevel: 'RISK',
  disposalMethod: 'DISPOSAL_METHOD',
  depreciationMethod: 'DEPRECIATION_METHOD',
  commentType: 'COMMENT_TYPE',
  dataWipeRequired: 'DATA_WIPE',
};
export function AssetEditor() {
  const { id } = useParams();
  const query = useQuery({
    queryKey: ['asset', id],
    queryFn: () => api<Asset>(`/assets/${id}`),
    enabled: !!id,
  });
  if (id && query.isPending) return <Loading />;
  if (query.error) return <ErrorNotice error={query.error} />;
  return <AssetEditForm asset={query.data} key={id ?? 'new'} />;
}
const financeKeys = new Set([
  'purchaseDate',
  'capitalisationDate',
  'purchaseCost',
  'currency',
  'residualValue',
  'disposalProceeds',
  'depreciationMethod',
  'usefulLifeYears',
  'invoiceNumber',
  'supplier',
  'insurancePolicyNumber',
  'insuranceExpiry',
  'financePending',
]);
/** Changed by the team after approval, these send the asset back to Finance (same list as the API). */
const financeReviewedKeys = [
  'purchaseCost', 'residualValue', 'purchaseDate', 'capitalisationDate', 'depreciationMethod', 'usefulLifeYears',
  'invoiceNumber', 'supplier', 'disposalProceeds',
];
/** Asset fields the edit form may send. */
const assetBodyFields = [
  'category',
  'assetType',
  'description',
  'manufacturer',
  'model',
  'serialNumber',
  'barcode',
  'configuration',
  'graphics',
  'ownershipType',
  'departmentId',
  'locationId',
  'status',
  'condition',
  'riskLevel',
  'warrantyExpiry',
  'amcExpiry',
  'purchaseDate',
  'capitalisationDate',
  'purchaseCost',
  'residualValue',
  'usefulLifeYears',
  'invoiceNumber',
  'supplier',
  'insurancePolicyNumber',
  'insuranceExpiry',
  'lastAuditDate',
  'nextAuditDate',
  'disposalDate',
  'disposalMethod',
  'depreciationMethod',
  'commentType',
  'dataWipeRequired',
  'disposalReference',
  'disposalProceeds',
  'remarks',
  'quantity',
  'quantityUnit',
];
/** A field value as the form compares it with the saved asset (dates by day). */
const comparableValue = (name: string, raw: unknown) =>
  raw == null
    ? ''
    : String(raw)
        .slice(0, name.endsWith('Date') || name.endsWith('Expiry') ? 10 : undefined)
        .trim();
function AssetEditForm({ asset }: { asset?: Asset }) {
  const [baseline] = useState(asset);
  const leave = useLeaveForm();
  const queryClient = useQueryClient();
  const refs = useReferences();
  const { user } = useSession();
  const action = useAction<Asset & { splitItems?: SplitItem[] }>();
  // Quantity above 1: one record per item (own Asset ID and serial number), or one for the batch.
  const [separateChoice, setSeparateChoice] = useState<boolean>();
  const [serials, setSerials] = useState<string[]>([]);
  const [createdItems, setCreatedItems] = useState<{ items: SplitItem[]; holder?: string }>();
  const [values, setValues] = useState<Record<string, string>>(() => {
    const data: Record<string, string> = {
      status: 'In Store',
      category: '',
      ownershipType: '',
      condition: '',
      riskLevel: '',
      assetType: '',
      description: '',
      reason: '',
    };
    if (asset)
      Object.entries(asset).forEach(([name, value]) => {
        if (typeof value === 'string' || typeof value === 'number') data[name] = String(value);
      });
    return data;
  });
  const [amc, setAmc] = useState(asset?.amcApplies ?? false);
  const [validation, setValidation] = useState('');
  // Invoice chosen on the form. Create: read now to fill the finance values. Create and Edit:
  // attached after the asset is saved (Edit with no other change attaches it on its own).
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);
  const [invoiceSending, setInvoiceSending] = useState(false);
  const [invoiceError, setInvoiceError] = useState<unknown>();
  const [invoiceReading, setInvoiceReading] = useState(false);
  const [invoiceNote, setInvoiceNote] = useState<{ tone: 'info' | 'warning'; text: string } | null>(
    null,
  );
  const [savedWithoutInvoice, setSavedWithoutInvoice] = useState<Asset | null>(null);
  const [savedWithoutAssignment, setSavedWithoutAssignment] = useState<{
    asset: Asset;
    personName: string;
    transfer: boolean;
    message: string;
  } | null>(null);
  const [assigneeSearch, setAssigneeSearch] = useState(asset?.currentAssignment?.employeeName ?? '');
  const [assigneeQuery, setAssigneeQuery] = useState(asset?.currentAssignment?.employeeName ?? '');
  const [pickedAssignee, setPickedAssignee] = useState<AssignablePerson>();
  // An invoice billed in another currency: the register is kept in INR, so the amount is
  // converted with a rate the person enters rather than copied across as if it were rupees.
  const [foreignTotal, setForeignTotal] = useState<{ currency: string; amount: string } | null>(
    null,
  );
  const [exchangeRate, setExchangeRate] = useState('');
  const set = (name: string, value: string) =>
    setValues((previous) => ({ ...previous, [name]: value }));
  const teams = refs.data?.teams ?? [];
  const createTeams = teams.filter((item) => item.active && can(user, 'asset.create', item.id));
  // A single permitted team is preselected for a new asset.
  const teamId =
    values.owningTeamId || (!baseline && createTeams.length === 1 ? createTeams[0].id : '');
  const selectedTeam = teams.find((item) => item.id === teamId);
  const allowedCategories = (refs.data?.categoryPolicies ?? []).filter(
    (policy) =>
      (!!selectedTeam && policy.teamIds.includes(teamId)) ||
      (selectedTeam?.code === 'PRJ' &&
        policy.teamIds.includes(teams.find((t) => t.code === 'ADM')?.id ?? '')),
  );
  // Finance fields: Finance, or a member of this asset's team (approval stays with Finance).
  const canFinance = can(user, 'asset.edit_finance', teamId || undefined);
  const canAssignCustody = can(user, 'asset.custody', teamId || undefined);
  const roomKept =
    refs.data?.assetTypePolicies?.find((item) => item.assetTypeCode === values.assetType)
      ?.requiresCustodian === false;
  // Assigned always needs a person; In Use needs one unless the type is kept in a room (chairs, CCTV…).
  const assignmentStatus = values.status === 'Assigned' || (values.status === 'In Use' && !roomKept);
  // The assignee picker: required for the statuses above, optional for In Use on a room-kept type.
  const showAssignee = assignmentStatus || (values.status === 'In Use' && roomKept);
  const canChangeTeam = !!baseline && can(user, 'asset.change_team');
  // Finance without asset.edit for this team may change only the finance fields.
  const financeOnly =
    !!baseline && canFinance && !can(user, 'asset.edit', baseline.owningTeamId ?? undefined);
  const depreciationMethods = useQuery({
    queryKey: ['depreciation-methods'],
    queryFn: ({ signal }) => api<{ items: Array<{
      code: string; label: string; active: boolean; teamId: string | null; categoryCode: string | null;
      teamName: string | null; categoryLabel: string | null;
    }> }>('/depreciation/methods', { signal }),
    enabled: canFinance,
  });
  const vendors = useQuery({
    queryKey: ['vendor-names'],
    queryFn: ({ signal }) => api<{ items: { id: string; name: string }[] }>('/vendors/names', { signal }),
    enabled: canFinance,
    staleTime: 300_000,
  });
  useEffect(() => {
    const timer = window.setTimeout(() => setAssigneeQuery(assigneeSearch.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [assigneeSearch]);
  const assignablePeople = useQuery({
    queryKey: ['asset-editor-assignable-people', baseline?.id, assigneeQuery],
    queryFn: ({ signal }) =>
      api<{ items: AssignablePerson[] }>(
        `${baseline ? `/assets/${baseline.id}/assignable-people` : '/assignable-people'}?limit=25${assigneeQuery ? `&q=${encodeURIComponent(assigneeQuery)}` : ''}`,
        { signal },
      ),
    enabled: showAssignee && canAssignCustody,
  });
  const selectedAssignee =
    pickedAssignee ??
    assignablePeople.data?.items.find((person) => person.id === baseline?.currentAssignment?.userId);
  const supplierNames = (vendors.data?.items ?? []).map((vendor) => vendor.name);
  const supplierOptions = [
    { value: '', label: 'Select supplier' },
    ...(values.supplier && !supplierNames.includes(values.supplier)
      ? [{ value: values.supplier, label: values.supplier }]
      : []),
    ...supplierNames.map((name) => ({ value: name, label: name })),
  ];
  const applicableDepreciationMethods = (depreciationMethods.data?.items ?? [])
    .filter((method) => method.active && (!method.teamId || method.teamId === teamId) &&
      (!method.categoryCode || method.categoryCode === values.category))
    .sort((a, b) => {
      const aSpecificity = Number(!!a.teamId) + 2 * Number(!!a.categoryCode);
      const bSpecificity = Number(!!b.teamId) + 2 * Number(!!b.categoryCode);
      return bSpecificity - aSpecificity || a.label.localeCompare(b.label);
    });
  const suggestedDepreciationMethod = applicableDepreciationMethods[0]?.code;
  useEffect(() => {
    // Only for a new asset: an edit must not change the method by itself.
    if (baseline || !suggestedDepreciationMethod) return;
    setValues((current) => current.depreciationMethod
      ? current
      : { ...current, depreciationMethod: suggestedDepreciationMethod });
  }, [teamId, values.category, suggestedDepreciationMethod]);
  // Defaults for a new asset: the common values, so most people never touch these fields.
  useEffect(() => {
    if (baseline || !refs.data) return;
    const pick = (kind: string, ...preferred: string[]) =>
      preferred.find((code) => refs.data!.values.some((v) => v.kind === kind && v.code === code && v.active)) ?? '';
    setValues((current) => ({
      ...current,
      ownershipType: current.ownershipType || pick('OWNERSHIP', 'Owned', 'OWNED'),
      condition: current.condition || pick('CONDITION', 'Good', 'New'),
      riskLevel: current.riskLevel || pick('RISK', 'Low', 'LOW'),
    }));
  }, [baseline, refs.data]);
  // A new item of a type kept in a room starts In Use (nobody signs for a chair).
  useEffect(() => {
    if (baseline || !values.assetType) return;
    setValues((current) =>
      roomKept && current.status === 'In Store'
        ? { ...current, status: 'In Use' }
        : !roomKept && current.status === 'In Use'
          ? { ...current, status: 'In Store' }
          : current,
    );
  }, [baseline, values.assetType, roomKept]);
  // Quantity: batches for every team (chairs and books for Admin, cables and mice for IT, kits for
  // Projects), shown once a team is chosen, or on any record already above 1.
  const showQuantity = !!selectedTeam || Number(values.quantity ?? 1) > 1;
  const offerSeparate = !baseline && showQuantity && canSplit(values.quantity, values.quantityUnit);
  // Items people hold are separate unless told otherwise; chairs and other room items are a batch.
  const separate = offerSeparate && (separateChoice ?? !roomKept);
  // "More details" (barcode) opens by itself only when the asset already has a barcode.
  const moreOpen = !!baseline?.barcode;
  const lockedStyle = { display: 'contents' } as const;
  const roomHeld =
    refs.data?.assetTypePolicies?.find((item) => item.assetTypeCode === values.assetType)
      ?.requiresCustodian === false;
  const blocked = !financeOnly && ((!baseline && !teamId) || (roomHeld && !values.locationId));
  const editableFields = assetEditableFields.filter((key) => canFinance || !financeKeys.has(key));
  const lockFinance = (name: string) => !canFinance && financeKeys.has(name);
  // Create: Finance or the chosen team's editors. Edit: the same rule as the upload API (the
  // owning team's editors or Finance); people whose edits become change requests cannot attach.
  const mayAttachInvoice = baseline
    ? mayUploadInvoice(user, baseline.owningTeamId)
    : canFinance || (!!teamId && can(user, 'asset.edit', teamId));
  const currentInvoices = useInvoices(baseline?.id ?? '', false, !!baseline && mayAttachInvoice);
  // Links that ask for one thing to be filled in (the invoice, a missing cost…) name its box after the #.
  useEffect(() => {
    const box = document.getElementById(window.location.hash.slice(1));
    if (!box) return;
    box.scrollIntoView({ block: box.id === 'asset-invoice' ? 'start' : 'center' });
    box.focus({ preventScroll: true });
  }, []);
  async function chooseInvoice(file: File | undefined) {
    setInvoiceNote(null);
    setInvoiceFile(null);
    setInvoiceError(undefined);
    setForeignTotal(null);
    setExchangeRate('');
    if (!file) return;
    const problem = invoiceFileProblem(file);
    if (problem) {
      setInvoiceNote({ tone: 'warning', text: problem });
      return;
    }
    setInvoiceFile(file);
    if (baseline) {
      // Not read into the form: Finance checks the values against it in Finance review.
      setInvoiceNote({
        tone: 'info',
        text:
          baseline.financeStatus === 'REJECTED'
            ? 'The invoice will be attached when you save, and the asset goes back to Finance for review.'
            : 'The invoice will be attached when you save. Finance reads the values from it.',
      });
      return;
    }
    if (!canFinance) {
      setInvoiceNote({
        tone: 'info',
        text: 'The invoice will be attached when you create the asset. Finance fills in the values from it.',
      });
      return;
    }
    setInvoiceReading(true);
    try {
      const { fields } = await api<{ fields: InvoiceMeta['fields'] }>('/invoices/preview', {
        method: 'POST',
        body: { dataUrl: await readDataUrl(file), fileName: file.name },
      });
      const currency = fields.currency?.value;
      const foreign = !!currency && currency !== 'INR' && !!fields.totalAmount;
      if (foreign) setForeignTotal({ currency, amount: fields.totalAmount!.value });
      const proposals: [string, string, string | undefined][] = [
        ['purchaseCost', 'purchase cost', foreign ? undefined : fields.totalAmount?.value],
        ['invoiceNumber', 'invoice number', fields.invoiceNumber?.value],
        ['supplier', 'supplier', fields.supplier?.value],
        ['purchaseDate', 'purchase date', fields.invoiceDate?.value],
      ];
      // Never overwrite something the person already typed.
      const fill = proposals.filter(([name, , value]) => value && !values[name]?.trim());
      setValues((current) => ({
        ...current,
        ...Object.fromEntries(fill.map(([name, , value]) => [name, value as string])),
      }));
      setInvoiceNote(
        fill.length || foreign
          ? fill.length
            ? {
                tone: 'info',
                text: `Filled from the invoice: ${fill.map(([, label]) => label).join(', ')}. Check each value before saving.`,
              }
            : null
          : {
              tone: 'warning',
              text: 'No new values could be read from this invoice. Enter them by hand; the file will still be attached.',
            },
      );
    } catch (error) {
      setInvoiceNote({
        tone: 'warning',
        text: `${error instanceof Error ? error.message : 'The invoice could not be read'}. Enter the values by hand; the file will still be attached.`,
      });
    } finally {
      setInvoiceReading(false);
    }
  }
  function fillDemo() {
    const firstCode = (kind: string) => referenceOptions(refs.data, kind)[0]?.code ?? '';
    const demo: Record<string, string> = {
      description: 'Demo laptop — Dell Latitude 5540 (sample record)',
      manufacturer: 'Dell',
      model: 'Latitude 5540',
      serialNumber: 'DL5540-DEMO-001',
      barcode: 'IAC-DEMO-0001',
      category: firstCode('CATEGORY'),
      assetType: firstCode('ASSET_TYPE'),
      ownershipType: firstCode('OWNERSHIP'),
      status: 'In Store',
      condition: firstCode('CONDITION'),
      riskLevel: firstCode('RISK'),
      departmentId: refs.data?.departments.find((item) => item.active)?.id ?? '',
      locationId: refs.data?.locations.find((item) => item.active)?.id ?? '',
      configuration: 'Intel Core i7-1355U · 16 GB RAM · 512 GB NVMe SSD · Windows 11 Pro',
      purchaseDate: '2024-04-15',
      capitalisationDate: '2024-05-01',
      warrantyExpiry: '2027-04-15',
      insuranceExpiry: '2027-03-31',
      lastAuditDate: '2025-06-15',
      nextAuditDate: '2026-12-15',
      disposalDate: '2026-01-10',
      disposalMethod: firstCode('DISPOSAL_METHOD'),
      dataWipeRequired: firstCode('DATA_WIPE'),
      disposalReference: 'DEMO-DISPOSAL-REF-001',
      amcExpiry: '2027-04-15',
      purchaseCost: '45999.00',
      residualValue: '12000',
      invoiceNumber: 'INV-DEMO-2024-0415',
      supplier: 'Demo Technologies Pvt Ltd',
      insurancePolicyNumber: 'POL-DEMO-88421',
      depreciationMethod: 'SLM',
      usefulLifeYears: '5',
      commentType: firstCode('COMMENT_TYPE'),
      remarks: 'Sample record created with Fill demo values. Safe to edit or discard.',
    };
    // Only Finance may fill finance fields, so leave them out for everyone else.
    const allowed = Object.fromEntries(Object.entries(demo).filter(([key]) => !lockFinance(key)));
    setValues((current) => ({ ...current, ...allowed }));
    setAmc(true);
    setValidation('');
    action.reset();
  }
  // Disposal details are asked only when the asset is leaving, or already has some recorded.
  const showDisposal =
    ['Retired', 'Disposed', 'Sold', 'Scrapped', 'Lost', 'Stolen'].includes(values.status ?? '') ||
    !!(values.disposalDate || values.disposalMethod || values.disposalReference || values.dataWipeRequired);
  /** Edit: whether anything besides an invoice would be sent. */
  function hasCatalogChanges() {
    if (!baseline) return true;
    const changed = assetBodyFields.some(
      (name) =>
        !lockFinance(name) &&
        (!financeOnly || financeKeys.has(name)) &&
        comparableValue(name, values[name]) !== comparableValue(name, baseline[name]),
    );
    if (changed || financeOnly) return changed;
    return (
      amc !== !!baseline.amcApplies ||
      (canChangeTeam && teamId !== baseline.owningTeamId) ||
      (showAssignee && !!selectedAssignee && selectedAssignee.id !== baseline.currentAssignment?.userId)
    );
  }
  /** Sends the chosen invoice (POST /assets/:id/invoices). False when it failed. */
  async function attachInvoice(assetId: string) {
    if (!invoiceFile) return true;
    setInvoiceSending(true);
    try {
      await api(`/assets/${assetId}/invoices`, {
        method: 'POST',
        body: { dataUrl: await readDataUrl(invoiceFile), fileName: invoiceFile.name },
      });
      void queryClient.invalidateQueries({ queryKey: ['asset-invoices', assetId] });
      void queryClient.invalidateQueries({ queryKey: ['finance-comments', assetId] });
      return true;
    } catch (error) {
      setInvoiceError(error);
      return false;
    } finally {
      setInvoiceSending(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    setValidation('');
    setInvoiceError(undefined);
    // Edit with only a new invoice: attach it, no change reason or catalog save needed.
    if (baseline && invoiceFile && !hasCatalogChanges()) {
      if (!(await attachInvoice(baseline.id))) return;
      await queryClient.invalidateQueries({ queryKey: ['asset', baseline.id] });
      leave(`/assets/${baseline.id}`);
      return;
    }
    if ((!financeOnly && !values.description.trim()) || (baseline && !values.reason?.trim())) {
      setValidation('Description and change reason must contain text.');
      return;
    }
    if (assignmentStatus && !baseline?.currentAssignment?.userId && !selectedAssignee) {
      setValidation(
        canAssignCustody
          ? 'Choose an assignee before saving an asset as Assigned.'
          : 'You need asset custody permission to assign this asset.',
      );
      return;
    }
    if (
      assignmentStatus &&
      baseline?.currentAssignment?.userId &&
      selectedAssignee &&
      selectedAssignee.id !== baseline.currentAssignment.userId &&
      !canAssignCustody
    ) {
      setValidation('You need asset custody permission to change this assignee.');
      return;
    }
    const body: Record<string, unknown> = {};
    const allowed = assetBodyFields;
    if (blocked) {
      setValidation(
        roomHeld && !values.locationId
          ? 'This asset type is kept in a room. Choose a location.'
          : 'Choose the owning team.',
      );
      return;
    }
    if (financeOnly && baseline) {
      for (const name of allowed) {
        if (!financeKeys.has(name)) continue;
        const next = (values[name] ?? '').trim();
        const raw = baseline[name];
        const before =
          raw == null
            ? ''
            : String(raw).slice(
                0,
                name.endsWith('Date') || name.endsWith('Expiry') ? 10 : undefined,
              );
        if (next !== before)
          body[name] = name === 'usefulLifeYears' ? (next ? Number(next) : null) : next || null;
      }
      body.reason = values.reason.trim();
      const sent = await action
        .mutateAsync({
          path: `/assets/${baseline.id}`,
          method: 'PATCH',
          body,
          version: baseline.version,
        })
        .catch(() => undefined);
      if (!sent) return;
      if (!(await attachInvoice(sent.id))) return setSavedWithoutInvoice(sent);
      leave(`/assets/${sent.id}`);
      return;
    }
    if (!baseline) body.owningTeamId = teamId;
    else if (canChangeTeam && teamId !== baseline.owningTeamId) body.owningTeamId = teamId;
    for (const name of allowed) {
      if (lockFinance(name)) continue;
      const value = values[name];
      if (name === 'quantity') {
        // Only whole numbers 1 and up; an empty box keeps the current quantity.
        const quantity = Number(value);
        if (value?.trim() && Number.isInteger(quantity) && quantity >= 1) body.quantity = quantity;
        continue;
      }
      if (value?.trim()) body[name] = name === 'usefulLifeYears' ? Number(value) : value.trim();
      else if (
        baseline &&
        baseline[name] != null &&
        ![
          'category',
          'assetType',
          'description',
          'ownershipType',
          'status',
          'condition',
          'riskLevel',
        ].includes(name)
      )
        body[name] = null;
    }
    const needsAssignment =
      showAssignee && !!selectedAssignee &&
      selectedAssignee.id !== baseline?.currentAssignment?.userId;
    // Custody is recorded by the assignment endpoint, which changes status to In Use.
    if (needsAssignment && !baseline?.currentAssignment?.userId) body.status = 'In Store';
    if (separate) {
      const list = Array.from({ length: Number(values.quantity) }, (_, i) => (serials[i] ?? '').trim());
      const given = list.filter(Boolean).map((serial) => serial.toLowerCase());
      if (new Set(given).size !== given.length) {
        setValidation('Each item needs its own serial number; one is entered twice.');
        return;
      }
      delete body.serialNumber;
      body.separate = true;
      body.serialNumbers = list;
    }
    body.amcApplies = amc;
    if (!amc) body.amcExpiry = null;
    const changes = baseline ? changedFields(body, baseline as unknown as Record<string, unknown>) : body;
    // Only the holder or the invoice changed: there is nothing to save on the asset itself.
    const nothingToSave = baseline && !Object.keys(changes).length;
    if (nothingToSave && !needsAssignment && !invoiceFile) {
      setValidation('Nothing has been changed yet.');
      return;
    }
    if (baseline) changes.reason = values.reason.trim();
    const result = nothingToSave ? baseline : await action
      .mutateAsync({
        path: baseline ? `/assets/${baseline.id}` : '/assets',
        method: baseline ? 'PATCH' : 'POST',
        body: changes,
        version: baseline?.version,
        idempotent: !baseline,
      })
      .catch(() => undefined);
    if (!result) return;
    const splitItems = result.splitItems as SplitItem[] | undefined;
    if (!baseline && invoiceFile) {
      try {
        const dataUrl = await readDataUrl(invoiceFile);
        // The same file for every separate item is stored once and linked to each.
        for (const item of splitItems ?? [result])
          await api(`/assets/${item.id}/invoices`, {
            method: 'POST',
            body: { dataUrl, fileName: invoiceFile.name },
          });
      } catch (error) {
        // The asset exists now; do not let a second save create a duplicate.
        setInvoiceError(error);
        setSavedWithoutInvoice(result);
        return;
      }
    }
    if (needsAssignment && selectedAssignee) {
      const transfer = !!baseline?.currentAssignment?.userId;
      try {
        await api(`/assets/${result.id}/${transfer ? 'reassign' : 'assignments'}`, {
          method: 'POST',
          version: result.version,
          idempotencyKey: crypto.randomUUID(),
          body: transfer
            ? { userId: selectedAssignee.id, reason: values.reason.trim() }
            : { userId: selectedAssignee.id, note: baseline ? values.reason.trim() : 'Assigned during asset setup' },
        });
      } catch (error) {
        setSavedWithoutAssignment({
          asset: result,
          personName: selectedAssignee.displayName,
          transfer,
          message: error instanceof Error ? error.message : 'The assignment could not be completed.',
        });
        return;
      }
    }
    // The assignment above changed the asset after the save, so drop any copy loaded in between
    // (otherwise the asset page would show the old status and no holder until refreshed).
    // Edit: attach after the assignment, since a resubmission changes the asset's version.
    if (baseline && !(await attachInvoice(result.id))) return setSavedWithoutInvoice(result);
    await queryClient.invalidateQueries({ queryKey: ['asset', result.id] });
    void queryClient.invalidateQueries({ queryKey: ['/assets'] });
    if (splitItems) {
      setCreatedItems({
        items: splitItems,
        holder: needsAssignment ? selectedAssignee?.displayName : undefined,
      });
      return;
    }
    leave(`/assets/${result.id}`);
  }
  if (createdItems) {
    const [first, ...others] = createdItems.items;
    return (
      <Panel title={`${createdItems.items.length} separate assets created`}>
        {createdItems.holder ? (
          <p className="mb-2 mt-0 text-sm text-gray-600">
            {first.assetCode} is assigned to {createdItems.holder}. The others are in the store.
          </p>
        ) : null}
        <SplitResult
          items={createdItems.holder ? others : createdItems.items}
          mayAssign={canAssignCustody && ['In Store', 'Ready to Assign', 'Assigned', 'In Use'].includes(values.status) && !roomKept}
        />
        <div className={cx(actionsClass, 'mt-4')}>
          <Link className={buttonClass()} to="/assets" replace>
            Asset catalog
          </Link>
          <Link className={buttonClass('secondary')} to={`/assets/${first.id}`} replace>
            Open {first.assetCode}
          </Link>
        </div>
      </Panel>
    );
  }
  if (savedWithoutInvoice)
    return (
      <Panel title={baseline ? 'Asset saved' : 'Asset created'}>
        <div className={noticeClass('warning')} role="alert">
          {savedWithoutInvoice.assetCode} was {baseline ? 'saved' : 'created'}, but the invoice could
          not be attached
          {invoiceError instanceof Error ? `: ${invoiceError.message}` : '.'} Open Edit asset and
          attach the invoice again.
        </div>
        <div className={actionsClass}>
          <Link
            className={buttonClass()}
            to={`/assets/${savedWithoutInvoice.id}/edit#asset-invoice`}
            replace
            reloadDocument={!!baseline}
          >
            Attach the invoice
          </Link>
          <Link className={buttonClass('secondary')} to={`/assets/${savedWithoutInvoice.id}`} replace>
            Open {savedWithoutInvoice.assetCode}
          </Link>
        </div>
      </Panel>
    );
  if (savedWithoutAssignment)
    return (
      <Panel title="Asset saved">
        <div className={noticeClass('warning')} role="alert">
          {savedWithoutAssignment.asset.assetCode} was saved, but assignment to {savedWithoutAssignment.personName} did not finish: {savedWithoutAssignment.message}
        </div>
        <div className={actionsClass}>
          <Link className={buttonClass()} to={`/assets/${savedWithoutAssignment.asset.id}/assign${savedWithoutAssignment.transfer ? '?transfer=1' : ''}`} replace>
            Continue assignment
          </Link>
          <Link className={buttonClass('secondary')} to={`/assets/${savedWithoutAssignment.asset.id}`} replace>
            Open asset
          </Link>
        </div>
      </Panel>
    );
  // Edit where the only change is a new invoice: Save just attaches it.
  const invoiceOnly = !!baseline && !!invoiceFile && !hasCatalogChanges();
  return (
    <>
      <LeaveFormLink className={backLinkClass} to={baseline ? `/assets/${baseline.id}` : '/assets'}>
        {baseline ? '← Back to asset' : '← Asset catalog'}
      </LeaveFormLink>
      <PageTitle
        title={baseline ? 'Edit asset' : 'Create an asset'}
        description={
          baseline
            ? `${baseline.assetCode} · The Asset ID is permanent.`
            : 'Add an item to the register. Its permanent Asset ID is assigned automatically.'
        }
        action={
          // Sample data is a development aid only; never shown in the live app.
          !baseline && import.meta.env.DEV ? (
            <button
              type="button"
              className={buttonClass('secondary')}
              onClick={fillDemo}
              disabled={refs.isPending || !!refs.error}
              title="Fill every field with sample data"
            >
              Fill demo values
            </button>
          ) : undefined
        }
      />
      <div className="mb-5 empty:hidden">
      <FormTransfer
        formId={baseline ? 'asset-edit' : 'asset-create'}
        fields={[
          ...editableFields.map((key) => {
            const kind = assetReferenceKinds[key];
            let options = kind
              ? referenceOptions(refs.data, kind).map((item) => item.code)
              : undefined;
            if (key === 'departmentId')
              options =
                refs.data?.departments.filter((item) => item.active).map((item) => item.id) ?? [];
            if (key === 'locationId')
              options =
                refs.data?.locations.filter((item) => item.active).map((item) => item.id) ?? [];
            if (options && typeof baseline?.[key] === 'string' && !options.includes(baseline[key]))
              options = [...options, baseline[key]];
            return {
              key,
              required: [
                'description',
                'category',
                'assetType',
                'ownershipType',
                'status',
                'condition',
                'riskLevel',
              ].includes(key),
              ...(options ? { options } : {}),
            };
          }),
          { key: 'amcApplies', label: 'AMC applies', type: 'boolean' },
          ...(baseline ? [{ key: 'reason', label: 'Change reason', required: true }] : []),
        ]}
        values={{ ...values, amcApplies: amc }}
        disabled={action.isPending || refs.isPending || !!refs.error}
        description="Load editable fields for review, then use the normal Save action. The selected asset and its permanent Asset ID are unchanged."
        onImport={(data) => {
          const editable = [...editableFields, ...(baseline ? ['reason'] : [])];
          setValues((previous) => ({
            ...previous,
            ...Object.fromEntries(
              editable
                .filter((key) => typeof data[key] === 'string')
                .map((key) => [key, data[key] as string]),
            ),
          }));
          if (typeof data.amcApplies === 'boolean') setAmc(data.amcApplies);
          setValidation('');
          action.reset();
        }}
      />
      </div>
      {/* The grid gap spaces the panels, so their own bottom margins (and the last field grid's) go. */}
      <form onSubmit={submit} className={cx(formStackClass, '!gap-y-5 [&_.form-grid]:mb-0 [&_.panel]:mb-0')}>
        <ErrorNotice error={action.error} retry={() => window.location.reload()} />
        <ErrorNotice
          error={refs.error}
          retry={() => {
            void refs.refetch();
          }}
        />
        {validation ? (
          <div className={noticeClass('danger')} role="alert">
            {validation}
          </div>
        ) : null}
        <fieldset
          disabled={financeOnly}
          style={lockedStyle}
          className="m-0 grid min-w-0 gap-6 border-0 p-0"
        >
          <Panel title="Identity & configuration" className="col-span-full">
            {roomHeld ? (
              <p className={noticeClass()} role="note">
                A location is required because this asset type is held in a room.
              </p>
            ) : null}
            <div className="form-grid">
              <Select
                label="Owning team"
                htmlFor="owningTeamId"
                value={teamId}
                onChange={(value) => {
                  setValues((current) => ({
                    ...current,
                    owningTeamId: value,
                    category: '',
                    assetType: '',
                    depreciationMethod: '',
                  }));
                }}
                disabled={!!baseline && !canChangeTeam}
                required
                hint={
                  !baseline && selectedTeam
                    ? `IAC-${selectedTeam.assetCodePrefix}-…`
                    : baseline
                      ? `Asset code ${baseline.assetCode} stays the same if the team changes.`
                      : undefined
                }
                options={[
                  { value: '', label: 'Select team' },
                  ...(baseline
                    ? teams.filter((t) => t.active || t.id === teamId)
                    : createTeams
                  ).map((item) => ({ value: item.id, label: `${item.name} (${item.code})` })),
                ]}
              />
              <Field label="Category" htmlFor="category">
                <Select
                  label=""
                  htmlFor="category"
                  value={values.category ?? ''}
                  onChange={(value) =>
                    setValues((current) => ({ ...current, category: value, assetType: '', depreciationMethod: '' }))
                  }
                  required
                  options={[
                    { value: '', label: 'Select category' },
                    ...allowedCategories
                      .filter((policy) =>
                        refs.data?.values.some(
                          (v) =>
                            v.kind === 'CATEGORY' && v.code === policy.categoryCode && v.active,
                        ),
                      )
                      .map((policy) => ({
                        value: policy.categoryCode,
                        label:
                          refs.data?.values.find(
                            (v) => v.kind === 'CATEGORY' && v.code === policy.categoryCode,
                          )?.label ?? policy.categoryCode,
                      })),
                    ...(baseline &&
                    values.category &&
                    !allowedCategories.some((p) => p.categoryCode === values.category)
                      ? [
                          {
                            value: values.category,
                            label:
                              refs.data?.values.find(
                                (v) => v.kind === 'CATEGORY' && v.code === values.category,
                              )?.label ?? values.category,
                          },
                        ]
                      : []),
                  ]}
                />
              </Field>
              {/* A category is already scoped to the selected team's access, so include all active types mapped to it. */}
              <Field key="assetType" label="Asset type" htmlFor="assetType">
                <Select
                  label=""
                  htmlFor="assetType"
                  value={values.assetType ?? ''}
                  onChange={(value) => set('assetType', value)}
                  required
                  options={[
                    { value: '', label: 'Select asset type' },
                    ...(() => {
                      const candidates = (refs.data?.assetTypePolicies ?? [])
                        .filter((policy) => policy.categoryCode === values.category)
                        .filter((policy) => {
                          const ref = refs.data?.values.find(
                            (v) => v.kind === 'ASSET_TYPE' && v.code === policy.assetTypeCode,
                          );
                          return ref?.active ?? false;
                        })
                        .map((policy) => {
                          const ref = refs.data?.values.find(
                            (v) => v.kind === 'ASSET_TYPE' && v.code === policy.assetTypeCode,
                          );
                          return { value: policy.assetTypeCode, label: ref?.label ?? policy.assetTypeCode };
                        });
                      // Keep a legacy/current type available when editing, but don't append it twice.
                      if (baseline?.assetType && !candidates.some((option) => option.value === baseline.assetType)) {
                        candidates.push({
                          value: baseline.assetType,
                          label: refs.data?.values.find(
                            (v) => v.kind === 'ASSET_TYPE' && v.code === baseline.assetType,
                          )?.label ?? baseline.assetType,
                        });
                      }
                      // Some older reference codes have the same display label. Show one choice,
                      // preferring the asset's current code so editing never silently changes it.
                      const unique = new Map<string, (typeof candidates)[number]>();
                      for (const option of candidates) {
                        const key = option.label.trim().toLocaleLowerCase();
                        const existing = unique.get(key);
                        if (!existing || option.value === values.assetType) unique.set(key, option);
                      }
                      return [...unique.values()];
                    })(),
                  ]}
                />
              </Field>
              {textFields.filter(([name]) => name !== 'barcode' && !(separate && name === 'serialNumber')).map(([name, label]) => (
                <Field key={name} label={label} htmlFor={name}>
                  <input
                    id={name}
                    value={values[name] ?? ''}
                    onChange={(event) => set(name, event.target.value)}
                    required={name === 'description'}
                    maxLength={name === 'description' ? 2000 : 200}
                  />
                </Field>
              ))}
              {showQuantity ? (
                <Field
                  label="Quantity"
                  htmlFor="quantity"
                  hint={
                    baseline
                      ? 'How many items this one record covers. To give each its own Asset ID, use Split on the asset page.'
                      : separate
                        ? 'Each item gets its own Asset ID and can be assigned to a different person.'
                        : 'One record for the whole batch, e.g. 61 chairs. Leave 1 for a single item.'
                  }
                >
                  <div className="flex gap-2">
                    <input
                      id="quantity"
                      type="number"
                      min={1}
                      max={1000000}
                      step={1}
                      inputMode="numeric"
                      className="min-w-0 flex-1"
                      value={values.quantity ?? '1'}
                      onChange={(event) => set('quantity', event.target.value)}
                    />
                    <input
                      id="quantityUnit"
                      aria-label="Unit"
                      placeholder="pcs"
                      className="w-24"
                      maxLength={20}
                      value={values.quantityUnit ?? ''}
                      onChange={(event) => set('quantityUnit', event.target.value)}
                    />
                  </div>
                </Field>
              ) : null}
              {offerSeparate ? (
                <div className="col-span-full grid gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4">
                  <Checkbox
                    label="Create a separate asset for each item"
                    checked={separate}
                    onChange={setSeparateChoice}
                  />
                  {separate ? (
                    <>
                      <SerialNumberInputs count={Number(values.quantity)} values={serials} onChange={setSerials} />
                      <p className="m-0 text-xs text-gray-500">
                        Leave a serial number empty if there is none. Enter the total purchase cost; it is
                        shared between the items.
                        {showAssignee ? ' The person chosen gets item 1; the others go to the store.' : ''}
                      </p>
                    </>
                  ) : null}
                </div>
              ) : null}
              {/* Ownership and risk start at the usual values (Owned, Low); change them if needed. */}
              {['status', 'condition', 'ownershipType', 'riskLevel'].map((name) => (
                <Field
                  key={name}
                  label={
                    {
                      category: 'Category',
                      ownershipType: 'Ownership type',
                      status: 'Status',
                      condition: 'Condition',
                      riskLevel: 'Risk level',
                    }[name] ?? name
                  }
                  htmlFor={name}
                >
                  <ReferenceSelect
                    refs={refs.data}
                    kind={name}
                    id={name}
                    value={values[name] ?? ''}
                    onChange={(value) => set(name, value)}
                    preserveCurrent={!!baseline}
                  />
                </Field>
              ))}
              <Select
                label="Department"
                htmlFor="departmentId"
                value={values.departmentId ?? ''}
                onChange={(value) => set('departmentId', value)}
                options={[
                  { value: '', label: 'Not set' },
                  ...(refs.data?.departments
                    .filter((item) => item.active || item.id === values.departmentId)
                    .map((item) => ({
                      value: item.id,
                      label: `${item.name}${!item.active ? ' (inactive)' : ''}`,
                      disabled: !item.active,
                    })) || []),
                ]}
              />
              <Select
                label="Location"
                htmlFor="locationId"
                value={values.locationId ?? ''}
                onChange={(value) => set('locationId', value)}
                options={[
                  { value: '', label: 'Not set' },
                  ...(refs.data?.locations
                    .filter((item) => item.active || item.id === values.locationId)
                    .map((item) => ({
                      value: item.id,
                      label: `${locationLabel(item)}${!item.active ? ' (inactive)' : ''}`,
                      disabled: !item.active,
                    })) || []),
                ]}
              />
            </div>
            {showAssignee ? (
              <div className="mt-5">
                {canAssignCustody ? (
                  <>
                    <PersonPicker
                      label={assignmentStatus ? 'Assignee' : 'Assignee (optional: this type is kept in a room)'}
                      people={assignablePeople.data?.items ?? []}
                      loading={assignablePeople.isFetching}
                      search={assigneeSearch}
                      onSearch={setAssigneeSearch}
                      selected={selectedAssignee}
                      onSelect={(person) => {
                        setPickedAssignee(person);
                        if (!person) setAssigneeSearch('');
                      }}
                      disabled={action.isPending || !!assignablePeople.error}
                    />
                    {assignablePeople.error ? (
                      <p className="mt-1 text-sm text-red-700">Could not load eligible assignees. Refresh and retry.</p>
                    ) : null}
                  </>
                ) : (
                  <p className={noticeClass('warning')} role="note">
                    Asset custody permission is required to choose an assignee.
                  </p>
                )}
              </div>
            ) : null}
            <div className="mt-5">
            <Field label="Configuration" htmlFor="configuration">
              <textarea
                id="configuration"
                value={values.configuration ?? ''}
                onChange={(event) => set('configuration', event.target.value)}
                maxLength={5000}
              />
            </Field>
            </div>
            {/* Rarely needed: only items that already carry their own barcode or QR label. */}
            <details className="mt-5 rounded-lg border border-gray-200 px-4 py-3" open={moreOpen}>
              <summary className="cursor-pointer text-sm font-medium text-gray-700">
                More details
                {values.barcode ? <span className="ml-2 font-normal text-gray-500">Barcode {values.barcode}</span> : null}
              </summary>
              <div className="form-grid mt-4">
                <Field label="Barcode / QR value" htmlFor="barcode" hint="Only if the item already has its own barcode.">
                  <input
                    id="barcode"
                    value={values.barcode ?? ''}
                    onChange={(event) => set('barcode', event.target.value)}
                    maxLength={200}
                  />
                </Field>
              </div>
            </details>
          </Panel>
        </fieldset>
        <Panel title="Dates & coverage">
          <div className="form-grid">
            {dateFields.filter(([name]) => name !== 'disposalDate' || showDisposal).map(([name, label]) => (
              <Field key={name} label={label} htmlFor={name}>
                <DatePicker
                  id={name}
                  value={values[name]?.slice(0, 10) ?? ''}
                  onChange={(value) => set(name, value)}
                  readOnly={lockFinance(name)}
                  disabled={financeOnly && !financeKeys.has(name)}
                />
              </Field>
            ))}
            <fieldset
              disabled={financeOnly}
              style={lockedStyle}
              className="m-0 grid min-w-0 gap-6 border-0 p-0"
            >
              {showDisposal ? (
                <>
                  <Field label="Disposal method" htmlFor="disposalMethod">
                    <ReferenceSelect
                      refs={refs.data}
                      kind="DISPOSAL_METHOD"
                      id="disposalMethod"
                      value={values.disposalMethod ?? ''}
                      onChange={(value) => set('disposalMethod', value)}
                      required={false}
                      preserveCurrent={!!baseline}
                    />
                  </Field>
                  <Field label="Data wipe required" htmlFor="dataWipeRequired">
                    <ReferenceSelect
                      refs={refs.data}
                      kind="DATA_WIPE"
                      id="dataWipeRequired"
                      value={values.dataWipeRequired ?? ''}
                      onChange={(value) => set('dataWipeRequired', value)}
                      required={false}
                      preserveCurrent={!!baseline}
                    />
                  </Field>
                  <Field
                    label="Disposal evidence / reference"
                    htmlFor="disposalReference"
                    hint="Required with disposal date for terminal status changes."
                  >
                    <input
                      id="disposalReference"
                      value={values.disposalReference ?? ''}
                      onChange={(event) => set('disposalReference', event.target.value)}
                    />
                  </Field>
                </>
              ) : null}
              <Checkbox label="AMC applies to this asset" checked={amc} onChange={setAmc} />
              {amc ? (
                <Field
                  label="AMC expiry"
                  htmlFor="amcExpiry"
                  hint="Independent of the warranty expiry."
                >
                  <DatePicker
                    id="amcExpiry"
                    value={values.amcExpiry?.slice(0, 10) ?? ''}
                    onChange={(value) => set('amcExpiry', value)}
                    required
                  />
                </Field>
              ) : null}
            </fieldset>
          </div>
        </Panel>
        <Panel title="Cost & finance">
          <p className="mb-4 text-sm text-gray-500">
            {canFinance
              ? 'Leave unknown values blank. Upload the invoice to fill what it can.'
              : 'Finance fills in these values. They are shown read-only.'}
          </p>
          {baseline && !mayAttachInvoice ? (
            <p className="mb-4 text-sm text-gray-500">
              Only the owning team or Finance can attach an invoice to this asset.
            </p>
          ) : null}
          {mayAttachInvoice ? (
            <div id="asset-invoice" className="mb-4 grid scroll-mt-24 gap-2">
              {baseline && currentInvoices.data?.items.length ? (
                <div className="min-w-0 text-sm text-gray-700">
                  <span className="font-medium">Current invoice: </span>
                  <a
                    href={invoiceFileUrl(currentInvoices.data.items[0].id)}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="break-all text-navy-700 font-medium no-underline hover:text-navy-500"
                  >
                    {currentInvoices.data.items[0].originalName}
                  </a>{' '}
                  <span className="text-gray-500">
                    · {displayDate(currentInvoices.data.items[0].uploadedAt)}
                    {currentInvoices.data.items.length > 1
                      ? ` · ${currentInvoices.data.items.length - 1} earlier on the asset page`
                      : ''}
                  </span>
                </div>
              ) : null}
              <Field
                label={`${baseline && currentInvoices.data?.items.length ? 'Replace invoice' : 'Invoice'} (PDF, JPEG or PNG, up to 10 MB)`}
                htmlFor="asset-invoice-file"
                hint={
                  baseline
                    ? 'A new file is added to the asset when you save; earlier invoices stay in its history.'
                    : canFinance
                      ? 'Cost, invoice number, supplier and purchase date are read from the file. Only empty fields are filled.'
                      : undefined
                }
              >
                <input
                  id="asset-invoice-file"
                  type="file"
                  accept={INVOICE_ACCEPT}
                  className={fileInputClass}
                  disabled={invoiceReading || invoiceSending || action.isPending}
                  onChange={(event) => void chooseInvoice(event.target.files?.[0])}
                />
              </Field>
              <ErrorNotice error={savedWithoutInvoice ? undefined : invoiceError} />
              {invoiceReading ? (
                <div className={noticeClass()} role="status">
                  Reading invoice…
                </div>
              ) : invoiceNote ? (
                <div className={noticeClass(invoiceNote.tone)} role="status">
                  {invoiceNote.text}
                </div>
              ) : null}
              {foreignTotal && !invoiceReading ? (
                <div className={noticeClass('warning')} role="status">
                  <p>
                    This invoice is in {foreignTotal.currency}: the total is{' '}
                    <strong>
                      {foreignTotal.currency} {foreignTotal.amount}
                    </strong>
                    . The register is kept in INR, so the amount was not copied into Purchase cost.
                    Enter the exchange rate that was paid and the INR cost is worked out for you.
                  </p>
                  <div className="mt-3 max-w-xs">
                    <Field
                      label={`Exchange rate (INR for 1 ${foreignTotal.currency})`}
                      htmlFor="invoice-exchange-rate"
                    >
                      <input
                        id="invoice-exchange-rate"
                        inputMode="decimal"
                        value={exchangeRate}
                        onChange={(event) => {
                          const raw = event.target.value;
                          setExchangeRate(raw);
                          const rate = Number(raw);
                          if (raw.trim() && Number.isFinite(rate) && rate > 0)
                            set('purchaseCost', (Number(foreignTotal.amount) * rate).toFixed(2));
                        }}
                      />
                    </Field>
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}
          {baseline?.financeStatus === 'APPROVED' &&
          !can(user, 'asset.finance_edit') &&
          financeReviewedKeys.some(
            (name) => comparableValue(name, values[name]) !== comparableValue(name, baseline[name]),
          ) ? (
            <div className={cx(noticeClass(), 'mb-4')} role="status">
              Finance has approved this asset. Saving these changes sends it back to Finance to approve again.
            </div>
          ) : null}
          <fieldset disabled={!canFinance} className="form-grid" data-testid="finance-fields">
            <Field label="Depreciation method" htmlFor="depreciationMethod">
              <Select
                label=""
                htmlFor="depreciationMethod"
                value={values.depreciationMethod ?? ''}
                onChange={(value) => set('depreciationMethod', value)}
                disabled={depreciationMethods.isPending}
                options={[
                  { value: '', label: 'Not set' },
                  ...(values.depreciationMethod && !applicableDepreciationMethods.some((method) => method.code === values.depreciationMethod)
                    ? [{ value: values.depreciationMethod, label: `${values.depreciationMethod} (current)` }]
                    : []),
                  ...applicableDepreciationMethods.map((method) => ({
                    value: method.code,
                    label: `${method.label}${method.categoryLabel ? ` · ${method.categoryLabel}` : ''}${method.teamName ? ` · ${method.teamName}` : ''}`,
                  })),
                ]}
              />
              {depreciationMethods.error ? <p className="text-sm text-red-700">Could not load methods. Refresh and retry.</p> : null}
              {can(user, 'depreciation.manage_methods') ? (
                <Link className="muted small-text" to="/depreciation/settings">Manage depreciation methods</Link>
              ) : null}
            </Field>
            <Field label="Useful life (years)" htmlFor="usefulLifeYears">
              <input
                id="usefulLifeYears"
                type="number"
                min="1"
                max="100"
                step="1"
                value={values.usefulLifeYears ?? ''}
                onChange={(event) => set('usefulLifeYears', event.target.value)}
              />
            </Field>
            {[
              ['purchaseCost', 'Purchase cost incl. GST (INR)'],
              ['residualValue', 'Residual value (INR)'],
              ['invoiceNumber', 'Invoice number'],
              ...(showDisposal ? [['disposalProceeds', 'Sale price received (INR)']] : []),
            ].map(([name, label]) => (
              <Field
                key={name}
                label={label}
                htmlFor={name}
                hint={
                  name === 'purchaseCost'
                    ? 'The invoice total including GST, as in the finance fixed asset register (IAC cannot claim GST back).'
                    : name === 'disposalProceeds'
                      ? 'Enter 0 if it was scrapped, lost or given away.'
                      : undefined
                }
              >
                <input
                  id={name}
                  value={values[name] ?? ''}
                  onChange={(event) => set(name, event.target.value)}
                  inputMode={name !== 'invoiceNumber' ? 'decimal' : 'text'}
                  pattern={
                    name !== 'invoiceNumber'
                      ? '[0-9]+([.][0-9]{1,2})?'
                      : undefined
                  }
                />
              </Field>
            ))}
            <Field label="Supplier" htmlFor="supplier">
              <Select
                label=""
                htmlFor="supplier"
                value={values.supplier ?? ''}
                onChange={(value) => set('supplier', value)}
                disabled={!canFinance || vendors.isPending}
                options={supplierOptions}
              />
            </Field>
            <Field label="Insurance policy number" htmlFor="insurancePolicyNumber">
              <input
                id="insurancePolicyNumber"
                value={values.insurancePolicyNumber ?? ''}
                onChange={(event) => set('insurancePolicyNumber', event.target.value)}
              />
            </Field>
          </fieldset>
        </Panel>
        <Panel title="Notes">
          <div className="grid gap-5">
          <fieldset
            disabled={financeOnly}
            style={lockedStyle}
            className="m-0 grid min-w-0 gap-6 border-0 p-0"
          >
            <Field label="Comment type" htmlFor="commentType">
              <ReferenceSelect
                refs={refs.data}
                kind="COMMENT_TYPE"
                id="commentType"
                value={values.commentType ?? ''}
                onChange={(value) => set('commentType', value)}
                required={false}
                preserveCurrent={!!baseline}
              />
            </Field>
            <Field label="Remarks" htmlFor="remarks">
              <textarea
                id="remarks"
                value={values.remarks ?? ''}
                onChange={(event) => set('remarks', event.target.value)}
                maxLength={5000}
              />
            </Field>
          </fieldset>
          {baseline ? (
            <Field
              label="Reason for this change"
              htmlFor="reason"
              hint={invoiceOnly ? 'Not needed when you only attach an invoice.' : undefined}
            >
              <textarea
                id="reason"
                value={values.reason ?? ''}
                onChange={(event) => set('reason', event.target.value)}
                required={!invoiceOnly}
                maxLength={5000}
              />
            </Field>
          ) : null}
          </div>
        </Panel>
        <div className="form-actions max-[650px]:[&>*]:h-11 max-[650px]:[&>*]:flex-1">
          <LeaveFormLink
            className={buttonClass('secondary')}
            to={baseline ? `/assets/${baseline.id}` : '/assets'}
          >
            Cancel
          </LeaveFormLink>
          <button
            className={buttonClass()}
            disabled={
              action.isPending || invoiceSending || invoiceReading || refs.isPending || !!refs.error || blocked
            }
          >
            {invoiceSending
              ? 'Attaching invoice...'
              : action.isPending
                ? 'Saving...'
                : invoiceOnly
                  ? 'Attach invoice'
                  : baseline
                    ? 'Save changes'
                    : 'Create asset'}
          </button>
        </div>
      </form>
    </>
  );
}
export function AssignmentForm() {
  const refs = useReferences();
  const { id } = useParams();
  const [params] = useSearchParams();
  const transfer = params.get('transfer') === '1';
  const leave = useLeaveForm();
  const asset = useQuery({ queryKey: ['asset', id], queryFn: () => api<Asset>(`/assets/${id}`) });
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  // Server-side eligible people (active employees and Zoho directory people), searchable.
  const employees = usePages<AssignablePerson>(
    `/assets/${id}/assignable-people`,
    { q: query || undefined },
    !!id,
  );
  const [picked, setPicked] = useState<AssignablePerson>();
  const [userId, setUserId] = useState('');
  const [note, setNote] = useState('');
  const action = useAction();
  const listed =
    employees.data?.pages
      .flatMap((page) => page.items)
      .filter((person) => person.id !== asset.data?.currentAssignment?.userId) ?? [];
  // Keep the chosen person selectable while the search results change underneath.
  const items = picked && !listed.some((p) => p.id === picked.id) ? [picked, ...listed] : listed;
  const [baseline, setBaseline] = useState<{ id: string; transfer: boolean; version: number }>();
  const selectedEmployee = items.find((employee) => employee.id === userId);
  const custodyAvailable =
    !!asset.data && (transfer ? canTransfer(asset.data) : canAssign(asset.data));
  const ready =
    custodyAvailable &&
    !!selectedEmployee &&
    baseline?.id === id &&
    baseline?.transfer === transfer &&
    !employees.isPending &&
    !employees.error;
  // Capture the version when the user deliberately chooses the recipient; background refetches cannot upgrade it.
  function choose(value: string) {
    const employee = items.find((item) => item.id === value);
    setUserId(employee?.id ?? '');
    setPicked(employee);
    setBaseline(
      employee && asset.data
        ? { id: asset.data.id, transfer, version: asset.data.version }
        : undefined,
    );
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || !baseline || action.isPending || (transfer && !note.trim())) return;
    const result = await action
      .mutateAsync({
        path: transfer ? `/assets/${id}/reassign` : `/assets/${id}/assignments`,
        body: transfer
          ? { userId, reason: note.trim() }
          : { userId, ...(note.trim() ? { note: note.trim() } : {}) },
        version: baseline.version,
        idempotent: true,
      })
      .then(() => true)
      .catch(() => false);
    if (result) leave(`/assets/${id}`);
  }
  return (
    <>
      <LeaveFormLink className={backLinkClass} to={`/assets/${id}`}>
        ← Asset details
      </LeaveFormLink>
      <PageTitle
        title={transfer ? 'Transfer custody' : 'Assign an asset'}
        description="Record a clear handover. The employee receives a notification and verifies the asset separately."
      />
      <ErrorNotice error={asset.error} />
      <ErrorNotice
        error={employees.error}
        retry={() => {
          void employees.refetch();
        }}
      />
      <ErrorNotice error={action.error} retry={() => window.location.reload()} />
      {asset.isPending ? (
        <Loading />
      ) : asset.data ? (
        <div className="narrow">
          <Panel title={`${asset.data.assetCode} · ${asset.data.description}`}>
            <ReferenceBadge refs={refs.data} kind="STATUS" value={asset.data.status} />
            {!custodyAvailable ? (
              <div className={noticeClass('warning')}>
                {transfer
                  ? 'This asset has no transferable current custody. Review its details before continuing.'
                  : 'This asset must be In Store without current custody before it can be assigned.'}{' '}
                <Link to="/assignments/new">Choose another asset</Link>.
              </div>
            ) : null}
            <FormTransfer
              formId={transfer ? 'asset-transfer' : 'asset-assignment'}
              fields={[
                {
                  key: 'userId',
                  label: 'Approved employee ID',
                  required: true,
                  options: items.map((item) => item.id),
                },
                {
                  key: 'note',
                  label: transfer ? 'Transfer reason' : 'Handover note',
                  required: transfer,
                },
              ]}
              values={{ userId, note }}
              disabled={
                action.isPending || employees.isPending || !!employees.error || !custodyAvailable
              }
              description="Choose from loaded eligible employees. Load more employees below if the intended recipient is not listed. Review before confirming custody."
              onImport={(data) => {
                if (
                  typeof data.userId === 'string' &&
                  items.some((item) => item.id === data.userId)
                )
                  choose(data.userId);
                if (typeof data.note === 'string') setNote(data.note);
                action.reset();
              }}
            />
            <form className="form-stack subsection" onSubmit={submit}>
              <Field label="Search people" htmlFor="assignment-search">
                <input
                  id="assignment-search"
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Name, email or employee code"
                  maxLength={100}
                  autoComplete="off"
                />
              </Field>
              <Select
                label="Approved employee"
                htmlFor="assignment-user"
                value={selectedEmployee ? userId : ''}
                onChange={choose}
                disabled={
                  action.isPending || employees.isPending || !!employees.error || !custodyAvailable
                }
                ariaDescribedBy="assignment-eligibility"
                required
                options={[
                  { value: '', label: 'Choose an employee' },
                  ...items.map((user) => ({
                    value: user.id,
                    label: `${user.displayName}${user.employeeCode ? ` (${user.employeeCode})` : ''} · ${user.email}${user.state === 'DIRECTORY' ? ' · No login' : ''}`,
                  })),
                ]}
              />
              {selectedEmployee?.state === 'DIRECTORY' ? (
                <p className="muted">
                  <Badge value="DIRECTORY" label="No login" /> This person has no portal login, so
                  no assignment email is sent. Record the handover in person.
                </p>
              ) : null}
              <p id="assignment-eligibility" className="muted">
                Recipients are active employees with portal access, or people synced from the staff
                directory who have not left. Search above, or load more if the intended recipient is
                not listed.
              </p>
              <LoadMore
                available={employees.hasNextPage}
                loading={employees.isFetchingNextPage}
                onClick={() => {
                  void employees.fetchNextPage();
                }}
              />
              {!employees.isPending && !items.length ? (
                <p className="muted">
                  No eligible employees are loaded. Complete invitation acceptance, email
                  verification and portal access, then refresh this page. Current custodians cannot
                  be selected for a transfer to themselves.
                </p>
              ) : null}
              <Field
                label={transfer ? 'Reason for transfer' : 'Handover note'}
                htmlFor="assignment-note"
              >
                <textarea
                  id="assignment-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  required={transfer}
                  maxLength={5000}
                />
              </Field>
              <div className={noticeClass()}>
                Effective immediately.{' '}
                {transfer
                  ? 'Previous custody is closed and the new employee must confirm receipt.'
                  : 'A new pending verification is created.'}
              </div>
              <div className={actionsClass}>
                <button
                  className={buttonClass()}
                  disabled={action.isPending || !ready || (transfer && !note.trim())}
                >
                  {action.isPending
                    ? 'Saving...'
                    : transfer
                      ? 'Confirm transfer'
                      : 'Confirm assignment'}
                </button>
                <LeaveFormLink className={buttonClass('secondary')} to={`/assets/${id}`}>
                  Cancel
                </LeaveFormLink>
              </div>
            </form>
          </Panel>
        </div>
      ) : null}
    </>
  );
}

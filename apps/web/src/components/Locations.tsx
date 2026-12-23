import { useState, useEffect, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { can, useSession } from '../session';
import type { LocationTreeNode, LocationAsset } from '../types';
import {
  Badge,
  Checkbox,
  Empty,
  ErrorNotice,
  Field,
  LoadMore,
  Loading,
  PageTitle,
  Panel,
  Select,
  buttonClass,
  noticeClass,
  tableWrapClass,
  filterBarClass,
  tableClass,
  cx,
  formStackClass,
  PersonChip,
} from './ui';
import { AssetPicture } from './AssetPicture';
import { BarList, Card, StatTile } from './charts';
import { canSeeWarranty, useCareSummary } from './AssetCare';
import { useReferences } from './References';
import { useDashboardYear } from './dashboard-year';
import './locations.css';

const LEVELS = ['SITE', 'ZONE', 'BUILDING', 'FLOOR', 'UNIT', 'STORE', 'RACK'];
type Editor =
  | { kind: 'create'; parentId: string }
  | { kind: 'edit'; node: LocationTreeNode }
  | { kind: 'status'; node: LocationTreeNode };

function descendantIds(nodes: LocationTreeNode[], rootId: string): Set<string> {
  const out = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of nodes)
      if (n.parentId && out.has(n.parentId) && !out.has(n.id)) {
        out.add(n.id);
        grew = true;
      }
  }
  return out;
}

function LocationEditor({
  editor,
  nodes,
  onClose,
  onSaved,
}: {
  editor: Editor;
  nodes: LocationTreeNode[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const node = editor.kind === 'create' ? undefined : editor.node;
  const [code, setCode] = useState('');
  const [name, setName] = useState(node?.name ?? '');
  const [level, setLevel] = useState(() => {
    if (editor.kind !== 'create') return node?.level ?? 'UNIT';
    const parent = nodes.find((n) => n.id === editor.parentId);
    return LEVELS[Math.min(LEVELS.length - 1, parent ? LEVELS.indexOf(parent.level) + 1 : 0)];
  });
  const [parentId, setParentId] = useState(
    editor.kind === 'create' ? editor.parentId : (node?.parentId ?? ''),
  );
  const [reason, setReason] = useState('');
  const blocked = editor.kind === 'edit' ? descendantIds(nodes, editor.node.id) : new Set<string>();
  const rank = LEVELS.indexOf(level);
  const parents = nodes.filter(
    (n) => n.active && !blocked.has(n.id) && LEVELS.indexOf(n.level) < rank,
  );
  const mutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      editor.kind === 'create'
        ? api('/locations', { method: 'POST', body })
        : api(`/locations/${encodeURIComponent(editor.node.id)}`, {
            method: 'PATCH',
            version: editor.node.version,
            body,
          }),
  });
  const activating = editor.kind === 'status' && !editor.node.active;
  const title =
    editor.kind === 'create'
      ? 'Add location'
      : editor.kind === 'edit'
        ? `Edit ${editor.node.name || editor.node.code}`
        : `${activating ? 'Reactivate' : 'Deactivate'} ${editor.node.name || editor.node.code}`;
  const invalid =
    !reason.trim() ||
    (editor.kind !== 'status' && !name.trim()) ||
    (editor.kind === 'create' && !/^[A-Za-z0-9][A-Za-z0-9_.-]{1,49}$/.test(code.trim()));
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (invalid) return;
    let body: Record<string, unknown>;
    if (editor.kind === 'create')
      body = {
        code: code.trim(),
        name: name.trim(),
        level,
        parentId: parentId || null,
        reason: reason.trim(),
      };
    else if (editor.kind === 'edit') {
      body = { reason: reason.trim() };
      if (name.trim() !== editor.node.name) body.name = name.trim();
      if ((parentId || null) !== editor.node.parentId) body.parentId = parentId || null;
      if (Object.keys(body).length === 1) return;
    } else body = { active: activating, reason: reason.trim() };
    try {
      await mutation.mutateAsync(body);
      onSaved(
        editor.kind === 'create'
          ? `${name.trim()} created.`
          : editor.kind === 'edit'
            ? `${name.trim()} updated.`
            : `${editor.node.name || editor.node.code} ${activating ? 'reactivated' : 'deactivated'}.`,
      );
    } catch {
      /* The API error is shown with the draft intact. */
    }
  }
  return (
    <Panel title={title} className="location-editor">
      <form className={formStackClass} onSubmit={submit}>
        {editor.kind === 'create' ? (
          <div className="form-grid">
            <Field
              label="Code"
              htmlFor="loc-code"
              hint="Permanent and unique. Saved in uppercase; cannot be changed later."
            >
              <input
                id="loc-code"
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                maxLength={50}
                required
              />
            </Field>
            <Select
              label="Level"
              htmlFor="loc-level"
              value={level}
              onChange={(value) => {
                setLevel(value);
                const parent = nodes.find((n) => n.id === parentId);
                if (parent && LEVELS.indexOf(parent.level) >= LEVELS.indexOf(value))
                  setParentId('');
              }}
              options={LEVELS.map((value) => ({ value, label: levelLabel(value) }))}
            />
          </div>
        ) : null}
        {editor.kind !== 'status' ? (
          <div className="form-grid">
            <Field label="Name" htmlFor="loc-name">
              <input
                id="loc-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={150}
                required
              />
            </Field>
            <Select
              label="Parent"
              htmlFor="loc-parent"
              value={parentId}
              onChange={setParentId}
              hint={`Only locations above the ${levelLabel(level)} level are listed.`}
              options={[
                { value: '', label: 'None (top level)' },
                ...parents.map((n) => ({
                  value: n.id,
                  label: `${'– '.repeat(n.depth - 1)}${n.name || n.code} (${levelLabel(n.level)})`,
                })),
              ]}
            />
          </div>
        ) : (
          <p className="muted">
            {activating
              ? 'The location will return to the tree and can be used again.'
              : 'Deactivated locations keep their code and history. Assets and active sub-locations must be moved first.'}
          </p>
        )}
        <Field label="Reason (recorded in the audit log)" htmlFor="loc-reason">
          <textarea
            id="loc-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            maxLength={1000}
            rows={2}
            required
          />
        </Field>
        <ErrorNotice error={mutation.error} />
        <div className="form-actions">
          <button className={buttonClass()} type="submit" disabled={invalid || mutation.isPending}>
            {mutation.isPending ? 'Saving…' : 'Save'}
          </button>
          <button className={buttonClass('secondary')} type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Panel>
  );
}

function levelLabel(level: string): string {
  const labels: Record<string, string> = {
    SITE: 'Site',
    ZONE: 'Zone',
    BUILDING: 'Building',
    FLOOR: 'Floor',
    UNIT: 'Unit / Room',
    STORE: 'Store',
    RACK: 'Rack',
  };
  return labels[level] ?? level;
}

function money(value: number | null | undefined): string {
  if (value == null || Number.isNaN(value)) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

const inrCompact = (n: number) =>
  n >= 1e7 ? `₹${(n / 1e7).toFixed(1)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)} L` : money(n);

/**
 * Snapshot above the tree: how many places, how many assets are placed and what they are worth,
 * then where the assets sit (by site, by level and the busiest single places). Bars open that
 * location's asset list below.
 */
function LocationInsights({ nodes, team }: { nodes: LocationTreeNode[]; team: string }) {
  const { user } = useSession();
  // Count from the server summary (no register download); needs Warranty & AMC access.
  const unplaced = useCareSummary('warranty', canSeeWarranty(user));
  // Values only for people who may see costs (the server sends none to others).
  const showMoney = can(user, 'asset.view_private');
  const active = nodes.filter((n) => n.active);
  const roots = active.filter((n) => n.depth === 1);
  const placed = roots.reduce((s, n) => s + n.subtreeAssetCount, 0);
  const value = roots.reduce((s, n) => s + n.subtreePurchaseValue, 0);
  const current = roots.reduce((s, n) => s + n.subtreeCurrentValue, 0);
  const stores = active.filter((n) => n.level === 'STORE' || n.level === 'RACK').length;
  const empty = active.filter((n) => n.subtreeAssetCount === 0).length;
  const noLocation = unplaced.data?.gaps.location ?? undefined;
  const levels = new Map<string, number>();
  for (const n of active) if (n.assetCount) levels.set(n.level, (levels.get(n.level) ?? 0) + n.assetCount);
  const link = (id: string) => `/locations?locationId=${id}${team ? `&team=${team}` : ''}`;
  if (!active.length) return null;
  return (
    <div className="mb-6 flex flex-col gap-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatTile label="Locations" value={active.length.toLocaleString('en-IN')} detail={`${roots.length} sites`} />
        <StatTile
          label="Assets placed"
          value={placed.toLocaleString('en-IN')}
          detail={team ? 'This team, any status' : 'Have a location, any status'}
          to={team ? `/assets?owningTeamId=${team}` : '/assets'}
        />
        {team ? null : (
          <StatTile
            label="No location"
            value={noLocation == null ? '—' : noLocation.toLocaleString('en-IN')}
            detail="In service, need a location"
          />
        )}
        <StatTile label="Stores & racks" value={stores.toLocaleString('en-IN')} detail="Places stock is kept" />
        {showMoney ? <StatTile label="Purchase value" value={inrCompact(value)} detail={`Now ${inrCompact(current)}`} /> : null}
        <StatTile label="Empty locations" value={empty.toLocaleString('en-IN')} detail="Nothing placed yet" />
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Assets by site">
          <BarList
            valueLabel="Assets"
            empty="No assets placed yet"
            items={roots.map((n) => ({ label: n.name, value: n.subtreeAssetCount, to: link(n.id) }))}
          />
        </Card>
        <Card title="Busiest locations">
          <BarList
            valueLabel="Assets"
            empty="No assets placed yet"
            items={active
              .filter((n) => n.assetCount > 0)
              .map((n) => ({ label: n.name, value: n.assetCount, note: levelLabel(n.level), to: link(n.id) }))}
          />
        </Card>
        {showMoney ? (
          <Card title="Value by site">
            <BarList
              valueLabel="Purchase value"
              format={inrCompact}
              empty="No priced assets placed yet"
              items={roots.map((n) => ({ label: n.name, value: n.subtreePurchaseValue, to: link(n.id) }))}
            />
          </Card>
        ) : null}
      </div>
    </div>
  );
}

export function Locations() {
  const { user } = useSession();
  const canManage = can(user, 'system.admin');
  // Costs and values only for people who may see them (the server sends none to others).
  const showMoney = can(user, 'asset.view_private');
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const initialLocationId = searchParams.get('locationId');
  const [showInactive, setShowInactive] = useState(false);
  const [search, setSearch] = useState('');
  const [expandedOverride, setExpandedOverride] = useState<Record<string, boolean>>({});
  const [editor, setEditor] = useState<Editor | null>(null);
  const [notice, setNotice] = useState('');
  // Page-wide team picker ('' = every team), kept in the address (?team=) like Store's.
  const { team, setTeam } = useDashboardYear();
  const refs = useReferences();
  const teams = (refs.data?.teams ?? []).filter((t) => t.active || t.id === team);
  const tree = useQuery({
    queryKey: ['location-tree', showInactive, team],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      if (showInactive) params.set('includeInactive', 'true');
      if (team) params.set('teamId', team);
      const qs = params.toString();
      return api<{ locations: LocationTreeNode[] }>(`/locations/tree${qs ? `?${qs}` : ''}`, { signal });
    },
    placeholderData: (previous) => previous,
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [assetsPage, setAssetsPage] = useState<{
    location: LocationTreeNode;
    items: LocationAsset[];
    nextCursor: string | null;
  } | null>(null);
  const [assetSearch, setAssetSearch] = useState('');
  const [assetStatus, setAssetStatus] = useState('');
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [assetError, setAssetError] = useState<unknown>(null);

  const nodes = tree.data?.locations ?? [];
  const roots = nodes.filter((n) => n.depth === 1);
  const childMap = new Map<string, LocationTreeNode[]>();
  for (const n of nodes)
    if (n.parentId) childMap.set(n.parentId, [...(childMap.get(n.parentId) ?? []), n]);
  const childrenOf = (id: string) => childMap.get(id) ?? [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const selectedNode = nodes.find((n) => n.id === selectedId);

  useEffect(() => {
    if (initialLocationId && nodes.some((node) => node.id === initialLocationId)) {
      setSelectedId(initialLocationId);
      const ancestors: string[] = [];
      const nodeById = new Map(nodes.map((node) => [node.id, node]));
      let current = nodeById.get(initialLocationId);
      while (current?.parentId) {
        ancestors.push(current.parentId);
        current = nodeById.get(current.parentId);
      }
      if (ancestors.length)
        setExpandedOverride((old) => ({
          ...old,
          ...Object.fromEntries(ancestors.map((id) => [id, true])),
        }));
    }
  }, [initialLocationId, nodes]);

  async function fetchLocationAssets(cursor?: string) {
    if (!selectedId) return;
    setLoadingAssets(true);
    setAssetError(null);
    const params = new URLSearchParams();
    params.set('limit', '100');
    if (assetSearch) params.set('q', assetSearch);
    if (assetStatus) params.set('status', assetStatus);
    if (team) params.set('teamId', team);
    if (cursor) params.set('cursor', cursor);
    try {
      const data = await api<{
        location: LocationTreeNode;
        items: LocationAsset[];
        nextCursor: string | null;
      }>(`/locations/${encodeURIComponent(selectedId)}/assets?${params}`);
      setAssetsPage((previous) => ({
        location: data.location,
        items: cursor ? [...(previous?.items ?? []), ...data.items] : data.items,
        nextCursor: data.nextCursor,
      }));
    } catch (error) {
      setAssetError(error);
      setAssetsPage(null);
    } finally {
      setLoadingAssets(false);
    }
  }

  useEffect(() => {
    if (selectedId) void fetchLocationAssets();
  }, [selectedId, assetSearch, assetStatus, team]);

  function formatPath(node: LocationTreeNode): string {
    const path: string[] = [];
    let current: LocationTreeNode | undefined = node;
    while (current) {
      path.unshift(`${levelLabel(current.level)}: ${current.name}`);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    return path.join(' › ');
  }

  const query = search.trim().toLowerCase();
  const visible = new Set<string>();
  if (query)
    for (const n of nodes)
      if (n.name.toLowerCase().includes(query) || n.code.toLowerCase().includes(query)) {
        let cur: LocationTreeNode | undefined = n;
        while (cur && !visible.has(cur.id)) {
          visible.add(cur.id);
          cur = cur.parentId ? byId.get(cur.parentId) : undefined;
        }
      }
  const isExpanded = (n: LocationTreeNode) =>
    query !== '' || (expandedOverride[n.id] ?? n.depth < 2);

  if (tree.isPending) return <Loading label="Loading locations…" />;
  if (tree.error) return <ErrorNotice error={tree.error} />;

  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRATION / LOCATIONS"
        title="Locations"
        description="Site › Zone › Building › Floor › Unit/Room › Store › Rack. Select a node to see its assets."
        action={
          teams.length > 1 ? (
            <div className="w-56">
              <Select
                label="Team"
                htmlFor="locations-team"
                value={team}
                onChange={setTeam}
                options={[{ value: '', label: 'All teams' }, ...teams.map((t) => ({ value: t.id, label: t.name }))]}
              />
            </div>
          ) : undefined
        }
      />
      <ErrorNotice error={tree.error} />
      <LocationInsights nodes={nodes} team={team} />
      {notice ? (
        <p className={noticeClass('success')} role="status">
          {notice}
        </p>
      ) : null}
      {editor ? (
        <LocationEditor
          key={`${editor.kind}-${'node' in editor ? editor.node.id : editor.parentId}`}
          editor={editor}
          nodes={nodes}
          onClose={() => setEditor(null)}
          onSaved={(message) => {
            setEditor(null);
            setNotice(message);
            void queryClient.invalidateQueries({ queryKey: ['location-tree'] });
            void queryClient.invalidateQueries({ queryKey: ['master-data'] });
            void queryClient.invalidateQueries({ queryKey: ['references'] });
          }}
        />
      ) : null}
      <div className="flex flex-col gap-6">
        <Panel
          title="Location tree"
          action={
            canManage ? (
              <button
                className={buttonClass('primary', 'sm')}
                type="button"
                onClick={() => {
                  setNotice('');
                  setEditor({ kind: 'create', parentId: selectedId ?? '' });
                }}
              >
                Add location
              </button>
            ) : undefined
          }
        >
          <div className="location-toolbar">
            <Field label="Search locations" htmlFor="loc-tree-search">
              <input
                id="loc-tree-search"
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Name or code"
                maxLength={100}
              />
            </Field>
            <Checkbox label="Show inactive" checked={showInactive} onChange={setShowInactive} />
          </div>
          {roots.length ? (
            <div className={tableWrapClass}>
              <table className={cx(tableClass, 'location-tree-table')}>
                <thead>
                  <tr>
                    <th>Location</th>
                    <th>Level</th>
                    <th>Assets in this location and sublocations</th>
                    <th>Purchase value</th>
                    <th>Current value</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>{renderTree(roots)}</tbody>
              </table>
              {query && !visible.size ? <Empty title="No matching locations" /> : null}
            </div>
          ) : (
            <Empty title="No locations yet" />
          )}
        </Panel>
        {selectedNode && assetsPage ? (
          <Panel title={`Assets at ${selectedNode.name} · ${formatPath(selectedNode)}`}>
            <ErrorNotice error={assetError} />
            <div className={filterBarClass}>
              <Field label="Search assets" htmlFor="loc-asset-search">
                <input
                  id="loc-asset-search"
                  type="search"
                  value={assetSearch}
                  onChange={(event) => setAssetSearch(event.target.value)}
                  placeholder="Asset ID or description"
                  maxLength={100}
                />
              </Field>
              <Field label="Status" htmlFor="loc-asset-status">
                <Select
                  label=""
                  htmlFor="loc-asset-status"
                  value={assetStatus}
                  onChange={setAssetStatus}
                  options={[
                    { value: '', label: 'All statuses' },
                    { value: 'Active', label: 'Active' },
                    { value: 'In Store', label: 'In Store' },
                    { value: 'Assigned', label: 'Assigned' },
                    { value: 'In Use', label: 'In Use' },
                    { value: 'Under Repair', label: 'Under Repair' },
                    { value: 'Ready to Assign', label: 'Ready to Assign' },
                  ]}
                />
              </Field>
            </div>
            <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <StatTile
                label="Assets here and below"
                value={selectedNode.subtreeAssetCount.toLocaleString('en-IN')}
                detail={`${assetsPage.items.length}${assetsPage.nextCursor ? '+' : ''} loaded below`}
              />
              {showMoney ? (
                <>
                  <StatTile label="Purchase value" value={money(selectedNode.subtreePurchaseValue)} detail="What was paid" />
                  <StatTile label="Current value" value={money(selectedNode.subtreeCurrentValue)} detail="After depreciation" />
                </>
              ) : null}
            </div>
            {loadingAssets ? (
              <Loading label="Loading assets…" />
            ) : assetsPage.items.length ? (
              <>
                <div className={tableWrapClass}>
                  <table className={cx(tableClass, 'location-assets-table')}>
                    <thead>
                      <tr>
                        <th>Asset ID</th>
                        <th>Type</th>
                        <th>Description</th>
                        <th>Status</th>
                        <th>Custodian</th>
                        {showMoney ? <th>Purchase cost</th> : null}
                      </tr>
                    </thead>
                    <tbody>
                      {assetsPage.items.map((asset) => (
                        <tr key={asset.id}>
                          <td className="mono">
                            <div className="flex items-center gap-3">
                              <AssetPicture assetId={asset.id} size={36} />
                              <Link to={`/assets/${asset.id}`}>{asset.assetCode}</Link>
                            </div>
                          </td>
                          <td>{asset.assetType}</td>
                          <td>{asset.description}</td>
                          <td>
                            <Badge value={asset.status} />
                          </td>
                          <td>
                            {asset.custodian ? (
                              <PersonChip
                                userId={asset.custodian.userId}
                                name={asset.custodian.name}
                                hasPhoto={asset.custodian.hasPhoto}
                              />
                            ) : (
                              <span className="text-gray-500">Unassigned</span>
                            )}
                          </td>
                          {showMoney ? (
                            <td>{money(asset.purchaseCost == null ? null : Number(asset.purchaseCost))}</td>
                          ) : null}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <LoadMore
                  available={!!assetsPage.nextCursor}
                  loading={loadingAssets}
                  onClick={() => void fetchLocationAssets(assetsPage.nextCursor ?? undefined)}
                />
              </>
            ) : (
              <Empty title="No assets at this location" />
            )}
          </Panel>
        ) : selectedNode && !assetsPage && !loadingAssets ? (
          <Panel title={`Assets at ${selectedNode.name} · ${formatPath(selectedNode)}`}>
            <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => void fetchLocationAssets()}>
              Load the assets again
            </button>
          </Panel>
        ) : null}
      </div>
    </>
  );

  function renderTree(list: LocationTreeNode[]): React.ReactNode[] {
    return list.flatMap((node) => {
      if (query && !visible.has(node.id)) return [];
      const kids = childrenOf(node.id);
      const open = isExpanded(node);
      const label = node.name || node.code;
      const row = (
        <tr key={node.id} className={node.active ? '' : 'location-row-inactive'}>
          <td>
            <div
              className="location-name-cell"
              style={{ paddingLeft: `${Math.max(0, node.depth - 1) * 20}px` }}
            >
              {kids.length ? (
                <button
                  type="button"
                  className="location-toggle"
                  aria-expanded={open}
                  aria-label={`${open ? 'Collapse' : 'Expand'} ${label}`}
                  disabled={query !== ''}
                  onClick={() => setExpandedOverride((prev) => ({ ...prev, [node.id]: !open }))}
                >
                  {open ? '▾' : '▸'}
                </button>
              ) : (
                <span className="location-toggle-spacer" aria-hidden="true" />
              )}
              <button
                type="button"
                className={`location-node ${selectedId === node.id ? 'selected' : ''}`}
                onClick={() => {
                  setSelectedId(node.id);
                }}
              >
                {label}
              </button>
              <span className="location-code mono">{node.code}</span>
              {node.active ? null : <Badge value="INACTIVE" label="Inactive" />}
              {kids.length ? (
                <span className="muted small-text">
                  {' '}
                  · {kids.length} child{kids.length !== 1 ? 'ren' : ''}
                </span>
              ) : null}
            </div>
          </td>
          <td>
            <Badge value={node.level} label={levelLabel(node.level)} />
          </td>
          <td>{node.subtreeAssetCount}</td>
          <td>{money(node.subtreePurchaseValue)}</td>
          <td>{money(node.subtreeCurrentValue)}</td>
          <td>
            <div className="flex flex-wrap items-center gap-2 md:flex-nowrap">
              <button
                className={buttonClass('secondary', 'sm')}
                type="button"
                aria-label={`View assets at ${label}`}
                onClick={() => {
                  setSelectedId(node.id);
                }}
              >
                View assets
              </button>
              {canManage ? (
                <>
                  <button
                    className={buttonClass('secondary', 'sm')}
                    type="button"
                    aria-label={`Edit ${label}`}
                    onClick={() => {
                      setNotice('');
                      setEditor({ kind: 'edit', node });
                    }}
                  >
                    Edit
                  </button>
                  <button
                    className={buttonClass('secondary', 'sm')}
                    type="button"
                    aria-label={`${node.active ? 'Deactivate' : 'Reactivate'} ${label}`}
                    onClick={() => {
                      setNotice('');
                      setEditor({ kind: 'status', node });
                    }}
                  >
                    {node.active ? 'Deactivate' : 'Reactivate'}
                  </button>
                </>
              ) : null}
            </div>
          </td>
        </tr>
      );
      return open ? [row, ...renderTree(kids)] : [row];
    });
  }
}

import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { useSession } from '../session';
import { can } from '../session';
import { locationLabel, useReferences } from './References';
import { useListFilters } from './ColumnFilter';
import { BarList, Card, DonutChart, PairedColumnChart, StatTile } from './charts';
import {
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  Select,
  tableWrapClass,
  buttonClass,
  tableClass,
  cx,
  useReasonDialog,
  useConfirmDialog,
} from './ui';
import { AssetPicture } from './AssetPicture';

interface VerificationCycle {
  id: string;
  cycleId: string;
  locationName: string;
  status: string;
  startedAt: string;
  completedAt: string | null;
  auditorName: string;
  totalItems: number;
  verifiedItems: number;
  notFoundItems: number;
  wrongPlaceItems: number;
}

interface VerificationItem {
  id: string;
  assetId: string;
  assetCode: string;
  assetDescription: string;
  locationPath: string;
  status: string;
  expectedLocation: string;
  actualLocation: string;
  actualLocationId: string | null;
  verified: boolean;
  verificationStatus: 'PENDING' | 'FOUND' | 'NOT_FOUND' | 'WRONG_PLACE';
  verifiedAt: string | null;
}

/** Verification page: auditor verification cycles and item-level found / not found / wrong place. */
interface VerificationInsightsData {
  activeCycles: number;
  completedCycles: number;
  results: { found: number; notFound: number; wrongPlace: number };
  liveAssets: number;
  checkedThisYear: number;
  neverChecked: number;
  checkedLongAgo?: number;
  checkedBy?: { photo: number; stocktake: number; other: number };
  months: { month: string; found: number; problems: number }[];
  staleLocations: { locationId: string; name: string; assets: number }[];
  /** Teams to pick from (whole list, not narrowed by the pick). */
  teams?: { id: string; name: string; assets: number }[];
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Numbers and charts above the cycles: coverage, results, monthly checks, places overdue. */
function VerificationInsights() {
  const [params, setParams] = useSearchParams();
  const team = UUID.test(params.get('team') ?? '') ? params.get('team')! : '';
  const setTeam = (value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set('team', value);
        else next.delete('team');
        return next;
      },
      { replace: true },
    );
  const query = useQuery({
    queryKey: ['verification', 'insights', team],
    queryFn: ({ signal }) =>
      api<VerificationInsightsData>(`/verification/insights${team ? `?teamId=${team}` : ''}`, {
        signal,
      }),
    placeholderData: (previous) => previous,
  });
  const d = query.data;
  if (query.error) return <ErrorNotice error={query.error} retry={() => void query.refetch()} />;
  if (!d) return null;
  /** A catalog link narrowed to the chosen team. */
  const link = (path: string) => (team ? `${path}&owningTeamId=${team}` : path);
  const n = (v: number) => v.toLocaleString('en-IN');
  const coverage = d.liveAssets ? Math.round((d.checkedThisYear / d.liveAssets) * 100) : 0;
  return (
    <div className="mb-6 flex flex-col gap-6">
      {(d.teams?.length ?? 0) > 1 ? (
        <div className="flex justify-end">
          <div className="w-full sm:w-64">
            <Select
              label="Team"
              htmlFor="verification-team"
              value={team}
              onChange={setTeam}
              menuAlign="end"
              options={[
                { value: '', label: 'All teams' },
                ...(d.teams ?? []).map((t) => ({
                  value: t.id,
                  label: `${t.name} (${n(t.assets)})`,
                })),
              ]}
            />
          </div>
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {/* Same rule as the catalog's Verified column (a stocktake or a photo); each opens that list. */}
        <StatTile
          label="Checked this year"
          value={`${coverage}%`}
          detail={`${n(d.checkedThisYear)} of ${n(d.liveAssets)} assets`}
          to={link('/assets?verified=yes')}
        />
        <StatTile
          label="Never checked"
          value={n(d.neverChecked)}
          detail="No photo or stocktake yet (in service)"
          to={link('/assets?verified=no')}
        />
        <StatTile label="Open cycles" value={n(d.activeCycles)} detail="In progress" />
        <StatTile label="Cycles finished" value={n(d.completedCycles)} detail="Last 12 months" />
        <StatTile label="Not found" value={n(d.results.notFound)} detail="Last 12 months" />
        <StatTile label="Wrong place" value={n(d.results.wrongPlace)} detail="Last 12 months" />
      </div>
      <div className="grid gap-6 lg:grid-cols-2 2xl:grid-cols-4">
        <Card title="How assets were verified">
          <DonutChart
            valueLabel="Assets"
            labelHeader="Status"
            centerLabel="Assets"
            items={[
              {
                label: 'Photo, last 12 months',
                value: d.checkedBy?.photo ?? 0,
                to: link('/assets?verified=yes'),
              },
              {
                label: 'Stocktake, last 12 months',
                value: d.checkedBy?.stocktake ?? 0,
                to: link('/assets?verified=yes'),
              },
              ...(d.checkedBy?.other
                ? [
                    {
                      label: 'Other check, last 12 months',
                      value: d.checkedBy.other,
                      to: link('/assets?verified=yes'),
                    },
                  ]
                : []),
              {
                label: 'Checked over 12 months ago',
                value: d.checkedLongAgo ?? 0,
                to: link('/assets?verified=old'),
              },
              { label: 'Never checked', value: d.neverChecked, to: link('/assets?verified=no') },
            ]}
          />
        </Card>
        <Card title="Stocktake checks per month">
          <PairedColumnChart
            series={['Found', 'Not found or misplaced']}
            empty="No checks in the last 12 months"
            xLabel={(key) =>
              new Date(key).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
            }
            points={d.months.map((m) => ({
              key: m.month,
              label: new Date(m.month).toLocaleDateString('en-IN', { month: 'short' }),
              a: m.found,
              b: m.problems,
            }))}
          />
        </Card>
        <Card title="Stocktake results, last 12 months">
          <DonutChart
            valueLabel="Checks"
            labelHeader="Result"
            centerLabel="Checks"
            empty="No checks in the last 12 months"
            items={[
              { label: 'Found', value: d.results.found },
              { label: 'Not found', value: d.results.notFound },
              { label: 'Wrong place', value: d.results.wrongPlace },
            ]}
          />
        </Card>
        <Card title="Places not checked in a year">
          <BarList
            valueLabel="Assets"
            empty="Every place has been checked this year"
            items={d.staleLocations.map((l) => ({
              label: l.name,
              value: l.assets,
              to: link(`/assets?locationId=${l.locationId}&verified=old,no`),
            }))}
          />
        </Card>
      </div>
    </div>
  );
}

export function Verification() {
  const { user } = useSession();
  const allowed = can(user, 'verification.perform');
  if (!allowed)
    return (
      <Panel>
        <p role="alert">You need verification permission to view this page.</p>
      </Panel>
    );

  const cycles = useQuery({
    queryKey: ['verification-cycles'],
    queryFn: ({ signal }) =>
      api<{ items: VerificationCycle[] }>('/verification/cycles', { signal }),
  });
  const action = useAction();
  const [askReason, reasonDialog] = useReasonDialog();
  const [askConfirm, confirmDialog] = useConfirmDialog();

  const [newCycleLocationId, setNewCycleLocationId] = useState('');
  const refs = useReferences();
  const [newCycleReason, setNewCycleReason] = useState('');
  const [activeCycleId, setActiveCycleId] = useState<string | null>(null);
  const [items, setItems] = useState<VerificationItem[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [itemsError, setItemsError] = useState<unknown>(null);
  const [wrongPlaceAssetId, setWrongPlaceAssetId] = useState<string | null>(null);
  const [actualLocationId, setActualLocationId] = useState('');
  // Catalog-style column filters for both lists (prefixes keep their address keys apart).
  const cycleFilters = useListFilters(
    cycles.data?.items ?? [],
    [
      { key: 'location', title: 'Location', value: (c) => c.locationName },
      { key: 'status', title: 'Status', value: (c) => c.status },
    ],
    'cycle_',
  );
  const itemFilters = useListFilters(
    items,
    [
      { key: 'location', title: 'Expected location', value: (i) => i.expectedLocation },
      { key: 'status', title: 'Status', value: (i) => i.verificationStatus },
    ],
    'item_',
  );

  const finished = cycles.data?.items.some((c) => c.id === activeCycleId && c.status !== 'ACTIVE') ?? false;

  async function startCycle(event: FormEvent) {
    event.preventDefault();
    if (!newCycleLocationId || !newCycleReason.trim() || action.isPending) return;
    const result = await action
      .mutateAsync({
        path: '/verification/cycles',
        method: 'POST',
        body: { locationId: newCycleLocationId, reason: newCycleReason.trim() },
      })
      .catch(() => undefined);
    if (result) {
      setNewCycleLocationId('');
      setNewCycleReason('');
      void cycles.refetch();
      const cycleId = (result as { id?: string }).id;
      if (cycleId) await loadItems(cycleId);
    }
  }

  async function loadItems(cycleId: string) {
    setActiveCycleId(cycleId);
    setItemsLoading(true);
    setItemsError(null);
    try {
      const data = await api<{ items: VerificationItem[] }>(
        `/verification/cycles/${cycleId}/items`,
      );
      setItems(data.items);
    } catch (error) {
      setItems([]);
      setItemsError(error);
    } finally {
      setItemsLoading(false);
    }
  }

  async function recordItem(
    assetId: string,
    status: 'FOUND' | 'NOT_FOUND' | 'WRONG_PLACE',
    actualLocationId?: string,
  ) {
    const asset = items.find((item) => item.assetId === assetId);
    const reason = await askReason({
      title:
        status === 'FOUND'
          ? 'Mark as found'
          : status === 'NOT_FOUND'
            ? 'Mark as not found'
            : 'Mark as in the wrong place',
      message: asset
        ? `${asset.assetCode}${asset.assetDescription ? ` · ${asset.assetDescription}` : ''}`
        : undefined,
      initial: status === 'FOUND' ? 'Seen at the location during the check' : '',
      confirmLabel: 'Save',
    });
    if (!reason) return;
    const result = await action
      .mutateAsync({
        path: `/verification/cycles/${activeCycleId}/items`,
        method: 'POST',
        body: {
          assetId,
          verificationStatus: status,
          reason: reason.trim(),
          ...(actualLocationId ? { actualLocationId } : {}),
        },
      })
      .catch(() => undefined);
    if (result) {
      await loadItems(activeCycleId!);
    }
  }

  async function completeCycle(cycleId: string) {
    const sure = await askConfirm({
      title: 'Complete this verification cycle?',
      message:
        'Every asset in the cycle must have a result (found, not found or wrong place) first.',
      confirmLabel: 'Complete cycle',
    });
    if (!sure) return;
    const result = await action
      .mutateAsync({
        path: `/verification/cycles/${cycleId}/complete`,
        method: 'POST',
      })
      .catch(() => undefined);
    if (result) {
      void cycles.refetch();
      setActiveCycleId(null);
      setItems([]);
    }
  }

  return (
    <>
      {reasonDialog}
      {confirmDialog}
      <PageTitle
        eyebrow="MAINTENANCE & AUDIT"
        title="Physical asset checks"
        description="Run a stocktake for a location and its sublocations. Compare each registered asset with what is physically there, then record found, not found, or the actual location when it is misplaced."
      />
      <ErrorNotice error={action.error ?? cycles.error} />
      <VerificationInsights />

      <Panel title="Verification cycles">
        <p className="muted">
          Start a cycle for a location, then scan or select each item and mark it found, not found,
          or wrong place.
        </p>
        <div className="mb-2 flex justify-end">{cycleFilters.button}</div>
        {cycleFilters.chips}
        {cycles.isPending ? (
          <Loading />
        ) : cycleFilters.filtered.length ? (
          <div className={tableWrapClass}>
            <table className={cx(tableClass, 'category-table')}>
              <thead>
                <tr>
                  <th>Location{cycleFilters.funnel('location')}</th>
                  <th>Checked by</th>
                  <th>Status{cycleFilters.funnel('status')}</th>
                  <th>Started</th>
                  <th>Items</th>
                  <th>Verified</th>
                  <th>Not found</th>
                  <th>Wrong place</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {cycleFilters.filtered.map((c) => (
                  <tr key={c.id}>
                    <td className="font-medium text-gray-900">{c.locationName}</td>
                    <td>{c.auditorName}</td>
                    <td>
                      <Badge
                        value={
                          c.status === 'ACTIVE'
                            ? 'ACTIVE'
                            : c.status === 'COMPLETED'
                              ? 'COMPLETED'
                              : 'CANCELLED'
                        }
                      />
                    </td>
                    <td>{new Date(c.startedAt).toLocaleDateString('en-IN')}</td>
                    <td>{c.totalItems}</td>
                    <td>{c.verifiedItems}</td>
                    <td>{c.notFoundItems}</td>
                    <td>{c.wrongPlaceItems}</td>
                    <td>
                      <div className="form-actions">
                          <button
                            className={buttonClass('secondary', 'sm')}
                            type="button"
                            onClick={() => loadItems(c.id)}
                            disabled={itemsLoading}
                          >
                            {c.status === 'ACTIVE' ? 'View items' : 'View results'}
                          </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            title={
              cycleFilters.active ? 'Nothing matches these filters' : 'No verification cycles yet'
            }
          />
        )}
        {/* Location, Reason and Start cycle on one line (bottom-aligned, same height); stacked on phones. */}
        <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
          <Select
            label="Location"
            htmlFor="cycle-location"
            value={newCycleLocationId}
            onChange={setNewCycleLocationId}
            className="!h-10"
            required
            options={[
              { value: '', label: 'Choose a location' },
              ...(refs.data?.locations ?? [])
                .filter((item) => item.active)
                .map((item) => ({ value: item.id, label: locationLabel(item) })),
            ]}
          />
          <Field label="Reason" htmlFor="cycle-reason">
            <input
              id="cycle-reason"
              value={newCycleReason}
              onChange={(e) => setNewCycleReason(e.target.value)}
              maxLength={1000}
              className="!h-10 !min-h-0"
              placeholder="For example: quarterly check"
              required
            />
          </Field>
          <div>
            <button
              className={cx(buttonClass(), 'w-full md:w-auto')}
              type="button"
              disabled={!newCycleLocationId || !newCycleReason.trim() || action.isPending}
              onClick={startCycle}
            >
              {action.isPending ? 'Starting…' : 'Start cycle'}
            </button>
          </div>
        </div>
      </Panel>

      {activeCycleId && (
        <Panel title={`Items to check · ${cycles.data?.items.find((c) => c.id === activeCycleId)?.locationName ?? 'this location'}`}>
          <p className="muted">
            {finished
              ? 'This check is finished. These are its results.'
              : 'Mark each item as found, not found, or wrong place. Items already verified are shown below.'}
          </p>
          <div className="mb-2 flex justify-end">{itemFilters.button}</div>
          {itemFilters.chips}
          <ErrorNotice error={itemsError} retry={() => void loadItems(activeCycleId)} />
          {itemsLoading ? (
            <Loading />
          ) : itemFilters.filtered.length ? (
            <div className={tableWrapClass}>
              <table className={cx(tableClass, 'category-table')}>
                <thead>
                  <tr>
                    <th>Asset</th>
                    <th>Description</th>
                    <th>Expected location{itemFilters.funnel('location')}</th>
                    <th>Status{itemFilters.funnel('status')}</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {itemFilters.filtered.map((item) => (
                    <tr key={item.id}>
                      <td className="mono">
                        <div className="flex items-center gap-3">
                          <AssetPicture assetId={item.assetId} size={36} />
                          {item.assetCode}
                        </div>
                      </td>
                      <td>{item.assetDescription}</td>
                      <td>{item.expectedLocation}</td>
                      <td>
                        <Badge value={item.verificationStatus} />
                      </td>
                      <td>
                        <div className="form-actions">
                          {item.verificationStatus === 'PENDING' && !finished ? (
                            <>
                              <button
                                className={buttonClass('secondary', 'sm')}
                                type="button"
                                onClick={() => recordItem(item.assetId, 'FOUND')}
                                disabled={action.isPending}
                              >
                                Found
                              </button>
                              <button
                                className={buttonClass('secondary', 'sm')}
                                type="button"
                                onClick={() => recordItem(item.assetId, 'NOT_FOUND')}
                                disabled={action.isPending}
                              >
                                Not found
                              </button>
                              <button
                                className={buttonClass('secondary', 'sm')}
                                type="button"
                                onClick={() => {
                                  setWrongPlaceAssetId(item.assetId);
                                  setActualLocationId('');
                                }}
                                disabled={action.isPending}
                              >
                                Wrong place
                              </button>
                            </>
                          ) : (
                            <span className="muted">{item.verificationStatus === 'PENDING' ? 'Not checked' : 'Checked'}</span>
                          )}
                          {wrongPlaceAssetId === item.assetId &&
                          item.verificationStatus === 'PENDING' ? (
                            <div className="form-actions">
                              <Select
                                label="Where was it found?"
                                htmlFor={`actual-location-${item.assetId}`}
                                value={actualLocationId}
                                onChange={setActualLocationId}
                                required
                                options={[
                                  { value: '', label: 'Choose actual location' },
                                  ...(refs.data?.locations ?? [])
                                    .filter((location) => location.active)
                                    .map((location) => ({
                                      value: location.id,
                                      label: locationLabel(location),
                                    })),
                                ]}
                              />
                              <button
                                type="button"
                                className={buttonClass()}
                                disabled={action.isPending || !actualLocationId}
                                onClick={async () => {
                                  await recordItem(item.assetId, 'WRONG_PLACE', actualLocationId);
                                  setWrongPlaceAssetId(null);
                                  setActualLocationId('');
                                }}
                              >
                                Save result
                              </button>
                              <button
                                type="button"
                                className={buttonClass('secondary')}
                                onClick={() => setWrongPlaceAssetId(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : itemsError ? null : (
            <Empty
              title={
                itemFilters.active ? 'Nothing matches these filters' : 'No items in this cycle'
              }
            />
          )}
          <div className="form-actions" style={{ marginTop: 12 }}>
            <button
              className={buttonClass('secondary')}
              type="button"
              onClick={() => completeCycle(activeCycleId!)}
              disabled={action.isPending || finished}
            >
              Complete cycle
            </button>
          </div>
        </Panel>
      )}
    </>
  );
}

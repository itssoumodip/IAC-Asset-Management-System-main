import { SupplierLink } from './Vendors';
import { Fragment, useState } from 'react';

/** Statuses where the asset has left the active stock (disposal record applies). */
const GONE_STATUSES = ['Retired', 'Disposed', 'Sold', 'Scrapped', 'Lost', 'Stolen'];
import type { FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { catalogHref } from '../catalog-return';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../api';
import { useAction } from '../hooks';
import { can, insurerOnly, useSession } from '../session';
import type { Asset } from '../types';
import { formatInr } from '../admin-insights';
import {
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  Panel,
  Select,
  Timeline,
  displayDate,
  backLinkClass,
  buttonClass,
  noticeClass,
  actionsClass,
  PersonChip,
  cx,
  useReasonDialog,
} from './ui';
import {
  useReferences,
  ReferenceBadge,
  referenceLabel,
  locationLabel,
  referenceOptions,
} from './References';
import { FormTransfer } from './DataTransfer';
import { FinanceStatusPanel } from './FinanceReview';
import { AssetPhoto } from './AssetPhoto';
import { noValue } from './AssetPicture';
import { SplitPanel } from './SplitItems';
import { canSplit } from '../split-items';

/** Label and value side by side, one fact per line. */
const factsClass =
  'm-0 grid grid-cols-[minmax(6.5rem,11rem)_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm [&_dd]:m-0 [&_dd]:wrap-anywhere [&_dd]:text-gray-800 [&_dt]:text-gray-500';

/** A kit link leads from one asset to another: start clean, so no open form acts on the asset before it. */
export function AssetDetailZoho() {
  const { id } = useParams();
  return <AssetDetailPage key={id} />;
}

function AssetDetailPage() {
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
  const [askReason, reasonDialog] = useReasonDialog();
  const [custodySnapshot, setCustodySnapshot] = useState<{ id: string; version: number }>();
  const [decision, setDecision] = useState('');
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [removeBlocked, setRemoveBlocked] = useState(false);
  const [params, setParams] = useSearchParams();
  const splitting = params.get('split') === '1';
  const setSplitting = (open: boolean) => setParams(open ? { split: '1' } : {}, { replace: true });
  const [condition, setCondition] = useState('');
  const [location, setLocation] = useState('');
  const [activeTab, setActiveTab] = useState('summary');

  const tabs: Array<{ key: string; label: string }> = [
    { key: 'summary', label: 'Summary' },
    { key: 'product', label: 'Product details' },
    { key: 'users', label: 'Asset users' },
    { key: 'history', label: 'History' },
  ];

  if (query.isPending) return <Loading label="Loading asset details…" />;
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
  const terminalAssetStatuses = new Set(['Retired', 'Disposed', 'Sold', 'Scrapped']);
  const maySplit =
    can(user, 'asset.edit', assetTeam) &&
    can(user, 'asset.create', assetTeam) &&
    !asset.removedAt &&
    !terminalAssetStatuses.has(asset.status) &&
    canSplit(asset.quantity, asset.quantityUnit);
  const canAssign = (a: Asset) => ['In Store', 'Ready to Assign'].includes(a.status) && !a.currentAssignment;
  const canTransfer = (a: Asset) => !!a.currentAssignment && !terminalAssetStatuses.has(a.status);
  const mayCustody =
    can(user, 'asset.custody', assetTeam) &&
    !asset.kitParent &&
    (canTransfer(asset) || canAssign(asset));
  const assignment = asset.currentAssignment;
  // The server sends an insurer "no holder" for held assets too, so never claim that nobody holds it.
  const holderHidden = insurerOnly(user) && !assignment;
  // The admin asset timeline includes closed assignments and register notes, including
  // names that could not be linked to a portal user during import.
  const previousHolderHistory = (asset.timeline ?? []).filter((item) =>
    /previous holder|held by |handed on by /i.test(item.body ?? ''),
  );
  const own = assignment?.userId === user?.id;
  const department = refs.data?.departments.find((value) => value.id === asset.departmentId)?.name;
  const loc = refs.data?.locations.find((value) => value.id === asset.locationId);
  const locationPath = loc ? locationLabel(loc) : null;
  const known = (kind: string, code: string | null | undefined) =>
    code ? referenceLabel(refs.data, kind, code) : noValue;
  const dated = (value: string | null | undefined) => (value ? displayDate(value) : noValue);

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
  const superAdmin = user?.roles.includes('SUPER_ADMIN') ?? false;
  const removedAt = asset.removedAt as string | null | undefined;
  /** Remove from / restore to the register (Super Admin). History is kept either way. */
  async function changeRegister(kind: 'remove' | 'restore') {
    const why = await askReason(
      kind === 'remove'
        ? {
            title: `Remove ${asset!.assetCode} from the register?`,
            message: 'It is hidden from lists, dashboards and exports; its record and history stay and it can be restored.',
            confirmLabel: 'Remove',
            danger: true,
          }
        : { title: `Restore ${asset!.assetCode} to the register?`, confirmLabel: 'Restore' },
    );
    if (!why) return;
    await action
      .mutateAsync({ path: `/assets/${asset!.id}/${kind}`, body: { reason: why.trim() }, version: asset!.version, idempotent: true })
      .then(() => query.refetch())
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
      {reasonDialog}
      <Link to={catalogHref()} className={backLinkClass}>
        ← Asset catalog
      </Link>
      <header className="zoho-header max-[650px]:p-4">
        <div className="zoho-header-main">
          <div className="zoho-header-id">{asset.assetCode}</div>
          {/* Same look as PageTitle. */}
          <h1 className="m-0 text-2xl font-semibold tracking-tight wrap-anywhere text-navy-900 max-[650px]:text-xl">{asset.description}</h1>
          <p className="zoho-header-sub">
            {referenceLabel(refs.data, 'CATEGORY', asset.category)} ·{' '}
            {referenceLabel(refs.data, 'ASSET_TYPE', asset.assetType)}
          </p>
          <div className="zoho-header-badges">
            <ReferenceBadge refs={refs.data} kind="STATUS" value={asset.status} />
            {asset.condition ? (
              <Badge
                value={asset.condition}
                label={referenceLabel(refs.data, 'CONDITION', asset.condition)}
              />
            ) : null}
          </div>
        </div>
        <div className="zoho-header-actions empty:hidden max-[900px]:flex-row max-[900px]:[&>*]:w-auto max-[650px]:grid max-[650px]:grid-cols-2 max-[650px]:gap-2 max-[650px]:[&>*]:h-11">
          {manage && mayEdit ? (
            <Link className={buttonClass('secondary')} to={`/assets/${id}/edit`} state={{ from: `/assets/${id}` }}>
              Edit
            </Link>
          ) : null}
          {maySplit && !splitting ? (
            <button type="button" className={buttonClass('secondary')} onClick={() => setSplitting(true)}>
              Split into {asset.quantity} items
            </button>
          ) : null}
          {manage && mayLabel ? (
            <Link className={buttonClass('secondary')} to={`/assets/labels?ids=${asset.id}`}>
              Print label
            </Link>
          ) : null}
          {!mayCustody ? null : canTransfer(asset) ? (
            <>
              <Link className={buttonClass()} to={`/assets/${id}/assign?transfer=1`} state={{ from: `/assets/${id}` }}>
                Transfer custody
              </Link>
              {/* Ends the current custody and puts the asset back in store (status In Store). */}
              <button
                type="button"
                className={buttonClass('secondary')}
                aria-expanded={returning}
                onClick={() => {
                  setReturning(!returning);
                  setCustodySnapshot(assignment ? { id: assignment.id, version: assignment.version } : undefined);
                }}
              >
                Return to store
              </button>
            </>
          ) : canAssign(asset) ? (
            <Link className={buttonClass()} to={`/assets/${id}/assign`} state={{ from: `/assets/${id}` }}>
              Assign asset
            </Link>
          ) : null}
          {own ? (
            <Link className={buttonClass('secondary')} to={`/tickets/new?assetId=${asset.id}`}>
              Raise a ticket
            </Link>
          ) : null}
          {superAdmin && !removedAt ? (
            <button
              type="button"
              className={cx(buttonClass('ghost'), 'min-[651px]:ml-auto max-[650px]:col-span-2 hover:bg-red-50 hover:text-red-700')}
              disabled={action.isPending}
              title={assignment ? 'Return it to store first' : 'Hide this asset; history is kept'}
              onClick={() => (assignment ? setRemoveBlocked(true) : void changeRegister('remove'))}
            >
              Remove from register
            </button>
          ) : null}
        </div>
      </header>
      {removeBlocked && assignment ? (
        <div className={noticeClass('warning')} role="status">
          {!canTransfer(asset)
            ? `This asset is marked ${asset.status} but still has a holder on record, so it cannot be removed here.`
            : asset.kitParent
            ? 'Someone holds this asset as part of a kit. Return the kit to store first, then remove this asset from the register.'
            : 'Someone holds this asset. Use “Return to store” first, then remove it from the register.'}
        </div>
      ) : null}
      {removedAt ? (
        <div className={cx(noticeClass('warning'), 'flex flex-wrap items-center gap-3')} role="status">
          <span className="min-w-0 flex-1">
            <strong>Removed from the register</strong> on {displayDate(removedAt)}
            {asset.removedReason ? ` — ${String(asset.removedReason)}` : ''}. It is hidden from lists,
            dashboards and exports; its record and history are kept.
          </span>
          {superAdmin ? (
            <button
              type="button"
              className={buttonClass('secondary', 'sm')}
              disabled={action.isPending}
              onClick={() => void changeRegister('restore')}
            >
              Restore
            </button>
          ) : null}
        </div>
      ) : null}
      <ErrorNotice
        error={action.error}
        retry={() => {
          void query.refetch();
        }}
      />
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
            Check the serial number, description and condition against the item you received. If
            something is wrong, tell us here. The asset stays in your name until the team follows up.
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
              Something’s wrong
            </button>
          </div>
          {decision ? (
            <form className="inline-form" onSubmit={acknowledge}>
              {decision === 'DISPUTED' ? (
                <div className="mb-4 empty:hidden">
                <FormTransfer
                  formId="asset-discrepancy"
                  fields={[{ key: 'reason', label: 'What is wrong', required: true }]}
                  values={{ reason }}
                  disabled={action.isPending}
                  onImport={(data) => {
                    if (typeof data.reason === 'string') setReason(data.reason);
                  }}
                  description="Load your description from a file. It is not sent until you press Send report."
                />
                </div>
              ) : null}
              {decision === 'DISPUTED' ? (
                <Field label="What is wrong?" htmlFor="dispute-reason">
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
                    ? 'Send report'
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
      {returning && assignment ? (
        <Panel title="Return to store">
        <form className="form-stack" onSubmit={returnAsset}>
          <FormTransfer
            formId="asset-return"
            fields={[
              {
                key: 'condition',
                required: true,
                options: referenceOptions(refs.data, 'CONDITION').map(
                  (item: { code: string }) => item.code,
                ),
              },
              {
                key: 'locationId',
                required: true,
                options:
                  refs.data?.locations.filter((item) => item.active).map((item) => item.id) ?? [],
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
            <Select
              label=""
              htmlFor="return-condition"
              value={condition}
              onChange={setCondition}
              options={referenceOptions(refs.data, 'CONDITION').map((item: { code: string }) => ({
                value: item.code,
                label: referenceLabel(refs.data, 'CONDITION', item.code),
              }))}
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
              required
              maxLength={5000}
            />
          </Field>
          <div className={cx(actionsClass, 'max-[650px]:[&>*]:h-11 max-[650px]:[&>*]:flex-1')}>
            <button type="button" className={buttonClass('secondary')} onClick={() => setReturning(false)}>
              Cancel
            </button>
            <button className={buttonClass()} disabled={action.isPending || !condition || !reason.trim()}>
              Confirm return
            </button>
          </div>
        </form>
        </Panel>
      ) : null}
      {/* Stays open after the split to list the new Asset IDs (the quantity is 1 by then). */}
      {splitting ? <SplitGate asset={asset} may={maySplit} onClose={() => setSplitting(false)} /> : null}
      <nav className="zoho-tabs">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            aria-current={activeTab === tab.key ? 'page' : undefined}
            className={cx('zoho-tab max-[650px]:grow max-[650px]:px-1.5', activeTab === tab.key && 'active')}
            onClick={() => setActiveTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </nav>
      <div className="zoho-content">
        <div className="zoho-main">
          {activeTab === 'summary' && (
            <>
              <AssetPhoto asset={asset} manage={manage} />
              <Panel title="Work orders">
                {false ? null : (
                  <p className="text-sm text-gray-500">
                    Repairs and service requests for this asset are tracked in{' '}
                    <Link
                      to="/tickets"
                      className="font-medium text-navy-700 no-underline hover:text-navy-500"
                    >
                      Support
                    </Link>
                    .
                  </p>
                )}
              </Panel>
              <Panel title="Depreciation">
                <dl className={factsClass}>
                  <dt>Purchase cost</dt>
                  <dd>
                    {asset.purchaseCost == null ? 'Pending' : formatInr(Number(asset.purchaseCost))}
                    {asset.purchaseCost != null && (asset.quantity ?? 1) > 1 ? (
                      <span className="block text-xs text-gray-500">
                        {formatInr(Number(asset.purchaseCost) / asset.quantity!)} each × {asset.quantity!.toLocaleString('en-IN')}
                      </span>
                    ) : null}
                  </dd>
                  <dt>Current value</dt>
                  <dd>
                    {asset.residualValue == null
                      ? 'Waiting for Finance'
                      : formatInr(Number(asset.residualValue))}
                  </dd>
                </dl>
              </Panel>
              <FinanceStatusPanel asset={asset} />
              {/* Disposed, sold, lost…: what happened and the evidence, right on the summary. */}
              {GONE_STATUSES.includes(asset.status) || asset.disposalDate || asset.disposalMethod || asset.disposalReference ? (
                <Panel title={GONE_STATUSES.includes(asset.status) ? `${asset.status} · disposal record` : 'Disposal record'}>
                  <dl className={factsClass}>
                    <dt>Status</dt>
                    <dd>
                      <ReferenceBadge refs={refs.data} kind="STATUS" value={asset.status} />
                    </dd>
                    <dt>Disposal date</dt>
                    <dd>{dated(asset.disposalDate)}</dd>
                    <dt>Disposal method</dt>
                    <dd>{known('DISPOSAL_METHOD', asset.disposalMethod)}</dd>
                    {asset.disposalReference !== undefined ? (
                      <>
                        <dt>Evidence / reference</dt>
                        <dd className="preserve">{asset.disposalReference || noValue}</dd>
                      </>
                    ) : null}
                    {asset.disposalProceeds !== undefined ? (
                      <>
                        <dt>Sale price</dt>
                        <dd>{asset.disposalProceeds == null ? noValue : formatInr(Number(asset.disposalProceeds))}</dd>
                      </>
                    ) : null}
                    <dt>Data wipe</dt>
                    <dd>{known('DATA_WIPE', asset.dataWipeRequired)}</dd>
                  </dl>
                </Panel>
              ) : null}
            </>
          )}
          {activeTab === 'product' && (
            <Panel title="Product details">
              <dl className={factsClass}>
                <dt>Asset ID</dt>
                <dd className="mono">{asset.assetCode}</dd>
                <dt>Category</dt>
                <dd>{referenceLabel(refs.data, 'CATEGORY', asset.category)}</dd>
                <dt>Asset type</dt>
                <dd>{referenceLabel(refs.data, 'ASSET_TYPE', asset.assetType)}</dd>
                <dt>Quantity</dt>
                <dd>
                  {(asset.quantity ?? 1).toLocaleString('en-IN')} {asset.quantityUnit || ((asset.quantity ?? 1) > 1 ? 'pcs' : 'item')}
                </dd>
                <dt>Brand</dt>
                <dd>{asset.manufacturer || noValue}</dd>
                <dt>Model</dt>
                <dd>{asset.model || noValue}</dd>
                <dt>Serial number</dt>
                <dd>{asset.serialNumber || noValue}</dd>
                <dt>Supplier</dt>
                <dd>
                  <SupplierLink supplier={asset.supplier} />
                </dd>
                <dt>Barcode / QR</dt>
                <dd>{asset.barcode || noValue}</dd>
                <dt>Ownership</dt>
                <dd>{known('OWNERSHIP', asset.ownershipType)}</dd>
                <dt>Department</dt>
                <dd>{department || noValue}</dd>
                <dt>Location</dt>
                <dd>{locationPath || noValue}</dd>
                <dt>Status</dt>
                <dd>
                  <ReferenceBadge refs={refs.data} kind="STATUS" value={asset.status} />
                </dd>
                <dt>Condition</dt>
                <dd>{known('CONDITION', asset.condition)}</dd>
                <dt>Risk level</dt>
                <dd>{known('RISK', asset.riskLevel)}</dd>
                <dt>Warranty expiry</dt>
                <dd>{dated(asset.warrantyExpiry)}</dd>
                <dt>AMC expiry</dt>
                <dd>
                  {asset.amcApplies
                    ? dated(asset.amcExpiry)
                    : asset.amcApplies === false
                      ? 'Not applicable'
                      : noValue}
                </dd>
                {asset.configuration ? (
                  <>
                    <dt>Configuration</dt>
                    <dd className="preserve">{asset.configuration}</dd>
                  </>
                ) : null}
                {/* Dates and references. A field missing from the record (hidden for this role) is left out. */}
                {(
                  [
                    ['Purchase date', 'purchaseDate', 'date'],
                    ['Capitalisation date', 'capitalisationDate', 'date'],
                    ['Invoice number', 'invoiceNumber', 'text'],
                    ['Insurance policy', 'insurancePolicyNumber', 'text'],
                    ['Insurance expiry', 'insuranceExpiry', 'date'],
                    ['Last checked (photo or stocktake)', 'lastVerifiedAt', 'date'],
                    ['Last audit', 'lastAuditDate', 'date'],
                    ['Next audit', 'nextAuditDate', 'date'],
                    ['Useful life', 'usefulLifeYears', 'years'],
                  ] as const
                ).map(([label, key, kind]) =>
                  key in asset ? (
                    <Fragment key={key}>
                      <dt>{label}</dt>
                      <dd>
                        {asset[key] == null || asset[key] === ''
                          ? noValue
                          : kind === 'date'
                            ? displayDate(String(asset[key]))
                            : kind === 'years'
                              ? `${asset[key]} years`
                              : String(asset[key])}
                      </dd>
                    </Fragment>
                  ) : null,
                )}
                {asset.depreciationMethod !== undefined ? (
                  <>
                    <dt>Depreciation method</dt>
                    <dd>{known('DEPRECIATION_METHOD', asset.depreciationMethod)}</dd>
                  </>
                ) : null}
                {asset.disposalDate || asset.disposalMethod || asset.disposalReference ? (
                  <>
                    <dt>Disposal</dt>
                    <dd className="preserve">
                      {[
                        asset.disposalDate ? displayDate(asset.disposalDate) : null,
                        asset.disposalMethod ? referenceLabel(refs.data, 'DISPOSAL_METHOD', asset.disposalMethod) : null,
                        asset.disposalReference || null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </dd>
                  </>
                ) : null}
                {asset.remarks ? (
                  <>
                    <dt>Remarks</dt>
                    <dd className="preserve">{asset.remarks}</dd>
                  </>
                ) : null}
              </dl>
            </Panel>
          )}
          {activeTab === 'users' && (
            <Panel title="Asset users">
              <div className="space-y-6">
                <div>
                  <h3 className="mb-3 text-sm font-medium text-gray-700">Current user</h3>
                  {assignment && asset.currentAssignment ? (
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <PersonChip
                        userId={asset.currentAssignment.userId ?? ''}
                        name={asset.currentAssignment.employeeName || 'Employee'}
                        hasPhoto={asset.currentAssignment.employeeHasPhoto}
                        detail={asset.currentAssignment.employeeDesignation}
                        designation={asset.currentAssignment.employeeDesignation}
                        department={asset.currentAssignment.employeeDepartment}
                        email={asset.currentAssignment.employeeEmail}
                        holdingsHref={asset.currentAssignment.userId ? `/assets?holderId=${asset.currentAssignment.userId}` : undefined}
                        size={36}
                      />
                      <span className="text-sm text-gray-500">
                        Since {displayDate(asset.currentAssignment.assignedAt)}
                      </span>
                    </div>
                  ) : (
                    <p className="muted">{holderHidden ? 'Not shown for your role.' : 'No current user.'}</p>
                  )}
                </div>
                {manage && !holderHidden && (
                  <div>
                    <h3 className="mb-3 text-sm font-medium text-gray-700">Previous holders</h3>
                    <Timeline items={previousHolderHistory} />
                    <p className="mt-3 text-xs text-gray-500">
                      Some names may come from register notes and may not be linked to a portal account.
                    </p>
                  </div>
                )}
              </div>
            </Panel>
          )}
          {activeTab === 'history' && (
            <Panel title="History">
              <Timeline items={asset.timeline ?? []} />
            </Panel>
          )}
        </div>
        {/* Phones: key facts come first on Summary and after the content on the other tabs; the kit is always last. */}
        <aside className="zoho-sidebar max-[900px]:contents [&>.panel]:mb-0">
          <Panel title="Key facts" className={activeTab === 'summary' ? 'max-[900px]:order-first' : undefined}>
            <div className="mb-4 border-b border-gray-100 pb-4">
              {assignment ? (
                <>
                  <PersonChip
                    userId={asset.currentAssignment?.userId ?? ''}
                    name={asset.currentAssignment?.employeeName || 'Employee'}
                    hasPhoto={asset.currentAssignment?.employeeHasPhoto}
                    detail={asset.currentAssignment?.employeeDesignation || 'Current user'}
                    designation={asset.currentAssignment?.employeeDesignation}
                    department={asset.currentAssignment?.employeeDepartment}
                    email={asset.currentAssignment?.employeeEmail}
                    size={36}
                  />
                  <p className="muted small-text">
                    {asset.currentAssignment?.acknowledgement === 'ACCEPTED'
                      ? 'Assignment confirmed'
                      : asset.currentAssignment?.acknowledgement === 'DISPUTED'
                        ? 'Assignment needs review'
                        : 'Assignment awaiting confirmation'}
                  </p>
                </>
              ) : (
                // Nobody holds it: say what is really going on, from the status.
                (() => {
                  const gone = GONE_STATUSES.includes(asset.status);
                  const repair = asset.status === 'Under Repair' || asset.status === 'Broken';
                  const store = asset.status === 'In Store' || asset.status === 'Ready to Assign';
                  const title = gone ? asset.status : repair ? asset.status : store ? 'In store' : asset.status === 'In Use' ? 'In use' : asset.status;
                  const detail = gone
                    ? [asset.disposalDate ? `On ${displayDate(asset.disposalDate)}` : null, asset.disposalReference || null]
                        .filter(Boolean)
                        .join(' · ') || 'Off the active stock'
                    : repair
                      ? 'Not available until it is fixed'
                      : store
                        ? 'Available for assignment'
                        : asset.status === 'In Use'
                          ? `In use with no named holder${locationPath ? ` · ${locationPath}` : ''}`
                          : 'No current user';
                  const claimsNobody = !gone && !repair && !store;
                  return (
                    <>
                      <div className={cx('sidebar-user-name', gone && 'text-red-700')}>{title}</div>
                      {holderHidden ? null : <div className="sidebar-user-role">No current user</div>}
                      {holderHidden && claimsNobody ? null : <p className="muted small-text">{detail}</p>}
                    </>
                  );
                })()
              )}
            </div>
            <dl className={cx(factsClass, '!grid-cols-[6.5rem_minmax(0,1fr)] !gap-y-2.5')}>
              <dt>Location</dt>
              <dd>{locationPath || noValue}</dd>
              <dt>Serial number</dt>
              <dd>{asset.serialNumber || noValue}</dd>
              <dt>Brand</dt>
              <dd>{asset.manufacturer || noValue}</dd>
              <dt>Model</dt>
              <dd>{asset.model || noValue}</dd>
              <dt>Category</dt>
              <dd>{known('CATEGORY', asset.category)}</dd>
              <dt>Subcategory</dt>
              <dd>{known('ASSET_TYPE', asset.assetType)}</dd>
              <dt>Tags</dt>
              <dd>QR code</dd>
            </dl>
          </Panel>
          {asset.kitParent ? (
            <Panel title="Kit" className="max-[900px]:order-1">
              <p>
                Part of kit{' '}
                <Link to={`/assets/${asset.kitParent.id}`}>{asset.kitParent.assetCode}</Link>.
                Custody changes are made on the kit; detach this item first to move it on its own.
              </p>
            </Panel>
          ) : null}
          {can(user, 'asset.custody', assetTeam) && !asset.kitParent ? (
            <KitPanelZoho asset={asset} />
          ) : null}
        </aside>
      </div>
    </>
  );
}

function KitPanelZoho({ asset }: { asset: Asset }) {
  const [code, setCode] = useState('');
  const [reason, setReason] = useState('');
  const [lookupError, setLookupError] = useState('');
  const [detachReason, setDetachReason] = useState('');
  const [adding, setAdding] = useState(false);
  const parts = asset.kitParts ?? [];
  const action = useAction();
  async function attach(event: React.FormEvent) {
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
        setAdding(false);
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
    <Panel
      title="Kit"
      className="max-[900px]:order-1"
      action={
        adding ? null : (
          <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setAdding(true)}>
            Add a part
          </button>
        )
      }
    >
      <p className="mb-3 text-sm text-gray-500">
        {parts.length ? '' : 'No parts attached. '}Parts are assigned, transferred and returned together
        with this asset.
      </p>
      <ErrorNotice error={action.error} />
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
        <ul className="mt-3 mb-0 list-none divide-y divide-gray-100 p-0">
          {parts.map((part) => (
            <li key={part.id} className="flex items-center gap-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1 text-gray-600">
                <Link className="block font-medium text-navy-700 no-underline hover:text-navy-500" to={`/assets/${part.id}`}>
                  {part.assetCode}
                </Link>
                {part.description}
              </span>
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                disabled={action.isPending || !detachReason.trim()}
                onClick={() => void detach(part)}
              >
                Detach
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {adding ? (
      <form className="form-stack subsection" onSubmit={attach}>
        <Field label="Part asset code" htmlFor="kit-part-code">
          <input
            id="kit-part-code"
            autoFocus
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
        {lookupError ? <p className="text-sm text-red-700" role="alert">{lookupError}</p> : null}
        <div className={actionsClass}>
          <button
            type="button"
            className={buttonClass('secondary')}
            onClick={() => {
              setAdding(false);
              setLookupError('');
              action.reset();
            }}
          >
            Cancel
          </button>
          <button
            className={buttonClass()}
            disabled={action.isPending || !code.trim() || !reason.trim()}
          >
            Attach part
          </button>
        </div>
      </form>
      ) : null}
    </Panel>
  );
}

/** Shows the split panel only for a record that could be split when it was opened. */
function SplitGate({ asset, may, onClose }: { asset: Asset; may: boolean; onClose: () => void }) {
  const [allowed] = useState(may);
  const [before] = useState(asset);
  // Keep the item count as it was: the refreshed asset has quantity 1 once the split is saved.
  return allowed ? <SplitPanel asset={{ ...asset, quantity: before.quantity }} onClose={onClose} /> : null;
}

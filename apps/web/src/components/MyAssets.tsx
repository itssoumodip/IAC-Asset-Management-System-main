import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import type { Asset } from '../types';
import { useSession } from '../session';
import { MySubscriptions } from './Subscriptions';
import {
  Badge,
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  buttonClass,
  cx,
  displayDate,
  inputClass,
} from './ui';
import { AssetPicture, noValue } from './AssetPicture';

/** The signed-in person's equipment: confirm receipt, report a discrepancy, or raise a problem. */
export function MyAssets() {
  const { user } = useSession();
  // Ask the server for exactly what this person holds. (Filtering the first page of the whole
  // catalog missed items for people who can see many assets, such as admins.)
  const query = useQuery<{ items: Asset[] }>({
    queryKey: ['my-assets', user?.id],
    queryFn: ({ signal }) =>
      api<{ items: Asset[] }>(`/assets?holderId=${encodeURIComponent(user?.id ?? '')}&limit=100`, { signal }),
    enabled: !!user?.id,
  });
  const action = useAction();
  const items = (query.data?.items ?? []).filter((a) => a.currentAssignment?.userId === user?.id);

  async function acknowledge(asset: Asset, decision: 'ACCEPTED' | 'DISPUTED', reason?: string) {
    const assignment = asset.currentAssignment;
    if (!assignment) return;
    await action
      .mutateAsync({
        path: `/assignments/${assignment.id}/acknowledgement`,
        body: { decision, ...(decision === 'DISPUTED' ? { reason } : {}) },
        version: assignment.version,
        idempotent: true,
      })
      .then(
        () => query.refetch(),
        () => undefined,
      );
  }

  return (
    <>
      <PageTitle
        eyebrow="My workspace"
        title="My assets"
        description="Equipment and subscriptions assigned to you. Confirm what you received, and report problems here."
      />
      <ErrorNotice error={query.error ?? action.error} retry={() => void query.refetch()} />
      {query.isPending ? (
        <Loading label="Loading your assets…" />
      ) : items.length ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {items.map((asset) => (
            <AssetCard
              key={asset.id}
              asset={asset}
              busy={action.isPending}
              onAccept={() => void acknowledge(asset, 'ACCEPTED')}
              onDispute={(reason) => void acknowledge(asset, 'DISPUTED', reason)}
            />
          ))}
        </div>
      ) : (
        <Empty title="No assets assigned to you">
          When equipment is handed to you, it appears here for you to confirm.
        </Empty>
      )}
      {/* Software and AI tools given to this person (hidden when there are none). */}
      <MySubscriptions />
    </>
  );
}

function AssetCard({
  asset,
  busy,
  onAccept,
  onDispute,
}: {
  asset: Asset;
  busy: boolean;
  onAccept: () => void;
  onDispute: (reason: string) => void;
}) {
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState('');
  const assignment = asset.currentAssignment;
  const pending = assignment?.acknowledgement === 'PENDING';
  return (
    <article
      className={cx(
        'flex flex-col rounded-xl border bg-white p-5',
        pending ? 'border-yellow-200' : 'border-gray-200',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <AssetPicture assetId={asset.id} hasPhoto={asset.hasPhoto} size={56} />
        <div className="min-w-0 flex-1">
          <Link
            to={`/assets/${asset.id}`}
            className="font-medium text-navy-700 no-underline hover:text-navy-500"
          >
            {asset.assetCode}
          </Link>
          <p className="mt-0.5 line-clamp-2 text-sm text-gray-700">{asset.description}</p>
        </div>
        <Badge value={asset.status} label={asset.status} />
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-gray-500">With you since</dt>
          <dd className="text-gray-800">{assignment?.assignedAt ? displayDate(assignment.assignedAt) : noValue}</dd>
        </div>
        <div>
          <dt className="text-xs text-gray-500">Warranty ends</dt>
          <dd className="text-gray-800">
            {asset.warrantyExpiry ? displayDate(asset.warrantyExpiry) : noValue}
          </dd>
        </div>
      </dl>
      {pending ? (
        <div className="mt-4 rounded-lg bg-yellow-50 p-3 text-sm text-yellow-900">
          <p className="font-medium">Please confirm you received this.</p>
          {disputing ? (
            <div className="mt-2 flex flex-col gap-2">
              <label htmlFor={`dispute-${asset.id}`} className="text-xs text-yellow-900">
                What is wrong? (missing item, damage, wrong serial number…)
              </label>
              <input
                id={`dispute-${asset.id}`}
                className={inputClass}
                value={reason}
                maxLength={1000}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={buttonClass('danger', 'sm')}
                  disabled={busy || !reason.trim()}
                  onClick={() => onDispute(reason.trim())}
                >
                  Send report
                </button>
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm')}
                  onClick={() => setDisputing(false)}
                >
                  Back
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonClass('primary', 'sm')}
                disabled={busy}
                onClick={onAccept}
              >
                Confirm received
              </button>
              <button
                type="button"
                className={buttonClass('secondary', 'sm')}
                onClick={() => setDisputing(true)}
              >
                Something's wrong
              </button>
            </div>
          )}
        </div>
      ) : (
        <p className="mt-4 text-xs text-gray-500">
          {assignment?.acknowledgement === 'DISPUTED'
            ? 'You reported a problem with this item. The asset team will follow up.'
            : 'You confirmed receiving this asset.'}
        </p>
      )}
      <div className="mt-auto pt-4">
        <Link
          to={`/tickets/new?assetId=${asset.id}`}
          className={cx(buttonClass('secondary', 'sm'), 'max-[650px]:h-11 max-[650px]:w-full max-[650px]:text-sm')}
        >
          Report a problem
        </Link>
      </div>
    </article>
  );
}

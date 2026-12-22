import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import type { User } from '../types';
import { Empty, ErrorNotice, Loading, PageTitle, buttonClass, displayDate, inputClass } from './ui';

type ChangeRequest = {
  id: string;
  assetId: string;
  assetCode: string;
  requesterName: string;
  ownerRole: string;
  proposedChanges: Record<string, unknown>;
  reason: string;
  createdAt: string;
};

/** The roles that own protected asset fields and so review edits to them. */
const REVIEWER_ROLES = ['SUPER_ADMIN', 'STORE', 'AUDITOR', 'TECHNICIAN'];
export function canReviewAssetEdits(user: User | null | undefined) {
  return !!user && user.roles.some((role) => REVIEWER_ROLES.includes(role));
}

function displayField(field: string) {
  const words = field.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`).trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * /admin/change-requests: asset edits waiting for the role that owns the changed field. The menu
 * links here only while something is waiting.
 */
export function AssetEditsPage() {
  return (
    <>
      <PageTitle eyebrow="ASSETS" title="Asset edits" description="Edits to protected fields that need your decision." />
      <AssetEditApprovals />
    </>
  );
}

function AssetEditApprovals() {
  const query = useQuery({
    queryKey: ['asset-change-requests'],
    queryFn: ({ signal }) => api<ChangeRequest[]>('/asset-change-requests', { signal }),
  });
  const action = useAction();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  if (query.isPending) return <Loading label="Loading asset edits…" />;
  if (query.error) return <ErrorNotice error={query.error} retry={() => void query.refetch()} />;
  const requests = query.data ?? [];
  async function review(requestId: string, decision: 'APPROVE' | 'REJECT') {
    const reason = reasons[requestId]?.trim() ?? '';
    if (!reason) return;
    await action.mutateAsync({
      path: `/asset-change-requests/${requestId}`,
      method: 'PUT',
      body: { decision, reason },
    });
    await query.refetch();
    setReasons((current) => ({ ...current, [requestId]: '' }));
  }
  if (!requests.length)
    return <Empty title="No asset edits waiting">Edits to protected fields appear here for the role that owns them.</Empty>;
  return (
    <div className="grid gap-4">
      <ErrorNotice error={action.error} />
      {requests.map((request) => {
        const reason = reasons[request.id] ?? '';
        return (
          <article key={request.id} className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
              <div className="min-w-0">
                <Link to={`/assets/${request.assetId}`} className="font-medium text-navy-700 no-underline hover:text-navy-500">
                  {request.assetCode}
                </Link>
                <p className="mt-0.5 text-xs text-gray-500">
                  Asked by {request.requesterName} · for {request.ownerRole.replace('_', ' ').toLowerCase()} review
                </p>
              </div>
              <span className="text-xs text-gray-500">{displayDate(request.createdAt, true)}</span>
            </div>
            {request.reason ? <p className="mt-3 text-sm text-gray-700">{request.reason}</p> : null}
            <dl className="mt-3 grid gap-x-6 gap-y-2 rounded-lg bg-gray-50 p-3 text-sm sm:grid-cols-2">
              {Object.entries(request.proposedChanges).map(([field, value]) => (
                <div key={field} className="min-w-0">
                  <dt className="text-xs text-gray-500">{displayField(field)}</dt>
                  <dd className="break-words text-gray-900">{value == null || value === '' ? 'Empty' : String(value)}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-4 grid gap-2 border-t border-gray-100 pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <input
                className={inputClass}
                aria-label={`Reason for your decision on ${request.assetCode}`}
                value={reason}
                onChange={(event) => setReasons((current) => ({ ...current, [request.id]: event.target.value }))}
                placeholder="Reason for your decision (required)"
                maxLength={1000}
              />
              <div className="flex gap-2">
                <button type="button" className={buttonClass()} disabled={action.isPending || !reason.trim()} onClick={() => void review(request.id, 'APPROVE')}>
                  Approve
                </button>
                <button type="button" className={buttonClass('secondary')} disabled={action.isPending || !reason.trim()} onClick={() => void review(request.id, 'REJECT')}>
                  Reject
                </button>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

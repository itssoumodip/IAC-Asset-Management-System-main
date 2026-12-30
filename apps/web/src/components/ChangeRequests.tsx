import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { locationLabel, useReferences } from './References';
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

/** "locationId" → "Location", "amcExpiry" → "AMC expiry". */
export function displayField(field: string) {
  const words = field
    .replace(/(.)Id$/, '$1')
    .replace(/(.)Ids$/, '$1s')
    .replaceAll('_', ' ')
    .replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`)
    .replace(/\bamc\b/, 'AMC')
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// Fields whose capital-letter values are fixed choices, not something a person typed.
const CHOICE_FIELDS = /(status|state|roles?|level|priority|category|decision|audience|trigger|actedAs|result|before|after|from|to)$/i;
/** One entry of a "fields" list: a field name, or a name with its settings ("Serial number (View: Yes; Edit: No)"). */
function displayListedField(item: unknown): string {
  if (typeof item === 'string') return displayField(item);
  if (!item || typeof item !== 'object' || !('name' in item) || typeof item.name !== 'string') return displayValue(item);
  const { name, ...settings } = item;
  return `${displayField(name)} (${displayValue(settings)})`;
}
/** A stored value in plain words: Yes/No, dates, lists; "—" when empty. */
export function displayValue(value: unknown, field = ''): string {
  if (value == null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value))
    return value.map((item) => (field === 'fields' ? displayListedField(item) : displayValue(item, field))).join(', ') || '—';
  if (typeof value === 'object')
    return (
      Object.entries(value)
        .filter(([, item]) => item != null && item !== '')
        .map(([key, item]) => `${displayField(key)}: ${displayValue(item, key)}`)
        .join('; ') || '—'
    );
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}(T|$)/.test(text)) return displayDate(text, text.length > 10);
  if (/^[A-Z]{3,}(_[A-Z]+)*$/.test(text) && CHOICE_FIELDS.test(field)) {
    const words = text.replaceAll('_', ' ').toLowerCase();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return text;
}

/**
 * /admin/change-requests: asset edits waiting for the role that owns the changed field. The menu
 * links here only while something is waiting.
 */
export function AssetEditsPage() {
  return (
    <>
      <PageTitle eyebrow="ASSETS" title="Asset edits" description="Changes to asset details that need your decision." />
      <AssetEditApprovals />
    </>
  );
}

function AssetEditApprovals() {
  const query = useQuery({
    queryKey: ['asset-change-requests'],
    queryFn: ({ signal }) => api<ChangeRequest[]>('/asset-change-requests', { signal }),
  });
  const refs = useReferences();
  const action = useAction();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  if (query.isPending) return <Loading label="Loading asset edits…" />;
  if (query.error) return <ErrorNotice error={query.error} retry={() => void query.refetch()} />;
  const requests = query.data ?? [];
  /** Departments, places and teams are stored by id: show their names. */
  const nameOf = (field: string, value: unknown) => {
    const location = field === 'locationId' ? refs.data?.locations.find((l) => l.id === value) : undefined;
    if (location) return locationLabel(location);
    if (field === 'departmentId') return refs.data?.departments.find((d) => d.id === value)?.name;
    if (field === 'owningTeamId') return refs.data?.teams?.find((t) => t.id === value)?.name;
    return undefined;
  };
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
    return <Empty title="No asset edits waiting">When someone changes a detail you look after, it appears here for you to approve.</Empty>;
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
                <p className="mt-0.5 mb-0 text-xs text-gray-500">
                  Asked by {request.requesterName} · for {displayValue(request.ownerRole, 'role').toLowerCase()} review
                </p>
              </div>
              <span className="text-xs text-gray-500">{displayDate(request.createdAt, true)}</span>
            </div>
            {request.reason ? <p className="mt-3 mb-0 text-sm text-gray-700">{request.reason}</p> : null}
            <dl className="mt-3 grid gap-x-6 gap-y-2 rounded-lg bg-gray-50 p-3 text-sm sm:grid-cols-2">
              {Object.entries(request.proposedChanges).map(([field, value]) => (
                <div key={field} className="min-w-0">
                  <dt className="text-xs text-gray-500">{displayField(field)}</dt>
                  <dd className="m-0 break-words text-gray-900">
                    {value == null || value === '' ? (
                      <span className="text-gray-500">Cleared</span>
                    ) : (
                      (nameOf(field, value) ?? displayValue(value, field))
                    )}
                  </dd>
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
              <div className="flex gap-2 max-[650px]:[&>button]:flex-1">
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

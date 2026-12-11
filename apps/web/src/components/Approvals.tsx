import { useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { can, useSession } from '../session';
import type { User } from '../types';
import { AssetEditApprovals, canReviewAssetEdits } from './ChangeRequests';
import { useListFilters } from './ColumnFilter';
import {
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  tableWrapClass,
  actionsClass,
  buttonClass,
  tableClass,
  cx,
  displayDate,
  inputClass,
} from './ui';

/** Queues read from /approvals (team leads and Super Admin). */
type QueueTab = 'requests' | 'transfers';
type ApprovalTab = QueueTab | 'asset-edits';

type ApprovalItem = {
  id: string;
  requester: string;
  requesterRole: string;
  entityType: string;
  entityId: string;
  entityLabel: string;
  action: string;
  before: string;
  after: string;
  when: string;
  reason?: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
};

const TAB_LABELS: Record<ApprovalTab, string> = {
  requests: 'Requests',
  transfers: 'Transfers',
  'asset-edits': 'Asset edits',
};

/** Team leads and Super Admin decide item requests and team transfers. */
export function canDecideApprovals(user: User | null | undefined) {
  return !!user && (can(user, 'approvals.act') || can(user, 'system.admin'));
}
/** Anyone with at least one tab: the sidebar link, the route guard and Field permissions use this. */
export function canOpenApprovals(user: User | null | undefined) {
  return canDecideApprovals(user) || canReviewAssetEdits(user);
}

export function Approvals() {
  const { user } = useSession();
  const decider = canDecideApprovals(user);
  const reviewer = canReviewAssetEdits(user);
  const queueTabs: QueueTab[] = decider ? ['requests', 'transfers'] : [];
  const visibleTabs: ApprovalTab[] = [...queueTabs, ...(reviewer ? (['asset-edits'] as const) : [])];
  const [params, setParams] = useSearchParams();
  const asked = params.get('tab') as ApprovalTab | null;
  const tab: ApprovalTab = asked && visibleTabs.includes(asked) ? asked : (visibleTabs[0] ?? 'requests');
  const setTab = (next: ApprovalTab) => setParams(next === visibleTabs[0] ? {} : { tab: next }, { replace: true });
  const [reason, setReason] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const action = useAction<{ approved: number }>();

  const tabs = queueTabs;
  const queueQueries = useQueries({
    queries: tabs.map((queueTab) => ({
      queryKey: ['approvals', queueTab],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<{ items: ApprovalItem[] }>(`/approvals?tab=${queueTab}`, { signal }),
    })),
  });
  // Shares its cache with the Asset edits tab; only used for the tab's count.
  const edits = useQuery({
    queryKey: ['asset-change-requests'],
    enabled: reviewer,
    queryFn: ({ signal }) => api<unknown[]>('/asset-change-requests', { signal }),
  });
  const activeIndex = tabs.indexOf(tab as QueueTab);
  const query = activeIndex >= 0 ? queueQueries[activeIndex] : undefined;

  const items = query?.data?.items ?? [];
  const allPending = items.filter((item) => item.status === 'PENDING');
  // Column filters (before the early returns: hooks must always run in the same order).
  const list = useListFilters(allPending, [
    { key: 'request', title: 'Request', value: (i) => i.action },
    { key: 'who', title: 'Who', value: (i) => i.requester },
    { key: 'role', title: 'Role', value: (i) => i.requesterRole },
  ]);
  const pending = list.filtered;


  async function approve(item: ApprovalItem) {
    if (!item.id || action.isPending) return;
    setPendingId(item.id);
    try {
      await action.mutateAsync({
        path: `/approvals/${item.id}`,
        method: 'PATCH',
        body: { decision: 'APPROVED', reason: reason.trim() },
      });
      setReason('');
      setPendingId(null);
    } catch {
      setPendingId(null);
    }
  }

  async function reject(item: ApprovalItem) {
    if (!item.id || action.isPending || !reason.trim()) return;
    setPendingId(item.id);
    try {
      await action.mutateAsync({
        path: `/approvals/${item.id}`,
        method: 'PATCH',
        body: { decision: 'REJECTED', reason: reason.trim() },
      });
      setReason('');
      setPendingId(null);
    } catch {
      setPendingId(null);
    }
  }

  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRATION / APPROVALS"
        title="Approvals"
        description="Everything waiting for your decision: item requests, team transfers and edits to protected asset fields."
      />
      {queueQueries.map((queueQuery, index) =>
        index !== activeIndex && queueQuery.error ? (
          <ErrorNotice
            key={tabs[index]}
            error={new Error(`${TAB_LABELS[tabs[index]]}: ${queueQuery.error.message}`)}
          />
        ) : null,
      )}
      <ErrorNotice error={action.error} />
      {visibleTabs.length > 1 ? (
        <div role="tablist" aria-label="Approval queues" className="mb-5 flex gap-1 overflow-x-auto border-b border-gray-200">
          {visibleTabs.map((t) => {
            const index = tabs.indexOf(t as QueueTab);
            const count =
              t === 'asset-edits'
                ? (edits.data?.length ?? 0)
                : (queueQueries[index]?.data?.items.filter((item) => item.status === 'PENDING').length ?? 0);
            return (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                className={cx(
                  '-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm font-medium whitespace-nowrap',
                  tab === t ? 'border-navy-700 text-navy-700' : 'border-transparent text-gray-600 hover:text-gray-900',
                )}
                onClick={() => {
                  setTab(t);
                  setReason('');
                }}
              >
                {TAB_LABELS[t]}
                {count > 0 ? (
                  <span className="rounded-full bg-red-600 px-1.5 py-0.5 text-[11px] leading-none font-semibold text-white">{count}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
      {tab === 'asset-edits' ? (
        <AssetEditApprovals />
      ) : !query || query.isPending ? (
        <Loading label="Loading approvals…" />
      ) : query.error ? (
        <ErrorNotice error={query.error} retry={() => void query.refetch()} />
      ) : (
      <Panel
        title={`${TAB_LABELS[tab]} (${allPending.length} pending)`}
        action={list.active ? <span className="text-sm text-gray-500">{pending.length} shown</span> : undefined}
      >
        <div className="mb-2 flex justify-end">{list.button}</div>
        {list.chips}
        {pending.length ? (
          <div className={tableWrapClass}>
            <table className={cx(tableClass, 'approval-table')}>
              <thead>
                <tr>
                  <th>Request{list.funnel('request')}</th>
                  <th>Who{list.funnel('who')}</th>
                  <th>Role{list.funnel('role')}</th>
                  <th>Before → After</th>
                  <th>When</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="approval-request">
                        <strong>{item.entityLabel}</strong>
                        <span className="cell-description">{item.action}</span>
                      </div>
                    </td>
                    <td>{item.requester}</td>
                    <td>
                      <Badge value={item.requesterRole} />
                    </td>
                    <td>
                      <span className="mono">{item.before}</span> →{' '}
                      <span className="mono">{item.after}</span>
                    </td>
                    <td>{displayDate(item.when, true)}</td>
                    <td>
                      <div className={actionsClass}>
                        <button
                          type="button"
                          className={buttonClass('secondary', 'sm')}
                          disabled={action.isPending || pendingId === item.id}
                          onClick={() => approve(item)}
                        >
                          {pendingId === item.id ? 'Approving…' : 'Approve'}
                        </button>
                        <button
                          type="button"
                          className={buttonClass('secondary', 'sm')}
                          disabled={action.isPending || pendingId === item.id || !reason.trim()}
                          onClick={() => reject(item)}
                        >
                          Reject
                        </button>
                      </div>
                      {!reason.trim() && (
                        <p className="mt-1 text-xs text-gray-500">Type a reason below to reject.</p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={list.active ? 'Nothing matches these filters' : 'No pending approvals'}>
            {list.active ? 'Remove a filter to see more.' : `All ${TAB_LABELS[tab].toLowerCase()} are up to date.`}
          </Empty>
        )}
        {pending.length > 0 && (
          <div className="mt-4 grid gap-2 border-t border-gray-100 pt-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <Field label="Reason (needed to reject)" htmlFor="approval-reason">
              <textarea
                id="approval-reason"
                className={cx(inputClass, 'h-auto py-2')}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={1000}
                rows={2}
              />
            </Field>
            <button
              type="button"
              className={buttonClass('secondary')}
              disabled={action.isPending || !reason.trim()}
              onClick={() => setReason('')}
            >
              Clear
            </button>
          </div>
        )}
      </Panel>
      )}
    </>
  );
}

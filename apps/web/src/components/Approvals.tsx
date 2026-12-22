import { useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { can, useSession } from '../session';
import type { User } from '../types';
import { AssetEditApprovals, canReviewAssetEdits } from './ChangeRequests';
import { useListFilters } from './ColumnFilter';
import {
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  tableWrapClass,
  buttonClass,
  tableClass,
  cx,
  displayDate,
  linkClass,
  useReasonDialog,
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
  /** What the person asking wrote. */
  reason?: string;
  requestNumber?: number;
  teamCode?: string | null;
  specification?: string | null;
  /** How many the store has; only sent to the team that hands the item over. */
  inStock?: number;
  neededBy?: string | null;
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
  const [askReason, reasonDialog] = useReasonDialog();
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
    { key: 'item', title: tab === 'transfers' ? 'Asset' : 'Item', value: (i) => i.entityLabel },
    { key: 'who', title: 'Asked by', value: (i) => i.requester },
  ]);
  const pending = list.filtered;
  const transfers = tab === 'transfers';

  async function decide(item: ApprovalItem, decision: 'APPROVED' | 'REJECTED') {
    if (action.isPending) return;
    let reason = '';
    if (decision === 'REJECTED') {
      const answer = await askReason({
        title: `Reject ${item.entityLabel}?`,
        message: `${item.requester} will see this reason.`,
        confirmLabel: 'Reject',
        danger: true,
      });
      if (!answer) return;
      reason = answer;
    }
    setPendingId(item.id);
    try {
      await action.mutateAsync({ path: `/approvals/${item.id}`, method: 'PATCH', body: { decision, reason } });
    } catch {
      // Shown by the notice at the top of the page.
    } finally {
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
                onClick={() => setTab(t)}
              >
                {TAB_LABELS[t]}
                {count > 0 ? (
                  <span className="rounded-full bg-navy-100 px-2 py-1 text-[11px] leading-none font-semibold text-navy-700 tabular-nums">{count}</span>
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
        title={transfers ? 'Transfers waiting for your decision' : 'Requests waiting for your decision'}
        action={
          <div className="flex items-center gap-3">
            {list.active ? <span className="text-sm text-gray-500">{pending.length} shown</span> : null}
            {list.button}
          </div>
        }
      >
        {list.chips}
        {pending.length ? (
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>{transfers ? 'Asset' : 'Item'}{list.funnel('item')}</th>
                  <th>Asked by{list.funnel('who')}</th>
                  {transfers ? (
                    <th>From → To</th>
                  ) : (
                    <>
                      <th>Request</th>
                      <th>In store</th>
                      <th>Needed by</th>
                    </>
                  )}
                  <th>Asked on</th>
                  <th>Decision</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((item) => {
                  const note = [item.specification, item.reason].filter(Boolean).join(' · ');
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="max-w-80 min-w-0 whitespace-normal">
                          {transfers ? (
                            <Link to={`/assets/${item.entityId}`} className={linkClass}>{item.entityLabel}</Link>
                          ) : (
                            <span className="font-medium text-gray-900">{item.entityLabel}</span>
                          )}
                          {note ? <p className="m-0 mt-0.5 text-xs break-words text-gray-500">{note}</p> : null}
                        </div>
                      </td>
                      <td className="whitespace-nowrap">{item.requester}</td>
                      {transfers ? (
                        <td>{item.before} → {item.after}</td>
                      ) : (
                        <>
                          <td>
                            <div>
                              <Link to={`/requests?tab=team&open=${item.entityId}`} className={linkClass}>
                                #{item.requestNumber}
                              </Link>
                              {item.teamCode ? <p className="m-0 mt-0.5 text-xs text-gray-500">For {item.teamCode}</p> : null}
                            </div>
                          </td>
                          <td>
                            {item.inStock == null ? (
                              '—'
                            ) : item.inStock > 0 ? (
                              item.inStock
                            ) : (
                              <span className="text-red-700">None</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap">{item.neededBy ? displayDate(item.neededBy) : 'Not given'}</td>
                        </>
                      )}
                      <td className="whitespace-nowrap">{displayDate(item.when, true)}</td>
                      <td data-label="">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            className={buttonClass('primary', 'sm')}
                            disabled={action.isPending}
                            onClick={() => void decide(item, 'APPROVED')}
                          >
                            {pendingId === item.id ? 'Saving…' : 'Approve'}
                          </button>
                          <button
                            type="button"
                            className={buttonClass('secondary', 'sm')}
                            disabled={action.isPending}
                            onClick={() => void decide(item, 'REJECTED')}
                          >
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={list.active ? 'Nothing matches these filters' : 'Nothing is waiting for you'}>
            {list.active ? 'Remove a filter to see more.' : `New ${TAB_LABELS[tab].toLowerCase()} appear here.`}
          </Empty>
        )}
        {reasonDialog}
      </Panel>
      )}
    </>
  );
}

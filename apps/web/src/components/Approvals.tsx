import { useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import { useSession } from '../session';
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
} from './ui';

type ApprovalTab = 'requests' | 'transfers' | 'change-requests' | 'verification';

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
  'change-requests': 'Change requests',
  verification: 'Verification escalations',
};

export function Approvals() {
  useSession();
  const [tab, setTab] = useState<ApprovalTab>('requests');
  const [reason, setReason] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const action = useAction<{ approved: number }>();

  const tabs = Object.keys(TAB_LABELS) as ApprovalTab[];
  const queueQueries = useQueries({
    queries: tabs.map((queueTab) => ({
      queryKey: ['approvals', queueTab],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        api<{ items: ApprovalItem[] }>(`/approvals?tab=${queueTab}`, { signal }),
    })),
  });
  const activeIndex = tabs.indexOf(tab);
  const query = queueQueries[activeIndex];

  const items = query.data?.items ?? [];
  const allPending = items.filter((item) => item.status === 'PENDING');
  // Column filters (before the early returns: hooks must always run in the same order).
  const list = useListFilters(allPending, [
    { key: 'request', title: 'Request', value: (i) => i.action },
    { key: 'who', title: 'Who', value: (i) => i.requester },
    { key: 'role', title: 'Role', value: (i) => i.requesterRole },
  ]);
  const pending = list.filtered;

  if (query.isPending) return <Loading label="Loading approvals…" />;
  if (query.error) return <ErrorNotice error={query.error} />;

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
        description="Review and approve or reject pending requests, transfers, change requests and verification escalations."
      />
      <ErrorNotice error={query.error} />
      {queueQueries.map((queueQuery, index) =>
        index !== activeIndex && queueQuery.error ? (
          <ErrorNotice
            key={tabs[index]}
            error={new Error(`${TAB_LABELS[tabs[index]]}: ${queueQuery.error.message}`)}
          />
        ) : null,
      )}
      <ErrorNotice error={action.error} />
      <nav className="approval-tabs">
        {tabs.map((t, index) => {
          const label = TAB_LABELS[t];
          const count =
            queueQueries[index].data?.items.filter((item) => item.status === 'PENDING').length ?? 0;
          return (
            <button
              key={t}
              className={`tab ${tab === t ? 'active' : ''}${count > 0 ? ' has-pending' : ''}`}
              onClick={() => {
                setTab(t);
                setReason('');
              }}
            >
              {label}
              {count > 0 && <span className="tab-count">{count}</span>}
            </button>
          );
        })}
      </nav>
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
                    <td>{item.when}</td>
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
                        <p className="muted small-text">Reason required to reject.</p>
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
          <div className="form-actions">
            <Field label="Reject reason" htmlFor="approval-reason">
              <textarea
                id="approval-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={1000}
                rows={3}
              />
            </Field>
            <div className={actionsClass}>
              <button
                type="button"
                className={buttonClass('secondary')}
                disabled={action.isPending || !reason.trim()}
                onClick={() => setReason('')}
              >
                Clear
              </button>
            </div>
          </div>
        )}
      </Panel>
    </>
  );
}

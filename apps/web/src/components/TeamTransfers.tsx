import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { can, useSession } from '../session';
import type { Asset, User } from '../types';
import { useReferences } from './References';
import {
  Badge,
  Checkbox,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  Select,
  displayDate,
  actionsClass,
  buttonClass,
  tableWrapClass,
  tableClass,
} from './ui';
import './transfers.css';

interface Transfer {
  id: string;
  assetId: string;
  assetCode: string;
  assetDescription: string;
  fromTeamId: string;
  toTeamId: string;
  fromTeamCode: string;
  toTeamCode: string;
  state: 'REQUESTED' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED' | 'FORCED';
  reason: string;
  decisionNote: string | null;
  requestedBy: string;
  requestedByName: string;
  decidedByName: string | null;
  requestedAt: string;
  decidedAt: string | null;
}

const terminalAssetStatuses = new Set([
  'Retired',
  'Disposed',
  'Sold',
  'Scrapped',
  'Lost',
  'Stolen',
]);

/** Plain words, in the same badge colours as the rest of the app. */
const stateWords: Record<Transfer['state'], { value: string; label: string }> = {
  REQUESTED: { value: 'PENDING', label: 'Waiting' },
  ACCEPTED: { value: 'ACCEPTED', label: 'Accepted' },
  DECLINED: { value: 'REJECTED', label: 'Declined' },
  CANCELLED: { value: 'CANCELLED', label: 'Cancelled' },
  FORCED: { value: 'ACCEPTED', label: 'Moved by admin' },
};
function StateBadge({ state }: { state: Transfer['state'] }) {
  return <Badge {...stateWords[state]} />;
}

/** Asset detail panel: request (or, for Super Admin, force) a move to another team. */
export function AssetTransferPanel({ asset }: { asset: Asset }) {
  const { user } = useSession();
  const refs = useReferences();
  const action = useAction();
  const [open, setOpen] = useState(false);
  const [toTeamId, setToTeamId] = useState('');
  const [reason, setReason] = useState('');
  const [force, setForce] = useState(false);
  const team = asset.owningTeamId ?? undefined;
  if (!team || !can(user, 'asset.edit', team) || terminalAssetStatuses.has(asset.status))
    return null;
  const teams = (refs.data?.teams ?? []).filter((t) => t.active && t.id !== team);
  const mayForce = can(user, 'asset.change_team');
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!toTeamId || !reason.trim() || action.isPending) return;
    await action
      .mutateAsync({
        path: `/assets/${asset.id}/transfers${force ? '/force' : ''}`,
        method: 'POST',
        body: { toTeamId, reason: reason.trim() },
      })
      .then(() => {
        setOpen(false);
        setToTeamId('');
        setReason('');
        setForce(false);
      })
      .catch(() => undefined);
  }
  return (
    <Panel title="Team ownership">
      <ErrorNotice error={action.error} />
      {!open ? (
        <div className={actionsClass}>
          <button type="button" className={buttonClass('secondary')} onClick={() => setOpen(true)}>
            Transfer to another team
          </button>
          <Link to="/transfers">View transfers</Link>
        </div>
      ) : (
        <form className="transfer-form" onSubmit={submit}>
          <Select
            label="Receiving team"
            htmlFor="transfer-team"
            value={toTeamId}
            onChange={setToTeamId}
            options={[
              { value: '', label: 'Choose a team' },
              ...teams.map((t) => ({ value: t.id, label: `${t.code} · ${t.name}` })),
            ]}
            required
          />
          <Field label="Reason" htmlFor="transfer-reason">
            <input
              id="transfer-reason"
              value={reason}
              maxLength={1000}
              onChange={(e) => setReason(e.target.value)}
              required
            />
          </Field>
          {mayForce ? (
            <Checkbox label="Force immediately (no acceptance needed)" checked={force} onChange={setForce} />
          ) : null}
          <div className="form-actions">
            <button
              type="submit"
              className={buttonClass()}
              disabled={!toTeamId || !reason.trim() || action.isPending}
            >
              {force ? 'Transfer now' : 'Send request'}
            </button>
            <button
              type="button"
              className={buttonClass('secondary')}
              onClick={() => setOpen(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </Panel>
  );
}

/** People who move assets, and team leads and Super Admin, who answer transfers. */
export function canOpenTransfers(user: User | null | undefined) {
  return !!user && (can(user, 'asset.edit') || can(user, 'approvals.act') || can(user, 'system.admin'));
}

/** /transfers: incoming and outgoing team transfer requests. */
export function TeamTransfers() {
  const { user } = useSession();
  const superAdmin = user?.roles.includes('SUPER_ADMIN') ?? false;
  // Super Admin sees every team's transfers, so incoming/outgoing means nothing there;
  // they get "waiting for a decision" and "all transfers" instead.
  type Tab = 'incoming' | 'outgoing' | 'waiting' | 'all';
  const tabs: { key: Tab; label: string; query: string }[] = superAdmin
    ? [
        { key: 'waiting', label: 'Waiting for a decision', query: 'direction=all&state=REQUESTED' },
        { key: 'all', label: 'All transfers', query: 'direction=all' },
      ]
    : [
        { key: 'incoming', label: 'Incoming', query: 'direction=incoming' },
        { key: 'outgoing', label: 'Outgoing', query: 'direction=outgoing' },
      ];
  const [tab, setTab] = useState<Tab>(superAdmin ? 'waiting' : 'incoming');
  const current = tabs.find((t) => t.key === tab) ?? tabs[0]!;
  const [notes, setNotes] = useState<Record<string, string>>({});
  const action = useAction();
  const list = useQuery({
    queryKey: ['team-transfers', current.query],
    queryFn: ({ signal }) => api<{ items: Transfer[] }>(`/transfers?${current.query}`, { signal }),
  });
  const teamIds = new Set((user?.teams ?? []).map((t) => t.teamId));
  const items = list.data?.items ?? [];

  async function decide(t: Transfer, verb: 'accept' | 'decline' | 'cancel') {
    const note = (notes[t.id] ?? '').trim();
    if (verb === 'decline' && !note) return;
    await action
      .mutateAsync({
        path: `/transfers/${t.id}/${verb}`,
        method: 'POST',
        body: note ? { note } : {},
      })
      .then(() => {
        setNotes((n) => ({ ...n, [t.id]: '' }));
        void list.refetch();
      })
      .catch(() => undefined);
  }

  return (
    <>
      <PageTitle
        eyebrow="ASSETS"
        title="Team transfers"
        description="Requests to move assets between teams. The receiving team accepts or declines."
      />
      <ErrorNotice error={action.error ?? list.error} />
      <div className="mb-4 flex flex-wrap gap-2" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={current.key === t.key}
            className={buttonClass(current.key === t.key ? 'primary' : 'secondary', 'sm')}
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <Panel>
        {list.isPending ? (
          <Loading />
        ) : items.length ? (
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>From → To</th>
                  <th>Reason</th>
                  <th>Status</th>
                  <th>Requested</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((t) => {
                  const open = t.state === 'REQUESTED';
                  const mayAnswer = open && (superAdmin || teamIds.has(t.toTeamId));
                  const mayCancel =
                    open && (superAdmin || teamIds.has(t.fromTeamId) || t.requestedBy === user?.id);
                  return (
                    <tr key={t.id}>
                      <td data-label="Asset">
                        <Link to={`/assets/${t.assetId}`}>{t.assetCode}</Link>
                        <div className="muted">{t.assetDescription}</div>
                      </td>
                      <td data-label="From → To">
                        {t.fromTeamCode} → {t.toTeamCode}
                      </td>
                      <td data-label="Reason">
                        {t.reason}
                        {t.decisionNote ? (
                          <div className="muted">Note: {t.decisionNote}</div>
                        ) : null}
                      </td>
                      <td data-label="Status">
                        <StateBadge state={t.state} />
                      </td>
                      <td data-label="Requested">
                        <span className="whitespace-nowrap">{displayDate(t.requestedAt)}</span>
                        <div className="muted">{t.requestedByName}</div>
                      </td>
                      <td data-label={open ? '' : 'Decided on'}>
                        {open ? (
                          <div className="transfer-decision">
                            {mayAnswer ? (
                              <input
                                aria-label="Decision note"
                                placeholder="Note (required to decline)"
                                value={notes[t.id] ?? ''}
                                maxLength={1000}
                                onChange={(e) =>
                                  setNotes((n) => ({ ...n, [t.id]: e.target.value }))
                                }
                              />
                            ) : null}
                            {mayAnswer ? (
                              <>
                                <button
                                  type="button"
                                  className={buttonClass()}
                                  disabled={action.isPending}
                                  onClick={() => void decide(t, 'accept')}
                                >
                                  Accept
                                </button>
                                <button
                                  type="button"
                                  className={buttonClass('secondary')}
                                  disabled={action.isPending || !(notes[t.id] ?? '').trim()}
                                  onClick={() => void decide(t, 'decline')}
                                >
                                  Decline
                                </button>
                              </>
                            ) : null}
                            {mayCancel && !mayAnswer ? (
                              <button
                                type="button"
                                className={buttonClass('secondary')}
                                disabled={action.isPending}
                                onClick={() => void decide(t, 'cancel')}
                              >
                                Cancel
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <span className="muted">
                            {t.decidedAt ? displayDate(t.decidedAt) : ''}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty
            compact
            title={
              current.key === 'waiting'
                ? 'No transfers waiting for a decision'
                : current.key === 'all'
                  ? 'No transfers yet'
                  : `No ${current.key} transfers`
            }
          />
        )}
      </Panel>
    </>
  );
}

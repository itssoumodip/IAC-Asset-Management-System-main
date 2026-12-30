import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { nameWithoutCode } from './People';
import {
  Avatar,
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  displayDate,
  tableWrapClass,
  noticeClass,
  buttonClass,
  inputClass,
  linkClass,
  cx,
  tableClass,
} from './ui';

interface Run {
  id: string;
  trigger: 'SCHEDULED' | 'MANUAL';
  startedAt: string;
  finishedAt: string | null;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED';
  created: number;
  updated: number;
  left: number;
  skipped: number;
  error: string | null;
}
interface RecoverItem {
  userId: string;
  displayName: string;
  email: string;
  employeeCode: string | null;
  state: string;
  leftAt: string;
  assetId: string;
  assetCode: string;
  description: string | null;
  hasPhoto: boolean;
}
interface Person {
  id: string;
  email: string;
  displayName: string;
  employeeCode: string | null;
  zohoRecordId: string | null;
  state: string;
  designation: string | null;
  department: string | null;
  managerName: string | null;
  hasPhoto: boolean;
  assetsHeld: number;
}
interface Unmatched {
  zohoWithoutAccount: Person[];
  accountsWithoutZoho: Person[];
  blockedByUnlink?: (Person & { zohoUnlinkedRecordId: string })[];
}

/** Long lists start with a few rows; the button under them shows the rest. */
const FIRST_ROWS = 5;
const dash = <span className="text-gray-400">—</span>;
function ShowAll({ total, all, onChange }: { total: number; all: boolean; onChange: (all: boolean) => void }) {
  return total > FIRST_ROWS ? (
    <button type="button" className={cx(buttonClass('secondary', 'sm'), 'mt-3')} onClick={() => onChange(!all)}>
      {all ? 'Show fewer' : `Show all ${total}`}
    </button>
  ) : null;
}

function PersonList({
  people,
  selectedId,
  onSelect,
}: {
  people: Person[];
  selectedId?: string;
  onSelect: (person: Person) => void;
}) {
  const [all, setAll] = useState(false);
  if (!people.length) return <Empty title="Nothing to match" compact />;
  return (
    <>
    <div className={tableWrapClass}>
      <table className={tableClass}>
        <thead>
          <tr>
            <th>Person</th>
            <th>Job title or department</th>
            <th>Employee code</th>
            <th>Reports to</th>
            <th>Holds</th>
            <th>
              <span className="sr-only">Select</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {(all ? people : people.slice(0, FIRST_ROWS)).map((p) => (
            <tr key={p.id} aria-selected={p.id === selectedId}>
              <td>
                <div className="flex items-center gap-3">
                  <Avatar userId={p.id} name={p.displayName} hasPhoto={p.hasPhoto} />
                  <div className="max-w-64 min-w-0">
                    <span className="block truncate font-medium text-gray-900">{p.displayName}</span>
                    <span className="block truncate text-xs text-gray-500" title={p.email}>{p.email}</span>
                  </div>
                </div>
              </td>
              <td>
                {p.designation || (p.department ? null : dash)}
                {p.department ? (
                  <span className={cx('block', p.designation && 'text-xs text-gray-500')}>{p.department}</span>
                ) : null}
              </td>
              <td>{p.employeeCode || dash}</td>
              <td>{p.managerName ? <span title={p.managerName}>{nameWithoutCode(p.managerName)}</span> : dash}</td>
              <td className={p.assetsHeld ? undefined : 'max-[650px]:hidden!'}>
                {p.assetsHeld ? (
                  <Link to={`/assets?holderId=${p.id}`} className="font-medium tabular-nums">
                    {p.assetsHeld} {p.assetsHeld === 1 ? 'asset' : 'assets'}
                  </Link>
                ) : (
                  <span className="text-gray-400">None</span>
                )}
              </td>
              <td data-label="" className="text-right">
                <button
                  type="button"
                  className={buttonClass(p.id === selectedId ? 'primary' : 'secondary', 'sm')}
                  onClick={() => onSelect(p)}
                  aria-label={`Select ${p.displayName} to link`}
                >
                  {p.id === selectedId ? 'Selected' : 'Select'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <ShowAll total={people.length} all={all} onChange={setAll} />
    </>
  );
}

export function Directory() {
  const status = useQuery({
    queryKey: ['directory-status'],
    queryFn: ({ signal }) =>
      api<{ configured: boolean; runs: Run[] }>('/directory/sync', { signal }),
  });
  const recover = useQuery({
    queryKey: ['directory-recover'],
    queryFn: ({ signal }) => api<{ items: RecoverItem[] }>('/directory/recover', { signal }),
  });
  const unmatched = useQuery({
    queryKey: ['directory-unmatched'],
    queryFn: ({ signal }) => api<Unmatched>('/directory/unmatched', { signal }),
  });
  const action = useAction();
  const [zohoPick, setZohoPick] = useState<Person>();
  const [accountPick, setAccountPick] = useState<Person>();
  const [reason, setReason] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [message, setMessage] = useState('');
  const [allRuns, setAllRuns] = useState(false);
  const refreshAll = () => {
    void status.refetch();
    void recover.refetch();
    void unmatched.refetch();
  };
  const syncNow = async () => {
    setMessage('');
    try {
      await action.mutateAsync({ path: '/directory/sync' });
      setMessage('Sync finished.');
    } catch {
      /* shown by ErrorNotice */
    }
    refreshAll();
  };
  const link = async () => {
    if (!zohoPick?.zohoRecordId || !accountPick) return;
    setMessage('');
    try {
      await action.mutateAsync({
        path: '/directory/link',
        body: {
          userId: accountPick.id,
          zohoRecordId: zohoPick.zohoRecordId,
          reason: reason.trim(),
        },
      });
      setMessage(`Linked ${accountPick.displayName} to their Zoho record.`);
      setZohoPick(undefined);
      setAccountPick(undefined);
      setReason('');
    } catch {
      /* shown by ErrorNotice */
    }
    refreshAll();
  };

  if (status.isPending) return <Loading />;
  if (status.error) return <ErrorNotice error={status.error} retry={() => void status.refetch()} />;
  const configured = status.data.configured;
  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRATION"
        title="Directory & Zoho"
        description="The staff list comes from Zoho People, so assets can be given to anyone on it. People on the list cannot sign in until they are invited."
      />
      <ErrorNotice error={action.error} />
      {message ? (
        <p className={noticeClass()} role="status">
          {message}
        </p>
      ) : null}
      <Panel title="Connection to Zoho">
        <div className="flex flex-wrap items-center justify-between gap-3">
        {configured ? (
          <p className="m-0 min-w-0 flex-1 basis-72 text-sm text-gray-600">Zoho People is connected. The staff list is updated every night at 2:00 am.</p>
        ) : (
          <p className="m-0 min-w-0 flex-1 basis-72 text-sm text-gray-600">
            Zoho People is not connected on this server. Whoever looks after the server can add the
            Zoho keys; the README explains how.
          </p>
        )}
        <button
          type="button"
          className={buttonClass()}
          disabled={!configured || action.isPending}
          onClick={() => void syncNow()}
        >
          {action.isPending ? 'Syncing...' : 'Sync now'}
        </button>
        </div>
      </Panel>
      <Panel title="Recent updates">
        {status.data.runs.length ? (
          <>
          <div className={tableWrapClass}>
            <table className={cx(tableClass, '[&_.num]:text-right')}>
              <thead>
                <tr>
                  <th>Started</th>
                  <th>How</th>
                  <th>Result</th>
                  <th className="num">People added</th>
                  <th className="num">Updated</th>
                  <th className="num">Left</th>
                  <th className="num">Skipped</th>
                </tr>
              </thead>
              <tbody>
                {(allRuns ? status.data.runs : status.data.runs.slice(0, FIRST_ROWS)).map((run) => (
                  <tr key={run.id}>
                    <td>{displayDate(run.startedAt, true)}</td>
                    <td>{run.trigger === 'MANUAL' ? 'Sync now' : 'Nightly'}</td>
                    <td>
                      <Badge
                        value={run.status === 'SUCCEEDED' ? 'COMPLETED' : run.status === 'FAILED' ? 'REJECTED' : 'IN_PROGRESS'}
                        label={run.status === 'SUCCEEDED' ? 'Completed' : run.status === 'FAILED' ? 'Failed' : 'Running'}
                      />
                      {run.error ? <span className="cell-description">{run.error}</span> : null}
                    </td>
                    <td className="num">{run.created}</td>
                    <td className="num">{run.updated}</td>
                    <td className="num">{run.left}</td>
                    <td className="num">{run.skipped}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ShowAll total={status.data.runs.length} all={allRuns} onChange={setAllRuns} />
          </>
        ) : (
          <Empty title="No updates yet" compact />
        )}
      </Panel>
      <Panel title="To recover">
        <p className="mb-4 text-sm text-gray-500">
          People who have left but still hold assets. Nothing is returned by itself: open each asset
          to return it or give it to someone else.
        </p>
        <ErrorNotice error={recover.error} retry={() => void recover.refetch()} />
        {recover.isPending ? (
          <Loading />
        ) : recover.error ? null : recover.data?.items.length ? (
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Left</th>
                  <th>Asset</th>
                  <th>Can sign in</th>
                </tr>
              </thead>
              <tbody>
                {recover.data.items.map((item) => (
                  <tr key={`${item.userId}-${item.assetId}`}>
                    <td>
                      <div className="flex items-center gap-3">
                        <Avatar
                          userId={item.userId}
                          name={item.displayName}
                          hasPhoto={item.hasPhoto}
                        />
                        <div className="max-w-64 min-w-0">
                          <span className="block truncate font-medium text-gray-900">{item.displayName}</span>
                          <span className="block truncate text-xs text-gray-500" title={item.email}>{item.email}</span>
                        </div>
                      </div>
                    </td>
                    <td>{displayDate(item.leftAt)}</td>
                    <td>
                      <Link to={`/assets/${item.assetId}`} className={linkClass}>{item.assetCode}</Link>
                      <span className="block text-xs text-gray-500">{item.description}</span>
                    </td>
                    <td>{item.state === 'DIRECTORY' ? 'No login' : 'Has an account'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="Nothing to recover" compact />
        )}
      </Panel>
      <Panel title="Match Zoho people to accounts">
        <p className="mb-4 text-sm text-gray-500">
          Select the same person in both lists, then link them. The separate Zoho entry is removed
          and its asset history moves to the account. It must not hold assets or be in a team.
        </p>
        {unmatched.isPending ? (
          <Loading />
        ) : unmatched.error ? (
          <ErrorNotice error={unmatched.error} retry={() => void unmatched.refetch()} />
        ) : (
          <>
            <div className="mb-5 max-w-md">
              <Field label="Search people" htmlFor="directory-search">
                <input
                  id="directory-search"
                  type="search"
                  className={inputClass}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Filter by name or email"
                  maxLength={100}
                  autoComplete="off"
                />
              </Field>
            </div>
            <h3 className="mb-2 text-sm font-semibold text-navy-900">Zoho people without an account</h3>
            <PersonList
              people={unmatched.data.zohoWithoutAccount.filter((person) => {
                const q = searchQuery.trim().toLowerCase();
                if (!q) return true;
                return (
                  person.displayName.toLowerCase().includes(q) ||
                  person.email.toLowerCase().includes(q)
                );
              })}
              selectedId={zohoPick?.id}
              onSelect={setZohoPick}
            />
            <h3 className="mt-6 mb-2 text-sm font-semibold text-navy-900">Portal accounts without Zoho</h3>
            <PersonList
              people={unmatched.data.accountsWithoutZoho.filter((person) => {
                const q = searchQuery.trim().toLowerCase();
                if (!q) return true;
                return (
                  person.displayName.toLowerCase().includes(q) ||
                  person.email.toLowerCase().includes(q)
                );
              })}
              selectedId={accountPick?.id}
              onSelect={setAccountPick}
            />
            {unmatched.data.blockedByUnlink?.length ? (
              <>
                <h3 className="mt-6 mb-2 text-sm font-semibold text-navy-900">Unlinked from Zoho (will not be matched again)</h3>
                <ul className="m-0 list-disc space-y-1 pl-5 text-sm text-gray-700">
                  {unmatched.data.blockedByUnlink.map((person) => (
                    <li key={person.id}>
                      {person.displayName} ({person.email}), Zoho record{' '}
                      {person.zohoUnlinkedRecordId}
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            <div className="mt-6 grid items-end gap-3 rounded-lg border border-gray-200 bg-gray-50 p-4 sm:grid-cols-[minmax(0,1fr)_auto]">
              <p className="m-0 text-sm text-gray-600 sm:col-span-2">
                Link <strong className="font-medium text-gray-900">{zohoPick?.displayName ?? 'a Zoho person'}</strong> to{' '}
                <strong className="font-medium text-gray-900">{accountPick ? `${accountPick.displayName}’s account` : 'an account'}</strong>
              </p>
              <Field label="Reason" htmlFor="link-reason">
                <input
                  id="link-reason"
                  className={inputClass}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder="Why these are the same person"
                />
              </Field>
              <button
                type="button"
                className={buttonClass()}
                disabled={!zohoPick || !accountPick || !reason.trim() || action.isPending}
                onClick={() => void link()}
              >
                Link them
              </button>
            </div>
          </>
        )}
      </Panel>
    </>
  );
}

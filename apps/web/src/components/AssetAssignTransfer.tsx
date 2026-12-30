import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import type { Asset } from '../types';
import type { AssignablePerson } from '../types';
import {
  Badge,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  backLinkClass,
  noticeClass,
  actionsClass,
  buttonClass,
  cx,
} from './ui';
import { LeaveFormLink, useLeaveForm } from './leave-form';
import { useReferences, ReferenceBadge } from './References';
import { FormTransfer } from './DataTransfer';
import { PersonPicker } from './PersonPicker';
import { canSplit } from '../split-items';

export function AssetAssignTransfer() {
  const refs = useReferences();
  const { id } = useParams();
  const [params] = useSearchParams();
  const transfer = params.get('transfer') === '1';
  const leave = useLeaveForm();
  const asset = useQuery({
    queryKey: ['asset', id],
    queryFn: ({ signal }) => api<Asset>(`/assets/${id}`, { signal }),
  });
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const employees = useQuery({
    queryKey: ['assignable-people', id, query],
    queryFn: ({ signal }) =>
      api<{ items: AssignablePerson[] }>(
        `/assets/${id}/assignable-people?q=${encodeURIComponent(query)}&limit=25`,
        { signal },
      ),
    enabled: !!id,
  });
  const [picked, setPicked] = useState<AssignablePerson>();
  const [userId, setUserId] = useState('');
  const [note, setNote] = useState('');
  const action = useAction();
  const listed =
    employees.data?.items.filter((person) => person.id !== asset.data?.currentAssignment?.userId) ??
    [];
  const items = listed;
  const [baseline, setBaseline] = useState<{ id: string; transfer: boolean; version: number }>();
  const selectedEmployee = items.find((employee) => employee.id === userId);
  const data = asset.data;
  useEffect(() => {
    if (picked && employees.data && !employees.data.items.some((person) => person.id === picked.id)) {
      setPicked(undefined);
      setUserId('');
      setBaseline(undefined);
    }
  }, [employees.data, picked]);
  const custodyAvailable = !!data && (transfer ? canTransfer(data) : canAssign(data));
  const ready =
    custodyAvailable &&
    !!selectedEmployee &&
    baseline?.id === id &&
    baseline?.transfer === transfer &&
    !asset.isPending;
  function choose(value: string) {
    const employee = items.find((item) => item.id === value);
    setUserId(employee?.id ?? '');
    setPicked(employee);
    setBaseline(employee && data ? { id: data.id, transfer, version: data.version } : undefined);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || !baseline || action.isPending || (transfer && !note.trim())) return;
    const body: Record<string, unknown> = transfer
      ? { userId, reason: note.trim() }
      : { userId, ...(note.trim() ? { note: note.trim() } : {}) };

    const result = await action
      .mutateAsync({
        path: transfer ? `/assets/${id}/reassign` : `/assets/${id}/assignments`,
        body,
        version: baseline.version,
        idempotent: true,
      })
      .then(() => true)
      .catch(() => false);
    if (result) {
      leave(`/assets/${id}`);
    }
  }

  return (
    <>
      <LeaveFormLink className={backLinkClass} to={`/assets/${id}`}>
        ← Asset details
      </LeaveFormLink>
      <PageTitle
        title={transfer ? 'Transfer custody' : 'Assign an asset'}
        description={
          transfer
            ? 'Pass this asset from its current holder to someone else. The new holder is asked to confirm they received it.'
            : 'Choose who receives this asset. They get a message and are asked to confirm they received it.'
        }
      />
      <ErrorNotice error={asset.error} />
      <ErrorNotice error={action.error} retry={() => window.location.reload()} />
      {asset.isPending ? (
        <Loading />
      ) : data ? (
        <div className="narrow">
          <Panel title={`${data.assetCode} · ${data.description}`}>
            <div className="mb-4">
              <ReferenceBadge refs={refs.data} kind="STATUS" value={data.status} />
            </div>
            {canSplit(data.quantity, data.quantityUnit) ? (
              <div className={noticeClass('warning')} role="note">
                This record covers {data.quantity} items, so all {data.quantity} go to the same person. To
                give them to different people,{' '}
                <Link to={`/assets/${data.id}?split=1`}>split it into separate items</Link> first.
              </div>
            ) : null}
            {!custodyAvailable ? (
              <div className={noticeClass('warning')}>
                {transfer
                  ? 'Nobody holds this asset now, so it cannot be transferred.'
                  : 'Only an asset that is in store and held by nobody can be assigned.'}{' '}
                <Link to="/assignments/new">Choose another asset</Link>.
              </div>
            ) : null}
            <FormTransfer
              formId={transfer ? 'asset-transfer' : 'asset-assignment'}
              fields={[
                {
                  key: 'userId',
                  label: 'Approved employee ID',
                  required: true,
                  options: items.map((item) => item.id),
                },
                {
                  key: 'note',
                  label: transfer ? 'Transfer reason' : 'Handover note',
                  required: transfer,
                },
              ]}
              values={{ userId, note }}
              disabled={action.isPending || !custodyAvailable}
              description="Choose from loaded eligible employees. Review before confirming custody."
              onImport={(record) => {
                if (
                  typeof record.userId === 'string' &&
                  items.some((item) => item.id === record.userId)
                )
                  choose(record.userId);
                if (typeof record.note === 'string') setNote(record.note);
                action.reset();
              }}
            />
            <form className="form-stack mt-5 [&_p]:m-0" onSubmit={submit}>
              <PersonPicker
                label={transfer ? 'Transfer to' : 'Assign to'}
                people={listed}
                loading={employees.isFetching}
                search={search}
                onSearch={setSearch}
                selected={selectedEmployee}
                onSelect={(person) => choose(person?.id ?? '')}
                disabled={action.isPending || !custodyAvailable}
                describedBy="assignment-eligibility"
              />
              {selectedEmployee?.state === 'DIRECTORY' ? (
                <p className="text-sm text-gray-500">
                  <Badge value="DIRECTORY" label="No login" /> This person cannot sign in here, so no
                  email is sent. Hand the asset over in person.
                </p>
              ) : null}
              <p id="assignment-eligibility" className="-mt-3 text-xs text-gray-500">
                Anyone in the staff list who has not left.
                {transfer ? ' The current holder is not listed.' : ''}
              </p>
              {!items.length && !employees.isFetching ? (
                <p className="text-sm text-gray-500">
                  Nobody was found. Check the spelling, or ask an admin to add this person.
                </p>
              ) : null}
              <Field
                label={transfer ? 'Reason for transfer' : 'Handover note'}
                htmlFor="assignment-note"
              >
                <textarea
                  id="assignment-note"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  required={transfer}
                  maxLength={5000}
                />
              </Field>
              <div className={noticeClass()}>
                This takes effect straight away.{' '}
                {transfer
                  ? 'The previous holder gets a message, and the new holder must confirm they received it.'
                  : 'The new holder must confirm they received it.'}
              </div>
              <div className={cx(actionsClass, 'max-[650px]:[&>*]:h-11 max-[650px]:[&>*]:flex-1')}>
                <button
                  type="button"
                  className={buttonClass('secondary')}
                  disabled={action.isPending}
                  onClick={() => leave(`/assets/${id}`)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className={buttonClass()}
                  disabled={action.isPending || !ready || (transfer && !note.trim())}
                >
                  {action.isPending
                    ? 'Saving…'
                    : transfer
                      ? 'Confirm transfer'
                      : 'Confirm assignment'}
                </button>
              </div>
            </form>
          </Panel>
        </div>
      ) : null}
    </>
  );
}

function canAssign(asset: Asset) {
  return ['In Store', 'Ready to Assign'].includes(asset.status) && !asset.currentAssignment;
}
function canTransfer(asset: Asset) {
  const terminal = new Set(['Retired', 'Disposed', 'Sold', 'Scrapped']);
  return !!asset.currentAssignment && !terminal.has(asset.status);
}

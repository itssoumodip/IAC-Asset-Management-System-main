import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import { can, useSession } from '../session';
import type { Asset, AssignablePerson } from '../types';
import {
  type CartLine,
  type CatalogItem,
  type RequestDetail,
  type RequestEvent,
  type RequestSummary,
  addToCart,
  cartFromLines,
  cartPayload,
  eventTitle,
  lineLabel,
  lineTone,
  matchCatalog,
  searchCatalog,
  stageTone,
  stepsFor,
  waitingText,
} from '../request-flow';
import { EmptyChart, StatTile } from './charts';
import { SectionTabs } from './OverviewDashboard';
import { PageReveal } from './PageReveal';
import { PersonPicker } from './PersonPicker';
import {
  Avatar,
  Checkbox,
  Badge,
  Drawer,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  PersonChip,
  buttonClass,
  cx,
  displayDate,
  inputClass,
  noticeClass,
  Select,
  useReasonDialog,
  useConfirmDialog,
} from './ui';
import { AssetPicture } from './AssetPicture';
import { DatePicker, toIsoDate } from './DatePicker';

interface QueueLine {
  kind: 'LINE';
  id: string;
  requestId: string;
  assetTypeCode: string;
  quantity: number;
  specification?: string | null;
  status: string;
  teamCode: string | null;
  teamName: string | null;
  handlingTeamId: string | null;
  customItem: boolean;
  requestNumber: number;
  neededBy: string | null;
  remarks: string | null;
  createdAt: string;
  requesterId: string;
  requesterName: string;
  requesterEmail: string;
  requesterHasPhoto: boolean;
  inStock: number;
}
type RequestList = { items: RequestSummary[]; approverTitle: string };
interface StageCounts {
  manager: number;
  approver: number;
  changesRequested: number;
  fulfilment: number;
  held: number;
  completedRecent: number;
}
type AllRequestList = RequestList & { counts: StageCounts; scope: 'ALL' | 'APPROVED_BY_CCO' };

const itemsSummary = (r: Pick<RequestSummary, 'items'>) =>
  r.items.map((i) => `${i.quantity} × ${i.assetType}`).join(', ') || 'No items';

function Stepper({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return (
    <span className="inline-flex shrink-0 items-center rounded-lg border border-gray-300 bg-white">
      <button
        type="button"
        aria-label={`Fewer ${label}`}
        className="grid size-8 place-items-center text-gray-600 hover:text-navy-700 disabled:opacity-40"
        disabled={value <= 1}
        onClick={() => onChange(value - 1)}
      >
        −
      </button>
      <span className="w-7 text-center text-sm tabular-nums" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        aria-label={`More ${label}`}
        className="grid size-8 place-items-center text-gray-600 hover:text-navy-700 disabled:opacity-40"
        disabled={value >= 50}
        onClick={() => onChange(value + 1)}
      >
        +
      </button>
    </span>
  );
}

/* ================================================================== raising a request */

const SHOWN = 30;

/**
 * Pick item types from the list (search, filter by category) or type one in, set how many and
 * what exactly is needed, then send. Used for a new request and to edit one sent back.
 */
function RequestForm({
  initial,
  initialNeededBy = '',
  initialRemarks = '',
  submitLabel,
  compact = false,
  onSubmit,
}: {
  initial?: CartLine[];
  initialNeededBy?: string;
  initialRemarks?: string;
  submitLabel: string;
  compact?: boolean;
  onSubmit: (body: unknown) => Promise<boolean>;
}) {
  const catalog = useQuery({
    queryKey: ['request-catalog'],
    queryFn: ({ signal }) => api<{ items: CatalogItem[] }>('/requests/catalog', { signal }),
  });
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [cart, setCart] = useState<CartLine[]>(initial ?? []);
  const [neededBy, setNeededBy] = useState(initialNeededBy);
  const [remarks, setRemarks] = useState(initialRemarks);
  const [sending, setSending] = useState(false);
  const items = catalog.data?.items ?? [];
  const categories = useMemo(() => [...new Set(items.map((i) => i.categoryCode))].sort(), [items]);
  const found = searchCatalog(items, search, category);
  const typed = search.trim();
  const exact = typed ? matchCatalog(items, typed) : undefined;
  const inCart = (name: string) => cart.some((c) => c.assetType.toLowerCase() === name.toLowerCase());
  const update = (name: string, change: Partial<CartLine>) =>
    setCart(cart.map((c) => (c.assetType === name ? { ...c, ...change } : c)));
  const addListed = (item: CatalogItem) =>
    setCart(
      addToCart(cart, {
        assetType: item.assetTypeCode,
        custom: false,
        itItem: item.teamCode === 'IT',
        team: item.teamName ?? item.teamCode ?? '',
      }),
    );
  const addTyped = (itItem: boolean) => {
    setCart(addToCart(cart, { assetType: typed, custom: true, itItem, team: itItem ? 'IT' : 'Admin' }));
    setSearch('');
  };

  async function send() {
    if (!cart.length || sending) return;
    setSending(true);
    const ok = await onSubmit({
      items: cartPayload(cart),
      neededBy: neededBy || null,
      remarks: remarks.trim() || null,
    });
    setSending(false);
    if (ok && !initial) {
      setCart([]);
      setNeededBy('');
      setRemarks('');
    }
  }

  return (
    <div className={cx('grid items-start gap-5', !compact && 'lg:grid-cols-[minmax(0,1fr)_22rem]')}>
      <section className={cx(!compact && 'rounded-xl border border-gray-200 bg-white p-4 sm:p-5')}>
        <h2 className="text-sm font-semibold text-navy-900">What do you need?</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem]">
          <Field label="Search item types" htmlFor="req-search">
            <input
              id="req-search"
              type="search"
              className={inputClass}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Laptop, chair, therapy swing…"
              maxLength={100}
              autoComplete="off"
            />
          </Field>
          <Field label="Category" htmlFor="req-category">
            <Select
              label=""
              htmlFor="req-category"
              value={category}
              onChange={setCategory}
              options={[{ value: '', label: 'All categories' }, ...categories.map((c) => ({ value: c, label: c }))]}
            />
          </Field>
        </div>
        <ErrorNotice error={catalog.error} retry={() => void catalog.refetch()} />
        {typed && !exact ? (
          <div className="mt-3 rounded-lg border border-dashed border-navy-200 bg-navy-50/50 p-3">
            <p className="text-sm text-gray-800">
              Not in the list? Add <strong className="font-semibold break-words">“{typed}”</strong> as a new item.
            </p>
            <p className="mt-0.5 text-xs text-gray-500">Say whether it is an IT item, so it goes to the right team.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" className={buttonClass('secondary', 'sm')} disabled={inCart(typed)} onClick={() => addTyped(true)}>
                Add as IT item
              </button>
              <button type="button" className={buttonClass('secondary', 'sm')} disabled={inCart(typed)} onClick={() => addTyped(false)}>
                Add as non-IT item
              </button>
            </div>
          </div>
        ) : null}
        {catalog.isPending ? (
          <Loading label="Loading items…" />
        ) : found.length ? (
          <>
            <ul className="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-200">
              {found.slice(0, SHOWN).map((item) => {
                const added = inCart(item.assetTypeCode);
                return (
                  <li key={item.assetTypeCode} className="flex items-center gap-3 px-3 py-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="m-0 text-sm font-medium break-words text-gray-900">{item.assetTypeCode}</p>
                      <p className="m-0 text-xs break-words text-gray-500">
                        {item.categoryCode}
                        {item.teamName ? ` · ${item.teamName} team` : ''}
                      </p>
                    </div>
                    {/* Stock is never shown to requesters: anyone may ask for anything. */}
                    <button
                      type="button"
                      className={buttonClass(added ? 'ghost' : 'secondary', 'sm')}
                      disabled={added}
                      onClick={() => addListed(item)}
                      aria-label={added ? `${item.assetTypeCode} added` : `Add ${item.assetTypeCode}`}
                    >
                      {added ? 'Added' : 'Add'}
                    </button>
                  </li>
                );
              })}
            </ul>
            {found.length > SHOWN ? (
              <p className="mt-2 text-xs text-gray-500">
                Showing {SHOWN} of {found.length}. Search or pick a category to find more.
              </p>
            ) : null}
          </>
        ) : (
          <EmptyChart>{typed ? 'Nothing in the list matches. Add it as a new item above.' : 'No item types yet'}</EmptyChart>
        )}
      </section>

      <section className={cx('rounded-xl border border-gray-200 bg-white p-4 sm:p-5', !compact && 'lg:sticky lg:top-20')}>
        <h2 className="text-sm font-semibold text-navy-900">Your request</h2>
        {cart.length ? (
          <ul className="mt-2 divide-y divide-gray-100">
            {cart.map((line) => (
              <li key={line.assetType} className="py-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium break-words text-gray-800">{line.assetType}</p>
                    <p className="text-xs text-gray-500">
                      {line.custom ? 'New item · ' : ''}
                      {line.team ? `${line.team} team` : 'Team decided by category'}
                    </p>
                  </div>
                  <Stepper value={line.quantity} label={line.assetType} onChange={(n) => update(line.assetType, { quantity: n })} />
                  <button
                    type="button"
                    aria-label={`Remove ${line.assetType}`}
                    className="grid size-8 shrink-0 place-items-center rounded-md text-gray-400 hover:bg-gray-100 hover:text-red-700"
                    onClick={() => setCart(cart.filter((c) => c.assetType !== line.assetType))}
                  >
                    ×
                  </button>
                </div>
                <input
                  className={cx(inputClass, 'mt-2 h-9 text-sm')}
                  aria-label={`What exactly you need: ${line.assetType}`}
                  value={line.specification}
                  onChange={(e) => update(line.assetType, { specification: e.target.value })}
                  maxLength={500}
                  placeholder="Details (optional), e.g. 16 GB RAM, for editing"
                />
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-gray-500">Add items from the list, or type one in, to start.</p>
        )}
        <div className="mt-4 flex flex-col gap-3">
          <Field label="Needed by (optional)" htmlFor="req-needed">
            <DatePicker id="req-needed" value={neededBy} onChange={setNeededBy} min={toIsoDate(new Date())} />
          </Field>
          <Field label="Why you need it (optional)" htmlFor="req-remarks">
            <textarea
              id="req-remarks"
              rows={3}
              maxLength={1000}
              className={cx(inputClass, 'h-auto py-2')}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="What it is for, where it is needed"
            />
          </Field>
          <RoutePreview cart={cart} />
          <button type="button" className={cx(buttonClass(), 'w-full')} disabled={!cart.length || sending} onClick={() => void send()}>
            {sending ? 'Sending…' : `${submitLabel}${cart.length ? ` (${cart.length})` : ''}`}
          </button>
        </div>
      </section>
    </div>
  );
}

interface RouteInfo {
  manager: { name: string } | null;
  managerSkipped: string | null;
  approver: { name: string } | null;
  approverSkipped: string | null;
}

/** Before sending: who the request will go to, step by step. */
function RoutePreview({ cart }: { cart: CartLine[] }) {
  const route = useQuery({
    queryKey: ['request-route'],
    queryFn: ({ signal }) => api<RouteInfo>('/requests/route', { signal }),
    staleTime: 60_000,
  });
  const r = route.data;
  if (!r) return null;
  const it = cart.some((c) => c.itItem);
  const other = cart.some((c) => !c.itItem);
  const team = it && other ? 'IT team (IT items) and Admin team (other items)' : other ? 'Admin team' : 'IT team';
  const steps: { who: string; what: string; skipped?: boolean }[] = [
    r.managerSkipped || !r.manager
      ? { who: r.manager?.name ?? 'Reporting manager', what: r.manager ? 'Skipped' : 'Skipped: no manager recorded in Zoho', skipped: true }
      : { who: r.manager.name, what: 'Your reporting manager approves' },
    r.approverSkipped
      ? { who: r.approver?.name ?? 'Approver', what: 'Skipped: already approved', skipped: true }
      : r.approver
        ? { who: r.approver.name, what: 'Approves next' }
        : { who: 'Approver', what: 'An admin will choose who approves' },
    { who: team, what: 'Arranges and hands it over' },
  ];
  return (
    <div className="rounded-lg bg-gray-50 p-3">
      <p className="text-xs font-semibold text-gray-700">Where your request goes</p>
      <ol className="mt-2 flex flex-col gap-2">
        {steps.map((s, i) => (
          <li key={i} className="flex items-start gap-2">
            <span
              className={cx(
                'grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold',
                s.skipped ? 'bg-gray-200 text-gray-500' : 'bg-navy-700 text-white',
              )}
              aria-hidden="true"
            >
              {i + 1}
            </span>
            <span className="min-w-0">
              <span className={cx('block text-sm break-words', s.skipped ? 'text-gray-500' : 'font-medium text-gray-900')}>{s.who}</span>
              <span className="block text-xs text-gray-500">{s.what}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function NewRequest({ onSent }: { onSent: (id: string) => void }) {
  const action = useAction<{ id: string; requestNumber: number }>();
  const [message, setMessage] = useState('');
  return (
    <>
      {message ? (
        <p className={noticeClass('success')} role="status">
          {message}
        </p>
      ) : null}
      <ErrorNotice error={action.error} />
      <RequestForm
        submitLabel="Send request"
        onSubmit={async (body) => {
          const result = await action.mutateAsync({ path: '/requests', method: 'POST', body, idempotent: true }).catch(() => undefined);
          if (!result) return false;
          setMessage(`Request #${result.requestNumber} sent. You can follow it under My requests.`);
          onSent(result.id);
          return true;
        }}
      />
    </>
  );
}

/* ================================================================== lists */

function RequestCards({
  list,
  empty,
  showRequester = false,
  onOpen,
}: {
  list: RequestList | undefined;
  empty: React.ReactNode;
  showRequester?: boolean;
  onOpen: (id: string) => void;
}) {
  const { user } = useSession();
  if (!list?.items.length) return <>{empty}</>;
  return (
    <ul className="flex flex-col gap-3">
      {list.items.map((r) => (
        <li key={r.id}>
          <button
            type="button"
            onClick={() => onOpen(r.id)}
            className="block w-full rounded-xl border border-gray-200 bg-white p-4 text-left transition-colors hover:border-navy-300 focus-visible:outline-2 focus-visible:outline-navy-500 sm:p-5"
          >
            <span className="flex flex-wrap items-start justify-between gap-2">
              <span className="min-w-0">
                <span className="block text-sm font-semibold text-navy-900">Request #{r.requestNumber}</span>
                <span className="block text-sm break-words text-gray-800">{itemsSummary(r)}</span>
              </span>
              <Badge value={r.held ? 'PENDING' : stageTone[r.stage]} label={r.held ? 'Needs an admin' : r.stageLabel} />
            </span>
            <span className={cx('mt-2 block text-xs', r.held || r.waitingOnInactive ? 'text-yellow-800' : 'text-gray-600')}>
              {waitingText(r, list.approverTitle, user?.id)}
            </span>
            <span className="mt-1 block text-xs text-gray-500">
              {showRequester ? `${r.requesterName} · ` : ''}Sent {displayDate(r.submittedAt ?? r.createdAt)}
              {r.neededBy ? ` · needed by ${displayDate(r.neededBy)}` : ''}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function MyRequests({ onOpen }: { onOpen: (id: string) => void }) {
  const mine = useQuery({
    queryKey: ['my-requests'],
    queryFn: ({ signal }) => api<RequestList>('/requests/mine', { signal }),
  });
  if (mine.isPending) return <Loading label="Loading your requests…" />;
  return (
    <>
      <ErrorNotice error={mine.error} retry={() => void mine.refetch()} />
      <RequestCards list={mine.data} onOpen={onOpen} empty={<Empty title="No requests yet">Raise one from New request.</Empty>} />
    </>
  );
}

function ToApprove({ onOpen, team, teamWaiting }: { onOpen: (id: string) => void; team: boolean; teamWaiting: number }) {
  const inbox = useQuery({
    queryKey: ['request-inbox'],
    queryFn: ({ signal }) => api<RequestList & { sentBack?: RequestSummary[] }>('/requests/inbox', { signal }),
  });
  if (inbox.isPending) return <Loading label="Loading requests to approve…" />;
  const sentBack = inbox.data?.sentBack ?? [];
  return (
    <div className="flex flex-col gap-6">
      <ErrorNotice error={inbox.error} retry={() => void inbox.refetch()} />
      {inbox.data?.items.length || !teamWaiting ? (
        <RequestCards
          list={inbox.data}
          showRequester
          onOpen={onOpen}
          empty={<Empty title="Nothing to approve">Requests from people who report to you, or that need your approval, appear here.</Empty>}
        />
      ) : null}
      {team ? <TeamRequests onOpen={onOpen} part="decide" /> : null}
      {sentBack.length && inbox.data ? (
        <section aria-labelledby="req-sent-back">
          <h2 id="req-sent-back" className="mb-1 flex items-center gap-2 text-sm font-semibold text-navy-900">
            Sent back by you
            <span className="rounded-md bg-gray-100 px-1.5 py-px text-xs font-semibold text-gray-600 tabular-nums">{sentBack.length}</span>
          </h2>
          <p className="mb-2 text-xs text-gray-500">Waiting on the requester. When they reply or change it, it comes back to you here.</p>
          <RequestCards list={{ ...inbox.data, items: sentBack }} showRequester onOpen={onOpen} empty={null} />
        </section>
      ) : null}
    </div>
  );
}

/**
 * Every request at once, grouped by where it is waiting, like a dashboard: counts on top, then
 * one section per step. Super Admins see every step; the IT team sees requests once the CCO has
 * approved them.
 */
function AllRequests({ onOpen, admin }: { onOpen: (id: string) => void; admin: boolean }) {
  const all = useQuery({
    queryKey: ['requests-all', 'ALL'],
    queryFn: ({ signal }) => api<AllRequestList>('/requests/all?stage=ALL', { signal }),
  });
  if (all.isPending) return <Loading label="Loading requests…" />;
  if (!all.data) return <ErrorNotice error={all.error} retry={() => void all.refetch()} />;
  const { items, counts: n, approverTitle: title } = all.data;
  const monthAgo = Date.now() - 30 * 24 * 3600 * 1000;
  const pick = (test: (r: RequestSummary) => boolean) => ({ ...all.data!, items: items.filter(test) });
  const groups = [
    ...(admin
      ? [
          { key: 'held', title: 'Needs an admin', note: 'Nobody can approve these yet. Open one to reassign it.', list: pick((r) => r.held) },
          { key: 'manager', title: 'With reporting manager', list: pick((r) => r.stage === 'MANAGER' && !r.held) },
          { key: 'approver', title: `With ${title}`, list: pick((r) => r.stage === 'APPROVER' && !r.held) },
          { key: 'changes', title: 'Sent back to the requester', list: pick((r) => r.stage === 'CHANGES_REQUESTED') },
        ]
      : []),
    { key: 'team', title: 'With the team to hand over', list: pick((r) => r.stage === 'FULFILMENT') },
    {
      key: 'closed',
      title: 'Closed in the last 30 days',
      list: pick((r) => ['COMPLETED', 'REJECTED', 'CANCELLED'].includes(r.stage) && !!r.closedAt && Date.parse(r.closedAt) >= monthAgo),
    },
  ].filter((g) => g.list.items.length);
  return (
    <div className="flex flex-col gap-6">
      <div className={cx('grid grid-cols-2 gap-3', admin ? 'max-md:[&>:last-child]:col-span-2 md:grid-cols-5' : 'max-w-xl')}>
        {admin ? (
          <>
            <StatTile label="With reporting manager" value={n.manager} detail={n.manager ? 'Waiting to approve' : 'All clear'} />
            <StatTile label={`With ${title}`} value={n.approver} detail={n.approver ? 'Waiting to approve' : 'All clear'} />
            <StatTile label="Needs an admin" value={n.held} detail={n.held ? 'Nobody can approve yet' : 'All clear'} />
          </>
        ) : null}
        <StatTile label="With the team" value={n.fulfilment} detail={n.fulfilment ? 'To hand over' : 'All clear'} />
        <StatTile label="Completed" value={n.completedRecent} detail="Last 30 days" />
      </div>
      {!admin ? <p className="-mt-3 text-xs text-gray-500">Requests appear here once the {title} has approved them.</p> : null}
      {groups.length ? null : <Empty title="No requests to show" />}
      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`req-group-${g.key}`}>
          <h2 id={`req-group-${g.key}`} className="mb-2 flex items-center gap-2 text-sm font-semibold text-navy-900">
            {g.title}
            <span className="rounded-md bg-gray-100 px-1.5 py-px text-xs font-semibold text-gray-600 tabular-nums">{g.list.items.length}</span>
          </h2>
          {'note' in g && g.note ? <p className="mb-2 text-xs text-gray-500">{g.note}</p> : null}
          <RequestCards
            list={g.list}
            showRequester
            onOpen={onOpen}
            empty={<p className="text-sm text-gray-500">None right now.</p>}
          />
        </section>
      ))}
    </div>
  );
}

/* ================================================================== one request */

function StepTracker({ request }: { request: RequestDetail }) {
  const steps = stepsFor(request);
  const style: Record<string, string> = {
    done: 'bg-navy-700 text-white',
    current: 'bg-yellow-500 text-navy-950',
    skipped: 'bg-gray-200 text-gray-500',
    pending: 'bg-white text-gray-400 ring-1 ring-gray-300',
    stopped: 'bg-red-600 text-white',
  };
  const word: Record<string, string> = {
    done: 'Done',
    current: 'Now',
    skipped: 'Skipped',
    pending: 'Next',
    stopped: request.stage === 'REJECTED' ? 'Not approved' : 'Sent back',
  };
  return (
    <ol className="grid grid-cols-4" aria-label="Approval steps">
      {steps.map((s, i) => (
        <li key={s.key} className="relative flex min-w-0 flex-col items-center px-1 text-center">
          {/* The line joining this step to the next, through the middle of the circles. */}
          {i < steps.length - 1 ? (
            <span aria-hidden="true" className={cx('absolute top-3.5 left-1/2 h-px w-full', s.state === 'done' ? 'bg-navy-700' : 'bg-gray-200')} />
          ) : null}
          <span className={cx('relative grid size-7 place-items-center rounded-full text-xs font-semibold', style[s.state])} aria-hidden="true">
            {s.state === 'done' ? '✓' : s.state === 'stopped' ? '!' : i + 1}
          </span>
          <span className="mt-1 max-w-full truncate text-[11px] leading-tight font-medium whitespace-nowrap text-gray-800">{s.label}</span>
          <span className="max-w-full truncate text-[11px] leading-tight whitespace-nowrap text-gray-500">{word[s.state]}</span>
        </li>
      ))}
    </ol>
  );
}

function History({ events }: { events: RequestEvent[] }) {
  return (
    <ol>
      {events.map((e, i) => (
        <li key={e.id} className="relative flex gap-3 pb-4 last:pb-0">
          {/* A line from this person to the next event, under the picture. */}
          {i < events.length - 1 ? <span aria-hidden="true" className="absolute top-7 bottom-1 left-3 w-px bg-gray-200" /> : null}
          <span className="shrink-0">
            {e.actor ? (
              <Avatar userId={e.actor.id} name={e.actor.name} hasPhoto={e.actor.hasPhoto} size={24} />
            ) : (
              <span className="grid size-6 place-items-center rounded-full bg-gray-100" aria-hidden="true">
                <span className="size-2 rounded-full bg-gray-400" />
              </span>
            )}
          </span>
          <div className="min-w-0 flex-1">
          <p className="m-0 text-sm leading-6 font-medium text-gray-900">{eventTitle(e)}</p>
          <p className="m-0 text-xs leading-5 text-gray-500">
            {e.actor ? `${e.actor.name} · ` : ''}
            {e.actedAsLabel ?? e.actedAs.toLowerCase()} ·{' '}
            <time dateTime={e.createdAt}>{displayDate(e.createdAt, true)}</time>
          </p>
          {e.comment ? (
            <p className="mt-1.5 mb-0 rounded-lg bg-gray-50 px-3 py-2 text-sm whitespace-pre-wrap break-words text-gray-700">{e.comment}</p>
          ) : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function useApproverSearch(enabled: boolean) {
  const [search, setSearch] = useState('');
  const people = useQuery({
    queryKey: ['request-approver-people', search],
    queryFn: ({ signal }) =>
      api<{ items: AssignablePerson[] }>(`/requests/settings/people?q=${encodeURIComponent(search)}`, { signal }),
    enabled,
  });
  return { search, setSearch, people: people.data?.items ?? [], loading: people.isFetching };
}

function ReassignBox({ request, onDone }: { request: RequestDetail; onDone: () => void }) {
  const act = useAction();
  const finder = useApproverSearch(true);
  const [person, setPerson] = useState<AssignablePerson | undefined>();
  const [why, setWhy] = useState('');
  return (
    <div className="rounded-lg border border-gray-200 p-3">
      <h3 className="text-sm font-semibold text-navy-900">Reassign this step</h3>
      <p className="mt-0.5 text-xs text-gray-500">For example when the approver is on leave or has left.</p>
      <ErrorNotice error={act.error} />
      <div className="mt-2 flex flex-col gap-2">
        <PersonPicker
          label="Give it to"
          people={finder.people.filter((p) => p.id !== request.requesterId)}
          loading={finder.loading}
          search={finder.search}
          onSearch={finder.setSearch}
          selected={person}
          onSelect={setPerson}
        />
        <input
          className={inputClass}
          aria-label="Why it is reassigned"
          placeholder="Why (required)"
          value={why}
          maxLength={2000}
          onChange={(e) => setWhy(e.target.value)}
        />
        <button
          type="button"
          className={cx(buttonClass('secondary'), 'self-start')}
          disabled={!person || !why.trim() || act.isPending}
          onClick={() =>
            void act
              .mutateAsync({ path: `/requests/${request.id}/reassign`, method: 'POST', body: { userId: person!.id, comment: why.trim() } })
              .then(() => {
                setPerson(undefined);
                setWhy('');
                onDone();
              }, () => undefined)
          }
        >
          {act.isPending ? 'Reassigning…' : 'Reassign'}
        </button>
      </div>
    </div>
  );
}

function RequestDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const detail = useQuery({
    queryKey: ['request', id],
    queryFn: ({ signal }) => api<RequestDetail>(`/requests/${id}`, { signal }),
  });
  const act = useAction();
  const { user } = useSession();
  const [askConfirm, confirmDialog] = useConfirmDialog();
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState('');
  const [comment, setComment] = useState('');
  const [editing, setEditing] = useState(false);
  const r = detail.data;
  // The requester's reply to a request sent back for changes sends it on again (see the API).
  const replyResends = !!r?.can.resubmit;
  const refresh = () => void detail.refetch();

  async function decide(action: 'APPROVE' | 'SEND_BACK' | 'REJECT') {
    if (!r) return;
    if (action !== 'APPROVE' && !note.trim()) {
      setNoteError(action === 'REJECT' ? 'Say why it is not approved.' : 'Say what needs to change.');
      return;
    }
    if (action === 'REJECT') {
      const sure = await askConfirm({
        title: `Not approve request #${r.requestNumber}?`,
        message: 'The request closes and the requester is told why.',
        confirmLabel: 'Not approve',
        danger: true,
      });
      if (!sure) return;
    }
    setNoteError('');
    await act
      .mutateAsync({ path: `/requests/${r.id}/actions`, method: 'POST', body: { action, comment: note.trim() } })
      .then(() => {
        setNote('');
        refresh();
      }, () => undefined);
  }

  return (
    <Drawer
      open
      title={r ? `Request #${r.requestNumber}` : 'Request'}
      description={r ? `${r.requesterName}${r.requesterDesignation ? ` · ${r.requesterDesignation}` : ''}` : undefined}
      onClose={onClose}
      footer={
        <>
          {r?.can.cancel ? (
            <button
              type="button"
              className={buttonClass('ghost')}
              disabled={act.isPending}
              onClick={async () => {
                const sure = await askConfirm({
                  title: `Cancel request #${r.requestNumber}?`,
                  message: 'Whoever it is waiting on will be told it is no longer needed.',
                  confirmLabel: 'Cancel request',
                  cancelLabel: 'Keep request',
                  danger: true,
                });
                if (sure)
                  void act.mutateAsync({ path: `/requests/${r.id}/cancel`, method: 'POST', body: {} }).then(refresh, () => undefined);
              }}
            >
              Cancel request
            </button>
          ) : null}
          <button type="button" className={buttonClass('secondary')} onClick={onClose}>
            Close
          </button>
        </>
      }
    >
      {confirmDialog}
      <ErrorNotice error={detail.error} retry={refresh} />
      {!r ? (
        detail.isPending ? <Loading label="Loading request…" /> : null
      ) : (
        <div className="flex flex-col gap-5">
          <ErrorNotice error={act.error} />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge value={r.held ? 'PENDING' : stageTone[r.stage]} label={r.held ? 'Needs an admin' : r.stageLabel} />
              <span className="text-xs text-gray-500">Sent {displayDate(r.submittedAt ?? r.createdAt, true)}</span>
            </div>
            <p className="mt-2 text-sm font-medium text-gray-900">{waitingText(r, r.approverTitle, user?.id)}</p>
            {r.heldNote ? <p className={cx(noticeClass('warning'), 'mt-2 mb-0')}>{r.heldNote}</p> : null}
          </div>
          <StepTracker request={r} />

          <section>
            <h3 className="text-sm font-semibold text-navy-900">Items</h3>
            <ul className="mt-1 divide-y divide-gray-100">
              {r.items.map((i) => (
                <li key={i.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 py-2.5">
                  <span className="min-w-0 flex-1 text-sm text-gray-900">
                    <span className="tabular-nums text-gray-500">{i.quantity} × </span>
                    {i.assetType}
                    <span className="block text-xs text-gray-500">
                      {i.custom ? 'New item · ' : `${i.category} · `}
                      {i.teamName ? `${i.teamName} team` : 'No team'}
                    </span>
                    {i.specification ? <span className="block text-xs break-words text-gray-600">{i.specification}</span> : null}
                    {i.decisionNote && (i.status === 'REJECTED' || i.status === 'APPROVED') ? (
                      <span className="block text-xs break-words text-gray-500">“{i.decisionNote}”</span>
                    ) : null}
                  </span>
                  <Badge value={lineTone[i.status]} label={lineLabel[i.status]} />
                </li>
              ))}
            </ul>
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
              <dt className="text-gray-500">Needed by</dt>
              <dd className="text-gray-800">{r.neededBy ? displayDate(r.neededBy) : 'No date given'}</dd>
              <dt className="text-gray-500">Manager</dt>
              <dd className="text-gray-800">
                {r.manager ? `${r.manager.name}${r.manager.active ? '' : ' (has left)'}` : 'None recorded in Zoho'}
              </dd>
              {r.remarks ? (
                <>
                  <dt className="text-gray-500">Why</dt>
                  <dd className="break-words text-gray-800">{r.remarks}</dd>
                </>
              ) : null}
            </dl>
          </section>

          {r.can.decide ? (
            <section className="rounded-lg border border-navy-100 bg-navy-50/50 p-3">
              <h3 className="text-sm font-semibold text-navy-900">Your decision as {r.myRole.label}</h3>
              <label htmlFor="req-decision-note" className="mt-2 block text-xs font-medium text-gray-700">
                Comment (needed to send back or not approve)
              </label>
              <textarea
                id="req-decision-note"
                rows={2}
                maxLength={2000}
                className={cx(inputClass, 'mt-1 h-auto bg-white py-2')}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              {noteError ? <p className="mt-1 text-xs text-red-700">{noteError}</p> : null}
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" className={buttonClass()} disabled={act.isPending} onClick={() => void decide('APPROVE')}>
                  Approve
                </button>
                <button type="button" className={buttonClass('secondary')} disabled={act.isPending} onClick={() => void decide('SEND_BACK')}>
                  Send back
                </button>
                <button type="button" className={buttonClass('secondary')} disabled={act.isPending} onClick={() => void decide('REJECT')}>
                  Not approve
                </button>
              </div>
            </section>
          ) : null}

          {r.can.resubmit ? (
            <section className="rounded-lg border border-yellow-200 bg-yellow-50/60 p-3">
              <h3 className="text-sm font-semibold text-navy-900">Sent back to you</h3>
              <p className="mt-0.5 text-xs text-gray-600">Answer in the reply box below, or change the items and send it again.</p>
              {editing ? (
                <div className="mt-3">
                  <RequestForm
                    compact
                    initial={cartFromLines(r.items)}
                    initialNeededBy={r.neededBy ?? ''}
                    initialRemarks={r.remarks ?? ''}
                    submitLabel="Send again"
                    onSubmit={async (body) => {
                      const ok = await act.mutateAsync({ path: `/requests/${r.id}`, method: 'PUT', body }).then(() => true, () => false);
                      if (ok) {
                        setEditing(false);
                        refresh();
                      }
                      return ok;
                    }}
                  />
                </div>
              ) : (
                <button type="button" className={cx(buttonClass('secondary', 'sm'), 'mt-2')} onClick={() => setEditing(true)}>
                  Edit and send again
                </button>
              )}
            </section>
          ) : null}

          {r.can.reassign ? <ReassignBox request={r} onDone={refresh} /> : null}

          <section>
            <h3 className="mb-3 text-sm font-semibold text-navy-900">History</h3>
            <History events={r.events} />
          </section>

          <section>
            <label htmlFor="req-comment" className="text-sm font-semibold text-navy-900">
              {replyResends ? 'Reply to your manager' : 'Add a comment'}
            </label>
            {replyResends ? (
              <p className="mt-0.5 text-xs text-gray-500">
                Answer their question here and the request goes back to them to approve. To change the items instead, use
                Edit and send again.
              </p>
            ) : null}
            <textarea
              id="req-comment"
              rows={2}
              maxLength={2000}
              className={cx(inputClass, 'mt-1.5 h-auto py-2')}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={replyResends ? 'Your answer' : `Commenting as ${r.myRole.label}`}
            />
            <button
              type="button"
              className={cx(buttonClass('secondary', 'sm'), 'mt-2')}
              disabled={!comment.trim() || act.isPending}
              onClick={() =>
                void act
                  .mutateAsync({ path: `/requests/${r.id}/comments`, method: 'POST', body: { comment: comment.trim() } })
                  .then(() => {
                    setComment('');
                    refresh();
                  }, () => undefined)
              }
            >
              {replyResends ? 'Reply and send back' : 'Add comment'}
            </button>
          </section>
        </div>
      )}
    </Drawer>
  );
}

/* ================================================================== the team hands over */

/**
 * Hand over an approved request line in one go: pick in-store assets of the requested type,
 * assign each to the requester (they get the usual custody notice to confirm), then close the line.
 */
function HandOverDrawer({ line, onClose, onDone }: { line: QueueLine; onClose: () => void; onDone: () => void }) {
  const stock = useQuery({
    queryKey: ['handover-stock', line.assetTypeCode],
    queryFn: ({ signal }) =>
      api<{ items: Asset[] }>(
        `/assets?status=${encodeURIComponent('In Store,Ready to Assign')}&assetType=${encodeURIComponent(line.assetTypeCode)}&limit=50`,
        { signal },
      ),
    enabled: !line.customItem,
  });
  const act = useAction();
  const [askConfirm, confirmDialog] = useConfirmDialog();
  const [picked, setPicked] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [progress, setProgress] = useState('');
  // Already assigned in this drawer: kept, so trying again after an error finishes the same request.
  const [assigned, setAssigned] = useState<string[]>([]);
  const available = (stock.data?.items ?? []).filter((a) => !a.currentAssignment && !assigned.includes(a.id));
  const wanted = Math.min(line.quantity - assigned.length, available.length);
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < wanted ? [...p, id] : p));

  async function handOver() {
    const assets = available.filter((a) => picked.includes(a.id));
    const done = [...assigned];
    for (const asset of assets) {
      setProgress(`Assigning ${asset.assetCode}…`);
      const ok = await act
        .mutateAsync({
          path: `/assets/${asset.id}/assignments`,
          body: { userId: line.requesterId, note: note.trim() || `Request #${line.requestNumber}` },
          version: asset.version,
          idempotent: true,
        })
        .then(() => true, () => false);
      if (!ok) {
        setProgress(done.length ? `${done.length} assigned before the error. Fix the problem and try the rest again.` : '');
        return;
      }
      done.push(asset.id);
      setAssigned([...done]);
      setPicked((p) => p.filter((x) => x !== asset.id));
    }
    setProgress('Closing the request…');
    const closed = await act
      .mutateAsync({ path: `/requests/items/${line.id}/fulfil`, method: 'POST', body: { assetIds: done } })
      .then(() => true, () => false);
    if (closed) onDone();
    else setProgress('Assets are assigned, but the request could not be closed. Try again.');
  }

  return (
    <Drawer
      open
      title={`Hand over ${line.quantity} × ${line.assetTypeCode}`}
      description={`Request #${line.requestNumber} for ${line.requesterName}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className={buttonClass('secondary')} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={buttonClass()}
            disabled={act.isPending || picked.length !== wanted || !(picked.length || assigned.length)}
            onClick={() => void handOver()}
          >
            {act.isPending ? 'Handing over…' : assigned.length && !picked.length ? 'Close the request' : `Hand over ${picked.length || ''}`.trim()}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <ErrorNotice error={act.error} />
        {progress ? (
          <p className="rounded-lg bg-navy-50 px-3 py-2 text-sm text-navy-900" role="status">
            {progress}
          </p>
        ) : null}
        <p className="text-sm text-gray-600">
          Choose {line.quantity === 1 ? 'the asset' : `up to ${line.quantity} assets`} to give. Each is assigned to{' '}
          {line.requesterName}, who confirms receipt on My assets.
        </p>
        {line.customItem ? (
          <div className="rounded-lg bg-yellow-50 p-3 text-sm text-yellow-900">
            <p className="font-medium">A typed-in item, not from the list.</p>
            <p className="mt-0.5">Assign it from the asset page if it is tracked, then close the line below.</p>
          </div>
        ) : stock.isPending ? (
          <Loading label="Checking the store…" />
        ) : available.length ? (
          <ul className="flex flex-col gap-2">
            {available.map((a) => {
              const on = picked.includes(a.id);
              return (
                <li key={a.id}>
                  <label
                    className={cx(
                      'flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5',
                      on ? 'border-navy-300 bg-navy-50' : 'border-gray-200 hover:bg-gray-50',
                    )}
                  >
                    <Checkbox checked={on} onChange={() => toggle(a.id)} ariaLabel={`Select ${a.assetCode}`} />
                    <AssetPicture assetId={a.id} size={36} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium text-navy-700">{a.assetCode}</span>
                      <span className="block truncate text-xs text-gray-500">
                        {a.description}
                        {a.serialNumber ? ` · ${a.serialNumber}` : ''}
                      </span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="rounded-lg bg-yellow-50 p-3 text-sm text-yellow-900">
            <p className="font-medium">None in store.</p>
            <p className="mt-0.5">This item has to be bought or received into the store first. It stays here as “To buy” until then.</p>
          </div>
        )}
        {available.length && available.length < line.quantity ? (
          <p className="text-xs text-yellow-800">Only {available.length} in store. Hand these over now; the line closes for what you give.</p>
        ) : null}
        <Field label="Handover note (optional)" htmlFor="handover-note">
          <input
            id="handover-note"
            className={inputClass}
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
            placeholder={`Request #${line.requestNumber}`}
          />
        </Field>
        {confirmDialog}
        <button
          type="button"
          className="self-start text-xs text-gray-500 no-underline hover:text-navy-500"
          disabled={act.isPending}
          onClick={async () => {
            const sure = await askConfirm({
              title: 'Close this line without assigning an asset?',
              message: 'For example a consumable, or an item that is not tracked as an asset.',
              confirmLabel: 'Close line',
            });
            if (!sure) return;
            void act.mutateAsync({ path: `/requests/items/${line.id}/fulfil`, method: 'POST', body: {} }).then(onDone, () => undefined);
          }}
        >
          Close without assigning an asset
        </button>
      </div>
    </Drawer>
  );
}

type TeamQueue = { toDecide: (QueueLine | { kind: 'APPROVAL' })[]; toFulfil: QueueLine[] };
const decidableLines = (queue: TeamQueue | undefined) =>
  (queue?.toDecide ?? []).filter((l): l is QueueLine => 'id' in l && l.kind === 'LINE');

/** The team's request lines: `decide` = older ones waiting for the team lead, `fulfil` = approved, to hand over. */
function TeamRequests({ onOpen, part }: { onOpen: (id: string) => void; part: 'decide' | 'fulfil' }) {
  const queue = useQuery({
    queryKey: ['request-queue'],
    queryFn: ({ signal }) => api<TeamQueue>('/requests/queue', { signal }),
  });
  const act = useAction();
  const { user } = useSession();
  const [handing, setHanding] = useState<QueueLine | null>(null);
  const [askReason, reasonDialog] = useReasonDialog();
  const refresh = () => void queue.refetch();
  const isLead = (teamId: string | null) =>
    !!teamId && (user?.teams ?? []).some((t) => t.teamId === teamId && t.level === 'LEAD');
  const superAdmin = user?.roles.includes('SUPER_ADMIN') ?? false;
  const decide = async (line: QueueLine, decision: 'APPROVE' | 'REJECT') => {
    const reason = await askReason(
      decision === 'APPROVE'
        ? { title: `Approve ${line.quantity} × ${line.assetTypeCode}?`, message: `Request #${line.requestNumber}`, label: 'Note', initial: 'Approved', confirmLabel: 'Approve' }
        : {
            title: `Cannot give ${line.quantity} × ${line.assetTypeCode}?`,
            message: `Request #${line.requestNumber}. The requester is told why.`,
            label: 'Why can it not be given?',
            confirmLabel: 'Decline item',
            danger: true,
          },
    );
    if (!reason) return;
    void act
      .mutateAsync({ path: `/requests/items/${line.id}/decision`, method: 'POST', body: { decision, reason } })
      .then(refresh, () => undefined);
  };
  const row = (line: QueueLine, actions: React.ReactNode) => (
    <li key={line.id} className="grid gap-3 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-sm font-medium break-words text-gray-900">
            {line.quantity} × {line.assetTypeCode}
          </span>
          <button type="button" className="text-xs text-navy-700 font-medium no-underline hover:text-navy-500" onClick={() => onOpen(line.requestId)}>
            Request #{line.requestNumber}
          </button>
          <span className="text-xs text-gray-500">{line.neededBy ? `needed by ${displayDate(line.neededBy)}` : ''}</span>
        </div>
        {line.specification ? (
          <p className="mt-1 text-sm break-words text-gray-700">
            <span className="text-xs text-gray-500">Details: </span>
            {line.specification}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
          <PersonChip userId={line.requesterId} name={line.requesterName} hasPhoto={line.requesterHasPhoto} email={line.requesterEmail} size={24} />
          {line.customItem ? (
            <Badge value="OPEN" label="New item" />
          ) : line.inStock > 0 ? (
            <Badge value="In Stock" label={`${line.inStock} in store`} />
          ) : (
            <Badge value="Out of stock" label={line.status === 'APPROVED' ? 'To buy' : 'Out of stock'} />
          )}
        </div>
        {line.remarks ? <p className="mt-2 text-sm break-words text-gray-600">{line.remarks}</p> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">{actions}</div>
    </li>
  );
  const toDecide = decidableLines(queue.data);
  if (part === 'decide' && !toDecide.length && !queue.error) return null;
  if (queue.isPending) return <Loading label="Loading team requests…" />;
  const toFulfil = queue.data?.toFulfil ?? [];
  return (
    <div className="flex flex-col gap-6">
      {reasonDialog}
      <ErrorNotice error={queue.error ?? act.error} />
      {part === 'fulfil' ? (
      <Panel title={`Approved, to hand over${toFulfil.length ? ` · ${toFulfil.length}` : ''}`}>
        {toFulfil.length ? (
          <ul className="divide-y divide-gray-100">
            {toFulfil.map((line) =>
              row(
                line,
                <>
                  <button
                    type="button"
                    className={buttonClass(line.inStock > 0 ? 'primary' : 'secondary', 'sm')}
                    onClick={() => setHanding(line)}
                  >
                    Hand over
                  </button>
                  {isLead(line.handlingTeamId) || superAdmin ? (
                    <button type="button" className={buttonClass('ghost', 'sm')} disabled={act.isPending} onClick={() => void decide(line, 'REJECT')}>
                      Decline
                    </button>
                  ) : null}
                </>,
              ),
            )}
          </ul>
        ) : (
          <EmptyChart>Nothing approved is waiting to be handed over</EmptyChart>
        )}
        <p className="mt-3 text-xs text-gray-500">
          Items reach you after the reporting manager and the named approver have approved. Hand over picks an asset from the
          store, assigns it to the requester and closes the line. Items marked To buy need to be purchased first.
        </p>
      </Panel>
      ) : null}
      {part === 'decide' && toDecide.length ? (
        <Panel title={`Items waiting for the team lead · ${toDecide.length}`}>
          <ul className="divide-y divide-gray-100">
            {toDecide.map((line) =>
              row(
                line,
                line.requesterId === user?.id ? (
                  <span className="text-xs text-gray-400">Your own request</span>
                ) : (
                  <>
                    <button type="button" className={buttonClass('primary', 'sm')} disabled={act.isPending} onClick={() => void decide(line, 'APPROVE')}>
                      Approve
                    </button>
                    <button type="button" className={buttonClass('secondary', 'sm')} disabled={act.isPending} onClick={() => void decide(line, 'REJECT')}>
                      Decline
                    </button>
                  </>
                ),
              ),
            )}
          </ul>
        </Panel>
      ) : null}
      {handing ? (
        <HandOverDrawer
          line={handing}
          onClose={() => setHanding(null)}
          onDone={() => {
            setHanding(null);
            refresh();
          }}
        />
      ) : null}
    </div>
  );
}

/* ================================================================== settings */

interface RequestSettings {
  approverTitle: string;
  approver: { id: string; displayName: string; email: string; active: boolean; hasPhoto: boolean } | null;
  updatedAt: string | null;
  heldCount: number;
  approverEmail?: { enabled: boolean; reachable: boolean };
}

function ApprovalSettings({ onShowHeld }: { onShowHeld: () => void }) {
  const settings = useQuery({
    queryKey: ['request-settings'],
    queryFn: ({ signal }) => api<RequestSettings>('/requests/settings', { signal }),
  });
  if (settings.isPending) return <Loading label="Loading settings…" />;
  if (!settings.data) return <ErrorNotice error={settings.error} retry={() => void settings.refetch()} />;
  return <ApprovalSettingsForm key={settings.data.updatedAt ?? 'new'} current={settings.data} onShowHeld={onShowHeld} />;
}

function ApprovalSettingsForm({ current, onShowHeld }: { current: RequestSettings; onShowHeld: () => void }) {
  const save = useAction<RequestSettings & { moved: number }>();
  const finder = useApproverSearch(true);
  // The title (e.g. CCO) is kept as it is; only the person is chosen here.
  const title = current.approverTitle;
  const [person, setPerson] = useState<AssignablePerson | undefined>(
    current.approver
      ? {
          id: current.approver.id,
          displayName: current.approver.displayName,
          email: current.approver.email,
          employeeCode: null,
          designation: null,
          department: null,
          state: 'ACTIVE',
          hasPhoto: current.approver.hasPhoto,
        }
      : undefined,
  );
  const [message, setMessage] = useState('');
  const changed = (person?.id ?? null) !== (current.approver?.id ?? null) || title.trim() !== current.approverTitle;
  return (
    <div className="max-w-3xl">
      <Panel title="Approver after the reporting manager">
        <p className="text-sm text-gray-600">
          After the reporting manager, every request goes to this person before the IT or Admin team. Choose a person, not a role:
          if they leave, choose someone else here and their waiting requests move across.
        </p>
        {message ? (
          <p className={cx(noticeClass('success'), 'mt-3')} role="status">
            {message}
          </p>
        ) : null}
        <ErrorNotice error={save.error} />
        {current.approver && !current.approver.active ? (
          <p className={cx(noticeClass('warning'), 'mt-3')}>
            {current.approver.displayName} has left IAC or their account is switched off. Choose someone else.
          </p>
        ) : null}
        <div className="mt-4 flex max-w-xl flex-col gap-4">
          <PersonPicker
            label="Approver"
            people={finder.people}
            loading={finder.loading}
            search={finder.search}
            onSearch={finder.setSearch}
            selected={person}
            onSelect={setPerson}
          />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={buttonClass()}
              disabled={!changed || !title.trim() || save.isPending}
              onClick={() =>
                void save
                  .mutateAsync({ path: '/requests/settings', method: 'PUT', body: { approverId: person?.id ?? null, approverTitle: title.trim() } })
                  .then(
                    (r) => setMessage(r.moved ? `Saved. ${r.moved} waiting request${r.moved === 1 ? '' : 's'} moved to the new approver.` : 'Saved.'),
                    () => undefined,
                  )
              }
            >
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-gray-900">
              Email to the approver:{' '}
              <span className={current.approverEmail?.enabled ? 'text-sky-700' : 'text-gray-500'}>
                {current.approverEmail?.enabled ? 'On' : 'Off'}
              </span>
            </p>
            <p className="text-xs text-gray-500">
              {current.approverEmail?.enabled
                ? current.approverEmail.reachable || !current.approver
                  ? 'Sent each time a request reaches the approver.'
                  : 'This person has no email address the portal can send to yet.'
                : 'Turn on “Request reaches the approver (step 2)” on the Emails page so the approver is told about each request.'}
            </p>
          </div>
          <Link to="/admin/emails" className={cx(buttonClass('secondary', 'sm'), 'max-[650px]:min-h-[44px]')}>
            Open Emails
          </Link>
        </div>
        {current.heldCount ? (
          <p className={cx(noticeClass('warning'), 'mt-5 mb-0')}>
            <strong>{current.heldCount} waiting for an admin</strong>
            Nobody can approve these yet.{' '}
            <button type="button" className="font-medium no-underline hover:text-navy-500" onClick={onShowHeld}>
              Show them
            </button>
          </p>
        ) : null}
      </Panel>
    </div>
  );
}

/* ================================================================== page */

type Tab = 'new' | 'mine' | 'approve' | 'team' | 'all' | 'settings';

/** Requests: raise one, follow your own, approve others', hand over (teams), and admin settings. */
export function Requests() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const admin = can(user, 'system.admin');
  const team = (user?.teams?.length ?? 0) > 0 || (user?.roles.includes('SUPER_ADMIN') ?? false);
  // The IT team arranges requests: it follows every request once the CCO has approved it.
  const itTeam = (user?.teams ?? []).some((t) => t.teamCode === 'IT');
  const inbox = useQuery({
    queryKey: ['request-inbox'],
    queryFn: ({ signal }) => api<RequestList>('/requests/inbox', { signal }),
  });
  // Older items the team lead decides sit in the same list, so every decision is in one place.
  const queue = useQuery({
    queryKey: ['request-queue'],
    enabled: team,
    queryFn: ({ signal }) => api<TeamQueue>('/requests/queue', { signal }),
  });
  const teamWaiting = decidableLines(queue.data).length;
  const waiting = (inbox.data?.items.length ?? 0) + teamWaiting;
  const tabs: { key: Tab; label: string; badge?: number }[] = [
    { key: 'new', label: 'New request' },
    { key: 'mine', label: 'My requests' },
    { key: 'approve', label: 'To approve', badge: waiting || undefined },
    ...(team ? [{ key: 'team' as const, label: 'Team requests' }] : []),
    ...(admin || itTeam ? [{ key: 'all' as const, label: 'All requests' }] : []),
    ...(admin ? [{ key: 'settings' as const, label: 'Settings' }] : []),
  ];
  const open = params.get('open');
  const asked = params.get('tab') as Tab | null;
  const tab: Tab = asked && tabs.some((t) => t.key === asked) ? asked : open ? 'mine' : 'new';
  const go = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(next)) {
      if (v === null) p.delete(k);
      else p.set(k, v);
    }
    setParams(p, { replace: true });
  };
  const openRequest = (id: string) => go({ open: id });
  return (
    <>
      <PageTitle
        eyebrow="My workspace"
        title="Requests"
        description="Ask for equipment you need and follow it until it is handed over."
      />
      <div className="mb-5 flex flex-col">
        <SectionTabs sections={tabs} value={tab} onChange={(key) => go({ tab: key })} />
      </div>
      {/* Switching sections replays the page's opening animation, as on the dashboards. */}
      <PageReveal revealKey={tab} onMount={false}>
        <div>
          {tab === 'new' ? <NewRequest onSent={() => undefined} /> : null}
          {tab === 'mine' ? <MyRequests onOpen={openRequest} /> : null}
          {tab === 'approve' ? <ToApprove onOpen={openRequest} team={team} teamWaiting={teamWaiting} /> : null}
          {tab === 'team' ? <TeamRequests onOpen={openRequest} part="fulfil" /> : null}
          {tab === 'all' ? (
            <AllRequests onOpen={openRequest} admin={admin} />
          ) : null}
          {tab === 'settings' ? <ApprovalSettings onShowHeld={() => go({ tab: 'all' })} /> : null}
        </div>
      </PageReveal>
      {open ? <RequestDrawer key={open} id={open} onClose={() => go({ open: null })} /> : null}
    </>
  );
}

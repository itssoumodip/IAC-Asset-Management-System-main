import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction, usePages } from '../hooks';
import { can, hasRole, isStaff, useSession } from '../session';
import type { Asset, Ticket, TimelineEvent } from '../types';
import { fetchAllPages } from '../transfer-files';
import { TICKET_LIMITS, preparePhoto } from '../photo-prepare';
import { BulkTransfer, ExportRecords, FormTransfer } from './DataTransfer';
import { FoldedCharts } from './charts';
import { SupportInsights } from './SupportInsights';
import {
  ColumnFilter,
  FilterChips,
  FiltersButton,
  fromList,
  toList,
  type FilterGroup,
} from './ColumnFilter';
import {
  useReferences,
  ReferenceSelect,
  ReferenceBadge,
  referenceLabel,
  referenceOptions,
} from './References';
import {
  Empty,
  ErrorNotice,
  Field,
  Loading,
  LoadMore,
  PageTitle,
  Panel,
  Timeline,
  displayDate,
  Select,
  buttonClass,
  noticeClass,
  cx,
  inputClass,
  tableWrapClass,
  linkClass,
  actionsClass,
  backLinkClass,
  tableClass,
  formStackClass,
  useRowOpen,
} from './ui';
const ticketExportColumns = [
  'ticketNumber',
  'subject',
  'description',
  'category',
  'priority',
  'status',
  'assetId',
  'ownerId',
  'createdAt',
  'updatedAt',
  'resolution',
];
function ticketExportRow(ticket: Ticket) {
  return Object.fromEntries(
    ticketExportColumns.map((key) => [key, ticket[key as keyof Ticket] ?? '']),
  );
}
export function TicketList() {
  const openRow = useRowOpen();
  const refs = useReferences();
  const { user } = useSession();
  const staff = isStaff(user);
  const deskView = staff || can(user, 'report.view');
  const teams = refs.data?.teams ?? [];
  const teamName = (id?: string) => teams.find((t) => t.id === id)?.name ?? '';
  const [params, setParams] = useSearchParams();
  const notice = (useLocation().state as { notice?: string } | null)?.notice;
  // Column filters: one value or several, comma-separated, sent to the server (the list loads
  // in pages, so filtering in the browser would miss tickets not loaded yet).
  const status = params.get('status') ?? '';
  const priority = params.get('priority') ?? '';
  const teamId = params.get('teamId') ?? '';
  const ownership = params.get('ownership') ?? '';
  const q = params.get('q') ?? '';
  const unowned = params.get('unowned') === '1' ? '1' : '';
  // Home page "Waiting on you": tickets assigned to one person.
  const ownerId = params.get('ownerId') ?? '';
  const [search, setSearch] = useState(q);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (search.trim() !== q) filter('q', search.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  const query = usePages<Ticket>('/tickets', {
    status: status || undefined,
    priority: priority || undefined,
    teamId: teamId || undefined,
    ownership: ownership || undefined,
    q: q || undefined,
    unowned: unowned || undefined,
    ownerId: ownerId || undefined,
  });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  function filter(name: string, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(name, value);
    else next.delete(name);
    setParams(next, { replace: true });
  }
  const filterGroups: FilterGroup[] = [
    {
      key: 'status',
      title: 'Status',
      options: referenceOptions(refs.data, 'TICKET_STATUS', true).map((v) => ({
        value: v.code,
        label: v.label,
      })),
      selected: toList(status),
    },
    {
      key: 'priority',
      title: 'Priority',
      options: referenceOptions(refs.data, 'TICKET_PRIORITY', true).map((v) => ({
        value: v.code,
        label: v.label,
      })),
      selected: toList(priority),
    },
    ...(staff
      ? [
          {
            key: 'teamId',
            title: 'Team',
            options: teams.map((t) => ({ value: t.id, label: t.name })),
            selected: toList(teamId),
          },
          {
            key: 'ownership',
            title: 'Ownership',
            options: [
              { value: 'assigned', label: 'Assigned' },
              { value: 'unassigned', label: 'Unassigned' },
            ],
            selected: toList(ownership),
          },
        ]
      : []),
  ];
  const groupOf = (key: string) => filterGroups.find((g) => g.key === key)!;
  const funnel = (key: string) => (
    <ColumnFilter
      title={groupOf(key).title}
      options={groupOf(key).options}
      selected={groupOf(key).selected}
      onApply={(v) => filter(key, fromList(v))}
    />
  );
  const applyGroups = (next: Record<string, string[]>) => {
    const out = new URLSearchParams(params);
    for (const [key, values] of Object.entries(next)) {
      if (values.length) out.set(key, fromList(values));
      else out.delete(key);
    }
    setParams(out, { replace: true });
  };
  const filtered = Boolean(status || priority || teamId || ownership || q);
  return (
    <>
      <PageTitle
        eyebrow={staff ? 'SUPPORT / TEAM QUEUE' : 'MY WORKSPACE / SUPPORT'}
        title={staff ? 'Support desk' : 'My support tickets'}
        description={
          staff
            ? 'Keep requests moving, share updates, and close the loop.'
            : 'Track your requests and stay in touch with the support team.'
        }
        action={
          <div className="flex flex-wrap gap-2">
            {(can(user, 'ticket.work') || can(user, 'report.view')) && (
              <Link className={cx(buttonClass('secondary'), 'max-[650px]:min-h-[44px]')} to="/tickets/response-times">
                Response times
              </Link>
            )}
            <Link className={cx(buttonClass(), 'max-[650px]:min-h-[44px]')} to="/tickets/new">
              Raise a ticket
            </Link>
          </div>
        }
      />
      {/* Desk figures, export and import are for the support team and leadership. Someone who only
          raises tickets sees their own list and the button to raise one. */}
      {deskView ? (
        <FoldedCharts storageKey="support-charts" what="figures and charts">
          <SupportInsights />
        </FoldedCharts>
      ) : null}
      {notice ? (
        <div className={noticeClass('success')} role="status">
          {notice}
        </div>
      ) : null}
      {unowned ? (
        <div
          className={cx(noticeClass('info'), 'flex flex-wrap items-center justify-between gap-3')}
          role="status"
        >
          <span>
            Showing only: <span className="font-semibold">open tickets without an owner</span>
          </span>
          <button
            type="button"
            className={buttonClass('secondary', 'sm')}
            onClick={() => filter('unowned', '')}
          >
            Show all tickets
          </button>
        </div>
      ) : null}
      <Panel>
        {/* Same toolbar as the asset catalog: search here, filters on each column. */}
        <div className="mb-3 flex flex-wrap items-center gap-3">
          <input
            type="search"
            className={cx(inputClass, 'min-w-56 flex-1 max-[650px]:basis-full')}
            placeholder="Search ticket number or subject"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            aria-label="Search tickets"
          />
          <div className="flex-none md:hidden">
            <FiltersButton groups={filterGroups} onApply={applyGroups} />
          </div>
          {deskView ? (
            <div className="ml-auto">
              <ExportRecords
                name="tickets"
                columns={ticketExportColumns}
                menuAlign="right"
                load={async () =>
                  (
                    await fetchAllPages('/tickets', {
                      status: status || undefined,
                      priority: priority || undefined,
                      teamId: teamId || undefined,
                      ownership: ownership || undefined,
                      unowned: unowned || undefined,
                      ownerId: ownerId || undefined,
                      q: q || undefined,
                    })
                  ).map((item) =>
                    Object.fromEntries(ticketExportColumns.map((key) => [key, item[key] ?? ''])),
                  )
                }
              />
            </div>
          ) : null}
        </div>
        <FilterChips
          groups={filterGroups}
          onRemove={(key, value) =>
            filter(key, fromList(groupOf(key).selected.filter((v) => v !== value)))
          }
          onClearAll={() => {
            setSearch('');
            applyGroups({ status: [], priority: [], teamId: [], ownership: [], q: [] });
          }}
        />
        <p className="mb-3 text-xs text-gray-500">
          {staff
            ? 'Public replies notify the employee. Internal notes stay with your team.'
            : 'Your tickets remain available after equipment is returned.'}
        </p>
        <ErrorNotice
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
        {query.isPending ? (
          <Loading label="Loading support requests..." />
        ) : items.length ? (
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Ticket / subject</th>
                  <th>Status{funnel('status')}</th>
                  <th>Priority{funnel('priority')}</th>
                  <th>Updated</th>
                  {staff ? <th>Team{funnel('teamId')}</th> : null}
                  {staff ? <th>Ownership{funnel('ownership')}</th> : null}
                  <th>
                    <span className="sr-only">View</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((ticket) => (
                  <tr key={ticket.id} {...openRow(`/tickets/${ticket.id}`)}>
                    <td>
                      <Link className="asset-code" to={`/tickets/${ticket.id}`}>
                        #{ticket.ticketNumber}
                      </Link>
                      <span className="cell-description">{ticket.subject}</span>
                    </td>
                    <td>
                      <ReferenceBadge refs={refs.data} kind="TICKET_STATUS" value={ticket.status} />
                    </td>
                    <td>
                      <ReferenceBadge
                        refs={refs.data}
                        kind="TICKET_PRIORITY"
                        value={ticket.priority}
                      />
                    </td>
                    <td>{displayDate(ticket.updatedAt ?? ticket.createdAt)}</td>
                    {staff ? <td>{teamName(ticket.teamId) || <span className="text-gray-400">—</span>}</td> : null}
                    {staff ? <td>{ticket.ownerId ? 'Assigned' : 'Unassigned'}</td> : null}
                    <td data-label="">
                      <Link
                        to={`/tickets/${ticket.id}`}
                        className={linkClass}
                        aria-label={`View ticket ${ticket.ticketNumber}`}
                      >
                        View →
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : !query.error ? (
          <Empty
            compact
            title={filtered ? 'No tickets match these filters' : 'No tickets here'}
            action={
              <Link className={cx(buttonClass('secondary'), 'max-[650px]:min-h-[44px]')} to="/tickets/new">
                Raise a ticket
              </Link>
            }
          >
            New requests and their updates will appear here. Try a different filter if needed.
          </Empty>
        ) : null}
        <LoadMore
          available={query.hasNextPage && !query.isPlaceholderData}
          loading={query.isFetchingNextPage}
          onClick={() => {
            void query.fetchNextPage();
          }}
        />
      </Panel>
      {staff ? <BulkTransfer module="tickets" /> : null}
    </>
  );
}
const MAX_PHOTOS = 3;
const PHOTO_PATTERN = /^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/;
function TicketPhotoPicker({
  photos,
  onChange,
  disabled,
}: {
  photos: string[];
  onChange: (next: string[]) => void;
  disabled: boolean;
}) {
  const [errors, setErrors] = useState<string[]>([]);
  const [preparing, setPreparing] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const latest = useRef(photos);
  latest.current = photos;
  const full = photos.length >= MAX_PHOTOS;
  async function add(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    setErrors([]);
    if (!files.length) return;
    setPreparing(true);
    const failures: string[] = [];
    const added: string[] = [];
    for (const file of files) {
      if (latest.current.length + added.length >= MAX_PHOTOS) {
        failures.push(`${file.name}: You can attach up to ${MAX_PHOTOS} photos.`);
        continue;
      }
      try {
        added.push(await preparePhoto(file, TICKET_LIMITS));
      } catch (caught) {
        failures.push(
          `${file.name}: ${caught instanceof Error ? caught.message : 'Could not use this photo.'}`,
        );
      }
    }
    onChange([...latest.current, ...added]);
    setErrors(failures);
    setPreparing(false);
  }
  return (
    <fieldset className="photo-picker">
      <legend>Photos (optional)</legend>
      <p className="muted small-text">
        Up to {MAX_PHOTOS} photos of the problem. Photos are resized on your device and location
        data is removed.
      </p>
      <div className={actionsClass}>
        <button
          type="button"
          className={buttonClass('secondary')}
          disabled={disabled || full || preparing}
          onClick={() => camera.current?.click()}
        >
          Take photo
        </button>
        <button
          type="button"
          className={buttonClass('secondary')}
          disabled={disabled || full || preparing}
          onClick={() => gallery.current?.click()}
        >
          Choose photo
        </button>
      </div>
      <input
        ref={camera}
        type="file"
        accept="image/jpeg,image/png"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label="Take photo"
        disabled={disabled || full || preparing}
        onChange={(event) => {
          void add(event);
        }}
      />
      <input
        ref={gallery}
        type="file"
        accept="image/jpeg,image/png"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-label="Choose photo"
        disabled={disabled || full || preparing}
        onChange={(event) => {
          void add(event);
        }}
      />
      {preparing ? <Loading label="Preparing photo..." /> : null}
      {errors.map((message) => (
        <p key={message} className={noticeClass('danger')} role="alert">
          {message}
        </p>
      ))}
      {photos.length ? (
        <ul className="photo-previews">
          {photos.map((photo, index) => (
            <li key={photo.slice(-40) + index}>
              <img src={photo} alt={`Attached photo ${index + 1}`} />
              <button
                type="button"
                className={buttonClass('ghost', 'sm')}
                disabled={disabled}
                onClick={() => onChange(photos.filter((_, i) => i !== index))}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </fieldset>
  );
}
export function TicketForm() {
  const refs = useReferences();
  const { user } = useSession();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const assets = useQuery({
    queryKey: ['/assets', 'current-holder', user?.id],
    queryFn: () => fetchAllPages<Asset>('/assets', { holderId: user!.id }),
    enabled: !!user && hasRole(user, 'EMPLOYEE'),
  });
  const [assetId, setAssetId] = useState(params.get('assetId') ?? '');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('HARDWARE');
  const [priority, setPriority] = useState('MEDIUM');
  // Empty = let the portal route it (asset's team, then the category's team, then IT).
  const [sendTo, setSendTo] = useState('');
  const [validation, setValidation] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const scannedCode = params.get('asset') && params.get('assetId') ? params.get('asset') : null;
  const action = useAction<Ticket>();
  const eligible = assets.data ?? [];
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!subject.trim() || !description.trim()) {
      setValidation('Please enter a subject and details.');
      return;
    }
    setValidation('');
    const result = await action
      .mutateAsync({
        path: '/tickets',
        body: {
          ...(assetId ? { assetId } : {}),
          subject: subject.trim(),
          description: description.trim(),
          category,
          priority,
          ...(sendTo ? { teamId: sendTo } : {}),
          ...(photos.length ? { photos } : {}),
          ...(params.get('relatedTicketId')
            ? { relatedTicketId: params.get('relatedTicketId') }
            : {}),
        },
        idempotent: true,
      })
      .catch(() => undefined);
    // In place of the form, so Back does not open it again.
    if (result) navigate(`/tickets/${result.id}`, { replace: true, state: { created: true } });
  }
  return (
    <>
      <Link className={backLinkClass} to="/tickets">
        ← Support tickets
      </Link>
      <PageTitle
        title="How can we help?"
        description="Share the details with your support team. You will receive an email confirmation."
      />
      <div className="ticket-form-layout">
        <Panel title="New support request">
          <div className="mb-5 empty:hidden">
          <FormTransfer
            formId="ticket-create"
            fields={[
              { key: 'subject', required: true },
              { key: 'description', required: true },
              {
                key: 'category',
                required: true,
                options: referenceOptions(refs.data, 'TICKET_CATEGORY').map((item) => item.code),
              },
              {
                key: 'priority',
                required: true,
                options: referenceOptions(refs.data, 'TICKET_PRIORITY').map((item) => item.code),
              },
              {
                key: 'assetId',
                label: 'Related asset ID',
                options: eligible.map((item) => item.id),
              },
            ]}
            values={{ subject, description, category, priority, assetId }}
            disabled={action.isPending || refs.isPending || !!refs.error}
            description="Load one request for review. A linked asset must be one of your loaded current assignments. Submit ticket remains a separate action."
            onImport={(data) => {
              if (typeof data.subject === 'string') setSubject(data.subject);
              if (typeof data.description === 'string') setDescription(data.description);
              if (typeof data.category === 'string') setCategory(data.category);
              if (typeof data.priority === 'string') setPriority(data.priority);
              if (
                !scannedCode &&
                typeof data.assetId === 'string' &&
                (!data.assetId || eligible.some((item) => item.id === data.assetId))
              )
                setAssetId(data.assetId);
              setValidation('');
              action.reset();
            }}
          />
          </div>
          <form className={formStackClass} onSubmit={submit}>
            <ErrorNotice error={action.error} />
            <ErrorNotice
              error={refs.error}
              retry={() => {
                void refs.refetch();
              }}
            />
            {validation ? (
              <div role="alert" className={noticeClass('danger')}>
                {validation}
              </div>
            ) : null}
            {scannedCode ? (
              <Field label="Asset" htmlFor="ticket-scanned-asset">
                <input id="ticket-scanned-asset" value={scannedCode} readOnly />
              </Field>
            ) : (
              <>
                <Select
                  label="Related asset (optional)"
                  htmlFor="ticket-asset"
                  value={assetId}
                  onChange={setAssetId}
                  hint="Choose no asset for a portal access issue. Only currently assigned equipment is eligible."
                  options={[
                    { value: '', label: 'No asset / general support' },
                    ...(assetId && !eligible.some((asset) => asset.id === assetId)
                      ? [{ value: assetId, label: 'Loading selected asset...', disabled: true }]
                      : []),
                    ...eligible.map((asset) => ({
                      value: asset.id,
                      label: `${asset.assetCode} · ${asset.description}`,
                    })),
                  ]}
                />
                <ErrorNotice
                  error={assets.error}
                  retry={() => {
                    void assets.refetch();
                  }}
                />
              </>
            )}
            <Field label="Subject" htmlFor="ticket-subject">
              <input
                id="ticket-subject"
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
                maxLength={160}
                required
                placeholder="A short summary of the issue"
              />
            </Field>
            <Field label="Category" htmlFor="ticket-category">
              <ReferenceSelect
                refs={refs.data}
                kind="TICKET_CATEGORY"
                id="ticket-category"
                value={category}
                onChange={setCategory}
                preserveCurrent={false}
              />
            </Field>
            <Field label="Priority" htmlFor="ticket-priority">
              <ReferenceSelect
                refs={refs.data}
                kind="TICKET_PRIORITY"
                id="ticket-priority"
                value={priority}
                onChange={setPriority}
                preserveCurrent={false}
              />
            </Field>
            <Select
              label="Send to"
              htmlFor="ticket-send-to"
              value={sendTo}
              onChange={setSendTo}
              hint="Leave on automatic and the ticket goes to the team that looks after the asset or category."
              options={[
                { value: '', label: 'Choose for me (automatic)' },
                ...(refs.data?.teams ?? [])
                  .filter((team) => team.active)
                  .map((team) => ({ value: team.id, label: `${team.name} team` })),
              ]}
            />
            {/* The div makes the box span both columns of the form. */}
            <div>
              <Field
                label="What happened?"
                htmlFor="ticket-description"
                hint={`${description.length}/5000 characters. Include symptoms, when it began, and steps you have tried.`}
              >
                <textarea
                  id="ticket-description"
                  rows={7}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  maxLength={5000}
                  required
                />
              </Field>
            </div>
            <TicketPhotoPicker photos={photos} onChange={setPhotos} disabled={action.isPending} />
            <div className="form-actions">
              <Link className={cx(buttonClass('secondary'), 'max-[650px]:min-h-[44px]')} to="/tickets">
                Cancel
              </Link>
              <button
                className={buttonClass()}
                disabled={
                  action.isPending ||
                  refs.isPending ||
                  !!refs.error ||
                  !referenceOptions(refs.data, 'TICKET_CATEGORY').some(
                    (item) => item.code === category,
                  ) ||
                  !referenceOptions(refs.data, 'TICKET_PRIORITY').some(
                    (item) => item.code === priority,
                  )
                }
              >
                {action.isPending ? 'Submitting...' : 'Submit ticket →'}
              </button>
            </div>
          </form>
        </Panel>
        <aside className="self-start rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-600 [&_hr]:my-3 [&_hr]:border-gray-100">
          <h2 className="mb-2 text-sm font-semibold text-navy-900">Tips for a quick fix</h2>
          <p>Describe the problem and include any error message you saw.</p>
          <ul className="mt-2 list-disc space-y-1 pl-4">
            <li>Choose the affected equipment.</li>
            <li>Tell us what you expected to happen.</li>
            <li>Share what you already tried.</li>
          </ul>
          <hr />
          <p className="text-xs text-gray-500">
            Don't include passwords, clinical records or other personal information.
          </p>
          <p className="small-text">
            Your request is saved before email delivery. Notification delays do not erase your
            ticket.
          </p>
        </aside>
      </div>
    </>
  );
}
function TicketPhotoThumb({
  ticketId,
  n,
  onOpen,
}: {
  ticketId: string;
  n: number;
  onOpen: (photo: string) => void;
}) {
  const query = useQuery({
    queryKey: ['ticket-photo', ticketId, n],
    queryFn: ({ signal }) =>
      api<{ dataUrl: string | null }>(`/tickets/${ticketId}/photos/${n}`, { signal }),
    staleTime: 5 * 60 * 1000,
  });
  const photo = query.data?.dataUrl;
  if (query.isPending) return <li className="photo-thumb-pending">Loading photo {n}...</li>;
  if (!photo || !PHOTO_PATTERN.test(photo))
    return <li className="photo-thumb-pending">Photo {n} is unavailable.</li>;
  return (
    <li>
      <button
        type="button"
        className="photo-thumb"
        aria-label={`View photo ${n} full size`}
        onClick={() => onOpen(photo)}
      >
        <img src={photo} alt={`Ticket photo ${n}`} loading="lazy" />
      </button>
    </li>
  );
}
function TicketPhotos({ ticketId, count }: { ticketId: string; count: number }) {
  const [open, setOpen] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);
  return (
    <div className="ticket-photos mb-6">
      <h3>Photos ({count})</h3>
      <ul className="photo-previews">
        {Array.from({ length: Math.min(count, MAX_PHOTOS) }, (_, index) => (
          <TicketPhotoThumb key={index} ticketId={ticketId} n={index + 1} onOpen={setOpen} />
        ))}
      </ul>
      <dialog ref={dialog} className="photo-dialog" onClose={() => setOpen(undefined)}>
        {open ? <img src={open} alt="Ticket photo, full size" /> : null}
        <button
          type="button"
          className={buttonClass('secondary')}
          onClick={() => setOpen(undefined)}
        >
          Close
        </button>
      </dialog>
    </div>
  );
}
export function TicketDetail() {
  const refs = useReferences();
  const { id } = useParams();
  const { user } = useSession();
  const query = useQuery({
    queryKey: ['ticket', id],
    queryFn: ({ signal }) => api<Ticket>(`/tickets/${id}`, { signal }),
  });
  const ticketTeamId = query.data?.teamId;
  const staff =
    hasRole(user, 'SUPER_ADMIN') || !!user?.teams?.some((t) => t.teamId === ticketTeamId);
  const canMove =
    hasRole(user, 'SUPER_ADMIN') ||
    !!user?.teams?.some((t) => t.teamId === ticketTeamId && t.level === 'LEAD');
  const [moveTeam, setMoveTeam] = useState('');
  const [moveReason, setMoveReason] = useState('');
  const assetQuery = useQuery({
    queryKey: ['asset', query.data?.assetId],
    queryFn: ({ signal }) => api<Asset>(`/assets/${query.data?.assetId}`, { signal }),
    enabled: !!query.data?.assetId,
  });
  const history = usePages<TimelineEvent>(`/tickets/${id}/updates`);
  const navigate = useNavigate();
  // Members of this ticket's team plus Super Admins; open to anyone who can work the ticket.
  const staffUsers = useQuery({
    queryKey: ['ticket-owner-candidates', id],
    queryFn: ({ signal }) =>
      api<{ items: { id: string; displayName: string; email: string }[] }>(
        `/tickets/${id}/owner-candidates`,
        { signal },
      ),
    enabled: staff && !!id,
  });
  const [body, setBody] = useState('');
  const [visibility, setVisibility] = useState('PUBLIC');
  const [resolution, setResolution] = useState('');
  const [completing, setCompleting] = useState(false);
  const [statusVersion, setStatusVersion] = useState<number>();
  const [ownerVersion, setOwnerVersion] = useState<number>();
  const [ownerId, setOwnerId] = useState('');
  const action = useAction();
  const [draftVersion, setDraftVersion] = useState<number>();
  if (query.isPending) return <Loading label="Loading conversation..." />;
  if (query.error)
    return (
      <ErrorNotice
        error={query.error}
        retry={() => {
          void query.refetch();
        }}
      />
    );
  const ticket = query.data;
  if (!ticket) return <Empty title="Ticket unavailable" />;
  const assignedOwner = staffUsers.data?.items.find((item) => item.id === ticket.ownerId);
  const updates = history.data?.pages.flatMap((page) => page.items) ?? ticket.updates ?? [];
  async function reply(event: FormEvent) {
    event.preventDefault();
    if (!body.trim()) return;
    await action
      .mutateAsync({
        path: `/tickets/${id}/updates`,
        body: { body: body.trim(), visibility: staff ? visibility : 'PUBLIC' },
        version: draftVersion ?? ticket?.version,
      })
      .then(() => {
        setBody('');
        setDraftVersion(undefined);
      })
      .catch(() => undefined);
  }
  async function status(next: string) {
    await action
      .mutateAsync({
        path: `/tickets/${id}/status`,
        method: 'PATCH',
        body: { status: next, ...(next === 'COMPLETED' ? { resolution: resolution.trim() } : {}) },
        version: statusVersion ?? ticket?.version,
      })
      .then(() => {
        setCompleting(false);
        setResolution('');
        setStatusVersion(undefined);
      })
      .catch(() => undefined);
  }
  async function moveToTeam() {
    await action
      .mutateAsync({
        path: `/tickets/${id}/team`,
        method: 'PATCH',
        body: { teamId: moveTeam, reason: moveReason.trim() },
        version: ticket?.version,
      })
      .then(() => {
        setMoveTeam('');
        setMoveReason('');
        // The mover may no longer see this ticket; return to the queue instead of refetching into a 404.
        const name = refs.data?.teams?.find((t) => t.id === moveTeam)?.name ?? 'another team';
        navigate('/tickets', {
          state: { notice: `Ticket #${ticket?.ticketNumber ?? ''} was moved to ${name}.` },
        });
      })
      .catch(() => undefined);
  }
  async function owner(value: string) {
    await action
      .mutateAsync({
        path: `/tickets/${id}/owner`,
        method: 'PATCH',
        body: { ownerId: value },
        version: ownerVersion ?? ticket?.version,
      })
      .then(() => setOwnerVersion(undefined))
      .catch(() => undefined);
  }
  return (
    <>
      <Link className={backLinkClass} to="/tickets">
        ← Support desk
      </Link>
      <PageTitle
        eyebrow={`SUPPORT / #${ticket.ticketNumber}`}
        title={ticket.subject}
        description={`Opened ${displayDate(ticket.createdAt, true)} · ${referenceLabel(refs.data, 'TICKET_CATEGORY', ticket.category)}`}
        action={
          ticket.status === 'COMPLETED' ? (
            <Link
              to={`/tickets/new?relatedTicketId=${ticket.id}`}
              className={cx(buttonClass('secondary'), 'max-[650px]:min-h-[44px]')}
            >
              Create follow-up ticket
            </Link>
          ) : undefined
        }
      />
      <ErrorNotice
        error={action.error}
        retry={() => {
          action.reset();
          void Promise.all([query.refetch(), history.refetch()]).then(() => {
            setDraftVersion(undefined);
            setStatusVersion(undefined);
            setOwnerVersion(undefined);
          });
        }}
      />
      <div className="ticket-detail-layout">
        <div className="stack">
          <Panel
            title="Conversation"
            action={
              // Exporting is for the people who work the ticket.
              staff ? (
                <ExportRecords
                  name={`ticket-${ticket.ticketNumber}`}
                  menuAlign="right"
                  columns={[
                    ...ticketExportColumns,
                    'updateKind',
                    'updateVisibility',
                    'updateBody',
                    'updateCreatedAt',
                  ]}
                  load={async () => {
                    const [current, updates] = await Promise.all([
                      api<Ticket>(`/tickets/${ticket.id}`),
                      fetchAllPages(`/tickets/${ticket.id}/updates`),
                    ]);
                    const rows = updates.filter((item) => staff || item.visibility === 'PUBLIC');
                    const details = ticketExportRow(current);
                    return rows.length
                      ? rows.map((item) => ({
                          ...details,
                          updateKind: item.kind ?? '',
                          updateVisibility: item.visibility ?? '',
                          updateBody: item.body ?? '',
                          updateCreatedAt: item.createdAt ?? '',
                        }))
                      : [details];
                  }}
                />
              ) : undefined
            }
          >
            <div className="ticket-description preserve">{ticket.description}</div>
            {ticket.photoCount ? (
              <TicketPhotos ticketId={ticket.id} count={ticket.photoCount} />
            ) : null}
            <ErrorNotice
              error={history.error}
              retry={() => {
                void history.refetch();
              }}
            />
            {history.isPending ? (
              <Loading label="Loading updates..." />
            ) : (
              <Timeline items={updates} />
            )}
            <LoadMore
              available={history.hasNextPage}
              loading={history.isFetchingNextPage}
              onClick={() => {
                void history.fetchNextPage();
              }}
            />
          </Panel>
          {ticket.status !== 'COMPLETED' ? (
            <Panel title="Add an update">
              <form className={formStackClass} onSubmit={reply}>
                <div>
                  <Field
                    label={visibility === 'INTERNAL' ? 'Internal note' : 'Reply'}
                    htmlFor="reply-body"
                  >
                    <textarea
                      id="reply-body"
                      value={body}
                      onChange={(event) => {
                        if (!body) setDraftVersion(ticket.version);
                        setBody(event.target.value);
                      }}
                      maxLength={5000}
                      rows={5}
                      required
                    />
                  </Field>
                </div>
                {staff ? (
                  <Select
                    label="Visibility"
                    htmlFor="reply-visibility"
                    value={visibility}
                    onChange={setVisibility}
                    options={[
                      { value: 'PUBLIC', label: 'Public reply · employee is notified' },
                      { value: 'INTERNAL', label: 'Internal note · staff only' },
                    ]}
                  />
                ) : null}
                <button className={buttonClass()} disabled={action.isPending || !body.trim()}>
                  {action.isPending
                    ? 'Saving...'
                    : visibility === 'INTERNAL'
                      ? 'Save internal note'
                      : 'Send reply'}
                </button>
              </form>
            </Panel>
          ) : (
            <div className={noticeClass('success')}>
              <strong>Completed</strong>
              <p className="preserve">
                {ticket.resolution ||
                  'This request is completed. Create a follow-up ticket if you need further help.'}
              </p>
            </div>
          )}
        </div>
        <aside className="stack">
          <Panel title="Ticket details">
            <dl className="details">
              <dt>Status</dt>
              <dd>
                <ReferenceBadge refs={refs.data} kind="TICKET_STATUS" value={ticket.status} />
              </dd>
              <dt>Priority</dt>
              <dd>
                <ReferenceBadge refs={refs.data} kind="TICKET_PRIORITY" value={ticket.priority} />
              </dd>
              <dt>Team</dt>
              <dd>{refs.data?.teams?.find((t) => t.id === ticket.teamId)?.name ?? <span className="text-gray-400">—</span>}</dd>
              <dt>Owner</dt>
              <dd>
                {ticket.ownerId === user?.id
                  ? 'You'
                  : ticket.ownerId
                    ? (assignedOwner?.displayName ?? 'Assigned staff member')
                    : 'Unassigned'}
                {ticket.ownerId !== user?.id && assignedOwner ? (
                  <span className="block text-xs break-all text-gray-500">{assignedOwner.email}</span>
                ) : null}
              </dd>
              <dt>Asset</dt>
              <dd>
                {ticket.assetId && assetQuery.data ? (
                  can(user, 'asset.view_all') ||
                  assetQuery.data.currentAssignment?.userId === user?.id ? (
                    <Link to={`/assets/${ticket.assetId}`}>View linked asset →</Link>
                  ) : (
                    'Asset linked (restricted)'
                  )
                ) : ticket.assetId ? (
                  <Link to={`/assets/${ticket.assetId}`}>View linked asset →</Link>
                ) : (
                  'No asset'
                )}
              </dd>
            </dl>
            {staff && ticket.status !== 'COMPLETED' ? (
              <div className="subsection form-stack">
                {ticket.ownerId !== user?.id ? (
                  <button
                    type="button"
                    className={buttonClass('secondary')}
                    disabled={action.isPending}
                    onClick={() => {
                      void owner(user!.id);
                    }}
                  >
                    Take ownership
                  </button>
                ) : null}
                {staff ? (
                  <>
                    <Select
                      label="Assign to staff"
                      htmlFor="ticket-owner"
                      value={ownerId}
                      onChange={(value) => {
                        setOwnerId(value);
                        setOwnerVersion(ticket.version);
                      }}
                      options={[
                        { value: '', label: 'Select team member' },
                        ...(staffUsers.data?.items.map((item) => ({
                          value: item.id,
                          label: item.displayName,
                        })) || []),
                      ]}
                    />
                    <button
                      className={buttonClass('secondary')}
                      type="button"
                      disabled={!ownerId || action.isPending}
                      onClick={() => {
                        void owner(ownerId);
                      }}
                    >
                      Update owner
                    </button>
                  </>
                ) : null}
                {canMove ? (
                  <>
                    <Select
                      label="Move to team"
                      htmlFor="ticket-move-team"
                      value={moveTeam}
                      onChange={setMoveTeam}
                      options={[
                        { value: '', label: 'Select team' },
                        ...(refs.data?.teams ?? [])
                          .filter((t) => t.active && t.id !== ticket.teamId)
                          .map((t) => ({ value: t.id, label: t.name })),
                      ]}
                    />
                    <Field label="Reason for moving" htmlFor="ticket-move-reason">
                      <input
                        id="ticket-move-reason"
                        value={moveReason}
                        maxLength={1000}
                        onChange={(event) => setMoveReason(event.target.value)}
                      />
                    </Field>
                    <button
                      className={buttonClass('secondary')}
                      type="button"
                      disabled={!moveTeam || !moveReason.trim() || action.isPending}
                      onClick={() => {
                        void moveToTeam();
                      }}
                    >
                      Move to team
                    </button>
                  </>
                ) : null}
                {ticket.status === 'OPEN' ? (
                  <button
                    className={buttonClass('secondary')}
                    type="button"
                    disabled={action.isPending}
                    onClick={() => {
                      void status('IN_PROGRESS');
                    }}
                  >
                    Start progress
                  </button>
                ) : null}
                <button
                  type="button"
                  className={buttonClass()}
                  disabled={action.isPending}
                  onClick={() => {
                    setCompleting(!completing);
                    setStatusVersion(ticket.version);
                  }}
                >
                  Mark completed
                </button>
                {completing ? (
                  <form
                    className={formStackClass}
                    onSubmit={(event) => {
                      event.preventDefault();
                      void status('COMPLETED');
                    }}
                  >
                    <Field
                      label="Resolution"
                      htmlFor="resolution"
                      hint="The employee receives this resolution."
                    >
                      <textarea
                        id="resolution"
                        value={resolution}
                        onChange={(event) => setResolution(event.target.value)}
                        maxLength={5000}
                        required
                      />
                    </Field>
                    <button
                      className={buttonClass()}
                      disabled={action.isPending || !resolution.trim()}
                    >
                      Confirm completion
                    </button>
                  </form>
                ) : null}
              </div>
            ) : null}
          </Panel>
          {staff ? (
          <div className="self-start rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-600">
            <h3 className="mb-2 text-sm font-semibold text-navy-900">Who sees replies</h3>
            <p>
              Public replies and completion updates notify the employee. Internal notes stay visible
              to authorized staff.
            </p>
            <p className="mt-2 text-xs text-gray-500">
              Closing a ticket doesn't change who holds the asset or its stock status.
            </p>
          </div>
          ) : null}
        </aside>
      </div>
    </>
  );
}

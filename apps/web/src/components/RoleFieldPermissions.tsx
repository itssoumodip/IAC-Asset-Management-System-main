import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import type { RoleAccessPreview, RoleFieldResponse } from '../types';
import { opensPage, previewUser, rolesOpening, teamsOpening } from './field-permission-pages';
import {
  ACCESS_LABELS,
  EDITABLE_ROLES,
  ITEMS,
  PAGE_SECTIONS,
  PORTAL_PAGES,
  ROLE_GROUPS,
  ROLE_LABELS,
  SETTING_BY_KEY,
  accessOf,
  cellKey,
  changeBatches,
  pagesFor,
  sectionFor,
  type Access,
  type Flags,
  type Setting,
} from './field-permission-catalog';
import {
  Checkbox,
  ErrorNotice,
  Field,
  Loading,
  PageTitle,
  Panel,
  Select,
  buttonClass,
  cx,
  inputClass,
} from './ui';

type View = 'role' | 'item';

/** One row of the access table: a setting plus the line under its name. */
interface Row {
  setting: Setting;
  section: string;
  /** Where the setting applies, or where else it applies. */
  detail: string;
}

// `!` so the tint wins over the picker's own white background and grey border.
const accessTone: Record<Access, string> = {
  hidden: 'border-red-100! bg-red-50! text-red-700!',
  view: 'border-sky-100! bg-sky-50! text-sky-800!',
  edit: 'border-navy-100! bg-navy-50! text-navy-700!',
};

function pageList(titles: string[], limit = 3) {
  if (!titles.length) return '';
  if (titles.length <= limit) return titles.join(', ');
  return `${titles.slice(0, limit).join(', ')} and ${titles.length - limit} more`;
}

/** Whose assets a role works with, in one line. */
const ROLE_SCOPE: Record<string, string> = {
  SUPER_ADMIN: 'Sees and can change everything, everywhere. Field settings never limit Super Admin.',
  EMPLOYEE: 'Works with what they hold themselves: their assets, subscriptions, requests and tickets.',
  TEAM_LEAD: 'Leads a team: sees and manages that team’s assets and approves its requests and transfers.',
  TEAM_MEMBER: 'Belongs to a team: works with that team’s assets.',
};

/**
 * Field permissions, explained for people. "By role": pick a role and see every page it opens and,
 * on each page, what it can see or change. "By item": pick a thing (Purchase cost, Serial number…)
 * and see every page it appears on with each role's access. Saved through the same API as before.
 */
export function RoleFieldPermissions() {
  const query = useQuery({
    queryKey: ['role-field-permissions'],
    queryFn: ({ signal }) => api<RoleFieldResponse>('/admin/roles/fields', { signal }),
  });
  const action = useAction<{ updated: number }>();
  const [view, setView] = useState<View>('role');
  const [roleCode, setRoleCode] = useState('EMPLOYEE');
  const [itemId, setItemId] = useState(() => ITEMS.find((i) => i.id === 'cost')?.id ?? ITEMS[0]!.id);
  const [itemSearch, setItemSearch] = useState('');
  const [edits, setEdits] = useState<Record<string, Access>>({});
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  const saved = useMemo(() => {
    const map = new Map<string, Flags>();
    for (const group of query.data?.permissions ?? [])
      for (const field of group.fields)
        map.set(cellKey(group.roleCode, field.fieldName), { canView: field.canView, canEdit: field.canEdit });
    return map;
  }, [query.data]);

  const savedAccess = (role: string, setting: Setting) =>
    accessOf(saved.get(cellKey(role, setting.key)), setting.viewOnly);
  const current = (role: string, setting: Setting) =>
    edits[cellKey(role, setting.key)] ?? savedAccess(role, setting);

  function setAccess(role: string, setting: Setting, access: Access) {
    const cell = cellKey(role, setting.key);
    setEdits((prev) => {
      const next = { ...prev };
      if (access === savedAccess(role, setting)) delete next[cell];
      else next[cell] = access;
      return next;
    });
  }

  const item = ITEMS.find((i) => i.id === itemId) ?? ITEMS[0]!;
  const itemRows: Row[] = item.settings.map((setting) => ({
    setting,
    section: '',
    detail: `Shown on ${pageList(pagesFor(setting.key).map((p) => p.title), 20)}`,
  }));

  const changeCount = Object.keys(edits).length;
  async function save() {
    if (!changeCount || !reason.trim() || saving) return;
    setSaving(true);
    try {
      for (const permissions of changeBatches(edits))
        await action.mutateAsync({
          path: '/admin/roles/fields',
          method: 'PUT',
          body: { permissions, reason: reason.trim() },
        });
      setEdits({});
      setReason('');
    } catch {
      /* shown by ErrorNotice */
    } finally {
      setSaving(false);
      void query.refetch();
    }
  }

  if (query.isPending) return <Loading label="Loading field permissions…" />;
  if (query.error) return <ErrorNotice error={query.error} />;

  const filteredItems = ITEMS.filter((i) =>
    i.label.toLowerCase().includes(itemSearch.trim().toLowerCase()),
  );
  const roleAccess = query.data?.roleAccess;
  const roleChoices = [{ title: 'Full access', roles: ['SUPER_ADMIN'] }, ...ROLE_GROUPS];

  return (
    <>
      <PageTitle
        eyebrow="Administration"
        title="Field permissions"
        description="See what each role can open in the portal, and decide what it can see and change there."
      />
      <ErrorNotice error={action.error} />

      {/* Short guide, folded away after the first read so the settings stay near the top. */}
      <details open className="group mb-6 rounded-xl border border-gray-200 bg-white">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-5 py-3.5 text-sm font-semibold text-gray-900 [&::-webkit-details-marker]:hidden">
          How this works
          <span className="text-xs font-medium text-navy-700 group-open:hidden">Show</span>
          <span className="hidden text-xs font-medium text-navy-700 group-open:inline">Hide</span>
        </summary>
        <div className="border-t border-gray-100 px-5 pt-4 pb-5">
          <ul className="grid gap-3 sm:grid-cols-3">
            {(['hidden', 'view', 'edit'] as Access[]).map((access) => (
              <li key={access} className="flex flex-col gap-2 rounded-lg border border-gray-200 p-3">
                <span
                  className={cx(
                    'self-start rounded-md border px-2 py-0.5 text-xs font-medium',
                    accessTone[access],
                  )}
                >
                  {ACCESS_LABELS[access]}
                </span>
                <span className="text-sm leading-snug text-gray-600">
                  {access === 'hidden'
                    ? 'The role does not see it at all.'
                    : access === 'view'
                      ? 'The role sees it but cannot change it.'
                      : 'The role sees it and can change it (if it can edit that page at all).'}
                </span>
              </li>
            ))}
          </ul>
          <ul className="mt-4 space-y-2 text-sm leading-relaxed text-gray-600">
            <li className="flex gap-2">
              <span className="mt-2 size-1.5 shrink-0 rounded-sm bg-navy-500" aria-hidden="true" />
              <span>
                Which pages a role can open is fixed by the role itself. On those pages, the settings
                here decide which pieces of information it sees or can change.
              </span>
            </li>
            <li className="flex gap-2">
              <span className="mt-2 size-1.5 shrink-0 rounded-sm bg-navy-500" aria-hidden="true" />
              <span>
                Each piece of information is set once. Changing <em>Purchase cost</em> on one page
                changes it on every page that shows it; the line under each name says where else.
              </span>
            </li>
            <li className="flex gap-2">
              <span className="mt-2 size-1.5 shrink-0 rounded-sm bg-navy-500" aria-hidden="true" />
              <span>
                Someone with several roles gets the most open choice among their roles. Nothing changes
                until you press Save and give a reason.
              </span>
            </li>
          </ul>
        </div>
      </details>
      <div
        role="tablist"
        aria-label="How to look at the settings"
        className="mb-5 inline-flex rounded-lg border border-gray-200 bg-white p-1"
      >
        {(
          [
            ['role', 'By role'],
            ['item', 'By item'],
          ] as [View, string][]
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={view === value}
            onClick={() => setView(value)}
            className={cx(
              'rounded-md px-4 py-1.5 text-sm transition-colors',
              view === value ? 'bg-navy-700 font-medium text-white' : 'text-gray-600 hover:text-navy-700',
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <Panel title={view === 'role' ? 'Choose a role' : 'Choose an item'}>
          {view === 'role' ? (
            <div className="-mx-2 flex flex-col gap-3">
              {roleChoices.map((group) => (
                <div key={group.title}>
                  <p className="px-2 pb-1 text-[11px] font-semibold tracking-wide text-gray-400 uppercase">
                    {group.title}
                  </p>
                  <ul className="flex flex-col">
                    {group.roles.map((role) => {
                      const access = roleAccess?.[role];
                      const opens = access
                        ? PORTAL_PAGES.filter((p) => opensPage(p.key, previewUser(access))).length
                        : undefined;
                      return (
                        <li key={role}>
                          <ChoiceButton
                            selected={role === roleCode}
                            onClick={() => setRoleCode(role)}
                            label={ROLE_LABELS[role] ?? role}
                            count={opens === undefined ? undefined : `${opens} pages`}
                            changed={Object.keys(edits).filter((cell) => cell.startsWith(`${role}|`)).length}
                          />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <>
              <label htmlFor="field-permission-item-search" className="sr-only">
                Search items
              </label>
              <input
                id="field-permission-item-search"
                className={cx(inputClass, 'mb-3')}
                value={itemSearch}
                onChange={(event) => setItemSearch(event.target.value)}
                placeholder="Search, e.g. serial"
              />
              <ul className="-mx-2 flex max-h-96 flex-col overflow-y-auto lg:max-h-[32rem]">
                {filteredItems.map((i) => (
                  <li key={i.id}>
                    <ChoiceButton
                      selected={i.id === item.id}
                      onClick={() => setItemId(i.id)}
                      label={i.label}
                      changed={countChanges(edits, i.settings.map((s) => s.key))}
                    />
                  </li>
                ))}
                {filteredItems.length ? null : (
                  <li className="px-2 py-2 text-sm text-gray-500">No item matches.</li>
                )}
              </ul>
            </>
          )}
        </Panel>

        {view === 'role' ? (
          <RoleView
            role={roleCode}
            access={roleAccess?.[roleCode]}
            allAccess={roleAccess}
            current={current}
            changed={edits}
            onChange={setAccess}
          />
        ) : (
          <Panel title={item.label} className="min-w-0">
            <p className="mb-1 text-sm text-gray-600">
              Everything about <span className="font-medium text-gray-800">{item.label}</span> and
              the pages that show it.
            </p>
            <p className="mb-4 text-xs text-gray-500">
              Super Admin: always can edit everything, so it is not listed.
            </p>
            <AccessTable rows={itemRows} current={current} changed={edits} onChange={setAccess} />
          </Panel>
        )}
      </div>

      {changeCount ? (
        <div className="sticky bottom-0 z-10 mt-6 flex flex-wrap items-end gap-3 rounded-xl border border-yellow-200 bg-yellow-50 p-4">
          <div className="min-w-0 flex-1 basis-64">
            <Field label="Reason for change" htmlFor="role-field-reason">
              <input
                id="role-field-reason"
                className={inputClass}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                maxLength={1000}
                placeholder="For example: insurers should not see supplier details"
              />
            </Field>
          </div>
          <button
            type="button"
            className={buttonClass('secondary')}
            disabled={saving}
            onClick={() => {
              setEdits({});
              setReason('');
            }}
          >
            Discard
          </button>
          <button
            type="button"
            className={buttonClass()}
            disabled={saving || !reason.trim()}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : `Save ${changeCount} change${changeCount === 1 ? '' : 's'}`}
          </button>
        </div>
      ) : null}
    </>
  );
}

function countChanges(edits: Record<string, Access>, keys: string[]) {
  const wanted = new Set(keys);
  return Object.keys(edits).filter((cell) => wanted.has(cell.slice(cell.indexOf('|') + 1))).length;
}

/**
 * One role: every sidebar page it opens, grouped like the sidebar, and on each page what it can
 * see or change. Pages it cannot open can be shown too, greyed out.
 */
function RoleView({
  role,
  access,
  allAccess,
  current,
  changed,
  onChange,
}: {
  role: string;
  access: RoleAccessPreview | undefined;
  /** Every role's preview, to say which role opens a page this one cannot. */
  allAccess: Record<string, RoleAccessPreview> | undefined;
  current: (role: string, setting: Setting) => Access;
  changed: Record<string, Access>;
  onChange: (role: string, setting: Setting, access: Access) => void;
}) {
  const [showClosed, setShowClosed] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const isSuper = role === 'SUPER_ADMIN';
  const user = access ? previewUser(access) : undefined;
  const opens = (pageKey: string) => (user ? opensPage(pageKey, user) : true);
  const openCount = PORTAL_PAGES.filter((p) => opens(p.key)).length;
  const roleName = ROLE_LABELS[role] ?? role;
  const counts = (settings: Setting[]) => {
    const c = { hidden: 0, view: 0, edit: 0 };
    for (const s of settings) c[isSuper ? 'edit' : current(role, s)] += 1;
    return c;
  };

  return (
    <Panel title={roleName} className="min-w-0">
      <p className="text-sm text-gray-600">
        {ROLE_SCOPE[role] ??
          `Has the ${roleName} role. The pages below are the ones in their menu.`}
      </p>
      {user ? (
        <p className="mt-1 text-sm text-gray-600">
          Opens <span className="font-medium text-gray-800">{openCount}</span> of {PORTAL_PAGES.length}{' '}
          pages.
        </p>
      ) : (
        <p className="mt-2 rounded-lg border border-yellow-200 bg-yellow-50 px-3 py-2 text-xs text-yellow-900">
          Which pages this role opens could not be loaded (the server may need a restart). All pages
          are shown.
        </p>
      )}
      <div className="mt-3 mb-4">
        <Checkbox label="Also show pages this role cannot open" checked={showClosed} onChange={setShowClosed} />
      </div>

      <div className="flex flex-col gap-5">
        {PAGE_SECTIONS.map((section) => {
          const pages = PORTAL_PAGES.filter((p) => p.section === section && (showClosed || opens(p.key)));
          if (!pages.length) return null;
          return (
            <section key={section}>
              <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-gray-500 uppercase">{section}</h3>
              <ul className="flex flex-col gap-2">
                {pages.map((page) => {
                  const canOpen = opens(page.key);
                  const settings = page.settings.flatMap((key) => SETTING_BY_KEY.get(key) ?? []);
                  const c = counts(settings);
                  const expanded = !!open[page.key];
                  const pending = settings.filter((s) => cellKey(role, s.key) in changed).length;
                  if (!canOpen) {
                    const by = allAccess ? rolesOpening(page.key, allAccess) : [];
                    const teamsBy = allAccess ? teamsOpening(page.key, allAccess) : [];
                    return (
                      <li key={page.key} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-dashed border-gray-200 px-4 py-2.5">
                        <span className="text-sm text-gray-400">{page.title}</span>
                        <span className="text-xs text-gray-500">
                          Not in their menu ·{' '}
                          {by.length || teamsBy.length ? (
                            <>
                              opened by{' '}
                              <span className="font-medium text-gray-700">
                                {[...by.map((r) => ROLE_LABELS[r] ?? r), ...teamsBy].join(', ')}
                              </span>
                            </>
                          ) : (
                            <span className="font-medium text-gray-700">Super Admin only</span>
                          )}
                        </span>
                      </li>
                    );
                  }
                  return (
                    <li key={page.key} className="rounded-lg border border-gray-200">
                      {settings.length ? (
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => setOpen((prev) => ({ ...prev, [page.key]: !expanded }))}
                          className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-left"
                        >
                          <span className="mr-auto text-sm font-medium text-gray-800">
                            <span aria-hidden="true" className="mr-2 inline-block w-3 text-gray-400">
                              {expanded ? '▾' : '▸'}
                            </span>
                            {page.title}
                          </span>
                          {pending ? <span className="text-xs font-medium text-yellow-800">{pending} unsaved</span> : null}
                          <span className="flex flex-wrap gap-1.5">
                            {(['edit', 'view', 'hidden'] as Access[]).map((a) =>
                              c[a] ? (
                                <span key={a} className={cx('rounded-md border px-1.5 py-0.5 text-[11px] font-medium', accessTone[a])}>
                                  {c[a]} {a === 'edit' ? 'can edit' : a === 'view' ? 'view only' : 'hidden'}
                                </span>
                              ) : null,
                            )}
                          </span>
                        </button>
                      ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
                          <span className="pl-5 text-sm font-medium text-gray-800">{page.title}</span>
                          <span className="text-xs text-gray-500">Opens it; nothing on it is set here</span>
                        </div>
                      )}
                      {expanded ? (
                        <div className="border-t border-gray-100 px-4 py-3">
                          {page.note ? <p className="mb-3 text-xs text-gray-500">{page.note}</p> : null}
                          <ul className="flex flex-col divide-y divide-gray-100">
                            {settings.map((setting) => {
                              const others = pagesFor(setting.key).filter((p) => p.key !== page.key && opens(p.key));
                              return (
                                <li key={setting.key} className="grid gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_10rem] sm:items-center">
                                  <div className="min-w-0">
                                    <p className="text-sm text-gray-800">{setting.label}</p>
                                    <p className="text-xs text-gray-500">
                                      {sectionFor(setting, page)}
                                      {others.length ? ` · also on ${pageList(others.map((p) => p.title))}` : ''}
                                    </p>
                                  </div>
                                  {isSuper ? (
                                    <span className={cx('rounded-md border px-2 py-1 text-center text-xs font-medium', accessTone.edit)}>
                                      Can edit
                                    </span>
                                  ) : (
                                    <AccessSelect
                                      idPrefix={`fp-role-${page.key}`}
                                      role={role}
                                      setting={setting}
                                      value={current(role, setting)}
                                      changed={cellKey(role, setting.key) in changed}
                                      onChange={(next) => onChange(role, setting, next)}
                                    />
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <p className="mt-5 text-xs leading-relaxed text-gray-500">
        To give someone a page that is not in their menu, add the role that opens it to that person
        in Administration › People & access. “Opens it; nothing on it is set here” means the page shows no information these settings
        control (for example Requests, Approvals or Depreciation settings), so what the role does there
        comes from the role alone.
      </p>
    </Panel>
  );
}

function ChoiceButton({
  selected,
  onClick,
  label,
  count,
  changed,
}: {
  selected: boolean;
  onClick: () => void;
  label: string;
  count?: number | string;
  changed: number;
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cx(
        'flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left text-sm transition-colors',
        selected ? 'bg-navy-50 font-medium text-navy-700' : 'text-gray-700 hover:bg-gray-50',
      )}
    >
      <span className="min-w-0 truncate">{label}</span>
      <span className="shrink-0 text-xs text-gray-400">
        {changed ? <span className="font-medium text-yellow-800">{changed} unsaved</span> : count}
      </span>
    </button>
  );
}

/** The app's own picker, tinted by the choice so a column of settings reads at a glance. */
function AccessSelect({
  idPrefix,
  role,
  setting,
  value,
  changed,
  onChange,
}: {
  idPrefix: string;
  role: string;
  setting: Setting;
  value: Access;
  changed: boolean;
  onChange: (access: Access) => void;
}) {
  const options: Access[] = setting.viewOnly ? ['hidden', 'view'] : ['hidden', 'view', 'edit'];
  return (
    <div className="min-w-[7.5rem]">
      <Select
        label=""
        htmlFor={`${idPrefix}-${role}-${setting.key}`}
        ariaLabel={`${ROLE_LABELS[role] ?? role}: ${setting.label}`}
        value={value}
        onChange={(next) => onChange(next as Access)}
        options={options.map((access) => ({
          value: access,
          label: access === 'view' && setting.viewOnly ? 'Can see' : ACCESS_LABELS[access],
        }))}
        className={cx('font-medium', accessTone[value], changed && 'ring-2 ring-yellow-500')}
      />
    </div>
  );
}

/**
 * Settings down the side, roles across the top. On a phone each setting becomes a card listing
 * the roles, because eleven columns cannot fit 375 px.
 */
function AccessTable({
  rows,
  current,
  changed,
  onChange,
}: {
  rows: Row[];
  current: (role: string, setting: Setting) => Access;
  changed: Record<string, Access>;
  onChange: (role: string, setting: Setting, access: Access) => void;
}) {
  const sections: { title: string; rows: Row[] }[] = [];
  for (const row of rows) {
    const last = sections.at(-1);
    if (last && last.title === row.section) last.rows.push(row);
    else sections.push({ title: row.section, rows: [row] });
  }
  const columns = EDITABLE_ROLES.length + 1;
  const isChanged = (role: string, setting: Setting) => cellKey(role, setting.key) in changed;

  return (
    <>
      <div className="hidden max-w-full overflow-x-auto rounded-lg border border-gray-200 md:block">
        <table className="w-full border-collapse text-left text-sm">
          <thead className="bg-gray-50 text-xs text-gray-500">
            <tr>
              <th rowSpan={2} className="sticky left-0 z-10 min-w-[14rem] bg-gray-50 px-4 py-2 align-bottom font-medium">
                Information
              </th>
              {ROLE_GROUPS.map((group) => (
                <th
                  key={group.title}
                  colSpan={group.roles.length}
                  scope="colgroup"
                  className="border-l border-gray-200 px-2 pt-2 text-center text-[11px] font-semibold tracking-wide text-gray-400 uppercase"
                >
                  {group.title}
                </th>
              ))}
            </tr>
            <tr>
              {ROLE_GROUPS.flatMap((group) =>
                group.roles.map((role, index) => (
                  <th
                    key={role}
                    scope="col"
                    className={cx('px-1.5 pt-1 pb-2 text-center font-medium text-gray-700', index === 0 && 'border-l border-gray-200')}
                  >
                    {ROLE_LABELS[role]}
                  </th>
                )),
              )}
            </tr>
          </thead>
          {sections.map((section, sectionIndex) => (
            <tbody key={`${section.title}-${sectionIndex}`}>
              {section.title ? (
                <tr className="border-t border-gray-200 bg-gray-50/60">
                  <th
                    colSpan={columns}
                    scope="colgroup"
                    className="px-4 pt-3 pb-1.5 text-[11px] font-semibold tracking-wide text-gray-500 uppercase"
                  >
                    {section.title}
                  </th>
                </tr>
              ) : null}
              {section.rows.map(({ setting, detail }) => (
                <tr key={setting.key} className="border-t border-gray-100">
                  <th scope="row" className="sticky left-0 z-10 bg-white px-4 py-2.5 align-top font-normal">
                    <span className="block text-gray-800">{setting.label}</span>
                    {detail ? <span className="mt-0.5 block text-xs text-gray-500">{detail}</span> : null}
                  </th>
                  {ROLE_GROUPS.flatMap((group) =>
                    group.roles.map((role, index) => (
                      <td key={role} className={cx('px-1.5 py-2 align-top', index === 0 && 'border-l border-gray-100')}>
                        <AccessSelect
                          idPrefix="fp-table"
                          role={role}
                          setting={setting}
                          value={current(role, setting)}
                          changed={isChanged(role, setting)}
                          onChange={(access) => onChange(role, setting, access)}
                        />
                      </td>
                    )),
                  )}
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      <div className="flex flex-col gap-4 md:hidden">
        {sections.map((section, sectionIndex) => (
          <section key={`${section.title}-${sectionIndex}`}>
            {section.title ? (
              <h3 className="mb-2 text-[11px] font-semibold tracking-wide text-gray-500 uppercase">
                {section.title}
              </h3>
            ) : null}
            <ul className="flex flex-col gap-3">
              {section.rows.map(({ setting, detail }) => (
                <li key={setting.key} className="rounded-lg border border-gray-200 p-3">
                  <p className="text-sm font-medium text-gray-800">{setting.label}</p>
                  {detail ? <p className="mt-0.5 text-xs text-gray-500">{detail}</p> : null}
                  {ROLE_GROUPS.map((group) => (
                    <div key={group.title} className="mt-3">
                      <p className="mb-1 text-[11px] font-semibold tracking-wide text-gray-400 uppercase">
                        {group.title}
                      </p>
                      <div className="flex flex-col gap-1.5">
                        {group.roles.map((role) => (
                          <div key={role} className="grid grid-cols-[1fr_8rem] items-center gap-2">
                            <span className="text-sm text-gray-700">{ROLE_LABELS[role]}</span>
                            <AccessSelect
                              idPrefix="fp-card"
                              role={role}
                              setting={setting}
                              value={current(role, setting)}
                              changed={isChanged(role, setting)}
                              onChange={(access) => onChange(role, setting, access)}
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}

import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { humaniseAction } from '../admin-insights';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useAction, usePages } from '../hooks';
import type { ImportBatch, References, Role, User } from '../types';
import { fetchAllPages, readTable } from '../transfer-files';
import { displayField, displayValue } from './ChangeRequests';
import { ExportRecords, FormTransfer } from './DataTransfer';
import { nameWithoutCode } from './People';
import {
  Checkbox,
  Avatar,
  Badge,
  Empty,
  ErrorNotice,
  Field,
  Loading,
  LoadMore,
  PageTitle,
  Panel,
  Select,
  displayDate,
  noticeClass,
  buttonClass,
  inputClass,
  useConfirmDialog,
  actionsClass,
  cx,
  tableWrapClass,
  searchFormClass,
  tableClass,
  fileInputClass,
  formStackClass,
} from './ui';
/** What needs attention about someone's sign-in; empty when all is fine. */
function signInNotes(user: User) {
  const notes: string[] = [];
  if (user.state === 'ACTIVE' && !user.emailVerifiedAt) notes.push('Email not verified');
  if (user.state === 'ACTIVE' && !user.portalAcceptedAt) notes.push('Notice not accepted');
  if (user.pendingEmail) notes.push('New email not confirmed');
  return notes;
}
export function UserAdmin() {
  const [staffSearch, setStaffSearch] = useState('');
  const query = usePages<User>('/users', { q: staffSearch.trim() || undefined });
  const refs = useQuery({
    queryKey: ['references'],
    queryFn: ({ signal }) => api<References>('/references', { signal }),
  });
  const action = useAction<{ message?: string }>();
  const [askConfirm, confirmDialog] = useConfirmDialog();
  const [email, setEmail] = useState('');
  const [showInvite, setShowInvite] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [designation, setDesignation] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [invite, setInvite] = useState(true);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<User>();
  const [roles, setRoles] = useState<Role[]>([]);
  const [selectedDisplayName, setSelectedDisplayName] = useState('');
  const [selectedEmail, setSelectedEmail] = useState('');
  const [selectedDesignation, setSelectedDesignation] = useState('');
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('');
  const [reason, setReason] = useState('');
  const [state, setState] = useState('ACTIVE');
  const [resendingId, setResendingId] = useState<string>();
  const resendInFlight = useRef(false);
  const editor = useRef<HTMLDivElement>(null);
  // The panel opens above the list: bring it into view, so a click far down the list shows it.
  const showEditor = () => {
    editor.current?.scrollIntoView({ block: 'start' });
    editor.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (selected) showEditor();
  }, [selected]);
  // Team membership management (Super Admin only)
  const [teamToAdd, setTeamToAdd] = useState('');
  const [teamLevel, setTeamLevel] = useState('MEMBER');
  const [teamMessage, setTeamMessage] = useState('');
  const teamAction = useAction<{ message?: string }>();
  const users = query.data?.pages.flatMap((page) => page.items) ?? [];
  // The selected person as last fetched, so team changes show straight away.
  const selectedTeams = (users.find((u) => u.id === selected?.id) ?? selected)?.teams ?? [];
  // Team changes save straight away and use the one Reason box below; when it is empty the audit
  // log still records where the change was made.
  const teamReason = () => reason.trim() || 'Team membership changed in People & access';
  async function approve(event: FormEvent) {
    event.preventDefault();
    setMessage('');
    const result = await action
      .mutateAsync({
        path: invite ? '/invitations' : '/approved-emails',
        body: invite
          ? {
              email: email.trim(),
              displayName: displayName.trim(),
              designation: designation.trim() || null,
              departmentId: departmentId || null,
            }
          : { email: email.trim() },
        idempotent: true,
      })
      .catch(() => undefined);
    if (result) {
      setMessage(
        result.message ?? (invite ? 'Invitation queued.' : 'Email approved for registration.'),
      );
      setEmail('');
      setDisplayName('');
      setDesignation('');
      setDepartmentId('');
    }
  }
  function select(user: User) {
    // Already open: nothing changes for the effect above, so scroll to the panel here.
    if (user.id === selected?.id) showEditor();
    setSelected(user);
    setRoles([...user.roles]);
    setSelectedDisplayName(user.displayName);
    setSelectedEmail(user.email);
    setSelectedDesignation(user.designation || '');
    setSelectedDepartmentId(user.departmentId || '');
    setState(user.state === 'DISABLED' ? 'DISABLED' : 'ACTIVE');
    setReason('');
    action.reset();
  }
  async function resendInvitation(user: User) {
    if (
      (user.state !== 'INVITED' && user.state !== 'DIRECTORY') ||
      resendInFlight.current ||
      action.isPending
    )
      return;
    resendInFlight.current = true;
    setResendingId(user.id);
    setMessage('');
    try {
      const result = await action
        .mutateAsync({
          path: '/invitations',
          body: {
            email: user.email,
            displayName: user.displayName,
            designation: user.designation ?? null,
            departmentId: user.departmentId ?? null,
          },
        })
        .catch(() => undefined);
      if (result)
        setMessage('Invitation queued again. Earlier invitation links have been replaced.');
    } finally {
      resendInFlight.current = false;
      setResendingId(undefined);
    }
  }
  async function edit(event: FormEvent) {
    event.preventDefault();
    if (!selected || !reason.trim()) return;
    const result = await action
      .mutateAsync({
        path: `/users/${selected.id}`,
        method: 'PATCH',
        body: {
          ...(state !== (selected.state === 'INVITED' ? 'ACTIVE' : selected.state)
            ? { state }
            : {}),
          ...(roles.slice().sort().join(',') !== selected.roles.slice().sort().join(',')
            ? { roles }
            : {}),
          ...(selectedDisplayName.trim() !== selected.displayName
            ? { displayName: selectedDisplayName.trim() }
            : {}),
          ...(selectedEmail.trim().toLowerCase() !== selected.email
            ? { email: selectedEmail.trim() }
            : {}),
          designation: selectedDesignation.trim() || null,
          departmentId: selectedDepartmentId || null,
          reason: reason.trim(),
        },
        version: selected.version,
      })
      .then((value) => value.message ?? 'Account updated.')
      .catch(() => '');
    if (result) {
      setSelected(undefined);
      setMessage(result);
    }
  }
  async function sendPasswordReset() {
    if (!selected || !reason.trim() || action.isPending) return;
    const result = await action
      .mutateAsync({
        path: `/users/${selected.id}/password-reset`,
        body: { reason: reason.trim() },
        idempotent: true,
      })
      .then((value) => value.message ?? 'Password reset instructions sent.')
      .catch(() => '');
    if (result) {
      setSelected(undefined);
      setMessage(result);
    }
  }
  async function resetAuthenticator() {
    if (!selected || !reason.trim() || action.isPending) return;
    const sure = await askConfirm({
      title: `Reset ${selected.displayName}'s authenticator?`,
      message: 'They are signed out and set up a new authenticator at their next sign-in.',
      confirmLabel: 'Reset authenticator',
    });
    if (!sure) return;
    const result = await action
      .mutateAsync({ path: `/users/${selected.id}/mfa-reset`, body: { reason: reason.trim() }, idempotent: true })
      .then((value) => value.message ?? 'Authenticator reset.')
      .catch(() => '');
    if (result) {
      setSelected(undefined);
      setMessage(result);
    }
  }
  async function deleteUser() {
    if (!selected || !reason.trim() || action.isPending) return;
    const sure = await askConfirm({
      title: `Permanently delete ${selected.displayName}?`,
      message: 'This cannot be undone. People with any history cannot be deleted; disable them instead.',
      confirmLabel: 'Delete user',
      danger: true,
    });
    if (!sure) return;
    const result = await action
      .mutateAsync({ path: `/users/${selected.id}`, method: 'DELETE', body: { reason: reason.trim() }, idempotent: true })
      .then((value) => value.message ?? 'User deleted.')
      .catch(() => '');
    if (result) {
      setSelected(undefined);
      setMessage(result);
    }
  }
  async function addToTeam() {
    if (!selected || !teamToAdd || teamAction.isPending) return;
    setTeamMessage('');
    const result = await teamAction
      .mutateAsync({
        path: `/teams/${teamToAdd}/members`,
        method: 'POST',
        body: { email: selected.email, level: teamLevel, reason: teamReason() },
        idempotent: true,
      })
      .then((value) => value.message ?? 'Added to team.')
      .catch((error) => {
        setTeamMessage(error instanceof Error ? error.message : 'Could not add to team.');
        return null;
      });
    if (result) {
      setTeamMessage(result);
      setTeamToAdd('');
      setTeamLevel('MEMBER');
      void query.refetch();
    }
  }
  async function changeTeamLevel(teamId: string, level: 'LEAD' | 'MEMBER') {
    if (!selected || teamAction.isPending) return;
    setTeamMessage('');
    const result = await teamAction
      .mutateAsync({
        path: `/teams/${teamId}/members/${selected.id}`,
        method: 'PUT',
        body: { level, reason: teamReason() },
        idempotent: true,
      })
      .then((value) => value.message ?? 'Team level updated.')
      .catch((error) => {
        setTeamMessage(error instanceof Error ? error.message : 'Could not update team level.');
        return null;
      });
    if (result) {
      setTeamMessage(result);
      void query.refetch();
    }
  }
  async function removeFromTeam(teamId: string) {
    if (!selected || teamAction.isPending) return;
    setTeamMessage('');
    const result = await teamAction
      .mutateAsync({
        path: `/teams/${teamId}/members/${selected.id}`,
        method: 'DELETE',
        body: { reason: teamReason() },
        idempotent: true,
      })
      .then((value) => value.message ?? 'Removed from team.')
      .catch((error) => {
        setTeamMessage(error instanceof Error ? error.message : 'Could not remove from team.');
        return null;
      });
    if (result) {
      setTeamMessage(result);
      void query.refetch();
    }
  }
  return (
    <>
      {confirmDialog}
      <PageTitle
        eyebrow="ADMINISTRATION"
        title="People & access"
        description="Invite staff, set their roles and manage sign-in access."
        action={
          <button
            type="button"
            className={buttonClass(showInvite ? 'secondary' : 'primary')}
            onClick={() => setShowInvite(!showInvite)}
            aria-expanded={showInvite}
          >
            {showInvite ? 'Close' : 'Invite person'}
          </button>
        }
      />
      <ErrorNotice
        error={action.error}
        retry={() => {
          void query.refetch();
        }}
      />
      {message ? (
        <div className={noticeClass('success')} role="status">
          {message}
        </div>
      ) : null}
      {showInvite ? (
        <div className="mb-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
          <Panel title="Invite a person">
            <form className={formStackClass} onSubmit={approve}>
              <Field label="Work email" htmlFor="admin-email">
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="off"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  maxLength={254}
                />
              </Field>
              <Checkbox label="Send an invitation to this email" checked={invite} onChange={setInvite} />
              {invite ? (
                <>
                  <Field label="Employee name" htmlFor="admin-displayName">
                    <input
                      id="admin-displayName"
                      value={displayName}
                      onChange={(event) => setDisplayName(event.target.value)}
                      required
                      maxLength={120}
                    />
                  </Field>
                  <Field label="Designation" htmlFor="admin-designation">
                    <input
                      id="admin-designation"
                      value={designation}
                      onChange={(event) => setDesignation(event.target.value)}
                      maxLength={120}
                      placeholder="For example, Occupational Therapist"
                    />
                  </Field>
                  <Select
                    label="Employee department"
                    htmlFor="admin-department"
                    value={departmentId}
                    onChange={setDepartmentId}
                    options={[
                      { value: '', label: 'Not set' },
                      ...(refs.data?.departments
                        .filter((department) => department.active)
                        .map((department) => ({ value: department.id, label: department.name })) ??
                        []),
                    ]}
                  />
                </>
              ) : null}
              <button className={buttonClass()} disabled={action.isPending}>
                {action.isPending
                  ? 'Saving...'
                  : invite
                    ? 'Approve & send invitation'
                    : 'Approve email'}
              </button>
              <p className="muted small-text">
                Name, designation and department are shown to signed-in staff on the scanned asset
                page. Registration grants Employee access only; staff roles are assigned separately.
              </p>
            </form>
          </Panel>
          <aside className="self-start rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-600">
            <h2 className="mb-2 text-sm font-semibold text-navy-900">How access works</h2>
            <ul className="list-disc space-y-1.5 pl-4">
              <li>
                Invite people with their own work email. Employee numbers can't be used to sign in.
              </li>
              <li>
                Admins manage assets and user access; IT handles support. One person can hold more
                than one role.
              </li>
              <li>
                Admin and IT accounts must set up two-step sign-in. The last active admin can't be
                removed.
              </li>
            </ul>
          </aside>
        </div>
      ) : null}
      {selected ? (
        <div ref={editor} tabIndex={-1} className="scroll-mt-20 outline-none">
        <Panel title={`Update access · ${selected.displayName}`}>
          <dl className="m-0 mb-5 grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg bg-gray-50 px-4 py-3 text-sm sm:grid-cols-4 [&_dd]:m-0 [&_dd]:text-gray-800 [&_dt]:mb-0.5 [&_dt]:text-xs [&_dt]:text-gray-500">
            <div>
              <dt>Sign-in</dt>
              <dd>
                <Badge
                  value={selected.state}
                  label={selected.state === 'DIRECTORY' ? 'No login' : undefined}
                />
              </dd>
            </div>
            <div>
              <dt>Email verified</dt>
              <dd>{selected.emailVerifiedAt ? displayDate(selected.emailVerifiedAt) : 'Not yet'}</dd>
            </div>
            <div>
              <dt>Notice accepted</dt>
              <dd>{selected.portalAcceptedAt ? displayDate(selected.portalAcceptedAt) : 'Not yet'}</dd>
            </div>
            <div>
              <dt>Reports to</dt>
              <dd>{selected.managerName || <span className="text-gray-400">—</span>}</dd>
            </div>
          </dl>
          <FormTransfer
            formId={`people-access:${selected.id}`}
            fields={[
              { key: 'displayName', required: true },
              { key: 'email', required: true },
              {
                key: 'roles',
                type: 'list',
                required: true,
                options: ['EMPLOYEE', 'FINANCE', 'EXECUTIVE', 'SUPER_ADMIN'],
              },
              { key: 'state', required: true, options: ['ACTIVE', 'DISABLED'] },
              { key: 'designation' },
              { key: 'departmentId' },
              { key: 'reason', required: true },
            ]}
            values={{
              displayName: selectedDisplayName,
              email: selectedEmail,
              roles,
              state,
              designation: selectedDesignation,
              departmentId: selectedDepartmentId,
              reason,
            }}
            disabled={action.isPending}
            description="Loads access changes for this selected account only. Review the roles and reason before saving."
            onImport={(record) => {
              if ('displayName' in record) setSelectedDisplayName(String(record.displayName ?? ''));
              if ('email' in record) setSelectedEmail(String(record.email ?? ''));
              if (Array.isArray(record.roles)) setRoles(record.roles as Role[]);
              if ('state' in record) setState(String(record.state));
              if ('designation' in record) setSelectedDesignation(String(record.designation ?? ''));
              if ('departmentId' in record)
                setSelectedDepartmentId(String(record.departmentId ?? ''));
              if ('reason' in record) setReason(String(record.reason ?? ''));
            }}
          />
          <form className={cx(formStackClass, 'mt-5')} onSubmit={edit}>
            <Field label="Employee name" htmlFor="staff-display-name">
              <input
                id="staff-display-name"
                value={selectedDisplayName}
                onChange={(event) => setSelectedDisplayName(event.target.value)}
                required
                maxLength={120}
              />
            </Field>
            <Field
              label="Work email"
              htmlFor="staff-email"
              hint={
                selected.pendingEmail
                  ? `Pending confirmation: ${selected.pendingEmail}`
                  : 'Changing an active user email sends a verification link to the new address.'
              }
            >
              <input
                id="staff-email"
                type="email"
                value={selectedEmail}
                onChange={(event) => setSelectedEmail(event.target.value)}
                required
                maxLength={254}
              />
            </Field>
            <fieldset className="m-0 block rounded-lg border border-gray-200 px-4 pt-2 pb-3">
              <legend className="px-1 text-sm font-medium text-gray-700">Roles</legend>
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                {(['EMPLOYEE', 'FINANCE', 'EXECUTIVE', 'SUPER_ADMIN'] as Role[]).map((role) => (
                  <Checkbox
                    key={role}
                    label={role.replace('_', ' ').toLowerCase().replace(/(^|\s)\S/g, (s) => s.toUpperCase())}
                    checked={roles.includes(role)}
                    onChange={(checked) =>
                      setRoles(checked ? [...roles, role] : roles.filter((value) => value !== role))
                    }
                  />
                ))}
              </div>
            </fieldset>
            <Field label="Account status" htmlFor="account-state">
              <Select
                label=""
                htmlFor="account-state"
                value={state}
                onChange={setState}
                options={[
                  { value: 'ACTIVE', label: 'Active' },
                  { value: 'DISABLED', label: 'Disabled' },
                ]}
              />
            </Field>
            <Field label="Designation" htmlFor="staff-designation">
              <input
                id="staff-designation"
                value={selectedDesignation}
                onChange={(event) => setSelectedDesignation(event.target.value)}
                maxLength={120}
                placeholder="For example, Occupational Therapist"
              />
            </Field>
            <Select
              label="Employee department"
              htmlFor="staff-department"
              value={selectedDepartmentId}
              onChange={setSelectedDepartmentId}
              options={[
                { value: '', label: 'Not set' },
                ...(refs.data?.departments.map((department) => ({
                  value: department.id,
                  label: `${department.name}${department.active ? '' : ' (inactive)'}`,
                })) ?? []),
              ]}
            />
            {/* block: an old global rule makes every fieldset a wrapping flex row. */}
            <fieldset className="m-0 block min-w-0 rounded-lg border border-gray-200 px-4 pt-2 pb-4">
              <legend className="px-1 text-sm font-medium text-gray-700">Teams</legend>
              <p className="m-0 text-xs text-gray-500">
                Team membership gives this person access to team assets. Adding or removing a team
                signs them out so the change takes effect straight away.
              </p>
              {teamMessage ? (
                <div className={cx(noticeClass(), 'mt-3')} role="status">{teamMessage}</div>
              ) : null}
              {selectedTeams.length ? (
                <ul className="m-0 mt-3 grid list-none gap-2 p-0">
                  {selectedTeams.map((membership) => {
                    const team = (refs.data?.teams ?? []).find((t) => t.id === membership.teamId);
                    return (
                      <li
                        key={membership.teamId}
                        className="flex w-full flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2"
                      >
                        <span className="min-w-0 flex-1">
                          <strong className="block text-sm text-gray-900">{team ? team.name : membership.teamCode}</strong>
                          <span className="block font-mono text-xs text-gray-500">{membership.teamCode}</span>
                        </span>
                        <div className="w-32">
                          <Select
                            label=""
                            ariaLabel={`Level in ${team ? team.name : membership.teamCode}`}
                            htmlFor={`team-level-${membership.teamId}`}
                            value={membership.level}
                            onChange={(value) =>
                              void changeTeamLevel(membership.teamId, value as 'LEAD' | 'MEMBER')
                            }
                            options={[
                              { value: 'MEMBER', label: 'Member' },
                              { value: 'LEAD', label: 'Lead' },
                            ]}
                          />
                        </div>
                        <button
                          className={buttonClass('secondary', 'sm')}
                          type="button"
                          disabled={teamAction.isPending}
                          onClick={() => void removeFromTeam(membership.teamId)}
                        >
                          Remove
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="m-0 mt-3 text-sm text-gray-500">Not a member of any team yet.</p>
              )}
              <div className="mt-4 grid items-end gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
                <Select
                  label="Add to team"
                  htmlFor="team-to-add"
                  value={teamToAdd}
                  onChange={setTeamToAdd}
                  options={[
                    { value: '', label: 'Select a team' },
                    ...((refs.data?.teams ?? []).filter((t) => t.active).map((t) => ({
                      value: t.id,
                      label: `${t.name} (${t.code})`,
                    })) ?? []),
                  ]}
                />
                <Select
                  label="Level"
                  htmlFor="team-level-new"
                  value={teamLevel}
                  onChange={setTeamLevel}
                  options={[
                    { value: 'MEMBER', label: 'Member' },
                    { value: 'LEAD', label: 'Lead' },
                  ]}
                />
                <button
                  className={cx(buttonClass('secondary'), 'h-10 max-sm:w-full')}
                  type="button"
                  disabled={
                    !teamToAdd ||
                    selectedTeams.some((t) => t.teamId === teamToAdd) ||
                    teamAction.isPending
                  }
                  onClick={addToTeam}
                >
                  {teamAction.isPending ? 'Saving…' : 'Add to team'}
                </button>
              </div>
              <p className="m-0 mt-2 text-xs text-gray-500">
                Team changes save straight away. The reason below, if filled in, is recorded with them.
              </p>
            </fieldset>
            <div>
              <Field
                label="Reason"
                htmlFor="access-reason"
                hint="Needed to save, send a password reset link, reset the authenticator or delete. Also recorded with team changes."
              >
                <textarea
                  id="access-reason"
                  className={cx(inputClass, 'h-auto min-h-20 resize-y py-2')}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                  maxLength={5000}
                />
              </Field>
            </div>
            <div className={actionsClass}>
              <button
                className={buttonClass()}
                disabled={action.isPending || !roles.length || !reason.trim()}
              >
                Save account access
              </button>
              <button
                className={buttonClass('secondary')}
                type="button"
                disabled={action.isPending || !reason.trim()}
                onClick={() => void sendPasswordReset()}
              >
                Send password reset link
              </button>
              <button
                className={buttonClass('secondary')}
                type="button"
                disabled={action.isPending || !reason.trim()}
                title="For a lost or new phone: they set up a new authenticator at next sign-in"
                onClick={() => void resetAuthenticator()}
              >
                Reset authenticator
              </button>
              <button
                className={buttonClass('secondary')}
                type="button"
                onClick={() => setSelected(undefined)}
              >
                Cancel
              </button>
              <button
                className={cx(buttonClass('ghost'), 'ml-auto text-red-700 hover:bg-red-50')}
                type="button"
                disabled={action.isPending || !reason.trim()}
                onClick={() => void deleteUser()}
              >
                Delete user
              </button>
            </div>
            <p className="m-0 text-xs text-gray-500">
              Delete only works for people with no history; for anyone else set Account status to Disabled.
            </p>
          </form>
        </Panel>
        </div>
      ) : null}
      <Panel
        title={`Staff accounts${query.data?.pages[0]?.totalCount !== undefined ? ` · ${query.data.pages[0].totalCount}` : ''}`}
        action={
          <ExportRecords
            name="staff-accounts"
            menuAlign="right"
            columns={[
              'id',
              'email',
              'pendingEmail',
              'displayName',
              'designation',
              'department',
              'roles',
              'state',
              'emailVerifiedAt',
              'portalAcceptedAt',
              'version',
            ]}
            load={async () =>
              (await fetchAllPages<User>('/users')).map((user) => ({
                id: user.id,
                email: user.email,
                pendingEmail: user.pendingEmail,
                displayName: user.displayName,
                designation: user.designation,
                department: user.department,
                roles: user.roles,
                state: user.state,
                emailVerifiedAt: user.emailVerifiedAt,
                portalAcceptedAt: user.portalAcceptedAt,
                version: user.version,
              }))
            }
          />
        }
      >
        <ErrorNotice
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
        {!query.isPending ? (
          <div className="mb-4">
            <Field label="Search staff" htmlFor="staff-search">
              <input
                id="staff-search"
                className={inputClass}
                type="search"
                value={staffSearch}
                onChange={(event) => setStaffSearch(event.target.value)}
                placeholder="Search name or work email"
                maxLength={120}
                autoComplete="off"
              />
            </Field>
            {/* The panel title already gives the full count; this line is about a search. */}
            <p className={cx('m-0 text-xs text-gray-500', staffSearch.trim() && 'mt-1.5')} aria-live="polite">
              {!staffSearch.trim()
                ? ''
                : query.isPlaceholderData
                  ? 'Searching...'
                  : query.data?.pages[0]?.totalCount !== undefined
                    ? `${query.data.pages[0].totalCount} ${query.data.pages[0].totalCount === 1 ? 'person matches' : 'people match'} your search`
                    : `${users.length} loaded`}
            </p>
          </div>
        ) : null}
        {query.isPending ? (
          <Loading />
        ) : users.length ? (
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Roles</th>
                  <th>Job title or department</th>
                  <th>Reports to</th>
                  <th>Holds</th>
                  <th>Sign-in</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => (
                  <tr key={user.id}>
                    <td>
                      <div className="flex items-center gap-3">
                        <Avatar userId={user.id} name={user.displayName} hasPhoto={user.hasPhoto} />
                        <div className="max-w-52 min-w-0">
                          <span className="block truncate font-medium text-gray-900" title={user.displayName}>
                            {user.displayName}
                          </span>
                          <span className="block truncate text-xs text-gray-500" title={user.email}>{user.email}</span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {user.roles.map((role) => (
                          <Badge key={role} value={role} />
                        ))}
                      </div>
                    </td>
                    <td>
                      {user.designation || (user.department ? null : <span className="text-gray-400">—</span>)}
                      {user.department ? (
                        <span className={cx('block', user.designation && 'text-xs text-gray-500')}>
                          {user.department}
                        </span>
                      ) : null}
                    </td>
                    {/* On a phone this is on the person's manage panel instead, to keep cards short. */}
                    <td className="max-[650px]:hidden!">
                      {user.managerName ? (
                        <span title={user.managerName}>{nameWithoutCode(user.managerName)}</span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className={user.assetsHeld ? undefined : 'max-[650px]:hidden!'}>
                      {user.assetsHeld ? (
                        <Link to={`/assets?holderId=${user.id}`} className="font-medium tabular-nums">
                          {user.assetsHeld} {user.assetsHeld === 1 ? 'asset' : 'assets'}
                        </Link>
                      ) : (
                        <span className="text-gray-400">None</span>
                      )}
                    </td>
                    <td>
                      <Badge
                        value={user.state}
                        label={user.state === 'DIRECTORY' ? 'No login' : undefined}
                      />
                      {signInNotes(user).map((note) => (
                        <span key={note} className="mt-1 block text-xs whitespace-nowrap text-yellow-800">
                          {note}
                        </span>
                      ))}
                    </td>
                    <td data-label="">
                      <div className="flex justify-end gap-2">
                        {user.state === 'INVITED' || user.state === 'DIRECTORY' ? (
                          <button
                            className={buttonClass('secondary', 'sm')}
                            type="button"
                            disabled={action.isPending || !!resendingId}
                            onClick={() => {
                              void resendInvitation(user);
                            }}
                            aria-label={`Resend invitation to ${user.displayName}`}
                          >
                            {resendingId === user.id
                              ? 'Queuing...'
                              : user.state === 'DIRECTORY'
                                ? 'Invite'
                                : 'Resend'}
                          </button>
                        ) : null}
                        <button
                          className={buttonClass('secondary', 'sm')}
                          type="button"
                          disabled={action.isPending || !!resendingId}
                          onClick={() => select(user)}
                          aria-label={`Manage ${user.displayName}`}
                        >
                          Manage
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : !query.error ? (
          <Empty title="No staff accounts found">
            Approved staff appear here after invitation or registration.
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
    </>
  );
}
interface AuditEvent {
  id: string;
  occurredAt: string;
  changes?: unknown;
  action?: string;
  eventType?: string;
  entityType?: string;
  entityId?: string;
  actorId?: string;
  actorName?: string | null;
  summary?: unknown;
  requestId?: string;
}
/** Plain words for recorded events. One that is not listed shows its own name, tidied. */
const EVENT_WORDS: Record<string, string> = {
  LOGIN: 'Signed in',
  LOGIN_MFA: 'Signed in',
  LOGOUT_ALL: 'Signed out on every device',
  MFA_ENROLLMENT_STARTED: 'Started setting up two-step sign-in',
  MFA_ENROLLED: 'Set up two-step sign-in',
  MFA_RECOVERY_USED: 'Used a recovery code to sign in',
  ADMIN_MFA_RESET: 'Two-step sign-in reset by an admin',
  PASSWORD_RESET_REQUESTED: 'Asked for a password reset',
  ADMIN_PASSWORD_RESET_REQUESTED: 'Password reset link sent by an admin',
  PORTAL_ACCESS_ACCEPTED: 'Accepted the staff notice',
  INVITED: 'Invitation sent',
  INVITE_PREPARED: 'Account prepared, no email sent',
  INVITE_ACCEPTED: 'Accepted the invitation',
  ACCESS_CHANGED: 'Roles or account status changed',
  STAFF_PROFILE_UPDATED: 'Staff details changed',
  SELF_PROFILE_UPDATED: 'Changed their own profile',
  ADMIN_USER_DELETED: 'Person deleted',
  OPERATOR_BOOTSTRAP: 'First admin account created',
  ROLE_FIELDS_UPDATED: 'Field permissions changed',
  VIEW_AS_STARTED: 'Viewed the portal as someone else',
  SMTP_ACCEPTED: 'Email sent',
  EMAIL_RETRY_SCHEDULED: 'Email delayed, will be tried again',
  EMAIL_DEAD_LETTERED: 'Email could not be sent',
  EMAIL_SETTING_UPDATED: 'Email switched or reworded',
  ZOHO_SYNC_COMPLETED: 'Staff list updated from Zoho',
  ZOHO_LINKED: 'Linked to their Zoho record',
  ZOHO_UNLINKED: 'Unlinked from their Zoho record',
  PUSH_ANNOUNCEMENT_SENT: 'Announcement alert sent to devices',
  ASSET_UPDATED_BY_APPROVAL: 'Asset changed after approval',
  ASSIGNMENT_ACKNOWLEDGED: 'Holder answered about an asset',
  KIT_PART_ATTACHED: 'Part added to an asset',
  KIT_PART_DETACHED: 'Part removed from an asset',
  INVENTORY_MIN_STOCK_SET: 'Low-stock level set',
  STOCKTAKE_RESULT_RECORDED: 'Physical check recorded',
  STOCKTAKE_COMPLETED: 'Physical check round finished',
  FINANCE_SUBMITTED: 'Sent to Finance',
  FINANCE_RESUBMITTED: 'Sent to Finance again',
  FINANCE_APPROVED: 'Approved by Finance',
  FINANCE_REJECTED: 'Sent back by Finance',
  MASTER_CREATED: 'List entry added',
  MASTER_UPDATED: 'List entry changed',
  ASSET_TYPE_POLICY_UPDATED: 'Rule for an asset type changed',
  IMPORT_STAGED: 'Import file uploaded for review',
  IMPORT_COMMITTED: 'Imported rows added as assets',
  TRANSFER_PREVIEWED: 'Bulk import checked',
  TRANSFER_COMMITTED: 'Bulk import saved',
  IT_OPENING_SET: 'Income tax opening value set',
};
/** Event names too general to explain without the record they belong to. */
const RECORD_EVENT_WORDS: Record<string, Record<string, string>> = {
  ASSET_CHANGE_REQUEST: {
    CREATED: 'Asset edit sent for approval',
    APPROVED: 'Asset edit approved',
    REJECTED: 'Asset edit rejected',
  },
  ROLE_FIELD_PERMISSIONS: { UPDATED: 'Field permissions changed' },
};
const RECORD_WORDS: Record<string, string> = {
  ROLE_FIELD_PERMISSIONS: 'Field permissions',
  USER: 'Person',
  ZOHO_SYNC: 'Staff list',
  EMAIL_DELIVERY: 'Email',
  IN_APP_ANNOUNCEMENT: 'Announcement',
  PUSH_ANNOUNCEMENT: 'Announcement',
  ASSET_REQUEST: 'Request',
  ASSET_CHANGE_REQUEST: 'Asset edit',
  ASSET_TYPE_POLICY: 'Asset type',
  DATA_TRANSFER: 'Bulk import',
  REFERENCE: 'List entry',
  VERIFICATION_CYCLE: 'Physical check',
  INVENTORY_MIN_STOCK: 'Low-stock level',
};
interface AuditDetail {
  name: string;
  /** Set when the event recorded the old value too. */
  was?: string;
  now: string;
}
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
/** What an event recorded, as readable lines; old and new values become one line per field. */
export function auditDetails(changes: unknown): AuditDetail[] {
  if (typeof changes === 'string' && changes) return [{ name: 'Note', now: changes }];
  if (!isRecord(changes)) return [];
  // Only an email's "result" holds an event name; elsewhere REJECTED or INVITED is a plain status.
  const say = (value: unknown, field: string) =>
    (field === 'result' && typeof value === 'string' && EVENT_WORDS[value]) || displayValue(value, field);
  const [was, now] = 'before' in changes || 'after' in changes ? ['before', 'after'] : ['from', 'to'];
  const before = changes[was];
  const after = changes[now];
  const lines: AuditDetail[] = [];
  if (isRecord(before) || isRecord(after)) {
    const old = isRecord(before) ? before : undefined;
    const next = isRecord(after) ? after : {};
    for (const key of new Set([...Object.keys(old ?? {}), ...Object.keys(next)])) {
      if (['version', 'updatedAt'].includes(key)) continue;
      if (JSON.stringify(old?.[key] ?? null) === JSON.stringify(next[key] ?? null)) continue;
      lines.push({ name: displayField(key), was: old && say(old[key], key), now: say(next[key], key) });
    }
  } else if (was in changes || now in changes) {
    lines.push({ name: 'Change', was: was in changes ? say(before, was) : undefined, now: say(after, now) });
  }
  for (const [key, value] of Object.entries(changes))
    // "target" is the code behind the label of a "view as" event.
    if (key !== was && key !== now && value != null && value !== '' && !(key === 'target' && changes.label))
      lines.push({ name: displayField(key), now: say(value, key) });
  return lines;
}
/** One event; "Show" opens a full-width line below it, so rows keep the same height. */
function AuditRow({ item }: { item: AuditEvent }) {
  const [open, setOpen] = useState(false);
  const detailsId = useId();
  const event = item.action ?? item.eventType ?? 'Recorded event';
  const record = item.entityType ?? '';
  const activity =
    RECORD_EVENT_WORDS[record.toUpperCase()]?.[event] ?? EVENT_WORDS[event] ?? humaniseAction(event);
  const details = auditDetails(item.changes);
  if (item.entityId) details.push({ name: 'Record ID', now: item.entityId });
  return (
    <>
      <tr>
        <td className="text-gray-500">
          <time dateTime={item.occurredAt}>{displayDate(item.occurredAt, true)}</time>
        </td>
        <td className="font-medium text-gray-900">{activity}</td>
        <td>
          {RECORD_WORDS[record.toUpperCase()] ??
            (humaniseAction(record) || <span className="text-gray-400">—</span>)}
        </td>
        <td>
          {item.actorId ? (
            <span title={item.actorId}>{item.actorName ?? 'Removed account'}</span>
          ) : (
            'System'
          )}
        </td>
        <td>
          {details.length ? (
            <button
              type="button"
              className="inline-flex h-8 items-center gap-1 rounded text-sm font-medium text-navy-700 hover:text-navy-500 focus-visible:outline-2 focus-visible:outline-navy-500"
              aria-expanded={open}
              aria-controls={detailsId}
              aria-label={`${open ? 'Hide' : 'Show'} details: ${activity}, ${displayDate(item.occurredAt, true)}`}
              onClick={() => setOpen(!open)}
            >
              {open ? 'Hide' : 'Show'}
              <svg viewBox="0 0 16 16" className={cx('size-3.5', open && 'rotate-180')} aria-hidden="true">
                <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" />
              </svg>
            </button>
          ) : (
            <span className="text-gray-400">—</span>
          )}
        </td>
      </tr>
      {open ? (
        <tr id={detailsId}>
          <td colSpan={5} className="whitespace-normal!">
            <dl className="m-0 grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-x-6 gap-y-1.5 rounded-lg bg-gray-50 px-4 py-3 text-sm">
              {details.map((line, index) => (
                <div key={index} className="contents">
                  <dt className="text-gray-500">{line.name}</dt>
                  <dd className="m-0 break-words text-gray-800">
                    {line.was !== undefined ? (
                      <>
                        <span className="text-gray-500">{line.was}</span>
                        <span aria-hidden="true"> → </span>
                        <span className="sr-only"> changed to </span>
                      </>
                    ) : null}
                    {line.now}
                  </dd>
                </div>
              ))}
            </dl>
          </td>
        </tr>
      ) : null}
    </>
  );
}
export function AuditView() {
  const [entityType, setEntityType] = useState('');
  const query = usePages<AuditEvent>('/audit-events', { entityType: entityType || undefined });
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRATION"
        title="Audit trail"
        description="Who did what and when, across assets, people, requests and support."
      />
      <Panel>
        {/* One line: the filter on the left, Export on the right, both the same height. */}
        <div className="mb-4 flex items-end justify-between gap-3 [&_button[aria-haspopup]]:h-10 [&>.field]:max-w-xs [&>.field]:flex-1">
          <Select
            label="Record type"
            htmlFor="audit-entity"
            value={entityType}
            onChange={setEntityType}
            options={[
              { value: '', label: 'All records' },
              { value: 'asset', label: 'Asset' },
              { value: 'assignment', label: 'Assignment' },
              { value: 'ticket', label: 'Ticket' },
              { value: 'USER', label: 'Person' },
              { value: 'asset_request', label: 'Request' },
              { value: 'subscription', label: 'Subscription' },
              { value: 'vendor', label: 'Vendor' },
              { value: 'location', label: 'Location' },
              { value: 'EMAIL_DELIVERY', label: 'Email' },
              { value: 'ZOHO_SYNC', label: 'Staff list' },
            ]}
          />
          <ExportRecords
            name="audit-trail"
            menuAlign="right"
            columns={[
              'id',
              'occurredAt',
              'action',
              'entityType',
              'entityId',
              'actorName',
              'actorId',
              'requestId',
              'changes',
            ]}
            load={async () =>
              (
                await fetchAllPages<AuditEvent>('/audit-events', {
                  entityType: entityType || undefined,
                })
              ).map((item) => ({
                id: item.id,
                occurredAt: item.occurredAt,
                action: item.action ?? item.eventType,
                entityType: item.entityType,
                entityId: item.entityId,
                actorName: item.actorName ?? '',
                actorId: item.actorId,
                requestId: item.requestId,
                changes: item.changes,
              }))
            }
          />
        </div>
        <ErrorNotice
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
        {query.isPending ? (
          <Loading />
        ) : items.length ? (
          <div className={tableWrapClass}>
            <table className={tableClass}>
              <thead>
                <tr>
                  <th>When</th>
                  <th>Activity</th>
                  <th>Record</th>
                  <th>By</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <AuditRow key={item.id} item={item} />
                ))}
              </tbody>
            </table>
          </div>
        ) : !query.error ? (
          <Empty title="No activity to display">Recorded changes will appear here.</Empty>
        ) : null}
        <LoadMore
          available={query.hasNextPage && !query.isPlaceholderData}
          loading={query.isFetchingNextPage}
          onClick={() => {
            void query.fetchNextPage();
          }}
        />
      </Panel>
    </>
  );
}
const register44Headers = [
  'Asset ID',
  'Asset Category',
  'Asset Type',
  'Asset Description',
  'Manufacturer',
  'Model',
  'Serial Number',
  'Barcode / QR Code',
  'Configuration Details',
  'Graphics Details',
  'Ownership Type',
  'Purchase Date',
  'Invoice Number',
  'Supplier',
  'Purchase Cost',
  'Residual Value',
  'Depreciation Method',
  'Useful Life (Years)',
  'Annual Depreciation',
  'Accumulated Depreciation',
  'Net Book Value',
  'Department',
  'Asset Owner',
  'Old Custodian',
  'Custodian',
  'Employee ID',
  'Floor',
  'Room / Location',
  'Asset Status',
  'Condition',
  'Risk Level',
  'Warranty Expiry',
  'AMC Expiry',
  'Insurance Policy No.',
  'Insurance Expiry',
  'Last Audit Date',
  'Next Audit Date',
  'Disposal Date',
  'Disposal Method',
  'Data Wipe Required',
  'Remarks',
  'Comment Type',
  'Custodian Login ID',
  'Custodian Login ID (Manual)',
];
const register42Headers = [
  ...register44Headers.filter(
    (header) =>
      !['Comment Type', 'Custodian Login ID', 'Custodian Login ID (Manual)'].includes(header),
  ),
  'Column1',
];
const correctionColumns = [
  'rowNumber',
  'assetCode',
  'custodianEmail',
  'category',
  'assetType',
  'description',
  'manufacturer',
  'model',
  'serialNumber',
  'barcode',
  'configuration',
  'graphics',
  'ownershipType',
  'departmentId',
  'locationId',
  'assetOwner',
  'status',
  'condition',
  'riskLevel',
  'warrantyExpiry',
  'amcApplies',
  'amcExpiry',
  'purchaseDate',
  'purchaseCost',
  'currency',
  'residualValue',
  'depreciationMethod',
  'usefulLifeYears',
  'invoiceNumber',
  'supplier',
  'insurancePolicyNumber',
  'insuranceExpiry',
  'lastAuditDate',
  'nextAuditDate',
  'disposalDate',
  'disposalMethod',
  'disposalReference',
  'dataWipeRequired',
  'remarks',
  'commentType',
];
type CorrectionRow = {
  rowNumber: number;
  fields: Record<string, string | number | boolean | null>;
};
function checkedCorrectionRows(payload: unknown, maximum: number): CorrectionRow[] {
  if (!Array.isArray(payload) || payload.length > 500)
    throw new Error('Corrections must be a JSON array containing at most 500 rows.');
  const seen = new Set<number>();
  return payload.map((item) => {
    if (
      !item ||
      typeof item !== 'object' ||
      Array.isArray(item) ||
      Object.keys(item).some((key) => !['rowNumber', 'fields'].includes(key)) ||
      !Number.isInteger(item.rowNumber) ||
      item.rowNumber < 1 ||
      item.rowNumber > maximum ||
      seen.has(item.rowNumber) ||
      !item.fields ||
      typeof item.fields !== 'object' ||
      Array.isArray(item.fields)
    )
      throw new Error(
        'Use unique, one-based batch rowNumber values and field objects for this batch.',
      );
    seen.add(item.rowNumber);
    for (const [key, value] of Object.entries(item.fields)) {
      if (key === 'rowNumber' || !correctionColumns.includes(key))
        throw new Error(`The correction field ${key} is unsupported.`);
      if (value === null) continue;
      if (key === 'amcApplies') {
        if (typeof value !== 'boolean')
          throw new Error('amcApplies must be a boolean or null in the draft.');
      } else if (key === 'usefulLifeYears') {
        if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 100)
          throw new Error('usefulLifeYears must be an integer from 1 to 100 or null.');
      } else if (typeof value !== 'string' || value.length > 5000)
        throw new Error(`The correction field ${key} must be text up to 5,000 characters or null.`);
    }
    return item as CorrectionRow;
  });
}
export function ImportsView() {
  const [params, setParams] = useSearchParams();
  const id = params.get('id') ?? '';
  const [lookup, setLookup] = useState(id);
  const [bundle, setBundle] = useState<Record<string, unknown>>();
  const [fileError, setFileError] = useState<unknown>();
  const [fileName, setFileName] = useState('');
  const [sourceWorkbookHash, setSourceWorkbookHash] = useState('');
  const sourceWorkbookHashRef = useRef('');
  const [templateLayout, setTemplateLayout] = useState('REGISTER_44');
  const [corrections, setCorrections] = useState('[]');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [reviewVersion, setReviewVersion] = useState<number>();
  const [commitVersion, setCommitVersion] = useState<number>();
  const [expectedCodes, setExpectedCodes] = useState('');
  const [expectedCost, setExpectedCost] = useState('');
  const [unknownCost, setUnknownCost] = useState('0');
  const [acceptFinance, setAcceptFinance] = useState(false);
  const action = useAction<ImportBatch>();
  const query = useQuery({
    queryKey: ['import', id],
    queryFn: () => api<ImportBatch>(`/imports/${id}`),
    enabled: !!id,
  });
  const controlsReadGeneration = useRef(0);
  const stagingReadGeneration = useRef(0);
  useLayoutEffect(
    () => () => {
      stagingReadGeneration.current++;
    },
    [],
  );
  const controlsContext = useRef<{ id: string; version: number | undefined } | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    controlsContext.current = { id, version: query.data?.version };
    controlsReadGeneration.current++;
    return () => {
      controlsContext.current = undefined;
      controlsReadGeneration.current++;
    };
  }, [id, query.data?.version]);
  async function loadFile(file: File | undefined) {
    const generation = ++stagingReadGeneration.current;
    controlsReadGeneration.current++;
    setFileError(undefined);
    setBundle(undefined);
    setFileName('');
    if (!file) return;
    try {
      if (/\.(xlsx|csv)$/i.test(file.name)) {
        const table = await readTable(file);
        if (generation !== stagingReadGeneration.current) return;
        const headers = Object.keys(table.rows[0] ?? {});
        const exact = (expected: string[]) =>
          headers.length === expected.length &&
          expected.every((header) => headers.includes(header));
        const layout = exact(register44Headers)
          ? 'REGISTER_44'
          : exact(register42Headers)
            ? 'REGISTER_42'
            : undefined;
        if (!layout)
          throw new Error(
            'Use exactly the 44-column or 42-column register headers. Download a register template for the required columns.',
          );
        const columns = layout === 'REGISTER_44' ? register44Headers : register42Headers;
        const csvText =
          [columns, ...table.rows.map((row) => columns.map((header) => row[header]))]
            .map((row) =>
              row.map((cell) => `"${String(cell ?? '').replaceAll('"', '""')}"`).join(','),
            )
            .join('\r\n') + '\r\n';
        const csvHash = Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(csvText))),
        )
          .map((byte) => byte.toString(16).padStart(2, '0'))
          .join('');
        if (generation !== stagingReadGeneration.current) return;
        const isWorkbook = /\.xlsx$/i.test(file.name);
        const value = {
          filename: table.filename,
          sourceSha256: isWorkbook ? csvHash : table.sha256,
          sourceWorkbookSha256: isWorkbook
            ? table.sha256
            : sourceWorkbookHashRef.current.trim().toLowerCase(),
          exportedAt: new Date().toISOString(),
          sourceLayout: layout,
          rows: table.rows,
        };
        if (new Blob([JSON.stringify(value)]).size > 60_000)
          throw new Error(
            'This staging request exceeds 60 KB. Split the values-only register into smaller source files, fingerprint each file separately, and preserve the original workbook SHA-256 when loading CSV.',
          );
        if (isWorkbook) {
          sourceWorkbookHashRef.current = table.sha256;
          setSourceWorkbookHash(table.sha256);
        }
        setBundle(value);
        setFileName(file.name);
        return;
      }
      if (file.size > 60_000)
        throw new Error(
          'The staging request must be under 60 KB. Split large reviewed exports into approved batches.',
        );
      const payload: unknown = JSON.parse(await file.text());
      if (generation !== stagingReadGeneration.current) return;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload))
        throw new Error('Choose a JSON staging request object.');
      const value = payload as Record<string, unknown>;
      if (!Array.isArray(value.rows) || value.rows.length < 1 || value.rows.length > 500)
        throw new Error('The request must contain between 1 and 500 rows.');
      if (
        !value.sourceSha256 ||
        !value.sourceWorkbookSha256 ||
        !value.exportedAt ||
        !value.filename
      )
        throw new Error('Both source hashes, export timestamp, and source filename are required.');
      setBundle(value);
      setFileName(file.name);
    } catch (error) {
      if (generation === stagingReadGeneration.current) setFileError(error);
    }
  }
  async function loadCorrectionTable(file: File | undefined) {
    const generation = ++controlsReadGeneration.current;
    const batchId = id;
    const batchVersion = query.data?.version;
    const isCurrent = () =>
      generation === controlsReadGeneration.current &&
      controlsContext.current?.id === batchId &&
      controlsContext.current?.version === batchVersion;
    setFileError(undefined);
    if (!file) return;
    try {
      const table = await readTable(file);
      if (!isCurrent()) return;
      const maximum = query.data?.total ?? 500;
      const rows = table.rows.map((row) => {
        if (!Object.keys(row).every((key) => correctionColumns.includes(key)))
          throw new Error(
            'The correction table has unsupported columns. Use the correction template.',
          );
        const rowNumber = Number(row.rowNumber);
        if (
          !/^\d+$/.test(row.rowNumber ?? '') ||
          !Number.isInteger(rowNumber) ||
          rowNumber < 1 ||
          rowNumber > maximum
        )
          throw new Error('Use unique, one-based batch rowNumber values within this batch.');
        const fields: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(row)) {
          if (key === 'rowNumber' || value === '') continue;
          if (value.startsWith('json:')) {
            try {
              fields[key] = JSON.parse(value.slice(5));
            } catch {
              throw new Error(`Use valid JSON after json: in correction field ${key}.`);
            }
          } else if (key === 'amcApplies') {
            if (!['true', 'false'].includes(value.toLowerCase()))
              throw new Error('amcApplies must be true or false.');
            fields[key] = value.toLowerCase() === 'true';
          } else if (key === 'usefulLifeYears') {
            if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 100)
              throw new Error('usefulLifeYears must be an integer from 1 to 100.');
            fields[key] = Number(value);
          } else fields[key] = value;
        }
        return { rowNumber, fields };
      });
      setCorrections(JSON.stringify(checkedCorrectionRows(rows, maximum), null, 2));
      setReviewVersion(batchVersion);
      setAcceptFinance(false);
      setConfirmed(false);
      setCommitVersion(undefined);
    } catch (error) {
      if (isCurrent()) setFileError(error);
    }
  }
  async function loadReviewControls(file: File | undefined) {
    const generation = ++controlsReadGeneration.current;
    const batchId = id;
    const batchVersion = query.data?.version;
    const isCurrent = () =>
      generation === controlsReadGeneration.current &&
      controlsContext.current?.id === batchId &&
      controlsContext.current?.version === batchVersion;
    setFileError(undefined);
    if (!file) return;
    try {
      if (file.size > 60_000) throw new Error('The review controls file must be under 60 KB.');
      let payload: unknown;
      try {
        const contents = await file.text();
        if (!isCurrent()) return;
        payload = JSON.parse(contents);
      } catch {
        throw new Error('Choose a valid review controls JSON file.');
      }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload))
        throw new Error('Choose a JSON review controls object.');
      const value = payload as Record<string, unknown>;
      const codes = value.expectedAssetCodes;
      if (
        !Array.isArray(codes) ||
        codes.length < 1 ||
        codes.length > 500 ||
        codes.some((code) => typeof code !== 'string' || !/^IAC-IT-\d{6}$/.test(code)) ||
        new Set(codes).size !== codes.length
      )
        throw new Error('Review controls require 1 to 500 unique permanent Asset IDs.');
      if (query.data?.total !== undefined && codes.length !== query.data.total)
        throw new Error('The review controls row count does not match this batch.');
      if (
        typeof value.expectedTotalCost !== 'string' ||
        !/^\d{1,12}(\.\d{1,2})?$/.test(value.expectedTotalCost)
      )
        throw new Error(
          'The known purchase-cost total must be a nonnegative amount with up to two decimals.',
        );
      if (
        typeof value.expectedUnknownPurchaseCost !== 'number' ||
        !Number.isInteger(value.expectedUnknownPurchaseCost) ||
        value.expectedUnknownPurchaseCost < 0 ||
        value.expectedUnknownPurchaseCost > codes.length
      )
        throw new Error(
          'The unknown purchase-cost count must be an integer within the batch row count.',
        );
      const rows = value.corrections;
      if (
        !Array.isArray(rows) ||
        rows.length > 500 ||
        rows.some(
          (row) =>
            !row ||
            typeof row !== 'object' ||
            Array.isArray(row) ||
            typeof row.rowNumber !== 'number' ||
            !Number.isInteger(row.rowNumber) ||
            row.rowNumber < 1 ||
            row.rowNumber > codes.length ||
            !row.fields ||
            typeof row.fields !== 'object' ||
            Array.isArray(row.fields),
        ) ||
        new Set(rows.map((row) => row.rowNumber)).size !== rows.length
      )
        throw new Error('Corrections must contain unique batch row numbers and field objects.');
      if (!isCurrent()) return;
      setExpectedCodes(codes.join('\n'));
      setExpectedCost(value.expectedTotalCost);
      setUnknownCost(String(value.expectedUnknownPurchaseCost));
      setCorrections(JSON.stringify(rows, null, 2));
      setReviewVersion(batchVersion);
      setAcceptFinance(false);
      setConfirmed(false);
      setCommitVersion(undefined);
    } catch (error) {
      if (isCurrent()) setFileError(error);
    }
  }
  async function stage(event: FormEvent) {
    event.preventDefault();
    if (!bundle) return;
    const result = await action
      .mutateAsync({ path: '/imports', body: bundle, idempotent: true })
      .catch(() => undefined);
    if (result) {
      setParams({ id: result.id });
      setLookup(result.id);
      setBundle(undefined);
      setConfirmed(false);
    }
  }
  async function review(event: FormEvent) {
    event.preventDefault();
    try {
      const rows: unknown = JSON.parse(corrections);
      if (!Array.isArray(rows)) throw new Error('Corrections must be a JSON array of row reviews.');
      setFileError(undefined);
      await action.mutateAsync({
        path: `/imports/${id}/review`,
        body: {
          rows,
          reason: reason.trim(),
          acceptFinancePending: acceptFinance,
          expectedAssetCodes: expectedCodes
            .split(/[\n,;]/)
            .map((value) => value.trim())
            .filter(Boolean),
          expectedTotalCost: expectedCost,
          expectedUnknownPurchaseCost: Number(unknownCost),
        },
        version: reviewVersion ?? query.data?.version,
      });
      setConfirmed(false);
      setReviewVersion(undefined);
    } catch (error) {
      setFileError(error);
    }
  }
  async function commit() {
    await action
      .mutateAsync({
        path: `/imports/${id}/commit`,
        body: { reviewed: true },
        version: commitVersion ?? query.data?.version,
        idempotent: true,
      })
      .catch(() => undefined);
    setConfirmed(false);
  }
  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRATION"
        title="Import review"
        description="Upload an asset register, fix the rows that have problems, then add the good rows as assets."
      />
      <ErrorNotice error={fileError} />
      <ErrorNotice error={action.error} />
      <div className="mb-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] [&_.panel]:mb-0">
        <Panel title="Upload a register file">
          <div className={formStackClass}>
            <Field label="Blank template" htmlFor="register-template-layout">
              <Select
                label=""
                htmlFor="register-template-layout"
                value={templateLayout}
                onChange={setTemplateLayout}
                options={[
                  { value: 'REGISTER_44', label: '44-column register' },
                  { value: 'REGISTER_42', label: '42-column register' },
                ]}
              />
            </Field>
            <ExportRecords
              name={`register-template-${templateLayout.toLowerCase()}`}
              columns={templateLayout === 'REGISTER_44' ? register44Headers : register42Headers}
              load={async () => []}
              template
            />
          </div>
          <form className={cx(formStackClass, 'mt-5 border-t border-gray-100 pt-5')} onSubmit={stage}>
            <Field
              label="Register file (Excel, CSV or JSON)"
              htmlFor="import-file"
              hint="Excel and CSV files must have exactly the column names of the 42 or 44 column template. Nothing becomes an asset until you have reviewed it."
            >
              <input
                id="import-file"
                type="file"
                className={fileInputClass}
                accept=".xlsx,.csv,.json,application/json,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                disabled={action.isPending}
                onChange={(event) => {
                  void loadFile(event.target.files?.[0]);
                }}
              />
            </Field>
            <Field
              label="Original file fingerprint (CSV only)"
              htmlFor="source-workbook-hash"
              hint="Filled in for you when you choose an Excel file. For a CSV, enter the 64-character SHA-256 code of the Excel file it came from."
            >
              <input
                id="source-workbook-hash"
                value={sourceWorkbookHash}
                pattern="[a-fA-F0-9]{64}"
                maxLength={64}
                onChange={(event) => {
                  const value = event.target.value;
                  sourceWorkbookHashRef.current = value;
                  setSourceWorkbookHash(value);
                  if (bundle && /\.csv$/i.test(String(bundle.filename)))
                    setBundle({ ...bundle, sourceWorkbookSha256: value.trim().toLowerCase() });
                }}
              />
            </Field>
            {bundle ? (
              <div className={noticeClass()}>
                {fileName} · {(bundle.rows as unknown[]).length} rows ready to upload.
              </div>
            ) : null}
            <button
              className={buttonClass()}
              disabled={
                !bundle ||
                action.isPending ||
                !/^[a-f0-9]{64}$/.test(String(bundle.sourceWorkbookSha256 ?? ''))
              }
            >
              Stage import for review
            </button>
          </form>
        </Panel>
        <aside className="self-start rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-600">
          <h2 className="mb-2 text-sm font-semibold text-navy-900">Before you import</h2>
          <ul className="list-disc space-y-1.5 pl-4">
            <li>Use an Excel file with plain values, no formulas, or a CSV made from it.</li>
            <li>For a CSV, also enter the fingerprint of the original Excel file.</li>
            <li>Split files over 60 KB. Uploading a file never adds assets by itself.</li>
            <li>
              Rows with a problem are set aside until fixed. People are matched by email, never by
              employee ID.
            </li>
          </ul>
        </aside>
      </div>
      <Panel title="Open an earlier upload">
        <form
          className={searchFormClass}
          onSubmit={(event) => {
            event.preventDefault();
            if (lookup.trim()) {
              setParams({ id: lookup.trim() });
              setConfirmed(false);
              setReviewVersion(undefined);
              setCommitVersion(undefined);
              setReason('');
              setCorrections('[]');
              setExpectedCodes('');
              setExpectedCost('');
              setUnknownCost('0');
              setAcceptFinance(false);
            }
          }}
        >
          <label className="sr-only" htmlFor="batch-id">
            Batch ID
          </label>
          <input
            id="batch-id"
            value={lookup}
            onChange={(event) => setLookup(event.target.value)}
            placeholder="Batch ID of the upload"
            pattern="[0-9a-fA-F-]{36}"
            required
          />
          <button className={buttonClass('secondary')}>Open batch</button>
        </form>
        <div className="mt-4">
        <ErrorNotice
          error={query.error}
          retry={() => {
            void query.refetch();
          }}
        />
        {id && query.isPending ? <Loading /> : null}
        {query.data ? (
          <>
            <ExportRecords
              name={`import-batch-${query.data.id}`}
              columns={['rowNumber', 'state', 'assetCode', 'description', 'status', 'issues']}
              load={async () => {
                const batch = await api<ImportBatch>(`/imports/${id}`);
                return (batch.rows ?? []).map((row) => {
                  const fields =
                    row.normalizedFields && typeof row.normalizedFields === 'object'
                      ? (row.normalizedFields as Record<string, unknown>)
                      : {};
                  return {
                    rowNumber: row.rowNumber,
                    state: row.state,
                    assetCode: fields.assetCode ?? row.rawFields?.['Asset ID'],
                    description: fields.description,
                    status: fields.status,
                    issues: row.issues,
                  };
                });
              }}
            />
            <div className="subsection">
              <Badge value={query.data.state} />
              <p className="mono small-text">
                {query.data.id} · Version {query.data.version}
              </p>
              <div className="mini-stats">
                <span>Total: {query.data.total ?? '—'}</span>
                <span>Ready: {query.data.accepted ?? '—'}</span>
                <span>Set aside: {query.data.quarantined ?? '—'}</span>
              </div>
            </div>
            {query.data.issues?.length ||
            query.data.rows?.some((row) => Array.isArray(row.issues) && row.issues.length) ? (
              <div className={tableWrapClass}>
                <table className={tableClass}>
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Code</th>
                      <th>Problem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(
                      query.data.issues ??
                      query.data.rows?.flatMap((row) =>
                        (Array.isArray(row.issues) ? row.issues : []).map((issue: unknown) => ({
                          rowNumber: row.rowNumber,
                          code:
                            typeof issue === 'object' && issue !== null && 'code' in issue
                              ? String(issue.code)
                              : 'REVIEW',
                          message: typeof issue === 'string' ? issue : JSON.stringify(issue),
                        })),
                      ) ??
                      []
                    ).map((issue, index) => (
                      <tr key={`${issue.rowNumber}-${index}`}>
                        <td>{issue.rowNumber}</td>
                        <td>{issue.code}</td>
                        <td>{issue.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            {query.data.state !== 'COMMITTED' ? (
              <form className="form-stack subsection" onSubmit={review}>
                <FormTransfer
                  formId={`import-reconciliation:${id}:${query.data.version}`}
                  fields={[
                    { key: 'expectedAssetCodes', type: 'list', required: true },
                    { key: 'expectedTotalCost', required: true },
                    { key: 'expectedUnknownPurchaseCost', required: true },
                    { key: 'reason', required: true },
                  ]}
                  values={{
                    expectedAssetCodes: expectedCodes
                      .split(/[\n,;]/)
                      .map((value) => value.trim())
                      .filter(Boolean),
                    expectedTotalCost: expectedCost,
                    expectedUnknownPurchaseCost: unknownCost,
                    reason,
                  }}
                  disabled={action.isPending}
                  description="Load reconciliation values for this batch, then verify the exact IDs, amounts and reason. Finance and promotion approval must be confirmed separately."
                  onImport={(record) => {
                    if (Array.isArray(record.expectedAssetCodes))
                      setExpectedCodes(record.expectedAssetCodes.map(String).join('\n'));
                    if ('expectedTotalCost' in record)
                      setExpectedCost(String(record.expectedTotalCost ?? ''));
                    if ('expectedUnknownPurchaseCost' in record)
                      setUnknownCost(String(record.expectedUnknownPurchaseCost ?? ''));
                    if ('reason' in record) setReason(String(record.reason ?? ''));
                    setReviewVersion(query.data?.version);
                    setAcceptFinance(false);
                    setConfirmed(false);
                    setCommitVersion(undefined);
                  }}
                />
                <ExportRecords
                  name="import-row-corrections-template"
                  columns={correctionColumns}
                  load={async () => []}
                  template
                />
                <ExportRecords
                  name={`import-row-corrections-${id}`}
                  columns={correctionColumns}
                  disabled={action.isPending}
                  load={async () =>
                    checkedCorrectionRows(JSON.parse(corrections), query.data?.total ?? 500).map(
                      (row) => ({
                        rowNumber: row.rowNumber,
                        ...Object.fromEntries(
                          Object.entries(row.fields).map(([key, value]) => [
                            key,
                            `json:${JSON.stringify(value)}`,
                          ]),
                        ),
                      }),
                    )
                  }
                />
                <Field
                  label="Row corrections (.xlsx or .csv)"
                  htmlFor="import-corrections-table"
                  hint={
                    'Each supplied row replaces its complete stored override set when Apply review is chosen. Include every override you want to retain for that row. Blank cells carry no override and use raw-source normalization; rows absent from the table keep their stored corrections. A rowNumber-only row resets all overrides for that row. Use json:null for an explicit null, json:"" for an empty string, and json:"json:literal" for text starting with json:. Current exports preserve each specified value and type. The API still validates corrections; reconciliation totals remain separate.'
                  }
                >
                  <input
                    id="import-corrections-table"
                    type="file"
                    className={fileInputClass}
                    accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    disabled={action.isPending}
                    onChange={(event) => {
                      void loadCorrectionTable(event.target.files?.[0]);
                    }}
                  />
                </Field>
                <Field
                  label="Review controls (.json)"
                  htmlFor="import-review-controls"
                  hint="Optionally fill reconciliation values and corrections from a prepared file, then review them before approval."
                >
                  <input
                    id="import-review-controls"
                    type="file"
                    className={fileInputClass}
                    accept=".json,application/json"
                    disabled={action.isPending}
                    onChange={(event) => {
                      void loadReviewControls(event.target.files?.[0]);
                    }}
                  />
                </Field>
                <Field
                  label="Reviewed row corrections (JSON array)"
                  htmlFor="import-corrections"
                  hint={
                    'Each item: {"rowNumber":1,"fields":{"status":"In Store"}}. Its fields replace all stored overrides for that row; include every override to retain. An empty fields object resets that row to raw-source normalization. Rows omitted from this array keep their stored corrections. Changes apply only after explicit review.'
                  }
                >
                  <textarea
                    className="mono"
                    id="import-corrections"
                    value={corrections}
                    onChange={(event) => {
                      setCorrections(event.target.value);
                      setReviewVersion((value) => value ?? query.data?.version);
                    }}
                    rows={6}
                    required
                  />
                </Field>
                <Field label="Review evidence / reason" htmlFor="import-reason">
                  <textarea
                    id="import-reason"
                    value={reason}
                    onChange={(event) => {
                      setReason(event.target.value);
                      setReviewVersion((value) => value ?? query.data?.version);
                    }}
                    maxLength={5000}
                    required
                  />
                </Field>
                <Field
                  label="Expected Asset IDs"
                  htmlFor="expected-ids"
                  hint="Approved reconciliation set, one permanent Asset ID per line."
                >
                  <textarea
                    id="expected-ids"
                    value={expectedCodes}
                    onChange={(event) => {
                      setExpectedCodes(event.target.value);
                      setReviewVersion((value) => value ?? query.data?.version);
                    }}
                    required
                  />
                </Field>
                <div className="form-grid">
                  <Field label="Expected known purchase cost (INR)" htmlFor="expected-cost">
                    <input
                      id="expected-cost"
                      inputMode="decimal"
                      pattern="[0-9]+([.][0-9]{1,2})?"
                      value={expectedCost}
                      onChange={(event) => {
                        setExpectedCost(event.target.value);
                        setReviewVersion((value) => value ?? query.data?.version);
                      }}
                      required
                    />
                  </Field>
                  <Field label="Expected unknown purchase costs" htmlFor="unknown-cost">
                    <input
                      id="unknown-cost"
                      type="number"
                      min="0"
                      step="1"
                      value={unknownCost}
                      onChange={(event) => {
                        setUnknownCost(event.target.value);
                        setReviewVersion((value) => value ?? query.data?.version);
                      }}
                      required
                    />
                  </Field>
                </div>
                <Checkbox
                  label="I approve operational import of rows with explicitly pending Finance metadata."
                  checked={acceptFinance}
                  onChange={(checked) => {
                    setAcceptFinance(checked);
                    setReviewVersion((value) => value ?? query.data?.version);
                  }}
                />
                <button
                  className={buttonClass('secondary')}
                  disabled={
                    action.isPending || !reason.trim() || !expectedCodes.trim() || !expectedCost
                  }
                >
                  Apply review and revalidate
                </button>
              </form>
            ) : (
              <div className={noticeClass('success')}>
                This batch has been committed. Live assets are never overwritten by a rerun.
              </div>
            )}
            {query.data.state === 'REVIEWED' ? (
              <div className="subsection">
                <Checkbox
                  label="I have reconciled the reviewed rows, exceptions, identity mapping, and source evidence."
                  checked={confirmed}
                  onChange={(checked) => {
                    setConfirmed(checked);
                    setCommitVersion(query.data?.version);
                  }}
                />
                <button
                  className={buttonClass()}
                  type="button"
                  disabled={!confirmed || action.isPending}
                  onClick={() => {
                    void commit();
                  }}
                >
                  Promote eligible reviewed rows
                </button>
              </div>
            ) : null}
          </>
        ) : !id ? (
          <Empty title="Nothing open yet" compact>
            Upload a file, or enter the batch ID of an earlier upload.
          </Empty>
        ) : null}
        </div>
      </Panel>
    </>
  );
}

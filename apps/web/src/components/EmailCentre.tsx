import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import { ErrorNotice, Field, Loading, PageTitle, Panel, buttonClass, cx, displayDate, inputClass, noticeClass } from './ui';
import { EmailPreview } from './EmailPreview';

interface EmailItem {
  key: string;
  name: string;
  to: string;
  when: string;
  group: string;
  defaultEnabled: boolean;
  required?: boolean;
  placeholders?: string[];
  /** The built-in message: sent unless your own text is saved. */
  template?: { subject: string; body: string };
  /** Sign-in emails: their fixed message, with example values in [brackets]. */
  sample?: { subject: string; text: string };
  enabled: boolean;
  subject: string | null;
  body: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
  version: number;
  /** held: not sent because email sending was switched off on the server. */
  last30Days: { sent: number; failed: number; held?: number; waiting: number };
}
interface EmailList {
  sendingOn: boolean;
  items: EmailItem[];
}

/**
 * Email centre (Super Admin): every email the portal sends, grouped, each with an on/off switch,
 * its own subject / text if wanted, and how many went out in the last 30 days.
 */
export function EmailCentre() {
  const query = useQuery({ queryKey: ['admin-emails'], queryFn: ({ signal }) => api<EmailList>('/admin/emails', { signal }) });
  const [editing, setEditing] = useState<string | null>(null);
  if (query.isPending) return <Loading label="Loading emails…" />;
  if (query.error || !query.data) return <ErrorNotice error={query.error} retry={() => void query.refetch()} />;
  const groups = [...new Set(query.data.items.map((i) => i.group))];
  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRATION"
        title="Emails"
        description="Every email the portal sends. Switch each one on or off, or change its words. New emails start switched off. Some sign-in emails are always on, so nobody is locked out."
      />
      {!query.data.sendingOn ? (
        <div className={cx(noticeClass('warning'), 'mb-6')} role="status">
          <strong>Email sending is switched off on the server.</strong> Nothing below is sent until whoever looks
          after the server switches it on. The choices here are kept and used from then.
        </div>
      ) : null}
      <div className="flex flex-col gap-6 [&_.panel]:mb-0">
        {groups.map((group) => (
          <Panel key={group} title={group}>
            <ul className="m-0 -my-3.5 list-none divide-y divide-gray-100 p-0">
              {query.data.items
                .filter((i) => i.group === group)
                .map((item) => (
                  <EmailRow key={item.key} item={item} open={editing === item.key} onOpen={(open) => setEditing(open ? item.key : null)} />
                ))}
            </ul>
          </Panel>
        ))}
      </div>
    </>
  );
}

/** The message the portal sends today (example values in [brackets]). */
function BuiltIn({ sample }: { sample: { subject: string; text: string } }) {
  return (
    <div className="mt-4 rounded-lg border border-gray-200 bg-white p-4">
      <p className="mb-2 text-xs font-medium tracking-wide text-gray-500 uppercase">Message (always sent as written)</p>
      <p className="text-sm font-medium text-gray-900">{sample.subject}</p>
      <p className="mt-2 text-sm whitespace-pre-line text-gray-700">{sample.text}</p>
      <p className="mt-3 text-xs text-gray-500">Words in [brackets] change for each email. Sign-in emails cannot be edited.</p>
    </div>
  );
}

function EmailRow({ item, open, onOpen }: { item: EmailItem; open: boolean; onOpen: (open: boolean) => void }) {
  const client = useQueryClient();
  const action = useAction<{ version: number }>();
  // The boxes always show the message that is sent: your saved text, or else the built-in one.
  const builtIn = item.template ?? { subject: '', body: '' };
  const [subject, setSubject] = useState(item.subject ?? builtIn.subject);
  const [body, setBody] = useState(item.body ?? builtIn.body);
  /** Saved as null (follow the built-in message) when it matches the built-in text. */
  const own = (value: string, base: string) => (value.trim() && value.trim() !== base.trim() ? value.trim() : null);
  const save = async (next: { enabled: boolean; subject: string | null; body: string | null }) => {
    try {
      await action.mutateAsync({ path: `/admin/emails/${item.key}`, method: 'PUT', body: { ...next, version: item.version } });
      await client.invalidateQueries({ queryKey: ['admin-emails'] });
    } catch {
      /* shown below */
    }
  };
  const edited = !!(item.subject || item.body);
  const c = item.last30Days;
  return (
    <li className="py-3.5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-gray-900">{item.name}</span>
            {item.required ? (
              <span className="rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-600">Always on</span>
            ) : null}
            {edited ? <span className="rounded-md bg-navy-50 px-2 py-0.5 text-[11px] font-medium text-navy-700">Edited text</span> : null}
          </div>
          <p className="mt-0.5 mb-0 text-sm text-gray-600">
            <span className="text-gray-500">To:</span> {item.to}. <span className="text-gray-500">When:</span> {item.when}.
          </p>
          <p className="mt-1 mb-0 text-xs text-gray-500">
            Last 30 days: {c.sent} sent{c.failed ? `, ${c.failed} failed` : ''}{c.held ? `, ${c.held} not sent because all email was switched off` : ''}{c.waiting ? `, ${c.waiting} waiting` : ''}
            {item.updatedAt ? ` · changed ${displayDate(item.updatedAt)}${item.updatedBy ? ` by ${item.updatedBy}` : ''}` : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
          {item.required ? (
            <button type="button" className={buttonClass('secondary', 'sm')} aria-expanded={open} aria-label={`${open ? 'Close' : 'View message'}: ${item.name}`} onClick={() => onOpen(!open)}>
              {open ? 'Close' : 'View message'}
            </button>
          ) : null}
          {!item.required ? (
            <>
              <button type="button" className={buttonClass('secondary', 'sm')} aria-expanded={open} aria-label={`${open ? 'Close' : 'View or edit'}: ${item.name}`} onClick={() => onOpen(!open)}>
                {open ? 'Close' : 'View or edit'}
              </button>
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm max-[650px]:min-h-[44px]">
                <input
                  type="checkbox"
                  role="switch"
                  className="peer sr-only"
                  checked={item.enabled}
                  disabled={action.isPending}
                  onChange={(e) => void save({ enabled: e.target.checked, subject: item.subject, body: item.body })}
                  aria-label={`${item.name}: ${item.enabled ? 'on' : 'off'}`}
                />
                <span
                  aria-hidden="true"
                  className={cx(
                    'relative h-6 w-11 rounded-full transition-colors after:absolute after:top-0.5 after:left-0.5 after:size-5 after:rounded-full after:bg-white after:transition-transform peer-focus-visible:ring-2 peer-focus-visible:ring-navy-300',
                    item.enabled ? 'bg-navy-700 after:translate-x-5' : 'bg-gray-300',
                  )}
                />
                <span className={cx('w-7 font-medium', item.enabled ? 'text-navy-700' : 'text-gray-500')}>{item.enabled ? 'On' : 'Off'}</span>
              </label>
            </>
          ) : null}
        </div>
      </div>
      <ErrorNotice error={action.error} />
      {open && item.required && item.sample ? (
        <>
          <BuiltIn sample={item.sample} />
          <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
            <EmailPreview emailKey={item.key} />
          </div>
        </>
      ) : null}
      {open && !item.required ? (
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-4">
          <div className="grid gap-4">
            <Field label="Subject" htmlFor={`${item.key}-subject`} hint="Words in {{double braces}} are filled in for each email.">
              <input
                id={`${item.key}-subject`}
                className={inputClass}
                maxLength={200}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </Field>
            <Field label="Text" htmlFor={`${item.key}-body`} hint={edited ? 'Your own text is in use.' : 'This is the built-in message. Change any wording and save to use your own.'}>
              <textarea
                id={`${item.key}-body`}
                className={cx(inputClass, 'h-auto min-h-72! resize-y py-2 text-sm leading-6')}
                maxLength={5000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </Field>
            {item.placeholders?.length ? (
              <p className="text-xs leading-5 text-gray-500">
                You can use:{' '}
                {item.placeholders.map((p, i) => (
                  <span key={p}>
                    {i ? ', ' : ''}
                    <code>{`{{${p}}}`}</code>
                  </span>
                ))}
                . <code>{'{{link}}'}</code> opens the right page in the portal; <code>{'{{portal_link}}'}</code> is the portal home.
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              {edited ? (
                <button
                  type="button"
                  className={buttonClass('ghost')}
                  disabled={action.isPending}
                  onClick={() => {
                    setSubject(builtIn.subject);
                    setBody(builtIn.body);
                    void save({ enabled: item.enabled, subject: null, body: null });
                  }}
                >
                  Go back to the built-in message
                </button>
              ) : null}
              <button
                type="button"
                className={buttonClass()}
                disabled={action.isPending}
                onClick={() => void save({ enabled: item.enabled, subject: own(subject, builtIn.subject), body: own(body, builtIn.body) }).then(() => onOpen(false))}
              >
                Save text
              </button>
            </div>
          </div>
          <div className="mt-6 border-t border-gray-200 pt-4">
            <EmailPreview emailKey={item.key} subject={subject} body={body} />
          </div>
        </div>
      ) : null}
    </li>
  );
}

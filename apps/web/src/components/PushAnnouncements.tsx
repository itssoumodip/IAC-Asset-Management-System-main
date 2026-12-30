import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { useAction } from '../hooks';
import { useReferences } from './References';
import { readFileDataUrl } from './invoice-access';
import {
  Checkbox,
  ErrorNotice,
  Field,
  PageTitle,
  Panel,
  Select,
  noticeClass,
  buttonClass,
  cx,
  fileInputClass,
} from './ui';

type Audience = 'ALL' | 'ADMIN' | 'DEPARTMENT';
type Attachment = { name: string; type: 'image/jpeg' | 'application/pdf'; dataUrl: string };
type AnnouncementResult = {
  announcementId: string;
  inAppRecipients: number;
  pushConfigured: boolean;
  subscribedDevices: number;
  sent: number;
  failed: number;
  failureStatuses: { statusCode: number | null; count: number }[];
  audience: Audience;
  departmentName: string | null;
};
const MAX_PDF_BYTES = 4 * 1024 * 1024;
const IMAGE_LIMITS = { maxBytes: 2 * 1024 * 1024, maxEdge: 1800 };

function safeFileName(name: string, extension: string) {
  const stem =
    name
      .replace(/\.[^.]*$/, '')
      .replace(/[^\w .()-]/g, '_')
      .trim() || 'attachment';
  return `${stem.slice(0, 110)}.${extension}`;
}

export function PushAnnouncements() {
  const references = useReferences();
  const config = useQuery({
    queryKey: ['push-config'],
    queryFn: () => api<{ enabled: boolean; publicKey: string | null }>('/push/public-key'),
    staleTime: 60_000,
    refetchOnWindowFocus: 'always',
  });
  const action = useAction<AnnouncementResult>();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [path, setPath] = useState('/dashboard');
  const [audience, setAudience] = useState<Audience>('ALL');
  const [departmentId, setDepartmentId] = useState('');
  const [attachment, setAttachment] = useState<Attachment>();
  const [attachmentError, setAttachmentError] = useState('');
  const [preparingAttachment, setPreparingAttachment] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [result, setResult] = useState<AnnouncementResult>();

  const departments = [...(references.data?.departments ?? [])]
    .filter((department) => department.active)
    .sort((left, right) => left.name.localeCompare(right.name));
  const audienceLabel = (scope: Audience, departmentName?: string | null) =>
    scope === 'ADMIN'
      ? 'Admins only'
      : scope === 'DEPARTMENT'
        ? departmentName || 'Department'
        : 'All staff';

  async function chooseAttachment(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setAttachmentError('');
    setPreparingAttachment(true);
    try {
      // Phones often give PDFs no type or application/octet-stream: go by the name too.
      const isPdf =
        file.type === 'application/pdf' ||
        (/\.pdf$/i.test(file.name) && !file.type.startsWith('image/'));
      if (isPdf) {
        if (!file.size || file.size > MAX_PDF_BYTES)
          throw new Error('PDFs must be 4 MB or smaller.');
        setAttachment({
          name: safeFileName(file.name, 'pdf'),
          type: 'application/pdf',
          dataUrl: await readFileDataUrl(file),
        });
      } else if (file.type === 'image/jpeg' || file.type === 'image/png') {
        const { preparePhoto } = await import('../photo-prepare');
        setAttachment({
          name: safeFileName(file.name, 'jpg'),
          type: 'image/jpeg',
          dataUrl: await preparePhoto(file, IMAGE_LIMITS),
        });
      } else {
        throw new Error('Choose a JPEG, PNG, or PDF file.');
      }
    } catch (cause) {
      setAttachment(undefined);
      setAttachmentError(
        cause instanceof Error ? cause.message : 'Could not prepare this attachment.',
      );
    } finally {
      setPreparingAttachment(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setResult(undefined);
    try {
      const response = await action.mutateAsync({
        path: '/push/broadcast',
        body: {
          title,
          message,
          path,
          audience,
          ...(audience === 'DEPARTMENT' ? { departmentId } : {}),
          ...(attachment ? { attachment } : {}),
        },
      });
      setResult(response);
      setTitle('');
      setMessage('');
      setAttachment(undefined);
      setAttachmentError('');
      setConfirmed(false);
    } catch {
      // The mutation error is shown below.
    }
  }

  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRATION"
        title="Announcements"
        description="Send a notice to all staff, to admins or to one department. It appears on their Notifications page."
      />
      {config.isError ? (
        <div className={noticeClass('warning')}>
          Could not check whether phone and computer alerts are on. The notice will still appear on
          the Notifications page.
        </div>
      ) : null}
      <ErrorNotice error={action.error} />
      <div className="announcement-layout [&_.panel]:mb-0">
        <Panel title="Write a notice" className="announcement-compose">
          {!config.isPending && !config.error && !config.data?.enabled ? (
            <p className="announcement-push-status">
              Phone and computer alerts are off, so people see this only on their Notifications page.
            </p>
          ) : config.data?.enabled ? (
            <p className="announcement-push-status">
              People who allowed alerts also get a short one on their phone or computer.
            </p>
          ) : null}
          <form className="form-stack announcement-form" onSubmit={(event) => void submit(event)}>
            <Field label="Title" htmlFor="push-title" hint={`${title.length} of 100 letters`}>
              <input
                id="push-title"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={100}
                required
              />
            </Field>
            <Field label="Message" htmlFor="push-message" hint={`${message.length} of 500 letters`}>
              <textarea
                id="push-message"
                value={message}
                onChange={(event) => setMessage(event.target.value)}
                maxLength={500}
                rows={5}
                required
              />
            </Field>
            <div className="announcement-scope-grid">
              <Select
                label="Who sees it"
                htmlFor="announcement-audience"
                value={audience}
                onChange={(value) => {
                  setAudience(value as Audience);
                  if (value !== 'DEPARTMENT') setDepartmentId('');
                  setConfirmed(false);
                }}
                options={[
                  { value: 'ALL', label: 'All staff' },
                  { value: 'ADMIN', label: 'Admins only' },
                  { value: 'DEPARTMENT', label: 'One department' },
                ]}
              />
              {audience === 'DEPARTMENT' ? (
                <Select
                  label="Department"
                  htmlFor="announcement-department"
                  value={departmentId}
                  onChange={(value) => {
                    setDepartmentId(value);
                    setConfirmed(false);
                  }}
                  disabled={references.isPending || !departments.length}
                  required
                  options={[
                    {
                      value: '',
                      label: references.isPending ? 'Loading departments…' : 'Choose department',
                    },
                    ...departments.map((department) => ({
                      value: department.id,
                      label: department.name,
                    })),
                  ]}
                />
              ) : null}
            </div>
            <Field
              label="Picture or PDF (optional)"
              htmlFor="announcement-attachment"
              hint="JPEG or PNG picture, or a PDF up to 4 MB."
            >
              <input
                id="announcement-attachment"
                className={fileInputClass}
                type="file"
                accept="image/jpeg,image/png,application/pdf,.pdf,.jpg,.jpeg,.png"
                onChange={(event) => void chooseAttachment(event)}
                disabled={preparingAttachment || action.isPending}
              />
            </Field>
            {preparingAttachment ? <p className="muted">Preparing attachment…</p> : null}
            {attachmentError ? (
              <p className="announcement-file-error" role="alert">
                {attachmentError}
              </p>
            ) : null}
            {attachment ? (
              <div className="announcement-file-selected">
                <span>
                  {attachment.name}{' '}
                  <small>{attachment.type === 'application/pdf' ? 'PDF' : 'Image'}</small>
                </span>
                <button
                  type="button"
                  className={buttonClass('ghost', 'sm')}
                  onClick={() => setAttachment(undefined)}
                >
                  Remove
                </button>
              </div>
            ) : null}
            <Select
              label="Page to open when tapped"
              htmlFor="push-path"
              value={path}
              onChange={setPath}
              options={[
                { value: '/dashboard', label: 'Overview' },
                { value: '/assets', label: 'Asset catalog' },
                { value: '/tickets', label: 'Support desk' },
              ]}
            />
            <Checkbox
              checked={confirmed}
              onChange={setConfirmed}
              label={`I have read this notice through. It goes to: ${audienceLabel(audience, departments.find((item) => item.id === departmentId)?.name)}.`}
            />
            <button
              className={cx(buttonClass(), 'announcement-publish')}
              type="submit"
              disabled={
                !confirmed ||
                action.isPending ||
                preparingAttachment ||
                (audience === 'DEPARTMENT' && !departmentId)
              }
            >
              {action.isPending ? 'Publishing…' : 'Publish announcement'}
            </button>
          </form>
        </Panel>
        <aside className="announcement-preview-column">
          <div className="announcement-preview-label">What people will see</div>
          <article className="announcement-preview" aria-live="polite">
            <div className="announcement-preview-meta">
              <span>
                {audienceLabel(
                  audience,
                  departments.find((item) => item.id === departmentId)?.name,
                )}
              </span>
              <span>Announcement</span>
            </div>
            <h2>{title || 'Your announcement title'}</h2>
            <p>{message || 'Your message will appear here.'}</p>
            {attachment?.type === 'image/jpeg' ? (
              <img src={attachment.dataUrl} alt="Attachment preview" />
            ) : null}
            {attachment?.type === 'application/pdf' ? (
              <p className="announcement-preview-file">PDF · {attachment.name}</p>
            ) : null}
          </article>
          <p className="announcement-preview-note">
            The notice stays on each person’s Notifications page until an admin deletes it.
          </p>
        </aside>
      </div>
      {result ? (
        <div
          className={cx(noticeClass(result.pushConfigured && result.failed ? 'warning' : 'success'), 'mt-5')}
          role="status"
        >
          <strong>
            Announcement published to {audienceLabel(result.audience, result.departmentName)}.
          </strong>
          <p>{result.inAppRecipients} people can now see it on their Notifications page.</p>
          {result.pushConfigured ? (
            <p>
              An alert was sent to {result.sent} of {result.subscribedDevices} phones and computers
              {result.failed ? `; ${result.failed} could not be reached` : ''}.
            </p>
          ) : (
            <p>Phone and computer alerts are off, so no alerts were sent.</p>
          )}
          {result.failureStatuses.length ? (
            <p>
              Details for technical support:{' '}
              {result.failureStatuses
                .map(
                  ({ statusCode, count }) =>
                    `${statusCode === null ? 'network error' : `HTTP ${statusCode}`} (${count})`,
                )
                .join(', ')}
              .
            </p>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

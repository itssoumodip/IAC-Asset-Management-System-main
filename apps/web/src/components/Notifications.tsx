import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAction } from '../hooks';
import { can, useSession } from '../session';
import {
  Empty,
  ErrorNotice,
  Loading,
  PageTitle,
  Panel,
  buttonClass,
  cx,
  displayDate,
  useReasonDialog,
} from './ui';

/** A notice from the IT team, shared with everyone, Finance, admins or one department. */
interface Announcement {
  kind: 'NOTICE';
  id: string;
  title: string;
  message: string;
  path: string;
  audience: 'ALL' | 'ADMIN' | 'DEPARTMENT' | 'FINANCE';
  departmentName: string | null;
  createdAt: string;
  read: boolean;
  attachment: { name: string; type: 'image/jpeg' | 'application/pdf'; size: number } | null;
}

/** The person's own copy of an email the portal sent them (asset given, request update…). */
interface PersonalNotification {
  kind: 'PERSONAL';
  id: string;
  title: string;
  message: string;
  path: string | null;
  category: string;
  createdAt: string;
  read: boolean;
}

type InboxItem = Announcement | PersonalNotification;

interface Inbox {
  items: InboxItem[];
  total: number;
  unreadCount: number;
}

export function useNotificationInbox() {
  return useQuery({
    queryKey: ['notification-inbox'],
    queryFn: () => api<Inbox>('/notifications'),
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function useUnreadNotificationCount() {
  return useQuery({
    queryKey: ['notification-unread-count'],
    queryFn: () => api<{ unreadCount: number }>('/notifications/unread-count'),
    staleTime: 15_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

export function NotificationsPage() {
  const inbox = useNotificationInbox();
  const action = useAction<{ read: boolean }>();
  const { user } = useSession();
  const canDelete = can(user, 'system.admin');
  const [askReason, reasonDialog] = useReasonDialog();
  const remove = async (item: Announcement) => {
    const reason = await askReason({
      title: 'Delete this notice?',
      message: `“${item.title}” will be removed from everyone’s Notifications page. The deletion is recorded in the audit log.`,
      label: 'Reason',
      optional: true,
      confirmLabel: 'Delete notice',
      danger: true,
    });
    if (reason === null) return;
    action.mutate({
      path: `/notifications/${item.id}`,
      method: 'DELETE',
      body: reason ? { reason } : {},
    });
  };
  const [filter, setFilter] = useState<'ALL' | 'UNREAD'>('ALL');
  const visibleItems = inbox.data?.items.filter((item) => filter === 'ALL' || !item.read) ?? [];

  return (
    <>
      <PageTitle
        title="Notifications"
        description="Updates about your assets, requests and tickets, and notices from your IT team."
        action={
          inbox.data?.unreadCount ? (
            <button
              type="button"
              className={buttonClass('secondary')}
              disabled={action.isPending}
              onClick={() =>
                action.mutate({ path: '/notifications/read-all', method: 'POST', body: {} })
              }
            >
              Mark all as read
            </button>
          ) : undefined
        }
      />
      <ErrorNotice error={inbox.error} retry={() => void inbox.refetch()} />
      <ErrorNotice error={action.error} />
      {reasonDialog}
      {inbox.isPending ? <Loading label="Loading notifications…" /> : null}
      {inbox.data && inbox.data.items.length === 0 ? (
        <Panel className="notification-empty-panel">
          <Empty title="No notifications yet">
            Updates about your assets, requests and tickets, and notices from your IT team, will
            appear here.
          </Empty>
        </Panel>
      ) : null}
      {inbox.data?.items.length ? (
        <section className="flex flex-col gap-4" aria-label="Notifications">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              className="inline-flex gap-1 rounded-xl border border-gray-200 bg-white p-1"
              role="group"
              aria-label="Filter notifications"
            >
              {(
                [
                  ['ALL', 'All', inbox.data.total],
                  ['UNREAD', 'Unread', inbox.data.unreadCount],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={filter === key}
                  onClick={() => setFilter(key)}
                  className={cx(
                    'inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors',
                    filter === key ? 'bg-navy-700 text-white' : 'text-gray-700 hover:bg-gray-100',
                  )}
                >
                  {label}
                  <span
                    className={cx(
                      'rounded-md px-1.5 py-px text-xs font-semibold tabular-nums',
                      filter === key ? 'bg-white text-navy-700' : 'bg-gray-100 text-gray-600',
                    )}
                  >
                    {count}
                  </span>
                </button>
              ))}
            </div>
            <span className="text-sm text-gray-500">
              {inbox.data.unreadCount ? `${inbox.data.unreadCount} unread` : 'You’re all caught up'}
            </span>
          </div>
          {visibleItems.length === 0 ? (
            <p className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">
              You have no unread notifications.
            </p>
          ) : null}
          {visibleItems.map((item) => {
            const file = `/api/v1/notifications/${item.id}/attachment`;
            const notice = item.kind === 'NOTICE' ? item : null;
            const link = item.path && item.path !== '/notifications' ? item.path : null;
            return (
              <article
                id={`notice-${item.id}`}
                key={item.id}
                tabIndex={-1}
                className={cx(
                  'rounded-xl border bg-white p-4 sm:p-5',
                  item.read ? 'border-gray-200' : 'border-navy-200',
                )}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={cx(
                      'mt-2 size-2 shrink-0 rounded-full',
                      item.read ? 'bg-gray-300' : 'bg-navy-700',
                    )}
                    aria-label={item.read ? 'Read' : 'Unread'}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <h2 className="m-0 min-w-0 text-base font-semibold break-words text-navy-900">
                        {/* A notice about something elsewhere opens it from its title. */}
                        {link ? (
                          <Link
                            to={link}
                            className="text-navy-900 no-underline hover:text-navy-500"
                            onClick={() => {
                              if (!item.read)
                                action.mutate({ path: `/notifications/${item.id}/read`, method: 'POST', body: {} });
                            }}
                          >
                            {item.title}
                          </Link>
                        ) : (
                          item.title
                        )}
                      </h2>
                      <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">
                        {!notice
                          ? `For you · ${(item as PersonalNotification).category}`
                          : notice.audience === 'ADMIN'
                            ? 'Admins'
                            : notice.audience === 'FINANCE'
                              ? 'Finance'
                              : notice.audience === 'DEPARTMENT'
                                ? notice.departmentName
                                : 'All staff'}
                      </span>
                    </div>
                    <p className="mt-1 text-sm break-words whitespace-pre-wrap text-gray-700">
                      {item.message}
                    </p>
                    {notice?.attachment?.type === 'image/jpeg' ? (
                      <a
                        href={file}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 block max-w-lg overflow-hidden rounded-lg border border-gray-200"
                        aria-label="Open the picture full size"
                      >
                        <img
                          src={file}
                          alt={notice.attachment.name}
                          loading="lazy"
                          className="block h-auto w-full"
                        />
                      </a>
                    ) : null}
                    {notice?.attachment?.type === 'application/pdf' ? (
                      <a
                        href={file}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-3 inline-flex items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 text-sm font-medium text-navy-700 no-underline hover:bg-gray-50"
                      >
                        <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
                          PDF
                        </span>
                        View attachment
                      </a>
                    ) : null}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3">
                      <time dateTime={item.createdAt} className="text-xs text-gray-500">
                        {displayDate(item.createdAt, true)}
                      </time>
                      <div className="flex flex-wrap items-center gap-1">
                        {!item.read ? (
                          <button
                            type="button"
                            className={buttonClass('ghost', 'sm')}
                            disabled={action.isPending}
                            onClick={() =>
                              action.mutate({
                                path: `/notifications/${item.id}/read`,
                                method: 'POST',
                                body: {},
                              })
                            }
                          >
                            Mark as read
                          </button>
                        ) : null}
                        {!notice ? (
                          <button
                            type="button"
                            className={buttonClass('ghost', 'sm')}
                            disabled={action.isPending}
                            aria-label={`Dismiss ${item.title}`}
                            onClick={() =>
                              action.mutate({
                                path: `/notifications/${item.id}/dismiss`,
                                method: 'POST',
                                body: {},
                              })
                            }
                          >
                            Dismiss
                          </button>
                        ) : null}
                        {notice && canDelete ? (
                          <button
                            type="button"
                            className={cx(buttonClass('ghost', 'sm'), 'text-red-700 hover:bg-red-50 hover:text-red-800')}
                            disabled={action.isPending}
                            aria-label={`Delete notice ${item.title}`}
                            onClick={() => void remove(notice)}
                          >
                            Delete
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
          {filter === 'ALL' && inbox.data.total > inbox.data.items.length ? (
            <p className="text-sm text-gray-500">
              Showing the latest {inbox.data.items.length} notifications.
            </p>
          ) : null}
        </section>
      ) : null}
    </>
  );
}

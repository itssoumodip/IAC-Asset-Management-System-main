import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useSession } from '../session';
import { cx } from './ui';

export type PendingTone = 'danger' | 'warning' | 'neutral';
export interface PendingItem {
  key: string;
  label: string;
  count: number;
  href: string;
  tone: PendingTone;
}
export interface PendingList {
  items: PendingItem[];
  total: number;
}

/**
 * Everything waiting on the signed-in person (GET /me/pending). Refreshed every minute, whenever
 * the page is opened again, and after any action (useAction invalidates every query).
 */
export function usePending() {
  const { user } = useSession();
  return useQuery({
    queryKey: ['me-pending', user?.id],
    queryFn: ({ signal }) => api<PendingList>('/me/pending', { signal }),
    enabled: !!user?.id,
    staleTime: 0,
    refetchInterval: 60_000,
  });
}

const toneDot: Record<PendingTone, string> = {
  danger: 'bg-red-600',
  warning: 'bg-yellow-500',
  neutral: 'bg-navy-500',
};

const plain = (n: number) => n.toLocaleString('en-IN');

/** Visible rows: the API already leaves out zero counts; this keeps that true for stale data. */
export function pendingRowsToShow(list: PendingList | undefined): PendingItem[] {
  return (list?.items ?? []).filter((item) => item.count > 0);
}

/** The kinds of work the panel lists now, so a page does not show the same fact a second time. */
export function useWaitingKeys() {
  return new Set(pendingRowsToShow(usePending().data).map((row) => row.key));
}

const arrow = (
  <svg viewBox="0 0 20 20" fill="none" className="size-4 shrink-0 text-gray-400" aria-hidden="true">
    <path d="m8 5 5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/**
 * "Waiting on you": one row per kind of pending work with its count, each opening the page where
 * the person acts. Shown near the top of every home page.
 */
export function WaitingOnYou({ className }: { className?: string }) {
  const pending = usePending();
  const rows = pendingRowsToShow(pending.data);
  const total = rows.reduce((sum, row) => sum + row.count, 0);

  if (pending.isPending)
    return (
      <section
        className={cx('rounded-xl border border-gray-200 bg-white px-5 py-4', className)}
        aria-busy="true"
      >
        <h2 className="m-0 text-sm font-semibold text-navy-900">Waiting on you</h2>
        <p className="mt-1 text-sm text-gray-500">Checking what needs you…</p>
      </section>
    );

  if (pending.isError)
    return (
      <section className={cx('rounded-xl border border-gray-200 bg-white px-5 py-4', className)}>
        <h2 className="m-0 text-sm font-semibold text-navy-900">Waiting on you</h2>
        <p className="mt-1 text-sm text-gray-600">
          Could not load what is waiting on you.{' '}
          <button
            type="button"
            className="font-medium text-navy-700 no-underline hover:text-navy-500"
            onClick={() => void pending.refetch()}
          >
            Try again
          </button>
        </p>
      </section>
    );

  if (!rows.length)
    return (
      <section
        className={cx(
          'flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-5 py-3.5',
          className,
        )}
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-sky-50 text-sky-700">
          <svg viewBox="0 0 20 20" fill="none" className="size-4" aria-hidden="true">
            <path
              d="m5 10.5 3 3 7-7"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </span>
        <div className="min-w-0">
          <h2 className="m-0 text-sm font-semibold text-navy-900">All caught up</h2>
          <p className="m-0 text-sm text-gray-500">Nothing is waiting on you right now.</p>
        </div>
      </section>
    );

  // One kind of work: a single line across the panel, the same height as "All caught up".
  const only = rows.length === 1 ? rows[0] : undefined;
  if (only)
    return (
      <section
        className={cx('overflow-hidden rounded-xl border border-gray-200 bg-white', className)}
        aria-labelledby="waiting-on-you"
      >
        <Link
          to={only.href}
          className="flex items-center gap-3 px-5 py-3.5 no-underline transition-colors hover:bg-gray-50 focus-visible:-outline-offset-2 max-[650px]:px-4"
        >
          <span className="grid size-7 shrink-0 place-items-center" aria-hidden="true">
            <span className={cx('size-2.5 rounded-full', toneDot[only.tone])} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="waiting-on-you" className="m-0 text-sm font-semibold text-navy-900">
              Waiting on you
            </h2>
            <span className="block text-sm text-gray-700">{only.label}</span>
          </div>
          <span className="text-lg font-semibold text-navy-900 tabular-nums">{plain(only.count)}</span>
          {arrow}
        </Link>
      </section>
    );

  return (
    <section
      className={cx('flex min-w-0 flex-col rounded-xl border border-gray-200 bg-white', className)}
      aria-labelledby="waiting-on-you"
    >
      <header className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5">
        <h2 id="waiting-on-you" className="m-0 text-sm font-semibold text-navy-900">
          Waiting on you
        </h2>
        <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 tabular-nums">
          {plain(total)} {total === 1 ? 'item' : 'items'}
        </span>
      </header>
      {/* Each row draws a line below it; the last line falls outside the list and is cut off. */}
      <div className="px-3 py-1.5 max-[650px]:px-2">
        <ul
          className={cx(
            'm-0 grid list-none grid-cols-1 gap-x-6 overflow-hidden p-0 lg:grid-cols-2',
            rows.length % 3 === 0
              ? 'xl:grid-cols-3'
              : 'lg:[&>li:last-child:nth-child(odd)]:col-span-2',
          )}
        >
          {rows.map((row) => (
            <li key={row.key} className="-mb-px min-w-0 border-b border-gray-100">
              <Link
                to={row.href}
                className="flex min-h-[44px] items-center gap-3 rounded-md px-2 py-2.5 no-underline hover:bg-gray-50 focus-visible:-outline-offset-2"
              >
                <span className={cx('size-2 shrink-0 rounded-full', toneDot[row.tone])} aria-hidden="true" />
                <span className="min-w-0 flex-1 text-sm text-gray-800">{row.label}</span>
                <span className="text-sm font-semibold text-gray-900 tabular-nums">{plain(row.count)}</span>
                {arrow}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * How many things wait on each page, by its path ("/finance": 222), for the side menu. The home
 * page ("/dashboard") carries the total, as it lists everything.
 */
export function waitingByPage(list: PendingList | undefined): Record<string, number> {
  const pages: Record<string, number> = { '/dashboard': 0 };
  for (const row of pendingRowsToShow(list)) {
    const path = row.href.split('?')[0]!;
    pages[path] = (pages[path] ?? 0) + row.count;
    pages['/dashboard']! += row.count;
  }
  return pages;
}

/** The quiet count beside the name of a side menu link; nothing when nothing is waiting. */
export function MenuCount({ count = 0 }: { count?: number }) {
  if (!count) return null;
  return (
    <span
      className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-navy-100 px-2 text-[11px] group-aria-[current=page]:bg-white leading-none font-semibold text-navy-700 tabular-nums"
      title={`${count} waiting on you`}
    >
      {count > 999 ? '999+' : count}
      <span className="sr-only"> waiting on you</span>
    </span>
  );
}

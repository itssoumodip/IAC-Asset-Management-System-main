import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { cx } from './ui';

/**
 * Date picker in the style of shadcn/ui's Calendar (a button that opens a month grid), drawn with
 * Tailwind so it looks the same in every browser instead of each browser's own date box.
 * Value in and out is 'YYYY-MM-DD' ('' when empty), the same as a native date input.
 */

const WEEKDAYS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD' -> local Date (no time-zone shift), or null. */
export function parseIsoDate(value: string | null | undefined): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '');
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 ? d : null;
}
export const toIsoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const sameDay = (a: Date | null, b: Date | null) => !!a && !!b && toIsoDate(a) === toIsoDate(b);
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
/** Same day in another month, clamped to that month's last day (31 Jan + 1 month = 28/29 Feb). */
const addMonths = (d: Date, n: number) => {
  const last = new Date(d.getFullYear(), d.getMonth() + n + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() + n, Math.min(d.getDate(), last));
};
/** The 42 days (6 weeks, Sunday first) shown for a month. */
export function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const start = addDays(first, -first.getDay());
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
const longLabel = (d: Date) =>
  new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
const shortLabel = (d: Date) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }).format(d);

function Chevron({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
      <path d={dir === 'left' ? 'M10 3.5 5.5 8l4.5 4.5' : 'm6 3.5 4.5 4.5L6 12.5'} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function DatePicker({
  id,
  value,
  onChange,
  required = false,
  disabled = false,
  readOnly = false,
  min,
  max,
  placeholder = 'Pick a date',
  className,
  ariaLabel,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  readOnly?: boolean;
  /** Earliest / latest date allowed, 'YYYY-MM-DD'. */
  min?: string;
  max?: string;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const selected = parseIsoDate(value);
  const minDate = parseIsoDate(min);
  const maxDate = parseIsoDate(max);
  const today = new Date();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'days' | 'months'>('days');
  // The day that has keyboard focus inside the grid (also decides which month is shown).
  const [focusDay, setFocusDay] = useState<Date>(selected ?? today);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number }>({ left: 0 });
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const captionId = useId();
  const outOfRange = (d: Date) => (!!minDate && toIsoDate(d) < toIsoDate(minDate)) || (!!maxDate && toIsoDate(d) > toIsoDate(maxDate));
  const locked = disabled || readOnly;

  const openPicker = () => {
    if (locked) return;
    setFocusDay(selected ?? (maxDate && toIsoDate(today) > toIsoDate(maxDate) ? maxDate : today));
    setView('days');
    setOpen(true);
  };
  const close = (returnFocus = true) => {
    setOpen(false);
    if (returnFocus) trigger.current?.focus();
  };
  const choose = (d: Date) => {
    if (outOfRange(d)) return;
    onChange(toIsoDate(d));
    close();
  };

  // Place the calendar under the field (or above it when there is no room), inside the screen.
  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const r = trigger.current.getBoundingClientRect();
    const width = 296;
    const height = panel.current?.offsetHeight ?? 360;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    if (window.innerHeight - r.bottom - 8 >= height || r.top < height) setPos({ top: r.bottom + 6, left });
    else setPos({ bottom: window.innerHeight - r.top + 6, left });
  }, [open, view]);

  // Keep keyboard focus on the focused day while the grid is shown.
  useEffect(() => {
    if (!open || view !== 'days') return;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${toIsoDate(focusDay)}"]`)?.focus({ preventScroll: true });
  }, [open, view, focusDay]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panel.current?.contains(e.target as Node) || trigger.current?.contains(e.target as Node)) return;
      close(false);
    };
    const onScroll = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) close(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open]);

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, () => Date> = {
      ArrowLeft: () => addDays(focusDay, -1),
      ArrowRight: () => addDays(focusDay, 1),
      ArrowUp: () => addDays(focusDay, -7),
      ArrowDown: () => addDays(focusDay, 7),
      Home: () => addDays(focusDay, -focusDay.getDay()),
      End: () => addDays(focusDay, 6 - focusDay.getDay()),
      PageUp: () => addMonths(focusDay, e.shiftKey ? -12 : -1),
      PageDown: () => addMonths(focusDay, e.shiftKey ? 12 : 1),
    };
    if (moves[e.key]) {
      e.preventDefault();
      setFocusDay(moves[e.key]());
    }
  };

  const year = focusDay.getFullYear();
  const month = focusDay.getMonth();
  const days = monthGrid(year, month);
  const navButton =
    'inline-flex size-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-navy-500 disabled:opacity-40';

  return (
    <>
      {/* Takes part in form validation (required) like the native date box did. */}
      {required ? (
        <input
          tabIndex={-1}
          aria-hidden="true"
          className="pointer-events-none absolute h-px w-px opacity-0"
          required
          value={value}
          onChange={() => undefined}
          onInvalid={() => trigger.current?.focus()}
        />
      ) : null}
      <button
        ref={trigger}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}: ${selected ? longLabel(selected) : 'no date'}` : undefined}
        aria-readonly={readOnly || undefined}
        title={locked ? 'This date cannot be changed here' : undefined}
        onClick={() => (open ? close() : openPicker())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            openPicker();
          }
        }}
        className={cx(
          'flex h-10 min-h-0 w-full items-center gap-2 rounded-md border border-gray-300 px-3 text-left text-sm',
          'focus-visible:border-navy-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-100',
          locked ? 'cursor-not-allowed bg-gray-50 text-gray-500' : 'cursor-pointer bg-white text-gray-900',
          className,
        )}
      >
        <svg viewBox="0 0 16 16" className="size-4 shrink-0 text-gray-500" aria-hidden="true">
          <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <path d="M2.5 6.5h11M5.5 2v3M10.5 2v3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
        <span className={cx('min-w-0 flex-1 truncate', !selected && 'text-gray-400')}>
          {selected ? shortLabel(selected) : placeholder}
        </span>
      </button>
      {open ? (
        <div
          ref={panel}
          role="dialog"
          aria-modal="false"
          aria-labelledby={captionId}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close();
            }
          }}
          className="fixed z-[60] w-[296px] max-w-[calc(100vw-16px)] animate-panel-in rounded-lg border border-gray-200 bg-white p-3 text-left text-sm font-normal normal-case shadow-lg motion-reduce:animate-none"
          style={pos}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <button
              type="button"
              className={navButton}
              aria-label={view === 'days' ? 'Previous month' : 'Previous year'}
              onClick={() => setFocusDay(addMonths(focusDay, view === 'days' ? -1 : -12))}
            >
              <Chevron dir="left" />
            </button>
            <button
              type="button"
              id={captionId}
              aria-live="polite"
              className="rounded-md px-2 py-1 text-sm font-semibold text-navy-900 hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-navy-500"
              onClick={() => setView(view === 'days' ? 'months' : 'days')}
              aria-label={view === 'days' ? `${MONTHS[month]} ${year}, choose month and year` : `${year}, back to days`}
            >
              {view === 'days' ? new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(focusDay) : year}
            </button>
            <button
              type="button"
              className={navButton}
              aria-label={view === 'days' ? 'Next month' : 'Next year'}
              onClick={() => setFocusDay(addMonths(focusDay, view === 'days' ? 1 : 12))}
            >
              <Chevron dir="right" />
            </button>
          </div>

          {view === 'days' ? (
            <div ref={grid} role="grid" aria-labelledby={captionId} onKeyDown={onGridKey}>
              <div role="row" className="grid grid-cols-7">
                {WEEKDAYS.map((d) => (
                  <span key={d} role="columnheader" className="py-1 text-center text-xs font-medium text-gray-500">
                    {d}
                  </span>
                ))}
              </div>
              {[0, 1, 2, 3, 4, 5].map((w) => (
                <div role="row" key={w} className="grid grid-cols-7">
                  {days.slice(w * 7, w * 7 + 7).map((d) => {
                    const iso = toIsoDate(d);
                    const isSelected = sameDay(d, selected);
                    const isToday = sameDay(d, today);
                    const outside = d.getMonth() !== month;
                    const blocked = outOfRange(d);
                    return (
                      <span role="gridcell" key={iso} className="flex justify-center py-0.5">
                        <button
                          type="button"
                          data-day={iso}
                          tabIndex={sameDay(d, focusDay) ? 0 : -1}
                          aria-selected={isSelected}
                          aria-current={isToday ? 'date' : undefined}
                          aria-label={longLabel(d)}
                          aria-disabled={blocked || undefined}
                          onClick={() => choose(d)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              choose(d);
                            }
                          }}
                          className={cx(
                            'inline-flex size-9 items-center justify-center rounded-md text-sm tabular-nums',
                            'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-navy-500',
                            isSelected
                              ? 'bg-navy-700 font-medium text-white'
                              : isToday
                                ? 'bg-gray-100 font-semibold text-navy-900'
                                : outside
                                  ? 'text-gray-400 hover:bg-gray-100'
                                  : 'text-gray-800 hover:bg-gray-100',
                            blocked && 'cursor-not-allowed line-through opacity-40 hover:bg-transparent',
                          )}
                        >
                          {d.getDate()}
                        </button>
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-3 gap-1.5 py-1">
              {MONTHS.map((m, i) => (
                <button
                  key={m}
                  type="button"
                  className={cx(
                    'h-10 rounded-md text-sm focus-visible:outline-2 focus-visible:outline-navy-500',
                    i === month ? 'bg-navy-700 font-medium text-white' : 'text-gray-800 hover:bg-gray-100',
                  )}
                  onClick={() => {
                    setFocusDay(addMonths(focusDay, i - month));
                    setView('days');
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          )}

          <div className="mt-2 flex items-center justify-between border-t border-gray-100 pt-2">
            <button
              type="button"
              className="rounded-md px-2 py-1 text-sm font-medium text-navy-700 hover:bg-gray-100 disabled:opacity-40"
              disabled={outOfRange(today)}
              onClick={() => choose(today)}
            >
              Today
            </button>
            {!required && value ? (
              <button
                type="button"
                className="rounded-md px-2 py-1 text-sm text-gray-600 hover:bg-gray-100"
                onClick={() => {
                  onChange('');
                  close();
                }}
              >
                Clear
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}

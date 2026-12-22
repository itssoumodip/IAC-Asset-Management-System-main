import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Checkbox, buttonClass, cx } from './ui';

export interface FilterOption {
  value: string;
  label: string;
}

/** Comma-separated URL value <-> list of selected values. */
export const toList = (value: string | null | undefined) =>
  (value ?? '').split(',').map((v) => v.trim()).filter(Boolean);
export const fromList = (values: string[]) => values.join(',');

function FunnelIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className={className} aria-hidden="true">
      <path d="M2.5 3.5h11l-4.25 5v3.75l-2.5 1.25v-5z" strokeLinejoin="round" />
    </svg>
  );
}

/** Checkbox list that filters in place when someone types while its popover is open. */
export function CheckList({
  options,
  selected,
  onChange,
  idPrefix,
  label = 'options',
}: {
  options: FilterOption[];
  selected: string[];
  onChange: (values: string[]) => void;
  idPrefix: string;
  /** What the list holds, for the search box's name ("Search Department"). */
  label?: string;
}) {
  const [term, setTerm] = useState('');
  const shown = term
    ? options.filter((o) => o.label.toLowerCase().includes(term.trim().toLowerCase()))
    : options;
  useEffect(() => {
    const handleTypeToFilter = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        if (target.isContentEditable || target.matches('textarea, select')) return;
        if (target instanceof HTMLInputElement && target.type !== 'checkbox') return;
        // Space keeps its normal checkbox behavior when a checkbox has focus.
        if (target instanceof HTMLInputElement && target.type === 'checkbox' && event.key === ' ') return;
      }
      if (event.key === 'Backspace') {
        event.preventDefault();
        setTerm((current) => current.slice(0, -1));
      } else if (event.key.length === 1) {
        event.preventDefault();
        setTerm((current) => current + event.key);
      }
    };
    document.addEventListener('keydown', handleTypeToFilter);
    return () => document.removeEventListener('keydown', handleTypeToFilter);
  }, []);
  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  return (
    <div>
      {options.length > 6 ? (
        <input
          type="search"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={`Search ${label.toLowerCase()}`}
          aria-label={`Search ${label}`}
          aria-controls={`${idPrefix}-list`}
          className="mb-2 h-9 w-full rounded-md border border-gray-200 px-2.5 text-sm text-gray-800 placeholder:text-gray-400 focus:border-navy-500 focus:outline-none"
        />
      ) : null}
      <p className="sr-only" aria-live="polite">
        {term ? `${shown.length} of ${options.length} shown` : ''}
      </p>
      <ul id={`${idPrefix}-list`} aria-label={label} className="max-h-60 space-y-0.5 overflow-y-auto pr-1">
        {shown.map((o, i) => {
          const id = `${idPrefix}-${i}`;
          return (
            <li key={o.value}>
              <label htmlFor={id} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm text-gray-700 hover:bg-gray-50">
                <Checkbox id={id} checked={selected.includes(o.value)} onChange={() => toggle(o.value)} />
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
              </label>
            </li>
          );
        })}
        {!shown.length ? <li className="px-1.5 py-2 text-sm text-gray-400">Nothing matches</li> : null}
      </ul>
    </div>
  );
}

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

/**
 * A button that opens a floating panel; closes on Escape or an outside click. On laptops it drops
 * under the button (and closes when the page scrolls). With sheet=true, phones get a bottom sheet
 * over a dimmed page instead: it slides up, the page behind cannot scroll, and Tab stays inside.
 * Focus moves into the panel when it opens and back to the button when it closes.
 */
function Popover({
  trigger,
  open,
  setOpen,
  width = 260,
  panelClassName,
  label = 'Filter',
  sheet = false,
  children,
}: {
  trigger: (props: { onClick: () => void; ref: Ref<HTMLButtonElement> }) => ReactNode;
  open: boolean;
  setOpen: (open: boolean) => void;
  width?: number;
  panelClassName?: string;
  /** Read out by screen readers, and the sheet's heading on phones. */
  label?: string;
  sheet?: boolean;
  children: ReactNode;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [asSheet, setAsSheet] = useState(false);
  const [pos, setPos] = useState<{ top?: number; bottom?: number; left: number; width: number; maxHeight: number }>({
    top: 0,
    left: 0,
    width,
    maxHeight: 400,
  });
  useLayoutEffect(() => {
    if (!open || !button.current) return;
    const r = button.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setAsSheet(sheet && vw <= 640);
    // Never wider than the screen, and never past either edge (phones: full width less a margin).
    const w = vw <= 640 ? vw - 16 : Math.min(width, vw - 16);
    const left = vw <= 640 ? 8 : Math.max(8, Math.min(r.left, vw - w - 8));
    // Open just below the button; only when there is clearly more room above, open upwards from it.
    const below = vh - r.bottom - 14;
    const above = r.top - 14;
    if (below >= 260 || below >= above) setPos({ top: r.bottom + 6, left, width: w, maxHeight: Math.max(160, below) });
    else setPos({ bottom: vh - r.top + 6, left, width: w, maxHeight: above });
  }, [open, width, sheet]);
  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  };
  // Focus into the panel on open: the first search box, else the first control.
  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      const p = panel.current;
      if (!p) return;
      const target = (p.querySelector('input[type="search"]') ?? p.querySelector(FOCUSABLE)) as HTMLElement | null;
      // On phones, do not pop the keyboard up straight away: focus the sheet itself.
      if (asSheet || !target) p.focus({ preventScroll: true });
      else target.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(id);
  }, [open, asSheet]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panel.current?.contains(e.target as Node) || button.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close(true);
        return;
      }
      // Keep Tab inside the sheet while it covers the page.
      if (e.key === 'Tab' && asSheet && panel.current) {
        const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    const onScroll = (e: Event) => {
      if (panel.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    let restoreOverflow: string | undefined;
    if (asSheet) {
      // The sheet stays put; stop the page behind it from scrolling instead of closing on scroll.
      restoreOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    } else {
      window.addEventListener('scroll', onScroll, true);
      window.addEventListener('resize', onScroll);
    }
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      if (restoreOverflow !== undefined) document.body.style.overflow = restoreOverflow;
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [open, setOpen, asSheet]);
  return (
    <>
      {trigger({ onClick: () => setOpen(!open), ref: button })}
      {open && asSheet ? (
        <>
          <div
            className="fixed inset-0 z-50 animate-fade-in bg-navy-900/30 motion-reduce:animate-none"
            aria-hidden="true"
            onClick={() => close(true)}
          />
          <div
            ref={panel}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            className={cx(
              'fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] animate-sheet-in flex-col rounded-t-2xl border-t border-gray-200 bg-white text-left font-normal normal-case whitespace-normal focus:outline-none motion-reduce:animate-none',
              'pb-[env(safe-area-inset-bottom)]',
              panelClassName,
            )}
          >
            <div className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-gray-300" aria-hidden="true" />
            <div className="flex shrink-0 items-center justify-between px-1 pt-1 pb-2">
              <h2 id={titleId} className="text-base font-semibold text-navy-900">
                {label}
              </h2>
              <button
                type="button"
                className="inline-flex size-9 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100"
                aria-label={`Close ${label.toLowerCase()}`}
                onClick={() => close(true)}
              >
                <svg viewBox="0 0 16 16" className="size-4" aria-hidden="true">
                  <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" fill="none" />
                </svg>
              </button>
            </div>
            {children}
          </div>
        </>
      ) : open ? (
        <div
          ref={panel}
          role="dialog"
          aria-label={label}
          tabIndex={-1}
          className={cx(
            'fixed z-50 max-w-[calc(100vw-16px)] animate-panel-in overflow-y-auto rounded-lg border border-gray-200 bg-white p-3 text-left font-normal normal-case whitespace-normal shadow-lg focus:outline-none motion-reduce:animate-none',
            panelClassName,
          )}
          style={{ top: pos.top, bottom: pos.bottom, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
        >
          {children}
        </div>
      ) : null}
    </>
  );
}

function Footer({ onClear, onApply }: { onClear: () => void; onApply: () => void }) {
  return (
    <div className="mt-3 flex justify-end gap-2 border-t border-gray-100 pt-3">
      <button type="button" className={buttonClass('ghost', 'sm')} onClick={onClear}>
        Clear
      </button>
      <button type="button" className={buttonClass('primary', 'sm')} onClick={onApply}>
        Apply
      </button>
    </div>
  );
}

/** Funnel icon for a table header; ticks several values. */
/** Compact "Sort" button with a short menu of orders (same look as the column filters). */
export function SortMenu({
  options,
  value,
  onChange,
}: {
  options: FilterOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value) ?? options[0];
  return (
    <Popover
      open={open}
      setOpen={setOpen}
      width={240}
      trigger={({ onClick, ref }) => (
        <button
          ref={ref}
          type="button"
          onClick={onClick}
          aria-expanded={open}
          aria-haspopup="menu"
          className={cx(buttonClass('secondary'), 'gap-1.5 whitespace-nowrap')}
        >
          <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" className="size-4" aria-hidden="true">
            <path d="M5 3v10M2.5 10.5 5 13l2.5-2.5M11 13V3M8.5 5.5 11 3l2.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="hidden sm:inline">Sort:</span>
          <span className="max-w-36 truncate">{current?.label}</span>
        </button>
      )}
    >
      <ul role="menu" className="-m-1 space-y-0.5">
        {options.map((o) => (
          <li key={o.value} role="none">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={o.value === current?.value}
              onClick={() => {
                onChange(o.value);
                setOpen(false);
              }}
              className={cx(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm',
                o.value === current?.value ? 'bg-navy-50 text-navy-800' : 'text-gray-700 hover:bg-gray-50',
              )}
            >
              <span className="w-4 text-navy-700" aria-hidden="true">
                {o.value === current?.value ? '✓' : ''}
              </span>
              {o.label}
            </button>
          </li>
        ))}
      </ul>
    </Popover>
  );
}

export function ColumnFilter({
  title,
  options,
  selected,
  onApply,
}: {
  title: string;
  options: FilterOption[];
  selected: string[];
  onApply: (values: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string[]>(selected);
  useEffect(() => {
    if (open) setDraft(selected);
  }, [open]);
  const active = selected.length > 0;
  return (
    <Popover
      open={open}
      setOpen={setOpen}
      trigger={({ onClick, ref }) => (
        <button
          ref={ref}
          type="button"
          onClick={onClick}
          aria-expanded={open}
          aria-label={active ? `Filter ${title} (${selected.length} selected)` : `Filter ${title}`}
          className={cx(
            'ml-1 inline-flex items-center gap-0.5 rounded px-1 py-0.5 align-middle',
            active ? 'bg-navy-50 text-navy-700' : 'text-gray-400 hover:text-navy-700',
          )}
        >
          <FunnelIcon className="size-3.5" />
          {active ? <span className="text-[10px] font-medium tabular-nums">{selected.length}</span> : null}
        </button>
      )}
    >
      <p className="mb-2 text-xs font-medium tracking-wide text-gray-500 uppercase">{title}</p>
      <CheckList options={options} selected={draft} onChange={setDraft} idPrefix={`cf-${title}`} />
      <Footer
        onClear={() => {
          onApply([]);
          setOpen(false);
        }}
        onApply={() => {
          onApply(draft);
          setOpen(false);
        }}
      />
    </Popover>
  );
}

/** Free text / exact value filter for a table column. */
/** Sent as a text filter's value to mean "this field is not filled in" (the API knows it). */
export const BLANK_FILTER = '__blank__';

export function TextColumnFilter({
  title,
  value,
  onApply,
  placeholder = 'Filter value…',
  blankLabel = 'Only blank (not filled in)',
}: {
  title: string;
  value: string;
  onApply: (value: string) => void;
  placeholder?: string;
  /** Label of the "not filled in" tick box; null hides it (for fields that are never blank). */
  blankLabel?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const blank = value === BLANK_FILTER;
  const [draft, setDraft] = useState(blank ? '' : value);
  const [draftBlank, setDraftBlank] = useState(blank);
  useEffect(() => {
    if (open) {
      setDraft(value === BLANK_FILTER ? '' : value);
      setDraftBlank(value === BLANK_FILTER);
    }
  }, [open, value]);
  const result = () => (draftBlank ? BLANK_FILTER : draft.trim());
  return (
    <Popover
      open={open}
      setOpen={setOpen}
      width={260}
      trigger={({ onClick, ref }) => (
        <button
          ref={ref}
          type="button"
          onClick={onClick}
          aria-expanded={open}
          aria-label={value ? `Filter ${title}: ${blank ? 'blank' : value}` : `Filter ${title}`}
          className={cx('ml-1 inline-flex items-center rounded px-1 py-0.5 align-middle', value ? 'bg-navy-50 text-navy-700' : 'text-gray-400 hover:text-navy-700')}
        >
          <FunnelIcon className="size-3.5" />
          {value ? <span className="ml-0.5 max-w-24 truncate text-[10px]">{blank ? 'Blank' : value}</span> : null}
        </button>
      )}
    >
      <label className="mb-2 block text-xs font-medium tracking-wide text-gray-500 uppercase">{title}</label>
      <input
        autoFocus
        value={draft}
        disabled={draftBlank}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            onApply(result());
            setOpen(false);
          }
        }}
        placeholder={placeholder}
        className="h-9 w-full rounded-md border border-gray-200 px-2 text-sm disabled:bg-gray-50 disabled:text-gray-400"
      />
      {blankLabel ? (
        <div className="mt-2">
          <Checkbox label={blankLabel} checked={draftBlank} onChange={setDraftBlank} />
        </div>
      ) : null}
      <Footer
        onClear={() => {
          setDraft('');
          setDraftBlank(false);
          onApply('');
          setOpen(false);
        }}
        onApply={() => {
          onApply(result());
          setOpen(false);
        }}
      />
    </Popover>
  );
}

export interface FilterGroup {
  key: string;
  title: string;
  options: FilterOption[];
  selected: string[];
}

/** One "Filters" button holding every filter (also the way in on phones, where headers hide). */
export function FiltersButton({
  groups,
  onApply,
}: {
  groups: FilterGroup[];
  onApply: (next: Record<string, string[]>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const [activeGroup, setActiveGroup] = useState(groups[0]?.key ?? '');
  useEffect(() => {
    if (open) {
      setDraft(Object.fromEntries(groups.map((g) => [g.key, g.selected])));
      setActiveGroup(groups.find((g) => g.selected.length)?.key ?? groups[0]?.key ?? '');
    }
  }, [open]);
  const count = groups.reduce((n, g) => n + g.selected.length, 0);
  return (
    <Popover
      open={open}
      setOpen={setOpen}
      width={Math.min(720, groups.length * 230)}
      panelClassName="mobile-filter-popover"
      label="Filters"
      sheet
      trigger={({ onClick, ref }) => (
        <button ref={ref} type="button" onClick={onClick} aria-expanded={open} aria-haspopup="dialog" className={cx(buttonClass('secondary'), 'gap-1.5')}>
          <FunnelIcon className="size-4" />
          Filters
          {count ? (
            <span className="rounded-full bg-navy-700 px-1.5 text-[11px] leading-5 text-white tabular-nums">{count}</span>
          ) : null}
        </button>
      )}
    >
      <div className="mobile-filter-groups sm:hidden">
        {groups.map((g) => {
          const expanded = activeGroup === g.key;
          const selectedCount = (draft[g.key] ?? []).length;
          return (
            <section key={g.key} className="mobile-filter-group">
              <button
                type="button"
                className="mobile-filter-group-trigger"
                aria-expanded={expanded}
                onClick={() => setActiveGroup(expanded ? '' : g.key)}
              >
                <span>{g.title}{selectedCount ? ` · ${selectedCount} selected` : ''}</span>
                <span aria-hidden="true">{expanded ? '−' : '+'}</span>
              </button>
              {expanded ? (
                <CheckList
                  options={g.options}
                  selected={draft[g.key] ?? []}
                  onChange={(values) => setDraft((d) => ({ ...d, [g.key]: values }))}
                  idPrefix={`fb-mobile-${g.key}`}
                  label={g.title}
                />
              ) : null}
            </section>
          );
        })}
      </div>
      <div className="hidden max-h-[60vh] gap-4 overflow-y-auto sm:grid sm:grid-cols-2 lg:grid-cols-3">
        {groups.map((g) => (
          <div key={g.key}>
            <p className="mb-1.5 text-xs font-medium tracking-wide text-gray-500 uppercase">{g.title}</p>
            <CheckList
              options={g.options}
              selected={draft[g.key] ?? []}
              onChange={(values) => setDraft((d) => ({ ...d, [g.key]: values }))}
              idPrefix={`fb-${g.key}`}
              label={g.title}
            />
          </div>
        ))}
      </div>
      <div className="mobile-filter-footer">
      <Footer
        onClear={() => {
          onApply(Object.fromEntries(groups.map((g) => [g.key, []])));
          setOpen(false);
        }}
        onApply={() => {
          onApply(draft);
          setOpen(false);
        }}
      />
      </div>
    </Popover>
  );
}

/**
 * "Columns (n)" button: tick which table columns to show. Drawn as a floating card that always
 * stays on screen (it used to hang off the left edge of phones when the button wrapped left).
 */
export function ColumnsMenu<K extends string>({
  columns,
  visible,
  onChange,
  defaults,
  extra = 0,
  label = 'Columns',
}: {
  /** The button's text, when the choices are not columns. */
  label?: string;
  columns: readonly { key: K; label: string }[];
  visible: K[];
  onChange: (keys: K[]) => void;
  /** What "Reset" goes back to. */
  defaults: readonly K[];
  /** Columns always shown and not in the list (e.g. the first column), counted in the button. */
  extra?: number;
}) {
  const [open, setOpen] = useState(false);
  const count = visible.filter((k) => columns.some((c) => c.key === k)).length + extra;
  return (
    <Popover
      open={open}
      setOpen={setOpen}
      width={240}
      trigger={({ onClick, ref }) => (
        <button ref={ref} type="button" onClick={onClick} aria-expanded={open} className={cx(buttonClass('secondary'), 'whitespace-nowrap')}>
          {label} ({count})
        </button>
      )}
    >
      <div className="mb-2 flex justify-between border-b border-gray-100 pb-2 text-xs">
        <button type="button" className="font-medium text-navy-700" onClick={() => onChange(columns.map((c) => c.key))}>
          Select all
        </button>
        <button type="button" className="font-medium text-navy-700" onClick={() => onChange([...defaults])}>
          Reset
        </button>
      </div>
      <div className="max-h-[min(30rem,60dvh)] overflow-y-auto">
        {columns.map((column) => (
          <div key={column.key} className="py-1.5">
            <Checkbox
              label={column.label}
              checked={visible.includes(column.key)}
              onChange={(checked) =>
                onChange(checked ? [...visible, column.key] : visible.filter((k) => k !== column.key))
              }
            />
          </div>
        ))}
      </div>
    </Popover>
  );
}

/** A filterable column of a list whose rows are all loaded (filtering happens in the browser). */
export interface ListFilterColumn<T> {
  key: string;
  title: string;
  /** The value shown in that column; blank values group as "Not set". */
  value: (row: T) => string | null | undefined;
}
const NOT_SET = '__not_set__';

/**
 * Catalog-style column filters for any fully loaded list: a funnel per column (tick several
 * values, with counts), removable chips, the phone "Filters" button, and the choice kept in the
 * address so a refresh or a shared link keeps it. `prefix` keeps two lists on one page apart.
 */
export function useListFilters<T>(rows: T[], columns: ListFilterColumn<T>[], prefix = '') {
  const [params, setParams] = useSearchParams();
  const param = (key: string) => prefix + key;
  const valueOf = (column: ListFilterColumn<T>, row: T) => {
    const v = column.value(row);
    return v == null || String(v).trim() === '' ? NOT_SET : String(v);
  };
  const groups: FilterGroup[] = columns.map((column) => {
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(valueOf(column, row), (counts.get(valueOf(column, row)) ?? 0) + 1);
    return {
      key: column.key,
      title: column.title,
      options: [...counts.entries()]
        .sort((a, b) => (a[0] === NOT_SET ? 1 : b[0] === NOT_SET ? -1 : a[0].localeCompare(b[0])))
        .map(([value, n]) => ({ value, label: `${value === NOT_SET ? 'Not set' : value} (${n})` })),
      selected: toList(params.get(param(column.key))),
    };
  });
  const filtered = rows.filter((row) =>
    columns.every((column, i) => {
      const selected = groups[i]!.selected;
      return !selected.length || selected.includes(valueOf(column, row));
    }),
  );
  const write = (changes: Record<string, string[]>) => {
    const next = new URLSearchParams(params);
    for (const [key, values] of Object.entries(changes)) {
      if (values.length) next.set(param(key), fromList(values));
      else next.delete(param(key));
    }
    setParams(next, { replace: true });
  };
  const group = (key: string) => groups.find((g) => g.key === key)!;
  return {
    /** Rows that pass every column filter. */
    filtered,
    /** True when any column filter is on. */
    active: groups.some((g) => g.selected.length > 0),
    /** The funnel for a column header: put it right after the heading text. */
    funnel: (key: string) => (
      <ColumnFilter title={group(key).title} options={group(key).options} selected={group(key).selected} onApply={(v) => write({ [key]: v })} />
    ),
    /** Chips for every active filter, with "Clear all". */
    chips: (
      <FilterChips
        groups={groups}
        onRemove={(key, value) => write({ [key]: group(key).selected.filter((v) => v !== value) })}
        onClearAll={() => write(Object.fromEntries(groups.map((g) => [g.key, []])))}
      />
    ),
    /** The phone "Filters" button (headers are hidden on phones). */
    button: (
      <div className="flex-none md:hidden">
        <FiltersButton groups={groups} onApply={write} />
      </div>
    ),
  };
}

/** Removable chips for every active filter value. */
export function FilterChips({
  groups,
  onRemove,
  onClearAll,
}: {
  groups: FilterGroup[];
  onRemove: (key: string, value: string) => void;
  onClearAll: () => void;
}) {
  const chips = groups.flatMap((g) =>
    g.selected.map((value) => ({
      key: g.key,
      value,
      // Chips show the name only, without the "(3)" count used in the lists.
      label: `${g.title}: ${(g.options.find((o) => o.value === value)?.label ?? value).replace(/ \(\d+\)$/, '')}`,
    })),
  );
  if (!chips.length) return null;
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {chips.map((c) => (
        <button
          key={`${c.key}-${c.value}`}
          type="button"
          onClick={() => onRemove(c.key, c.value)}
          className="inline-flex items-center gap-1 rounded-full border border-navy-100 bg-navy-50 px-2.5 py-0.5 text-xs text-navy-800 hover:border-navy-300"
          aria-label={`Remove filter ${c.label}`}
        >
          {c.label}
          <span aria-hidden="true">✕</span>
        </button>
      ))}
      <button type="button" onClick={onClearAll} className="text-xs text-gray-500 hover:text-navy-500">
        Clear all
      </button>
    </div>
  );
}

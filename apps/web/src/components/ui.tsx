import type {
  ButtonHTMLAttributes,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PropsWithChildren,
  ReactNode,
} from 'react';
import { useState, useEffect, useId, useLayoutEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../api';

/** Joins class names, skipping empty values. */
export function cx(...names: (string | false | null | undefined)[]) {
  return names.filter(Boolean).join(' ');
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md';
const buttonBase =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-navy-500 disabled:cursor-not-allowed disabled:opacity-55 max-[650px]:min-h-[44px]';
const buttonVariants: Record<ButtonVariant, string> = {
  primary:
    'border border-navy-700 bg-navy-700 text-white hover:border-navy-800 hover:bg-navy-800 active:bg-navy-900',
  secondary:
    'border border-gray-300 bg-white text-gray-800 hover:border-navy-200 hover:bg-navy-50 hover:text-navy-700',
  ghost:
    'border border-transparent bg-transparent text-gray-600 hover:bg-gray-100 hover:text-navy-800',
  danger: 'border border-red-600 bg-red-600 text-white hover:border-red-700 hover:bg-red-700',
};
const buttonSizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-xs',
  md: 'h-10 px-4 text-sm',
};
/** Tailwind classes for a brand button; use on <button>, <a> or <Link>. */
export function buttonClass(variant: ButtonVariant = 'primary', size: ButtonSize = 'md') {
  return cx(buttonBase, buttonVariants[variant], buttonSizes[size]);
}
/* Shared Tailwind class sets for markup used across pages. */
/** Text link inside tables and lists. */
export const linkClass =
  'whitespace-nowrap text-sm font-medium text-navy-700 no-underline hover:text-navy-500';
/** A row of buttons or links. */
export const actionsClass = 'flex flex-wrap items-center gap-2';
/** Back link above a page title. */
export const backLinkClass =
  'mb-3 inline-flex items-center gap-1 text-sm font-medium text-gray-500 no-underline hover:text-navy-700 max-[650px]:mb-1 max-[650px]:min-h-[44px]';
/** Small uppercase label above a value. */
export const metaLabelClass =
  'mb-1 block text-[11px] font-semibold tracking-wide text-gray-500 uppercase';
/** Filter controls above a list: equal-width fields that wrap. */
export const filterBarClass =
  'mb-5 flex flex-wrap items-end gap-3 [&>*]:min-w-36 [&>*]:flex-1 [&>form]:min-w-64 [&>form]:flex-[2]';
/** Search input + button pair inside a filter bar. */
// On phones the input takes its own row, with the buttons below it.
export const searchFormClass =
  'flex flex-wrap items-center gap-2 [&>input]:min-w-0 [&>input]:flex-1 [&>input]:basis-full sm:flex-nowrap sm:[&>input]:basis-auto';
/** Scroll wrapper for a data table. */
// card-table: on phones each row becomes a card (styles.css; labels filled in by App.tsx).
export const tableWrapClass = 'max-w-full overflow-x-auto card-table';

// Things inside a row that keep their own click.
const rowControls =
  'a,button,input,select,textarea,label,summary,[role="button"],[role="combobox"],[role="dialog"]';
/**
 * Makes a whole table row open a page: `const openRow = useRowOpen();` then
 * `<tr {...openRow('/people/1')}>`. Keep a real link in the row for keyboard and screen readers.
 */
export function useRowOpen(): (path: string) => {
  className: string;
  onClick: (event: ReactMouseEvent) => void;
} {
  const navigate = useNavigate();
  return (path) => ({
    className: 'cursor-pointer',
    onClick: (event) => {
      if (event.defaultPrevented || event.shiftKey || event.altKey) return;
      const row = event.currentTarget;
      const target = event.target as Element;
      // A list or pop-up drawn elsewhere on the page still sends its clicks here through React.
      if (!row.contains(target)) return;
      const control = target.closest(rowControls);
      if ((control && row.contains(control)) || window.getSelection()?.toString()) return;
      if (event.ctrlKey || event.metaKey) window.open(path, '_blank', 'noopener');
      else navigate(path);
    },
  });
}

/** Column name shown on phone cards; none for a column of buttons. */
export function cardLabel(heading: string) {
  const text = heading.trim();
  return /^(actions?|open)$/i.test(text) ? '' : text;
}
/**
 * True when a cell holds nothing worth a line on a phone card: blank or only a dash. A drawn
 * bar or colour dot (it has a style or a spoken name) is not blank.
 */
export function isBlankCell(cell: Pick<Element, 'textContent' | 'querySelector'>) {
  return (
    /^[-–—]?$/.test((cell.textContent ?? '').trim()) &&
    !cell.querySelector('a,button,input,select,textarea,img,svg,canvas,[role],[aria-label],[style]')
  );
}
/** Sets a cell's column name (unless the page gave one) and marks it when it is blank. */
export function markCardCell(cell: Element, index: number, headings: string[]) {
  // The first cell is the card's title, so it always shows.
  cell.toggleAttribute('data-empty', index > 0 && isBlankCell(cell));
  if (cell.hasAttribute('data-label') && !cell.hasAttribute('data-label-auto')) return;
  const text = cell.hasAttribute('colspan') ? '' : (headings[index] ?? '');
  if (cell.getAttribute('data-label') !== text) cell.setAttribute('data-label', text);
  cell.setAttribute('data-label-auto', '');
}

const cardTables = '.card-table > table';
/**
 * Gives every cell of a ".card-table" table the name of its column (data-label), so the phone
 * card layout can show it, and marks blank cells (data-empty), which phones hide. Runs once for
 * the whole app and follows table updates. A cell that already has its own data-label (set by
 * the page) keeps it. Also runs the sideways scroll hint of the same tables.
 */
export function useCardTableLabels(root: HTMLElement | null) {
  useEffect(() => {
    if (!root) return;
    const headingOf = (th: Element) => {
      // The heading text only: not the filter button's count or the sort arrow inside it.
      const own = Array.from(th.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent ?? '')
        .join('')
        .trim();
      return cardLabel(own || (th.textContent ?? ''));
    };
    const headingsOf = (table: Element) =>
      Array.from(table.querySelectorAll(':scope > thead > tr:last-child > th')).map(headingOf);
    const markRow = (row: Element, headings: string[]) =>
      Array.from(row.children).forEach((cell, i) => markCardCell(cell, i, headings));
    const markTable = (table: Element) => {
      const headings = headingsOf(table);
      if (!headings.length) return;
      table.querySelectorAll(':scope > tbody > tr').forEach((row) => markRow(row, headings));
    };
    root.querySelectorAll(cardTables).forEach(markTable);
    // Only the rows and tables that changed are read again. Attributes are not watched, so the
    // marks set here do not wake it up.
    const observer = new MutationObserver((records) => {
      const tables = new Set<Element>();
      const rows = new Set<Element>();
      for (const { target, addedNodes } of records) {
        const el = target instanceof Element ? target : target.parentElement;
        const row = el?.closest(`${cardTables} > tbody > tr`);
        const table = el?.closest(cardTables);
        if (row) rows.add(row);
        else if (table) tables.add(table);
        addedNodes.forEach((node) => {
          if (!(node instanceof Element)) return;
          if (node.matches(cardTables)) tables.add(node);
          node.querySelectorAll(cardTables).forEach((inner) => tables.add(inner));
        });
      }
      tables.forEach(markTable);
      const headings = new Map<Element, string[]>();
      rows.forEach((row) => {
        const table = row.closest(cardTables);
        if (!table || tables.has(table)) return;
        if (!headings.has(table)) headings.set(table, headingsOf(table));
        if (headings.get(table)!.length) markRow(row, headings.get(table)!);
      });
    });
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [root]);
  useScrollHints(root);
}

/**
 * Marks each wide table's box with the side that has more columns (data-more-left / -right);
 * tailwind.css draws the soft fade there.
 */
function useScrollHints(root: HTMLElement | null) {
  useEffect(() => {
    if (!root) return;
    const measure = (box: Element) => {
      const left = box.scrollLeft;
      const right = box.scrollWidth - box.clientWidth - left;
      // A few pixels are rounding, not a hidden column.
      box.toggleAttribute('data-more-left', left > 4);
      box.toggleAttribute('data-more-right', right > 4);
    };
    const sizes = new ResizeObserver((entries) => {
      new Set(entries.map((entry) => entry.target.closest('.card-table'))).forEach((box) => {
        if (box) measure(box);
      });
    });
    const seen = new WeakSet<Element>();
    // The box and its table are both watched: either one can change width.
    const watch = (from: Element) =>
      [from, ...from.querySelectorAll(`.card-table, ${cardTables}`)].forEach((el) => {
        if (seen.has(el) || !el.matches(`.card-table, ${cardTables}`)) return;
        seen.add(el);
        sizes.observe(el);
      });
    const onScroll = (event: Event) => {
      if (event.target instanceof Element && event.target.matches('.card-table')) measure(event.target);
    };
    watch(root);
    const added = new MutationObserver((records) =>
      records.forEach((record) =>
        record.addedNodes.forEach((node) => {
          if (node instanceof Element) watch(node);
        }),
      ),
    );
    added.observe(root, { childList: true, subtree: true });
    // Scroll events do not bubble, so listen on the way down.
    root.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      added.disconnect();
      sizes.disconnect();
      root.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, [root]);
}
/** Styles a whole data table (header, cells, rows) from the <table> element. */
export const tableClass = cx(
  'w-full min-w-0 border-collapse text-left text-sm tabular-nums',
  '[&_th]:border-b [&_th]:border-gray-200 [&_th]:bg-gray-50 [&_th]:h-10 [&_th]:px-3 [&_th]:py-2 [&_th]:text-xs [&_th]:font-medium [&_th]:tracking-normal [&_th]:whitespace-nowrap [&_th]:text-gray-500 [&_th]:normal-case',
  '[&_td]:border-b [&_td]:border-gray-100 [&_td]:h-13 [&_td]:px-3 [&_td]:py-2.5 [&_td]:min-w-24 [&_td]:align-middle [&_td]:text-gray-700 [&_td:first-child]:max-w-none [&_td:first-child]:whitespace-nowrap',
  '[&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr:hover]:bg-gray-50/70',
  // Paper keeps its tighter rows.
  'print:[&_th]:h-auto print:[&_td]:h-auto',
);
type NoticeTone = 'info' | 'success' | 'warning' | 'danger';
const noticeTones: Record<NoticeTone, string> = {
  info: 'border-navy-100 border-l-navy-500 bg-navy-50 text-navy-900',
  success: 'border-sky-100 border-l-sky-600 bg-sky-50 text-sky-900',
  warning: 'border-yellow-100 border-l-yellow-500 bg-yellow-50 text-yellow-900',
  danger: 'border-red-100 border-l-red-600 bg-red-50 text-red-900',
};
/** Inline message box. */
export function noticeClass(tone: NoticeTone = 'info') {
  return cx(
    'mb-4 rounded-lg border border-l-4 px-4 py-3 text-sm leading-relaxed [&_strong]:block [&_strong]:font-semibold [&_p]:mt-0.5',
    noticeTones[tone],
  );
}
/**
 * Form layout: fields flow into two columns when there is room (one in narrow panels).
 * Anything that is not a Field (notes, checkboxes, buttons) spans the full width.
 */
export const formStackClass =
  'grid grid-cols-[repeat(auto-fill,minmax(max(16rem,calc(50%-0.5rem)),1fr))] items-start gap-x-4 gap-y-4 [&>:not(.field)]:col-span-full [&>button]:justify-self-start';
/** File picker: a small brand button plus the chosen file name. */
export const fileInputClass =
  'block w-full cursor-pointer rounded-lg border border-dashed border-gray-300 bg-white p-1.5 text-sm text-gray-600 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-navy-50 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-navy-700 hover:file:bg-navy-100 disabled:cursor-not-allowed disabled:opacity-60';
/** Text inputs, selects and textareas. */
export const inputClass =
  'h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-800 placeholder:text-gray-400 focus:border-navy-500 focus:ring-2 focus:ring-navy-100 focus:outline-none disabled:bg-gray-50 disabled:text-gray-400';

/**
 * Side panel for editing one record without leaving the list: slides in from the right,
 * closes on Escape, the close button or a click on the dimmed page.
 */
export function Drawer({
  open,
  title,
  description,
  onClose,
  children,
  footer,
}: PropsWithChildren<{
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  footer?: ReactNode;
}>) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <button
        type="button"
        aria-label="Close panel"
        className="absolute inset-0 bg-navy-950/30"
        onClick={onClose}
      />
      <aside className="relative flex h-full w-full max-w-lg flex-col bg-white shadow-xl">
        <header className="flex items-start justify-between gap-4 border-b border-gray-200 px-6 py-4 max-[650px]:px-4">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-navy-900">{title}</h2>
            {description ? <p className="mt-0.5 text-sm text-gray-500">{description}</p> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="grid size-8 shrink-0 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-navy-800"
          >
            <svg
              viewBox="0 0 20 20"
              className="size-4"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <path d="m5 5 10 10M15 5 5 15" strokeLinecap="round" />
            </svg>
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-6 py-5 max-[650px]:px-4">{children}</div>
        {footer ? (
          <footer className="flex flex-wrap justify-end gap-2 border-t border-gray-200 px-6 py-4 max-[650px]:px-4">
            {footer}
          </footer>
        ) : null}
      </aside>
    </div>
  );
}

export function Button({
  variant = 'primary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button type={type} className={cx(buttonClass(variant, size), className)} {...props} />;
}

export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <header className="mb-6 flex min-w-0 flex-wrap items-end justify-between gap-4 max-[650px]:mb-5 max-[650px]:gap-3">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-red-600">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="m-0 text-2xl font-semibold tracking-tight text-navy-900 max-[650px]:text-xl">{title}</h1>
        {description ? (
          <p className="mt-1 mb-0 max-w-2xl text-sm leading-relaxed text-gray-500">{description}</p>
        ) : null}
      </div>
      {action ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 max-[650px]:w-full max-[650px]:gap-2">
          {action}
        </div>
      ) : null}
    </header>
  );
}
/** "locationId" → "Location", "purchaseCost" → "Purchase cost". */
function fieldWords(name: string) {
  const words = name
    .replace(/Id$/, '')
    .replace(/([A-Z])/g, ' $1')
    .replace(/[_.]/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export function ErrorNotice({ error, retry }: { error: unknown; retry?: () => void }) {
  if (!error) return null;
  const message =
    error instanceof Error ? error.message : 'Something went wrong. Please try again.';
  return (
    <div
      className="mb-4 rounded-lg border border-red-100 border-l-4 border-l-red-600 bg-red-50 px-4 py-3 text-sm text-red-900"
      role="alert"
    >
      <strong className="font-semibold">Action needed</strong>
      <p className="mt-0.5">{message === 'Invalid fields' ? 'Please check these details.' : message}</p>
      {error instanceof ApiError && error.fields ? (
        <ul className="mt-1 list-disc pl-5">
          {Object.entries(error.fields).map(([name, text]) => (
            <li key={name}>
              {fieldWords(name)}: {text}
            </li>
          ))}
        </ul>
      ) : null}
      {error instanceof ApiError && error.requestId ? (
        <small className="mt-1 block text-xs text-red-700">Reference: {error.requestId}</small>
      ) : null}
      {retry ? (
        <button
          type="button"
          className={cx(buttonClass('secondary', 'sm'), 'mt-3')}
          onClick={retry}
        >
          Reload data
        </button>
      ) : null}
    </div>
  );
}
/** `fullScreen`: nothing else is on screen yet, so the loader sits in the middle of the window. */
export function Loading({ label = 'Loading…', fullScreen = false }: { label?: string; fullScreen?: boolean }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    // Quick loads (under 0.4s) show nothing, so the loader never flashes a half animation.
    const timer = window.setTimeout(() => setVisible(true), 400);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div
      className={cx(
        'flex flex-col items-center justify-center gap-3 text-sm text-gray-500 transition-opacity duration-200',
        fullScreen ? 'min-h-dvh' : 'min-h-[40vh]',
        visible ? 'opacity-100' : 'opacity-0',
      )}
      aria-hidden={!visible}
    >
      {visible ? (
        <>
          <GooLoader size={140} />
          <span role="status" aria-live="polite">
            {label}
          </span>
        </>
      ) : null}
    </div>
  );
}

/**
 * Three dots in the IAC logo colours that merge and split (SVG "goo" filter). Built on a
 * 200px stage and scaled to `size`; still for people who prefer reduced motion.
 */
export function GooLoader({ size = 88 }: { size?: number }) {
  const filterId = `goo-${useId().replace(/:/g, '')}`;
  return (
    <span className="goo-loader" style={{ width: size, height: size }} aria-hidden="true">
      <span className="goo-loader-stage" style={{ transform: `translate(-50%, -50%) scale(${size / 200})` }}>
        <span className="goo-loader-spin" style={{ filter: `url("#${filterId}")` }}>
          <span className="goo-dot goo-dot-1" />
          <span className="goo-dot goo-dot-2" />
          <span className="goo-dot goo-dot-3" />
        </span>
      </span>
      <svg className="absolute size-0" focusable="false">
        <defs>
          <filter id={filterId}>
            <feGaussianBlur result="blur" stdDeviation={10} in="SourceGraphic" />
            <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 21 -7" mode="matrix" in="blur" />
          </filter>
        </defs>
      </svg>
    </span>
  );
}
export function Empty({
  title,
  children,
  action,
  compact = false,
}: PropsWithChildren<{
  title: string;
  action?: ReactNode;
  /** Shorter box, for use inside a panel. */
  compact?: boolean;
}>) {
  return (
    <div
      className={cx(
        'rounded-xl border border-dashed border-gray-300 bg-white px-6 text-center',
        compact ? 'py-5' : 'py-10',
      )}
    >
      <h3 className={cx('font-semibold text-navy-900', compact ? 'text-sm' : 'text-base')}>{title}</h3>
      <div className="mx-auto mt-1 max-w-md text-sm text-gray-500">{children}</div>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral';
const toneClasses: Record<Tone, { pill: string; dot: string }> = {
  success: { pill: 'bg-sky-50 text-sky-800 ring-sky-100', dot: 'bg-sky-500' },
  danger: { pill: 'bg-red-50 text-red-700 ring-red-100', dot: 'bg-red-600' },
  warning: { pill: 'bg-yellow-50 text-yellow-800 ring-yellow-100', dot: 'bg-yellow-500' },
  info: { pill: 'bg-navy-50 text-navy-700 ring-navy-100', dot: 'bg-navy-500' },
  neutral: { pill: 'bg-gray-100 text-gray-600 ring-gray-200', dot: 'bg-gray-400' },
};
export function badgeTone(value: string | undefined | null): Tone {
  if (!value) return 'neutral';
  if (
    [
      'COMPLETED',
      'ACCEPTED',
      'ACTIVE',
      'Active',
      'Assigned',
      'In Use',
      'APPROVED',
      'Good',
      'New',
      'In Stock',
    ].includes(value)
  )
    return 'success';
  if (
    [
      'Lost',
      'Stolen',
      'Retired',
      'Disposed',
      'Sold',
      'Broken',
      'Scrapped',
      'REJECTED',
      'DEAD',
    ].includes(value)
  )
    return 'danger';
  if (
    [
      'PENDING',
      'DISPUTED',
      'HIGH',
      'Under Repair',
      'Under Verification',
      'Damaged',
      'Poor',
      'IN_PROGRESS',
      'SUBMITTED',
      'Out of stock',
    ].includes(value)
  )
    return 'warning';
  if (['In Store', 'Ready to Assign', 'OPEN', 'Leased'].includes(value)) return 'info';
  return 'neutral';
}
export function Badge({
  value,
  label: customLabel,
}: {
  value: string | undefined | null;
  label?: string;
}) {
  // Codes (IN_PROGRESS) become plain words; names people typed (In Use) stay as they are.
  const words = customLabel ?? (value ? (/[a-z]/.test(value) ? value : value.replaceAll('_', ' ').toLowerCase()) : 'Unknown');
  const label = words.charAt(0).toUpperCase() + words.slice(1);
  const tone = toneClasses[badgeTone(value)];
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset',
        tone.pill,
      )}
    >
      <span className={cx('size-1.5 shrink-0 rounded-full', tone.dot)} aria-hidden="true" />
      {label}
    </span>
  );
}
export function Metric({
  label,
  value,
  detail,
  to,
}: {
  label: string;
  value: number | string | undefined;
  detail?: string;
  to?: string;
}) {
  const content = (
    <>
      <span className="text-xs font-medium uppercase tracking-wide text-gray-500">{label}</span>
      <strong className="text-2xl font-semibold tabular-nums text-navy-900">{value ?? '—'}</strong>
      {detail ? <small className="text-xs text-gray-500">{detail}</small> : null}
    </>
  );
  // `metric` stays as a layout hook for page grids that position these cards.
  const card =
    'metric flex flex-col gap-1 rounded-xl border border-gray-200 bg-white p-4 shadow-none';
  return to ? (
    <Link
      className={cx(
        card,
        'no-underline transition-colors hover:border-navy-300 focus-visible:outline-2 focus-visible:outline-navy-500',
      )}
      to={to}
    >
      {content}
    </Link>
  ) : (
    <div className={card}>{content}</div>
  );
}
export function Panel({
  title,
  children,
  action,
  className = '',
}: PropsWithChildren<{ title?: string; action?: ReactNode; className?: string }>) {
  // `panel` stays as a layout hook for page grids (spans, ordering).
  return (
    <section
      className={cx('panel rounded-xl border border-gray-200 bg-white p-5 shadow-none max-[650px]:p-4', className)}
    >
      {title ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="m-0 text-base font-semibold text-navy-900">{title}</h2>
          {action}
        </div>
      ) : null}
      {children}
    </section>
  );
}
export function Field({
  label,
  htmlFor,
  children,
  hint,
}: PropsWithChildren<{ label: string; htmlFor: string; hint?: string }>) {
  // `field` stays because page inputs inside are still styled by the legacy layer.
  return (
    <div className="field flex flex-col gap-1.5">
      {label ? (
        <label htmlFor={htmlFor} className="text-sm font-medium text-gray-700">
          {label}
        </label>
      ) : null}
      {children}
      {hint ? <small className="text-xs text-gray-500">{hint}</small> : null}
    </div>
  );
}
/**
 * The one checkbox used across the app. With `label` it is a clickable row (the label can wrap
 * over several lines); without one it is a bare box for table rows, and `ariaLabel` names it.
 */
export function Checkbox({
  label,
  checked,
  onChange,
  className = '',
  disabled = false,
  required = false,
  ariaLabel,
  id,
}: {
  label?: ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  /** Accessible name when there is no visible label. */
  ariaLabel?: string;
  id?: string;
}) {
  // shadcn/ui-style box drawn with Tailwind over the real (native) checkbox, so keyboard,
  // forms and screen readers behave exactly as a normal checkbox.
  const box = (
    <span className={cx('relative inline-flex size-4 shrink-0', label != null && 'mt-0.5')}>
      <input
        type="checkbox"
        id={id}
        className={cx(
          // min-h-0 / p-0 / m-0: older page rules (e.g. the sign-in card's `input { min-height }`)
          // must not stretch the box into a tall bar.
          'peer m-0 size-4 min-h-0 shrink-0 cursor-pointer appearance-none rounded-[4px] border border-gray-300 bg-white p-0',
          'transition-colors checked:border-navy-700 checked:bg-navy-700 hover:border-navy-300',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy-200 focus-visible:ring-offset-1',
          'disabled:cursor-not-allowed disabled:opacity-50',
        )}
        checked={checked}
        disabled={disabled}
        required={required}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.checked)}
      />
      <svg
        viewBox="0 0 16 16"
        className="pointer-events-none absolute inset-0 size-4 text-white opacity-0 transition-opacity peer-checked:opacity-100"
        aria-hidden="true"
      >
        <path d="m4 8.5 2.5 2.5L12 5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
  if (label == null) return box;
  return (
    <label
      className={cx(
        'inline-flex cursor-pointer items-start gap-2 text-sm text-gray-700',
        disabled && 'cursor-not-allowed opacity-60',
        className,
      )}
    >
      {box}
      <span>{label}</span>
    </label>
  );
}
export function Select({
  label,
  htmlFor,
  value,
  onChange,
  options,
  hint,
  disabled = false,
  required = false,
  ariaDescribedBy,
  ariaLabel,
  className,
  menuAlign = 'start',
}: {
  label: string;
  htmlFor: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; disabled?: boolean }[];
  hint?: string;
  disabled?: boolean;
  required?: boolean;
  ariaDescribedBy?: string;
  ariaLabel?: string;
  className?: string;
  /** 'end' opens the list from the right edge (for pickers near the right of the screen). */
  menuAlign?: 'start' | 'end';
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const selectRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const listboxId = useId();
  // The list is drawn on top of the page (a portal), so tables and panels that hide overflow
  // cannot cut it off. It sits under the field, or above it when there is no room below.
  const [place, setPlace] = useState<{ top?: number; bottom?: number; left?: number; right?: number; width: number; maxHeight: number; maxWidth: number }>();
  useLayoutEffect(() => {
    if (!isOpen) return;
    const update = () => {
      const box = buttonRef.current?.getBoundingClientRect();
      if (!box) return;
      const below = window.innerHeight - box.bottom;
      const up = below < 220 && box.top > below;
      const room = Math.max(120, Math.min(256, (up ? box.top : below) - 12));
      setPlace({
        ...(up ? { bottom: window.innerHeight - box.top + 4 } : { top: box.bottom + 4 }),
        ...(menuAlign === 'end' ? { right: window.innerWidth - box.right } : { left: box.left }),
        width: box.width,
        maxHeight: room,
        // Never past the screen edge on the side it grows towards (long options wrap instead).
        maxWidth: Math.max(box.width, menuAlign === 'end' ? box.right - 8 : window.innerWidth - box.left - 8),
      });
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [isOpen, menuAlign]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (selectRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setIsOpen(false);
    }
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [isOpen]);

  const selectedOption = options.find((opt) => opt.value === value);
  const visibleOptions = searchText
    ? options.filter((option) => option.label.toLocaleLowerCase().includes(searchText.toLocaleLowerCase()))
    : options;
  const activeOption = visibleOptions[activeIndex];
  const open = (initialSearch = '') => {
    setSearchText(initialSearch);
    setActiveIndex(0);
    setIsOpen(true);
  };
  const choose = (option: (typeof options)[number] | undefined) => {
    if (!option || option.disabled) return;
    onChange(option.value);
    setSearchText('');
    setIsOpen(false);
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) {
        open();
        return;
      }
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((index) => Math.max(0, Math.min(visibleOptions.length - 1, index + direction)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (isOpen) choose(activeOption);
      else open();
    } else if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      setSearchText('');
      setIsOpen(false);
    } else if (event.key === 'Backspace' && isOpen && searchText) {
      event.preventDefault();
      setSearchText((text) => text.slice(0, -1));
      setActiveIndex(0);
    } else if (event.key.length === 1 && !event.key.match(/[\\u0000-\\u001f]/)) {
      event.preventDefault();
      if (isOpen) {
        setSearchText((text) => text + event.key);
        setActiveIndex(0);
      } else {
        open(event.key);
      }
    }
  };

  return (
    <Field label={label} htmlFor={htmlFor} hint={hint}>
      <div ref={selectRef} className="relative" data-open={isOpen} data-disabled={disabled}>
        <button
          ref={buttonRef}
          type="button"
          id={htmlFor}
          className={cx(
            'flex h-10 w-full items-center justify-between gap-2 rounded-lg border bg-white px-3 text-left text-sm text-gray-800 transition-colors',
            'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-navy-500',
            'disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-400',
            isOpen ? 'border-navy-500' : 'border-gray-300 hover:border-gray-400',
            className,
          )}
          onClick={() => {
            if (disabled) return;
            if (isOpen) {
              setSearchText('');
              setIsOpen(false);
            } else open();
          }}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          role="combobox"
          aria-expanded={isOpen}
          aria-haspopup="listbox"
          aria-label={ariaLabel}
          aria-controls={listboxId}
          aria-activedescendant={isOpen && activeOption ? `${listboxId}-option-${activeIndex}` : undefined}
          aria-describedby={ariaDescribedBy}
        >
          <span className={cx('truncate', !selectedOption && !searchText && 'text-gray-400')}>
            {isOpen && searchText ? searchText : selectedOption ? selectedOption.label : 'Select...'}
          </span>
          <svg
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            className={cx(
              'size-4 shrink-0 text-gray-400 transition-transform',
              isOpen && 'rotate-180',
            )}
            aria-hidden="true"
          >
            <path d="m5 7.5 5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {isOpen && !disabled && place && createPortal(
          <ul
            ref={menuRef}
            id={listboxId}
            // At least as wide as the field, wider when an option needs it (no wrapping of short
            // labels in narrow pickers), capped so it never runs off a phone screen.
            className="fixed z-[70] w-max max-w-[min(22rem,calc(100vw-2rem))] overflow-auto rounded-lg border border-gray-200 bg-white py-1 shadow-md"
            style={{
              top: place.top,
              bottom: place.bottom,
              left: place.left,
              right: place.right,
              minWidth: place.width,
              maxHeight: place.maxHeight,
              maxWidth: `min(22rem, ${place.maxWidth}px)`,
            }}
            role="listbox"
          >
            {visibleOptions.length ? visibleOptions.map((option, index) => (
              <li
                key={option.value}
                id={`${listboxId}-option-${index}`}
                className={cx(
                  'cursor-pointer px-3 py-2 text-sm',
                  index === activeIndex
                    ? 'bg-gray-50 text-gray-900'
                    : option.value === value
                    ? 'bg-navy-50 font-medium text-navy-700'
                    : 'text-gray-700 hover:bg-gray-50',
                  option.disabled && 'cursor-not-allowed opacity-50',
                )}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(option)}
                role="option"
                aria-selected={option.value === value}
                aria-disabled={option.disabled}
              >
                {option.label}
              </li>
            )) : (
              <li className="px-3 py-2 text-sm text-gray-500" role="status">No matching options</li>
            )}
          </ul>,
          document.body,
        )}
        {required && (
          <input
            type="hidden"
            id={`${htmlFor}-hidden`}
            value={value}
            required={required}
            onChange={() => {}}
          />
        )}
      </div>
    </Field>
  );
}
export function LoadMore({
  available,
  loading,
  onClick,
}: {
  available?: boolean;
  loading?: boolean;
  onClick: () => void;
}) {
  return available ? (
    <button
      className={cx(buttonClass('secondary'), 'mx-auto mt-4 flex')}
      type="button"
      disabled={loading}
      onClick={onClick}
    >
      {loading ? 'Loading...' : 'Load more'}
    </button>
  ) : null;
}
export function displayDate(value: string | null | undefined, withTime = false) {
  if (!value) return 'Unknown';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'medium',
    ...(withTime ? { timeStyle: 'short' as const } : {}),
    timeZone: 'Asia/Kolkata',
  }).format(date);
}
export function Timeline({
  items,
}: {
  items: {
    id: string;
    createdAt: string;
    kind?: string;
    type?: string;
    summary?: string;
    body?: string;
    oldStatus?: string | null;
    newStatus?: string | null;
    visibility?: string;
    authorName?: string;
  }[];
}) {
  const titleFor = (item: (typeof items)[number]) => {
    if (item.authorName) return item.authorName;
    const labels: Record<string, string> = {
      CREATED: 'Ticket created',
      STATUS_CHANGED: 'Status changed',
      OWNER_CHANGED: 'Owner changed',
      COMMENT: 'Comment',
      ASSET_CREATED: 'Asset created',
      ASSET_UPDATED: 'Asset updated',
      ASSIGNMENT_CREATED: 'Asset assigned',
      ASSIGNMENT_ENDED: 'Assignment ended',
    };
    const kind = item.kind ?? item.type ?? '';
    return (
      labels[kind] ??
      (kind
        ? kind
            .replaceAll('_', ' ')
            .toLowerCase()
            .replace(/^./, (letter) => letter.toUpperCase())
        : 'Update')
    );
  };
  const bodyFor = (item: (typeof items)[number]) => {
    const body = item.body?.trim() || item.summary?.trim();
    if (item.oldStatus && item.newStatus) {
      const from = item.oldStatus.toLowerCase().replaceAll('_', ' ');
      const to = item.newStatus.toLowerCase().replaceAll('_', ' ');
      const transition = `${from[0].toUpperCase()}${from.slice(1)} → ${to[0].toUpperCase()}${to.slice(1)}`;
      return body ? `${transition} · ${body}` : transition;
    }
    if (body) return body;
    if ((item.kind ?? item.type) === 'OWNER_CHANGED') return 'Ticket owner assignment was updated.';
    return '';
  };
  return items.length ? (
    <ol className="ml-1.5 space-y-5 border-l border-gray-200 pl-5">
      {items.map((item) => (
        <li
          key={item.id}
          className="relative before:absolute before:top-1.5 before:-left-[25px] before:size-2.5 before:rounded-full before:bg-navy-500 before:ring-4 before:ring-white"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <strong className="font-medium text-gray-900">{titleFor(item)}</strong>
            <time className="text-xs text-gray-500" dateTime={item.createdAt}>
              {displayDate(item.createdAt, true)}
            </time>
            {item.visibility === 'INTERNAL' ? <Badge value="INTERNAL" /> : null}
          </div>
          {bodyFor(item) ? (
            <p className="mt-1 whitespace-pre-wrap text-sm text-gray-600">{bodyFor(item)}</p>
          ) : null}
        </li>
      ))}
    </ol>
  ) : (
    <p className="text-sm text-gray-500">No history available yet.</p>
  );
}

/**
 * A person shown anywhere in the app: Zoho photo (or initials) and name. Clicking opens a small
 * profile card with a larger photo, designation, department and email.
 */
export function PersonChip({
  userId,
  name,
  hasPhoto,
  detail,
  designation,
  department,
  email,
  size = 28,
  holdingsHref,
}: {
  userId: string;
  name: string;
  hasPhoto?: boolean;
  /** Short second line under the name, e.g. a role or level. */
  detail?: ReactNode;
  designation?: string | null;
  department?: string | null;
  email?: string | null;
  size?: number;
  /** Optional link in the card to everything this person holds. */
  holdingsHref?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // The card floats above the page (fixed), so table scroll areas never cut it off.
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number }>({ left: 0 });
  function toggle() {
    if (!open && button.current) {
      const r = button.current.getBoundingClientRect();
      const left = Math.min(Math.max(8, r.left), window.innerWidth - 256 - 8);
      const below = window.innerHeight - r.bottom;
      setPlace(below >= 340 || below >= r.top ? { left, top: r.bottom + 8 } : { left, bottom: window.innerHeight - r.top + 8 });
    }
    setOpen(!open);
  }
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onMove = (event: Event) => {
      if (ref.current?.contains(event.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onMove, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onMove, true);
      window.removeEventListener('resize', onMove);
    };
  }, [open]);
  return (
    <span ref={ref} className="relative inline-flex max-w-full">
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-label={`Show profile of ${name}`}
        className="inline-flex max-w-full items-center gap-2 rounded-full py-0.5 pr-2 pl-0.5 text-left transition-colors hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-navy-500"
      >
        <Avatar userId={userId} name={name} hasPhoto={hasPhoto} size={size} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-gray-900">{name}</span>
          {detail ? <span className="block truncate text-xs text-gray-500">{detail}</span> : null}
        </span>
      </button>
      {open ? (
        <span
          role="dialog"
          aria-label={name}
          className="fixed z-50 flex w-64 flex-col items-center rounded-xl border border-gray-200 bg-white p-5 text-center shadow-lg"
          style={place}
        >
          <Avatar userId={userId} name={name} hasPhoto={hasPhoto} size={88} />
          <span className="mt-3 text-base font-semibold text-navy-900">{name}</span>
          {designation ? <span className="text-sm text-gray-600">{designation}</span> : null}
          {department ? <span className="text-xs text-gray-500">{department}</span> : null}
          {email ? (
            <a
              href={`mailto:${email}`}
              className="mt-3 max-w-full truncate text-xs font-medium text-navy-700 no-underline hover:text-navy-500"
            >
              {email}
            </a>
          ) : null}
          {holdingsHref ? (
            <Link
              to={`/people/${userId}`}
              onClick={() => setOpen(false)}
              className={cx(buttonClass('secondary', 'sm'), 'mt-4 w-full justify-center')}
            >
              See everything they hold
            </Link>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}

/** Profile photo (served privately by the API) or initials. */
export function Avatar({
  userId,
  name,
  hasPhoto,
  size = 32,
}: {
  userId: string;
  name: string;
  hasPhoto?: boolean;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]!.toUpperCase())
      .join('') || '?';
  const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };
  return hasPhoto && !failed ? (
    <img
      className="shrink-0 rounded-full object-cover ring-1 ring-gray-200"
      style={style}
      src={`/api/v1/users/${userId}/photo`}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
    />
  ) : (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full bg-navy-100 font-semibold text-navy-700"
      style={style}
      aria-hidden="true"
    >
      {initials}
    </span>
  );
}

type ReasonRequest = {
  title: string;
  /** Extra explanation under the title. */
  message?: string;
  label?: string;
  initial?: string;
  /** Allow OK with an empty box (the answer is then ''). */
  optional?: boolean;
  confirmLabel?: string;
  danger?: boolean;
  /** false: a plain yes/no question with no text box (see useConfirmDialog). */
  withText?: boolean;
  cancelLabel?: string;
};
type ConfirmRequest = Pick<ReasonRequest, 'title' | 'message' | 'confirmLabel' | 'cancelLabel' | 'danger'>;
/**
 * In-page replacement for window.confirm: `if (!(await askConfirm({ title: '...' }))) return;`.
 * Render the returned element once anywhere in the component.
 */
export function useConfirmDialog() {
  const [askReason, element] = useReasonDialog();
  const askConfirm = useCallback(
    (options: ConfirmRequest) => askReason({ ...options, withText: false, optional: true }).then((value) => value !== null),
    [askReason],
  );
  return [askConfirm, element] as const;
}
/**
 * In-page replacement for window.prompt: `const reason = await askReason({ title: '...' })` gives the
 * text, or null when cancelled. Render the returned element once anywhere in the component.
 */
export function useReasonDialog() {
  const [request, setRequest] = useState<(ReasonRequest & { resolve: (value: string | null) => void; id: number }) | null>(null);
  const askReason = useCallback(
    (options: ReasonRequest) =>
      new Promise<string | null>((resolve) => setRequest({ ...options, resolve, id: Date.now() })),
    [],
  );
  const element = request ? (
    <ReasonDialog
      key={request.id}
      {...request}
      onDone={(value) => {
        request.resolve(value);
        setRequest(null);
      }}
    />
  ) : null;
  return [askReason, element] as const;
}
function ReasonDialog({
  title,
  message,
  label = 'Reason',
  initial = '',
  optional = false,
  confirmLabel = 'OK',
  danger = false,
  withText = true,
  cancelLabel = 'Cancel',
  onDone,
}: ReasonRequest & { onDone: (value: string | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState(initial);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  const ready = optional || Boolean(text.trim());
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        onDone(null);
      }}
      className="m-auto w-[min(30rem,calc(100vw-32px))] rounded-xl border border-gray-200 bg-white p-0 text-left shadow-xl backdrop:bg-gray-900/40"
    >
      <form
        className="grid gap-3 p-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) onDone(text.trim());
        }}
      >
        <h2 id={`${id}-title`} className="m-0 text-base font-semibold text-gray-900">{title}</h2>
        {message ? <p className="m-0 text-sm whitespace-pre-line text-gray-600">{message}</p> : null}
        {withText ? (
          <>
            <label htmlFor={`${id}-text`} className="text-sm font-medium text-gray-700">
              {label}
              {optional ? <span className="font-normal text-gray-500"> (optional)</span> : null}
            </label>
            <textarea
              id={`${id}-text`}
              autoFocus
              className={cx(inputClass, '-mt-1.5 h-auto min-h-20 resize-y py-2')}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.form?.requestSubmit();
              }}
              maxLength={5000}
            />
          </>
        ) : null}
        <div className="mt-1 flex justify-end gap-2">
          {/* Yes/no: a risky action starts on Cancel, so Enter never deletes by accident. */}
          <button type="button" autoFocus={!withText && danger} className={buttonClass('secondary')} onClick={() => onDone(null)}>
            {cancelLabel}
          </button>
          <button
            type="submit"
            autoFocus={!withText && !danger}
            className={cx(buttonClass(danger ? 'danger' : 'primary'))}
            disabled={!ready}
          >
            {confirmLabel}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}

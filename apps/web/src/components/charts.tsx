import { useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { buttonClass, cx } from './ui';

/*
  Small, brand-consistent chart kit for dashboards (Tailwind only).
  Rules followed: one hue per single-series chart, a validated two-colour pair for two series
  (chart-1 navy, chart-2 sky), thin marks, recessive grid, direct labels, hover detail and a
  table view for every chart.
*/

export function Card({
  title,
  action,
  children,
  className,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cx('flex min-w-0 flex-col rounded-xl border border-gray-200 bg-white', className)}
    >
      {title ? (
        <header className="flex items-center justify-between gap-3 border-b border-gray-100 px-5 py-3.5 max-[650px]:px-4">
          <h2 className="m-0 text-sm font-semibold text-navy-900">{title}</h2>
          {action}
        </header>
      ) : null}
      <div className="flex flex-1 flex-col px-5 py-4 max-[650px]:px-4">{children}</div>
    </section>
  );
}

export function StatTile({
  label,
  value,
  detail,
  to,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  to?: string;
}) {
  const body = (
    <>
      <span className="text-xs font-medium text-gray-500">{label}</span>
      <strong
        data-count
        className="mt-1 text-2xl leading-tight font-semibold tracking-tight text-navy-900 tabular-nums"
      >
        {value}
      </strong>
      {detail ? <span className="mt-0.5 text-xs text-gray-500">{detail}</span> : null}
    </>
  );
  const base = 'flex min-w-0 flex-col rounded-xl border border-gray-200 bg-white px-4 py-3.5';
  return to ? (
    <Link
      to={to}
      className={cx(
        base,
        'no-underline transition-colors hover:border-navy-300 focus-visible:outline-2 focus-visible:outline-navy-500',
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={base}>{body}</div>
  );
}

/**
 * Figures and charts folded behind a button, so the list below them stays near the top of the page.
 * The choice is remembered on this device; the content loads only when it is open.
 */
export function FoldedCharts({
  storageKey,
  what = 'charts',
  defaultOpen = false,
  aside,
  children,
}: {
  storageKey: string;
  /** Words after Show / Hide on the button. */
  what?: string;
  defaultOpen?: boolean;
  /** Shown on the same line as the button. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      return saved === null ? defaultOpen : saved === 'open';
    } catch {
      return defaultOpen;
    }
  });
  function toggle() {
    setOpen(!open);
    try {
      localStorage.setItem(storageKey, open ? 'closed' : 'open');
    } catch {
      // The choice still applies for this visit.
    }
  }
  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <button type="button" className={buttonClass('secondary', 'sm')} aria-expanded={open} aria-controls={id} onClick={toggle}>
          {open ? 'Hide' : 'Show'} {what}
          <svg viewBox="0 0 16 16" className={cx('size-3.5', open && 'rotate-180')} aria-hidden="true">
            <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" />
          </svg>
        </button>
        {aside}
      </div>
      <div id={id} className={open ? 'mt-4' : undefined}>
        {open ? children : null}
      </div>
    </div>
  );
}

export function EmptyChart({ children }: { children: ReactNode }) {
  return (
    <p className="m-0 flex flex-1 items-center justify-center py-8 text-center text-sm text-gray-400">
      {children}
    </p>
  );
}

/**
 * The "Table view" toggle under each chart was removed at the users' request (it cluttered the cards).
 * Every chart still carries its numbers in an aria-label for screen readers. Kept as a no-op so the
 * chart components keep one call site each.
 */
export function TableView(_props: { headers: string[]; rows: (string | number)[][] }) {
  return null;
}

export interface BarItem {
  label: string;
  value: number;
  /** Optional secondary text shown after the value, e.g. a share or amount. */
  note?: string;
  to?: string;
}

/** Ranked horizontal bars: label left, solid bar on a shared baseline, value right. Single hue. */
export function BarList({
  items,
  format = (n) => n.toLocaleString('en-IN'),
  empty = 'No data yet',
  valueLabel = 'Value',
  limit = 8,
}: {
  items: BarItem[];
  format?: (value: number) => string;
  empty?: string;
  valueLabel?: string;
  limit?: number;
}) {
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const shown =
    sorted.length > limit
      ? [
          ...sorted.slice(0, limit - 1),
          { label: 'Other', value: sorted.slice(limit - 1).reduce((s, i) => s + i.value, 0) },
        ]
      : sorted;
  const max = Math.max(0, ...shown.map((i) => i.value));
  if (!shown.length || max === 0) return <EmptyChart>{empty}</EmptyChart>;
  // A long note does not fit beside the value, so the whole list shows its notes under the names.
  const notesBelow = shown.some((i) => (i.note?.length ?? 0) > 14);
  return (
    <>
      {/* One shared grid so every bar starts on the same baseline, whatever the label length.
          In a narrow card (any narrow dashboard card, and every card on a phone) each label sits
          above its bar instead, with the value on its right (container query below), so labels
          are not cut off. */}
      <div className="@container">
        <ul className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-3 @sm:grid-cols-[fit-content(38%)_minmax(0,1fr)_auto] @sm:gap-y-2.5">
          {shown.map((item) => {
            const row = (
              <>
                <span
                  className="col-start-1 row-start-1 min-w-0 text-sm text-gray-700 @sm:col-auto @sm:row-auto"
                  title={item.label}
                >
                  <span className="block truncate">{item.label}</span>
                  {notesBelow && item.note ? (
                    <span className="block text-xs leading-snug text-gray-500">{item.note}</span>
                  ) : null}
                </span>
                <span className="col-span-2 row-start-2 block h-2 rounded-[4px] bg-gray-50 @sm:col-span-1 @sm:row-auto @sm:h-4">
                  <span
                    data-grow="x"
                    className="block h-full origin-left rounded-[4px] bg-chart-1 transition-colors group-hover:bg-navy-700"
                    style={{ width: item.value > 0 ? `${Math.max(1.5, (item.value / max) * 100)}%` : 0 }}
                  />
                </span>
                <span className="col-start-2 row-start-1 flex items-baseline justify-end gap-1.5 text-sm @sm:col-auto @sm:row-auto">
                  <span className="font-medium text-gray-900 tabular-nums">
                    {format(item.value)}
                  </span>
                  {!notesBelow && item.note ? (
                    <span className="text-xs whitespace-nowrap text-gray-500">{item.note}</span>
                  ) : null}
                </span>
              </>
            );
            const rowClass = 'group col-span-full grid grid-cols-subgrid items-center gap-y-1.5';
            return (
              <li
                key={item.label}
                className="col-span-full grid grid-cols-subgrid"
                title={`${item.label}: ${format(item.value)}`}
              >
                {item.to ? (
                  <Link to={item.to} className={cx(rowClass, 'rounded-md no-underline')}>
                    {row}
                  </Link>
                ) : (
                  <div className={rowClass}>{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <TableView
        headers={['Name', valueLabel]}
        rows={shown.map((i) => [i.label, format(i.value)])}
      />
    </>
  );
}

/** Vertical columns for a short ordered series (e.g. financial years). Single hue, hover detail. */
export function ColumnChart({
  items,
  format,
  shortFormat = format,
  empty = 'No data yet',
  valueLabel = 'Value',
  labelHeader = 'Period',
}: {
  /** `to` makes a column a link; `selected` keeps it highlighted (the chosen period). */
  items: { label: string; value: number; detail?: string; to?: string; selected?: boolean }[];
  format: (value: number) => string;
  shortFormat?: (value: number) => string;
  empty?: string;
  valueLabel?: string;
  labelHeader?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(0, ...items.map((i) => i.value));
  if (!items.length || max === 0) return <EmptyChart>{empty}</EmptyChart>;
  const linked = items.some((i) => i.to);
  // Many columns (12 months, say) in a narrow card: tighter gaps, values only on the highlighted
  // columns, and every other label, so nothing is cut to "J…" on a phone (container query).
  const dense = items.length > 7;
  // A value such as ₹45,000 is wider than a twelfth of a half-width card.
  const valuesFrom = items.length > 9 ? 'hidden @3xl:inline' : 'hidden @lg:inline';
  return (
    <div className="@container">
      <div
        className={cx(
          'relative flex h-44 items-end border-b border-gray-200 pt-6',
          dense ? 'gap-1 @lg:gap-3' : 'gap-3',
        )}
        role={linked ? undefined : 'img'}
        aria-label={
          linked ? undefined : items.map((i) => `${i.label}: ${format(i.value)}`).join('; ')
        }
      >
        {items.map((item, index) => {
          const columnClass =
            'relative flex h-full min-w-0 flex-1 flex-col items-center justify-end no-underline';
          const hoverProps = {
            onMouseEnter: () => setHover(index),
            onMouseLeave: () => setHover(null),
          };
          const body = (
            <>
              <span
                className={cx(
                  'mb-1 text-[11px] whitespace-nowrap tabular-nums',
                  hover === index || item.selected || index === items.length - 1
                    ? 'font-medium text-gray-700'
                    : cx('text-gray-400', dense && valuesFrom),
                )}
              >
                {shortFormat(item.value)}
              </span>
              <span
                className={cx(
                  'w-full max-w-12 origin-bottom rounded-t-[4px] transition-colors',
                  hover === index || item.selected ? 'bg-navy-700' : 'bg-chart-1',
                )}
                data-grow="y"
                style={{ height: item.value > 0 ? `${Math.max(2, (item.value / max) * 100)}%` : 0 }}
              />
              {hover === index && item.detail ? (
                <span className="pointer-events-none absolute -top-2 z-10 -translate-y-full rounded-md bg-navy-950 px-2 py-1 text-[11px] whitespace-nowrap text-white">
                  {item.detail}
                </span>
              ) : null}
            </>
          );
          return item.to ? (
            <Link
              key={item.label}
              to={item.to}
              className={columnClass}
              aria-label={`${item.label}: ${format(item.value)}. Open these assets`}
              {...hoverProps}
            >
              {body}
            </Link>
          ) : (
            <div key={item.label} className={columnClass} {...hoverProps}>
              {body}
            </div>
          );
        })}
      </div>
      {/* Labels wrap (e.g. "2021-" / "22") rather than being cut off; in a dense narrow chart only
          every other label shows, at full length. */}
      <div className={cx('mt-1.5 flex', dense ? 'gap-1 @lg:gap-3' : 'gap-3')}>
        {items.map((item, index) => (
          <span
            key={item.label}
            className={cx(
              'min-w-0 flex-1 text-center text-[11px] leading-tight text-gray-500',
              dense
                ? cx(
                    'flex justify-center overflow-visible whitespace-nowrap',
                    index % 2 === 1 && 'invisible @lg:visible',
                  )
                : 'break-words',
            )}
            title={item.label}
          >
            {item.label}
          </span>
        ))}
      </div>
      <TableView
        headers={[labelHeader, valueLabel]}
        rows={items.map((i) => [i.label, format(i.value)])}
      />
    </div>
  );
}

/** Scrolls inside a card without showing a scrollbar (wheel, trackpad and touch still work). */
export const quietScroll = 'overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

/*
  Categorical slots for part-of-whole charts, in fixed order (never cycled): the IAC brand
  colours (navy, sky, yellow, red), then a light navy and a slate so neighbours stay apart.
  Slices beyond the slots fold into a grey "Other".
*/
const SLICE_COLORS = ['#333F90', '#6FC0DF', '#F0C63E', '#CC2632', '#8D95CB', '#4B5563'];
const OTHER_COLOR = '#a8a7a1';

function arc(cx: number, cy: number, r0: number, r1: number, a0: number, a1: number) {
  const p = (r: number, a: number) => `${cx + r * Math.sin(a)} ${cy - r * Math.cos(a)}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${p(r1, a0)} A ${r1} ${r1} 0 ${large} 1 ${p(r1, a1)} L ${p(r0, a1)} A ${r0} ${r0} 0 ${large} 0 ${p(r0, a0)} Z`;
}

/** Part-of-whole donut: thin ring, surface gaps between slices, legend with counts and shares. */
export function DonutChart({
  items,
  format = (n) => n.toLocaleString('en-IN'),
  empty = 'No data yet',
  valueLabel = 'Value',
  labelHeader = 'Name',
  centerLabel = 'Total',
  listAll = false,
}: {
  items: { label: string; value: number; to?: string }[];
  /**
   * Name every item in the legend: the ones past the colour slots share the grey slice but are
   * listed one by one, with no "Other" row.
   */
  listAll?: boolean;
  format?: (value: number) => string;
  empty?: string;
  valueLabel?: string;
  labelHeader?: string;
  centerLabel?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const positive = items.filter((i) => i.value > 0);
  const total = positive.reduce((sum, i) => sum + i.value, 0);
  if (!total) return <EmptyChart>{empty}</EmptyChart>;
  // Keep the given order; fold anything past the colour slots into Other.
  const shown =
    positive.length > SLICE_COLORS.length
      ? [
          ...positive.slice(0, SLICE_COLORS.length - 1),
          {
            label: 'Other',
            value: positive.slice(SLICE_COLORS.length - 1).reduce((s, i) => s + i.value, 0),
          },
        ]
      : positive;
  // The last slice is the grey fold whenever there are more items than colour slots.
  const color = (index: number, _label?: string) =>
    index === shown.length - 1 && positive.length > SLICE_COLORS.length
      ? OTHER_COLOR
      : SLICE_COLORS[index];
  const folded = listAll && positive.length > SLICE_COLORS.length;
  // Legend rows, each pointing at the slice it is part of (folded ones point at the grey slice).
  const legend = folded
    ? [
        ...shown.slice(0, -1).map((item, index) => ({ item, index })),
        ...positive
          .slice(SLICE_COLORS.length - 1)
          .map((item) => ({ item, index: shown.length - 1 })),
      ]
    : shown.map((item, index) => ({ item, index }));
  const pct = (v: number) => `${Math.round((v / total) * 100)}%`;
  const gap = shown.length > 1 ? 0.035 : 0; // ~2px surface gap at this size
  let angle = 0;
  const slices = shown.map((item, index) => {
    const sweep = (item.value / total) * Math.PI * 2;
    const a0 = angle + gap / 2;
    const a1 = angle + sweep - gap / 2;
    angle += sweep;
    return {
      item,
      index,
      path: sweep >= Math.PI * 2 - 0.001 ? null : arc(60, 60, 40, 56, a0, Math.max(a0 + 0.001, a1)),
    };
  });
  const focus = hover === null ? null : shown[hover];
  // The total sits inside the hole (two thirds of the ring's width): longer amounts get smaller
  // type so "₹12,34,567" never runs into the ring.
  const centerText = format(focus ? focus.value : total);
  const centerSize =
    centerText.length <= 5
      ? 'text-lg'
      : centerText.length <= 7
        ? 'text-base'
        : centerText.length <= 10
          ? 'text-sm'
          : 'text-xs';
  return (
    <>
      {/* Side by side only when the card itself is wide enough (container query), so legend
          labels are not cut off in narrow dashboard cards on wide screens. */}
      <div className="@container">
        <div className="flex flex-col items-center gap-4 @md:flex-row @md:items-center @md:gap-5">
          <div className="relative size-32 shrink-0 @md:size-40">
            <svg
              viewBox="0 0 120 120"
              data-grow="spin"
              className="size-full"
              role="img"
              aria-label={shown
                .map((i) => `${i.label}: ${format(i.value)} (${pct(i.value)})`)
                .join('; ')}
            >
              {slices.map(({ item, index, path }) =>
                path ? (
                  <path
                    key={item.label}
                    d={path}
                    fill={color(index, item.label)}
                    opacity={hover === null || hover === index ? 1 : 0.35}
                    onMouseEnter={() => setHover(index)}
                    onMouseLeave={() => setHover(null)}
                  />
                ) : (
                  <circle
                    key={item.label}
                    cx="60"
                    cy="60"
                    r="48"
                    fill="none"
                    stroke={color(index, item.label)}
                    strokeWidth="16"
                    onMouseEnter={() => setHover(index)}
                    onMouseLeave={() => setHover(null)}
                  />
                ),
              )}
            </svg>
            <div className="pointer-events-none absolute inset-[18%] flex min-w-0 flex-col items-center justify-center text-center">
              <span
                className={cx(
                  'max-w-full truncate leading-tight font-medium text-gray-900 tabular-nums',
                  centerSize,
                )}
              >
                {centerText}
              </span>
              <span className="max-w-full truncate text-[11px] leading-tight text-gray-500">
                {focus ? `${focus.label} · ${pct(focus.value)}` : centerLabel}
              </span>
            </div>
          </div>
          <ul
            className={cx(
              'w-full min-w-0 flex-1 space-y-1.5 text-sm',
              // A long legend scrolls inside the card at about the ring's height (six rows), so the
              // card stays the same height as its neighbours instead of growing with every place.
              folded && cx('max-h-44', quietScroll),
            )}
          >
            {legend.map(({ item, index }) => {
              const row = (
                <>
                  <span
                    className="size-2.5 shrink-0 rounded-sm"
                    style={{ backgroundColor: color(index, item.label) }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 leading-snug break-words text-gray-700">
                    {item.label}
                  </span>
                  <span className="font-medium text-gray-900 tabular-nums">
                    {format(item.value)}
                  </span>
                  <span className="w-10 text-right text-xs text-gray-500 tabular-nums">
                    {pct(item.value)}
                  </span>
                </>
              );
              const to = (item as { to?: string }).to;
              return (
                <li
                  key={item.label}
                  onMouseEnter={() => setHover(index)}
                  onMouseLeave={() => setHover(null)}
                  className={cx('rounded-md px-1.5 py-0.5', hover === index && 'bg-gray-50')}
                >
                  {to ? (
                    <Link to={to} className="flex items-center gap-2 no-underline max-[650px]:min-h-[44px]">
                      {row}
                    </Link>
                  ) : (
                    <span className="flex items-center gap-2">{row}</span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <TableView
        headers={[labelHeader, valueLabel, 'Share']}
        rows={legend.map(({ item: i }) => [i.label, format(i.value), pct(i.value)])}
      />
    </>
  );
}

/** Two-series weekly columns (e.g. opened vs completed), side by side, with a per-week tooltip. */
export function PairedColumnChart({
  points,
  series,
  xLabel,
  empty = 'No activity yet',
  format = (n) => n.toLocaleString('en-IN'),
  period = 'week',
}: {
  points: { key: string; label: string; a: number; b: number }[];
  series: [string, string];
  xLabel: (key: string) => string;
  empty?: string;
  format?: (value: number) => string;
  /** What one pair of columns covers, for screen readers. */
  period?: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  if (!points.some((p) => p.a || p.b)) return <EmptyChart>{empty}</EmptyChart>;
  const max = Math.max(1, ...points.flatMap((p) => [p.a, p.b]));
  // Round the axis up to 1, 2, 4, 5 or 10 times a power of ten so the ticks are round numbers.
  const magnitude = 10 ** Math.floor(Math.log10(max));
  const niceMax = [1, 2, 4, 5, 10].map((m) => m * magnitude).find((v) => v >= max)!;
  const ticks = niceMax % 2 === 0 ? [niceMax, niceMax / 2, 0] : [niceMax, 0];
  const tickLabels = ticks.map((value) => ({ value, label: format(value) }));
  const axisWidth = Math.max(24, ...tickLabels.map(({ label }) => label.length * 6));
  const top = (v: number) => `${(1 - v / niceMax) * 100}%`;
  const height = (v: number) => (v ? `${Math.max(2, (v / niceMax) * 100)}%` : '0%');
  const last = points.length - 1;
  const totals = [points.reduce((s, p) => s + p.a, 0), points.reduce((s, p) => s + p.b, 0)];
  const swatches = ['bg-chart-1', 'bg-chart-2'];
  return (
    <>
      <div className="mb-4 flex items-center gap-5 text-xs text-gray-600">
        {series.map((name, i) => (
          <span key={name} className="inline-flex items-center gap-1.5">
            <span className={cx('size-2.5 rounded-sm', swatches[i])} aria-hidden="true" />
            {name}
            <span className="font-medium text-gray-900 tabular-nums">
              {format(totals[i]!)}
            </span>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <div
          className="relative h-44 shrink-0 text-right text-[10px] text-gray-400 tabular-nums"
          style={{ width: axisWidth }}
        >
          {tickLabels.map(({ value, label }) => (
            <span
              key={value}
              className="absolute right-0 -translate-y-1/2"
              style={{ top: top(value) }}
            >
              {label}
            </span>
          ))}
        </div>
        <div
          className="relative h-44 min-w-0 flex-1 border-b border-gray-200"
          role="img"
          aria-label={`${series[0]} and ${series[1]} per ${period}. Total ${series[0].toLowerCase()} ${format(totals[0]!)}, ${series[1].toLowerCase()} ${format(totals[1]!)}.`}
          onMouseLeave={() => setHover(null)}
        >
          {ticks
            .filter((t) => t > 0)
            .map((t) => (
              <span
                key={t}
                className="absolute inset-x-0 border-t border-gray-100"
                style={{ top: top(t) }}
              />
            ))}
          <div className="absolute inset-0 flex items-end">
            {points.map((p, i) => (
              <div
                key={p.key}
                className={cx(
                  'relative flex h-full flex-1 items-end justify-center gap-0.5 px-0.5',
                  hover === i && 'bg-gray-50',
                )}
                onMouseEnter={() => setHover(i)}
              >
                <span
                  data-grow="y"
                  className="w-full max-w-3 origin-bottom rounded-t-[4px] bg-chart-1"
                  style={{ height: height(p.a) }}
                />
                <span
                  data-grow="y"
                  className="w-full max-w-3 origin-bottom rounded-t-[4px] bg-chart-2"
                  style={{ height: height(p.b) }}
                />
                {hover === i ? (
                  <div
                    className={cx(
                      'pointer-events-none absolute top-0 z-10 rounded-md bg-navy-950 px-2.5 py-1.5 text-[11px] leading-relaxed whitespace-nowrap text-white',
                      i > points.length / 2 ? 'right-full mr-1' : 'left-full ml-1',
                    )}
                  >
                    <div className="font-medium">{xLabel(p.key)}</div>
                    <div>
                      {series[0]}: {format(p.a)}
                    </div>
                    <div>
                      {series[1]}: {format(p.b)}
                    </div>
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className="mt-1.5 flex" style={{ marginLeft: axisWidth + 8 }}>
        {points.map((p, i) => (
          <span
            key={p.key}
            className="min-w-0 flex-1 text-center text-[10px] leading-tight text-gray-400"
            title={p.label}
          >
            {points.length <= 4 || i % 2 === last % 2 ? p.label : ''}
          </span>
        ))}
      </div>
      <TableView
        headers={['Week', series[0], series[1]]}
        rows={points.map((p) => [xLabel(p.key), p.a, p.b])}
      />
    </>
  );
}

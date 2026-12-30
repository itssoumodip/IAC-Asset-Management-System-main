import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigationType } from 'react-router-dom';
import gsap from 'gsap';
import { GooLoader, cx } from './ui';

/** A page is shown only when all of it has loaded; this is the limit if a request never answers. */
const MAX_WAIT_MS = 10_000;
/** Only show the loader if the wait is longer than this; quicker pages open without one. */
const LOADER_DELAY_MS = 400;
/**
 * One full loader cycle (one dot opens into three and closes back to one), matching the 1.2s
 * animations in tailwind.css. Once shown, the loader always ends on a whole cycle.
 */
const LOADER_CYCLE_MS = 1200;
/** Data counts as settled once nothing has been loading for this long (child queries start late). */
const SETTLE_MS = 100;

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const PICTURES = /photo|picture/i;

/**
 * Queries that are fetching for the first time (no data yet). Background refreshes don't count,
 * nor do pictures: those fill their own fixed space and must not hold up a page.
 */
function firstLoads(client: ReturnType<typeof useQueryClient>) {
  return client
    .getQueryCache()
    .findAll({ type: 'active' })
    .filter((q) => q.state.status === 'pending' && q.state.fetchStatus === 'fetching' && !PICTURES.test(String(q.queryKey[0]))).length;
}

/**
 * Opens each page as one piece instead of letting sections pop in as their data arrives:
 * the page stays hidden until all its first data has loaded (a loader appears only if that takes
 * longer than 0.4s, and then always plays whole cycles), then sections slide up, chart
 * bars grow and headline numbers count up. Going back or forward shows the page at once, unanimated.
 *
 * Sections of a page (`revealKey`) go one step further: the section being left stays on screen until
 * the next one is ready, so a quick switch never shows an empty page. Only a slow one gets the loader.
 *
 * Only runs when the page (path) changes; filters and background refreshes update in place.
 * Every inline style GSAP adds is cleared afterwards, so nothing is left that could affect
 * layout or pop-overs. People who ask for reduced motion get the page without animation.
 */
export function PageReveal({
  children,
  revealKey,
  onMount = true,
}: {
  children: ReactNode;
  /**
   * What counts as "a new page": the address path by default. A part of a page that swaps its
   * content in place (dashboard sections) passes its own key so the swap animates too.
   */
  revealKey?: string;
  /** false: no reveal when first shown (the page around it already animates), only on changes. */
  onMount?: boolean;
}) {
  const { pathname, key: entry } = useLocation();
  // The first page of a visit also counts as POP; its entry is called 'default'.
  const returning = useNavigationType() === 'POP' && entry !== 'default' && revealKey === undefined;
  const key = revealKey ?? pathname;
  const client = useQueryClient();
  const box = useRef<HTMLDivElement>(null);
  // The key now on screen. It starts as the first one when onMount is false, which is then shown
  // without a reveal. Keys are compared (not "first run" flags) so React's development double-run
  // of effects changes nothing.
  const [settled, setSettled] = useState<string | null>(onMount ? null : key);
  const quiet = revealKey !== undefined && key === settled;
  const [waiting, setWaiting] = useState(!quiet);
  const [showLoader, setShowLoader] = useState(false);
  const onScreen = useRef<{ key: string; children: ReactNode } | null>(null);
  if (quiet) onScreen.current = { key, children };
  const leaving = revealKey !== undefined && !quiet && !showLoader ? onScreen.current : null;

  // Hide the new page before it paints.
  useLayoutEffect(() => {
    if (!box.current) return;
    if (quiet) {
      // Back to the section still on screen before the other one had loaded.
      setWaiting(false);
      setShowLoader(false);
      return;
    }
    setWaiting(true);
    setShowLoader(false);
    gsap.killTweensOf(box.current.querySelectorAll('*'));
    gsap.set(box.current, { autoAlpha: 0 });
  }, [key]);

  // Wait for the page's first data, then reveal.
  useEffect(() => {
    const el = box.current;
    if (!el || quiet) return;
    const started = performance.now();
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    let finishTimer: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    let loaderShownAt: number | null = null;
    const loaderTimer = setTimeout(() => {
      if (done) return;
      loaderShownAt = performance.now();
      setShowLoader(true);
    }, LOADER_DELAY_MS);

    const finish = () => {
      done = true;
      clearTimeout(loaderTimer);
      clearTimeout(settleTimer);
      clearTimeout(maxTimer);
      unsubscribe();
      setShowLoader(false);
      setWaiting(false);
      setSettled(key);
      if (returning) gsap.set(el, { clearProps: 'opacity,visibility' });
      else animateIn(el);
    };
    const late = () => performance.now() - started >= MAX_WAIT_MS;
    const reveal = () => {
      if (done || finishTimer) return;
      if (loaderShownAt === null) return finish();
      // Let the loader finish the cycle it is in (back to a single dot) before the page shows. A
      // part of the page that started loading meanwhile gets another cycle.
      const into = (performance.now() - loaderShownAt) % LOADER_CYCLE_MS;
      finishTimer = setTimeout(() => {
        finishTimer = undefined;
        if (firstLoads(client) === 0 || late()) finish();
        else check();
      }, LOADER_CYCLE_MS - into);
    };
    const check = () => {
      if (done) return;
      if (late()) return reveal();
      clearTimeout(settleTimer);
      if (firstLoads(client) === 0) settleTimer = setTimeout(() => firstLoads(client) === 0 && reveal(), SETTLE_MS);
    };
    const unsubscribe = client.getQueryCache().subscribe(check);
    const maxTimer = setTimeout(reveal, MAX_WAIT_MS);
    // Let the page mount its queries before the first check.
    const first = requestAnimationFrame(check);
    return () => {
      done = true;
      cancelAnimationFrame(first);
      clearTimeout(loaderTimer);
      clearTimeout(settleTimer);
      clearTimeout(maxTimer);
      clearTimeout(finishTimer);
      unsubscribe();
    };
  }, [key, client]);

  return (
    // Full height while the loader shows, so the page does not shrink and jump.
    <div className={cx('relative', showLoader && waiting && revealKey !== undefined && 'min-h-screen')}>
      {leaving ? (
        <div key={leaving.key} inert>
          {leaving.children}
        </div>
      ) : null}
      {showLoader && waiting ? (
        <div
          className={cx(
            'absolute inset-x-0 top-0 z-10 flex items-center justify-center',
            // A whole page: the middle of the space under the top bar (its height and the page's padding taken off).
            revealKey === undefined ? 'min-h-[calc(100dvh-8rem)]' : 'min-h-[50vh]',
          )}
          aria-hidden="true"
        >
          <GooLoader size={110} />
        </div>
      ) : null}
      {/* The key keeps the section's own elements when it moves from waiting to on screen. */}
      <div
        key={revealKey === undefined ? 'page' : key}
        ref={box}
        aria-busy={waiting || undefined}
        className={leaving ? 'absolute inset-x-0 top-0 h-full overflow-hidden' : undefined}
      >
        {children}
      </div>
    </div>
  );
}

/** The page's sections: its top-level blocks, looking one level in when a page wraps everything. */
function sections(root: HTMLElement): HTMLElement[] {
  let items = Array.from(root.children) as HTMLElement[];
  for (let depth = 0; depth < 3 && items.length === 1 && items[0].children.length; depth++)
    items = Array.from(items[0].children) as HTMLElement[];
  return items.filter((item) => item.offsetParent !== null || item.getClientRects().length > 0).slice(0, 14);
}

function animateIn(root: HTMLElement) {
  if (reducedMotion()) {
    gsap.set(root, { clearProps: 'opacity,visibility' });
    return;
  }
  const blocks = sections(root);
  const tl = gsap.timeline({ defaults: { ease: 'power3.out' } });
  tl.set(root, { autoAlpha: 1 });
  tl.fromTo(
    blocks,
    { autoAlpha: 0, y: 10 },
    { autoAlpha: 1, y: 0, duration: 0.3, stagger: 0.03, clearProps: 'opacity,visibility,transform' },
  );
  tl.add(() => {
    gsap.set(root, { clearProps: 'opacity,visibility' });
  });

  const growX = root.querySelectorAll('[data-grow="x"]');
  const growY = root.querySelectorAll('[data-grow="y"]');
  const spin = root.querySelectorAll('[data-grow="spin"]');
  if (growX.length)
    tl.fromTo(growX, { scaleX: 0 }, { scaleX: 1, duration: 0.45, ease: 'power2.out', stagger: { amount: 0.15 }, clearProps: 'transform' }, 0.05);
  if (growY.length)
    tl.fromTo(growY, { scaleY: 0 }, { scaleY: 1, duration: 0.45, ease: 'power2.out', stagger: { amount: 0.15 }, clearProps: 'transform' }, 0.05);
  if (spin.length)
    tl.fromTo(
      spin,
      { rotation: -90, scale: 0.85, autoAlpha: 0, transformOrigin: '50% 50%' },
      { rotation: 0, scale: 1, autoAlpha: 1, duration: 0.5, ease: 'power2.out', clearProps: 'transform,opacity,visibility' },
      0.05,
    );

  // Whole numbers in headline tiles count up to their value.
  // The text node React rendered is edited in place (never replaced), and the count stops if
  // React changes the number meanwhile, so React's view of the page stays correct.
  root.querySelectorAll<HTMLElement>('[data-count]').forEach((el) => {
    const node = el.firstChild;
    if (el.childNodes.length !== 1 || !(node instanceof Text)) return;
    const text = node.nodeValue ?? '';
    if (!/^\d{1,3}(,\d{2,3})*$|^\d+$/.test(text.trim())) return;
    const target = Number(text.replaceAll(',', ''));
    if (!target) return;
    const counter = { n: 0 };
    let written = text;
    const tween: gsap.core.Tween = gsap.to(counter, {
      n: target,
      duration: 0.5,
      ease: 'power2.out',
      onUpdate: (): void => {
        if (node.nodeValue !== written) {
          tween.kill();
          return;
        }
        written = Math.round(counter.n).toLocaleString('en-IN');
        node.nodeValue = written;
      },
      onComplete: () => {
        if (node.nodeValue === written) node.nodeValue = text;
      },
    });
    written = '0';
    node.nodeValue = written;
  });
}

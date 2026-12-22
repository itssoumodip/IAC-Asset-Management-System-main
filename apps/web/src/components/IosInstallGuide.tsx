import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { SHARE_PLACE, iosBrowser } from '../install-guide';
import { buttonClass, cx } from './ui';

const line = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const;

/** Apple's Share symbol: a box with an arrow pointing up. */
const shareIcon = (
  <svg {...line} className="size-6">
    <path d="M12 15V3.5M8 7l4-4 4 4M8.5 10.5H6.5a1.5 1.5 0 0 0-1.5 1.5v7A1.5 1.5 0 0 0 6.5 20.5h11A1.5 1.5 0 0 0 19 19v-7a1.5 1.5 0 0 0-1.5-1.5h-2" />
  </svg>
);
const addIcon = (
  <svg {...line} className="size-6">
    <rect x="4" y="4" width="16" height="16" rx="4" />
    <path d="M12 8.5v7M8.5 12h7" />
  </svg>
);

function Step({ picture, title, children }: { picture: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex items-center gap-4 py-3">
      <span className="grid size-14 shrink-0 place-items-center rounded-xl bg-navy-50 text-navy-700">{picture}</span>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-navy-900">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-gray-500">{children}</span>
      </span>
    </li>
  );
}

/** Opens from the Install button on an iPhone or iPad: what to tap, with pictures. */
export function IosInstallGuide({ onClose }: { onClose: () => void }) {
  const browser = iosBrowser(navigator.userAgent);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  const address = window.location.origin;
  // On the page's body: a fixed box inside an animated page would move with it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-label="Install the app">
      <button type="button" aria-label="Close" className="absolute inset-0 bg-navy-950/40" onClick={onClose} />
      <div className="relative max-h-full w-full max-w-md animate-[sheet-in_250ms_ease-out] overflow-y-auto rounded-t-2xl bg-white px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] motion-reduce:animate-none sm:rounded-2xl">
        <div className="flex items-center gap-3">
          <img src="/pwa-192.png" alt="" className="size-12 shrink-0 rounded-xl" />
          <div className="min-w-0">
            <h2 className="m-0 text-base font-semibold text-navy-900">Install IAC Assets</h2>
            <p className="m-0 mt-0.5 text-xs text-gray-500">
              {browser === 'in-app' ? 'This window cannot install apps' : 'Three taps, only once'}
            </p>
          </div>
        </div>
        {browser === 'in-app' ? (
          <>
            <p className="mt-4 mb-4 text-sm leading-relaxed text-gray-700">
              You opened this page inside another app. Copy the address, open it in Safari, then tap Install there.
            </p>
            <button
              type="button"
              className={cx(buttonClass(), 'w-full')}
              onClick={() => void navigator.clipboard?.writeText(address).then(() => setCopied(true), () => undefined)}
            >
              {copied ? 'Copied' : 'Copy the address'}
            </button>
            <p className="m-0 mt-2 text-center text-xs break-all text-gray-500 select-all">{address}</p>
          </>
        ) : (
          <ol className="m-0 mt-3 list-none divide-y divide-gray-100 p-0">
            <Step picture={shareIcon} title="1. Tap Share">
              {SHARE_PLACE[browser]}
            </Step>
            <Step picture={addIcon} title="2. Tap Add to Home Screen">
              Scroll down the list if you do not see it.
            </Step>
            <Step picture={<span className="text-sm font-semibold">Add</span>} title="3. Tap Add">
              At the top right. The app is then on your home screen.
            </Step>
          </ol>
        )}
        <button type="button" className={cx(buttonClass('secondary'), 'mt-3 w-full')} onClick={onClose}>
          Close
        </button>
        {browser === 'safari-iphone' ? (
          <p className="m-0 mt-3 flex items-center justify-center gap-1.5 text-xs font-medium text-navy-700">
            Start in the bar just below
            <svg {...line} className="size-4">
              <path d="M12 5v14M7 14l5 5 5-5" />
            </svg>
          </p>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

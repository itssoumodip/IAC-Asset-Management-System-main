import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { cx } from './ui';

/** Shown on the asset pages for a value that is not recorded. */
export const noValue = <span className="text-gray-400">—</span>;

/**
 * The asset's main photo, for any table or list that shows an asset. Loads only when it scrolls
 * into view (long tables do not fire every request at once) and is cached per asset, so the same
 * picture appears instantly on every page. `hasPhoto: false` skips the request; when a list does
 * not say, the photo is asked for and an empty box shows if there is none.
 */
export function AssetPicture({
  assetId,
  hasPhoto,
  size = 40,
  className,
}: {
  assetId: string | null | undefined;
  hasPhoto?: boolean | null;
  /** Width and height in px; null leaves the size to `className` (the catalog's image-size picker). */
  size?: number | null;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen || !box.current) return;
    if (typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return;
    }
    const watcher = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true);
          watcher.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    watcher.observe(box.current);
    return () => watcher.disconnect();
  }, [seen]);
  const photo = useQuery({
    queryKey: ['asset-photo', assetId],
    queryFn: ({ signal }) => api<{ dataUrl: string | null }>(`/assets/${assetId}/photo`, { signal }),
    enabled: !!assetId && hasPhoto !== false && seen,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  const src = photo.data?.dataUrl;
  const style: CSSProperties | undefined = size == null ? undefined : { width: size, height: size };
  return (
    <div
      ref={box}
      style={style}
      className={cx('grid shrink-0 place-items-center overflow-hidden rounded-lg bg-gray-100 text-gray-400', className)}
    >
      {src ? (
        <img src={src} alt="" loading="lazy" className="size-full object-cover" />
      ) : (
        <svg
          viewBox="0 0 24 24"
          aria-hidden="true"
          className="size-1/2 max-h-6 max-w-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinejoin="round"
        >
          <path d="M3 7.5 12 3l9 4.5v9L12 21l-9-4.5z M3 7.5 12 12l9-4.5 M12 12v9" />
        </svg>
      )}
    </div>
  );
}

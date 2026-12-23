import { useEffect, useRef } from 'react';
import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api, queryString } from './api';
import type { RequestOptions } from './api';
import type { Page } from './types';
export function usePages<T>(
  path: string,
  filters: Record<string, string | undefined> = {},
  enabled = true,
  refetchInterval: number | false = false,
) {
  return useInfiniteQuery({
    queryKey: [path, filters],
    placeholderData: keepPreviousData,
    enabled,
    refetchInterval,
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) =>
      api<Page<T>>(
        path + queryString({ ...filters, cursor: pageParam || undefined, limit: '25' }),
        { signal },
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
}
/**
 * Forms are long on a phone and their "Saved" or "Action needed" message sits at the top, out of
 * sight of the button just pressed. When such a message appears above the screen soon after the
 * person did something, scroll up to it. Messages from background refreshes never move the page.
 */
export function useShowMessages(main: HTMLElement | null) {
  useEffect(() => {
    if (!main) return;
    let acted = -Infinity;
    const act = () => {
      acted = performance.now();
    };
    const TOP = 72; // The bar at the top of the page.
    const observer = new MutationObserver((changes) => {
      if (performance.now() - acted > 15_000) return;
      for (const change of changes)
        for (const node of change.addedNodes) {
          if (!(node instanceof HTMLElement)) continue;
          const message = node.matches('[role="alert"],[role="status"]')
            ? node
            : node.querySelector<HTMLElement>('[role="alert"],[role="status"]');
          if (!message?.textContent?.trim()) continue;
          const box = message.getBoundingClientRect();
          if (!box.height || box.top >= TOP) continue;
          window.scrollBy({ top: box.top - TOP - 16, behavior: 'smooth' });
          return;
        }
    });
    main.addEventListener('click', act, true);
    main.addEventListener('submit', act, true);
    observer.observe(main, { childList: true, subtree: true });
    return () => {
      main.removeEventListener('click', act, true);
      main.removeEventListener('submit', act, true);
      observer.disconnect();
    };
  }, [main]);
}
export function useAction<T = unknown>() {
  const queryClient = useQueryClient();
  const keys = useRef(new Map<string, string>());
  return useMutation({
    mutationFn: async ({
      path,
      body,
      method = 'POST',
      version,
      idempotent = false,
    }: {
      path: string;
      body?: unknown;
      method?: RequestOptions['method'];
      version?: number;
      idempotent?: boolean;
    }) => {
      const signature = JSON.stringify([path, method, body, version]);
      let key = keys.current.get(signature);
      if (idempotent && !key) {
        key = crypto.randomUUID();
        keys.current.set(signature, key);
      }
      const result = await api<T>(path, {
        method,
        body,
        version,
        idempotencyKey: idempotent ? key : undefined,
      });
      keys.current.delete(signature);
      return result;
    },
    onSuccess: () => queryClient.invalidateQueries(),
  });
}

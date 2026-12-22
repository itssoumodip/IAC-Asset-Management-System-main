import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../session';
import { MenuCount, WaitingOnYou, pendingRowsToShow, waitingByPage, type PendingList } from './WaitingOnYou';
import type { User } from '../types';

const me: User = {
  id: 'u1',
  email: 'a@b.c',
  displayName: 'A',
  roles: ['EMPLOYEE'],
  teams: [],
  capabilities: { global: [], teams: {} },
  state: 'ACTIVE',
  emailVerifiedAt: null,
  portalAcceptedAt: null,
  version: 1,
};

function render(list: PendingList, node = <WaitingOnYou />) {
  const client = new QueryClient();
  client.setQueryData(['session'], me);
  client.setQueryData(['me-pending', me.id], list);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <MemoryRouter>{node}</MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

const waiting: PendingList = {
  items: [
    { key: 'request_approvals', label: 'Request waiting for your approval', count: 1, href: '/requests?tab=approve', tone: 'warning' },
    { key: 'assets_to_confirm', label: 'Items to confirm you received', count: 2, href: '/my-assets', tone: 'warning' },
  ],
  total: 3,
};

describe('WaitingOnYou', () => {
  it('lists each pending kind with its count and a link to where the person acts', () => {
    const html = render(waiting);
    expect(html).toContain('Waiting on you');
    expect(html).toContain('3 items');
    expect(html).toContain('href="/requests?tab=approve"');
    expect(html).toContain('Request waiting for your approval');
    expect(html).toContain('href="/my-assets"');
    expect(html).not.toContain('All caught up');
  });

  it('says all caught up when nothing is waiting', () => {
    const html = render({ items: [], total: 0 });
    expect(html).toContain('All caught up');
    expect(html).not.toContain('href=');
  });

  it('hides zero rows and the sidebar count when nothing is waiting', () => {
    expect(pendingRowsToShow({ items: [{ ...waiting.items[0]!, count: 0 }], total: 0 })).toEqual([]);
    expect(render(waiting, <MenuCount count={0} />)).toBe('');
    expect(render(waiting, <MenuCount />)).toBe('');
    expect(render(waiting, <MenuCount count={222} />)).toContain('>222<');
    expect(render(waiting, <MenuCount count={1200} />)).toContain('>999+<');
  });

  it('puts each count on the page where the person acts, and the total on the home page', () => {
    const list: PendingList = {
      ...waiting,
      items: [...waiting.items, { ...waiting.items[0]!, key: 'request_handover', href: '/requests?tab=team', count: 4 }],
    };
    expect(waitingByPage(list)).toEqual({ '/dashboard': 7, '/requests': 5, '/my-assets': 2 });
    expect(waitingByPage(undefined)).toEqual({ '/dashboard': 0 });
  });
});

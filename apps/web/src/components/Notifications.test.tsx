import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { SessionProvider } from '../session';
import { NotificationsPage } from './Notifications';
import type { User } from '../types';

const user = (global: User['capabilities']['global']): User => ({
  id: 'u1',
  email: 'a@b.c',
  displayName: 'A',
  roles: ['EMPLOYEE'],
  teams: [],
  capabilities: { global, teams: {} },
  state: 'ACTIVE',
  emailVerifiedAt: null,
  portalAcceptedAt: null,
  version: 1,
});

const inbox = {
  items: [
    {
      kind: 'PERSONAL',
      id: 'p1',
      title: 'Asset IAC-IT-000123 has been assigned to you',
      message: 'The asset IAC-IT-000123 is now with you.',
      path: '/my-assets',
      category: 'Assets',
      createdAt: '2026-12-15T09:00:00Z',
      read: false,
    },
    {
      kind: 'NOTICE',
      id: 'n1',
      title: 'Hello notification',
      message: 'Welcome!!',
      path: '/notifications',
      audience: 'ALL',
      departmentName: null,
      createdAt: '2026-12-14T09:00:00Z',
      read: true,
      attachment: null,
    },
  ],
  total: 2,
  unreadCount: 1,
};

function render(me: User) {
  const client = new QueryClient();
  client.setQueryData(['session'], me);
  client.setQueryData(['notification-inbox'], inbox);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <MemoryRouter>
          <NotificationsPage />
        </MemoryRouter>
      </SessionProvider>
    </QueryClientProvider>,
  );
}

describe('NotificationsPage', () => {
  it('shows personal notifications with their link and a Dismiss button next to IT notices', () => {
    const html = render(user([]));
    expect(html).toContain('Asset IAC-IT-000123 has been assigned to you');
    expect(html).toContain('For you · Assets');
    expect(html).toContain('href="/my-assets"');
    expect(html).toContain('Dismiss');
    expect(html).toContain('All staff');
    expect(html).toContain('Mark all as read');
    // Only Super Admins can delete an IT notice.
    expect(html).not.toContain('Delete notice');
  });

  it('offers Delete on IT notices to a Super Admin, and never on personal ones', () => {
    const html = render(user(['system.admin']));
    expect(html).toContain('aria-label="Delete notice Hello notification"');
    expect(html).not.toContain('Delete notice Asset');
  });
});

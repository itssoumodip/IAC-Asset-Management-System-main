import { expect, test, type Page } from '@playwright/test';
import type { Action, Role } from '../apps/web/src/types';

const timestamp = '2026-01-01T00:00:00.000Z';
const id = '00000000-0000-4000-8000-000000000099';

const roleCases: {
  role: Role;
  capabilities: Action[];
  route: string;
  heading: string;
  additionalRoutes?: [string, string][];
}[] = [
  {
    role: 'EMPLOYEE',
    capabilities: [],
    route: '/my-assets',
    heading: 'My assets',
    additionalRoutes: [
      ['/requests', 'Requests'],
      ['/notifications', 'Notifications'],
      ['/profile', 'Synthetic EMPLOYEE'],
    ],
  },
  {
    role: 'STORE',
    capabilities: ['store.operations', 'asset.view_all', 'asset.custody'],
    route: '/store',
    heading: 'Store',
  },
  {
    role: 'TECHNICIAN',
    capabilities: ['ticket.work', 'asset.view_all'],
    route: '/maintenance',
    heading: 'Preventive maintenance',
    additionalRoutes: [['/tickets', 'Support desk']],
  },
  {
    role: 'AUDITOR',
    capabilities: ['verification.perform', 'report.view', 'asset.view_all'],
    route: '/verification',
    heading: 'Physical asset checks',
  },
  {
    role: 'FINANCE',
    capabilities: [
      'asset.finance_edit',
      'finance.dashboard_view',
      'asset.view_all',
      'asset.view_private',
      'depreciation.manage_methods',
    ],
    route: '/finance',
    heading: 'Finance review',
  },
  {
    role: 'EXECUTIVE',
    capabilities: ['report.view', 'finance.dashboard_view', 'asset.view_all', 'asset.view_private'],
    route: '/dashboard',
    heading: 'Overview',
    additionalRoutes: [
      ['/reports', 'Warranty & AMC'],
      ['/insurance', 'Insurance'],
      ['/depreciation', 'Depreciation'],
    ],
  },
  {
    role: 'INSURER',
    capabilities: ['insurer.view', 'asset.view_all'],
    route: '/insurance',
    heading: 'Insurance',
  },
  {
    role: 'PROCUREMENT',
    capabilities: ['procurement.view', 'asset.view_all'],
    route: '/procurement',
    heading: 'Procurement',
  },
];

/** The day this many days from today, as the app sends it (YYYY-MM-DD). */
function dayFromToday(days: number) {
  const day = new Date();
  day.setDate(day.getDate() + days);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
}

/** Picks a day in the app's calendar, which opens on the current month when no date is set. */
async function pickDate(page: Page, label: string, iso: string) {
  // The calendar closes when the page scrolls, so finish scrolling to the field before opening it.
  const field = page.getByLabel(label, { exact: true });
  await field.evaluate(async (element) => {
    element.scrollIntoView({ block: 'center', behavior: 'instant' });
    for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
  });
  await field.click();
  await expect(page.getByRole('grid')).toBeVisible();
  const today = new Date();
  const [year, month] = iso.split('-').map(Number);
  const months = (year - today.getFullYear()) * 12 + (month - 1 - today.getMonth());
  for (let step = 0; step < Math.abs(months); step++)
    await page
      .getByRole('button', { name: months < 0 ? 'Previous month' : 'Next month', exact: true })
      .click();
  await page.getByRole('grid').locator(`[data-day="${iso}"]`).click();
  await expect(page.getByRole('grid')).toHaveCount(0);
}

async function useSyntheticRole(page: Page, role: Role, capabilities: Action[]) {
  let requestNumber = 500;
  let notificationsRead = false;
  let verificationStarted = false;
  let verificationFound = false;
  let verificationCompleted = false;
  const verificationCycleId = '00000000-0000-4000-8000-000000000091';
  const verificationItemId = '00000000-0000-4000-8000-000000000092';
  let financeApproved = false;
  const financeAssetId = '00000000-0000-4000-8000-000000000093';
  const financeTeamId = '00000000-0000-4000-8000-000000000094';
  const purchases: Record<string, unknown>[] = [];
  let ticketStatus: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED' = 'OPEN';
  const ticketId = '00000000-0000-4000-8000-000000000081';
  const technicianTeamId = '00000000-0000-4000-8000-000000000082';
  const ticketUpdates: {
    id: string;
    createdAt: string;
    body: string;
    visibility: 'PUBLIC' | 'INTERNAL';
    authorName: string;
  }[] = [];
  let storeIssued = false;
  let storeReturned = false;
  const storeEmployeeId = '00000000-0000-4000-8000-000000000074';
  const storeLocationId = '00000000-0000-4000-8000-000000000071';
  const storeAssetId = '00000000-0000-4000-8000-000000000072';
  const storeAssignmentId = '00000000-0000-4000-8000-000000000073';
  const storeAsset = {
    id: storeAssetId,
    assetCode: 'IAC-TEST-000072',
    description: 'Synthetic store laptop',
    assetType: 'Laptop',
    status: 'In Store',
    condition: 'Good',
    manufacturer: 'Synthetic hardware',
    model: 'Test model',
    serialNumber: 'TEST-STORE-72',
    locationId: storeLocationId,
    locationName: 'Synthetic Store',
    version: 4,
  };
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const requestUrl = new URL(route.request().url());
    const method = route.request().method();
    if (route.request().method() === 'GET' && path === '/api/v1/me')
      return route.fulfill({
        json: {
          id,
          email: `synthetic.${role.toLowerCase()}@example.test`,
          displayName: `Synthetic ${role}`,
          roles: [role],
          teams:
            role === 'TECHNICIAN'
              ? [{ teamId: technicianTeamId, teamCode: 'SYNTH', level: 'MEMBER' }]
              : [],
          capabilities: { global: capabilities, teams: {} },
          state: 'ACTIVE',
          emailVerifiedAt: timestamp,
          portalAcceptedAt: timestamp,
          portalNoticeVersion: '1',
          currentNoticeVersion: '1',
          mfaEnrolled: true,
          mfaRequired: false,
          version: 1,
        },
      });
    if (method === 'GET' && path === '/api/v1/me/pending')
      return route.fulfill({ json: { items: [], total: 0 } });
    if (route.request().method() === 'GET' && path === '/api/v1/auth/csrf')
      return route.fulfill({ json: { csrfToken: 'synthetic-role-csrf' } });
    if (route.request().method() === 'GET' && path === '/api/v1/notifications/unread-count')
      return route.fulfill({ json: { unreadCount: notificationsRead ? 0 : 1 } });
    if (route.request().method() === 'GET' && path === '/api/v1/notifications')
      return route.fulfill({
        json: {
          items: [
            {
              id: 'synthetic-notice-1',
              title: 'Synthetic maintenance notice',
              message: 'This notification is test data.',
              path: '/dashboard',
              audience: 'ALL',
              departmentName: null,
              createdAt: timestamp,
              read: notificationsRead,
              attachment: null,
            },
          ],
          total: 1,
          unreadCount: notificationsRead ? 0 : 1,
        },
      });
    if (route.request().method() === 'POST' && path === '/api/v1/notifications/read-all') {
      notificationsRead = true;
      return route.fulfill({ json: { read: true } });
    }
    if (route.request().method() === 'GET' && path === '/api/v1/requests/catalog')
      return route.fulfill({
        json: {
          items: [
            {
              assetTypeCode: 'Synthetic laptop',
              categoryCode: 'IT Hardware',
              teamCode: 'IT',
              inStock: 2,
            },
          ],
        },
      });
    if (route.request().method() === 'GET' && path === '/api/v1/requests/mine')
      return route.fulfill({ json: { items: [] } });
    if (route.request().method() === 'POST' && path === '/api/v1/requests')
      return route.fulfill({
        status: 201,
        json: { id: 'synthetic-request-1', requestNumber: ++requestNumber },
      });
    if (method === 'GET' && path === '/api/v1/requests/route')
      return route.fulfill({
        json: {
          manager: { name: 'Synthetic Manager' },
          managerSkipped: null,
          approver: { name: 'Synthetic Approver' },
          approverSkipped: null,
        },
      });
    if (method === 'GET' && path === '/api/v1/requests/to-buy')
      return route.fulfill({ json: { items: [] } });
    if (route.request().method() === 'PATCH' && path === '/api/v1/me/profile')
      return route.fulfill({ json: { message: 'Profile updated.' } });
    if (method === 'GET' && path === '/api/v1/references')
      return route.fulfill({
        json: {
          departments: [],
          teams:
            role === 'TECHNICIAN'
              ? [{ id: technicianTeamId, code: 'SYNTH', name: 'Synthetic Support', active: true }]
              : [],
          values: [
            { kind: 'TICKET_STATUS', code: 'OPEN', label: 'Open', active: true, version: 1 },
            {
              kind: 'TICKET_STATUS',
              code: 'IN_PROGRESS',
              label: 'In progress',
              active: true,
              version: 1,
            },
            {
              kind: 'TICKET_STATUS',
              code: 'COMPLETED',
              label: 'Completed',
              active: true,
              version: 1,
            },
            { kind: 'TICKET_PRIORITY', code: 'MEDIUM', label: 'Medium', active: true, version: 1 },
          ],
          locations: [
            {
              id: storeLocationId,
              code: 'SYNTH-STORE',
              name: 'Synthetic Store',
              level: 'STORE',
              parentId: null,
              active: true,
            },
          ],
        },
      });
    if (method === 'GET' && path === '/api/v1/verification/insights')
      return route.fulfill({
        json: {
          activeCycles: verificationStarted && !verificationCompleted ? 1 : 0,
          completedCycles: verificationCompleted ? 1 : 0,
          results: { found: verificationFound ? 1 : 0, notFound: 0, wrongPlace: 0 },
          liveAssets: 1,
          checkedThisYear: verificationFound ? 1 : 0,
          neverChecked: verificationFound ? 0 : 1,
          months: [],
          staleLocations: [],
        },
      });
    if (method === 'GET' && path === '/api/v1/verification/cycles')
      return route.fulfill({
        json: {
          items: verificationStarted
            ? [
                {
                  id: verificationCycleId,
                  cycleId: 'SYNTH-CYCLE-1',
                  locationName: 'Synthetic Store',
                  status: verificationCompleted ? 'COMPLETED' : 'ACTIVE',
                  startedAt: timestamp,
                  completedAt: verificationCompleted ? timestamp : null,
                  auditorName: 'Synthetic AUDITOR',
                  totalItems: 1,
                  verifiedItems: verificationFound ? 1 : 0,
                  notFoundItems: 0,
                  wrongPlaceItems: 0,
                },
              ]
            : [],
        },
      });
    if (method === 'POST' && path === '/api/v1/verification/cycles') {
      verificationStarted = true;
      return route.fulfill({ status: 201, json: { id: verificationCycleId } });
    }
    if (method === 'GET' && path === `/api/v1/verification/cycles/${verificationCycleId}/items`)
      return route.fulfill({
        json: {
          items: [
            {
              id: verificationItemId,
              assetId: storeAssetId,
              assetCode: storeAsset.assetCode,
              assetDescription: storeAsset.description,
              locationPath: 'Synthetic Store',
              status: 'In Store',
              expectedLocation: 'Synthetic Store',
              actualLocation: verificationFound ? 'Synthetic Store' : '',
              actualLocationId: verificationFound ? storeLocationId : null,
              verified: verificationFound,
              verificationStatus: verificationFound ? 'FOUND' : 'PENDING',
              verifiedAt: verificationFound ? timestamp : null,
            },
          ],
        },
      });
    if (method === 'POST' && path === `/api/v1/verification/cycles/${verificationCycleId}/items`) {
      verificationFound = true;
      return route.fulfill({ status: 201, json: { verificationStatus: 'FOUND' } });
    }
    if (
      method === 'POST' &&
      path === `/api/v1/verification/cycles/${verificationCycleId}/complete`
    ) {
      verificationCompleted = true;
      return route.fulfill({ json: { status: 'COMPLETED' } });
    }
    if (method === 'GET' && path === '/api/v1/store')
      return route.fulfill({
        json: {
          items: [
            {
              id: storeLocationId,
              code: 'SYNTH-STORE',
              name: 'Synthetic Store',
              level: 'STORE',
              parentId: null,
              assetCount: 1,
              inStoreCount: storeReturned || !storeIssued ? 1 : 0,
              assignedCount: storeIssued && !storeReturned ? 1 : 0,
              purchaseValue: 100,
            },
          ],
        },
      });
    if (method === 'GET' && path === '/api/v1/store/returns')
      return route.fulfill({
        json: {
          items:
            storeIssued && !storeReturned
              ? [
                  {
                    id: storeAssignmentId,
                    assetId: storeAssetId,
                    assetCode: storeAsset.assetCode,
                    description: storeAsset.description,
                    status: 'ASSIGNED',
                    userId: storeEmployeeId,
                    userName: 'Synthetic Employee',
                    userEmail: 'synthetic.employee@example.test',
                    assignedAt: timestamp,
                  },
                ]
              : [],
        },
      });
    if (method === 'GET' && path === '/api/v1/store/activity')
      return route.fulfill({ json: { items: [] } });
    if (method === 'GET' && path === '/api/v1/store/summary')
      return route.fulfill({
        json: {
          readyToIssue: storeReturned || !storeIssued ? 1 : 0,
          underRepair: 0,
          withStaff: storeIssued && !storeReturned ? 1 : 0,
          storeValue: 100,
          totalAssets: 1,
          receivedLast4Weeks: 0,
          issuedLast4Weeks: storeIssued ? 1 : 0,
          byType: [],
          byCondition: [],
          weeks: [],
        },
      });
    if (method === 'GET' && path === '/api/v1/assignable-people')
      return route.fulfill({
        json: {
          items: [
            {
              id: storeEmployeeId,
              displayName: 'Synthetic Employee',
              email: 'synthetic.employee@example.test',
              employeeCode: 'SYNTH-EMP-1',
              designation: 'Tester',
              department: 'QA',
              state: 'ACTIVE',
              hasPhoto: false,
            },
          ],
        },
      });
    if (method === 'GET' && path === '/api/v1/support/insights')
      return route.fulfill({
        json: {
          scope: 'team',
          days: '90',
          teams: ['Synthetic Support'],
          totals: {
            raised: 1,
            fixed: 0,
            open: ticketStatus === 'OPEN' ? 1 : 0,
            inProgress: ticketStatus === 'IN_PROGRESS' ? 1 : 0,
            unowned: 0,
            highOpen: 0,
            medianFirstResponseHours: null,
            medianFixHours: null,
            averageFixHours: null,
            fixedWithinTwoDays: 0,
          },
          byTeam: [],
          byCategory: [],
          byPriority: [],
          weeks: [],
          oldestOpen: [],
        },
      });
    if (method === 'GET' && path === '/api/v1/finance/summary')
      return route.fulfill({
        json: {
          pending: financeApproved ? 0 : 1,
          rejected: 0,
          approved: financeApproved ? 1 : 0,
          blockers: { noCost: 0, noInvoice: 1, readingInvoice: 0, manualEntry: 0 },
          pendingValue: financeApproved ? 0 : 50000,
          approvedValueThisYear: financeApproved ? 50000 : 0,
          medianWaitDays: null,
          oldestWaitDays: null,
          byTeam: [],
          weeks: [],
        },
      });
    if (method === 'GET' && path === '/api/v1/finance/queue')
      return route.fulfill({
        json: {
          items: financeApproved
            ? []
            : [
                {
                  id: financeAssetId,
                  assetCode: 'IAC-FIN-000093',
                  description: 'Synthetic finance laptop',
                  category: 'IT Hardware',
                  owningTeamId: financeTeamId,
                  teamCode: 'FIN-TEST',
                  financeStatus: 'PENDING',
                  financeRejectionReason: null,
                  supplier: 'Synthetic Supplier',
                  invoiceNumber: null,
                  purchaseDate: null,
                  purchaseCost: '50000.00',
                  invoiceId: null,
                  invoiceState: null,
                },
              ],
          nextCursor: null,
        },
      });
    if (method === 'GET' && path === `/api/v1/assets/${financeAssetId}`)
      return route.fulfill({
        json: {
          id: financeAssetId,
          assetCode: 'IAC-FIN-000093',
          description: 'Synthetic finance laptop',
          category: 'IT Hardware',
          assetType: 'Laptop',
          owningTeamId: financeTeamId,
          status: 'In Store',
          version: 1,
          financeStatus: financeApproved ? 'APPROVED' : 'PENDING',
          financeRejectionReason: null,
          purchaseCost: '50000.00',
          supplier: 'Synthetic Supplier',
          invoiceNumber: null,
          purchaseDate: null,
        },
      });
    if (method === 'GET' && path === `/api/v1/assets/${financeAssetId}/invoices`)
      return route.fulfill({ json: { items: [] } });
    if (method === 'GET' && path === `/api/v1/assets/${financeAssetId}/finance-comments`)
      return route.fulfill({ json: { items: [] } });
    if (method === 'POST' && path === `/api/v1/finance/assets/${financeAssetId}/approve`) {
      financeApproved = true;
      return route.fulfill({ json: { financeStatus: 'APPROVED' } });
    }
    if (method === 'GET' && path === '/api/v1/procurement')
      return route.fulfill({ json: { items: purchases } });
    if (method === 'POST' && path === '/api/v1/procurement') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      purchases.push({
        ...body,
        id: `synthetic-purchase-${purchases.length + 1}`,
        createdByName: 'Synthetic PROCUREMENT',
        createdAt: timestamp,
      });
      return route.fulfill({ status: 201, json: { saved: true } });
    }
    if (method === 'GET' && path === '/api/v1/insurance')
      return route.fulfill({
        json: {
          items: [
            {
              id: financeAssetId,
              assetCode: 'IAC-INS-000093',
              description: 'Synthetic insured laptop',
              category: 'IT Hardware',
              assetType: 'Laptop',
              purchaseDate: '2026-01-10',
              purchaseCost: 50000,
              location: 'Synthetic Store',
              status: 'In Store',
              repairCount: 0,
            },
          ],
        },
      });
    if (method === 'GET' && path === '/api/v1/tickets')
      return route.fulfill({
        json: {
          items: [
            {
              id: ticketId,
              ticketNumber: 501,
              subject: 'Synthetic laptop setup issue',
              description: 'Synthetic ticket for the Technician role check.',
              category: 'Hardware',
              priority: 'MEDIUM',
              status: ticketStatus,
              version: 1,
              teamId: technicianTeamId,
              ownerId: null,
              reporterId: id,
              createdAt: timestamp,
              updatedAt: timestamp,
            },
          ],
          nextCursor: null,
        },
      });
    if (method === 'GET' && path === `/api/v1/tickets/${ticketId}`)
      return route.fulfill({
        json: {
          id: ticketId,
          ticketNumber: 501,
          subject: 'Synthetic laptop setup issue',
          description: 'Synthetic ticket for the Technician role check.',
          category: 'Hardware',
          priority: 'MEDIUM',
          status: ticketStatus,
          version: 1,
          teamId: technicianTeamId,
          ownerId: null,
          reporterId: id,
          createdAt: timestamp,
          updatedAt: timestamp,
          updates: ticketUpdates,
        },
      });
    if (method === 'GET' && path === `/api/v1/tickets/${ticketId}/updates`)
      return route.fulfill({ json: { items: ticketUpdates, nextCursor: null } });
    if (method === 'GET' && path === `/api/v1/tickets/${ticketId}/owner-candidates`)
      return route.fulfill({ json: { items: [] } });
    if (method === 'POST' && path === `/api/v1/tickets/${ticketId}/updates`) {
      const body = route.request().postDataJSON() as {
        body: string;
        visibility: 'PUBLIC' | 'INTERNAL';
      };
      ticketUpdates.unshift({
        id: `synthetic-update-${ticketUpdates.length + 1}`,
        createdAt: timestamp,
        body: body.body,
        visibility: body.visibility,
        authorName: 'Synthetic TECHNICIAN',
      });
      return route.fulfill({ status: 201, json: ticketUpdates[0] });
    }
    if (method === 'PATCH' && path === `/api/v1/tickets/${ticketId}/status`) {
      const body = route.request().postDataJSON() as {
        status: 'OPEN' | 'IN_PROGRESS' | 'COMPLETED';
      };
      ticketStatus = body.status;
      return route.fulfill({ json: { status: ticketStatus } });
    }
    if (method === 'GET' && path === '/api/v1/assets') {
      // Like the API: several statuses are sent as one comma-separated value.
      const statuses = requestUrl.searchParams.get('status')?.split(',') ?? [];
      return route.fulfill({
        json: {
          items:
            statuses.includes('In Store') && (!storeIssued || storeReturned) ? [storeAsset] : [],
          nextCursor: null,
        },
      });
    }
    if (method === 'GET' && path === `/api/v1/assets/${storeAssetId}/photo`)
      return route.fulfill({ json: { dataUrl: null, updatedAt: null } });
    if (method === 'POST' && path === '/api/v1/store/issue') {
      storeIssued = true;
      return route.fulfill({ status: 201, json: { message: 'Asset issued.' } });
    }
    if (method === 'POST' && path === `/api/v1/store/returns/${storeAssignmentId}/receive`) {
      storeReturned = true;
      return route.fulfill({ status: 200, json: { message: 'Return received.' } });
    }
    if (route.request().method() === 'GET' && path === '/api/v1/admin/roles/fields')
      return route.fulfill({ json: { permissions: [], roleAccess: {} } });
    return route.fulfill({
      status: 403,
      json: {
        error: {
          code: 'SYNTHETIC_ROUTE',
          message: 'Synthetic data is not configured for this request.',
        },
      },
    });
  });
}

for (const item of roleCases) {
  test(`${item.role} can open its primary workspace and cannot open user administration`, async ({
    page,
  }) => {
    await useSyntheticRole(page, item.role, item.capabilities);
    await page.goto(item.route);
    await expect(page.getByRole('heading', { name: item.heading, exact: true })).toBeVisible();
    await expect(page.getByText('Access required', { exact: true })).toHaveCount(0);
    if (item.role === 'STORE') {
      const assetSelect = page.getByLabel(/^Asset \(\d+ available\)$/);
      await assetSelect.click();
      await page.getByRole('option', { name: 'IAC-TEST-000072 · Synthetic store laptop' }).click();
      await page.getByLabel('Person', { exact: true }).fill('Synthetic Employee');
      await page.getByRole('option', { name: /Synthetic Employee/ }).click();
      await page.getByPlaceholder('e.g. New joiner laptop').fill('Synthetic issue');
      await page.getByRole('button', { name: 'Issue to staff', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Receive return', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Receive return', exact: true }).click();
      await page.getByLabel('Return to location', { exact: true }).click();
      await page.getByRole('option', { name: 'Synthetic Store', exact: true }).click();
      await page.getByLabel('Note', { exact: true }).fill('Synthetic return');
      await page.getByRole('button', { name: 'Confirm return', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Receive return', exact: true })).toHaveCount(
        0,
      );
    }
    if (item.role === 'AUDITOR') {
      await page.getByLabel('Location', { exact: true }).click();
      await page.getByRole('option', { name: 'Synthetic Store', exact: true }).click();
      await page.getByLabel('Reason', { exact: true }).fill('Synthetic annual stocktake');
      await page.getByRole('button', { name: 'Start cycle', exact: true }).click();
      await page.getByRole('button', { name: 'Found', exact: true }).click();
      await page
        .locator('dialog')
        .getByLabel('Reason', { exact: true })
        .fill('Seen in the synthetic store room');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      const checkedItem = page.getByRole('row').filter({ hasText: 'IAC-TEST-000072' });
      await expect(checkedItem.getByRole('button', { name: 'Found', exact: true })).toHaveCount(0);
      await expect(checkedItem.getByText('Found', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Complete cycle', exact: true }).click();
      await page.getByRole('button', { name: 'Complete cycle', exact: true }).last().click();
      await expect(
        page
          .getByRole('row')
          .filter({ hasText: 'Synthetic Store' })
          .filter({ hasText: 'Synthetic AUDITOR' }),
      ).toContainText('Finished');
    }
    if (item.role === 'FINANCE') {
      await page.getByRole('button', { name: /IAC-FIN-000093/ }).click();
      await page.getByRole('button', { name: 'Approve', exact: true }).click();
      await expect(
        page.getByRole('heading', { name: 'Nothing to review', exact: true }),
      ).toBeVisible();
    }
    if (item.role === 'INSURER') {
      await expect(page.getByText('IAC-INS-000093', { exact: true })).toBeVisible();
      await expect(page.getByText('Synthetic insured laptop', { exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: /Edit|Save|Issue|Approve/ })).toHaveCount(0);
      await page.goto('/assets/new');
      await expect(page.getByText('Access required', { exact: true })).toBeVisible();
    }
    if (item.role === 'PROCUREMENT') {
      await page.getByRole('button', { name: 'Record a purchase', exact: true }).click();
      await page.getByLabel('Purchase code', { exact: true }).fill('SYNTH-PO-1');
      await page.getByLabel('Supplier', { exact: true }).fill('Synthetic supplier');
      const purchaseDate = dayFromToday(-7);
      await pickDate(page, 'Purchase date', purchaseDate);
      await page.getByLabel('Quantity', { exact: true }).fill('3');
      await page.getByLabel('Amount (INR)', { exact: true }).fill('12500');
      const recorded = page.waitForRequest(
        (request) => request.method() === 'POST' && request.url().endsWith('/api/v1/procurement'),
      );
      await page.getByRole('button', { name: 'Record purchase', exact: true }).click();
      expect((await recorded).postDataJSON()).toMatchObject({
        purchaseCode: 'SYNTH-PO-1',
        purchaseDate,
      });
      await expect(page.getByText('SYNTH-PO-1', { exact: true })).toBeVisible();
      await page.goto('/assets/new');
      await expect(page.getByText('Access required', { exact: true })).toBeVisible();
    }
    await page.setViewportSize({ width: 375, height: 812 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(375);
    for (const [route, heading] of item.additionalRoutes ?? []) {
      await page.goto(route);
      await expect(
        page.getByRole('heading', { level: 1, name: heading, exact: true }),
      ).toBeVisible();
      await expect(page.getByText('Access required', { exact: true })).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(375);
      if (item.role === 'EMPLOYEE' && route === '/requests') {
        await page.getByRole('button', { name: 'Add Synthetic laptop', exact: true }).click();
        const neededBy = dayFromToday(7);
        await pickDate(page, 'Needed by (optional)', neededBy);
        await page.getByLabel('Why you need it (optional)').fill('Synthetic equipment request');
        const sent = page.waitForRequest(
          (request) => request.method() === 'POST' && request.url().endsWith('/api/v1/requests'),
        );
        await page.getByRole('button', { name: 'Send request (1)', exact: true }).click();
        expect((await sent).postDataJSON()).toMatchObject({ neededBy });
        await expect(page.getByRole('status')).toContainText(
          'Request #501 sent. You can follow it under My requests.',
        );
      }
      if (item.role === 'TECHNICIAN' && route === '/tickets') {
        await page.getByRole('link', { name: 'View ticket 501' }).click();
        await page.getByRole('button', { name: 'Start progress', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Start progress', exact: true })).toHaveCount(
          0,
        );
        await expect(page.getByRole('button', { name: 'Move to team', exact: true })).toHaveCount(
          0,
        );
        await page.getByLabel('Visibility', { exact: true }).click();
        await page.getByRole('option', { name: /Internal note/ }).click();
        await page.getByLabel('Internal note', { exact: true }).fill('Synthetic diagnostic update');
        await page.getByRole('button', { name: 'Save internal note', exact: true }).click();
        await expect(page.getByText('Synthetic diagnostic update', { exact: true })).toBeVisible();
      }
      if (item.role === 'EMPLOYEE' && route === '/notifications') {
        await expect(page.getByText('Synthetic maintenance notice', { exact: true })).toBeVisible();
        await page.getByRole('button', { name: 'Mark all as read', exact: true }).click();
        await expect(page.getByText('You’re all caught up', { exact: true })).toBeVisible();
      }
      if (item.role === 'EMPLOYEE' && route === '/profile') {
        await page.getByLabel('Name', { exact: true }).fill('Synthetic Employee Updated');
        await page.getByRole('button', { name: 'Save account details', exact: true }).click();
        await expect(page.getByRole('status')).toHaveText('Profile updated.');
      }
    }
    await page.goto('/admin/users');
    await expect(page.getByText('Access required', { exact: true })).toBeVisible();
  });
}

test('Super Admin can open core administration workspaces', async ({ page }) => {
  const capabilities: Action[] = [
    'system.admin',
    'asset.view_all',
    'asset.view_private',
    'asset.create',
    'asset.edit',
    'asset.custody',
    'asset.retire',
    'asset.import',
    'asset.label',
    'asset.photo',
    'asset.finance_edit',
    'asset.edit_finance',
    'asset.change_team',
    'team.manage_members',
    'ticket.work',
    'announcement.send',
    'report.view',
    'store.operations',
    'verification.perform',
    'insurer.view',
    'procurement.view',
    'approvals.act',
    'finance.dashboard_view',
    'depreciation.manage_methods',
  ];
  await useSyntheticRole(page, 'SUPER_ADMIN', capabilities);
  for (const [route, heading] of [
    ['/admin/teams', 'Teams'],
    ['/admin/users', 'People & access'],
    ['/admin/roles', 'Field permissions'],
    ['/admin/audit', 'Audit trail'],
  ]) {
    await page.goto(route);
    await expect(page.getByText('Access required', { exact: true })).toHaveCount(0);
    await expect(page.locator('main')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(375);
  }
});

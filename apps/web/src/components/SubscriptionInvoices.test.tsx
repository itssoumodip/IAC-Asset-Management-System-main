import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import {
  SubscriptionInvoicesPanel,
  invoiceAmountForCoverage,
  invoiceFormPrefill,
  periodLabel,
  type SubscriptionInvoice,
  type SubscriptionInvoiceList,
} from './SubscriptionInvoices';

const invoice = (over: Partial<SubscriptionInvoice>): SubscriptionInvoice => ({
  id: 'inv-1',
  subscriptionId: 'sub-1',
  invoiceId: 'file-1',
  invoiceNumber: null,
  fileName: 'oct.pdf',
  mime: 'application/pdf',
  size: 100,
  amount: 1000,
  currency: 'INR',
  periodStart: '2026-10-01',
  periodEnd: '2026-10-31',
  status: 'APPROVED',
  decisionNote: null,
  decidedBy: 'Finance Person',
  decidedAt: '2026-11-02T10:00:00Z',
  uploadedBy: 'IT Person',
  uploadedAt: '2026-11-01T10:00:00Z',
  version: 2,
  ...over,
});

const list = (over: Partial<SubscriptionInvoiceList> = {}): SubscriptionInvoiceList => ({
  seats: [{ assignmentId: 'seat-1', userId: 'person-1', name: 'Seat Holder' }],
  items: [
    invoice({ id: 'inv-2', fileName: 'nov.pdf', periodStart: '2026-11-01', periodEnd: '2026-11-30', status: 'REJECTED', decisionNote: 'GST number missing', invoiceNumber: 'INV-77' }),
    invoice({}),
  ],
  totals: { yearStart: '2026-04-01', thisYear: [{ currency: 'INR', approved: 1000, waiting: 0 }], allTime: [{ currency: 'INR', approved: 1000, waiting: 0 }] },
  periods: [
    { start: '2026-09-01', end: '2026-09-30', status: 'MISSING', invoiceIds: [] },
    { start: '2026-10-01', end: '2026-10-31', status: 'APPROVED', invoiceIds: ['inv-1'], seatCoverage: { invoiced: 3, total: 3 } },
    { start: '2026-11-01', end: '2026-11-30', status: 'SENT_BACK', invoiceIds: [] },
    { start: '2026-12-01', end: '2026-12-31', status: 'DUE', invoiceIds: [] },
  ],
  billingCycle: 'MONTHLY',
  tracksPeriods: true,
  hasStartDate: true,
  suggestion: { periodStart: '2026-12-01', periodEnd: '2026-12-31', amount: 1000, currency: 'INR' },
  canUpload: true,
  canDecide: false,
  ...over,
});

function render(data: SubscriptionInvoiceList) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(['subscription-invoices', 'sub-1'], data);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SubscriptionInvoicesPanel subscriptionId="sub-1" subscriptionName="DaanVeda" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('subscription invoice panel', () => {
  it('shows the history newest first with status, reason, invoice number, View and Download', () => {
    const html = render(list());
    expect(html).toContain('Invoices · 2');
    expect(html.indexOf('nov.pdf')).toBeLessThan(html.indexOf('oct.pdf'));
    expect(html).toContain('Sent back');
    expect(html).toContain('GST number missing');
    expect(html).toContain('Invoice no. INV-77');
    expect(html).toContain('href="/api/v1/subscription-invoices/inv-1/file"');
    expect(html).toContain('href="/api/v1/subscription-invoices/inv-1/file?download=1"');
    expect(html).toContain('Attached');
  });

  it('shows which assigned seat an invoice covers', () => {
    const html = render(list({ items: [invoice({ seatAssignmentId: 'seat-1', seatUserName: 'Seat Holder' })] }));
    expect(html).toContain('Seat: Seat Holder');
  });

  it('shows totals and marks missing billing periods', () => {
    const html = render(list());
    expect(html).toContain('This financial year');
    expect(html).toContain('All time');
    expect(html).toContain('1 missing');
    expect(html).toContain('· Missing');
    expect(html).toContain('Billing periods (monthly)');
    expect(html).toContain('3/3 seats');
  });

  it('offers Add invoice only to the IT team, and lets missing chips start one', () => {
    expect(render(list())).toContain('Add invoice');
    expect(render(list())).toMatch(/<button[^>]*aria-label="[^"]*Missing. Add invoice"/);
    const auditor = render(list({ canUpload: false, suggestion: null }));
    expect(auditor).not.toContain('>Add invoice<');
    expect(auditor).not.toMatch(/Add invoice"/);
  });

  it('hides totals when amounts are hidden, and asks for a start date when there is none', () => {
    const html = render(list({ totals: null, periods: [], hasStartDate: false }));
    expect(html).not.toContain('This financial year');
    expect(html).toContain('Add a start date');
  });
});

describe('Add invoice prefill', () => {
  const suggestion = { periodStart: '2026-12-01', periodEnd: '2026-12-31', amount: 4999, currency: 'USD' };
  it('starts with the next billing period and the plan amount', () => {
    expect(invoiceFormPrefill(suggestion)).toEqual({ from: '2026-12-01', to: '2026-12-31', amount: '4999', currency: 'USD' });
  });
  it('suggests an even per-seat share while keeping the amount editable', () => {
    expect(invoiceAmountForCoverage(105000, 3, true)).toBe('35000.00');
    expect(invoiceAmountForCoverage(105000, 3, false)).toBe('105000');
    expect(invoiceAmountForCoverage(null, 3, true)).toBe('');
  });
  it('uses a chosen missing period instead', () => {
    expect(invoiceFormPrefill(suggestion, { start: '2026-09-01', end: '2026-09-30' })).toMatchObject({ from: '2026-09-01', to: '2026-09-30' });
  });
  it('is empty without a suggestion', () => {
    expect(invoiceFormPrefill(null)).toEqual({ from: '', to: '', amount: '', currency: 'INR' });
  });
  it('labels monthly periods by month and longer ones as a range', () => {
    expect(periodLabel({ start: '2026-09-01', end: '2026-09-30' }, 'MONTHLY')).toMatch(/Sept?\w* 2026/);
    expect(periodLabel({ start: '2026-04-01', end: '2027-03-31' }, 'YEARLY')).toMatch(/2026 – .*2027/);
  });
});

import { describe, expect, it } from 'vitest';
import { changedFields } from './components/Assets';
import { keyPoints, stepLabel, type ManagementReportData } from './management-report';

const report = (extra: Partial<ManagementReportData> = {}): ManagementReportData => ({
  asOf: '2026-12-22', fy: 2026,
  register: { assets: 10, cost: 1000, bookValue: 500, charge: 100, chargeByYear: [], notIncluded: { count: 0, cost: 0 }, ratesConfirmed: true },
  payments: null, upcoming: { count: 0, items: [] },
  replacement: { steps: [], categories: [] },
  savings: { idle: { days: 90, count: 0, cost: 0 }, leavers: { count: 0, cost: 0 }, seats: { plans: 0, seats: 0, yearly: 0, items: [] } },
  cover: { warranty: 0, amc: 0, insurance: 0 }, ...extra,
});
const inr = (v: number) => `Rs ${v}`;

describe('management report points', () => {
  it('says nothing when all is well', () => expect(keyPoints(report(), inr)).toEqual([]));

  it('puts the most costly point first', () => {
    const points = keyPoints(report({
      replacement: { steps: [{ years: 0, count: 2, cost: 50 }, { years: 1, count: 1, cost: 900 }], categories: [] },
    }), inr);
    expect(points.map((p) => p.text)).toEqual([
      '1 more asset will reach the end of useful life within a year, bought for Rs 900.',
      '2 assets in use are past the end of useful life, bought for Rs 50.',
    ]);
  });

  it('leaves the amount out when the role may not see it', () => {
    const d = report();
    d.savings.idle = { days: 90, count: 3, cost: null };
    expect(keyPoints(d, inr)[0]!.text).toBe('3 assets have been unused in store for over 90 days. Reuse before buying new.');
  });

  it('names the steps', () =>
    expect([0, 1, 2].map(stepLabel)).toEqual(['Life already ended', 'Within 1 year', 'In 1 to 2 years']));
});

describe('asset edit', () => {
  it('sends only what changed, whatever the stored format', () => {
    const before = { description: 'Laptop', purchaseCost: '4000.00', purchaseDate: '2026-01-02T00:00:00.000Z', model: null, amcApplies: false, serialNumber: 'S1' };
    const body = { description: 'Laptop', purchaseCost: 4000, purchaseDate: '2026-01-02', model: null, amcApplies: false, serialNumber: null };
    expect(changedFields(body, before)).toEqual({ serialNumber: null });
  });
});

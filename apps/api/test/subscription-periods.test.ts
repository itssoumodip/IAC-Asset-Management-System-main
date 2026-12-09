import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, billingPeriods, financialYearStart, nextPeriod, MAX_PERIODS } from '../src/subscription-periods';

describe('subscription billing periods', () => {
  it('keeps the day of month, clamping short months', () => {
    assert.equal(addMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonths('2028-01-31', 1), '2028-02-29');
    assert.equal(addMonths('2026-01-31', 2), '2026-03-31');
  });

  it('lists monthly periods up to today, marking ended ones with no invoice as missing', () => {
    const periods = billingPeriods('MONTHLY', '2026-09-15', '2026-12-07', [
      { id: 'a', status: 'APPROVED', periodStart: '2026-09-15', periodEnd: '2026-10-14' },
      { id: 'b', status: 'PENDING', periodStart: '2026-11-15', periodEnd: '2026-12-14' },
    ]);
    assert.deepEqual(
      periods.map((p) => [p.start, p.end, p.status]),
      [
        ['2026-09-15', '2026-10-14', 'APPROVED'],
        ['2026-10-15', '2026-11-14', 'MISSING'],
        ['2026-11-15', '2026-12-14', 'WAITING'],
      ],
    );
  });

  it('marks the current period due, and a period with only a sent-back invoice as sent back', () => {
    const periods = billingPeriods('QUARTERLY', '2026-04-01', '2026-12-07', [
      { id: 'r', status: 'REJECTED', periodStart: '2026-07-01', periodEnd: '2026-09-30' },
    ]);
    assert.deepEqual(periods.map((p) => p.status), ['MISSING', 'SENT_BACK', 'DUE']);
    assert.deepEqual(nextPeriod('QUARTERLY', '2026-04-01', periods), { start: '2026-10-01', end: '2026-12-31' });
  });

  it('suggests the period after the last one when all are covered', () => {
    const periods = billingPeriods('YEARLY', '2025-08-18', '2026-12-07', [
      { id: 'a', status: 'APPROVED', periodStart: '2025-08-18', periodEnd: '2026-08-17' },
      { id: 'b', status: 'APPROVED', periodStart: '2026-08-18', periodEnd: '2027-08-17' },
    ]);
    assert.deepEqual(periods.map((p) => p.status), ['APPROVED', 'APPROVED']);
    assert.deepEqual(nextPeriod('YEARLY', '2025-08-18', periods), { start: '2027-08-18', end: '2028-08-17' });
  });

  it('tracks separate seat invoices until every assigned seat has been approved', () => {
    const invoices = [
      { id: 'seat-a', status: 'APPROVED' as const, periodStart: '2026-03-03', periodEnd: '2027-03-02', seatAssignmentId: 'a' },
      { id: 'seat-b', status: 'PENDING' as const, periodStart: '2026-03-03', periodEnd: '2027-03-02', seatAssignmentId: 'b' },
    ];
    const waiting = billingPeriods('YEARLY', '2026-03-03', '2026-12-09', invoices, ['a', 'b', 'c']);
    assert.equal(waiting[0]!.status, 'WAITING');
    assert.deepEqual(waiting[0]!.seatCoverage, { invoiced: 2, total: 3 });

    const approved = billingPeriods(
      'YEARLY', '2026-03-03', '2026-12-09',
      [...invoices.map((invoice) => ({ ...invoice, status: 'APPROVED' as const })),
        { id: 'seat-c', status: 'APPROVED', periodStart: '2026-03-03', periodEnd: '2027-03-02', seatAssignmentId: 'c' }],
      ['a', 'b', 'c'],
    );
    assert.equal(approved[0]!.status, 'APPROVED');
    assert.deepEqual(approved[0]!.seatCoverage, { invoiced: 3, total: 3 });
  });

  it('has no periods for one-time or free plans, without a start date, or before the start', () => {
    assert.deepEqual(billingPeriods('ONE_TIME', '2026-01-01', '2026-12-07', []), []);
    assert.deepEqual(billingPeriods('MONTHLY', null, '2026-12-07', []), []);
    assert.deepEqual(billingPeriods('MONTHLY', '2027-01-01', '2026-12-07', []), []);
  });

  it('keeps only the most recent periods', () => {
    const periods = billingPeriods('MONTHLY', '2015-01-01', '2026-12-07', []);
    assert.equal(periods.length, MAX_PERIODS);
    assert.equal(periods[periods.length - 1]!.start, '2026-12-01');
  });

  it('finds the Indian financial year start', () => {
    assert.equal(financialYearStart('2026-12-07'), '2026-04-01');
    assert.equal(financialYearStart('2027-03-31'), '2026-04-01');
    assert.equal(financialYearStart('2027-04-01'), '2027-04-01');
  });
});

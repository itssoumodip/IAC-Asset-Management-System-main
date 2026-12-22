import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chargeDates, forecast, unusedSeats, type PlanRow } from '../src/management-report';

const plan = (extra: Partial<PlanRow>): PlanRow => ({
  id: 'p', name: 'Plan', cycle: 'MONTHLY', cost: 100, currency: 'INR', renewalDate: '2026-12-31',
  autoRenew: true, audience: 'PEOPLE', seatsTotal: null, seatsUsed: 0, ...extra,
});

describe('management report figures', () => {
  it('keeps the day of the month when a plan renews on the 31st', () => {
    assert.deepEqual(chargeDates('MONTHLY', '2026-12-31', '2026-12-22', '2027-05-01'),
      ['2026-12-31', '2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30']);
  });

  it('rolls a passed renewal date forward and keeps a future one', () => {
    assert.deepEqual(chargeDates('YEARLY', '2024-02-29', '2026-12-22', '2027-12-01'), ['2027-02-28']);
    assert.deepEqual(chargeDates('YEARLY', '2028-01-10', '2026-12-22', '2027-12-01'), []);
    assert.deepEqual(chargeDates('YEARLY', '2026-12-22', '2026-12-22', '2027-12-01'), ['2026-12-22'], 'due today counts');
    assert.deepEqual(chargeDates('YEARLY', '2025-12-21', '2026-12-22', '2027-12-01'), [], 'the next one is after the period');
  });

  it('has no charge dates for one-time plans or plans without a date', () => {
    assert.deepEqual(chargeDates('ONE_TIME', '2027-01-01', '2026-12-22', '2027-12-01'), []);
    assert.deepEqual(chargeDates('MONTHLY', null, '2026-12-22', '2027-12-01'), []);
  });

  it('adds up 12 months in rupees and says what it left out', () => {
    const result = forecast([
      plan({}),
      plan({ cycle: 'YEARLY', cost: 10, currency: 'USD', renewalDate: '2027-03-05' }),
      plan({ cycle: 'QUARTERLY', cost: 50, renewalDate: null }),
      plan({ cost: null }),
      plan({ currency: 'XYZ' }),
      plan({ cycle: 'ONE_TIME', cost: 9999 }),
    ], '2026-12-22', { INR: 1, USD: 80 });
    assert.equal(result.months.length, 12);
    assert.equal(result.months[0]!.month, '2026-12-01');
    assert.equal(result.months[0]!.cost, 100);
    assert.equal(result.months[3]!.cost, 900);
    assert.equal(result.total, 12 * 100 + 800);
    assert.deepEqual(result.undated, { count: 1, yearly: 200 });
    assert.deepEqual([result.unconverted, result.noCost], [1, 1]);
  });

  it('counts unused seats only on plans given to named people', () => {
    const result = unusedSeats([
      plan({ id: 'a', seatsTotal: 10, seatsUsed: 7, cost: 1000 }),
      plan({ id: 'b', seatsTotal: 5, seatsUsed: 5 }),
      plan({ id: 'c', seatsTotal: 5, seatsUsed: 0, audience: 'EVERYONE' }),
      plan({ id: 'd' }),
    ], { INR: 1 });
    assert.deepEqual([result.plans, result.seats, result.yearly], [1, 3, 3600]);
    assert.equal(result.items[0]!.id, 'a');
  });
});

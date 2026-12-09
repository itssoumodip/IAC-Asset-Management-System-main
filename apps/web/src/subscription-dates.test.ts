import { describe, expect, it } from 'vitest';
import { addBillingMonths } from './subscription-dates';

describe('addBillingMonths', () => {
  it('clamps to the last day of shorter months', () => {
    expect(addBillingMonths('2025-01-31', 1)).toBe('2025-02-28');
    expect(addBillingMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addBillingMonths('2025-01-31', 3)).toBe('2025-04-30');
  });

  it('keeps the day when the target month has it', () => {
    expect(addBillingMonths('2025-03-15', 12)).toBe('2026-03-15');
  });

  it('rejects invalid dates and invalid month counts', () => {
    expect(addBillingMonths('2025-02-30', 1)).toBeNull();
    expect(addBillingMonths('not-a-date', 1)).toBeNull();
    expect(addBillingMonths('2025-01-01', 0)).toBeNull();
  });
});

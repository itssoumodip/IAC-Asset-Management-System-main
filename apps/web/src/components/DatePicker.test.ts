import { describe, expect, it } from 'vitest';
import { monthGrid, parseIsoDate, toIsoDate } from './DatePicker';

describe('DatePicker dates', () => {
  it('reads and writes YYYY-MM-DD without a time-zone shift', () => {
    const d = parseIsoDate('2026-12-21');
    expect(d?.getFullYear()).toBe(2026);
    expect(d?.getMonth()).toBe(11);
    expect(d?.getDate()).toBe(21);
    expect(toIsoDate(d!)).toBe('2026-12-21');
    expect(parseIsoDate('2026-12-21T10:00:00Z') && toIsoDate(parseIsoDate('2026-12-21T10:00:00Z')!)).toBe('2026-12-21');
  });

  it('rejects empty and impossible dates', () => {
    expect(parseIsoDate('')).toBeNull();
    expect(parseIsoDate(undefined)).toBeNull();
    expect(parseIsoDate('2026-02-30')).toBeNull();
    expect(parseIsoDate('21-12-2026')).toBeNull();
  });

  it('shows six Sunday-first weeks that include the whole month', () => {
    const days = monthGrid(2026, 11); // December 2026 starts on a Tuesday
    expect(days).toHaveLength(42);
    expect(days[0].getDay()).toBe(0);
    expect(toIsoDate(days[0])).toBe('2026-11-29');
    expect(days.filter((d) => d.getMonth() === 11)).toHaveLength(31);
  });
});

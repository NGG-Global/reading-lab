import { describe, expect, it } from 'vitest';
import { addDays, diffInDays, isIsoDate, startOfWeek, toIsoDate } from '../utils/dates';

describe('dates', () => {
  it('adds and subtracts days across month and year boundaries', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('computes the signed difference in days', () => {
    expect(diffInDays('2026-12-01', '2026-12-18')).toBe(17);
    expect(diffInDays('2026-12-18', '2026-12-01')).toBe(-17);
  });

  it('treats Sunday as the first day of the week', () => {
    // 2026-12-18 הוא יום שישי; יום ראשון של אותו שבוע הוא 2026-12-13.
    expect(startOfWeek('2026-12-18')).toBe('2026-12-13');
    expect(startOfWeek('2026-12-13')).toBe('2026-12-13');
    expect(startOfWeek('2026-12-19')).toBe('2026-12-13');
  });

  it('formats a local date as ISO', () => {
    expect(toIsoDate(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it('validates ISO dates', () => {
    expect(isIsoDate('2026-12-18')).toBe(true);
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('18.12.2026')).toBe(false);
  });

  it('rejects malformed input', () => {
    expect(() => addDays('not-a-date', 1)).toThrow(RangeError);
  });
});

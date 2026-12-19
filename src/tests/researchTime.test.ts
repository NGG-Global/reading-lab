import { describe, expect, it } from 'vitest';
import {
  compareRecordedAt,
  recordedAtInstant,
  researchLocalTime,
  RESEARCH_TIME_ZONE,
} from '../utils/researchTime';

/*
 * מועד תחילת ההקלטה: נשמר כפי שהתקבל מ-Pupil Cloud, והתאריך והשעה המקומיים נגזרים
 * בשעון ישראל. אותם מקרים נבדקים גם בצד השרת (sharedModules.test.ts).
 */
describe('research time', () => {
  it('uses the Asia/Jerusalem time zone', () => {
    expect(RESEARCH_TIME_ZONE).toBe('Asia/Jerusalem');
  });

  it.each([
    // חורף: UTC+2
    ['2026-03-10T08:15:30Z', '2026-03-10', '10:15:30'],
    // קיץ: UTC+3, לאחר המעבר לשעון קיץ (27 במרץ 2026)
    ['2026-03-28T08:15:30Z', '2026-03-28', '11:15:30'],
    // אחרי חצות בשעון ישראל: התאריך המקומי הוא היום הבא
    ['2026-03-27T21:59:59.123456789Z', '2026-03-28', '00:59:59'],
    ['2026-12-01T22:30:00Z', '2026-12-02', '00:30:00'],
    // היסט מפורש
    ['2026-03-10T10:15:30+02:00', '2026-03-10', '10:15:30'],
  ])('derives the local date and time of %s', (recordedAt, date, time) => {
    expect(researchLocalTime(recordedAt)).toEqual({ date, time });
  });

  it('keeps the instant to the millisecond, truncating finer fractions', () => {
    expect(recordedAtInstant('2026-03-10T08:15:30.123456789Z')).toBe(Date.UTC(2026, 2, 10, 8, 15, 30, 123));
    expect(recordedAtInstant('2026-03-10T08:15:30.9Z')).toBe(Date.UTC(2026, 2, 10, 8, 15, 30, 900));
  });

  it.each([
    '2026-03-10',
    '2026-03-10T08:15:30',
    '2026-03-10 08:15:30Z',
    '2026-02-30T08:00:00Z',
    '2026-04-31T08:00:00Z',
    '2026-03-10T24:00:00Z',
    '2026-03-10T08:60:00Z',
    '2026-03-10T08:15:30.1234567890Z',
    '1999-12-31T23:00:00Z',
    'not a date',
  ])('rejects %s instead of guessing', (value) => {
    expect(recordedAtInstant(value)).toBeNull();
    expect(researchLocalTime(value)).toBeNull();
  });

  it('accepts 29 February in a leap year only', () => {
    expect(researchLocalTime('2028-02-29T08:00:00Z')).toEqual({ date: '2028-02-29', time: '10:00:00' });
    expect(researchLocalTime('2026-02-29T08:00:00Z')).toBeNull();
  });

  it('orders start times chronologically, unknown last', () => {
    const values = [null, '2026-03-10T10:20:00+02:00', '2026-03-10T08:15:30Z', 'invalid'];
    expect([...values].sort(compareRecordedAt)).toEqual([
      '2026-03-10T08:15:30Z',
      '2026-03-10T10:20:00+02:00',
      null,
      'invalid',
    ]);
  });
});

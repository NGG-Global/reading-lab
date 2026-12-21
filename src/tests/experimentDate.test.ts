import { describe, expect, it } from 'vitest';
import { buildExperimentDates, deriveExperimentDate } from '../services/experimentDate';
import { datasetOf, recording, session } from './fixtures';

describe('deriveExperimentDate', () => {
  it('takes the local date of the earliest recording, in Israel time', () => {
    const experiment = session('S-1', 'P-1', { experimentDate: null });
    const result = deriveExperimentDate(experiment, [
      // 22:30 UTC on 30 November is already 1 December in Jerusalem.
      recording('R-2', 'S-1', null, { recordedAt: '2026-11-30T22:30:00Z' }),
      recording('R-1', 'S-1', null, { recordedAt: '2026-12-01T10:15:00+02:00' }),
    ]);
    expect(result).toEqual({
      date: '2026-12-01',
      source: 'recording',
      recordingDates: ['2026-12-01'],
      storedDate: null,
      storedDiffers: false,
    });
  });

  it('lists every recording date once, sorted, and uses the earliest', () => {
    const experiment = session('S-1', 'P-1', { experimentDate: '2026-12-03' });
    const result = deriveExperimentDate(experiment, [
      recording('R-3', 'S-1', null, { recordedAt: '2026-12-03T09:00:00+02:00' }),
      recording('R-1', 'S-1', null, { recordedAt: '2026-12-01T09:00:00+02:00' }),
      recording('R-2', 'S-1', null, { recordedAt: '2026-12-03T11:00:00+02:00' }),
    ]);
    expect(result.recordingDates).toEqual(['2026-12-01', '2026-12-03']);
    expect(result.date).toBe('2026-12-01');
    // The stored date is kept as it was and reported, never overwritten.
    expect(result.storedDate).toBe('2026-12-03');
    expect(result.storedDiffers).toBe(true);
  });

  it('ignores recordings of other sessions and recordings without a known start', () => {
    const experiment = session('S-1', 'P-1', { experimentDate: null });
    const result = deriveExperimentDate(experiment, [
      recording('R-1', 'S-2', null, { recordedAt: '2026-12-01T09:00:00+02:00' }),
      recording('R-2', 'S-1', null, { recordedAt: null }),
    ]);
    expect(result).toEqual({
      date: null,
      source: 'none',
      recordingDates: [],
      storedDate: null,
      storedDiffers: false,
    });
  });

  it('shows a stored date only while no recording with a known start is linked', () => {
    const experiment = session('S-1', 'P-1', { experimentDate: '2026-11-20' });
    expect(deriveExperimentDate(experiment, [])).toEqual({
      date: '2026-11-20',
      source: 'stored',
      recordingDates: [],
      storedDate: '2026-11-20',
      storedDiffers: false,
    });
    const same = deriveExperimentDate(experiment, [
      recording('R-1', 'S-1', null, { recordedAt: '2026-11-20T12:00:00+02:00' }),
    ]);
    expect(same).toMatchObject({ source: 'recording', date: '2026-11-20', storedDiffers: false });
  });
});

describe('buildExperimentDates', () => {
  it('derives a date for every session, with or without recordings', () => {
    const dataset = datasetOf({
      sessions: [
        session('S-1', 'P-1', { experimentDate: null }),
        session('S-2', 'P-2', { experimentDate: '2026-12-05' }),
        session('S-3', 'P-3', { experimentDate: null }),
      ],
      recordings: [
        recording('R-1', 'S-1', null, { recordedAt: '2026-12-02T08:00:00+02:00' }),
        recording('R-2', 'S-2', null, { recordedAt: '2026-12-04T08:00:00+02:00' }),
      ],
    });
    const dates = buildExperimentDates(dataset);
    expect([...dates.entries()].map(([id, value]) => [id, value.date, value.source])).toEqual([
      ['S-1', '2026-12-02', 'recording'],
      ['S-2', '2026-12-04', 'recording'],
      ['S-3', null, 'none'],
    ]);
    expect(dates.get('S-2')?.storedDiffers).toBe(true);
  });
});

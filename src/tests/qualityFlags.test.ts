import { describe, expect, it } from 'vitest';
import migration from '../../supabase/migrations/0005_recording_quality_flags.sql?raw';
import { buildBackupExport, parseBackup } from '../services/backup';
import { QUALITY_FLAGS } from '../services/recordingEditing';
import { QUALITY_FLAG_LABELS } from '../utils/labels';
import { child, conditionsFor, datasetOf, recording, session } from './fixtures';

describe('structured quality flags', () => {
  it('lists every flag once, each with a Hebrew label', () => {
    expect(new Set(QUALITY_FLAGS).size).toBe(QUALITY_FLAGS.length);
    expect([...QUALITY_FLAGS].sort()).toEqual(Object.keys(QUALITY_FLAG_LABELS).sort());
    for (const flag of [
      'short_duration',
      'glasses_removed',
      'book_partially_visible',
      'tracking_interrupted',
      'incomplete_reading',
      'manual_review_required',
    ] as const) {
      expect(QUALITY_FLAGS).toContain(flag);
    }
  });

  it('is accepted by the database constraint of migration 0005', () => {
    for (const flag of QUALITY_FLAGS) expect(migration).toContain(`'${flag}'`);
  });

  it('survives a backup and restore', () => {
    const dataset = datasetOf({
      participants: [child('RL-C-001')],
      sessions: [session('S-1', 'RL-C-001')],
      conditions: conditionsFor('S-1', 'A'),
      recordings: [recording('R-1', 'S-1', 'S-1:hebrew', { qualityFlags: [...QUALITY_FLAGS] })],
    });
    const restored = parseBackup(buildBackupExport(dataset, new Date('2026-12-18T10:00:00Z')).content);
    expect(restored.ok && restored.dataset.recordings[0]?.qualityFlags).toEqual(QUALITY_FLAGS);
  });
});

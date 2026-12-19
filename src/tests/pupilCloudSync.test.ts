import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PupilCloudRecordingCandidate, StudyDataset, SyncDecision } from '../models';
import {
  InMemoryStudyRepository,
  MockPupilCloudGateway,
  NotConfiguredPupilCloudGateway,
  PupilCloudError,
  toPupilCloudFailure,
} from '../repositories';
import { generateDemoDataset } from '../services/demoData';
import { buildDemoCloudListing } from '../services/pupilCloudDemoListing';
import {
  buildSyncChanges,
  buildSyncPreview,
  cloudIdKey,
  countByCategory,
  countCloudLinks,
  isApprovable,
  listApprovedKeys,
} from '../services/pupilCloudSync';
import { child, conditionsFor, datasetOf, recording, session } from './fixtures';

/*
 * מחקר בדוי: תאומים 007A ו-007B, ילד 012, ילד 020 בארכיון.
 * למפגש של 012 יש הקלטה מקושרת בתנאי הכתב המומצא, והפניה ללא מזהה ענן בתנאי העברית.
 */
function buildDataset(): StudyDataset {
  return datasetOf({
    participants: [
      child('RL-C-001', { code: '007A' }),
      child('RL-C-002', { code: '007B' }),
      child('RL-C-003', { code: '012' }),
      child('RL-C-004', { code: '020', archivedOn: '2026-12-10' }),
    ],
    sessions: [
      session('S-1', 'RL-C-001', { experimentDate: '2026-12-01' }),
      session('S-2', 'RL-C-002', { experimentDate: '2026-12-01' }),
      session('S-3', 'RL-C-003', { experimentDate: '2026-12-05' }),
      session('S-4', 'RL-C-003', { sequence: 2, experimentDate: '2026-12-09' }),
      session('S-5', 'RL-C-003', { sequence: 3, experimentDate: '2026-12-09' }),
      session('S-6', 'RL-C-004', { experimentDate: '2026-12-02' }),
    ],
    conditions: [
      ...conditionsFor('S-1', 'A'),
      ...conditionsFor('S-2', 'A'),
      ...conditionsFor('S-3', 'A'),
      ...conditionsFor('S-6', 'A'),
    ],
    recordings: [
      recording('R-1', 'S-3', 'S-3:fictional_script', { pupilCloudId: 'cloud-linked', durationSeconds: 300 }),
      recording('R-2', 'S-3', 'S-3:hebrew', { durationSeconds: 410 }),
    ],
  });
}

function candidate(overrides: Partial<PupilCloudRecordingCandidate>): PupilCloudRecordingCandidate {
  return {
    cloudId: 'cloud-new',
    participantLabel: '007A',
    recordedOn: '2026-12-01',
    conditionType: 'english',
    durationSeconds: 250,
    ...overrides,
  };
}

function classify(...candidates: PupilCloudRecordingCandidate[]) {
  return buildSyncPreview(buildDataset(), candidates);
}

describe('buildSyncPreview', () => {
  it('matches a recording only on an exact participant code, session date and condition', () => {
    const [item] = classify(candidate({}));
    expect(item).toMatchObject({
      category: 'new',
      reasons: ['exact_match'],
      match: { childId: 'RL-C-001', participantCode: '007A', sessionId: 'S-1', conditionId: 'S-1:english' },
    });
    expect(item && isApprovable(item)).toBe(true);
  });

  it('preserves a twin suffix and never matches the other twin', () => {
    const [first, second] = classify(
      candidate({ cloudId: 'a', participantLabel: '007A' }),
      candidate({ cloudId: 'b', participantLabel: '007B' }),
    );
    expect(first?.match?.participantCode).toBe('007A');
    expect(second?.match?.participantCode).toBe('007B');
  });

  it('marks a code without its twin suffix as ambiguous, listing both twins', () => {
    const [item] = classify(candidate({ participantLabel: '007' }));
    expect(item).toMatchObject({
      category: 'ambiguous',
      reasons: ['twin_suffix_missing'],
      possibleCodes: ['007A', '007B'],
      match: null,
    });
    expect(item && isApprovable(item)).toBe(false);
  });

  it('marks codes that differ by case or by leading zeros as ambiguous', () => {
    const [byCase, byZeros] = classify(
      candidate({ cloudId: 'a', participantLabel: '007a' }),
      candidate({ cloudId: 'b', participantLabel: '12', recordedOn: '2026-12-05' }),
    );
    expect(byCase).toMatchObject({
      category: 'ambiguous',
      reasons: ['code_differs_by_case'],
      possibleCodes: ['007A'],
    });
    expect(byZeros).toMatchObject({
      category: 'ambiguous',
      reasons: ['code_differs_by_leading_zeros'],
      possibleCodes: ['012'],
    });
  });

  it('reports an unknown, empty or archived participant as unmatched', () => {
    const items = classify(
      candidate({ cloudId: 'a', participantLabel: '999' }),
      candidate({ cloudId: 'b', participantLabel: null }),
      candidate({ cloudId: 'c', participantLabel: '020', recordedOn: '2026-12-02' }),
    );
    expect(items.map((item) => [item.category, item.reasons])).toEqual([
      ['unmatched_participant', ['participant_not_found']],
      ['unmatched_participant', ['participant_label_missing']],
      ['unmatched_participant', ['participant_not_found']],
    ]);
  });

  it('does not guess a session or a condition', () => {
    const items = classify(
      candidate({ cloudId: 'a', recordedOn: null }),
      candidate({ cloudId: 'b', recordedOn: '2026-11-01' }),
      candidate({ cloudId: 'c', participantLabel: '012', recordedOn: '2026-12-09' }),
      candidate({ cloudId: 'd', conditionType: null }),
      candidate({ cloudId: 'e', participantLabel: '012', recordedOn: '2026-12-05', conditionType: null }),
    );
    expect(items.map((item) => [item.category, item.reasons[0]])).toEqual([
      ['ambiguous', 'recording_date_missing'],
      ['ambiguous', 'no_session_on_date'],
      ['ambiguous', 'several_sessions_on_date'],
      ['ambiguous', 'condition_not_tagged'],
      ['ambiguous', 'condition_not_tagged'],
    ]);
  });

  it('recognises a recording that is already linked, and flags differing metadata', () => {
    const linked = { cloudId: 'cloud-linked', participantLabel: '012', recordedOn: '2026-12-05' };
    const [same, conflict] = classify(
      candidate({ ...linked, conditionType: 'fictional_script', durationSeconds: 300.4 }),
      candidate({ ...linked, conditionType: 'hebrew', durationSeconds: 342, participantLabel: '012A' }),
    );
    expect(same).toMatchObject({ category: 'linked', existingRecordingId: 'R-1' });
    // אותו מזהה פעמיים ברשימה: הפריט השני הוא כפילות, לא סתירה.
    expect(conflict).toMatchObject({ category: 'duplicate', reasons: ['repeated_in_listing'] });

    const [onlyConflict] = classify(
      candidate({ ...linked, conditionType: 'hebrew', durationSeconds: 342, participantLabel: '012A' }),
    );
    expect(onlyConflict).toMatchObject({
      category: 'metadata_conflict',
      reasons: ['participant_differs', 'condition_differs', 'duration_differs'],
      existingRecordingId: 'R-1',
    });
  });

  it('compares cloud identifiers without regard to letter case, like migration 0006', () => {
    const linked = { participantLabel: '012', recordedOn: '2026-12-05', conditionType: 'fictional_script' as const };
    const [upper, repeatedLower] = classify(
      candidate({ ...linked, cloudId: 'CLOUD-LINKED', durationSeconds: 300 }),
      candidate({ ...linked, cloudId: 'cloud-Linked', durationSeconds: 300 }),
    );
    expect(upper).toMatchObject({ category: 'linked', existingRecordingId: 'R-1' });
    expect(repeatedLower).toMatchObject({ category: 'duplicate', reasons: ['repeated_in_listing'] });
    expect(cloudIdKey('AbC-1')).toBe('abc-1');
  });

  it('detects a probable duplicate of a reference recorded without a cloud identifier', () => {
    const [item] = classify(
      candidate({ participantLabel: '012', recordedOn: '2026-12-05', conditionType: 'hebrew', durationSeconds: 410 }),
    );
    expect(item).toMatchObject({
      category: 'duplicate',
      reasons: ['matches_existing_recording'],
      existingRecordingId: 'R-2',
    });
  });

  it('allows a further recording of a condition that already has one, and says so', () => {
    const [item] = classify(
      candidate({ participantLabel: '012', recordedOn: '2026-12-05', conditionType: 'hebrew', durationSeconds: 95 }),
    );
    expect(item).toMatchObject({
      category: 'new',
      reasons: ['exact_match', 'condition_has_other_recordings'],
    });
  });
});

describe('buildSyncChanges', () => {
  const candidates = [
    candidate({ cloudId: 'cloud-a' }),
    candidate({ cloudId: 'cloud-b', participantLabel: '007B' }),
    candidate({ cloudId: 'cloud-c', participantLabel: '007' }),
  ];

  function decide(entries: [number, SyncDecision][]) {
    const preview = buildSyncPreview(buildDataset(), candidates);
    const decisions = new Map(
      entries.map(([index, decision]) => [preview[index]?.key ?? '', decision] as const),
    );
    return listApprovedKeys(preview, decisions);
  }

  it('creates references only for the items approved individually', () => {
    const approved = decide([
      [0, 'approved'],
      [1, 'rejected'],
    ]);
    const plan = buildSyncChanges(buildDataset(), candidates, approved);
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.cloudIds).toEqual(['cloud-a']);
    expect(plan.changes).toEqual({
      recordings: [
        {
          id: 'RL-R-0001',
          pupilCloudId: 'cloud-a',
          sessionId: 'S-1',
          conditionId: 'S-1:english',
          durationSeconds: 250,
          availability: 'available',
          qualityReview: 'not_reviewed',
          mapping: 'not_started',
          aoiAnnotation: 'not_started',
          qualityFlags: [],
        },
      ],
    });
    // אין עדכון של רשומה קיימת.
    expect(plan.changes.expectedVersions).toBeUndefined();
  });

  it('never approves an ambiguous item, even when asked to', () => {
    expect(decide([[2, 'approved']])).toEqual([]);
    const preview = buildSyncPreview(buildDataset(), candidates);
    const ambiguousKey = preview[2]?.key ?? '';
    expect(buildSyncChanges(buildDataset(), candidates, [ambiguousKey])).toEqual({
      ok: false,
      reason: 'preview_outdated',
    });
  });

  it('saves nothing when nothing was approved', () => {
    expect(buildSyncChanges(buildDataset(), candidates, [])).toEqual({
      ok: false,
      reason: 'nothing_approved',
    });
  });

  it('saves nothing when an approved item was linked in the meantime', () => {
    const approved = decide([[0, 'approved']]);
    const changed = buildDataset();
    changed.recordings.push(recording('R-9', 'S-1', 'S-1:english', { pupilCloudId: 'cloud-a' }));
    expect(buildSyncChanges(changed, candidates, approved)).toEqual({
      ok: false,
      reason: 'preview_outdated',
    });
  });
});

describe('countCloudLinks', () => {
  it('counts linked and unlinked references, without archived participants', () => {
    expect(countCloudLinks(buildDataset())).toEqual({ linked: 1, unlinked: 1 });
  });
});

describe('buildDemoCloudListing', () => {
  const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });

  it('produces an example of every preview category from the demo data, deterministically', () => {
    const listing = buildDemoCloudListing(dataset);
    expect(buildDemoCloudListing(dataset)).toEqual(listing);
    const counts = countByCategory(buildSyncPreview(dataset, listing));
    for (const count of Object.values(counts)) expect(count).toBeGreaterThan(0);
    // מזהים סינתטיים בלבד.
    expect(listing.every((item) => item.cloudId.startsWith('demo-'))).toBe(true);
  });

  it('is empty when there is no data', () => {
    expect(buildDemoCloudListing(datasetOf())).toEqual([]);
  });
});

describe('Pupil Cloud gateways', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports the not-configured state without sending any request', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const gateway = new NotConfiguredPupilCloudGateway();
    expect(gateway.mode).toBe('live');
    await expect(gateway.getStatus()).resolves.toMatchObject({ connection: 'not_configured' });
    await expect(gateway.checkConnection()).resolves.toMatchObject({ connection: 'not_configured' });
    await expect(gateway.listRecordings()).rejects.toMatchObject({ reason: 'not_configured' });
    await expect(gateway.recordSynchronization([])).rejects.toBeInstanceOf(PupilCloudError);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('simulates in demo mode and never reports a connection', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const dataset = generateDemoDataset({ referenceDate: '2026-12-18' });
    const gateway = new MockPupilCloudGateway(new InMemoryStudyRepository(dataset), buildDemoCloudListing);
    expect(gateway.mode).toBe('demo');

    const checked = await gateway.checkConnection();
    expect(checked.connection).toBe('simulated');
    expect(checked.checkedAt).not.toBeNull();
    expect(await gateway.listRecordings()).toEqual(buildDemoCloudListing(dataset));

    expect((await gateway.getStatus()).lastSyncedAt).toBeNull();
    await gateway.recordSynchronization(['demo-cloud-0001']);
    expect((await gateway.getStatus()).lastSyncedAt).not.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('can simulate an unavailable service for tests', async () => {
    const gateway = new MockPupilCloudGateway(new InMemoryStudyRepository(null), buildDemoCloudListing);
    gateway.failNext('unavailable');
    await expect(gateway.listRecordings()).rejects.toMatchObject({ reason: 'unavailable' });
    await expect(gateway.listRecordings()).resolves.toEqual([]);
  });

  it('classifies unknown errors without quoting them', () => {
    expect(toPupilCloudFailure(new PupilCloudError('unauthorized'))).toBe('unauthorized');
    expect(toPupilCloudFailure(new TypeError('Failed to fetch'))).toBe('unavailable');
    expect(toPupilCloudFailure(new Error('anything'))).toBe('failed');
  });
});

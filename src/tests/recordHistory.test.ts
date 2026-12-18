import { describe, expect, it, vi } from 'vitest';
import { InMemoryStudyRepository } from '../repositories';
import {
  SupabaseStudyRepository,
  type StudyAccessScope,
} from '../repositories/SupabaseStudyRepository';
import { AUDIT_COLUMNS } from '../repositories/supabaseRows';
import { buildQualityReviewChanges, createQualityReviewDraft } from '../services/recordingEditing';
import { planWriteOperations, withExpectedVersions } from '../services/writePlan';
import { createFakeSupabase, failure, tableResponder } from './fakeSupabase';
import { child, conditionsFor, datasetOf, recording, session } from './fixtures';

function demoRepository() {
  return new InMemoryStudyRepository(
    datasetOf({
      participants: [child('RL-C-001', { code: '007A' })],
      sessions: [session('S-1', 'RL-C-001')],
      conditions: conditionsFor('S-1', 'A'),
      recordings: [recording('R-1', 'S-1', 'S-1:hebrew')],
    }),
  );
}

describe('InMemoryStudyRepository.getRecordHistory', () => {
  it('records creation, the changed fields of each update, and archiving, newest first', async () => {
    const repository = demoRepository();
    const before = await repository.getSnapshot();
    const original = before?.dataset.recordings[0];
    if (!original || !before) throw new Error('missing fixture');

    const draft = { ...createQualityReviewDraft(original), qualityReview: 'approved' as const };
    await repository.save(
      planWriteOperations(
        withExpectedVersions(buildQualityReviewChanges(original, draft), { 'R-1': before.versions['R-1'] ?? 0 }),
      ),
    );
    await repository.save(
      planWriteOperations({ recordings: [recording('R-2', 'S-1', 'S-1:english')] }),
    );
    const afterUpdate = await repository.getSnapshot();
    await repository.save(
      planWriteOperations({
        removedRecordingIds: ['R-1'],
        expectedVersions: { 'R-1': afterUpdate?.versions['R-1'] ?? 0 },
      }),
    );

    const history = await repository.getRecordHistory('recording', 'R-1');
    expect(history).toMatchObject({ status: 'available', source: 'session' });
    if (history.status !== 'available') return;
    expect(history.entries.map((entry) => [entry.action, entry.fields])).toEqual([
      ['archive', []],
      ['update', ['qualityReview']],
    ]);
    // אין שם או קוד של מבצע/ת בנתונים המקומיים.
    expect(history.entries.every((entry) => entry.actor === null)).toBe(true);

    const created = await repository.getRecordHistory('recording', 'R-2');
    expect(created.status === 'available' && created.entries.map((entry) => entry.action)).toEqual([
      'insert',
    ]);
  });

  it('starts empty, and forgets the history when the data is replaced', async () => {
    const repository = demoRepository();
    expect(await repository.getRecordHistory('recording', 'R-1')).toEqual({
      status: 'available',
      source: 'session',
      entries: [],
    });
    await repository.save(planWriteOperations({ recordings: [recording('R-2', 'S-1', null)] }));
    await repository.replaceDataset(datasetOf());
    expect(await repository.getRecordHistory('recording', 'R-2')).toMatchObject({ entries: [] });
  });
});

const STUDY_ID = 'study-1';
const RECORD_ID = '00000000-0000-4000-8000-000000000031';

function auditTables() {
  const inStudy = { study_id: STUDY_ID, entity_type: 'recordings', record_id: RECORD_ID };
  return {
    audit_log: [
      { id: 'a1', ...inStudy, occurred_at: '2026-12-01T09:00:00Z', actor_id: 'user-1', action: 'insert', changed_columns: null, record_version: 1 },
      {
        id: 'a2',
        ...inStudy,
        occurred_at: '2026-12-03T10:00:00Z',
        actor_id: 'user-2',
        action: 'update',
        changed_columns: ['quality_review', 'quality_flags', 'version', 'updated_at', 'updated_by'],
        record_version: 2,
      },
      { id: 'a3', ...inStudy, occurred_at: '2026-12-04T10:00:00Z', actor_id: 'user-9', action: 'archive', changed_columns: ['archived_at'], record_version: 3 },
      { id: 'a4', ...inStudy, occurred_at: '2026-12-05T10:00:00Z', actor_id: null, action: 'delete', changed_columns: null, record_version: null },
      { id: 'a5', ...inStudy, record_id: 'another', occurred_at: '2026-12-06T10:00:00Z', actor_id: 'user-1', action: 'update', changed_columns: ['mapping_status'], record_version: 4 },
    ],
    study_members: [
      { id: 'member-01', study_id: STUDY_ID, user_id: 'user-1', researcher_code: 'RA-01' },
      { id: 'member-02', study_id: STUDY_ID, user_id: 'user-2', researcher_code: 'RA-02' },
    ],
  };
}

function supabaseRepository(role: StudyAccessScope['role'], respond = tableResponder(auditTables())) {
  const fake = createFakeSupabase(respond);
  const onAccessLost = vi.fn();
  const repository = new SupabaseStudyRepository(
    fake.client,
    { studyId: STUDY_ID, membershipId: 'member-01', role },
    onAccessLost,
  );
  return { fake, repository, onAccessLost };
}

describe('SupabaseStudyRepository.getRecordHistory', () => {
  it('does not ask for the audit log unless the role is administrator', async () => {
    for (const role of ['viewer', 'researcher'] as const) {
      const { fake, repository } = supabaseRepository(role);
      expect(await repository.getRecordHistory('recording', RECORD_ID)).toEqual({ status: 'restricted' });
      expect(fake.calls).toEqual([]);
    }
  });

  it('reads the audit log of one record in the authorized study, with explicit columns', async () => {
    const { fake, repository } = supabaseRepository('admin');
    await repository.getRecordHistory('recording', RECORD_ID);

    const log = fake.calls.find((call) => call.table === 'audit_log');
    expect(log?.columns).toBe(AUDIT_COLUMNS);
    expect(log?.filters).toEqual([
      ['eq', 'study_id', STUDY_ID],
      ['eq', 'entity_type', 'recordings'],
      ['eq', 'record_id', RECORD_ID],
    ]);
    expect(log?.order).toBe('occurred_at');
    expect(log?.limit).toBe(50);
    const members = fake.calls.find((call) => call.table === 'study_members');
    expect(members?.columns).toBe('user_id, researcher_code');
    expect(members?.filters).toEqual([['eq', 'study_id', STUDY_ID]]);
  });

  it('shows researcher codes, field names and versions – never values or other users', async () => {
    const { repository } = supabaseRepository('admin');
    expect(await repository.getRecordHistory('recording', RECORD_ID)).toEqual({
      status: 'available',
      source: 'audit_log',
      entries: [
        { at: '2026-12-04T10:00:00Z', action: 'archive', fields: [], actor: null, version: 3 },
        {
          at: '2026-12-03T10:00:00Z',
          action: 'update',
          fields: ['qualityReview', 'qualityFlags'],
          actor: 'RA-02',
          version: 2,
        },
        { at: '2026-12-01T09:00:00Z', action: 'insert', fields: [], actor: 'RA-01', version: 1 },
      ],
    });
  });

  it('sends no request for an identifier that cannot exist in the database', async () => {
    const { fake, repository } = supabaseRepository('admin');
    expect(await repository.getRecordHistory('recording', 'RL-R-0001')).toEqual({
      status: 'available',
      source: 'audit_log',
      entries: [],
    });
    expect(fake.calls).toEqual([]);
  });

  it('reports a failed read as an error, without ending access on a network failure', async () => {
    const { repository, onAccessLost } = supabaseRepository('admin', () => failure(0));
    await expect(repository.getRecordHistory('recording', RECORD_ID)).rejects.toThrow();
    expect(onAccessLost).not.toHaveBeenCalled();
  });
});

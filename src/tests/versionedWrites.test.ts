import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDraft } from '../hooks/useDraft';
import type { WriteOperation } from '../models';
import { InMemoryStudyRepository, WriteError } from '../repositories';
import {
  accessModeLabel,
  capabilitiesForStudy,
  LOCAL_CAPABILITIES,
} from '../services/capabilities';
import { checkResearcher } from '../services/sessionEditing';
import { buildTaskChanges, createTaskDraft, validateTaskDraft } from '../services/taskEditing';
import {
  MAX_OPERATIONS_PER_SAVE,
  pickVersions,
  planWriteOperations,
  withExpectedVersions,
  WritePlanError,
} from '../services/writePlan';
import { child, datasetOf, recording, session } from './fixtures';

describe('planWriteOperations', () => {
  it('updates a record whose version is known and creates the others, parents first', () => {
    const operations = planWriteOperations({
      sessions: [session('S2', 'C1')],
      participants: [child('C1'), child('C2')],
      expectedVersions: { C1: 3 },
    });
    expect(operations.map((operation) => [operation.kind, operation.entity])).toEqual([
      ['update', 'participant'],
      ['create', 'participant'],
      ['create', 'session'],
    ]);
    expect(operations[0]).toMatchObject({ expectedVersion: 3 });
  });

  it('turns removing a recording reference into archiving, which needs a version', () => {
    expect(
      planWriteOperations({ removedRecordingIds: ['R1'], expectedVersions: { R1: 2 } }),
    ).toEqual([{ kind: 'archive', entity: 'recording', id: 'R1', expectedVersion: 2 }]);
    expect(() => planWriteOperations({ removedRecordingIds: ['R1'] })).toThrow(WritePlanError);
  });

  it('refuses a change set that names a record twice', () => {
    expect(() => planWriteOperations({ participants: [child('C1'), child('C1')] })).toThrow(
      WritePlanError,
    );
  });

  it('has no operation that replaces or empties the whole dataset', () => {
    const kinds = new Set(
      planWriteOperations({
        participants: [child('C1')],
        removedRecordingIds: ['R1'],
        expectedVersions: { R1: 1 },
      }).map((operation) => operation.kind),
    );
    expect([...kinds].sort()).toEqual(['archive', 'create']);
    expect(MAX_OPERATIONS_PER_SAVE).toBe(2000);
  });

  it('picks the versions of the edited records only', () => {
    const versions = { C1: 1, C2: 4, S1: 2 };
    expect(pickVersions(versions, ['C2', 'S1', 'unknown'])).toEqual({ C2: 4, S1: 2 });
    expect(withExpectedVersions({ expectedVersions: { C1: 1 } }, { C2: 4 })).toEqual({
      expectedVersions: { C1: 1, C2: 4 },
    });
  });
});

describe('InMemoryStudyRepository versions', () => {
  const dataset = () =>
    datasetOf({
      participants: [child('C1', { code: '007' })],
      sessions: [session('S1', 'C1')],
      recordings: [recording('R1', 'S1', null)],
    });

  it('raises the version of every record it saves', async () => {
    const repository = new InMemoryStudyRepository(dataset());
    const before = await repository.getSnapshot();
    const version = before?.versions.C1 ?? 0;
    await repository.save([
      { kind: 'update', entity: 'participant', record: child('C1', { code: '007B' }), expectedVersion: version },
    ]);
    const after = await repository.getSnapshot();
    expect(after?.versions.C1).toBe(version + 1);
    expect(after?.dataset.participants[0]).toMatchObject({ code: '007B' });
  });

  it('rejects a stale version and changes nothing', async () => {
    const repository = new InMemoryStudyRepository(dataset());
    const version = (await repository.getSnapshot())?.versions.C1 ?? 0;
    const operations: WriteOperation[] = [
      { kind: 'create', entity: 'participant', record: child('C2', { code: '008' }) },
      { kind: 'update', entity: 'participant', record: child('C1', { code: 'X' }), expectedVersion: version + 5 },
    ];
    await expect(repository.save(operations)).rejects.toMatchObject({ reason: 'conflict', recordId: 'C1' });
    const after = await repository.getSnapshot();
    expect(after?.dataset.participants.map((participant) => participant.id)).toEqual(['C1']);
  });

  it('rejects creating a record that exists, and updating one that does not', async () => {
    const repository = new InMemoryStudyRepository(dataset());
    await expect(
      repository.save([{ kind: 'create', entity: 'participant', record: child('C1') }]),
    ).rejects.toBeInstanceOf(WriteError);
    await expect(
      repository.save([{ kind: 'update', entity: 'participant', record: child('C9'), expectedVersion: 1 }]),
    ).rejects.toMatchObject({ reason: 'not_found' });
  });
});

describe('useDraft', () => {
  interface Props {
    source: { code: string };
    versions: Record<string, number>;
  }
  const render = (initial: Props) =>
    renderHook(({ source, versions }: Props) => useDraft(source, versions), { initialProps: initial });

  it('follows the record while there are no unsaved changes', () => {
    const hook = render({ source: { code: '007' }, versions: { C1: 1 } });
    hook.rerender({ source: { code: '008' }, versions: { C1: 2 } });
    expect(hook.result.current.draft).toEqual({ code: '008' });
    expect(hook.result.current.baseVersions).toEqual({ C1: 2 });
    expect(hook.result.current.isOutdated).toBe(false);
  });

  it('keeps unsaved changes and the original versions when the record changes elsewhere', () => {
    const hook = render({ source: { code: '007' }, versions: { C1: 1 } });
    act(() => {
      hook.result.current.setDraft({ code: '007-mine' });
    });
    hook.rerender({ source: { code: '007-theirs' }, versions: { C1: 2 } });

    expect(hook.result.current.draft).toEqual({ code: '007-mine' });
    expect(hook.result.current.isDirty).toBe(true);
    expect(hook.result.current.isOutdated).toBe(true);
    expect(hook.result.current.baseVersions).toEqual({ C1: 1 });

    act(() => {
      hook.result.current.reset();
    });
    expect(hook.result.current.draft).toEqual({ code: '007-theirs' });
    expect(hook.result.current.baseVersions).toEqual({ C1: 2 });
    expect(hook.result.current.isOutdated).toBe(false);
  });

  it('takes the saved version after a successful save, even if it was normalised', () => {
    const hook = render({ source: { code: '007' }, versions: { C1: 1 } });
    act(() => {
      hook.result.current.setDraft({ code: ' 007B ' });
    });
    act(() => {
      hook.result.current.markSaved();
    });
    hook.rerender({ source: { code: '007B' }, versions: { C1: 2 } });
    expect(hook.result.current.draft).toEqual({ code: '007B' });
    expect(hook.result.current.isDirty).toBe(false);
  });

  it('treats a change of version alone as an update by someone else', () => {
    const hook = render({ source: { code: '007' }, versions: { C1: 1 } });
    act(() => {
      hook.result.current.setDraft({ code: '009' });
    });
    hook.rerender({ source: { code: '007' }, versions: { C1: 2 } });
    expect(hook.result.current.isOutdated).toBe(true);
  });
});

describe('role capabilities', () => {
  const study = {
    membershipId: 'm',
    studyId: 's',
    studyName: 'מחקר',
    researcherCode: 'RA-01',
    dataOrigin: 'synthetic' as const,
    isArchived: false,
    analysisExportsEnabled: false,
  };

  it('gives viewers nothing, researchers editing and admins archiving as well', () => {
    expect(capabilitiesForStudy({ ...study, role: 'viewer' }).canEdit).toBe(false);
    expect(capabilitiesForStudy({ ...study, role: 'researcher' })).toMatchObject({
      canEdit: true,
      canImport: true,
      canArchive: false,
      canExport: false,
    });
    expect(capabilitiesForStudy({ ...study, role: 'admin' })).toMatchObject({
      canEdit: true,
      canArchive: true,
    });
  });

  it('offers no writing in an archived study, whatever the role', () => {
    expect(capabilitiesForStudy({ ...study, role: 'admin', isArchived: true }).canEdit).toBe(false);
  });

  it('offers the integration connection test to administrators of an active study only', () => {
    expect(capabilitiesForStudy({ ...study, role: 'admin' }).canTestIntegrations).toBe(true);
    expect(capabilitiesForStudy({ ...study, role: 'researcher' }).canTestIntegrations).toBe(false);
    expect(capabilitiesForStudy({ ...study, role: 'viewer' }).canTestIntegrations).toBe(false);
    expect(
      capabilitiesForStudy({ ...study, role: 'admin', isArchived: true }).canTestIntegrations,
    ).toBe(false);
  });

  it('describes the access in Hebrew', () => {
    expect(accessModeLabel(capabilitiesForStudy({ ...study, role: 'viewer' }))).toBe('קריאה בלבד');
    expect(accessModeLabel(capabilitiesForStudy({ ...study, role: 'researcher' }))).toBe(
      'יצירה ועדכון',
    );
    expect(accessModeLabel(LOCAL_CAPABILITIES)).toBe('יצירה, עדכון והעברה לארכיון');
  });
});

describe('task editing', () => {
  const dataset = datasetOf({
    participants: [child('C1', { code: '012A' })],
    sessions: [session('S1', 'C1')],
    recordings: [recording('R1', 'S1', null)],
  });

  it('validates the title, the assignee and the links', () => {
    const draft = { ...createTaskDraft(null), title: ' ', assigneeId: 'RA-99' };
    expect(validateTaskDraft(draft, dataset, ['RA-01'])).toEqual({
      title: 'required',
      assigneeId: 'unknown_researcher',
    });
    expect(
      validateTaskDraft(
        { ...draft, title: 'בקרת איכות', assigneeId: 'RA-01', participantId: 'C1', recordingId: 'R1' },
        dataset,
        ['RA-01'],
      ),
    ).toEqual({});
    expect(
      validateTaskDraft({ ...draft, title: 'x'.repeat(201), assigneeId: '' }, dataset, null),
    ).toEqual({ title: 'too_long' });
  });

  it('builds a task with identifiers only and empty fields as null', () => {
    const { taskId, changes } = buildTaskChanges(dataset, null, {
      ...createTaskDraft(null),
      title: ' בקרת איכות ',
      participantId: 'C1',
    });
    expect(taskId).toBe('RL-T-001');
    expect(changes.tasks).toEqual([
      {
        id: 'RL-T-001',
        title: 'בקרת איכות',
        category: 'sessions',
        status: 'open',
        dueOn: null,
        assigneeId: null,
        participantId: 'C1',
        recordingId: null,
      },
    ]);
  });

  it('accepts only researcher codes of the study when a list is given', () => {
    expect(checkResearcher('RA-02', ['RA-01'])).toBe('unknown_researcher');
    expect(checkResearcher('RA-02', null)).toBeNull();
    expect(checkResearcher('', ['RA-01'])).toBeNull();
  });
});

import { describe, expect, it, vi } from 'vitest';
import type {
  AnalysisAoiVersion,
  AnalysisCoordinateVerification,
  AnalysisExportRecord,
  AnalysisLabelAssignment,
  AnalysisRun,
  AnalysisSectionReview,
  AnalysisSessionChoice,
  AnalysisSourceFile,
  ChildParticipant,
  Session,
  WriteOperation,
} from '../models';
import { WriteError } from '../repositories';
import {
  classifySaveError,
  SAVE_FUNCTION,
  SupabaseStudyRepository,
  type StudyAccessScope,
} from '../repositories/SupabaseStudyRepository';
import { buildRpcChangeSet, type RpcOperation } from '../repositories/supabaseWrites';
import {
  createFakeSupabase,
  failure,
  ok,
  tableResponder,
  type QueryResponse,
  type RpcCall,
} from './fakeSupabase';
import {
  aoiSet,
  h3Decision,
  observation,
  pageTurnCoding,
  rectRegion,
  referenceImage,
  spreadSegment,
  stimulusEdition,
} from './fixtures';

/*
 * שמירה דרך הפונקציה save_study_changes, מול שרת מדומה. השרת המדומה מיישם את
 * הכללים של מיגרציה 0004 שהבדיקות צריכות: גרסה בכל עדכון, התנגשות (RLC01), יצירת
 * שלושת התנאים עם מפגש חדש, וכתיבה של הכול או כלום. כל הנתונים בדויים.
 */

const STUDY_ID = 'study-1';
const MEMBERSHIP_ID = 'member-01';
const TODAY = '2026-12-18';
const uuid = (n: number) => `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`;

const CHILD = uuid(1);
const CAREGIVER = uuid(2);
const SESSION = uuid(3);
const RECORDING = uuid(7);

type Row = Record<string, unknown> & { id: string };
type Tables = Record<string, Row[]>;

function databaseTables(role: StudyAccessScope['role'] = 'researcher'): Tables {
  const inStudy = { study_id: STUDY_ID, archived_at: null, version: 1 };
  return {
    studies: [{ id: STUDY_ID, name: 'מחקר סינתטי', data_origin: 'synthetic', archived_at: null, analysis_exports_enabled: false }],
    study_members: [
      { id: MEMBERSHIP_ID, study_id: STUDY_ID, user_id: 'user-1', role, status: 'active', researcher_code: 'RA-01' },
      { id: 'member-02', study_id: STUDY_ID, user_id: 'user-2', role: 'researcher', status: 'active', researcher_code: 'RA-02' },
      { id: 'member-03', study_id: STUDY_ID, user_id: 'user-3', role: 'researcher', status: 'suspended', researcher_code: 'RA-03' },
    ],
    stories: [{ id: 'story-row-1', study_id: STUDY_ID, code: 'story_a', title_he: 'ספר א', title_en: 'Book A' }],
    participants: [
      { id: CHILD, ...inStudy, role: 'child', participant_code: '007', dyad_code: 'RL-D-007', family_code: null, sex: 'female', language_exposure: [], status: 'active', registered_on: null },
      { id: CAREGIVER, ...inStudy, role: 'caregiver', participant_code: null, dyad_code: 'RL-D-007', family_code: null, sex: null, language_exposure: null, status: 'active', registered_on: null },
    ],
    sessions: [
      { id: SESSION, ...inStudy, participant_id: CHILD, sequence_number: 1, status: 'scheduled', experiment_date: null, age_months: null, researcher_member_id: MEMBERSHIP_ID, protocol_version: null, assigned_order: null, participation: 'unknown', completion_reason: null, interruption_reasons: [] },
    ],
    experimental_conditions: ['fictional_script', 'hebrew', 'english'].map((type, index) => ({
      id: uuid(4 + index),
      ...inStudy,
      session_id: SESSION,
      condition_type: type,
      story_id: null,
      printed_language: null,
      presentation_order: null,
      participation: 'unknown',
      spreads_presented: null,
      interruption_reason: null,
    })),
    recordings: [
      { id: RECORDING, ...inStudy, session_id: SESSION, condition_id: uuid(5), pupil_cloud_recording_id: null, duration_seconds: 300, recorded_at: null, availability: 'available', quality_review: 'not_reviewed', mapping_status: 'not_started', aoi_status: 'not_started', quality_flags: [], classification_status: 'pending', observed_story_id: null, observed_printed_language: null },
    ],
    questionnaires: [],
    tasks: [],
    page_turn_codings: [],
    h3_decisions: [],
    stimulus_editions: [],
    reference_images: [],
    spread_segments: [],
    analysis_runs: [] as Row[],
    analysis_source_files: [] as Row[],
    analysis_label_assignments: [] as Row[],
    analysis_reference_confirmations: [] as Row[],
    analysis_coordinate_verifications: [] as Row[],
    analysis_section_review_history: [] as Row[],
    analysis_aoi_versions: [] as Row[],
    analysis_section_reviews: [] as Row[],
    analysis_session_choices: [] as Row[],
    analysis_exports: [] as Row[],
    aoi_sets: [] as Row[],
    spread_decisions: [] as Row[],
    edition_structures: [] as Row[],
    integrity_decisions: [] as Row[],
  };
}

const TABLE_OF: Record<string, string> = {
  participant: 'participants',
  session: 'sessions',
  condition: 'experimental_conditions',
  recording: 'recordings',
  questionnaire: 'questionnaires',
  task: 'tasks',
  page_turn_coding: 'page_turn_codings',
  h3_decision: 'h3_decisions',
  stimulus_edition: 'stimulus_editions',
  reference_image: 'reference_images',
  spread_segment: 'spread_segments',
  analysis_run: 'analysis_runs',
  analysis_source_file: 'analysis_source_files',
  analysis_label_assignment: 'analysis_label_assignments',
  analysis_reference_confirmation: 'analysis_reference_confirmations',
  analysis_coordinate_verification: 'analysis_coordinate_verifications',
  analysis_aoi_version: 'analysis_aoi_versions',
  analysis_section_review: 'analysis_section_reviews',
  analysis_session_choice: 'analysis_session_choices',
  analysis_export: 'analysis_exports',
  aoi_set: 'aoi_sets',
  spread_decision: 'spread_decisions',
  edition_structure: 'edition_structures',
  integrity_decision: 'integrity_decisions',
};

/** מועד השרת: כמו מיגרציה 0010, זמן הסקירה וזמן ההכרעה נקבעים בשרת ואינם נשלחים. */
const SERVER_NOW = '2026-12-18T10:00:00+00:00';
const SERVER_TIME_COLUMN: Record<string, string> = {
  page_turn_coding: 'reviewed_at',
  h3_decision: 'decided_at',
  spread_segment: 'reviewed_at',
  analysis_run: 'decided_at',
  analysis_source_file: 'decided_at',
  analysis_label_assignment: 'decided_at',
  analysis_reference_confirmation: 'decided_at',
  analysis_coordinate_verification: 'decided_at',
  analysis_aoi_version: 'decided_at',
  analysis_section_review: 'decided_at',
  analysis_session_choice: 'decided_at',
  analysis_export: 'exported_at',
  aoi_set: 'edited_at',
  spread_decision: 'decided_at',
  edition_structure: 'decided_at',
  integrity_decision: 'decided_at',
};

/** ערכים שהשרת קובע ואינם נשלחים: ציר הזמן של מקטע קבוע (מיגרציה 0011). */
const SERVER_DEFAULTS: Record<string, Record<string, unknown>> = {
  spread_segment: { timebase: 'scene_video_ms' },
  analysis_coordinate_verification: { withdrawn_by_member_id: null, withdrawn_at: null },
  // גרסת AOI חדשה היא תמיד טיוטה, והמועדים נקבעים בשרת (מיגרציה 0013).
  aoi_set: {
    status: 'draft',
    created_at: SERVER_NOW,
    reviewed_by_member_id: null,
    reviewed_at: null,
    approved_by_member_id: null,
    approved_at: null,
    superseded_by_set_id: null,
    superseded_at: null,
  },
};

/** שרת מדומה של פונקציית השמירה: הכול או כלום, עם בדיקת גרסאות. */
function saveFunction(tables: Tables) {
  return (call: RpcCall): QueryResponse => {
    if (call.name !== SAVE_FUNCTION) return failure(404, 'PGRST202');
    const operations = call.args.p_operations as RpcOperation[];
    const draft = structuredClone(tables);
    const createdSessions = new Set<string>();
    for (const operation of operations) {
      const table = draft[TABLE_OF[operation.entity] ?? ''];
      if (!table) return failure(400, '22023');
      if (operation.kind === 'create') {
        if (table.some((row) => row.id === operation.id)) return failure(409, '23505');
        const serverTime = SERVER_TIME_COLUMN[operation.entity];
        table.push({
          id: operation.id ?? '',
          study_id: STUDY_ID,
          archived_at: null,
          version: 1,
          ...SERVER_DEFAULTS[operation.entity],
          ...operation.values,
          ...(serverTime === undefined ? {} : { [serverTime]: SERVER_NOW }),
        });
        if (operation.entity === 'session') {
          createdSessions.add(operation.id ?? '');
          for (const type of ['fictional_script', 'hebrew', 'english']) {
            draft.experimental_conditions?.push({
              id: `${String(operation.id).slice(0, -4)}c${String(draft.experimental_conditions.length).padStart(3, '0')}`,
              study_id: STUDY_ID,
              archived_at: null,
              version: 1,
              session_id: operation.id,
              condition_type: type,
              story_id: null,
              printed_language: null,
              presentation_order: null,
              participation: 'unknown',
              spreads_presented: null,
              interruption_reason: null,
            });
          }
        }
        continue;
      }
      if (operation.kind === 'initialize') {
        const values = operation.values ?? {};
        const sessionId = String(values.session_id);
        if (!createdSessions.has(sessionId)) return failure(400, '22023');
        const row = table.find(
          (candidate) =>
            candidate.session_id === sessionId && candidate.condition_type === values.condition_type,
        );
        if (row) Object.assign(row, values);
        continue;
      }
      const row = table.find((candidate) => candidate.id === operation.id);
      if (!row) return failure(400, 'RLN01', `${operation.entity}:${String(operation.id)}`);
      if (row.version !== operation.version) {
        return failure(400, 'RLC01', `${operation.entity}:${String(operation.id)}`);
      }
      if (operation.kind === 'archive') {
        row.archived_at = '2026-12-18T10:00:00Z';
      } else {
        const { archived, ...values } = operation.values ?? {};
        // הטריגר של מיגרציה 0014: המצב הקודם של החלטה שהוחלפה, וזמן הביטול של אימות.
        if (operation.entity === 'analysis_section_review') {
          draft.analysis_section_review_history?.push({
            id: uuid(9000 + draft.analysis_section_review_history.length),
            study_id: STUDY_ID,
            run_id: row.run_id,
            review_id: row.id,
            review_version: row.version,
            snapshot: { ...row },
            replaced_by_member_id: values.decided_by_member_id,
            replaced_at: SERVER_NOW,
            version: 1,
          });
        }
        if (operation.entity === 'analysis_coordinate_verification') {
          Object.assign(row, values, { withdrawn_at: SERVER_NOW, version: Number(row.version) + 1 });
          continue;
        }
        const serverTime = SERVER_TIME_COLUMN[operation.entity];
        if (serverTime !== undefined && Object.entries(values).some(([key, value]) => row[key] !== value)) {
          row[serverTime] = SERVER_NOW;
        }
        Object.assign(row, values);
        if (archived !== undefined) row.archived_at = archived ? '2026-12-18T10:00:00Z' : null;
      }
      row.version = Number(row.version) + 1;
    }
    Object.assign(tables, draft);
    return ok(null);
  };
}

function setup(role: StudyAccessScope['role'] = 'researcher') {
  const tables = databaseTables(role);
  const fake = createFakeSupabase((call) => tableResponder(tables)(call));
  fake.setRpcResponder(saveFunction(tables));
  const onAccessLost = vi.fn();
  let sequence = 100;
  const repository = new SupabaseStudyRepository(
    fake.client,
    { studyId: STUDY_ID, membershipId: MEMBERSHIP_ID, role },
    onAccessLost,
    {
      today: () => TODAY,
      newId: () => {
        sequence += 1;
        return uuid(sequence);
      },
    },
  );
  return { tables, fake, onAccessLost, repository };
}

async function loadedChild(repository: SupabaseStudyRepository) {
  const snapshot = await repository.getSnapshot();
  const child = snapshot.dataset.participants.find(
    (participant): participant is ChildParticipant => participant.role === 'child',
  );
  if (!child) throw new Error('fixture has no child');
  return { snapshot, child };
}

describe('SupabaseStudyRepository – saving', () => {
  it('exposes the version of every record it reads', async () => {
    const { repository } = setup();
    const snapshot = await repository.getSnapshot();
    expect(snapshot.versions[CHILD]).toBe(1);
    expect(snapshot.versions[RECORDING]).toBe(1);
    // רק חוקרים פעילים עם קוד מוצעים לבחירה.
    expect(snapshot.researcherCodes).toEqual(['RA-01', 'RA-02']);
    expect(snapshot.syncedAt).toMatch(/T/);
  });

  it('sends one call per user action, scoped to the study, with the expected version', async () => {
    const { repository, fake, tables } = setup();
    const { child } = await loadedChild(repository);

    await repository.save([
      { kind: 'update', entity: 'participant', record: { ...child, code: '007B' }, expectedVersion: 1 },
    ]);

    expect(fake.rpcCalls).toHaveLength(1);
    const [call] = fake.rpcCalls;
    expect(call?.name).toBe('save_study_changes');
    expect(call?.args.p_study_id).toBe(STUDY_ID);
    expect(call?.args.p_operations).toEqual([
      expect.objectContaining({
        entity: 'participant',
        kind: 'update',
        id: CHILD,
        version: 1,
        values: expect.objectContaining({ participant_code: '007B', archived: false }) as unknown,
      }),
    ]);
    // אין תפקיד, מזהה משתמש או study_id בתוך הפעולות: השרת קובע אותם.
    const payload = JSON.stringify(call?.args.p_operations);
    for (const forbidden of ['"role":"researcher"', 'study_id', 'user_id', 'created_by']) {
      expect(payload).not.toContain(forbidden);
    }
    expect(tables.participants?.find((row) => row.id === CHILD)?.version).toBe(2);
  });

  it('verifies the membership before writing', async () => {
    const { repository, fake } = setup();
    const { child } = await loadedChild(repository);
    const before = fake.calls.length;

    await repository.save([
      { kind: 'update', entity: 'participant', record: { ...child, status: 'completed' }, expectedVersion: 1 },
    ]);
    const membershipCheck = fake.calls
      .slice(before)
      .find((call) => call.table === 'study_members' && call.single);
    expect(membershipCheck?.filters).toContainEqual(['eq', 'id', MEMBERSHIP_ID]);
  });

  it('re-reads only the affected records after a successful save', async () => {
    const { repository, fake } = setup();
    const { child } = await loadedChild(repository);
    const before = fake.calls.length;

    await repository.save([
      { kind: 'update', entity: 'participant', record: { ...child, status: 'completed' }, expectedVersion: 1 },
    ]);
    const reads = fake.calls.slice(before).filter((call) => !call.single);
    expect(reads.map((call) => call.table)).toEqual(['participants']);
    expect(reads[0]?.filters).toEqual([
      ['eq', 'study_id', STUDY_ID],
      ['in', 'id', [CHILD]],
    ]);
    const snapshot = await repository.getSnapshot();
    expect(snapshot.versions[CHILD]).toBe(2);
    expect(snapshot.dataset.participants.find((p) => p.id === CHILD)?.status).toBe('completed');
  });

  it('creates new records with new identifiers and translates references and codes', async () => {
    const { repository, fake } = setup();
    const { child } = await loadedChild(repository);
    const session: Session = {
      id: 'RL-S-0009',
      childId: child.id,
      sequence: 2,
      status: 'scheduled',
      experimentDate: '2027-01-05',
      ageMonths: null,
      researcherId: 'RA-02',
      protocolVersion: null,
      assignedOrder: null,
      participation: 'unknown',
      completionReason: null,
      interruptionReasons: [],
    };
    const operations: WriteOperation[] = [
      { kind: 'create', entity: 'session', record: session },
      ...(['fictional_script', 'hebrew', 'english'] as const).map(
        (type, index): WriteOperation => ({
          kind: 'create',
          entity: 'condition',
          record: {
            id: `RL-X-000${String(index)}`,
            sessionId: 'RL-S-0009',
            type,
            storyId: type === 'hebrew' ? 'story_a' : null,
            printedLanguage: null,
            presentationOrder: null,
            participation: 'unknown',
            spreadsPresented: null,
            interruptionReason: null,
          },
        }),
      ),
    ];

    const receipt = await repository.save(operations);
    const newSessionId = receipt.createdIds['RL-S-0009'];
    expect(newSessionId).toBe(uuid(101));

    const sent = fake.rpcCalls[0]?.args.p_operations as RpcOperation[];
    expect(sent[0]).toMatchObject({
      entity: 'session',
      kind: 'create',
      id: newSessionId,
      values: { participant_id: CHILD, researcher_member_id: 'member-02', sequence_number: 2 },
    });
    // התנאים של מפגש חדש נוצרים במסד, ומתעדכנים לפי המפגש והסוג.
    expect(sent.slice(1).map((operation) => operation.kind)).toEqual([
      'initialize',
      'initialize',
      'initialize',
    ]);
    expect(sent[2]?.values).toMatchObject({
      session_id: newSessionId,
      condition_type: 'hebrew',
      story_id: 'story-row-1',
    });

    const snapshot = await repository.getSnapshot();
    expect(snapshot.dataset.sessions.map((s) => s.id)).toContain(newSessionId);
    expect(snapshot.dataset.conditions.filter((c) => c.sessionId === newSessionId)).toHaveLength(3);
  });

  it('rejects an unknown researcher code before sending anything', async () => {
    const { repository, fake } = setup();
    const { snapshot } = await loadedChild(repository);
    const [session] = snapshot.dataset.sessions;
    if (!session) throw new Error('fixture has no session');

    await expect(
      repository.save([
        { kind: 'update', entity: 'session', record: { ...session, researcherId: 'RA-99' }, expectedVersion: 1 },
      ]),
    ).rejects.toMatchObject({ reason: 'unknown_reference' });
    expect(fake.rpcCalls).toEqual([]);
  });

  it('never sends an existing record as new', async () => {
    const { repository, fake } = setup();
    const { child } = await loadedChild(repository);
    await expect(
      repository.save([{ kind: 'create', entity: 'participant', record: child }]),
    ).rejects.toMatchObject({ reason: 'invalid' });
    expect(fake.rpcCalls).toEqual([]);
  });

  it('reports a version conflict, loads the latest version and does not overwrite', async () => {
    const { repository, tables } = setup();
    const { child } = await loadedChild(repository);
    // חוקר/ת אחר/ת שמר/ה בינתיים: הגרסה במסד היא 2.
    const row = tables.participants?.find((candidate) => candidate.id === CHILD);
    if (!row) throw new Error('fixture has no child row');
    Object.assign(row, { status: 'withdrawn', version: 2 });

    const attempt = repository.save([
      { kind: 'update', entity: 'participant', record: { ...child, status: 'completed' }, expectedVersion: 1 },
    ]);
    await expect(attempt).rejects.toMatchObject({ reason: 'conflict', recordId: CHILD });
    expect(row.status).toBe('withdrawn');

    const snapshot = await repository.getSnapshot();
    expect(snapshot.versions[CHILD]).toBe(2);
    expect(snapshot.dataset.participants.find((p) => p.id === CHILD)?.status).toBe('withdrawn');
  });

  it('keeps every change of one action together: nothing is saved when one fails', async () => {
    const { repository, tables } = setup();
    const { child, snapshot } = await loadedChild(repository);
    const caregiver = snapshot.dataset.participants.find((p) => p.id === CAREGIVER);
    if (!caregiver) throw new Error('fixture has no caregiver');

    await expect(
      repository.save([
        { kind: 'update', entity: 'participant', record: { ...child, status: 'completed' }, expectedVersion: 1 },
        { kind: 'update', entity: 'participant', record: { ...caregiver, status: 'completed' }, expectedVersion: 5 },
      ]),
    ).rejects.toMatchObject({ reason: 'conflict' });
    expect(tables.participants?.map((row) => row.status)).toEqual(['active', 'active']);
  });

  it('sends the condition of a recording on every update, so classification can be set or cleared', async () => {
    const { repository, fake } = setup();
    const snapshot = await repository.getSnapshot();
    const [recording] = snapshot.dataset.recordings;
    if (!recording) throw new Error('fixture has no recording');

    await repository.save([
      { kind: 'update', entity: 'recording', record: { ...recording, conditionId: null }, expectedVersion: 1 },
    ]);
    const [update] = fake.rpcCalls[0]?.args.p_operations as RpcOperation[];
    expect(update).toMatchObject({ entity: 'recording', kind: 'update', id: RECORDING, version: 1 });
    expect(update?.values).toHaveProperty('condition_id', null);
    // מועד ההתחלה מגיע מ-Pupil Cloud בלבד: עדכון אינו שולח אותו.
    expect(update?.values).not.toHaveProperty('recorded_at');
    expect(update?.values).not.toHaveProperty('session_id');
  });

  it('sends the classification review with the flags in one update, the observed story as its row', async () => {
    const { repository, fake } = setup();
    const snapshot = await repository.getSnapshot();
    const [recording] = snapshot.dataset.recordings;
    if (!recording) throw new Error('fixture has no recording');

    await repository.save([
      {
        kind: 'update',
        entity: 'recording',
        record: {
          ...recording,
          classificationStatus: 'verified',
          observedStoryId: 'story_a',
          observedPrintedLanguage: 'hebrew',
          qualityFlags: ['recording_interrupted'],
        },
        expectedVersion: 1,
      },
    ]);
    const operations = fake.rpcCalls[0]?.args.p_operations as RpcOperation[];
    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({ entity: 'recording', kind: 'update', id: RECORDING, version: 1 });
    expect(operations[0]?.values).toMatchObject({
      classification_status: 'verified',
      observed_story_id: 'story-row-1',
      observed_printed_language: 'hebrew',
      quality_flags: ['recording_interrupted'],
    });
  });

  it('rejects an observed story outside the catalogue before sending anything', async () => {
    const { repository, fake } = setup();
    const snapshot = await repository.getSnapshot();
    const [recording] = snapshot.dataset.recordings;
    if (!recording) throw new Error('fixture has no recording');

    await expect(
      repository.save([
        {
          kind: 'update',
          entity: 'recording',
          record: {
            ...recording,
            classificationStatus: 'verified',
            observedStoryId: 'unknown_story',
            observedPrintedLanguage: 'english',
          },
          expectedVersion: 1,
        },
      ]),
    ).rejects.toMatchObject({ reason: 'unknown_reference' });
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('saves a page-turn coding: condition and coding version on creation only, the coder as a membership', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    const fictional = uuid(4);
    const coding = pageTurnCoding('RL-PT-001', fictional, {
      recordingId: RECORDING,
      firstTurnTimeMs: 14250,
      coderId: 'RA-02',
    });

    const receipt = await repository.save([{ kind: 'create', entity: 'pageTurnCoding', record: coding }]);
    const id = receipt.createdIds['RL-PT-001'];
    expect(id).toBe(uuid(101));
    expect(fake.rpcCalls[0]?.args.p_operations).toEqual([
      {
        entity: 'page_turn_coding',
        kind: 'create',
        id,
        values: {
          condition_id: fictional,
          coding_version: '1',
          recording_id: RECORDING,
          direction: 'left_to_right',
          presented_open_at_middle: 'yes',
          first_turn_time_ms: 14250,
          start_captured: null,
          assistance: null,
          coder_member_id: 'member-02',
          coded_on: '2026-12-10',
        },
      },
    ]);
    const stored = (await repository.getSnapshot()).dataset.pageTurnCodings;
    // זמן הסקירה נקבע בשרת: הערך מהטופס (`null`) אינו נשלח.
    expect(stored).toEqual([{ ...coding, id, reviewedAt: SERVER_NOW }]);

    // עדכון: מצב הארכיון נשלח תמיד; התנאי וגרסת הקידוד אינם נשלחים.
    const before = fake.calls.length;
    await repository.save([
      {
        kind: 'update',
        entity: 'pageTurnCoding',
        record: { ...coding, id: id ?? '', direction: 'unclear', firstTurnTimeMs: null },
        expectedVersion: 1,
      },
    ]);
    expect(fake.rpcCalls[1]?.args.p_operations).toEqual([
      {
        entity: 'page_turn_coding',
        kind: 'update',
        id,
        version: 1,
        values: {
          recording_id: RECORDING,
          direction: 'unclear',
          presented_open_at_middle: 'yes',
          first_turn_time_ms: null,
          start_captured: null,
          assistance: null,
          coder_member_id: 'member-02',
          coded_on: '2026-12-10',
          archived: false,
        },
      },
    ]);
    const reads = fake.calls.slice(before).filter((call) => !call.single);
    expect(reads.map((call) => call.table)).toEqual(['page_turn_codings']);
    const snapshot = await repository.getSnapshot();
    expect(snapshot.versions[id ?? '']).toBe(2);
    expect(snapshot.dataset.pageTurnCodings[0]?.direction).toBe('unclear');
  });

  it('saves an observation and an H3 decision in one call, the decider as a membership and the times from the server', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    const fictional = uuid(4);
    const coding = observation('RL-PT-001', fictional, {
      recordingId: RECORDING,
      direction: 'right_to_left',
      firstTurnTimeMs: 12_500,
      startCaptured: 'no',
      assistance: 'independent',
      coderId: 'RA-01',
      // זמן הסקירה מהדפדפן אינו נשלח: השרת קובע אותו.
      reviewedAt: '2030-01-01T00:00:00.000Z',
    });
    const decision = h3Decision('H3-001', CHILD, {
      codingId: 'RL-PT-001',
      reason: 'start_verified',
      decidedBy: 'RA-01',
      decidedAt: '2030-01-01T00:00:00.000Z',
    });
    const receipt = await repository.save([
      { kind: 'create', entity: 'pageTurnCoding', record: coding },
      { kind: 'create', entity: 'h3Decision', record: decision },
    ]);
    const codingId = receipt.createdIds['RL-PT-001'];
    const decisionId = receipt.createdIds['H3-001'];
    expect(fake.rpcCalls[0]?.args.p_operations).toEqual([
      {
        entity: 'page_turn_coding',
        kind: 'create',
        id: codingId,
        values: {
          condition_id: fictional,
          coding_version: '2',
          recording_id: RECORDING,
          direction: 'right_to_left',
          presented_open_at_middle: 'yes',
          first_turn_time_ms: 12_500,
          start_captured: 'no',
          assistance: 'independent',
          coder_member_id: MEMBERSHIP_ID,
          coded_on: '2026-12-10',
        },
      },
      {
        entity: 'h3_decision',
        kind: 'create',
        id: decisionId,
        values: {
          participant_id: CHILD,
          outcome: 'approved',
          // ההכרעה מצביעה על התצפית שנוצרה באותה שמירה.
          coding_id: codingId,
          reason: 'start_verified',
          decided_by_member_id: MEMBERSHIP_ID,
        },
      },
    ]);
    const sent = JSON.stringify(fake.rpcCalls[0]?.args.p_operations);
    expect(sent).not.toContain('reviewed_at');
    expect(sent).not.toContain('decided_at');
    expect(sent).not.toContain('2030-01-01');

    const snapshot = await repository.getSnapshot();
    expect(snapshot.dataset.pageTurnCodings[0]).toMatchObject({ id: codingId, reviewedAt: SERVER_NOW });
    expect(snapshot.dataset.h3Decisions).toEqual([
      { ...decision, id: decisionId, codingId, decidedAt: SERVER_NOW },
    ]);

    // החרגה: התצפית מוסרת מההכרעה, הנימוק נשלח, ומצב הארכיון נשלח תמיד בעדכון.
    const before = fake.calls.length;
    await repository.save([
      {
        kind: 'update',
        entity: 'h3Decision',
        record: { ...decision, id: decisionId ?? '', outcome: 'excluded', codingId: null, reason: 'video_insufficient' },
        expectedVersion: 1,
      },
    ]);
    expect(fake.rpcCalls[1]?.args.p_operations).toEqual([
      {
        entity: 'h3_decision',
        kind: 'update',
        id: decisionId,
        version: 1,
        values: {
          outcome: 'excluded',
          coding_id: null,
          reason: 'video_insufficient',
          decided_by_member_id: MEMBERSHIP_ID,
          archived: false,
        },
      },
    ]);
    const reads = fake.calls.slice(before).filter((call) => !call.single);
    expect(reads.map((call) => call.table)).toEqual(['h3_decisions']);
  });

  it('rejects an H3 decision by someone who is not a member of the study before sending anything', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    await expect(
      repository.save([
        { kind: 'create', entity: 'h3Decision', record: h3Decision('H3-001', CHILD, { codingId: null, outcome: 'excluded', reason: 'other', decidedBy: 'RA-99' }) },
      ]),
    ).rejects.toMatchObject({ reason: 'unknown_reference' });
    expect(fake.rpcCalls).toEqual([]);
  });

  it('rejects a page-turn coding by a coder who is not a member of the study before sending anything', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    await expect(
      repository.save([
        { kind: 'create', entity: 'pageTurnCoding', record: pageTurnCoding('RL-PT-001', uuid(4), { coderId: 'RA-99' }) },
      ]),
    ).rejects.toMatchObject({ reason: 'unknown_reference' });
    expect(fake.rpcCalls).toEqual([]);
  });

  it('saves a new edition, its reference images and a spread segment in one call: metadata and hashes only', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    const edition = stimulusEdition('RL-ED-001', { storyId: 'story_a', editionCode: 'TEST-HE-1' });
    const cover = referenceImage('RL-IMG-0001', 'RL-ED-001', 1, { kind: 'cover', sha256: 'ab'.repeat(32) });
    const spread = referenceImage('RL-IMG-0002', 'RL-ED-001', 2, { pageLabel: '2-3', sha256: 'cd'.repeat(32) });
    const segment = spreadSegment('RL-SEG-00001', RECORDING, 'RL-IMG-0002', 1_250, 9_875, {
      // זמן הסקירה מהדפדפן אינו נשלח: השרת קובע אותו.
      reviewedAt: '2030-01-01T00:00:00.000Z',
    });
    const receipt = await repository.save([
      { kind: 'create', entity: 'stimulusEdition', record: edition },
      { kind: 'create', entity: 'referenceImage', record: cover },
      { kind: 'create', entity: 'referenceImage', record: spread },
      { kind: 'create', entity: 'spreadSegment', record: segment },
    ]);
    const editionId = receipt.createdIds['RL-ED-001'];
    const coverId = receipt.createdIds['RL-IMG-0001'];
    const spreadId = receipt.createdIds['RL-IMG-0002'];
    const segmentId = receipt.createdIds['RL-SEG-00001'];
    expect(fake.rpcCalls).toHaveLength(1);
    expect(fake.rpcCalls[0]?.args.p_operations).toEqual([
      {
        entity: 'stimulus_edition',
        kind: 'create',
        id: editionId,
        values: { story_id: 'story-row-1', printed_language: 'hebrew', edition_code: 'TEST-HE-1' },
      },
      {
        entity: 'reference_image',
        kind: 'create',
        id: coverId,
        values: {
          edition_id: editionId,
          sequence_position: 1,
          image_kind: 'cover',
          revision: 1,
          content_sha256: 'ab'.repeat(32),
          width_px: 64,
          height_px: 40,
          byte_size: 1024,
          page_label: null,
        },
      },
      expect.objectContaining({ entity: 'reference_image', id: spreadId }),
      {
        entity: 'spread_segment',
        kind: 'create',
        id: segmentId,
        values: {
          recording_id: RECORDING,
          reference_image_id: spreadId,
          start_ms: 1_250,
          end_ms: 9_875,
          reviewer_member_id: MEMBERSHIP_ID,
        },
      },
    ]);
    const sent = JSON.stringify(fake.rpcCalls[0]?.args.p_operations);
    for (const absent of ['reviewed_at', 'timebase', '2030-01-01', 'file', 'data:', 'png']) {
      expect(sent).not.toContain(absent);
    }

    const snapshot = await repository.getSnapshot();
    expect(snapshot.dataset.stimulusEditions).toEqual([{ ...edition, id: editionId }]);
    expect(snapshot.dataset.spreadSegments).toEqual([
      {
        ...segment,
        id: segmentId,
        referenceImageId: spreadId,
        timebase: 'scene_video_ms',
        reviewedAt: SERVER_NOW,
      },
    ]);

    // תיקון: הזמנים, התמונה והסוקר/ת נשלחים, ומצב הארכיון נשלח תמיד בעדכון.
    const before = fake.calls.length;
    await repository.save([
      {
        kind: 'update',
        entity: 'spreadSegment',
        record: { ...segment, id: segmentId ?? '', referenceImageId: spreadId ?? '', startMs: 1_500 },
        expectedVersion: 1,
      },
    ]);
    expect(fake.rpcCalls[1]?.args.p_operations).toEqual([
      {
        entity: 'spread_segment',
        kind: 'update',
        id: segmentId,
        version: 1,
        values: {
          reference_image_id: spreadId,
          start_ms: 1_500,
          end_ms: 9_875,
          reviewer_member_id: MEMBERSHIP_ID,
          archived: false,
        },
      },
    ]);
    const reads = fake.calls.slice(before).filter((call) => !call.single);
    expect(reads.map((call) => call.table)).toEqual(['spread_segments']);

    // מהדורה מתעדכנת במצב הארכיון בלבד: הספר, השפה והקוד נקבעים ביצירה.
    await repository.save([
      {
        kind: 'update',
        entity: 'stimulusEdition',
        record: { ...edition, id: editionId ?? '', editionCode: 'OTHER-1', archivedOn: TODAY },
        expectedVersion: 1,
      },
    ]);
    expect(fake.rpcCalls[2]?.args.p_operations).toEqual([
      { entity: 'stimulus_edition', kind: 'update', id: editionId, version: 1, values: { archived: true } },
    ]);
  });

  it('saves AOI geometry as coordinates and hashes only, and approves with the reviewer and approver as members', async () => {
    const { repository, fake } = setup('admin');
    await repository.getSnapshot();
    const edition = stimulusEdition('RL-ED-001', { storyId: 'story_a', editionCode: 'TEST-HE-1' });
    const image = referenceImage('RL-IMG-0001', 'RL-ED-001', 1, { sha256: 'ab'.repeat(32) });
    const created = await repository.save([
      { kind: 'create', entity: 'stimulusEdition', record: edition },
      { kind: 'create', entity: 'referenceImage', record: image },
    ]);
    const imageId = created.createdIds['RL-IMG-0001'] ?? '';
    const draft = aoiSet('RL-AOI-00001', { ...image, id: imageId }, {
      regions: [rectRegion('R1', 'print', 8, 4, 56, 12, image), rectRegion('R2', 'illustration', 0, 10, 20, 40, image)],
      resolutions: [{ regionA: 'R1', regionB: 'R2', winner: 'R1' }],
      // מועדים מהדפדפן אינם נשלחים: השרת קובע אותם.
      createdAt: '2030-01-01T00:00:00.000Z',
      editedAt: '2030-01-01T00:00:00.000Z',
    });
    const receipt = await repository.save([{ kind: 'create', entity: 'aoiSet', record: draft }]);
    const setId = receipt.createdIds['RL-AOI-00001'];
    expect(fake.rpcCalls[1]?.args.p_operations).toEqual([
      {
        entity: 'aoi_set',
        kind: 'create',
        id: setId,
        values: {
          reference_image_id: imageId,
          version_number: 1,
          image_sha256: 'ab'.repeat(32),
          image_width_px: 64,
          image_height_px: 40,
          based_on_set_id: null,
          created_by_member_id: MEMBERSHIP_ID,
          edited_by_member_id: MEMBERSHIP_ID,
          regions: draft.regions,
          resolutions: [{ regionA: 'R1', regionB: 'R2', winner: 'R1' }],
          geometry_sha256: draft.geometrySha256,
        },
      },
    ]);
    const sent = JSON.stringify(fake.rpcCalls[1]?.args.p_operations);
    for (const absent of ['created_at', 'edited_at', 'status', '2030-01-01', 'data:', 'png', 'file']) {
      expect(sent).not.toContain(absent);
    }
    let snapshot = await repository.getSnapshot();
    expect(snapshot.dataset.aoiSets).toEqual([
      { ...draft, id: setId, createdAt: SERVER_NOW, editedAt: SERVER_NOW },
    ]);

    // סימון כנבדקת ואישור: המצב, הסוקר/ת והמאשר/ת נשלחים כחברות במחקר, ומצב הארכיון תמיד.
    const stored = snapshot.dataset.aoiSets[0];
    if (!stored) throw new Error('no AOI set');
    await repository.save([
      { kind: 'update', entity: 'aoiSet', record: { ...stored, status: 'reviewed', reviewedBy: 'RA-02' }, expectedVersion: 1 },
    ]);
    expect(fake.rpcCalls[2]?.args.p_operations).toEqual([
      {
        entity: 'aoi_set',
        kind: 'update',
        id: setId,
        version: 1,
        values: {
          status: 'reviewed',
          reviewed_by_member_id: 'member-02',
          approved_by_member_id: null,
          superseded_by_set_id: null,
          archived: false,
          edited_by_member_id: MEMBERSHIP_ID,
          regions: draft.regions,
          resolutions: draft.resolutions,
          geometry_sha256: draft.geometrySha256,
        },
      },
    ]);
    const before = fake.calls.length;
    await repository.save([
      {
        kind: 'update',
        entity: 'aoiSet',
        record: { ...stored, status: 'approved', reviewedBy: 'RA-02', approvedBy: 'RA-01' },
        expectedVersion: 2,
      },
    ]);
    expect(fake.rpcCalls[3]?.args.p_operations).toEqual([
      expect.objectContaining({
        entity: 'aoi_set',
        kind: 'update',
        version: 2,
        values: expect.objectContaining({
          status: 'approved',
          reviewed_by_member_id: 'member-02',
          approved_by_member_id: MEMBERSHIP_ID,
        }) as unknown,
      }),
    ]);
    const reads = fake.calls.slice(before).filter((call) => !call.single);
    expect(reads.map((call) => call.table)).toEqual(['aoi_sets']);
    snapshot = await repository.getSnapshot();
    expect(snapshot.dataset.aoiSets[0]).toMatchObject({ status: 'approved', reviewedBy: 'RA-02', approvedBy: 'RA-01' });
    expect(snapshot.versions[setId ?? '']).toBe(3);
  });

  it('creates a spread decision without its time, and reads it back with the server time', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    const record = {
      id: 'RL-SD-0001',
      conditionId: uuid(5),
      editionId: uuid(50),
      sequence: 3,
      revision: 1,
      decision: 'not_presented' as const,
      reason: 'spread_skipped' as const,
      decidedBy: 'RA-01',
      decidedAt: '2030-01-01T00:00:00.000Z',
    };
    const receipt = await repository.save([{ kind: 'create', entity: 'spreadDecision', record }]);
    const id = receipt.createdIds['RL-SD-0001'];
    expect(fake.rpcCalls[0]?.args.p_operations).toEqual([
      {
        entity: 'spread_decision',
        kind: 'create',
        id,
        values: {
          condition_id: uuid(5),
          edition_id: uuid(50),
          sequence_position: 3,
          revision: 1,
          decision: 'not_presented',
          reason_code: 'spread_skipped',
          decided_by_member_id: MEMBERSHIP_ID,
        },
      },
    ]);
    const snapshot = await repository.getSnapshot();
    expect(snapshot.dataset.spreadDecisions).toEqual([{ ...record, id, decidedAt: SERVER_NOW }]);
    await expect(
      repository.save([{ kind: 'create', entity: 'spreadDecision', record: { ...record, id: 'RL-SD-0002', decidedBy: 'RA-99' } }]),
    ).rejects.toBeInstanceOf(WriteError);
  });

  it('sends a structure and an integrity decision with the member from the session, and no time', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    const decidedAt = '2030-01-01T00:00:00.000Z';
    await repository.save([
      {
        kind: 'create',
        entity: 'editionStructure',
        record: { id: 'RL-ES-1', editionId: uuid(50), revision: 1, entries: [{ sequence: 1, role: 'story_spread', researchNumber: 1, isExpected: true }], decidedBy: 'RA-01', decidedAt },
      },
      {
        kind: 'create',
        entity: 'integrityDecision',
        record: { id: 'RL-ID-1', findingType: 'excluded_but_counted', subjectSha256: 'a'.repeat(64), evidenceSha256: 'b'.repeat(64), conditionId: uuid(5), recordingId: null, runId: null, revision: 1, resolution: 'keep', reason: 'source_checked', decidedBy: 'RA-01', decidedAt },
      },
    ]);
    const operations = fake.rpcCalls[0]?.args.p_operations as { entity: string; values: Record<string, unknown> }[];
    expect(operations.map((entry) => entry.entity)).toEqual(['edition_structure', 'integrity_decision']);
    expect(operations[0]?.values).toMatchObject({
      edition_id: uuid(50),
      revision: 1,
      entries: [{ sequence: 1, role: 'story_spread', research_number: 1, is_expected: true }],
      decided_by_member_id: MEMBERSHIP_ID,
    });
    expect(operations[1]?.values).toMatchObject({ finding_type: 'excluded_but_counted', resolution: 'keep', reason_code: 'source_checked', condition_id: uuid(5), decided_by_member_id: MEMBERSHIP_ID });
    expect(JSON.stringify(operations)).not.toContain(decidedAt);
  });

  it('rejects an AOI set by someone who is not a member, and never sends a version that is not stored', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    const image = referenceImage('RL-IMG-0001', 'RL-ED-001', 1);
    await expect(
      repository.save([{ kind: 'create', entity: 'aoiSet', record: aoiSet('RL-AOI-00001', image, { createdBy: 'RA-99', editedBy: 'RA-99' }) }]),
    ).rejects.toBeInstanceOf(WriteError);
    expect(fake.rpcCalls).toHaveLength(0);
  });

  it('never updates a reference image, and rejects a segment by someone who is not a member', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    await repository.save([
      { kind: 'create', entity: 'stimulusEdition', record: stimulusEdition('RL-ED-001', { storyId: 'story_a' }) },
    ]);
    const calls = fake.rpcCalls.length;
    await expect(
      repository.save([
        {
          kind: 'update',
          entity: 'referenceImage',
          record: referenceImage(uuid(999), uuid(998), 2),
          expectedVersion: 1,
        },
      ]),
    ).rejects.toBeInstanceOf(WriteError);
    await expect(
      repository.save([
        {
          kind: 'create',
          entity: 'spreadSegment',
          record: spreadSegment('RL-SEG-00001', RECORDING, uuid(999), 0, 1_000, { reviewerId: 'RA-99' }),
        },
      ]),
    ).rejects.toMatchObject({ reason: 'unknown_reference' });
    expect(fake.rpcCalls).toHaveLength(calls);
  });

  it('saves an analysis run and its decisions in one call: hashes, counts and totals only, deciders as memberships', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    const sha = (character: string) => character.repeat(64);
    const clientTime = '2030-01-01T00:00:00.000Z';
    const edition = stimulusEdition('RL-ED-001', { storyId: 'story_a', editionCode: 'TEST-HE-1' });
    const image = referenceImage('RL-IMG-0001', 'RL-ED-001', 1, { sha256: sha('e') });
    const run: AnalysisRun = {
      id: 'RL-AR-001',
      code: 'PILOT-1',
      measurementSource: 'pupil_aoi',
      durationUnit: 'ms',
      startUnit: 'ms',
      metricsUnit: null,
      fixationColumns: { duration: sha('a') },
      metricsColumns: {},
      cdiScoringVerified: false,
      decidedBy: 'RA-01',
      decidedAt: clientTime,
      archivedOn: null,
    };
    const label: AnalysisLabelAssignment = {
      id: 'RL-AL-00001',
      runId: run.id,
      kind: 'generic_aoi_label',
      labelSha256: sha('b'),
      assignment: 'print',
      decidedBy: 'RA-01',
      decidedAt: clientTime,
    };
    const source: AnalysisSourceFile = {
      id: 'RL-AF-00001',
      runId: run.id,
      sha256: sha('c'),
      kind: 'generic_fixations',
      byteSize: 2048,
      rowCount: 12,
      groupSha256: null,
      decidedBy: 'RA-01',
      decidedAt: clientTime,
    };
    const aoi: AnalysisAoiVersion = {
      id: 'RL-AV-0001',
      referenceImageId: image.id,
      code: 'AOI-1',
      decidedBy: 'RA-01',
      decidedAt: clientTime,
    };
    const zero = { ms: 0, count: 0 };
    const review: AnalysisSectionReview = {
      id: 'RL-AS-00001',
      runId: run.id,
      sectionSha256: sha('d'),
      logicalSha256: sha('f'),
      origin: 'generic',
      groupSha256: null,
      recordingId: RECORDING,
      sessionId: SESSION,
      conditionId: uuid(5),
      printedLanguage: 'hebrew',
      decision: 'approved',
      reason: null,
      referenceImageId: image.id,
      aoiVersionId: aoi.id,
      sourceFileSha256s: [sha('c')],
      labelSha256s: [sha('b')],
      contextSha256: sha('1'),
      configurationSha256: sha('2'),
      dataSha256: sha('3'),
      rowCount: 12,
      quarantinedRowCount: 0,
      totals: {
        print: { ms: 1000.5, count: 2 },
        illustration: { ms: 9000, count: 3 },
        other_print: zero,
        other_page: zero,
        off_book: { ms: 0, count: 1 },
        mapping_missing: zero,
        unknown: zero,
      },
      local: null,
      flags: [],
      quarantineReasons: [],
      decidedBy: 'RA-01',
      decidedAt: clientTime,
    };
    const choice: AnalysisSessionChoice = {
      id: 'RL-AX-00001',
      runId: run.id,
      childId: CHILD,
      sessionId: SESSION,
      decidedBy: 'RA-01',
      decidedAt: clientTime,
    };
    const receipt = await repository.save([
      { kind: 'create', entity: 'stimulusEdition', record: edition },
      { kind: 'create', entity: 'referenceImage', record: image },
      { kind: 'create', entity: 'analysisRun', record: run },
      { kind: 'create', entity: 'analysisLabelAssignment', record: label },
      { kind: 'create', entity: 'analysisSourceFile', record: source },
      { kind: 'create', entity: 'analysisAoiVersion', record: aoi },
      { kind: 'create', entity: 'analysisSectionReview', record: review },
      { kind: 'create', entity: 'analysisSessionChoice', record: choice },
    ]);
    const id = (local: string) => receipt.createdIds[local] ?? '';
    expect(fake.rpcCalls).toHaveLength(1);
    const operations = fake.rpcCalls[0]?.args.p_operations as RpcOperation[];
    expect(operations.find((operation) => operation.entity === 'analysis_run')).toEqual({
      entity: 'analysis_run',
      kind: 'create',
      id: id(run.id),
      values: {
        code: 'PILOT-1',
        measurement_source: 'pupil_aoi',
        duration_unit: 'ms',
        start_unit: 'ms',
        metrics_unit: null,
        fixation_columns: { duration: sha('a') },
        metrics_columns: {},
        cdi_scoring_verified: false,
        decided_by_member_id: MEMBERSHIP_ID,
      },
    });
    expect(operations.find((operation) => operation.entity === 'analysis_section_review')?.values).toMatchObject({
      run_id: id(run.id),
      recording_id: RECORDING,
      session_id: SESSION,
      reference_image_id: id(image.id),
      aoi_version_id: id(aoi.id),
      decision: 'approved',
      reason_code: null,
      measurement_source: 'pupil_aoi',
      aoi_set_id: null,
      coordinate_verification_id: null,
      ignore_ms: null,
      print_ms: 1000.5,
      off_book_count: 1,
      decided_by_member_id: MEMBERSHIP_ID,
    });
    const sent = JSON.stringify(operations);
    for (const absent of ['decided_at', clientTime, 'RA-01', '.csv', 'PRINT', 'header']) {
      expect(sent, absent).not.toContain(absent);
    }

    // נקרא בחזרה כפי שנשמר, עם המזהים של השרת ומועד ההחלטה של השרת.
    const { dataset } = await repository.getSnapshot();
    expect(dataset.analysisRuns).toEqual([{ ...run, id: id(run.id), decidedAt: SERVER_NOW }]);
    expect(dataset.analysisLabelAssignments).toEqual([{ ...label, id: id(label.id), runId: id(run.id), decidedAt: SERVER_NOW }]);
    expect(dataset.analysisSourceFiles).toEqual([{ ...source, id: id(source.id), runId: id(run.id), decidedAt: SERVER_NOW }]);
    expect(dataset.analysisAoiVersions).toEqual([
      { ...aoi, id: id(aoi.id), referenceImageId: id(image.id), decidedAt: SERVER_NOW },
    ]);
    expect(dataset.analysisSectionReviews).toEqual([
      {
        ...review,
        id: id(review.id),
        runId: id(run.id),
        referenceImageId: id(image.id),
        aoiVersionId: id(aoi.id),
        decidedAt: SERVER_NOW,
      },
    ]);
    expect(dataset.analysisSessionChoices).toEqual([{ ...choice, id: id(choice.id), runId: id(run.id), decidedAt: SERVER_NOW }]);

    // ריצה מתעדכנת (גם מצב הארכיון נשלח); קובץ מקור וגרסת AOI אינם מתעדכנים לעולם.
    await repository.save([
      {
        kind: 'update',
        entity: 'analysisRun',
        record: { ...run, id: id(run.id), durationUnit: 's', archivedOn: TODAY },
        expectedVersion: 1,
      },
    ]);
    expect(fake.rpcCalls[1]?.args.p_operations).toEqual([
      expect.objectContaining({
        entity: 'analysis_run',
        kind: 'update',
        id: id(run.id),
        version: 1,
        values: expect.objectContaining({ duration_unit: 's', archived: true }) as unknown,
      }),
    ]);
    const calls = fake.rpcCalls.length;
    await expect(
      repository.save([
        {
          kind: 'update',
          entity: 'analysisSourceFile',
          record: { ...source, id: id(source.id), runId: id(run.id), rowCount: 13 },
          expectedVersion: 1,
        },
      ]),
    ).rejects.toMatchObject({ reason: 'invalid' });
    expect(fake.rpcCalls).toHaveLength(calls);
  });

  it('saves a local decision with its AOI version and verification, reads its history, and sends only the withdrawal of a verification', async () => {
    const { repository, fake } = setup();
    await repository.getSnapshot();
    const sha = (character: string) => character.repeat(64);
    const decided = { decidedBy: 'RA-01', decidedAt: '2030-01-01T00:00:00.000Z' };
    const image = referenceImage('RL-IMG-0001', 'RL-ED-001', 1, { sha256: sha('e') });
    const set = aoiSet('RL-AOI-0001', image);
    const run: AnalysisRun = {
      id: 'RL-AR-001',
      code: 'LOCAL-1',
      measurementSource: 'local_aoi',
      durationUnit: null,
      startUnit: null,
      metricsUnit: null,
      fixationColumns: {},
      metricsColumns: {},
      cdiScoringVerified: false,
      archivedOn: null,
      ...decided,
    };
    const verification: AnalysisCoordinateVerification = {
      id: 'RL-AP-0001',
      runId: run.id,
      groupSha256: sha('a'),
      referenceImageId: image.id,
      libraryImageSha256: sha('e'),
      exportImageSha256: sha('e'),
      imageWidthPx: 64,
      imageHeightPx: 40,
      dimensionBasis: 'content',
      sourceFormat: 'pupil_reference_image_fixations',
      convention: 'top_left_y_down_px',
      checks: ['source_format', 'image_identity', 'horizontal_orientation', 'vertical_orientation', 'scale'],
      knownPoints: { top_left: 'match', top_right: 'no_points', bottom_left: 'no_points', bottom_right: 'match' },
      withdrawnBy: null,
      withdrawnAt: null,
      ...decided,
    };
    const zero = { ms: 0, count: 0 };
    const review: AnalysisSectionReview = {
      id: 'RL-AS-00001',
      runId: run.id,
      sectionSha256: sha('d'),
      logicalSha256: sha('f'),
      origin: 'pupil_native',
      groupSha256: sha('a'),
      recordingId: RECORDING,
      sessionId: SESSION,
      conditionId: uuid(5),
      printedLanguage: 'hebrew',
      decision: 'approved',
      reason: null,
      referenceImageId: image.id,
      aoiVersionId: null,
      sourceFileSha256s: [sha('c')],
      labelSha256s: [],
      contextSha256: sha('1'),
      configurationSha256: sha('2'),
      dataSha256: sha('3'),
      rowCount: 4,
      quarantinedRowCount: 0,
      totals: {
        print: { ms: 1500, count: 1 },
        illustration: { ms: 8500, count: 1 },
        other_print: zero,
        other_page: zero,
        off_book: zero,
        mapping_missing: zero,
        unknown: zero,
      },
      local: {
        aoi: { setId: set.id, versionNumber: 1, geometrySha256: set.geometrySha256, imageSha256: sha('e') },
        verificationId: verification.id,
        algorithm: 'aoi-half-open-1',
        ignore: { ms: 40.5, count: 1 },
        outsideAllAois: { ms: 60, count: 1 },
      },
      flags: [],
      quarantineReasons: [],
      ...decided,
    };
    const receipt = await repository.save([
      { kind: 'create', entity: 'stimulusEdition', record: stimulusEdition('RL-ED-001', { storyId: 'story_a' }) },
      { kind: 'create', entity: 'referenceImage', record: image },
      { kind: 'create', entity: 'aoiSet', record: set },
      { kind: 'create', entity: 'analysisRun', record: run },
      { kind: 'create', entity: 'analysisCoordinateVerification', record: verification },
      { kind: 'create', entity: 'analysisSectionReview', record: review },
    ]);
    const id = (local: string) => receipt.createdIds[local] ?? '';
    const created = fake.rpcCalls[0]?.args.p_operations as RpcOperation[];
    expect(created.find((operation) => operation.entity === 'analysis_run')?.values?.measurement_source).toBe('local_aoi');
    expect(created.find((operation) => operation.entity === 'analysis_section_review')?.values).toMatchObject({
      measurement_source: 'local_aoi',
      aoi_version_id: null,
      aoi_set_id: id(set.id),
      aoi_set_version: 1,
      aoi_geometry_sha256: set.geometrySha256,
      aoi_image_sha256: sha('e'),
      coordinate_verification_id: id(verification.id),
      classification_algorithm: 'aoi-half-open-1',
      ignore_ms: 40.5,
      outside_all_aois_count: 1,
    });
    const stored = (await repository.getSnapshot()).dataset;
    const storedReview = stored.analysisSectionReviews[0];
    const storedVerification = stored.analysisCoordinateVerifications[0];
    if (storedReview === undefined || storedVerification === undefined) throw new Error('not read back');
    expect(storedReview.local).toEqual({
      ...review.local,
      aoi: { setId: id(set.id), versionNumber: 1, geometrySha256: set.geometrySha256, imageSha256: sha('e') },
      verificationId: id(verification.id),
    });
    expect(storedVerification).toEqual({
      ...verification,
      id: id(verification.id),
      runId: id(run.id),
      referenceImageId: id(image.id),
      decidedAt: SERVER_NOW,
    });

    // ביטול: המצב הקודם נקרא בחזרה מההיסטוריה, והאימות נשלח כביטול בלבד.
    await repository.save([
      { kind: 'update', entity: 'analysisSectionReview', record: { ...storedReview, decision: 'withdrawn' }, expectedVersion: 1 },
      {
        kind: 'update',
        entity: 'analysisCoordinateVerification',
        record: { ...storedVerification, withdrawnBy: 'RA-01', withdrawnAt: decided.decidedAt },
        expectedVersion: 1,
      },
    ]);
    const updates = fake.rpcCalls[1]?.args.p_operations as RpcOperation[];
    expect(updates.find((operation) => operation.entity === 'analysis_coordinate_verification')?.values).toEqual({
      withdrawn_by_member_id: MEMBERSHIP_ID,
    });
    expect(updates.find((operation) => operation.entity === 'analysis_section_review')?.values).not.toHaveProperty(
      'measurement_source',
    );
    const after = (await repository.getSnapshot()).dataset;
    expect(after.analysisCoordinateVerifications[0]).toMatchObject({ withdrawnBy: 'RA-01', withdrawnAt: SERVER_NOW });
    expect(after.analysisSectionReviews[0]?.decision).toBe('withdrawn');
    expect(after.analysisReviewHistory).toHaveLength(1);
    expect(after.analysisReviewHistory[0]).toMatchObject({ reviewId: id(review.id), reviewVersion: 1, review: storedReview });
  });

  it('records an analysis export with hashes, counts and codes only, and refuses an exporter who is not a member', async () => {
    const { repository, fake } = setup('admin');
    await repository.getSnapshot();
    const run: AnalysisRun = {
      id: 'RL-AR-001',
      code: 'PILOT-1',
      measurementSource: 'pupil_aoi',
      durationUnit: null,
      startUnit: null,
      metricsUnit: null,
      fixationColumns: {},
      metricsColumns: {},
      cdiScoringVerified: true,
      decidedBy: 'RA-01',
      decidedAt: SERVER_NOW,
      archivedOn: null,
    };
    const created = await repository.save([{ kind: 'create', entity: 'analysisRun', record: run }]);
    const runId = created.createdIds[run.id] ?? '';
    const record: AnalysisExportRecord = {
      id: 'RL-AE-0001',
      runId,
      analysisStateSha256: '9'.repeat(64),
      specVersion: 'daniel-test-analysis-1',
      files: [
        { name: 'H1_Paired_T_Test.csv', sha256: '8'.repeat(64), rowCount: 1 },
        { name: 'Analysis_Manifest.json', sha256: '7'.repeat(64), rowCount: 0 },
      ],
      warnings: [{ code: 'h3_not_reviewed', count: 2 }],
      childCount: 2,
      h1Count: 1,
      h2Count: 0,
      h3Count: 0,
      exportedBy: 'RA-01',
      exportedAt: '2030-01-01T00:00:00.000Z',
    };
    const receipt = await repository.save([{ kind: 'create', entity: 'analysisExport', record }]);
    expect(fake.rpcCalls[1]?.args.p_operations).toEqual([
      {
        entity: 'analysis_export',
        kind: 'create',
        id: receipt.createdIds[record.id],
        values: {
          run_id: runId,
          analysis_state_sha256: '9'.repeat(64),
          spec_version: 'daniel-test-analysis-1',
          file_names: ['H1_Paired_T_Test.csv', 'Analysis_Manifest.json'],
          file_sha256s: ['8'.repeat(64), '7'.repeat(64)],
          file_row_counts: [1, 0],
          warning_codes: ['h3_not_reviewed'],
          warning_counts: [2],
          child_count: 2,
          h1_count: 1,
          h2_count: 0,
          h3_count: 0,
          exported_by_member_id: MEMBERSHIP_ID,
        },
      },
    ]);
    const { dataset } = await repository.getSnapshot();
    expect(dataset.analysisExports).toEqual([
      { ...record, id: receipt.createdIds[record.id], exportedAt: SERVER_NOW },
    ]);

    const calls = fake.rpcCalls.length;
    await expect(
      repository.save([{ kind: 'create', entity: 'analysisExport', record: { ...record, id: 'RL-AE-0002', exportedBy: 'RA-99' } }]),
    ).rejects.toMatchObject({ reason: 'unknown_reference' });
    expect(fake.rpcCalls).toHaveLength(calls);
  });

  it('archives a recording reference instead of deleting it', async () => {
    const { repository, fake, tables } = setup('admin');
    await repository.getSnapshot();
    await repository.save([{ kind: 'archive', entity: 'recording', id: RECORDING, expectedVersion: 1 }]);

    expect(fake.rpcCalls[0]?.args.p_operations).toEqual([
      { entity: 'recording', kind: 'archive', id: RECORDING, version: 1 },
    ]);
    expect(tables.recordings).toHaveLength(1);
    expect(tables.recordings?.[0]?.archived_at).not.toBeNull();
    expect((await repository.getSnapshot()).dataset.recordings).toEqual([]);
  });

  it.each([
    [failure(400, '42501'), 'forbidden'],
    [failure(409, '23505'), 'duplicate'],
    [failure(404, 'PGRST202'), 'server_outdated'],
    [failure(400, '23514'), 'invalid'],
    [failure(503), 'network'],
    [failure(500, 'XX000'), 'failed'],
  ] as const)('classifies a rejected save without quoting the server (%#)', async (response, reason) => {
    const { repository, fake, onAccessLost } = setup();
    const { child } = await loadedChild(repository);
    fake.setRpcResponder(() => response);

    const attempt = repository.save([
      { kind: 'update', entity: 'participant', record: { ...child, status: 'completed' }, expectedVersion: 1 },
    ]);
    await expect(attempt).rejects.toBeInstanceOf(WriteError);
    await expect(attempt).rejects.toMatchObject({ reason });
    await attempt.catch((error: unknown) => {
      expect(String((error as Error).message)).not.toContain('synthetic failure');
    });
    expect(onAccessLost).not.toHaveBeenCalled();
  });

  it('reports a network failure when the request cannot be sent', async () => {
    const { repository, fake } = setup();
    const { child } = await loadedChild(repository);
    fake.setRpcResponder(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(
      repository.save([
        { kind: 'update', entity: 'participant', record: { ...child, status: 'completed' }, expectedVersion: 1 },
      ]),
    ).rejects.toMatchObject({ reason: 'network' });
    // הנתונים שנקראו נשארים.
    expect((await repository.getSnapshot()).versions[CHILD]).toBe(1);
  });

  it('ends the session when the database rejects the access token', async () => {
    const { repository, fake, onAccessLost } = setup();
    const { child } = await loadedChild(repository);
    fake.setRpcResponder(() => failure(401, 'PGRST301'));
    await expect(
      repository.save([
        { kind: 'update', entity: 'participant', record: { ...child, status: 'completed' }, expectedVersion: 1 },
      ]),
    ).rejects.toMatchObject({ reason: 'access_lost' });
    expect(onAccessLost).toHaveBeenCalledWith('session_expired');
  });

  it('does not write when the role changed to viewer in the meantime', async () => {
    const { repository, fake, tables, onAccessLost } = setup();
    const { child } = await loadedChild(repository);
    const member = tables.study_members?.find((row) => row.id === MEMBERSHIP_ID);
    if (member) member.role = 'viewer';

    await expect(
      repository.save([
        { kind: 'update', entity: 'participant', record: { ...child, status: 'completed' }, expectedVersion: 1 },
      ]),
    ).rejects.toMatchObject({ reason: 'access_lost' });
    expect(fake.rpcCalls).toEqual([]);
    expect(onAccessLost).toHaveBeenCalledWith('access_revoked');
  });

  it('serializes saves, so a second action waits for the first', async () => {
    const { repository, fake } = setup();
    const { child } = await loadedChild(repository);
    const first = repository.save([
      { kind: 'update', entity: 'participant', record: { ...child, status: 'completed' }, expectedVersion: 1 },
    ]);
    const second = repository.save([
      { kind: 'update', entity: 'participant', record: { ...child, status: 'withdrawn' }, expectedVersion: 1 },
    ]);
    await first;
    await expect(second).rejects.toMatchObject({ reason: 'conflict' });
    expect(fake.rpcCalls).toHaveLength(2);
  });
});

describe('classifySaveError', () => {
  it('maps codes, not messages', () => {
    expect(classifySaveError({ code: 'RLC01', message: 'x' }, 400).reason).toBe('conflict');
    expect(classifySaveError({ code: 'RLN01', message: 'x' }, 400).reason).toBe('not_found');
    expect(classifySaveError({ code: '', message: 'x' }, 403).reason).toBe('forbidden');
    expect(classifySaveError({ code: 'PGRST303', message: 'x' }, 401).reason).toBe('access_lost');
    expect(classifySaveError({ code: '', message: 'x' }, 0).reason).toBe('network');
  });

  it('keeps only a record identifier from the details', () => {
    const conflict = classifySaveError(
      { code: 'RLC01', message: 'x', details: `participant:${CHILD}` } as never,
      400,
    );
    expect(conflict.recordId).toBe(CHILD);
    const malformed = classifySaveError(
      { code: 'RLC01', message: 'x', details: 'participant: 007 code' } as never,
      400,
    );
    expect(malformed.recordId).toBeNull();
  });
});

describe('buildRpcChangeSet', () => {
  it('rejects a reference that is neither new nor stored', () => {
    const lookups = {
      storyIdsByCode: new Map<string, string>(),
      memberIdsByCode: new Map<string, string>(),
      memberIds: new Set<string>(),
      recordIds: new Set<string>(),
    };
    expect(() =>
      buildRpcChangeSet(
        [
          {
            kind: 'create',
            entity: 'task',
            record: {
              id: 'RL-T-001',
              title: 'משימה',
              category: 'sessions',
              status: 'open',
              dueOn: null,
              assigneeId: null,
              participantId: 'RL-C-404',
              recordingId: null,
            },
          },
        ],
        lookups,
        () => uuid(500),
      ),
    ).toThrow(WriteError);
  });
});

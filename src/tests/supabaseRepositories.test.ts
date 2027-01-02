import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccessError } from '../repositories';
import { SupabaseAuthRepository } from '../repositories/SupabaseAuthRepository';
import { SupabaseStudyRepository, type StudyAccessScope } from '../repositories/SupabaseStudyRepository';
import { COLUMNS } from '../repositories/supabaseRows';
import {
  createFakeSupabase,
  failure,
  ok,
  tableResponder,
  type QueryCall,
  type Responder,
} from './fakeSupabase';

// כל השורות בדויות ומזוהות בקודים בלבד, כמו בנתוני ההדגמה.
const STUDY_ID = 'study-1';
const OTHER_STUDY_ID = 'study-2';
const MEMBERSHIP_ID = 'member-01';
const TODAY = '2026-12-18';

const SCOPE: StudyAccessScope = { studyId: STUDY_ID, membershipId: MEMBERSHIP_ID, role: 'researcher' };

function databaseTables() {
  const inStudy = { study_id: STUDY_ID, version: 1 };
  return {
    studies: [
      { id: STUDY_ID, name: 'מחקר סינתטי', data_origin: 'synthetic', archived_at: null, analysis_exports_enabled: false },
      { id: OTHER_STUDY_ID, name: 'מחקר אחר', data_origin: 'synthetic', archived_at: null, analysis_exports_enabled: false },
    ],
    study_members: [
      { id: MEMBERSHIP_ID, ...inStudy, user_id: 'user-1', role: 'researcher', status: 'active', researcher_code: 'RA-01' },
      { id: 'member-02', ...inStudy, user_id: 'user-2', role: 'viewer', status: 'active', researcher_code: null },
    ],
    stories: [
      { id: 'story-2', ...inStudy, code: 'story_b', title_he: 'ספר ב', title_en: 'Book B' },
      { id: 'story-1', ...inStudy, code: 'story_a', title_he: 'ספר א', title_en: 'Book A' },
    ],
    participants: [
      {
        id: 'part-01',
        ...inStudy,
        role: 'child',
        participant_code: '007',
        dyad_code: 'D-007',
        family_code: null,
        sex: 'female',
        language_exposure: [{ language: 'he', percent: 80 }, { language: 'en', percent: null }],
        status: 'active',
        registered_on: '2026-10-01',
        archived_at: null,
      },
      {
        id: 'part-02',
        ...inStudy,
        role: 'caregiver',
        participant_code: null,
        dyad_code: 'D-007',
        family_code: null,
        sex: null,
        language_exposure: null,
        status: 'active',
        registered_on: '2026-10-01',
        archived_at: null,
      },
      {
        id: 'part-03',
        ...inStudy,
        role: 'child',
        participant_code: '012A',
        dyad_code: 'D-012A',
        family_code: 'F-1',
        sex: 'male',
        language_exposure: [],
        status: 'withdrawn',
        registered_on: null,
        archived_at: '2026-11-20T10:00:00Z',
      },
      // שורה של מחקר אחר: אסור שתיקרא.
      {
        id: 'part-99',
        study_id: OTHER_STUDY_ID,
        version: 1,
        role: 'child',
        participant_code: '999',
        dyad_code: 'D-999',
        family_code: null,
        sex: 'female',
        language_exposure: [],
        status: 'active',
        registered_on: null,
        archived_at: null,
      },
    ],
    sessions: [
      {
        id: 'sess-01',
        ...inStudy,
        participant_id: 'part-01',
        sequence_number: 1,
        status: 'completed',
        experiment_date: '2026-11-02',
        age_months: '38.5',
        researcher_member_id: MEMBERSHIP_ID,
        protocol_version: 'v1',
        assigned_order: 'A',
        participation: 'partial',
        completion_reason: 'ended_early',
        interruption_reasons: ['child_fatigue'],
        archived_at: null,
      },
      {
        id: 'sess-02',
        ...inStudy,
        participant_id: 'part-01',
        sequence_number: 2,
        status: 'scheduled',
        experiment_date: null,
        age_months: null,
        researcher_member_id: 'member-02',
        protocol_version: null,
        assigned_order: null,
        participation: 'unknown',
        completion_reason: null,
        interruption_reasons: [],
        archived_at: '2026-11-30T08:00:00Z',
      },
    ],
    experimental_conditions: [
      {
        id: 'cond-01',
        ...inStudy,
        session_id: 'sess-01',
        condition_type: 'hebrew',
        story_id: 'story-1',
        printed_language: 'hebrew',
        presentation_order: 1,
        participation: 'full',
        spreads_presented: 6,
        interruption_reason: null,
      },
      {
        id: 'cond-02',
        ...inStudy,
        session_id: 'sess-02',
        condition_type: 'english',
        story_id: null,
        printed_language: null,
        presentation_order: null,
        participation: 'unknown',
        spreads_presented: null,
        interruption_reason: null,
      },
    ],
    recordings: [
      {
        id: 'rec-01',
        ...inStudy,
        session_id: 'sess-01',
        condition_id: 'cond-01',
        pupil_cloud_recording_id: null,
        duration_seconds: 312,
        recorded_at: '2026-03-10T08:15:30.123456+00:00',
        availability: 'available',
        quality_review: 'approved',
        mapping_status: 'in_progress',
        aoi_status: 'not_started',
        quality_flags: [],
        classification_status: 'verified',
        observed_story_id: 'story-1',
        observed_printed_language: 'hebrew',
        archived_at: null,
      },
      {
        id: 'rec-02',
        ...inStudy,
        session_id: 'sess-01',
        condition_id: 'cond-01',
        pupil_cloud_recording_id: null,
        duration_seconds: null,
        recorded_at: null,
        availability: 'missing',
        quality_review: 'not_reviewed',
        mapping_status: 'not_started',
        aoi_status: 'not_started',
        quality_flags: [],
        classification_status: 'pending',
        observed_story_id: null,
        observed_printed_language: null,
        archived_at: '2026-12-01T00:00:00Z',
      },
    ],
    questionnaires: [
      {
        id: 'quest-01',
        ...inStudy,
        participant_id: 'part-01',
        session_id: null,
        questionnaire_type: 'CDI-III',
        questionnaire_version: null,
        status: 'completed',
        completed_on: '2026-11-10',
        vocabulary_score: 0,
        grammatical_complexity_score: null,
        language_use_score: '7',
        archived_at: null,
      },
    ],
    tasks: [
      { id: 'task-01', ...inStudy, title: 'בדיקת איכות', category: 'quality_review', status: 'open', due_on: null, assignee_member_id: MEMBERSHIP_ID, participant_id: 'part-01', recording_id: null, archived_at: null },
      { id: 'task-02', ...inStudy, title: 'משימה בארכיון', category: 'mapping', status: 'done', due_on: null, assignee_member_id: null, participant_id: null, recording_id: null, archived_at: '2026-12-01T00:00:00Z' },
    ],
    page_turn_codings: [] as ({ id: string } & Record<string, unknown>)[],
    h3_decisions: [] as ({ id: string } & Record<string, unknown>)[],
    stimulus_editions: [] as ({ id: string } & Record<string, unknown>)[],
    reference_images: [] as ({ id: string } & Record<string, unknown>)[],
    spread_segments: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_runs: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_source_files: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_label_assignments: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_reference_confirmations: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_coordinate_verifications: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_section_review_history: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_aoi_versions: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_section_reviews: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_session_choices: [] as ({ id: string } & Record<string, unknown>)[],
    analysis_exports: [] as ({ id: string } & Record<string, unknown>)[],
    spread_decisions: [] as ({ id: string } & Record<string, unknown>)[],
    edition_structures: [] as ({ id: string } & Record<string, unknown>)[],
    integrity_decisions: [] as ({ id: string } & Record<string, unknown>)[],
  };
}

type Tables = ReturnType<typeof databaseTables>;

function setup(options: { tables?: Tables; serverMaxRows?: number; respond?: Responder } = {}) {
  const tables = options.tables ?? databaseTables();
  const fake = createFakeSupabase(options.respond ?? tableResponder(tables, options.serverMaxRows));
  const onAccessLost = vi.fn();
  let sequence = 0;
  const repository = new SupabaseStudyRepository(fake.client, SCOPE, onAccessLost, {
    today: () => TODAY,
    // מזהים צפויים לרשומות חדשות, במבנה UUID.
    newId: () => {
      sequence += 1;
      return `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`;
    },
  });
  return { fake, onAccessLost, repository, tables };
}

/** עונה לבדיקת החברות לפי הטבלאות, ולשאילתות שאחריה – לפי `then`. */
function afterMembership(tables: Tables, then: Responder): Responder {
  const base = tableResponder(tables);
  return (call) => (call.table === 'study_members' && call.single ? base(call) : then(call));
}

describe('SupabaseStudyRepository', () => {
  it('loads one study and maps it to the application model', async () => {
    const { repository, onAccessLost } = setup();
    const dataset = await repository.getDataset();

    expect(dataset.origin).toBe('synthetic');
    expect(dataset.asOf).toBe(TODAY);
    // הקודים נשמרים כמחרוזות, כולל אפסים מובילים וסיומות.
    expect(dataset.participants.map((participant) => participant.role === 'child' && participant.code)).toEqual([
      '007',
      false,
      '012A',
    ]);
    expect(dataset.participants.find((participant) => participant.id === 'part-03')?.archivedOn).toMatch(
      /^2026-11-2\d$/,
    );
    // סיפור מזוהה בקוד הקטלוג, לא במזהה השורה.
    expect(dataset.stories.map((story) => story.id)).toEqual(['story_a', 'story_b']);
    expect(dataset.conditions).toEqual([
      expect.objectContaining({ id: 'cond-01', storyId: 'story_a', spreadsPresented: 6 }),
    ]);
    // מפגש בארכיון אינו נטען, וגם לא התנאים וההקלטות שלו.
    expect(dataset.sessions).toEqual([
      expect.objectContaining({ id: 'sess-01', ageMonths: 38.5, researcherId: 'RA-01' }),
    ]);
    expect(dataset.recordings.map((recording) => recording.id)).toEqual(['rec-01']);
    // סקירת הסיווג (0009): הסיפור שנצפה מתורגם לקוד שלו בקטלוג, לא למזהה השורה.
    expect(dataset.recordings[0]).toMatchObject({
      classificationStatus: 'verified',
      observedStoryId: 'story_a',
      observedPrintedLanguage: 'hebrew',
    });
    // null נשאר null, ואפס נשאר אפס.
    expect(dataset.questionnaires).toEqual([
      expect.objectContaining({ vocabularyScore: 0, grammaticalComplexityScore: null, languageUseScore: 7 }),
    ]);
    expect(dataset.tasks.map((task) => task.id)).toEqual(['task-01']);
    expect(onAccessLost).not.toHaveBeenCalled();
  });

  it('reads only explicit columns, and only rows of the authorized study', async () => {
    const { repository, fake } = setup();
    await repository.getDataset();

    expect(fake.calls.every((call) => call.columns !== '' && !call.columns.includes('*'))).toBe(true);
    const tableReads = fake.calls.filter((call) => !call.single);
    expect(tableReads.map((call) => call.table).sort()).toEqual(
      [
        'experimental_conditions',
        'participants',
        'questionnaires',
        'recordings',
        'sessions',
        'stories',
        'study_members',
        'tasks',
      ]
        .flatMap((table) => [table, table])
        // טבלה ריקה נקראת בבקשה אחת: העמוד הריק הראשון מסיים את הקריאה.
        .concat('page_turn_codings', 'h3_decisions', 'stimulus_editions', 'reference_images', 'spread_segments')
        .concat('analysis_runs', 'analysis_source_files', 'analysis_label_assignments', 'analysis_reference_confirmations', 'analysis_coordinate_verifications', 'analysis_aoi_versions', 'analysis_section_reviews', 'analysis_section_review_history', 'analysis_session_choices', 'analysis_exports', 'aoi_sets', 'spread_decisions', 'edition_structures', 'integrity_decisions')
        .sort(),
    );
    for (const call of tableReads) {
      expect(call.filters).toContainEqual(['eq', 'study_id', STUDY_ID]);
    }
    expect(fake.calls.find((call) => call.table === 'participants')?.columns).toBe(COLUMNS.participants);
  });

  it('loads a study whose database has no spread decisions yet, and no other missing table', async () => {
    const without = (missing: string): Responder => {
      const base = tableResponder(databaseTables());
      return (call) => (call.table === missing ? failure(404, 'PGRST205') : base(call));
    };
    const { repository } = setup({ respond: without('spread_decisions') });
    const dataset = await repository.getDataset();
    expect(dataset.spreadDecisions).toBeNull();
    expect(dataset.participants.length).toBeGreaterThan(0);
    expect((await setup().repository.getDataset()).spreadDecisions).toEqual([]);
    // המבנה המחקרי והחלטות התקינות הוקמו יחד במיגרציה 0021.
    const older = await setup({ respond: without('edition_structures') }).repository.getDataset();
    expect([older.editionStructures, older.spreadDecisions]).toEqual([null, []]);
    expect((await setup({ respond: without('integrity_decisions') }).repository.getDataset()).integrityDecisions).toBeNull();
    await expect(setup({ respond: without('aoi_sets') }).repository.getDataset()).rejects.toThrow();
  });

  it('loads page-turn codings with the coder code, keeping archived codings with their date', async () => {
    const tables = databaseTables();
    const fictional = (id: string, sessionId: string) => ({
      id,
      study_id: STUDY_ID,
      version: 1,
      session_id: sessionId,
      condition_type: 'fictional_script',
      story_id: null,
      printed_language: null,
      presentation_order: null,
      participation: 'unknown',
      spreads_presented: null,
      interruption_reason: null,
    });
    tables.experimental_conditions.push(fictional('cond-03', 'sess-01'), fictional('cond-04', 'sess-02'));
    const coding = (id: string, conditionId: string, values: Record<string, unknown>) => ({
      id,
      study_id: STUDY_ID,
      version: 1,
      condition_id: conditionId,
      recording_id: null,
      direction: 'left_to_right',
      presented_open_at_middle: 'unknown',
      first_turn_time_ms: null,
      coder_member_id: MEMBERSHIP_ID,
      coding_version: '1',
      coded_on: '2026-11-05',
      start_captured: null,
      assistance: null,
      reviewed_at: '2026-11-05T09:00:00+00:00',
      archived_at: null,
      ...values,
    });
    tables.page_turn_codings.push(
      coding('code-01', 'cond-03', { recording_id: 'rec-01', first_turn_time_ms: 0, version: 3 }),
      coding('code-02', 'cond-03', {
        direction: 'unclear',
        coder_member_id: 'member-02',
        archived_at: '2026-12-01T12:00:00Z',
      }),
      // קידוד של מפגש בארכיון אינו נטען, כמו התנאי שלו.
      coding('code-03', 'cond-04', {}),
    );
    const { repository } = setup({ tables });
    const snapshot = await repository.getSnapshot();

    expect(snapshot.dataset.pageTurnCodings).toEqual([
      {
        id: 'code-01',
        conditionId: 'cond-03',
        recordingId: 'rec-01',
        direction: 'left_to_right',
        presentedOpenAtMiddle: 'unknown',
        // אפס הוא זמן אמיתי (תחילת ההקלטה), לא ערך חסר.
        firstTurnTimeMs: 0,
        coderId: 'RA-01',
        codingVersion: '1',
        codedOn: '2026-11-05',
        startCaptured: null,
        assistance: null,
        reviewedAt: '2026-11-05T09:00:00+00:00',
        archivedOn: null,
      },
      expect.objectContaining({ id: 'code-02', coderId: 'member-02', archivedOn: '2026-12-01' }),
    ]);
    expect(snapshot.versions['code-01']).toBe(3);
  });

  it('loads observations and H3 decisions with researcher codes, only for children', async () => {
    const tables = databaseTables();
    tables.experimental_conditions.push({
      id: 'cond-03',
      study_id: STUDY_ID,
      version: 1,
      session_id: 'sess-01',
      condition_type: 'fictional_script',
      story_id: null,
      printed_language: null,
      presentation_order: null,
      participation: 'full',
      spreads_presented: null,
      interruption_reason: null,
    });
    tables.page_turn_codings.push({
      id: 'code-01',
      study_id: STUDY_ID,
      version: 2,
      condition_id: 'cond-03',
      recording_id: null,
      direction: 'right_to_left',
      presented_open_at_middle: 'yes',
      first_turn_time_ms: 8_600,
      coder_member_id: MEMBERSHIP_ID,
      coding_version: '2',
      coded_on: '2026-11-05',
      start_captured: 'no',
      assistance: 'independent',
      reviewed_at: '2026-11-05T09:00:00.123456+00:00',
      archived_at: null,
    });
    const decision = (id: string, values: Record<string, unknown>) => ({
      id,
      study_id: STUDY_ID,
      version: 1,
      participant_id: 'part-01',
      outcome: 'approved',
      coding_id: 'code-01',
      reason: 'start_verified',
      decided_by_member_id: MEMBERSHIP_ID,
      decided_at: '2026-11-06T10:00:00+00:00',
      archived_at: null,
      ...values,
    });
    tables.h3_decisions.push(
      decision('dec-01', { version: 4 }),
      decision('dec-02', {
        outcome: 'excluded',
        coding_id: null,
        reason: 'video_insufficient',
        decided_by_member_id: 'member-02',
        archived_at: '2026-11-06T09:00:00Z',
      }),
      // הכרעה שאינה של ילד/ה אינה נטענת.
      decision('dec-03', { participant_id: 'part-02' }),
    );
    const { repository } = setup({ tables });
    const snapshot = await repository.getSnapshot();

    expect(snapshot.dataset.pageTurnCodings).toEqual([
      expect.objectContaining({
        id: 'code-01',
        codingVersion: '2',
        startCaptured: 'no',
        assistance: 'independent',
        reviewedAt: '2026-11-05T09:00:00.123456+00:00',
      }),
    ]);
    expect(snapshot.dataset.h3Decisions).toEqual([
      {
        id: 'dec-01',
        childId: 'part-01',
        outcome: 'approved',
        codingId: 'code-01',
        reason: 'start_verified',
        decidedBy: 'RA-01',
        decidedAt: '2026-11-06T10:00:00+00:00',
        archivedOn: null,
      },
      expect.objectContaining({ id: 'dec-02', outcome: 'excluded', codingId: null, archivedOn: '2026-11-06' }),
    ]);
    expect(snapshot.versions['dec-01']).toBe(4);
  });

  it('loads the stimulus library with story codes and reviewer codes, and no image content', async () => {
    const tables = databaseTables();
    const edition = (id: string, values: Record<string, unknown>) => ({
      id,
      study_id: STUDY_ID,
      version: 1,
      story_id: 'story-1',
      printed_language: 'hebrew',
      edition_code: 'TEST-HE-1',
      archived_at: null,
      ...values,
    });
    tables.stimulus_editions.push(
      edition('ed-01', { version: 3 }),
      edition('ed-02', {
        story_id: null,
        printed_language: 'fictional_script',
        edition_code: 'TEST-FS-1',
        archived_at: '2026-12-01T08:00:00Z',
      }),
    );
    const image = (id: string, values: Record<string, unknown>) => ({
      id,
      study_id: STUDY_ID,
      version: 1,
      edition_id: 'ed-01',
      sequence_position: 2,
      image_kind: 'spread',
      revision: 1,
      content_sha256: 'ab'.repeat(32),
      width_px: 1600,
      height_px: 1000,
      byte_size: 524_288,
      page_label: '2-3',
      ...values,
    });
    tables.reference_images.push(
      image('img-01', {}),
      image('img-02', { revision: 2, content_sha256: 'cd'.repeat(32) }),
      // תמונה של מהדורה שלא נטענה אינה נטענת.
      image('img-03', { edition_id: 'ed-99' }),
    );
    const segment = (id: string, values: Record<string, unknown>) => ({
      id,
      study_id: STUDY_ID,
      version: 1,
      recording_id: 'rec-01',
      reference_image_id: 'img-01',
      start_ms: 1_200,
      end_ms: 9_800,
      timebase: 'scene_video_ms',
      reviewer_member_id: MEMBERSHIP_ID,
      reviewed_at: '2026-12-02T09:00:00.123456+00:00',
      archived_at: null,
      ...values,
    });
    tables.spread_segments.push(
      segment('seg-01', { version: 2 }),
      segment('seg-02', {
        reference_image_id: 'img-02',
        start_ms: 11_000,
        end_ms: 19_000,
        reviewer_member_id: 'member-02',
        archived_at: '2026-12-03T10:00:00Z',
      }),
      // מקטע של תמונה שלא נטענה אינו נטען.
      segment('seg-03', { reference_image_id: 'img-03' }),
    );
    const { repository, fake } = setup({ tables });
    const snapshot = await repository.getSnapshot();

    expect(snapshot.dataset.stimulusEditions).toEqual([
      { id: 'ed-01', storyId: 'story_a', printedLanguage: 'hebrew', editionCode: 'TEST-HE-1', archivedOn: null },
      {
        id: 'ed-02',
        storyId: null,
        printedLanguage: 'fictional_script',
        editionCode: 'TEST-FS-1',
        archivedOn: '2026-12-01',
      },
    ]);
    expect(snapshot.dataset.referenceImages.map((entry) => entry.id)).toEqual(['img-01', 'img-02']);
    expect(snapshot.dataset.referenceImages[0]).toEqual({
      id: 'img-01',
      editionId: 'ed-01',
      sequence: 2,
      kind: 'spread',
      revision: 1,
      sha256: 'ab'.repeat(32),
      widthPx: 1600,
      heightPx: 1000,
      byteSize: 524_288,
      pageLabel: '2-3',
    });
    expect(snapshot.dataset.spreadSegments).toEqual([
      {
        id: 'seg-01',
        recordingId: 'rec-01',
        referenceImageId: 'img-01',
        startMs: 1_200,
        endMs: 9_800,
        timebase: 'scene_video_ms',
        reviewerId: 'RA-01',
        reviewedAt: '2026-12-02T09:00:00.123456+00:00',
        archivedOn: null,
      },
      expect.objectContaining({ id: 'seg-02', reviewerId: 'member-02', archivedOn: '2026-12-03' }),
    ]);
    expect(snapshot.versions['ed-01']).toBe(3);
    expect(snapshot.versions['seg-01']).toBe(2);
    // נקראות עמודות מפורשות בלבד, ואין עמודה של תוכן תמונה או של שם קובץ.
    const imageRead = fake.calls.find((call) => call.table === 'reference_images');
    expect(imageRead?.columns).toBe(COLUMNS.referenceImages);
    expect(COLUMNS.referenceImages).not.toMatch(/file|name|path|url|data|bytes/);
  });

  it('refuses to load a spread segment in another timebase', async () => {
    const tables = databaseTables();
    tables.stimulus_editions.push({
      id: 'ed-01',
      study_id: STUDY_ID,
      version: 1,
      story_id: 'story-1',
      printed_language: 'hebrew',
      edition_code: 'TEST-HE-1',
      archived_at: null,
    });
    tables.reference_images.push({
      id: 'img-01',
      study_id: STUDY_ID,
      version: 1,
      edition_id: 'ed-01',
      sequence_position: 1,
      image_kind: 'cover',
      revision: 1,
      content_sha256: 'ab'.repeat(32),
      width_px: 10,
      height_px: 10,
      byte_size: 100,
      page_label: null,
    });
    tables.spread_segments.push({
      id: 'seg-09',
      study_id: STUDY_ID,
      version: 1,
      recording_id: 'rec-01',
      reference_image_id: 'img-01',
      start_ms: 0,
      end_ms: 1_000,
      timebase: 'gaze_ns',
      reviewer_member_id: MEMBERSHIP_ID,
      reviewed_at: '2026-12-02T09:00:00+00:00',
      archived_at: null,
    });
    const { repository } = setup({ tables });
    await expect(repository.getDataset()).rejects.toMatchObject({ code: 'unexpected' });
  });

  it('refuses to load an H3 decision with an outcome outside the model', async () => {
    const tables = databaseTables();
    tables.h3_decisions.push({
      id: 'dec-09',
      study_id: STUDY_ID,
      version: 1,
      participant_id: 'part-01',
      outcome: 'automatic',
      coding_id: null,
      reason: null,
      decided_by_member_id: MEMBERSHIP_ID,
      decided_at: '2026-11-06T10:00:00+00:00',
      archived_at: null,
    });
    const { repository } = setup({ tables });
    await expect(repository.getDataset()).rejects.toMatchObject({ code: 'unexpected' });
  });

  it('refuses to load a page-turn coding with a direction outside the model', async () => {
    const tables = databaseTables();
    tables.page_turn_codings.push({
      id: 'code-09',
      study_id: STUDY_ID,
      version: 1,
      condition_id: 'cond-01',
      recording_id: null,
      direction: 'not_reviewed',
      presented_open_at_middle: 'unknown',
      first_turn_time_ms: null,
      coder_member_id: MEMBERSHIP_ID,
      coding_version: '1',
      coded_on: '2026-11-05',
      start_captured: null,
      assistance: null,
      reviewed_at: '2026-11-05T09:00:00+00:00',
      archived_at: null,
    });
    const { repository } = setup({ tables });
    await expect(repository.getDataset()).rejects.toMatchObject({ code: 'unexpected' });
  });

  it('reads past the server row limit instead of truncating silently', async () => {
    const tables = databaseTables();
    const { repository, fake } = setup({ tables, serverMaxRows: 1 });
    const dataset = await repository.getDataset();

    expect(dataset.participants).toHaveLength(3);
    const participantReads = fake.calls.filter((call: QueryCall) => call.table === 'participants');
    // שלושה עמודים עם שורה אחת, ועמוד ריק שמסיים את הקריאה.
    expect(participantReads).toHaveLength(4);
    expect(participantReads[1]?.filters).toContainEqual(['gt', 'id', 'part-01']);
  });

  it('ends access when the membership was suspended, before reading any research table', async () => {
    const tables = databaseTables();
    const member = tables.study_members[0];
    if (member) member.status = 'suspended';
    const { repository, fake, onAccessLost } = setup({ tables });

    await expect(repository.getDataset()).rejects.toMatchObject({ code: 'access_revoked' });
    expect(onAccessLost).toHaveBeenCalledWith('access_revoked');
    expect(fake.calls.map((call) => call.table)).toEqual(['study_members']);
  });

  it('ends access when the role changed', async () => {
    const tables = databaseTables();
    const member = tables.study_members[0];
    if (member) member.role = 'viewer';
    const { repository, onAccessLost } = setup({ tables });

    await expect(repository.getDataset()).rejects.toMatchObject({ code: 'access_revoked' });
    expect(onAccessLost).toHaveBeenCalledWith('access_revoked');
  });

  it('ends the session when the database rejects the access token (401)', async () => {
    const tables = databaseTables();
    const { repository, onAccessLost } = setup({
      tables,
      respond: afterMembership(tables, (call) =>
        call.table === 'participants' ? failure(401, 'PGRST301') : tableResponder(tables)(call),
      ),
    });

    await expect(repository.getDataset()).rejects.toMatchObject({ code: 'session_expired' });
    expect(onAccessLost).toHaveBeenCalledWith('session_expired');
  });

  it('reports a network failure without ending access and without substitute data', async () => {
    const tables = databaseTables();
    const { repository, onAccessLost } = setup({
      tables,
      respond: afterMembership(tables, () => failure(0)),
    });

    const error: unknown = await repository.getDataset().catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AccessError);
    expect(error).toMatchObject({ code: 'network' });
    expect(onAccessLost).not.toHaveBeenCalled();
  });

  it('fails on an unknown value rather than correcting it, without quoting the value', async () => {
    const tables = databaseTables();
    const session = tables.sessions[0];
    if (session) session.participation = 'SYNTHETIC-UNKNOWN-VALUE';
    const { repository } = setup({ tables });

    const error: unknown = await repository.getDataset().catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: 'unexpected' });
    expect(String((error as Error).message)).not.toContain('SYNTHETIC-UNKNOWN-VALUE');
  });

  it('treats a study the user can no longer read as revoked access', async () => {
    const tables = databaseTables();
    const { repository, onAccessLost } = setup({
      tables,
      respond: afterMembership(tables, (call) =>
        call.table === 'studies' ? ok(null) : tableResponder(tables)(call),
      ),
    });

    await expect(repository.getDataset()).rejects.toMatchObject({ code: 'access_revoked' });
    expect(onAccessLost).toHaveBeenCalledWith('access_revoked');
  });

  it('returns nothing once disposed, even for a load that was already running', async () => {
    const { repository, onAccessLost } = setup();
    const pending = repository.getDataset();
    repository.dispose();

    await expect(pending).rejects.toMatchObject({ code: 'session_expired' });
    await expect(repository.getDataset()).rejects.toMatchObject({ code: 'session_expired' });
    expect(onAccessLost).not.toHaveBeenCalled();
  });
});

describe('SupabaseAuthRepository', () => {
  let fake: ReturnType<typeof createFakeSupabase>;
  let repository: SupabaseAuthRepository;

  beforeEach(() => {
    fake = createFakeSupabase(tableResponder(databaseTables()));
    repository = new SupabaseAuthRepository(fake.client);
  });

  it('signs in with email and password', async () => {
    fake.auth.signInWithPassword.mockResolvedValue({
      data: { user: { id: 'user-1', is_anonymous: false }, session: {} },
      error: null,
    });

    await expect(repository.signIn('researcher@example.test', 'synthetic-password')).resolves.toEqual({
      ok: true,
      user: { id: 'user-1', isAnonymous: false },
    });
    expect(fake.auth.signInWithPassword).toHaveBeenCalledWith({
      email: 'researcher@example.test',
      password: 'synthetic-password',
    });
  });

  it.each([
    ['wrong credentials', new AuthApiError('Invalid login credentials', 400, 'invalid_credentials'), 'invalid_credentials'],
    ['an unconfirmed or banned account', new AuthApiError('Email not confirmed', 400, 'email_not_confirmed'), 'invalid_credentials'],
    ['rate limiting', new AuthApiError('Too many requests', 429, 'over_request_rate_limit'), 'rate_limited'],
    ['a server error', new AuthApiError('Internal error', 500, undefined), 'unavailable'],
    ['a network failure', new AuthRetryableFetchError('Failed to fetch', 0), 'network'],
  ])('maps %s to a generic failure code', async (_name, error, expected) => {
    fake.auth.signInWithPassword.mockResolvedValue({ data: { user: null, session: null }, error });
    await expect(repository.signIn('a@example.test', 'x')).resolves.toEqual({ ok: false, failure: expected });
  });

  it('maps an exception thrown by the library to a network failure', async () => {
    fake.auth.signInWithPassword.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(repository.signIn('a@example.test', 'x')).resolves.toEqual({ ok: false, failure: 'network' });
  });

  it('reads the user’s own memberships, active and suspended', async () => {
    const memberships = await repository.listOwnMemberships('user-1');
    expect(memberships).toEqual([
      { id: MEMBERSHIP_ID, studyId: STUDY_ID, role: 'researcher', status: 'active', researcherCode: 'RA-01' },
    ]);
    expect(fake.calls[0]).toMatchObject({
      table: 'study_members',
      columns: COLUMNS.ownMemberships,
      filters: [['eq', 'user_id', 'user-1']],
    });
  });

  it('classifies an expired token while reading memberships', async () => {
    const expired = new SupabaseAuthRepository(createFakeSupabase(() => failure(401)).client);
    await expect(expired.listOwnMemberships('user-1')).rejects.toMatchObject({ code: 'session_expired' });
  });

  it('reads studies only for the given identifiers, and none for an empty list', async () => {
    await expect(repository.listStudies([])).resolves.toEqual([]);
    expect(fake.calls).toEqual([]);

    await expect(repository.listStudies([STUDY_ID])).resolves.toEqual([
      { id: STUDY_ID, name: 'מחקר סינתטי', dataOrigin: 'synthetic', isArchived: false, analysisExportsEnabled: false },
    ]);
  });

  it('verifies the user with the authentication server', async () => {
    fake.auth.getUser.mockResolvedValueOnce({ data: { user: { id: 'user-1' } }, error: null });
    await expect(repository.verifyUser()).resolves.toEqual({ id: 'user-1', isAnonymous: false });

    fake.auth.getUser.mockResolvedValueOnce({
      data: { user: null },
      error: new AuthApiError('JWT expired', 401, 'bad_jwt'),
    });
    await expect(repository.verifyUser()).rejects.toMatchObject({ code: 'session_expired' });

    fake.auth.getUser.mockResolvedValueOnce({
      data: { user: null },
      error: new AuthRetryableFetchError('Failed to fetch', 0),
    });
    await expect(repository.verifyUser()).rejects.toMatchObject({ code: 'network' });
  });

  it('signs out of this device only, and never throws', async () => {
    await repository.signOut();
    expect(fake.auth.signOut).toHaveBeenCalledWith({ scope: 'local' });

    fake.auth.signOut.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(repository.signOut()).resolves.toBeUndefined();
  });

  it('reports only the end of a session, and stops after unsubscribing', () => {
    const listener = vi.fn();
    const unsubscribe = repository.onSessionEnded(listener);

    fake.emitAuthEvent('TOKEN_REFRESHED');
    fake.emitAuthEvent('SIGNED_OUT');
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    fake.emitAuthEvent('SIGNED_OUT');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

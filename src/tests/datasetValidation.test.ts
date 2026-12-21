import { describe, expect, it } from 'vitest';
import type { StudyDataset } from '../models';
import { validateDataset } from '../services/datasetValidation';
import {
  AS_OF,
  aoiSet,
  at,
  caregiver,
  child,
  conditionsFor,
  datasetOf,
  questionnaire,
  recording,
  rectRegion,
  referenceImage,
  session,
  spreadSegment,
  stimulusEdition,
  unobservedConditionsFor,
} from './fixtures';

/** מערך נתונים תקין: ילד/ה, הורה מלווה, מפגש אחד, שלושה תנאים, הקלטה ושאלון. */
function validDataset(): StudyDataset {
  return datasetOf({
    participants: [child('RL-C-001'), caregiver('RL-P-001')],
    sessions: [session('S1', 'RL-C-001')],
    conditions: conditionsFor('S1', 'A'),
    recordings: [recording('R1', 'S1', 'S1:hebrew')],
    questionnaires: [
      questionnaire('Q1', 'RL-C-001', {
        sessionId: 'S1',
        status: 'completed',
        completedOn: '2026-12-02',
        vocabularyScore: 21,
      }),
    ],
  });
}

function codes(dataset: StudyDataset): string[] {
  return validateDataset(dataset).map((issue) => issue.code);
}

describe('validateDataset', () => {
  it('reports nothing for a consistent dataset', () => {
    expect(validateDataset(validDataset())).toEqual([]);
  });

  it('never modifies or removes the records it checks', () => {
    const dataset = validDataset();
    dataset.participants.push(child('RL-C-001'));
    dataset.recordings.push(recording('R1', 'S9', 'missing', { durationSeconds: -5 }));
    const before = structuredClone(dataset);

    expect(validateDataset(dataset).length).toBeGreaterThan(0);
    expect(dataset).toEqual(before);
  });
});

describe('duplicate identifiers', () => {
  it('reports a duplicate identifier in every kind of record', () => {
    const dataset = validDataset();
    dataset.participants.push(child('RL-C-001', { code: '777' }));
    dataset.sessions.push(session('S1', 'RL-C-001', { sequence: 2 }));
    dataset.conditions.push({ ...at(conditionsFor('S9', 'A'), 1), id: 'S1:hebrew' });
    dataset.recordings.push(recording('R1', 'S1', 'S1:english'));
    dataset.questionnaires.push(questionnaire('Q1', 'RL-C-001'));
    dataset.stories.push({ id: 'no_matter_what', titleHe: 'עותק', titleEn: 'Copy' });
    dataset.tasks.push(
      { id: 'T1', title: 'א', category: 'sessions', status: 'open', dueOn: null, assigneeId: null, participantId: null, recordingId: null },
      { id: 'T1', title: 'ב', category: 'sessions', status: 'open', dueOn: null, assigneeId: null, participantId: null, recordingId: null },
    );

    const duplicates = validateDataset(dataset).filter((issue) => issue.code === 'duplicate_id');
    expect(duplicates.map((issue) => `${issue.entity}:${issue.id}`).sort()).toEqual([
      'condition:S1:hebrew',
      'participant:RL-C-001',
      'questionnaire:Q1',
      'recording:R1',
      'session:S1',
      'story:no_matter_what',
      'task:T1',
    ]);
  });

  it('reports an identifier once, however many times it is repeated', () => {
    const dataset = datasetOf({
      participants: [
        child('RL-C-001', { code: '001' }),
        child('RL-C-001', { code: '002' }),
        child('RL-C-001', { code: '003' }),
      ],
    });
    expect(validateDataset(dataset)).toEqual([
      { code: 'duplicate_id', entity: 'participant', id: 'RL-C-001', detail: null },
    ]);
  });

  it('allows the same identifier in different kinds of record', () => {
    const dataset = validDataset();
    dataset.tasks.push({ id: 'S1', title: 'א', category: 'sessions', status: 'open', dueOn: null, assigneeId: null, participantId: null, recordingId: null });
    expect(validateDataset(dataset)).toEqual([]);
  });
});

describe('references between records', () => {
  it('reports a session, recording or questionnaire that points to a missing record', () => {
    const dataset = validDataset();
    dataset.sessions.push(session('S2', 'RL-C-404'));
    dataset.conditions.push(...unobservedConditionsFor('S2', 'unknown'));
    dataset.sessions[1] = session('S2', 'RL-C-404', { participation: 'unknown' });
    dataset.recordings.push(recording('R2', 'S404', null), recording('R3', 'S1', 'X404'));
    dataset.questionnaires.push(
      questionnaire('Q2', 'RL-C-404'),
      questionnaire('Q3', 'RL-C-001', { sessionId: 'S404' }),
    );

    expect(
      validateDataset(dataset)
        .filter((issue) => issue.code === 'missing_reference')
        .map((issue) => `${issue.id}.${String(issue.detail)}`),
    ).toEqual(['S2.childId', 'R2.sessionId', 'R3.conditionId', 'Q2.childId', 'Q3.sessionId']);
  });

  it('reports a caregiver recorded where a child is expected', () => {
    const dataset = validDataset();
    dataset.sessions.push(session('S2', 'RL-P-001', { participation: 'unknown' }));
    dataset.conditions.push(...unobservedConditionsFor('S2', 'unknown'));
    dataset.questionnaires.push(questionnaire('Q2', 'RL-P-001'));

    expect(
      validateDataset(dataset)
        .filter((issue) => issue.code === 'caregiver_referenced_as_child')
        .map((issue) => issue.id),
    ).toEqual(['S2', 'Q2']);
  });

  it('reports a recording attached to a condition of another session', () => {
    const dataset = validDataset();
    dataset.participants.push(child('RL-C-002', { code: '002' }));
    dataset.sessions.push(session('S2', 'RL-C-002'));
    dataset.conditions.push(...conditionsFor('S2', 'A'));
    dataset.recordings.push(recording('R2', 'S2', 'S1:hebrew'));
    expect(codes(dataset)).toEqual(['recording_condition_mismatch']);
  });

  it('reports a questionnaire attached to a session of another child', () => {
    const dataset = validDataset();
    dataset.participants.push(child('RL-C-002'));
    dataset.questionnaires.push(questionnaire('Q2', 'RL-C-002', { sessionId: 'S1' }));
    expect(codes(dataset)).toEqual(['questionnaire_session_mismatch']);
  });

  it('accepts a recording that is not yet assigned to a condition', () => {
    const dataset = validDataset();
    dataset.recordings.push(recording('R2', 'S1', null));
    expect(validateDataset(dataset)).toEqual([]);
  });
});

describe('expected conditions', () => {
  it('reports a session that lacks a record for an expected condition', () => {
    const dataset = validDataset();
    dataset.conditions = dataset.conditions.filter((condition) => condition.type !== 'english');
    expect(validateDataset(dataset)).toEqual([
      { code: 'missing_condition_record', entity: 'session', id: 'S1', detail: 'english' },
    ]);
  });

  it('reports two records for the same condition', () => {
    const dataset = validDataset();
    dataset.conditions.push({ ...at(conditionsFor('S1', 'A'), 1), id: 'S1:hebrew:2' });
    expect(codes(dataset)).toContain('duplicate_condition_record');
  });

  it('expects the three condition records for a legacy scheduled session as well', () => {
    const dataset = validDataset();
    dataset.sessions.push(
      session('S2', 'RL-C-001', { sequence: 2, status: 'scheduled', participation: 'unknown' }),
    );
    // רשומת מפגש שנייה (מהמבנה הקודם) מדווחת בנפרד: כל ילד/ה משתתף/ת בניסוי אחד.
    expect(codes(dataset)).toEqual([
      'several_experiments',
      'missing_condition_record',
      'missing_condition_record',
      'missing_condition_record',
    ]);
    dataset.conditions.push(...unobservedConditionsFor('S2', 'unknown'));
    expect(validateDataset(dataset)).toEqual([
      { code: 'several_experiments', entity: 'participant', id: 'RL-C-001', detail: 'sessions' },
    ]);
  });
});

describe('one experiment per child, dated by its recording', () => {
  it('reports recordings of one experiment on several dates, without changing them', () => {
    const dataset = validDataset();
    dataset.recordings.push(
      recording('R2', 'S1', null, { recordedAt: '2026-12-01T09:00:00+02:00' }),
      recording('R3', 'S1', null, { recordedAt: '2026-12-03T09:00:00+02:00' }),
    );
    const before = structuredClone(dataset);
    const issues = validateDataset(dataset).filter(
      (issue) => issue.code === 'recordings_on_several_dates',
    );
    expect(issues).toEqual([
      { code: 'recordings_on_several_dates', entity: 'session', id: 'S1', detail: 'recordedAt' },
    ]);
    expect(dataset).toEqual(before);
  });

  it('reports a stored experiment date that differs from the recording date', () => {
    const dataset = validDataset();
    dataset.sessions = dataset.sessions.map((item) => ({ ...item, experimentDate: '2026-11-30' }));
    // 00:30 בשעון ירושלים ב-1 בדצמבר, אף שב-UTC התאריך עדיין 30 בנובמבר.
    dataset.recordings.push(recording('R2', 'S1', null, { recordedAt: '2026-11-30T22:30:00Z' }));
    expect(codes(dataset)).toEqual(['experiment_date_differs']);
    dataset.sessions = dataset.sessions.map((item) => ({ ...item, experimentDate: '2026-12-01' }));
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('accepts an experiment without a stored date and without recordings', () => {
    const dataset = validDataset();
    dataset.sessions = dataset.sessions.map((item) => ({ ...item, experimentDate: null }));
    expect(validateDataset(dataset)).toEqual([]);
  });
});

describe('null versus zero', () => {
  it('accepts null for every value that may be unavailable', () => {
    const dataset = datasetOf({
      participants: [
        child('RL-C-001', {
          sex: 'unknown',
          familyId: null,
          languageExposure: [{ language: 'he', percent: null }],
        }),
      ],
      sessions: [
        session('S1', 'RL-C-001', {
          ageMonths: null,
          researcherId: null,
          protocolVersion: null,
          assignedOrder: null,
          participation: 'unknown',
          completionReason: null,
        }),
      ],
      conditions: unobservedConditionsFor('S1', 'unknown'),
      recordings: [recording('R1', 'S1', null, { durationSeconds: null, pupilCloudId: null })],
      questionnaires: [
        questionnaire('Q1', 'RL-C-001', { version: null, status: 'completed', completedOn: AS_OF }),
      ],
    });
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('accepts zero as a real observed value', () => {
    const dataset = validDataset();
    dataset.conditions = dataset.conditions.map((condition) =>
      condition.type === 'english'
        ? { ...condition, participation: 'none', presentationOrder: null, spreadsPresented: 0 }
        : condition,
    );
    dataset.sessions = [session('S1', 'RL-C-001', { participation: 'partial' })];
    dataset.recordings = [recording('R1', 'S1', 'S1:hebrew', { durationSeconds: 0 })];
    dataset.questionnaires = [
      questionnaire('Q1', 'RL-C-001', {
        status: 'completed',
        completedOn: AS_OF,
        vocabularyScore: 0,
        grammaticalComplexityScore: 0,
        languageUseScore: 0,
      }),
    ];
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('keeps null and zero distinct after a round trip through the repository copy', () => {
    const scored = questionnaire('Q1', 'RL-C-001', { vocabularyScore: 0 });
    const copy = structuredClone(scored);
    expect(copy.vocabularyScore).toBe(0);
    expect(copy.grammaticalComplexityScore).toBeNull();
    expect(copy.vocabularyScore).not.toBeNull();
  });

  it('applies no upper limit to questionnaire scores', () => {
    const dataset = validDataset();
    dataset.questionnaires = [
      questionnaire('Q1', 'RL-C-001', {
        status: 'completed',
        completedOn: AS_OF,
        vocabularyScore: 9999,
        grammaticalComplexityScore: 12.5,
      }),
    ];
    expect(validateDataset(dataset)).toEqual([]);
  });

  it('reports values that cannot be real: negative, non-finite or malformed', () => {
    const dataset = validDataset();
    dataset.sessions = [session('S1', 'RL-C-001', { ageMonths: 0, experimentDate: '01/12/2026' })];
    dataset.conditions = dataset.conditions.map((condition) =>
      condition.type === 'hebrew'
        ? { ...condition, spreadsPresented: -1, presentationOrder: 4 }
        : condition,
    );
    dataset.recordings = [recording('R1', 'S1', 'S1:hebrew', { durationSeconds: -30 })];
    dataset.questionnaires = [
      questionnaire('Q1', 'RL-C-001', {
        status: 'completed',
        completedOn: AS_OF,
        vocabularyScore: -1,
        languageUseScore: Number.NaN,
      }),
    ];

    expect(
      validateDataset(dataset)
        .filter((issue) => issue.code === 'invalid_value')
        .map((issue) => `${issue.id}.${String(issue.detail)}`),
    ).toEqual([
      'S1.experimentDate',
      'S1.ageMonths',
      'S1:hebrew.presentationOrder',
      'S1:hebrew.spreadsPresented',
      'R1.durationSeconds',
      'Q1.vocabularyScore',
      'Q1.languageUseScore',
    ]);
  });
});

describe('status consistency', () => {
  it('reports participation recorded for a session that did not take place', () => {
    const dataset = validDataset();
    dataset.sessions = [session('S1', 'RL-C-001', { status: 'cancelled', participation: 'full' })];
    expect(codes(dataset)).toEqual(['inconsistent_status']);
  });

  it('reports a session whose participation contradicts its conditions', () => {
    const dataset = validDataset();
    dataset.sessions = [session('S1', 'RL-C-001', { participation: 'none' })];
    expect(validateDataset(dataset)).toEqual([
      { code: 'inconsistent_status', entity: 'session', id: 'S1', detail: 'participation' },
    ]);
  });

  it('reports a completion date on a questionnaire that was not completed', () => {
    const dataset = validDataset();
    dataset.questionnaires = [
      // שאלון שהושלם ללא תאריך: התאריך אינו ידוע, ואין בכך סתירה.
      questionnaire('Q1', 'RL-C-001', { status: 'completed', completedOn: null }),
      questionnaire('Q2', 'RL-C-001', { status: 'sent', completedOn: AS_OF }),
    ];
    expect(
      validateDataset(dataset)
        .filter((issue) => issue.code === 'inconsistent_status')
        .map((issue) => issue.id),
    ).toEqual(['Q2']);
  });

  it('reports an archive date that is not a valid date', () => {
    const dataset = validDataset();
    dataset.participants = [child('RL-C-001', { archivedOn: '2026-13-40' })];
    expect(validateDataset(dataset).map((issue) => [issue.code, issue.id])).toContainEqual([
      'invalid_value',
      'RL-C-001',
    ]);
  });
});

describe('stimulus library and spread timeline', () => {
  function withLibrary(): StudyDataset {
    const dataset = validDataset();
    dataset.stimulusEditions.push(
      stimulusEdition('ED-1'),
      stimulusEdition('ED-2', { storyId: null, printedLanguage: 'fictional_script', editionCode: 'TEST-FS-1' }),
    );
    dataset.referenceImages.push(
      referenceImage('IMG-1', 'ED-1', 1, { kind: 'cover' }),
      referenceImage('IMG-2', 'ED-1', 2, { pageLabel: '2-3' }),
      referenceImage('IMG-3', 'ED-1', 2, { revision: 2, pageLabel: '2-3' }),
    );
    dataset.spreadSegments.push(spreadSegment('SEG-1', 'R1', 'IMG-2', 1_000, 9_000));
    return dataset;
  }

  it('reports nothing for a consistent library and timeline, including an older revision in use', () => {
    expect(validateDataset(withLibrary())).toEqual([]);
  });

  it('reports a story on the fictional-script edition, a missing story elsewhere, and malformed codes', () => {
    const dataset = withLibrary();
    dataset.stimulusEditions.push(
      stimulusEdition('ED-3', { storyId: null }),
      stimulusEdition('ED-4', { printedLanguage: 'fictional_script' }),
      stimulusEdition('ED-5', { editionCode: 'קוד', archivedOn: '2026-13-01' }),
    );
    expect(
      validateDataset(dataset).map((issue) => `${issue.code}:${issue.id}:${issue.detail ?? ''}`),
    ).toEqual([
      'inconsistent_status:ED-3:storyId',
      'inconsistent_status:ED-4:storyId',
      'invalid_value:ED-5:editionCode',
      'invalid_value:ED-5:archivedOn',
    ]);
  });

  it('reports a slot with two kinds or a repeated revision, an unknown edition and malformed metadata', () => {
    const dataset = withLibrary();
    dataset.referenceImages.push(
      referenceImage('IMG-4', 'ED-1', 2, { kind: 'title', revision: 3 }),
      referenceImage('IMG-5', 'ED-1', 1, { kind: 'cover' }),
      referenceImage('IMG-6', 'ED-9', 1, { sha256: 'A'.repeat(64), widthPx: 0, pageLabel: '=1' }),
    );
    const found = validateDataset(dataset).map((issue) => `${issue.code}:${issue.id}:${issue.detail ?? ''}`);
    expect(found).toEqual(
      expect.arrayContaining([
        'reference_image_slot_conflict:IMG-2:sequence',
        'reference_image_slot_conflict:IMG-4:sequence',
        'reference_image_slot_conflict:IMG-1:sequence',
        'reference_image_slot_conflict:IMG-5:sequence',
        'missing_reference:IMG-6:editionId',
        'invalid_value:IMG-6:sha256',
        'invalid_value:IMG-6:dimensions',
        'invalid_value:IMG-6:pageLabel',
      ]),
    );
  });

  it('reports invalid segment times and missing references, and leaves the records as they are', () => {
    const dataset = withLibrary();
    dataset.spreadSegments.push(
      spreadSegment('SEG-2', 'R1', 'IMG-3', 9_000, 9_000),
      spreadSegment('SEG-3', 'R9', 'IMG-9', -1, 5_000),
      spreadSegment('SEG-4', 'R1', 'IMG-3', 0, 24 * 60 * 60 * 1000 + 1),
    );
    const before = structuredClone(dataset);
    const found = validateDataset(dataset).map((issue) => `${issue.code}:${issue.id}:${issue.detail ?? ''}`);
    expect(found).toEqual([
      'spread_segment_invalid_time:SEG-2:endMs',
      'missing_reference:SEG-3:recordingId',
      'missing_reference:SEG-3:referenceImageId',
      'spread_segment_invalid_time:SEG-3:endMs',
      'spread_segment_invalid_time:SEG-4:endMs',
    ]);
    expect(dataset).toEqual(before);
  });

  it('reports duplicate identifiers of editions, images and segments', () => {
    const dataset = withLibrary();
    dataset.stimulusEditions.push(stimulusEdition('ED-1', { editionCode: 'TEST-ED-2' }));
    dataset.referenceImages.push(referenceImage('IMG-1', 'ED-2', 1, { kind: 'cover' }));
    dataset.spreadSegments.push(spreadSegment('SEG-1', 'R1', 'IMG-2', 10_000, 19_000));
    const duplicates = validateDataset(dataset).filter((issue) => issue.code === 'duplicate_id');
    expect(duplicates.map((issue) => `${issue.entity}:${issue.id}`).sort()).toEqual([
      'reference_image:IMG-1',
      'spread_segment:SEG-1',
      'stimulus_edition:ED-1',
    ]);
  });
});

describe('AOI definitions', () => {
  function withAoi(): StudyDataset {
    const dataset = validDataset();
    const image = referenceImage('IMG-1', 'ED-1', 2);
    dataset.stimulusEditions.push(stimulusEdition('ED-1'));
    dataset.referenceImages.push(image);
    dataset.aoiSets.push(
      aoiSet('AOI-1', image, { status: 'approved', reviewedBy: 'RA-02', approvedBy: 'RA-01' }),
      aoiSet('AOI-2', image, { versionNumber: 2, basedOnSetId: 'AOI-1' }),
    );
    return dataset;
  }

  it('reports nothing for an approved version with a draft based on it', () => {
    expect(validateDataset(withAoi())).toEqual([]);
  });

  it('reports a set bound to another image hash or size, or with a stale geometry hash, without changing it', () => {
    const dataset = withAoi();
    const image = at(dataset.referenceImages, 0);
    dataset.aoiSets.push(
      aoiSet('AOI-3', image, { versionNumber: 3, status: 'superseded', imageSha256: 'ef'.repeat(32) }),
      aoiSet('AOI-4', image, { versionNumber: 4, status: 'superseded', imageWidthPx: 65 }),
      aoiSet('AOI-5', image, { versionNumber: 5, status: 'superseded', geometrySha256: '00'.repeat(32) }),
    );
    const before = structuredClone(dataset);
    expect(validateDataset(dataset).map((issue) => `${issue.code}:${issue.id}`)).toEqual([
      'aoi_set_image_mismatch:AOI-3',
      'aoi_set_image_mismatch:AOI-4',
      // הקואורדינטות המנורמלות חושבו לרוחב 64, ואינן תואמות את הרוחב שנשמר.
      'invalid_value:AOI-4',
      'aoi_set_image_mismatch:AOI-5',
    ]);
    expect(dataset).toEqual(before);
  });

  it('reports two approved or two open versions of one image, a repeated version number and broken references', () => {
    const dataset = withAoi();
    const image = at(dataset.referenceImages, 0);
    dataset.aoiSets.push(
      aoiSet('AOI-3', image, { versionNumber: 3, status: 'approved' }),
      aoiSet('AOI-4', image, { versionNumber: 2, status: 'reviewed', reviewedBy: 'RA-02' }),
      aoiSet('AOI-5', referenceImage('IMG-X', 'ED-1', 9), { basedOnSetId: 'AOI-404' }),
    );
    expect(validateDataset(dataset).map((issue) => `${issue.code}:${issue.id}:${String(issue.detail)}`)).toEqual([
      'missing_reference:AOI-5:referenceImageId',
      'missing_reference:AOI-5:basedOnSetId',
      'aoi_set_version_conflict:AOI-1:status',
      'aoi_set_version_conflict:AOI-2:status',
      'aoi_set_version_conflict:AOI-3:status',
      'aoi_set_version_conflict:AOI-4:status',
    ]);
  });

  it('reports geometry that could never be saved, such as a region outside the image', () => {
    const dataset = withAoi();
    const image = at(dataset.referenceImages, 0);
    dataset.aoiSets.push(
      aoiSet('AOI-3', image, { versionNumber: 3, status: 'superseded', regions: [rectRegion('R1', 'print', 0, 0, 65, 10, image)] }),
    );
    expect(validateDataset(dataset).map((issue) => `${issue.code}:${issue.id}:${String(issue.detail)}`)).toEqual([
      'invalid_value:AOI-3:regions',
    ]);
  });
});

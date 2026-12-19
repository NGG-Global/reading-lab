import { describe, expect, it } from 'vitest';
import type { PageTurnDirection } from '../models';
import { InMemoryStudyRepository } from '../repositories';
import { excludeArchived } from '../services/archive';
import { validateDataset } from '../services/datasetValidation';
import {
  CURRENT_PAGE_TURN_CODING_VERSION,
  deriveHebrewConsistent,
  findFictionalScriptCondition,
  formatRecordingTime,
  listCodableRecordings,
  parseRecordingTime,
  summarizePageTurnCoding,
} from '../services/pageTurnCoding';
import {
  buildPageTurnCodingArchiveChanges,
  buildPageTurnCodingChanges,
  createPageTurnCodingDraft,
  validatePageTurnCodingDraft,
  type PageTurnCodingDraft,
} from '../services/pageTurnCodingEditing';
import { planWriteOperations, withExpectedVersions } from '../services/writePlan';
import {
  child,
  conditionsFor,
  datasetOf,
  pageTurnCoding,
  recording,
  session,
} from './fixtures';

const conditions = conditionsFor('S-1', 'A');
const fictional = findFictionalScriptCondition(conditions, 'S-1');
if (!fictional) throw new Error('fixture without a fictional-script condition');
const hebrew = conditions.find((condition) => condition.type === 'hebrew');
if (!hebrew) throw new Error('fixture without a Hebrew condition');

function datasetWith(parts: Parameters<typeof datasetOf>[0] = {}) {
  return datasetOf({
    participants: [child('RL-C-001')],
    sessions: [session('S-1', 'RL-C-001')],
    conditions,
    recordings: [
      recording('R-2', 'S-1', fictional?.id ?? null, { recordedAt: '2026-12-01T09:20:00Z' }),
      recording('R-1', 'S-1', fictional?.id ?? null, { recordedAt: '2026-12-01T09:00:00Z' }),
      recording('R-3', 'S-1', null),
    ],
    ...parts,
  });
}

describe('hebrew_consistent', () => {
  it('derives 1 for left to right and 0 for right to left, under convention 1', () => {
    const expected: Record<PageTurnDirection, 0 | 1 | null> = {
      left_to_right: 1,
      right_to_left: 0,
      no_turn: null,
      assisted: null,
      unclear: null,
    };
    for (const [direction, value] of Object.entries(expected)) {
      expect(
        deriveHebrewConsistent({ direction: direction as PageTurnDirection, codingVersion: '1' }),
      ).toEqual({ value, conventionVersion: '1' });
    }
  });

  it('leaves the value missing for a coding version without a known convention', () => {
    for (const codingVersion of ['2', '', 'toString', '__proto__', 'constructor']) {
      expect(deriveHebrewConsistent({ direction: 'left_to_right', codingVersion })).toEqual({
        value: null,
        conventionVersion: null,
      });
    }
  });

  it('codes new records with the current version', () => {
    expect(CURRENT_PAGE_TURN_CODING_VERSION).toBe('1');
  });
});

describe('summarizePageTurnCoding', () => {
  const id = fictional.id;

  it('reports a condition without an active coding as not reviewed', () => {
    expect(summarizePageTurnCoding([], id)).toEqual({ status: 'not_reviewed' });
    expect(
      summarizePageTurnCoding([pageTurnCoding('PT-1', id, { archivedOn: '2026-12-11' })], id),
    ).toEqual({ status: 'not_reviewed' });
  });

  it('derives the value from the one active coding, ignoring archived codings', () => {
    const active = pageTurnCoding('PT-2', id, { direction: 'right_to_left' });
    expect(
      summarizePageTurnCoding(
        [pageTurnCoding('PT-1', id, { archivedOn: '2026-12-11' }), active],
        id,
      ),
    ).toEqual({ status: 'coded', coding: active, derived: { value: 0, conventionVersion: '1' } });
  });

  it('does not choose between two active codings, even when they agree', () => {
    const first = pageTurnCoding('PT-1', id, { coderId: 'RA-01', codedOn: '2026-12-05' });
    const second = pageTurnCoding('PT-2', id, { coderId: 'RA-02', codedOn: '2026-12-03' });
    expect(summarizePageTurnCoding([first, second], id)).toEqual({
      status: 'multiple',
      codings: [second, first],
    });
  });

  it('counts only the codings of the condition asked for', () => {
    expect(summarizePageTurnCoding([pageTurnCoding('PT-1', 'other')], id)).toEqual({
      status: 'not_reviewed',
    });
  });
});

describe('recording time', () => {
  it('reads seconds, minutes and hours with up to three decimals', () => {
    const cases: [string, number | null][] = [
      ['', null],
      ['   ', null],
      ['0', 0],
      ['12', 12_000],
      ['12.5', 12_500],
      ['12.05', 12_050],
      ['12.345', 12_345],
      ['1:05', 65_000],
      ['1:05.25', 65_250],
      ['01:05.250', 65_250],
      ['1:02:03', 3_723_000],
      ['1:02:03.4', 3_723_400],
    ];
    for (const [text, value] of cases) {
      expect(parseRecordingTime(text)).toEqual({ valid: true, value });
    }
  });

  it('rejects any other form instead of guessing', () => {
    for (const text of ['-1', '12,5', '1.2345', '1:75', '1:5', 'abc', '12s', '1:02:75', '.5', '1:']) {
      expect(parseRecordingTime(text)).toEqual({ valid: false });
    }
  });

  it('formats milliseconds as minutes and seconds, and reads them back', () => {
    for (const ms of [0, 5, 12_500, 65_250, 599_999, 3_723_400]) {
      const text = formatRecordingTime(ms);
      expect(parseRecordingTime(text)).toEqual({ valid: true, value: ms });
    }
    expect(formatRecordingTime(65_250)).toBe('1:05.250');
    expect(formatRecordingTime(3_723_400)).toBe('1:02:03.400');
  });
});

describe('page-turn coding form', () => {
  const context = { recordingIds: ['R-1', 'R-2'], allowedCoders: null };
  const valid: PageTurnCodingDraft = {
    direction: 'left_to_right',
    presentedOpenAtMiddle: 'yes',
    recordingId: 'R-1',
    firstTurnTime: '0:14.250',
    coderId: 'RA-01',
    codedOn: '2026-12-10',
  };

  it('starts a new coding with the signed-in coder and today, and nothing else chosen', () => {
    expect(createPageTurnCodingDraft(null, { coderId: 'RA-02', today: '2026-12-18' })).toEqual({
      direction: '',
      presentedOpenAtMiddle: 'unknown',
      recordingId: '',
      firstTurnTime: '',
      coderId: 'RA-02',
      codedOn: '2026-12-18',
    });
  });

  it('accepts a complete coding', () => {
    expect(validatePageTurnCodingDraft(valid, context)).toEqual({});
    expect(
      validatePageTurnCodingDraft(
        { ...valid, direction: 'no_turn', recordingId: '', firstTurnTime: '' },
        context,
      ),
    ).toEqual({});
  });

  it('requires the direction, the coder and the coding date', () => {
    expect(
      validatePageTurnCodingDraft({ ...valid, direction: '', coderId: ' ', codedOn: '' }, context),
    ).toEqual({ direction: 'required', coderId: 'required', codedOn: 'required' });
    expect(validatePageTurnCodingDraft({ ...valid, codedOn: '2026-02-30' }, context)).toEqual({
      codedOn: 'invalid_date',
    });
  });

  it('accepts only an identifier as coder, and only a study member in the database', () => {
    expect(validatePageTurnCodingDraft({ ...valid, coderId: 'שם מלא' }, context)).toEqual({
      coderId: 'invalid_identifier',
    });
    expect(
      validatePageTurnCodingDraft(
        { ...valid, coderId: 'RA-09' },
        { ...context, allowedCoders: ['RA-01'] },
      ),
    ).toEqual({ coderId: 'unknown_researcher' });
  });

  it('measures an event time from a recording of the condition, and never without a turn', () => {
    expect(validatePageTurnCodingDraft({ ...valid, recordingId: '' }, context)).toEqual({
      firstTurnTime: 'time_requires_recording',
    });
    expect(validatePageTurnCodingDraft({ ...valid, direction: 'no_turn' }, context)).toEqual({
      firstTurnTime: 'time_not_applicable',
    });
    expect(validatePageTurnCodingDraft({ ...valid, recordingId: 'R-3' }, context)).toEqual({
      recordingId: 'recording_not_in_condition',
    });
    expect(validatePageTurnCodingDraft({ ...valid, firstTurnTime: '14,25' }, context)).toEqual({
      firstTurnTime: 'invalid_time',
    });
  });

  it('creates a new record with the next identifier and the current coding version', () => {
    const dataset = datasetWith({
      pageTurnCodings: [pageTurnCoding('RL-PT-004', fictional.id, { archivedOn: '2026-12-09' })],
    });
    expect(buildPageTurnCodingChanges(dataset, fictional.id, valid, null)).toEqual({
      pageTurnCodings: [
        {
          id: 'RL-PT-005',
          conditionId: fictional.id,
          recordingId: 'R-1',
          direction: 'left_to_right',
          presentedOpenAtMiddle: 'yes',
          firstTurnTimeMs: 14_250,
          coderId: 'RA-01',
          codingVersion: '1',
          codedOn: '2026-12-10',
          archivedOn: null,
        },
      ],
    });
  });

  it('updates a coding in place, keeping its condition, coding version and archive state', () => {
    const existing = pageTurnCoding('RL-PT-001', fictional.id, { codingVersion: 'legacy-0' });
    const dataset = datasetWith({ pageTurnCodings: [existing] });
    const draft = createPageTurnCodingDraft(existing, { coderId: null, today: '2026-12-18' });
    expect(draft).toMatchObject({ direction: 'left_to_right', firstTurnTime: '', coderId: 'RA-01' });
    const changes = buildPageTurnCodingChanges(
      dataset,
      'ignored-condition',
      { ...draft, direction: 'assisted' },
      existing,
    );
    expect(changes.pageTurnCodings).toEqual([
      { ...existing, direction: 'assisted' },
    ]);
  });

  it('archives a coding instead of deleting it', () => {
    const existing = pageTurnCoding('RL-PT-001', fictional.id);
    expect(buildPageTurnCodingArchiveChanges(existing, '2026-12-18')).toEqual({
      pageTurnCodings: [{ ...existing, archivedOn: '2026-12-18' }],
    });
  });

  it('offers the recordings classified to the condition, in recording order', () => {
    expect(listCodableRecordings(datasetWith(), fictional.id).map((r) => r.id)).toEqual([
      'R-1',
      'R-2',
    ]);
  });
});

describe('page-turn codings in the dataset', () => {
  it('reports codings that do not fit the study design, without changing them', () => {
    const dataset = datasetWith({
      pageTurnCodings: [
        pageTurnCoding('PT-1', fictional.id, { recordingId: 'R-1', firstTurnTimeMs: 1000 }),
        pageTurnCoding('PT-2', hebrew.id),
        pageTurnCoding('PT-3', fictional.id, { recordingId: 'R-3' }),
        pageTurnCoding('PT-4', 'missing-condition', { recordingId: 'missing-recording' }),
        pageTurnCoding('PT-5', fictional.id, { firstTurnTimeMs: 500 }),
        pageTurnCoding('PT-6', fictional.id, {
          direction: 'no_turn',
          recordingId: 'R-1',
          firstTurnTimeMs: 500,
        }),
        pageTurnCoding('PT-7', fictional.id, { firstTurnTimeMs: -1, coderId: ' ', codedOn: 'x' }),
      ],
    });
    const before = structuredClone(dataset);
    expect(validateDataset(dataset)).toEqual([
      { code: 'page_turn_condition_mismatch', entity: 'page_turn_coding', id: 'PT-2', detail: 'conditionId' },
      { code: 'page_turn_recording_mismatch', entity: 'page_turn_coding', id: 'PT-3', detail: 'recordingId' },
      { code: 'missing_reference', entity: 'page_turn_coding', id: 'PT-4', detail: 'conditionId' },
      { code: 'missing_reference', entity: 'page_turn_coding', id: 'PT-4', detail: 'recordingId' },
      { code: 'inconsistent_status', entity: 'page_turn_coding', id: 'PT-5', detail: 'firstTurnTimeMs' },
      { code: 'inconsistent_status', entity: 'page_turn_coding', id: 'PT-6', detail: 'firstTurnTimeMs' },
      { code: 'invalid_value', entity: 'page_turn_coding', id: 'PT-7', detail: 'firstTurnTimeMs' },
      { code: 'invalid_value', entity: 'page_turn_coding', id: 'PT-7', detail: 'coderId' },
      { code: 'invalid_value', entity: 'page_turn_coding', id: 'PT-7', detail: 'codedOn' },
    ]);
    expect(dataset).toEqual(before);
  });

  it('leaves out the codings of an archived child from the summaries', () => {
    const dataset = datasetWith({
      participants: [child('RL-C-001', { archivedOn: '2026-12-15' })],
      pageTurnCodings: [pageTurnCoding('PT-1', fictional.id)],
    });
    expect(excludeArchived(dataset).pageTurnCodings).toEqual([]);
    expect(excludeArchived(datasetWith({ pageTurnCodings: [pageTurnCoding('PT-1', fictional.id)] }))
      .pageTurnCodings).toHaveLength(1);
  });

  it('saves a new coding, then updates it only in the version it was read in', async () => {
    const repository = new InMemoryStudyRepository(datasetWith());
    const dataset = await repository.getDataset();
    if (!dataset) throw new Error('no dataset');
    const draft = createPageTurnCodingDraft(null, { coderId: 'RA-01', today: '2026-12-18' });
    const created = buildPageTurnCodingChanges(
      dataset,
      fictional.id,
      { ...draft, direction: 'right_to_left' },
      null,
    );
    await repository.save(planWriteOperations(created));
    const snapshot = await repository.getSnapshot();
    const saved = snapshot?.dataset.pageTurnCodings[0];
    if (!snapshot || !saved) throw new Error('coding not saved');
    expect(saved).toMatchObject({ id: 'RL-PT-001', direction: 'right_to_left', codingVersion: '1' });

    const version = snapshot.versions[saved.id] ?? 0;
    const update = withExpectedVersions(
      buildPageTurnCodingChanges(
        snapshot.dataset,
        fictional.id,
        { ...createPageTurnCodingDraft(saved, { coderId: null, today: '2026-12-18' }), direction: 'unclear' },
        saved,
      ),
      { [saved.id]: version },
    );
    const stale = withExpectedVersions(buildPageTurnCodingArchiveChanges(saved, '2026-12-18'), {
      [saved.id]: version,
    });
    await repository.save(planWriteOperations(update));
    await expect(repository.save(planWriteOperations(stale))).rejects.toMatchObject({
      reason: 'conflict',
    });
    expect((await repository.getDataset())?.pageTurnCodings).toEqual([
      { ...saved, direction: 'unclear' },
    ]);
  });
});

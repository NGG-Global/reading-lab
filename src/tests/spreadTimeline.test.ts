import { describe, expect, it } from 'vitest';
import type { ExperimentalCondition, StudyDataset } from '../models';
import { applyDatasetChanges } from '../repositories';
import {
  buildSegmentArchiveChanges,
  buildSpreadSegmentChanges,
  createSpreadSegmentDraft,
  playerSecondsToField,
  spreadSegmentWarnings,
  validateSpreadSegmentDraft,
} from '../services/spreadSegmentEditing';
import {
  buildConditionTimeline,
  buildRecordingTimeline,
  countVisits,
  findGaps,
  segmentsOverlap,
} from '../services/spreadTimeline';
import type { LoadedReferenceImage } from '../services/stimulusImport';
import {
  buildEditionArchiveChanges,
  buildNewEditionChanges,
  buildNewRevisionChanges,
  editionsForRecording,
  listEditionSlots,
  planReselection,
  recordingBook,
  validateEditionDraft,
} from '../services/stimulusLibrary';
import { STORY_IDS } from '../services/studyProtocol';
import {
  at,
  child,
  conditionsFor,
  datasetOf,
  recording,
  referenceImage,
  session,
  spreadSegment,
  stimulusEdition,
} from './fixtures';

/*
 * ספריית הגירויים וציר הכפולות (שלב 12). כל הרשומות בדויות; הגיבובים סינתטיים.
 */

const CONDITIONS = conditionsFor('S-1', 'A');

function conditionOf(type: ExperimentalCondition['type']): ExperimentalCondition {
  const found = CONDITIONS.find((condition) => condition.type === type);
  if (!found) throw new Error(`fixture without a ${type} condition`);
  return found;
}

const HEBREW = conditionOf('hebrew');
const ENGLISH = conditionOf('english');
const FICTIONAL = conditionOf('fictional_script');

/** גיבוב סינתטי לפי תו חוזר. */
function hash(char: string): string {
  return char.repeat(64);
}

/**
 * מהדורה עברית: כריכה, עמוד שער וחמש כפולות. מספרי העמודים המודפסים אינם רציפים
 * ואינם משמשים לסדר.
 */
function hebrewLibrary() {
  return {
    stimulusEditions: [stimulusEdition('ED-HE', { storyId: HEBREW.storyId, printedLanguage: 'hebrew' })],
    referenceImages: [
      referenceImage('IMG-C', 'ED-HE', 1, { kind: 'cover', sha256: hash('0') }),
      referenceImage('IMG-T', 'ED-HE', 2, { kind: 'title', sha256: hash('1'), pageLabel: '1' }),
      referenceImage('IMG-S1', 'ED-HE', 3, { sha256: hash('2'), pageLabel: '2-3' }),
      referenceImage('IMG-S2', 'ED-HE', 4, { sha256: hash('3'), pageLabel: '4-5' }),
      referenceImage('IMG-S3', 'ED-HE', 5, { sha256: hash('4'), pageLabel: '6-7' }),
      referenceImage('IMG-S4', 'ED-HE', 6, { sha256: hash('5'), pageLabel: '10-11' }),
      referenceImage('IMG-S5', 'ED-HE', 7, { sha256: hash('6'), pageLabel: null }),
    ],
  };
}

function baseDataset(parts: Partial<StudyDataset> = {}): StudyDataset {
  return datasetOf({
    participants: [child('RL-C-001')],
    sessions: [session('S-1', 'RL-C-001')],
    conditions: CONDITIONS,
    recordings: [recording('R-1', 'S-1', HEBREW.id, { durationSeconds: 120, recordedAt: '2026-12-01T09:00:00+02:00' })],
    ...hebrewLibrary(),
    ...parts,
  });
}

function loaded(
  sequence: number,
  kind: LoadedReferenceImage['kind'],
  sha256: string,
  pageLabel: string | null = null,
): LoadedReferenceImage {
  return {
    sequence,
    kind,
    pageLabel,
    file: `image-${String(sequence)}.png`,
    sha256,
    widthPx: 96,
    heightPx: 60,
    byteSize: 2048,
    bytes: new Uint8Array([1, 2, 3]),
  };
}

/** סט התמונות של המהדורה העברית כפי שנבחר מחדש, ללא שינוי. */
function hebrewSet(): LoadedReferenceImage[] {
  return [
    loaded(1, 'cover', hash('0')),
    loaded(2, 'title', hash('1')),
    loaded(3, 'spread', hash('2')),
    loaded(4, 'spread', hash('3')),
    loaded(5, 'spread', hash('4')),
    loaded(6, 'spread', hash('5')),
    loaded(7, 'spread', hash('6')),
  ];
}

describe('stimulus library: slots', () => {
  it('numbers spreads by their place among spreads, never by the printed page label', () => {
    const slots = listEditionSlots(baseDataset(), 'ED-HE');
    expect(slots.map((slot) => [slot.sequence, slot.kind, slot.ordinal])).toEqual([
      [1, 'cover', null],
      [2, 'title', null],
      [3, 'spread', 1],
      [4, 'spread', 2],
      [5, 'spread', 3],
      [6, 'spread', 4],
      [7, 'spread', 5],
    ]);
  });

  it('keeps an English layout without a title page and with other labels as its own structure', () => {
    const dataset = baseDataset({
      stimulusEditions: [stimulusEdition('ED-EN', { storyId: HEBREW.storyId, printedLanguage: 'english' })],
      referenceImages: [
        referenceImage('EN-C', 'ED-EN', 1, { kind: 'cover' }),
        referenceImage('EN-1', 'ED-EN', 2, { pageLabel: '4-5' }),
        referenceImage('EN-2', 'ED-EN', 3, { pageLabel: null }),
      ],
    });
    expect(listEditionSlots(dataset, 'ED-EN').map((slot) => [slot.kind, slot.ordinal])).toEqual([
      ['cover', null],
      ['spread', 1],
      ['spread', 2],
    ]);
  });

  it('numbers covers and title pages only when there is more than one of a kind', () => {
    const dataset = baseDataset({
      referenceImages: [
        referenceImage('A', 'ED-HE', 1, { kind: 'cover' }),
        referenceImage('B', 'ED-HE', 2, { kind: 'title' }),
        referenceImage('C', 'ED-HE', 3, { kind: 'title' }),
        referenceImage('D', 'ED-HE', 9),
      ],
    });
    expect(listEditionSlots(dataset, 'ED-HE').map((slot) => slot.ordinal)).toEqual([null, 1, 2, 1]);
  });

  it('keeps every revision of a slot, the newest as current', () => {
    const dataset = baseDataset();
    dataset.referenceImages.push(referenceImage('IMG-S2-R2', 'ED-HE', 4, { revision: 2, sha256: hash('9') }));
    const slot = at(listEditionSlots(dataset, 'ED-HE'), 3);
    expect(slot.revisions.map((image) => image.id)).toEqual(['IMG-S2', 'IMG-S2-R2']);
    expect(slot.current.id).toBe('IMG-S2-R2');
  });
});

describe('stimulus library: new edition', () => {
  const stories = Object.values(STORY_IDS);

  it('requires a book, a printed language that suits it and a valid edition code', () => {
    const dataset = baseDataset();
    expect(validateEditionDraft({ book: '', printedLanguage: '', editionCode: '' }, dataset, stories)).toEqual({
      book: 'required',
      printedLanguage: 'required',
      editionCode: 'required',
    });
    expect(
      validateEditionDraft({ book: 'unknown_story', printedLanguage: 'hebrew', editionCode: 'X-1' }, dataset, stories),
    ).toEqual({ book: 'invalid_identifier' });
    expect(
      validateEditionDraft({ book: 'fictional_script', printedLanguage: 'hebrew', editionCode: 'X-1' }, dataset, stories),
    ).toEqual({ printedLanguage: 'invalid_identifier' });
    expect(
      validateEditionDraft({ book: at(stories, 0), printedLanguage: 'fictional_script', editionCode: 'X-1' }, dataset, stories),
    ).toEqual({ printedLanguage: 'invalid_identifier' });
    expect(
      validateEditionDraft({ book: at(stories, 0), printedLanguage: 'hebrew', editionCode: 'קוד' }, dataset, stories),
    ).toEqual({ editionCode: 'invalid_identifier' });
  });

  it('rejects a duplicate code of the same book and language, ignoring letter case only', () => {
    const dataset = baseDataset({
      stimulusEditions: [
        stimulusEdition('ED-HE', { storyId: HEBREW.storyId, printedLanguage: 'hebrew', editionCode: 'PRINT-2024' }),
      ],
    });
    const book = HEBREW.storyId ?? '';
    expect(
      validateEditionDraft({ book, printedLanguage: 'hebrew', editionCode: 'print-2024' }, dataset, stories),
    ).toEqual({ editionCode: 'duplicate_code' });
    expect(
      validateEditionDraft({ book, printedLanguage: 'english', editionCode: 'PRINT-2024' }, dataset, stories),
    ).toEqual({});
  });

  it('creates the edition with the first revision of every image: metadata and hashes only', () => {
    const dataset = datasetOf();
    const changes = buildNewEditionChanges(
      dataset,
      { book: 'fictional_script', printedLanguage: 'fictional_script', editionCode: ' FS-1 ' },
      [loaded(1, 'cover', hash('a')), loaded(2, 'spread', hash('b'), '1')],
    );
    expect(changes.stimulusEditions).toEqual([
      { id: 'RL-ED-001', storyId: null, printedLanguage: 'fictional_script', editionCode: 'FS-1', archivedOn: null },
    ]);
    expect(changes.referenceImages).toEqual([
      {
        id: 'RL-IMG-0001',
        editionId: 'RL-ED-001',
        sequence: 1,
        kind: 'cover',
        revision: 1,
        sha256: hash('a'),
        widthPx: 96,
        heightPx: 60,
        byteSize: 2048,
        pageLabel: null,
      },
      expect.objectContaining({ id: 'RL-IMG-0002', sequence: 2, kind: 'spread', pageLabel: '1' }),
    ]);
    // התמונה ושם הקובץ אינם חלק מהרשומה.
    expect(JSON.stringify(changes)).not.toContain('image-1.png');
    expect(Object.keys(at(changes.referenceImages ?? [], 0))).not.toContain('bytes');
  });
});

describe('stimulus library: reselecting images after a reload', () => {
  it('matches every slot by its content hash', () => {
    const plan = planReselection(baseDataset(), 'ED-HE', hebrewSet());
    expect(plan.ok && plan.matches.map((match) => match.status)).toEqual(Array(7).fill('match'));
  });

  it('reports a changed image, and an image of an earlier revision, without saving anything', () => {
    const dataset = baseDataset();
    dataset.referenceImages.push(referenceImage('IMG-S2-R2', 'ED-HE', 4, { revision: 2, sha256: hash('9') }));
    const images = hebrewSet();
    images[2] = loaded(3, 'spread', hash('c'));
    const plan = planReselection(dataset, 'ED-HE', images);
    if (!plan.ok) throw new Error('expected a plan');
    expect(plan.matches.map((match) => match.status)).toEqual([
      'match',
      'match',
      'changed',
      'matches_earlier_revision',
      'match',
      'match',
      'match',
    ]);
    const earlier = at(plan.matches, 3);
    expect(earlier.status === 'matches_earlier_revision' && earlier.revision.id).toBe('IMG-S2');
  });

  it('rejects a set whose structure differs: missing, extra or retyped slots', () => {
    const dataset = baseDataset();
    const images = hebrewSet().filter((image) => image.sequence !== 5);
    images.push(loaded(8, 'spread', hash('d')));
    images[1] = loaded(2, 'spread', hash('1'));
    expect(planReselection(dataset, 'ED-HE', images)).toEqual({
      ok: false,
      reason: 'structure_changed',
      differences: [
        { kind: 'kind_changed', sequence: 2 },
        { kind: 'missing_slot', sequence: 5 },
        { kind: 'extra_slot', sequence: 8 },
      ],
    });
    expect(planReselection(dataset, 'ED-NONE', hebrewSet())).toEqual({ ok: false, reason: 'edition_empty' });
  });

  it('saves a changed image as a new revision, and never moves a marked segment to it', () => {
    const dataset = baseDataset({
      spreadSegments: [spreadSegment('SEG-1', 'R-1', 'IMG-S1', 1_000, 9_000)],
    });
    const images = hebrewSet();
    images[2] = loaded(3, 'spread', hash('c'));
    const plan = planReselection(dataset, 'ED-HE', images);
    if (!plan.ok) throw new Error('expected a plan');
    const changes = buildNewRevisionChanges(dataset, 'ED-HE', plan.matches);
    expect(changes).toEqual({
      referenceImages: [
        expect.objectContaining({ id: 'RL-IMG-0001', editionId: 'ED-HE', sequence: 3, revision: 2, sha256: hash('c') }),
      ],
    });
    const after = applyDatasetChanges(dataset, changes);
    expect(after.spreadSegments).toEqual(dataset.spreadSegments);
    const timeline = buildRecordingTimeline(after, at(after.recordings, 0));
    expect(at(timeline.segments, 0).image?.id).toBe('IMG-S1');
    expect(at(timeline.segments, 0).flags).toEqual(['superseded_revision']);
  });

  it('adds no revision to an archived edition, and archives an edition without touching its images', () => {
    const dataset = baseDataset();
    const edition = at(dataset.stimulusEditions, 0);
    expect(buildEditionArchiveChanges(edition, '2026-12-19')).toEqual({
      stimulusEditions: [{ ...edition, archivedOn: '2026-12-19' }],
    });
    const archived = baseDataset({ stimulusEditions: [{ ...edition, archivedOn: '2026-12-19' }] });
    const plan = planReselection(archived, 'ED-HE', hebrewSet());
    if (!plan.ok) throw new Error('expected a plan');
    expect(() => buildNewRevisionChanges(archived, 'ED-HE', plan.matches)).toThrow(RangeError);
  });
});

describe('stimulus library: the edition of a recording', () => {
  it('preselects an edition only when exactly one active edition fits the book and the printed language', () => {
    const dataset = baseDataset();
    const clip = at(dataset.recordings, 0);
    expect(editionsForRecording(dataset, clip).preselected?.id).toBe('ED-HE');

    dataset.stimulusEditions.push(
      stimulusEdition('ED-HE-2', { storyId: HEBREW.storyId, printedLanguage: 'hebrew', editionCode: 'TEST-ED-2' }),
      stimulusEdition('ED-OLD', { storyId: HEBREW.storyId, printedLanguage: 'hebrew', archivedOn: '2026-12-01' }),
      stimulusEdition('ED-EN', { storyId: HEBREW.storyId, printedLanguage: 'english' }),
    );
    const { matching, preselected } = editionsForRecording(dataset, clip);
    expect(matching.map((edition) => edition.id)).toEqual(['ED-HE', 'ED-HE-2']);
    expect(preselected).toBeNull();
  });

  it('uses the book seen in a verified clip, and knows nothing without a condition', () => {
    const dataset = baseDataset();
    const observed = recording('R-2', 'S-1', ENGLISH.id, {
      classificationStatus: 'verified',
      observedStoryId: ENGLISH.storyId,
      observedPrintedLanguage: 'english',
    });
    expect(recordingBook(dataset, observed)).toEqual({ storyId: ENGLISH.storyId, printedLanguage: 'english' });
    expect(recordingBook(dataset, recording('R-3', 'S-1', null))).toBeNull();
    expect(recordingBook(dataset, recording('R-4', 'S-1', FICTIONAL.id))).toEqual({
      storyId: null,
      printedLanguage: 'fictional_script',
    });
  });
});

describe('spread timeline of one recording', () => {
  it('counts two visits to the same spread in time order, and shows the gaps of page turns', () => {
    const dataset = baseDataset({
      spreadSegments: [
        // בסדר שונה במערך: הביקורים נספרים לפי זמן הווידאו.
        spreadSegment('SEG-C', 'R-1', 'IMG-S1', 21_000, 29_000),
        spreadSegment('SEG-A', 'R-1', 'IMG-S1', 1_000, 9_000),
        spreadSegment('SEG-B', 'R-1', 'IMG-S2', 10_500, 19_500),
      ],
    });
    const timeline = buildRecordingTimeline(dataset, at(dataset.recordings, 0));
    expect(timeline.segments.map((entry) => [entry.segment.id, entry.slot?.ordinal, entry.visit])).toEqual([
      ['SEG-A', 1, 1],
      ['SEG-B', 2, 1],
      ['SEG-C', 1, 2],
    ]);
    expect(timeline.gaps).toEqual([
      { startMs: 9_000, endMs: 10_500 },
      { startMs: 19_500, endMs: 21_000 },
    ]);
    expect(timeline.flags).toEqual([]);
    expect(timeline.segments.every((entry) => entry.flags.length === 0)).toBe(true);
  });

  it('flags overlap and times past the recording, and creates no gap across an overlap', () => {
    const dataset = baseDataset({
      spreadSegments: [
        spreadSegment('SEG-A', 'R-1', 'IMG-S1', 1_000, 9_000),
        spreadSegment('SEG-B', 'R-1', 'IMG-S2', 8_000, 15_000),
        // מקטע שמתחיל בדיוק בסוף של קודמו אינו חופף.
        spreadSegment('SEG-C', 'R-1', 'IMG-S3', 15_000, 121_000),
      ],
    });
    const timeline = buildRecordingTimeline(dataset, at(dataset.recordings, 0));
    expect(timeline.segments.map((entry) => entry.flags)).toEqual([['overlap'], ['overlap'], ['beyond_recording']]);
    expect(timeline.gaps).toEqual([]);
    expect(segmentsOverlap({ startMs: 0, endMs: 10 }, { startMs: 10, endMs: 20 })).toBe(false);
  });

  it('flags invalid stored times, without dropping the segment', () => {
    const dataset = baseDataset({
      spreadSegments: [spreadSegment('SEG-A', 'R-1', 'IMG-S1', 9_000, 9_000)],
    });
    const timeline = buildRecordingTimeline(dataset, at(dataset.recordings, 0));
    expect(timeline.segments.map((entry) => entry.flags)).toEqual([['invalid_time']]);
  });

  it('reports a skipped spread between the first and last marked spreads, never the cover or a later spread', () => {
    const dataset = baseDataset({
      spreadSegments: [
        spreadSegment('SEG-A', 'R-1', 'IMG-S1', 1_000, 9_000),
        spreadSegment('SEG-B', 'R-1', 'IMG-S2', 10_000, 19_000),
        spreadSegment('SEG-C', 'R-1', 'IMG-S4', 20_000, 29_000),
      ],
    });
    const timeline = buildRecordingTimeline(dataset, at(dataset.recordings, 0));
    expect(timeline.flags).toEqual(['skipped_spread']);
    expect(timeline.skippedSlots.map((slot) => [slot.sequence, slot.ordinal])).toEqual([[5, 3]]);
  });

  it('flags a segment on an edition of another book or language, and mixed editions', () => {
    const dataset = baseDataset();
    dataset.stimulusEditions.push(stimulusEdition('ED-EN', { storyId: ENGLISH.storyId, printedLanguage: 'english' }));
    dataset.referenceImages.push(referenceImage('EN-1', 'ED-EN', 2));
    dataset.spreadSegments.push(
      spreadSegment('SEG-A', 'R-1', 'IMG-S1', 1_000, 9_000),
      spreadSegment('SEG-B', 'R-1', 'EN-1', 10_000, 19_000),
    );
    const timeline = buildRecordingTimeline(dataset, at(dataset.recordings, 0));
    expect(timeline.segments.map((entry) => entry.flags)).toEqual([[], ['edition_mismatch']]);
    expect(timeline.flags).toEqual(['mixed_editions']);
  });

  it('leaves archived segments out of the timeline and counts them', () => {
    const dataset = baseDataset({
      spreadSegments: [
        spreadSegment('SEG-A', 'R-1', 'IMG-S1', 1_000, 9_000),
        spreadSegment('SEG-B', 'R-1', 'IMG-S1', 1_000, 9_000, { archivedOn: '2026-12-12' }),
      ],
    });
    const timeline = buildRecordingTimeline(dataset, at(dataset.recordings, 0));
    expect(timeline.segments.map((entry) => entry.segment.id)).toEqual(['SEG-A']);
    expect(timeline.archivedCount).toBe(1);
  });

  it('finds gaps from start times, regardless of the input order', () => {
    expect(findGaps([])).toEqual([]);
    expect(
      findGaps([
        spreadSegment('A', 'R-1', 'I', 0, 5_000),
        spreadSegment('B', 'R-1', 'I', 1_000, 8_000),
        spreadSegment('C', 'R-1', 'I', 9_000, 10_000),
      ]),
    ).toEqual([{ startMs: 8_000, endMs: 9_000 }]);
  });
});

describe('spread timeline of a condition with interrupted clips', () => {
  /** שני קטעים של אותו תנאי. מזהי הקטעים הפוכים לסדר הכרונולוגי במכוון. */
  function interrupted(firstRecordedAt: string | null, secondRecordedAt: string | null) {
    return baseDataset({
      recordings: [
        recording('R-9', 'S-1', HEBREW.id, { durationSeconds: 40, recordedAt: firstRecordedAt }),
        recording('R-1', 'S-1', HEBREW.id, { durationSeconds: 60, recordedAt: secondRecordedAt }),
      ],
      spreadSegments: [
        spreadSegment('SEG-4', 'R-1', 'IMG-S3', 1_000, 9_000),
        spreadSegment('SEG-5', 'R-1', 'IMG-S4', 10_000, 19_000),
        spreadSegment('SEG-1', 'R-9', 'IMG-S1', 1_000, 9_000),
        spreadSegment('SEG-2', 'R-9', 'IMG-S2', 10_000, 19_000),
        spreadSegment('SEG-3', 'R-9', 'IMG-S3', 20_000, 29_000),
      ],
    });
  }

  it('orders clips by their start time and continues visits across clips', () => {
    const dataset = interrupted('2026-12-01T09:00:00+02:00', '2026-12-01T09:02:00+02:00');
    const timeline = buildConditionTimeline(dataset, HEBREW.id);
    expect(timeline.clips.map((clip) => clip.recording.id)).toEqual(['R-9', 'R-1']);
    expect(
      timeline.clips.map((clip) => clip.segments.map((entry) => [entry.slot?.ordinal, entry.visit])),
    ).toEqual([
      [
        [1, 1],
        [2, 1],
        [3, 1],
      ],
      [
        [3, 2],
        [4, 1],
      ],
    ]);
    // ההקראה נמשכה בקטע השני: אף כפולה לא דולגה.
    expect(timeline.flags).toEqual([]);
    expect(countVisits(timeline).get('ED-HE#5')).toBe(2);
    expect(at(timeline.clips, 0).segments.every((entry) => entry.flags.length === 0)).toBe(true);
  });

  it('places a clip with an unknown start last and marks the order as uncertain', () => {
    const dataset = interrupted(null, '2026-12-01T09:02:00+02:00');
    const timeline = buildConditionTimeline(dataset, HEBREW.id);
    expect(timeline.clips.map((clip) => [clip.recording.id, clip.startKnown])).toEqual([
      ['R-1', true],
      ['R-9', false],
    ]);
    expect(timeline.flags).toEqual(['order_uncertain']);
  });

  it('reports a spread skipped across clips', () => {
    const dataset = interrupted('2026-12-01T09:00:00+02:00', '2026-12-01T09:02:00+02:00');
    dataset.spreadSegments = dataset.spreadSegments.filter((segment) => segment.id !== 'SEG-3' && segment.id !== 'SEG-4');
    const timeline = buildConditionTimeline(dataset, HEBREW.id);
    expect(timeline.flags).toEqual(['skipped_spread']);
    expect(timeline.skippedSlots.map((slot) => slot.ordinal)).toEqual([3]);
  });
});

describe('marking and correcting a spread segment', () => {
  const clip = () => at(baseDataset().recordings, 0);

  it('blocks saving without a reviewer, an image or valid times', () => {
    const dataset = baseDataset();
    expect(validateSpreadSegmentDraft(createSpreadSegmentDraft(null), dataset, null, null)).toEqual({
      reviewer: 'reviewer_unknown',
      referenceImageId: 'required',
      start: 'required',
      end: 'required',
    });
    const draft = { referenceImageId: 'IMG-S1', start: 'abc', end: '25:00:00.001' };
    expect(validateSpreadSegmentDraft(draft, dataset, null, 'RA-01')).toEqual({
      start: 'segment_time_invalid',
      end: 'segment_time_invalid',
    });
    for (const end of ['0:05.000', '0:04.999']) {
      expect(
        validateSpreadSegmentDraft({ referenceImageId: 'IMG-S1', start: '0:05.000', end }, dataset, null, 'RA-01'),
      ).toEqual({ end: 'end_before_start' });
    }
    expect(
      validateSpreadSegmentDraft({ referenceImageId: 'IMG-X', start: '0:01', end: '0:02' }, dataset, null, 'RA-01'),
    ).toEqual({ referenceImageId: 'invalid_identifier' });
  });

  it('marks only on the current revision of an active edition, and keeps a segment on its own older revision', () => {
    const dataset = baseDataset();
    dataset.referenceImages.push(referenceImage('IMG-S1-R2', 'ED-HE', 3, { revision: 2, sha256: hash('9') }));
    const existing = spreadSegment('SEG-1', 'R-1', 'IMG-S1', 1_000, 9_000);
    dataset.spreadSegments.push(existing);
    const draft = { referenceImageId: 'IMG-S1', start: '0:01.000', end: '0:09.500' };
    expect(validateSpreadSegmentDraft(draft, dataset, null, 'RA-01')).toEqual({ referenceImageId: 'image_not_current' });
    expect(validateSpreadSegmentDraft(draft, dataset, existing, 'RA-01')).toEqual({});
    expect(
      validateSpreadSegmentDraft({ ...draft, referenceImageId: 'IMG-S1-R2' }, dataset, existing, 'RA-01'),
    ).toEqual({});

    const archived = baseDataset();
    archived.stimulusEditions = archived.stimulusEditions.map((edition) => ({ ...edition, archivedOn: '2026-12-12' }));
    expect(validateSpreadSegmentDraft({ ...draft, referenceImageId: 'IMG-S2' }, archived, null, 'RA-01')).toEqual({
      referenceImageId: 'invalid_identifier',
    });
  });

  it('warns about overlap and times past the recording without blocking, and ignores the segment itself', () => {
    const existing = spreadSegment('SEG-1', 'R-1', 'IMG-S1', 1_000, 9_000);
    const dataset = baseDataset({ spreadSegments: [existing] });
    const overlapping = { referenceImageId: 'IMG-S2', start: '0:08.000', end: '2:00.001' };
    expect(spreadSegmentWarnings(overlapping, dataset, clip(), null)).toEqual(['overlap', 'beyond_recording']);
    expect(validateSpreadSegmentDraft(overlapping, dataset, null, 'RA-01')).toEqual({});
    expect(
      spreadSegmentWarnings({ referenceImageId: 'IMG-S1', start: '0:01.000', end: '0:09.500' }, dataset, clip(), existing),
    ).toEqual([]);
  });

  it('builds a new segment in video milliseconds with the signed-in reviewer, and a correction in place', () => {
    const dataset = baseDataset({ spreadSegments: [spreadSegment('RL-SEG-00007', 'R-1', 'IMG-S1', 1_000, 9_000)] });
    const now = new Date('2026-12-19T08:30:00.000Z');
    const created = buildSpreadSegmentChanges(
      dataset,
      'R-1',
      { referenceImageId: 'IMG-S2', start: playerSecondsToField(10.4996), end: '0:19.25' },
      null,
      { reviewer: 'RA-02', now },
    );
    expect(created).toEqual({
      spreadSegments: [
        {
          id: 'RL-SEG-00008',
          recordingId: 'R-1',
          referenceImageId: 'IMG-S2',
          startMs: 10_500,
          endMs: 19_250,
          timebase: 'scene_video_ms',
          reviewerId: 'RA-02',
          reviewedAt: '2026-12-19T08:30:00.000Z',
          archivedOn: null,
        },
      ],
    });

    const existing = at(dataset.spreadSegments, 0);
    const corrected = buildSpreadSegmentChanges(
      dataset,
      'R-OTHER',
      { ...createSpreadSegmentDraft(existing), end: '0:08.750' },
      existing,
      { reviewer: 'RA-01', now },
    );
    expect(corrected.spreadSegments).toEqual([
      { ...existing, endMs: 8_750, reviewedAt: '2026-12-19T08:30:00.000Z' },
    ]);
    expect(buildSegmentArchiveChanges(existing, '2026-12-19')).toEqual({
      spreadSegments: [{ ...existing, archivedOn: '2026-12-19' }],
    });
  });

  it('formats player time as an editable field and reads it back to the millisecond', () => {
    expect(playerSecondsToField(0)).toBe('0:00.000');
    expect(playerSecondsToField(75.0124)).toBe('1:15.012');
    expect(playerSecondsToField(-1)).toBe('0:00.000');
    expect(createSpreadSegmentDraft(spreadSegment('S', 'R-1', 'IMG-S1', 3_723_004, 3_724_000))).toEqual({
      referenceImageId: 'IMG-S1',
      start: '1:02:03.004',
      end: '1:02:04.000',
    });
  });
});

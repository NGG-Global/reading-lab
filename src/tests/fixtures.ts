import type {
  AoiOverlapResolution,
  AoiRegion,
  AoiSet,
  CaregiverParticipant,
  ChildParticipant,
  CounterbalancingOrder,
  ExperimentalCondition,
  H3Decision,
  PageTurnCoding,
  Questionnaire,
  Recording,
  ReferenceImage,
  Session,
  SpreadSegment,
  StimulusEdition,
  StudyDataset,
} from '../models';
import { aoiGeometrySha256, buildRegion } from '../services/aoiGeometry';
import { createStoryCatalogue, getPlannedSequence } from '../services/studyProtocol';

/**
 * בוני רשומות לבדיקות. הערכים נקבעים ידנית כדי שהתוצאות הצפויות יהיו ברורות;
 * כל הרשומות בדויות.
 */

export const AS_OF = '2026-12-18';

export function child(id: string, overrides: Partial<ChildParticipant> = {}): ChildParticipant {
  return {
    id,
    dyadId: id.replace('-C-', '-D-'),
    familyId: null,
    role: 'child',
    code: id.slice(-3),
    sex: 'female',
    languageExposure: [],
    status: 'active',
    registeredOn: '2026-11-01',
    archivedOn: null,
    ...overrides,
  };
}

export function caregiver(
  id: string,
  overrides: Partial<CaregiverParticipant> = {},
): CaregiverParticipant {
  return {
    id,
    dyadId: id.replace('-P-', '-D-'),
    familyId: null,
    role: 'caregiver',
    status: 'active',
    registeredOn: '2026-11-01',
    archivedOn: null,
    ...overrides,
  };
}

export function session(id: string, childId: string, overrides: Partial<Session> = {}): Session {
  return {
    id,
    childId,
    sequence: 1,
    status: 'completed',
    experimentDate: '2026-12-01',
    ageMonths: 33.4,
    researcherId: 'RA-01',
    protocolVersion: 'test-1',
    assignedOrder: 'A',
    participation: 'full',
    completionReason: 'protocol_completed',
    interruptionReasons: [],
    ...overrides,
  };
}

/** שלושת התנאים של מפגש, כפי שתוכננו בסדר האיזון הנתון, בהשתתפות מלאה. */
export function conditionsFor(
  sessionId: string,
  order: CounterbalancingOrder,
): ExperimentalCondition[] {
  return getPlannedSequence(order).map((planned) => ({
    id: `${sessionId}:${planned.type}`,
    sessionId,
    type: planned.type,
    storyId: planned.storyId,
    printedLanguage: planned.printedLanguage,
    presentationOrder: planned.presentationOrder,
    participation: 'full',
    spreadsPresented: 12,
    interruptionReason: null,
  }));
}

/** שלושת התנאים הצפויים ללא נתונים שנצפו. */
export function unobservedConditionsFor(
  sessionId: string,
  participation: ExperimentalCondition['participation'],
): ExperimentalCondition[] {
  return (['fictional_script', 'hebrew', 'english'] as const).map((type) => ({
    id: `${sessionId}:${type}`,
    sessionId,
    type,
    storyId: null,
    printedLanguage: null,
    presentationOrder: null,
    participation,
    spreadsPresented: null,
    interruptionReason: null,
  }));
}

export function recording(
  id: string,
  sessionId: string,
  conditionId: string | null,
  overrides: Partial<Recording> = {},
): Recording {
  return {
    id,
    pupilCloudId: null,
    sessionId,
    conditionId,
    durationSeconds: 300,
    recordedAt: null,
    availability: 'available',
    qualityReview: 'not_reviewed',
    mapping: 'not_started',
    aoiAnnotation: 'not_started',
    qualityFlags: [],
    classificationStatus: 'pending',
    observedStoryId: null,
    observedPrintedLanguage: null,
    ...overrides,
  };
}

/**
 * סקירת סיווג שאומתה לתנאי, כפי שתועד (ספר ושפה זהים לתיעוד התנאי). לשימוש כ-overrides
 * של `recording()`: `recording('R-1', 'S-1', null, verifiedAs(condition))`.
 */
export function verifiedAs(condition: ExperimentalCondition): Partial<Recording> {
  const printedLanguage = condition.printedLanguage ?? condition.type;
  return {
    conditionId: condition.id,
    classificationStatus: 'verified',
    observedPrintedLanguage: printedLanguage,
    observedStoryId: printedLanguage === 'fictional_script' ? null : condition.storyId,
  };
}

export function questionnaire(
  id: string,
  childId: string,
  overrides: Partial<Questionnaire> = {},
): Questionnaire {
  return {
    id,
    childId,
    sessionId: null,
    type: 'CDI-III',
    version: 'test-1',
    status: 'not_sent',
    completedOn: null,
    vocabularyScore: null,
    grammaticalComplexityScore: null,
    languageUseScore: null,
    ...overrides,
  };
}

export function datasetOf(parts: Partial<StudyDataset> = {}): StudyDataset {
  return {
    origin: 'synthetic',
    asOf: AS_OF,
    stories: createStoryCatalogue(),
    participants: [],
    sessions: [],
    conditions: [],
    recordings: [],
    questionnaires: [],
    tasks: [],
    pageTurnCodings: [],
    h3Decisions: [],
    stimulusEditions: [],
    referenceImages: [],
    spreadSegments: [],
    spreadDecisions: [],
    editionStructures: [],
    integrityDecisions: [],
    analysisRuns: [],
    analysisSourceFiles: [],
    analysisLabelAssignments: [],
    analysisReferenceConfirmations: [],
    analysisCoordinateVerifications: [],
    analysisAoiVersions: [],
    analysisSectionReviews: [],
    analysisReviewHistory: [],
    analysisSessionChoices: [],
    analysisExports: [],
    aoiSets: [],
    ...parts,
  };
}

/** קידוד דפדוף (H3) בגרסת קידוד 1 (שלב 11), בערכים פשוטים לבדיקה. */
export function pageTurnCoding(
  id: string,
  conditionId: string,
  overrides: Partial<PageTurnCoding> = {},
): PageTurnCoding {
  return {
    id,
    conditionId,
    recordingId: null,
    direction: 'left_to_right',
    presentedOpenAtMiddle: 'yes',
    firstTurnTimeMs: null,
    startCaptured: null,
    assistance: null,
    coderId: 'RA-01',
    codingVersion: '1',
    codedOn: '2026-12-10',
    reviewedAt: null,
    archivedOn: null,
    ...overrides,
  };
}

/**
 * תצפית דפדוף בגרסת קידוד 2 (שלב 10C): דפדוף עצמאי משמאל לימין, תחילת ההצגה צולמה
 * והספר הוצג פתוח באמצע – כלומר תצפית ללא דגל לבדיקה.
 */
export function observation(
  id: string,
  conditionId: string,
  overrides: Partial<PageTurnCoding> = {},
): PageTurnCoding {
  return pageTurnCoding(id, conditionId, {
    codingVersion: '2',
    startCaptured: 'yes',
    assistance: 'independent',
    reviewedAt: '2026-12-10T09:00:00.000Z',
    ...overrides,
  });
}

/** הכרעת H3 שמאשרת תצפית, אחרי מועד הסקירה של `observation()`. */
export function h3Decision(
  id: string,
  childId: string,
  overrides: Partial<H3Decision> = {},
): H3Decision {
  return {
    id,
    childId,
    outcome: 'approved',
    codingId: null,
    reason: null,
    decidedBy: 'RA-02',
    decidedAt: '2026-12-11T10:00:00.000Z',
    archivedOn: null,
    ...overrides,
  };
}

/** מהדורה של ספר בספריית הגירויים (שלב 12). ברירת המחדל: הספר הראשון בעברית. */
export function stimulusEdition(
  id: string,
  overrides: Partial<StimulusEdition> = {},
): StimulusEdition {
  return {
    id,
    storyId: 'no_matter_what',
    printedLanguage: 'hebrew',
    editionCode: 'TEST-ED-1',
    archivedOn: null,
    ...overrides,
  };
}

/**
 * גרסה של תמונת ייחוס, עם גיבוב סינתטי שנגזר מהמזהה (לא גיבוב של קובץ אמיתי).
 * ברירת המחדל: כפולה בגרסה 1.
 */
export function referenceImage(
  id: string,
  editionId: string,
  sequence: number,
  overrides: Partial<ReferenceImage> = {},
): ReferenceImage {
  const seed = [...id].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 0xffffff, 7);
  return {
    id,
    editionId,
    sequence,
    kind: 'spread',
    revision: 1,
    sha256: seed.toString(16).padStart(6, '0').repeat(11).slice(0, 64),
    widthPx: 64,
    heightPx: 40,
    byteSize: 1024,
    pageLabel: null,
    ...overrides,
  };
}

/** מקטע בציר הכפולות, בזמני וידאו (מילישניות). */
export function spreadSegment(
  id: string,
  recordingId: string,
  referenceImageId: string,
  startMs: number,
  endMs: number,
  overrides: Partial<SpreadSegment> = {},
): SpreadSegment {
  return {
    id,
    recordingId,
    referenceImageId,
    startMs,
    endMs,
    timebase: 'scene_video_ms',
    reviewerId: 'RA-01',
    reviewedAt: '2026-12-12T09:00:00.000Z',
    archivedOn: null,
    ...overrides,
  };
}

/** מלבן בפיקסלים של התמונה, עם הקואורדינטות המנורמלות התואמות. */
export function rectRegion(
  id: string,
  category: AoiRegion['category'],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  image: Pick<ReferenceImage, 'widthPx' | 'heightPx'>,
): AoiRegion {
  return buildRegion(id, category, 'rectangle', [{ x: x0, y: y0 }, { x: x1, y: y1 }], image.widthPx, image.heightPx);
}

/**
 * גרסת AOI (טיוטה כברירת מחדל) של תמונת ייחוס, עם גיבוב הגיאומטריה הקנוני המחושב.
 * ברירת המחדל: מלבן טקסט אחד. גיבוב הגיאומטריה מחושב מחדש מהאזורים שנמסרו.
 */
export function aoiSet(
  id: string,
  image: ReferenceImage,
  overrides: Partial<AoiSet> = {},
): AoiSet {
  const regions = overrides.regions ?? [rectRegion('R1', 'print', 8, 4, 56, 12, image)];
  const resolutions: AoiOverlapResolution[] = overrides.resolutions ?? [];
  const imageSha256 = overrides.imageSha256 ?? image.sha256;
  const imageWidthPx = overrides.imageWidthPx ?? image.widthPx;
  const imageHeightPx = overrides.imageHeightPx ?? image.heightPx;
  return {
    id,
    referenceImageId: image.id,
    versionNumber: 1,
    status: 'draft',
    createdBy: 'RA-01',
    createdAt: '2026-12-12T09:00:00.000Z',
    editedBy: 'RA-01',
    editedAt: '2026-12-12T09:00:00.000Z',
    reviewedBy: null,
    reviewedAt: null,
    approvedBy: null,
    approvedAt: null,
    supersededBySetId: null,
    supersededAt: null,
    basedOnSetId: null,
    archivedOn: null,
    ...overrides,
    imageSha256,
    imageWidthPx,
    imageHeightPx,
    regions,
    resolutions,
    geometrySha256:
      overrides.geometrySha256 ??
      aoiGeometrySha256({ imageSha256, imageWidthPx, imageHeightPx, regions, resolutions }),
  };
}

/** הערך עצמו, או כישלון בבדיקה כשהוא חסר. */
export function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('value expected');
  return value;
}

/** מחזיר את הרשומה שבמקום הנתון, או נכשל בבדיקה כאשר היא חסרה. */
export function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) {
    throw new RangeError(`No item at index ${String(index)}`);
  }
  return item;
}

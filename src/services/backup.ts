import { z } from 'zod';
import type { BackupErrorCode, DataIssue, StudyDataset } from '../models';
import { RECORDED_AT_PATTERN, recordedAtInstant } from '../utils/researchTime';
import {
  AOI_CATEGORIES,
  AOI_REGION_ID_PATTERN,
  MAX_AOI_REGIONS,
  MAX_POLYGON_VERTICES,
  validateAoiGeometry,
} from './aoiGeometry';
import { COORDINATE_CHECKS, isCompleteVerification } from './coordinateVerification';
import { validateDataset } from './datasetValidation';
import { isConsistentClassification } from './recordingClassification';
import { MAX_RESEARCH_NUMBER } from './editionStructure';
import { isValidResolution } from './integrityDecisions';
import { isValidSpreadReason } from './spreadDecisions';
import {
  EDITION_CODE_PATTERN,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_SIDE_PX,
  MAX_SEGMENT_TIME_MS,
  MAX_SEQUENCE_POSITION,
  PAGE_LABEL_PATTERN,
} from './stimulusRules';
import type { ExportFile } from './exportCsv';

export const BACKUP_FORMAT = 'reading-lab-backup';
/**
 * גרסת מבנה הגיבוי. יש להעלות אותה בכל שינוי שאינו תואם לאחור במודל הנתונים.
 * גרסה 2: משימות כוללות קישור לחוקר/ת, לנבדק/ת ולהקלטה.
 * גרסה 3: להקלטה מועד התחלה מקורי (`recordedAt`).
 * גרסה 4: קידודי הדפדוף הראשון (`pageTurnCodings`, השערה H3).
 * גרסה 5: סקירת הסיווג של הקלטות (שלב 10B.1).
 * גרסה 6: תצפית דפדוף בגרסת קידוד 2 (תחילת ההצגה, סיוע, מועד סקירה) והכרעות H3
 * (`h3Decisions`, שלב 10C).
 * גרסה 7: ספריית הגירויים – מהדורות, גרסאות של תמונות ייחוס (מטא-נתונים וגיבוב בלבד)
 * ומקטעי ציר הכפולות (שלב 12). התמונות עצמן אינן נכללות בגיבוי לעולם.
 * גרסה 8: סביבת הניתוח השמורה (שלב 14) – ריצות, קובצי מקור (גיבוב, סוג, גודל ומספר
 * שורות), שיוכי תוויות (לפי גיבוב), אישורי תמונות ייחוס, גרסאות AOI, החלטות על
 * מקטעים עם הסכומים המאושרים, בחירות מפגש ורישומי ייצוא. קובצי המבט והסרטונים אינם
 * נכללים לעולם. גרסה 7 משוחזרת עם סביבת ניתוח ריקה.
 * גרסה 9: גרסאות של הגדרות AOI על תמונות הייחוס (שלב 16) – גיבוב התמונה, מידותיה,
 * הקואורדינטות המדויקות והמנורמלות, ההכרעות בחפיפות והמצב. התמונות אינן נכללות.
 * גרסה 8 משוחזרת בלי הגדרות AOI.
 * גרסה 10: מקור המדידה של ריצת ניתוח, אימותי קואורדינטות, המקור המקומי של החלטות על
 * מקטעים והמצבים הקודמים של החלטות שהוחלפו (שלב 18B). ריצות מגרסאות 8–9 הן `pupil_aoi`.
 * גרסה 11: החלטות על הצגת כפולות (`spreadDecisions`, שלב 21A). גרסאות קודמות משוחזרות
 * בלי החלטות.
 * גרסה 12: המבנה המחקרי של המהדורות והחלטות על ממצאי תקינות (שלב 21B). גרסאות קודמות
 * משוחזרות בלעדיהם.
 * קבצים בגרסאות 1–6 עדיין משוחזרים: משימות גרסה 1 ללא קישורים, הקלטות גרסאות 1–2
 * ללא מועד התחלה (`null`), הקלטות עד גרסה 4 ממתינות לסיווג, קידודים עד גרסה 5 בלי
 * השדות החדשים (`null`) ובלי הכרעות H3, ועד גרסה 6 בלי ספריית גירויים – דבר אינו מנוחש.
 */
export const BACKUP_SCHEMA_VERSION = 12;
/** גודל מרבי של קובץ גיבוי לשחזור (בתווים). מגן על הדפדפן מפני קובץ חריג. */
export const MAX_BACKUP_LENGTH = 5 * 1024 * 1024;

const id = z.string().min(1).max(64);
const shortText = z.string().max(64);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const participationStatus = z.enum(['unknown', 'none', 'partial', 'full']);
const interruptionReason = z.enum([
  'refused_glasses',
  'removed_glasses',
  'child_distress',
  'child_fatigue',
  'loss_of_interest',
  'caregiver_request',
  'technical_failure',
  'time_limit',
  'other',
]);
const participantStatus = z.enum(['registered', 'active', 'completed', 'withdrawn']);

/**
 * המבנה המותר של מערך הנתונים. כל אובייקט מוגדר במדויק (`strictObject`): שדה שאינו
 * חלק מהמודל – שם, הערה, פרטי קשר – גורם לדחיית הקובץ ואינו נטען.
 */
const participantBase = {
  id,
  dyadId: id,
  familyId: z.nullable(id),
  status: participantStatus,
  registeredOn: z.nullable(isoDate),
  archivedOn: z.nullable(isoDate),
};

const datasetFields = {
  origin: z.enum(['synthetic', 'imported', 'study']),
  asOf: isoDate,
  stories: z.array(
    z.strictObject({ id, titleHe: z.string().max(120), titleEn: z.string().max(120) }),
  ),
  participants: z.array(
    z.discriminatedUnion('role', [
      z.strictObject({
        ...participantBase,
        role: z.literal('child'),
        code: id,
        sex: z.enum(['male', 'female', 'unknown']),
        languageExposure: z.array(
          z.strictObject({ language: z.string().min(1).max(16), percent: z.nullable(z.number()) }),
        ),
      }),
      z.strictObject({ ...participantBase, role: z.literal('caregiver') }),
    ]),
  ),
  sessions: z.array(
    z.strictObject({
      id,
      childId: id,
      sequence: z.number().int(),
      status: z.enum(['scheduled', 'completed', 'cancelled']),
      experimentDate: z.nullable(isoDate),
      ageMonths: z.nullable(z.number()),
      researcherId: z.nullable(shortText),
      protocolVersion: z.nullable(shortText),
      assignedOrder: z.nullable(z.enum(['A', 'B', 'C', 'D'])),
      participation: participationStatus,
      completionReason: z.nullable(
        z.enum([
          'protocol_completed',
          'ended_early',
          'not_started',
          'no_show',
          'illness',
          'family_cancelled',
          'lab_cancelled',
        ]),
      ),
      interruptionReasons: z.array(interruptionReason),
    }),
  ),
  conditions: z.array(
    z.strictObject({
      id,
      sessionId: id,
      type: z.enum(['fictional_script', 'hebrew', 'english']),
      storyId: z.nullable(id),
      printedLanguage: z.nullable(z.enum(['fictional_script', 'hebrew', 'english'])),
      presentationOrder: z.nullable(z.number()),
      participation: participationStatus,
      spreadsPresented: z.nullable(z.number()),
      interruptionReason: z.nullable(interruptionReason),
    }),
  ),
  questionnaires: z.array(
    z.strictObject({
      id,
      childId: id,
      sessionId: z.nullable(id),
      type: z.literal('CDI-III'),
      version: z.nullable(shortText),
      status: z.enum(['not_sent', 'sent', 'completed']),
      completedOn: z.nullable(isoDate),
      vocabularyScore: z.nullable(z.number()),
      grammaticalComplexityScore: z.nullable(z.number()),
      languageUseScore: z.nullable(z.number()),
    }),
  ),
};

const recordingBase = {
  id,
  pupilCloudId: z.nullable(shortText),
  sessionId: id,
  conditionId: z.nullable(id),
  durationSeconds: z.nullable(z.number()),
  availability: z.enum(['available', 'pending_transfer', 'missing', 'corrupted']),
  qualityReview: z.enum(['not_reviewed', 'approved', 'requires_review', 'unusable']),
  mapping: z.enum(['not_started', 'in_progress', 'completed', 'failed', 'not_applicable']),
  aoiAnnotation: z.enum(['not_started', 'in_progress', 'completed', 'not_applicable']),
  qualityFlags: z.array(
    z.enum([
      'short_duration',
      'glasses_removed',
      'glasses_displaced',
      'book_partially_visible',
      'book_out_of_view',
      'tracking_interrupted',
      'recording_interrupted',
      'incomplete_reading',
      'poor_calibration',
      'gaze_data_loss',
      'scene_camera_obstructed',
      'manual_review_required',
      'other',
    ]),
  ),
};

/** מועד ההתחלה המקורי (מגרסה 3), או `null`. */
const recordingWithStart = {
  ...recordingBase,
  // תבנית RFC 3339, ובנוסף מועד שקיים בלוח השנה (לא 30 בפברואר, לא 24:00).
  recordedAt: z.nullable(
    z
      .string()
      .max(40)
      .regex(RECORDED_AT_PATTERN)
      .refine((value) => recordedAtInstant(value) !== null),
  ),
};

/** בגרסאות 1–4 אין סקירת סיווג: בשחזור ההקלטה "ממתינה", ושום דבר אינו נחשב כנצפה. */
const UNREVIEWED = {
  classificationStatus: 'pending',
  observedStoryId: null,
  observedPrintedLanguage: null,
} as const;

const printedLanguageSchema = z.enum(['fictional_script', 'hebrew', 'english']);

/**
 * הקלטה בגרסה 5: כולל סקירת הסיווג (שלב 10B.1). הכללים של מיגרציה 0009 נבדקים גם
 * כאן, כדי שגיבוי לא ישחזר צירוף שהמסד היה דוחה.
 */
const recordingSchema = z
  .strictObject({
    ...recordingWithStart,
    classificationStatus: z.enum(['pending', 'verified', 'test_clip', 'cannot_determine']),
    observedStoryId: z.nullable(id),
    observedPrintedLanguage: z.nullable(printedLanguageSchema),
  })
  .refine(isConsistentClassification);

/** הקלטה בגרסאות 3–4: עם מועד התחלה, ללא סקירת סיווג. */
const recordingSchemaV3 = z
  .strictObject(recordingWithStart)
  .transform((recording) => ({ ...recording, ...UNREVIEWED }));

/** הקלטה בגרסאות 1–2: ללא מועד התחלה. בשחזור הוא `null` – לא מנוחש. */
const legacyRecordingSchema = z
  .strictObject(recordingBase)
  .transform((recording) => ({ ...recording, recordedAt: null, ...UNREVIEWED }));

const taskBase = {
  id,
  title: z.string().max(200),
  category: z.enum(['recruitment', 'sessions', 'questionnaires', 'quality_review', 'mapping']),
  status: z.enum(['open', 'in_progress', 'done']),
  dueOn: z.nullable(isoDate),
};

const linkedTaskSchema = z.strictObject({
  ...taskBase,
  assigneeId: z.nullable(shortText),
  participantId: z.nullable(id),
  recordingId: z.nullable(id),
});

/** מועד ב-RFC 3339 שקיים בלוח השנה. */
const instant = z
  .string()
  .max(40)
  .regex(RECORDED_AT_PATTERN)
  .refine((value) => recordedAtInstant(value) !== null);

const pageTurnCodingBase = {
  id,
  conditionId: id,
  recordingId: z.nullable(id),
  direction: z.enum(['left_to_right', 'right_to_left', 'no_turn', 'assisted', 'unclear']),
  presentedOpenAtMiddle: z.enum(['yes', 'no', 'unknown']),
  firstTurnTimeMs: z.nullable(z.number().int().nonnegative()),
  coderId: id,
  codingVersion: z.string().min(1).max(20),
  codedOn: isoDate,
  archivedOn: z.nullable(isoDate),
};

/**
 * קידוד בגרסה 6 של הגיבוי. הכלל של מיגרציה 0010 נבדק גם כאן: מגרסת קידוד 2 יש
 * תיעוד של תחילת ההצגה ושל הסיוע, והכיוון הוא פיזי בלבד (לא `assisted`).
 */
const pageTurnCodingSchema = z
  .strictObject({
    ...pageTurnCodingBase,
    startCaptured: z.nullable(z.enum(['yes', 'no', 'unknown'])),
    assistance: z.nullable(z.enum(['independent', 'assisted', 'unknown'])),
    reviewedAt: z.nullable(instant),
  })
  .refine(
    (coding) =>
      coding.codingVersion === '1' ||
      (coding.startCaptured !== null && coding.assistance !== null && coding.direction !== 'assisted'),
  );

/** קידוד בגרסאות 4–5 של הגיבוי: גרסת קידוד 1, ללא השדות של 10C (`null`). */
const pageTurnCodingSchemaV4 = z
  .strictObject(pageTurnCodingBase)
  .transform((coding) => ({ ...coding, startCaptured: null, assistance: null, reviewedAt: null }));

/** הכרעת H3. הכללים של מיגרציה 0010: אישור מצביע על תצפית, החרגה – עם נימוק ובלי תצפית. */
const h3DecisionSchema = z
  .strictObject({
    id,
    childId: id,
    outcome: z.enum(['approved', 'excluded']),
    codingId: z.nullable(id),
    reason: z.nullable(
      z.enum([
        'first_observed_turn',
        'start_verified',
        'presentation_verified',
        'first_independent_after_assisted',
        'consensus_review',
        'protocol_session',
        'protocol_deviation',
        'video_insufficient',
        'other',
      ]),
    ),
    decidedBy: id,
    decidedAt: instant,
    archivedOn: z.nullable(isoDate),
  })
  .refine((decision) =>
    decision.outcome === 'approved'
      ? decision.codingId !== null
      : decision.codingId === null && decision.reason !== null,
  );

const printedLanguage = z.enum(['fictional_script', 'hebrew', 'english']);

/** מהדורה. הכלל של מיגרציה 0011: סיפור חסר רק לספר בכתב המומצא. */
const stimulusEditionSchema = z
  .strictObject({
    id,
    storyId: z.nullable(id),
    printedLanguage,
    editionCode: z.string().regex(EDITION_CODE_PATTERN),
    archivedOn: z.nullable(isoDate),
  })
  .refine((edition) => edition.storyId !== null || edition.printedLanguage === 'fictional_script');

/** גרסה של תמונת ייחוס: מטא-נתונים וגיבוב בלבד, ללא התמונה וללא שם הקובץ. */
const referenceImageSchema = z.strictObject({
  id,
  editionId: id,
  sequence: z.number().int().min(1).max(MAX_SEQUENCE_POSITION),
  kind: z.enum(['cover', 'title', 'spread']),
  revision: z.number().int().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  widthPx: z.number().int().min(1).max(MAX_IMAGE_SIDE_PX),
  heightPx: z.number().int().min(1).max(MAX_IMAGE_SIDE_PX),
  byteSize: z.number().int().min(1).max(MAX_IMAGE_BYTES),
  pageLabel: z.nullable(z.string().regex(PAGE_LABEL_PATTERN)),
});

/** מקטע בציר הכפולות: מילישניות מתחילת הווידאו, וסוף אחרי ההתחלה. */
const spreadSegmentSchema = z
  .strictObject({
    id,
    recordingId: id,
    referenceImageId: id,
    startMs: z.number().int().min(0).max(MAX_SEGMENT_TIME_MS),
    endMs: z.number().int().min(1).max(MAX_SEGMENT_TIME_MS),
    timebase: z.literal('scene_video_ms'),
    reviewerId: id,
    reviewedAt: z.nullable(instant),
    archivedOn: z.nullable(isoDate),
  })
  .refine((segment) => segment.endMs > segment.startMs);

// ---------------------------------------------------------------------------
// סביבת הניתוח (גרסה 8). גיבובים, ספירות וקודים בלבד – לא שם קובץ, כותרת או תווית.
// ---------------------------------------------------------------------------
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const analysisCode = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/);
const timeUnit = z.nullable(z.enum(['ms', 'us', 'ns', 's']));
const decisionFields = { decidedBy: id, decidedAt: instant };
const count = z.number().int().min(0);

const analysisRunFields = {
  id,
  code: analysisCode,
  durationUnit: timeUnit,
  startUnit: timeUnit,
  metricsUnit: timeUnit,
  fixationColumns: z.partialRecord(
    z.enum(['recording_id', 'enrichment_id', 'section_id', 'fixation_id', 'start_time', 'duration', 'aoi_label', 'on_reference']),
    sha256,
  ),
  metricsColumns: z.partialRecord(
    z.enum(['recording_id', 'enrichment_id', 'section_id', 'aoi_label', 'total_duration']),
    sha256,
  ),
  cdiScoringVerified: z.boolean(),
  ...decisionFields,
  archivedOn: z.nullable(isoDate),
};
const analysisRunSchema = z.strictObject({
  ...analysisRunFields,
  measurementSource: z.enum(['pupil_aoi', 'local_aoi']),
});
/** גרסאות 8–9: לפני בחירת מקור המדידה. כל הריצות התבססו על השיוך של Pupil Cloud. */
const analysisRunSchemaV9 = z
  .strictObject(analysisRunFields)
  .transform((run) => ({ ...run, measurementSource: 'pupil_aoi' as const }));

const analysisSourceFileSchema = z.strictObject({
  id,
  runId: id,
  sha256,
  kind: z.enum([
    'generic_fixations',
    'generic_aoi_metrics',
    'pupil_fixations',
    'pupil_aoi_fixations',
    'pupil_aoi_metrics',
    'pupil_sections',
    'pupil_reference_image',
  ]),
  byteSize: z.number().int().min(1),
  rowCount: z.nullable(count),
  groupSha256: z.nullable(sha256),
  ...decisionFields,
});

const GENERIC_LABEL_VALUES = new Set([
  'print', 'illustration', 'other_print', 'other_page', 'off_book', 'mapping_missing', 'unknown', 'multiple',
]);
const ON_REFERENCE_VALUES = new Set(['yes', 'no', 'missing']);
const PUPIL_LABEL_VALUES = new Set(['print', 'illustration', 'other_print', 'other_page', 'unknown', 'not_used']);
const analysisLabelAssignmentSchema = z
  .strictObject({
    id,
    runId: id,
    kind: z.enum(['generic_aoi_label', 'generic_on_reference', 'pupil_aoi_label']),
    labelSha256: sha256,
    assignment: z.nullable(
      z.enum([
        'print', 'illustration', 'other_print', 'other_page', 'off_book', 'mapping_missing',
        'unknown', 'multiple', 'not_used', 'yes', 'no', 'missing',
      ]),
    ),
    ...decisionFields,
  })
  .refine(
    (label) =>
      label.assignment === null ||
      (label.kind === 'generic_aoi_label' && GENERIC_LABEL_VALUES.has(label.assignment)) ||
      (label.kind === 'generic_on_reference' && ON_REFERENCE_VALUES.has(label.assignment)) ||
      (label.kind === 'pupil_aoi_label' && PUPIL_LABEL_VALUES.has(label.assignment)),
  );

const analysisReferenceConfirmationSchema = z
  .strictObject({
    id,
    runId: id,
    groupSha256: sha256,
    referenceImageId: z.nullable(id),
    basis: z.nullable(z.enum(['hash_match', 'manual'])),
    exportImageSha256: z.nullable(sha256),
    ...decisionFields,
  })
  .refine((confirmation) => (confirmation.referenceImageId === null) === (confirmation.basis === null));

const analysisAoiVersionSchema = z.strictObject({
  id,
  referenceImageId: id,
  code: analysisCode,
  ...decisionFields,
});

const categoryTotal = z.strictObject({ ms: z.number().min(0).max(1e13), count });
const analysisSectionReviewFields = {
    id,
    runId: id,
    sectionSha256: sha256,
    logicalSha256: sha256,
    origin: z.enum(['generic', 'pupil_native']),
    groupSha256: z.nullable(sha256),
    recordingId: id,
    sessionId: id,
    conditionId: z.nullable(id),
    printedLanguage: z.nullable(printedLanguage),
    decision: z.enum(['approved', 'rejected', 'withdrawn']),
    reason: z.nullable(
      z.enum([
        'repeated_run',
        'overlapping_sections',
        'mapping_quality',
        'wrong_recording',
        'wrong_reference',
        'protocol_deviation',
        'not_in_analysis',
        'other',
      ]),
    ),
    referenceImageId: z.nullable(id),
    aoiVersionId: z.nullable(id),
    sourceFileSha256s: z.array(sha256).min(1).max(20),
    labelSha256s: z.array(sha256).max(500),
    contextSha256: sha256,
    configurationSha256: sha256,
    dataSha256: sha256,
    rowCount: count,
    quarantinedRowCount: count,
    totals: z.strictObject({
      print: categoryTotal,
      illustration: categoryTotal,
      other_print: categoryTotal,
      other_page: categoryTotal,
      off_book: categoryTotal,
      mapping_missing: categoryTotal,
      unknown: categoryTotal,
    }),
    flags: z.array(
      z.enum([
        'classification_not_verified',
        'quality_review_not_approved',
        'condition_type_differs',
        'superseded_reference',
        'rows_quarantined',
        'reconciliation_mismatch',
        'reconciliation_incomplete',
        'unknown_gaze',
        'reference_hash_differs',
      ]),
    ),
    quarantineReasons: z.array(
      z.enum([
        'malformed_row',
        'missing_key',
        'invalid_duration',
        'invalid_start',
        'label_not_assigned',
        'on_reference_not_assigned',
        'label_conflicts_with_mapping',
        'multiple_labels',
        'duplicate_fixation_row',
        'invalid_timestamps',
        'duration_inconsistent_with_timestamps',
        'unrecognized_mapping_value',
        'inconsistent_mapping',
        'aoi_conflicts_with_mapping',
        'ambiguous_assignment',
        'inconsistent_duration',
      ]),
    ),
    ...decisionFields,
};

const localProvenanceSchema = z
  .strictObject({
    aoi: z.nullable(
      z.strictObject({
        setId: id,
        versionNumber: z.number().int().min(1).max(9999),
        geometrySha256: sha256,
        imageSha256: sha256,
      }),
    ),
    verificationId: z.nullable(id),
    algorithm: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/),
    ignore: categoryTotal,
    outsideAllAois: categoryTotal,
  });

type ReviewShape = z.output<ReturnType<typeof z.strictObject<typeof analysisSectionReviewFields>>> & {
  local: z.output<typeof localProvenanceSchema> | null;
};

/** ההחלטה עקבית: אישור מפנה לגרסת AOI לפי מקור המדידה, ולדחייה יש נימוק. */
function isConsistentReview(review: ReviewShape): boolean {
  if ((review.origin === 'generic') !== (review.groupSha256 === null)) return false;
  if (review.quarantinedRowCount > review.rowCount) return false;
  if (review.local !== null && (review.origin !== 'pupil_native' || review.aoiVersionId !== null)) return false;
  if (review.decision === 'rejected') return review.reason !== null;
  if (review.reason !== null) return false;
  if (review.decision === 'withdrawn') return true;
  if (review.conditionId === null || review.referenceImageId === null) return false;
  return review.local === null
    ? review.aoiVersionId !== null
    : review.local.aoi !== null && review.local.verificationId !== null;
}

const analysisSectionReviewSchema = z
  .strictObject({ ...analysisSectionReviewFields, local: z.nullable(localProvenanceSchema) })
  .refine(isConsistentReview);
const analysisSectionReviewSchemaV9 = z
  .strictObject(analysisSectionReviewFields)
  .transform((review) => ({ ...review, local: null }))
  .refine(isConsistentReview);

const knownPointResult = z.enum(['match', 'no_points']);
const analysisCoordinateVerificationSchema = z
  .strictObject({
    id,
    runId: id,
    groupSha256: sha256,
    referenceImageId: id,
    libraryImageSha256: sha256,
    exportImageSha256: sha256,
    imageWidthPx: z.number().int().min(1).max(MAX_IMAGE_SIDE_PX),
    imageHeightPx: z.number().int().min(1).max(MAX_IMAGE_SIDE_PX),
    dimensionBasis: z.enum(['content', 'confirmed_dimensions']),
    sourceFormat: z.literal('pupil_reference_image_fixations'),
    convention: z.literal('top_left_y_down_px'),
    checks: z.array(z.enum(COORDINATE_CHECKS)).max(COORDINATE_CHECKS.length),
    knownPoints: z.strictObject({
      top_left: knownPointResult,
      top_right: knownPointResult,
      bottom_left: knownPointResult,
      bottom_right: knownPointResult,
    }),
    ...decisionFields,
    withdrawnBy: z.nullable(id),
    withdrawnAt: z.nullable(instant),
  })
  .refine((entry) => isCompleteVerification(entry.checks, entry.knownPoints))
  .refine((entry) => (entry.dimensionBasis === 'content') === (entry.libraryImageSha256 === entry.exportImageSha256))
  .refine((entry) => (entry.withdrawnBy === null) === (entry.withdrawnAt === null));

const analysisReviewHistorySchema = z.strictObject({
  id,
  runId: id,
  reviewId: id,
  reviewVersion: z.number().int().min(1),
  review: analysisSectionReviewSchema,
  replacedBy: id,
  replacedAt: instant,
});

const analysisSessionChoiceSchema = z.strictObject({
  id,
  runId: id,
  childId: id,
  sessionId: z.nullable(id),
  ...decisionFields,
});

const analysisExportSchema = z.strictObject({
  id,
  runId: id,
  analysisStateSha256: sha256,
  specVersion: z.literal('daniel-test-analysis-1'),
  files: z
    .array(
      z.strictObject({
        name: z.enum([
          'H1_Paired_T_Test.csv',
          'H2_Multiple_Regression.csv',
          'H3_Binomial_Test.csv',
          'Daniel_Test_Master.csv',
          'Exclusions.csv',
          'Data_Dictionary.csv',
          'Recording_Metrics.csv',
          'Spread_Metrics.csv',
          'Fixations.csv',
          'AOI_Metrics.csv',
          'Recording_Quality.csv',
          'Measurement_Provenance.csv',
          'Fixation_Data_Dictionary.csv',
          'Exploratory_Fixations.csv',
          'Exploratory_AOI_Metrics.csv',
          'Exploratory_Raw_Fixations.csv',
          'Quality_Control_Fixations.csv',
          'Research_Coverage.csv',
          'Participant_Readiness.csv',
          'Enrichment_Inventory.csv',
          'Outstanding_Findings.csv',
          'Analysis_Manifest.json',
        ]),
        sha256,
        rowCount: count,
      }),
    )
    .min(1)
    .max(14),
  warnings: z.array(z.strictObject({ code: z.string().regex(/^[a-z0-9_]{1,64}$/), count: z.number().int().min(1) })).max(100),
  childCount: count,
  h1Count: count,
  h2Count: count,
  h3Count: count,
  exportedBy: id,
  exportedAt: instant,
});

const aoiPointSchema = z.strictObject({
  x: z.number().int().min(0).max(MAX_IMAGE_SIDE_PX),
  y: z.number().int().min(0).max(MAX_IMAGE_SIDE_PX),
});
const normalizedPointSchema = z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });
const aoiRegionSchema = z.strictObject({
  id: z.string().regex(AOI_REGION_ID_PATTERN),
  category: z.enum(AOI_CATEGORIES),
  shape: z.enum(['rectangle', 'polygon']),
  points: z.array(aoiPointSchema).min(2).max(MAX_POLYGON_VERTICES),
  normalized: z.array(normalizedPointSchema).min(2).max(MAX_POLYGON_VERTICES),
});
const aoiSetSchema = z
  .strictObject({
    id,
    referenceImageId: id,
    versionNumber: z.number().int().min(1).max(9999),
    status: z.enum(['draft', 'reviewed', 'approved', 'superseded']),
    imageSha256: sha256,
    imageWidthPx: z.number().int().min(1).max(MAX_IMAGE_SIDE_PX),
    imageHeightPx: z.number().int().min(1).max(MAX_IMAGE_SIDE_PX),
    regions: z.array(aoiRegionSchema).max(MAX_AOI_REGIONS),
    resolutions: z
      .array(
        z.strictObject({
          regionA: z.string().regex(AOI_REGION_ID_PATTERN),
          regionB: z.string().regex(AOI_REGION_ID_PATTERN),
          winner: z.string().regex(AOI_REGION_ID_PATTERN),
        }),
      )
      .max(MAX_AOI_REGIONS * 4),
    geometrySha256: sha256,
    basedOnSetId: z.nullable(id),
    createdBy: id,
    createdAt: z.nullable(instant),
    editedBy: id,
    editedAt: z.nullable(instant),
    reviewedBy: z.nullable(id),
    reviewedAt: z.nullable(instant),
    approvedBy: z.nullable(id),
    approvedAt: z.nullable(instant),
    supersededBySetId: z.nullable(id),
    supersededAt: z.nullable(instant),
    archivedOn: z.nullable(isoDate),
  })
  // הגיאומטריה תקינה במבנה, והשדות תואמים את המצב. גיבוב שאינו תואם מדווח כממצא.
  .refine((set) => validateAoiGeometry(set).savable)
  .refine((set) =>
    set.status === 'draft'
      ? set.reviewedBy === null && set.approvedBy === null && set.supersededBySetId === null
      : set.status === 'reviewed'
        ? set.reviewedBy !== null && set.approvedBy === null && set.supersededBySetId === null
        : set.status === 'approved'
          ? set.reviewedBy !== null && set.approvedBy !== null && set.supersededBySetId === null && set.archivedOn === null
          : set.approvedBy !== null && set.supersededBySetId !== null && set.archivedOn === null,
  );

const spreadDecisionSchema = z
  .strictObject({
    id,
    conditionId: id,
    editionId: id,
    sequence: z.number().int().min(1).max(999),
    revision: z.number().int().min(1).max(9999),
    decision: z.enum(['presented', 'not_presented', 'excluded', 'withdrawn']),
    reason: z.nullable(
      z.enum([
        'reading_ended_early',
        'pages_turned_together',
        'spread_skipped',
        'recording_fault',
        'mapping_not_possible',
        'protocol_deviation',
        'other',
      ]),
    ),
    decidedBy: id,
    decidedAt: instant,
  })
  .refine((entry) => isValidSpreadReason(entry.decision, entry.reason));

const editionStructureSchema = z.strictObject({
  id,
  editionId: id,
  revision: z.number().int().min(1).max(9999),
  entries: z
    .array(
      z.strictObject({
        sequence: z.number().int().min(1).max(999),
        role: z.enum([
          'front_cover',
          'opening_endpapers',
          'title_page',
          'story_spread',
          'closing_endpapers',
          'back_cover',
          'other',
        ]),
        researchNumber: z.nullable(z.number().int().min(1).max(MAX_RESEARCH_NUMBER)),
        isExpected: z.boolean(),
      }),
    )
    .min(1)
    .max(999),
  decidedBy: id,
  decidedAt: instant,
});

const integrityDecisionSchema = z
  .strictObject({
    id,
    findingType: z.enum([
      'visit_coverage',
      'excluded_but_counted',
      'not_presented_but_counted',
      'excluded_visit_counted',
      'unexpected_but_counted',
      'possible_duplicate_measurement',
      'measurement_outside_spreads',
      'outside_recording',
      'segment_inconsistent',
    ]),
    subjectSha256: sha256,
    evidenceSha256: sha256,
    conditionId: z.nullable(id),
    recordingId: z.nullable(id),
    runId: z.nullable(id),
    revision: z.number().int().min(1).max(9999),
    resolution: z.enum(['visit_complete', 'visit_partial', 'visit_excluded', 'keep', 'withdrawn']),
    reason: z.nullable(
      z.enum([
        'video_compared',
        'section_bounds_known',
        'recording_fault',
        'mapping_not_possible',
        'protocol_deviation',
        'distinct_measurements',
        'exclusion_scope_differs',
        'source_checked',
        'protocol_decision',
        'other',
      ]),
    ),
    decidedBy: id,
    decidedAt: instant,
  })
  .refine((entry) => isValidResolution(entry.findingType, entry.resolution, entry.reason));

const analysisBaseFields = {
  analysisSourceFiles: z.array(analysisSourceFileSchema),
  analysisLabelAssignments: z.array(analysisLabelAssignmentSchema),
  analysisReferenceConfirmations: z.array(analysisReferenceConfirmationSchema),
  analysisAoiVersions: z.array(analysisAoiVersionSchema),
  analysisSessionChoices: z.array(analysisSessionChoiceSchema),
  analysisExports: z.array(analysisExportSchema),
};
const analysisFields = {
  ...analysisBaseFields,
  analysisRuns: z.array(analysisRunSchema),
  analysisCoordinateVerifications: z.array(analysisCoordinateVerificationSchema),
  analysisSectionReviews: z.array(analysisSectionReviewSchema),
  analysisReviewHistory: z.array(analysisReviewHistorySchema),
};
/** גרסאות 8–9: ריצות ללא מקור מדידה, ללא אימותים וללא היסטוריית החלטות. */
const analysisFieldsV9 = {
  ...analysisBaseFields,
  analysisRuns: z.array(analysisRunSchemaV9),
  analysisSectionReviews: z.array(analysisSectionReviewSchemaV9),
};

/** גרסאות 1–11 אינן כוללות מבנה מחקרי והחלטות תקינות: בשחזור הרשימות ריקות. */
function withoutIntegrityRecords<T extends object>(dataset: T) {
  return { ...dataset, editionStructures: [] as [], integrityDecisions: [] as [] };
}

/** גרסאות 1–10 אינן כוללות החלטות כפולה: בשחזור הרשימה ריקה. */
function withoutSpreadDecisions<T extends object>(dataset: T) {
  return withoutIntegrityRecords({ ...dataset, spreadDecisions: [] as [] });
}

function withoutLocalMeasurement<T extends object>(dataset: T) {
  return withoutSpreadDecisions({
    ...dataset,
    analysisCoordinateVerifications: [] as [],
    analysisReviewHistory: [] as [],
  });
}

/** גרסאות 1–8 אינן כוללות הגדרות AOI: בשחזור הרשימה ריקה. */
function withoutAoiSets<T extends object>(dataset: T) {
  return withoutSpreadDecisions({ ...dataset, aoiSets: [] as [] });
}

/** גרסאות 1–7 אינן כוללות סביבת ניתוח: בשחזור הרשימות ריקות. */
function withoutAnalysis<T extends object>(dataset: T) {
  return withoutAoiSets({
    ...dataset,
    analysisRuns: [] as [],
    analysisSourceFiles: [] as [],
    analysisLabelAssignments: [] as [],
    analysisReferenceConfirmations: [] as [],
    analysisCoordinateVerifications: [] as [],
    analysisReviewHistory: [] as [],
    analysisAoiVersions: [] as [],
    analysisSectionReviews: [] as [],
    analysisSessionChoices: [] as [],
    analysisExports: [] as [],
  });
}

/** גרסאות 1–6 אינן כוללות ספריית גירויים: בשחזור הרשימות ריקות. */
function withoutStimuli<T extends object>(dataset: T) {
  return withoutAnalysis({
    ...dataset,
    stimulusEditions: [] as [],
    referenceImages: [] as [],
    spreadSegments: [] as [],
  });
}

/** גרסאות 1–3 אינן כוללות קידודי דפדוף: בשחזור הרשימה ריקה. */
function withoutCodings<T extends object>(dataset: T) {
  return withoutStimuli({ ...dataset, pageTurnCodings: [] as [], h3Decisions: [] as [] });
}

/** גרסאות 4–5 אינן כוללות הכרעות H3: בשחזור הרשימה ריקה. */
function withoutDecisions<T extends object>(dataset: T) {
  return withoutStimuli({ ...dataset, h3Decisions: [] as [] });
}

const datasetSchema = z.strictObject({
  ...datasetFields,
  recordings: z.array(recordingSchema),
  tasks: z.array(linkedTaskSchema),
  pageTurnCodings: z.array(pageTurnCodingSchema),
  h3Decisions: z.array(h3DecisionSchema),
  stimulusEditions: z.array(stimulusEditionSchema),
  referenceImages: z.array(referenceImageSchema),
  spreadSegments: z.array(spreadSegmentSchema),
  ...analysisFields,
  aoiSets: z.array(aoiSetSchema),
  spreadDecisions: z.array(spreadDecisionSchema),
  editionStructures: z.array(editionStructureSchema),
  integrityDecisions: z.array(integrityDecisionSchema),
}) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 11: ללא מבנה מחקרי וללא החלטות תקינות. */
const datasetSchemaV11 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchema),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchema),
    h3Decisions: z.array(h3DecisionSchema),
    stimulusEditions: z.array(stimulusEditionSchema),
    referenceImages: z.array(referenceImageSchema),
    spreadSegments: z.array(spreadSegmentSchema),
    ...analysisFields,
    aoiSets: z.array(aoiSetSchema),
    spreadDecisions: z.array(spreadDecisionSchema),
  })
  .transform(withoutIntegrityRecords) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 10: ללא החלטות כפולה. */
const datasetSchemaV10 = z
  .strictObject({
  ...datasetFields,
  recordings: z.array(recordingSchema),
  tasks: z.array(linkedTaskSchema),
  pageTurnCodings: z.array(pageTurnCodingSchema),
  h3Decisions: z.array(h3DecisionSchema),
  stimulusEditions: z.array(stimulusEditionSchema),
  referenceImages: z.array(referenceImageSchema),
  spreadSegments: z.array(spreadSegmentSchema),
  ...analysisFields,
  aoiSets: z.array(aoiSetSchema),
})
  .transform(withoutSpreadDecisions) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 9: ללא מקור מדידה מקומי. */
const datasetSchemaV9 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchema),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchema),
    h3Decisions: z.array(h3DecisionSchema),
    stimulusEditions: z.array(stimulusEditionSchema),
    referenceImages: z.array(referenceImageSchema),
    spreadSegments: z.array(spreadSegmentSchema),
    ...analysisFieldsV9,
    aoiSets: z.array(aoiSetSchema),
  })
  .transform(withoutLocalMeasurement) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 8: ללא הגדרות AOI. */
const datasetSchemaV8 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchema),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchema),
    h3Decisions: z.array(h3DecisionSchema),
    stimulusEditions: z.array(stimulusEditionSchema),
    referenceImages: z.array(referenceImageSchema),
    spreadSegments: z.array(spreadSegmentSchema),
    ...analysisFieldsV9,
  })
  .transform((dataset) => withoutLocalMeasurement(withoutAoiSets(dataset))) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 7: ללא סביבת ניתוח. */
const datasetSchemaV7 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchema),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchema),
    h3Decisions: z.array(h3DecisionSchema),
    stimulusEditions: z.array(stimulusEditionSchema),
    referenceImages: z.array(referenceImageSchema),
    spreadSegments: z.array(spreadSegmentSchema),
  })
  .transform(withoutAnalysis) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 6: ללא ספריית גירויים. */
const datasetSchemaV6 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchema),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchema),
    h3Decisions: z.array(h3DecisionSchema),
  })
  .transform(withoutStimuli) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 5: קידודים בגרסת קידוד 1 בלבד, ללא הכרעות H3. */
const datasetSchemaV5 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchema),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchemaV4),
  })
  .transform(withoutDecisions) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 4: הקלטות ללא סקירת סיווג. */
const datasetSchemaV4 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchemaV3),
    tasks: z.array(linkedTaskSchema),
    pageTurnCodings: z.array(pageTurnCodingSchemaV4),
  })
  .transform(withoutDecisions) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 3: ללא קידודי דפדוף. */
const datasetSchemaV3 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(recordingSchemaV3),
    tasks: z.array(linkedTaskSchema),
  })
  .transform(withoutCodings) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 2: הקלטות ללא מועד התחלה. */
const datasetSchemaV2 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(legacyRecordingSchema),
    tasks: z.array(linkedTaskSchema),
  })
  .transform(withoutCodings) satisfies z.ZodType<StudyDataset, unknown>;

/** גרסה 1: משימות ללא קישורים. בשחזור הקישורים ריקים (`null`) – לא מנוחשים. */
const datasetSchemaV1 = z
  .strictObject({
    ...datasetFields,
    recordings: z.array(legacyRecordingSchema),
    tasks: z.array(
      z.strictObject(taskBase).transform((task) => ({
        ...task,
        assigneeId: null,
        participantId: null,
        recordingId: null,
      })),
    ),
  })
  .transform(withoutCodings) satisfies z.ZodType<StudyDataset, unknown>;

const backupSchema = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(BACKUP_SCHEMA_VERSION),
  exportedAt: z.string().max(40),
  dataset: datasetSchema,
});

const backupSchemaV11 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(11),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV11,
});

const backupSchemaV10 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(10),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV10,
});

const backupSchemaV9 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(9),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV9,
});

const backupSchemaV8 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(8),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV8,
});

const backupSchemaV7 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(7),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV7,
});

const backupSchemaV6 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(6),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV6,
});

const backupSchemaV5 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(5),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV5,
});

const backupSchemaV4 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(4),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV4,
});

const backupSchemaV3 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(3),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV3,
});

const backupSchemaV2 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(2),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV2,
});

const backupSchemaV1 = z.strictObject({
  format: z.literal(BACKUP_FORMAT),
  schemaVersion: z.literal(1),
  exportedAt: z.string().max(40),
  dataset: datasetSchemaV1,
});

/** קובץ גיבוי מלא של מערך הנתונים. */
export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  /** מועד הייצוא, בתבנית ISO 8601. */
  exportedAt: string;
  dataset: StudyDataset;
}

export function createBackup(dataset: StudyDataset, exportedAt: Date): BackupFile {
  return {
    format: BACKUP_FORMAT,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: exportedAt.toISOString(),
    dataset,
  };
}

/** בונה קובץ גיבוי JSON להורדה. שם הקובץ כולל את תאריך הייצוא בלבד. */
export function buildBackupExport(dataset: StudyDataset, exportedAt: Date): ExportFile {
  return {
    filename: `reading-lab-backup-${exportedAt.toISOString().slice(0, 10)}.json`,
    mimeType: 'application/json',
    content: `${JSON.stringify(createBackup(dataset, exportedAt), null, 2)}\n`,
  };
}

export type BackupParseResult =
  | {
      ok: true;
      dataset: StudyDataset;
      exportedAt: string;
      /** ממצאי עקביות במערך המשוחזר. הם מדווחים בלבד ואינם מונעים שחזור. */
      issues: DataIssue[];
    }
  | {
      ok: false;
      error: BackupErrorCode;
      /** מיקומי השדות שנדחו, ללא ערכיהם. */
      paths: string[];
    };

function reject(error: BackupErrorCode, paths: string[] = []): BackupParseResult {
  return { ok: false, error, paths };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * קורא ובודק קובץ גיבוי. קובץ שאינו JSON תקין, שאינו גיבוי של המערכת, שגרסתו אינה
 * נתמכת או שמבנהו חורג מהמודל המותר נדחה במלואו – דבר אינו נטען חלקית.
 * הפונקציה אינה זורקת שגיאה ואינה משנה נתונים.
 */
export function parseBackup(text: string): BackupParseResult {
  if (text.length > MAX_BACKUP_LENGTH) return reject('too_large');

  let parsed: unknown;
  try {
    parsed = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text);
  } catch {
    return reject('not_json');
  }
  if (!isRecord(parsed) || parsed.format !== BACKUP_FORMAT) return reject('not_a_backup');
  const schemas = new Map<unknown, z.ZodType<{ dataset: StudyDataset; exportedAt: string }, unknown>>([
    [BACKUP_SCHEMA_VERSION, backupSchema],
    [11, backupSchemaV11],
    [10, backupSchemaV10],
    [9, backupSchemaV9],
    [8, backupSchemaV8],
    [7, backupSchemaV7],
    [6, backupSchemaV6],
    [5, backupSchemaV5],
    [4, backupSchemaV4],
    [3, backupSchemaV3],
    [2, backupSchemaV2],
    [1, backupSchemaV1],
  ]);
  const schema = schemas.get(parsed.schemaVersion);
  if (schema === undefined) return reject('unsupported_version');

  const result = schema.safeParse(parsed);
  if (!result.success) {
    // מדווחים מיקומים בלבד: ערכים שנדחו עלולים להכיל מידע שאינו מותר.
    const paths = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
    return reject('invalid_structure', paths.slice(0, 10));
  }

  const { dataset, exportedAt } = result.data;
  return { ok: true, dataset, exportedAt, issues: validateDataset(dataset) };
}

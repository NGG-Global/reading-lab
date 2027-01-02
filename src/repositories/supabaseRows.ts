import { z } from 'zod';
import type {
  AnalysisAoiVersion,
  AnalysisCategoryTotal,
  AnalysisCoordinateVerification,
  AnalysisLocalProvenance,
  AnalysisReviewHistoryEntry,
  CoordinateCheck,
  AnalysisExportFileName,
  AnalysisExportRecord,
  AoiCategory,
  AoiSet,
  AoiSetStatus,
  AoiShape,
  AnalysisLabelAssignment,
  AnalysisLabelKind,
  AnalysisLabelValue,
  AnalysisReferenceConfirmation,
  AnalysisRejectionReason,
  AnalysisRun,
  AnalysisSectionDecision,
  AnalysisSectionReview,
  AnalysisSessionChoice,
  AnalysisSourceFile,
  AnalysisSourceFileKind,
  AoiAnnotationStatus,
  AoiMetricsField,
  ClassificationStatus,
  ConditionType,
  CounterbalancingOrder,
  DataOrigin,
  ExperimentalCondition,
  FixationField,
  FixationQuarantineReason,
  GazeCategory,
  GazeSectionFlag,
  GazeTimeUnit,
  InterruptionReason,
  IsoDate,
  MappingStatus,
  MembershipStatus,
  H3Decision,
  H3DecisionOutcome,
  H3DecisionReason,
  OpenAtMiddle,
  PageTurnCoding,
  PageTurnDirection,
  Participant,
  ParticipantStatus,
  ParticipationStatus,
  PrintedLanguage,
  QualityFlag,
  QualityReviewStatus,
  Questionnaire,
  QuestionnaireStatus,
  Recording,
  RecordingAvailability,
  ReferenceImage,
  ReferenceImageKind,
  ResearchTask,
  Session,
  SessionCompletionReason,
  SessionStatus,
  Sex,
  EditionStructure,
  IntegrityDecision,
  SpreadDecision,
  SpreadSegment,
  StartCaptured,
  StimulusEdition,
  Story,
  StudyDataset,
  StudyRole,
  TaskCategory,
  TaskStatus,
  TurnAssistance,
  WriteEntity,
} from '../models';
import { toIsoDate } from '../utils/dates';
import { AccessError } from './AccessError';

/*
 * שורות המסד (supabase/migrations) והמרתן למודל של האפליקציה (src/models).
 * כל שורה נבדקת מול סכמה: ערך שאינו תואם את אוצר המילים המוכר אינו "מתוקן" ואינו
 * מושמט – הטעינה נכשלת, והמשתמש רואה הודעת שגיאה. המיפוי מתועד ב-docs/database-schema.md.
 */

/** אוצר מילים סגור. `Record<T, true>` מבטיח שהרשימה תואמת בדיוק את טיפוס המודל. */
export function vocabulary<T extends string>(values: Record<T, true>) {
  const allowed = new Set<string>(Object.keys(values));
  return z.custom<T>((value) => typeof value === 'string' && allowed.has(value));
}

const studyRole = vocabulary<StudyRole>({ admin: true, researcher: true, viewer: true });
const membershipStatus = vocabulary<MembershipStatus>({ active: true, suspended: true });
const dataOrigin = vocabulary<DataOrigin>({ synthetic: true, imported: true, study: true });
const participantStatus = vocabulary<ParticipantStatus>({
  registered: true,
  active: true,
  completed: true,
  withdrawn: true,
});
const sex = vocabulary<Sex>({ male: true, female: true, unknown: true });
const participation = vocabulary<ParticipationStatus>({
  unknown: true,
  none: true,
  partial: true,
  full: true,
});
const interruptionReason = vocabulary<InterruptionReason>({
  refused_glasses: true,
  removed_glasses: true,
  child_distress: true,
  child_fatigue: true,
  loss_of_interest: true,
  caregiver_request: true,
  technical_failure: true,
  time_limit: true,
  other: true,
});
const sessionStatus = vocabulary<SessionStatus>({ scheduled: true, completed: true, cancelled: true });
const completionReason = vocabulary<SessionCompletionReason>({
  protocol_completed: true,
  ended_early: true,
  not_started: true,
  no_show: true,
  illness: true,
  family_cancelled: true,
  lab_cancelled: true,
});
const counterbalancingOrder = vocabulary<CounterbalancingOrder>({ A: true, B: true, C: true, D: true });
const conditionType = vocabulary<ConditionType>({ fictional_script: true, hebrew: true, english: true });
const printedLanguage = vocabulary<PrintedLanguage>({
  fictional_script: true,
  hebrew: true,
  english: true,
});
const classificationStatus = vocabulary<ClassificationStatus>({
  pending: true,
  verified: true,
  test_clip: true,
  cannot_determine: true,
});
const availability = vocabulary<RecordingAvailability>({
  available: true,
  pending_transfer: true,
  missing: true,
  corrupted: true,
});
const qualityReview = vocabulary<QualityReviewStatus>({
  not_reviewed: true,
  approved: true,
  requires_review: true,
  unusable: true,
});
const mappingStatus = vocabulary<MappingStatus>({
  not_started: true,
  in_progress: true,
  completed: true,
  failed: true,
  not_applicable: true,
});
const aoiStatus = vocabulary<AoiAnnotationStatus>({
  not_started: true,
  in_progress: true,
  completed: true,
  not_applicable: true,
});
const qualityFlag = vocabulary<QualityFlag>({
  glasses_removed: true,
  book_partially_visible: true,
  tracking_interrupted: true,
  incomplete_reading: true,
  manual_review_required: true,
  poor_calibration: true,
  gaze_data_loss: true,
  glasses_displaced: true,
  scene_camera_obstructed: true,
  book_out_of_view: true,
  recording_interrupted: true,
  short_duration: true,
  other: true,
});
const questionnaireStatus = vocabulary<QuestionnaireStatus>({
  not_sent: true,
  sent: true,
  completed: true,
});
const taskCategory = vocabulary<TaskCategory>({
  recruitment: true,
  sessions: true,
  questionnaires: true,
  quality_review: true,
  mapping: true,
});
const taskStatus = vocabulary<TaskStatus>({ open: true, in_progress: true, done: true });
const pageTurnDirection = vocabulary<PageTurnDirection>({
  left_to_right: true,
  right_to_left: true,
  no_turn: true,
  assisted: true,
  unclear: true,
});
const openAtMiddle = vocabulary<OpenAtMiddle>({ yes: true, no: true, unknown: true });
const startCaptured = vocabulary<StartCaptured>({ yes: true, no: true, unknown: true });
const turnAssistance = vocabulary<TurnAssistance>({ independent: true, assisted: true, unknown: true });
const h3Outcome = vocabulary<H3DecisionOutcome>({ approved: true, excluded: true });
const h3Reason = vocabulary<H3DecisionReason>({
  first_observed_turn: true,
  start_verified: true,
  presentation_verified: true,
  first_independent_after_assisted: true,
  consensus_review: true,
  protocol_session: true,
  protocol_deviation: true,
  video_insufficient: true,
  other: true,
});

const referenceImageKind = vocabulary<ReferenceImageKind>({ cover: true, title: true, spread: true });

// סביבת הניתוח (מיגרציה 0012).
const timeUnit = vocabulary<GazeTimeUnit>({ ms: true, us: true, ns: true, s: true });
const sourceFileKind = vocabulary<AnalysisSourceFileKind>({
  generic_fixations: true,
  generic_aoi_metrics: true,
  pupil_fixations: true,
  pupil_aoi_fixations: true,
  pupil_aoi_metrics: true,
  pupil_sections: true,
  pupil_reference_image: true,
});
const labelKind = vocabulary<AnalysisLabelKind>({
  generic_aoi_label: true,
  generic_on_reference: true,
  pupil_aoi_label: true,
});
const labelValue = vocabulary<AnalysisLabelValue>({
  print: true,
  illustration: true,
  other_print: true,
  other_page: true,
  off_book: true,
  mapping_missing: true,
  unknown: true,
  multiple: true,
  not_used: true,
  yes: true,
  no: true,
  missing: true,
});
const sectionDecision = vocabulary<AnalysisSectionDecision>({
  approved: true,
  rejected: true,
  withdrawn: true,
});
const rejectionReason = vocabulary<AnalysisRejectionReason>({
  repeated_run: true,
  overlapping_sections: true,
  mapping_quality: true,
  wrong_recording: true,
  wrong_reference: true,
  protocol_deviation: true,
  not_in_analysis: true,
  other: true,
});
const sectionFlag = vocabulary<GazeSectionFlag>({
  classification_not_verified: true,
  quality_review_not_approved: true,
  condition_type_differs: true,
  superseded_reference: true,
  rows_quarantined: true,
  reconciliation_mismatch: true,
  reconciliation_incomplete: true,
  unknown_gaze: true,
  reference_hash_differs: true,
});
const quarantineReason = vocabulary<FixationQuarantineReason>({
  malformed_row: true,
  missing_key: true,
  invalid_duration: true,
  invalid_start: true,
  label_not_assigned: true,
  on_reference_not_assigned: true,
  label_conflicts_with_mapping: true,
  multiple_labels: true,
  duplicate_fixation_row: true,
  invalid_timestamps: true,
  duration_inconsistent_with_timestamps: true,
  unrecognized_mapping_value: true,
  inconsistent_mapping: true,
  aoi_conflicts_with_mapping: true,
  ambiguous_assignment: true,
  inconsistent_duration: true,
});
const exportFileName = vocabulary<AnalysisExportFileName>({
  'H1_Paired_T_Test.csv': true,
  'H2_Multiple_Regression.csv': true,
  'H3_Binomial_Test.csv': true,
  'Daniel_Test_Master.csv': true,
  'Exclusions.csv': true,
  'Data_Dictionary.csv': true,
  'Recording_Metrics.csv': true,
  'Spread_Metrics.csv': true,
  'Fixations.csv': true,
  'AOI_Metrics.csv': true,
  'Recording_Quality.csv': true,
  'Measurement_Provenance.csv': true,
  'Fixation_Data_Dictionary.csv': true,
  'Exploratory_Fixations.csv': true,
  'Exploratory_AOI_Metrics.csv': true,
  'Exploratory_Raw_Fixations.csv': true,
  'Quality_Control_Fixations.csv': true,
  'Research_Coverage.csv': true,
  'Participant_Readiness.csv': true,
  'Enrichment_Inventory.csv': true,
  'Outstanding_Findings.csv': true,
  'Analysis_Manifest.json': true,
});
const FIXATION_FIELDS: Record<FixationField, true> = {
  recording_id: true,
  enrichment_id: true,
  section_id: true,
  fixation_id: true,
  start_time: true,
  duration: true,
  aoi_label: true,
  on_reference: true,
};
const METRICS_FIELDS: Record<AoiMetricsField, true> = {
  recording_id: true,
  enrichment_id: true,
  section_id: true,
  aoi_label: true,
  total_duration: true,
};

const id = z.string().min(1);
const version = z.number().int().positive();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** PostgREST מחזיר `numeric` כמספר; מחרוזת מספרית מתקבלת גם היא. `null` נשאר `null`. */
const nullableNumber = z
  .union([z.number(), z.string(), z.null()])
  .transform((value, context) => {
    if (value === null) return null;
    const number = typeof value === 'number' ? value : Number(value);
    if (value === '' || !Number.isFinite(number)) {
      context.addIssue({ code: 'custom', message: 'not a finite number' });
      return z.NEVER;
    }
    return number;
  });

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

/** מיפוי עמודות של ריצת ניתוח: שדה מוכר → גיבוב הכותרת. שדה אחר – מבנה לא צפוי. */
function columnHashes<F extends string>(fields: Record<F, true>) {
  return z.record(z.string(), sha256).refine((value) => Object.keys(value).every((key) => key in fields))
    .transform((value) => value as Partial<Record<F, string>>);
}

/** מילישניות (`numeric(16,3)`), תמיד ערך: הסכום של קטגוריה ריקה הוא 0. */
const milliseconds = nullableNumber.refine((value) => value !== null && value >= 0)
  .transform((value) => value ?? 0);

/** חותמת זמן (`timestamptz`) כפי שהוחזרה. ערך שאינו מועד תקין – מבנה לא צפוי. */
const timestamp = z.string().refine((value) => !Number.isNaN(new Date(value).getTime()));

/** חותמת זמן של העברה לארכיון → תאריך (לפי אזור הזמן של המשתמש). */
const archivedOn = z
  .string()
  .nullable()
  .transform((value, context): IsoDate | null => {
    if (value === null) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      context.addIssue({ code: 'custom', message: 'not a timestamp' });
      return z.NEVER;
    }
    return toIsoDate(date);
  });

// ---------------------------------------------------------------------------
// עמודות שנבחרות מכל טבלה. אין לבחור `*`: רק העמודות שהמודל צריך יוצאות מהמסד.
// ---------------------------------------------------------------------------

export const COLUMNS = {
  ownMemberships: 'id, study_id, role, status, researcher_code',
  membershipCheck: 'id, role, status',
  studyMembers: 'id, researcher_code, status',
  studies: 'id, name, data_origin, archived_at, analysis_exports_enabled',
  stories: 'id, code, title_he, title_en',
  participants:
    'id, role, participant_code, dyad_code, family_code, sex, language_exposure, status, registered_on, archived_at, version',
  sessions:
    'id, participant_id, sequence_number, status, experiment_date, age_months, researcher_member_id, protocol_version, assigned_order, participation, completion_reason, interruption_reasons, archived_at, version',
  conditions:
    'id, session_id, condition_type, story_id, printed_language, presentation_order, participation, spreads_presented, interruption_reason, version',
  recordings:
    'id, session_id, condition_id, pupil_cloud_recording_id, duration_seconds, recorded_at, availability, quality_review, mapping_status, aoi_status, quality_flags, classification_status, observed_story_id, observed_printed_language, archived_at, version',
  questionnaires:
    'id, participant_id, session_id, questionnaire_type, questionnaire_version, status, completed_on, vocabulary_score, grammatical_complexity_score, language_use_score, archived_at, version',
  tasks:
    'id, title, category, status, due_on, assignee_member_id, participant_id, recording_id, archived_at, version',
  pageTurnCodings:
    'id, condition_id, recording_id, direction, presented_open_at_middle, first_turn_time_ms, start_captured, assistance, coder_member_id, coding_version, coded_on, reviewed_at, archived_at, version',
  h3Decisions:
    'id, participant_id, outcome, coding_id, reason, decided_by_member_id, decided_at, archived_at, version',
  stimulusEditions: 'id, story_id, printed_language, edition_code, archived_at, version',
  referenceImages:
    'id, edition_id, sequence_position, image_kind, revision, content_sha256, width_px, height_px, byte_size, page_label, version',
  spreadSegments:
    'id, recording_id, reference_image_id, start_ms, end_ms, timebase, reviewer_member_id, reviewed_at, archived_at, version',
  spreadDecisions:
    'id, condition_id, edition_id, sequence_position, revision, decision, reason_code, decided_by_member_id, decided_at, version',
  editionStructures: 'id, edition_id, revision, entries, decided_by_member_id, decided_at, version',
  integrityDecisions:
    'id, finding_type, subject_sha256, evidence_sha256, condition_id, recording_id, run_id, revision, resolution, reason_code, decided_by_member_id, decided_at, version',
  analysisRuns:
    'id, code, measurement_source, duration_unit, start_unit, metrics_unit, fixation_columns, metrics_columns, cdi_scoring_verified, decided_by_member_id, decided_at, archived_at, version',
  analysisSourceFiles:
    'id, run_id, sha256, file_kind, byte_size, row_count, group_sha256, decided_by_member_id, decided_at, version',
  analysisLabelAssignments:
    'id, run_id, label_kind, label_sha256, assignment, decided_by_member_id, decided_at, version',
  analysisReferenceConfirmations:
    'id, run_id, group_sha256, reference_image_id, basis, export_image_sha256, decided_by_member_id, decided_at, version',
  analysisCoordinateVerifications:
    'id, run_id, group_sha256, reference_image_id, library_image_sha256, export_image_sha256, image_width_px, image_height_px, dimension_basis, source_format, coordinate_convention, check_codes, known_points, decided_by_member_id, decided_at, withdrawn_by_member_id, withdrawn_at, version',
  analysisReviewHistory: 'id, run_id, review_id, review_version, snapshot, replaced_by_member_id, replaced_at, version',
  analysisAoiVersions: 'id, reference_image_id, code, decided_by_member_id, decided_at, version',
  analysisSectionReviews:
    'id, run_id, section_sha256, logical_sha256, origin, group_sha256, recording_id, session_id, condition_id, printed_language, decision, reason_code, reference_image_id, aoi_version_id, source_file_sha256s, label_sha256s, context_sha256, configuration_sha256, data_sha256, row_count, quarantined_row_count, print_ms, print_count, illustration_ms, illustration_count, other_print_ms, other_print_count, other_page_ms, other_page_count, off_book_ms, off_book_count, mapping_missing_ms, mapping_missing_count, unknown_ms, unknown_count, flag_codes, quarantine_codes, measurement_source, aoi_set_id, aoi_set_version, aoi_geometry_sha256, aoi_image_sha256, coordinate_verification_id, classification_algorithm, ignore_ms, ignore_count, outside_all_aois_ms, outside_all_aois_count, decided_by_member_id, decided_at, version',
  analysisSessionChoices: 'id, run_id, participant_id, session_id, decided_by_member_id, decided_at, version',
  analysisExports:
    'id, run_id, analysis_state_sha256, spec_version, file_names, file_sha256s, file_row_counts, warning_codes, warning_counts, child_count, h1_count, h2_count, h3_count, exported_by_member_id, exported_at, version',
  aoiSets:
    'id, reference_image_id, version_number, status, image_sha256, image_width_px, image_height_px, regions, resolutions, geometry_sha256, based_on_set_id, created_by_member_id, created_at, edited_by_member_id, edited_at, reviewed_by_member_id, reviewed_at, approved_by_member_id, approved_at, superseded_by_set_id, superseded_at, archived_at, version',
} as const;

/** הטבלאות שהאפליקציה כותבת אליהן, והעמודות שנקראות מכל אחת. */
export const WRITABLE_TABLES = {
  participants: COLUMNS.participants,
  sessions: COLUMNS.sessions,
  experimental_conditions: COLUMNS.conditions,
  recordings: COLUMNS.recordings,
  questionnaires: COLUMNS.questionnaires,
  tasks: COLUMNS.tasks,
  page_turn_codings: COLUMNS.pageTurnCodings,
  h3_decisions: COLUMNS.h3Decisions,
  stimulus_editions: COLUMNS.stimulusEditions,
  reference_images: COLUMNS.referenceImages,
  spread_segments: COLUMNS.spreadSegments,
  spread_decisions: COLUMNS.spreadDecisions,
  edition_structures: COLUMNS.editionStructures,
  integrity_decisions: COLUMNS.integrityDecisions,
  analysis_runs: COLUMNS.analysisRuns,
  analysis_source_files: COLUMNS.analysisSourceFiles,
  analysis_label_assignments: COLUMNS.analysisLabelAssignments,
  analysis_reference_confirmations: COLUMNS.analysisReferenceConfirmations,
  analysis_coordinate_verifications: COLUMNS.analysisCoordinateVerifications,
  analysis_aoi_versions: COLUMNS.analysisAoiVersions,
  analysis_section_reviews: COLUMNS.analysisSectionReviews,
  // נקראת בלבד: המסד כותב אליה בעצמו כשהחלטה מוחלפת.
  analysis_section_review_history: COLUMNS.analysisReviewHistory,
  analysis_session_choices: COLUMNS.analysisSessionChoices,
  analysis_exports: COLUMNS.analysisExports,
  aoi_sets: COLUMNS.aoiSets,
} as const;

export type WritableTable = keyof typeof WRITABLE_TABLES;

/** הטבלה של כל סוג רשומה. */
export const ENTITY_TABLES = {
  participant: 'participants',
  session: 'sessions',
  condition: 'experimental_conditions',
  recording: 'recordings',
  questionnaire: 'questionnaires',
  task: 'tasks',
  pageTurnCoding: 'page_turn_codings',
  h3Decision: 'h3_decisions',
  stimulusEdition: 'stimulus_editions',
  referenceImage: 'reference_images',
  spreadSegment: 'spread_segments',
  spreadDecision: 'spread_decisions',
  editionStructure: 'edition_structures',
  integrityDecision: 'integrity_decisions',
  analysisRun: 'analysis_runs',
  analysisSourceFile: 'analysis_source_files',
  analysisLabelAssignment: 'analysis_label_assignments',
  analysisReferenceConfirmation: 'analysis_reference_confirmations',
  analysisCoordinateVerification: 'analysis_coordinate_verifications',
  analysisAoiVersion: 'analysis_aoi_versions',
  analysisSectionReview: 'analysis_section_reviews',
  analysisSessionChoice: 'analysis_session_choices',
  analysisExport: 'analysis_exports',
  aoiSet: 'aoi_sets',
} as const satisfies Record<WriteEntity, WritableTable>;

/** עמודות יומן הביקורת שהאפליקציה קוראת (ללא `details`). */
export const AUDIT_COLUMNS = 'occurred_at, actor_id, action, changed_columns, record_version';

export const auditRow = z.object({
  occurred_at: z.string(),
  actor_id: z.string().nullable(),
  action: z.enum(['insert', 'update', 'archive', 'restore', 'delete']),
  changed_columns: z.array(z.string()).nullable(),
  record_version: z.number().int().nullable(),
});

export const memberUserRow = z.object({
  user_id: z.string(),
  researcher_code: z.string().nullable(),
});

/** עמודות ניהול שאינן מוצגות בהיסטוריה. */
const BOOKKEEPING_COLUMNS = new Set([
  'id',
  'study_id',
  'version',
  'created_at',
  'created_by',
  'updated_at',
  'updated_by',
  'archived_by',
]);

/** שמות העמודות של הקלטה לפי שמות השדות במודל. */
const RECORDING_FIELDS: Readonly<Record<string, string>> = {
  session_id: 'sessionId',
  condition_id: 'conditionId',
  pupil_cloud_recording_id: 'pupilCloudId',
  duration_seconds: 'durationSeconds',
  availability: 'availability',
  quality_review: 'qualityReview',
  mapping_status: 'mapping',
  aoi_status: 'aoiAnnotation',
  quality_flags: 'qualityFlags',
  classification_status: 'classificationStatus',
  observed_story_id: 'observedStoryId',
  observed_printed_language: 'observedPrintedLanguage',
  archived_at: 'archivedAt',
};

/**
 * ממיר שמות עמודות שהשתנו לשמות השדות במודל. עמודות ניהול מושמטות. בהקלטות השמות
 * ממופים במלואם; בשאר הרשומות נשמר שם העמודה.
 */
export function toHistoryFields(entity: WriteEntity, columns: readonly string[] | null): string[] {
  return (columns ?? [])
    .filter((column) => !BOOKKEEPING_COLUMNS.has(column))
    .map((column) => (entity === 'recording' ? (RECORDING_FIELDS[column] ?? column) : column));
}

export const membershipRow = z.object({
  id,
  study_id: id,
  role: studyRole,
  status: membershipStatus,
  researcher_code: z.string().nullable(),
});

export const membershipCheckRow = z.object({ id, role: studyRole, status: membershipStatus });

export const studyRow = z.object({
  id,
  name: z.string(),
  data_origin: dataOrigin,
  archived_at: z.string().nullable(),
  analysis_exports_enabled: z.boolean(),
});

export const studyMemberRow = z.object({
  id,
  researcher_code: z.string().nullable(),
  status: membershipStatus,
});

const storyRow = z.object({ id, code: z.string(), title_he: z.string(), title_en: z.string() });

const participantRow = z.object({
  id,
  role: z.enum(['child', 'caregiver']),
  participant_code: z.string().nullable(),
  dyad_code: z.string(),
  family_code: z.string().nullable(),
  sex: sex.nullable(),
  language_exposure: z
    .array(z.strictObject({ language: z.string(), percent: z.number().nullable() }))
    .nullable(),
  status: participantStatus,
  registered_on: isoDate.nullable(),
  archived_at: archivedOn,
  version,
});

const sessionRow = z.object({
  id,
  participant_id: id,
  sequence_number: z.number().int(),
  status: sessionStatus,
  experiment_date: isoDate.nullable(),
  age_months: nullableNumber,
  researcher_member_id: z.string().nullable(),
  protocol_version: z.string().nullable(),
  assigned_order: counterbalancingOrder.nullable(),
  participation,
  completion_reason: completionReason.nullable(),
  interruption_reasons: z.array(interruptionReason),
  archived_at: z.string().nullable(),
  version,
});

const conditionRow = z.object({
  id,
  session_id: id,
  condition_type: conditionType,
  story_id: z.string().nullable(),
  printed_language: printedLanguage.nullable(),
  presentation_order: z.number().int().nullable(),
  participation,
  spreads_presented: z.number().int().nullable(),
  interruption_reason: interruptionReason.nullable(),
  version,
});

const recordingRow = z.object({
  id,
  session_id: id,
  condition_id: z.string().nullable(),
  pupil_cloud_recording_id: z.string().nullable(),
  duration_seconds: nullableNumber,
  recorded_at: z.string().nullable(),
  availability,
  quality_review: qualityReview,
  mapping_status: mappingStatus,
  aoi_status: aoiStatus,
  quality_flags: z.array(qualityFlag),
  classification_status: classificationStatus,
  observed_story_id: z.string().nullable(),
  observed_printed_language: printedLanguage.nullable(),
  archived_at: z.string().nullable(),
  version,
});

const questionnaireRow = z.object({
  id,
  participant_id: id,
  session_id: z.string().nullable(),
  questionnaire_type: z.literal('CDI-III'),
  questionnaire_version: z.string().nullable(),
  status: questionnaireStatus,
  completed_on: isoDate.nullable(),
  vocabulary_score: nullableNumber,
  grammatical_complexity_score: nullableNumber,
  language_use_score: nullableNumber,
  archived_at: z.string().nullable(),
  version,
});

const taskRow = z.object({
  id,
  title: z.string(),
  category: taskCategory,
  status: taskStatus,
  due_on: isoDate.nullable(),
  assignee_member_id: z.string().nullable(),
  participant_id: z.string().nullable(),
  recording_id: z.string().nullable(),
  archived_at: z.string().nullable(),
  version,
});

const pageTurnCodingRow = z.object({
  id,
  condition_id: id,
  recording_id: z.string().nullable(),
  direction: pageTurnDirection,
  presented_open_at_middle: openAtMiddle,
  first_turn_time_ms: z.number().int().nonnegative().nullable(),
  start_captured: startCaptured.nullable(),
  assistance: turnAssistance.nullable(),
  coder_member_id: id,
  coding_version: z.string().min(1),
  coded_on: isoDate,
  reviewed_at: timestamp.nullable(),
  archived_at: archivedOn,
  version,
});

const h3DecisionRow = z.object({
  id,
  participant_id: id,
  outcome: h3Outcome,
  coding_id: z.string().nullable(),
  reason: h3Reason.nullable(),
  decided_by_member_id: id,
  decided_at: timestamp,
  archived_at: archivedOn,
  version,
});

const stimulusEditionRow = z.object({
  id,
  story_id: z.string().nullable(),
  printed_language: printedLanguage,
  edition_code: z.string().min(1),
  archived_at: archivedOn,
  version,
});

const referenceImageRow = z.object({
  id,
  edition_id: id,
  sequence_position: z.number().int().positive(),
  image_kind: referenceImageKind,
  revision: z.number().int().positive(),
  content_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  width_px: z.number().int().positive(),
  height_px: z.number().int().positive(),
  byte_size: z.number().int().positive(),
  page_label: z.string().nullable(),
  version,
});

const spreadSegmentRow = z.object({
  id,
  recording_id: id,
  reference_image_id: id,
  start_ms: z.number().int().nonnegative(),
  end_ms: z.number().int().positive(),
  timebase: z.literal('scene_video_ms'),
  reviewer_member_id: id,
  reviewed_at: timestamp,
  archived_at: archivedOn,
  version,
});

const editionStructureRow = z.object({
  id,
  edition_id: id,
  revision: z.number().int().positive(),
  entries: z.array(
    z.strictObject({
      sequence: z.number().int().positive(),
      role: z.enum(['front_cover', 'opening_endpapers', 'title_page', 'story_spread', 'closing_endpapers', 'back_cover', 'other']),
      research_number: z.number().int().positive().nullable(),
      is_expected: z.boolean(),
    }),
  ),
  decided_by_member_id: id,
  decided_at: timestamp,
  version,
});

const integrityDecisionRow = z.object({
  id,
  finding_type: z.enum([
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
  subject_sha256: z.string(),
  evidence_sha256: z.string(),
  condition_id: id.nullable(),
  recording_id: id.nullable(),
  run_id: id.nullable(),
  revision: z.number().int().positive(),
  resolution: z.enum(['visit_complete', 'visit_partial', 'visit_excluded', 'keep', 'withdrawn']),
  reason_code: z
    .enum([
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
    ])
    .nullable(),
  decided_by_member_id: id,
  decided_at: timestamp,
  version,
});

const spreadDecisionRow = z.object({
  id,
  condition_id: id,
  edition_id: id,
  sequence_position: z.number().int().positive(),
  revision: z.number().int().positive(),
  decision: z.enum(['presented', 'not_presented', 'excluded', 'withdrawn']),
  reason_code: z
    .enum([
      'reading_ended_early',
      'pages_turned_together',
      'spread_skipped',
      'recording_fault',
      'mapping_not_possible',
      'protocol_deviation',
      'other',
    ])
    .nullable(),
  decided_by_member_id: id,
  decided_at: timestamp,
  version,
});

const decision = { decided_by_member_id: id, decided_at: timestamp, version };

const measurementSource = z.enum(['pupil_aoi', 'local_aoi']);
const analysisRunRow = z.object({
  id,
  code: z.string().min(1),
  measurement_source: measurementSource,
  duration_unit: timeUnit.nullable(),
  start_unit: timeUnit.nullable(),
  metrics_unit: timeUnit.nullable(),
  fixation_columns: columnHashes(FIXATION_FIELDS),
  metrics_columns: columnHashes(METRICS_FIELDS),
  cdi_scoring_verified: z.boolean(),
  archived_at: archivedOn,
  ...decision,
});

const analysisSourceFileRow = z.object({
  id,
  run_id: id,
  sha256,
  file_kind: sourceFileKind,
  byte_size: z.number().int().positive(),
  row_count: z.number().int().nonnegative().nullable(),
  group_sha256: sha256.nullable(),
  ...decision,
});

const analysisLabelAssignmentRow = z.object({
  id,
  run_id: id,
  label_kind: labelKind,
  label_sha256: sha256,
  assignment: labelValue.nullable(),
  ...decision,
});

const analysisReferenceConfirmationRow = z.object({
  id,
  run_id: id,
  group_sha256: sha256,
  reference_image_id: z.string().nullable(),
  basis: z.enum(['hash_match', 'manual']).nullable(),
  export_image_sha256: sha256.nullable(),
  ...decision,
});

const COORDINATE_CHECKS = [
  'source_format',
  'image_identity',
  'horizontal_orientation',
  'vertical_orientation',
  'scale',
] as const satisfies readonly CoordinateCheck[];
const knownPoint = z.enum(['match', 'no_points']);
const analysisCoordinateVerificationRow = z.object({
  id,
  run_id: id,
  group_sha256: sha256,
  reference_image_id: id,
  library_image_sha256: sha256,
  export_image_sha256: sha256,
  image_width_px: z.number().int().positive(),
  image_height_px: z.number().int().positive(),
  dimension_basis: z.enum(['content', 'confirmed_dimensions']),
  source_format: z.literal('pupil_reference_image_fixations'),
  coordinate_convention: z.literal('top_left_y_down_px'),
  check_codes: z.array(z.enum(COORDINATE_CHECKS)),
  known_points: z.strictObject({
    top_left: knownPoint,
    top_right: knownPoint,
    bottom_left: knownPoint,
    bottom_right: knownPoint,
  }),
  withdrawn_by_member_id: z.string().nullable(),
  withdrawn_at: timestamp.nullable(),
  ...decision,
});

const analysisAoiVersionRow = z.object({
  id,
  reference_image_id: id,
  code: z.string().min(1),
  ...decision,
});

const count = z.number().int().nonnegative();
const analysisSectionReviewRow = z.object({
  id,
  run_id: id,
  section_sha256: sha256,
  logical_sha256: sha256,
  origin: z.enum(['generic', 'pupil_native']),
  group_sha256: sha256.nullable(),
  recording_id: id,
  session_id: id,
  condition_id: z.string().nullable(),
  printed_language: printedLanguage.nullable(),
  decision: sectionDecision,
  reason_code: rejectionReason.nullable(),
  reference_image_id: z.string().nullable(),
  aoi_version_id: z.string().nullable(),
  source_file_sha256s: z.array(sha256),
  label_sha256s: z.array(sha256),
  context_sha256: sha256,
  configuration_sha256: sha256,
  data_sha256: sha256,
  row_count: count,
  quarantined_row_count: count,
  print_ms: milliseconds,
  print_count: count,
  illustration_ms: milliseconds,
  illustration_count: count,
  other_print_ms: milliseconds,
  other_print_count: count,
  other_page_ms: milliseconds,
  other_page_count: count,
  off_book_ms: milliseconds,
  off_book_count: count,
  mapping_missing_ms: milliseconds,
  mapping_missing_count: count,
  unknown_ms: milliseconds,
  unknown_count: count,
  flag_codes: z.array(sectionFlag),
  quarantine_codes: z.array(quarantineReason),
  measurement_source: measurementSource,
  aoi_set_id: z.string().nullable(),
  aoi_set_version: z.number().int().positive().nullable(),
  aoi_geometry_sha256: sha256.nullable(),
  aoi_image_sha256: sha256.nullable(),
  coordinate_verification_id: z.string().nullable(),
  classification_algorithm: z.string().nullable(),
  ignore_ms: milliseconds.nullable(),
  ignore_count: count.nullable(),
  outside_all_aois_ms: milliseconds.nullable(),
  outside_all_aois_count: count.nullable(),
  ...decision,
});

const analysisReviewHistoryRow = z.object({
  id,
  run_id: id,
  review_id: id,
  review_version: z.number().int().positive(),
  snapshot: analysisSectionReviewRow,
  replaced_by_member_id: id,
  replaced_at: timestamp,
  version,
});

const analysisSessionChoiceRow = z.object({
  id,
  run_id: id,
  participant_id: id,
  session_id: z.string().nullable(),
  ...decision,
});

const analysisExportRow = z.object({
  id,
  run_id: id,
  analysis_state_sha256: sha256,
  spec_version: z.literal('daniel-test-analysis-1'),
  file_names: z.array(exportFileName),
  file_sha256s: z.array(sha256),
  file_row_counts: z.array(count),
  warning_codes: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)),
  warning_counts: z.array(z.number().int().positive()),
  child_count: count,
  h1_count: count,
  h2_count: count,
  h3_count: count,
  exported_by_member_id: id,
  exported_at: timestamp,
  version,
});

const aoiCategory = vocabulary<AoiCategory>({
  print: true,
  illustration: true,
  other_print: true,
  other_page: true,
  ignore: true,
});
const aoiShape = vocabulary<AoiShape>({ rectangle: true, polygon: true });
const aoiSetStatus = vocabulary<AoiSetStatus>({ draft: true, reviewed: true, approved: true, superseded: true });
const aoiPoint = z.strictObject({ x: z.number().int().nonnegative(), y: z.number().int().nonnegative() });
const aoiNormalizedPoint = z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) });

/**
 * גרסת AOI (מיגרציה 0013). המבנה נבדק כאן; ההתאמה לתמונה, תקינות המצולעים והגיבוב
 * הקנוני נבדקים בכל קריאה ב-`reviewAoiSet` (services/aoiSets.ts) לפני כל שימוש.
 */
const aoiSetRow = z.object({
  id,
  reference_image_id: id,
  version_number: z.number().int().positive(),
  status: aoiSetStatus,
  image_sha256: sha256,
  image_width_px: z.number().int().positive(),
  image_height_px: z.number().int().positive(),
  regions: z.array(
    z.strictObject({
      id: z.string().regex(/^R[1-9][0-9]{0,3}$/),
      category: aoiCategory,
      shape: aoiShape,
      points: z.array(aoiPoint),
      normalized: z.array(aoiNormalizedPoint),
    }),
  ),
  resolutions: z.array(z.strictObject({ regionA: z.string(), regionB: z.string(), winner: z.string() })),
  geometry_sha256: sha256,
  based_on_set_id: id.nullable(),
  created_by_member_id: id,
  created_at: timestamp,
  edited_by_member_id: id,
  edited_at: timestamp,
  reviewed_by_member_id: id.nullable(),
  reviewed_at: timestamp.nullable(),
  approved_by_member_id: id.nullable(),
  approved_at: timestamp.nullable(),
  superseded_by_set_id: id.nullable(),
  superseded_at: timestamp.nullable(),
  archived_at: archivedOn,
  version,
});

/** בודק את השורות מול הסכמה. כישלון – `AccessError('unexpected')`, ללא ציטוט ערכים. */
export function parseRows<T extends z.ZodType>(schema: T, data: unknown, table: string): z.output<T>[] {
  const result = z.array(schema).safeParse(data);
  if (!result.success) {
    throw new AccessError('unexpected', `Unexpected row structure in ${table}`);
  }
  return result.data;
}

/** הנתונים הגולמיים של מחקר אחד, כפי שנקראו מהמסד. */
export interface StudyRows {
  study: z.output<typeof studyRow>;
  members: unknown;
  stories: unknown;
  participants: unknown;
  sessions: unknown;
  conditions: unknown;
  recordings: unknown;
  questionnaires: unknown;
  tasks: unknown;
  pageTurnCodings: unknown;
  h3Decisions: unknown;
  stimulusEditions: unknown;
  referenceImages: unknown;
  spreadSegments: unknown;
  analysisRuns: unknown;
  analysisSourceFiles: unknown;
  analysisLabelAssignments: unknown;
  analysisReferenceConfirmations: unknown;
  analysisCoordinateVerifications: unknown;
  analysisReviewHistory: unknown;
  analysisAoiVersions: unknown;
  analysisSectionReviews: unknown;
  analysisSessionChoices: unknown;
  analysisExports: unknown;
  aoiSets: unknown;
  /** `null` – הטבלה אינה קיימת במסד (מיגרציה 0020 טרם הורצה). */
  spreadDecisions: unknown;
  /** `null` – הטבלאות אינן קיימות במסד (מיגרציה 0021 טרם הורצה). */
  editionStructures: unknown;
  integrityDecisions: unknown;
}

function mapParticipant(row: z.output<typeof participantRow>): Participant {
  const base = {
    id: row.id,
    dyadId: row.dyad_code,
    familyId: row.family_code,
    status: row.status,
    registeredOn: row.registered_on,
    archivedOn: row.archived_at,
  };
  if (row.role === 'caregiver') return { ...base, role: 'caregiver' };
  // אילוצי המסד מחייבים קוד, מין ורשימת חשיפה לילד/ה; היעדרם מעיד על מבנה לא צפוי.
  if (row.participant_code === null || row.sex === null || row.language_exposure === null) {
    throw new AccessError('unexpected', 'Child record without code, sex or language exposure');
  }
  return {
    ...base,
    role: 'child',
    code: row.participant_code,
    sex: row.sex,
    languageExposure: row.language_exposure.map((entry) => ({
      language: entry.language,
      percent: entry.percent,
    })),
  };
}

/** מילונים לתרגום ערכי המודל בחזרה לשורות המסד בעת כתיבה. */
export interface WriteLookups {
  /** קוד סיפור → מזהה השורה בקטלוג. */
  storyIdsByCode: ReadonlyMap<string, string>;
  /** קוד חוקר/ת → מזהה החברות במחקר. */
  memberIdsByCode: ReadonlyMap<string, string>;
  /** מזהי החברות במחקר (לחבר/ת צוות ללא קוד, שמוצג לפי מזהה החברות). */
  memberIds: ReadonlySet<string>;
  /** מזהי הרשומות הקיימות (כולל רשומות בארכיון), כדי שרשומה קיימת לא תיווצר מחדש. */
  recordIds: ReadonlySet<string>;
}

/** תוצאת המיפוי של מחקר אחד: הנתונים, הגרסאות והמילונים לכתיבה. */
export interface MappedStudy {
  dataset: StudyDataset;
  versions: Record<string, number>;
  /** קודי החוקרים הפעילים במחקר, ממוינים. */
  researcherCodes: string[];
  lookups: WriteLookups;
}

/**
 * ממיר את שורות המסד למערך הנתונים של האפליקציה.
 *
 * - המזהים הפנימיים הם מזהי ה-UUID של המסד.
 * - `storyId` הוא קוד הסיפור בקטלוג (`stories.code`), לא מזהה השורה.
 * - `researcherId` ו-`assigneeId` הם קוד החוקר/ת (`study_members.researcher_code`); לחבר
 *   צוות ללא קוד – מזהה החברות, כדי שהקישור לא יאבד.
 * - מודל האפליקציה מכיר ארכיון של נבדקים ושל קידודי דפדוף. מפגשים, הקלטות, שאלונים
 *   ומשימות שהועברו לארכיון במסד אינם נטענים (וגם התנאים, ההקלטות וקידודי הדפדוף של
 *   מפגש בארכיון). קידוד בארכיון נטען עם `archivedOn`: הוא נשאר עדות לקידוד שבוטל.
 * - `coderId` של קידוד דפדוף ו-`decidedBy` של הכרעת H3 הם קוד החוקר/ת, כמו `researcherId`.
 * - הכרעות H3 בארכיון נטענות עם `archivedOn`, כמו קידודים.
 * - ספריית הגירויים (מיגרציה 0011) נטענת במלואה: מהדורות בארכיון עם `archivedOn`, וכל
 *   הגרסאות של תמונות הייחוס. מקטעי ציר הכפולות נטענים להקלטות שנטענו, ומקטע בארכיון
 *   עם `archivedOn`. `reviewerId` של מקטע הוא קוד החוקר/ת.
 * - גרסאות ה-AOI (מיגרציה 0013) של התמונות שנטענו נטענות כולן, גם גרסאות שהוחלפו
 *   ושהועברו לארכיון. `createdBy`, `editedBy`, `reviewedBy` ו-`approvedBy` הם קוד החוקר/ת.
 * - סביבת הניתוח (מיגרציה 0012) נטענת במלואה, וריצות בארכיון עם `archivedOn`.
 *   החלטה על מקטע של הקלטה שלא נטענה (בארכיון) נטענת גם היא: היא נשארת עדות,
 *   וההשוואה להקשר הנוכחי מסמנת אותה כלא עדכנית. `decidedBy` ו-`exportedBy` הם קוד
 *   החוקר/ת.
 * - `versions` – הגרסה של כל רשומה שנטענה, לבקרת עריכה מקבילה.
 */
export function mapStudyRows(rows: StudyRows, asOf: IsoDate): MappedStudy {
  const memberRows = parseRows(studyMemberRow, rows.members, 'study_members');
  const researcherCodes = new Map(
    memberRows.map((member) => [member.id, member.researcher_code ?? member.id]),
  );
  const toResearcherCode = (memberId: string | null): string | null =>
    memberId === null ? null : (researcherCodes.get(memberId) ?? memberId);
  const versions: Record<string, number> = {};
  const recordIds = new Set<string>();
  const track = (row: { id: string; version: number }) => {
    versions[row.id] = row.version;
    recordIds.add(row.id);
  };

  const storyRows = parseRows(storyRow, rows.stories, 'stories');
  const storyCodes = new Map(storyRows.map((story) => [story.id, story.code]));
  const stories: Story[] = storyRows
    .map((story) => ({ id: story.code, titleHe: story.title_he, titleEn: story.title_en }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const participantRows = parseRows(participantRow, rows.participants, 'participants');
  participantRows.forEach(track);
  const participants = participantRows.map(mapParticipant);

  const allSessionRows = parseRows(sessionRow, rows.sessions, 'sessions');
  allSessionRows.forEach(track);
  const sessionRows = allSessionRows.filter((session) => session.archived_at === null);
  const sessionIds = new Set(sessionRows.map((session) => session.id));
  const sessions: Session[] = sessionRows.map((row) => ({
    id: row.id,
    childId: row.participant_id,
    sequence: row.sequence_number,
    status: row.status,
    experimentDate: row.experiment_date,
    ageMonths: row.age_months,
    researcherId: toResearcherCode(row.researcher_member_id),
    protocolVersion: row.protocol_version,
    assignedOrder: row.assigned_order,
    participation: row.participation,
    completionReason: row.completion_reason,
    interruptionReasons: row.interruption_reasons,
  }));

  const conditionRows = parseRows(conditionRow, rows.conditions, 'experimental_conditions');
  conditionRows.forEach(track);
  /** מזהה שורת סיפור ← קוד הסיפור בקטלוג. סיפור שלא נטען הוא תקלה, לא ערך חסר. */
  const storyCode = (storyRowId: string | null, entity: string): string | null => {
    if (storyRowId === null) return null;
    const code = storyCodes.get(storyRowId);
    if (code === undefined) {
      throw new AccessError('unexpected', `${entity} refers to a story that was not loaded`);
    }
    return code;
  };

  const conditions: ExperimentalCondition[] = conditionRows
    .filter((condition) => sessionIds.has(condition.session_id))
    .map((row) => {
      const storyId = storyCode(row.story_id, 'Condition');
      return {
        id: row.id,
        sessionId: row.session_id,
        type: row.condition_type,
        storyId,
        printedLanguage: row.printed_language,
        presentationOrder: row.presentation_order,
        participation: row.participation,
        spreadsPresented: row.spreads_presented,
        interruptionReason: row.interruption_reason,
      };
    });

  const recordingRows = parseRows(recordingRow, rows.recordings, 'recordings');
  recordingRows.forEach(track);
  const recordings: Recording[] = recordingRows
    .filter((recording) => recording.archived_at === null && sessionIds.has(recording.session_id))
    .map((row) => ({
      id: row.id,
      pupilCloudId: row.pupil_cloud_recording_id,
      sessionId: row.session_id,
      conditionId: row.condition_id,
      durationSeconds: row.duration_seconds,
      recordedAt: row.recorded_at,
      availability: row.availability,
      qualityReview: row.quality_review,
      mapping: row.mapping_status,
      aoiAnnotation: row.aoi_status,
      qualityFlags: row.quality_flags,
      classificationStatus: row.classification_status,
      observedStoryId: storyCode(row.observed_story_id, 'Recording'),
      observedPrintedLanguage: row.observed_printed_language,
    }));

  const questionnaireRows = parseRows(questionnaireRow, rows.questionnaires, 'questionnaires');
  questionnaireRows.forEach(track);
  const questionnaires: Questionnaire[] = questionnaireRows
    .filter((questionnaire) => questionnaire.archived_at === null)
    .map((row) => ({
      id: row.id,
      childId: row.participant_id,
      sessionId: row.session_id,
      type: row.questionnaire_type,
      version: row.questionnaire_version,
      status: row.status,
      completedOn: row.completed_on,
      vocabularyScore: row.vocabulary_score,
      grammaticalComplexityScore: row.grammatical_complexity_score,
      languageUseScore: row.language_use_score,
    }));

  const taskRows = parseRows(taskRow, rows.tasks, 'tasks');
  taskRows.forEach(track);
  const tasks: ResearchTask[] = taskRows
    .filter((task) => task.archived_at === null)
    .map((row) => ({
      id: row.id,
      title: row.title,
      category: row.category,
      status: row.status,
      dueOn: row.due_on,
      assigneeId: toResearcherCode(row.assignee_member_id),
      participantId: row.participant_id,
      recordingId: row.recording_id,
    }));

  const conditionIds = new Set(conditions.map((condition) => condition.id));
  const codingRows = parseRows(pageTurnCodingRow, rows.pageTurnCodings, 'page_turn_codings');
  codingRows.forEach(track);
  const pageTurnCodings: PageTurnCoding[] = codingRows
    .filter((coding) => conditionIds.has(coding.condition_id))
    .map((row) => ({
      id: row.id,
      conditionId: row.condition_id,
      recordingId: row.recording_id,
      direction: row.direction,
      presentedOpenAtMiddle: row.presented_open_at_middle,
      firstTurnTimeMs: row.first_turn_time_ms,
      startCaptured: row.start_captured,
      assistance: row.assistance,
      coderId: toResearcherCode(row.coder_member_id) ?? row.coder_member_id,
      codingVersion: row.coding_version,
      codedOn: row.coded_on,
      reviewedAt: row.reviewed_at,
      archivedOn: row.archived_at,
    }));

  const childIds = new Set(participants.filter((p) => p.role === 'child').map((p) => p.id));
  const decisionRows = parseRows(h3DecisionRow, rows.h3Decisions, 'h3_decisions');
  decisionRows.forEach(track);
  const h3Decisions: H3Decision[] = decisionRows
    .filter((decision) => childIds.has(decision.participant_id))
    .map((row) => ({
      id: row.id,
      childId: row.participant_id,
      outcome: row.outcome,
      codingId: row.coding_id,
      reason: row.reason,
      decidedBy: toResearcherCode(row.decided_by_member_id) ?? row.decided_by_member_id,
      decidedAt: row.decided_at,
      archivedOn: row.archived_at,
    }));

  const editionRows = parseRows(stimulusEditionRow, rows.stimulusEditions, 'stimulus_editions');
  editionRows.forEach(track);
  const stimulusEditions: StimulusEdition[] = editionRows.map((row) => ({
    id: row.id,
    storyId: storyCode(row.story_id, 'Edition'),
    printedLanguage: row.printed_language,
    editionCode: row.edition_code,
    archivedOn: row.archived_at,
  }));

  const editionIds = new Set(stimulusEditions.map((edition) => edition.id));
  const imageRows = parseRows(referenceImageRow, rows.referenceImages, 'reference_images');
  imageRows.forEach(track);
  const referenceImages: ReferenceImage[] = imageRows
    .filter((image) => editionIds.has(image.edition_id))
    .map((row) => ({
      id: row.id,
      editionId: row.edition_id,
      sequence: row.sequence_position,
      kind: row.image_kind,
      revision: row.revision,
      sha256: row.content_sha256,
      widthPx: row.width_px,
      heightPx: row.height_px,
      byteSize: row.byte_size,
      pageLabel: row.page_label,
    }));

  const loadedRecordingIds = new Set(recordings.map((recording) => recording.id));
  const imageIds = new Set(referenceImages.map((image) => image.id));
  const segmentRows = parseRows(spreadSegmentRow, rows.spreadSegments, 'spread_segments');
  segmentRows.forEach(track);
  const spreadSegments: SpreadSegment[] = segmentRows
    .filter(
      (segment) =>
        loadedRecordingIds.has(segment.recording_id) && imageIds.has(segment.reference_image_id),
    )
    .map((row) => ({
      id: row.id,
      recordingId: row.recording_id,
      referenceImageId: row.reference_image_id,
      startMs: row.start_ms,
      endMs: row.end_ms,
      timebase: row.timebase,
      reviewerId: toResearcherCode(row.reviewer_member_id) ?? row.reviewer_member_id,
      reviewedAt: row.reviewed_at,
      archivedOn: row.archived_at,
    }));

  const decidedBy = (memberId: string) => toResearcherCode(memberId) ?? memberId;
  let spreadDecisions: SpreadDecision[] | null = null;
  if (rows.spreadDecisions !== null) {
    const conditionIds = new Set(conditions.map((condition) => condition.id));
    const decisionRows = parseRows(spreadDecisionRow, rows.spreadDecisions, 'spread_decisions');
    decisionRows.forEach(track);
    spreadDecisions = decisionRows
      .filter((row) => conditionIds.has(row.condition_id))
      .map((row) => ({
        id: row.id,
        conditionId: row.condition_id,
        editionId: row.edition_id,
        sequence: row.sequence_position,
        revision: row.revision,
        decision: row.decision,
        reason: row.reason_code,
        decidedBy: decidedBy(row.decided_by_member_id),
        decidedAt: row.decided_at,
      }));
  }
  let editionStructures: EditionStructure[] | null = null;
  if (rows.editionStructures !== null) {
    const structureRows = parseRows(editionStructureRow, rows.editionStructures, 'edition_structures');
    structureRows.forEach(track);
    editionStructures = structureRows.map((row) => ({
      id: row.id,
      editionId: row.edition_id,
      revision: row.revision,
      entries: row.entries
        .map((entry) => ({
          sequence: entry.sequence,
          role: entry.role,
          researchNumber: entry.research_number,
          isExpected: entry.is_expected,
        }))
        .sort((a, b) => a.sequence - b.sequence),
      decidedBy: decidedBy(row.decided_by_member_id),
      decidedAt: row.decided_at,
    }));
  }
  let integrityDecisions: IntegrityDecision[] | null = null;
  if (rows.integrityDecisions !== null) {
    const integrityRows = parseRows(integrityDecisionRow, rows.integrityDecisions, 'integrity_decisions');
    integrityRows.forEach(track);
    integrityDecisions = integrityRows.map((row) => ({
      id: row.id,
      findingType: row.finding_type,
      subjectSha256: row.subject_sha256,
      evidenceSha256: row.evidence_sha256,
      conditionId: row.condition_id,
      recordingId: row.recording_id,
      runId: row.run_id,
      revision: row.revision,
      resolution: row.resolution,
      reason: row.reason_code,
      decidedBy: decidedBy(row.decided_by_member_id),
      decidedAt: row.decided_at,
    }));
  }
  const runRows = parseRows(analysisRunRow, rows.analysisRuns, 'analysis_runs');
  runRows.forEach(track);
  const analysisRuns: AnalysisRun[] = runRows.map((row) => ({
    id: row.id,
    code: row.code,
    measurementSource: row.measurement_source,
    durationUnit: row.duration_unit,
    startUnit: row.start_unit,
    metricsUnit: row.metrics_unit,
    fixationColumns: row.fixation_columns,
    metricsColumns: row.metrics_columns,
    cdiScoringVerified: row.cdi_scoring_verified,
    decidedBy: decidedBy(row.decided_by_member_id),
    decidedAt: row.decided_at,
    archivedOn: row.archived_at,
  }));
  const runIds = new Set(analysisRuns.map((run) => run.id));

  const sourceFileRows = parseRows(analysisSourceFileRow, rows.analysisSourceFiles, 'analysis_source_files');
  sourceFileRows.forEach(track);
  const analysisSourceFiles: AnalysisSourceFile[] = sourceFileRows
    .filter((row) => runIds.has(row.run_id))
    .map((row) => ({
      id: row.id,
      runId: row.run_id,
      sha256: row.sha256,
      kind: row.file_kind,
      byteSize: row.byte_size,
      rowCount: row.row_count,
      groupSha256: row.group_sha256,
      decidedBy: decidedBy(row.decided_by_member_id),
      decidedAt: row.decided_at,
    }));

  const labelRows = parseRows(
    analysisLabelAssignmentRow,
    rows.analysisLabelAssignments,
    'analysis_label_assignments',
  );
  labelRows.forEach(track);
  const analysisLabelAssignments: AnalysisLabelAssignment[] = labelRows
    .filter((row) => runIds.has(row.run_id))
    .map((row) => ({
      id: row.id,
      runId: row.run_id,
      kind: row.label_kind,
      labelSha256: row.label_sha256,
      assignment: row.assignment,
      decidedBy: decidedBy(row.decided_by_member_id),
      decidedAt: row.decided_at,
    }));

  const confirmationRows = parseRows(
    analysisReferenceConfirmationRow,
    rows.analysisReferenceConfirmations,
    'analysis_reference_confirmations',
  );
  confirmationRows.forEach(track);
  const analysisReferenceConfirmations: AnalysisReferenceConfirmation[] = confirmationRows
    .filter((row) => runIds.has(row.run_id))
    .map((row) => ({
      id: row.id,
      runId: row.run_id,
      groupSha256: row.group_sha256,
      referenceImageId: row.reference_image_id,
      basis: row.basis,
      exportImageSha256: row.export_image_sha256,
      decidedBy: decidedBy(row.decided_by_member_id),
      decidedAt: row.decided_at,
    }));

  const verificationRows = parseRows(
    analysisCoordinateVerificationRow,
    rows.analysisCoordinateVerifications,
    'analysis_coordinate_verifications',
  );
  verificationRows.forEach(track);
  const analysisCoordinateVerifications: AnalysisCoordinateVerification[] = verificationRows
    .filter((row) => runIds.has(row.run_id))
    .map((row) => ({
      id: row.id,
      runId: row.run_id,
      groupSha256: row.group_sha256,
      referenceImageId: row.reference_image_id,
      libraryImageSha256: row.library_image_sha256,
      exportImageSha256: row.export_image_sha256,
      imageWidthPx: row.image_width_px,
      imageHeightPx: row.image_height_px,
      dimensionBasis: row.dimension_basis,
      sourceFormat: row.source_format,
      convention: row.coordinate_convention,
      checks: row.check_codes,
      knownPoints: row.known_points,
      decidedBy: decidedBy(row.decided_by_member_id),
      decidedAt: row.decided_at,
      withdrawnBy: row.withdrawn_by_member_id === null ? null : decidedBy(row.withdrawn_by_member_id),
      withdrawnAt: row.withdrawn_at,
    }));

  const aoiRows = parseRows(analysisAoiVersionRow, rows.analysisAoiVersions, 'analysis_aoi_versions');
  aoiRows.forEach(track);
  const analysisAoiVersions: AnalysisAoiVersion[] = aoiRows.map((row) => ({
    id: row.id,
    referenceImageId: row.reference_image_id,
    code: row.code,
    decidedBy: decidedBy(row.decided_by_member_id),
    decidedAt: row.decided_at,
  }));

  const total = (ms: number, count: number): AnalysisCategoryTotal => ({ ms, count });
  const localProvenance = (row: z.output<typeof analysisSectionReviewRow>): AnalysisLocalProvenance | null =>
    row.measurement_source === 'pupil_aoi'
      ? null
      : {
          aoi:
            row.aoi_set_id === null ||
            row.aoi_set_version === null ||
            row.aoi_geometry_sha256 === null ||
            row.aoi_image_sha256 === null
              ? null
              : {
                  setId: row.aoi_set_id,
                  versionNumber: row.aoi_set_version,
                  geometrySha256: row.aoi_geometry_sha256,
                  imageSha256: row.aoi_image_sha256,
                },
          verificationId: row.coordinate_verification_id,
          algorithm: row.classification_algorithm ?? '',
          ignore: total(row.ignore_ms ?? 0, row.ignore_count ?? 0),
          outsideAllAois: total(row.outside_all_aois_ms ?? 0, row.outside_all_aois_count ?? 0),
        };
  const mapReview = (row: z.output<typeof analysisSectionReviewRow>): AnalysisSectionReview => ({
    id: row.id,
    runId: row.run_id,
    sectionSha256: row.section_sha256,
    logicalSha256: row.logical_sha256,
    origin: row.origin,
    groupSha256: row.group_sha256,
    recordingId: row.recording_id,
    sessionId: row.session_id,
    conditionId: row.condition_id,
    printedLanguage: row.printed_language,
    decision: row.decision,
    reason: row.reason_code,
    referenceImageId: row.reference_image_id,
    aoiVersionId: row.aoi_version_id,
    sourceFileSha256s: row.source_file_sha256s,
    labelSha256s: row.label_sha256s,
    contextSha256: row.context_sha256,
    configurationSha256: row.configuration_sha256,
    dataSha256: row.data_sha256,
    rowCount: row.row_count,
    quarantinedRowCount: row.quarantined_row_count,
    totals: {
      print: total(row.print_ms, row.print_count),
      illustration: total(row.illustration_ms, row.illustration_count),
      other_print: total(row.other_print_ms, row.other_print_count),
      other_page: total(row.other_page_ms, row.other_page_count),
      off_book: total(row.off_book_ms, row.off_book_count),
      mapping_missing: total(row.mapping_missing_ms, row.mapping_missing_count),
      unknown: total(row.unknown_ms, row.unknown_count),
    } satisfies Record<GazeCategory, AnalysisCategoryTotal>,
    local: localProvenance(row),
    flags: row.flag_codes,
    quarantineReasons: row.quarantine_codes,
    decidedBy: decidedBy(row.decided_by_member_id),
    decidedAt: row.decided_at,
  });
  const reviewRows = parseRows(
    analysisSectionReviewRow,
    rows.analysisSectionReviews,
    'analysis_section_reviews',
  );
  reviewRows.forEach(track);
  const analysisSectionReviews: AnalysisSectionReview[] = reviewRows
    .filter((row) => runIds.has(row.run_id))
    .map(mapReview);

  const historyRows = parseRows(
    analysisReviewHistoryRow,
    rows.analysisReviewHistory,
    'analysis_section_review_history',
  );
  const analysisReviewHistory: AnalysisReviewHistoryEntry[] = historyRows
    .filter((row) => runIds.has(row.run_id))
    .map((row) => ({
      id: row.id,
      runId: row.run_id,
      reviewId: row.review_id,
      reviewVersion: row.review_version,
      review: mapReview(row.snapshot),
      replacedBy: decidedBy(row.replaced_by_member_id),
      replacedAt: row.replaced_at,
    }));

  const choiceRows = parseRows(
    analysisSessionChoiceRow,
    rows.analysisSessionChoices,
    'analysis_session_choices',
  );
  choiceRows.forEach(track);
  const analysisSessionChoices: AnalysisSessionChoice[] = choiceRows
    .filter((row) => runIds.has(row.run_id))
    .map((row) => ({
      id: row.id,
      runId: row.run_id,
      childId: row.participant_id,
      sessionId: row.session_id,
      decidedBy: decidedBy(row.decided_by_member_id),
      decidedAt: row.decided_at,
    }));

  const exportRows = parseRows(analysisExportRow, rows.analysisExports, 'analysis_exports');
  exportRows.forEach(track);
  const analysisExports: AnalysisExportRecord[] = exportRows
    .filter((row) => runIds.has(row.run_id))
    .map((row) => ({
      id: row.id,
      runId: row.run_id,
      analysisStateSha256: row.analysis_state_sha256,
      specVersion: row.spec_version,
      files: row.file_names.map((name, index) => ({
        name,
        sha256: row.file_sha256s[index] ?? '',
        rowCount: row.file_row_counts[index] ?? 0,
      })),
      warnings: row.warning_codes.map((code, index) => ({
        code,
        count: row.warning_counts[index] ?? 0,
      })),
      childCount: row.child_count,
      h1Count: row.h1_count,
      h2Count: row.h2_count,
      h3Count: row.h3_count,
      exportedBy: decidedBy(row.exported_by_member_id),
      exportedAt: row.exported_at,
    }));

  // גרסאות AOI (מיגרציה 0013) של תמונות שנטענו, כולל גרסאות שהוחלפו או הועברו לארכיון.
  const aoiSetRows = parseRows(aoiSetRow, rows.aoiSets, 'aoi_sets');
  aoiSetRows.forEach(track);
  const aoiSets: AoiSet[] = aoiSetRows
    .filter((row) => imageIds.has(row.reference_image_id))
    .map((row) => ({
      id: row.id,
      referenceImageId: row.reference_image_id,
      versionNumber: row.version_number,
      status: row.status,
      imageSha256: row.image_sha256,
      imageWidthPx: row.image_width_px,
      imageHeightPx: row.image_height_px,
      regions: row.regions.map((region) => ({
        id: region.id,
        category: region.category,
        shape: region.shape,
        points: region.points.map((point) => ({ x: point.x, y: point.y })),
        normalized: region.normalized.map((point) => ({ x: point.x, y: point.y })),
      })),
      resolutions: row.resolutions.map((entry) => ({
        regionA: entry.regionA,
        regionB: entry.regionB,
        winner: entry.winner,
      })),
      geometrySha256: row.geometry_sha256,
      basedOnSetId: row.based_on_set_id,
      createdBy: decidedBy(row.created_by_member_id),
      createdAt: row.created_at,
      editedBy: decidedBy(row.edited_by_member_id),
      editedAt: row.edited_at,
      reviewedBy: toResearcherCode(row.reviewed_by_member_id),
      reviewedAt: row.reviewed_at,
      approvedBy: toResearcherCode(row.approved_by_member_id),
      approvedAt: row.approved_at,
      supersededBySetId: row.superseded_by_set_id,
      supersededAt: row.superseded_at,
      archivedOn: row.archived_at,
    }));

  const memberIdsByCode = new Map<string, string>();
  for (const member of memberRows) {
    if (member.researcher_code !== null) memberIdsByCode.set(member.researcher_code, member.id);
  }

  return {
    dataset: {
      origin: rows.study.data_origin,
      asOf,
      stories,
      participants,
      sessions,
      conditions,
      recordings,
      questionnaires,
      tasks,
      pageTurnCodings,
      h3Decisions,
      stimulusEditions,
      referenceImages,
      spreadSegments,
      analysisRuns,
      analysisSourceFiles,
      analysisLabelAssignments,
      analysisReferenceConfirmations,
      analysisCoordinateVerifications,
      analysisAoiVersions,
      analysisSectionReviews,
      analysisReviewHistory,
      analysisSessionChoices,
      analysisExports,
      aoiSets,
      spreadDecisions,
      editionStructures,
      integrityDecisions,
    },
    versions,
    researcherCodes: memberRows
      .filter((member) => member.status === 'active' && member.researcher_code !== null)
      .map((member) => member.researcher_code ?? '')
      .sort((a, b) => a.localeCompare(b)),
    lookups: {
      storyIdsByCode: new Map(storyRows.map((story) => [story.code, story.id])),
      memberIdsByCode,
      memberIds: new Set(memberRows.map((member) => member.id)),
      recordIds,
    },
  };
}

/** הנתונים בלבד. */
export function mapStudyDataset(rows: StudyRows, asOf: IsoDate): StudyDataset {
  return mapStudyRows(rows, asOf).dataset;
}

import type {
  AnalysisAoiVersion,
  AnalysisCoordinateVerification,
  AnalysisExportRecord,
  AnalysisReferenceConfirmation,
  AnalysisRun,
  AnalysisSectionReview,
  AnalysisSourceFile,
  AoiSet,
  ExperimentalCondition,
  H3Decision,
  PageTurnCoding,
  Participant,
  Questionnaire,
  Recording,
  ReferenceImage,
  ResearchTask,
  Session,
  SpreadSegment,
  StimulusEdition,
  WriteOperation,
} from '../models';
import type { WriteLookups } from './supabaseRows';
import { WriteError } from './WriteError';

/*
 * תרגום פעולות הכתיבה של האפליקציה לפעולות של הפונקציה `public.save_study_changes`
 * (supabase/migrations/0004_transactional_writes.sql). לכל ישות נשלחות רק העמודות
 * שהפונקציה כותבת; עמודות שהשרת מנהל (study_id, version, created_*, updated_*,
 * archived_*) אינן נשלחות כלל.
 */

/**
 * שם הישות כפי שהפונקציה במסד מכירה אותו. קידוד דפדוף נקרא במסד `page_turn_coding`
 * (מיגרציה 0008), הכרעת H3 `h3_decision` (מיגרציה 0010), וישויות ספריית הגירויים
 * `stimulus_edition`, `reference_image` ו-`spread_segment` (מיגרציה 0011), וישויות
 * סביבת הניתוח `analysis_*` (מיגרציה 0012) וגרסאות ה-AOI `aoi_set` (מיגרציה 0013); שאר
 * השמות זהים לשמות במודל.
 */
export type RpcEntity =
  | 'participant'
  | 'session'
  | 'condition'
  | 'recording'
  | 'questionnaire'
  | 'task'
  | 'page_turn_coding'
  | 'h3_decision'
  | 'stimulus_edition'
  | 'reference_image'
  | 'spread_segment'
  | 'analysis_run'
  | 'analysis_source_file'
  | 'analysis_aoi_version'
  | 'analysis_label_assignment'
  | 'analysis_reference_confirmation'
  | 'analysis_coordinate_verification'
  | 'analysis_section_review'
  | 'analysis_session_choice'
  | 'analysis_export'
  | 'aoi_set'
  | 'spread_decision'
  | 'edition_structure'
  | 'integrity_decision';

/** פעולה אחת כפי שהיא נשלחת לפונקציה במסד. */
export interface RpcOperation {
  entity: RpcEntity;
  kind: 'create' | 'update' | 'archive' | 'initialize';
  id?: string;
  version?: number;
  values?: Record<string, unknown>;
}

export interface RpcChangeSet {
  operations: RpcOperation[];
  /** המזהה שהתבקש לרשומה חדשה → המזהה שנשמר במסד. */
  createdIds: Record<string, string>;
  /** הרשומות שהשתנו, לפי טבלה – לקריאה מחדש לאחר השמירה. */
  affected: {
    participants: string[];
    sessions: string[];
    conditions: string[];
    /** מפגשים חדשים: התנאים שלהם נוצרו במסד ונקראים לפי המפגש. */
    conditionsOfSessions: string[];
    recordings: string[];
    questionnaires: string[];
    tasks: string[];
    pageTurnCodings: string[];
    h3Decisions: string[];
    stimulusEditions: string[];
    referenceImages: string[];
    spreadSegments: string[];
    analysisRuns: string[];
    analysisSourceFiles: string[];
    analysisAoiVersions: string[];
    analysisLabelAssignments: string[];
    analysisReferenceConfirmations: string[];
    analysisCoordinateVerifications: string[];
    analysisSectionReviews: string[];
    analysisSessionChoices: string[];
    analysisExports: string[];
    aoiSets: string[];
    spreadDecisions: string[];
    editionStructures: string[];
    integrityDecisions: string[];
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/**
 * בונה את אצוות הפעולות לשליחה. רשומה חדשה מקבלת מזהה UUID חדש, וכל ההפניות
 * אליה באותה אצווה מתורגמות למזהה החדש. קוד חוקר/ת וקוד סיפור מתורגמים למזהים
 * במסד; קוד שאינו קיים במחקר נדחה (`unknown_reference`).
 */
export function buildRpcChangeSet(
  operations: readonly WriteOperation[],
  lookups: WriteLookups,
  newId: () => string,
): RpcChangeSet {
  const createdIds: Record<string, string> = {};
  const createdSessions = new Set<string>();
  for (const operation of operations) {
    if (operation.kind !== 'create') continue;
    // רשומה קיימת אינה נוצרת מחדש: הדבר היה יוצר כפילות במקום עדכון.
    if (lookups.recordIds.has(operation.record.id)) {
      throw new WriteError('invalid', operation.record.id, 'An existing record was sent as new');
    }
    // התנאים של מפגש חדש נוצרים במסד עם המפגש; אין להם מזהה מהאפליקציה.
    if (operation.entity === 'condition') continue;
    createdIds[operation.record.id] = newId();
    if (operation.entity === 'session') createdSessions.add(operation.record.id);
  }

  const ref = (value: string): string => {
    const mapped = createdIds[value] ?? value;
    if (!isUuid(mapped)) {
      throw new WriteError('invalid', null, 'Reference to a record that is neither new nor stored');
    }
    return mapped;
  };
  const optionalRef = (value: string | null): string | null => (value === null ? null : ref(value));
  const researcher = (code: string | null): string | null => {
    if (code === null) return null;
    const memberId = lookups.memberIdsByCode.get(code);
    if (memberId !== undefined) return memberId;
    if (lookups.memberIds.has(code)) return code;
    throw new WriteError('unknown_reference', null, 'Unknown researcher code');
  };
  const story = (code: string | null): string | null => {
    if (code === null) return null;
    const storyId = lookups.storyIdsByCode.get(code);
    if (storyId === undefined) throw new WriteError('unknown_reference', null, 'Unknown story');
    return storyId;
  };

  const participantValues = (record: Participant) =>
    record.role === 'child'
      ? {
          role: 'child',
          participant_code: record.code,
          dyad_code: record.dyadId,
          family_code: record.familyId,
          sex: record.sex,
          language_exposure: record.languageExposure.map((entry) => ({
            language: entry.language,
            percent: entry.percent,
          })),
          status: record.status,
          registered_on: record.registeredOn,
        }
      : {
          role: 'caregiver',
          participant_code: null,
          dyad_code: record.dyadId,
          family_code: record.familyId,
          sex: null,
          language_exposure: null,
          status: record.status,
          registered_on: record.registeredOn,
        };

  const sessionValues = (record: Session) => ({
    status: record.status,
    experiment_date: record.experimentDate,
    age_months: record.ageMonths,
    researcher_member_id: researcher(record.researcherId),
    protocol_version: record.protocolVersion,
    assigned_order: record.assignedOrder,
    participation: record.participation,
    completion_reason: record.completionReason,
    interruption_reasons: [...record.interruptionReasons],
  });

  const conditionValues = (record: ExperimentalCondition) => ({
    story_id: story(record.storyId),
    printed_language: record.printedLanguage,
    presentation_order: record.presentationOrder,
    participation: record.participation,
    spreads_presented: record.spreadsPresented,
    interruption_reason: record.interruptionReason,
  });

  const recordingValues = (record: Recording) => ({
    pupil_cloud_recording_id: record.pupilCloudId,
    duration_seconds: record.durationSeconds,
    availability: record.availability,
    quality_review: record.qualityReview,
    mapping_status: record.mapping,
    aoi_status: record.aoiAnnotation,
    quality_flags: [...record.qualityFlags],
    // מיגרציה 0009: סקירת הסיווג נשלחת תמיד, שלושת השדות יחד.
    classification_status: record.classificationStatus,
    observed_story_id: story(record.observedStoryId),
    observed_printed_language: record.observedPrintedLanguage,
  });

  const questionnaireValues = (record: Questionnaire) => ({
    questionnaire_version: record.version,
    status: record.status,
    completed_on: record.completedOn,
    vocabulary_score: record.vocabularyScore,
    grammatical_complexity_score: record.grammaticalComplexityScore,
    language_use_score: record.languageUseScore,
  });

  const taskValues = (record: ResearchTask) => ({
    title: record.title,
    category: record.category,
    status: record.status,
    due_on: record.dueOn,
    assignee_member_id: researcher(record.assigneeId),
    participant_id: optionalRef(record.participantId),
    recording_id: optionalRef(record.recordingId),
  });

  // התנאי וגרסת הקידוד נקבעים ביצירה בלבד; המסד מגן עליהם מפני שינוי. מועד הסקירה
  // (`reviewed_at`, מיגרציה 0010) נקבע בשרת ואינו נשלח.
  const pageTurnCodingValues = (record: PageTurnCoding) => {
    const coder = researcher(record.coderId);
    if (coder === null) throw new WriteError('unknown_reference', null, 'A coding without a coder');
    return {
      recording_id: optionalRef(record.recordingId),
      direction: record.direction,
      presented_open_at_middle: record.presentedOpenAtMiddle,
      first_turn_time_ms: record.firstTurnTimeMs,
      start_captured: record.startCaptured,
      assistance: record.assistance,
      coder_member_id: coder,
      coded_on: record.codedOn,
    };
  };

  // הילד/ה נקבע/ת ביצירה בלבד. מועד ההכרעה (`decided_at`) נקבע בשרת ואינו נשלח;
  // המסד דוחה מכריע/ה שאינו/ה המשתמש/ת המחובר/ת.
  const h3DecisionValues = (record: H3Decision) => {
    const decider = researcher(record.decidedBy);
    if (decider === null) throw new WriteError('unknown_reference', null, 'A decision without a decider');
    return {
      outcome: record.outcome,
      coding_id: optionalRef(record.codingId),
      reason: record.reason,
      decided_by_member_id: decider,
    };
  };

  // הסיפור, שפת ההדפסה וקוד המהדורה נקבעים ביצירה בלבד (המסד מגן עליהם מפני שינוי).
  const stimulusEditionValues = (record: StimulusEdition) => ({
    story_id: story(record.storyId),
    printed_language: record.printedLanguage,
    edition_code: record.editionCode,
  });

  // גרסה של תמונת ייחוס נוצרת בלבד ואינה משתנה. נשלחים מטא-נתונים וגיבוב בלבד.
  const referenceImageValues = (record: ReferenceImage) => ({
    edition_id: ref(record.editionId),
    sequence_position: record.sequence,
    image_kind: record.kind,
    revision: record.revision,
    content_sha256: record.sha256,
    width_px: record.widthPx,
    height_px: record.heightPx,
    byte_size: record.byteSize,
    page_label: record.pageLabel,
  });

  // מועד הסקירה (`reviewed_at`) נקבע בשרת ואינו נשלח; המסד דוחה סוקר/ת שאינו/ה
  // המשתמש/ת המחובר/ת. ציר הזמן קבוע (`scene_video_ms`) ואינו נשלח.
  const spreadSegmentValues = (record: SpreadSegment) => {
    const reviewer = researcher(record.reviewerId);
    if (reviewer === null) throw new WriteError('unknown_reference', null, 'A segment without a reviewer');
    return {
      reference_image_id: ref(record.referenceImageId),
      start_ms: record.startMs,
      end_ms: record.endMs,
      reviewer_member_id: reviewer,
    };
  };

  // סביבת הניתוח (מיגרציה 0012). מועד ההחלטה (`decided_at`) נקבע בשרת ואינו נשלח;
  // המסד דוחה מחליט/ה שאינו/ה המשתמש/ת המחובר/ת. נשלחים גיבובים, ספירות וסכומים
  // בלבד – לא שם קובץ, כותרת עמודה, תווית או טקסט חופשי.
  const decider = (code: string): string => {
    const memberId = researcher(code);
    if (memberId === null) throw new WriteError('unknown_reference', null, 'A decision without a decider');
    return memberId;
  };
  const analysisRunValues = (record: AnalysisRun) => ({
    duration_unit: record.durationUnit,
    start_unit: record.startUnit,
    metrics_unit: record.metricsUnit,
    fixation_columns: { ...record.fixationColumns },
    metrics_columns: { ...record.metricsColumns },
    cdi_scoring_verified: record.cdiScoringVerified,
    decided_by_member_id: decider(record.decidedBy),
  });
  const analysisSourceFileValues = (record: AnalysisSourceFile) => ({
    run_id: ref(record.runId),
    sha256: record.sha256,
    file_kind: record.kind,
    byte_size: record.byteSize,
    row_count: record.rowCount,
    group_sha256: record.groupSha256,
    decided_by_member_id: decider(record.decidedBy),
  });
  const analysisAoiVersionValues = (record: AnalysisAoiVersion) => ({
    reference_image_id: ref(record.referenceImageId),
    code: record.code,
    decided_by_member_id: decider(record.decidedBy),
  });
  const analysisReferenceConfirmationValues = (record: AnalysisReferenceConfirmation) => ({
    reference_image_id: optionalRef(record.referenceImageId),
    basis: record.basis,
    export_image_sha256: record.exportImageSha256,
    decided_by_member_id: decider(record.decidedBy),
  });
  const analysisCoordinateVerificationValues = (record: AnalysisCoordinateVerification) => ({
    run_id: ref(record.runId),
    group_sha256: record.groupSha256,
    reference_image_id: ref(record.referenceImageId),
    library_image_sha256: record.libraryImageSha256,
    export_image_sha256: record.exportImageSha256,
    image_width_px: record.imageWidthPx,
    image_height_px: record.imageHeightPx,
    dimension_basis: record.dimensionBasis,
    source_format: record.sourceFormat,
    coordinate_convention: record.convention,
    check_codes: [...record.checks],
    known_points: { ...record.knownPoints },
    decided_by_member_id: decider(record.decidedBy),
  });
  const analysisSectionReviewValues = (record: AnalysisSectionReview) => ({
    session_id: ref(record.sessionId),
    condition_id: optionalRef(record.conditionId),
    printed_language: record.printedLanguage,
    decision: record.decision,
    reason_code: record.reason,
    reference_image_id: optionalRef(record.referenceImageId),
    aoi_version_id: optionalRef(record.aoiVersionId),
    source_file_sha256s: [...record.sourceFileSha256s],
    label_sha256s: [...record.labelSha256s],
    context_sha256: record.contextSha256,
    configuration_sha256: record.configurationSha256,
    data_sha256: record.dataSha256,
    row_count: record.rowCount,
    quarantined_row_count: record.quarantinedRowCount,
    print_ms: record.totals.print.ms,
    print_count: record.totals.print.count,
    illustration_ms: record.totals.illustration.ms,
    illustration_count: record.totals.illustration.count,
    other_print_ms: record.totals.other_print.ms,
    other_print_count: record.totals.other_print.count,
    other_page_ms: record.totals.other_page.ms,
    other_page_count: record.totals.other_page.count,
    off_book_ms: record.totals.off_book.ms,
    off_book_count: record.totals.off_book.count,
    mapping_missing_ms: record.totals.mapping_missing.ms,
    mapping_missing_count: record.totals.mapping_missing.count,
    unknown_ms: record.totals.unknown.ms,
    unknown_count: record.totals.unknown.count,
    flag_codes: [...record.flags],
    quarantine_codes: [...record.quarantineReasons],
    aoi_set_id: optionalRef(record.local?.aoi?.setId ?? null),
    aoi_set_version: record.local?.aoi?.versionNumber ?? null,
    aoi_geometry_sha256: record.local?.aoi?.geometrySha256 ?? null,
    aoi_image_sha256: record.local?.aoi?.imageSha256 ?? null,
    coordinate_verification_id: optionalRef(record.local?.verificationId ?? null),
    classification_algorithm: record.local?.algorithm ?? null,
    ignore_ms: record.local?.ignore.ms ?? null,
    ignore_count: record.local?.ignore.count ?? null,
    outside_all_aois_ms: record.local?.outsideAllAois.ms ?? null,
    outside_all_aois_count: record.local?.outsideAllAois.count ?? null,
    decided_by_member_id: decider(record.decidedBy),
  });
  // מועד הייצוא (`exported_at`) נקבע בשרת. רק גיבובים, ספירות וקודים.
  const analysisExportValues = (record: AnalysisExportRecord) => {
    const exporter = researcher(record.exportedBy);
    if (exporter === null) throw new WriteError('unknown_reference', null, 'An export without an exporter');
    return {
      run_id: ref(record.runId),
      analysis_state_sha256: record.analysisStateSha256,
      spec_version: record.specVersion,
      file_names: record.files.map((file) => file.name),
      file_sha256s: record.files.map((file) => file.sha256),
      file_row_counts: record.files.map((file) => file.rowCount),
      warning_codes: record.warnings.map((warning) => warning.code),
      warning_counts: record.warnings.map((warning) => warning.count),
      child_count: record.childCount,
      h1_count: record.h1Count,
      h2_count: record.h2Count,
      h3_count: record.h3Count,
      exported_by_member_id: exporter,
    };
  };
  // גרסאות AOI (מיגרציה 0013). המצב, הסוקר/ת והמאשר/ת נשלחים; כל המועדים נקבעים
  // בשרת, וגרסה חדשה היא תמיד טיוטה. נשלחות קואורדינטות, קטגוריות, מזהי אזורים
  // וגיבובים בלבד – לעולם לא התמונה.
  const aoiGeometryValues = (record: AoiSet) => ({
    regions: record.regions.map((region) => ({
      id: region.id,
      category: region.category,
      shape: region.shape,
      points: region.points.map((point) => ({ x: point.x, y: point.y })),
      normalized: region.normalized.map((point) => ({ x: point.x, y: point.y })),
    })),
    resolutions: record.resolutions.map((entry) => ({
      regionA: entry.regionA,
      regionB: entry.regionB,
      winner: entry.winner,
    })),
    geometry_sha256: record.geometrySha256,
    edited_by_member_id: decider(record.editedBy),
  });
  const createOnly = (isCreate: boolean, id: string) => {
    if (!isCreate) throw new WriteError('invalid', id, 'This analysis record is never updated');
  };

  const affected: RpcChangeSet['affected'] = {
    participants: [],
    sessions: [],
    conditions: [],
    conditionsOfSessions: [],
    recordings: [],
    questionnaires: [],
    tasks: [],
    pageTurnCodings: [],
    h3Decisions: [],
    stimulusEditions: [],
    referenceImages: [],
    spreadSegments: [],
    analysisRuns: [],
    analysisSourceFiles: [],
    analysisAoiVersions: [],
    analysisLabelAssignments: [],
    analysisReferenceConfirmations: [],
    analysisCoordinateVerifications: [],
    analysisSectionReviews: [],
    analysisSessionChoices: [],
    analysisExports: [],
    aoiSets: [],
    spreadDecisions: [],
    editionStructures: [],
    integrityDecisions: [],
  };

  const rpcOperations = operations.map((operation): RpcOperation => {
    if (operation.kind === 'archive') {
      affected.recordings.push(ref(operation.id));
      return {
        entity: 'recording',
        kind: 'archive',
        id: ref(operation.id),
        version: operation.expectedVersion,
      };
    }

    const isCreate = operation.kind === 'create';
    const createdId = createdIds[operation.record.id] ?? '';
    const target: { kind: 'create' | 'update'; id: string; version?: number } = isCreate
      ? { kind: 'create', id: createdId }
      : { kind: 'update', id: ref(operation.record.id), version: operation.expectedVersion };

    switch (operation.entity) {
      case 'participant': {
        const values: Record<string, unknown> = participantValues(operation.record);
        if (!isCreate) values.archived = operation.record.archivedOn !== null;
        affected.participants.push(target.id);
        return { entity: 'participant', ...target, values };
      }
      case 'session': {
        const values: Record<string, unknown> = sessionValues(operation.record);
        if (isCreate) {
          values.participant_id = ref(operation.record.childId);
          values.sequence_number = operation.record.sequence;
        }
        affected.sessions.push(target.id);
        return { entity: 'session', ...target, values };
      }
      case 'condition': {
        if (isCreate) {
          // תנאי חדש קיים במסד רק כחלק ממפגש חדש באותה אצווה.
          if (!createdSessions.has(operation.record.sessionId)) {
            throw new WriteError('invalid', null, 'A condition can only be new with its session');
          }
          const sessionId = ref(operation.record.sessionId);
          affected.conditionsOfSessions.push(sessionId);
          return {
            entity: 'condition',
            kind: 'initialize',
            values: {
              session_id: sessionId,
              condition_type: operation.record.type,
              ...conditionValues(operation.record),
            },
          };
        }
        affected.conditions.push(target.id);
        return { entity: 'condition', ...target, values: conditionValues(operation.record) };
      }
      case 'recording': {
        // התנאי נשלח תמיד: בעדכון הוא הסיווג הידני (מיגרציה 0007). המפגש ומועד
        // ההתחלה נקבעים ביצירה בלבד.
        const values: Record<string, unknown> = {
          ...recordingValues(operation.record),
          condition_id: optionalRef(operation.record.conditionId),
        };
        if (isCreate) {
          values.session_id = ref(operation.record.sessionId);
          values.recorded_at = operation.record.recordedAt;
        }
        affected.recordings.push(target.id);
        return { entity: 'recording', ...target, values };
      }
      case 'questionnaire': {
        const values: Record<string, unknown> = questionnaireValues(operation.record);
        if (isCreate) {
          values.participant_id = ref(operation.record.childId);
          values.session_id = optionalRef(operation.record.sessionId);
          values.questionnaire_type = operation.record.type;
        }
        affected.questionnaires.push(target.id);
        return { entity: 'questionnaire', ...target, values };
      }
      case 'task': {
        affected.tasks.push(target.id);
        return { entity: 'task', ...target, values: taskValues(operation.record) };
      }
      case 'pageTurnCoding': {
        const values: Record<string, unknown> = pageTurnCodingValues(operation.record);
        if (isCreate) {
          values.condition_id = ref(operation.record.conditionId);
          values.coding_version = operation.record.codingVersion;
        } else {
          values.archived = operation.record.archivedOn !== null;
        }
        affected.pageTurnCodings.push(target.id);
        return { entity: 'page_turn_coding', ...target, values };
      }
      case 'h3Decision': {
        const values: Record<string, unknown> = h3DecisionValues(operation.record);
        if (isCreate) {
          values.participant_id = ref(operation.record.childId);
        } else {
          values.archived = operation.record.archivedOn !== null;
        }
        affected.h3Decisions.push(target.id);
        return { entity: 'h3_decision', ...target, values };
      }
      case 'stimulusEdition': {
        const values: Record<string, unknown> = isCreate
          ? stimulusEditionValues(operation.record)
          : { archived: operation.record.archivedOn !== null };
        affected.stimulusEditions.push(target.id);
        return { entity: 'stimulus_edition', ...target, values };
      }
      case 'referenceImage': {
        if (!isCreate) {
          throw new WriteError('invalid', operation.record.id, 'A reference image is never updated');
        }
        affected.referenceImages.push(target.id);
        return { entity: 'reference_image', ...target, values: referenceImageValues(operation.record) };
      }
      case 'spreadSegment': {
        const values: Record<string, unknown> = spreadSegmentValues(operation.record);
        if (isCreate) {
          values.recording_id = ref(operation.record.recordingId);
        } else {
          values.archived = operation.record.archivedOn !== null;
        }
        affected.spreadSegments.push(target.id);
        return { entity: 'spread_segment', ...target, values };
      }
      case 'spreadDecision': {
        // נוצרת בלבד. מועד ההחלטה נקבע בשרת, והמסד דוחה מחליט/ה שאינו/ה המשתמש/ת המחובר/ת.
        const { record } = operation;
        const decider = researcher(record.decidedBy);
        if (decider === null) throw new WriteError('unknown_reference', null, 'A decision without a member');
        affected.spreadDecisions.push(target.id);
        return {
          entity: 'spread_decision',
          ...target,
          values: {
            condition_id: ref(record.conditionId),
            edition_id: ref(record.editionId),
            sequence_position: record.sequence,
            revision: record.revision,
            decision: record.decision,
            reason_code: record.reason,
            decided_by_member_id: decider,
          },
        };
      }
      case 'editionStructure': {
        // נוצר בלבד, בידי מנהל/ת מחקר: המסד בודק את התפקיד ואת כל הכללים.
        const { record } = operation;
        const decider = researcher(record.decidedBy);
        if (decider === null) throw new WriteError('unknown_reference', null, 'A structure without a member');
        affected.editionStructures.push(target.id);
        return {
          entity: 'edition_structure',
          ...target,
          values: {
            edition_id: ref(record.editionId),
            revision: record.revision,
            entries: record.entries.map((entry) => ({
              sequence: entry.sequence,
              role: entry.role,
              research_number: entry.researchNumber,
              is_expected: entry.isExpected,
            })),
            decided_by_member_id: decider,
          },
        };
      }
      case 'integrityDecision': {
        const { record } = operation;
        const decider = researcher(record.decidedBy);
        if (decider === null) throw new WriteError('unknown_reference', null, 'A decision without a member');
        affected.integrityDecisions.push(target.id);
        return {
          entity: 'integrity_decision',
          ...target,
          values: {
            finding_type: record.findingType,
            subject_sha256: record.subjectSha256,
            evidence_sha256: record.evidenceSha256,
            condition_id: record.conditionId === null ? null : ref(record.conditionId),
            recording_id: record.recordingId === null ? null : ref(record.recordingId),
            run_id: record.runId === null ? null : ref(record.runId),
            revision: record.revision,
            resolution: record.resolution,
            reason_code: record.reason,
            decided_by_member_id: decider,
          },
        };
      }
      case 'analysisRun': {
        const values: Record<string, unknown> = analysisRunValues(operation.record);
        if (isCreate) {
          values.code = operation.record.code;
          values.measurement_source = operation.record.measurementSource;
        } else {
          values.archived = operation.record.archivedOn !== null;
        }
        affected.analysisRuns.push(target.id);
        return { entity: 'analysis_run', ...target, values };
      }
      case 'analysisSourceFile': {
        createOnly(isCreate, operation.record.id);
        affected.analysisSourceFiles.push(target.id);
        return {
          entity: 'analysis_source_file',
          ...target,
          values: analysisSourceFileValues(operation.record),
        };
      }
      case 'analysisAoiVersion': {
        createOnly(isCreate, operation.record.id);
        affected.analysisAoiVersions.push(target.id);
        return {
          entity: 'analysis_aoi_version',
          ...target,
          values: analysisAoiVersionValues(operation.record),
        };
      }
      case 'analysisLabelAssignment': {
        const values: Record<string, unknown> = {
          assignment: operation.record.assignment,
          decided_by_member_id: decider(operation.record.decidedBy),
        };
        if (isCreate) {
          values.run_id = ref(operation.record.runId);
          values.label_kind = operation.record.kind;
          values.label_sha256 = operation.record.labelSha256;
        }
        affected.analysisLabelAssignments.push(target.id);
        return { entity: 'analysis_label_assignment', ...target, values };
      }
      case 'analysisReferenceConfirmation': {
        const values: Record<string, unknown> = analysisReferenceConfirmationValues(operation.record);
        if (isCreate) {
          values.run_id = ref(operation.record.runId);
          values.group_sha256 = operation.record.groupSha256;
        }
        affected.analysisReferenceConfirmations.push(target.id);
        return { entity: 'analysis_reference_confirmation', ...target, values };
      }
      case 'analysisCoordinateVerification': {
        const record = operation.record;
        // עדכון הוא ביטול בלבד; שאר השדות אינם נשלחים שוב. המועדים נקבעים בשרת.
        const values: Record<string, unknown> = isCreate
          ? analysisCoordinateVerificationValues(record)
          : { withdrawn_by_member_id: record.withdrawnBy === null ? null : decider(record.withdrawnBy) };
        affected.analysisCoordinateVerifications.push(target.id);
        return { entity: 'analysis_coordinate_verification', ...target, values };
      }
      case 'analysisSectionReview': {
        const values: Record<string, unknown> = analysisSectionReviewValues(operation.record);
        if (isCreate) {
          values.run_id = ref(operation.record.runId);
          values.section_sha256 = operation.record.sectionSha256;
          values.logical_sha256 = operation.record.logicalSha256;
          values.origin = operation.record.origin;
          values.group_sha256 = operation.record.groupSha256;
          values.recording_id = ref(operation.record.recordingId);
          values.measurement_source = operation.record.local === null ? 'pupil_aoi' : 'local_aoi';
        }
        affected.analysisSectionReviews.push(target.id);
        return { entity: 'analysis_section_review', ...target, values };
      }
      case 'analysisSessionChoice': {
        const values: Record<string, unknown> = {
          session_id: optionalRef(operation.record.sessionId),
          decided_by_member_id: decider(operation.record.decidedBy),
        };
        if (isCreate) {
          values.run_id = ref(operation.record.runId);
          values.participant_id = ref(operation.record.childId);
        }
        affected.analysisSessionChoices.push(target.id);
        return { entity: 'analysis_session_choice', ...target, values };
      }
      case 'analysisExport': {
        createOnly(isCreate, operation.record.id);
        affected.analysisExports.push(target.id);
        return { entity: 'analysis_export', ...target, values: analysisExportValues(operation.record) };
      }
      case 'aoiSet': {
        const record = operation.record;
        const values: Record<string, unknown> = aoiGeometryValues(record);
        if (isCreate) {
          values.reference_image_id = ref(record.referenceImageId);
          values.version_number = record.versionNumber;
          values.image_sha256 = record.imageSha256;
          values.image_width_px = record.imageWidthPx;
          values.image_height_px = record.imageHeightPx;
          values.based_on_set_id = optionalRef(record.basedOnSetId);
          values.created_by_member_id = decider(record.createdBy);
        } else {
          values.status = record.status;
          values.reviewed_by_member_id = researcher(record.reviewedBy);
          values.approved_by_member_id = researcher(record.approvedBy);
          values.superseded_by_set_id = optionalRef(record.supersededBySetId);
          values.archived = record.archivedOn !== null;
        }
        affected.aoiSets.push(target.id);
        return { entity: 'aoi_set', ...target, values };
      }
    }
  });

  return {
    operations: rpcOperations,
    createdIds,
    affected: {
      ...affected,
      conditionsOfSessions: [...new Set(affected.conditionsOfSessions)],
    },
  };
}

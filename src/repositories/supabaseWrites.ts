import type {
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
 * `stimulus_edition`, `reference_image` ו-`spread_segment` (מיגרציה 0011); שאר השמות
 * זהים לשמות במודל.
 */
export type RpcEntity =
  | Exclude<
      WriteOperation['entity'],
      'pageTurnCoding' | 'h3Decision' | 'stimulusEdition' | 'referenceImage' | 'spreadSegment'
    >
  | 'page_turn_coding'
  | 'h3_decision'
  | 'stimulus_edition'
  | 'reference_image'
  | 'spread_segment';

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

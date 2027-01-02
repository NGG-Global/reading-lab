import type {
  DatasetChanges,
  ExperimentalCondition,
  Participant,
  Questionnaire,
  Recording,
  RecordHistory,
  RecordHistoryEntry,
  ResearchTask,
  SaveReceipt,
  Session,
  Story,
  StudyDataset,
  StudySnapshot,
  WriteEntity,
  WriteOperation,
} from '../models';
import { aoiSetUniquenessViolation, checkAoiSetWrite } from './aoiSetRules';
import { checkAnalysisWrites, reviewHistoryOf } from './analysisRules';
import { checkEditionStructureWrite } from '../services/editionStructure';
import { checkIntegrityDecisionWrite } from '../services/integrityDecisions';
import { checkSpreadDecisionWrite } from '../services/spreadDecisions';
import { applyDatasetChanges } from './applyChanges';
import type {
  LocalStudyRepository,
  SessionScopedStudyRepository,
  Unsubscribe,
} from './StudyRepository';
import { WriteError } from './WriteError';

const LIST_OF = {
  participant: 'participants',
  session: 'sessions',
  condition: 'conditions',
  recording: 'recordings',
  questionnaire: 'questionnaires',
  task: 'tasks',
  pageTurnCoding: 'pageTurnCodings',
  h3Decision: 'h3Decisions',
  stimulusEdition: 'stimulusEditions',
  referenceImage: 'referenceImages',
  spreadSegment: 'spreadSegments',
  analysisRun: 'analysisRuns',
  analysisSourceFile: 'analysisSourceFiles',
  analysisLabelAssignment: 'analysisLabelAssignments',
  analysisReferenceConfirmation: 'analysisReferenceConfirmations',
  analysisCoordinateVerification: 'analysisCoordinateVerifications',
  analysisAoiVersion: 'analysisAoiVersions',
  analysisSectionReview: 'analysisSectionReviews',
  analysisSessionChoice: 'analysisSessionChoices',
  analysisExport: 'analysisExports',
  aoiSet: 'aoiSets',
  spreadDecision: 'spreadDecisions',
  editionStructure: 'editionStructures',
  integrityDecision: 'integrityDecisions',
} as const satisfies Record<WriteEntity, keyof DatasetChanges & keyof StudyDataset>;

/** רשומות שנוצרות בלבד, כמו במסד הנתונים (מיגרציה 0012). */
const IMMUTABLE_ENTITIES: ReadonlySet<WriteEntity> = new Set([
  'analysisSourceFile',
  'analysisAoiVersion',
  'analysisExport',
  'spreadDecision',
  'editionStructure',
  'integrityDecision',
]);

/** שמות השדות שערכם השתנה בין שתי גרסאות של רשומה (ללא הערכים עצמם). */
function changedFields(before: object | undefined, after: object): string[] {
  if (!before) return [];
  const previous = before as Record<string, unknown>;
  const next = after as Record<string, unknown>;
  const keys = new Set([...Object.keys(previous), ...Object.keys(next)]);
  return [...keys].filter(
    (key) => key !== 'id' && JSON.stringify(previous[key]) !== JSON.stringify(next[key]),
  );
}

function recordIds(dataset: StudyDataset): string[] {
  return [
    ...dataset.participants,
    ...dataset.sessions,
    ...dataset.conditions,
    ...dataset.recordings,
    ...dataset.questionnaires,
    ...dataset.tasks,
    ...dataset.pageTurnCodings,
    ...dataset.h3Decisions,
    ...dataset.stimulusEditions,
    ...dataset.referenceImages,
    ...dataset.spreadSegments,
    ...dataset.analysisRuns,
    ...dataset.analysisSourceFiles,
    ...dataset.analysisLabelAssignments,
    ...dataset.analysisReferenceConfirmations,
    ...dataset.analysisCoordinateVerifications,
    ...dataset.analysisAoiVersions,
    ...dataset.analysisSectionReviews,
    ...dataset.analysisSessionChoices,
    ...dataset.analysisExports,
    ...dataset.aoiSets,
    ...(dataset.spreadDecisions ?? []),
    ...(dataset.editionStructures ?? []),
    ...(dataset.integrityDecisions ?? []),
  ].map((record) => record.id);
}

/**
 * מימוש בזיכרון בלבד.
 *
 * הנתונים אינם נשמרים ב-localStorage, ב-IndexedDB או בכל אמצעי אחסון אחר,
 * ונמחקים עם רענון העמוד. כל קריאה מחזירה עותק, כך ששינוי בצד התצוגה
 * אינו משפיע על המקור.
 *
 * לכל רשומה גרסה, כמו במסד הנתונים: `save` מעדכן רשומה רק בגרסה שעליה התבסס
 * השינוי, ושומר את כל הפעולות או אף אחת מהן.
 */
export class InMemoryStudyRepository implements LocalStudyRepository, SessionScopedStudyRepository {
  readonly storage = 'local' as const;
  private dataset: StudyDataset | null;
  private versions = new Map<string, number>();
  /** היסטוריית השינויים מאז שנטענו הנתונים. בזיכרון בלבד. */
  private history = new Map<string, RecordHistoryEntry[]>();
  private syncedAt = new Date().toISOString();
  private readonly listeners = new Set<() => void>();

  constructor(initialDataset: StudyDataset | null = null) {
    this.dataset = initialDataset ? structuredClone(initialDataset) : null;
    this.bumpVersions();
  }

  getSnapshot(): Promise<StudySnapshot | null> {
    if (!this.dataset) return Promise.resolve(null);
    return Promise.resolve({
      dataset: structuredClone(this.dataset),
      versions: Object.fromEntries(this.versions),
      researcherCodes: null,
      syncedAt: this.syncedAt,
    });
  }

  getDataset(): Promise<StudyDataset | null> {
    return Promise.resolve(this.dataset ? structuredClone(this.dataset) : null);
  }

  listStories(): Promise<Story[]> {
    return Promise.resolve(structuredClone(this.dataset?.stories ?? []));
  }

  listParticipants(): Promise<Participant[]> {
    return Promise.resolve(structuredClone(this.dataset?.participants ?? []));
  }

  listSessions(): Promise<Session[]> {
    return Promise.resolve(structuredClone(this.dataset?.sessions ?? []));
  }

  listConditions(): Promise<ExperimentalCondition[]> {
    return Promise.resolve(structuredClone(this.dataset?.conditions ?? []));
  }

  listRecordings(): Promise<Recording[]> {
    return Promise.resolve(structuredClone(this.dataset?.recordings ?? []));
  }

  listQuestionnaires(): Promise<Questionnaire[]> {
    return Promise.resolve(structuredClone(this.dataset?.questionnaires ?? []));
  }

  listTasks(): Promise<ResearchTask[]> {
    return Promise.resolve(structuredClone(this.dataset?.tasks ?? []));
  }

  /** אין מקור חיצוני: הרענון מודיע למאזינים בלבד. */
  refresh(): Promise<void> {
    this.syncedAt = new Date().toISOString();
    this.notify();
    return Promise.resolve();
  }

  save(operations: readonly WriteOperation[]): Promise<SaveReceipt> {
    const dataset = this.dataset;
    if (!dataset) return Promise.reject(new WriteError('not_found', null, 'No dataset is loaded.'));

    // כל הפעולות נבדקות לפני שמשהו משתנה: הכול או כלום.
    const existing = new Set(recordIds(dataset));
    const changes: DatasetChanges = { removedRecordingIds: [] };
    for (const operation of operations) {
      if (operation.kind === 'create') {
        if (existing.has(operation.record.id)) {
          return Promise.reject(new WriteError('duplicate', operation.record.id));
        }
        existing.add(operation.record.id);
      } else {
        // גרסה של תמונת ייחוס אינה משתנה לאחר השמירה, כמו במסד הנתונים (מיגרציה 0011).
        if (operation.kind === 'update' && operation.entity === 'referenceImage') {
          return Promise.reject(new WriteError('invalid', operation.record.id));
        }
        // קובץ מקור רשום, גרסת AOI ורישום ייצוא אינם משתנים (מיגרציה 0012).
        if (operation.kind === 'update' && IMMUTABLE_ENTITIES.has(operation.entity)) {
          return Promise.reject(new WriteError('forbidden', operation.record.id));
        }
        const id = operation.kind === 'archive' ? operation.id : operation.record.id;
        const current = this.versions.get(id);
        if (current === undefined || !existing.has(id)) {
          return Promise.reject(new WriteError('not_found', id));
        }
        if (current !== operation.expectedVersion) {
          return Promise.reject(new WriteError('conflict', id));
        }
      }
      // גרסאות AOI: אותם כללים כמו במסד הנתונים (מיגרציה 0013).
      if (operation.kind !== 'archive' && operation.entity === 'aoiSet') {
        const record = operation.record;
        const siblings = dataset.aoiSets.filter((set) => set.referenceImageId === record.referenceImageId);
        const violation = checkAoiSetWrite(
          dataset.aoiSets.find((set) => set.id === record.id),
          record,
          dataset.referenceImages.find((image) => image.id === record.referenceImageId),
          siblings,
        );
        if (violation !== null) return Promise.reject(new WriteError(violation, record.id));
      }
      // החלטות כפולה: הגרסה הבאה בלבד, כמו במסד הנתונים (מיגרציה 0020).
      if (operation.kind === 'create' && operation.entity === 'spreadDecision') {
        const violation = checkSpreadDecisionWrite(dataset, operation.record);
        if (violation !== null) return Promise.reject(new WriteError(violation, operation.record.id));
      }
      // מבנה מחקרי והחלטות תקינות: כמו במסד הנתונים (מיגרציה 0021).
      if (operation.kind === 'create' && operation.entity === 'editionStructure') {
        const violation = checkEditionStructureWrite(dataset, operation.record);
        if (violation !== null) return Promise.reject(new WriteError(violation, operation.record.id));
      }
      if (operation.kind === 'create' && operation.entity === 'integrityDecision') {
        const violation = checkIntegrityDecisionWrite(dataset, operation.record);
        if (violation !== null) return Promise.reject(new WriteError(violation, operation.record.id));
      }
      if (operation.kind === 'archive') {
        changes.removedRecordingIds?.push(operation.id);
      } else {
        const key = LIST_OF[operation.entity];
        (changes[key] as { id: string }[] | undefined) ??= [];
        (changes[key] as { id: string }[]).push(structuredClone(operation.record));
      }
    }

    const next = applyDatasetChanges(dataset, changes);
    // מקור המדידה, האימותים והאישורים המקומיים: כמו במסד הנתונים (מיגרציה 0014).
    const analysisViolation = checkAnalysisWrites(dataset, next, operations);
    if (analysisViolation !== null) {
      return Promise.reject(new WriteError(analysisViolation.reason, analysisViolation.id));
    }
    next.analysisReviewHistory = [
      ...dataset.analysisReviewHistory,
      ...reviewHistoryOf(dataset, operations, this.versions, new Date().toISOString()),
    ];
    const conflictingImage = aoiSetUniquenessViolation(next.aoiSets);
    if (conflictingImage !== null) return Promise.reject(new WriteError('invalid', conflictingImage));
    this.dataset = next;
    this.recordHistory(dataset, operations);
    for (const operation of operations) {
      if (operation.kind === 'archive') {
        this.versions.delete(operation.id);
      } else {
        const id = operation.record.id;
        this.versions.set(id, (this.versions.get(id) ?? 0) + 1);
      }
    }
    this.notify();
    const createdIds: Record<string, string> = {};
    for (const operation of operations) {
      if (operation.kind === 'create') createdIds[operation.record.id] = operation.record.id;
    }
    return Promise.resolve({ createdIds });
  }

  replaceDataset(dataset: StudyDataset): Promise<void> {
    this.dataset = structuredClone(dataset);
    this.history.clear();
    this.bumpVersions();
    this.notify();
    return Promise.resolve();
  }

  applyChanges(changes: DatasetChanges): Promise<void> {
    if (!this.dataset) {
      return Promise.reject(new Error('No dataset is loaded.'));
    }
    this.dataset = applyDatasetChanges(this.dataset, structuredClone(changes));
    this.bumpVersions();
    this.notify();
    return Promise.resolve();
  }

  clear(): Promise<void> {
    this.dataset = null;
    this.history.clear();
    this.bumpVersions();
    this.notify();
    return Promise.resolve();
  }

  /** משחרר את הנתונים ואת המאזינים, בלי להודיע להם (הרכיבים שהאזינו כבר אינם מוצגים). */
  dispose(): void {
    this.dataset = null;
    this.versions.clear();
    this.history.clear();
    this.listeners.clear();
  }

  getRecordHistory(_entity: WriteEntity, id: string): Promise<RecordHistory> {
    const entries = this.history.get(id) ?? [];
    return Promise.resolve({
      status: 'available',
      source: 'session',
      entries: structuredClone([...entries].reverse()),
    });
  }

  /** רושם את השינויים שנשמרו. בהדגמה אין זהות משתמש, ולכן המבצע/ת אינו/ה ידוע/ה. */
  private recordHistory(before: StudyDataset, operations: readonly WriteOperation[]): void {
    const at = new Date().toISOString();
    for (const operation of operations) {
      const id = operation.kind === 'archive' ? operation.id : operation.record.id;
      const version = (this.versions.get(id) ?? 0) + 1;
      let entry: RecordHistoryEntry;
      if (operation.kind === 'archive') {
        entry = { at, action: 'archive', fields: [], actor: null, version };
      } else if (operation.kind === 'create') {
        entry = { at, action: 'insert', fields: [], actor: null, version };
      } else {
        const previous = (before[LIST_OF[operation.entity]] as readonly { id: string }[]).find(
          (record) => record.id === id,
        );
        entry = {
          at,
          action: 'update',
          fields: changedFields(previous, operation.record),
          actor: null,
          version,
        };
      }
      this.history.set(id, [...(this.history.get(id) ?? []), entry]);
    }
  }

  subscribe(listener: () => void): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * לאחר החלפה כוללת של הנתונים כל רשומה מקבלת גרסה חדשה, כך שטופס שנפתח על
   * המצב הקודם לא ידרוס את המצב החדש בשקט.
   */
  private bumpVersions(): void {
    const next = new Map<string, number>();
    for (const id of this.dataset ? recordIds(this.dataset) : []) {
      next.set(id, (this.versions.get(id) ?? 0) + 1);
    }
    this.versions = next;
    this.syncedAt = new Date().toISOString();
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}

import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type {
  AccessErrorCode,
  ExperimentalCondition,
  IsoDate,
  Participant,
  Questionnaire,
  Recording,
  RecordHistory,
  ResearchTask,
  SaveReceipt,
  Session,
  Story,
  StudyDataset,
  StudyRole,
  StudySnapshot,
  WriteEntity,
  WriteOperation,
} from '../models';
import { toIsoDate } from '../utils/dates';
import {
  AccessError,
  classifyDataApiError,
  toAccessError,
  type DataApiErrorLike,
} from './AccessError';
import type { SessionScopedStudyRepository, Unsubscribe } from './StudyRepository';
import {
  AUDIT_COLUMNS,
  auditRow,
  COLUMNS,
  ENTITY_TABLES,
  mapStudyRows,
  memberUserRow,
  toHistoryFields,
  membershipCheckRow,
  parseRows,
  studyRow,
  WRITABLE_TABLES,
  type MappedStudy,
  type WritableTable,
} from './supabaseRows';
import { buildRpcChangeSet, type RpcChangeSet } from './supabaseWrites';
import { WriteError } from './WriteError';

/** גודל עמוד בקריאת טבלה. השרת עשוי להגביל לפחות; הקריאה ממשיכה עד עמוד ריק. */
export const PAGE_SIZE = 1000;
/** גבול בטיחות לטבלה אחת, כדי שתקלה בשרת לא תגרום ללולאה אינסופית. */
const MAX_ROWS_PER_TABLE = 200_000;
/** מעבר למספר זה של רשומות שהשתנו, הנתונים נקראים מחדש במלואם ולא לפי מזהים. */
export const TARGETED_REFRESH_LIMIT = 150;
/** מספר המזהים בבקשה אחת של קריאה לפי מזהים (אורך הכתובת מוגבל). */
const IDS_PER_REQUEST = 50;
/** מספר הרשומות המרבי בהיסטוריה של רשומה אחת. */
export const HISTORY_LIMIT = 50;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** שם הפונקציה במסד (מיגרציה 0004). */
export const SAVE_FUNCTION = 'save_study_changes';

/** ההרשאה שבמסגרתה נוצר המאגר. */
export interface StudyAccessScope {
  studyId: string;
  membershipId: string;
  role: StudyRole;
}

/** סיבות שבגללן יש לסיים את הגישה ולמחוק את הנתונים מהזיכרון. */
export type AccessLostReason = Extract<AccessErrorCode, 'session_expired' | 'access_revoked'>;

interface PageResult {
  data: unknown;
  error: DataApiErrorLike | null;
  status: number;
}

type PageQuery = (afterId: string | null, pageSize: number) => PromiseLike<PageResult>;

const idOnly = z.looseObject({ id: z.string().min(1) });

/** השורות הגולמיות של מחקר אחד, לפי טבלה ומזהה. */
interface RowCache {
  study: z.output<typeof studyRow>;
  members: unknown[];
  stories: unknown[];
  tables: Record<WritableTable, Map<string, unknown>>;
  /** הטבלה `spread_decisions` קיימת במסד (מיגרציה 0020). */
  hasSpreadDecisions: boolean;
  /** הטבלאות של שלב 21B קיימות במסד (מיגרציה 0021). */
  hasIntegrityRecords: boolean;
}

/**
 * קורא את כל שורות הטבלה בעימוד לפי מפתח (keyset): בכל עמוד השורות שמזהה שלהן גדול
 * מהמזהה האחרון שנקרא. כך הקריאה אינה נקטעת בשקט בגבול השורות של השרת, ואינה
 * מכפילה שורות כשנוספות רשומות בזמן הקריאה.
 */
export async function fetchAllRows(table: string, query: PageQuery): Promise<unknown[]> {
  const rows: unknown[] = [];
  let afterId: string | null = null;
  for (;;) {
    const { data, error, status } = await query(afterId, PAGE_SIZE);
    if (error) throw classifyDataApiError(error, status);
    const page = parseRows(idOnly, data, table);
    const last = page.at(-1);
    if (!last) return rows;
    if (afterId !== null && last.id <= afterId) {
      throw new AccessError('unexpected', `Pagination did not advance in ${table}`);
    }
    rows.push(...page);
    if (rows.length > MAX_ROWS_PER_TABLE) {
      throw new AccessError('unexpected', `Too many rows in ${table}`);
    }
    afterId = last.id;
  }
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

/**
 * מסווג שגיאה של פונקציית השמירה. הקוד בלבד נבדק; הודעת השרת אינה מוצגת ואינה נשמרת.
 * הפונקציה במסד מחזירה RLC01 בהתנגשות גרסאות ו-RLN01 לרשומה שאינה במחקר.
 */
export function classifySaveError(error: DataApiErrorLike, status: number): WriteError {
  const code = error.code ?? '';
  if (status === 401 || /^PGRST30\d$/.test(code)) return new WriteError('access_lost');
  if (code === 'RLC01') return new WriteError('conflict', recordIdOf(error));
  if (code === 'RLN01') return new WriteError('not_found', recordIdOf(error));
  if (code === '42501' || status === 403) return new WriteError('forbidden');
  if (code === '23505') return new WriteError('duplicate');
  // הפונקציה אינה קיימת: מיגרציה 0004 לא הורצה.
  if (code === 'PGRST202' || (status === 404 && code.startsWith('PGRST'))) {
    return new WriteError('server_outdated');
  }
  if (/^(23\d{3}|22\d{3}|P0001)$/.test(code)) return new WriteError('invalid');
  if (status === 0 || status === 502 || status === 503 || status === 504) {
    return new WriteError('network');
  }
  return new WriteError('failed', null, `Save failed ${String(status)} ${code}`.trim());
}

/** מזהה הרשומה מתוך פרטי השגיאה (`entity:uuid`), ללא ערכים אחרים. */
function recordIdOf(error: DataApiErrorLike): string | null {
  const details = (error as { details?: unknown }).details;
  if (typeof details !== 'string') return null;
  const match = /^[a-z_]+:([0-9a-f-]{36})$/.exec(details);
  return match?.[1] ?? null;
}

/**
 * מאגר נתוני המחקר המשותפים מעל Supabase.
 *
 * - כל הבקשות עוברות דרך Row Level Security עם ההתחברות של המשתמש. המאגר אינו
 *   מחזיק מפתח מועדף ואינו עוקף את ההרשאות; התפקיד נקבע במסד ואינו נשלח ממנו.
 * - קריאה: כל הטבלאות של המחקר המורשה בלבד (`study_id`), בעימוד. לפני כל טעינה מלאה
 *   ולפני כל שמירה נבדק שהחברות עדיין פעילה ושהתפקיד לא השתנה; אם לא – או אם
 *   ההתחברות פגה – מופעל `onAccessLost`, והאפליקציה מוחקת את הנתונים מהזיכרון.
 * - כתיבה: פעולות פרטניות (יצירה, עדכון בגרסה ידועה, העברה לארכיון) של פעולת משתמש
 *   אחת נשלחות לפונקציה `save_study_changes`, שמבצעת אותן בטרנזקציה אחת. עדכון של
 *   רשומה שגרסתה השתנתה נדחה (`conflict`). אין מחיקה ואין החלפה של כלל הנתונים.
 * - לאחר שמירה נקראות מחדש הרשומות שהשתנו בלבד.
 * - הנתונים מוחזקים בזיכרון בלבד ונמחקים ב-`dispose`. תקלה אינה גורמת לטעינת
 *   נתוני הדגמה במקומם.
 */
export class SupabaseStudyRepository implements SessionScopedStudyRepository {
  readonly storage = 'shared' as const;
  private readonly client: SupabaseClient;
  private readonly scope: StudyAccessScope;
  private readonly onAccessLost: (reason: AccessLostReason) => void;
  private readonly today: () => IsoDate;
  private readonly newId: () => string;
  private readonly listeners = new Set<() => void>();
  private disposed = false;
  private cache: RowCache | null = null;
  private mapped: MappedStudy | null = null;
  private syncedAt: string | null = null;
  /** טעינה ושמירה אינן חופפות, כדי שקריאה ישנה לא תדרוס תוצאה של שמירה. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    client: SupabaseClient,
    scope: StudyAccessScope,
    onAccessLost: (reason: AccessLostReason) => void,
    options: { today?: () => IsoDate; newId?: () => string } = {},
  ) {
    this.client = client;
    this.scope = scope;
    this.onAccessLost = onAccessLost;
    this.today = options.today ?? (() => toIsoDate(new Date()));
    this.newId = options.newId ?? (() => crypto.randomUUID());
  }

  async getSnapshot(): Promise<StudySnapshot> {
    this.assertActive();
    if (!this.mapped) await this.serial(() => this.loadIfMissing());
    return this.currentSnapshot();
  }

  async getDataset(): Promise<StudyDataset> {
    return (await this.getSnapshot()).dataset;
  }

  async listStories(): Promise<Story[]> {
    return (await this.getDataset()).stories;
  }

  async listParticipants(): Promise<Participant[]> {
    return (await this.getDataset()).participants;
  }

  async listSessions(): Promise<Session[]> {
    return (await this.getDataset()).sessions;
  }

  async listConditions(): Promise<ExperimentalCondition[]> {
    return (await this.getDataset()).conditions;
  }

  async listRecordings(): Promise<Recording[]> {
    return (await this.getDataset()).recordings;
  }

  async listQuestionnaires(): Promise<Questionnaire[]> {
    return (await this.getDataset()).questionnaires;
  }

  async listTasks(): Promise<ResearchTask[]> {
    return (await this.getDataset()).tasks;
  }

  async refresh(): Promise<void> {
    this.assertActive();
    await this.serial(() => this.withAccessHandling(() => this.loadAll()));
    this.notify();
  }

  async save(operations: readonly WriteOperation[]): Promise<SaveReceipt> {
    this.assertActive();
    if (operations.length === 0) return { createdIds: {} };
    try {
      return await this.serial(() => this.saveNow(operations));
    } finally {
      // גם לאחר כישלון: בהתנגשות נטענה הגרסה העדכנית של הנתונים.
      this.notify();
    }
  }

  /**
   * היסטוריית השינויים מיומן הביקורת. מדיניות ה-RLS מתירה למנהלי מחקר בלבד לקרוא
   * את היומן, ולכן לתפקידים אחרים לא נשלחת בקשה כלל. היומן שומר שמות עמודות בלבד.
   */
  async getRecordHistory(entity: WriteEntity, id: string): Promise<RecordHistory> {
    this.assertActive();
    if (this.scope.role !== 'admin') return { status: 'restricted' };
    if (!UUID_PATTERN.test(id)) return { status: 'available', source: 'audit_log', entries: [] };
    return this.withAccessHandling(async () => {
      const { studyId } = this.scope;
      const [log, members] = await Promise.all([
        this.client
          .from('audit_log')
          .select(AUDIT_COLUMNS)
          .eq('study_id', studyId)
          .eq('entity_type', ENTITY_TABLES[entity])
          .eq('record_id', id)
          .order('occurred_at', { ascending: false })
          .limit(HISTORY_LIMIT),
        this.client.from('study_members').select('user_id, researcher_code').eq('study_id', studyId),
      ]);
      if (log.error) throw classifyDataApiError(log.error, log.status);
      if (members.error) throw classifyDataApiError(members.error, members.status);
      const codeByUser = new Map(
        parseRows(memberUserRow, members.data, 'study_members').map((member) => [
          member.user_id,
          member.researcher_code,
        ]),
      );
      const entries = parseRows(auditRow, log.data, 'audit_log')
        .filter((row) => row.action !== 'delete')
        .map((row) => ({
          at: row.occurred_at,
          action: row.action as Exclude<typeof row.action, 'delete'>,
          fields: row.action === 'update' ? toHistoryFields(entity, row.changed_columns) : [],
          actor: row.actor_id === null ? null : (codeByUser.get(row.actor_id) ?? null),
          version: row.record_version,
        }))
        .sort((a, b) => b.at.localeCompare(a.at));
      return { status: 'available' as const, source: 'audit_log' as const, entries };
    });
  }

  subscribe(listener: () => void): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.disposed = true;
    this.cache = null;
    this.mapped = null;
    this.listeners.clear();
  }

  // ---------------------------------------------------------------------------

  private assertActive(): void {
    if (this.disposed) throw new AccessError('session_expired', 'Repository was disposed');
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private currentSnapshot(): StudySnapshot {
    this.assertActive();
    const { mapped, syncedAt } = this;
    if (!mapped || syncedAt === null) throw new AccessError('unexpected', 'No data loaded');
    return {
      dataset: structuredClone(mapped.dataset),
      versions: { ...mapped.versions },
      researcherCodes: [...mapped.researcherCodes],
      syncedAt,
    };
  }

  private async loadIfMissing(): Promise<void> {
    if (this.mapped) return;
    await this.withAccessHandling(() => this.loadAll());
  }

  /** תקלה שמסיימת את הגישה מפעילה את `onAccessLost` (פעם אחת, כל עוד המאגר פעיל). */
  private async withAccessHandling<T>(task: () => Promise<T>): Promise<T> {
    try {
      const result = await task();
      // יציאה מהמערכת בזמן הבקשה: התוצאה אינה נמסרת.
      this.assertActive();
      return result;
    } catch (error) {
      const accessError = toAccessError(error);
      this.reportAccessLoss(accessError.code);
      throw accessError;
    }
  }

  private reportAccessLoss(code: AccessErrorCode): void {
    if (!this.disposed && (code === 'session_expired' || code === 'access_revoked')) {
      this.onAccessLost(code);
    }
  }

  /** החברות נקראת לפי מזהה; המדיניות מאפשרת למשתמש לראות את שורותיו גם כשהן מושעות. */
  private async verifyMembership(): Promise<void> {
    const { data, error, status } = await this.client
      .from('study_members')
      .select(COLUMNS.membershipCheck)
      .eq('id', this.scope.membershipId)
      .maybeSingle();
    if (error) throw classifyDataApiError(error, status);
    const [membership] = data === null ? [] : parseRows(membershipCheckRow, [data], 'study_members');
    if (membership?.status !== 'active' || membership.role !== this.scope.role) {
      throw new AccessError('access_revoked', 'Membership is no longer active or its role changed');
    }
  }

  private async loadAll(): Promise<void> {
    await this.verifyMembership();
    const { studyId } = this.scope;
    const studyResult = this.client
      .from('studies')
      .select(COLUMNS.studies)
      .eq('id', studyId)
      .maybeSingle();

    const table = (name: string, columns: string): Promise<unknown[]> =>
      fetchAllRows(name, (afterId, pageSize) => {
        const query = this.client.from(name).select(columns).eq('study_id', studyId);
        return (afterId === null ? query : query.gt('id', afterId))
          .order('id', { ascending: true })
          .limit(pageSize);
      });
    /** טבלה של מיגרציה שטרם הורצה: `null`, ושאר המחקר נטען. */
    const optionalTable = (name: string, columns: string): Promise<unknown[] | null> =>
      table(name, columns).catch((error: unknown) => {
        if (error instanceof AccessError && error.missingTable) return null;
        throw error;
      });

    const [
      study,
      members,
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
    ] = await Promise.all([
        studyResult,
        table('study_members', COLUMNS.studyMembers),
        table('stories', COLUMNS.stories),
        table('participants', COLUMNS.participants),
        table('sessions', COLUMNS.sessions),
        table('experimental_conditions', COLUMNS.conditions),
        table('recordings', COLUMNS.recordings),
        table('questionnaires', COLUMNS.questionnaires),
        table('tasks', COLUMNS.tasks),
        table('page_turn_codings', COLUMNS.pageTurnCodings),
        table('h3_decisions', COLUMNS.h3Decisions),
        table('stimulus_editions', COLUMNS.stimulusEditions),
        table('reference_images', COLUMNS.referenceImages),
        table('spread_segments', COLUMNS.spreadSegments),
        table('analysis_runs', COLUMNS.analysisRuns),
        table('analysis_source_files', COLUMNS.analysisSourceFiles),
        table('analysis_label_assignments', COLUMNS.analysisLabelAssignments),
        table('analysis_reference_confirmations', COLUMNS.analysisReferenceConfirmations),
        table('analysis_coordinate_verifications', COLUMNS.analysisCoordinateVerifications),
        table('analysis_aoi_versions', COLUMNS.analysisAoiVersions),
        table('analysis_section_reviews', COLUMNS.analysisSectionReviews),
        table('analysis_section_review_history', COLUMNS.analysisReviewHistory),
        table('analysis_session_choices', COLUMNS.analysisSessionChoices),
        table('analysis_exports', COLUMNS.analysisExports),
        table('aoi_sets', COLUMNS.aoiSets),
        optionalTable('spread_decisions', COLUMNS.spreadDecisions),
        optionalTable('edition_structures', COLUMNS.editionStructures),
        optionalTable('integrity_decisions', COLUMNS.integrityDecisions),
      ]);

    if (study.error) throw classifyDataApiError(study.error, study.status);
    if (study.data === null) {
      throw new AccessError('access_revoked', 'The study is not readable');
    }
    const [studyRecord] = parseRows(studyRow, [study.data], 'studies');
    if (!studyRecord) throw new AccessError('unexpected', 'Study row missing');

    const byId = (rows: unknown[], name: string) =>
      new Map(parseRows(idOnly, rows, name).map((row, index) => [row.id, rows[index]]));
    const cache: RowCache = {
      study: studyRecord,
      members,
      stories,
      tables: {
        participants: byId(participants, 'participants'),
        sessions: byId(sessions, 'sessions'),
        experimental_conditions: byId(conditions, 'experimental_conditions'),
        recordings: byId(recordings, 'recordings'),
        questionnaires: byId(questionnaires, 'questionnaires'),
        tasks: byId(tasks, 'tasks'),
        page_turn_codings: byId(pageTurnCodings, 'page_turn_codings'),
        h3_decisions: byId(h3Decisions, 'h3_decisions'),
        stimulus_editions: byId(stimulusEditions, 'stimulus_editions'),
        reference_images: byId(referenceImages, 'reference_images'),
        spread_segments: byId(spreadSegments, 'spread_segments'),
        analysis_runs: byId(analysisRuns, 'analysis_runs'),
        analysis_source_files: byId(analysisSourceFiles, 'analysis_source_files'),
        analysis_label_assignments: byId(analysisLabelAssignments, 'analysis_label_assignments'),
        analysis_reference_confirmations: byId(
          analysisReferenceConfirmations,
          'analysis_reference_confirmations',
        ),
        analysis_coordinate_verifications: byId(
          analysisCoordinateVerifications,
          'analysis_coordinate_verifications',
        ),
        analysis_section_review_history: byId(analysisReviewHistory, 'analysis_section_review_history'),
        analysis_aoi_versions: byId(analysisAoiVersions, 'analysis_aoi_versions'),
        analysis_section_reviews: byId(analysisSectionReviews, 'analysis_section_reviews'),
        analysis_session_choices: byId(analysisSessionChoices, 'analysis_session_choices'),
        analysis_exports: byId(analysisExports, 'analysis_exports'),
        aoi_sets: byId(aoiSets, 'aoi_sets'),
        spread_decisions: byId(spreadDecisions ?? [], 'spread_decisions'),
        edition_structures: byId(editionStructures ?? [], 'edition_structures'),
        integrity_decisions: byId(integrityDecisions ?? [], 'integrity_decisions'),
      },
      hasSpreadDecisions: spreadDecisions !== null,
      // מיגרציה אחת יוצרת את שתיהן: אחת בלי השנייה פירושה מצב לא ידוע, ולא תיעוד ריק.
      hasIntegrityRecords: editionStructures !== null && integrityDecisions !== null,
    };
    this.applyCache(cache);
  }

  /** ממפה את השורות; מיפוי שנכשל אינו מחליף את הנתונים הקודמים. */
  private applyCache(cache: RowCache): void {
    const mapped = mapStudyRows(
      {
        study: cache.study,
        members: cache.members,
        stories: cache.stories,
        participants: [...cache.tables.participants.values()],
        sessions: [...cache.tables.sessions.values()],
        conditions: [...cache.tables.experimental_conditions.values()],
        recordings: [...cache.tables.recordings.values()],
        questionnaires: [...cache.tables.questionnaires.values()],
        tasks: [...cache.tables.tasks.values()],
        pageTurnCodings: [...cache.tables.page_turn_codings.values()],
        h3Decisions: [...cache.tables.h3_decisions.values()],
        stimulusEditions: [...cache.tables.stimulus_editions.values()],
        referenceImages: [...cache.tables.reference_images.values()],
        spreadSegments: [...cache.tables.spread_segments.values()],
        analysisRuns: [...cache.tables.analysis_runs.values()],
        analysisSourceFiles: [...cache.tables.analysis_source_files.values()],
        analysisLabelAssignments: [...cache.tables.analysis_label_assignments.values()],
        analysisReferenceConfirmations: [...cache.tables.analysis_reference_confirmations.values()],
        analysisCoordinateVerifications: [...cache.tables.analysis_coordinate_verifications.values()],
        analysisReviewHistory: [...cache.tables.analysis_section_review_history.values()],
        analysisAoiVersions: [...cache.tables.analysis_aoi_versions.values()],
        analysisSectionReviews: [...cache.tables.analysis_section_reviews.values()],
        analysisSessionChoices: [...cache.tables.analysis_session_choices.values()],
        analysisExports: [...cache.tables.analysis_exports.values()],
        aoiSets: [...cache.tables.aoi_sets.values()],
        spreadDecisions: cache.hasSpreadDecisions ? [...cache.tables.spread_decisions.values()] : null,
        editionStructures: cache.hasIntegrityRecords ? [...cache.tables.edition_structures.values()] : null,
        integrityDecisions: cache.hasIntegrityRecords ? [...cache.tables.integrity_decisions.values()] : null,
      },
      this.today(),
    );
    this.cache = cache;
    this.mapped = mapped;
    this.syncedAt = new Date().toISOString();
  }

  private async saveNow(operations: readonly WriteOperation[]): Promise<SaveReceipt> {
    try {
      if (!this.mapped) await this.loadAll();
    } catch (error) {
      throw this.toWriteError(error);
    }
    const lookups = this.mapped?.lookups;
    if (!lookups) throw new WriteError('failed', null, 'No data loaded');

    // תרגום מקומי בלבד; קוד שאינו מוכר נדחה לפני שליחה.
    const changeSet = buildRpcChangeSet(operations, lookups, this.newId);

    try {
      await this.verifyMembership();
    } catch (error) {
      throw this.toWriteError(error);
    }

    let result: { error: DataApiErrorLike | null; status: number };
    try {
      result = await this.client.rpc(SAVE_FUNCTION, {
        p_study_id: this.scope.studyId,
        p_operations: changeSet.operations,
      });
    } catch (error) {
      throw this.toWriteError(error);
    }
    this.assertActive();

    if (result.error) {
      const failure = classifySaveError(result.error, result.status);
      if (failure.reason === 'access_lost') {
        this.reportAccessLoss('session_expired');
      } else if (failure.reason === 'forbidden') {
        // ייתכן שההרשאה בוטלה או שהתפקיד השתנה בזמן העבודה.
        try {
          await this.verifyMembership();
        } catch (error) {
          throw this.toWriteError(error);
        }
      }
      if (failure.reason === 'conflict' || failure.reason === 'duplicate' || failure.reason === 'not_found') {
        // הגרסה העדכנית נטענת, כדי שאפשר יהיה להציג אותה למשתמש.
        await this.loadAll().catch((error: unknown) => {
          this.reportAccessLoss(toAccessError(error).code);
        });
      }
      throw failure;
    }

    // השמירה אושרה על ידי המסד. התוצאה נקראת מחדש; תקלה בקריאה אינה הופכת את
    // השמירה לכושלת – הנתונים ייקראו שוב ברענון הבא.
    await this.reloadAffected(changeSet).catch(() => undefined);
    return { createdIds: changeSet.createdIds };
  }

  private toWriteError(error: unknown): WriteError {
    if (error instanceof WriteError) return error;
    const accessError = toAccessError(error);
    this.reportAccessLoss(accessError.code);
    if (accessError.code === 'session_expired' || accessError.code === 'access_revoked') {
      return new WriteError('access_lost');
    }
    return new WriteError(accessError.code === 'network' ? 'network' : 'failed');
  }

  /** קורא מחדש את הרשומות שהשתנו בלבד, ומעדכן את תמונת המצב. */
  private async reloadAffected(changeSet: RpcChangeSet): Promise<void> {
    const { affected } = changeSet;
    const total = Object.values(affected).reduce((sum, ids) => sum + ids.length, 0);
    if (total > TARGETED_REFRESH_LIMIT || !this.cache) {
      await this.loadAll();
      return;
    }
    const { studyId } = this.scope;
    const select = async (table: WritableTable, column: 'id' | 'session_id' | 'review_id', ids: string[]) => {
      const rows: unknown[] = [];
      for (const part of chunks([...new Set(ids)], IDS_PER_REQUEST)) {
        const columns: string = WRITABLE_TABLES[table];
        const { data, error, status } = await this.client
          .from(table as string)
          .select(columns)
          .eq('study_id', studyId)
          .in(column, part);
        if (error) throw classifyDataApiError(error, status);
        rows.push(...parseRows(idOnly, data, table).map((_, index) => (data as unknown[])[index]));
      }
      return { table, rows };
    };

    const requests = [
      select('participants', 'id', affected.participants),
      select('sessions', 'id', affected.sessions),
      select('experimental_conditions', 'id', affected.conditions),
      select('experimental_conditions', 'session_id', affected.conditionsOfSessions),
      select('recordings', 'id', affected.recordings),
      select('questionnaires', 'id', affected.questionnaires),
      select('tasks', 'id', affected.tasks),
      select('page_turn_codings', 'id', affected.pageTurnCodings),
      select('h3_decisions', 'id', affected.h3Decisions),
      select('stimulus_editions', 'id', affected.stimulusEditions),
      select('reference_images', 'id', affected.referenceImages),
      select('spread_segments', 'id', affected.spreadSegments),
      select('analysis_runs', 'id', affected.analysisRuns),
      select('analysis_source_files', 'id', affected.analysisSourceFiles),
      select('analysis_aoi_versions', 'id', affected.analysisAoiVersions),
      select('analysis_label_assignments', 'id', affected.analysisLabelAssignments),
      select('analysis_reference_confirmations', 'id', affected.analysisReferenceConfirmations),
      select('analysis_coordinate_verifications', 'id', affected.analysisCoordinateVerifications),
      select('analysis_section_reviews', 'id', affected.analysisSectionReviews),
      // המצב הקודם של כל החלטה שהוחלפה, כפי שנרשם במסד.
      select('analysis_section_review_history', 'review_id', affected.analysisSectionReviews),
      select('analysis_session_choices', 'id', affected.analysisSessionChoices),
      select('analysis_exports', 'id', affected.analysisExports),
      select('aoi_sets', 'id', affected.aoiSets),
      select('spread_decisions', 'id', affected.spreadDecisions),
      select('edition_structures', 'id', affected.editionStructures),
      select('integrity_decisions', 'id', affected.integrityDecisions),
    ];
    const results = await Promise.all(requests);
    const cache = this.cache;
    if (!cache) return;
    const tables = Object.fromEntries(
      Object.entries(cache.tables).map(([name, rows]) => [name, new Map(rows)]),
    ) as RowCache['tables'];
    for (const { table, rows } of results) {
      for (const row of parseRows(idOnly, rows, table).map((parsed, index) => ({
        id: parsed.id,
        row: rows[index],
      }))) {
        tables[table].set(row.id, row.row);
      }
    }
    this.applyCache({ ...cache, tables });
  }

  private notify(): void {
    if (this.disposed) return;
    for (const listener of this.listeners) listener();
  }
}

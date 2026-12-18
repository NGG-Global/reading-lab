import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type {
  AccessErrorCode,
  DatasetChanges,
  ExperimentalCondition,
  IsoDate,
  Participant,
  Questionnaire,
  Recording,
  ResearchTask,
  Session,
  Story,
  StudyDataset,
  StudyRole,
} from '../models';
import { toIsoDate } from '../utils/dates';
import {
  AccessError,
  classifyDataApiError,
  ReadOnlyRepositoryError,
  toAccessError,
  type DataApiErrorLike,
} from './AccessError';
import type { SessionScopedStudyRepository, Unsubscribe } from './StudyRepository';
import { COLUMNS, mapStudyDataset, membershipCheckRow, parseRows, studyRow } from './supabaseRows';

/** גודל עמוד בקריאת טבלה. השרת עשוי להגביל לפחות; הקריאה ממשיכה עד עמוד ריק. */
export const PAGE_SIZE = 1000;
/** גבול בטיחות לטבלה אחת, כדי שתקלה בשרת לא תגרום ללולאה אינסופית. */
const MAX_ROWS_PER_TABLE = 200_000;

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

/**
 * קורא את כל שורות הטבלה בעימוד לפי מפתח (keyset): בכל עמוד השורות שמזהה שלהן גדול
 * מהמזהה האחרון שנקרא. כך הקריאה אינה נקטעת בשקט בגבול השורות של השרת, ואינה
 * מכפילה שורות כשנוספות רשומות בזמן הקריאה.
 */
async function fetchAllRows(table: string, query: PageQuery): Promise<unknown[]> {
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

/**
 * מאגר נתוני מחקר מעל Supabase, **לקריאה בלבד** בגרסה זו.
 *
 * - כל הקריאות עוברות דרך Row Level Security עם ההתחברות של המשתמש. המאגר אינו
 *   מחזיק מפתח מועדף ואינו עוקף את ההרשאות.
 * - לפני כל טעינה נבדק שהחברות במחקר עדיין פעילה ושהתפקיד לא השתנה. אם לא – או אם
 *   ההתחברות פגה – מופעל `onAccessLost`, והאפליקציה מוחקת את הנתונים מהזיכרון.
 * - המאגר אינו שומר את הנתונים: כל טעינה קוראת אותם מחדש, והם מוחזקים רק במצב של
 *   React. תקלה אינה גורמת לטעינת נתוני הדגמה במקומם.
 * - כתיבה (עריכה, ייבוא, שחזור גיבוי) אינה נתמכת עדיין ונדחית.
 */
export class SupabaseStudyRepository implements SessionScopedStudyRepository {
  private readonly client: SupabaseClient;
  private readonly scope: StudyAccessScope;
  private readonly onAccessLost: (reason: AccessLostReason) => void;
  private readonly today: () => IsoDate;
  private readonly listeners = new Set<() => void>();
  private disposed = false;

  constructor(
    client: SupabaseClient,
    scope: StudyAccessScope,
    onAccessLost: (reason: AccessLostReason) => void,
    today: () => IsoDate = () => toIsoDate(new Date()),
  ) {
    this.client = client;
    this.scope = scope;
    this.onAccessLost = onAccessLost;
    this.today = today;
  }

  async getDataset(): Promise<StudyDataset> {
    if (this.disposed) throw new AccessError('session_expired', 'Repository was disposed');
    try {
      await this.verifyMembership();
      const dataset = await this.loadDataset();
      // יציאה מהמערכת בזמן הטעינה: התוצאה אינה נמסרת.
      if (this.disposed) throw new AccessError('session_expired', 'Repository was disposed');
      return dataset;
    } catch (error) {
      const accessError = toAccessError(error);
      if (
        !this.disposed &&
        (accessError.code === 'session_expired' || accessError.code === 'access_revoked')
      ) {
        this.onAccessLost(accessError.code);
      }
      throw accessError;
    }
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

  replaceDataset(_dataset: StudyDataset): Promise<void> {
    return Promise.reject(new ReadOnlyRepositoryError());
  }

  applyChanges(_changes: DatasetChanges): Promise<void> {
    return Promise.reject(new ReadOnlyRepositoryError());
  }

  /** אינו מוחק דבר במסד. מחיקה פיזית אינה אפשרית דרך ה-API בכל מקרה. */
  clear(): Promise<void> {
    return Promise.reject(new ReadOnlyRepositoryError());
  }

  subscribe(listener: () => void): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  dispose(): void {
    this.disposed = true;
    this.listeners.clear();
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

  private async loadDataset(): Promise<StudyDataset> {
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

    const [study, members, stories, participants, sessions, conditions, recordings, questionnaires, tasks] =
      await Promise.all([
        studyResult,
        table('study_members', COLUMNS.studyMembers),
        table('stories', COLUMNS.stories),
        table('participants', COLUMNS.participants),
        table('sessions', COLUMNS.sessions),
        table('experimental_conditions', COLUMNS.conditions),
        table('recordings', COLUMNS.recordings),
        table('questionnaires', COLUMNS.questionnaires),
        table('tasks', COLUMNS.tasks),
      ]);

    if (study.error) throw classifyDataApiError(study.error, study.status);
    if (study.data === null) {
      throw new AccessError('access_revoked', 'The study is not readable');
    }
    const [studyRecord] = parseRows(studyRow, [study.data], 'studies');
    if (!studyRecord) throw new AccessError('unexpected', 'Study row missing');

    return mapStudyDataset(
      {
        study: studyRecord,
        members,
        stories,
        participants,
        sessions,
        conditions,
        recordings,
        questionnaires,
        tasks,
      },
      this.today(),
    );
  }
}

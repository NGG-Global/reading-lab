import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { App } from '../App';
import { FakeSceneVideoGateway } from './fakeSceneVideos';
import type {
  AuthenticatedUser,
  RecordHistory,
  SaveReceipt,
  StudyDataset,
  StudyMembership,
  StudyRecord,
  StudyRole,
  StudySnapshot,
  WriteEntity,
  WriteFailureReason,
  WriteOperation,
} from '../models';
import {
  AccessError,
  InMemoryResearchFileGateway,
  InMemoryStudyRepository,
  NotConfiguredPupilCloudGateway,
  ResearchFileMemory,
  WriteError,
  type AccessLostReason,
  type AuthRepository,
  type DatabaseServices,
  type MemoryActor,
  type PupilCloudGateway,
  type ResearchFileGateway,
  type SceneVideoGateway,
  type SessionScopedStudyRepository,
  type SignInResult,
  type StudyAccessScope,
  type Unsubscribe,
} from '../repositories';
import { aoiSetAuthorshipViolation } from '../repositories/aoiSetRules';
import { child, datasetOf } from './fixtures';

/*
 * מצב מסד הנתונים בבדיקות: מאגר אימות מדומה ומאגרי מחקר בזיכרון. אין כאן ספריית
 * Supabase ואין פנייה לרשת. כל המשתמשים, המחקרים והנבדקים בדויים.
 */

export const TEST_USER: AuthenticatedUser = { id: 'user-1', isAnonymous: false };
export const TEST_EMAIL = 'researcher@example.test';
export const TEST_PASSWORD = 'synthetic-password';

export const STUDY_A: StudyRecord = {
  id: 'study-a',
  name: 'מחקר קריאה סינתטי',
  dataOrigin: 'synthetic',
  isArchived: false,
  analysisExportsEnabled: false,
};

export const STUDY_B: StudyRecord = {
  id: 'study-b',
  name: 'מחקר המשך סינתטי',
  dataOrigin: 'synthetic',
  isArchived: false,
  analysisExportsEnabled: false,
};

export function membershipIn(
  study: StudyRecord,
  overrides: Partial<StudyMembership> = {},
): StudyMembership {
  return {
    id: `member-${study.id}`,
    studyId: study.id,
    role: 'researcher',
    status: 'active',
    researcherCode: 'RA-01',
    ...overrides,
  };
}

/** נתוני מחקר בדויים, עם קודים שקל לחפש על המסך. */
export function studyDataset(): StudyDataset {
  return datasetOf({
    participants: [child('RL-C-007'), child('RL-C-012', { code: '012A' })],
  });
}

/** מאגר אימות מדומה. הערכים ניתנים לשינוי במהלך הבדיקה (למשל השעיית חברות). */
export class FakeAuthRepository implements AuthRepository {
  sessionUser: AuthenticatedUser | null = null;
  signInResult: SignInResult = { ok: true, user: TEST_USER };
  /** כאשר מוגדר – הכניסה ממתינה עד לקריאה לפונקציה (לבדיקת מצב הטעינה). */
  holdSignIn: Promise<void> | null = null;
  memberships: StudyMembership[] = [membershipIn(STUDY_A)];
  studies: StudyRecord[] = [STUDY_A, STUDY_B];
  membershipError: AccessError | null = null;
  verifyError: AccessError | null = null;
  readonly signInCalls: { email: string; password: string }[] = [];
  readonly signOutCalls: number[] = [];
  private readonly listeners = new Set<() => void>();

  getSessionUser(): Promise<AuthenticatedUser | null> {
    return Promise.resolve(this.sessionUser);
  }

  async signIn(email: string, password: string): Promise<SignInResult> {
    this.signInCalls.push({ email, password });
    if (this.holdSignIn) await this.holdSignIn;
    if (this.signInResult.ok) this.sessionUser = this.signInResult.user;
    return this.signInResult;
  }

  verifyUser(): Promise<AuthenticatedUser> {
    if (this.verifyError) return Promise.reject(this.verifyError);
    if (!this.sessionUser) return Promise.reject(new AccessError('session_expired'));
    return Promise.resolve(this.sessionUser);
  }

  listOwnMemberships(userId: string): Promise<StudyMembership[]> {
    if (this.membershipError) return Promise.reject(this.membershipError);
    return Promise.resolve(userId === this.sessionUser?.id ? [...this.memberships] : []);
  }

  listStudies(studyIds: readonly string[]): Promise<StudyRecord[]> {
    return Promise.resolve(this.studies.filter((study) => studyIds.includes(study.id)));
  }

  signOut(): Promise<void> {
    this.signOutCalls.push(Date.now());
    this.sessionUser = null;
    return Promise.resolve();
  }

  onSessionEnded(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** ההתחברות הסתיימה מצד הספרייה (למשל חידוש האסימון נדחה). */
  endSessionExternally() {
    this.sessionUser = null;
    for (const listener of this.listeners) listener();
  }
}

/**
 * מסד נתונים מדומה של מחקר אחד: מאגר בזיכרון שכל החוקרים כותבים אליו. כל כניסה
 * מקבלת מאגר לקוח משלה (`FakeStudyRepository`) עם עותק משלה של הנתונים, כמו דפדפן
 * של חוקר/ת – כך אפשר לבדוק עריכה בו-זמנית של שני חוקרים.
 */
export class FakeDatabase {
  readonly store: InMemoryStudyRepository;
  /** קודי החוקרים הפעילים במחקר, כפי שמסד הנתונים מחזיר. */
  researcherCodes: string[] = ['RA-01', 'RA-02'];
  /** מספר השמירות שהגיעו למסד הנתונים. */
  saveCount = 0;
  /**
   * מתג ייצוא הניתוח המחקרי במסד (`studies.analysis_exports_enabled`, מיגרציה 0012).
   * כבוי כברירת מחדל; הבדיקה מדליקה אותו במפורש, כמו הצוות ב-SQL Editor.
   */
  analysisExportsEnabled = false;

  constructor(dataset: StudyDataset) {
    this.store = new InMemoryStudyRepository(dataset);
  }

  /** שמירה של חוקר/ת אחר/ת, ישירות במסד הנתונים. */
  async saveAsOtherResearcher(operations: readonly WriteOperation[]): Promise<void> {
    await this.write(operations);
  }

  /**
   * כתיבה למסד המדומה. כמו האינדקס הייחודי `participants_code_unique` במסד האמיתי,
   * קוד נבדק שכבר שייך לילד/ה אחר/ת נדחה, והפעולה כולה אינה נשמרת.
   */
  async write(operations: readonly WriteOperation[]): Promise<SaveReceipt> {
    const codes = new Map<string, string>();
    for (const participant of (await this.store.getDataset())?.participants ?? []) {
      if (participant.role === 'child') codes.set(participant.code, participant.id);
    }
    for (const operation of operations) {
      if (operation.kind === 'archive' || operation.entity !== 'participant') continue;
      const record = operation.record;
      if (record.role !== 'child') continue;
      const owner = codes.get(record.code);
      if (owner !== undefined && owner !== record.id) throw new WriteError('duplicate', record.id);
      codes.set(record.code, record.id);
    }
    await this.checkAnalysisUniqueness(operations);
    return this.store.save(operations);
  }

  /**
   * כמו האינדקסים הייחודיים של מיגרציה 0012: קוד ריצה ייחודי במחקר (ללא תלות
   * באותיות), ומקטע לוגי מאושר פעם אחת לכל היותר בכל ריצה.
   */
  private async checkAnalysisUniqueness(operations: readonly WriteOperation[]): Promise<void> {
    const dataset = await this.store.getDataset();
    const runCodes = new Map(
      (dataset?.analysisRuns ?? []).map((run) => [run.code.toLowerCase(), run.id]),
    );
    const approvals = new Map<string, string>();
    for (const review of dataset?.analysisSectionReviews ?? []) {
      if (review.decision === 'approved') approvals.set(`${review.runId}|${review.logicalSha256}`, review.id);
    }
    for (const operation of operations) {
      if (operation.kind === 'archive') continue;
      if (operation.entity === 'analysisRun') {
        const owner = runCodes.get(operation.record.code.toLowerCase());
        if (owner !== undefined && owner !== operation.record.id) {
          throw new WriteError('duplicate', operation.record.id);
        }
        runCodes.set(operation.record.code.toLowerCase(), operation.record.id);
      }
      if (operation.entity === 'analysisSectionReview') {
        const record = operation.record;
        const key = `${record.runId}|${record.logicalSha256}`;
        for (const [existingKey, id] of approvals) {
          if (id === record.id) approvals.delete(existingKey);
        }
        if (record.decision !== 'approved') continue;
        const owner = approvals.get(key);
        if (owner !== undefined && owner !== record.id) throw new WriteError('duplicate', record.id);
        approvals.set(key, record.id);
      }
    }
  }

  /**
   * כמו `private.guard_analysis_export` (מיגרציה 0012): רישום ייצוא ניתוח – מנהל/ת
   * מחקר בלבד, רק כשמתג הייצוא דולק, ובשם המשתמש/ת המחובר/ת.
   */
  refusesAnalysisExport(
    operations: readonly WriteOperation[],
    role: StudyRole,
    researcherCode: string | null,
  ): boolean {
    return operations.some(
      (operation) =>
        operation.kind !== 'archive' &&
        operation.entity === 'analysisExport' &&
        (role !== 'admin' ||
          !this.analysisExportsEnabled ||
          operation.record.exportedBy !== researcherCode),
    );
  }

  /**
   * האם הפעולות מעבירות לארכיון (או מחזירות ממנו) נבדק/ת, קידוד דפדוף, הכרעת H3,
   * מהדורה או מקטע בציר הכפולות. במסד האמיתי `private.guard_archive` מתיר זאת
   * למנהלי מחקר בלבד.
   */
  async changesArchiveState(operations: readonly WriteOperation[]): Promise<boolean> {
    const dataset = await this.store.getDataset();
    if (!dataset) return false;
    const stored = new Map<string, string | null>();
    for (const record of [
      ...dataset.participants,
      ...dataset.pageTurnCodings,
      ...dataset.h3Decisions,
      ...dataset.stimulusEditions,
      ...dataset.spreadSegments,
      ...dataset.analysisRuns,
      ...dataset.aoiSets,
    ]) {
      stored.set(record.id, record.archivedOn);
    }
    return operations.some(
      (operation) =>
        operation.kind === 'update' &&
        (operation.entity === 'participant' ||
          operation.entity === 'pageTurnCoding' ||
          operation.entity === 'h3Decision' ||
          operation.entity === 'stimulusEdition' ||
          operation.entity === 'spreadSegment' ||
          operation.entity === 'analysisRun' ||
          operation.entity === 'aoiSet') &&
        stored.has(operation.record.id) &&
        (stored.get(operation.record.id) ?? null) !== operation.record.archivedOn,
    );
  }

  /**
   * כמו `private.guard_page_turn_review` ו-`private.guard_h3_decision` (מיגרציה 0010)
   * ו-`private.guard_spread_segment` (מיגרציה 0011) ו-`private.guard_aoi_set` (מיגרציה
 * 0013): תצפית מגרסת קידוד 2 נרשמת
   * ומתוקנת רק בידי הסוקר/ת שלה, והכרעת H3 ומקטע בציר הכפולות נרשמים בשם המשתמש/ת
   * המחובר/ת. העברה לארכיון בלבד אינה שינוי של התצפית, ההכרעה או המקטע.
   */
  async violatesAuthorship(
    operations: readonly WriteOperation[],
    researcherCode: string | null,
  ): Promise<boolean> {
    const dataset = await this.store.getDataset();
    const codings = new Map((dataset?.pageTurnCodings ?? []).map((coding) => [coding.id, coding]));
    const decisions = new Map((dataset?.h3Decisions ?? []).map((decision) => [decision.id, decision]));
    const segments = new Map((dataset?.spreadSegments ?? []).map((segment) => [segment.id, segment]));
    const aoiSets = new Map((dataset?.aoiSets ?? []).map((set) => [set.id, set]));
    // סביבת הניתוח (מיגרציה 0012): כל החלטה שהשתנתה נרשמת בשם המשתמש/ת המחובר/ת.
    const analysisRecords = new Map<string, unknown>(
      [
        ...(dataset?.analysisRuns ?? []),
        ...(dataset?.analysisSourceFiles ?? []),
        ...(dataset?.analysisLabelAssignments ?? []),
        ...(dataset?.analysisReferenceConfirmations ?? []),
        ...(dataset?.analysisCoordinateVerifications ?? []),
        ...(dataset?.analysisAoiVersions ?? []),
        ...(dataset?.analysisSectionReviews ?? []),
        ...(dataset?.analysisSessionChoices ?? []),
      ].map((record) => [record.id, record]),
    );
    const withoutBookkeeping = (record: unknown) =>
      JSON.stringify({ ...(record as object), decidedAt: null, archivedOn: null });
    return operations.some((operation) => {
      if (operation.kind === 'archive') return false;
      if (operation.entity === 'spreadDecision' || operation.entity === 'editionStructure' || operation.entity === 'integrityDecision') return operation.record.decidedBy !== researcherCode;
      if (operation.entity.startsWith('analysis') && operation.entity !== 'analysisExport') {
        if (operation.entity === 'analysisCoordinateVerification' && operation.kind === 'update') {
          return operation.record.withdrawnBy !== researcherCode;
        }
        const record = operation.record as { id: string; decidedBy: string };
        const old = analysisRecords.get(record.id);
        const changed = old === undefined || withoutBookkeeping(old) !== withoutBookkeeping(record);
        return changed && record.decidedBy !== researcherCode;
      }
      if (operation.entity === 'pageTurnCoding') {
        const record = operation.record;
        if (record.codingVersion === '1') return false;
        const old = codings.get(record.id);
        if (old && old.coderId !== record.coderId) return true;
        const changed =
          !old ||
          JSON.stringify({ ...old, archivedOn: null, reviewedAt: null }) !==
            JSON.stringify({ ...record, archivedOn: null, reviewedAt: null });
        return changed && record.coderId !== researcherCode;
      }
      if (operation.entity === 'h3Decision') {
        const record = operation.record;
        const old = decisions.get(record.id);
        const changed =
          old?.outcome !== record.outcome ||
          old.codingId !== record.codingId ||
          old.reason !== record.reason ||
          old.decidedBy !== record.decidedBy;
        return changed && record.decidedBy !== researcherCode;
      }
      if (operation.entity === 'spreadSegment') {
        const record = operation.record;
        const old = segments.get(record.id);
        const changed =
          old?.referenceImageId !== record.referenceImageId ||
          old.startMs !== record.startMs ||
          old.endMs !== record.endMs ||
          old.reviewerId !== record.reviewerId;
        return changed && record.reviewerId !== researcherCode;
      }
      // גרסאות AOI (מיגרציה 0013): `private.guard_aoi_set`.
      if (operation.entity === 'aoiSet') {
        return aoiSetAuthorshipViolation(aoiSets.get(operation.record.id), operation.record, researcherCode);
      }
      return false;
    });
  }

  async snapshot(): Promise<StudySnapshot> {
    const snapshot = await this.store.getSnapshot();
    if (!snapshot) throw new AccessError('unexpected');
    return { ...snapshot, researcherCodes: [...this.researcherCodes] };
  }
}

/** תקלה מדומה בשמירה: סיבת כישלון, או תקלת רשת (`network`). */
export type SimulatedWriteFailure = WriteFailureReason;

/**
 * מאגר לקוח מעל מסד הנתונים המדומה. מתנהג כמו המאגר של Supabase: מחזיק עותק של
 * הנתונים, שומר בפעולה אחת (הכול או כלום), בודק גרסאות, אוכף תפקיד בשרת וטוען
 * מחדש לאחר התנגשות. מתעד שחרור, ויכול לדמות תקלות.
 */
export class FakeStudyRepository implements SessionScopedStudyRepository {
  readonly storage = 'shared' as const;
  readonly scope: StudyAccessScope;
  readonly database: FakeDatabase;
  private readonly onAccessLost: (reason: AccessLostReason) => void;
  private cache: StudySnapshot | null = null;
  private readonly listeners = new Set<() => void>();
  isDisposed = false;
  /** התקלה הבאה בטעינה. `session_expired` / `access_revoked` גם מסיימות את הגישה. */
  nextFailure: AccessError | null = null;
  /** התקלה הבאה בשמירה. */
  nextSaveFailure: SimulatedWriteFailure | null = null;
  /** כאשר מוגדר – השמירה ממתינה עד שההבטחה תסתיים (לבדיקת שליחה כפולה). */
  holdSave: Promise<void> | null = null;
  /** כל אצוות הפעולות שנשלחו לשמירה. */
  readonly savedBatches: WriteOperation[][] = [];

  /** קוד החוקר/ת של החברות המחוברת, כפי שהמסד מזהה אותה לפי המשתמש. */
  private readonly researcherCode: () => string | null;

  constructor(
    scope: StudyAccessScope,
    onAccessLost: (reason: AccessLostReason) => void,
    database: FakeDatabase,
    researcherCode: () => string | null = () => 'RA-01',
  ) {
    this.scope = scope;
    this.onAccessLost = onAccessLost;
    this.database = database;
    this.researcherCode = researcherCode;
  }

  private failIfRequested(): void {
    if (this.isDisposed) throw new AccessError('session_expired');
    const failure = this.nextFailure;
    if (!failure) return;
    this.nextFailure = null;
    if (failure.code === 'session_expired' || failure.code === 'access_revoked') {
      this.onAccessLost(failure.code);
    }
    throw failure;
  }

  private async load(): Promise<StudySnapshot> {
    this.failIfRequested();
    const snapshot = await this.database.snapshot();
    this.cache = snapshot;
    return snapshot;
  }

  async getSnapshot(): Promise<StudySnapshot> {
    if (this.isDisposed) throw new AccessError('session_expired');
    return this.cache ? structuredClone(this.cache) : structuredClone(await this.load());
  }

  async getDataset(): Promise<StudyDataset> {
    return (await this.getSnapshot()).dataset;
  }

  async listStories() {
    return (await this.getDataset()).stories;
  }
  async listParticipants() {
    return (await this.getDataset()).participants;
  }
  async listSessions() {
    return (await this.getDataset()).sessions;
  }
  async listConditions() {
    return (await this.getDataset()).conditions;
  }
  async listRecordings() {
    return (await this.getDataset()).recordings;
  }
  async listQuestionnaires() {
    return (await this.getDataset()).questionnaires;
  }
  async listTasks() {
    return (await this.getDataset()).tasks;
  }

  async refresh(): Promise<void> {
    await this.load();
    this.notify();
  }

  async save(operations: readonly WriteOperation[]): Promise<SaveReceipt> {
    if (this.isDisposed) throw new WriteError('access_lost');
    this.savedBatches.push(structuredClone([...operations]));
    if (this.holdSave) await this.holdSave;
    try {
      const failure = this.nextSaveFailure;
      if (failure) {
        this.nextSaveFailure = null;
        // תקלת רשת: הבקשה לא הגיעה לשרת.
        if (failure === 'network') throw new TypeError('Failed to fetch');
        throw new WriteError(failure);
      }
      // ההרשאה נאכפת בשרת לפי התפקיד, גם אם הממשק לא הסתיר פעולה.
      if (this.scope.role === 'viewer') throw new WriteError('forbidden');
      if (
        this.scope.role !== 'admin' &&
        // המבנה המחקרי של מהדורה נקבע בידי מנהלי המחקר בלבד (מיגרציה 0021).
        (operations.some((operation) => operation.kind === 'archive' || operation.entity === 'editionStructure') ||
          (await this.database.changesArchiveState(operations)))
      ) {
        throw new WriteError('forbidden');
      }
      if (await this.database.violatesAuthorship(operations, this.researcherCode())) {
        throw new WriteError('forbidden');
      }
      if (this.database.refusesAnalysisExport(operations, this.scope.role, this.researcherCode())) {
        throw new WriteError('forbidden');
      }
      try {
        const receipt = await this.database.write(operations);
        this.database.saveCount += 1;
        await this.load();
        return receipt;
      } catch (error) {
        if (error instanceof WriteError && ['conflict', 'duplicate', 'not_found'].includes(error.reason)) {
          // כמו המאגר האמיתי: לאחר התנגשות נטענת הגרסה העדכנית.
          await this.load().catch(() => undefined);
        }
        throw error;
      }
    } finally {
      this.notify();
    }
  }

  /** כמו במסד האמיתי: יומן הביקורת זמין למנהלי מחקר בלבד. */
  async getRecordHistory(entity: WriteEntity, id: string): Promise<RecordHistory> {
    if (this.isDisposed) throw new AccessError('session_expired');
    if (this.scope.role !== 'admin') return { status: 'restricted' };
    const history = await this.database.store.getRecordHistory(entity, id);
    return history.status === 'available' ? { ...history, source: 'audit_log' } : history;
  }

  subscribe(listener: () => void): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    if (this.isDisposed) return;
    for (const listener of this.listeners) listener();
  }

  dispose(): void {
    this.isDisposed = true;
    this.cache = null;
    this.listeners.clear();
  }
}

interface RenderDatabaseAppOptions {
  auth?: FakeAuthRepository;
  route?: string;
  /** הנתונים ההתחלתיים של כל מחקר. */
  dataset?: (studyId: string) => StudyDataset;
  /**
   * מסדי הנתונים של המחקרים, לפי מזהה המחקר. העברת אותה מפה לשתי הפעלות מדמה שני
   * חוקרים שעובדים על אותו מסד נתונים.
   */
  databases?: Map<string, FakeDatabase>;
  /** מכין את המאגר לפני הטעינה הראשונה (למשל תקלה). */
  prepareRepository?: (repository: FakeStudyRepository) => void;
  /**
   * השער ל-Pupil Cloud, או פונקציה שיוצרת שער לכל מחקר. ברירת המחדל – שער שאינו
   * מוגדר ואינו שולח בקשות.
   */
  pupilCloud?: PupilCloudGateway | ((studyId: string) => PupilCloudGateway);
  /**
   * קובצי המחקר של כל מחקר (שלב 18C). העברת אותה מפה לשתי הפעלות מדמה טעינה מחדש או שני
   * חוקרים. ברירת המחדל: המתגים כבויים, כמו במסד.
   */
  researchFiles?: Map<string, ResearchFileMemory>;
  /** מחליף את שער הקבצים, למשל לשער שנכשל. */
  /** העותקים של וידאו הסצנה (שלב 18F). ברירת המחדל: המתג כבוי ואין עותקים. */
  sceneVideos?: SceneVideoGateway;
  researchFileGateway?: (memory: ResearchFileMemory, actor: () => MemoryActor) => ResearchFileGateway;
}

/** מרנדר את האפליקציה במצב מסד נתונים, מעל מאגרים מדומים. */
export function renderDatabaseApp({
  auth = new FakeAuthRepository(),
  route = '/',
  dataset = studyDataset,
  databases = new Map<string, FakeDatabase>(),
  prepareRepository,
  pupilCloud = new NotConfiguredPupilCloudGateway(),
  researchFiles = new Map<string, ResearchFileMemory>(),
  sceneVideos = new FakeSceneVideoGateway(),
  researchFileGateway = (memory, actor) => new InMemoryResearchFileGateway(memory, actor, { storage: 'shared' }),
}: RenderDatabaseAppOptions = {}) {
  const repositories: FakeStudyRepository[] = [];
  const databaseOf = (studyId: string) => {
    let database = databases.get(studyId);
    if (!database) {
      database = new FakeDatabase(dataset(studyId));
      databases.set(studyId, database);
    }
    return database;
  };
  const demoRepositories: InMemoryStudyRepository[] = [];
  const createStudyRepository = vi.fn(
    (scope: StudyAccessScope, onAccessLost: (reason: AccessLostReason) => void) => {
      const repository = new FakeStudyRepository(
        scope,
        onAccessLost,
        databaseOf(scope.studyId),
        () => auth.memberships.find((member) => member.id === scope.membershipId)?.researcherCode ?? null,
      );
      prepareRepository?.(repository);
      repositories.push(repository);
      return repository as SessionScopedStudyRepository;
    },
  );
  const services: DatabaseServices = {
    auth,
    createStudyRepository,
    createPupilCloudGateway: (studyId) =>
      typeof pupilCloud === 'function' ? pupilCloud(studyId) : pupilCloud,
    createResearchFileGateway: (scope) => {
      let memory = researchFiles.get(scope.studyId);
      if (!memory) {
        memory = new ResearchFileMemory({ stimuli: false, enrichments: false, eye_tracking: false });
        researchFiles.set(scope.studyId, memory);
      }
      return researchFileGateway(memory, () => ({
        role: scope.role,
        memberCode: auth.memberships.find((member) => member.id === scope.membershipId)?.researcherCode ?? null,
        isArchivedStudy: auth.studies.find((study) => study.id === scope.studyId)?.isArchived ?? false,
      }));
    },
    createSceneVideoGateway: () => sceneVideos,
  };
  const user = userEvent.setup();
  const view = render(
    <MemoryRouter initialEntries={[route]}>
      <App
        mode={{
          kind: 'database',
          services,
          createDemoRepository: () => {
            const repository = new InMemoryStudyRepository();
            demoRepositories.push(repository);
            return repository;
          },
        }}
      />
    </MemoryRouter>,
  );
  return {
    ...view,
    user,
    auth,
    repositories,
    demoRepositories,
    createStudyRepository,
    databases,
    databaseOf,
    researchFiles,
  };
}

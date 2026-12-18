import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { App } from '../App';
import type {
  AuthenticatedUser,
  StudyDataset,
  StudyMembership,
  StudyRecord,
} from '../models';
import {
  AccessError,
  InMemoryStudyRepository,
  type AccessLostReason,
  type AuthRepository,
  type DatabaseServices,
  type SessionScopedStudyRepository,
  type SignInResult,
  type StudyAccessScope,
} from '../repositories';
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
};

export const STUDY_B: StudyRecord = {
  id: 'study-b',
  name: 'מחקר המשך סינתטי',
  dataOrigin: 'synthetic',
  isArchived: false,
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

/** מאגר מחקר בזיכרון שמתעד שחרור, ויכול לדמות תקלות של מסד הנתונים. */
export class FakeStudyRepository extends InMemoryStudyRepository {
  readonly scope: StudyAccessScope;
  private readonly onAccessLost: (reason: AccessLostReason) => void;
  isDisposed = false;
  /** התקלה הבאה בטעינה. `session_expired` / `access_revoked` גם מסיימות את הגישה. */
  nextFailure: AccessError | null = null;

  constructor(
    scope: StudyAccessScope,
    onAccessLost: (reason: AccessLostReason) => void,
    dataset: StudyDataset,
  ) {
    super(dataset);
    this.scope = scope;
    this.onAccessLost = onAccessLost;
  }

  override async getDataset(): Promise<StudyDataset | null> {
    const failure = this.nextFailure;
    if (failure) {
      this.nextFailure = null;
      if (failure.code === 'session_expired' || failure.code === 'access_revoked') {
        this.onAccessLost(failure.code);
      }
      throw failure;
    }
    return super.getDataset();
  }

  override dispose(): void {
    this.isDisposed = true;
    super.dispose();
  }
}

interface RenderDatabaseAppOptions {
  auth?: FakeAuthRepository;
  route?: string;
  dataset?: () => StudyDataset;
  /** מכין את המאגר לפני הטעינה הראשונה (למשל תקלה). */
  prepareRepository?: (repository: FakeStudyRepository) => void;
}

/** מרנדר את האפליקציה במצב מסד נתונים, מעל מאגרים מדומים. */
export function renderDatabaseApp({
  auth = new FakeAuthRepository(),
  route = '/',
  dataset = studyDataset,
  prepareRepository,
}: RenderDatabaseAppOptions = {}) {
  const repositories: FakeStudyRepository[] = [];
  const demoRepositories: InMemoryStudyRepository[] = [];
  const createStudyRepository = vi.fn(
    (scope: StudyAccessScope, onAccessLost: (reason: AccessLostReason) => void) => {
      const repository = new FakeStudyRepository(scope, onAccessLost, dataset());
      prepareRepository?.(repository);
      repositories.push(repository);
      return repository as SessionScopedStudyRepository;
    },
  );
  const services: DatabaseServices = { auth, createStudyRepository };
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
  return { ...view, user, auth, repositories, demoRepositories, createStudyRepository };
}

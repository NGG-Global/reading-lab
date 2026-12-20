import {
  isAuthRetryableFetchError,
  type AuthError,
  type SupabaseClient,
  type User,
} from '@supabase/supabase-js';
import type { AuthenticatedUser, StudyMembership, StudyRecord } from '../models';
import { AccessError, classifyDataApiError, toAccessError } from './AccessError';
import type { AuthRepository, SignInResult } from './AuthRepository';
import type { Unsubscribe } from './StudyRepository';
import { COLUMNS, membershipRow, parseRows, studyRow } from './supabaseRows';

function toUser(user: User): AuthenticatedUser {
  return { id: user.id, isAnonymous: user.is_anonymous === true };
}

/**
 * שגיאת כניסה → קוד כללי. אין הבחנה בין משתמש שאינו קיים, סיסמה שגויה, חשבון שלא
 * אושר או חשבון חסום, כדי שהמסך לא יחשוף אילו חשבונות קיימים.
 */
function classifySignInError(error: AuthError): Exclude<SignInResult, { ok: true }> {
  if (isAuthRetryableFetchError(error)) return { ok: false, failure: 'network' };
  if (error.status === 429) return { ok: false, failure: 'rate_limited' };
  if (error.status !== undefined && error.status >= 500) return { ok: false, failure: 'unavailable' };
  return { ok: false, failure: 'invalid_credentials' };
}

/**
 * מימוש של `AuthRepository` מעל Supabase Auth וה-Data API.
 *
 * הלקוח נוצר עם `persistSession: false`: ההתחברות נשמרת בזיכרון בלבד ונעלמת עם
 * רענון העמוד (ראו `createSupabaseServices`). כל השאילתות עוברות דרך Row Level
 * Security, כך שהמשתמש רואה רק את שורות החברות שלו ואת המחקרים שהוא חבר פעיל בהם.
 */
export class SupabaseAuthRepository implements AuthRepository {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  async getSessionUser(): Promise<AuthenticatedUser | null> {
    const { data } = await this.client.auth.getSession();
    return data.session ? toUser(data.session.user) : null;
  }

  async signIn(email: string, password: string): Promise<SignInResult> {
    try {
      const { data, error } = await this.client.auth.signInWithPassword({ email, password });
      if (error) return classifySignInError(error);
      return { ok: true, user: toUser(data.user) };
    } catch {
      return { ok: false, failure: 'network' };
    }
  }

  async verifyUser(): Promise<AuthenticatedUser> {
    let result: Awaited<ReturnType<SupabaseClient['auth']['getUser']>>;
    try {
      result = await this.client.auth.getUser();
    } catch (error) {
      throw toAccessError(error);
    }
    const { data, error } = result;
    if (error) {
      throw new AccessError(isAuthRetryableFetchError(error) ? 'network' : 'session_expired');
    }
    return toUser(data.user);
  }

  async listOwnMemberships(userId: string): Promise<StudyMembership[]> {
    const { data, error, status } = await this.client
      .from('study_members')
      .select(COLUMNS.ownMemberships)
      .eq('user_id', userId);
    if (error) throw classifyDataApiError(error, status);
    return parseRows(membershipRow, data, 'study_members').map((row) => ({
      id: row.id,
      studyId: row.study_id,
      role: row.role,
      status: row.status,
      researcherCode: row.researcher_code,
    }));
  }

  async listStudies(studyIds: readonly string[]): Promise<StudyRecord[]> {
    if (studyIds.length === 0) return [];
    const { data, error, status } = await this.client
      .from('studies')
      .select(COLUMNS.studies)
      .in('id', [...studyIds]);
    if (error) throw classifyDataApiError(error, status);
    return parseRows(studyRow, data, 'studies').map((row) => ({
      id: row.id,
      name: row.name,
      dataOrigin: row.data_origin,
      isArchived: row.archived_at !== null,
      analysisExportsEnabled: row.analysis_exports_enabled,
    }));
  }

  async signOut(): Promise<void> {
    // `local`: יציאה ממכשיר זה בלבד. הספרייה מוחקת את ההתחברות מהזיכרון לפני הבקשה
    // לשרת, כך שהיציאה אינה תלויה בתקשורת; תקלה בבקשה עצמה אינה מונעת אותה.
    try {
      await this.client.auth.signOut({ scope: 'local' });
    } catch {
      // ההתחברות כבר נמחקה מהזיכרון; אין מה לדווח למשתמש.
    }
  }

  onSessionEnded(listener: () => void): Unsubscribe {
    const { data } = this.client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') listener();
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }
}

// המימושים מעל Supabase אינם מיוצאים מכאן: הם נטענים בנפרד (`createSupabaseServices`)
// רק כאשר הוגדר חיבור, כדי שספריית Supabase לא תיכלל בטעינה של מצב הדגמה בלבד.
export { AccessError, ReadOnlyRepositoryError } from './AccessError';
export type { AuthRepository, SignInResult } from './AuthRepository';
export type { DatabaseServices } from './DatabaseServices';
export { InMemoryStudyRepository } from './InMemoryStudyRepository';
export type {
  SessionScopedStudyRepository,
  StudyRepository,
  Unsubscribe,
} from './StudyRepository';
export type { AccessLostReason, StudyAccessScope } from './SupabaseStudyRepository';
export { applyDatasetChanges } from './applyChanges';

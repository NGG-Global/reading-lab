import { createContext } from 'react';
import type { ResearchFileFailure, WriteFailureReason } from '../models';
import type { EditionUploadState } from '../services/bookLibrary';
import type { BookPackageInput, BookPackageReview } from '../services/bookPackageReader';
import type { BookUploadOutcome, BookUploadProgress } from '../services/bookPackageStore';
import type { EditionDraft } from '../services/stimulusLibrary';

/** לאן הספר נשמר. גרסאות חדשות נוצרות רק עם `allowRevisions`, אחרי אישור מפורש. */
export type BookUploadTarget =
  | { kind: 'new'; draft: EditionDraft }
  | { kind: 'existing'; editionId: string; allowRevisions: boolean };

export type BookUploadStatus = 'waiting' | 'checking' | 'registering' | 'uploading' | 'done' | 'failed' | 'cancelled';

export type BookUploadFailure =
  | { kind: 'files'; reason: ResearchFileFailure }
  /** הרישום בספריית הספרים נכשל. */
  | { kind: 'library'; reason: WriteFailureReason }
  /** הקובץ השתנה מאז הבדיקה, או שהמהדורה השתנתה ונדרשת בדיקה חוזרת. */
  | { kind: 'package_changed' }
  | { kind: 'edition_differs' };

export interface BookUploadJob {
  id: string;
  /** שם הספר והמהדורה, להצגה. */
  title: string;
  editionId: string | null;
  status: BookUploadStatus;
  progress: BookUploadProgress | null;
  failure: BookUploadFailure | null;
  result: Extract<BookUploadOutcome, { ok: true }> | null;
}

export interface BookUploadPlan {
  title: string;
  input: BookPackageInput;
  review: BookPackageReview;
  target: BookUploadTarget;
  storeOriginal: boolean;
}

export interface BookUploadsValue {
  jobs: readonly BookUploadJob[];
  isActive: boolean;
  /** מוסיף ספרים לתור. ספר אחד מועלה בכל רגע. */
  start: (plans: readonly BookUploadPlan[]) => void;
  cancel: (jobId: string) => void;
  /** ממשיך מהמקום שנעצר, עם אותם קבצים, כל עוד הדפדפן יכול לקרוא אותם. */
  retry: (jobId: string) => void;
  clearFinished: () => void;
  stateOfEdition: (editionId: string) => EditionUploadState;
}

export const BookUploadsContext = createContext<BookUploadsValue | null>(null);

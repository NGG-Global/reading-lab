/**
 * חבילה של ספר בספרייה הפרטית של המחקר (שלב 19A, מיגרציה 0019).
 *
 * התמונות עצמן נשמרות אחת-אחת כ-`ResearchFile`. החבילה מתעדת העלאה של ספר שלם: אילו
 * גרסאות של תמונות היא כוללת, ואם נשמר גם קובץ ה-ZIP המקורי – המניפסט של חלקיו. שם
 * הקובץ, שם התיקייה והכתובת אינם נשמרים.
 */

export type BookPackageSource = 'single_zip' | 'complementary_zips' | 'folder';

/** `missing` – החלק נשמר ואינו נמצא עוד במאגר. */
export type BookPartStatus = 'reserved' | 'stored' | 'missing';

/** חלק אחד של קובץ ZIP מקורי. הקובץ מחולק כי קובץ בודד מוגבל ל-50MB בתכנית ה-Free. */
export interface BookPackagePart {
  id: string;
  /** מספר הארכיון בחבילה, החל מ-1. */
  archiveNumber: number;
  archiveSha256: string;
  archiveByteSize: number;
  partNumber: number;
  partCount: number;
  sha256: string;
  byteSize: number;
  uploadStatus: BookPartStatus;
  version: number;
}

export interface BookPackage {
  id: string;
  editionId: string;
  versionNumber: number;
  source: BookPackageSource;
  /** גיבוב הרצף: מקום, סוג, תווית עמוד וגיבוב של כל תמונה. */
  contentSha256: string;
  referenceImageIds: string[];
  /** 0 – לא נשמר ZIP מקורי; ZIP נבנה מהתמונות לפי בקשה. */
  archiveCount: number;
  /** `complete` נקבע במסד בלבד: כל התמונות וכל החלקים שמורים. */
  status: 'incomplete' | 'complete';
  createdBy: string | null;
  createdAt: string;
  completedAt: string | null;
  archivedAt: string | null;
  version: number;
  parts: BookPackagePart[];
}

export interface BookArchiveManifest {
  sha256: string;
  byteSize: number;
  /** החלקים לפי הסדר. */
  parts: { sha256: string; byteSize: number }[];
}

export interface NewBookPackage {
  editionId: string;
  source: BookPackageSource;
  contentSha256: string;
  referenceImageIds: readonly string[];
  archives: readonly BookArchiveManifest[];
}

/** מצב הספר בענן, כפי שהוא מוצג בכרטיס ובסינון. `unknown` – המרשם טרם נקרא. */
export type BookCloudStatus =
  | 'unknown'
  | 'stored'
  | 'partial'
  | 'not_stored'
  | 'pending_verification'
  | 'uploading'
  | 'error'
  | 'needs_files';

/** מדוע ה-ZIP המקורי אינו נשמר כפי שהוא. */
export type ArchivePurityIssue =
  | 'extra_files'
  | 'invalid_preview'
  | 'archive_comment'
  | 'hidden_data'
  | 'entry_metadata'
  | 'index_columns';

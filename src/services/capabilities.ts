import type { AuthorizedStudy } from '../models';

/**
 * הפעולות שהממשק מציע. זוהי החלטת תצוגה בלבד: ההרשאות עצמן נאכפות במסד הנתונים
 * (Row Level Security ופונקציית השמירה), לפי רשומת החברות במחקר ולא לפי ערך
 * שהדפדפן שולח.
 */
export interface Capabilities {
  /** יצירה ועדכון של נתוני מחקר. */
  canEdit: boolean;
  /** העברה לארכיון ושחזור ממנו. */
  canArchive: boolean;
  /** ייבוא רשומות חדשות מקובץ. */
  canImport: boolean;
  /** ייצוא CSV וגיבוי JSON – לנתונים מקומיים בלבד בשלב זה. */
  canExport: boolean;
  /**
   * ייצוא ניתוח מחקרי מבוקר (שלב 14): קובצי JASP ורישום ייצוא. בהדגמה – תמיד; במסד
   * הנתונים – מנהל/ת מחקר בלבד, ורק כאשר מתג הייצוא של המחקר הופעל ידנית. המסד
   * אוכף זאת בעצמו (`analysis_exports`). אינו מרחיב את `canExport`.
   */
  canExportAnalysis: boolean;
  /** שחזור מגיבוי, ביטול שינוי, טעינה וניקוי של נתוני הדגמה – לנתונים מקומיים בלבד. */
  canManageLocalData: boolean;
  /** בדיקת החיבור לשירותים חיצוניים (Pupil Cloud) – מנהלי מחקר בלבד; בהדגמה – מדומה. */
  canTestIntegrations: boolean;
}

export const LOCAL_CAPABILITIES: Capabilities = {
  canEdit: true,
  canArchive: true,
  canImport: true,
  canExport: true,
  canExportAnalysis: true,
  canManageLocalData: true,
  canTestIntegrations: true,
};

export const NO_CAPABILITIES: Capabilities = {
  canEdit: false,
  canArchive: false,
  canImport: false,
  canExport: false,
  canExportAnalysis: false,
  canManageLocalData: false,
  canTestIntegrations: false,
};

/**
 * יכולות במסד הנתונים לפי התפקיד: צופה – קריאה בלבד; חוקר/ת – יצירה ועדכון;
 * מנהל/ת – גם העברה לארכיון. במחקר שהועבר לארכיון אין כתיבה כלל.
 */
export function capabilitiesForStudy(study: AuthorizedStudy): Capabilities {
  if (study.isArchived || study.role === 'viewer') return NO_CAPABILITIES;
  return {
    canEdit: true,
    canArchive: study.role === 'admin',
    canImport: true,
    canExport: false,
    canExportAnalysis: study.role === 'admin' && study.analysisExportsEnabled,
    canManageLocalData: false,
    canTestIntegrations: study.role === 'admin',
  };
}

/** תיאור אופן הגישה במסד הנתונים, כפי שהוא מוצג בכותרת ובהגדרות. */
export function accessModeLabel(capabilities: Capabilities): string {
  if (!capabilities.canEdit) return 'קריאה בלבד';
  return capabilities.canArchive ? 'יצירה, עדכון והעברה לארכיון' : 'יצירה ועדכון';
}

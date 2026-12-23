import type {
  AnalysisLocalProvenance,
  AnalysisMeasurementSource,
  ChildParticipant,
  GazeCategory,
  PaRatioStatus,
  PaSessionBasis,
  PrintedLanguage,
  Recording,
  Session,
  StudyDataset,
} from '../models';
import { excludeArchived } from './archive';
import { roundMs } from './gazeImport';
import { listChildren } from './participants';

/*
 * מדד הקשב לטקסט (PA) – שלב 13. פונקציות טהורות בלבד.
 *
 * לכל ילד/ה, מפגש שנבחר ושפת הדפסה (עברית, אנגלית): סכום משכי קיבועי הטקסט וסכום
 * משכי קיבועי האיור, במילישניות, על פני כל המקטעים שאושרו ונספרים (ללא הסגר, ללא
 * חפיפה), ורק אז היחס PA = טקסט / (טקסט + איור). לעולם לא ממוצע של יחסים לפי כפולה.
 * מכנה 0 – חסר; טקסט 0 עם איור חיובי – 0 אמיתי. PA_mean והפרש עברית פחות אנגלית
 * מחושבים רק כששני היחסים קיימים, במשקל שווה. אין ממוצע בין מפגשים: מפגש אחד נבחר
 * לכל ילד/ה – במפורש, או כשיש מפגש אחד בלבד עם נתונים שאושרו.
 */

export type PaLanguage = 'hebrew' | 'english';

/**
 * מקטע שיכול להיספר בחישוב: מקטע שנותח מהקבצים שבזיכרון (`CountableSection`), או
 * החלטה שמורה בריצת ניתוח שהקבצים שלה לא נבחרו מחדש בביקור (שלב 14), עם הסכומים
 * המאושרים שנשמרו.
 */
export interface CountableSection {
  key: string;
  counted: boolean;
  recording: Recording | null;
  session: Session | null;
  child: ChildParticipant | null;
  printedLanguage: PrintedLanguage | null;
  totals: Readonly<Record<GazeCategory, { ms: number; count: number }>>;
  sourceFileShas: readonly string[];
  referenceImageId: string | null;
  /** גרסת ה-AOI כטקסט: הקוד שהוזן (`pupil_aoi`), או `local-v…` (`local_aoi`). */
  aoiVersion: string;
  measurementSource: AnalysisMeasurementSource;
  /** המקור והסכומים הנוספים במדידה מקומית. `null` במקור `pupil_aoi`. */
  local: AnalysisLocalProvenance | null;
  rowCount: number;
  quarantinedRowCount: number;
}

export const PA_LANGUAGES = ['hebrew', 'english'] as const satisfies readonly PaLanguage[];

/** מעגל יחס ל-12 ספרות אחרי הנקודה, כדי להסיר רעש ייצוג של נקודה צפה (0.04 − 0.06). */
export function roundRatio(value: number): number {
  const rounded = Number(value.toFixed(12));
  return Object.is(rounded, -0) ? 0 : rounded;
}

/**
 * PA מסכומים במילישניות. מכנה 0 (או סכום שאינו תקין) – `null`, לעולם לא 0. טקסט 0 עם
 * איור חיובי – 0, ערך שנצפה.
 */
export function printAttentionRatio(printMs: number, illustrationMs: number): number | null {
  if (!Number.isFinite(printMs) || !Number.isFinite(illustrationMs) || printMs < 0 || illustrationMs < 0) {
    return null;
  }
  const denominator = printMs + illustrationMs;
  if (denominator === 0) return null;
  return roundRatio(printMs / denominator);
}

/** סכום של מקטעים לפני היחס – ולא ממוצע של יחסי המקטעים. */
export function sumSegments(segments: readonly { printMs: number; illustrationMs: number }[]): {
  printMs: number;
  illustrationMs: number;
} {
  return {
    printMs: roundMs(segments.reduce((sum, segment) => sum + segment.printMs, 0)),
    illustrationMs: roundMs(segments.reduce((sum, segment) => sum + segment.illustrationMs, 0)),
  };
}

/** ממוצע במשקל שווה של שני היחסים. `null` כשאחד מהם חסר. */
export function paMean(he: number | null, en: number | null): number | null {
  return he === null || en === null ? null : roundRatio((he + en) / 2);
}

/** עברית פחות אנגלית. `null` כשאחד מהיחסים חסר. */
export function paDifference(he: number | null, en: number | null): number | null {
  return he === null || en === null ? null : roundRatio(he - en);
}

export interface PaLanguageResult {
  status: PaRatioStatus;
  /** `null` כשאין מקטע שנספר בשפה זו. */
  printMs: number | null;
  illustrationMs: number | null;
  ratio: number | null;
  /** המקטעים שנספרו, לצורך עקיבות. */
  sections: CountableSection[];
}

export interface ChildPrintAttention {
  child: ChildParticipant;
  /** מפגשים שיש בהם מקטע אחד לפחות שנספר בעברית או באנגלית, לפי מספר המפגש. */
  candidateSessions: Session[];
  /** המפגש שנבחר. `null` – אין נתונים, או שנדרשת בחירה. */
  session: Session | null;
  basis: PaSessionBasis | null;
  /** יש כמה מפגשים עם נתונים ולא נבחר אחד מהם. */
  selectionRequired: boolean;
  hebrew: PaLanguageResult;
  english: PaLanguageResult;
  paMean: number | null;
  /** PA_HE פחות PA_EN. */
  paDifference: number | null;
}

function languageResult(sections: readonly CountableSection[]): PaLanguageResult {
  if (sections.length === 0) {
    return { status: 'no_approved_sections', printMs: null, illustrationMs: null, ratio: null, sections: [] };
  }
  const { printMs, illustrationMs } = sumSegments(
    sections.map((section) => ({ printMs: section.totals.print.ms, illustrationMs: section.totals.illustration.ms })),
  );
  const ratio = printAttentionRatio(printMs, illustrationMs);
  return {
    status: ratio === null ? 'zero_denominator' : 'computed',
    printMs,
    illustrationMs,
    ratio,
    sections: [...sections],
  };
}

const NO_DATA: PaLanguageResult = {
  status: 'no_approved_sections',
  printMs: null,
  illustrationMs: null,
  ratio: null,
  sections: [],
};

/**
 * PA לכל ילד/ה פעיל/ה (לא בארכיון), לפי סדר הנבדקים במערך הנתונים. רק מקטעים שנספרים
 * (`counted`) משתתפים. `selections` – המפגש שנבחר במפורש לכל ילד/ה (לפי מזהה).
 */
export function computePrintAttention(
  source: StudyDataset,
  sections: readonly CountableSection[],
  selections: Readonly<Record<string, string>>,
): ChildPrintAttention[] {
  const dataset = excludeArchived(source);
  const counted = sections.filter(
    (section) =>
      section.counted &&
      section.session !== null &&
      (section.printedLanguage === 'hebrew' || section.printedLanguage === 'english'),
  );
  return listChildren(dataset.participants)
    .filter((child) => child.archivedOn === null)
    .map((child) => {
      const own = counted.filter((section) => section.child?.id === child.id);
      const candidateSessions = dataset.sessions
        .filter((session) => session.childId === child.id && own.some((section) => section.session?.id === session.id))
        .sort((a, b) => a.sequence - b.sequence);
      const chosen = candidateSessions.find((session) => session.id === selections[child.id]);
      const [only] = candidateSessions;
      let session: Session | null = null;
      let basis: PaSessionBasis | null = null;
      if (chosen !== undefined) {
        session = chosen;
        basis = 'researcher_choice';
      } else if (candidateSessions.length === 1 && only !== undefined) {
        session = only;
        basis = 'only_session_with_data';
      }
      const inSession = (language: PaLanguage) =>
        session === null
          ? NO_DATA
          : languageResult(
              own.filter((section) => section.session?.id === session.id && section.printedLanguage === language),
            );
      const hebrew = inSession('hebrew');
      const english = inSession('english');
      return {
        child,
        candidateSessions,
        session,
        basis,
        selectionRequired: session === null && candidateSessions.length > 1,
        hebrew,
        english,
        paMean: paMean(hebrew.ratio, english.ratio),
        paDifference: paDifference(hebrew.ratio, english.ratio),
      };
    });
}

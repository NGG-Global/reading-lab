import type {
  CoverageFinding,
  CoverageIssue,
  CoverageIssueType,
  CoverageLanguage,
  CoverageRowIssue,
  CoverageStatus,
  CoverageUnitState,
  IssueSeverity,
  PaRatioStatus,
  PresentationBasis,
  PresentationState,
  ReadinessAction,
  ReadinessStatus,
  SpreadDecisionKind,
  SpreadDecisionReason,
  Story,
  StoryId,
} from '../models';
import type { CoverageGrouping, CoverageSort } from '../services/coverageQuery';
import type { CoverageProgressKey } from '../services/coverageSummary';
import type {
  EnrichmentApproval,
  EnrichmentOrigin,
  EnrichmentVerification,
  ReferenceMatchBasis,
} from '../services/enrichmentInventory';
import { formatNumber } from './format';
import {
  H1_EXCLUSION_REASON_LABELS,
  H2_EXCLUSION_REASON_LABELS,
  H3_EXCLUSION_REASON_LABELS,
  PA_RATIO_STATUS_LABELS,
} from './labels';

/*
 * התוויות של עמוד כיסוי הנתונים (שלב 21A). נפרדות מ-`labels.ts` כדי שייטענו רק עם העמוד.
 */

export const COVERAGE_STATUS_LABELS: Record<CoverageStatus, string> = {
  approved: 'מאושר',
  partially_complete: 'הושלם חלקית',
  mapped_pending_review: 'ממתין לבדיקה',
  awaiting_coordinate_verification: 'ממתין לאימות מיפוי',
  missing_enrichment: 'חסרה העשרה',
  missing_aoi: 'חסר סימון אזורי עניין',
  missing_recording: 'חסרה הקלטה',
  no_valid_fixations: 'אין פיקסציות תקינות',
  mapping_problem: 'בעיית מיפוי',
  conflict: 'סתירה או כפילות',
  presentation_unknown: 'טרם נקבע אם הוצגה',
  enrichment_unknown: 'מצב ההעשרות אינו ידוע',
  not_presented: 'הכפולה לא הוצגה',
  excluded: 'הוחרג',
};

export const COVERAGE_FINDING_LABELS: Record<CoverageFinding, string> = {
  presentation_unknown: 'טרם תועד אם הכפולה הוצגה',
  missing_enrichment: 'אין העשרה מיובאת לכפולה',
  missing_aoi: 'לא נקבעה גרסת AOI תקינה למדידה',
  reference_not_stored: 'תמונת הספר אינה שמורה במאגר',
  reference_unconfirmed: 'שיוך תמונת הייחוס טרם אושר',
  reference_differs: 'התמונה שאושרה אינה זהה בתוכנה לתמונה שבייצוא',
  superseded_reference: 'הנתונים משויכים לגרסה קודמת של התמונה',
  stored_not_opened: 'יש ייצוא שמור שטרם נפתח ונבדק',
  coordinates_not_verified: 'הקואורדינטות טרם אומתו',
  approval_outdated: 'הנתונים השתנו אחרי האישור',
  section_blocked: 'יש מקטע חסום לספירה',
  sections_rejected: 'יש מקטע שנדחה בסקירה',
  duplicate_source: 'אותו מקטע הופיע ביותר מקובץ אחד',
  overlapping_sections: 'מקטעים חופפים בזמן',
  inconsistent_source: 'המזהים או הזמנים בייצוא אינם עקביים',
  additional_enrichment: 'יש ייצוא נוסף לכפולה שכבר אושרה',
  data_despite_not_presented: 'יש נתוני מיפוי לכפולה שתועדה כלא הוצגה',
  counted_despite_exclusion: 'הכפולה הוחרגה, אך יש מקטע מאושר שנספר',
  segment_problem: 'יש ממצא בציר הכפולות',
  rows_quarantined: 'יש שורות בהסגר',
  no_valid_fixations: 'אין פיקסציות תקינות על העמוד',
  recording_without_mapping: 'יש הקלטה של הכפולה ללא מיפוי',
  visits_partial: 'לא כל הביקורים בכפולה נמדדו',
  visits_unresolved: 'לא נקבע אם המדידה מכסה את כל הביקורים',
};

export const UNIT_STATE_LABELS: Record<CoverageUnitState, string> = {
  approved: 'מאושר ונספר',
  conflict: 'סתירה או כפילות',
  outdated: 'האישור אינו עדכני',
  blocked: 'חסום לספירה',
  awaiting_coordinates: 'ממתין לאימות קואורדינטות',
  missing_aoi: 'לא נקבעה גרסת AOI תקינה',
  no_fixations: 'אין פיקסציות תקינות',
  pending: 'ממתין לסקירה',
  stored: 'שמור במאגר, לא נפתח',
  rejected: 'נדחה בסקירה',
  none: 'אין מיפוי',
};

export const PRESENTATION_LABELS: Record<PresentationState, string> = {
  presented: 'הוצגה',
  not_presented: 'לא הוצגה',
  unknown: 'לא ידוע',
};

export const PRESENTATION_BASIS_LABELS: Record<NonNullable<PresentationBasis>, string> = {
  decision: 'לפי החלטת חוקר/ת',
  timeline: 'לפי ציר הכפולות',
  measurement: 'לפי מיפוי שאושר',
  condition: 'התנאי תועד כלא הוצג',
};

export const ROW_ISSUE_LABELS: Record<CoverageRowIssue, string> = {
  book_unknown: 'לא תועד איזה ספר הוצג',
  edition_missing: 'אין מהדורה מתאימה בספרייה',
  edition_ambiguous: 'יש כמה מהדורות מתאימות בספרייה',
  book_deviation: 'הספר שנצפה שונה מהתיעוד',
};

export const SPREAD_DECISION_LABELS: Record<SpreadDecisionKind, string> = {
  presented: 'הכפולה הוצגה',
  not_presented: 'הכפולה לא הוצגה',
  excluded: 'החרגה מהמעקב',
  withdrawn: 'ביטול ההחלטה',
};

export const SPREAD_REASON_LABELS: Record<SpreadDecisionReason, string> = {
  reading_ended_early: 'הקריאה הסתיימה לפני הכפולה',
  pages_turned_together: 'כמה דפים נהפכו יחד',
  spread_skipped: 'הכפולה דולגה',
  recording_fault: 'תקלה בהקלטה',
  mapping_not_possible: 'אי אפשר למפות את הכפולה',
  protocol_deviation: 'סטייה מהפרוטוקול',
  other: 'אחר',
};

export const READINESS_STATUS_LABELS: Record<ReadinessStatus, string> = {
  ready: 'מוכן לניתוח',
  missing: 'חסר מידע',
  awaiting_approval: 'ממתין לאישור',
  needs_review: 'נדרשת בדיקה',
  not_included: 'לא נכלל בהשערה',
  undetermined: 'טרם ניתן לקבוע',
};

export const READINESS_ACTION_LABELS: Record<ReadinessAction, string> = {
  none: 'אין פעולה נדרשת',
  document_session: 'תיעוד הניסוי בכרטיס הנבדק/ת',
  add_recording: 'קישור הקלטה לניסוי',
  classify_recordings: 'סיווג ההקלטות לספר ולשפה',
  document_book: 'תיעוד הספר שהוצג',
  resolve_conflict: 'יישוב סתירה או כפילות',
  document_presentation: 'תיעוד הכפולות שהוצגו',
  import_enrichment: 'ייבוא העשרה',
  prepare_reference: 'הכנת מהדורת הספר ותמונותיה',
  approve_aoi: 'אישור אזורי העניין',
  verify_coordinates: 'אימות קואורדינטות',
  review_mapping: 'סקירת המיפוי ואישורו',
  select_run: 'בחירת ריצת ניתוח',
  choose_session: 'בחירת המפגש לניתוח',
  complete_questionnaire: 'השלמת שאלון CDI-III',
  confirm_cdi_scoring: 'אישור פרוטוקול הניקוד של CDI-III',
  enter_age: 'הזנת הגיל בחודשים',
  code_page_turn: 'קידוד הדפדוף הראשון',
  decide_h3: 'הכרעת H3',
};

export const ISSUE_SEVERITY_LABELS: Record<IssueSeverity, string> = {
  blocking: 'חוסם',
  review: 'נדרשת בדיקה',
  info: 'להשלמה',
};

/** שם הבעיה, ההסבר והפעולה המומלצת. */
export const ISSUE_TEXT: Record<CoverageIssueType, { title: string; explanation: string; action: string }> = {
  participant_without_recording: {
    title: 'נבדק/ת ללא הקלטה',
    explanation: 'לא רשומה אף הקלטה לילד/ה.',
    action: 'לשייך הקלטה בחיבורי המערכת, או לתעד שלא הייתה.',
  },
  unclassified_recording: {
    title: 'הקלטה שטרם סווגה',
    explanation: 'לא אומת איזה ספר ושפה מופיעים בהקלטה.',
    action: 'לצפות בהקלטה ולסווג אותה.',
  },
  missing_book: {
    title: 'חסר תיעוד הספר',
    explanation: 'הספר לא תועד, או שהספר שנצפה שונה מהתיעוד.',
    action: 'לבדוק את תנאי הניסוי בכרטיס הנבדק/ת.',
  },
  missing_edition: {
    title: 'אין מהדורה מתאימה',
    explanation: 'אין בספרייה מהדורה אחת פעילה לספר ולשפה, ולכן מספר הכפולות אינו ידוע.',
    action: 'להעלות את הספר, או להעביר לארכיון מהדורה מיותרת.',
  },
  missing_reference_image: {
    title: 'חסרה תמונת ייחוס',
    explanation: 'תמונת הכפולה אינה שמורה במאגר, ולכן היא לא תוצג אחרי טעינה מחדש.',
    action: 'להעלות את תמונות הספר.',
  },
  missing_aoi: {
    title: 'לא נקבעה גרסת AOI תקינה',
    explanation: 'מקטע נספר רק כשידועה גרסת ה-AOI שלפיה סווג.',
    action: 'במדידה מקומית: לאשר את האזורים בספרי הניסוי. במדידה של Pupil Cloud: לרשום את הגרסה בהכנה לניתוח.',
  },
  missing_enrichment: {
    title: 'חסרה העשרה',
    explanation: 'הכפולה הוצגה, ואין לה מיפוי מיובא.',
    action: 'להריץ העשרה ב-Pupil Cloud ולייבא את הייצוא.',
  },
  unconfirmed_reference: {
    title: 'שיוך תמונת הייחוס לא אושר',
    explanation: 'לא נקבע לאיזו כפולה המיפוי שייך.',
    action: 'לאשר את השיוך בעמוד ההכנה לניתוח.',
  },
  missing_coordinate_verification: {
    title: 'חסר אימות קואורדינטות',
    explanation: 'מדידה מקומית אינה נספרת לפני אימות מיקום הפיקסציות.',
    action: 'לאמת את הקואורדינטות של הייצוא.',
  },
  mapping_failure: {
    title: 'בעיית מיפוי',
    explanation: 'יש מקטע שאינו יכול להיספר כפי שהוא.',
    action: 'לבדוק את סיבת החסימה בעמוד ההכנה לניתוח.',
  },
  missing_fixations: {
    title: 'אין פיקסציות תקינות',
    explanation: 'המיפוי קיים, אבל אין בו פיקסציה תקינה על העמוד. זו אינה מדידה של אפס קשב.',
    action: 'לבדוק את איכות ההקלטה והמיפוי.',
  },
  duplicate_source: {
    title: 'כפילות במקור הנתונים',
    explanation: 'אותו מקטע הופיע ביותר מקובץ אחד, ולכן אינו נספר.',
    action: 'לדחות את אחד המקורות.',
  },
  overlapping_sections: {
    title: 'מקטעים חופפים',
    explanation: 'שני מקטעים ממפים את אותו פרק זמן, ולכן אינם נספרים.',
    action: 'לדחות את אחד המקטעים.',
  },
  conflicting_enrichments: {
    title: 'ייצוא נוסף לכפולה שאושרה',
    explanation: 'האישור הקיים נשאר בתוקף, והייצוא הנוסף אינו מחליף אותו מעצמו.',
    action: 'להשוות בין הייצואים ולהחליט במפורש.',
  },
  presentation_conflict: {
    title: 'סתירה בין התיעוד לנתונים',
    explanation: 'הכפולה תועדה כלא הוצגה או הוחרגה, ויש לה נתוני מיפוי.',
    action: 'לבדוק בהקלטה ולתקן את ההחלטה או את המיפוי.',
  },
  presentation_unknown: {
    title: 'טרם נקבע אם הכפולות הוצגו',
    explanation: 'היעדר העשרה אינו מעיד שהכפולה לא הוצגה.',
    action: 'לצפות בהקלטה ולתעד אילו כפולות הוצגו.',
  },
  pending_review: {
    title: 'מיפוי שממתין לבדיקה',
    explanation: 'יש נתונים ממופים שטרם נסקרו ואושרו.',
    action: 'לפתוח את הייצוא ולסקור את המקטעים.',
  },
  stale_run: {
    title: 'אישור שאינו עדכני',
    explanation: 'הנתונים או ההגדרות השתנו אחרי האישור, ולכן הוא אינו נספר.',
    action: 'לסקור ולאשר מחדש בריצת הניתוח.',
  },
  missing_cdi: {
    title: 'חסר ציון CDI-III',
    explanation: 'אין שאלון אחד שהושלם ובו ציון אוצר מילים.',
    action: 'להשלים את השאלון בכרטיס הנבדק/ת.',
  },
  missing_age: {
    title: 'חסר גיל',
    explanation: 'לא הוזן גיל בחודשים ביום הניסוי.',
    action: 'להזין את הגיל בכרטיס הנבדק/ת.',
  },
  unresolved_page_turn: {
    title: 'דפדוף ראשון שלא הוכרע',
    explanation: 'לא נקבעה תוצאת H3 לילד/ה.',
    action: 'לקודד את הדפדוף ולהכריע בלשונית "הכרעת H3".',
  },
};

export const COVERAGE_GROUPING_LABELS: Record<CoverageGrouping, string> = {
  edition: 'מהדורת הספר',
  participant: 'נבדק/ת',
  language: 'שפת ההדפסה',
  session: 'מפגש',
  researcher: 'חוקר/ת',
};

export const COVERAGE_SORT_LABELS: Record<CoverageSort, string> = {
  participant: 'קוד נבדק',
  completion: 'שיעור ההשלמה, מהנמוך',
  open: 'מספר הכפולות הפתוחות',
};

export const PROGRESS_LABELS: Record<CoverageProgressKey, { label: string; unit: string }> = {
  classification: { label: 'סיווג ההקלטות', unit: 'הקלטות' },
  references: { label: 'תמונות הספרים במאגר', unit: 'תמונות' },
  aoi: { label: 'אישור אזורי עניין', unit: 'כפולות' },
  enrichment: { label: 'כיסוי ההעשרות', unit: 'כפולות שהוצגו' },
  coordinates: { label: 'אימות קואורדינטות', unit: 'ייצואים' },
  approval: { label: 'אישור המדידה', unit: 'כפולות שהוצגו' },
  questionnaire: { label: 'שאלוני CDI-III', unit: 'ילדים' },
  page_turn: { label: 'קידוד הספר בכתב המומצא', unit: 'ילדים' },
};

export const MATCH_BASIS_LABELS: Record<ReferenceMatchBasis, string> = {
  exact: 'תוכן התמונה זהה',
  confirmed: 'שיוך שאושר ידנית',
  dimensions: 'מידות מתאימות בלבד – נדרש אישור',
  name: 'הצעה לפי שם בלבד – נדרש אישור',
  none: 'אין התאמה',
};

export const ENRICHMENT_ORIGIN_LABELS: Record<EnrichmentOrigin, string> = {
  stored: 'שמורה במאגר',
  open_only: 'פתוחה בביקור, לא נשמרה',
  run_only: 'רשומה בריצה, הקבצים אינם זמינים',
};

export const ENRICHMENT_VERIFICATION_LABELS: Record<EnrichmentVerification, string> = {
  verified: 'הקואורדינטות אומתו',
  awaiting: 'ממתינה לאימות',
  not_required: 'לא נדרש במקור מדידה זה',
  unknown: 'לא ידוע',
};

export const ENRICHMENT_APPROVAL_LABELS: Record<EnrichmentApproval, string> = {
  approved: 'אושרה',
  partial: 'אושרה חלקית',
  pending: 'ממתינה לסקירה',
  needs_review: 'נדרשת בדיקה',
  rejected: 'נדחתה',
  unknown: 'לא נפתחה בריצה זו',
};

const RATIO_LANGUAGES: Record<string, string> = { he: 'עברית', en: 'אנגלית' };

/** תרגום של קוד סיבה. הקודים באים מכללי הזכאות הקיימים ומהסטטוסים של הכיסוי. */
export function readinessReasonText(code: string): string {
  const known: Readonly<Record<string, string>> = {
    no_session: 'לא תועד ניסוי',
    no_run: 'לא נבחרה ריצת ניתוח ולא נפתחו קבצים',
    no_approved_sections: 'אין מקטע שאושר',
    ...ROW_ISSUE_LABELS,
    ...COVERAGE_STATUS_LABELS,
    ...H3_EXCLUSION_REASON_LABELS,
    ...H2_EXCLUSION_REASON_LABELS,
    ...H1_EXCLUSION_REASON_LABELS,
  };
  const direct = known[code];
  if (direct !== undefined) return direct;
  const ratio = /^(he|en)_(.+)$/.exec(code);
  if (ratio !== null) {
    const [, language = '', status = ''] = ratio;
    const text = (PA_RATIO_STATUS_LABELS as Readonly<Record<string, string>>)[status as PaRatioStatus];
    if (text !== undefined) return `${RATIO_LANGUAGES[language] ?? language}: ${text}`;
  }
  const session = /^session_(\d+)$/.exec(code);
  return session === null ? code : `מפגש ${session[1] ?? ''}`;
}

export function coverageLanguageLabel(language: CoverageLanguage): string {
  return language === 'hebrew' ? 'עברית' : 'אנגלית';
}

export function storyLabel(storyId: StoryId | null, stories: readonly Story[]): string {
  return storyId === null ? 'ספר לא ידוע' : (stories.find((story) => story.id === storyId)?.titleHe ?? 'ספר לא ידוע');
}

/** כותרת משימה מממצא: הבעיה, הספר והכפולה, בלי קוד הנבדק/ת. */
export function issueTaskTitle(issue: CoverageIssue, stories: readonly Story[]): string {
  const place = [
    issue.language === null ? null : `${storyLabel(issue.storyId, stories)} (${coverageLanguageLabel(issue.language)})`,
    issue.ordinal === null
      ? null
      : issue.count > 1
        ? `${formatNumber(issue.count)} כפולות, החל בכפולה ${formatNumber(issue.ordinal)}`
        : `כפולה ${formatNumber(issue.ordinal)}`,
  ].filter((part) => part !== null);
  const { title } = ISSUE_TEXT[issue.type];
  return place.length === 0 ? title : `${title}: ${place.join(', ')}`;
}

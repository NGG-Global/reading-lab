import type {
  AttentionKey,
  MappingStatus,
  ParticipantRole,
  ParticipantStatus,
  QualityReviewStatus,
  QuestionnaireStatus,
  RecordingStage,
  SessionStatus,
  StageState,
  TaskCategory,
  TaskStatus,
  WorkflowStage,
} from '../models';

export const PARTICIPANT_ROLE_LABELS: Record<ParticipantRole, string> = {
  child: 'ילד/ה',
  caregiver: 'הורה מלווה',
};

export const PARTICIPANT_STATUS_LABELS: Record<ParticipantStatus, string> = {
  registered: 'רשום/ה',
  active: 'בתהליך',
  completed: 'סיים/ה',
  withdrawn: 'פרש/ה',
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  open: 'פתוחה',
  in_progress: 'בטיפול',
  done: 'הושלמה',
};

export const TASK_CATEGORY_LABELS: Record<TaskCategory, string> = {
  recruitment: 'גיוס נבדקים',
  sessions: 'מפגשים',
  questionnaires: 'שאלונים',
  quality_review: 'בקרת איכות',
  mapping: 'מיפוי',
};

export const RECORDING_STAGE_LABELS: Record<RecordingStage, string> = {
  pending_review: 'ממתינות לבקרת איכות',
  awaiting_mapping: 'אושרו וממתינות למיפוי',
  mapping_in_progress: 'מיפוי בתהליך',
  mapped: 'מיפוי הושלם',
  rejected: 'נפסלו בבקרת האיכות',
};

/** שם קבוצת צמדים לפי מצב ההשתתפות – לכותרות הקבוצות במטריצה. */
export const PARTICIPANT_STATUS_GROUP_LABELS: Record<ParticipantStatus, string> = {
  registered: 'רשומים',
  active: 'בתהליך',
  completed: 'סיימו',
  withdrawn: 'פרשו',
};

export const WORKFLOW_STAGE_LABELS: Record<WorkflowStage, string> = {
  session1: 'מפגש ראשון',
  session2: 'מפגש שני',
  quality: 'בקרת איכות',
  mapping: 'מיפוי',
  cdi: 'שאלון CDI-III',
};

/** שמות קצרים לעמודות צרות. */
export const WORKFLOW_STAGE_SHORT_LABELS: Record<WorkflowStage, string> = {
  session1: 'מפגש 1',
  session2: 'מפגש 2',
  quality: 'בקרה',
  mapping: 'מיפוי',
  cdi: 'CDI-III',
};

/** משמעות כללית של כל מצב – למקרא. */
export const STAGE_STATE_LABELS: Record<StageState, string> = {
  done: 'הושלם',
  active: 'בתהליך',
  todo: 'ממתין לטיפול',
  issue: 'דורש החלטה',
  none: 'טרם רלוונטי',
};

/** תיאור המצב בהקשר של כל שלב – לתוויות, לתיאורי הנגישות ולחלונית הפרטים. */
export const STAGE_STATE_DETAIL_LABELS: Record<WorkflowStage, Record<StageState, string>> = {
  session1: {
    done: 'התקיים',
    active: 'מתוזמן',
    todo: 'ממתין לתיאום',
    issue: 'בוטל',
    none: 'לא נקבע',
  },
  session2: {
    done: 'התקיים',
    active: 'מתוזמן',
    todo: 'ממתין לתיאום',
    issue: 'בוטל',
    none: 'לא נקבע',
  },
  quality: {
    done: 'אושרה',
    active: 'בבדיקה',
    todo: 'ממתינה לבדיקה',
    issue: 'נפסלה',
    none: 'אין הקלטה',
  },
  mapping: {
    done: 'הושלם',
    active: 'בתהליך',
    todo: 'טרם התחיל',
    issue: 'דורש בדיקה',
    none: 'לא זמין',
  },
  cdi: {
    done: 'הושלם',
    active: 'נשלח להורה',
    todo: 'טרם נשלח',
    issue: 'דורש בדיקה',
    none: 'אין שאלון',
  },
};

export const ATTENTION_LABELS: Record<AttentionKey | 'tasks_due', { title: string; unit: string }> =
  {
    quality_pending: { title: 'הקלטות הממתינות לבקרת איכות', unit: 'הקלטות' },
    missing_recording: { title: 'מפגשים שהתקיימו ללא הקלטה', unit: 'מפגשים' },
    quality_rejected: { title: 'הקלטות שנפסלו בבקרת האיכות', unit: 'הקלטות' },
    mapping_waiting: { title: 'הקלטות מאושרות הממתינות למיפוי', unit: 'הקלטות' },
    cdi_incomplete: { title: 'שאלוני CDI-III שטרם הושלמו', unit: 'שאלונים' },
    unscheduled: { title: 'צמדים רשומים ללא מפגש מתוזמן', unit: 'צמדים' },
    tasks_due: { title: 'משימות שמועד היעד שלהן קרוב או חלף', unit: 'משימות' },
  };

export const QUALITY_REVIEW_LABELS: Record<QualityReviewStatus, string> = {
  pending: 'ממתינה לבדיקה',
  approved: 'אושרה',
  rejected: 'נפסלה',
};

export const MAPPING_STATUS_LABELS: Record<MappingStatus, string> = {
  not_started: 'טרם התחיל',
  in_progress: 'בתהליך',
  completed: 'הושלם',
};

export const SESSION_STATUS_LABELS: Record<SessionStatus, string> = {
  scheduled: 'מתוזמן',
  completed: 'התקיים',
  cancelled: 'בוטל',
};

export const QUESTIONNAIRE_STATUS_LABELS: Record<QuestionnaireStatus, string> = {
  not_sent: 'טרם נשלח',
  sent: 'נשלח להורה',
  completed: 'הושלם',
};

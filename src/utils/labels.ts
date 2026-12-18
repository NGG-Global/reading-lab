import type {
  ParticipantRole,
  ParticipantStatus,
  RecordingStage,
  TaskCategory,
  TaskStatus,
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

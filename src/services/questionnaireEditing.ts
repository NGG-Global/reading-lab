import type {
  DatasetChanges,
  Questionnaire,
  QuestionnaireStatus,
  StudyDataset,
} from '../models';
import { isIsoDate } from '../utils/dates';
import { numberToInput, parseOptionalNumber } from '../utils/numbers';
import { createIdAllocator } from './ids';
import { checkIdentifier, type ValidationErrors } from './validationErrors';

/** מצב הטופס של שאלון CDI-III. שדה ציון ריק מייצג ציון שלא הוזן (`null`), לא אפס. */
export interface QuestionnaireDraft {
  status: QuestionnaireStatus;
  completedOn: string;
  version: string;
  vocabularyScore: string;
  grammaticalComplexityScore: string;
  languageUseScore: string;
}

export const SCORE_FIELDS = [
  'vocabularyScore',
  'grammaticalComplexityScore',
  'languageUseScore',
] as const;

export function createQuestionnaireDraft(questionnaire: Questionnaire | null): QuestionnaireDraft {
  return {
    status: questionnaire?.status ?? 'not_sent',
    completedOn: questionnaire?.completedOn ?? '',
    version: questionnaire?.version ?? '',
    vocabularyScore: numberToInput(questionnaire?.vocabularyScore ?? null),
    grammaticalComplexityScore: numberToInput(questionnaire?.grammaticalComplexityScore ?? null),
    languageUseScore: numberToInput(questionnaire?.languageUseScore ?? null),
  };
}

/**
 * בודק את הטופס. הציונים הם ערכים גולמיים כפי שהוזנו: נבדק רק שהם מספרים
 * שאינם שליליים. אין ציון מרבי, אין חישוב ואין נורמות.
 */
export function validateQuestionnaireDraft(draft: QuestionnaireDraft): ValidationErrors {
  const errors: ValidationErrors = {};

  if (draft.completedOn.trim() !== '' && !isIsoDate(draft.completedOn)) {
    errors.completedOn = 'invalid_date';
  }

  const version = draft.version.trim();
  if (version !== '') {
    const error = checkIdentifier(version.replaceAll('.', '-'));
    if (error) errors.version = error;
  }

  for (const field of SCORE_FIELDS) {
    const score = parseOptionalNumber(draft[field]);
    if (!score.valid) {
      errors[field] = 'invalid_number';
    } else if (score.value !== null && score.value < 0) {
      errors[field] = 'must_not_be_negative';
    }
  }
  return errors;
}

function toScore(text: string): number | null {
  const parsed = parseOptionalNumber(text);
  return parsed.valid ? parsed.value : null;
}

/** בונה את השינויים לשמירת השאלון של ילד/ה. רשומה חסרה נוצרת. */
export function buildQuestionnaireChanges(
  dataset: StudyDataset,
  childId: string,
  draft: QuestionnaireDraft,
): DatasetChanges {
  const existing = dataset.questionnaires.find(
    (questionnaire) => questionnaire.childId === childId && questionnaire.type === 'CDI-III',
  );
  const firstCompletedSession = dataset.sessions
    .filter((session) => session.childId === childId && session.status === 'completed')
    .sort((a, b) => a.sequence - b.sequence)[0];

  const questionnaire: Questionnaire = {
    id:
      existing?.id ??
      createIdAllocator(
        'Q',
        3,
        dataset.questionnaires.map((q) => q.id),
      )(),
    childId,
    sessionId: existing ? existing.sessionId : (firstCompletedSession?.id ?? null),
    type: 'CDI-III',
    version: draft.version.trim() === '' ? null : draft.version.trim(),
    status: draft.status,
    // תאריך מילוי נשמר רק לשאלון שהושלם; לשאלון שהושלם ללא תאריך – התאריך אינו ידוע.
    completedOn:
      draft.status === 'completed' && draft.completedOn.trim() !== '' ? draft.completedOn : null,
    vocabularyScore: toScore(draft.vocabularyScore),
    grammaticalComplexityScore: toScore(draft.grammaticalComplexityScore),
    languageUseScore: toScore(draft.languageUseScore),
  };
  return { questionnaires: [questionnaire] };
}

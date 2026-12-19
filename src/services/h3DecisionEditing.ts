import type {
  DatasetChanges,
  H3Decision,
  H3DecisionOutcome,
  H3DecisionReason,
  StudyDataset,
} from '../models';
import type { H3ChildAssessment } from './h3Assessment';
import { isReasonRequired } from './h3Assessment';
import { createIdAllocator } from './ids';
import type { ValidationErrors } from './validationErrors';

/*
 * הכרעת H3 לילד/ה (שלב 10C): אישור מפורש של תצפית אחת כתצפית הפרוטוקול, או
 * החרגה. ההכרעה אינה משנה אף תצפית. המחליט/ה הוא/היא החוקר/ת המחובר/ת, והמועד
 * נקבע בשמירה (במסד הנתונים – בשרת).
 */

export interface H3DecisionDraft {
  outcome: H3DecisionOutcome | '';
  /** התצפית שנבחרה. ריק – לא נבחרה. */
  codingId: string;
  reason: H3DecisionReason | '';
}

export function createH3DecisionDraft(decision: H3Decision | null): H3DecisionDraft {
  if (!decision) return { outcome: '', codingId: '', reason: '' };
  return {
    outcome: decision.outcome,
    codingId: decision.codingId ?? '',
    reason: decision.reason ?? '',
  };
}

/** האם הנימוק חובה עבור הטיוטה: בהחרגה, ובאישור כשיש דגל לבדיקה. */
export function isDraftReasonRequired(
  draft: H3DecisionDraft,
  assessment: Pick<H3ChildAssessment, 'childFlags' | 'observations'>,
): boolean {
  if (draft.outcome === 'excluded') return true;
  if (draft.outcome !== 'approved') return false;
  const selected =
    assessment.observations.find((observation) => observation.coding.id === draft.codingId) ??
    null;
  return isReasonRequired(assessment, selected);
}

export function validateH3DecisionDraft(
  draft: H3DecisionDraft,
  assessment: Pick<H3ChildAssessment, 'childFlags' | 'observations'>,
  reviewer: string | null,
): ValidationErrors {
  const errors: ValidationErrors = {};
  if (reviewer === null || reviewer.trim() === '') errors.decidedBy = 'reviewer_unknown';
  if (draft.outcome === '') errors.outcome = 'required';
  if (draft.outcome === 'approved') {
    if (draft.codingId === '') {
      errors.codingId = 'required';
    } else if (
      !assessment.observations.some((observation) => observation.coding.id === draft.codingId)
    ) {
      errors.codingId = 'observation_not_available';
    }
  }
  if (draft.reason === '' && isDraftReasonRequired(draft, assessment)) {
    errors.reason = 'reason_required';
  }
  return errors;
}

/**
 * בונה את השינויים לשמירת הכרעה. הכרעה חדשה מקבלת מזהה חדש; תיקון שומר את
 * המזהה ואת מצב הארכיון. בהחרגה אין תצפית נבחרת. יש לבדוק את הטופס לפני הקריאה.
 */
export function buildH3DecisionChanges(
  dataset: StudyDataset,
  childId: string,
  draft: H3DecisionDraft,
  existing: H3Decision | null,
  context: { reviewer: string; now: Date },
): DatasetChanges {
  if (draft.outcome === '') throw new RangeError('An H3 decision needs an outcome');
  const decision: H3Decision = {
    id:
      existing?.id ??
      createIdAllocator(
        'H3',
        3,
        dataset.h3Decisions.map((candidate) => candidate.id),
      )(),
    childId: existing?.childId ?? childId,
    outcome: draft.outcome,
    codingId: draft.outcome === 'approved' && draft.codingId !== '' ? draft.codingId : null,
    reason: draft.reason === '' ? null : draft.reason,
    decidedBy: context.reviewer,
    decidedAt: context.now.toISOString(),
    archivedOn: existing?.archivedOn ?? null,
  };
  return { h3Decisions: [decision] };
}

import { useContext } from 'react';
import { capabilitiesForStudy, LOCAL_CAPABILITIES, type Capabilities } from '../services/capabilities';
import { DEMO_REVIEWER_CODE } from '../services/demoData';
import { WorkspaceContext, type Workspace } from './workspaceContext';

/** סביבת העבודה הפעילה (הדגמה או מסד הנתונים). יש להשתמש בתוך `ResearchApp`. */
export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) {
    throw new Error('useWorkspace חייב לפעול בתוך ResearchApp.');
  }
  return workspace;
}

/**
 * הפעולות שהממשק מציע בסביבת העבודה הפעילה. במסד הנתונים – לפי התפקיד שהמסד החזיר
 * עבור רשומת החברות; ההרשאות עצמן נאכפות בשרת.
 */
export function useCapabilities(): Capabilities {
  const workspace = useWorkspace();
  return workspace.kind === 'demo' ? LOCAL_CAPABILITIES : capabilitiesForStudy(workspace.study);
}

/** האם הממשק מציע יצירה ועדכון של נתוני מחקר. */
export function useCanEdit(): boolean {
  return useCapabilities().canEdit;
}

/**
 * קוד החוקר/ת שבשמו/ה נרשמות תצפיות והכרעות: במסד הנתונים – החוקר/ת המחובר/ת
 * (`null` אם לחברות אין קוד, ואז אי אפשר לשמור); בהדגמה – חוקר/ת ההדגמה.
 */
export function useReviewerCode(): string | null {
  const workspace = useWorkspace();
  return workspace.kind === 'database' ? workspace.study.researcherCode : DEMO_REVIEWER_CODE;
}

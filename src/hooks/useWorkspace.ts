import { useContext } from 'react';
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
 * האם הממשק מציע עריכה. במצב מסד הנתונים הנתונים מוצגים לקריאה בלבד בגרסה זו,
 * לכל התפקידים. זוהי החלטת ממשק בלבד; ההרשאות עצמן נאכפות במסד.
 */
export function useCanEdit(): boolean {
  return useWorkspace().kind === 'demo';
}

import type { ReactNode } from 'react';
import { useWorkspace } from '../hooks/useWorkspace';
import type { DataOrigin } from '../models';
import { DatabaseDataNotice } from './DatabaseDataNotice';
import { LocalDataNotice } from './LocalDataNotice';
import { SyntheticDataNotice } from './SyntheticDataNotice';

interface DataOriginNoticeProps {
  origin: DataOrigin;
  actions?: ReactNode;
}

/**
 * ההודעה על מקור הנתונים, המוצגת בכל עמוד שבו מופיעות רשומות. במסד הנתונים הסיווג
 * נלקח מהמחקר שאליו ניתנה ההרשאה; במצב הדגמה – ממקור הנתונים שבזיכרון.
 */
export function DataOriginNotice({ origin, actions }: DataOriginNoticeProps) {
  const workspace = useWorkspace();
  if (workspace.kind === 'database') {
    return <DatabaseDataNotice study={workspace.study} actions={actions} />;
  }
  return origin === 'synthetic' ? (
    <SyntheticDataNotice actions={actions} />
  ) : (
    <LocalDataNotice actions={actions} />
  );
}

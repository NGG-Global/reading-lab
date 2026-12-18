import { createContext } from 'react';
import type { AuthorizedStudy } from '../models';

/**
 * סביבת העבודה הפעילה – מקור הנתונים שמוצגים כעת.
 *
 * `demo` – נתוני הדגמה או קובץ מקומי, בזיכרון הדפדפן בלבד. `onExit` קיים כאשר המערכת
 * מחוברת למסד הנתונים והמשתמש בחר במצב הדגמה ממסך הכניסה; בגרסת הדגמה בלבד – `null`.
 *
 * `database` – נתוני המחקר שהמשתמש מורשה בו, מתוך מסד הנתונים, לקריאה בלבד בגרסה זו.
 */
export type Workspace =
  | { kind: 'demo'; onExit: (() => void) | null }
  | { kind: 'database'; study: AuthorizedStudy; onSignOut: () => void };

export const WorkspaceContext = createContext<Workspace | null>(null);

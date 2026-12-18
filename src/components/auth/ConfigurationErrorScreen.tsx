import { Settings2 } from 'lucide-react';
import {
  SUPABASE_KEY_VARIABLE,
  SUPABASE_URL_VARIABLE,
  type SupabaseConfigProblem,
} from '../../utils/supabaseConfig';
import { SUPABASE_CONFIG_PROBLEM_LABELS } from '../../utils/labels';
import { LtrText } from '../ui/LtrText';
import { AccessMessageScreen } from './AccessMessageScreen';

interface ConfigurationErrorScreenProps {
  problems: readonly SupabaseConfigProblem[];
}

/**
 * הגדרות החיבור חלקיות או שגויות. המערכת אינה פועלת – גם לא במצב הדגמה – כדי שהגדרה
 * שגויה לא תיראה כמערכת תקינה. בגרסת ה-build מצב זה נחסם עוד לפני הפרסום.
 */
export function ConfigurationErrorScreen({ problems }: ConfigurationErrorScreenProps) {
  return (
    <AccessMessageScreen
      documentTitle="שגיאת הגדרות"
      title="הגדרות החיבור למסד הנתונים שגויות"
      tone="danger"
      icon={<Settings2 size={22} />}
    >
      <p>המערכת אינה פועלת עד לתיקון ההגדרות. לא נטענו נתונים, ונתוני הדגמה אינם מוצגים.</p>
      <ul className="space-y-1 rounded-md border border-danger-line bg-danger-soft px-4 py-3 text-start text-danger-ink">
        {problems.map((problem) => (
          <li key={problem}>{SUPABASE_CONFIG_PROBLEM_LABELS[problem]}</li>
        ))}
      </ul>
      <p className="text-start">
        לתיקון (מנהל/ת המערכת): יש להגדיר את שני המשתנים <LtrText mono>{SUPABASE_URL_VARIABLE}</LtrText>{' '}
        ו־<LtrText mono>{SUPABASE_KEY_VARIABLE}</LtrText> עם המפתח הציבורי בלבד, או להשאיר את
        שניהם ריקים לגרסת הדגמה בלבד, ולפרוס מחדש.
      </p>
    </AccessMessageScreen>
  );
}

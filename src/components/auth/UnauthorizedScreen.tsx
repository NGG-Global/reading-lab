import { LogOut, RefreshCw, ShieldX } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../ui/Button';
import { AccessMessageScreen } from './AccessMessageScreen';

/**
 * משתמש מחובר ללא הרשאה פעילה למחקר. ההודעה זהה לכל הסיבות (אין חברות, חברות
 * מושעית, משתמש אנונימי), ואין בה פרטים על מחקרים או על חברי צוות. לא נטענו נתונים.
 */
export function UnauthorizedScreen() {
  const { signOut, retryAccessCheck } = useAuth();
  return (
    <AccessMessageScreen
      documentTitle="אין הרשאת גישה"
      title="אין הרשאת גישה למחקר"
      tone="danger"
      icon={<ShieldX size={22} />}
      actions={
        <>
          <Button
            variant="primary"
            icon={<LogOut size={17} className="rtl:-scale-x-100" aria-hidden="true" />}
            onClick={() => {
              void signOut();
            }}
          >
            יציאה
          </Button>
          <Button icon={<RefreshCw size={16} aria-hidden="true" />} onClick={retryAccessCheck}>
            בדיקה חוזרת של ההרשאה
          </Button>
        </>
      }
    >
      <p>
        הכניסה אומתה, אך לחשבון זה אין הרשאה פעילה למחקר במערכת. נתוני מחקר אינם מוצגים ואינם
        נטענים.
      </p>
      <p>הגישה ניתנת ומבוטלת על ידי מנהל/ת המחקר. אם לדעתך מדובר בטעות, יש לפנות אליו/ה.</p>
    </AccessMessageScreen>
  );
}

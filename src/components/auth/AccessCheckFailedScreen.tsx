import { CloudOff, LogOut, RefreshCw } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { Button } from '../ui/Button';
import { AccessMessageScreen } from './AccessMessageScreen';

/** בדיקת ההרשאה נכשלה בשל תקלה. אין גישה לנתונים, ואין מעבר אוטומטי לנתוני הדגמה. */
export function AccessCheckFailedScreen() {
  const { signOut, retryAccessCheck } = useAuth();
  return (
    <AccessMessageScreen
      documentTitle="בדיקת ההרשאה נכשלה"
      title="לא ניתן היה לבדוק את ההרשאה"
      tone="warning"
      icon={<CloudOff size={22} />}
      actions={
        <>
          <Button
            variant="primary"
            icon={<RefreshCw size={16} aria-hidden="true" />}
            onClick={retryAccessCheck}
          >
            ניסיון חוזר
          </Button>
          <Button
            icon={<LogOut size={17} className="rtl:-scale-x-100" aria-hidden="true" />}
            onClick={() => {
              void signOut();
            }}
          >
            יציאה
          </Button>
        </>
      }
    >
      <p>
        הכניסה אומתה, אך בדיקת ההרשאה למחקר לא הושלמה – ככל הנראה בשל תקלת תקשורת. עד שההרשאה
        תיבדק בהצלחה לא ייטענו נתונים.
      </p>
    </AccessMessageScreen>
  );
}

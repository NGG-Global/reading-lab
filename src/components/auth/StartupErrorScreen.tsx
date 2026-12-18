import { TriangleAlert } from 'lucide-react';
import { AccessMessageScreen } from './AccessMessageScreen';

/** רכיבי ההתחברות לא נטענו (למשל בשל תקלת רשת). אין מעבר אוטומטי למצב הדגמה. */
export function StartupErrorScreen() {
  return (
    <AccessMessageScreen
      documentTitle="שגיאה בטעינה"
      title="טעינת המערכת נכשלה"
      tone="warning"
      icon={<TriangleAlert size={22} />}
    >
      <p>לא ניתן היה לטעון את רכיבי ההתחברות. יש לבדוק את החיבור לרשת ולרענן את העמוד.</p>
    </AccessMessageScreen>
  );
}

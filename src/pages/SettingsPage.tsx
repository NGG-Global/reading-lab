import { BookOpen, Database, FlaskConical, Info, ShieldCheck, Trash2 } from 'lucide-react';
import { PageIntro } from '../components/PageIntro';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { LtrText } from '../components/ui/LtrText';
import { useStudyData } from '../hooks/useStudyData';
import { listChildren } from '../services/participants';
import { formatNumber } from '../utils/format';

const PRIVACY_PRINCIPLES = [
  'המערכת פועלת בדפדפן בלבד ואינה מחוברת לשרת.',
  'כל הנתונים המוצגים סינתטיים; אין במערכת פרטי נבדקים או נתוני מחקר אמיתיים.',
  'הנתונים נשמרים בזיכרון בלבד ונמחקים עם רענון העמוד או סגירת הלשונית.',
  'אין שימוש בשירותי ניתוח, מעקב או בינה מלאכותית חיצוניים.',
  'אין חיבור ל-Pupil Cloud ואין שימוש במפתחות גישה.',
];

export function SettingsPage() {
  const { dataset, status, isBusy, actionError, loadDemoData, clearData } = useStudyData();

  return (
    <div className="max-w-4xl space-y-5 md:space-y-6">
      <PageIntro>ניהול נתוני ההדגמה ומידע על אופן פעולת המערכת בשלב הנוכחי.</PageIntro>

      <Card
        headingId="demo-data-heading"
        title="נתוני הדגמה"
        icon={<Database size={17} aria-hidden="true" />}
        description="נתונים סינתטיים להתנסות בממשק. טעינה חוזרת מחליפה את הנתונים הקיימים."
      >
        <p className="text-sm text-ink-2" role="status">
          {status === 'loading'
            ? 'בודק את מצב הנתונים…'
            : dataset
              ? `נטענו ${formatNumber(listChildren(dataset.participants).length)} ילדים, ${formatNumber(dataset.sessions.length)} מפגשים ו־${formatNumber(dataset.recordings.length)} קובצי הקלטה.`
              : 'לא נטענו נתונים.'}
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          <Button
            variant="primary"
            icon={<FlaskConical size={18} aria-hidden="true" />}
            disabled={isBusy}
            onClick={() => {
              void loadDemoData();
            }}
          >
            {dataset ? 'טעינה מחדש של נתוני ההדגמה' : 'טעינת נתוני הדגמה'}
          </Button>
          <Button
            icon={<Trash2 size={16} aria-hidden="true" />}
            disabled={isBusy || !dataset}
            onClick={() => {
              void clearData();
            }}
          >
            ניקוי נתוני ההדגמה
          </Button>
        </div>
        {actionError ? (
          <p role="alert" className="mt-3 text-sm text-danger-ink">
            {actionError}
          </p>
        ) : null}
      </Card>

      {dataset ? (
        <Card
          headingId="stories-heading"
          title="ספרי המחקר"
          icon={<BookOpen size={17} aria-hidden="true" />}
          description="זהות הסיפור ושפת ההדפסה נשמרות כמשתנים נפרדים. שם התצוגה באנגלית ניתן לשינוי."
        >
          <ul className="divide-y divide-line text-sm">
            {dataset.stories.map((story) => (
              <li
                key={story.id}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0"
              >
                <span className="font-medium text-ink">{story.titleHe}</span>
                <LtrText className="text-ink-2">{story.titleEn}</LtrText>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card
        headingId="privacy-heading"
        title="פרטיות ואבטחת מידע"
        icon={<ShieldCheck size={17} aria-hidden="true" />}
      >
        <ul className="divide-y divide-line text-sm leading-relaxed text-ink-2">
          {PRIVACY_PRINCIPLES.map((principle) => (
            <li key={principle} className="flex items-start gap-2.5 py-2 first:pt-0 last:pb-0">
              <span
                className="mt-2 size-1.5 shrink-0 rounded-full bg-teal-500"
                aria-hidden="true"
              />
              {principle}
            </li>
          ))}
        </ul>
      </Card>

      <Card
        headingId="about-heading"
        title="אודות המערכת"
        icon={<Info size={17} aria-hidden="true" />}
      >
        <dl className="grid gap-x-10 gap-y-3 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-ink-3">שם המערכת</dt>
          <dd className="font-medium text-ink">
            <LtrText>Daniel Test</LtrText> – ניהול מחקר קשב חזותי בקריאה משותפת
          </dd>
          <dt className="text-ink-3">גרסה</dt>
          <dd className="font-medium text-ink">
            <LtrText>{__APP_VERSION__}</LtrText>
          </dd>
          <dt className="text-ink-3">שלב פיתוח</dt>
          <dd className="font-medium text-ink">
            שלב 5 – ייבוא, בדיקת תקינות וייצוא מקומיים, בזיכרון הדפדפן בלבד
          </dd>
        </dl>
      </Card>
    </div>
  );
}

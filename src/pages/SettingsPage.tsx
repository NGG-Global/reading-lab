import { FlaskConical, Trash2 } from 'lucide-react';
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
    <div className="space-y-5 md:space-y-6">
      <PageIntro>ניהול נתוני ההדגמה ומידע על אופן פעולת המערכת בשלב הנוכחי.</PageIntro>

      <Card
        headingId="demo-data-heading"
        title="נתוני הדגמה"
        description="נתונים סינתטיים להתנסות בממשק. טעינה חוזרת מחליפה את הנתונים הקיימים."
      >
        <p className="text-sm text-slate-700" role="status">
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
          <p role="alert" className="mt-3 text-sm text-red-700">
            {actionError}
          </p>
        ) : null}
      </Card>

      {dataset ? (
        <Card
          headingId="stories-heading"
          title="ספרי המחקר"
          description="זהות הסיפור ושפת ההדפסה נשמרות כמשתנים נפרדים. שם התצוגה באנגלית ניתן לשינוי."
        >
          <ul className="divide-y divide-line text-sm">
            {dataset.stories.map((story) => (
              <li key={story.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
                <span className="font-medium text-navy-900">{story.titleHe}</span>
                <LtrText>{story.titleEn}</LtrText>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card headingId="privacy-heading" title="פרטיות ואבטחת מידע">
        <ul className="list-disc space-y-1.5 ps-5 text-sm leading-relaxed text-slate-700 marker:text-teal-600">
          {PRIVACY_PRINCIPLES.map((principle) => (
            <li key={principle}>{principle}</li>
          ))}
        </ul>
      </Card>

      <Card headingId="about-heading" title="אודות המערכת">
        <dl className="grid gap-x-8 gap-y-3 text-sm sm:grid-cols-[auto_1fr]">
          <dt className="text-slate-600">שם המערכת</dt>
          <dd className="font-medium text-navy-900">
            <LtrText>Reading Lab</LtrText> – מעבדת קריאה משותפת
          </dd>
          <dt className="text-slate-600">גרסה</dt>
          <dd className="font-medium text-navy-900">
            <LtrText>{__APP_VERSION__}</LtrText>
          </dd>
          <dt className="text-slate-600">שלב פיתוח</dt>
          <dd className="font-medium text-navy-900">
            שלב 3 – מודל הנתונים המחקרי: מפגשים, תנאי ניסוי, הקלטות ושאלונים
          </dd>
        </dl>
      </Card>
    </div>
  );
}

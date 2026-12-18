import {
  ArrowLeftRight,
  BookOpen,
  Database,
  FlaskConical,
  Info,
  LogOut,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { PageIntro } from '../components/PageIntro';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { LtrText } from '../components/ui/LtrText';
import { useStudyData } from '../hooks/useStudyData';
import { useUnsavedGuard } from '../hooks/useUnsavedGuard';
import { useCapabilities, useWorkspace } from '../hooks/useWorkspace';
import type { AuthorizedStudy } from '../models';
import { accessModeLabel } from '../services/capabilities';
import { listChildren } from '../services/participants';
import { formatClockTime, formatNumber, MISSING_VALUE } from '../utils/format';
import { DATA_CLASSIFICATION_LABELS, STUDY_ROLE_LABELS, SYNC_STATUS_LABELS } from '../utils/labels';

const DEMO_PRIVACY_PRINCIPLES = [
  'במצב הדגמה המערכת פועלת בדפדפן בלבד ואינה מחוברת לשרת או למסד הנתונים.',
  'כל הנתונים המוצגים סינתטיים; אין במערכת פרטי נבדקים או נתוני מחקר אמיתיים.',
  'הנתונים נשמרים בזיכרון בלבד ונמחקים עם רענון העמוד או סגירת הלשונית.',
  'אין שימוש בשירותי ניתוח, מעקב או בינה מלאכותית חיצוניים.',
  'אין חיבור ל-Pupil Cloud ואין שימוש במפתחות גישה.',
];

const DATABASE_PRIVACY_PRINCIPLES = [
  'הכניסה היא לחשבון שהוקם על ידי מנהל/ת המחקר בלבד; אין הרשמה עצמית.',
  'הגישה לנתונים מותנית בחברות פעילה במחקר, ונאכפת במסד הנתונים עצמו (Row Level Security).',
  'ההתחברות והנתונים מוחזקים בזיכרון הדפדפן בלבד ונמחקים ביציאה, ברענון העמוד או בסגירתו.',
  'צופים רואים את הנתונים בלבד; חוקרים יוצרים ומעדכנים; מנהלי מחקר גם מעבירים לארכיון. ההרשאה נאכפת בשרת, לא בדפדפן.',
  'כל שמירה נשלחת כפעולה אחת, נבדקת מול הגרסה שנערכה, ואינה דורסת עדכון של חוקר/ת אחר/ת.',
  'רשומות אינן נמחקות. ייצוא וגיבוי של נתוני מסד הנתונים אינם זמינים בשלב זה.',
  'הדפדפן פונה רק לאתר עצמו ולפרויקט מסד הנתונים שהוגדר; אין שירותי ניתוח, מעקב או בינה מלאכותית חיצוניים.',
  'אין חיבור ל-Pupil Cloud.',
];

interface AccountCardProps {
  study: AuthorizedStudy;
  onSignOut: () => void;
  onSwitchStudy: (() => void) | null;
}

function AccountCard({ study, onSignOut, onSwitchStudy }: AccountCardProps) {
  const capabilities = useCapabilities();
  const { hasUnsavedWork, sync } = useStudyData();
  const { guard, dialog } = useUnsavedGuard(hasUnsavedWork);
  return (
    <Card
      headingId="account-heading"
      title="החשבון והמחקר"
      icon={<Database size={17} aria-hidden="true" />}
      description="ההרשאה נקבעת על ידי מנהל/ת המחקר ונבדקת מחדש במהלך העבודה."
    >
      <dl className="grid gap-x-10 gap-y-3 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-ink-3">קוד חוקר/ת</dt>
        <dd className="font-medium text-ink">
          {study.researcherCode ? <LtrText mono>{study.researcherCode}</LtrText> : 'לא הוגדר'}
        </dd>
        <dt className="text-ink-3">מחקר</dt>
        <dd className="font-medium text-ink">{study.studyName}</dd>
        <dt className="text-ink-3">תפקיד</dt>
        <dd className="font-medium text-ink">{STUDY_ROLE_LABELS[study.role]}</dd>
        <dt className="text-ink-3">סיווג הנתונים</dt>
        <dd className="font-medium text-ink">{DATA_CLASSIFICATION_LABELS[study.dataOrigin]}</dd>
        <dt className="text-ink-3">אופן הגישה</dt>
        <dd className="font-medium text-ink">
          {study.isArchived ? 'קריאה בלבד – המחקר הועבר לארכיון' : accessModeLabel(capabilities)}
        </dd>
        <dt className="text-ink-3">מצב החיבור</dt>
        <dd className="font-medium text-ink">{SYNC_STATUS_LABELS[sync.status]}</dd>
        <dt className="text-ink-3">סנכרון אחרון</dt>
        <dd className="font-medium text-ink">
          {sync.lastSyncedAt ? <LtrText>{formatClockTime(sync.lastSyncedAt)}</LtrText> : MISSING_VALUE}
        </dd>
      </dl>
      <div className="mt-5 flex flex-wrap gap-3">
        {onSwitchStudy ? (
          <Button
            icon={<ArrowLeftRight size={17} aria-hidden="true" />}
            onClick={() => {
              guard(onSwitchStudy);
            }}
          >
            החלפת מחקר
          </Button>
        ) : null}
        <Button
          icon={<LogOut size={17} className="rtl:-scale-x-100" aria-hidden="true" />}
          onClick={() => {
            guard(onSignOut);
          }}
        >
          יציאה מהמערכת
        </Button>
      </div>
      <p className="mt-2 text-[0.8125rem] text-ink-3">
        ביציאה או בהחלפת מחקר נמחקים מזיכרון הדפדפן כל נתוני המחקר שנטענו.
      </p>
      {dialog}
    </Card>
  );
}

/** נתוני ההדגמה: טעינה וניקוי. מוצג במצב הדגמה בלבד. */
function DemoDataCard() {
  const { dataset, status, isBusy, actionError, loadDemoData, clearData } = useStudyData();
  return (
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
  );
}

export function SettingsPage() {
  const workspace = useWorkspace();
  const { dataset } = useStudyData();
  const isDatabase = workspace.kind === 'database';
  const principles = isDatabase ? DATABASE_PRIVACY_PRINCIPLES : DEMO_PRIVACY_PRINCIPLES;

  return (
    <div className="max-w-4xl space-y-5 md:space-y-6">
      <PageIntro>
        {isDatabase
          ? 'פרטי החשבון וההרשאה, ומידע על אופן פעולת המערכת בשלב הנוכחי.'
          : 'ניהול נתוני ההדגמה ומידע על אופן פעולת המערכת בשלב הנוכחי.'}
      </PageIntro>

      {workspace.kind === 'database' ? (
        <AccountCard
          study={workspace.study}
          onSignOut={workspace.onSignOut}
          onSwitchStudy={workspace.onSwitchStudy}
        />
      ) : (
        <DemoDataCard />
      )}

      {dataset ? (
        <Card
          headingId="stories-heading"
          title="ספרי המחקר"
          icon={<BookOpen size={17} aria-hidden="true" />}
          description="זהות הסיפור ושפת ההדפסה נשמרות כמשתנים נפרדים. שם התצוגה באנגלית ניתן לשינוי."
        >
          {dataset.stories.length === 0 ? (
            <p className="text-sm text-ink-2">לא הוגדרו ספרים במחקר זה.</p>
          ) : null}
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
          {principles.map((principle) => (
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
          <dd className="font-medium text-ink">שלב 8 – נתוני מחקר משותפים ושמורים במסד הנתונים</dd>
          <dt className="text-ink-3">אופן פעולה</dt>
          <dd className="font-medium text-ink">
            {workspace.kind === 'database'
              ? 'מחובר למסד הנתונים המשותף'
              : workspace.onExit
                ? 'מצב הדגמה – ללא חיבור למסד הנתונים'
                : 'גרסת הדגמה בלבד – ללא חיבור למסד נתונים'}
          </dd>
        </dl>
      </Card>
    </div>
  );
}

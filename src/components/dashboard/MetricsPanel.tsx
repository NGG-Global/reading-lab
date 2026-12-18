import {
  Baby,
  CalendarCheck,
  ClipboardCheck,
  Hourglass,
  Route,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { StudySummary } from '../../models';
import type { DashboardMetricKey } from '../../services/participantTable';
import { formatNumber, formatPercent } from '../../utils/format';
import { Badge } from '../ui/Badge';
import { LtrText } from '../ui/LtrText';
import { Meter } from '../ui/Meter';

interface MetricProps {
  icon: LucideIcon;
  label: ReactNode;
  value: string;
  /** ערך משני קטן לצד הערך הראשי, למשל "/ 40". */
  suffix?: string;
  children: ReactNode;
  onSelect: () => void;
}

/**
 * מדד בודד. שלוש השורות (תווית, ערך, פירוט) מיושרות לרשת של הלוח כולו (subgrid),
 * כך שהערכים של מדדים סמוכים נשארים על קו אחד גם כאשר תווית נשברת לשתי שורות.
 * התווית היא כפתור ששטח הלחיצה שלו מכסה את המדד כולו, כך שמבנה רשימת ההגדרות נשמר.
 */
function Metric({ icon: Icon, label, value, suffix, children, onSelect }: MetricProps) {
  return (
    <div className="relative row-span-3 grid grid-rows-subgrid gap-y-0 bg-surface px-4 py-4 transition-colors duration-150 focus-within:bg-surface-hover hover:bg-surface-hover md:px-5">
      <dt className="flex items-start gap-2 text-[0.8125rem] leading-snug text-ink-2">
        <Icon
          size={15}
          strokeWidth={1.75}
          className="mt-0.5 shrink-0 text-ink-3"
          aria-hidden="true"
        />
        <button
          type="button"
          onClick={onSelect}
          className="text-start underline decoration-line-strong underline-offset-4 after:absolute after:inset-0 hover:decoration-accent focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent"
        >
          {label}
          <span className="sr-only"> – הצגה בטבלת הנבדקים</span>
        </button>
      </dt>
      {/* הסיומת ("/ 40") מוצגת ב-CSS, כדי שתוכן הערך עצמו יישאר המספר בלבד. */}
      <dd
        data-suffix={suffix}
        className="flex items-baseline pt-3 text-metric font-semibold text-ink-brand tabular-nums after:ms-1.5 after:text-sm after:font-normal after:tracking-normal after:text-ink-3 after:content-[attr(data-suffix)]"
      >
        {value}
      </dd>
      <dd className="pt-2.5 text-xs leading-snug text-ink-3">{children}</dd>
    </div>
  );
}

interface MetricsPanelProps {
  summary: StudySummary;
  /** לחיצה על מדד פותחת את טבלת הנבדקים עם הסינון המתאים. */
  onSelectMetric: (metric: DashboardMetricKey) => void;
}

/**
 * ששת מדדי המחקר המרכזיים, ברצועה אחת המחולקת בקווי הפרדה דקים.
 * ילדים, מפגשים והקלטות נספרים בנפרד; הורים מלווים אינם נספרים.
 */
export function MetricsPanel({ summary, onSelectMetric }: MetricsPanelProps) {
  const { children, sessions, cdi, recordings, mapping } = summary;
  const awaitingReview = recordings.notReviewed + recordings.requiresReview;
  const select = (metric: DashboardMetricKey) => () => {
    onSelectMetric(metric);
  };

  return (
    <section
      aria-labelledby="metrics-heading"
      className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs"
    >
      <h2 id="metrics-heading" className="sr-only">
        מדדי המחקר
      </h2>
      <dl className="grid grid-cols-2 gap-px bg-line md:grid-cols-3 2xl:grid-cols-6">
        <Metric
          icon={Users}
          label="נבדקים רשומים"
          value={formatNumber(children.registered)}
          onSelect={select('registered')}
        >
          ילדים מ־{formatNumber(children.families)} משפחות
          {children.withdrawn > 0 ? `, מהם פרשו ${formatNumber(children.withdrawn)}` : null}
        </Metric>

        <Metric
          icon={Baby}
          label="ילדים משתתפים"
          value={formatNumber(children.participating)}
          suffix={`/ ${formatNumber(children.registered)}`}
          onSelect={select('participating')}
        >
          השתתפו במפגש אחד לפחות, מתוך {formatNumber(children.registered)} רשומים
        </Metric>

        <Metric
          icon={CalendarCheck}
          label="מפגשים שהושלמו"
          value={formatNumber(sessions.completed)}
          onSelect={select('sessions')}
        >
          בהשתתפות מלאה: {formatNumber(sessions.participation.full)}, חלקית:{' '}
          {formatNumber(sessions.participation.partial)}. מתוכננים:{' '}
          {formatNumber(sessions.scheduled)}
        </Metric>

        <Metric
          icon={ClipboardCheck}
          label={
            <>
              שאלוני <LtrText>CDI-III</LtrText> שהושלמו
            </>
          }
          value={formatNumber(cdi.completed)}
          suffix={`/ ${formatNumber(cdi.expected)}`}
          onSelect={select('questionnaires')}
        >
          מתוך {formatNumber(cdi.expected)} ילדים רשומים
          {cdi.missing > 0 ? `, ל־${formatNumber(cdi.missing)} אין רשומת שאלון` : null}
        </Metric>

        <Metric
          icon={Hourglass}
          label="הקלטות ממתינות לבקרת איכות"
          value={formatNumber(awaitingReview)}
          onSelect={select('review')}
        >
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            טרם נבדקו: {formatNumber(recordings.notReviewed)}, דורשות בדיקה נוספת:{' '}
            {formatNumber(recordings.requiresReview)}
            {awaitingReview > 0 ? (
              <Badge tone="warning" className="h-5 px-1.5 text-2xs">
                לטיפול
              </Badge>
            ) : null}
          </span>
        </Metric>

        <Metric
          icon={Route}
          label="התקדמות המיפוי"
          value={formatPercent(mapping.percent)}
          onSelect={select('mapping')}
        >
          {mapping.percent === null ? (
            'אין עדיין הקלטות מאושרות למיפוי'
          ) : (
            <>
              <Meter percent={mapping.percent} label="התקדמות המיפוי" />
              <span className="mt-2 block">
                מופו {formatNumber(mapping.completed)} מתוך {formatNumber(mapping.eligible)} הקלטות
                מאושרות
              </span>
            </>
          )}
        </Metric>
      </dl>
    </section>
  );
}

import {
  Baby,
  CalendarCheck,
  ClipboardCheck,
  Hourglass,
  Map as MapIcon,
  Users,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { StudySummary } from '../../models';
import { formatNumber, formatPercent } from '../../utils/format';
import { Badge } from '../ui/Badge';
import { LtrText } from '../ui/LtrText';
import { Meter } from '../ui/Meter';

interface MetricProps {
  icon: LucideIcon;
  label: ReactNode;
  value: string;
  children: ReactNode;
}

/**
 * מדד בודד. שלוש השורות (תווית, ערך, פירוט) מיושרות לרשת של הלוח כולו (subgrid),
 * כך שהערכים של מדדים סמוכים נשארים על קו אחד גם כאשר תווית נשברת לשתי שורות.
 */
function Metric({ icon: Icon, label, value, children }: MetricProps) {
  return (
    <div className="row-span-3 grid grid-rows-subgrid gap-y-0 bg-white p-4 md:p-5">
      <dt className="flex items-start gap-2 text-sm leading-snug text-slate-600">
        <Icon size={16} className="mt-0.5 shrink-0 text-navy-400" aria-hidden="true" />
        <span>{label}</span>
      </dt>
      <dd className="pt-3 text-3xl leading-none font-semibold text-navy-900 md:text-4xl">
        {value}
      </dd>
      <dd className="pt-2 text-sm leading-snug text-slate-600">{children}</dd>
    </div>
  );
}

interface MetricsPanelProps {
  summary: StudySummary;
}

/**
 * ששת מדדי המחקר המרכזיים, בלוח אחד המחולק בקווי הפרדה דקים.
 * ילדים, מפגשים והקלטות נספרים בנפרד; הורים מלווים אינם נספרים.
 */
export function MetricsPanel({ summary }: MetricsPanelProps) {
  const { children, sessions, cdi, recordings, mapping } = summary;
  const awaitingReview = recordings.notReviewed + recordings.requiresReview;

  return (
    <section
      aria-labelledby="metrics-heading"
      className="overflow-hidden rounded-lg border border-line bg-white"
    >
      <h2 id="metrics-heading" className="sr-only">
        מדדי המחקר
      </h2>
      <dl className="grid grid-cols-2 gap-px bg-line lg:grid-cols-3">
        <Metric icon={Users} label="נבדקים רשומים" value={formatNumber(children.registered)}>
          ילדים מ־{formatNumber(children.families)} משפחות
          {children.withdrawn > 0 ? `, מהם פרשו ${formatNumber(children.withdrawn)}` : null}
        </Metric>

        <Metric icon={Baby} label="ילדים משתתפים" value={formatNumber(children.participating)}>
          השתתפו במפגש אחד לפחות, מתוך {formatNumber(children.registered)} רשומים
        </Metric>

        <Metric
          icon={CalendarCheck}
          label="מפגשים שהושלמו"
          value={formatNumber(sessions.completed)}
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
        >
          מתוך {formatNumber(cdi.expected)} ילדים רשומים
          {cdi.missing > 0 ? `, ל־${formatNumber(cdi.missing)} אין רשומת שאלון` : null}
        </Metric>

        <Metric
          icon={Hourglass}
          label="הקלטות ממתינות לבקרת איכות"
          value={formatNumber(awaitingReview)}
        >
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            טרם נבדקו: {formatNumber(recordings.notReviewed)}, דורשות בדיקה נוספת:{' '}
            {formatNumber(recordings.requiresReview)}
            {awaitingReview > 0 ? <Badge tone="amber">לטיפול</Badge> : null}
          </span>
        </Metric>

        <Metric icon={MapIcon} label="התקדמות המיפוי" value={formatPercent(mapping.percent)}>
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

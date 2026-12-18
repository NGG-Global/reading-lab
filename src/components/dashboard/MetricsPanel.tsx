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
import { formatNumber, formatPercent, toPercent } from '../../utils/format';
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
}

/**
 * מדד בודד. שלוש השורות (תווית, ערך, פירוט) מיושרות לרשת של הלוח כולו (subgrid),
 * כך שהערכים של מדדים סמוכים נשארים על קו אחד גם כאשר תווית נשברת לשתי שורות.
 */
function Metric({ icon: Icon, label, value, suffix, children }: MetricProps) {
  return (
    <div className="row-span-3 grid grid-rows-subgrid gap-y-0 bg-surface px-4 py-4 md:px-5">
      <dt className="flex items-start gap-2 text-[0.8125rem] leading-snug text-ink-2">
        <Icon
          size={15}
          strokeWidth={1.75}
          className="mt-0.5 shrink-0 text-ink-3"
          aria-hidden="true"
        />
        <span>{label}</span>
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
}

/** ששת מדדי המחקר המרכזיים, ברצועה אחת המחולקת בקווי הפרדה דקים. */
export function MetricsPanel({ summary }: MetricsPanelProps) {
  const { participants, sessions, cdi, recordings, mapping } = summary;

  return (
    <section
      aria-labelledby="metrics-heading"
      className="overflow-hidden rounded-xl border border-line bg-surface shadow-xs"
    >
      <h2 id="metrics-heading" className="sr-only">
        מדדי המחקר
      </h2>
      <dl className="grid grid-cols-2 gap-px bg-line md:grid-cols-3 2xl:grid-cols-6">
        <Metric icon={Users} label="נבדקים רשומים" value={formatNumber(participants.registered)}>
          ילדים {formatNumber(participants.children)} · הורים מלווים{' '}
          {formatNumber(participants.caregivers)}
        </Metric>

        <Metric
          icon={Baby}
          label="ילדים משתתפים"
          value={formatNumber(summary.participatingChildren)}
          suffix={`/ ${formatNumber(participants.children)}`}
        >
          <Meter
            percent={toPercent(summary.participatingChildren, participants.children)}
            label="שיעור הילדים המשתתפים"
          />
          <span className="mt-2 block">השלימו מפגש אחד לפחות</span>
        </Metric>

        <Metric
          icon={CalendarCheck}
          label="מפגשים שהושלמו"
          value={formatNumber(sessions.completed)}
        >
          מתוזמנים {formatNumber(sessions.scheduled)} · בוטלו {formatNumber(sessions.cancelled)}
        </Metric>

        <Metric
          icon={ClipboardCheck}
          label={
            <>
              שאלוני <LtrText>CDI-III</LtrText> שהושלמו
            </>
          }
          value={formatNumber(cdi.completed)}
          suffix={`/ ${formatNumber(cdi.total)}`}
        >
          <Meter percent={toPercent(cdi.completed, cdi.total)} label="שיעור השאלונים שהושלמו" />
          <span className="mt-2 block">שאלון אחד לכל ילד/ה</span>
        </Metric>

        <Metric
          icon={Hourglass}
          label="הקלטות ממתינות לבקרת איכות"
          value={formatNumber(recordings.pendingReview)}
        >
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            מתוך {formatNumber(recordings.total)} הקלטות
            {recordings.pendingReview > 0 ? (
              <Badge tone="warning" className="h-5 px-1.5 text-2xs">
                לטיפול
              </Badge>
            ) : null}
          </span>
        </Metric>

        <Metric icon={Route} label="התקדמות המיפוי" value={formatPercent(mapping.percent)}>
          <Meter percent={mapping.percent} label="התקדמות המיפוי" />
          <span className="mt-2 block">
            {formatNumber(mapping.completed)} מתוך {formatNumber(mapping.eligible)} הקלטות מאושרות
          </span>
        </Metric>
      </dl>
    </section>
  );
}

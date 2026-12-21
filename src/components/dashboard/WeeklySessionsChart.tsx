import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipContentProps,
} from 'recharts';
import type { WeeklySessionCount } from '../../models';
import { formatDate, formatDayMonth, formatNumber } from '../../utils/format';
import { LtrText } from '../ui/LtrText';
import { CHART_COLORS } from './chartTheme';

function WeekTooltip({ active, payload }: TooltipContentProps) {
  const point = payload[0]?.payload as WeeklySessionCount | undefined;
  if (!active || !point) return null;

  return (
    <div
      dir="rtl"
      className="rounded-md border border-line bg-surface px-3 py-2 text-[0.8125rem] shadow-overlay"
    >
      <p className="font-semibold text-ink">ניסויים: {formatNumber(point.count)}</p>
      <p className="text-ink-3">
        שבוע שמתחיל ב־<LtrText>{formatDate(point.weekStart)}</LtrText>
      </p>
    </div>
  );
}

interface WeeklySessionsChartProps {
  weeks: readonly WeeklySessionCount[];
}

/**
 * תרשים עמודות של ניסויים בכל שבוע, לפי תאריך ההקלטה.
 * ציר הזמן מוצג משמאל לימין, כמקובל בתרשימים מדעיים, ולכן המכל מוגדר `dir="ltr"`.
 * הרכיב נטען בנפרד (lazy), כדי שספריית התרשימים לא תכביד על הטעינה הראשונית.
 */
export default function WeeklySessionsChart({ weeks }: WeeklySessionsChartProps) {
  return (
    <div dir="ltr" className="h-60 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={[...weeks]} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} />
          <XAxis
            dataKey="weekStart"
            tickFormatter={formatDayMonth}
            tickLine={false}
            axisLine={{ stroke: CHART_COLORS.axis }}
            tick={{ fontSize: 12, fill: CHART_COLORS.tick }}
            tickMargin={6}
          />
          <YAxis
            allowDecimals={false}
            width={44}
            label={{
              value: 'ניסויים',
              angle: -90,
              position: 'insideLeft',
              offset: 10,
              style: { fontSize: 11, fill: CHART_COLORS.tick, textAnchor: 'middle' },
            }}
            tickLine={false}
            axisLine={false}
            tick={{ fontSize: 12, fill: CHART_COLORS.tick }}
          />
          <Tooltip content={WeekTooltip} cursor={{ fill: CHART_COLORS.cursor }} />
          <Bar
            dataKey="count"
            fill={CHART_COLORS.series}
            activeBar={{ fill: CHART_COLORS.seriesActive }}
            radius={[3, 3, 0, 0]}
            maxBarSize={28}
            isAnimationActive={false}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

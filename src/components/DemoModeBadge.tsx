import { FlaskConical } from 'lucide-react';

/** מחוון קבוע בכותרת העליונה: המערכת פועלת במצב הדגמה. */
export function DemoModeBadge() {
  return (
    <p className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border border-warning-line bg-warning-soft px-2.5 text-xs font-semibold text-warning-ink">
      <FlaskConical size={14} aria-hidden="true" />
      מצב הדגמה
      <span className="hidden font-normal xl:inline">– נתונים סינתטיים בלבד</span>
    </p>
  );
}

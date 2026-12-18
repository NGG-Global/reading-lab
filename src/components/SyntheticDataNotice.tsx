import { FlaskConical } from 'lucide-react';
import type { ReactNode } from 'react';

interface SyntheticDataNoticeProps {
  actions?: ReactNode;
}

/** הודעה המבהירה שהנתונים המוצגים סינתטיים. מוצגת בכל עמוד שבו מופיעים נתונים. */
export function SyntheticDataNotice({ actions }: SyntheticDataNoticeProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2.5 text-sm text-amber-950">
        <FlaskConical size={18} className="mt-0.5 shrink-0 text-amber-700" aria-hidden="true" />
        <span>
          <strong className="font-semibold">נתוני הדגמה סינתטיים.</strong> כל הרשומות נוצרו באופן
          אוטומטי לצורך התנסות בממשק, ואינן מייצגות נבדקים או ממצאי מחקר.
        </span>
      </p>
      {actions}
    </div>
  );
}

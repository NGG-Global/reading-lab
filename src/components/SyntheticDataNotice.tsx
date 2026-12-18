import { FlaskConical } from 'lucide-react';
import type { ReactNode } from 'react';

interface SyntheticDataNoticeProps {
  actions?: ReactNode;
}

/** הודעה המבהירה שהנתונים המוצגים סינתטיים. מוצגת בכל עמוד שבו מופיעים נתונים. */
export function SyntheticDataNotice({ actions }: SyntheticDataNoticeProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border border-warning-line bg-warning-soft py-2 ps-3 pe-2">
      <p className="flex min-w-0 flex-1 basis-72 items-start gap-2 text-[0.8125rem] leading-5 text-[#5c3a0a]">
        <FlaskConical size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
        <span>
          <strong className="font-semibold">נתוני הדגמה סינתטיים.</strong> כל הרשומות נוצרו באופן
          אוטומטי לצורך התנסות בממשק, ואינן מייצגות נבדקים או ממצאי מחקר.
        </span>
      </p>
      {actions}
    </div>
  );
}

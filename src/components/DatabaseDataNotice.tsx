import { Database, FlaskConical } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AuthorizedStudy } from '../models';
import { cn } from '../utils/cn';

interface DatabaseDataNoticeProps {
  study: AuthorizedStudy;
  actions?: ReactNode;
}

/**
 * הודעה לנתונים שנקראו ממסד הנתונים. מציינת את סיווג המחקר כפי שהוגדר במסד, ואת
 * העובדה שהנתונים מוחזקים בדפדפן בזיכרון בלבד ונמחקים ממנו ביציאה.
 */
export function DatabaseDataNotice({ study, actions }: DatabaseDataNoticeProps) {
  const isSynthetic = study.dataOrigin === 'synthetic';
  const Icon = isSynthetic ? FlaskConical : Database;
  return (
    <div
      className={cn(
        'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg border py-2 ps-3 pe-2',
        isSynthetic ? 'border-warning-line bg-warning-soft' : 'border-line bg-info-soft',
      )}
    >
      <p
        className={cn(
          'flex min-w-0 flex-1 basis-72 items-start gap-2 text-[0.8125rem] leading-5',
          isSynthetic ? 'text-[#5c3a0a]' : 'text-info-ink',
        )}
      >
        <Icon
          size={16}
          className={cn('mt-0.5 shrink-0', isSynthetic ? 'text-warning' : 'text-info')}
          aria-hidden="true"
        />
        <span>
          <strong className="font-semibold">
            {isSynthetic
              ? 'נתונים סינתטיים ממסד הנתונים.'
              : study.dataOrigin === 'imported'
                ? 'נתונים מיובאים ממסד הנתונים.'
                : 'נתוני מחקר ממסד הנתונים.'}
          </strong>{' '}
          {isSynthetic
            ? 'המחקר מסווג במסד כמחקר עם נתונים סינתטיים, שאינם מייצגים נבדקים אמיתיים. '
            : null}
          הנתונים נשמרים במסד הנתונים המשותף לפי ההרשאה במחקר; בדפדפן הם מוחזקים בזיכרון בלבד
          ונמחקים ממנו ביציאה מהמערכת או בהחלפת מחקר.
        </span>
      </p>
      {actions}
    </div>
  );
}

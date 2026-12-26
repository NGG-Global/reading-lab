import { ExternalLink } from 'lucide-react';
import { useWorkspace } from '../../hooks/useWorkspace';
import type { Recording } from '../../models';
import { formatDate, formatDuration } from '../../utils/format';
import { researchLocalTime } from '../../utils/researchTime';
import { LtrText } from '../ui/LtrText';

interface PupilCloudWatchLinkProps {
  recording: Recording;
  /** קוד הנבדק, או `null` להקלטה ללא נבדק. */
  participantCode: string | null;
}

/**
 * מעבר לצפייה בהקלטה ב-Pupil Cloud, עם הפרטים שלפיהם מאתרים אותה שם. אין כתובת מתועדת
 * להקלטה בודדת, ולכן הקישור קבוע ואינו נושא מזהה או פרט כלשהו; האפליקציה עצמה אינה
 * פונה ל-Pupil Cloud. מוצג רק להקלטה מקושרת, ולא בהדגמה, שהקלטותיה בדויות.
 */
export function PupilCloudWatchLink({ recording, participantCode }: PupilCloudWatchLinkProps) {
  const workspace = useWorkspace();
  if (workspace.kind === 'demo' || recording.pupilCloudId === null) return null;
  const local = researchLocalTime(recording.recordedAt);

  return (
    <div className="space-y-2 text-sm">
      {/* הכתובת נכתבת כאן במפורש: validate-dist מתיר אותה כיעד של קישור בלבד. */}
      <a
        href="https://cloud.pupil-labs.com/"
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-line-strong bg-surface px-4 font-medium text-ink shadow-xs transition-colors hover:border-navy-300 hover:bg-surface-hover"
      >
        <ExternalLink size={16} aria-hidden="true" />
        צפייה ב-Pupil Cloud
        <span className="sr-only"> (נפתח בלשונית חדשה)</span>
      </a>
      <p className="text-ink">
        לאיתור ההקלטה:{' '}
        {participantCode === null ? null : (
          <>
            נבדק <LtrText mono>{participantCode}</LtrText>
            {' · '}
          </>
        )}
        {local === null ? (
          'מועד ההקלטה לא ידוע'
        ) : (
          <>
            <LtrText>{formatDate(local.date)}</LtrText> בשעה <LtrText>{local.time}</LtrText> (שעון ישראל)
          </>
        )}
        {' · '}
        {recording.durationSeconds === null ? (
          'משך לא ידוע'
        ) : (
          <>
            משך <LtrText>{formatDuration(recording.durationSeconds)}</LtrText> דקות
          </>
        )}
      </p>
      <p className="text-xs leading-relaxed text-ink-2">
        הקישור פותח את Pupil Cloud ולא את ההקלטה עצמה. נדרש חשבון שהוזמן לסביבת העבודה של המחקר; לצפייה בלבד מספיק תפקיד Viewer.
      </p>
    </div>
  );
}

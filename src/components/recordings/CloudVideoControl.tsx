import { CircleAlert, CloudDownload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useRecordingViews } from '../../hooks/useRecordingViews';
import type { Recording } from '../../models';
import { formatFileSize, formatNumber } from '../../utils/format';
import { RECORDING_VIEW_FAILURE_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';

/**
 * פתיחת וידאו ההקלטה ישירות מ-Pupil Cloud, בלי לשמור עותק: אישור, התקדמות, ביטול וכישלון.
 * אינו מוצג כשהצפייה אינה מוצעת לתפקיד או כשההקלטה כבר פתוחה.
 */
export function CloudVideoControl({ recording }: { recording: Recording }) {
  const { isOffered, job, viewOf } = useRecordingViews();
  const holderRef = useRef<HTMLDivElement>(null);
  const isOpen = viewOf(recording.id) !== null;
  const state = isOpen ? 'open' : job?.recordingId === recording.id ? job.status : 'idle';
  // הכפתור שהמיקוד היה בו מוסר בכל מעבר; המיקוד נשאר כאן, כדי שהמקלדת תמשיך לפעול במגירה.
  const isFirst = useRef(true);
  useEffect(() => {
    if (!isFirst.current && document.activeElement === document.body) holderRef.current?.focus({ preventScroll: true });
    isFirst.current = false;
  }, [state]);
  if (!isOffered) return null;
  return (
    <div ref={holderRef} tabIndex={-1} role="group" aria-label="צפייה מ-Pupil Cloud" className={isOpen ? 'sr-only' : 'outline-none'}>
      {isOpen ? null : <CloudVideoAction recording={recording} />}
    </div>
  );
}

function CloudVideoAction({ recording }: { recording: Recording }) {
  const { job, open, cancel } = useRecordingViews();
  const [isConfirming, setIsConfirming] = useState(false);
  const own = job?.recordingId === recording.id ? job : null;
  const otherRunning = job?.status === 'running' && own === null;

  if (own?.status === 'running') {
    const share = own.total === null ? null : Math.min(100, Math.floor((own.received / own.total) * 100));
    return (
      <div role="status" className="space-y-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm">
        <p className="text-ink">
          {own.received === 0 ? (
            'Pupil Cloud מכין את ההקלטה…'
          ) : (
            <>
              התקבלו <LtrText>{formatFileSize(own.received)}</LtrText>
              {own.total === null || share === null ? null : (
                <>
                  {' '}
                  מתוך <LtrText>{formatFileSize(own.total)}</LtrText> (<LtrText>{formatNumber(share)}%</LtrText>)
                </>
              )}
            </>
          )}
        </p>
        <p className="text-xs text-ink-2">אפשר להמשיך לעבוד בעמודים האחרים. יש להשאיר את הלשונית פתוחה.</p>
        <Button size="sm" variant="ghost" icon={<X size={15} aria-hidden="true" />} onClick={cancel}>
          ביטול ההעברה
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-2 text-sm">
      <Button
        variant="primary"
        icon={<CloudDownload size={16} aria-hidden="true" />}
        disabled={recording.pupilCloudId === null || otherRunning}
        onClick={() => {
          setIsConfirming(true);
        }}
      >
        צפייה בווידאו מ-Pupil Cloud
      </Button>
      {recording.pupilCloudId === null ? (
        <p className="text-xs text-ink-2">להקלטה אין מזהה Pupil Cloud, ולכן אין מה לפתוח.</p>
      ) : null}
      {otherRunning ? <p className="text-xs text-ink-2">נפתחת כעת הקלטה אחרת. אפשר לפתוח הקלטה אחת בכל פעם.</p> : null}
      {own?.status === 'cancelled' ? (
        <p role="status" className="text-ink-2">
          ההעברה בוטלה.
        </p>
      ) : null}
      {own?.status === 'failed' && own.failure !== null ? (
        <p role="alert" className="flex items-start gap-2 text-danger-ink">
          <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>{RECORDING_VIEW_FAILURE_LABELS[own.failure]}</span>
        </p>
      ) : null}
      {isConfirming ? (
        <ConfirmDialog
          title="צפייה בווידאו מ-Pupil Cloud"
          confirmLabel="פתיחת הווידאו"
          onCancel={() => {
            setIsConfirming(false);
          }}
          onConfirm={() => {
            setIsConfirming(false);
            open(recording);
          }}
        >
          הווידאו ונתוני המבט של ההקלטה יועברו דרך השרת אל הדפדפן לצפייה בביקור זה בלבד. לא נשמר מהם עותק
          במערכת, וההקלטה המקורית אינה משתנה. הווידאו מציג ילדים: יש לצפות בו במקום פרטי. ההעברה עשויה להימשך
          כמה דקות, ונפחה נספר במכסת התעבורה החודשית של Supabase.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

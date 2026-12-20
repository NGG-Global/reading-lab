import { RefreshCw, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useStudyData } from '../../hooks/useStudyData';
import type { RecordHistory, WriteEntity } from '../../models';
import { formatDateTime, formatNumber } from '../../utils/format';
import { HISTORY_ACTION_LABELS, RECORDING_FIELD_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';

type HistoryResult = { status: 'error' } | { status: 'loaded'; history: RecordHistory };
type HistoryState = { status: 'loading' } | HistoryResult;

interface RecordingHistoryProps {
  recordingId: string;
  /** גרסת הרשומה המוצגת. שינוי בגרסה (שמירה או רענון) טוען את ההיסטוריה מחדש. */
  version: number | null;
  /** סוג הרשומה. ברירת המחדל – הקלטה; משמש גם לגרסאות AOI (שלב 16). */
  entity?: WriteEntity;
  /** תוויות לשמות השדות שהשתנו. */
  fieldLabels?: Readonly<Record<string, string>>;
  /** ההודעה כשלא נרשמו שינויים בהפעלה הנוכחית. */
  emptySessionMessage?: string;
}

/**
 * היסטוריית השינויים של הקלטה. בנתונים מקומיים – השינויים מתחילת ההפעלה בדפדפן.
 * במסד הנתונים – יומן הביקורת, שמתעד שמות שדות בלבד (לא ערכים) ושרק מנהלי מחקר
 * רשאים לקרוא; לתפקידים אחרים מוצגת הגרסה הנוכחית בלבד.
 */
export function RecordingHistory({
  recordingId,
  version,
  entity = 'recording',
  fieldLabels = RECORDING_FIELD_LABELS,
  emptySessionMessage = 'לא נרשמו שינויים בהקלטה זו בהפעלה הנוכחית.',
}: RecordingHistoryProps) {
  const { getRecordHistory } = useStudyData();
  const [attempt, setAttempt] = useState(0);
  // התוצאה נשמרת עם מפתח הבקשה; תוצאה של בקשה קודמת מוצגת כטעינה.
  const requestKey = `${recordingId}:${String(version)}:${String(attempt)}`;
  const [result, setResult] = useState<{ key: string; value: HistoryResult } | null>(null);
  const state: HistoryState =
    result?.key === requestKey ? result.value : { status: 'loading' };

  useEffect(() => {
    let isCurrent = true;
    getRecordHistory(entity, recordingId).then(
      (history) => {
        if (isCurrent) setResult({ key: requestKey, value: { status: 'loaded', history } });
      },
      () => {
        if (isCurrent) setResult({ key: requestKey, value: { status: 'error' } });
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [getRecordHistory, entity, recordingId, requestKey]);

  const versionLine =
    version === null ? null : (
      <p className="text-sm text-ink-2">
        הגרסה הנוכחית של הרשומה: <LtrText>{formatNumber(version)}</LtrText>
      </p>
    );

  if (state.status === 'loading') {
    return (
      <p className="text-sm text-ink-2" role="status">
        טוען את היסטוריית השינויים…
      </p>
    );
  }

  if (state.status === 'error') {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-sm text-danger-ink">
          לא ניתן היה לטעון את היסטוריית השינויים. הנתונים המוצגים לא השתנו.
        </p>
        <Button
          size="sm"
          icon={<RefreshCw size={15} aria-hidden="true" />}
          onClick={() => {
            setAttempt((count) => count + 1);
          }}
        >
          ניסיון חוזר
        </Button>
      </div>
    );
  }

  const { history } = state;
  if (history.status === 'restricted') {
    return (
      <div className="space-y-2">
        <p className="flex items-start gap-2 text-sm text-ink-2">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
          <span>
            השינויים נרשמים ביומן הביקורת של מסד הנתונים, ורק מנהלי מחקר רשאים לצפות בו.
          </span>
        </p>
        {versionLine}
      </div>
    );
  }

  const isSession = history.source === 'session';
  return (
    <div className="space-y-3">
      <p className="text-xs leading-relaxed text-ink-3">
        {isSession
          ? 'בנתונים המקומיים נרשמים השינויים מתחילת ההפעלה הנוכחית בדפדפן בלבד.'
          : 'מתוך יומן הביקורת של מסד הנתונים. היומן מתעד את שמות השדות שהשתנו, לא את הערכים.'}
      </p>
      {versionLine}
      {history.entries.length === 0 ? (
        <p className="text-sm text-ink-2">
          {isSession ? emptySessionMessage : 'לא נמצאו רשומות ביומן.'}
        </p>
      ) : (
        <ol className="space-y-2">
          {history.entries.map((entry, index) => (
            <li
              key={`${entry.at}-${String(index)}`}
              className="rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm"
            >
              <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-medium text-ink">{HISTORY_ACTION_LABELS[entry.action]}</span>
                <LtrText className="text-ink-2">{formatDateTime(entry.at)}</LtrText>
                {entry.version === null ? null : (
                  <span className="text-ink-3">
                    גרסה <LtrText>{formatNumber(entry.version)}</LtrText>
                  </span>
                )}
                {isSession ? null : (
                  <span className="text-ink-3">
                    {entry.actor === null ? (
                      'מבצע/ת לא ידוע/ה'
                    ) : (
                      <>
                        על ידי <LtrText mono>{entry.actor}</LtrText>
                      </>
                    )}
                  </span>
                )}
              </p>
              {entry.fields.length > 0 ? (
                <p className="mt-1 text-xs text-ink-2">
                  שדות שעודכנו:{' '}
                  {[...new Set(entry.fields.map((field) => fieldLabels[field] ?? field))].join(', ')}
                </p>
              ) : null}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

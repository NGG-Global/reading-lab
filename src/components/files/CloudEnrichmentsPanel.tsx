import { CloudDownload, List, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CheckFailure } from '../../hooks/dataAcquisitionContext';
import { usePupilCloud } from '../../hooks/usePupilCloud';
import type { CloudEnrichmentList, ResearchFileSnapshot } from '../../models';
import { PupilCloudError, toPupilCloudFailure, toPupilServiceReason } from '../../repositories';
import { lastImportOf } from '../../services/enrichmentImport';
import { formatDateTime, formatFileSize, formatNumber } from '../../utils/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { checkFailureText } from './acquisitionText';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface CloudEnrichmentsPanelProps {
  snapshot: ResearchFileSnapshot;
  disabled: boolean;
  /** ארכיון שהורד בשלמותו, לבדיקה. דבר עוד לא נשמר. */
  onArchive: (enrichmentId: string, bytes: Uint8Array) => Promise<void>;
  /** הורדה שנכשלה, לרישום ביומן. */
  onFailure: (enrichmentId: string, failure: CheckFailure) => void;
}

function failureOf(error: unknown): CheckFailure {
  return {
    failure: toPupilCloudFailure(error),
    reason: toPupilServiceReason(error),
    retryAfterSeconds: error instanceof PupilCloudError ? error.retryAfterSeconds : null,
  };
}

/**
 * העשרות מ-Pupil Cloud: רשימה, או מזהה שהוזן ידנית. שתי הכתובות מופיעות בדוגמאות רשמיות
 * של Pupil Labs אבל לא במפרט, ולכן הן כבויות בשרת עד שמנהל/ת מפעיל/ה אותן.
 */
export function CloudEnrichmentsPanel({ snapshot, disabled, onArchive, onFailure }: CloudEnrichmentsPanelProps) {
  const gateway = usePupilCloud();
  const [list, setList] = useState<CloudEnrichmentList | null>(null);
  const [failure, setFailure] = useState<CheckFailure | null>(null);
  const [listing, setListing] = useState(false);
  const [active, setActive] = useState<{ id: string; received: number; total: number | null } | null>(null);
  const [typedId, setTypedId] = useState('');
  const controller = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  const load = () => {
    const current = new AbortController();
    controller.current = current;
    setListing(true);
    setFailure(null);
    gateway
      .listEnrichments({ signal: current.signal })
      .then(setList)
      .catch((error: unknown) => {
        if (!current.signal.aborted) setFailure(failureOf(error));
      })
      .finally(() => {
        setListing(false);
      });
  };

  const download = (enrichmentId: string) => {
    const current = new AbortController();
    controller.current = current;
    setFailure(null);
    setActive({ id: enrichmentId, received: 0, total: null });
    gateway
      .downloadEnrichment(enrichmentId, {
        signal: current.signal,
        onProgress: ({ received, total }) => {
          setActive({ id: enrichmentId, received, total });
        },
      })
      .then((bytes) => onArchive(enrichmentId, bytes))
      .catch((error: unknown) => {
        if (current.signal.aborted) return;
        const reason = failureOf(error);
        setFailure(reason);
        onFailure(enrichmentId, reason);
      })
      .finally(() => {
        setActive(null);
      });
  };

  const busy = disabled || listing || active !== null;
  const validId = UUID.test(typedId.trim());
  return (
    <section aria-labelledby="cloud-enrichments-heading" className="space-y-3 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id="cloud-enrichments-heading" className="text-sm font-semibold text-ink">
          ישירות מ-Pupil Cloud
        </h3>
        <Badge tone="warning">ניסיוני – טרם אומת בחשבון אמיתי</Badge>
      </div>
      <p className="text-sm leading-relaxed text-ink-2">
        הכתובות מופיעות בדוגמאות רשמיות של Pupil Labs אך לא במפרט ה-API, ולכן הן כבויות בשרת כברירת מחדל ומנהל/ת מפעיל/ה
        אותן במפורש. הפעולה קוראת בלבד: דבר אינו נוצר או משתנה ב-Pupil Cloud.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Button icon={<List size={16} aria-hidden="true" />} disabled={busy} onClick={load}>
          {listing ? 'טוען את הרשימה…' : 'הצגת ההעשרות בפרויקט'}
        </Button>
        <Field
          label="או מזהה העשרה"
          hint="מופיע בכתובת העמוד של ההעשרה ב-Pupil Cloud."
          className="w-88 max-w-full"
          {...(typedId.trim() !== '' && !validId ? { error: 'המזהה אינו במבנה תקין (UUID).' } : {})}
        >
          {(control) => (
            <input
              {...control}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              className={INPUT_CLASS}
              value={typedId}
              onChange={(event) => {
                setTypedId(event.target.value);
              }}
            />
          )}
        </Field>
        <Button
          icon={<CloudDownload size={16} aria-hidden="true" />}
          disabled={busy || !validId}
          onClick={() => {
            download(typedId.trim().toLowerCase());
          }}
        >
          הורדה ובדיקה לפי מזהה
        </Button>
      </div>
      {active === null ? null : (
        <div className="flex flex-wrap items-center gap-3 text-sm text-ink-2" role="status">
          <span>
            {`מוריד את הייצוא: ${formatFileSize(active.received)}${active.total === null ? '' : ` מתוך ${formatFileSize(active.total)}`}`}
          </span>
          <Button
            size="sm"
            icon={<X size={15} aria-hidden="true" />}
            onClick={() => {
              controller.current?.abort();
            }}
          >
            ביטול ההורדה
          </Button>
        </div>
      )}
      {failure === null ? null : (
        <p role="alert" className="text-sm text-danger-ink">
          {checkFailureText(failure)}
        </p>
      )}
      {list === null ? null : list.enrichments.length === 0 ? (
        <p className="text-sm text-ink-2">Pupil Cloud השיב שאין העשרות בפרויקט המחקר.</p>
      ) : (
        <>
          <ul aria-label="העשרות ב-Pupil Cloud" className="divide-y divide-line">
            {list.enrichments.map((entry) => {
              const imported = lastImportOf(snapshot, entry.enrichmentId);
              const name = entry.name ?? 'העשרה ללא שם';
              return (
                <li key={entry.enrichmentId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-ink">{name}</p>
                    <p className="text-xs text-ink-2">
                      סוג: <LtrText>{entry.reportedType ?? 'לא דווח'}</LtrText> · עיבוד: <LtrText>{entry.reportedStatus ?? 'לא דווח'}</LtrText>
                      {' · '}
                      {imported === null
                        ? snapshot.acquisitions === null
                          ? 'מצב הייבוא אינו ידוע (מיגרציה 0016 טרם הורצה)'
                          : 'לא יובאה ישירות מהענן'
                        : `יובאה ב-${formatDateTime(imported.acquiredAt)}`}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    icon={<CloudDownload size={15} aria-hidden="true" />}
                    aria-label={`הורדה ובדיקה: ${name}`}
                    disabled={busy}
                    onClick={() => {
                      download(entry.enrichmentId);
                    }}
                  >
                    הורדה ובדיקה
                  </Button>
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-ink-2">
            {list.total > list.enrichments.length ? `מוצגות ${formatNumber(list.enrichments.length)} מתוך ${formatNumber(list.total)}. ` : ''}
            ההקלטות ותמונת הייחוס של העשרה ידועות רק לאחר הורדת הייצוא ובדיקתו.
          </p>
        </>
      )}
    </section>
  );
}

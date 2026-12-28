import { CloudDownload, List, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CheckFailure } from '../../hooks/dataAcquisitionContext';
import { usePupilCloud } from '../../hooks/usePupilCloud';
import type { CloudEnrichmentList, ResearchFileSnapshot } from '../../models';
import { PupilCloudError, toPupilCloudFailure, toPupilServiceReason } from '../../repositories';
import { lastImportOf } from '../../services/enrichmentImport';
import { stopsQueue } from '../../services/recordingAcquisition';
import { formatCount, formatDateTime, formatFileSize, formatNumber } from '../../utils/format';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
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
  /** רמז לכפולה לפי שם ההעשרה. הצעה בלבד: אינה נשמרת ואינה מאשרת שיוך. */
  nameHint?: (name: string) => string | null;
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
export function CloudEnrichmentsPanel({ snapshot, disabled, onArchive, onFailure, nameHint }: CloudEnrichmentsPanelProps) {
  const gateway = usePupilCloud();
  const [list, setList] = useState<CloudEnrichmentList | null>(null);
  const [failure, setFailure] = useState<CheckFailure | null>(null);
  const [listing, setListing] = useState(false);
  const [active, setActive] = useState<{ id: string; received: number; total: number | null } | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const [leftCount, setLeftCount] = useState(0);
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

  /** מוריד בזה אחר זה. מה שנכשל או לא הגיע תורו נשאר מסומן, לניסיון חוזר. */
  const download = async (enrichmentIds: readonly string[]) => {
    const current = new AbortController();
    controller.current = current;
    setFailure(null);
    setBatch({ done: 0, total: enrichmentIds.length });
    const remaining = new Set(enrichmentIds);
    for (const [index, enrichmentId] of enrichmentIds.entries()) {
      if (current.signal.aborted) break;
      setBatch({ done: index, total: enrichmentIds.length });
      setActive({ id: enrichmentId, received: 0, total: null });
      try {
        const bytes = await gateway.downloadEnrichment(enrichmentId, {
          signal: current.signal,
          onProgress: ({ received, total }) => {
            setActive({ id: enrichmentId, received, total });
          },
        });
        await onArchive(enrichmentId, bytes);
        remaining.delete(enrichmentId);
      } catch (error) {
        if (current.signal.aborted) break;
        const reason = failureOf(error);
        setFailure(reason);
        onFailure(enrichmentId, reason);
        if (stopsQueue({ source: 'cloud', ...reason })) break;
      }
    }
    setActive(null);
    setBatch(null);
    if (enrichmentIds.length > 1 || selected.size > 0) {
      setSelected((before) => new Set([...before].filter((id) => !enrichmentIds.includes(id) || remaining.has(id))));
      setLeftCount(enrichmentIds.length > 1 ? remaining.size : 0);
    }
  };

  const busy = disabled || listing || batch !== null;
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
            void download([typedId.trim().toLowerCase()]);
          }}
        >
          הורדה ובדיקה לפי מזהה
        </Button>
      </div>
      {active === null ? null : (
        <div className="flex flex-wrap items-center gap-3 text-sm text-ink-2" role="status">
          <span>
            {batch !== null && batch.total > 1 ? `ייצוא ${formatNumber(batch.done + 1)} מתוך ${formatNumber(batch.total)}. ` : ''}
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
      {leftCount > 0 && batch === null ? (
        <p role="status" className="text-sm text-warning-ink">
          {`${formatCount(leftCount, 'העשרה אחת לא הורדה', 'העשרות לא הורדו')}. הן נשארו מסומנות, ואפשר לנסות שוב.`}
        </p>
      ) : null}
      {list === null ? null : list.enrichments.length === 0 ? (
        <p className="text-sm text-ink-2">Pupil Cloud השיב שאין העשרות בפרויקט המחקר.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              icon={<CloudDownload size={15} aria-hidden="true" />}
              disabled={busy || selected.size === 0}
              onClick={() => {
                void download(list.enrichments.map((entry) => entry.enrichmentId).filter((id) => selected.has(id)));
              }}
            >
              {`הורדה ובדיקה של המסומנות (${formatNumber(selected.size)})`}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setSelected(new Set(list.enrichments.filter((entry) => lastImportOf(snapshot, entry.enrichmentId) === null).map((entry) => entry.enrichmentId)));
              }}
            >
              סימון מה שלא יובא
            </Button>
          </div>
          <ul aria-label="העשרות ב-Pupil Cloud" className="divide-y divide-line">
            {list.enrichments.map((entry) => {
              const imported = lastImportOf(snapshot, entry.enrichmentId);
              const name = entry.name ?? 'העשרה ללא שם';
              const hint = entry.name === null ? null : (nameHint?.(entry.name) ?? null);
              return (
                <li key={entry.enrichmentId} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <CheckboxField
                    checked={selected.has(entry.enrichmentId)}
                    disabled={busy}
                    className="min-w-0 flex-1"
                    onChange={(on) => {
                      setSelected((current) => {
                        const next = new Set(current);
                        if (on) next.add(entry.enrichmentId);
                        else next.delete(entry.enrichmentId);
                        return next;
                      });
                    }}
                    hint={
                      <>
                      סוג: <LtrText>{entry.reportedType ?? 'לא דווח'}</LtrText> · עיבוד: <LtrText>{entry.reportedStatus ?? 'לא דווח'}</LtrText>
                      {' · '}
                      {imported === null
                        ? snapshot.acquisitions === null
                          ? 'מצב הייבוא אינו ידוע (מיגרציה 0016 טרם הורצה)'
                          : 'לא יובאה ישירות מהענן'
                        : `יובאה ב-${formatDateTime(imported.acquiredAt)}`}
                      {hint === null ? null : ` · לפי השם: ${hint} (הצעה בלבד)`}
                      </>
                    }
                  >
                    {name}
                  </CheckboxField>
                  <Button
                    size="sm"
                    icon={<CloudDownload size={15} aria-hidden="true" />}
                    aria-label={`הורדה ובדיקה: ${name}`}
                    disabled={busy}
                    onClick={() => {
                      void download([entry.enrichmentId]);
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

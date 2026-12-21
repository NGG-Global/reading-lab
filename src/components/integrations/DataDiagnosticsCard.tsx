import { Stethoscope } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { usePupilCloud } from '../../hooks/usePupilCloud';
import { useStudyData } from '../../hooks/useStudyData';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { DiagnosticStatus, PupilDiagnostics } from '../../models';
import {
  DIAGNOSTIC_STATUSES,
  PupilCloudError,
  toPupilCloudFailure,
  toPupilServiceReason,
} from '../../repositories';
import { buildRecordingRows } from '../../services/recordingTable';
import { formatDateTime, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  CONDITION_TYPE_LABELS,
  DIAGNOSTIC_CAPABILITY_LABELS,
  DIAGNOSTIC_COORDINATE_LABELS,
  DIAGNOSTIC_EVIDENCE_LABELS,
  DIAGNOSTIC_FILE_CATEGORY_LABELS,
  DIAGNOSTIC_NOTE_LABELS,
  DIAGNOSTIC_STATUS_DESCRIPTIONS,
  DIAGNOSTIC_STATUS_LABELS,
  PUPIL_CLOUD_FAILURE_MESSAGES,
  PUPIL_SERVICE_REASON_MESSAGES,
} from '../../utils/labels';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { CheckboxField } from '../ui/CheckboxField';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS_TONES: Record<DiagnosticStatus, BadgeTone> = {
  available: 'success',
  unavailable: 'neutral',
  unsupported: 'neutral',
  not_verified: 'warning',
  manual_export: 'info',
};

type RunState =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'ready'; report: PupilDiagnostics }
  | { status: 'error'; text: string };

/**
 * אבחון נתוני מעקב העיניים של הקלטה אחת (שלב 18A), למנהלי המחקר בלבד. השרת בודק מה
 * Pupil Cloud מציע להקלטה בפועל, בבקשות קריאה בלבד, ומחזיר קודים, ספירות ושמות עמודות
 * מתועדים. הדוח מוחזק במסך בלבד, אינו נשמר, ואינו משנה דבר במחקר או ב-Pupil Cloud.
 */
export function DataDiagnosticsCard() {
  const gateway = usePupilCloud();
  const { dataset } = useStudyData();
  const { canTestIntegrations } = useCapabilities();
  const [recordingId, setRecordingId] = useState('');
  const [enrichmentId, setEnrichmentId] = useState('');
  const [includeExamples, setIncludeExamples] = useState(false);
  const [run, setRun] = useState<RunState>({ status: 'idle' });
  /** תשובה של בדיקה שהוחלפה, או שהגיעה אחרי סגירת המסך, אינה מוצגת. */
  const runRef = useRef(0);
  useEffect(
    () => () => {
      runRef.current += 1;
    },
    [],
  );

  const options = useMemo(() => {
    if (!dataset) return [];
    const cloudIds = new Map(dataset.recordings.map((entry) => [entry.id, entry.pupilCloudId]));
    return buildRecordingRows(dataset).flatMap((row) => {
      const cloudId = row.recordingId === null ? null : (cloudIds.get(row.recordingId) ?? null);
      if (row.kind !== 'recording' || cloudId === null || !UUID.test(cloudId)) return [];
      const parts = [
        row.participantCode,
        row.conditionType === null ? 'טרם סווגה' : CONDITION_TYPE_LABELS[row.conditionType],
        row.startDate ?? 'ללא תאריך',
        row.startTime ?? '',
      ];
      return [{ value: cloudId, label: parts.filter((part) => part !== '').join(' · ') }];
    });
  }, [dataset]);

  const isAvailable = canTestIntegrations && gateway.features.diagnostics;
  const trimmedEnrichment = enrichmentId.trim();
  const enrichmentError =
    trimmedEnrichment !== '' && !UUID.test(trimmedEnrichment)
      ? 'המזהה אינו בתבנית UUID. יש להעתיק רק את המזהה, ולא את הכתובת המלאה.'
      : null;
  const isRunning = run.status === 'running';

  const diagnose = () => {
    const current = (runRef.current += 1);
    setRun({ status: 'running' });
    gateway
      .diagnoseRecording({
        recordingId,
        enrichmentId: trimmedEnrichment === '' ? null : trimmedEnrichment,
        includeExampleEndpoints: includeExamples,
      })
      .then(
        (report) => {
          if (runRef.current === current) setRun({ status: 'ready', report });
        },
        (error: unknown) => {
          if (runRef.current !== current) return;
          const reason = toPupilServiceReason(error);
          const retry = error instanceof PupilCloudError ? error.retryAfterSeconds : null;
          setRun({
            status: 'error',
            text: `האבחון לא הושלם. ${
              reason ? PUPIL_SERVICE_REASON_MESSAGES[reason] : PUPIL_CLOUD_FAILURE_MESSAGES[toPupilCloudFailure(error)]
            }${retry === null ? '' : ` אפשר לנסות שוב בעוד ${formatNumber(retry)} שניות.`}`,
          });
        },
      );
  };

  /** שינוי בבחירה מסיר דוח קודם, כדי שלא יוצג דוח של הקלטה אחרת. */
  const change = (update: () => void) => {
    runRef.current += 1;
    setRun({ status: 'idle' });
    update();
  };

  return (
    <Card
      headingId="data-diagnostics-heading"
      title="אבחון נתוני מעקב העיניים"
      description="בדיקה של הקלטה אחת: אילו נתוני קיבועים, מבט והעשרות Pupil Cloud מציע לה בפועל. קריאה בלבד; דבר אינו נשמר ואינו משתנה במחקר או ב-Pupil Cloud."
      icon={<Stethoscope size={18} aria-hidden="true" />}
    >
      {!isAvailable ? (
        <p className="text-sm text-ink-2">
          {canTestIntegrations
            ? 'האבחון אינו זמין: החיבור ל-Pupil Cloud טרם הוגדר.'
            : 'האבחון זמין למנהלי המחקר בלבד.'}
        </p>
      ) : options.length === 0 ? (
        <p className="text-sm text-ink-2">
          אין במחקר הקלטה עם מזהה Pupil Cloud. יש לסנכרן הקלטה לפני האבחון.
        </p>
      ) : (
        <div className="space-y-5">
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (recordingId !== '' && enrichmentError === null && !isRunning) diagnose();
            }}
          >
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="הקלטה לאבחון">
                {(control) => (
                  <SelectInput
                    {...control}
                    value={recordingId}
                    options={[{ value: '', label: 'בחירת הקלטה…' }, ...options]}
                    onChange={(value) => {
                      change(() => {
                        setRecordingId(value);
                      });
                    }}
                  />
                )}
              </Field>
              <Field
                label="מזהה העשרה (לא חובה)"
                error={enrichmentError}
                hint="ב-Pupil Cloud: פותחים את ההעשרה ומעתיקים מכתובת הדף את המזהה שאחרי enrichments."
              >
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    dir="ltr"
                    autoComplete="off"
                    spellCheck={false}
                    maxLength={64}
                    value={enrichmentId}
                    className={INPUT_CLASS}
                    onChange={(event) => {
                      const { value } = event.target;
                      change(() => {
                        setEnrichmentId(value);
                      });
                    }}
                  />
                )}
              </Field>
            </div>
            <CheckboxField
              checked={includeExamples}
              onChange={(checked) => {
                change(() => {
                  setIncludeExamples(checked);
                });
              }}
              hint="רשימת ההעשרות וייצוא תוצאותיהן מופיעים בדוגמאות קוד רשמיות של Pupil Labs, אך אינם במפרט ה-API. הם עשויים להשתנות ללא הודעה. הבדיקה היא קריאה בלבד, והייצוא נבדק בזיכרון השרת ונמחק."
            >
              לבדוק גם כתובות שאינן במפרט הרשמי
            </CheckboxField>
            <Button
              type="submit"
              variant="primary"
              disabled={recordingId === '' || enrichmentError !== null || isRunning}
            >
              {isRunning ? 'האבחון מתבצע…' : 'הפעלת אבחון'}
            </Button>
          </form>

          <div role="status" className="text-sm text-ink-2">
            {isRunning
              ? 'השירות בצד השרת פונה ל-Pupil Cloud. הבדיקה עשויה להימשך עד דקה וחצי.'
              : run.status === 'ready'
                ? gateway.mode === 'demo'
                  ? 'תוצאה מדומה: מצב הדגמה, ללא פנייה ל-Pupil Cloud.'
                  : `האבחון הסתיים. נשלחו ${formatNumber(run.report.requestCount)} בקשות קריאה ל-Pupil Cloud.`
                : null}
          </div>
          {run.status === 'error' ? (
            <p role="alert" className="text-sm text-danger-ink">
              {run.text}
            </p>
          ) : null}
          {run.status === 'ready' ? (
            <DiagnosticsReport
              report={run.report}
              onUseEnrichment={(id) => {
                change(() => {
                  setEnrichmentId(id);
                });
              }}
            />
          ) : null}
        </div>
      )}
    </Card>
  );
}

const HEAD_CELL = 'px-3 py-2 text-start font-medium';

function DiagnosticsReport({
  report,
  onUseEnrichment,
}: {
  report: PupilDiagnostics;
  onUseEnrichment: (id: string) => void;
}) {
  return (
    <div className="space-y-5">
      {report.complete ? null : (
        <p className="rounded-md border border-warning-line bg-warning-soft px-3 py-2.5 text-sm text-warning-ink">
          האבחון חלקי. {report.stopReason === null ? '' : PUPIL_SERVICE_REASON_MESSAGES[report.stopReason]} בדיקות
          שלא בוצעו מסומנות "טרם אומת".
        </p>
      )}

      <section aria-labelledby="diagnostics-items" className="space-y-2">
        <h3 id="diagnostics-items" className="text-sm font-semibold text-ink">
          ממצאים לפי סוג נתון
        </h3>
        <p className="text-xs text-ink-2">מועד הבדיקה: {formatDateTime(report.checkedAt)}</p>
        <div className="relative overflow-x-auto rounded-md border border-line">
          <table className="w-full min-w-[44rem] text-sm">
            <caption className="sr-only">זמינות נתוני מעקב העיניים של ההקלטה שנבחרה</caption>
            <thead className="bg-canvas text-xs text-ink-2">
              <tr>
                <th scope="col" className={HEAD_CELL}>נתון</th>
                <th scope="col" className={HEAD_CELL}>מצב</th>
                <th scope="col" className={HEAD_CELL}>כמות</th>
                <th scope="col" className={HEAD_CELL}>הסבר</th>
                <th scope="col" className={HEAD_CELL}>בסיס הבדיקה</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {report.items.map((item) => (
                <tr key={item.capability} className="align-top">
                  <th scope="row" className="px-3 py-2 text-start font-medium text-ink">
                    {DIAGNOSTIC_CAPABILITY_LABELS[item.capability]}
                  </th>
                  <td className="px-3 py-2">
                    <Badge tone={STATUS_TONES[item.status]} dot>
                      {DIAGNOSTIC_STATUS_LABELS[item.status]}
                    </Badge>
                  </td>
                  <td className="px-3 py-2 tabular-nums text-ink">
                    {item.count === null ? MISSING_VALUE : formatNumber(item.count)}
                  </td>
                  <td className="px-3 py-2 text-ink-2">
                    {item.note === null ? MISSING_VALUE : DIAGNOSTIC_NOTE_LABELS[item.note]}
                  </td>
                  <td className="px-3 py-2 text-ink-2">{DIAGNOSTIC_EVIDENCE_LABELS[item.evidence]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details className="text-sm text-ink-2">
          <summary className="min-h-10 cursor-pointer py-2 font-medium text-ink">משמעות המצבים</summary>
          <dl className="space-y-1.5">
            {DIAGNOSTIC_STATUSES.map((status) => (
              <div key={status}>
                <dt className="inline font-medium text-ink">{DIAGNOSTIC_STATUS_LABELS[status]}: </dt>
                <dd className="inline">{DIAGNOSTIC_STATUS_DESCRIPTIONS[status]}</dd>
              </div>
            ))}
          </dl>
        </details>
      </section>

      {report.fileCategories.length === 0 ? null : (
        <section aria-labelledby="diagnostics-files" className="space-y-2">
          <h3 id="diagnostics-files" className="text-sm font-semibold text-ink">
            סוגי הקבצים ברשימת ההקלטה
          </h3>
          <ul className="flex flex-wrap gap-2">
            {report.fileCategories.map(({ category, count }) => (
              <li key={category} className="rounded-md border border-line px-2.5 py-1 text-sm text-ink">
                {DIAGNOSTIC_FILE_CATEGORY_LABELS[category]}: <span className="tabular-nums">{formatNumber(count)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {report.enrichmentIds !== null && report.enrichmentIds.length > 0 ? (
        <section aria-labelledby="diagnostics-enrichments" className="space-y-2">
          <h3 id="diagnostics-enrichments" className="text-sm font-semibold text-ink">
            מזהי ההעשרות בפרויקט
          </h3>
          <p className="text-sm text-ink-2">
            מוצגים מזהים בלבד. בחירת מזהה מעתיקה אותו לשדה, ולאחריה יש להפעיל את האבחון שוב.
          </p>
          <ul className="space-y-1.5">
            {report.enrichmentIds.map((id) => (
              <li key={id} className="flex flex-wrap items-center gap-2 text-sm">
                <LtrText mono className="break-all">
                  {id}
                </LtrText>
                <Button
                  size="sm"
                  aria-label={`שימוש במזהה ${id}`}
                  onClick={() => {
                    onUseEnrichment(id);
                  }}
                >
                  שימוש במזהה
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {report.exportFiles.length === 0 ? null : (
        <section aria-labelledby="diagnostics-export" className="space-y-2">
          <h3 id="diagnostics-export" className="text-sm font-semibold text-ink">
            מבנה ייצוא ההעשרה
          </h3>
          <p className="text-sm text-ink-2">
            תמונת ייחוס בייצוא: {report.hasReferenceImage === true ? 'קיימת' : 'לא נמצאה'}. הספירות הן של ההקלטה
            שנבחרה בלבד; ערכים ושורות אינם מוצגים.
          </p>
          <ul className="space-y-3">
            {report.exportFiles.map((file) => (
              <li key={file.kind} className="rounded-md border border-line px-3 py-2.5 text-sm">
                <p className="font-medium text-ink">
                  <LtrText mono>{`${file.kind}.csv`}</LtrText>
                </p>
                {file.status !== 'read' ? (
                  <p className="mt-1 text-ink-2">
                    {file.status === 'too_large' ? 'גדול מהמגבלה של האבחון; לא נקרא.' : 'הקובץ לא נקרא.'}
                  </p>
                ) : (
                  <>
                    <p className="mt-1 text-ink-2">
                      שורות: {file.recordingRows === null ? MISSING_VALUE : formatNumber(file.recordingRows)}
                      {file.mappedRows === null ? '' : ` · קיבועים ממופים: ${formatNumber(file.mappedRows)}`}
                      {file.coordinates === null ? '' : ` · ${DIAGNOSTIC_COORDINATE_LABELS[file.coordinates]}`}
                      {' · יחידות זמן: '}
                      {file.timeUnits.length === 0 ? MISSING_VALUE : <LtrText>{file.timeUnits.join(', ')}</LtrText>}
                    </p>
                    <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-ink-2">
                      <span>עמודות:</span>
                      {file.columns.length === 0 ? <span>{MISSING_VALUE}</span> : null}
                      {file.columns.map((column) => (
                        <LtrText key={column} mono className="rounded-sm bg-canvas px-1.5 py-0.5">
                          {column}
                        </LtrText>
                      ))}
                      {file.otherColumnCount > 0 ? (
                        <span>ועוד {formatNumber(file.otherColumnCount)} שאינן מוצגות</span>
                      ) : null}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

import { CloudDownload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useCanSeeRawFiles } from '../../hooks/useCanSeeRawFiles';
import { useEyeTracking } from '../../hooks/useEyeTracking';
import { useGazeImport } from '../../hooks/useGazeImport';
import { countFixationRows, useOpenStoredExports } from '../../hooks/useOpenStoredExports';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchEnrichment, StudyDataset } from '../../models';
import { missingSourceFiles } from '../../services/analysisRuns';
import { MAX_OPEN_FIXATIONS, startFilesToRead, storedExportRows } from '../../services/eyeTrackingSources';
import { storedEnrichmentOf } from '../../services/pupilStorage';
import { formatCount, formatNumber, MISSING_VALUE } from '../../utils/format';
import { pupilGroupName, storedExportName } from '../analysis/pupilGroupName';
import { OpenedExports } from '../files/OpenedExports';
import { SeedDemoFilesButton } from '../files/SeedDemoFilesButton';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { CheckboxField } from '../ui/CheckboxField';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Field } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { Meter } from '../ui/Meter';
import { SelectInput } from '../ui/SelectInput';
import { RunSelector } from './RunSelector';

const LINK_CLASS = 'text-accent-ink underline underline-offset-2';

/**
 * בחירת הנתונים של העמוד: ריצת הניתוח והייצואים שיופיעו. דבר אינו נטען מעצמו, גם לא
 * בכניסה למערכת; ייצוא שנפתח כאן פתוח גם בעמוד ההכנה לניתוח.
 */
export function EyeTrackingSourcesCard({ dataset }: { dataset: StudyDataset }) {
  const { snapshot, storage, status } = useResearchFiles();
  const gaze = useGazeImport();
  const { starts, loadStarts, closeRaw } = useEyeTracking();
  const canSeeFiles = useCanSeeRawFiles();
  const { open, busy, opened } = useOpenStoredExports();
  const [participant, setParticipant] = useState('');
  const [recording, setRecording] = useState('');
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [startsNote, setStartsNote] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);
  const controller = useRef<AbortController | null>(null);

  // מעבר לעמוד אחר מפסיק את הפתיחה; מה שכבר נפתח נשאר.
  useEffect(
    () => () => {
      controller.current?.abort();
    },
    [],
  );

  const openIds = useMemo(() => new Set(gaze.pupilGroups.map((group) => group.id)), [gaze.pupilGroups]);
  const rows = useMemo(
    () => (snapshot === null ? [] : storedExportRows(dataset, snapshot, openIds)),
    [dataset, snapshot, openIds],
  );
  const openRows = countFixationRows(gaze.pupilGroups) + gaze.files.reduce((sum, file) => sum + (file.kind === 'fixations' ? (file.table?.rows.length ?? 0) : 0), 0);
  const visible = rows.filter(
    (row) =>
      (participant === '' || row.participantCodes.includes(participant)) &&
      (recording === '' || row.recordingKeys.includes(recording)),
  );
  const chosen = rows.filter((row) => selected.has(row.enrichment.id));
  const missing = gaze.runRecords === null ? [] : missingSourceFiles(gaze.runRecords, gaze.files, gaze.pupilGroups);
  const runExports = [...new Set(missing.flatMap((file) => (file.groupSha256 === null ? [] : [file.groupSha256])))].flatMap(
    (sha256) => storedEnrichmentOf(snapshot, sha256) ?? [],
  );
  const startFiles = snapshot === null ? [] : startFilesToRead(dataset, snapshot, gaze.pupilGroups, starts);

  const start = (enrichments: readonly ResearchEnrichment[]) => {
    const current = new AbortController();
    controller.current = current;
    setProgress({ done: 0, total: enrichments.length });
    void open(enrichments, {
      signal: current.signal,
      maxFixations: MAX_OPEN_FIXATIONS,
      onProgress: (done, total) => {
        setProgress({ done, total });
      },
    }).then(() => {
      setProgress(null);
      setSelected(new Set());
    });
  };
  const optionsOf = (values: readonly string[], all: string) => [
    { value: '', label: all },
    ...[...new Set(values)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((value) => ({ value, label: value })),
  ];

  return (
    <Card
      title="הנתונים המוצגים"
      headingId="eye-tracking-sources"
      description="הייצואים נפתחים מהמאגר לפי בחירה ונשארים בזיכרון בלבד, עד יציאה, החלפת מחקר או טעינה מחדש."
      actions={<SeedDemoFilesButton dataset={dataset} />}
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <RunSelector dataset={dataset} />
          <dl className="flex flex-wrap gap-x-8 gap-y-2 text-sm">
            <div>
              <dt className="text-xs text-ink-3">ייצואים פתוחים</dt>
              <dd className="font-semibold text-ink tabular-nums">{formatNumber(gaze.pupilGroups.length + gaze.files.length)}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-3">קיבועים בזיכרון</dt>
              <dd className="font-semibold text-ink tabular-nums">
                {formatNumber(openRows)} <span className="font-normal text-ink-3">מתוך {formatNumber(MAX_OPEN_FIXATIONS)}</span>
              </dd>
            </div>
          </dl>
        </div>

        {!canSeeFiles ? (
          <p className="text-sm text-ink-2">קובצי מעקב העיניים אינם זמינים לתפקיד צופה, ולכן אין כאן נתונים להצגה.</p>
        ) : status === 'loading' ? (
          <p className="text-sm text-ink-2">קורא את רשימת הקבצים השמורים…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-ink-2">
            {status === 'ready' ? 'אין במאגר ייצואים שמורים. ' : 'רשימת הקבצים השמורים אינה זמינה. '}
            אפשר לבחור ייצוא מהמכשיר{' '}
            <Link to="/analysis" className={LINK_CLASS}>
              בעמוד ההכנה לניתוח
            </Link>
            , והוא יופיע גם כאן.
          </p>
        ) : (
          <section aria-labelledby="eye-tracking-stored" className="space-y-3">
            <h3 id="eye-tracking-stored" className="text-sm font-semibold text-ink">
              {storage === 'memory' ? 'ייצואים במאגר ההדגמה' : 'ייצואים במאגר המחקר'}
            </h3>
            <div className="flex flex-wrap gap-3">
              <Field label="נבדק/ת" className="w-40">
                {(control) => (
                  <SelectInput {...control} value={participant} options={optionsOf(rows.flatMap((row) => row.participantCodes), 'כל הנבדקים')} onChange={setParticipant} />
                )}
              </Field>
              <Field label="הקלטה" className="w-48">
                {(control) => (
                  <SelectInput {...control} value={recording} options={optionsOf(rows.flatMap((row) => row.recordingKeys), 'כל ההקלטות')} onChange={setRecording} />
                )}
              </Field>
            </div>
            <ul aria-label="ייצואים שמורים" className="scroll-thin relative max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line px-3">
              {visible.map((row) => {
                const name = storedExportName(row.enrichment.groupSha256);
                return (
                  <li key={row.enrichment.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                    <CheckboxField
                      checked={row.isOpen || selected.has(row.enrichment.id)}
                      disabled={row.isOpen || busy}
                      onChange={(checked) => {
                        setSelected((current) => {
                          const next = new Set(current);
                          if (checked) next.add(row.enrichment.id);
                          else next.delete(row.enrichment.id);
                          return next;
                        });
                      }}
                      hint={
                        <>
                          <LtrText mono>{row.recordingKeys.slice(0, 4).join(', ')}</LtrText>
                          {row.recordingKeys.length > 4 ? ` ועוד ${String(row.recordingKeys.length - 4)}` : ''}
                          {' · '}
                          {row.rowCount === null ? MISSING_VALUE : formatCount(row.rowCount, 'קיבוע אחד', 'קיבועים')}
                        </>
                      }
                    >
                      {name}
                    </CheckboxField>
                    {row.isOpen ? <Badge tone="info">פתוח</Badge> : null}
                  </li>
                );
              })}
              {visible.length === 0 ? <li className="py-3 text-sm text-ink-2">אין ייצוא שמתאים לבחירה.</li> : null}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="primary"
                icon={<CloudDownload size={16} aria-hidden="true" />}
                disabled={busy || chosen.length === 0}
                onClick={() => {
                  start(chosen.map((row) => row.enrichment));
                }}
              >
                {chosen.length === 0 ? 'פתיחת הייצואים שנבחרו' : `פתיחת ${formatCount(chosen.length, 'ייצוא אחד', 'ייצואים')}`}
              </Button>
              {visible.some((row) => !row.isOpen) ? (
                <Button
                  disabled={busy}
                  onClick={() => {
                    setSelected(new Set(visible.filter((row) => !row.isOpen).map((row) => row.enrichment.id)));
                  }}
                >
                  בחירת כל המוצגים
                </Button>
              ) : null}
              {runExports.length > 0 ? (
                <Button
                  disabled={busy}
                  onClick={() => {
                    start(runExports);
                  }}
                >
                  {`פתיחת קובצי הריצה (${formatNumber(runExports.length)})`}
                </Button>
              ) : null}
            </div>
          </section>
        )}

        {progress === null ? null : (
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-48 flex-1">
              <p className="mb-1 text-xs text-ink-2">
                נפתחו {formatNumber(progress.done)} מתוך {formatNumber(progress.total)}
              </p>
              <Meter percent={(progress.done / Math.max(1, progress.total)) * 100} label="התקדמות פתיחת הייצואים" />
            </div>
            <Button size="sm" icon={<X size={15} aria-hidden="true" />} onClick={() => controller.current?.abort()}>
              ביטול הפתיחה
            </Button>
          </div>
        )}
        <OpenedExports opened={opened} busy={false} />

        {gaze.pupilGroups.length > 0 ? (
          <section aria-labelledby="eye-tracking-open" className="space-y-2 border-t border-line pt-4">
            <h3 id="eye-tracking-open" className="text-sm font-semibold text-ink">
              פתוחים כעת
            </h3>
            <p className="text-sm text-ink-2">
              {gaze.pupilGroups.slice(0, 6).map(pupilGroupName).join(', ')}
              {gaze.pupilGroups.length > 6 ? ` ועוד ${String(gaze.pupilGroups.length - 6)}` : ''}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {startFiles.length > 0 ? (
                <Button
                  size="sm"
                  onClick={() => {
                    void loadStarts(startFiles).then((unknown) => {
                      setStartsNote(
                        unknown === 0
                          ? 'זמני ההתחלה של ההקלטות נקראו.'
                          : `ב${formatCount(unknown, 'הקלטה אחת', 'הקלטות')} לא נמצא זמן התחלה חד-משמעי, והזמן היחסי נשאר חסר.`,
                      );
                    });
                  }}
                >
                  {`קריאת זמני ההתחלה (${formatCount(startFiles.length, 'הקלטה אחת', 'הקלטות')})`}
                </Button>
              ) : null}
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setConfirmClose(true);
                }}
              >
                הסרת הנתונים מהזיכרון
              </Button>
            </div>
            {startsNote === null ? null : (
              <p role="status" className="text-sm text-ink-2">
                {startsNote}
              </p>
            )}
          </section>
        ) : null}
      </div>
      {confirmClose ? (
        <ConfirmDialog
          title="הסרת הנתונים מהזיכרון"
          confirmLabel="הסרה"
          onCancel={() => {
            setConfirmClose(false);
          }}
          onConfirm={() => {
            gaze.pupilGroups.forEach((group) => {
              gaze.removePupilGroup(group.id);
            });
            closeRaw();
            setConfirmClose(false);
          }}
        >
          <p>
            הייצואים הפתוחים יוסרו מהזיכרון, גם בעמוד ההכנה לניתוח, יחד עם החלטות מקומיות עליהם שטרם נשמרו. הקבצים שבמאגר
            וההחלטות השמורות אינם משתנים.
          </p>
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}

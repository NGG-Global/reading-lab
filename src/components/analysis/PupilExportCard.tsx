import { FileArchive, FileUp, FlaskConical, FolderOpen, Trash2 } from 'lucide-react';
import { useId, useState, type ChangeEvent } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useCapabilities, useReviewerCode } from '../../hooks/useWorkspace';
import type { PupilGroupIssue, StudyDataset } from '../../models';
import { buildDemoPupilExport } from '../../services/demoPupilExport';
import {
  listAllReferenceChoices,
  type GazeAnalysis,
  type GazeReferenceChoice,
  type PupilGroupReport,
} from '../../services/gazeImport';
import {
  MAX_PUPIL_CSV_BYTES,
  readPupilEntries,
  readPupilZip,
  type AddPupilGroupOutcome,
  type PupilReadResult,
  type PupilSourceEntry,
} from '../../services/pupilExport';
import { DEFAULT_ZIP_LIMITS } from '../../services/zipArchive';
import { readFileBytes } from '../../utils/files';
import { formatCount, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  FIXATION_QUARANTINE_LABELS,
  formatSlotLabel,
  PRINTED_LANGUAGE_LABELS,
  PUPIL_FILE_ISSUE_LABELS,
  PUPIL_FILE_KIND_LABELS,
  PUPIL_GROUP_ISSUE_LABELS,
  PUPIL_MAPPER_VARIANT_LABELS,
} from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { StoredExportsPanel } from '../files/StoredExportsPanel';
import { StoreExportPanel } from '../files/StoreExportPanel';
import { CoordinateStatus } from './CoordinateStatus';
import { PUPIL_SOURCE_LABELS, pupilGroupName } from './pupilGroupName';

// מאפייני בחירת תיקייה. אינם חלק מהגדרות הטיפוסים של React, ולכן מועברים כאובייקט.
const DIRECTORY_PICKER_PROPS: Record<string, string> = { webkitdirectory: '', directory: '' };

const PICKER_CLASS =
  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-surface-hover has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-accent has-disabled:cursor-not-allowed has-disabled:opacity-60';

const NO_CHOICE = '';

interface ReadMessage {
  text: string;
  tone: 'success' | 'warning' | 'danger';
}

function choiceLabel(choice: GazeReferenceChoice): string {
  return `${choice.editionCode} · ${formatSlotLabel(choice.slot)} · גרסה ${String(choice.revision)}${choice.current ? '' : ' (קודמת)'}`;
}

/** ממצאים שנוגעים רק לשיוך של Pupil Cloud. */
const PUPIL_AOI_ISSUES: ReadonlySet<PupilGroupIssue> = new Set([
  'aoi_fixations_missing',
  'aoi_fixations_empty',
  'aoi_metrics_missing',
]);

function messagesOf(read: PupilReadResult, outcomes: readonly AddPupilGroupOutcome[]): ReadMessage[] {
  const messages: ReadMessage[] = [];
  if (read.issue === 'too_many_entries') messages.push({ text: 'נבחרו יותר מדי קבצים. דבר לא נקרא.', tone: 'danger' });
  if (read.issue === 'archive_rejected') {
    messages.push({ text: 'קובץ ה-ZIP נדחה (מבנה לא תקין, נתיב לא בטוח, הצפנה או חריגה מהמגבלות). דבר לא נקרא.', tone: 'danger' });
  }
  if (read.issue === 'archive_unsupported_browser') {
    messages.push({ text: 'הדפדפן אינו פורס קובצי ZIP. מומלץ לחלץ את הארכיון ולבחור את התיקייה.', tone: 'danger' });
  }
  for (const outcome of outcomes) {
    const name = pupilGroupName(outcome.group);
    if (outcome.status === 'added') {
      messages.push({
        text: `${name}: נקראה ונוספה${outcome.duplicateFileCount > 0 ? `; ${formatCount(outcome.duplicateFileCount, 'קובץ אחד כפול אינו בשימוש', 'קבצים כפולים אינם בשימוש')}` : ''}.`,
        tone: 'success',
      });
    } else if (outcome.status === 'duplicate') {
      messages.push({ text: `${name}: קובץ הקיבועים כבר נבחר (תוכן זהה). התיקייה לא נוספה שוב.`, tone: 'warning' });
    } else {
      messages.push({ text: `${name}: נבחרו יותר מדי תיקיות. התיקייה לא נוספה.`, tone: 'danger' });
    }
  }
  for (const ignored of read.ignoredFolders) {
    messages.push({
      text: `${ignored.folder || 'הקבצים שנבחרו'}: אין קובץ העשרה מוכר (${formatCount(ignored.fileCount, 'קובץ אחד', 'קבצים')}). לא נוסף.`,
      tone: 'warning',
    });
  }
  if (messages.length === 0) messages.push({ text: 'לא נמצאו קבצים לקריאה.', tone: 'warning' });
  return messages;
}

function GroupReport({
  report,
  dataset,
  gaze,
  canEdit,
  onRemove,
}: {
  report: PupilGroupReport;
  dataset: StudyDataset;
  gaze: GazeAnalysis;
  canEdit: boolean;
  onRemove: () => void;
}) {
  const { confirmReference, measurementSource } = useGazeImport();
  const reviewerCode = useReviewerCode();
  const headingId = useId();
  const { group, analysis } = report;
  const [single] = report.referenceMatches;
  const suggested = report.referenceMatches.length === 1 ? single : undefined;
  const [choice, setChoice] = useState<string>(report.confirmation?.imageId ?? suggested?.imageId ?? NO_CHOICE);
  const choices = listAllReferenceChoices(dataset);
  const options = [
    { value: NO_CHOICE, label: choices.length === 0 ? 'אין מהדורה בספרייה' : 'לא נבחרה' },
    ...choices.map((entry) => ({
      value: entry.imageId,
      label: `${choiceLabel(entry)}${report.referenceMatches.some((match) => match.imageId === entry.imageId) ? ' – תוכן זהה' : ''}`,
    })),
  ];
  const labelConflicts = [...analysis.labels.entries()].filter(([, entry]) => entry.texts.size > 1).length;
  const problems: string[] = [
    // במדידה לפי AOI מקומי היעדר קובצי ה-AOI של Pupil Cloud אינו בעיה.
    ...group.issues
      .filter((issue) => measurementSource !== 'local_aoi' || !PUPIL_AOI_ISSUES.has(issue))
      .map((issue) => PUPIL_GROUP_ISSUE_LABELS[issue]),
    ...(analysis.invalidAoiRowCount > 0 ? [`${formatCount(analysis.invalidAoiRowCount, 'שורה אחת לא תקינה', 'שורות לא תקינות')} בקובץ ה-AOI.`] : []),
    ...(analysis.unmatchedAoiRowCount > 0
      ? [`${formatCount(analysis.unmatchedAoiRowCount, 'שורת AOI אחת', 'שורות AOI')} של מקטעים שאינם בקובץ הקיבועים (צירוף לא מאומת).`]
      : []),
    ...(analysis.duplicateAoiRowCount > 0
      ? [`${formatCount(analysis.duplicateAoiRowCount, 'שורת AOI כפולה אחת נספרה', 'שורות AOI כפולות נספרו')} פעם אחת (אותה תווית, אותו קיבוע, אותו משך).`]
      : []),
    ...(analysis.invalidMetricsRowCount > 0
      ? [`${formatCount(analysis.invalidMetricsRowCount, 'שורה אחת לא תקינה', 'שורות לא תקינות')} בקובץ סיכומי ה-AOI.`]
      : []),
    ...(analysis.sectionsNotListed > 0
      ? [`${formatCount(analysis.sectionsNotListed, 'מקטע אחד אינו רשום', 'מקטעים אינם רשומים')} בקובץ המקטעים.`]
      : []),
    ...(labelConflicts > 0 ? [`${formatCount(labelConflicts, 'לתווית אחת', 'לתוויות')} יותר מטקסט אחד בייצוא.`] : []),
  ];

  return (
    <section aria-labelledby={headingId} className="space-y-3 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h3 id={headingId} className="text-sm font-semibold break-all text-ink">
            <LtrText className="whitespace-normal break-all">{pupilGroupName(group)}</LtrText>
          </h3>
          <p className="text-xs text-ink-2">
            {PUPIL_SOURCE_LABELS[group.source]}
            {analysis.variant === null ? '' : ` · ${PUPIL_MAPPER_VARIANT_LABELS[analysis.variant]}`} ·{' '}
            {formatCount(report.sectionCount, 'מקטע אחד', 'מקטעים')}, מהם {formatNumber(report.countedSectionCount)} נספרים
          </p>
        </div>
        <Button size="sm" variant="ghost" icon={<Trash2 size={15} aria-hidden="true" />} onClick={onRemove}>
          הסרה מהזיכרון
        </Button>
      </div>

      <div>
        <h4 className="text-xs font-semibold text-ink-2">קבצים</h4>
        <ul className="mt-1 space-y-1 text-sm">
          {group.files.map((file) => (
            <li key={file.path} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <LtrText className="whitespace-normal break-all">{file.name}</LtrText>
              <span className="text-xs text-ink-2">
                {PUPIL_FILE_KIND_LABELS[file.kind]}
                {file.table === null ? '' : ` · ${formatCount(file.table.rows.length, 'שורה אחת', 'שורות')}`}
              </span>
              {file.issue === null ? null : (
                <Badge tone={file.issue === 'duplicate_file' ? 'warning' : 'danger'}>
                  {PUPIL_FILE_ISSUE_LABELS[file.issue]}
                </Badge>
              )}
              {file.missingColumns.length > 0 ? (
                <span className="text-xs text-danger-ink">
                  {file.partialKind === null ? '' : `${PUPIL_FILE_KIND_LABELS[file.partialKind]}: `}
                  חסרות העמודות{' '}
                  {file.missingColumns.map((column, index) => (
                    <span key={column}>
                      {index > 0 ? ', ' : ''}
                      <LtrText mono>{column}</LtrText>
                    </span>
                  ))}
                </span>
              ) : null}
            </li>
          ))}
          {group.referenceImage === null ? null : (
            <li className="flex flex-wrap items-baseline gap-x-2">
              <LtrText className="whitespace-normal break-all">{group.referenceImage.path.split('/').pop() ?? ''}</LtrText>
              <span className="text-xs text-ink-2">
                {PUPIL_FILE_KIND_LABELS.reference_image} · גיבוב <LtrText mono>{group.referenceImage.sha256.slice(0, 12)}</LtrText>{' '}
                (התמונה מוחזקת בזיכרון לתצוגה)
              </span>
            </li>
          )}
        </ul>
      </div>

      {analysis.skipped ? null : (
        <p className="text-xs leading-relaxed text-ink-2">
          יחידות לפי הכותרות המתועדות: משך במילישניות (<LtrText mono>duration [ms]</LtrText>), חותמות זמן בננושניות (
          <LtrText mono>start timestamp [ns]</LtrText>) – נקראות כמספרים שלמים מדויקים.
        </p>
      )}

      {report.recordings.length > 0 ? (
        <div>
          <h4 className="text-xs font-semibold text-ink-2">התאמת הקלטות למחקר</h4>
          <ul className="mt-1 space-y-1 text-sm">
            {report.recordings.map((match) => (
              <li key={match.recordingRef} className="flex flex-wrap items-baseline gap-x-2">
                <LtrText mono className="whitespace-normal break-all">
                  {match.recordingRef}
                </LtrText>
                {match.status === 'matched' ? (
                  <span className="text-xs text-ink-2">
                    {match.child === null ? MISSING_VALUE : <LtrText mono>{match.child.code}</LtrText>} · מפגש{' '}
                    {String(match.session?.sequence ?? MISSING_VALUE)} ·{' '}
                    {match.printedLanguage === null ? 'שפה לא ידועה' : PRINTED_LANGUAGE_LABELS[match.printedLanguage]} ·{' '}
                    {formatCount(match.sectionCount, 'מקטע אחד', 'מקטעים')}
                  </span>
                ) : (
                  <Badge tone="warning">{match.status === 'ambiguous' ? 'כמה הקלטות במחקר נושאות את המזהה' : 'אינה במחקר'}</Badge>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-ink-2">שיוך לתמונת ייחוס</h4>
        {group.referenceImage === null ? null : report.referenceMatches.length === 0 ? (
          <p className="text-sm text-ink-2">
            לא נמצאה בספרייה תמונה זהה בתוכנה. Pupil Cloud עשוי לשמור את התמונה בקידוד אחר, ולכן אין בכך הוכחה לדבר;
            יש לבחור את הגרסה ידנית.
          </p>
        ) : (
          <p className="text-sm text-ink-2">
            {suggested === undefined
              ? 'כמה גרסאות בספרייה זהות בתוכנן לתמונה שבייצוא. יש לבחור ולאשר אחת מהן.'
              : `תמונה זהה בתוכנה נמצאה בספרייה: ${choiceLabel(suggested)}. זו הצעה בלבד – נדרש אישור.`}
          </p>
        )}
        {report.confirmation === null ? (
          <Badge tone="pending">השיוך טרם אושר – המקטעים אינם נספרים</Badge>
        ) : (
          <Badge tone="success">
            אושר: {report.confirmedChoice === null ? 'הגרסה אינה בספרייה עוד' : choiceLabel(report.confirmedChoice)}
            {report.confirmation.basis === 'hash_match' ? ' (לפי תוכן זהה)' : ' (בחירה ידנית)'}
            {report.confirmation.confirmedBy === null ? '' : ` · ${report.confirmation.confirmedBy}`}
          </Badge>
        )}
        {canEdit ? (
          <div className="flex flex-wrap items-end gap-2">
            <div className="w-72 max-w-full">
              <SelectInput
                aria-label={`תמונת ייחוס לתיקייה ${pupilGroupName(group)}`}
                value={choice}
                options={options}
                onChange={setChoice}
              />
            </div>
            <Button
              size="sm"
              variant="primary"
              disabled={choice === NO_CHOICE || choice === report.confirmation?.imageId}
              onClick={() => {
                confirmReference(group.id, {
                  imageId: choice,
                  basis: report.referenceMatches.some((match) => match.imageId === choice) ? 'hash_match' : 'manual',
                  confirmedBy: reviewerCode,
                });
              }}
            >
              אישור השיוך
            </Button>
            {report.confirmation === null ? null : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  confirmReference(group.id, null);
                }}
              >
                ביטול האישור
              </Button>
            )}
          </div>
        ) : null}
      </div>

      <StoreExportPanel dataset={dataset} group={group} />

      <CoordinateStatus dataset={dataset} analysis={gaze} report={report} folder={pupilGroupName(group)} />

      {problems.length > 0 || report.quarantineCounts.length > 0 ? (
        <div>
          <h4 className="text-xs font-semibold text-ink-2">בעיות שטרם נפתרו</h4>
          <ul className="mt-1 list-disc space-y-0.5 ps-5 text-sm text-ink">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
            {report.quarantineCounts.map((entry) => (
              <li key={entry.reason}>
                {FIXATION_QUARANTINE_LABELS[entry.reason]}: {formatCount(entry.count, 'קיבוע אחד בהסגר', 'קיבועים בהסגר')}
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-success-ink">לא נמצאו בעיות בקבצים של התיקייה.</p>
      )}
    </section>
  );
}

/**
 * ייבוא של ייצוא העשרה מקורי של Pupil Cloud: קבצים בודדים, כמה קבצים יחד, קובצי ZIP
 * ותיקיות (כמה תיקיות העשרה בבת אחת). הקריאה והבדיקה בדפדפן, ודוח הייבוא מוצג
 * לכל תיקייה; משם אפשר לבחור קבצים לשמירה במאגר, וייצוא שמור נפתח בלי בחירה חוזרת. המיפוי הכללי נשאר זמין בכרטיס "קובצי מבט" כחלופה.
 */
export function PupilExportCard({ dataset, analysis }: { dataset: StudyDataset; analysis: GazeAnalysis }) {
  const { addPupilGroups, removePupilGroup } = useGazeImport();
  const { canEdit, canManageLocalData } = useCapabilities();
  const filesId = useId();
  const zipId = useId();
  const folderId = useId();
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState<ReadMessage[]>([]);

  const finish = (results: readonly PupilReadResult[]) => {
    const merged: ReadMessage[] = [];
    for (const read of results) merged.push(...messagesOf(read, addPupilGroups(read.groups)));
    setMessages(merged);
    setBusy(false);
  };

  const entriesOf = (list: readonly File[]): PupilSourceEntry[] =>
    list.map((file) => ({
      path: file.webkitRelativePath || file.name,
      size: file.size,
      read: async () => {
        try {
          return { ok: true, data: new Uint8Array(await file.arrayBuffer()) };
        } catch {
          return { ok: false, issue: 'read_failed' };
        }
      },
    }));

  const handleFiles = (source: 'files' | 'folder') => (event: ChangeEvent<HTMLInputElement>) => {
    const list = [...(event.target.files ?? [])];
    event.target.value = '';
    if (list.length === 0) return;
    setBusy(true);
    void readPupilEntries(entriesOf(list), source).then((read) => {
      finish([read]);
    });
  };

  const handleZip = (event: ChangeEvent<HTMLInputElement>) => {
    const list = [...(event.target.files ?? [])];
    event.target.value = '';
    if (list.length === 0) return;
    setBusy(true);
    void (async () => {
      const results: PupilReadResult[] = [];
      for (const file of list) {
        const read = await readFileBytes(file, DEFAULT_ZIP_LIMITS.maxArchiveBytes);
        results.push(
          read.ok
            ? await readPupilZip(read.bytes, file.name)
            : { groups: [], ignoredFolders: [], hiddenEntryCount: 0, issue: 'archive_rejected', archiveIssue: null },
        );
      }
      finish(results);
    })();
  };

  const loadDemo = (withAoi: boolean) => {
    setBusy(true);
    void readPupilEntries(buildDemoPupilExport(dataset, { withAoi }), 'folder').then((read) => {
      finish([read]);
    });
  };

  return (
    <Card
      title="ייצוא Pupil Cloud מקורי"
      headingId="pupil-export-heading"
      description={`הורדת העשרה של Pupil Cloud (Reference Image Mapper ודומיו): קבצים בודדים, כמה קבצים יחד, קובץ ZIP או תיקייה עם כמה תיקיות העשרה. עד ${formatNumber(MAX_PUPIL_CSV_BYTES / (1024 * 1024))}MB לקובץ. הקבצים נקראים ונבדקים בדפדפן. שמירה במאגר המחקר היא פעולה נפרדת, לפי בחירה, כשהיא מופעלת במחקר.`}
    >
      <div className="space-y-4">
        <p className="text-sm leading-relaxed text-ink-2">
          קובץ מזוהה רק לפי הכותרות המתועדות של Pupil Labs, ומשך הקיבוע נלקח מ-<LtrText mono>fixations.csv</LtrText> בלבד.
          קובצי ה-AOI קובעים את התוויות ומשמשים להשוואה, ולעולם אינם מתווספים לסכום. ההתאמה לייצוא של הפיילוט טרם נבדקה
          על קובץ אמיתי.
        </p>
        <StoredExportsPanel dataset={dataset} />
        <div className="flex flex-wrap gap-2">
          <label htmlFor={filesId} className={PICKER_CLASS}>
            <FileUp size={16} aria-hidden="true" />
            בחירת קובצי ייצוא
            <input
              id={filesId}
              type="file"
              multiple
              accept=".csv,text/csv,.png,.jpg,.jpeg"
              disabled={busy}
              className="sr-only"
              onChange={handleFiles('files')}
            />
          </label>
          <label htmlFor={zipId} className={PICKER_CLASS}>
            <FileArchive size={16} aria-hidden="true" />
            בחירת קובצי ZIP
            <input
              id={zipId}
              type="file"
              multiple
              accept=".zip,application/zip"
              disabled={busy}
              className="sr-only"
              onChange={handleZip}
            />
          </label>
          <label htmlFor={folderId} className={PICKER_CLASS}>
            <FolderOpen size={16} aria-hidden="true" />
            בחירת תיקיית ייצוא
            <input
              id={folderId}
              type="file"
              multiple
              {...DIRECTORY_PICKER_PROPS}
              disabled={busy}
              className="sr-only"
              onChange={handleFiles('folder')}
            />
          </label>
          {canManageLocalData ? (
            <>
              <Button
                variant="ghost"
                icon={<FlaskConical size={16} aria-hidden="true" />}
                disabled={busy}
                onClick={() => {
                  loadDemo(true);
                }}
              >
                טעינת ייצוא סינתטי להדגמה
              </Button>
              <Button
                variant="ghost"
                icon={<FlaskConical size={16} aria-hidden="true" />}
                disabled={busy}
                onClick={() => {
                  loadDemo(false);
                }}
              >
                ייצוא סינתטי בלי AOI של Pupil Cloud
              </Button>
            </>
          ) : null}
        </div>
        <p className="text-xs leading-relaxed text-ink-2">
          קבצים שנבחרו יחד נחשבים לתיקיית העשרה אחת; בתיקייה או בארכיון כל תת-תיקייה היא העשרה נפרדת. הקבצים{' '}
          <LtrText mono>gaze.csv</LtrText>, קובצי ההקלטה הגולמיים ומדיה אינם נפתחים בייבוא, והעמודה{' '}
          <LtrText mono>recording name</LtrText> אינה נקראת.
          {canManageLocalData ? ' הייצוא הסינתטי נבנה בקוד מנתוני ההדגמה, במבנה המתועד.' : ''}
        </p>
        {busy ? (
          <p role="status" className="text-sm text-ink-2">
            קורא ובודק את הקבצים…
          </p>
        ) : null}
        <div aria-live="polite" className="space-y-1 wrap-anywhere">
          {messages.map((message, index) => (
            <p
              key={`${message.text}-${String(index)}`}
              className={
                message.tone === 'success'
                  ? 'text-sm text-success-ink'
                  : message.tone === 'warning'
                    ? 'text-sm text-warning-ink'
                    : 'text-sm text-danger-ink'
              }
            >
              {message.text}
            </p>
          ))}
        </div>
        {analysis.pupilGroups.length > 0 ? (
          <div className="space-y-3" role="region" aria-label="דוח הייבוא">
            <h3 className="text-sm font-semibold text-ink">דוח הייבוא</h3>
            {analysis.pupilGroups.map((report) => (
              <GroupReport
                key={report.group.id}
                report={report}
                dataset={dataset}
                gaze={analysis}
                canEdit={canEdit}
                onRemove={() => {
                  removePupilGroup(report.group.id);
                }}
              />
            ))}
          </div>
        ) : (
          <p className="text-sm text-ink-2">לא נבחר ייצוא מקורי בביקור זה.</p>
        )}
      </div>
    </Card>
  );
}

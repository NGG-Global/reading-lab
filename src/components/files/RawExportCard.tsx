import { CloudUpload, Files, FolderOpen, FileArchive } from 'lucide-react';
import { Fragment, useId, useState, type ChangeEvent } from 'react';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchFileSnapshot, StudyDataset } from '../../models';
import { pupilZipEntries, type PupilSourceEntry } from '../../services/pupilExport';
import {
  isStoredContent,
  matchStorage,
  rawReplacementOf,
  readRawRecordingExport,
  storageRequest,
  type RawExportRead,
} from '../../services/pupilStorage';
import { storableRecordingKinds } from '../../services/researchFiles';
import { DEFAULT_ZIP_LIMITS } from '../../services/zipArchive';
import { readFileBytes } from '../../utils/files';
import { formatCount, formatDateTime, formatNumber } from '../../utils/format';
import { RESEARCH_FILE_KIND_LABELS } from '../../utils/labels';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { CheckboxField } from '../ui/CheckboxField';
import { StorableFileRow } from './StorableFileRow';

const DIRECTORY_PICKER_PROPS: Record<string, string> = { webkitdirectory: '', directory: '' };
const PICKER_CLASS =
  'inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-line-strong bg-surface px-4 text-sm font-medium text-ink shadow-xs hover:bg-surface-hover focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent';

function entriesOf(list: readonly File[]): PupilSourceEntry[] {
  return list.map((file) => ({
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
}

/**
 * הוספה של נתונים גולמיים מייצוא הקלטה. נקראים רק קובצי ה-CSV
 * המתועדים שהמאגר מקבל, ונשמרים רק הקבצים שסומנו. וידאו ושאר הקבצים אינם נקראים ואינם נשמרים.
 */
export function RawExportCard({ dataset, snapshot }: { dataset: StudyDataset; snapshot: ResearchFileSnapshot }) {
  const { canStore, upload, isUploading } = useResearchFiles();
  const id = useId();
  const [read, setRead] = useState<RawExportRead | null>(null);
  const [busy, setBusy] = useState(false);
  const [archiveError, setArchiveError] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [replacing, setReplacing] = useState<ReadonlySet<string>>(new Set());
  if (!canStore('eye_tracking')) return null;

  const start = (load: () => Promise<RawExportRead | null>) => {
    setBusy(true);
    setRead(null);
    setArchiveError(false);
    setSelected(new Set());
    setReplacing(new Set());
    void load().then((result) => {
      setRead(result);
      setArchiveError(result === null);
      setBusy(false);
    });
  };
  const handleEntries = (event: ChangeEvent<HTMLInputElement>) => {
    const list = [...(event.target.files ?? [])];
    event.target.value = '';
    if (list.length > 0) start(() => readRawRecordingExport(entriesOf(list), storableRecordingKinds(snapshot)));
  };
  const handleZip = (event: ChangeEvent<HTMLInputElement>) => {
    const [file] = [...(event.target.files ?? [])];
    event.target.value = '';
    if (file === undefined) return;
    start(async () => {
      const bytes = await readFileBytes(file, DEFAULT_ZIP_LIMITS.maxArchiveBytes);
      const archive = bytes.ok ? pupilZipEntries(bytes.bytes) : null;
      return archive?.ok ? readRawRecordingExport(archive.entries, storableRecordingKinds(snapshot)) : null;
    });
  };

  const rows = (read?.files ?? []).map((file) => {
    const match = matchStorage(dataset, file);
    const isStored = isStoredContent(snapshot, file);
    return {
      file,
      match,
      isStored,
      previous: isStored || match.blocker !== null ? null : rawReplacementOf(snapshot, file, match.recordingIds),
    };
  });
  const chosen = rows.filter((row) => row.match.blocker === null && !row.isStored && selected.has(row.file.sha256));
  const toggle = (current: ReadonlySet<string>, key: string, on: boolean) => {
    const next = new Set(current);
    if (on) next.add(key);
    else next.delete(key);
    return next;
  };

  const save = () => {
    void upload(
      chosen.map(({ file, match, previous }) => ({
        label: RESEARCH_FILE_KIND_LABELS[file.kind],
        byteSize: file.byteSize,
        request: {
          ...storageRequest(file, match.recordingIds, { snapshot, replaces: null }),
          replacesFileId: previous !== null && replacing.has(file.sha256) ? previous.id : null,
        },
      })),
    );
    setSelected(new Set());
  };

  return (
    <Card
      title="הוספת נתוני מעקב גולמיים"
      headingId="files-raw-heading"
      description='מייצוא הקלטה של Pupil Cloud ("Timeseries Data"). הקבצים נשמרים לשלב עתידי ואינם משמשים כעת לחישוב.'
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <label htmlFor={`${id}-files`} className={PICKER_CLASS}>
            <Files size={16} aria-hidden="true" />
            בחירת קובצי CSV
            <input id={`${id}-files`} type="file" multiple accept=".csv,text/csv" disabled={busy} className="sr-only" onChange={handleEntries} />
          </label>
          <label htmlFor={`${id}-zip`} className={PICKER_CLASS}>
            <FileArchive size={16} aria-hidden="true" />
            בחירת קובץ ZIP
            <input id={`${id}-zip`} type="file" accept=".zip,application/zip" disabled={busy} className="sr-only" onChange={handleZip} />
          </label>
          <label htmlFor={`${id}-folder`} className={PICKER_CLASS}>
            <FolderOpen size={16} aria-hidden="true" />
            בחירת תיקייה
            <input id={`${id}-folder`} type="file" multiple disabled={busy} className="sr-only" onChange={handleEntries} {...DIRECTORY_PICKER_PROPS} />
          </label>
        </div>
        <p role="status" className="text-sm text-ink-2">
          {busy
            ? 'הקבצים נקראים בדפדפן…'
            : read === null
              ? 'ייצוא שכולל וידאו: עדיף לפרוס אותו במחשב ולבחור את התיקייה. הווידאו אינו נקרא.'
              : `זוהו ${formatCount(read.files.length, 'קובץ אחד', 'קבצים')}. קבצים אחרים שלא נקראו: ${formatNumber(read.ignored)}.`}
        </p>
        {archiveError ? (
          <p role="alert" className="text-sm text-danger-ink">
            קובץ ה-ZIP פגום, גדול מדי או אינו נתמך, ולכן לא נקרא.
          </p>
        ) : null}
        {read !== null && read.unrecognized > 0 ? (
          <p className="text-sm text-warning-ink">
            {`קבצים שהכותרות שלהם אינן של ייצוא הקלטה גולמי, או שגודלם מעל 50MB: ${formatNumber(read.unrecognized)}. ייצוא העשרה נשמר מעמוד "הכנה לניתוח".`}
          </p>
        ) : null}
        {rows.length > 0 ? (
          <>
            <ul className="divide-y divide-line">
              {rows.map((row) => (
                <Fragment key={row.file.kind + row.file.sha256}>
                  <StorableFileRow
                    file={row.file}
                    match={row.match}
                    isStored={row.isStored}
                    checked={row.isStored || selected.has(row.file.sha256)}
                    onChange={(on) => {
                      setSelected(toggle(selected, row.file.sha256, on));
                    }}
                  />
                  {row.previous !== null && selected.has(row.file.sha256) ? (
                    <li>
                      <CheckboxField
                        className="ms-7"
                        checked={replacing.has(row.file.sha256)}
                        hint="הקובץ הקודם נשאר במאגר. בלי הסימון שני הקבצים נשמרים זה לצד זה."
                        onChange={(on) => {
                          setReplacing(toggle(replacing, row.file.sha256, on));
                        }}
                      >
                        {`גרסה חדשה של הקובץ השמור מ-${formatDateTime(row.previous.reservedAt)}`}
                      </CheckboxField>
                    </li>
                  ) : null}
                </Fragment>
              ))}
            </ul>
            <Button
              variant="primary"
              icon={<CloudUpload size={16} aria-hidden="true" />}
              disabled={chosen.length === 0 || isUploading}
              onClick={save}
            >
              {`שמירת הקבצים שסומנו (${formatNumber(chosen.length)})`}
            </Button>
          </>
        ) : null}
      </div>
    </Card>
  );
}

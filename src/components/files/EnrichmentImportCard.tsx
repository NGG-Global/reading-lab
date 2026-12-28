import { CloudUpload, FileArchive, Files, FolderOpen } from 'lucide-react';
import { useId, useMemo, useState, type ChangeEvent } from 'react';
import { useCapabilities } from '../../hooks/useWorkspace';
import { usePupilCloud } from '../../hooks/usePupilCloud';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchFileSnapshot, StudyDataset } from '../../models';
import { reviewExport, type ReviewedExport } from '../../services/enrichmentImport';
import { readPupilEntries, readPupilZip, type PupilExportGroup, type PupilReadResult } from '../../services/pupilExport';
import { newEnrichmentRecord, storageRequest, storedEnrichmentOf } from '../../services/pupilStorage';
import { acquisitionRecordOf, EMPTY_ACQUISITION, type AcquisitionResult } from '../../services/recordingAcquisition';
import { DEFAULT_ZIP_LIMITS } from '../../services/zipArchive';
import { readFileBytes } from '../../utils/files';
import { formatCount, formatFileSize, formatNumber } from '../../utils/format';
import { RESEARCH_FILE_KIND_LABELS } from '../../utils/labels';
import { DIRECTORY_PICKER_PROPS, PICKER_CLASS, pickedEntries } from '../../utils/pickedFiles';
import { sha256Hex } from '../../utils/sha256';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { acquisitionResultText } from './acquisitionText';
import { CloudEnrichmentsPanel } from './CloudEnrichmentsPanel';
import { EnrichmentFollowUpPanel } from './EnrichmentFollowUpPanel';
import { ExportReviewItem } from './ExportReviewItem';

/** ההורדה שממנה הגיע הייצוא. `null` – נבחר במכשיר, ואינו נרשם ביומן המשיכות. */
type Origin = { enrichmentId: string; archiveSha256: string; archiveBytes: number } | null;

const REFUSED_NOTE = 'המבנה אינו תקין או חורג מהמגבלות';

interface PendingExport {
  group: PupilExportGroup;
  origin: Origin;
}

/**
 * ייבוא העשרות למאגר (שלב 18D.3): מ-Pupil Cloud או מכמה תיקיות וקובצי ZIP יחד, סקירה
 * מרוכזת אחת, ושמירה של הייצואים שסומנו. ייצוא שיש בו הקלטה שאינה במחקר אינו נשמר.
 */
export function EnrichmentImportCard({
  dataset,
  snapshot,
  nameHint,
}: {
  dataset: StudyDataset;
  snapshot: ResearchFileSnapshot;
  /** רמז לכפולה לפי שם ההעשרה ב-Pupil Cloud, להצגה בלבד. */
  nameHint?: (name: string) => string | null;
}) {
  const gateway = usePupilCloud();
  const { canEdit } = useCapabilities();
  const { canStore, upload, createEnrichment, addEnrichmentFiles, recordAcquisition, refresh } = useResearchFiles();
  const id = useId();
  const [pending, setPending] = useState<readonly PendingExport[]>([]);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [replaces, setReplaces] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState<'reading' | 'saving' | null>(null);
  const [notes, setNotes] = useState<readonly string[]>([]);
  const [savedGroups, setSavedGroups] = useState<readonly string[]>([]);
  const reviews = useMemo(
    () => pending.map((entry) => ({ ...entry, review: reviewExport(dataset, snapshot, entry.group) })),
    [dataset, snapshot, pending],
  );
  if (!canEdit) return null;
  if (!canStore('enrichments')) {
    return (
      <Card title="ייבוא העשרות" headingId="files-enrichment-import-heading">
        <p className="text-sm text-ink-2">
          שמירת ייצוא העשרות כבויה במחקר, ולכן אי אפשר לייבא העשרות למאגר. מנהל/ת המחקר מפעיל/ה אותה ב-SQL Editor. אפשר
          לפתוח ייצוא מהמכשיר, בלי שמירה, בעמוד הניתוח.
        </p>
      </Card>
    );
  }

  const add = (results: readonly PupilReadResult[], origin: Origin) => {
    const known = new Set(pending.map((entry) => entry.group.id));
    const added: PendingExport[] = [];
    let repeated = 0;
    for (const group of results.flatMap((result) => result.groups)) {
      if (known.has(group.id)) repeated += 1;
      else {
        known.add(group.id);
        added.push({ group, origin });
      }
    }
    const refused = results.filter((result) => result.issue !== null).length;
    const ignored = results.reduce((sum, result) => sum + result.ignoredFolders.length, 0);
    // בהורדה של כמה העשרות ברצף `pending` כאן עשוי להיות ישן, ולכן הכפילות נבדקת שוב.
    setPending((current) => [...current, ...added.filter((entry) => !current.some((known) => known.group.id === entry.group.id))]);
    setNotes((before) => [
      ...(origin === null ? [] : before.filter((note) => note.includes(REFUSED_NOTE))),
      `נקראו ${formatCount(added.length, 'ייצוא אחד', 'ייצואים')}.`,
      ...(repeated > 0 ? [`${formatCount(repeated, 'ייצוא אחד כבר מופיע', 'ייצואים כבר מופיעים')} בסקירה.`] : []),
      ...(ignored > 0 ? [`${formatCount(ignored, 'תיקייה אחת', 'תיקיות')} בלי קובץ העשרה מוכר.`] : []),
      ...(refused > 0 ? [`${formatCount(refused, 'ארכיון אחד לא נקרא', 'ארכיונים לא נקראו')}: ${REFUSED_NOTE}.`] : []),
    ]);
  };

  const read = (load: () => Promise<PupilReadResult[]>) => {
    setBusy('reading');
    setNotes([]);
    void load().then((results) => {
      add(results, null);
      setBusy(null);
    });
  };
  const handleEntries = (source: 'files' | 'folder') => (event: ChangeEvent<HTMLInputElement>) => {
    const list = [...(event.target.files ?? [])];
    event.target.value = '';
    if (list.length > 0) read(async () => [await readPupilEntries(pickedEntries(list), source)]);
  };
  const handleZip = (event: ChangeEvent<HTMLInputElement>) => {
    const list = [...(event.target.files ?? [])];
    event.target.value = '';
    if (list.length === 0) return;
    read(async () => {
      const results: PupilReadResult[] = [];
      for (const file of list) {
        const bytes = await readFileBytes(file, DEFAULT_ZIP_LIMITS.maxArchiveBytes);
        results.push(
          bytes.ok
            ? await readPupilZip(bytes.bytes, file.name)
            : { groups: [], ignoredFolders: [], hiddenEntryCount: 0, issue: 'archive_rejected', archiveIssue: null },
        );
      }
      return results;
    });
  };

  const history = async (enrichmentId: string, result: AcquisitionResult) => {
    const record = acquisitionRecordOf({ enrichmentId }, result);
    if (record === null || snapshot.acquisitions === null) return true;
    const saved = await recordAcquisition(record).then(
      () => true,
      () => false,
    );
    await refresh();
    return saved;
  };

  const isSelected = ({ group, blocker, stored }: ReviewedExport) => blocker === null && stored === null && !excluded.has(group.id);
  const selected = reviews.filter((entry) => isSelected(entry.review));
  const undecided = selected.filter((entry) => entry.review.candidates.length > 0 && (replaces[entry.group.id] ?? '') === '').length;
  const pendingBytes = selected
    .flatMap((entry) => entry.review.files)
    .filter((entry) => entry.match.blocker === null && !entry.isStored)
    .reduce((sum, entry) => sum + entry.file.byteSize, 0);

  const saveAll = async () => {
    setBusy('saving');
    const messages: string[] = [];
    const saved: string[] = [];
    const cloud = new Map<string, AcquisitionResult>();
    for (const { group, origin, review } of selected) {
      const files = review.files.filter((entry) => entry.match.blocker === null);
      const replaced = review.candidates.find((entry) => entry.id === replaces[group.id]) ?? null;
      const shas = files.map((entry) => entry.file.sha256);
      const existing = storedEnrichmentOf(snapshot, group.id);
      const batch = await upload(
        files.map(({ file, match }) => ({
          label: RESEARCH_FILE_KIND_LABELS[file.kind],
          byteSize: file.byteSize,
          request: storageRequest(file, match.recordingIds, { snapshot, replaces: replaced }),
        })),
        () => (existing === null ? createEnrichment(newEnrichmentRecord(group, shas, replaced)) : addEnrichmentFiles(existing.id, shas)),
      );
      const failure = batch.failure ?? batch.recordFailure;
      const result: AcquisitionResult = {
        ...EMPTY_ACQUISITION,
        archiveSha256: origin?.archiveSha256 ?? null,
        archiveBytes: origin?.archiveBytes ?? null,
        found: files.length,
        stored: batch.stored,
        alreadyStored: batch.alreadyStored,
        failed: batch.failed,
        outcome: batch.failed > 0 ? (batch.stored > 0 ? 'partial' : 'failed') : batch.stored > 0 ? 'stored' : 'nothing_new',
        problem: failure === null ? null : { source: 'storage', failure },
      };
      if (failure === null) saved.push(group.id);
      messages.push(`${review.recordings.map((entry) => entry.participantCode ?? '–').join(', ')}: ${acquisitionResultText(result)}`);
      if (origin !== null) {
        const previous = cloud.get(origin.enrichmentId);
        cloud.set(
          origin.enrichmentId,
          previous === undefined
            ? result
            : {
                ...result,
                found: previous.found + result.found,
                stored: previous.stored + result.stored,
                alreadyStored: previous.alreadyStored + result.alreadyStored,
                failed: previous.failed + result.failed,
                problem: previous.problem ?? result.problem,
                outcome:
                  previous.failed + result.failed > 0
                    ? previous.stored + result.stored > 0
                      ? 'partial'
                      : 'failed'
                    : previous.stored + result.stored > 0
                      ? 'stored'
                      : 'nothing_new',
              },
        );
      }
      // תקלה שתחזור גם בייצוא הבא (מכסה, התחברות, רשת): השאר נשארים בסקירה.
      if (failure !== null && ['quota', 'session_expired', 'network', 'rate_limited'].includes(failure)) break;
    }
    for (const [enrichmentId, result] of cloud) {
      if (!(await history(enrichmentId, result))) messages.push('הרישום ביומן המשיכות נכשל. הקבצים עצמם נשמרו.');
    }
    setPending((current) => current.filter((entry) => !saved.includes(entry.group.id)));
    setSavedGroups(saved);
    setNotes(messages);
    setBusy(null);
  };

  return (
    <Card
      title="ייבוא העשרות"
      headingId="files-enrichment-import-heading"
      description="קיבועים ממופים, תמונת הייחוס, המקטעים ושיוך ה-AOI. הייצוא נבדק בדפדפן, ונשמרים רק הקבצים המוכרים של ייצואים שסומנו; הארכיון עצמו אינו נשמר."
    >
      <div className="space-y-4">
        {gateway.features.acquisition ? (
          <CloudEnrichmentsPanel
            snapshot={snapshot}
            disabled={busy !== null}
            {...(nameHint === undefined ? {} : { nameHint })}
            onArchive={async (enrichmentId, bytes) => {
              setBusy('reading');
              const [archiveSha256, result] = await Promise.all([sha256Hex(bytes), readPupilZip(bytes, `Pupil Cloud · ${enrichmentId.slice(0, 8)}`)]);
              add([result], { enrichmentId, archiveSha256, archiveBytes: bytes.byteLength });
              setBusy(null);
            }}
            onFailure={(enrichmentId, failure) => {
              void history(enrichmentId, { ...EMPTY_ACQUISITION, outcome: 'failed', problem: { source: 'cloud', ...failure } });
            }}
          />
        ) : null}
        <section aria-labelledby={`${id}-device`} className="space-y-2 rounded-lg border border-line p-3">
          <h3 id={`${id}-device`} className="text-sm font-semibold text-ink">
            מייצוא שהורד למכשיר
          </h3>
          <p className="text-sm text-ink-2">
            אפשר לבחור כמה קובצי ZIP יחד, או תיקייה אחת שיש בה כמה תיקיות העשרה. ייצוא שכבר שמור מזוהה ואינו נשמר שוב.
          </p>
          <div className="flex flex-wrap gap-2">
            <label htmlFor={`${id}-zip`} className={PICKER_CLASS}>
              <FileArchive size={16} aria-hidden="true" />
              בחירת קובצי ZIP של העשרות
              <input id={`${id}-zip`} type="file" multiple accept=".zip,application/zip" disabled={busy !== null} className="sr-only" onChange={handleZip} />
            </label>
            <label htmlFor={`${id}-folder`} className={PICKER_CLASS}>
              <FolderOpen size={16} aria-hidden="true" />
              בחירת תיקיית העשרות
              <input id={`${id}-folder`} type="file" multiple disabled={busy !== null} className="sr-only" onChange={handleEntries('folder')} {...DIRECTORY_PICKER_PROPS} />
            </label>
            <label htmlFor={`${id}-files`} className={PICKER_CLASS}>
              <Files size={16} aria-hidden="true" />
              בחירת קבצים של העשרה אחת
              <input id={`${id}-files`} type="file" multiple accept=".csv,text/csv,.png,.jpg,.jpeg" disabled={busy !== null} className="sr-only" onChange={handleEntries('files')} />
            </label>
          </div>
        </section>
        <div role="status" className="space-y-1 text-sm text-ink-2">
          {busy === 'reading' ? <p>הקבצים נקראים ונבדקים בדפדפן…</p> : null}
          {busy === 'saving' ? <p>שומר את הייצואים שסומנו…</p> : null}
          {busy === null ? notes.map((note, index) => <p key={`${String(index)}-${note}`}>{note}</p>) : null}
        </div>
        {reviews.length === 0 ? null : (
          <section aria-labelledby={`${id}-review`} className="space-y-3">
            <h3 id={`${id}-review`} className="text-sm font-semibold text-ink">
              {`סקירה לפני השמירה (${formatNumber(reviews.length)})`}
            </h3>
            <ul className="divide-y divide-line border-y border-line">
              {reviews.map(({ group, review }) => (
                <ExportReviewItem
                  key={group.id}
                  dataset={dataset}
                  review={review}
                  selected={isSelected(review)}
                  replaces={replaces[group.id] ?? ''}
                  disabled={busy !== null}
                  onSelect={(on) => {
                    setExcluded((current) => {
                      const next = new Set(current);
                      if (on) next.delete(group.id);
                      else next.add(group.id);
                      return next;
                    });
                  }}
                  onReplaces={(value) => {
                    setReplaces((current) => ({ ...current, [group.id]: value }));
                  }}
                />
              ))}
            </ul>
            {undecided > 0 ? (
              <p className="text-sm text-warning-ink">
                {`${formatCount(undecided, 'לייצוא אחד', 'לייצואים')} נדרשת בחירה: גרסה חדשה של ייצוא שמור, או ייצוא נפרד.`}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                icon={<CloudUpload size={16} aria-hidden="true" />}
                disabled={busy !== null || selected.length === 0 || undecided > 0}
                onClick={() => void saveAll()}
              >
                {`שמירת הייצואים שסומנו (${formatNumber(selected.length)}, ${formatFileSize(pendingBytes)})`}
              </Button>
              <Button
                disabled={busy !== null}
                onClick={() => {
                  setPending([]);
                  setNotes([]);
                }}
              >
                ניקוי הסקירה
              </Button>
            </div>
          </section>
        )}
        {savedGroups.map((groupId) => {
          const enrichment = storedEnrichmentOf(snapshot, groupId);
          return enrichment === null ? null : (
            <EnrichmentFollowUpPanel key={groupId} dataset={dataset} snapshot={snapshot} enrichment={enrichment} />
          );
        })}
      </div>
    </Card>
  );
}

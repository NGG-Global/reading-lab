import { useMemo, useState } from 'react';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchFileFailure, ResearchFileSnapshot, StudyDataset } from '../../models';
import type { PupilExportGroup } from '../../services/pupilExport';
import {
  gazeEntryOf,
  inspectGazeFile,
  isStoredContent,
  matchStorage,
  newEnrichmentRecord,
  replacementCandidates,
  storableFilesOf,
  storageRequest,
  storedEnrichmentOf,
  type StorableFile,
} from '../../services/pupilStorage';
import { formatDateTime, formatFileSize } from '../../utils/format';
import { RESEARCH_FILE_KIND_LABELS } from '../../utils/labels';
import { storedExportName } from '../analysis/pupilGroupName';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { Field } from '../ui/Field';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { StorableFileRow } from './StorableFileRow';

interface StoreExportDialogProps {
  dataset: StudyDataset;
  snapshot: ResearchFileSnapshot;
  group: PupilExportGroup;
  onClose: () => void;
  onResult: (failure: ResearchFileFailure | null) => void;
}

const SEPARATE = 'separate';

/**
 * בחירת הקבצים של תיקיית העשרה לשמירה במאגר המחקר. מוצגים קבצים מוכרים בלבד. קובץ
 * המבט (הגדול ביותר) אינו מסומן מראש ונקרא רק כשמסמנים אותו.
 */
export function StoreExportDialog({ dataset, snapshot, group, onClose, onResult }: StoreExportDialogProps) {
  const { upload, createEnrichment, addEnrichmentFiles, storage } = useResearchFiles();
  const files = useMemo(() => storableFilesOf(group), [group]);
  const gazeEntry = useMemo(() => gazeEntryOf(group), [group]);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [gaze, setGaze] = useState<StorableFile | null>(null);
  const [gazeState, setGazeState] = useState<'idle' | 'reading' | 'unreadable'>('idle');
  const [replaces, setReplaces] = useState('');
  const existing = storedEnrichmentOf(snapshot, group.id);

  const all = gaze === null ? files : [...files, gaze];
  const rows = all.map((file) => {
    const match = matchStorage(dataset, file);
    const isStored = isStoredContent(snapshot, file);
    const checked = isStored || !excluded.has(file.kind);
    return { file, match, isStored, selected: checked && match.blocker === null };
  });
  const selected = rows.filter((row) => row.selected);
  const pending = selected.filter((row) => !row.isStored);
  const recordingIds = [...new Set(rows.flatMap((row) => row.match.recordingIds))];
  const candidates = existing === null ? replacementCandidates(snapshot, group.id, recordingIds) : [];
  const hasFixations = selected.some((row) => row.file.kind === 'mapped_fixations');
  const needsChoice = candidates.length > 0 && replaces === '';
  const isRecorded = existing !== null && selected.every((row) => existing.fileSha256s.includes(row.file.sha256));

  const toggle = (kind: string) => (checked: boolean) => {
    setExcluded((current) => {
      const next = new Set(current);
      if (checked) next.delete(kind);
      else next.add(kind);
      return next;
    });
  };

  const readGaze = () => {
    if (gazeEntry === null) return;
    setGazeState('reading');
    void inspectGazeFile(gazeEntry, 'mapped').then((file) => {
      setGaze(file);
      setGazeState(file === null ? 'unreadable' : 'idle');
    });
  };

  const submit = () => {
    const replaced = candidates.find((entry) => entry.id === replaces) ?? null;
    const shas = selected.map((row) => row.file.sha256);
    void upload(
      selected.map(({ file, match }) => ({
        label: RESEARCH_FILE_KIND_LABELS[file.kind],
        byteSize: file.byteSize,
        request: storageRequest(file, match.recordingIds, { snapshot, replaces: replaced }),
      })),
      () =>
        existing === null
          ? createEnrichment(newEnrichmentRecord(group, shas, replaced))
          : addEnrichmentFiles(existing.id, shas),
    ).then((result) => {
      onResult(result.recordFailure);
    });
    onClose();
  };

  return (
    <Modal
      title="שמירת הייצוא במאגר המחקר"
      description={
        storage === 'memory'
          ? 'הדגמה: הקבצים נשמרים בזיכרון הדפדפן בלבד ונעלמים בטעינה מחדש.'
          : 'נשמרים עותקים של הקבצים שנבחרו, בבתים המקוריים שלהם. שם הקובץ והתיקייה אינם נשמרים, ודבר אינו משתנה ב-Pupil Cloud.'
      }
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>ביטול</Button>
          <Button
            variant="primary"
            disabled={!hasFixations || needsChoice || gazeState === 'reading' || isRecorded}
            onClick={submit}
          >
            {pending.length === 0
              ? 'רישום הייצוא'
              : `שמירה (${formatFileSize(pending.reduce((sum, row) => sum + row.file.byteSize, 0))})`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <fieldset>
          <legend className="text-sm font-semibold text-ink">הקבצים לשמירה</legend>
          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <StorableFileRow
                key={row.file.kind + row.file.sha256}
                file={row.file}
                match={row.match}
                isStored={row.isStored}
                checked={row.selected}
                onChange={toggle(row.file.kind)}
              />
            ))}
            {gazeEntry !== null && gaze === null ? (
              <li className="py-1.5">
                <CheckboxField
                  checked={gazeState === 'reading'}
                  disabled={gazeState === 'reading'}
                  hint={`${formatFileSize(gazeEntry.size)} · נשמר לשלב עתידי ואינו משמש לחישוב. הקובץ ייקרא ויזוהה רק לאחר הסימון.`}
                  onChange={readGaze}
                >
                  {RESEARCH_FILE_KIND_LABELS.mapped_gaze}
                </CheckboxField>
                {gazeState === 'unreadable' ? (
                  <p role="alert" className="ms-7 text-sm text-danger-ink">
                    הקובץ לא זוהה כמבט ממופה לפי הכותרות המתועדות, או שהוא גדול מ-50MB. הוא לא יישמר.
                  </p>
                ) : null}
              </li>
            ) : null}
          </ul>
        </fieldset>
        {hasFixations ? null : (
          <p className="text-sm text-warning-ink">
            ייצוא נשמר רק עם קובץ הקיבועים הממופים שלו, משום שבלעדיו אי אפשר לפתוח אותו לחישוב.
          </p>
        )}
        {isRecorded ? <p className="text-sm text-ink-2">כל הקבצים שנבחרו כבר שמורים בייצוא זה.</p> : null}
        {candidates.length > 0 ? (
          <Field
            label="היחס לייצוא שמור של אותן הקלטות"
            hint="החלפה מבטלת את תוקף האישורים שניתנו על הייצוא הקודם עד לאישור מחדש. הייצוא הקודם וההחלטות השמורות אינם נמחקים."
          >
            {(control) => (
              <SelectInput
                {...control}
                value={replaces}
                options={[
                  { value: '', label: 'יש לבחור' },
                  { value: SEPARATE, label: 'ייצוא נפרד (למשל תמונה אחרת)' },
                  ...candidates.map((entry) => ({
                    value: entry.id,
                    label: `מחליף את ${storedExportName(entry.groupSha256)} (${formatDateTime(entry.storedAt)})`,
                  })),
                ]}
                onChange={setReplaces}
              />
            )}
          </Field>
        ) : null}
      </div>
    </Modal>
  );
}

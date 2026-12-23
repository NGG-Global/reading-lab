import { Pencil, Plus, Trash2, TriangleAlert, VideoOff } from 'lucide-react';
import { useState } from 'react';
import { useStudyData } from '../../hooks/useStudyData';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { QualityReviewStatus, Recording, StudyDataset } from '../../models';
import type { ParticipantTableRow, SessionView } from '../../services/participantTable';
import { buildRemoveRecordingChanges } from '../../services/recordingEditing';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { SaveFeedback } from '../sync/SaveFeedback';
import { formatDuration } from '../../utils/format';
import {
  AOI_ANNOTATION_LABELS,
  CONDITION_TYPE_LABELS,
  MAPPING_STATUS_LABELS,
  QUALITY_FLAG_LABELS,
  QUALITY_REVIEW_LABELS,
  RECORDING_AVAILABILITY_LABELS,
} from '../../utils/labels';
import { OpenFilesButton } from '../files/OpenFilesButton';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { RecordingAvailability } from '../recordings/RecordingAvailability';
import { RecordingFormDialog } from './RecordingFormDialog';
import { SessionPicker } from './SessionPicker';
import { ParticipationBadge } from './ParticipationBadge';

const QUALITY_TONES: Record<QualityReviewStatus, BadgeTone> = {
  not_reviewed: 'neutral',
  approved: 'success',
  requires_review: 'warning',
  unusable: 'danger',
};

interface EditorState {
  conditionId: string | null;
  conditionLabel: string;
  recording: Recording | null;
}

interface RecordingItemProps {
  dataset: StudyDataset;
  recording: Recording;
  onEdit: () => void;
  onRemove: () => void;
  /** לקריאה בלבד: ללא עריכה. */
  canEdit: boolean;
  /** הסרת הפניה (במסד הנתונים: העברה לארכיון, למנהלי מחקר בלבד). */
  canRemove: boolean;
}

function RecordingItem({ dataset, recording, onEdit, onRemove, canEdit, canRemove }: RecordingItemProps) {
  const isAvailable = recording.availability === 'available';
  return (
    <li className="rounded-md border border-line bg-surface-sunken p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink">
          <LtrText>{recording.id}</LtrText>
        </p>
        {canEdit ? (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              className="min-h-10 px-2.5"
              aria-label={`עריכת ההפניה ${recording.id}`}
              onClick={onEdit}
            >
              <Pencil size={16} aria-hidden="true" />
            </Button>
            {canRemove ? (
              <Button
                variant="ghost"
                className="min-h-10 px-2.5"
                aria-label={`הסרת ההפניה ${recording.id}`}
                onClick={onRemove}
              >
                <Trash2 size={16} aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-ink-2">זמינות</dt>
        <dd>
          <Badge tone={isAvailable ? 'success' : 'warning'}>
            {RECORDING_AVAILABILITY_LABELS[recording.availability]}
          </Badge>
        </dd>
        <dt className="text-ink-2">משך</dt>
        <dd className="text-ink">
          {recording.durationSeconds === null ? (
            'לא ידוע'
          ) : (
            <>
              <LtrText>{formatDuration(recording.durationSeconds)}</LtrText> דקות
            </>
          )}
        </dd>
        <dt className="text-ink-2">בקרת איכות</dt>
        <dd>
          <Badge tone={QUALITY_TONES[recording.qualityReview]}>
            {QUALITY_REVIEW_LABELS[recording.qualityReview]}
          </Badge>
        </dd>
        <dt className="text-ink-2">עיבוד</dt>
        <dd className="text-ink">
          מיפוי: {MAPPING_STATUS_LABELS[recording.mapping]} · סימון אזורי עניין:{' '}
          {AOI_ANNOTATION_LABELS[recording.aoiAnnotation]}
        </dd>
        {recording.qualityFlags.length > 0 ? (
          <>
            <dt className="text-ink-2">הערות איכות</dt>
            <dd className="flex flex-wrap gap-1">
              {recording.qualityFlags.map((flag) => (
                <Badge key={flag} tone="warning">
                  {QUALITY_FLAG_LABELS[flag]}
                </Badge>
              ))}
            </dd>
          </>
        ) : null}
      </dl>
      <details className="mt-2">
        <summary className="flex min-h-10 cursor-pointer items-center text-sm font-medium text-accent-ink">
          זמינות הנתונים
        </summary>
        <RecordingAvailability dataset={dataset} recording={recording} />
      </details>
    </li>
  );
}

interface RecordingsTabProps {
  dataset: StudyDataset;
  row: ParticipantTableRow;
  view: SessionView | null;
  onSelectSession: (sessionId: string) => void;
}

/** הקלטות: כרטיס לכל אחד משלושת התנאים, עם ההפניות להקלטות שלו. */
export function RecordingsTab({ dataset, row, view, onSelectSession }: RecordingsTabProps) {
  const { versions, storage } = useStudyData();
  const { save, failure } = useSaveAction();
  const { canEdit, canArchive } = useCapabilities();
  // נתונים מקומיים: ההפניה מוסרת וניתן לבטל. מסד הנתונים: ההפניה מועברת לארכיון.
  const canRemove = storage === 'local' ? canEdit : canArchive;
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [removing, setRemoving] = useState<Recording | null>(null);

  if (!view) {
    return (
      <p className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-2">
        טרם תועד ניסוי, ולכן אין הקלטות להצגה. הניסוי מתועד בלשונית "מהלך הניסוי".
      </p>
    );
  }

  const assignedIds = new Set(view.slots.flatMap((slot) => slot.recordings.map((r) => r.id)));
  const unassigned = view.recordings.filter((recording) => !assignedIds.has(recording.id));

  return (
    <div className="space-y-5">
      <SaveFeedback failure={failure} />
      {row.sessions.length > 1 ? (
        <SessionPicker
          sessions={row.sessions}
          sessionId={view.session.id}
          onChange={onSelectSession}
        />
      ) : null}

      <p className="flex items-start gap-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm text-ink-2">
        <VideoOff size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
        נרשמות הפניות להקלטות. אין העלאה של קובצי וידאו; קובצי נתונים שנשמרו במאגר מוצגים
        במרכז הקבצים.
      </p>
      <OpenFilesButton filters={{ participantId: row.child.id }}>הקבצים של הנבדק/ת במרכז הקבצים</OpenFilesButton>

      <div className="grid gap-4 lg:grid-cols-3">
        {view.slots.map((slot) => {
          const label = CONDITION_TYPE_LABELS[slot.type];
          const isMissing = view.missingRecordingTypes.includes(slot.type);
          return (
            <section
              key={slot.type}
              aria-label={label}
              className="flex min-w-0 flex-col rounded-lg border border-line bg-surface p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-ink">{label}</h3>
                {slot.condition ? (
                  <ParticipationBadge status={slot.condition.participation} />
                ) : (
                  <Badge tone="warning">חסרה רשומת תנאי</Badge>
                )}
              </div>

              {isMissing ? (
                <p className="mt-3 flex items-start gap-1.5 text-sm text-warning-ink">
                  <TriangleAlert
                    size={16}
                    className="mt-0.5 shrink-0 text-warning"
                    aria-hidden="true"
                  />
                  התנאי הוצג, אך אין לו קובץ הקלטה זמין.
                </p>
              ) : null}

              {slot.recordings.length === 0 ? (
                <p className="mt-3 text-sm text-ink-2">אין הפניות להקלטה בתנאי זה.</p>
              ) : (
                <ul className="mt-3 space-y-3">
                  {slot.recordings.map((recording) => (
                    <RecordingItem
                      key={recording.id}
                      dataset={dataset}
                      recording={recording}
                      canEdit={canEdit}
                      canRemove={canRemove}
                      onEdit={() => {
                        setEditor({
                          conditionId: recording.conditionId,
                          conditionLabel: label,
                          recording,
                        });
                      }}
                      onRemove={() => {
                        setRemoving(recording);
                      }}
                    />
                  ))}
                </ul>
              )}

              {canEdit ? (
                <Button
                  className="mt-4 self-start"
                  icon={<Plus size={16} aria-hidden="true" />}
                  disabled={!slot.condition}
                  aria-label={`הוספת הפניה להקלטה: ${label}`}
                  onClick={() => {
                    setEditor({
                      conditionId: slot.condition?.id ?? null,
                      conditionLabel: label,
                      recording: null,
                    });
                  }}
                >
                  הוספת הפניה להקלטה
                </Button>
              ) : null}
            </section>
          );
        })}
      </div>

      {unassigned.length > 0 ? (
        <section aria-label="הקלטות הממתינות לסיווג ספר" className="rounded-lg border border-line p-4">
          <h3 className="text-sm font-semibold text-ink">הקלטות הממתינות לסיווג ספר</h3>
          <p className="mt-1 text-xs leading-relaxed text-ink-2">
            ההקלטות שויכו למפגש וטרם סווגו לתנאי. הסיווג נעשה ידנית, בחלונית ההקלטה בעמוד
            ההקלטות.
          </p>
          <ul className="mt-3 grid gap-3 lg:grid-cols-3">
            {unassigned.map((recording) => (
              <RecordingItem
                key={recording.id}
                dataset={dataset}
                recording={recording}
                canEdit={canEdit}
                canRemove={canRemove}
                onEdit={() => {
                  setEditor({ conditionId: null, conditionLabel: 'ללא תנאי', recording });
                }}
                onRemove={() => {
                  setRemoving(recording);
                }}
              />
            ))}
          </ul>
        </section>
      ) : null}

      {editor && canEdit ? (
        <RecordingFormDialog
          dataset={dataset}
          target={{ sessionId: view.session.id, conditionId: editor.conditionId }}
          conditionLabel={editor.conditionLabel}
          recording={editor.recording}
          onClose={() => {
            setEditor(null);
          }}
        />
      ) : null}

      {removing && canRemove ? (
        <ConfirmDialog
          title="הסרת הפניה להקלטה"
          confirmLabel="הסרת ההפניה"
          onCancel={() => {
            setRemoving(null);
          }}
          onConfirm={() => {
            const { id } = removing;
            setRemoving(null);
            void save(
              withExpectedVersions(buildRemoveRecordingChanges(id), pickVersions(versions, [id])),
              `הוסרה ההפניה להקלטה ${id}`,
            );
          }}
        >
          {storage === 'local' ? (
            <>
              ההפניה <LtrText>{removing.id}</LtrText> תוסר מהמפגש. מוסרת רשומת ההפניה בלבד, ואפשר
              לבטל את הפעולה באמצעות "ביטול השינוי האחרון".
            </>
          ) : (
            <>
              ההפניה <LtrText>{removing.id}</LtrText> תועבר לארכיון ולא תוצג עוד במפגש. הרשומה
              נשמרת במסד הנתונים ואינה נמחקת.
            </>
          )}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

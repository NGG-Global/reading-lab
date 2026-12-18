import { Archive, ArchiveRestore } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useDraft } from '../../hooks/useDraft';
import { useReportUnsaved } from '../../hooks/useReportUnsaved';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { StudyDataset, ValidationErrors } from '../../models';
import {
  buildArchiveChanges,
  buildUpdateChildChanges,
  createChildDraft,
  validateChildDraft,
} from '../../services/participantEditing';
import type { ParticipantTableRow } from '../../services/participantTable';
import { isCaregiver } from '../../services/participants';
import { hasErrors } from '../../services/validationErrors';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { toIsoDate } from '../../utils/dates';
import { formatDate } from '../../utils/format';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { ChildFields } from './ChildFields';
import { FormActions } from './FormActions';
import { ReadOnlyFieldset } from './ReadOnlyFieldset';
import { focusFirstInvalidField } from './formHelpers';

interface GeneralDetailsTabProps {
  dataset: StudyDataset;
  row: ParticipantTableRow;
  onDirtyChange: (isDirty: boolean) => void;
}

/** פרטים כלליים: המשתנים המחקריים של הילד/ה, חשיפה לשפות והעברה לארכיון. */
export function GeneralDetailsTab({ dataset, row, onDirtyChange }: GeneralDetailsTabProps) {
  const { child } = row;
  const { versions } = useStudyData();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const archive = useSaveAction();
  const source = useMemo(() => createChildDraft(child, ''), [child]);
  // רשומת הילד/ה ורשומת ההורה המלווה מתעדכנות יחד, ולכן שתיהן נבדקות בשמירה.
  const dyadIds = useMemo(
    () => [
      child.id,
      ...dataset.participants
        .filter((participant) => isCaregiver(participant) && participant.dyadId === child.dyadId)
        .map((participant) => participant.id),
    ],
    [dataset.participants, child],
  );
  const dyadVersions = useMemo(() => pickVersions(versions, dyadIds), [versions, dyadIds]);
  const { draft, setDraft, isDirty, isOutdated, baseVersions, reset, markSaved } = useDraft(
    source,
    dyadVersions,
  );
  const [errors, setErrors] = useState<ValidationErrors>({});
  const [isConfirmingArchive, setIsConfirmingArchive] = useState(false);
  useReportUnsaved(isDirty);

  useEffect(() => {
    onDirtyChange(isDirty);
    return () => {
      onDirtyChange(false);
    };
  }, [isDirty, onDirtyChange]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateChildDraft(draft, dataset, child.id);
    setErrors(nextErrors);
    if (hasErrors(nextErrors)) {
      focusFirstInvalidField(event.currentTarget);
      return;
    }
    void save(
      withExpectedVersions(buildUpdateChildChanges(dataset, child.id, draft), baseVersions),
      `עודכנו פרטי הנבדק ${draft.code.trim()}`,
    ).then((outcome) => {
      if (outcome.ok) markSaved();
    });
  };

  /** העברה לארכיון או שחזור, בגרסה המוצגת כעת. */
  const setArchived = (archivedOn: string | null, description: string) => {
    void archive.save(
      withExpectedVersions(
        buildArchiveChanges(dataset, child.id, archivedOn),
        pickVersions(versions, dyadIds),
      ),
      description,
    );
  };

  const isArchived = child.archivedOn !== null;
  const { canArchive } = useCapabilities();

  return (
    <div className="space-y-6">
      <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-ink-2">מזהה פנימי</dt>
        <dd className="font-medium text-ink">
          <LtrText>{child.id}</LtrText>
        </dd>
        <dt className="text-ink-2">קוד הצמד</dt>
        <dd className="font-medium text-ink">
          <LtrText>{child.dyadId}</LtrText>
        </dd>
      </dl>

      <form noValidate onSubmit={handleSubmit}>
        <ReadOnlyFieldset className="space-y-5">
          <ChildFields draft={draft} errors={errors} onChange={setDraft} />
          <FormActions
            isDirty={isDirty}
            isBusy={isBusy}
            hasErrors={hasErrors(errors)}
            failure={failure}
            isOutdated={isOutdated}
            onReloadLatest={() => {
              setErrors({});
              reloadLatest(reset);
            }}
            onCancel={() => {
              reset();
              setErrors({});
            }}
          />
        </ReadOnlyFieldset>
      </form>

      {canArchive ? (
        <section aria-labelledby="archive-heading" className="rounded-lg border border-line p-4">
          <h3 id="archive-heading" className="text-sm font-semibold text-ink">
            ארכיון
          </h3>
          <p className="mt-1 text-sm leading-relaxed text-ink-2">
            {isArchived ? (
              <>
                הרשומה הועברה לארכיון בתאריך <LtrText>{formatDate(child.archivedOn ?? '')}</LtrText>
                . היא נשמרת במלואה ואינה נכללת במדדי הסיכום.
              </>
            ) : (
              'רשומות אינן נמחקות. העברה לארכיון מסתירה את הנבדק מהטבלה וממדדי הסיכום, ושומרת את כל המפגשים, ההקלטות והשאלונים.'
            )}
          </p>
          <Button
            className="mt-3"
            disabled={isBusy || isDirty}
            icon={
              isArchived ? (
                <ArchiveRestore size={16} aria-hidden="true" />
              ) : (
                <Archive size={16} aria-hidden="true" />
              )
            }
            onClick={() => {
              if (isArchived) {
                setArchived(null, `הנבדק ${child.code} שוחזר מהארכיון`);
              } else {
                setIsConfirmingArchive(true);
              }
            }}
          >
            {isArchived ? 'שחזור מהארכיון' : 'העברה לארכיון'}
          </Button>
          {isDirty ? (
            <p className="mt-2 text-xs text-ink-2">יש לשמור או לבטל את השינויים תחילה.</p>
          ) : null}
          <div className="mt-3">
            <SaveFeedback failure={archive.failure} />
          </div>
        </section>
      ) : null}

      {isConfirmingArchive ? (
        <ConfirmDialog
          title="העברת הנבדק לארכיון"
          confirmLabel="העברה לארכיון"
          onCancel={() => {
            setIsConfirmingArchive(false);
          }}
          onConfirm={() => {
            setIsConfirmingArchive(false);
            setArchived(toIsoDate(new Date()), `הנבדק ${child.code} הועבר לארכיון`);
          }}
        >
          הנבדק <LtrText>{child.code}</LtrText> יוסתר מהטבלה ולא ייכלל במדדי הסיכום. הרשומות אינן
          נמחקות, ואפשר לשחזר את הנבדק מהארכיון בכל עת.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

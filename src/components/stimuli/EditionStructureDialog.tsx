import { useMemo, useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useCapabilities, useReviewerCode } from '../../hooks/useWorkspace';
import type { EditionStructureEntry, StimulusEdition, StructureRole, StudyDataset } from '../../models';
import {
  buildStructureChanges,
  createStructureDraft,
  latestEditionStructures,
  renumberStorySpreads,
  STRUCTURE_ROLES,
  structureChanges,
  suggestStructureDraft,
  validateStructureDraft,
  type StructureDraftEntry,
} from '../../services/editionStructure';
import type { EditionSlot } from '../../services/stimulusLibrary';
import { formatCount, formatDateTime, formatNumber } from '../../utils/format';
import { STRUCTURE_ISSUE_LABELS } from '../../utils/integrityLabels';
import { REFERENCE_IMAGE_KIND_LABELS, STRUCTURE_ROLE_LABELS } from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Button } from '../ui/Button';
import { CheckboxField } from '../ui/CheckboxField';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { Modal } from '../ui/Modal';
import { SelectInput } from '../ui/SelectInput';
import { LazyReferenceImage } from './LazyReferenceImage';
import { editionTitle } from './stimulusText';

function entryText(entry: EditionStructureEntry | null): string {
  if (entry === null) return 'לא הוגדר';
  return [
    STRUCTURE_ROLE_LABELS[entry.role],
    entry.researchNumber === null ? null : `מספר ${formatNumber(entry.researchNumber)}`,
    entry.isExpected ? 'נכללת בכיסוי' : 'אינה נכללת בכיסוי',
  ]
    .filter((part) => part !== null)
    .join(' · ');
}

/**
 * המבנה המחקרי של מהדורה (שלב 21B): תפקיד כל תמונה, מספר כפולת הסיפור, והאם היא נדרשת
 * בכיסוי. הרצף הפיזי, התמונות, אזורי העניין והאישורים אינם משתנים. דבר אינו מוצע מראש, והשמירה
 * מתאפשרת רק אחרי תצוגה מקדימה. כל שמירה היא גרסה חדשה; הקודמת נשארת.
 */
export function EditionStructureDialog({
  dataset,
  edition,
  slots,
  onClose,
}: {
  dataset: StudyDataset;
  edition: StimulusEdition;
  slots: readonly EditionSlot[];
  onClose: () => void;
}) {
  const { canArchive } = useCapabilities();
  const reviewer = useReviewerCode();
  const { save, failure, isBusy, reloadLatest } = useSaveAction();
  const latest = useMemo(() => latestEditionStructures(dataset.editionStructures).get(edition.id) ?? null, [dataset.editionStructures, edition.id]);
  // הבסיס שממנו התחילה העריכה. שמירה של מישהו אחר בינתיים תידחה ולא תידרס.
  const [base, setBase] = useState(latest);
  const [draft, setDraft] = useState<readonly StructureDraftEntry[]>(() => createStructureDraft(slots, latest));
  const [isPreview, setIsPreview] = useState(false);
  const validation = validateStructureDraft(draft);
  const { entries } = validation;
  const changes = entries === null ? [] : structureChanges(base, entries);
  const slotOf = new Map(slots.map((slot) => [slot.sequence, slot]));
  const canConfigure = canArchive && edition.archivedOn === null && dataset.editionStructures !== null && reviewer !== null;

  const edit = (sequence: number, next: Partial<StructureDraftEntry>) => {
    setDraft(draft.map((entry) => (entry.sequence === sequence ? { ...entry, ...next } : entry)));
  };
  const submit = () => {
    if (entries === null || reviewer === null) return;
    void save(buildStructureChanges(edition.id, entries, base?.revision ?? 0, reviewer, new Date()), `עודכן המבנה המחקרי של ${edition.editionCode}`).then((outcome) => {
      if (outcome.ok) onClose();
    });
  };
  /** אישורים שמורים על תמונות שהמבנה החדש אינו כולל בכיסוי: הם נשארים, ויופיעו כסתירה. */
  const affectedApprovals = (() => {
    if (entries === null) return 0;
    const outside = new Set(
      entries.filter((entry) => !entry.isExpected).flatMap((entry) => slotOf.get(entry.sequence)?.revisions.map((image) => image.id) ?? []),
    );
    return dataset.analysisSectionReviews.filter((review) => review.decision === 'approved' && review.referenceImageId !== null && outside.has(review.referenceImageId)).length;
  })();

  return (
    <Modal
      variant="panel"
      title="מבנה מחקרי של המהדורה"
      description={editionTitle(edition, dataset.stories)}
      onClose={onClose}
      footer={
        !canConfigure ? (
          <Button onClick={onClose}>סגירה</Button>
        ) : isPreview ? (
          <>
            <Button variant="primary" disabled={isBusy || changes.length === 0} onClick={submit}>
              שמירת המבנה
            </Button>
            <Button disabled={isBusy} onClick={() => { setIsPreview(false); }}>
              חזרה לעריכה
            </Button>
          </>
        ) : (
          <>
            <Button variant="primary" disabled={entries === null || changes.length === 0} onClick={() => { setIsPreview(true); }}>
              תצוגה מקדימה
            </Button>
            <Button onClick={onClose}>ביטול</Button>
          </>
        )
      }
    >
      <div className="space-y-4 text-sm">
        <p className="leading-relaxed text-ink-2">
          המספר המחקרי הוא המספר שבשמות ההעשרות, למשל <LtrText mono>NMW_EN_01</LtrText> לכפולת הסיפור הראשונה. הוא נפרד מהסדר הפיזי של התמונות.
          המבנה אינו משנה תמונות, גרסאות, אזורי עניין או מדידות שאושרו.
        </p>
        <p className="text-ink">
          {latest === null
            ? 'לא הוגדר מבנה. הכפולות ממוספרות כרגע לפי מקומן בין התמונות מסוג כפולה.'
            : `גרסה ${formatNumber(latest.revision)}, נשמרה ב-${formatDateTime(latest.decidedAt)} בידי `}
          {latest === null ? null : <LtrText mono>{latest.decidedBy}</LtrText>}
        </p>
        {dataset.editionStructures === null ? (
          <p className="text-ink-2">המבנה המחקרי טרם הוקם במסד הנתונים (מיגרציה 0021).</p>
        ) : !canArchive ? (
          <p className="text-ink-2">הגדרת המבנה זמינה למנהלי המחקר בלבד.</p>
        ) : reviewer === null ? (
          <p className="text-warning-ink">לחברות במחקר אין קוד חוקר/ת, ולכן אי אפשר לשמור מבנה.</p>
        ) : null}

        {isPreview ? (
          <section aria-labelledby="structure-preview" className="space-y-3">
            <h3 id="structure-preview" className="text-[0.9375rem] font-semibold text-ink">
              מה ישתנה
            </h3>
            <p className="text-ink">
              {`${formatCount(changes.length, 'תמונה אחת תתעדכן', 'תמונות יתעדכנו')}. בכיסוי ייכללו ${formatCount((entries ?? []).filter((entry) => entry.isExpected).length, 'כפולה אחת', 'כפולות')} מתוך ${formatNumber(slots.length)} תמונות.`}
            </p>
            {affectedApprovals === 0 ? null : (
              <p role="alert" className="rounded-md border border-warning-line bg-warning-soft px-3 py-2.5 text-warning-ink">
                {`${formatCount(affectedApprovals, 'אישור שמור אחד נוגע', 'אישורים שמורים נוגעים')} לתמונות שלא ייכללו בכיסוי. המדידות יישארו, ויוצגו כסתירה בעמוד תקינות הנתונים עד להחלטה.`}
              </p>
            )}
            <ul aria-label="השינויים במבנה" className="divide-y divide-line border-y border-line">
              {changes.map((change) => (
                <li key={change.sequence} className="space-y-0.5 py-2">
                  <p className="font-medium text-ink">{`תמונה ${formatNumber(change.sequence)} ברצף`}</p>
                  <p className="text-ink-2">{`לפני: ${entryText(change.before)}`}</p>
                  <p className="text-ink">{`אחרי: ${entryText(change.after)}`}</p>
                </li>
              ))}
            </ul>
            <SaveFeedback
              failure={failure === 'duplicate' ? 'conflict' : failure}
              onReloadLatest={() => {
                reloadLatest(() => {
                  setBase(latest);
                  setDraft(createStructureDraft(slots, latest));
                  setIsPreview(false);
                });
              }}
            />
          </section>
        ) : (
          <>
            {canConfigure ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" onClick={() => { setDraft(suggestStructureDraft(slots)); }}>
                  מילוי הצעה לבדיקה
                </Button>
                <Button size="sm" onClick={() => { setDraft(renumberStorySpreads(draft)); }}>
                  מספור רציף של כפולות הסיפור
                </Button>
              </div>
            ) : null}
            <p className="text-ink-2">
              ההצעה מסמנת כל תמונה מסוג כפולה ככפולת סיפור. דפי בטנה וחומר שאינו חלק מהסיפור יש לתקן ידנית לפני השמירה.
            </p>
            <ul aria-label="תמונות המהדורה" className="divide-y divide-line border-y border-line">
              {draft.map((entry) => {
                const slot = slotOf.get(entry.sequence);
                const issues = validation.issues.get(entry.sequence) ?? [];
                const name = `תמונה ${formatNumber(entry.sequence)}`;
                const showIssues = issues.filter((issue) => issue !== 'role_missing' || draft.some((other) => other.role !== ''));
                return (
                  <li key={entry.sequence} className="grid gap-3 py-3 sm:grid-cols-[8rem_1fr]">
                    {slot === undefined ? null : <LazyReferenceImage image={slot.current} label={name} className="max-h-24" />}
                    <fieldset disabled={!canConfigure} className="min-w-0 space-y-2">
                      <legend className="text-ink">
                        <span className="font-medium">{name}</span>
                        <span className="text-ink-2">
                          {` · סוג: ${REFERENCE_IMAGE_KIND_LABELS[entry.kind]}`}
                          {slot?.current.pageLabel == null ? '' : ' · עמוד '}
                          {slot?.current.pageLabel == null ? null : <LtrText>{slot.current.pageLabel}</LtrText>}
                        </span>
                      </legend>
                      <div className="flex flex-wrap items-end gap-3">
                        <Field label="תפקיד" className="w-52">
                          {(control) => (
                            <SelectInput
                              {...control}
                              aria-label={`תפקיד ${name}`}
                              value={entry.role}
                              options={[
                                { value: '' as const, label: 'יש לבחור' },
                                ...STRUCTURE_ROLES.map((role: StructureRole) => ({ value: role, label: STRUCTURE_ROLE_LABELS[role] })),
                              ]}
                              onChange={(role) => {
                                edit(entry.sequence, role === 'story_spread' ? { role } : { role, researchNumber: '', isExpected: false });
                              }}
                            />
                          )}
                        </Field>
                        {entry.role === 'story_spread' ? (
                          <>
                            <Field label="מספר מחקרי" className="w-28">
                              {(control) => (
                                <input
                                  {...control}
                                  aria-label={`מספר מחקרי של ${name}`}
                                  inputMode="numeric"
                                  dir="ltr"
                                  className={INPUT_CLASS}
                                  value={entry.researchNumber}
                                  onChange={(event) => { edit(entry.sequence, { researchNumber: event.target.value }); }}
                                />
                              )}
                            </Field>
                            <CheckboxField checked={entry.isExpected} onChange={(isExpected) => { edit(entry.sequence, { isExpected }); }}>
                              נכללת בכיסוי הנדרש
                            </CheckboxField>
                          </>
                        ) : null}
                      </div>
                      {canConfigure && showIssues.length > 0 ? (
                        <p className="text-danger-ink">{showIssues.map((issue) => STRUCTURE_ISSUE_LABELS[issue]).join('. ')}</p>
                      ) : null}
                    </fieldset>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Modal>
  );
}

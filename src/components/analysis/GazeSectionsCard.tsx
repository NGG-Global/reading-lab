import { CheckCheck } from 'lucide-react';
import { useState } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useCapabilities, useReviewerCode } from '../../hooks/useWorkspace';
import type { AnalysisRejectionReason, GazeSectionReview, StudyDataset } from '../../models';
import type { SavedSection } from '../../services/analysisRuns';
import {
  AOI_VERSION_PATTERN,
  listAllReferenceChoices,
  listReferenceChoices,
  type GazeAnalysis,
  type GazeSectionSummary,
} from '../../services/gazeImport';
import { formatCount, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  ANALYSIS_REJECTION_REASON_LABELS,
  APPROVAL_PART_LABELS,
  formatSlotLabel,
  GAZE_CATEGORY_LABELS,
  GAZE_RECONCILIATION_LABELS,
  GAZE_SECTION_BLOCKER_LABELS,
  GAZE_SECTION_CONFLICT_LABELS,
  GAZE_SECTION_FLAG_LABELS,
  GAZE_SECTION_REVIEW_LABELS,
  LOCAL_GAZE_CATEGORY_LABELS,
  MEASUREMENT_SOURCE_LABELS,
  PRINTED_LANGUAGE_LABELS,
  SAVED_SECTION_STATUS_LABELS,
} from '../../utils/labels';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';
import { FixationInspectionDialog } from './FixationInspectionDialog';
import { pupilGroupName } from './pupilGroupName';

type SectionFilter = 'all' | 'pending' | 'counted' | 'not_counted';

const FILTER_OPTIONS: { value: SectionFilter; label: string }[] = [
  { value: 'all', label: 'כל המקטעים' },
  { value: 'pending', label: 'ממתינים לסקירה (כולל אישור שפג)' },
  { value: 'counted', label: 'נספרים בחישוב' },
  { value: 'not_counted', label: 'אינם נספרים' },
];

const NO_IMAGE = '';
const NO_REASON = '';

const REASON_OPTIONS = [
  { value: NO_REASON, label: 'לא נבחר נימוק' },
  ...(Object.keys(ANALYSIS_REJECTION_REASON_LABELS) as AnalysisRejectionReason[]).map((reason) => ({
    value: reason,
    label: ANALYSIS_REJECTION_REASON_LABELS[reason],
  })),
];

const SAVED_TONES = {
  verified: 'success',
  stored: 'success',
  outdated: 'warning',
  blocked: 'warning',
  rejected: 'neutral',
  withdrawn: 'neutral',
} as const;

/** מצב ההחלטה השמורה בריצה, ושינוי מקומי שעדיין לא נשמר. */
function SavedState({ saved, unsaved }: { saved: SavedSection | undefined; unsaved: boolean }) {
  return (
    <>
      {saved === undefined ? null : (
        <Badge tone={SAVED_TONES[saved.status]}>{SAVED_SECTION_STATUS_LABELS[saved.status]}</Badge>
      )}
      {saved?.status === 'outdated' && saved.outdatedParts.length > 0 ? (
        <span className="text-xs text-warning-ink">
          השתנה: {saved.outdatedParts.map((part) => APPROVAL_PART_LABELS[part]).join('; ')}
        </span>
      ) : null}
      {unsaved ? <Badge tone="pending">שינוי שטרם נשמר בריצה</Badge> : null}
    </>
  );
}

function matchesFilter(section: GazeSectionSummary, filter: SectionFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'pending':
      return section.review.status === 'pending' || section.approvalOutdated;
    case 'counted':
      return section.counted;
    case 'not_counted':
      return !section.counted;
  }
}

function ms(value: number): string {
  return formatNumber(value);
}

/** מקטע שמוכן לאישור: ממתין לסקירה או שאישורו פג, ואין בו חסם או התנגשות. */
function isReady(section: GazeSectionSummary): boolean {
  return (
    (section.review.status === 'pending' || section.approvalOutdated) &&
    section.blockers.length === 0 &&
    section.conflicts.length === 0
  );
}

/** גרסת ה-AOI המאושרת של מדידה מקומית, והאימות שעליו היא נשענת. */
function LocalSourceSummary({ section }: { section: GazeSectionSummary }) {
  const aoi = section.local?.aoi ?? null;
  const verification = section.localDetail?.verification ?? null;
  return (
    <>
      <span className="block text-xs text-ink-2">
        {aoi === null ? (
          'אין גרסת AOI מאושרת'
        ) : (
          <>
            AOI מקומי, גרסה {formatNumber(aoi.versionNumber)} · <LtrText mono>{aoi.geometrySha256.slice(0, 12)}</LtrText>
          </>
        )}
      </span>
      <span className="block text-xs text-ink-2">
        {verification === null
          ? 'הקואורדינטות טרם אומתו'
          : `הקואורדינטות אומתו${verification.verifiedBy === null ? '' : ` · ${verification.verifiedBy}`}`}
      </span>
    </>
  );
}

/** ההשוואה לקובץ הסיכומים של Pupil Cloud. אינה חלה על מדידה מקומית. */
function Reconciliation({ section }: { section: GazeSectionSummary }) {
  const { reconciliation } = section;
  if (section.local !== null) {
    return <span className="text-ink-2">לא רלוונטי: קובץ הסיכומים מתאר את ה-AOI של Pupil Cloud</span>;
  }
  return (
    <>
      {reconciliation.print.level === 'recording' ? (
        <span className="block text-ink-3">ברמת ההקלטה (לכל מקטעיה), להשוואה בלבד</span>
      ) : null}
      <span className="block">
        {GAZE_CATEGORY_LABELS.print}: {GAZE_RECONCILIATION_LABELS[reconciliation.print.status]}
        {reconciliation.print.status === 'mismatch' && reconciliation.print.metricsMs !== null
          ? ` (${ms(reconciliation.print.metricsMs)})`
          : ''}
      </span>
      <span className="block">
        {GAZE_CATEGORY_LABELS.illustration}: {GAZE_RECONCILIATION_LABELS[reconciliation.illustration.status]}
        {reconciliation.illustration.status === 'mismatch' && reconciliation.illustration.metricsMs !== null
          ? ` (${ms(reconciliation.illustration.metricsMs)})`
          : ''}
      </span>
    </>
  );
}

const OTHER_CATEGORIES = ['other_print', 'other_page', 'unknown', 'off_book', 'mapping_missing'] as const;

function ReferenceSummary({ dataset, section }: { dataset: StudyDataset; section: GazeSectionSummary }) {
  if (section.referenceImageId === null) {
    return <span className="block text-xs text-warning-ink">טרם אושר שיוך תמונת ייחוס לתיקייה</span>;
  }
  const choice = listAllReferenceChoices(dataset).find((entry) => entry.imageId === section.referenceImageId);
  if (choice === undefined) return <span className="block text-xs text-warning-ink">תמונת הייחוס אינה בספרייה</span>;
  return (
    <span className="block text-xs text-ink-2">
      <LtrText mono>{choice.editionCode}</LtrText> · {formatSlotLabel(choice.slot)} · גרסה {String(choice.revision)}
      {choice.current ? '' : ' (קודמת)'}
      <span className="block text-ink-3">נקבע בשיוך התיקייה</span>
    </span>
  );
}

function SectionRow({
  dataset,
  section,
  canEdit,
  saved,
  unsaved,
  onChange,
  onInspect,
}: {
  dataset: StudyDataset;
  section: GazeSectionSummary;
  canEdit: boolean;
  saved: SavedSection | undefined;
  unsaved: boolean;
  onChange: (update: Partial<GazeSectionReview>) => void;
  onInspect: () => void;
}) {
  const choices = section.recording === null ? [] : listReferenceChoices(dataset, section.recording);
  const imageOptions = [
    { value: NO_IMAGE, label: choices.length === 0 ? 'אין מהדורה מתאימה' : 'לא נבחרה' },
    ...choices.map((choice) => ({
      value: choice.imageId,
      label: `${choice.editionCode} · ${formatSlotLabel(choice.slot)} · גרסה ${String(choice.revision)}${choice.current ? '' : ' (קודמת)'}`,
    })),
  ];
  const canApprove = section.blockers.length === 0 && section.conflicts.length === 0;
  const others = OTHER_CATEGORIES.filter((category) => section.totals[category].count > 0);
  const native = section.origin === 'pupil';

  return (
    <tr className="align-top">
      <th scope="row" className="px-3 py-2.5 text-start font-medium text-ink">
        {section.child === null ? (
          <span className="text-ink-2">{MISSING_VALUE}</span>
        ) : (
          <>
            <LtrText mono>{section.child.code}</LtrText>
            <span className="block text-xs font-normal text-ink-2">
              מפגש {String(section.session?.sequence ?? MISSING_VALUE)} ·{' '}
              {section.printedLanguage === null ? MISSING_VALUE : PRINTED_LANGUAGE_LABELS[section.printedLanguage]}
            </span>
          </>
        )}
      </th>
      <td className="px-3 py-2.5">
        <LtrText mono className="break-all">
          {section.recordingRef}
        </LtrText>
        <span className="block text-xs text-ink-2">
          {section.enrichmentId === null ? null : (
            <>
              העשרה <LtrText mono>{section.enrichmentId}</LtrText> ·{' '}
            </>
          )}
          מקטע <LtrText mono>{section.sectionId}</LtrText>
        </span>
        <span className="block text-xs text-ink-3">
          <LtrText className="whitespace-normal break-all">
            {native && section.groupFolder !== null ? section.groupFolder : section.fileName}
          </LtrText>
        </span>
        {native ? (
          <>
            <span className="block text-xs text-ink-3">ייצוא מקורי</span>
            <Button size="sm" variant="ghost" aria-label={`תצוגת הקיבועים של המקטע ${section.sectionId}`} onClick={onInspect}>
              תצוגת קיבועים
            </Button>
          </>
        ) : null}
      </td>
      <td className="min-w-44 px-3 py-2.5 tabular-nums">
        <span className="block">
          {GAZE_CATEGORY_LABELS.print}: {ms(section.totals.print.ms)}
        </span>
        <span className="block">
          {GAZE_CATEGORY_LABELS.illustration}: {ms(section.totals.illustration.ms)}
        </span>
        {others.map((category) => (
          <span key={category} className="block text-xs text-ink-2">
            {GAZE_CATEGORY_LABELS[category]}: {ms(section.totals[category].ms)}
          </span>
        ))}
        {section.local === null ? null : (
          <>
            {section.local.outsideAllAois.count > 0 ? (
              <span className="block text-xs text-ink-2">
                {LOCAL_GAZE_CATEGORY_LABELS.outside_all_aois}: {ms(section.local.outsideAllAois.ms)}
              </span>
            ) : null}
            {section.local.ignore.count > 0 ? (
              <span className="block text-xs text-ink-2">
                {LOCAL_GAZE_CATEGORY_LABELS.ignore}: {ms(section.local.ignore.ms)}
              </span>
            ) : null}
          </>
        )}
        {section.quarantinedRowCount > 0 ? (
          <span className="block text-xs text-warning-ink">
            {formatCount(section.quarantinedRowCount, 'שורה אחת בהסגר', 'שורות בהסגר')}
          </span>
        ) : null}
        {section.local === null && section.orphanAoiRowCount > 0 ? (
          <span className="block text-xs text-warning-ink">
            {formatCount(section.orphanAoiRowCount, 'שורת AOI אחת ללא קיבוע', 'שורות AOI ללא קיבוע')}
          </span>
        ) : null}
      </td>
      <td className="min-w-36 px-3 py-2.5 text-xs">
        <Reconciliation section={section} />
      </td>
      <td className="px-3 py-2.5">
        <div className="flex flex-col items-start gap-1">
          {section.conflicts.map((conflict) => (
            <Badge key={conflict} tone="danger">
              בהסגר: {GAZE_SECTION_CONFLICT_LABELS[conflict]}
            </Badge>
          ))}
          {section.blockers.map((blocker) => (
            <Badge key={blocker} tone="warning">
              {GAZE_SECTION_BLOCKER_LABELS[blocker]}
            </Badge>
          ))}
          {section.flags.map((flag) => (
            <Badge key={flag} tone="info">
              {GAZE_SECTION_FLAG_LABELS[flag]}
            </Badge>
          ))}
        </div>
      </td>
      <td className="px-3 py-2.5">
        <div className="w-56 space-y-2">
          {native ? (
            <ReferenceSummary dataset={dataset} section={section} />
          ) : (
            <SelectInput
              aria-label={`תמונת ייחוס למקטע ${section.sectionId}`}
              value={section.review.referenceImageId ?? NO_IMAGE}
              options={imageOptions}
              disabled={!canEdit || choices.length === 0}
              onChange={(value) => {
                onChange({ referenceImageId: value === NO_IMAGE ? null : value });
              }}
            />
          )}
          {section.local === null ? (
            <input
              aria-label={`גרסת AOI למקטע ${section.sectionId}`}
              dir="ltr"
              className={INPUT_CLASS}
              placeholder="גרסת AOI"
              value={section.review.aoiVersion}
              disabled={!canEdit}
              onChange={(event) => {
                onChange({ aoiVersion: event.target.value });
              }}
            />
          ) : (
            <LocalSourceSummary section={section} />
          )}
        </div>
      </td>
      <td className="px-3 py-2.5">
        <div className="flex flex-col items-start gap-1.5">
          <SavedState saved={saved} unsaved={unsaved} />
          {section.approvalOutdated ? (
            <Badge tone="warning">האישור פג – הפרשנות השתנתה, נדרשת סקירה חוזרת</Badge>
          ) : (
            <Badge tone={section.counted ? 'success' : section.review.status === 'rejected' ? 'neutral' : 'pending'}>
              {section.counted ? 'נספר' : GAZE_SECTION_REVIEW_LABELS[section.review.status]}
              {section.review.status === 'approved' && !section.counted ? ' – אינו נספר' : ''}
            </Badge>
          )}
          {canEdit ? (
            <div className="flex flex-wrap gap-1">
              <Button
                size="sm"
                variant={section.review.status === 'approved' && !section.approvalOutdated ? 'primary' : 'secondary'}
                aria-pressed={section.review.status === 'approved' && !section.approvalOutdated}
                aria-label={section.approvalOutdated ? `אישור מחדש של המקטע ${section.sectionId}` : undefined}
                disabled={!canApprove}
                onClick={() => {
                  onChange({ status: 'approved', approvedFingerprint: section.fingerprint });
                }}
              >
                {section.approvalOutdated ? 'אישור מחדש' : 'אישור'}
              </Button>
              <Button
                size="sm"
                variant={section.review.status === 'rejected' ? 'primary' : 'ghost'}
                aria-pressed={section.review.status === 'rejected'}
                onClick={() => {
                  onChange({ status: 'rejected', approvedFingerprint: null });
                }}
              >
                דחייה
              </Button>
              {section.review.status !== 'pending' ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    onChange({ status: 'pending', approvedFingerprint: null, rejectionReason: null });
                  }}
                >
                  החזרה לסקירה
                </Button>
              ) : null}
            </div>
          ) : null}
          {section.review.status === 'rejected' ? (
            <SelectInput
              aria-label={`נימוק הדחייה של המקטע ${section.sectionId}`}
              value={section.review.rejectionReason ?? NO_REASON}
              options={REASON_OPTIONS}
              disabled={!canEdit}
              onChange={(value) => {
                onChange({ rejectionReason: value === NO_REASON ? null : (value as AnalysisRejectionReason) });
              }}
            />
          ) : null}
        </div>
      </td>
    </tr>
  );
}

/**
 * סקירת המקטעים: לכל מקטע – הסכומים לפי קטגוריה, ההשוואה לקובץ הסיכומים, ההתנגשויות,
 * החסמים והדגלים, ושיוך מפורש לתמונת ייחוס ולגרסת AOI. מקטע נספר רק לאחר אישור מפורש,
 * כשאין בו התנגשות או חסם. הסקירה נשמרת בזיכרון בלבד.
 */
export function GazeSectionsCard({
  dataset,
  analysis,
  saved,
}: {
  dataset: StudyDataset;
  analysis: GazeAnalysis;
  /** ההחלטות השמורות בריצה הפתוחה, לפי מפתח המקטע. */
  saved?: ReadonlyMap<string, SavedSection>;
}) {
  const { setReviews, reviews, activeRun, inspectionRequest, requestInspection } = useGazeImport();
  const { canEdit } = useCapabilities();
  const reviewerCode = useReviewerCode();
  const [filter, setFilter] = useState<SectionFilter>('all');
  const [bulkVersion, setBulkVersion] = useState('');
  const [confirmApprove, setConfirmApprove] = useState(false);
  const [chosen, setInspected] = useState<GazeSectionSummary | null>(null);
  const inspected =
    chosen ??
    analysis.sections.find(
      (section) =>
        section.groupId !== null &&
        section.groupId === inspectionRequest?.groupId &&
        (inspectionRequest.recordingId === null || section.recording?.id === inspectionRequest.recordingId),
    ) ??
    null;

  if (analysis.sections.length === 0) return null;

  // השינוי נבנה על הסקירה בפועל של המקטע (מקומית, או ההחלטה השמורה בריצה).
  const update = (section: GazeSectionSummary, change: Partial<GazeSectionReview>) => {
    setReviews((current) => ({
      ...current,
      [section.key]: { ...section.review, ...change, reviewerCode },
    }));
  };

  const ready = analysis.sections.filter(isReady);
  const reapprovals = ready.filter((section) => section.approvalOutdated).length;
  const outdated = analysis.sections.filter((section) => section.approvalOutdated).length;
  const inspectedReport = analysis.pupilGroups.find((entry) => entry.group.id === inspected?.groupId);
  const isLocal = analysis.measurementSource === 'local_aoi';
  const withoutVersion = analysis.sections.filter(
    (section) => !isLocal && section.review.status !== 'rejected' && !AOI_VERSION_PATTERN.test(section.review.aoiVersion),
  );
  const shown = analysis.sections.filter((section) => matchesFilter(section, filter));
  const counted = analysis.sections.filter((section) => section.counted).length;
  const bulkValid = AOI_VERSION_PATTERN.test(bulkVersion);

  /** אישור קבוצתי: כל מקטע מאושר על טביעת הפרשנות שהוצגה לסוקר. */
  const approveAll = (sections: readonly GazeSectionSummary[]) => {
    setReviews((current) => {
      const next = { ...current };
      for (const section of sections) {
        next[section.key] = {
          ...section.review,
          status: 'approved',
          approvedFingerprint: section.fingerprint,
          reviewerCode,
        };
      }
      return next;
    });
  };

  return (
    <Card
      title="סקירת מקטעי המיפוי"
      headingId="gaze-sections-heading"
      description={`מקור המדידה: ${MEASUREMENT_SOURCE_LABELS[analysis.measurementSource]}. ${formatCount(analysis.sections.length, 'מקטע אחד', 'מקטעים')}, מהם ${formatCount(counted, 'אחד נספר', 'נספרים')} בחישוב. הסכומים במילישניות. השיוך לתמונת ייחוס נבחר במפורש – כאן במיפוי הכללי, ובשיוך התיקייה בייצוא מקורי – ואינו נגזר מציר הכפולות. שינוי בפרשנות של מקטע מאושר מבטל את תוקף האישור עד לאישור מחדש.`}
    >
      <div className="space-y-4">
        {outdated > 0 ? (
          <p role="status" className="text-sm text-warning-ink">
            {outdated === 1
              ? 'האישור של מקטע אחד פג כי הפרשנות שלו השתנתה (מיפוי, יחידות, שיוך תוויות, קבצים, תמונת ייחוס, גרסת AOI או סיווג ההקלטה). הוא אינו נספר עד לאישור מחדש.'
              : `האישור של ${formatNumber(outdated)} מקטעים פג כי הפרשנות שלהם השתנתה (מיפוי, יחידות, שיוך תוויות, קבצים, תמונת ייחוס, גרסת AOI או סיווג ההקלטה). הם אינם נספרים עד לאישור מחדש.`}
          </p>
        ) : null}
        {canEdit ? (
          <div className="flex flex-wrap items-end gap-3">
            {isLocal ? null : (
              <>
                <Field
                  label="גרסת AOI לכל המקטעים שאין להם גרסה"
                  hint="קוד מזהה: אותיות לטיניות, ספרות, נקודה, מקף וקו תחתון."
                  className="w-64"
                >
                  {(control) => (
                    <input
                      {...control}
                      dir="ltr"
                      className={INPUT_CLASS}
                      value={bulkVersion}
                      onChange={(event) => {
                        setBulkVersion(event.target.value);
                      }}
                    />
                  )}
                </Field>
                <Button
                  disabled={!bulkValid || withoutVersion.length === 0}
                  onClick={() => {
                    setReviews((current) => {
                      const next = { ...current };
                      for (const section of withoutVersion) {
                        next[section.key] = { ...section.review, aoiVersion: bulkVersion, reviewerCode };
                      }
                      return next;
                    });
                  }}
                >
                  החלה ({formatNumber(withoutVersion.length)})
                </Button>
              </>
            )}
            <Button
              variant="primary"
              icon={<CheckCheck size={16} aria-hidden="true" />}
              disabled={ready.length === 0}
              onClick={() => {
                setConfirmApprove(true);
              }}
            >
              אישור המקטעים המוכנים ({formatNumber(ready.length)})
            </Button>
          </div>
        ) : (
          <p className="text-sm text-ink-2">התפקיד שלך מאפשר צפייה בלבד; אישור ודחייה של מקטעים אינם זמינים.</p>
        )}

        <Field label="הצגה" className="w-56">
          {(control) => (
            <SelectInput {...control} value={filter} options={FILTER_OPTIONS} onChange={setFilter} />
          )}
        </Field>

        <div
          role="region"
          aria-label="מקטעי המיפוי"
          tabIndex={0}
          className="relative overflow-x-auto rounded-lg border border-line"
        >
          <table className="w-full min-w-[72rem] border-collapse text-[0.8125rem]">
            <thead className="border-b border-line-strong bg-surface-sunken text-ink-2">
              <tr>
                {['ילד/ה', 'הקלטה ומקטע', 'סכומים (ms)', 'השוואה לסיכומים', 'ממצאים', 'תמונת ייחוס וגרסת AOI', 'סקירה'].map(
                  (heading) => (
                    <th key={heading} scope="col" className="px-3 py-2.5 text-start font-semibold">
                      {heading}
                    </th>
                  ),
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map((section) => (
                <SectionRow
                  key={section.key}
                  dataset={dataset}
                  section={section}
                  canEdit={canEdit}
                  saved={saved?.get(section.key)}
                  unsaved={activeRun !== null && reviews[section.key] !== undefined}
                  onChange={(change) => {
                    update(section, change);
                  }}
                  onInspect={() => {
                    setInspected(section);
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
        {shown.length === 0 ? <p className="text-sm text-ink-2">אין מקטעים שמתאימים לתצוגה שנבחרה.</p> : null}
      </div>

      {inspected !== null && inspectedReport !== undefined ? (
        <FixationInspectionDialog
          dataset={dataset}
          analysis={analysis}
          report={inspectedReport}
          folder={pupilGroupName(inspectedReport.group)}
          initialSectionKey={inspected.key}
          onClose={() => {
            setInspected(null);
            requestInspection(null);
          }}
        />
      ) : null}
      {confirmApprove ? (
        <ConfirmDialog
          title="אישור המקטעים המוכנים"
          confirmLabel="אישור"
          onCancel={() => {
            setConfirmApprove(false);
          }}
          onConfirm={() => {
            approveAll(ready);
            setConfirmApprove(false);
          }}
        >
          <p>
            {ready.length === 1
              ? 'מקטע אחד ממתין לסקירה, ויש לו תמונת ייחוס, גרסת AOI וללא התנגשות או חסם.'
              : `${formatNumber(ready.length)} מקטעים ממתינים לסקירה, ולכל אחד מהם תמונת ייחוס, גרסת AOI וללא התנגשות או חסם.`}{' '}
            {reapprovals > 0
              ? reapprovals === 1
                ? 'אחד מהם אושר בעבר על פרשנות קודמת, והאישור יחול על הפרשנות הנוכחית. '
                : `${formatNumber(reapprovals)} מהם אושרו בעבר על פרשנות קודמת, והאישור יחול על הפרשנות הנוכחית. `
              : null}
            {activeRun === null
              ? 'האישור יירשם על שמך, בזיכרון בלבד.'
              : `האישור יירשם על שמך, ויישמר בריצה ${activeRun.code} רק בלחיצה על "שמירה בריצה".`} מקטע עם דגל (למשל סיווג שטרם אומת או אי-התאמה לקובץ הסיכומים) מאושר
            גם הוא – כדאי לעבור על הדגלים לפני האישור.
          </p>
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}

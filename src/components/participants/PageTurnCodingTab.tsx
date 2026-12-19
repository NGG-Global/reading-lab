import { Archive, Info, Pencil, Plus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { PageTurnCoding, StudyDataset } from '../../models';
import type { ParticipantTableRow, SessionView } from '../../services/participantTable';
import {
  countArchivedCodings,
  deriveHebrewConsistent,
  findFictionalScriptCondition,
  formatRecordingTime,
  summarizePageTurnCoding,
  type DerivedHebrewConsistent,
} from '../../services/pageTurnCoding';
import { buildPageTurnCodingArchiveChanges } from '../../services/pageTurnCodingEditing';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { toIsoDate } from '../../utils/dates';
import { MISSING_VALUE } from '../../utils/format';
import {
  CONDITION_TYPE_LABELS,
  OPEN_AT_MIDDLE_LABELS,
  PAGE_TURN_DIRECTION_LABELS,
} from '../../utils/labels';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { PageTurnCodingFormDialog } from './PageTurnCodingFormDialog';
import { ParticipationBadge } from './ParticipationBadge';
import { SessionPicker } from './SessionPicker';

/** הערך הנגזר (`hebrew_consistent`), עם המוסכמה שלפיה נגזר. */
function DerivedValue({ derived }: { derived: DerivedHebrewConsistent }) {
  const value = derived.value === null ? MISSING_VALUE : String(derived.value);
  let text: string;
  if (derived.conventionVersion === null) {
    text = 'חסר: גרסת קידוד שאינה מוכרת';
  } else if (derived.value === 1) {
    text = `תואם כיוון קריאה עברי · מוסכמה ${derived.conventionVersion}`;
  } else if (derived.value === 0) {
    text = `מנוגד לכיוון קריאה עברי · מוסכמה ${derived.conventionVersion}`;
  } else {
    text = `חסר (אין כיוון לניתוח) · מוסכמה ${derived.conventionVersion}`;
  }
  return (
    <>
      <span className="block text-ink">
        <LtrText mono>{`hebrew_consistent = ${value}`}</LtrText>
      </span>
      <span className="block text-ink-2">{text}</span>
    </>
  );
}

interface CodingItemProps {
  coding: PageTurnCoding;
  canEdit: boolean;
  canArchive: boolean;
  onEdit: () => void;
  onArchive: () => void;
}

function CodingItem({ coding, canEdit, canArchive, onEdit, onArchive }: CodingItemProps) {
  return (
    <li className="rounded-md border border-line bg-surface-sunken p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink">
          <LtrText mono>{coding.id}</LtrText>
        </p>
        {canEdit ? (
          <div className="flex gap-1">
            <Button
              variant="ghost"
              className="min-h-10 px-2.5"
              aria-label={`עריכת הקידוד ${coding.id}`}
              onClick={onEdit}
            >
              <Pencil size={16} aria-hidden="true" />
            </Button>
            {canArchive ? (
              <Button
                variant="ghost"
                className="min-h-10 px-2.5"
                aria-label={`העברת הקידוד ${coding.id} לארכיון`}
                onClick={onArchive}
              >
                <Archive size={16} aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-ink-2">כיוון גולמי</dt>
        <dd className="text-ink">{PAGE_TURN_DIRECTION_LABELS[coding.direction]}</dd>
        <dt className="text-ink-2">ערך נגזר</dt>
        <dd>
          <DerivedValue derived={deriveHebrewConsistent(coding)} />
        </dd>
        <dt className="text-ink-2">פתוח באמצע</dt>
        <dd className="text-ink">{OPEN_AT_MIDDLE_LABELS[coding.presentedOpenAtMiddle]}</dd>
        <dt className="text-ink-2">הקלטה</dt>
        <dd className="min-w-0 break-all text-ink">
          {coding.recordingId === null ? 'לא צוינה' : <LtrText mono>{coding.recordingId}</LtrText>}
        </dd>
        <dt className="text-ink-2">מועד בהקלטה</dt>
        <dd className="text-ink">
          <LtrText mono>
            {coding.firstTurnTimeMs === null
              ? MISSING_VALUE
              : formatRecordingTime(coding.firstTurnTimeMs)}
          </LtrText>
        </dd>
        <dt className="text-ink-2">מקודד/ת</dt>
        <dd className="text-ink">
          <LtrText mono>{coding.coderId}</LtrText> · <LtrText>{coding.codedOn}</LtrText> · גרסת
          קידוד <LtrText mono>{coding.codingVersion}</LtrText>
        </dd>
      </dl>
    </li>
  );
}

interface PageTurnCodingTabProps {
  dataset: StudyDataset;
  row: ParticipantTableRow;
  view: SessionView | null;
  researcherIds: readonly string[];
  onSelectSession: (sessionId: string) => void;
}

interface EditorState {
  coding: PageTurnCoding | null;
}

/**
 * קידוד הדפדוף (השערה H3) של המפגש: הקידודים הפעילים של תנאי הכתב המומצא והערך
 * הנגזר מכל אחד. כמה קידודים פעילים אינם ממוזגים, והמערכת אינה בוחרת ביניהם.
 * זכאות לניתוח אינה מחושבת כאן.
 */
export function PageTurnCodingTab({
  dataset,
  row,
  view,
  researcherIds,
  onSelectSession,
}: PageTurnCodingTabProps) {
  const { versions } = useStudyData();
  const { save, failure } = useSaveAction();
  const { canEdit, canArchive } = useCapabilities();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [archiving, setArchiving] = useState<PageTurnCoding | null>(null);

  if (!view) {
    return (
      <p className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-2">
        לא נרשמו מפגשים, ולכן אין מה לקודד. מפגש נוצר בלשונית "מהלך הניסוי".
      </p>
    );
  }

  const condition = findFictionalScriptCondition(dataset.conditions, view.session.id);
  const state = condition ? summarizePageTurnCoding(dataset.pageTurnCodings, condition.id) : null;
  const active =
    state?.status === 'coded' ? [state.coding] : state?.status === 'multiple' ? state.codings : [];
  const archivedCount = condition
    ? countArchivedCodings(dataset.pageTurnCodings, condition.id)
    : 0;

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
        <Info size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
        <span>
          הכיוון הפיזי של הדפדוף העצמאי הראשון בספר הכתב המומצא, מנקודת המבט של הילד/ה. הצפייה
          בהקלטה נעשית מחוץ למערכת, ונרשם כאן הקידוד בלבד. הערך הנגזר מחושב לפי גרסת הקידוד
          ואינו נשמר; הזכאות לניתוח טרם הוגדרה.
        </span>
      </p>

      {condition === null ? (
        <p className="flex items-start gap-2 text-sm text-warning-ink">
          <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
          חסרה רשומת תנאי לכתב המומצא במפגש זה, ולכן אי אפשר לקודד.
        </p>
      ) : (
        <section
          aria-label="קידוד הדפדוף בכתב המומצא"
          className="rounded-lg border border-line bg-surface p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-ink">{CONDITION_TYPE_LABELS.fictional_script}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <ParticipationBadge status={condition.participation} />
              {state?.status === 'not_reviewed' ? <Badge tone="neutral">טרם קודד</Badge> : null}
              {state?.status === 'coded' ? <Badge tone="success">קודד</Badge> : null}
              {state?.status === 'multiple' ? (
                <Badge tone="warning">{`${String(active.length)} קידודים פעילים`}</Badge>
              ) : null}
            </div>
          </div>

          {state?.status === 'multiple' ? (
            <p className="mt-3 flex items-start gap-1.5 text-sm text-warning-ink">
              <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
              לתנאי כמה קידודים פעילים. המערכת אינה בוחרת ביניהם ואינה ממזגת אותם; ההכרעה
              ביניהם היא של צוות המחקר.
            </p>
          ) : null}

          {active.length === 0 ? (
            <p className="mt-3 text-sm text-ink-2">טרם נרשם קידוד לתנאי זה.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {active.map((coding) => (
                <CodingItem
                  key={coding.id}
                  coding={coding}
                  canEdit={canEdit}
                  canArchive={canArchive}
                  onEdit={() => {
                    setEditor({ coding });
                  }}
                  onArchive={() => {
                    setArchiving(coding);
                  }}
                />
              ))}
            </ul>
          )}

          {archivedCount > 0 ? (
            <p className="mt-3 text-xs text-ink-2">
              {archivedCount === 1
                ? 'קידוד אחד הועבר לארכיון ואינו נספר.'
                : `${String(archivedCount)} קידודים הועברו לארכיון ואינם נספרים.`}
            </p>
          ) : null}

          {canEdit ? (
            <Button
              className="mt-4"
              icon={<Plus size={16} aria-hidden="true" />}
              onClick={() => {
                setEditor({ coding: null });
              }}
            >
              {active.length === 0 ? 'הוספת קידוד' : 'הוספת קידוד נוסף (מקודד/ת נוסף/ת)'}
            </Button>
          ) : null}
        </section>
      )}

      {editor && condition && canEdit ? (
        <PageTurnCodingFormDialog
          dataset={dataset}
          condition={condition}
          coding={editor.coding}
          researcherIds={researcherIds}
          onClose={() => {
            setEditor(null);
          }}
        />
      ) : null}

      {archiving && canArchive ? (
        <ConfirmDialog
          title="העברת קידוד לארכיון"
          confirmLabel="העברה לארכיון"
          onCancel={() => {
            setArchiving(null);
          }}
          onConfirm={() => {
            const coding = archiving;
            setArchiving(null);
            void save(
              withExpectedVersions(
                buildPageTurnCodingArchiveChanges(coding, toIsoDate(new Date())),
                pickVersions(versions, [coding.id]),
              ),
              `קידוד הדפדוף ${coding.id} הועבר לארכיון`,
            );
          }}
        >
          הקידוד <LtrText mono>{archiving.id}</LtrText> יועבר לארכיון ולא ייספר עוד כקידוד פעיל.
          הרשומה נשמרת ואינה נמחקת.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

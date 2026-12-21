import { Archive, Info, Pencil, Plus, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCapabilities, useReviewerCode } from '../../hooks/useWorkspace';
import type { PageTurnCoding, StudyDataset } from '../../models';
import type { ParticipantTableRow, SessionView } from '../../services/participantTable';
import {
  countArchivedCodings,
  deriveHebrewConsistent,
  findFictionalScriptCondition,
  summarizePageTurnCoding,
  type DerivedHebrewConsistent,
} from '../../services/pageTurnCoding';
import {
  buildPageTurnCodingArchiveChanges,
  canCorrectCoding,
} from '../../services/pageTurnCodingEditing';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { toIsoDate } from '../../utils/dates';
import { MISSING_VALUE } from '../../utils/format';
import { CONDITION_TYPE_LABELS } from '../../utils/labels';
import { ObservationDetails } from '../h3/ObservationDetails';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { PageTurnCodingFormDialog } from './PageTurnCodingFormDialog';
import { ParticipationBadge } from './ParticipationBadge';
import { SessionPicker } from './SessionPicker';

/**
 * הערך הנגזר (`hebrew_consistent`) של תצפית בודדת, עם המוסכמה שלפיה נגזר. זה אינו
 * הערך לניתוח: הוא נקבע רק לתצפית שאושרה בהכרעת H3.
 */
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
        <div className="flex gap-1">
          {canEdit ? (
            <Button
              variant="ghost"
              className="min-h-10 px-2.5"
              aria-label={`תיקון התצפית ${coding.id}`}
              onClick={onEdit}
            >
              <Pencil size={16} aria-hidden="true" />
            </Button>
          ) : null}
          {canArchive ? (
            <Button
              variant="ghost"
              className="min-h-10 px-2.5"
              aria-label={`העברת התצפית ${coding.id} לארכיון`}
              onClick={onArchive}
            >
              <Archive size={16} aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>
      <div className="mt-2 space-y-2">
        <ObservationDetails coding={coding} />
        <div className="text-sm">
          <p className="text-ink-2">ערך נגזר לתצפית זו (לא לניתוח)</p>
          <DerivedValue derived={deriveHebrewConsistent(coding)} />
        </div>
      </div>
    </li>
  );
}

interface PageTurnCodingTabProps {
  dataset: StudyDataset;
  row: ParticipantTableRow;
  view: SessionView | null;
  onSelectSession: (sessionId: string) => void;
}

interface EditorState {
  coding: PageTurnCoding | null;
}

/**
 * תצפיות הדפדוף (השערה H3) של המפגש: התצפיות הפעילות של תנאי הכתב המומצא. כמה תצפיות
 * פעילות אינן ממוזגות, והמערכת אינה בוחרת ביניהן; ההכרעה והזכאות לניתוח נקבעות
 * בלשונית "הכרעת H3" בעמוד ההקלטות. תצפית מתוקנת רק בידי הסוקר/ת שרשם/ה אותה, ותצפית
 * בגרסת קידוד 1 נשארת כפי שנרשמה.
 */
export function PageTurnCodingTab({ dataset, row, view, onSelectSession }: PageTurnCodingTabProps) {
  const { versions } = useStudyData();
  const { save, failure } = useSaveAction();
  const { canEdit, canArchive } = useCapabilities();
  const reviewer = useReviewerCode();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [archiving, setArchiving] = useState<PageTurnCoding | null>(null);

  if (!view) {
    return (
      <p className="rounded-lg border border-dashed border-line-strong px-4 py-8 text-center text-sm text-ink-2">
        טרם תועד ניסוי, ולכן אין מה לקודד. הניסוי מתועד בלשונית "מהלך הניסוי".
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
          הפעולה הראשונה עם הספר בכתב המומצא: לאיזה צד נע הגיליון מנקודת המבט של הילד/ה, האם
          הייתה עצמאית והאם תחילת ההצגה צולמה. הצפייה בווידאו וקליטת הזמן מהנגן נעשות בתור
          הסיווג בעמוד ההקלטות. ההכרעה איזו תצפית נכנסת לניתוח נעשית בלשונית "הכרעת H3".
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
              {state?.status === 'not_reviewed' ? <Badge tone="neutral">טרם נסקר</Badge> : null}
              {state?.status === 'coded' ? <Badge tone="success">נרשמה תצפית</Badge> : null}
              {state?.status === 'multiple' ? (
                <Badge tone="warning">{`${String(active.length)} תצפיות פעילות`}</Badge>
              ) : null}
            </div>
          </div>

          {state?.status === 'multiple' ? (
            <p className="mt-3 flex items-start gap-1.5 text-sm text-warning-ink">
              <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warning" aria-hidden="true" />
              לתנאי כמה תצפיות פעילות (קטעים או סוקרים שונים). המערכת אינה בוחרת ביניהן ואינה
              ממזגת אותן; ההכרעה היא של צוות המחקר, בלשונית "הכרעת H3".
            </p>
          ) : null}

          {active.length === 0 ? (
            <p className="mt-3 text-sm text-ink-2">טרם נרשמה תצפית בתנאי זה.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {active.map((coding) => (
                <CodingItem
                  key={coding.id}
                  coding={coding}
                  canEdit={canEdit && canCorrectCoding(coding, reviewer)}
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
                ? 'תצפית אחת הועברה לארכיון ואינה נספרת.'
                : `${String(archivedCount)} תצפיות הועברו לארכיון ואינן נספרות.`}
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
              {active.length === 0 ? 'רישום תצפית' : 'רישום תצפית נוספת (קטע או סוקר/ת נוסף/ת)'}
            </Button>
          ) : null}
        </section>
      )}

      {editor && condition && canEdit ? (
        <PageTurnCodingFormDialog
          dataset={dataset}
          condition={condition}
          coding={editor.coding}
          onClose={() => {
            setEditor(null);
          }}
        />
      ) : null}

      {archiving && canArchive ? (
        <ConfirmDialog
          title="העברת תצפית לארכיון"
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
              `תצפית הדפדוף ${coding.id} הועברה לארכיון`,
            );
          }}
        >
          התצפית <LtrText mono>{archiving.id}</LtrText> תועבר לארכיון ולא תיספר עוד כתצפית פעילה.
          הרשומה נשמרת ואינה נמחקת. הכרעת H3 שאישרה אותה תסומן כלא עדכנית.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

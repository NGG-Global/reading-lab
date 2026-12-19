import { Archive, Download, Gavel, Info, TriangleAlert } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCapabilities } from '../../hooks/useWorkspace';
import type { StudyDataset } from '../../models';
import {
  assessH3,
  buildH3Exports,
  countH3StatusGroups,
  H3_EXCLUSIONS_FILENAME,
  H3_EXPORT_FILENAME,
  H3_STATUS_GROUPS,
  h3StatusGroup,
  type H3ChildAssessment,
  type H3StatusGroup,
} from '../../services/h3Assessment';
import { pickVersions, withExpectedVersions } from '../../services/writePlan';
import { toIsoDate } from '../../utils/dates';
import { downloadFile } from '../../utils/download';
import { formatNumber } from '../../utils/format';
import {
  FIRST_TURN_LABELS,
  H3_DECISION_REASON_LABELS,
  H3_EXCLUSION_REASON_LABELS,
  H3_FLAG_LABELS,
  H3_STATUS_GROUP_LABELS,
} from '../../utils/labels';
import { researchLocalTime } from '../../utils/researchTime';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { SegmentedControl } from '../ui/SegmentedControl';
import { H3DecisionDialog } from './H3DecisionDialog';

const GROUP_TONES: Record<H3StatusGroup, 'warning' | 'pending' | 'success' | 'neutral'> = {
  needs_adjudication: 'warning',
  pending_approval: 'pending',
  eligible: 'success',
  excluded: 'neutral',
  not_reviewed: 'neutral',
};

type GroupFilter = H3StatusGroup | 'all';

function OutcomeText({ assessment }: { assessment: H3ChildAssessment }) {
  const { outcome } = assessment;
  if (outcome.status === 'eligible') {
    return (
      <p className="text-sm text-ink">
        <LtrText mono>{`first_turn = ${outcome.firstTurn} · hebrew_consistent = ${String(outcome.hebrewConsistent)}`}</LtrText>
        <span className="block text-ink-2">
          {FIRST_TURN_LABELS[outcome.firstTurn]} · מוסכמה{' '}
          <LtrText mono>{outcome.conventionVersion}</LtrText>
        </span>
      </p>
    );
  }
  return (
    <p className="text-sm text-ink">
      {H3_EXCLUSION_REASON_LABELS[outcome.reason]}
      <span className="block text-ink-2">
        <LtrText mono>hebrew_consistent = –</LtrText> (חסר)
      </span>
    </p>
  );
}

interface ChildCardProps {
  assessment: H3ChildAssessment;
  canEdit: boolean;
  canArchive: boolean;
  onDecide: () => void;
  onArchiveDecision: () => void;
}

function ChildCard({ assessment, canEdit, canArchive, onDecide, onArchiveDecision }: ChildCardProps) {
  const group = h3StatusGroup(assessment.outcome);
  const sessions = new Set(assessment.observations.map((observation) => observation.session.id));
  const flags = [
    ...new Set([
      ...assessment.childFlags,
      ...assessment.observations.flatMap((observation) => observation.flags),
    ]),
  ];
  const { decision } = assessment;
  const decidedAt = decision ? researchLocalTime(decision.decidedAt) : null;
  return (
    <li className="rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.9375rem] font-semibold text-ink">
            נבדק <LtrText mono>{assessment.child.code}</LtrText>
          </p>
          <p className="mt-0.5 text-sm text-ink-2">
            {assessment.observations.length === 0
              ? 'אין תצפיות'
              : `${formatNumber(assessment.observations.length)} תצפיות · ${formatNumber(sessions.size)} מפגשים`}
          </p>
        </div>
        <Badge tone={GROUP_TONES[group]} dot>
          {H3_STATUS_GROUP_LABELS[group]}
        </Badge>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div>
          <p className="text-xs font-medium text-ink-2">התוצאה לניתוח</p>
          <OutcomeText assessment={assessment} />
        </div>
        <div>
          <p className="text-xs font-medium text-ink-2">הכרעה</p>
          {decision ? (
            <p className="text-sm text-ink">
              {decision.outcome === 'approved' ? (
                <>
                  אושרה התצפית <LtrText mono>{decision.codingId ?? ''}</LtrText>
                </>
              ) : (
                'הוחרג/ה'
              )}
              {decision.reason ? ` · ${H3_DECISION_REASON_LABELS[decision.reason]}` : null}
              <span className="block text-ink-2">
                <LtrText mono>{decision.decidedBy}</LtrText>
                {decidedAt ? (
                  <>
                    {' · '}
                    <LtrText>{`${decidedAt.date} ${decidedAt.time}`}</LtrText>
                  </>
                ) : null}
              </span>
            </p>
          ) : (
            <p className="text-sm text-ink-2">טרם הוכרע</p>
          )}
        </div>
      </div>

      {flags.length > 0 ? (
        <ul className="mt-3 space-y-0.5 text-sm text-warning-ink">
          {flags.map((flag) => (
            <li key={flag} className="flex items-start gap-1.5">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
              {H3_FLAG_LABELS[flag]}
            </li>
          ))}
        </ul>
      ) : null}

      {canEdit || (canArchive && decision) ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {canEdit ? (
            <Button icon={<Gavel size={16} aria-hidden="true" />} onClick={onDecide}>
              {decision ? 'תיקון ההכרעה' : 'הכרעה'}
            </Button>
          ) : null}
          {canArchive && decision ? (
            <Button
              variant="ghost"
              icon={<Archive size={16} aria-hidden="true" />}
              onClick={onArchiveDecision}
            >
              העברת ההכרעה לארכיון
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/**
 * הכרעת H3 (שלב 10C): לכל ילד/ה – התצפיות, הדגלים, ההכרעה והתוצאה לניתוח. היחידה היא
 * הילד/ה, ולכל ילד/ה שורה אחת לכל היותר בקובץ הניתוח. הזכאות אינה תלויה במיפוי, בבקרת
 * האיכות של תנאי הקריאה המשותפת או בשאלון CDI-III. הייצוא זמין בהדגמה בלבד.
 */
export function H3AdjudicationWorkspace({ dataset }: { dataset: StudyDataset }) {
  const { versions } = useStudyData();
  const { canEdit, canArchive, canExport } = useCapabilities();
  const { save, failure } = useSaveAction();
  const [filter, setFilter] = useState<GroupFilter>('needs_adjudication');
  const [deciding, setDeciding] = useState<string | null>(null);
  const [archiving, setArchiving] = useState<string | null>(null);

  const assessments = useMemo(() => assessH3(dataset), [dataset]);
  const counts = useMemo(() => countH3StatusGroups(assessments), [assessments]);
  const visible =
    filter === 'all'
      ? assessments
      : assessments.filter((assessment) => h3StatusGroup(assessment.outcome) === filter);
  const decidingAssessment = assessments.find((entry) => entry.child.id === deciding) ?? null;
  const archivingAssessment = assessments.find((entry) => entry.child.id === archiving) ?? null;

  return (
    <div className="space-y-5">
      <SaveFeedback failure={failure} />
      <div className="flex items-start gap-2 rounded-md border border-line bg-surface-sunken px-3 py-2 text-sm leading-relaxed text-ink-2">
        <Info size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden="true" />
        <div className="space-y-1">
          <p>
            לכל ילד/ה נבחרת במפורש תצפית אחת – הפעולה הראשונה במפגש הפרוטוקול – או שהילד/ה מוחרג/ת
            בנימוק. כמה קטעים, כמה מפגשים או כמה סוקרים לעולם אינם יוצרים כמה תוצאות.
          </p>
          <p>
            המוסכמה הנוכחית (גרסת קידוד 2, זהה לגרסה 1): גיליון שעבר מצד שמאל של הילד/ה אל צד
            ימין –{' '}
            <LtrText mono>hebrew_consistent = 1</LtrText>; מימין לשמאל – <LtrText mono>0</LtrText>.
            אין דפדוף, סיוע, כיוון לא ברור, עצמאות שלא ניתן לקבוע או תצפית שלא אושרה – חסר. הזכאות
            אינה תלויה במיפוי, בבקרת האיכות או בשאלון CDI-III.
          </p>
        </div>
      </div>

      <SegmentedControl
        label="סטטוס ההכרעה המוצג"
        options={[
          ...H3_STATUS_GROUPS.map((group) => ({
            value: group,
            label: H3_STATUS_GROUP_LABELS[group],
            count: counts[group],
          })),
          { value: 'all' as const, label: 'כל הילדים', count: assessments.length },
        ]}
        value={filter}
        onChange={setFilter}
        className="flex-wrap"
      />

      {visible.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line-strong bg-surface px-4 py-8 text-center text-sm text-ink-2">
          אין ילדים בסטטוס זה.
        </p>
      ) : (
        <ul className="space-y-3">
          {visible.map((assessment) => (
            <ChildCard
              key={assessment.child.id}
              assessment={assessment}
              canEdit={canEdit}
              canArchive={canArchive}
              onDecide={() => {
                setDeciding(assessment.child.id);
              }}
              onArchiveDecision={() => {
                setArchiving(assessment.child.id);
              }}
            />
          ))}
        </ul>
      )}

      <section aria-labelledby="h3-export-heading" className="rounded-lg border border-line bg-surface p-4">
        <h3 id="h3-export-heading" className="text-[0.9375rem] font-semibold text-ink">
          ייצוא ל-JASP
        </h3>
        <p className="mt-1 text-sm text-ink-2">
          <LtrText mono>{H3_EXPORT_FILENAME}</LtrText>: שורה לכל ילד/ה שנכלל/ה בניתוח (
          <LtrText mono>participant_id, first_turn, hebrew_consistent</LtrText>).{' '}
          <LtrText mono>{H3_EXCLUSIONS_FILENAME}</LtrText>: שורה לכל ילד/ה אחר/ת, עם קוד הסיבה. ללא
          זמנים, מדיה או זהות סוקרים. המערכת אינה מריצה מבחן סטטיסטי.
        </p>
        {canExport ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              icon={<Download size={16} aria-hidden="true" />}
              onClick={() => {
                downloadFile(buildH3Exports(dataset).analysis);
              }}
            >
              הורדת קובץ הניתוח
            </Button>
            <Button
              icon={<Download size={16} aria-hidden="true" />}
              onClick={() => {
                downloadFile(buildH3Exports(dataset).exclusions);
              }}
            >
              הורדת דוח ההחרגות
            </Button>
          </div>
        ) : (
          <p className="mt-3 text-xs text-ink-3">
            ייצוא נתונים ממסד הנתונים המשותף אינו זמין בשלב זה. הייצוא זמין במצב ההדגמה בלבד.
          </p>
        )}
      </section>

      {decidingAssessment && canEdit ? (
        <H3DecisionDialog
          dataset={dataset}
          assessment={decidingAssessment}
          onClose={() => {
            setDeciding(null);
          }}
        />
      ) : null}

      {archivingAssessment?.decision && canArchive ? (
        <ConfirmDialog
          title="העברת הכרעה לארכיון"
          confirmLabel="העברה לארכיון"
          onCancel={() => {
            setArchiving(null);
          }}
          onConfirm={() => {
            const decision = archivingAssessment.decision;
            setArchiving(null);
            if (!decision) return;
            void save(
              withExpectedVersions(
                { h3Decisions: [{ ...decision, archivedOn: toIsoDate(new Date()) }] },
                pickVersions(versions, [decision.id]),
              ),
              `הכרעת H3 של הנבדק ${archivingAssessment.child.code} הועברה לארכיון`,
            );
          }}
        >
          ההכרעה של הנבדק <LtrText mono>{archivingAssessment.child.code}</LtrText> תועבר לארכיון,
          והילד/ה יחזור/תחזור לסטטוס "דורש הכרעה" או "ממתין לאישור". הרשומה נשמרת ואינה נמחקת.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

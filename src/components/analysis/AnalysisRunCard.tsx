import { FolderOpen, Save } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useSaveAction } from '../../hooks/useSaveAction';
import { useStudyData } from '../../hooks/useStudyData';
import { useCapabilities, useReviewerCode } from '../../hooks/useWorkspace';
import type { AnalysisMeasurementSource, SavedSectionStatus, StudyDataset } from '../../models';
import {
  buildRunArchive,
  buildRunCreation,
  buildWithdrawal,
  listRuns,
  missingSourceFiles,
  planRunSave,
  validateRunCode,
  type SavedSection,
} from '../../services/analysisRuns';
import type { GazeAnalysis } from '../../services/gazeImport';
import { isChild } from '../../services/participants';
import { formatCount, formatNumber, MISSING_VALUE } from '../../utils/format';
import {
  APPROVAL_PART_LABELS,
  MEASUREMENT_SOURCE_LABELS,
  MEASUREMENT_SOURCE_OPTIONS,
  PRINTED_LANGUAGE_LABELS,
  RUN_CODE_ISSUE_LABELS,
  SAVED_SECTION_STATUS_LABELS,
  SECTION_SAVE_BLOCKER_LABELS,
} from '../../utils/labels';
import { LoadRunFiles } from '../files/LoadRunFiles';
import { OpenFilesButton } from '../files/OpenFilesButton';
import { SaveFeedback } from '../sync/SaveFeedback';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ChoiceGroup } from '../ui/ChoiceGroup';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Field, INPUT_CLASS } from '../ui/Field';
import { LtrText } from '../ui/LtrText';
import { SelectInput } from '../ui/SelectInput';

const STATUS_ORDER: readonly SavedSectionStatus[] = ['verified', 'stored', 'outdated', 'blocked', 'rejected', 'withdrawn'];

const SOURCE_KIND_LABELS = {
  generic_fixations: 'קובץ קיבועים (מיפוי כללי)',
  generic_aoi_metrics: 'קובץ סיכומי AOI (מיפוי כללי)',
  pupil_fixations: 'fixations.csv',
  pupil_aoi_fixations: 'aoi_fixations.csv',
  pupil_aoi_metrics: 'aoi_metrics.csv',
  pupil_sections: 'sections.csv',
  pupil_reference_image: 'תמונת הייחוס שבייצוא',
} as const;

/**
 * ריצת הניתוח השמורה (שלב 14): יצירה, פתיחה וחזרה לעבודה, מצב ההחלטות השמורות,
 * שמירת השינויים בפעולה אחת, וביטול אישורים שמורים. הקבצים עצמם אינם
 * חלק מהריצה: כדי לאמת מחדש את שורות הקיבוע טוענים אותם ממאגר הקבצים (שלב 18C) או
 * בוחרים אותם שוב, והם מזוהים לפי גיבוב התוכן.
 */
export function AnalysisRunCard({
  dataset,
  analysis,
  saved,
}: {
  dataset: StudyDataset;
  analysis: GazeAnalysis;
  saved: readonly SavedSection[] | null;
}) {
  const gaze = useGazeImport();
  const { versions } = useStudyData();
  const { canEdit, canArchive } = useCapabilities();
  const reviewerCode = useReviewerCode();
  const { save, failure, isBusy, reloadLatest, clearFailure } = useSaveAction();
  const [code, setCode] = useState('');
  // מקור המדידה נבחר במפורש: אין ברירת מחדל, ואי אפשר לשנות אותו אחרי היצירה.
  const [newSource, setNewSource] = useState<AnalysisMeasurementSource | ''>('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [selectedRun, setSelectedRun] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const runs = listRuns(dataset).filter((run) => run.archivedOn === null);
  const { activeRun, runRecords } = gaze;

  const plan = useMemo(
    () =>
      runRecords === null || gaze.effectiveRun === null || reviewerCode === null
        ? null
        : planRunSave({
            dataset,
            records: runRecords,
            versions,
            overrides: gaze.runOverrides,
            localReviews: gaze.reviews,
            effective: gaze.effectiveRun,
            analysis,
            files: gaze.files,
            groups: gaze.pupilGroups,
            researcherCode: reviewerCode,
            now: new Date(),
          }),
    [dataset, runRecords, versions, gaze, analysis, reviewerCode],
  );

  const missing = runRecords === null ? [] : missingSourceFiles(runRecords, gaze.files, gaze.pupilGroups);
  const statusCounts = new Map<SavedSectionStatus, number>();
  for (const entry of saved ?? []) statusCounts.set(entry.status, (statusCounts.get(entry.status) ?? 0) + 1);
  const unloadedApprovals = (saved ?? []).filter(
    (entry) => entry.loaded === null && (entry.status === 'stored' || entry.status === 'outdated'),
  );

  const codeIssue = validateRunCode(dataset, code);
  const localDecisionCount = Object.keys(gaze.reviews).length;

  const createRun = async () => {
    if (reviewerCode === null || codeIssue !== null || newSource === '') return;
    setMessage(null);
    const changes = buildRunCreation(
      dataset,
      code,
      {
        measurementSource: newSource,
        settings: gaze.settings,
        confirmations: gaze.referenceConfirmations,
        verifications: gaze.coordinateVerifications,
        sessionSelections: gaze.sessionSelections,
        cdiScoringVerified: gaze.cdiScoringVerified,
        groups: gaze.pupilGroups,
      },
      { researcherCode: reviewerCode, now: new Date() },
    );
    const [run] = changes.analysisRuns ?? [];
    if (run === undefined) return;
    const outcome = await save(changes, `יצירת ריצת הניתוח ${code}`);
    if (outcome.ok) {
      gaze.enterCreatedRun(outcome.createdIds[run.id] ?? run.id);
      setCode('');
      setNewSource('');
      setCodeTouched(false);
      setMessage(`הריצה ${code} נוצרה, וההגדרות הנוכחיות נשמרו בה.`);
    }
  };

  const saveRun = async () => {
    if (plan === null || plan.empty || plan.stale || activeRun === null) return;
    setMessage(null);
    const outcome = await save(plan.changes, `שמירת ריצת הניתוח ${activeRun.code}`);
    if (outcome.ok) {
      gaze.markRunSaved(plan.blocked.map((entry) => entry.key));
      setMessage(
        plan.blocked.length === 0
          ? 'השינויים נשמרו בריצה.'
          : `השינויים נשמרו בריצה. ${formatCount(plan.blocked.length, 'החלטה אחת לא נשמרה', 'החלטות לא נשמרו')} – הסיבה מוצגת למטה.`,
      );
    }
  };

  const withdraw = async (entry: SavedSection) => {
    if (reviewerCode === null) return;
    setMessage(null);
    const outcome = await save(
      buildWithdrawal(entry.review, versions, { researcherCode: reviewerCode, now: new Date() }),
      'ביטול אישור שמור של מקטע',
    );
    if (outcome.ok) setMessage('האישור בוטל ונשמר בריצה.');
  };

  const archiveRun = async () => {
    if (activeRun === null || reviewerCode === null) return;
    const outcome = await save(
      {
        ...buildRunArchive(activeRun, { researcherCode: reviewerCode, now: new Date() }),
        expectedVersions: { [activeRun.id]: versions[activeRun.id] ?? 0 },
      },
      `העברת ריצת הניתוח ${activeRun.code} לארכיון`,
    );
    if (outcome.ok) gaze.closeRun();
  };

  return (
    <Card
      title="ריצת ניתוח שמורה"
      headingId="analysis-run-heading"
      description="ריצה שומרת במחקר את ההחלטות בלבד: גיבובי SHA-256 של הקבצים, מיפוי העמודות ושיוך התוויות (כגיבוב), אישורי תמונות הייחוס, ההחלטות על מקטעים עם הסכומים המאושרים, ובחירות המפגשים. קובצי המבט אינם חלק מהריצה. כדי לחזור לעבודה פותחים את הריצה, וטוענים את הקבצים מהמאגר (אם נשמרו בו) או בוחרים אותם שוב במכשיר; הם מזוהים לפי גיבוב התוכן."
    >
      <div className="space-y-4">
        {message !== null ? (
          <p role="status" className="text-sm text-success-ink">
            {message}
          </p>
        ) : null}
        <SaveFeedback
          failure={failure}
          isOutdated={plan?.stale ?? false}
          onReloadLatest={() => {
            reloadLatest(gaze.discardRunChanges);
          }}
        />

        {activeRun === null ? (
          <>
            <p className="text-sm text-ink-2">
              לא נפתחה ריצה: העבודה בעמוד נשמרת בזיכרון בלבד ונמחקת בטעינה מחדש.
            </p>
            {runs.length > 0 ? (
              <div className="flex flex-wrap items-end gap-3">
                <Field label="ריצה קיימת" className="w-64">
                  {(control) => (
                    <SelectInput
                      {...control}
                      value={selectedRun}
                      options={[
                        { value: '', label: 'בחירת ריצה' },
                        ...runs.map((run) => ({ value: run.id, label: `${run.code} · ${MEASUREMENT_SOURCE_LABELS[run.measurementSource]}` })),
                      ]}
                      onChange={setSelectedRun}
                    />
                  )}
                </Field>
                <Button
                  icon={<FolderOpen size={16} aria-hidden="true" />}
                  disabled={selectedRun === ''}
                  onClick={() => {
                    if (localDecisionCount > 0) setConfirmOpen(true);
                    else gaze.openRun(selectedRun);
                  }}
                >
                  פתיחת הריצה
                </Button>
              </div>
            ) : (
              <p className="text-sm text-ink-2">אין עדיין ריצות שמורות במחקר.</p>
            )}
            {canEdit ? (
              <div className="space-y-3 border-t border-line pt-4">
                <ChoiceGroup
                  legend="מקור המדידה של הריצה החדשה (נבחר פעם אחת ואינו ניתן לשינוי)"
                  name="new-run-source"
                  options={MEASUREMENT_SOURCE_OPTIONS}
                  value={newSource}
                  onChange={setNewSource}
                />
                <div className="flex flex-wrap items-end gap-3">
                  <Field
                    label="קוד ריצה חדשה"
                    hint="למשל PILOT-2026-12. ההגדרות הנוכחיות נשמרות בה; ההחלטות על מקטעים נשמרות בשמירה הבאה."
                    error={codeTouched && code !== '' && codeIssue !== null ? RUN_CODE_ISSUE_LABELS[codeIssue] : undefined}
                    className="w-72"
                  >
                    {(control) => (
                      <input
                        {...control}
                        dir="ltr"
                        className={INPUT_CLASS}
                        value={code}
                        onChange={(event) => {
                          setCode(event.target.value);
                          setCodeTouched(true);
                          clearFailure();
                        }}
                      />
                    )}
                  </Field>
                  <Button
                    variant="primary"
                    icon={<Save size={16} aria-hidden="true" />}
                    disabled={codeIssue !== null || newSource === '' || isBusy || reviewerCode === null}
                    onClick={() => {
                      void createRun();
                    }}
                  >
                    יצירת ריצה
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-ink-2">התפקיד שלך מאפשר צפייה בלבד; יצירה ושמירה של ריצות אינן זמינות.</p>
            )}
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-ink">
                ריצה פתוחה: <LtrText mono>{activeRun.code}</LtrText>
                <Badge tone="info" className="ms-2">
                  מקור המדידה: {MEASUREMENT_SOURCE_LABELS[activeRun.measurementSource]}
                </Badge>
                <span className="ms-2 text-xs text-ink-2">
                  עודכנה לאחרונה בידי <LtrText mono>{activeRun.decidedBy}</LtrText>
                </span>
              </p>
              <div className="flex flex-wrap gap-2">
                {canArchive ? (
                  <Button
                    variant="ghost"
                    disabled={isBusy || gaze.hasRunChanges}
                    onClick={() => {
                      setConfirmArchive(true);
                    }}
                  >
                    העברה לארכיון
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  disabled={gaze.hasRunChanges}
                  onClick={() => {
                    gaze.closeRun();
                    setMessage(null);
                  }}
                >
                  סגירת הריצה
                </Button>
              </div>
            </div>

            <section aria-labelledby="run-saved-heading" className="space-y-2">
              <h3 id="run-saved-heading" className="text-sm font-semibold text-ink">
                ההחלטות השמורות על מקטעים
              </h3>
              {(saved ?? []).length === 0 ? (
                <p className="text-sm text-ink-2">אין עדיין החלטות שמורות על מקטעים בריצה זו.</p>
              ) : (
                <ul className="flex flex-wrap gap-2" aria-label="מצב ההחלטות השמורות">
                  {STATUS_ORDER.filter((status) => (statusCounts.get(status) ?? 0) > 0).map((status) => (
                    <li key={status}>
                      <Badge tone={status === 'verified' || status === 'stored' ? 'success' : status === 'outdated' || status === 'blocked' ? 'warning' : 'neutral'}>
                        {SAVED_SECTION_STATUS_LABELS[status]}: {formatNumber(statusCounts.get(status) ?? 0)}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-xs leading-relaxed text-ink-2">
                &quot;אומת מול הקבצים&quot; – הקבצים נבחרו בביקור, וההקשר, ההגדרות, שורות הקיבוע כפי שפורשו והסכומים זהים
                לשמורים. &quot;נספר לפי הסכומים השמורים&quot; – הקבצים לא נבחרו; ההקשר (סיווג ההקלטה, תמונת הייחוס וגרסת
                ה-AOI) וההגדרות נבדקו מחדש מהמחקר והם זהים, ולכן הסכומים השמורים נספרים – אבל את שורות הקיבוע עצמן אפשר
                לאמת רק בבחירה חוזרת של הקבצים. אישור שמשהו בו השתנה אינו נספר עד לאישור מחדש.
              </p>
            </section>

            <LoadRunFiles missing={missing} />
            <OpenFilesButton filters={{ runId: activeRun.id }}>קובצי הריצה במרכז הקבצים</OpenFilesButton>
            {missing.length > 0 ? (
              <section aria-labelledby="run-missing-heading" className="space-y-2">
                <h3 id="run-missing-heading" className="text-sm font-semibold text-ink">
                  קבצים רשומים בריצה שלא נבחרו בביקור ({formatNumber(missing.length)})
                </h3>
                <p className="text-xs text-ink-2">
                  שמות הקבצים אינם נשמרים. הקובץ מזוהה לפי סוגו, גודלו, מספר השורות ותחילת הגיבוב שלו.
                </p>
                <ul className="divide-y divide-line rounded-lg border border-line text-xs">
                  {missing.slice(0, 12).map((file) => (
                    <li key={file.id} className="flex flex-wrap gap-x-3 px-3 py-1.5">
                      <span>{SOURCE_KIND_LABELS[file.kind]}</span>
                      <LtrText mono>{file.sha256.slice(0, 16)}…</LtrText>
                      <span className="text-ink-2">
                        {formatNumber(file.byteSize)} בתים
                        {file.rowCount === null ? '' : ` · ${formatCount(file.rowCount, 'שורה אחת', 'שורות')}`}
                      </span>
                    </li>
                  ))}
                </ul>
                {missing.length > 12 ? (
                  <p className="text-xs text-ink-2">ועוד {formatNumber(missing.length - 12)} קבצים.</p>
                ) : null}
              </section>
            ) : null}

            {(gaze.effectiveRun?.unresolvedFields.length ?? 0) > 0 ? (
              <p className="text-sm text-warning-ink">
                {formatCount(
                  gaze.effectiveRun?.unresolvedFields.length ?? 0,
                  'שדה אחד ממופה בריצה, אך כותרת העמודה שלו לא נמצאה בקבצים שנבחרו',
                  'שדות ממופים בריצה, אך כותרות העמודות שלהם לא נמצאו בקבצים שנבחרו',
                )}
                .
              </p>
            ) : null}

            {plan !== null ? (
              <section aria-labelledby="run-pending-heading" className="space-y-2">
                <h3 id="run-pending-heading" className="text-sm font-semibold text-ink">
                  שינויים שטרם נשמרו
                </h3>
                {plan.empty && plan.blocked.length === 0 ? (
                  <p className="text-sm text-ink-2">אין שינויים שטרם נשמרו.</p>
                ) : (
                  <ul className="list-inside list-disc text-sm text-ink">
                    {plan.counts.settings > 0 ? <li>הגדרות הריצה (יחידות, מיפוי עמודות או אישור שדה ה-CDI-III)</li> : null}
                    {plan.counts.labels > 0 ? <li>{formatCount(plan.counts.labels, 'שיוך תווית אחד', 'שיוכי תוויות')}</li> : null}
                    {plan.counts.confirmations > 0 ? (
                      <li>{formatCount(plan.counts.confirmations, 'אישור תמונת ייחוס אחד', 'אישורי תמונות ייחוס')}</li>
                    ) : null}
                    {plan.counts.verifications > 0 ? (
                      <li>{formatCount(plan.counts.verifications, 'אימות קואורדינטות אחד', 'אימותי קואורדינטות')}</li>
                    ) : null}
                    {plan.counts.choices > 0 ? <li>{formatCount(plan.counts.choices, 'בחירת מפגש אחת', 'בחירות מפגש')}</li> : null}
                    {plan.counts.approvals > 0 ? <li>{formatCount(plan.counts.approvals, 'אישור מקטע אחד', 'אישורי מקטעים')}</li> : null}
                    {plan.counts.rejections > 0 ? <li>{formatCount(plan.counts.rejections, 'דחיית מקטע אחת', 'דחיות מקטעים')}</li> : null}
                    {plan.counts.withdrawals > 0 ? (
                      <li>{formatCount(plan.counts.withdrawals, 'ביטול החלטה אחד', 'ביטולי החלטות')}</li>
                    ) : null}
                  </ul>
                )}
                {plan.blocked.length > 0 ? (
                  <div className="space-y-1">
                    <p className="text-sm text-warning-ink">
                      {formatCount(plan.blocked.length, 'החלטה מקומית אחת לא תישמר', 'החלטות מקומיות לא יישמרו')}:
                    </p>
                    <ul className="list-inside list-disc text-xs text-ink-2">
                      {[...new Set(plan.blocked.map((entry) => entry.blocker))].map((blocker) => (
                        <li key={blocker}>
                          {SECTION_SAVE_BLOCKER_LABELS[blocker]} (
                          {formatNumber(plan.blocked.filter((entry) => entry.blocker === blocker).length)})
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {canEdit ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      icon={<Save size={16} aria-hidden="true" />}
                      disabled={plan.empty || plan.stale || isBusy}
                      onClick={() => {
                        void saveRun();
                      }}
                    >
                      שמירה בריצה
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={!gaze.hasRunChanges || isBusy}
                      onClick={() => {
                        gaze.discardRunChanges();
                        clearFailure();
                      }}
                    >
                      ביטול השינויים
                    </Button>
                  </div>
                ) : null}
              </section>
            ) : null}

            {unloadedApprovals.length > 0 ? (
              <section aria-labelledby="run-unloaded-heading" className="space-y-2">
                <h3 id="run-unloaded-heading" className="text-sm font-semibold text-ink">
                  אישורים שמורים שהקבצים שלהם לא נבחרו
                </h3>
                <div role="region" aria-label="אישורים שמורים" tabIndex={0} className="relative overflow-x-auto rounded-lg border border-line">
                  <table className="w-full border-collapse text-[0.8125rem]">
                    <thead className="border-b border-line-strong bg-surface-sunken text-ink-2">
                      <tr>
                        {['ילד/ה', 'מפגש ושפה', 'הדפסה / איור (ms)', 'מצב', ''].map((heading, index) => (
                          <th key={index} scope="col" className="px-3 py-2 text-start font-semibold">
                            {heading}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {unloadedApprovals.map((entry) => {
                        const session = dataset.sessions.find((candidate) => candidate.id === entry.review.sessionId);
                        const child = dataset.participants
                          .filter(isChild)
                          .find((candidate) => candidate.id === session?.childId);
                        return (
                          <tr key={entry.review.id}>
                            <td className="px-3 py-2">{child === undefined ? MISSING_VALUE : <LtrText mono>{child.code}</LtrText>}</td>
                            <td className="px-3 py-2">
                              מפגש {session === undefined ? MISSING_VALUE : String(session.sequence)} ·{' '}
                              {entry.review.printedLanguage === null
                                ? MISSING_VALUE
                                : PRINTED_LANGUAGE_LABELS[entry.review.printedLanguage]}
                            </td>
                            <td className="px-3 py-2 tabular-nums">
                              {formatNumber(entry.review.totals.print.ms)} / {formatNumber(entry.review.totals.illustration.ms)}
                            </td>
                            <td className="px-3 py-2">
                              {SAVED_SECTION_STATUS_LABELS[entry.status]}
                              {entry.outdatedParts.length > 0 ? (
                                <span className="block text-xs text-warning-ink">
                                  השתנה: {entry.outdatedParts.map((part) => APPROVAL_PART_LABELS[part]).join('; ')}
                                </span>
                              ) : null}
                            </td>
                            <td className="px-3 py-2">
                              {canEdit ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={isBusy || gaze.hasRunChanges}
                                  onClick={() => {
                                    void withdraw(entry);
                                  }}
                                >
                                  ביטול האישור
                                </Button>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>

      {confirmOpen ? (
        <ConfirmDialog
          title="פתיחת ריצה שמורה"
          confirmLabel="פתיחה"
          onCancel={() => {
            setConfirmOpen(false);
          }}
          onConfirm={() => {
            gaze.openRun(selectedRun);
            setConfirmOpen(false);
          }}
        >
          <p>
            {formatCount(localDecisionCount, 'יש החלטה מקומית אחת על מקטע', 'יש החלטות מקומיות על מקטעים')} שאינן שמורות.
            בפתיחת הריצה הן יימחקו, וההחלטות השמורות בריצה יוצגו במקומן. הקבצים שנבחרו נשארים.
          </p>
        </ConfirmDialog>
      ) : null}
      {confirmArchive && activeRun !== null ? (
        <ConfirmDialog
          title="העברת הריצה לארכיון"
          confirmLabel="העברה לארכיון"
          onCancel={() => {
            setConfirmArchive(false);
          }}
          onConfirm={() => {
            setConfirmArchive(false);
            void archiveRun();
          }}
        >
          <p>
            הריצה <LtrText mono>{activeRun.code}</LtrText> תועבר לארכיון: היא לא תוצג ברשימת הריצות ולא ניתן יהיה לשנות
            בה דבר. ההחלטות ורישומי הייצוא שבה נשמרים ואינם נמחקים.
          </p>
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}

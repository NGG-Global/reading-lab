import { Check, Images } from 'lucide-react';
import { useState } from 'react';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import { useCanEdit } from '../../hooks/useWorkspace';
import type { EnrichmentReferenceApproval, ResearchFileFailure, ResearchFileSnapshot, StudyDataset } from '../../models';
import { latestApproval } from '../../services/enrichmentReferences';
import type { PendingReference } from '../../services/enrichmentWorkspace';
import { findReferenceMatches, listAllReferenceChoices } from '../../services/gazeImport';
import { formatCount, formatDateTime, formatNumber } from '../../utils/format';
import { RESEARCH_FILE_FAILURE_LABELS } from '../../utils/labels';
import { exportName } from '../analysis/pupilGroupName';
import { referenceChoiceLabel } from '../files/referenceChoiceLabel';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { LtrText } from '../ui/LtrText';
import { ReferenceApprovalDialog } from './ReferenceApprovalDialog';

interface ReferenceQueueCardProps {
  dataset: StudyDataset;
  snapshot: ResearchFileSnapshot;
  pending: readonly PendingReference[];
}

/** תמונות ייחוס שטרם אושרו. אישור אחד חל על כל ייצוא, גם עתידי, שנושא בדיוק אותה תמונה. */
export function ReferenceQueueCard({ dataset, snapshot, pending }: ReferenceQueueCardProps) {
  const { approveReference } = useResearchFiles();
  const canEdit = useCanEdit();
  const [openSha, setOpenSha] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [failure, setFailure] = useState<ResearchFileFailure | null>(null);
  const [withdrawing, setWithdrawing] = useState<EnrichmentReferenceApproval | null>(null);
  const { collection } = snapshot;
  if (collection === null) return null;
  const choices = new Map(listAllReferenceChoices(dataset).map((choice) => [choice.imageId, choice]));
  const approved = collection.approvals.filter((entry) => entry.referenceImageId !== null && latestApproval(collection, entry.exportImageSha256)?.id === entry.id);
  if (pending.length === 0 && approved.length === 0) return null;
  const entries = pending.map((entry) => {
    const matches = findReferenceMatches(dataset, entry.sha256);
    const [only] = matches;
    return { entry, exact: matches.length === 1 && only !== undefined ? only : null };
  });
  const exact = entries.flatMap(({ entry, exact: choice }) => (choice === null ? [] : [{ entry, choice }]));
  const opened = pending.find((entry) => entry.sha256 === openSha);

  const approve = async (entry: Pick<PendingReference, 'sha256' | 'widthPx' | 'heightPx'>, imageId: string | null): Promise<boolean> => {
    const result = await approveReference({
      exportImageSha256: entry.sha256,
      widthPx: entry.widthPx,
      heightPx: entry.heightPx,
      revision: (latestApproval(collection, entry.sha256)?.revision ?? 0) + 1,
      referenceImageId: imageId,
    });
    if (!result.ok) setFailure(result.reason);
    return result.ok;
  };
  const run = async (action: () => Promise<void>) => {
    setIsSaving(true);
    setFailure(null);
    await action();
    setIsSaving(false);
  };

  return (
    <Card
      title={`תמונות ייחוס לאישור (${formatNumber(pending.length)})`}
      headingId="enrichments-references-heading"
      description="מאשרים פעם אחת לאיזו כפולה שייכת כל תמונה. האישור נשמר לפי תוכן התמונה, וישמש כל ייצוא שנושא בדיוק אותה. הוא אינו מאשר מדידות ואינו מאמת קואורדינטות."
    >
      <div className="space-y-3">
        {failure === null ? null : (
          <p role="alert" className="text-sm text-danger-ink">
            {RESEARCH_FILE_FAILURE_LABELS[failure]}
          </p>
        )}
        {canEdit && exact.length > 1 ? (
          <Button
            size="sm"
            icon={<Check size={15} aria-hidden="true" />}
            disabled={isSaving}
            onClick={() =>
              void run(async () => {
                for (const { entry, choice } of exact) if (!(await approve(entry, choice.imageId))) return;
              })
            }
          >
            {`אישור כל התמונות הזהות בתוכנן לספרייה (${formatNumber(exact.length)})`}
          </Button>
        ) : null}
        {pending.length === 0 ? <p className="text-sm text-ink-2">אין תמונות שממתינות לאישור.</p> : null}
        <ul className="divide-y divide-line border-y border-line empty:hidden" aria-label="תמונות ייחוס לאישור">
          {entries.map(({ entry, exact: choice }) => {
            const name = exportName(entry.rows[0]?.groupSha256 ?? entry.sha256);
            return (
              <li key={entry.sha256} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="text-ink">
                    {name}
                    {entry.rows.length > 1 ? ` ועוד ${formatCount(entry.rows.length - 1, 'ייצוא אחד', 'ייצואים')} עם אותה תמונה` : ''}
                    {' · '}
                    <LtrText>{`${String(entry.widthPx)}×${String(entry.heightPx)}`}</LtrText>
                  </p>
                  <p className="text-ink-2">
                    {choice === null ? 'אין בספרייה תמונה אחת זהה בתוכנה. נדרשת השוואה בעין.' : `תוכן זהה: ${referenceChoiceLabel(choice)}`}
                  </p>
                </div>
                {canEdit ? (
                  <Button
                    size="sm"
                    icon={<Images size={15} aria-hidden="true" />}
                    disabled={isSaving}
                    aria-label={`השוואה ואישור: ${name}`}
                    onClick={() => {
                      setFailure(null);
                      setOpenSha(entry.sha256);
                    }}
                  >
                    השוואה ואישור
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {approved.length === 0 ? null : (
          <details>
            <summary className="flex min-h-10 cursor-pointer items-center text-sm text-accent-ink">{`שיוכים שאושרו (${formatNumber(approved.length)})`}</summary>
            <ul className="divide-y divide-line border-y border-line" aria-label="שיוכים שאושרו">
              {approved.map((entry) => {
                const choice = choices.get(entry.referenceImageId ?? '');
                const label = choice === undefined ? 'התמונה שאושרה אינה עוד במהדורה פעילה' : referenceChoiceLabel(choice);
                return (
                  <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                    <div>
                      <p className="text-ink">{label}</p>
                      <p className="text-ink-2">
                        {`${entry.basis === 'content' ? 'תוכן זהה' : 'השוואה בעין'}${entry.decidedBy === null ? '' : ` · ${entry.decidedBy}`} · ${formatDateTime(entry.decidedAt)}`}
                      </p>
                    </div>
                    {canEdit ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={isSaving}
                        aria-label={`ביטול השיוך: ${label}`}
                        onClick={() => {
                          setWithdrawing(entry);
                        }}
                      >
                        ביטול השיוך
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
      {withdrawing === null ? null : (
        <ConfirmDialog
          title="ביטול שיוך של תמונה"
          confirmLabel="ביטול השיוך"
          cancelLabel="חזרה"
          onCancel={() => {
            setWithdrawing(null);
          }}
          onConfirm={() => {
            const entry = withdrawing;
            setWithdrawing(null);
            void run(async () => {
              await approve({ sha256: entry.exportImageSha256, widthPx: entry.widthPx, heightPx: entry.heightPx }, null);
            });
          }}
        >
          התמונה תחזור לרשימה לאישור. ההחלטה הקודמת נשארת בהיסטוריה. מקטעים שכבר אושרו בריצות ניתוח אינם משתנים, ויש לבדוק אותם
          בנפרד.
        </ConfirmDialog>
      )}
      {opened === undefined ? null : (
        <ReferenceApprovalDialog
          key={opened.sha256}
          dataset={dataset}
          snapshot={snapshot}
          reference={opened}
          isSaving={isSaving}
          failure={failure}
          onClose={() => {
            setOpenSha(null);
          }}
          onApprove={(imageId) =>
            void run(async () => {
              if (await approve(opened, imageId)) setOpenSha(null);
            })
          }
        />
      )}
    </Card>
  );
}

import { CloudDownload } from 'lucide-react';
import { useGazeImport } from '../../hooks/useGazeImport';
import { useOpenStoredExports } from '../../hooks/useOpenStoredExports';
import { useResearchFiles } from '../../hooks/useResearchFiles';
import type { ResearchEnrichment, StudyDataset } from '../../models';
import { isChild } from '../../services/participants';
import { recordingIdsOfEnrichment } from '../../services/pupilStorage';
import { replacedEnrichmentIds } from '../../services/researchFiles';
import { formatCount, formatDateTime } from '../../utils/format';
import { storedExportName } from '../analysis/pupilGroupName';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { LtrText } from '../ui/LtrText';
import { OpenedExports } from './OpenedExports';

/** הייצואים השמורים במאגר, לפתיחה בעמוד הניתוח בלי לבחור שוב קבצים מהמכשיר. */
export function StoredExportsPanel({ dataset }: { dataset: StudyDataset }) {
  const { snapshot, storage } = useResearchFiles();
  const { pupilGroups } = useGazeImport();
  const { open, busy, opened } = useOpenStoredExports();
  if (snapshot === null || snapshot.enrichments.length === 0) return null;
  const replaced = replacedEnrichmentIds(snapshot.enrichments);
  const loaded = new Set(pupilGroups.map((group) => group.id));
  const active = snapshot.enrichments
    .filter((entry) => entry.archivedAt === null)
    .sort((a, b) => (a.storedAt < b.storedAt ? 1 : a.storedAt > b.storedAt ? -1 : 0));
  const openable = active.filter((entry) => !replaced.has(entry.id) && !loaded.has(entry.groupSha256));

  const codesOf = (entry: ResearchEnrichment): string[] => {
    const sessionIds = new Set(
      dataset.recordings
        .filter((recording) => recordingIdsOfEnrichment(snapshot, entry).includes(recording.id))
        .map((recording) => recording.sessionId),
    );
    const childIds = new Set(dataset.sessions.filter((item) => sessionIds.has(item.id)).map((item) => item.childId));
    return dataset.participants.filter((item) => isChild(item) && childIds.has(item.id)).flatMap((item) => (isChild(item) ? [item.code] : []));
  };

  return (
    <section aria-labelledby="stored-exports-heading" className="space-y-3 rounded-lg border border-line p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="stored-exports-heading" className="text-sm font-semibold text-ink">
          {storage === 'memory' ? 'ייצואים שמורים במאגר ההדגמה' : 'ייצואים שמורים במאגר המחקר'}
        </h3>
        {openable.length > 1 ? (
          <Button size="sm" disabled={busy} onClick={() => void open(openable)}>
            {`פתיחת כל הייצואים (${String(openable.length)})`}
          </Button>
        ) : null}
      </div>
      <ul className="divide-y divide-line">
        {active.map((entry) => {
          const codes = codesOf(entry);
          const name = storedExportName(entry.groupSha256);
          return (
            <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                <p className="font-medium text-ink">
                  {name}
                  {replaced.has(entry.id) ? (
                    <Badge tone="warning" className="ms-2">
                      הוחלף
                    </Badge>
                  ) : null}
                </p>
                <p className="text-xs text-ink-2">
                  {formatDateTime(entry.storedAt)} · {formatCount(entry.fileSha256s.length, 'קובץ אחד', 'קבצים')} · גרסה{' '}
                  {String(entry.versionNumber)}
                  {codes.length === 0 ? null : (
                    <>
                      {' · '}
                      <LtrText mono>{codes.slice(0, 6).join(', ')}</LtrText>
                      {codes.length > 6 ? ` ועוד ${String(codes.length - 6)}` : ''}
                    </>
                  )}
                </p>
              </div>
              {loaded.has(entry.groupSha256) ? (
                <Badge tone="info">פתוח</Badge>
              ) : (
                <Button
                  size="sm"
                  icon={<CloudDownload size={15} aria-hidden="true" />}
                  aria-label={`פתיחת ${name}`}
                  disabled={busy}
                  onClick={() => void open([entry])}
                >
                  פתיחה
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <OpenedExports opened={opened} busy={busy} />
    </section>
  );
}

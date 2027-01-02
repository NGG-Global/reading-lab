import type { EditionStructure, IntegrityDecision, StudyDataset } from '../models';
import { findingEvidence, findingSubject } from './integrityDecisions';
import { listEditionSlots } from './stimulusLibrary';
import { visitInterval } from './visitCoverage';

/**
 * נתוני הדגמה של שלב 21B: מבנה מחקרי למהדורה אחת שבה הכפולה הראשונה היא דפי בטנה (ולכן
 * המספר המחקרי שונה מהמקום), והחרגה של ביקור אחד מתוך שניים באותה כפולה. שאר המהדורות
 * נשארות בלי מבנה, כפי שהן במחקר לפני שמנהל/ת מגדיר/ה אותו.
 */
export function buildDemoIntegrity(
  dataset: StudyDataset,
  childIdOf: (index: number) => string,
  scenarios: { structuredEdition: number; excludedVisitChild: number },
): { editionStructures: EditionStructure[]; integrityDecisions: IntegrityDecision[] } {
  const decidedAt = `${dataset.asOf}T09:30:00.000Z`;
  const edition = dataset.stimulusEditions[scenarios.structuredEdition];
  const editionStructures: EditionStructure[] = [];
  if (edition !== undefined) {
    let number = -1;
    editionStructures.push({
      id: 'RL-ES-0001',
      editionId: edition.id,
      revision: 1,
      entries: listEditionSlots(dataset, edition.id).map(({ sequence, kind }) => {
        if (kind !== 'spread') return { sequence, role: kind === 'cover' ? 'front_cover' : 'title_page', researchNumber: null, isExpected: false };
        number += 1;
        return number === 0
          ? { sequence, role: 'opening_endpapers', researchNumber: null, isExpected: false }
          : { sequence, role: 'story_spread', researchNumber: number, isExpected: true };
      }),
      decidedBy: 'RA-01',
      decidedAt,
    });
  }

  const sessions = new Set(dataset.sessions.filter((session) => session.childId === childIdOf(scenarios.excludedVisitChild)).map((session) => session.id));
  const recordings = new Map(dataset.recordings.filter((recording) => sessions.has(recording.sessionId)).map((recording) => [recording.id, recording]));
  const segments = dataset.spreadSegments.filter((segment) => recordings.has(segment.recordingId) && segment.archivedOn === null);
  const revisit = segments
    .filter((segment) => segments.some((other) => other.referenceImageId === segment.referenceImageId && other.id !== segment.id))
    .sort((a, b) => b.startMs - a.startMs)[0];
  const integrityDecisions: IntegrityDecision[] = [];
  if (revisit !== undefined) {
    integrityDecisions.push({
      id: 'RL-IN-0001',
      findingType: 'visit_coverage',
      subjectSha256: findingSubject('visit_coverage', [revisit.id]),
      evidenceSha256: findingEvidence([visitInterval(revisit)]),
      conditionId: recordings.get(revisit.recordingId)?.conditionId ?? null,
      recordingId: revisit.recordingId,
      runId: null,
      revision: 1,
      resolution: 'visit_excluded',
      reason: 'recording_fault',
      decidedBy: 'RA-01',
      decidedAt,
    });
  }
  return { editionStructures, integrityDecisions };
}

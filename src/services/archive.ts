import type { StudyDataset } from '../models';

/**
 * מערך הנתונים ללא רשומות שהועברו לארכיון, וללא המפגשים, התנאים, ההקלטות
 * והשאלונים שלהן. משמש לחישוב מדדי הסיכום; הנתונים המקוריים אינם משתנים.
 */
export function excludeArchived(dataset: StudyDataset): StudyDataset {
  const archivedIds = new Set(
    dataset.participants
      .filter((participant) => participant.archivedOn !== null)
      .map((participant) => participant.id),
  );
  if (archivedIds.size === 0) return dataset;

  const sessions = dataset.sessions.filter((session) => !archivedIds.has(session.childId));
  const sessionIds = new Set(sessions.map((session) => session.id));
  return {
    ...dataset,
    participants: dataset.participants.filter((participant) => !archivedIds.has(participant.id)),
    sessions,
    conditions: dataset.conditions.filter((condition) => sessionIds.has(condition.sessionId)),
    recordings: dataset.recordings.filter((recording) => sessionIds.has(recording.sessionId)),
    questionnaires: dataset.questionnaires.filter(
      (questionnaire) => !archivedIds.has(questionnaire.childId),
    ),
  };
}

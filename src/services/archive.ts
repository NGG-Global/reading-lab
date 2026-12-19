import type { StudyDataset } from '../models';

/**
 * מערך הנתונים ללא רשומות שהועברו לארכיון, וללא המפגשים, התנאים, ההקלטות,
 * השאלונים, קידודי הדפדוף והכרעות H3 שלהן. משמש לחישוב מדדי הסיכום; הנתונים
 * המקוריים אינם משתנים. קידוד או הכרעה שהועברו לארכיון בעצמם נשארים: הם מסוננים
 * במקום שבו הם נספרים.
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
  const conditions = dataset.conditions.filter((condition) => sessionIds.has(condition.sessionId));
  const conditionIds = new Set(conditions.map((condition) => condition.id));
  return {
    ...dataset,
    participants: dataset.participants.filter((participant) => !archivedIds.has(participant.id)),
    sessions,
    conditions,
    recordings: dataset.recordings.filter((recording) => sessionIds.has(recording.sessionId)),
    questionnaires: dataset.questionnaires.filter(
      (questionnaire) => !archivedIds.has(questionnaire.childId),
    ),
    pageTurnCodings: dataset.pageTurnCodings.filter((coding) =>
      conditionIds.has(coding.conditionId),
    ),
    h3Decisions: dataset.h3Decisions.filter((decision) => !archivedIds.has(decision.childId)),
  };
}

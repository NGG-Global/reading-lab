import type { StudyDataset } from '../models';

/**
 * מערך הנתונים ללא רשומות שהועברו לארכיון, וללא המפגשים, התנאים, ההקלטות,
 * השאלונים, קידודי הדפדוף, הכרעות H3 ומקטעי ציר הכפולות שלהן. משמש לחישוב מדדי
 * הסיכום; הנתונים המקוריים אינם משתנים. קידוד, הכרעה או מקטע שהועברו לארכיון בעצמם
 * נשארים: הם מסוננים במקום שבו הם נספרים. ספריית הגירויים אינה שייכת לנבדק/ת ואינה
 * מסוננת כאן. בריצות הניתוח (שלב 14) מסוננות החלטות על מקטעים של הקלטות שסוננו
 * ובחירות מפגש של ילדים בארכיון; הריצות עצמן נשארות.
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
  const recordings = dataset.recordings.filter((recording) => sessionIds.has(recording.sessionId));
  const recordingIds = new Set(recordings.map((recording) => recording.id));
  return {
    ...dataset,
    participants: dataset.participants.filter((participant) => !archivedIds.has(participant.id)),
    sessions,
    conditions,
    recordings,
    questionnaires: dataset.questionnaires.filter(
      (questionnaire) => !archivedIds.has(questionnaire.childId),
    ),
    pageTurnCodings: dataset.pageTurnCodings.filter((coding) =>
      conditionIds.has(coding.conditionId),
    ),
    h3Decisions: dataset.h3Decisions.filter((decision) => !archivedIds.has(decision.childId)),
    spreadSegments: dataset.spreadSegments.filter((segment) => recordingIds.has(segment.recordingId)),
    analysisSectionReviews: dataset.analysisSectionReviews.filter((review) =>
      recordingIds.has(review.recordingId),
    ),
    analysisReviewHistory: dataset.analysisReviewHistory.filter((entry) =>
      recordingIds.has(entry.review.recordingId),
    ),
    analysisSessionChoices: dataset.analysisSessionChoices.filter(
      (choice) => !archivedIds.has(choice.childId),
    ),
  };
}

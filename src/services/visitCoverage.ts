import type { CoverageCell, CoverageSection, CoverageUnit, Recording, SpreadSegment, SpreadVisit, SpreadVisitStatus, VisitFinding } from '../models';
import { applyDecision, findingEvidence, findingSubject, type IntegrityDecisionIndex } from './integrityDecisions';
import { hasValidTimes, segmentsOverlap } from './spreadTimeline';
import { sha256Text } from '../utils/sha256';

/*
 * כיסוי לפי ביקור (שלב 21B). ביקור הוא מקטע פעיל אחד בציר הכפולות: כל חזרה לכפולה היא
 * ביקור נפרד, בכל הקלטה של התנאי.
 *
 * זמנים: גבולות הביקור הם מילישניות שלמות מתחילת הווידאו (`scene_video_ms`), כולל
 * ההתחלה ולא כולל הסוף. זמני הפיקסציות הם ננו-שניות בשעון מעקב העיניים. אין מיפוי מאומת
 * בין השניים, ולכן אי אפשר לקבוע מהנתונים איזו מדידה שייכת לאיזה ביקור. הקביעה "מלא" או
 * "חלקי" ניתנת רק בהחלטה מפורשת של חוקר/ת, והיא תקפה כל עוד הראיות זהות.
 *
 * פיקסציה שחוצה גבול של ביקור: הפרוטוקול אינו מגדיר כלל. היא נשארת שלמה כפי שנמדדה,
 * ואינה מפוצלת, מועברת או נספרת פעמיים.
 */

/** פרק הזמן והתמונה של ביקור: הראיה להחרגה, וחלק מהראיות לקביעת ההיקף. */
export function visitInterval(visit: Pick<SpreadSegment, 'referenceImageId' | 'startMs' | 'endMs'>): string {
  return `${visit.referenceImageId}|${String(visit.startMs)}|${String(visit.endMs)}`;
}

const HASH = /^[0-9a-f]{64}$/;

/** זהות המקטע, זהה כשהקבצים פתוחים (המפתח המלא) וכשהם סגורים (הגיבוב ששמור בריצה). */
export function sectionIdentity(section: Pick<CoverageSection, 'key'>): string {
  return HASH.test(section.key) ? section.key : sha256Text(section.key);
}

function isBeyond(recording: Recording, visit: SpreadSegment): boolean {
  return recording.durationSeconds !== null && visit.endMs > Math.round(recording.durationSeconds * 1000);
}

/** האם ידוע שאין לכפולה מדידה. מצב מרשם לא זמין או ניתוח שלא נפתח אינם "חסר". */
export interface VisitKnowledge {
  hasMeasurement: boolean;
  isRegistryReady: boolean;
}

function visitsOfUnit(
  unit: CoverageUnit,
  first: number,
  knowledge: VisitKnowledge,
  decisions: IntegrityDecisionIndex,
  /** כל הביקורים של ההקלטה, גם בכפולות אחרות, לבדיקת חפיפה. */
  ofRecording: readonly SpreadSegment[],
): SpreadVisit[] {
  const open = unit.sections.filter((section) => section.state !== 'rejected');
  const counted = open.filter((section) => section.isCounted);
  return [...unit.visits]
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.id.localeCompare(b.id))
    .map((visit, index): SpreadVisit => {
      const subjectSha256 = findingSubject('visit_coverage', [visit.id]);
      const interval = visitInterval(visit);
      const intervalSha256 = findingEvidence([interval]);
      const evidenceSha256 = findingEvidence([interval, ...counted.map(sectionIdentity)]);
      const isExclusion = decisions.get(subjectSha256)?.resolution === 'visit_excluded';
      const applied = applyDecision(decisions, subjectSha256, isExclusion ? intervalSha256 : evidenceSha256);
      // בלי ריצה פתוחה אין למה להשוות: ההחלטה אינה מוצגת כמיושנת, וגם אינה חלה.
      const isOutdated = applied.isOutdated && (isExclusion || knowledge.hasMeasurement);
      const findings: VisitFinding[] = [];
      if (!hasValidTimes(visit)) findings.push('invalid_time');
      if (isBeyond(unit.recording, visit)) findings.push('beyond_recording');
      if (ofRecording.some((other) => other.id !== visit.id && segmentsOverlap(visit, other))) findings.push('overlapping_visits');
      if (isOutdated) findings.push('decision_outdated');
      if (unit.storedEnrichments.length > 0) findings.push('export_not_opened');

      let status: SpreadVisit['status'];
      if (applied.active !== null) {
        status =
          applied.active.resolution === 'visit_excluded' ? 'excluded' : applied.active.resolution === 'visit_complete' ? 'complete' : 'partial';
        // כיסוי מלא או חלקי נשען על מדידה שנספרה: בלעדיה ההחלטה אינה קובעת.
        if (status !== 'excluded' && counted.length === 0) {
          status = 'unresolved';
          findings.push(knowledge.hasMeasurement ? 'measurement_not_counted' : 'measurement_unknown');
        }
      } else if (open.length > 0) {
        status = 'unresolved';
        findings.push(counted.length === 0 ? 'measurement_not_counted' : 'no_shared_clock');
        if (counted.length > 0 && counted.length < unit.visits.length) findings.push('fewer_measurements_than_visits');
      } else if (unit.storedEnrichments.length > 0) {
        status = 'unresolved';
      } else if (unit.sections.length > 0) {
        status = 'missing';
        findings.push('measurement_rejected');
      } else if (knowledge.hasMeasurement && knowledge.isRegistryReady) {
        status = 'missing';
      } else {
        status = 'unresolved';
        findings.push('measurement_unknown');
      }
      return {
        segmentId: visit.id,
        recordingId: unit.recording.id,
        number: first + index,
        startMs: visit.startMs,
        endMs: visit.endMs,
        status,
        findings,
        decision: applied.active,
        decisionRevision: applied.revision,
        subjectSha256,
        evidenceSha256,
        intervalSha256,
      };
    });
}

/** הביקורים של כפולה אחת בתנאי, לפי סדר ההקלטות (כרונולוגי) והזמן בתוך כל הקלטה. */
export function buildSpreadVisits(
  cell: Pick<CoverageCell, 'units'>,
  knowledge: VisitKnowledge,
  decisions: IntegrityDecisionIndex,
  segmentsOfRecording: (recordingId: string) => readonly SpreadSegment[],
): SpreadVisit[] {
  let first = 1;
  return cell.units.flatMap((unit) => {
    const visits = visitsOfUnit(unit, first, knowledge, decisions, segmentsOfRecording(unit.recording.id));
    first += visits.length;
    return visits;
  });
}

/**
 * מצב הכפולה כולה. "מלא" – רק כשכל הביקורים שלא הוחרגו מלאים. ביקור חסר לצד ביקור
 * מלא הוא כיסוי חלקי, וכל ביקור שלא הוכרע משאיר את הכפולה לא מוכרעת.
 */
export function spreadVisitStatus(visits: readonly Pick<SpreadVisit, 'status'>[]): SpreadVisitStatus {
  if (visits.length === 0) return 'not_marked';
  const included = visits.filter((visit) => visit.status !== 'excluded');
  if (included.length === 0) return 'excluded';
  const has = (status: SpreadVisit['status']) => included.some((visit) => visit.status === status);
  if (has('unresolved')) return 'unresolved';
  if (!has('partial') && !has('missing')) return 'complete';
  return has('complete') || has('partial') ? 'partial' : 'missing';
}

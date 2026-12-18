import type {
  IsoDate,
  MappingStatus,
  Participant,
  ParticipantStatus,
  QualityReviewStatus,
  Questionnaire,
  QuestionnaireStatus,
  Recording,
  ResearchTask,
  Session,
  SessionStatus,
  StudyDataset,
  TaskCategory,
  TaskStatus,
} from '../models';
import type { StudyRepository } from '../repositories';
import { addDays, diffInDays, toIsoDate } from '../utils/dates';
import { createSeededRandom, type SeededRandom } from '../utils/random';

/**
 * נתוני הדגמה סינתטיים.
 *
 * כל הרשומות נוצרות באופן אלגוריתמי ואינן מבוססות על נבדקים, על מפגשים או על
 * תוצאות אמיתיות. ההתפלגויות (גילים, שיעורי השלמה, משכי הקלטה) שרירותיות
 * ונועדו להמחשת הממשק בלבד – אין להסיק מהן דבר על המחקר עצמו.
 */

export const DEMO_DYAD_COUNT = 40;
export const DEMO_SEED = 20_260_101;

export interface DemoDatasetOptions {
  /** התאריך שביחס אליו נוצרים הנתונים. ברירת המחדל: היום. */
  referenceDate?: IsoDate;
  seed?: number;
  dyadCount?: number;
}

function code(prefix: string, index: number, width: number): string {
  return `RL-${prefix}-${String(index).padStart(width, '0')}`;
}

interface SessionDraft {
  status: SessionStatus;
  scheduledOn: IsoDate;
}

function draftSessions(
  status: ParticipantStatus,
  referenceDate: IsoDate,
  random: SeededRandom,
): SessionDraft[] {
  switch (status) {
    case 'registered':
      return random.next() < 0.5
        ? [{ status: 'scheduled', scheduledOn: addDays(referenceDate, random.int(1, 14)) }]
        : [];
    case 'active': {
      const first: SessionDraft = {
        status: 'completed',
        scheduledOn: addDays(referenceDate, -random.int(0, 45)),
      };
      return random.next() < 0.7
        ? [first, { status: 'scheduled', scheduledOn: addDays(referenceDate, random.int(1, 21)) }]
        : [first];
    }
    case 'completed': {
      const second = addDays(referenceDate, -random.int(0, 30));
      const first = addDays(second, -random.int(7, 14));
      return [
        { status: 'completed', scheduledOn: first },
        { status: 'completed', scheduledOn: second },
      ];
    }
    case 'withdrawn':
      return [
        {
          status: random.next() < 0.5 ? 'completed' : 'cancelled',
          scheduledOn: addDays(referenceDate, -random.int(15, 45)),
        },
      ];
  }
}

function draftQualityReview(daysSinceSession: number, random: SeededRandom): QualityReviewStatus {
  return daysSinceSession <= 10
    ? random.weighted<QualityReviewStatus>([
        ['pending', 75],
        ['approved', 25],
      ])
    : random.weighted<QualityReviewStatus>([
        ['approved', 85],
        ['rejected', 10],
        ['pending', 5],
      ]);
}

function draftMapping(
  qualityReview: QualityReviewStatus,
  daysSinceSession: number,
  random: SeededRandom,
): MappingStatus {
  if (qualityReview !== 'approved') return 'not_started';
  return daysSinceSession > 21
    ? random.weighted<MappingStatus>([
        ['completed', 75],
        ['in_progress', 15],
        ['not_started', 10],
      ])
    : random.weighted<MappingStatus>([
        ['completed', 25],
        ['in_progress', 35],
        ['not_started', 40],
      ]);
}

function draftQuestionnaireStatus(
  status: ParticipantStatus,
  random: SeededRandom,
): QuestionnaireStatus {
  switch (status) {
    case 'registered':
      return random.weighted<QuestionnaireStatus>([
        ['not_sent', 60],
        ['sent', 40],
      ]);
    case 'active':
      return random.weighted<QuestionnaireStatus>([
        ['completed', 60],
        ['sent', 35],
        ['not_sent', 5],
      ]);
    case 'completed':
      return random.weighted<QuestionnaireStatus>([
        ['completed', 90],
        ['sent', 10],
      ]);
    case 'withdrawn':
      return random.weighted<QuestionnaireStatus>([
        ['completed', 30],
        ['sent', 30],
        ['not_sent', 40],
      ]);
  }
}

const TASK_TEMPLATES: readonly {
  title: string;
  category: TaskCategory;
  status: TaskStatus;
  dueInDays: number | null;
}[] = [
  { title: 'בקרת איכות להקלטות מהשבוע האחרון', category: 'quality_review', status: 'in_progress', dueInDays: 2 },
  { title: 'שליחת תזכורת להורים שטרם מילאו את שאלון CDI-III', category: 'questionnaires', status: 'open', dueInDays: 3 },
  { title: 'תיאום מפגשים לצמדים שנרשמו וטרם זומנו', category: 'sessions', status: 'open', dueInDays: 5 },
  { title: 'מיפוי הקלטות שאושרו בבקרת האיכות', category: 'mapping', status: 'in_progress', dueInDays: 7 },
  { title: 'פרסום קול קורא לגיוס צמדים נוספים', category: 'recruitment', status: 'open', dueInDays: 10 },
  { title: 'בדיקה חוזרת של הקלטות שנפסלו', category: 'quality_review', status: 'open', dueInDays: null },
  { title: 'כיול משקפי מעקב העיניים לפני סבב המפגשים', category: 'sessions', status: 'done', dueInDays: -6 },
  { title: 'עדכון נוהל המיפוי לספרי המחקר', category: 'mapping', status: 'done', dueInDays: -12 },
];

/** יוצר מערך נתוני הדגמה סינתטי ודטרמיניסטי (אותו קלט מניב תמיד אותו פלט). */
export function generateDemoDataset(options: DemoDatasetOptions = {}): StudyDataset {
  const referenceDate = options.referenceDate ?? toIsoDate(new Date());
  const dyadCount = options.dyadCount ?? DEMO_DYAD_COUNT;
  const random = createSeededRandom(options.seed ?? DEMO_SEED);

  const participants: Participant[] = [];
  const sessions: Session[] = [];
  const recordings: Recording[] = [];
  const questionnaires: Questionnaire[] = [];

  for (let index = 1; index <= dyadCount; index += 1) {
    const dyadId = code('D', index, 3);
    const childId = code('C', index, 3);
    const status = random.weighted<ParticipantStatus>([
      ['registered', 20],
      ['active', 45],
      ['completed', 28],
      ['withdrawn', 7],
    ]);

    const drafts = draftSessions(status, referenceDate, random);
    const firstSessionDate = drafts[0]?.scheduledOn ?? referenceDate;
    const earliestKnownDate = firstSessionDate < referenceDate ? firstSessionDate : referenceDate;
    const registeredOn = addDays(earliestKnownDate, -random.int(5, 20));

    participants.push(
      {
        id: childId,
        dyadId,
        role: 'child',
        status,
        ageMonths: random.int(30, 37),
        registeredOn,
      },
      {
        id: code('P', index, 3),
        dyadId,
        role: 'caregiver',
        status,
        ageMonths: null,
        registeredOn,
      },
    );

    drafts.forEach((draft, draftIndex) => {
      const sessionId = code('S', sessions.length + 1, 4);
      sessions.push({
        id: sessionId,
        dyadId,
        sequence: draftIndex + 1,
        status: draft.status,
        scheduledOn: draft.scheduledOn,
      });

      if (draft.status === 'completed') {
        const daysSinceSession = diffInDays(draft.scheduledOn, referenceDate);
        const qualityReview = draftQualityReview(daysSinceSession, random);
        recordings.push({
          id: code('R', recordings.length + 1, 4),
          sessionId,
          durationSeconds: random.int(480, 1200),
          qualityReview,
          mapping: draftMapping(qualityReview, daysSinceSession, random),
        });
      }
    });

    const questionnaireStatus = draftQuestionnaireStatus(status, random);
    const completedOn = addDays(registeredOn, random.int(1, 10));
    questionnaires.push({
      id: code('Q', index, 3),
      childId,
      type: 'CDI-III',
      status: questionnaireStatus,
      completedOn:
        questionnaireStatus === 'completed'
          ? completedOn > referenceDate
            ? referenceDate
            : completedOn
          : null,
    });
  }

  const tasks: ResearchTask[] = TASK_TEMPLATES.map((template, index) => ({
    id: code('T', index + 1, 3),
    title: template.title,
    category: template.category,
    status: template.status,
    dueOn: template.dueInDays === null ? null : addDays(referenceDate, template.dueInDays),
  }));

  return {
    origin: 'synthetic',
    asOf: referenceDate,
    participants,
    sessions,
    recordings,
    questionnaires,
    tasks,
  };
}

/** טוען נתוני הדגמה סינתטיים אל מאגר הנתונים, במקום הנתונים הקיימים. */
export async function loadDemoData(
  repository: StudyRepository,
  options: DemoDatasetOptions = {},
): Promise<void> {
  await repository.replaceDataset(generateDemoDataset(options));
}

import type { DiscoveredRecording, IsoDate, StudyDataset } from '../models';
import { researchLocalTime } from '../utils/researchTime';
import { excludeArchived } from './archive';
import { listChildren } from './participants';
import { buildRecordingRows } from './recordingTable';

/** הקידומת של כל מזהה סינתטי, כדי שלא ניתן יהיה לטעות בו כמזהה אמיתי. */
const DEMO_CLOUD_PREFIX = 'demo-cloud-';

/** קודים סינתטיים של נבדקים שאינם רשומים בנתוני ההדגמה (הדגמת קליטה ראשונית). */
export const DEMO_NEW_PARTICIPANT_CODES = ['9901', '09902', '9903a', '9903b'] as const;
/** קוד סינתטי ששני Wearers נושאים – כפילות אפשרית לבדיקה ידנית. */
export const DEMO_SHARED_WEARER_CODE = '9904';

function demoCloudId(index: number): string {
  return `${DEMO_CLOUD_PREFIX}${String(index).padStart(4, '0')}`;
}

/** מזהה Wearer סינתטי באורך ובתבנית של המזהה המוצפן שהשרת מחזיר. */
function demoWearerRef(index: number): string {
  return index.toString(16).padStart(16, '0');
}

function syntheticDuration(index: number): number {
  return 240 + ((index * 37) % 180) + 0.25;
}

/** מועד UTC סינתטי בבוקר יום ההקלטה; התאריך בירושלים זהה לתאריך שנבחר. */
function demoRecordedAt(date: IsoDate, minutes: number): string {
  const total = 6 * 60 + minutes;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date}T${pad(Math.floor(total / 60))}:${pad(total % 60)}:00Z`;
}

interface DemoFields {
  code: string | null;
  wearer: number | null;
  recordedAt: string | null;
  durationSeconds: number | null;
  issues?: DiscoveredRecording['issues'];
  processing?: DiscoveredRecording['processing'];
  availability?: DiscoveredRecording['availability'];
}

function retrieved(cloudId: string, fields: DemoFields): DiscoveredRecording {
  const local = researchLocalTime(fields.recordedAt);
  return {
    cloudId,
    retrieval: 'retrieved',
    issues: fields.issues ?? [],
    participantCode: fields.code,
    wearerRef: fields.wearer === null ? null : demoWearerRef(fields.wearer),
    recordedAt: fields.recordedAt,
    localDate: local?.date ?? null,
    localTime: local?.time ?? null,
    durationSeconds: fields.durationSeconds,
    processing: fields.processing ?? 'processed',
    availability: fields.availability ?? 'available',
  };
}

function failed(cloudId: string, issue: DiscoveredRecording['issues'][number]): DiscoveredRecording {
  return {
    cloudId,
    retrieval: 'failed',
    issues: [issue],
    participantCode: null,
    wearerRef: null,
    recordedAt: null,
    localDate: null,
    localTime: null,
    durationSeconds: null,
    processing: null,
    availability: null,
  };
}

/**
 * רשימת הקלטות סינתטית למצב ההדגמה בלבד, הנגזרת מנתוני ההדגמה באופן דטרמיניסטי.
 * היא כוללת דוגמה לכל מצב בשיוך: הקלטות שכבר סונכרנו, הקלטות חדשות לנבדקים קיימים
 * (כולל כמה הקלטות לאותו מפגש), נבדקים חדשים (אפסים מובילים, תאומים), קוד עם שני
 * Wearers, שם Wearer שאינו קוד, קודים דומים, הקלטה ללא מפגש בתאריכה, הקלטה ללא
 * מועד, העלאה שלא הושלמה, הקלטה בסל המחזור והקלטה שפרטיה לא נקראו.
 *
 * אין כאן נתוני מבט וכל הערכים סינתטיים. אסור להשתמש בפונקציה מחוץ למצב ההדגמה.
 */
export function buildDemoCloudListing(source: StudyDataset): DiscoveredRecording[] {
  const dataset = excludeArchived(source);
  const children = listChildren(dataset.participants);
  const rows = buildRecordingRows(dataset);
  const listing: DiscoveredRecording[] = [];
  let counter = 0;
  const nextId = () => demoCloudId((counter += 1));
  const wearerOfCode = new Map<string, number>();
  const wearerFor = (code: string) => {
    const known = wearerOfCode.get(code);
    if (known !== undefined) return known;
    const created = wearerOfCode.size + 1;
    wearerOfCode.set(code, created);
    return created;
  };

  // הקלטות שכבר סונכרנו: אותם פרטים כמו במחקר.
  const recordedAtById = new Map(dataset.recordings.map((entry) => [entry.id, entry.recordedAt]));
  for (const row of rows) {
    if (row.kind !== 'recording' || row.pupilCloudId === null || row.recordingId === null) continue;
    listing.push(
      retrieved(row.pupilCloudId, {
        code: row.participantCode,
        wearer: wearerFor(row.participantCode),
        recordedAt: recordedAtById.get(row.recordingId) ?? null,
        durationSeconds: row.durationSeconds,
      }),
    );
  }

  // הקלטות חדשות לנבדקים קיימים: לכל תנאי שהוצג ואין לו קובץ זמין, ביום המפגש.
  // ההקלטה הראשונה מקבלת גם המשך (הקלטה שנקטעה וחודשה) – שתי הקלטות לאותו מפגש.
  const missingRows = rows.filter((row) => row.kind === 'missing' && row.experimentDate !== null);
  missingRows.forEach((row, index) => {
    if (row.experimentDate === null) return;
    const wearer = wearerFor(row.participantCode);
    listing.push(
      retrieved(nextId(), {
        code: row.participantCode,
        wearer,
        recordedAt: demoRecordedAt(row.experimentDate, 10 + index),
        durationSeconds: index === 0 ? 61.5 : syntheticDuration(counter),
        processing: index === 1 ? 'processing' : 'processed',
      }),
    );
    if (index === 0) {
      listing.push(
        retrieved(nextId(), {
          code: row.participantCode,
          wearer,
          recordedAt: demoRecordedAt(row.experimentDate, 14),
          durationSeconds: syntheticDuration(counter),
        }),
      );
    }
  });

  // נבדקים שאינם רשומים בנתוני ההדגמה: אפשר לאשר את יצירתם.
  DEMO_NEW_PARTICIPANT_CODES.forEach((code, index) => {
    const wearer = wearerFor(code);
    const date: IsoDate = `2026-0${String(3 + (index % 2))}-1${String(index)}`;
    listing.push(
      retrieved(nextId(), {
        code,
        wearer,
        recordedAt: demoRecordedAt(date, 5),
        durationSeconds: syntheticDuration(counter),
      }),
    );
    listing.push(
      retrieved(nextId(), {
        code,
        wearer,
        recordedAt: demoRecordedAt(date, 20),
        durationSeconds: syntheticDuration(counter),
        // העלאה שלא הושלמה עדיין: ההפניה תיווצר כ"בהעברה".
        availability: index === 0 ? 'upload_incomplete' : 'available',
        processing: index === 0 ? 'processing' : 'processed',
      }),
    );
  });

  // קוד אחד, שני Wearers שונים: כפילות אפשרית.
  listing.push(
    retrieved(nextId(), {
      code: DEMO_SHARED_WEARER_CODE,
      wearer: 900,
      recordedAt: demoRecordedAt('2026-04-02', 0),
      durationSeconds: 300,
    }),
    retrieved(nextId(), {
      code: DEMO_SHARED_WEARER_CODE,
      wearer: 901,
      recordedAt: demoRecordedAt('2026-04-02', 30),
      durationSeconds: 288,
    }),
  );

  // שם Wearer שאינו קוד נבדק/ת: השם אינו מועבר, ונדרש שיוך ידני.
  listing.push(
    retrieved(nextId(), {
      code: null,
      wearer: 902,
      recordedAt: demoRecordedAt('2026-04-03', 0),
      durationSeconds: 276,
      issues: ['wearer_name_invalid'],
    }),
  );

  // קודים דומים לקודים במחקר: ללא סיומת תאומים, באותיות קטנות, ללא אפסים מובילים.
  const twin = children.find((child) => /^\d+[A-Za-z]$/.test(child.code));
  if (twin) {
    const digits = twin.code.slice(0, -1);
    listing.push(
      retrieved(nextId(), {
        code: digits,
        wearer: wearerFor(digits),
        recordedAt: demoRecordedAt('2026-04-04', 0),
        durationSeconds: 287,
      }),
    );
    const lower = twin.code.toLowerCase();
    if (lower !== twin.code) {
      listing.push(
        retrieved(nextId(), {
          code: lower,
          wearer: wearerFor(lower),
          recordedAt: demoRecordedAt('2026-04-04', 30),
          durationSeconds: 264,
        }),
      );
    }
  }
  const padded = children.find((child) => /^0+\d+$/.test(child.code));
  if (padded) {
    const unpadded = padded.code.replace(/^0+/, '');
    listing.push(
      retrieved(nextId(), {
        code: unpadded,
        wearer: wearerFor(unpadded),
        recordedAt: demoRecordedAt('2026-04-05', 0),
        durationSeconds: 318,
      }),
    );
  }

  // נבדק/ת קיים/ת, אך אין מפגש בתאריך ההקלטה; והקלטה ללא מועד התחלה.
  const sample = rows.find((row) => row.kind === 'recording');
  if (sample) {
    listing.push(
      retrieved(nextId(), {
        code: sample.participantCode,
        wearer: wearerFor(sample.participantCode),
        recordedAt: demoRecordedAt('2020-01-01', 0),
        durationSeconds: 296,
      }),
      retrieved(nextId(), {
        code: sample.participantCode,
        wearer: wearerFor(sample.participantCode),
        recordedAt: null,
        durationSeconds: 251,
        issues: ['recorded_at_missing'],
      }),
    );
  }

  // הקלטה בסל המחזור של Pupil Cloud, והקלטה שפרטיה לא נקראו.
  listing.push(
    retrieved(nextId(), {
      code: DEMO_NEW_PARTICIPANT_CODES[0],
      wearer: wearerFor(DEMO_NEW_PARTICIPANT_CODES[0]),
      recordedAt: demoRecordedAt('2026-03-10', 40),
      durationSeconds: 12,
      availability: 'trashed',
    }),
    failed(nextId(), 'fetch_timeout'),
  );

  return listing;
}

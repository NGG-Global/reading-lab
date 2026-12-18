# Reading Lab – data model

This document describes the research data model introduced in Phase 3. The
TypeScript definitions in `src/models/` are the source of truth; this document
explains them and records the decisions behind them.

All data in the application is synthetic and held in memory. The model contains
no names, birth dates, contact details or free-text notes.

## Study design in brief

Each child takes part in three experimental conditions in one session:

| Order | Condition type     | Activity                                          | Printed language  |
| ----- | ------------------ | ------------------------------------------------- | ----------------- |
| 1     | `fictional_script` | Independent exploration of a fictional-script book | Fictional script  |
| 2–3   | `hebrew`           | Shared reading, narrated in Hebrew                | Hebrew            |
| 2–3   | `english`          | Shared reading, narrated in Hebrew                | English           |

The fictional-script book always comes first. The two storybooks ("לא משנה מה" /
*No Matter What* and "החיבוק הכי שווה") follow in a counterbalanced order. After
the session the child's mother completes a CDI-III questionnaire.

## Entity relationship diagram

```mermaid
erDiagram
    FAMILY ||--o{ CHILD : "familyId (optional)"
    DYAD ||--|| CHILD : "dyadId"
    DYAD ||--|| CAREGIVER : "dyadId"
    CHILD ||--o{ SESSION : "childId"
    CHILD ||--o{ QUESTIONNAIRE : "childId"
    SESSION ||--|{ CONDITION : "sessionId (three expected)"
    SESSION ||--o{ RECORDING : "sessionId"
    SESSION |o--o{ QUESTIONNAIRE : "sessionId (optional)"
    CONDITION |o--o{ RECORDING : "conditionId (optional)"
    STORY |o--o{ CONDITION : "storyId (optional)"

    CHILD {
        string id PK "internal identifier"
        string code "research participant code"
        string dyadId
        string familyId "nullable"
        enum sex "male, female, unknown"
        list languageExposure "language + nullable percent"
        enum status "registered, active, completed, withdrawn"
        date registeredOn
        date archivedOn "nullable"
    }
    CAREGIVER {
        string id PK
        string dyadId
        string familyId "nullable"
        enum status
        date registeredOn
        date archivedOn "nullable"
    }
    SESSION {
        string id PK
        string childId FK
        int sequence
        enum status "scheduled, completed, cancelled"
        date experimentDate
        decimal ageMonths "nullable"
        string researcherId "nullable"
        string protocolVersion "nullable"
        enum assignedOrder "A-D, nullable"
        enum participation "unknown, none, partial, full"
        enum completionReason "nullable"
        list interruptionReasons
    }
    CONDITION {
        string id PK
        string sessionId FK
        enum type "fictional_script, hebrew, english"
        string storyId FK "nullable"
        enum printedLanguage "nullable"
        int presentationOrder "nullable"
        enum participation
        int spreadsPresented "nullable"
        enum interruptionReason "nullable"
    }
    RECORDING {
        string id PK "local recording identifier"
        string pupilCloudId "nullable"
        string sessionId FK
        string conditionId FK "nullable"
        decimal durationSeconds "nullable"
        enum availability
        enum qualityReview
        enum mapping
        enum aoiAnnotation
        list qualityFlags
    }
    QUESTIONNAIRE {
        string id PK
        string childId FK
        string sessionId FK "nullable"
        string type "CDI-III"
        string version "nullable"
        enum status "not_sent, sent, completed"
        date completedOn "nullable"
        decimal vocabularyScore "nullable"
        decimal grammaticalComplexityScore "nullable"
        decimal languageUseScore "nullable"
    }
    STORY {
        string id PK
        string titleHe
        string titleEn "configurable"
    }
```

`FAMILY` and `DYAD` are identifiers shared between records, not stored entities.
Children and caregivers are stored together in `StudyDataset.participants` as a
discriminated union on `role`.

## Design decisions

### The child is the research participant

- `Participant` is a union of `ChildParticipant` and `CaregiverParticipant`.
  Research attributes (`code`, `sex`, `languageExposure`) exist only on the child
  type, so the compiler prevents them from being read from a caregiver.
- Sessions and questionnaires reference `childId`. The dyad is reached through
  the child, so the relationship is stored once.
- A caregiver record is a role within one dyad, not a person. A parent of twins
  appears once in each dyad; the link between the two is `familyId`. No summary
  metric counts caregivers.
- `services/participants.ts` provides `listChildren`, `isChild`, `getFamilyKey`
  and `findSiblings`. Use them instead of filtering on `role` by hand.

### Identifiers and participant codes

- `id` is the internal unique identifier (`RL-C-014`). `code` is the research
  participant code and is always a string, stored exactly as entered: `007`
  keeps its leading zeros and `012A` keeps its letter suffix.
- Codes are never parsed as numbers. For duplicate detection only,
  `normalizeParticipantCode` compares codes without leading zeros and without
  regard to letter case, so `007` and `7` are reported as ambiguous while `012A`
  and `012B` remain distinct. The stored values are not changed.

### Sessions: an appointment is not participation

- `status` describes the appointment (`scheduled`, `completed`, `cancelled`).
  `participation` describes what the child actually did (`unknown`, `none`,
  `partial`, `full`). A completed appointment with `participation: 'none'` is a
  valid record – for example a child who refused to wear the glasses.
- `completionReason` holds one structured reason for how the session ended or
  why it did not take place. `interruptionReasons` lists everything that
  interrupted the experiment.
- `ageMonths` is recorded per session with decimal precision. No birth date is
  stored, so the age is entered, not calculated.
- A child may have any number of sessions; `sequence` orders them.

### Experimental conditions

- Every session has three condition records, one per `type`, whatever the
  session status. A condition that was not presented is recorded with
  `participation: 'none'`; a condition that has not been observed yet is
  recorded with `participation: 'unknown'` and `null` details. Missing conditions
  are therefore visible instead of absent.
- `type` identifies the expected condition. `storyId` and `printedLanguage`
  record what was observed and are separate variables: the same story is read in
  Hebrew by some children and in English by others.
- `presentationOrder` is the observed position (1–3), `null` when unknown or
  when the condition was not presented.
- `buildSessionConditionOverview` always returns three slots in a fixed order,
  including a placeholder when a record is missing altogether.

### Recordings

- A recording belongs to a session and, when known, to one condition. Several
  recordings may reference the same condition, because a recording can be
  interrupted and restarted.
- Four independent variables describe a recording and must not be merged:

  | Field           | Question it answers                  | Values                                                              |
  | --------------- | ------------------------------------ | ------------------------------------------------------------------- |
  | `availability`  | Do we have the file?                 | `available`, `pending_transfer`, `missing`, `corrupted`             |
  | `qualityReview` | Is the recording good enough to use? | `not_reviewed`, `approved`, `requires_review`, `unusable`           |
  | `mapping`       | Was gaze mapped onto the book?       | `not_started`, `in_progress`, `completed`, `failed`, `not_applicable` |
  | `aoiAnnotation` | Were areas of interest annotated?    | `not_started`, `in_progress`, `completed`, `not_applicable`         |

  An approved recording can still fail mapping. Mapping progress is measured
  against available, approved recordings for which mapping applies.
- `qualityFlags` holds structured observations (`poor_calibration`,
  `gaze_data_loss`, `recording_interrupted`, …).
- `pupilCloudId` is an opaque optional string. There is no Pupil Cloud
  integration in this phase.

### CDI-III questionnaire

- One record per child, optionally linked to a session.
- The three scores are **raw values as entered**. The application defines no
  scoring rules, no normative values, no percentiles and no maximum scores for
  the Hebrew questionnaire, and validation applies no upper limit.
- A score of `0` is a real result. A score that was not entered is `null`.
- `completedOn` is kept only for a completed questionnaire. A completed
  questionnaire without a date means the date is unknown; a date on a
  questionnaire that was not completed is reported as a data issue.

### Null is not zero

Every value that may be unavailable is typed `T | null`. `null` means "not
known" or "not recorded"; `0` means a measured zero. The rule holds end to end:

- Models: `ageMonths`, `durationSeconds`, `spreadsPresented`, questionnaire
  scores, exposure percentages, `presentationOrder`.
- Calculations: mapping progress is `null` when no recording is eligible, and
  `0` only when eligible recordings exist and none is mapped.
- Display: a missing value is shown as "–" (`MISSING_VALUE`), never as `0`.

### Counterbalancing

`services/studyProtocol.ts` defines the four orders. The fictional-script book
precedes both storybooks in every order.

| Order | Second position           | Third position            |
| ----- | ------------------------- | ------------------------- |
| A     | No Matter What – Hebrew   | Other story – English     |
| B     | No Matter What – English  | Other story – Hebrew      |
| C     | Other story – Hebrew      | No Matter What – English  |
| D     | Other story – English     | No Matter What – Hebrew   |

- `Session.assignedOrder` stores the plan. The condition records store what was
  observed. `deriveObservedOrder` recovers the observed order, or returns `null`
  when it cannot be determined.
- The English display name of the second storybook is configurable
  (`createStoryCatalogue({ secondStoryTitleEn })`, `renameStory`). Story
  identifiers never change, so renaming does not affect stored conditions.

### Deviations and data issues are reported, never corrected

Two pure services inspect a dataset and return findings. Neither changes,
rejects or removes a record, and the repository stores data exactly as given.

- `detectProtocolDeviations` / `collectProtocolDeviations`
  (`services/counterbalancing.ts`): fictional script not first or skipped,
  printed language that does not match the condition, story repeated or unknown,
  duplicate position, observed order different from the assigned order. Missing
  documentation is not a deviation.
- `validateDataset` (`services/datasetValidation.ts`): duplicate identifiers,
  duplicate or ambiguous participant codes, broken references, a caregiver
  referenced as a child, missing or duplicate condition records, a recording
  attached to a condition of another session, a questionnaire attached to
  another child's session, impossible values and contradictory statuses.

`computeDataQualityReport` summarises both, together with presented conditions
that have no available recording, for the dashboard.

## Editing, archiving and undo

Phase 4 lets the team edit records in memory. The rules follow from the model:

- **Changes are batches.** A user action produces one `DatasetChanges` value
  (`models/changes.ts`) – records to add or replace, by identifier – which the
  repository applies in a single step (`StudyRepository.applyChanges`). The
  pure builders live in `services/*Editing.ts`; they turn a validated form
  draft into changes and never touch the dataset themselves.
- **Forms hold text, models hold values.** Numeric fields are edited as text
  and parsed by `parseOptionalNumber`: an empty field becomes `null`, never
  zero, and text that is not a number is rejected rather than converted.
- **Participant codes are checked on entry.** A code that already exists is
  rejected, and so is a code that differs from an existing one only by leading
  zeros or letter case. The code itself is stored exactly as typed.
- **Warnings do not block.** Protocol deviations and contradictory statuses in
  a session form are shown as points to check; the data is saved as entered.
- **Nothing is deleted.** A participant is archived (`archivedOn`), which hides
  the dyad from the table and from the summary metrics (`excludeArchived`) and
  keeps every session, recording and questionnaire. The only removal is a
  recording *reference*; the application holds no files.
- **Recordings are references.** The interface records metadata and statuses
  only. There is no video upload.
- **Undo covers the most recent change.** The provider keeps the dataset as it
  was before the last change and restores it on request.
- **Everything is temporary.** Edits live in memory and are lost on reload; a
  notice says so for as long as local changes exist.

### Overall research status

The participants table shows one derived status per child
(`services/participantTable.ts`). It is a working aid for the team, not a
research variable, and its rules are provisional:

| Status              | Rule                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| `archived`          | The record was archived.                                                                               |
| `withdrawn`         | The child withdrew from the study.                                                                     |
| `awaiting_session`  | No session has been recorded.                                                                          |
| `session_scheduled` | No session with participation yet, and one is scheduled.                                               |
| `needs_attention`   | A session was cancelled or had no documented participation, a presented condition has no available recording, or mapping failed. |
| `in_processing`     | The child took part; the questionnaire, quality review or mapping is still pending.                    |
| `data_complete`     | Recordings are available and approved, mapping is complete and the questionnaire was completed.         |

The status looks at the latest session in which the child took part. It does
not judge data quality beyond the recorded statuses and involves no scores.

## Synthetic demonstration data

`generateDemoDataset` is deterministic for a given reference date and seed. It
produces a valid dataset (no data issues) that deliberately contains the
situations listed in `DEMO_SCENARIOS`: a refusal to wear the glasses followed by
a second session, partial participation, twins, a restarted recording, a
condition without a recording, missing, untransferred and corrupted files, a
failed mapping, two protocol deviations, a child without a questionnaire record,
unknown sex and unreported exposure percentages, an undocumented session,
cancellations, a questionnaire score of zero and scores that were not entered.

All demo values – ages, durations, spread counts, questionnaire scores,
researcher identifiers and versions – are arbitrary. They say nothing about the
study, the books or the CDI-III scale.

## Open questions for the research team

These points were decided provisionally and should be confirmed:

1. **English title of the second storybook.** "The Best Hug" is used as the
   default display name and is configurable.
2. **Fictional-script book.** It is recorded with `storyId: null`, because its
   relationship to the two storybooks was not specified.
3. **Reason and flag vocabularies.** The lists of completion reasons,
   interruption reasons and quality flags are a first proposal.
4. **Mapping eligibility.** Mapping progress is measured against available,
   approved recordings. Whether mapping applies to the fictional-script
   condition is not assumed either way; `not_applicable` is available per
   recording.
5. **Participating children.** Counted as children who have not withdrawn and
   took part, fully or partially, in at least one session.
6. **Ambiguous codes.** Codes that differ only by leading zeros or letter case
   are flagged for review. Confirm that this matches the lab's coding scheme.
7. **CDI-III.** Score ranges, scoring rules and the questionnaire version in use
   are unknown to the application and must come from the research team.
8. **Language exposure.** Languages are stored as ISO 639-1 codes with an
   optional percentage. Confirm the level of detail required.
9. **Overall research status.** The rules in the table above, in particular
   what counts as "data complete" and which situations need attention, are a
   first proposal.
10. **Dashboard links.** A metric opens the participants table with the closest
    matching filter. Metrics that count sessions or recordings lead to the
    children who own them, so the number of rows can differ from the metric.
11. **Archived records.** Archived participants are excluded from the summary
    metrics. Confirm that this is the intended treatment.

## מילון נתונים

המילון מתאר את השדות כפי שהם מוגדרים ב-`src/models/`. ערך חסר נשמר תמיד כ-`null`
ולעולם לא כאפס.

### נבדק/ת (ילד/ה) – `ChildParticipant`

| שדה                | סוג              | חובה | תיאור                                                                                       |
| ------------------ | ---------------- | ---- | ------------------------------------------------------------------------------------------- |
| `id`               | מחרוזת           | כן   | מזהה פנימי ייחודי, למשל `RL-C-014`. אינו קוד הנבדק.                                         |
| `code`             | מחרוזת           | כן   | קוד הנבדק במחקר. נשמר כפי שהוזן, כולל אפסים מובילים וסיומת אות (`007`, `012A`).             |
| `dyadId`           | מחרוזת           | כן   | קוד הצמד: הילד/ה וההורה המלווה.                                                             |
| `familyId`         | מחרוזת או `null` | לא   | מזהה משפחה משותף לתאומים ולאחים. `null` – לא הוגדר.                                         |
| `role`             | `child`          | כן   | תפקיד הרשומה. ילד/ה הוא/היא הנבדק/ת במחקר.                                                  |
| `sex`              | ערך מרשימה       | כן   | `male` – בן, `female` – בת, `unknown` – לא ידוע.                                            |
| `languageExposure` | רשימה            | כן   | חשיפה לשפות. רשימה ריקה – לא דווח.                                                          |
| `status`           | ערך מרשימה       | כן   | סטטוס הרישום: `registered` – רשום/ה, `active` – בתהליך, `completed` – סיים/ה, `withdrawn` – פרש/ה. |
| `registeredOn`     | תאריך            | כן   | תאריך הרישום למחקר, בתבנית `YYYY-MM-DD`.                                                    |

המודל אינו כולל שם, תאריך לידה, טלפון, כתובת או הערות חופשיות.

### חשיפה לשפה – `LanguageExposure`

| שדה        | סוג            | חובה | תיאור                                                             |
| ---------- | -------------- | ---- | ----------------------------------------------------------------- |
| `language` | מחרוזת         | כן   | קוד שפה לפי ISO 639-1, למשל `he`, `en`, `ru`, `ar`.               |
| `percent`  | מספר או `null` | לא   | אחוז החשיפה המשוער (0–100). `null` – לא דווח; אפס הוא ערך מדווח. |

רשומת הילד/ה כוללת גם את השדה `archivedOn` (תאריך או `null`, לא חובה): תאריך
ההעברה לארכיון. `null` – הרשומה פעילה. רשומה בארכיון אינה נמחקת; היא מוסתרת
מהטבלה ואינה נכללת במדדי הסיכום. אותו שדה קיים גם ברשומת ההורה המלווה.

### הורה מלווה – `CaregiverParticipant`

| שדה            | סוג              | חובה | תיאור                                                     |
| -------------- | ---------------- | ---- | --------------------------------------------------------- |
| `id`           | מחרוזת           | כן   | מזהה פנימי ייחודי, למשל `RL-P-014`.                       |
| `dyadId`       | מחרוזת           | כן   | קוד הצמד שאליו הרשומה שייכת.                              |
| `familyId`     | מחרוזת או `null` | לא   | מזהה המשפחה, זהה לזה של הילד/ה.                           |
| `role`         | `caregiver`      | כן   | רשומה נלווית. הורה מלווה אינו/ה נספר/ת כנבדק/ת או כילד/ה. |
| `status`       | ערך מרשימה       | כן   | סטטוס הרישום של הצמד.                                     |
| `registeredOn` | תאריך            | כן   | תאריך הרישום.                                             |

### מפגש – `Session`

| שדה                   | סוג              | חובה | תיאור                                                                                                   |
| --------------------- | ---------------- | ---- | ------------------------------------------------------------------------------------------------------- |
| `id`                  | מחרוזת           | כן   | מזהה המפגש, למשל `RL-S-0042`.                                                                           |
| `childId`             | מחרוזת           | כן   | המזהה הפנימי של הילד/ה.                                                                                 |
| `sequence`            | מספר שלם         | כן   | המספר הסידורי של המפגש עבור הילד/ה (1, 2, …).                                                           |
| `status`              | ערך מרשימה       | כן   | מצב הפגישה: `scheduled` – מתוכנן, `completed` – הושלם, `cancelled` – בוטל.                              |
| `experimentDate`      | תאריך            | כן   | תאריך הניסוי, או התאריך המתוכנן.                                                                        |
| `ageMonths`           | מספר או `null`   | לא   | גיל הילד/ה בחודשים ביום הניסוי, בדיוק עשרוני (למשל 33.4).                                               |
| `researcherId`        | מחרוזת או `null` | לא   | מזהה החוקר/ת שערך/ה את המפגש. מזהה בלבד, ללא שם.                                                        |
| `protocolVersion`     | מחרוזת או `null` | לא   | גרסת פרוטוקול הניסוי.                                                                                   |
| `assignedOrder`       | A–D או `null`    | לא   | סדר האיזון שהוקצה למפגש.                                                                                |
| `participation`       | ערך מרשימה       | כן   | מידת ההשתתפות בפועל: `unknown` – לא ידוע, `none` – ללא, `partial` – חלקית, `full` – מלאה.               |
| `completionReason`    | ערך או `null`    | לא   | כיצד הסתיים המפגש או מדוע לא התקיים (ראו להלן).                                                         |
| `interruptionReasons` | רשימה            | כן   | הסיבות שבגללן הניסוי הופסק או לא הושלם. רשימה ריקה – ללא הפרעה.                                         |

מפגש שהושלם אינו מעיד על השתתפות: ייתכן מפגש במצב `completed` שמידת ההשתתפות בו `none`.

**ערכי `completionReason`:** `protocol_completed` – הפרוטוקול הושלם; `ended_early` –
המפגש הופסק לפני סיומו; `not_started` – הניסוי לא התחיל; `no_show` – המשפחה לא
הגיעה; `illness` – מחלה; `family_cancelled` – בוטל על ידי המשפחה; `lab_cancelled` –
בוטל על ידי המעבדה.

**סיבות הפסקה (`InterruptionReason`):** `refused_glasses` – סירוב להרכיב את המשקפיים;
`removed_glasses` – הסרת המשקפיים במהלך הניסוי; `child_distress` – אי־נוחות או בכי;
`child_fatigue` – עייפות; `loss_of_interest` – אובדן עניין; `caregiver_request` –
בקשת ההורה; `technical_failure` – תקלה טכנית; `time_limit` – מגבלת זמן; `other` –
סיבה אחרת.

### תנאי ניסוי – `ExperimentalCondition`

| שדה                  | סוג                | חובה | תיאור                                                                                                |
| -------------------- | ------------------ | ---- | ---------------------------------------------------------------------------------------------------- |
| `id`                 | מחרוזת             | כן   | מזהה התנאי, למשל `RL-X-0126`.                                                                        |
| `sessionId`          | מחרוזת             | כן   | המפגש שאליו התנאי שייך.                                                                              |
| `type`               | ערך מרשימה         | כן   | התנאי הצפוי: `fictional_script` – ספר בכתב מומצא, `hebrew` – ספר בעברית, `english` – ספר באנגלית.    |
| `storyId`            | מחרוזת או `null`   | לא   | זהות הסיפור שהוצג. בתנאי הכתב המומצא הערך `null`.                                                    |
| `printedLanguage`    | ערך או `null`      | לא   | שפת ההדפסה של הספר שהוצג בפועל. משתנה נפרד מזהות הסיפור.                                             |
| `presentationOrder`  | 1–3 או `null`      | לא   | המקום שבו הוצג התנאי במפגש. `null` – לא ידוע או שהתנאי לא הוצג.                                      |
| `participation`      | ערך מרשימה         | כן   | מידת ההשתתפות בתנאי: `unknown`, `none`, `partial`, `full`.                                           |
| `spreadsPresented`   | מספר שלם או `null` | לא   | מספר הכפולות שהוצגו, אם ידוע. אפס – לא הוצגה אף כפולה; `null` – לא תועד.                             |
| `interruptionReason` | ערך או `null`      | לא   | הסיבה להפסקת התנאי, אם הופסק.                                                                        |

לכל מפגש שלוש רשומות תנאי, גם כאשר תנאי לא הוצג או שאין לו הקלטה.

### הקלטה – `Recording`

| שדה               | סוג              | חובה | תיאור                                                                                                             |
| ----------------- | ---------------- | ---- | ----------------------------------------------------------------------------------------------------------------- |
| `id`              | מחרוזת           | כן   | מזהה ההקלטה המקומי, למשל `RL-R-0310`.                                                                             |
| `pupilCloudId`    | מחרוזת או `null` | לא   | מזהה ההקלטה ב-Pupil Cloud, אם קיים.                                                                               |
| `sessionId`       | מחרוזת           | כן   | המפגש שבו בוצעה ההקלטה.                                                                                           |
| `conditionId`     | מחרוזת או `null` | לא   | תנאי הניסוי שההקלטה שייכת לו. ייתכנו כמה הקלטות לאותו תנאי.                                                       |
| `durationSeconds` | מספר או `null`   | לא   | משך ההקלטה בשניות. `null` – לא ידוע.                                                                              |
| `availability`    | ערך מרשימה       | כן   | זמינות הקובץ: `available` – זמינה, `pending_transfer` – ממתינה להעברה, `missing` – חסר, `corrupted` – פגום.       |
| `qualityReview`   | ערך מרשימה       | כן   | בקרת איכות: `not_reviewed` – טרם נבדקה, `approved` – אושרה, `requires_review` – דורשת בדיקה, `unusable` – אינה שמישה. |
| `mapping`         | ערך מרשימה       | כן   | מיפוי: `not_started` – טרם התחיל, `in_progress` – בתהליך, `completed` – הושלם, `failed` – נכשל, `not_applicable` – לא רלוונטי. |
| `aoiAnnotation`   | ערך מרשימה       | כן   | סימון אזורי עניין: `not_started`, `in_progress`, `completed`, `not_applicable`.                                   |
| `qualityFlags`    | רשימה            | כן   | הערות איכות מובנות. רשימה ריקה – ללא הערות.                                                                       |

איכות ההקלטה והצלחת המיפוי הן שני משתנים נפרדים: הקלטה שאושרה בבקרת האיכות
עשויה להיכשל במיפוי.

**הערות איכות (`QualityFlag`):** `poor_calibration` – כיול לקוי; `gaze_data_loss` –
אובדן נתוני מבט; `glasses_displaced` – המשקפיים זזו ממקומם;
`scene_camera_obstructed` – מצלמת הסצנה הוסתרה; `book_out_of_view` – הספר מחוץ
לשדה הצילום; `recording_interrupted` – ההקלטה נקטעה; `short_duration` – הקלטה
קצרה; `other` – אחר.

### שאלון CDI-III – `Questionnaire`

| שדה                          | סוג              | חובה | תיאור                                                                  |
| ---------------------------- | ---------------- | ---- | ---------------------------------------------------------------------- |
| `id`                         | מחרוזת           | כן   | מזהה השאלון, למשל `RL-Q-014`.                                          |
| `childId`                    | מחרוזת           | כן   | הילד/ה שהשאלון מתייחס אליו/ה.                                          |
| `sessionId`                  | מחרוזת או `null` | לא   | המפגש שלאחריו מולא השאלון, אם ידוע.                                    |
| `type`                       | `CDI-III`        | כן   | סוג השאלון.                                                            |
| `version`                    | מחרוזת או `null` | לא   | גרסת השאלון.                                                           |
| `status`                     | ערך מרשימה       | כן   | `not_sent` – טרם נשלח, `sent` – נשלח, `completed` – הושלם.             |
| `completedOn`                | תאריך או `null`  | לא   | תאריך המילוי. קיים רק כאשר השאלון הושלם; `null` בשאלון שהושלם – התאריך אינו ידוע. |
| `vocabularyScore`            | מספר או `null`   | לא   | ציון גולמי – אוצר מילים.                                               |
| `grammaticalComplexityScore` | מספר או `null`   | לא   | ציון גולמי – מורכבות דקדוקית.                                          |
| `languageUseScore`           | מספר או `null`   | לא   | ציון גולמי – שימוש בשפה.                                               |

הציונים נשמרים כפי שהוזנו. המערכת אינה מחשבת ציונים, אינה מגדירה ציון מרבי ואינה
כוללת נורמות או אחוזונים. ציון אפס הוא תוצאה; ציון שלא הוזן נשמר כ-`null`.

### ספר סיפור – `Story`

| שדה       | סוג    | חובה | תיאור                                                       |
| --------- | ------ | ---- | ----------------------------------------------------------- |
| `id`      | מחרוזת | כן   | מזהה קבוע של הסיפור (`no_matter_what`, `best_hug`).         |
| `titleHe` | מחרוזת | כן   | שם הספר בעברית.                                             |
| `titleEn` | מחרוזת | כן   | שם התצוגה באנגלית. ניתן לשינוי בלי לשנות את המזהה.          |

### סדרי האיזון – `CounterbalancingOrder`

הספר בכתב המומצא מוצג תמיד ראשון. ההקראה בשני תנאי הקריאה המשותפת היא בעברית.

| סדר | ספר סיפור ראשון              | ספר סיפור שני                |
| --- | ---------------------------- | ---------------------------- |
| A   | לא משנה מה – מודפס בעברית    | הספר השני – מודפס באנגלית    |
| B   | לא משנה מה – מודפס באנגלית   | הספר השני – מודפס בעברית     |
| C   | הספר השני – מודפס בעברית     | לא משנה מה – מודפס באנגלית   |
| D   | הספר השני – מודפס באנגלית    | לא משנה מה – מודפס בעברית    |

### חריגות פרוטוקול – `ProtocolDeviationCode`

| קוד                             | משמעות                                               |
| ------------------------------- | ---------------------------------------------------- |
| `fictional_script_not_first`    | הספר בכתב המומצא לא הוצג ראשון.                      |
| `fictional_script_skipped`      | הספר בכתב המומצא לא הוצג, אף שהוצגו ספרי סיפור.      |
| `printed_language_mismatch`     | שפת ההדפסה שתועדה אינה תואמת את סוג התנאי.           |
| `unknown_story`                 | הסיפור שתועד אינו בקטלוג ספרי המחקר.                 |
| `story_repeated`                | אותו סיפור הוצג בשני תנאי הקריאה המשותפת.            |
| `duplicate_presentation_order`  | שני תנאים תועדו באותו מקום בסדר ההצגה.               |
| `order_differs_from_assignment` | סדר ההצגה שנצפה שונה מסדר האיזון שהוקצה.             |

חריגה מדווחת בלבד. הנתונים שנצפו נשמרים כפי שתועדו ואינם מתוקנים או נדחים.

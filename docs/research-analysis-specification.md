# Research analysis specification

**Status.** Requirements recorded at the request of the research team during
Phase 10A. **Implemented so far (synthetic data only):** the raw H3 page-turn
coding (Phase 11), the H3 observation in the classification queue, the
adjudication of one outcome per child, H3 eligibility and the two H3 files
`H3_Binomial_Test.csv` and `Exclusions.csv` in the demo workspace (Phase 10C,
section 4); the stimulus library of versioned reference images and the manual
spread timeline of each recording (Phase 12, section 5); the in-memory import
and checking of local gaze files with an explicit column mapping and the
approval of mapped sections (Phase 13, section 5); and, in the same phase, the
print-attention ratios, H1 and H2 eligibility, and the files
`H1_Paired_T_Test.csv`, `H2_Multiple_Regression.csv`,
`Daniel_Test_Master.csv`, `Exclusions.csv` (all three hypotheses) and
`Data_Dictionary.csv`, previewed on the analysis page and downloadable in the
demo workspace only (sections 2, 3 and 6); the import of native Pupil Cloud
enrichment exports by their documented headers, with exact nanosecond times,
a verified join of AOI assignments, seven gaze categories and approvals that
lapse when their interpretation changes (Phase 13B, section 5; not yet tested
on a genuine export); `Recording_Metrics.csv` and `Spread_Metrics.csv` (Phase
14); and `Fixations.csv` with `AOI_Metrics.csv` (Phase 18E). **Everything else
in this document is not implemented.** It is binding for the
design of every later phase that touches fixations, annotations, derived
metrics, eligibility or analysis exports. Where it needs a decision that has
not been made, it says so (section 9); those gaps must be closed in writing
before the corresponding feature is built.

The application does not perform inferential statistics. Its purpose is to
prepare **clean, traceable, research-ready datasets** for analysis in **JASP**
(and, equally, R or Python). Statistical tests are run outside the application.

## 1. Rules that apply to every hypothesis

1. **The participant (the child) is the statistical unit.** Fixations, spreads
   and recordings are nested within participants and are never treated as
   independent observations or as participants.
2. **Four separate layers**, stored and exported separately, never merged into
   one value:
   | Layer | Examples | Who produces it |
   | ----- | -------- | --------------- |
   | Raw data | Fixations with start, duration and AOI hit; recording metadata | Pupil Cloud exports (by a reviewed import) |
   | Human annotations | Spread segments, AOI definitions, page-turn coding, quality review | Researchers, with coder ID and version |
   | Derived metrics | `pa_he`, `pa_en`, `pa_mean`, `hebrew_consistent` | Pure, tested functions over the two layers above |
   | Analysis eligibility | `eligible_h1`, `eligible_h2`, `eligible_h3` with a reason | Explicit rules, and researcher decisions where the rule asks for one |
3. **Separate eligibility per hypothesis.** A participant excluded from H1 may
   still be eligible for H2 or H3, and the reverse. Missing data in one
   condition never removes a participant from the whole study.
4. **Missing is not zero.** A value that cannot be computed is missing (empty
   cell), never `0`. This continues the existing rule of the data model
   ("Null is not zero").
5. **Provenance is preserved** for every derived value: measurement units, the
   source recording IDs (internal and Pupil Cloud), the reference image
   version, the AOI version, and for human coding the coder ID (researcher
   code), the coding version and when it was coded.
6. **Nothing is invented or corrected silently.** No imputation, no
   residualisation, no automatic outlier removal, no scoring rules or norms that
   the research team has not specified in writing.

## 2. H1 – Print attention across writing systems

**Test (in JASP):** Paired Samples t-test of `pa_he` against `pa_en`.

For each participant and each condition (Hebrew book, English book):

```
PA_HE = text_fixation_ms_he / (text_fixation_ms_he + illustration_fixation_ms_he)
PA_EN = text_fixation_ms_en / (text_fixation_ms_en + illustration_fixation_ms_en)
```

- `text_fixation_ms_*` and `illustration_fixation_ms_*` are **sums of valid
  fixation durations in milliseconds**, aggregated across **all approved,
  non-overlapping spreads and recording segments** of that condition, **before**
  the ratio is calculated.
- **Do not average per-spread percentages.** A spread with long looking must
  weigh more than a short one; averaging ratios would weigh them equally.
- If the denominator (`text + illustration`) is **0**, the ratio is **missing**.
- If illustration fixations exist (> 0) and print fixations are 0, the ratio is
  **0** (a real observed zero, not missing).
- Several recordings of one condition (a restarted recording) contribute their
  approved, non-overlapping segments to the same sums; no segment is counted
  twice.
- Export: one row per participant with `pa_he` and `pa_en` (and the sums they
  were computed from, for traceability).

**As built (Phase 13, synthetic data only).** `services/printAttention.ts`
sums the print and illustration durations of the approved, counted sections
of one session per child and printed language, then takes the ratio; a
per-section ratio is never computed. A zero denominator and a language with no
counted section are missing; print 0 with illustration is 0. When a child has
counted sections in more than one session, the researcher chooses the session
on the page; values are never averaged across sessions, and until a choice is
made they stay missing (`session_selection_required`). A child is eligible for
H1 when both ratios of the selected session exist. The required check: Hebrew
segments (1000, 9000) and (1000, 39000) and English (3000, 47000), in
milliseconds of print and illustration, give `pa_he` 0.04, `pa_en` 0.06,
`pa_mean` 0.05 and `pa_he_minus_en` −0.02 (`printAttention.test.ts`). Averaging
the two Hebrew segments' ratios would have given 0.0625.

**Native export check (Phase 13B, synthetic data only).** Synthetic files in
the documented Reference Image Mapper and AOI formats with Hebrew print
1,500 ms and illustration 8,500 ms (two sections) and English print 800 ms and
illustration 9,200 ms give `pa_he` 0.15, `pa_en` 0.08, `pa_mean` 0.115 and
`pa_he_minus_en` 0.07, while the page-number, off-page, off-book, unmapped and
two-label fixations of the same files are kept out (`pupilExport.test.ts`, and
on screen in `analysisPage.test.tsx`).

## 3. H2 – Language development and print attention

**Test (in JASP):** Multiple Linear Regression, controlling for chronological
age.

- **Dependent variable:** `pa_mean = (pa_he + pa_en) / 2`.
- **Predictors:**
  - CDI-III expressive vocabulary **raw** score – subject to confirmation of the
    Hebrew questionnaire scoring protocol. Today the model stores the raw values
    as entered (`Questionnaire.vocabularyScore`, `grammaticalComplexityScore`,
    `languageUseScore`); which of them is the "expressive vocabulary" score, and
    how it is obtained, must be confirmed (section 9).
  - Age in months at the experiment date. Today this is
    `Session.ageMonths`, entered by the researcher; no birth date is stored, by
    design (privacy rule 2). The exported age is that value, unchanged.
- **Preserve the original age variable.** Do not centre, standardise or
  residualise any variable automatically; the analyst does that in JASP if
  needed.
- **Do not invent questionnaire scoring rules.** The existing rule stands:
  CDI-III scores are raw values as entered, with no norms, percentiles or
  maximum scores.

**As built (Phase 13, synthetic data only).** A child is eligible for H2 when
`pa_mean` exists (both ratios), the selected session has an age in months, the
child has exactly one CDI-III questionnaire with status `completed` and a
`vocabularyScore`, **and** a researcher has confirmed on the analysis page that
`vocabularyScore` is the raw expressive vocabulary score under the agreed
scoring protocol. The confirmation is held in memory and is off by default, so
until the team confirms question 4 below no child is eligible for H2. The
score and the age are exported as entered; a score is never inferred from the
questionnaire's completion status, and nothing is centred or residualised.

## 4. H3 – First independent page-turn direction

**Test (in JASP):** Exact Binomial Test of `hebrew_consistent` against
probability 0.5.

The researcher manually codes, in the video of the **fictional-script book**
(`fictional_script` condition), the child's **first independent page turn**.

**Raw coding (human annotation):**

| Field | Values / unit |
| ----- | ------------- |
| `first_turn_direction` | `left_to_right`, `right_to_left`, `no_turn`, `assisted`, `unclear`, `not_reviewed` – the **physical** direction of the page movement **from the child's viewpoint** |
| `presented_open_at_middle` | Whether the book was presented open at the middle: yes / no / unknown |
| `first_turn_time_ms` | Time of the event, in milliseconds from the start of the identified recording (with that recording's ID) |
| `coder_id` | Researcher code of the coder |
| `coding_version` | Version of the coding scheme / convention used |

**Derived variable `hebrew_consistent`:**

| Raw direction | `hebrew_consistent` |
| ------------- | ------------------- |
| `left_to_right` | `1` – physical page movement from left to right, consistent with advancing through a Hebrew book |
| `right_to_left` | `0` |
| `no_turn`, `assisted`, `unclear`, `not_reviewed` | missing – no valid independent page turn |

- The raw direction is always stored; the derived value is computed from it,
  never typed in.
- The **direction convention is documented and configurable**: if the protocol
  changes (for example how "left" is defined for a book presented open at the
  middle), the convention gets a new version, and every exported row states the
  convention version it was derived with. Earlier codings are never rewritten.

**Implementation (Phase 11).** `PageTurnCoding` (`src/models/pageTurn.ts`),
table `page_turn_codings` (migration 0008); see `docs/data-model.md`
("Page-turn coding"). Points where the implementation makes the table above
concrete:

- `not_reviewed` is **not stored**: it is the state of a condition without an
  active coding. The stored directions are the other five.
- `first_turn_time_ms` is stored with the `recordingId` it was measured in; a
  time without a recording, or a time for `no_turn`, is refused.
- `coding_version` is set to `1` at creation and never changes. Convention 1 is
  the table above. `hebrew_consistent` is derived on screen by
  `deriveHebrewConsistent` and never stored; an unknown version derives
  nothing.
- A second coder adds a second coding. Several active codings of one condition
  are shown side by side; none is chosen, and no agreement statistic is
  computed (question 7).
- Phase 11 left eligibility and the export open; Phase 10C closes them as
  described below.

**Implementation (Phase 10C).** Migration 0010, `services/h3Assessment.ts`,
`services/h3DecisionEditing.ts`, `components/h3/`; see `docs/data-model.md`
("Page-turn coding" and "H3 adjudication"). Points where the implementation
makes this section concrete:

- **Observation (coding version 2).** Recorded in the classification queue
  next to the video of a fictional-script clip: the physical direction from
  the child's viewpoint (`left_to_right`, `right_to_left`, `no_turn`,
  `unclear`; the labels name the side the sheet moved from and to), assistance
  (`independent`, `assisted`, `unknown`) as a separate field, whether the start
  of the presentation was captured (yes / no / unknown), presentation open at
  the middle, the source clip and the video time in milliseconds when it is
  observable. The time is player time of the local video, taken from the
  paused player and correctable; it is **not** an eye-tracker timestamp and
  not frame-accurate. The reviewer is the signed-in member; the review time is
  set by the database.
- **Convention version 2** equals version 1 for the direction: the sheet
  moving from the child's left to the right is 1, the reverse 0. The version
  is kept on every observation. The first-turn code derived from an
  observation is `assisted` when assistance was `assisted`, and `unclear` when
  assistance is `unknown` for a visible direction.
- **One outcome per child.** Several clips, sessions or reviewers never yield
  several rows. Observations are ordered by session number, the clip's start
  instant and the video time, never by identifier. An assisted first action, a
  start that was not captured, uncertain chronology, a later clip, a
  non-standard presentation, several sessions and conflicting observations are
  **flags for adjudication**: the application never takes a later action by
  itself.
- **Eligibility.** A child is eligible only through an explicit decision of a
  team member that approves one observation whose first turn is
  `left_to_right` or `right_to_left`, with a reason code whenever a flag
  applies. Everything else is excluded with a reason code and is missing in
  the analysis, never 0. Eligibility does not depend on mapping, AOI
  annotation, quality review, the shared-reading conditions or the CDI-III
  questionnaire. A withdrawn child is excluded (`withdrawn`, provisional).
- **Not implemented:** any count, share or test of directions on screen, and an
  agreement statistic between reviewers (question 7).

## 5. Data and provenance requirements

- **Units:** durations in milliseconds (`_ms`), ages in months (`_months`),
  times as ISO 8601 with offset; the unit is part of the variable name or the
  data dictionary, never implied.
- **Source recording IDs:** every fixation, spread and recording metric
  carries the internal recording ID and the Pupil Cloud recording ID.
- **Reference image and AOI versions:** a fixation's AOI assignment states the
  reference image version and the AOI definition version it was computed with.
  A changed AOI definition creates a new version; old assignments are kept.
- **Spreads:** a spread segment states its recording, start and end (ms), the
  spread number, and its approval status; overlapping segments are detected and
  reported, never summed twice.
- **Spread timeline as built (Phase 12).** A `SpreadSegment` stores its source
  recording, the reference image **revision** it was marked on (which fixes the
  edition, the position in the sequence and the image kind), start and end in
  milliseconds and the reviewer with the review time. The story, the printed
  language, the edition and the position in the sequence are separate
  variables; a printed page label is display only. The spread number is derived
  from the position among the spreads of the edition (the cover and the title
  page are not counted), never from a printed page number, and no layout is
  assumed to be shared between languages. A second visit to the same spread is
  a second segment; a gap during a page turn is the absence of a segment.
  Overlap, an end beyond the recording, a segment on a superseded revision and
  an edition of another book or language are **flags**, never corrections; a
  segment never moves to a new revision on its own. Approval of spreads is not
  built (open question 3).
- **Timebase.** Segment times use the timebase `scene_video_ms`: milliseconds
  from the start of the scene video file as the local player reports it. This
  is not an eye-tracker timestamp and is not frame-accurate. **Joining segments
  to gaze or fixation data requires a verified mapping between this timebase
  and the eye tracker's**, recorded with its own version; until it exists no
  such join, metric or export may be built (open question 13).
- **Gaze import as built (Phase 13).** Gaze files exported from Pupil Cloud
  are read from the device into memory only, never uploaded or stored, and
  identified by the SHA-256 of their bytes. Because the pilot's headers were
  not available, **every column, time unit and AOI label value is mapped
  explicitly**; no upstream schema is assumed and nothing has been validated
  against a real export. The fixation file's duration column is the single
  source of fixation time; the AOI metrics file is used only to reconcile
  totals and is never added. Duplicate files, repeated runs of a section,
  overlapping mapped sections and fixations with several labels are
  quarantined, never counted twice; missing mapping, off-book gaze and gaze on
  the book outside both AOIs are kept apart. A mapped section counts only after
  an explicit approval that names its reference image revision and AOI version.
  Details: `docs/data-model.md`, "Gaze import (Phase 13)".
- **Native export as built (Phase 13B).** Enrichment exports (single files,
  files selected together, ZIP archives, folders with several enrichments) are
  recognised by the documented Pupil Labs headers only
  (`docs/pupil-cloud-export-formats.md`); the generic mapping stays available
  as a fallback. Timestamps are exact integers in nanoseconds (`bigint`).
  Durations come from `fixations.csv`; `aoi_fixations.csv` is joined on
  recording, section and fixation ID within one enrichment folder and decides
  the category of gaze on the reference image through an explicit assignment
  of every AOI label; `aoi_metrics.csv`, which has no section column, is
  compared per recording and label and never added. Seven categories are kept
  apart: print, illustration, other print, other page, off book, mapping
  missing and unknown; an unlabelled fixation is never an illustration, and
  absence from an export is never off-book gaze. Ambiguous assignments,
  inconsistent durations, duplicates, unverified joins and inconsistent
  identifiers are quarantined. The reference image of an enrichment folder is
  suggested by content hash and counts only after an explicit confirmation.
  Every approval records the interpretation it was given on and lapses when
  that interpretation changes (`docs/data-model.md`, "Review integrity").
  Compatibility with the pilot's genuine exports is **not** established until
  the local acceptance test (`docs/acceptance-phase13b.md`) has been passed.
- **Coding provenance:** coder ID, coding version and time for every human
  annotation; a second coding is a new record, not an overwrite.

## 6. Exports

All exports are generated from the same derived functions as the screens, so a
number on screen and in a file can never differ.

| File | Content (one row per …) |
| ---- | ----------------------- |
| `Daniel_Test_Master.csv` | Participant: identifiers, demographics as entered, all hypothesis variables and the three eligibility flags with reasons. **Built in Phase 13 (download in the demo only)**, with provenance columns (file hashes, reference image revisions, AOI versions) |
| `H1_Paired_T_Test.csv` | Participant eligible for H1. **Built in Phase 13:** `participant_id`, `pa_he`, `pa_en`, `pa_he_minus_en` and the four sums in ms |
| `H2_Multiple_Regression.csv` | Participant eligible for H2. **Built in Phase 13:** `participant_id`, `pa_mean`, `cdi_expressive_vocabulary_raw`, `age_months` |
| `H3_Binomial_Test.csv` | Participant eligible for H3. **Built in Phase 10C (demo only):** `participant_id`, `first_turn`, `hebrew_consistent` |
| `Recording_Metrics.csv` | Recording with a counted section. **Built in Phase 14:** participant code, `analysis_id`, session number, printed language, a readable recording key (`CODE-S1-HE-1`, never an internal or Pupil Cloud identifier), clip index, duration, classification and quality status, section count, ms and count per gaze category, selected session, reference images, AOI versions and source hashes |
| `Spread_Metrics.csv` | **Built in Phase 14 per recording and reference image** (not per spread segment: segments are never joined to gaze): edition code, image kind, sequence position, spread number, revision, section count, ms and count per gaze category. No start or end times |
| `Analysis_Manifest.json` | **Built in Phase 14:** specification and analysis version, run, analysis state hash, counts, every file with its SHA-256, rows and columns, missing-data warnings and provenance |
| `Fixations.csv` | Fixation observation (one physical fixation in one export). **Built in Phase 18E** as an approved export, blocked unless it reconciles exactly with the approved totals. Descriptive: fixations are not independent observations |
| `AOI_Metrics.csv`, `Recording_Quality.csv`, `Measurement_Provenance.csv`, `Fixation_Data_Dictionary.csv` | **Built in Phase 18E:** sums per region or category; counts per recording; sources, versions and approvals per section; the dictionary of these files |
| `Exploratory_*.csv`, `Quality_Control_Fixations.csv` | **Built in Phase 18E.** Not primary research files; marked in the name, in the `export_scope` column and in the manifest |
| `Exclusions.csv` | Exclusion or ineligibility: participant/recording/spread, hypothesis, reason code, decided by, when. **Built in Phase 10C for H3 only (demo only):** `participant_id`, `hypothesis`, `reason_code`, `detail_codes` – without decider or time. **Phase 13** writes the same columns for H1, H2 and H3 from the analysis page |
| `Data_Dictionary.csv` | Variable: name, label, unit, type, allowed values, missing-value meaning, source. **Built in Phase 13**, with an English and a Hebrew label and the files each variable appears in |

**Format rules:**

- Stable **English** variable names in `snake_case`, compatible with JASP, R
  and Python (the names above are a proposal; once published they do not
  change without a version note).
- UTF-8, decimal point, numbers without percentage symbols (ratios as 0–1
  values), empty cells for missing values.
- Participant identifiers exported **as text**, exactly as stored, including
  leading zeros and twin suffixes (`007`, `9558a`). The data dictionary states
  that the column is nominal text.

**H3 files as built in Phase 10C.** Both files come from `buildH3Exports`, the
same function as the "הכרעת H3" screen. The participant identifier is the
participant code in both files. The analysis file contains no times, media,
recording or record identifiers, reviewer codes or convention version, as the
research team requested; the convention version is kept with every observation
in the database and the backup. `Exclusions.csv` lists one row per active child
that is not in the analysis file, with the reason code and detail codes (the
flags). Export is offered in the demo workspace only, like every other export,
so in the database workspace the files are not produced yet. The application
runs no statistical test.

**Files as built in Phase 13.** `services/analysisExports.ts` builds the six
files from one assessment, the same one the analysis page shows:
`H1_Paired_T_Test.csv`, `H2_Multiple_Regression.csv`, `H3_Binomial_Test.csv`
(by the Phase 10C functions, unchanged), `Daniel_Test_Master.csv`,
`Exclusions.csv` (H1, H2 and H3) and `Data_Dictionary.csv`. The identifier is
the participant code as text in every file; numbers are written with a decimal
point and never in exponent notation, missing values as empty cells. The page
previews every file in both workspaces; downloading follows the existing rule
(demo only, `canExport`). No file contains recording or record identifiers,
times, media, file names or reviewer codes. No statistical test is run.

**Persistent runs and controlled exports as built in Phase 14.** An analysis
run keeps the decisions of the preparation in the study (migration 0012):
settings, label assignments by hash, reference confirmations, section
decisions with their approved totals and three fingerprints (context,
configuration, data), session choices and export records. The gaze files and
videos are never stored. A saved approval is counted again only when its
context and configuration still match (and, with the files selected, its data
too); otherwise it is outdated until approved again. The six Phase 13 files
are unchanged except for `analysis_id` (`P_` + participant code) in
`Daniel_Test_Master.csv`; `Recording_Metrics.csv`, `Spread_Metrics.csv` and
`Analysis_Manifest.json` are added. Downloads of single files stay demo only
(`canExport`). In the database workspace a **controlled export**
(`canExportAnalysis`) is offered to administrators only, while the study's
switch `analysis_exports_enabled` is on (off by default, set by hand); the
server records the export (scope, row counts, file hashes, analysis state and
warnings) before any file is downloaded and refuses it otherwise. H1 and H2
eligibility stay independent of H3. No statistical test is run.

## 7. What stays as it is until a phase changes it explicitly

- `CLAUDE.md`: "No calculated questionnaire scores, percentiles or attention
  metrics" and "Never show eye-tracking measures" were binding until the phase
  that introduces print attention. **Phase 13 changed them deliberately**, with
  tests: gaze sums, print-attention ratios and eligibility per hypothesis are
  shown on the analysis page (`#/analysis`) only; questionnaire scoring is
  still not implemented (the raw score is passed on as entered).
- Privacy rule 7: downloading gaze or fixation data from Pupil Cloud is not part
  of Phase 10A; a later phase introduces it deliberately, with an explicit
  decision of the project owner, and never changes or deletes anything in Pupil
  Cloud. **Phase 18A** introduced one bounded exception at the project owner's
  request: an administrator's diagnostic that reads the structure of one
  export in server memory and returns codes, counts and column names only.
- Measurement source: **Phase 18B** lets a run be created with `local_aoi`, in
  which the category of every fixation comes from the approved AOI version of
  Daniel Test and not from Pupil Cloud labels. The definitions of H1, H2 and H3
  and the columns of their files are unchanged. A local run counts nothing
  before an explicit coordinate verification of each export folder. **Use on
  genuine research data waits for the validation in
  `docs/acceptance-phase18b.md`, part 3**, which has not been completed.
- Storage: **Phase 18C** may keep copies of the source files in the study's private
  Supabase Storage, by the project owner's decision of 23 December 2026. Definitions,
  units, eligibility and exported files are unchanged, and opening a stored export runs
  the same calculation as choosing it from the device. No statistical test, p-value or
  conclusion about a hypothesis is computed: that is done in JASP.
- The published site may never contain real research data or these exports.

## 8. Suggested order of later phases

1. Fixation import from Pupil Cloud, with AOI and reference image versions.
   Phase 13 builds a local, in-memory import of exported files with an explicit
   mapping; Phase 13B adds the native enrichment export by its documented
   headers; Phase 18C stores the exported files. A server-side import is not built.
2. Spread segmentation and approval per recording. The library of versioned
   reference images and the manual segmentation are done in Phase 12;
   approval, the timebase mapping and any use in metrics are not.
3. Page-turn coding for H3 (raw direction, provenance, convention version).
   Done in Phase 11; observations in the queue, adjudication, eligibility and
   the synthetic H3 export in Phase 10C.
4. Derived metrics as pure functions with hand-checked fixtures. Phase 13
   builds the print-attention ratios.
5. Eligibility rules and decisions per hypothesis. Phase 13 builds H1 and H2
   eligibility; H3 is Phase 10C.
6. Exports and data dictionary. Phase 13 builds the participant-level files,
   Phase 14 `Recording_Metrics.csv` and `Spread_Metrics.csv`, Phase 18E
   `Fixations.csv`.

This order is a recommendation, not a decision.

## 9. Open questions for the research team

1. **`pa_mean` with one condition missing.** The specification defines
   `pa_mean` from both ratios. Proposal: missing when either is missing (no
   single-condition substitute), with the participant still eligible for H3 and
   listed in the master file. Confirm. Phase 13 implements the proposal.
2. **"Valid fixation"**: minimum duration, the fixation algorithm (Pupil Cloud's
   detector or another), and treatment of fixations outside both AOIs.
3. **"Approved spread" and "recording segment"**: who approves, on what
   criteria, and how a spread visible in two recordings is handled. Phase 12
   stores segments with their reviewer and flags, without an approval status.
4. **CDI-III expressive vocabulary score**: which field of the Hebrew
   questionnaire it is, and the scoring protocol (raw count only). Phase 13
   reads `vocabularyScore` only after an explicit confirmation on the page and
   keeps H2 empty until then.
5. **Age**: confirm that the entered age in months at the session is the
   variable, given that birth dates are not stored.
6. **H3 eligibility**: whether `presented_open_at_middle = no` or a session
   without a fictional-script condition makes the participant ineligible, and
   how a turn that is partly assisted is coded. Phase 10C leaves both to an
   explicit, reasoned decision per child (flag `non_standard_presentation`;
   assistance `unknown` is not counted) and excludes withdrawn children; see
   `docs/data-model.md`, open question 30.
7. **Inter-rater reliability** for H3 coding: whether a second coder and an
   agreement statistic are required (not requested so far). Phase 10C flags
   differing observations for adjudication and computes no statistic.
8. **Assumption checks** (normality of differences for H1, regression
   diagnostics for H2) and alternatives (for example Wilcoxon signed-rank) are
   decided by the analyst in JASP; the exports must not pre-empt them.
9. **Multiple testing**: whether a correction across H1–H3 is planned (affects
   reporting, not the exports).
10. **JASP and leading zeros**: JASP infers column types on import; whether a
    column such as `007` is read as text must be verified in the JASP version
    the team uses, and the analyst may need to set the column to nominal text.
    In R and Python the column must be read as character (`colClasses`,
    `dtype=str`).
11. **Byte order mark**: the application's CSV writer (`toCsv`) adds a UTF-8
    byte order mark and neutralises text cells that start with `=`, `+`, `-`, `@`, a tab or a carriage return
    for spreadsheet safety. Whether analysis exports keep these defaults must be
    checked against JASP, R and Python before the exports are built.
12. **Stimulus library (Phase 12)**: the `index.csv` format (`order`, `kind`,
    `file`, `page_label`), whether a printed edition needs more than a code (for
    example a print year), and the provisional limits of an image set (200
    images, 50 MiB per image, 512 MiB per set, 16,384 pixels per side). See
    `docs/data-model.md`, open question 31.
13. **Timebase mapping**: how the scene video time of a segment
    (`scene_video_ms`) is to be mapped to the eye tracker's timestamps, who
    verifies the mapping and how its version is recorded. No join of segments
    to gaze or fixation data is built until this is decided and verified.
14. **Gaze export format and storage (Phase 13)**: the real headers and value
    vocabulary of the Pupil Cloud exports used in the pilot, how missing
    mapping and off-book gaze are recorded in them, whether repeated runs can
    carry a new enrichment identifier, and whether gaze files, mappings and
    section approvals should be stored in the database rather than held in
    memory. See `docs/data-model.md`, open question 32. Phase 13B reads the
    documented headers natively; its remaining uncertainties (the
    `sections.csv` columns, empty coordinates as missing mapping, tolerances,
    repeated section IDs, the archive layout) are open question 34 there.
15. **Session selection and provenance (Phase 13)**: the rule for choosing a
    session when a child has gaze data from more than one (today an explicit
    choice on the page, held in memory), whether the master file should carry
    more provenance (for example recording identifiers, kept out today), and
    the 12-decimal rounding of ratios. See `docs/data-model.md`, open
    question 33.

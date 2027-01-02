# Research data integrity and measurement reconciliation (Phase 21B)

The page `#/integrity` ("תקינות נתוני המחקר") checks that coverage, approved measurements and the analysis files describe
the same data. It is derived from the existing records and the selected run. It deletes, corrects, approves and excludes
nothing, and runs no statistical test. Built and tested on synthetic data only.

| Layer | File |
| ----- | ---- |
| Research structure of an edition | `services/editionStructure.ts`, `components/stimuli/EditionStructureDialog.tsx` |
| Coverage of every visit | `services/visitCoverage.ts`, `components/dataCoverage/VisitList.tsx` |
| Findings, filters, blocked files | `services/dataIntegrity.ts`, `models/dataIntegrity.ts` |
| Decisions | `services/integrityDecisions.ts`, migration 0021 |
| Export block | `services/integrityExports.ts` |
| Interface | `pages/IntegrityPage.tsx`, `components/dataIntegrity/`, `components/IntegrityProvider.tsx` |

## What the audit found

Confirmed in the code before this phase:

1. The spread number in the coverage and in recommended enrichment names was the position among images of kind "spread".
   An endpaper stored as a spread shifted every number after it.
2. One approved section made a spread "approved" although the child visited it twice.
3. An excluded spread that was still counted was marked in the coverage, but nothing stopped its export and there was no
   way to record a resolution.
4. The measurement services do not look at the kind of the image: an approved cover or title-page section is counted.
5. Sections counted from saved totals, with the files closed, are not checked for overlapping fixations.
6. There was no decision or history per visit.

Suspected and not confirmed, because an existing protection already covers it: the same file imported twice
(SHA-256), repeated runs and overlapping sections while the files are open (quarantined), repeated rows and invalid
durations (quarantined), an edition of another language (blocked), and a changed reference image or AOI version
(the approval becomes outdated).

## Research structure

Physical order and research number are separate. An administrator gives every image a role, and a story spread a number
that is unique within the edition and may be included in the expected coverage. Nothing is filled in automatically; a
suggestion appears only on request, and saving needs a preview. Each save is a new revision. Editions are independent,
so the Hebrew and English editions may differ.

With a structure, coverage contains the expected story spreads only, `NMW_HE_01` means research number 1, and both the
number and the physical position are exported (`research_spread_number`, `spread_number`). Without one, spreads are
numbered by position and the interface says so. A name remains a suggestion and approves nothing.

An approved section on an image that is not expected stays counted and becomes the finding `unexpected_but_counted`.

## Visits

A visit is one active segment of the spread timeline.

| | Visit | Fixation |
| - | ----- | -------- |
| Unit | whole milliseconds | whole nanoseconds |
| Origin | start of the scene video (`scene_video_ms`) | clock of the eye tracker |
| Interval | start included, end excluded: 32–48 s and 48–65 s do not overlap | as recorded |

**No verified mapping joins the two clocks**, so the data cannot show which measurement belongs to which visit.

| Status | When |
| ------ | ---- |
| Complete, partial | Only by an explicit decision, while the interval and the counted sections are unchanged |
| Missing | The run and the list of exports are known, and the recording has no measurement of the spread |
| Excluded | By an explicit decision, while the interval is unchanged |
| Unresolved | Everything else |

A spread is complete only when every included visit is complete. An approved spread with a missing or partial visit, or
with fewer counted sections than visits, is "partially complete". Visits never multiply a measurement: each section is
counted once. **A fixation that crosses a visit boundary stays whole**; the protocol defines no rule and none was
invented.

## Findings

| Group | Findings |
| ----- | -------- |
| Conflicts | `excluded_but_counted`\*, `not_presented_but_counted`\*, `excluded_visit_counted`\*, `unexpected_but_counted`\*, `measurement_outside_spreads` |
| Duplicates | `possible_duplicate_measurement`\*, `double_counted_fixations`\*, `duplicate_import`, `overlapping_sections`, `overlap_not_checked`, `duplicate_rows` |
| Values | `totals_mismatch`\*, `outside_recording`\*, `segment_inconsistent`, `invalid_durations`, `missing_time`, `invalid_coordinates`, `missing_identifiers`, `unresolved_classification` |
| Association | `insufficient_provenance`\*, `recording_not_matched`, `edition_mismatch`, `reference_mismatch`, `aoi_mismatch`, `aoi_missing`, `approval_outdated`, `inconsistent_identifiers`, `numbering_not_defined` |
| Visits | `visit_partial`, `visit_unresolved` |
| Missing | `visit_missing`, `measurement_missing` |

\* Blocking, but only while the measurement is counted. Everything else is for review or information.

- The same physical fixation means the same recording, fixation ID and start. Similar positions or times are never
  treated as duplicates.
- `outside_recording` uses the existing tolerance of the video association; no new threshold was added.
- With the files closed, overlap cannot be checked. This is said, and two different exports of one spread and recording
  become `possible_duplicate_measurement` until the files are opened or a member states that they are distinct.
- A figure that was not checked is "–", never 0.

## Resolution

A finding is resolved at its source (withdraw the approval, change the spread decision, correct the timeline or the
structure) or by a reasoned decision that the measurement stays. The decision records the member, time, reason and a hash
of the evidence. If the evidence changes, the finding opens again. Earlier decisions stay in the history.

## Blocked files

| File | Blocked when an open blocking finding concerns |
| ---- | ----------------------------------------------- |
| `H1_Paired_T_Test.csv`, `H2_Multiple_Regression.csv` | a section in the ratio of a child eligible for that hypothesis |
| `Daniel_Test_Master.csv`, `Exclusions.csv` | a section in any ratio |
| `Recording_Metrics.csv`, `Spread_Metrics.csv` | any counted section |
| `H3_Binomial_Test.csv`, `Data_Dictionary.csv` | never |

When `Exclusions.csv` is blocked, a version with the H3 rows only is offered. Approved observation exports
(Phase 18E) are blocked as well; exploratory, quality-control and operational exports stay available. The manifest
and the export record carry the counts `integrity_conflicts_open`, `integrity_findings_to_review` and
`integrity_findings_kept_by_decision`.

**The block is in the interface.** The database records decisions but does not verify that an export has no conflict.

## Access

Every member sees the page. Researchers and administrators record decisions; only administrators define a structure. What
a viewer may not read stays unknown.

## Open decisions

`data-model.md`, open question 49.

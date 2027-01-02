# Research data coverage (Phase 21A)

The page `#/coverage` ("כיסוי נתוני המחקר") shows what was collected, what is mapped, what is
approved and what is still missing, per child and per spread. It derives everything from the
existing records and from the selected analysis run. It approves nothing, measures nothing of its
own and runs no statistical test.

Built and tested on synthetic data only. No value on this page has been checked against a real study.

| Layer | File |
| ----- | ---- |
| Coverage model, status precedence, metrics | `services/coverage.ts`, `coverageEvidence.ts`, `models/coverage.ts` |
| Presentation decisions | `services/spreadDecisions.ts`, `models/spreadDecision.ts`, migration 0020 |
| Filters, sorting, grouping | `services/coverageQuery.ts` |
| Overview counters | `services/coverageSummary.ts` |
| Enrichment list and name help | `services/enrichmentInventory.ts`, `enrichmentNames.ts` |
| Readiness, findings, export files | `services/coverageReadiness.ts`, `coverageIssues.ts`, `coverageExports.ts` |
| Interface | `pages/CoveragePage.tsx`, `components/dataCoverage/`, `components/CoverageProvider.tsx` |

The folder is called `dataCoverage` because `.gitignore` and ESLint ignore every folder named
`coverage` (test reports), and Tailwind generates no classes for ignored files.

## Unit

- **Row:** one child, one session, one printed language (one shared-reading condition).
- **Column:** a spread of the edition of that row. Since Phase 21B, the expected story spreads by research number when
  the edition has a research structure, otherwise the position (`phase-21b-data-integrity.md`). Cover and title page are not spreads. Column 3 of one
  book is not the content of column 3 of another, so rows are grouped by edition by default.
- **Cell:** one spread of one row. Several recordings and several visits belong to the same cell.
- **Recording–spread combination:** counted only from evidence that the spread appears in the recording.
  All recordings are never multiplied by all spreads.
- The fictional-script book has no spreads to map; it appears under readiness (H3) only.

The book of a row is the documented condition, then what a reviewer observed in verified clips, then the
planned order. The basis and a deviation from the plan are shown. When two active editions fit and
nothing decides between them, the row says so and no spreads are invented.

## Was the spread presented?

| State | Source |
| ----- | ------ |
| Presented | An explicit decision, a segment of the spread timeline, or a counted section with fixations on the page |
| Not presented | An explicit decision with a reason, or a condition documented with no participation or zero spreads |
| Unknown | Anything else |

**A missing enrichment is never evidence that a spread was not shown, and missing fixations are never
zero attention to print.** Mapped data that was not approved does not establish presentation. The first
source in the order above applies, and the cell drawer names it.

A decision (`spread_decisions`) is `presented`, `not_presented`, `excluded` or `withdrawn`. Decisions are
append-only: a change is the next revision, the highest applies, and the member and time come from the
database. A second researcher who saves on an outdated revision gets a conflict. **A decision changes no
approval, total or eligibility.** An approved section of an excluded spread is still counted; the cell
becomes a conflict with the finding `counted_despite_exclusion`.

## Status precedence

One status per cell; the first that applies wins. The remaining facts are listed as findings in the drawer.

1. `conflict` – duplicated source, overlapping sections, inconsistent identifiers, data that
   contradicts a documented non-presentation, or an excluded spread that is still counted
2. `excluded` – by decision
3. `not_presented`
4. `missing_recording` – no data and no available recording
5. `mapping_problem` – an outdated approval or a blocked section
6. `approved` – every recording that has the spread is approved and no stored export waits; otherwise
   `partially_complete`
7. `missing_aoi`
8. `awaiting_coordinate_verification`
9. `mapped_pending_review` – an open or stored export that was not reviewed
10. `mapping_problem` – every section was rejected
11. `no_valid_fixations`
12. `presentation_unknown`
13. `missing_enrichment`, or `enrichment_unknown` when the file registry could not be read or is not visible
    to the role

A book image that is not stored is a finding and an entry under "בעיות לטיפול", not a status, because it does
not stop a measurement that already exists. Two codes of the request, "missing reference" and "not
applicable", are therefore not used as statuses. Every status has a shape and a text, never a colour alone.

## Four metrics, kept apart

| Metric | Numerator | Denominator |
| ------ | --------- | ----------- |
| Presentation documented | Spreads documented as presented, not presented or excluded | All spreads of the assigned editions |
| Enrichment coverage | Presented spreads with data | Presented spreads |
| Verified mapping | Presented spreads with a confirmed reference, no open problem and, in a local run, verified coordinates | Presented spreads |
| Approved measurement | Presented spreads that are approved | Presented spreads |

Unknown, excluded and not-presented spreads are reported beside the metrics. A metric without a
denominator, or that needs a run when none is open, is "–". Totals add numerators and denominators;
percentages are never averaged. Excluded spreads are outside the last
three. Withdrawn children are outside every total.

## Several enrichments, no double counting

- An export is identified by the hash of its content. The same export selected again is the same row and
  adds nothing.
- A fixation is identified by export, recording, section and ID, as in Phase 18E, never by its number.
- The same section in two files, and overlapping sections of one recording, stay quarantined by the
  existing rules (Phase 13) until a researcher rejects one.
- Separate batches of the same spread are separate sections of one cell; their durations are added
  before the ratio.
- **A newer enrichment never replaces an approved one automatically.** It is reported
  (`additional_enrichment`), and the approvals of a stored export that was replaced become outdated.
- Results of our own experimental mapping (Phase 20A) are not used here at all.

## Matching help

Evidence, strongest first: identical image content, an association a researcher confirmed, an edition
with matching dimensions, a name. Names and dimensions are suggestions and approve nothing.

The suggested name is `BOOK_LANGUAGE_NUMBER`, for example `NMW_HE_01` or `HUG_EN_07`; a suffix is
allowed. The abbreviations can be changed on the page for the current visit. Names read from Pupil Cloud
stay on screen and are never saved.

## Readiness

Eligibility comes only from `assessAnalysis` and `assessH3`, the functions behind the analysis page and the
JASP files. This page translates the result:

| Status | Meaning |
| ------ | ------- |
| מוכן לניתוח | Eligible under the existing rules |
| חסר מידע | A required item does not exist |
| ממתין לאישור | The data exists and waits for a review step |
| נדרשת בדיקה | A conflict, a mapping problem or an adjudication |
| לא נכלל בהשערה | Excluded by an existing rule or decision |
| טרם ניתן לקבוע | No run and no open files, or the information is not available |

An eligible child whose documented spreads are not all approved is marked "כיסוי חלקי". Each hypothesis is
decided separately; H3 depends on no gaze data. Several sessions are never added together. PA values
are the values of the export pipeline (a test compares them, including the synthetic child 8775: Hebrew
0.2, English 0.1, mean 0.15).

## Findings and tasks

The list is derived on every visit and nothing of it is stored. Spreads of one row with the same problem are
one finding. "יצירת משימה" opens the existing task form, filled in; saving is explicit. When an open task for the
same finding exists it is shown instead. No task is ever created automatically or in bulk.

## Operational export

`Research_Coverage.csv`, `Participant_Readiness.csv`, `Enrichment_Inventory.csv` and
`Outstanding_Findings.csv`, with `Analysis_Manifest.json`. They need `canExportAnalysis`, a saved run without
unsaved changes, and a record in `analysis_exports` **before** any download. They are never recorded together
with a research file, contain no Pupil Cloud identifier, address, name, researcher code or internal
identifier, and are not input for JASP. The column descriptions are in `OPERATIONAL_COLUMNS`. The nine
research files are unchanged.

## Access

| Role | Can |
| ---- | --- |
| Viewer | See coverage. The file registry is hidden from the role, so enrichment facts are unknown |
| Researcher | Also record decisions, import, open tasks |
| Administrator | Also the operational export, while the study's export switch is on |

## Performance

Opening the page reads metadata only: no image, video or export is downloaded before the user opens something.
The matrix draws the visible rows only. A test builds 200 children, 1,000 recordings and more than 10,000
cells. A tablet and real data volumes were not measured.

import type { AnalysisExportFileName, AnalysisRun, CoverageIssue, CoverageModel, CoverageRow, DatasetChanges, StudyDataset } from '../models';
import { toIsoDate } from '../utils/dates';
import {
  analysisIdOf,
  recordingKeyFor,
  referenceCode,
  toExportFile,
  type AnalysisExportTable,
  type AnalysisOptions,
  type ChildAnalysis,
} from './analysisExports';
import { analysisStateSha256, analysisWarnings, buildExportRecordChanges, buildManifest, MANIFEST_FILENAME } from './analysisManifest';
import type { SavedSection } from './analysisRuns';
import type { ChildReadiness } from './coverageReadiness';
import type { CsvCell } from './csv';
import type { EnrichmentInventoryRow } from './enrichmentInventory';
import type { ExportFile } from './exportCsv';
import type { CountableSection } from './printAttention';

/*
 * קובצי המעקב התפעוליים (שלב 21A): כיסוי, מוכנות, רשימת העשרות וממצאים. אינם קובצי
 * ניתוח: הם נרשמים בנפרד, ולעולם לא יחד עם קובצי JASP. אין בהם מזהי Pupil Cloud, שמות
 * העשרות או קבצים, כתובות, זמני הקלטה או קודי חוקרים.
 */

export const RESEARCH_COVERAGE_FILENAME = 'Research_Coverage.csv' satisfies AnalysisExportFileName;
export const PARTICIPANT_READINESS_FILENAME = 'Participant_Readiness.csv' satisfies AnalysisExportFileName;
export const ENRICHMENT_INVENTORY_FILENAME = 'Enrichment_Inventory.csv' satisfies AnalysisExportFileName;
export const OUTSTANDING_FINDINGS_FILENAME = 'Outstanding_Findings.csv' satisfies AnalysisExportFileName;

export const OPERATIONAL_FILENAMES = [
  RESEARCH_COVERAGE_FILENAME,
  PARTICIPANT_READINESS_FILENAME,
  ENRICHMENT_INVENTORY_FILENAME,
  OUTSTANDING_FINDINGS_FILENAME,
] as const;
export type OperationalFilename = (typeof OPERATIONAL_FILENAMES)[number];

/** העמודות ומשמעותן. אותו תיאור מופיע ב-`docs/phase-21a-coverage.md`. */
export const OPERATIONAL_COLUMNS = {
  [RESEARCH_COVERAGE_FILENAME]: {
    participant_id: 'Participant code exactly as stored (text)',
    analysis_id: 'P_ followed by participant_id',
    session_number: 'Number of the experiment of the child',
    printed_language: 'hebrew or english: the language printed in the book',
    story_id: 'Story of the book; empty when not documented',
    book_basis: 'documented, observed, planned or unknown: what the story is based on',
    edition_code: 'Edition in the stimulus library; empty when it can not be determined',
    spread_number: 'Position among the spreads of this edition only; empty in a row without an edition',
    research_spread_number: 'Number in the research structure of the edition; empty when it is not defined',
    page_label: 'Printed page label; display only',
    coverage_status: 'Primary status of the spread (docs/phase-21a-coverage.md)',
    findings: 'Secondary findings, separated by semicolons',
    presentation: 'presented, not_presented or unknown',
    presentation_basis: 'decision, timeline, measurement or condition; empty when unknown',
    decision_reason: 'Reason code of the active decision; empty without one',
    recording_keys: 'Recordings known to contain the spread, as in Recording_Metrics.csv',
    visit_count: 'Marked displays of the spread in the timeline',
    visit_status: 'complete, partial, missing, excluded, unresolved or not_marked: all displays together (docs/phase-21b-data-integrity.md)',
    section_count: 'Mapped sections known in the selected run and in the open files, rejected ones excluded',
    counted_section_count: 'Sections counted in the selected run',
    reference_code: 'Edition, position and revision of the reference image',
    analysis_run: 'Run the approval information comes from',
    measurement_source: 'pupil_aoi or local_aoi',
  },
  [PARTICIPANT_READINESS_FILENAME]: {
    participant_id: 'Participant code exactly as stored (text)',
    analysis_id: 'P_ followed by participant_id',
    hebrew_status: 'Operational status of the Hebrew book',
    english_status: 'Operational status of the English book',
    questionnaire_status: 'Operational status of the CDI-III questionnaire',
    age_status: 'Operational status of the age at the experiment',
    page_turn_status: 'Operational status of the fictional-script coding',
    h1_eligible: '1 or 0, decided by the rules of the analysis page',
    h2_eligible: '1 or 0, decided by the rules of the analysis page',
    h3_eligible: '1 or 0, decided by the H3 adjudication',
    h1_partial_coverage: '1 when the child is eligible although documented spreads are not approved; empty when not eligible',
    approved_spread_count: 'Approved spreads of the selected session',
    unresolved_spread_count: 'Spreads that are neither approved, excluded nor documented as not presented',
    outstanding_reasons: 'Reason codes, separated by semicolons',
    next_action: 'Code of the recommended next action',
    analysis_run: 'Run the approval information comes from',
    measurement_source: 'pupil_aoi or local_aoi',
  },
  [ENRICHMENT_INVENTORY_FILENAME]: {
    enrichment_sha256: 'Content hash that identifies the export; Pupil Cloud names are not kept',
    origin: 'stored, open_only or run_only',
    edition_code: 'Edition of the reference image; empty when not associated',
    printed_language: 'hebrew or english; empty when not associated',
    spread_number: 'Position among the spreads of this edition; empty when not associated',
    research_spread_number: 'Number in the research structure of the edition; empty when it is not defined',
    reference_match: 'Strongest evidence for the association: exact, confirmed, dimensions or none',
    recording_count: 'Registered recordings in the export',
    participant_ids: 'Participant codes, separated by semicolons',
    verification_status: 'verified, awaiting, not_required or unknown',
    approval_status: 'approved, partial, pending, needs_review, rejected or unknown',
    section_count: 'Sections known in the selected run and in the open files',
    counted_section_count: 'Sections counted in the selected run',
    stored_on: 'Date the copy was stored (UTC); empty when it is not stored',
    version_number: 'Version of the stored export; empty when it is not stored',
    is_active_version: '1 or 0; 0 when the export was replaced or archived',
    findings: 'Findings, separated by semicolons',
    analysis_run: 'Run the approval information comes from',
  },
  [OUTSTANDING_FINDINGS_FILENAME]: {
    finding_type: 'Code of the finding',
    severity: 'blocking, review or info',
    participant_id: 'Participant code exactly as stored (text); empty when no child is concerned',
    analysis_id: 'P_ followed by participant_id',
    recording_key: 'Recording, when the finding concerns exactly one',
    story_id: 'Story of the book',
    printed_language: 'hebrew or english',
    spread_number: 'First spread concerned: position among the spreads of the edition',
    research_spread_number: 'Number in the research structure of the edition; empty when it is not defined',
    affected_count: 'Spreads or sections joined in the finding',
    analysis_run: 'Run the approval information comes from',
  },
} as const satisfies Record<OperationalFilename, Record<string, string>>;

export interface OperationalExportInput {
  dataset: StudyDataset;
  model: CoverageModel;
  rows: readonly CoverageRow[];
  readiness: readonly ChildReadiness[];
  inventory: readonly EnrichmentInventoryRow[];
  issues: readonly CoverageIssue[];
  runCode: string;
}

const joined = (values: Iterable<string>): string | null => {
  const list = [...new Set(values)];
  return list.length === 0 ? null : list.join(';');
};
const flag = (value: boolean): number => (value ? 1 : 0);

function table<Name extends OperationalFilename>(
  filename: Name,
  records: readonly Record<keyof (typeof OPERATIONAL_COLUMNS)[Name], CsvCell>[],
): AnalysisExportTable {
  const headers = Object.keys(OPERATIONAL_COLUMNS[filename]) as (keyof (typeof OPERATIONAL_COLUMNS)[Name] & string)[];
  return { filename, headers, rows: records.map((record) => headers.map((header) => record[header])) };
}

type CoverageRecord = Record<keyof (typeof OPERATIONAL_COLUMNS)[typeof RESEARCH_COVERAGE_FILENAME], CsvCell>;

export function buildOperationalTables(input: OperationalExportInput): AnalysisExportTable[] {
  const { dataset, model, rows, readiness, inventory, issues, runCode } = input;
  const measurementSource = model.measurement?.source ?? null;
  const recordings = new Map(dataset.recordings.map((recording) => [recording.id, recording]));
  const keyOf = (id: string) => {
    const recording = recordings.get(id);
    return recording === undefined ? null : recordingKeyFor(dataset, recording);
  };
  const cellByKey = new Map(model.rows.flatMap((row) => row.cells.map((cell) => [cell.key, cell] as const)));
  const coverage = rows.flatMap((row): CoverageRecord[] => {
    const facts = {
      participant_id: row.child.code,
      analysis_id: analysisIdOf(row.child.code),
      session_number: row.session.sequence,
      printed_language: row.language,
      story_id: row.storyId,
      book_basis: row.bookBasis,
      edition_code: row.edition?.editionCode ?? null,
      analysis_run: runCode,
      measurement_source: measurementSource,
    };
    if (row.cells.length === 0) {
      return [
        {
          ...facts,
          spread_number: null,
          research_spread_number: null,
          page_label: null,
          coverage_status: null,
          findings: joined(row.issues),
          presentation: null,
          presentation_basis: null,
          decision_reason: null,
          recording_keys: joined(row.recordings.flatMap((recording) => keyOf(recording.id) ?? [])),
          visit_count: null,
          visit_status: null,
          section_count: null,
          counted_section_count: null,
          reference_code: null,
        },
      ];
    }
    return row.cells.map((cell) => {
      const sections = cell.units.flatMap((unit) => unit.sections.filter((section) => section.state !== 'rejected'));
      return {
        ...facts,
        spread_number: cell.position,
        research_spread_number: cell.researchNumber,
        page_label: cell.image.pageLabel,
        coverage_status: cell.status,
        findings: joined(cell.findings),
        presentation: cell.presentation,
        presentation_basis: cell.presentationBasis,
        decision_reason: cell.decision?.reason ?? null,
        recording_keys: joined(cell.units.flatMap((unit) => keyOf(unit.recording.id) ?? [])),
        visit_count: cell.visits.length,
        visit_status: cell.visitStatus,
        section_count: sections.length,
        counted_section_count: sections.filter((section) => section.isCounted).length,
        reference_code: referenceCode(dataset, cell.image.id),
      };
    });
  });
  return [
    table(RESEARCH_COVERAGE_FILENAME, coverage),
    table(
      PARTICIPANT_READINESS_FILENAME,
      readiness.map((entry) => ({
        participant_id: entry.child.code,
        analysis_id: analysisIdOf(entry.child.code),
        hebrew_status: entry.hebrew.status,
        english_status: entry.english.status,
        questionnaire_status: entry.questionnaire.status,
        age_status: entry.age.status,
        page_turn_status: entry.pageTurn.status,
        h1_eligible: flag(entry.analysis.h1.eligible),
        h2_eligible: flag(entry.analysis.h2.eligible),
        h3_eligible: flag(entry.h3.status === 'ready'),
        h1_partial_coverage: entry.analysis.h1.eligible ? flag(entry.h1.isPartial) : null,
        approved_spread_count: entry.approvedSpreads,
        unresolved_spread_count: entry.unresolvedSpreads,
        outstanding_reasons: joined(outstandingReasons(entry)),
        next_action: entry.action,
        analysis_run: runCode,
        measurement_source: measurementSource,
      })),
    ),
    table(
      ENRICHMENT_INVENTORY_FILENAME,
      inventory.map((entry) => ({
        enrichment_sha256: entry.groupSha256,
        origin: entry.origin,
        edition_code: entry.place?.editionCode ?? null,
        printed_language: entry.place?.language ?? null,
        spread_number: entry.place?.ordinal ?? null,
        research_spread_number: entry.place?.researchNumber ?? null,
        reference_match: entry.match,
        recording_count: entry.recordingIds.length,
        participant_ids: joined(entry.participantCodes),
        verification_status: entry.verification,
        approval_status: entry.approval,
        section_count: entry.sectionCount,
        counted_section_count: entry.countedSectionCount,
        stored_on: entry.storedAt?.slice(0, 10) ?? null,
        version_number: entry.versionNumber,
        is_active_version: flag(!entry.isReplaced && !entry.isArchived),
        findings: joined(entry.findings),
        analysis_run: runCode,
      })),
    ),
    table(
      OUTSTANDING_FINDINGS_FILENAME,
      issues.map((entry) => ({
        finding_type: entry.type,
        severity: entry.severity,
        participant_id: entry.participantCode,
        analysis_id: entry.participantCode === null ? null : analysisIdOf(entry.participantCode),
        recording_key: entry.recordingId === null ? null : keyOf(entry.recordingId),
        story_id: entry.storyId,
        printed_language: entry.language,
        spread_number: cellByKey.get(entry.cellKey ?? '')?.position ?? null,
        research_spread_number: cellByKey.get(entry.cellKey ?? '')?.researchNumber ?? null,
        affected_count: entry.count,
        analysis_run: runCode,
      })),
    ),
  ];
}

/** כל קודי הסיבות של ילד/ה, בלי כפילויות, לפי סדר העמודות. */
export function outstandingReasons(entry: ChildReadiness): string[] {
  return [
    ...new Set([entry.hebrew, entry.english, entry.questionnaire, entry.age, entry.h1, entry.h2, entry.h3].flatMap((cell) => cell.reasons)),
  ];
}

/** הקבצים והרישום, מוכנים לשמירה. הרישום נשמר לפני שקובץ יורד. */
export function prepareOperationalExport(input: {
  tables: readonly AnalysisExportTable[];
  dataset: StudyDataset;
  run: AnalysisRun;
  state: {
    analyses: readonly ChildAnalysis[];
    sections: readonly CountableSection[];
    options: AnalysisOptions;
    saved: readonly SavedSection[] | null;
  };
  workspace: 'demo' | 'database';
  researcherCode: string;
  now: Date;
}): { files: ExportFile[]; changes: DatasetChanges } {
  const { tables, dataset, run, state, now } = input;
  const { analyses, sections, options, saved } = state;
  const files = tables.map(toExportFile);
  const countOf = (status: string) => (saved ?? []).filter((entry) => entry.status === status).length;
  const verifiedSectionCount = countOf('verified');
  const storedSectionCount = countOf('stored');
  const warnings = analysisWarnings(analyses, {
    cdiScoringVerified: options.cdiScoringVerified,
    storedSectionCount,
    outdatedSectionCount: countOf('outdated'),
  });
  const stateSha256 = analysisStateSha256({
    runCode: run.code,
    files,
    sections,
    sessionSelections: options.sessionSelections,
    cdiScoringVerified: options.cdiScoringVerified,
  });
  const manifest = buildManifest({
    runCode: run.code,
    measurementSource: run.measurementSource,
    verifications: dataset.analysisCoordinateVerifications.filter((entry) => entry.runId === run.id && entry.withdrawnAt === null),
    stateSha256,
    workspace: input.workspace,
    asOf: toIsoDate(now),
    tables,
    files,
    analyses,
    sections,
    verifiedSectionCount,
    storedSectionCount,
    warnings,
    referenceCodes: sections.flatMap((section) => referenceCode(dataset, section.referenceImageId) ?? []),
    isOperational: true,
  });
  const all = [...files, manifest];
  return {
    files: all,
    changes: buildExportRecordChanges({
      dataset,
      runId: run.id,
      stateSha256,
      files: all,
      rowCounts: Object.fromEntries([...tables.map((entry) => [entry.filename, entry.rows.length] as const), [MANIFEST_FILENAME, 0] as const]),
      warnings,
      analyses,
      researcherCode: input.researcherCode,
      now,
    }),
  };
}

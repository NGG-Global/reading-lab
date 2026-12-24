-- Reading Lab – migration 0017: observation-level export files.
--
-- Phase 18E adds export files at the level of a single fixation. An export is
-- still recorded in public.analysis_exports before anything is downloaded, by
-- an administrator, while the study's switch is on (0012). Only the list of
-- permitted file names changes:
--   * new approved files: Fixations.csv, AOI_Metrics.csv;
--   * new descriptive files: Recording_Quality.csv, Measurement_Provenance.csv,
--     Fixation_Data_Dictionary.csv;
--   * new files that are not primary research exports: Exploratory_*.csv and
--     Quality_Control_Fixations.csv.
-- One record never holds both a primary research file and an exploratory or
-- quality-control file, so that the two can not be confused later.
--
-- Every existing row satisfies the new constraint (it accepts everything that
-- 0012 accepted), so no preflight query is needed. No row, privilege, policy or
-- switch is changed.

begin;

alter table public.analysis_exports drop constraint analysis_exports_files_valid;

alter table public.analysis_exports add constraint analysis_exports_files_valid check (
  cardinality(file_names) between 1 and 14
  and cardinality(file_sha256s) = cardinality(file_names)
  and cardinality(file_row_counts) = cardinality(file_names)
  and array_position(file_names, null) is null
  and array_position(file_row_counts, null) is null
  and file_names <@ array[
    'H1_Paired_T_Test.csv', 'H2_Multiple_Regression.csv', 'H3_Binomial_Test.csv',
    'Daniel_Test_Master.csv', 'Exclusions.csv', 'Data_Dictionary.csv',
    'Recording_Metrics.csv', 'Spread_Metrics.csv', 'Analysis_Manifest.json',
    'Fixations.csv', 'AOI_Metrics.csv', 'Recording_Quality.csv',
    'Measurement_Provenance.csv', 'Fixation_Data_Dictionary.csv',
    'Exploratory_Fixations.csv', 'Exploratory_AOI_Metrics.csv',
    'Exploratory_Raw_Fixations.csv', 'Quality_Control_Fixations.csv'
  ]::text[]
  and not (
    file_names && array[
      'H1_Paired_T_Test.csv', 'H2_Multiple_Regression.csv', 'H3_Binomial_Test.csv',
      'Daniel_Test_Master.csv', 'Exclusions.csv', 'Data_Dictionary.csv',
      'Recording_Metrics.csv', 'Spread_Metrics.csv', 'Fixations.csv', 'AOI_Metrics.csv'
    ]::text[]
    and file_names && array[
      'Exploratory_Fixations.csv', 'Exploratory_AOI_Metrics.csv',
      'Exploratory_Raw_Fixations.csv', 'Quality_Control_Fixations.csv'
    ]::text[]
  )
  and array_to_string(file_sha256s, ',') ~ '^[0-9a-f]{64}(,[0-9a-f]{64})*$'
  and 0 <= all (file_row_counts)
);

comment on column public.analysis_exports.file_names is
  'Files of the export. Names beginning with Exploratory or Quality_Control are not primary research exports and are never recorded together with one.';

commit;

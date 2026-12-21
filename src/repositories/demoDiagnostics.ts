import type { DiagnosticItem, PupilDiagnostics, PupilDiagnosticsRequest } from '../models';

/** מזהה העשרה בדוי בעליל, להדגמה ולבדיקות. */
export const DEMO_ENRICHMENT_ID = '00000000-0000-4000-8000-00000000e001';

/**
 * דוח אבחון מדומה להדגמה. אין פנייה לרשת, והמסך מציין שהתוצאה היא סימולציה. הדוח מראה
 * את כל חמשת המצבים ואינו מעיד על מה ש-Pupil Cloud מחזיר בפועל.
 */
export function buildDemoDiagnostics(
  { enrichmentId, includeExampleEndpoints }: PupilDiagnosticsRequest,
  checkedAt: string,
): PupilDiagnostics {
  const isExportRead = includeExampleEndpoints && enrichmentId !== null;
  const spec = (
    capability: DiagnosticItem['capability'],
    status: DiagnosticItem['status'],
    note: DiagnosticItem['note'] = null,
    count: number | null = null,
  ): DiagnosticItem => ({ capability, status, evidence: 'specification', note, count });
  const missing = includeExampleEndpoints ? 'enrichment_id_needed' : 'examples_not_requested';
  const fromExport = (
    capability: DiagnosticItem['capability'],
    status: DiagnosticItem['status'],
    note: DiagnosticItem['note'],
    count: number,
  ): DiagnosticItem =>
    isExportRead
      ? { capability, status, evidence: 'official_example', note, count }
      : { capability, status: 'manual_export', evidence: 'documentation', note: missing, count: null };

  return {
    complete: true,
    stopReason: null,
    items: [
      spec('recording_processing', 'available'),
      spec('file_manifest', 'available', null, 14),
      spec('raw_fixations', 'available', 'listed_in_manifest', 2),
      spec('raw_gaze', 'available', 'listed_in_manifest', 2),
      spec('scene_video', 'available', 'listed_in_manifest', 1),
      spec('timeseries_export', 'available', 'archive_not_opened'),
      spec('recording_events', 'available', null, 4),
      spec('aoi_labels', 'unavailable', 'none_defined', 0),
      enrichmentId === null
        ? spec('aoi_statistics', 'not_verified', 'enrichment_id_needed')
        : spec('aoi_statistics', 'unavailable', 'none_defined', 0),
      spec('aoi_geometry', 'unsupported', 'no_documented_method'),
      {
        capability: 'enrichment_list',
        evidence: 'official_example',
        status: includeExampleEndpoints ? 'available' : 'not_verified',
        note: includeExampleEndpoints ? null : 'examples_not_requested',
        count: includeExampleEndpoints ? 1 : null,
      },
      {
        capability: 'enrichment_export',
        evidence: 'official_example',
        status: isExportRead ? 'available' : 'not_verified',
        note: isExportRead ? 'read_from_export' : missing,
        count: isExportRead ? 3 : null,
      },
      fromExport('mapped_fixations', 'available', 'read_from_export', 118),
      fromExport('aoi_fixations', 'unavailable', 'no_rows_for_recording', 0),
      fromExport('section_timestamps', 'available', 'read_from_export', 1),
    ],
    fileCategories: [
      { category: 'fixations', count: 2 },
      { category: 'gaze', count: 2 },
      { category: 'scene_video', count: 1 },
      { category: 'eye_video', count: 1 },
      { category: 'metadata', count: 2 },
      { category: 'other', count: 6 },
    ],
    exportFiles: isExportRead
      ? [
          {
            kind: 'fixations',
            status: 'read',
            columns: [
              'section id',
              'recording id',
              'fixation id',
              'start timestamp [ns]',
              'end timestamp [ns]',
              'duration [ms]',
              'fixation detected in reference image',
              'fixation x [px]',
              'fixation y [px]',
            ],
            otherColumnCount: 0,
            timeUnits: ['ns', 'ms'],
            coordinates: 'reference_image_px',
            recordingRows: 142,
            mappedRows: 118,
          },
          {
            kind: 'aoi_fixations',
            status: 'read',
            columns: [],
            otherColumnCount: 0,
            timeUnits: [],
            coordinates: null,
            recordingRows: 0,
            mappedRows: null,
          },
          {
            kind: 'sections',
            status: 'read',
            columns: ['section id', 'recording id'],
            otherColumnCount: 4,
            timeUnits: [],
            coordinates: null,
            recordingRows: 1,
            mappedRows: null,
          },
        ]
      : [],
    hasReferenceImage: isExportRead ? true : null,
    enrichmentIds: includeExampleEndpoints ? [DEMO_ENRICHMENT_ID] : null,
    requestCount: 0,
    retryAfterSeconds: null,
    checkedAt,
  };
}

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildBundle,
  bundlePath,
  EDGE_FUNCTIONS,
  FUNCTIONS_DIR,
  listImports,
  stripImports,
} from './build-edge-functions.mjs';

/**
 * The functions that may name a file, export or enrichment address: the diagnostic
 * (Phase 18A), the acquisition functions (Phase 18D) and the private copy of a scene
 * video (Phase 18F), each at the project owner's request. Every other function keeps the Phase 15 rule unchanged.
 */
const DIAGNOSTIC_FUNCTION = 'pupil-data-diagnostics';
const ACQUISITION_FUNCTIONS = ['pupil-recording-assets', 'pupil-import-research-data', 'pupil-enrichment-import'];
const VIDEO_FUNCTION = 'pupil-copy-scene-video';
/** Watching without a copy (Phase 19B), also at the project owner's request. */
const VIEW_FUNCTION = 'pupil-view-recording';
const FUNCTIONS_WITHOUT_FILES = EDGE_FUNCTIONS.filter(
  (name) => ![DIAGNOSTIC_FUNCTION, VIDEO_FUNCTION, VIEW_FUNCTION, ...ACQUISITION_FUNCTIONS].includes(name),
);

describe('Edge Function dashboard bundles', () => {
  it.each(EDGE_FUNCTIONS)('%s: the committed bundle is up to date', (name) => {
    expect(readFileSync(bundlePath(name), 'utf8')).toBe(buildBundle(name));
  });

  it.each(EDGE_FUNCTIONS)('%s: is one self-contained file without imports', (name) => {
    const bundle = buildBundle(name);
    expect(bundle).not.toMatch(/^\s*import\b/m);
    expect(bundle).not.toMatch(/\bimport\s*\(/);
    expect(bundle).not.toMatch(/https?:\/\/(deno\.land|esm\.sh|cdn\.|unpkg|jsr\.io)/);
    expect(bundle.match(/Deno\.serve\(/g)).toHaveLength(1);
  });

  it.each(EDGE_FUNCTIONS)('%s: contains no secrets, keys or project identifiers', (name) => {
    const bundle = buildBundle(name);
    expect(bundle).not.toMatch(/sb_secret_[A-Za-z0-9]/);
    expect(bundle).not.toMatch(/sb_publishable_[A-Za-z0-9]/);
    expect(bundle).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(bundle).not.toMatch(/[a-z0-9]{20}\.supabase\.co/);
    // No UUID literal: workspace, project and study identifiers are secrets, not code.
    expect(bundle).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    expect(bundle).not.toMatch(/console\./);
  });

  it.each(EDGE_FUNCTIONS)('%s: reaches Pupil Cloud only through the fixed API base', (name) => {
    const bundle = buildBundle(name);
    const origins = new Set(bundle.match(/https:\/\/[a-z0-9.-]+/g));
    expect([...origins]).toEqual(['https://api.cloud.pupil-labs.com']);
    // The workspace-wide recordings listing is never requested.
    expect(bundle).not.toMatch(/\/recordings\/['`]/);
    expect(bundle).not.toMatch(/(?<!\/rest\/v1)\/recordings\?/);
    // Nor the project-scoped listing: discovery uses the project's own recording_ids.
    expect(bundle).not.toContain('selectProjectRecordingIds');
  });

  it('exempts exactly the diagnostic, acquisition and video functions from the file rule', () => {
    expect(FUNCTIONS_WITHOUT_FILES).toEqual([
      'pupil-connection-test',
      'pupil-discover-recordings',
      'pupil-sync-recordings',
    ]);
  });

  it.each(FUNCTIONS_WITHOUT_FILES)('%s: never requests media, files or download links (Phase 15)', (name) => {
    const bundle = buildBundle(name);
    // Remote playback was found infeasible (docs/phase-10b2-remote-playback.md): no
    // function lists or downloads recording files, archives or exports, and none
    // follows a redirect to an undocumented storage origin.
    expect(bundle).not.toMatch(/\/files\b/);
    expect(bundle).not.toMatch(/\.zip\b/);
    expect(bundle).not.toContain('raw-data-export');
    expect(bundle).not.toMatch(/\/enrichments\//);
    expect(bundle).not.toMatch(/\b(download_url|transcoded_url|thumbnail_url|upload_url)\b/);
    expect(bundle).not.toMatch(/\.mp4\b/i);
    expect(bundle).not.toMatch(/redirect: '(follow|error)'/);
    expect(bundle.match(/redirect: '[a-z]+'/g)?.every((value) => value === "redirect: 'manual'")).toBe(true);
  });

  it('pupil-data-diagnostics: only reads, for administrators, and names no media or download link', () => {
    const bundle = buildBundle(DIAGNOSTIC_FUNCTION);
    expect(bundle.match(/method: '[A-Z]+'/g)?.every((value) => value === "method: 'GET'")).toBe(true);
    expect(bundle).not.toContain('save_study_changes');
    expect(bundle).not.toContain('postJson(');
    expect(bundle).toContain('requireAdmin: true');
    expect(bundle).not.toMatch(/redirect: '(follow|error)'/);
    expect(bundle).not.toMatch(/\b(download_url|transcoded_url|thumbnail_url|upload_url)\b/);
    expect(bundle).not.toMatch(/get\('location'\)/i);
    // No recording archive and no single file: only the list, and the start of one export.
    expect(bundle).not.toMatch(/recordings\.zip|\}\.zip/);
    expect(bundle).not.toMatch(/\/files\//);
  });

  it('pupil-data-diagnostics: the complete list of its addresses', () => {
    const source = readFileSync(join(FUNCTIONS_DIR, '_shared', 'diagnosticEndpoints.ts'), 'utf8');
    expect([...source.matchAll(/return `([^`]+)`;/g)].map((match) => match[1])).toEqual([
      '${workspace}/recordings/${recordingId}/files',
      '${workspace}/recordings/${recordingId}/events',
      '${project}/aoi_labels/',
      '${workspace}/recordings:raw-data-export?ids=${recordingId}',
      '${project}/enrichments/${pathId(endpoint.enrichmentId)}/aois:stats?rids=${recordingId}',
      '${project}/enrichments/',
      '${project}/enrichments/${pathId(endpoint.enrichmentId)}/export',
    ]);
  });

  it.each(ACQUISITION_FUNCTIONS)('%s: only reads, follows no redirect and names no media or download link', (name) => {
    const bundle = buildBundle(name);
    expect(bundle.match(/method: '[A-Z]+'/g)?.every((value) => value === "method: 'GET'")).toBe(true);
    expect(bundle).not.toContain('save_study_changes');
    expect(bundle).not.toContain('/storage/v1');
    expect(bundle).not.toContain('postJson(');
    expect(bundle).not.toMatch(/service_role/i);
    expect(bundle.match(/redirect: '[a-z]+'/g)?.every((value) => value === "redirect: 'manual'")).toBe(true);
    expect(bundle).not.toMatch(/\b(download_url|transcoded_url|thumbnail_url|upload_url)\b/);
    expect(bundle).not.toMatch(/get\('location'\)/i);
    expect(bundle).not.toMatch(/recordings\.zip|\}\.zip/);
    expect(bundle).not.toMatch(/\/files\//);
    // The time series are never requested with the scene video.
    expect(bundle.match(/raw-data-export\?[^`]*/g)?.every((value) => value.endsWith('&exclude=scene_video'))).toBe(true);
  });

  it('acquisition: the complete list of its addresses', () => {
    const source = readFileSync(join(FUNCTIONS_DIR, '_shared', 'acquisitionEndpoints.ts'), 'utf8');
    expect([...source.matchAll(/return `([^`]+)`;/g)].map((match) => match[1])).toEqual([
      '${workspace}/recordings/${pathId(endpoint.recordingId)}/files',
      '${workspace}/recordings/${pathId(endpoint.recordingId)}/events',
      '${workspace}/recordings:raw-data-export?ids=${pathId(endpoint.recordingId)}&exclude=scene_video',
      '${project}/enrichments/',
      '${project}/enrichments/${pathId(endpoint.enrichmentId)}/export',
    ]);
  });

  it('acquisition: research data is passed on for a real study only, and enrichments behind the switch', () => {
    for (const name of ['pupil-import-research-data', 'pupil-enrichment-import']) {
      expect(buildBundle(name)).toContain('requireResearchData: true');
      expect(buildBundle(name)).toContain('checkStorageSwitch(');
    }
    expect(buildBundle('pupil-enrichment-import')).toContain('if (!isEnrichmentAccessEnabled(deps.env))');
  });

  it('pupil-copy-scene-video: reads one address of Pupil Cloud and writes to the study only', () => {
    const bundle = buildBundle(VIDEO_FUNCTION);
    // The one address with a video, and no single file, thumbnail or download link.
    expect(bundle.match(/raw-data-export[^`]*/g)).toEqual(['raw-data-export?ids=${recordingId.toLowerCase()}']);
    expect(bundle).not.toMatch(/\b(download_url|transcoded_url|thumbnail_url|upload_url)\b/);
    expect(bundle).not.toMatch(/\/files\b|\/enrichments\//);
    expect(bundle.match(/redirect: '[a-z]+'/g)?.every((value) => value === "redirect: 'manual'")).toBe(true);
    // Two POST requests: the save function and one object. Nothing is replaced or deleted.
    expect(bundle).not.toMatch(/method: '(PUT|PATCH|DELETE)'/);
    expect(bundle.match(/method: 'POST'/g)).toHaveLength(2);
    expect(bundle.match(/\/rest\/v1\/rpc\/[a-z_]+/g)).toEqual(['/rest/v1/rpc/save_study_changes']);
    expect(bundle.match(/\/storage\/v1\/[a-z]+/g)).toEqual(['/storage/v1/object']);
    expect(bundle).toContain("'x-upsert': 'false'");
    expect(bundle).not.toMatch(/service_role/i);
    // The Pupil Labs token goes to Pupil Cloud, never into a request of the store.
    const store = readFileSync(join(FUNCTIONS_DIR, '_shared', 'sceneVideoStore.ts'), 'utf8');
    expect(store).not.toMatch(/api-key|settings\.token/);
    // Both locks, and real research studies only.
    expect(bundle).toContain('requireResearchData: true');
    expect(bundle).toContain("deps.env(VIDEO_COPY_SWITCH_NAME) !== 'true'");
    expect(bundle).toContain('video_storage_enabled !== true');
  });

  it('pupil-view-recording: passes on one address of Pupil Cloud and writes nowhere', () => {
    const bundle = buildBundle(VIEW_FUNCTION);
    expect(bundle.match(/raw-data-export[^`]*/g)).toEqual(['raw-data-export?ids=${recordingId.toLowerCase()}']);
    expect(bundle.match(/method: '[A-Z]+'/g)?.every((value) => value === "method: 'GET'")).toBe(true);
    expect(bundle.match(/redirect: '[a-z]+'/g)?.every((value) => value === "redirect: 'manual'")).toBe(true);
    expect(bundle).not.toMatch(/save_study_changes|postJson\(|\/storage\/v1|service_role/i);
    expect(bundle).not.toMatch(/\b(download_url|transcoded_url|thumbnail_url|upload_url)\b/);
    expect(bundle).not.toMatch(/\/files\b|\/enrichments\//);
    expect(bundle).not.toMatch(/get\('location'\)/i);
    expect(bundle).toContain('requireResearchData: true');
    expect(bundle).toContain("deps.env(VIDEO_VIEW_SWITCH_NAME) !== 'true'");
  });

  it('pupil-connection-test: contains neither discovery nor synchronisation', () => {
    const bundle = buildBundle('pupil-connection-test');
    expect(bundle).not.toContain('readProjectRecording');
    expect(bundle).not.toContain('save_study_changes');
  });

  it('pupil-discover-recordings: reads only and never writes to the database', () => {
    const bundle = buildBundle('pupil-discover-recordings');
    expect(bundle).toContain('handleDiscoverRecordings');
    expect(bundle).not.toContain('save_study_changes');
    expect(bundle).not.toContain("method: 'POST'");
    expect(bundle).not.toMatch(/method: '(PUT|PATCH|DELETE)'/);
  });

  it('pupil-sync-recordings: writes only through save_study_changes and refuses synthetic studies', () => {
    const bundle = buildBundle('pupil-sync-recordings');
    expect(bundle.match(/\/rest\/v1\/rpc\/[a-z_]+/g)).toEqual(['/rest/v1/rpc/save_study_changes']);
    expect(bundle).toContain('requireResearchData: true');
    expect(bundle).not.toMatch(/method: '(PUT|PATCH|DELETE)'/);
    // Requests to Pupil Cloud are GET only: the one POST helper is used for the database.
    expect(bundle.match(/postJson\(/g)?.length).toBe(2);
  });

  it('accepts relative .ts imports only', () => {
    const file = join(FUNCTIONS_DIR, 'example', 'index.ts');
    expect(() => listImports("import { a } from 'npm:left-pad';\n", file)).toThrow(/relative/);
    expect(() => listImports("import { a } from 'https://deno.land/x/a.ts';\n", file)).toThrow(/relative/);
    expect(() => listImports("import { a } from '../_shared/a.js';\n", file)).toThrow(/\.ts/);
    expect(() => listImports("import { a } from '../../../src/a.ts';\n", file)).toThrow(/outside/);
    expect(() => stripImports("import * as a from './a.ts';\n", file)).toThrow(/unsupported/);
    expect(() => stripImports("export { a } from './a.ts';\n", file)).toThrow(/unsupported/);
  });
});

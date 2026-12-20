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
    expect(bundle).not.toMatch(/\/recordings\?/);
    // Nor the project-scoped listing: discovery uses the project's own recording_ids.
    expect(bundle).not.toContain('selectProjectRecordingIds');
  });

  it.each(EDGE_FUNCTIONS)('%s: never requests media, files or download links (Phase 15)', (name) => {
    const bundle = buildBundle(name);
    // Remote playback was found infeasible (docs/phase-10b2-remote-playback.md): no
    // function lists or downloads recording files, archives or exports, and none
    // follows a redirect to an undocumented storage origin.
    expect(bundle).not.toMatch(/\/files\b/);
    expect(bundle).not.toMatch(/\.zip\b/);
    expect(bundle).not.toContain('raw-data-export');
    expect(bundle).not.toMatch(/\b(download_url|transcoded_url|thumbnail_url|upload_url)\b/);
    expect(bundle).not.toMatch(/\.mp4\b/i);
    expect(bundle).not.toMatch(/redirect: '(follow|error)'/);
    expect(bundle.match(/redirect: '[a-z]+'/g)?.every((value) => value === "redirect: 'manual'")).toBe(true);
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

# Phase 10B.2 – remote scene playback: design note

Status: **investigation only. Nothing in this note is implemented.** Phase 10B.1
plays a scene video that the reviewer selects from their own device; no request
reaches Pupil Cloud for media. This note records what the official sources say
about playing the scene video from Pupil Cloud instead, what remains unknown,
and what a later phase would have to change.

Sources were read on 19 December 2026. They may change, so re-check them before
any implementation:

| Source | Used for |
| ------ | -------- |
| Pupil Cloud API specification, `https://api.cloud.pupil-labs.com/v2/swagger.json` (Swagger 2.0, `info.version` 2.0), fetched without a token | Endpoints, roles, response fields |
| Pupil Labs documentation, "Recording Format" (`https://docs.pupil-labs.com/neon/data-collection/data-format/`) | Scene video file naming in downloads |
| Supabase documentation, "Edge Function limits" (`https://supabase.com/docs/guides/functions/limits`) | Runtime limits |

## 1. What the specification documents

| Item | Finding | Status |
| ---- | ------- | ------ |
| File listing | `GET /workspaces/{ws}/recordings/{rid}/files` returns `RecordingFile` items: `id`, `name`, `mimetype`, `size_bytes`, `download_url`, `upload_url`, `uploaded_bytes`, `started_at`, `created_at`, `recording_id`, `workspace_id`. | Verified (spec) |
| File download | `GET /workspaces/{ws}/recordings/{rid}/files/{filename}`, `produces: application/octet-stream`, responses `200` (binary) or `302` ("Redirection url to download file"), `401`, `403`. | Verified (spec) |
| Whole recording | `GET /workspaces/{ws}/recordings/{rid}.zip` (`503` while uploading). A full archive, not a playable stream. | Verified (spec) |
| Recording fields related to viewing | `RecordingWithFilesResponse` carries `transcoded_url`, `transcoding_status` (`queued`, `processing`, `done`, `error`, `n/a`), `is_viewable`, `download_url`, `thumbnail_url`. Their meaning, lifetime and authorisation are **not described**. | Fields verified; semantics not documented |
| `scene_camera.{format}` | "Get Recording's Scene Camera Intrinsics". It returns camera calibration, **not video**. `pupil-cloud-api.md` section 3.15 listed it among file downloads; that entry is corrected. | Verified (spec) |
| Workspace video policy | `WorkspaceResponse.world_video_mode`: `NORMAL`, `NOUPLOAD`, `BLUR`, `NOAUDIO`, `BLUR_NOAUDIO`; and `raw_file_downloads` (boolean). A workspace may hold no scene video, a blurred one, or one without audio. | Verified (spec); effect on the files not documented |
| Byte ranges | No operation documents a `Range` request header, a `206` response or `Accept-Ranges`. | **Not documented** |
| Streaming | No streaming or playback endpoint is documented. The download endpoint must not be assumed to support streaming or seeking. | **Not documented** |
| Roles | `GET` on recordings and files allows `VIEWER`; `DELETE` and `PATCH` of a recording require `OWNER`, `EDITOR`, `ADMIN` or `DEMO`. A token created by a Viewer therefore cannot change or delete recordings. | Verified (spec) |
| Scene video format | The download format "Timeseries Data + Scene Video" names the file `<beginning of section ID>_<section start time>-<section end time>.mp4`. The codec is not stated. The name and type of the scene video inside the native `files` listing are not documented. | Partly documented |

## 2. Requirements a remote player would have to meet

1. **Authorisation, per request.** The same chain as the existing functions:
   `verify_jwt`, the user re-checked with their own JWT, an active membership
   with an allowed role in a non-archived study under RLS, and the configured
   study (`integrationScope.ts`).
2. **Project membership, per recording.** Before any file request: the recording
   must be listed by the verified project (`daniel test`, by UUID) and carry the
   same `id` and `workspace_id`, and the study must hold a reference to it
   (`recordings.pupil_cloud_id`, read under RLS). The browser sends only the
   study and the internal recording identifier, never a Pupil Cloud identifier,
   file name or URL.
3. **No token and no upstream URL in the browser.** The developer token stays in
   the Edge Function secrets. A `302` location, `download_url`,
   `transcoded_url` or `thumbnail_url` is never returned to the browser.
4. **GET only, no harm to the originals.** Every Pupil Cloud request stays a
   `GET`; nothing is created, changed, moved or deleted in Pupil Cloud.
5. **No persistence.** No copy of the video in Supabase Storage, the database or
   the browser cache (`Cache-Control: no-store` on any proxied response).

## 3. Options

| Option | Description | Assessment |
| ------ | ----------- | ---------- |
| A. Server proxy with byte ranges | An Edge Function reads the file server-side (following the `302` itself) and passes `Range` requests through, so the browser can seek. | The only option that meets section 2. **Blocked:** upstream `Range` support is not documented, for the API or for the `302` target. Without it, every seek would re-read the file from the start. |
| B. Return the `302` location or `download_url` to the browser | The browser plays directly from the storage location. | **Rejected:** exposes raw upstream URLs (forbidden), lets anyone holding the link play the video while it is valid, and requires widening the Content-Security-Policy to an unknown storage origin. |
| C. Copy to Supabase Storage, play through signed URLs | A server-side copy per recording. | **Rejected for now:** stores identifiable video outside Pupil Cloud, against the 10B.1 rule not to persist media. Requires an explicit decision of the project owner and an ethics review of the storage. |
| D. Keep local playback (10B.1) | The reviewer opens the file downloaded from Pupil Cloud's own interface. | **Recommended** until the open questions of section 6 are answered. |

## 4. Runtime limits (Supabase Edge Functions)

Per the Supabase limits page: memory 256 MB; wall-clock duration 150 s (Free)
or 400 s (Pro and above); CPU time 2 s per worker (async I/O excluded); request
idle timeout 150 s (`504`); exceeding a resource limit returns `546`. A proxy
must therefore stream (never buffer a file in memory) and keep each response
short. Playing a long scene video in one response is not feasible under the
wall-clock limit; it only works if the browser can request small ranges and the
upstream honours them (option A). Egress volume and cost were not assessed.

## 5. Revocation

- A revoked membership, an archived study or a disabled integration
  (`PUPIL_INTEGRATION_ENABLED`) stops every **new** request, because each range
  request is authorised again.
- A response already in progress continues until it ends or reaches the runtime
  limit; ranges should be kept small so that this window stays short.
- Rotating the Pupil Labs token is done in the Edge Function secrets. Whether a
  running worker picks up a changed secret without redeployment is not
  documented; redeploy after rotation to be sure.
- In the browser, sign-out, switching study and leaving the clip unmount the
  player, as in 10B.1.

## 6. Questions for Pupil Labs before any implementation

1. Does `GET …/files/{filename}`, or the location it redirects to, honour
   `Range` and answer `206`? Is the redirect location time-limited, and for how
   long?
2. Which entry of the `files` listing is the scene video, by documented
   `mimetype` or name, and with which codec?
3. What are `transcoded_url`, `transcoding_status` and `is_viewable`, and are
   they meant for API clients?
4. How does `world_video_mode` (`NOUPLOAD`, `BLUR`, `NOAUDIO`) affect the files
   and their availability through the API?
5. Rate limits or quotas for file downloads.

## 7. What a later phase would change

- A new Edge Function (manual deployment from the Dashboard bundle) with a
  separate, tested streaming fetch path. The current `boundedFetch` caps every
  response at 1 MiB and refuses redirects on purpose; it must stay as it is for
  the existing functions.
- The Content-Security-Policy: `media-src` would gain the configured Supabase
  origin. `connect-src` would not change. `validate-dist.mjs` and its tests
  would be updated deliberately.
- `scripts/edge-functions.test.mjs`: the new function must still contain `GET`
  requests to Pupil Cloud only.
- An explicit decision of the project owner: CLAUDE.md lists video download as
  outside every phase so far.
- Tests against mocked upstream responses that follow the documented shapes
  only, as for the existing functions. A first live trial on a recording
  outside the research project, never on participant data.
